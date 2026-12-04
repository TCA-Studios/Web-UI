'use strict';
window.TCA = window.TCA || {};

/**
 * Cursor UI tab: builds a `CursorScreen` of TCA-Core. Virtual mode is a free canvas (default 480 x 270) the player
 * steers with the camera; client mode is a container window with the real mouse pointer. Elements are regions with a
 * texture (scaled to their height), states and a click action.
 */
TCA.cursors = (() => {
  const M = TCA.model;
  const $ = id => document.getElementById(id);
  const app = () => TCA.app;
  const h = (...args) => TCA.panels.h(...args);
  const F = () => TCA.panels.form;
  const MARGIN = 24;
  const ACTIONS = {
    none: 'Keine',
    close: 'UI schließen',
    message: 'Nachricht senden',
    command: 'Befehl ausführen',
    open: 'Screen öffnen',
    dialog: 'Dialog öffnen',
    state: 'State umschalten',
    custom: 'Eigene Methode'
  };
  const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
  const HANDLE_CURSOR = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize' };

  let canvas;
  let ctx;
  let wrap;
  let sel = { type: 'cursor' };
  let drag = null;
  let pointer = null;
  let hover = null;

  const cursor = () => app().cursor();
  const zoom = () => Number($('cursorZoom').value) || 2;

  function init() {
    canvas = $('cursorCanvas');
    ctx = canvas.getContext('2d');
    wrap = $('cursorWrap');
    canvas.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointerleave', () => { pointer = null; hover = null; draw(); });
    canvas.addEventListener('dragover', ev => { if (ev.dataTransfer.types.includes(TCA.editor.DRAG_TYPE)) { ev.preventDefault(); ev.dataTransfer.dropEffect = 'copy'; } });
    canvas.addEventListener('drop', onDrop);
    wrap.addEventListener('keydown', onKey);
    for (const id of ['cursorZoom', 'cursorGrid', 'cursorShowPointer', 'cursorHoverPreview']) $(id).addEventListener('change', draw);
    $('cursorAddElement').addEventListener('click', () => addElement());
    $('cursorEmptyNew').addEventListener('click', () => { app().setTab('cursor'); $('screenAdd').click(); });
  }

  function reset() {
    sel = { type: 'cursor' };
    drag = null;
  }

  function show() {
    render({});
  }

  function render(opts = {}) {
    const c = cursor();
    $('cursorEmpty').style.display = c ? 'none' : 'flex';
    canvas.style.display = c ? 'block' : 'none';
    if (c && sel.uid && !c.elements.some(e => e.uid === sel.uid)) sel = { type: 'cursor' };
    if (!opts.quick) {
      renderTree();
      if (opts.inspector !== false) renderInspector();
      renderProblems();
    }
    draw();
  }

  function change(fn, rebuild = false) {
    app().commit(fn, { inspector: rebuild });
  }

  function select(next) {
    sel = next;
    renderTree();
    renderInspector();
    draw();
  }

  const selected = () => (sel.uid && cursor() ? cursor().elements.find(e => e.uid === sel.uid) : null);

  /** Size of the drawing surface in canvas pixels. */
  function area(c) {
    return c.mode === 'CLIENT' ? { w: M.WIDTH, h: M.containerHeight(c.rows) } : { w: c.canvasW, h: c.canvasH };
  }

  // ---------- elements ----------

  function addElement(texture = '', x = null, y = null) {
    const c = cursor();
    if (!c) return null;
    const a = area(c);
    const size = texture ? TCA.assets.size(texture) : null;
    let w = size ? size.w : 32;
    let hh = size ? size.h : 20;
    if (c.mode === 'CLIENT' && !size) { w = 36; hh = 18; }
    const scale = Math.min(1, (a.w * 0.9) / w, (a.h * 0.9) / hh);
    w = Math.max(1, Math.round(w * scale));
    hh = Math.max(1, Math.round(hh * scale));
    const base = texture ? M.baseName(texture) : 'element';
    const e = M.newElement(M.uniqueName(base, c.elements.map(x => x.id)), 0, 0, w, hh);
    e.texture = texture;
    e.x = Math.round(x == null ? (a.w - w) / 2 : x - w / 2);
    e.y = Math.round(y == null ? (a.h - hh) / 2 : y - hh / 2);
    if (c.mode === 'CLIENT') { e.x = 7 + Math.round((e.x - 7) / 18) * 18; e.y = 17 + Math.round((e.y - 17) / 18) * 18; }
    e.z = c.elements.reduce((max, x) => Math.max(max, x.z), -1) + 1;
    if (texture) addHoverStates(c, e, texture);
    change(() => c.elements.push(e), true);
    select({ type: 'element', uid: e.uid });
    return e;
  }

  /** Textures named `<name>_hover` / `_pressed` / `_disabled` next to the dropped one become states right away. */
  function addHoverStates(c, e, texture) {
    for (const name of ['hover', 'pressed', 'disabled']) {
      const vanilla = name === 'hover' ? `${texture}_highlighted` : '';
      const id = TCA.assets.has(`${texture}_${name}`) ? `${texture}_${name}` : vanilla;
      if (TCA.assets.has(id)) e.states.push({ ...M.newElementState(name), texture: id, interactive: name === 'disabled' ? 'false' : 'inherit' });
    }
  }

  function removeElement(uid) {
    const c = cursor();
    change(() => { c.elements = c.elements.filter(e => e.uid !== uid); }, true);
    select({ type: 'cursor' });
  }

  function duplicate(e) {
    const c = cursor();
    const copy = M.cloneFresh(e);
    copy.id = M.uniqueName(e.id, c.elements.map(x => x.id));
    copy.x += 8;
    copy.y += 8;
    change(() => c.elements.push(copy), true);
    select({ type: 'element', uid: copy.uid });
  }

  async function onDrop(ev) {
    const id = ev.dataTransfer.getData(TCA.editor.DRAG_TYPE);
    TCA.editor.setDragging(null);
    if (!id || !cursor()) return;
    ev.preventDefault();
    await TCA.assets.load(id);
    const c = cursor();
    const p = pointOf(ev);
    const size = TCA.assets.size(id) || { w: 16, h: 16 };
    const a = area(c);
    const target = elementAt(p);
    if (target) {
      change(() => { target.texture = id; }, true);
      select({ type: 'element', uid: target.uid });
      app().toast(`Textur von ${target.id} ersetzt. Für ein neues Element auf eine freie Stelle ziehen.`);
      return;
    }
    if (!c.background && size.w >= a.w * 0.9 && c.mode === 'VIRTUAL') {
      change(() => { c.background = id; }, true);
      app().toast(`${id} ist jetzt der Hintergrund (auf die Höhe der Fläche skaliert).`);
      return;
    }
    addElement(id, p.x, p.y);
  }

  // ---------- tree and inspector ----------

  function renderTree() {
    const root = $('cursorTree');
    root.innerHTML = '';
    const c = cursor();
    if (!c) return;
    root.append(h('div', { class: 'node' + (sel.type === 'cursor' ? ' selected' : ''), onclick: () => select({ type: 'cursor' }) },
      h('span', { class: 'label', text: `▣ ${M.cursorClass(c)} · ${c.mode === 'CLIENT' ? 'Client' : 'Virtuell'}` })));
    for (const e of c.elements) {
      root.append(h('div', {
        class: 'node child' + (sel.uid === e.uid ? ' selected' : ''),
        onclick: () => select({ type: 'element', uid: e.uid })
      }, TCA.panels.thumb(e.texture), h('span', { class: 'label', text: e.id + (e.visible ? '' : ' (versteckt)') }), h('span', { class: 'kind', text: `z ${e.z}` })));
    }
    if (!c.elements.length) root.append(h('div', { class: 'muted small', style: 'padding: 6px 10px', text: 'Noch keine Elemente. Ziehe eine Textur aus der Bibliothek auf die Fläche oder klicke + Element.' }));
  }

  function renderInspector() {
    const root = $('cursorInspector');
    root.innerHTML = '';
    const c = cursor();
    if (!c) return;
    const e = selected();
    root.append(...(e ? elementInspector(c, e) : cursorInspector(c)).flat().filter(Boolean));
  }

  function cursorInspector(c) {
    const f = F();
    const sprite = c.cursor;
    const nodes = [
      h('h3', { text: `Cursor-UI ${M.cursorClass(c)}` }),
      f.row('ID', f.text(c.id, v => change(() => { c.id = v; }, true))),
      f.row('Klasse', f.text(c.className, v => change(() => { c.className = v; }, true), { placeholder: M.cursorClass({ ...c, className: '' }) })),
      f.row('Package', f.text(c.packageName, v => change(() => { c.packageName = v; }))),
      f.row('Modus', f.choice(c.mode, [['VIRTUAL', 'Virtuell (Kamera steuert den Zeiger)'], ['CLIENT', 'Client (Container mit Mauszeiger)']], v => change(() => { c.mode = v; }, true)),
        c.mode === 'CLIENT' ? 'Klicks zählen pro Slot (18-px-Raster); hover gibt es hier nicht, pressed kurz nach dem Klick.' : 'Fläche in GUI-Pixeln, Ursprung oben links. Schleichen schließt (einstellbar).')
    ];
    if (c.mode === 'CLIENT') {
      nodes.push(
        f.row('Reihen', f.number(c.rows, v => change(() => { c.rows = v; }), { min: 1, max: 6 }), `Fenster 176 × ${M.containerHeight(c.rows)} px.`),
        f.row('Titel-Key', f.text(c.titleKey, v => change(() => { c.titleKey = v; }), { placeholder: 'optional' })),
        c.titleKey ? f.row('Vorschau', f.text(c.titlePreview, v => change(() => { c.titlePreview = v; }))) : null
      );
    } else {
      nodes.push(
        f.row('Fläche', f.pair(f.number(c.canvasW, v => change(() => { c.canvasW = v; }), { min: 16, max: 2048 }), f.number(c.canvasH, v => change(() => { c.canvasH = v; }), { min: 16, max: 2048 }), ['B', 'H']), 'Standard 480 × 270.'),
        f.row('Empfindlichkeit', h('input', { type: 'number', step: '0.5', min: '0.5', value: String(c.sensitivity), onchange: ev => change(() => { c.sensitivity = Number(ev.target.value) || 4; }) }), 'Zeiger-Pixel pro Grad Kameradrehung (Standard 4).'),
        f.row('Schließen mit', f.choice(c.closeKey, [['SNEAK', 'Schleichen (Standard)'], ['none', 'keiner Taste (nur per Element)'], ...M.CURSOR_KEYS.filter(k => k !== 'SNEAK').map(k => [k, k])], v => change(() => { c.closeKey = v; })))
      );
    }
    nodes.push(
      f.row('Hintergrund', f.asset(c.background, v => change(() => { c.background = v; }, true)), 'Wird auf die Höhe der Fläche skaliert, Ecke oben links.'),
      f.section('Cursor-Grafik'),
      f.row('Textur', f.asset(sprite.texture, v => change(() => { sprite.texture = v; }, true)), F().sizeInfo(sprite.texture)),
      f.row('Hotspot', f.pair(f.number(sprite.hotspotX, v => change(() => { sprite.hotspotX = v; }), { min: 0 }), f.number(sprite.hotspotY, v => change(() => { sprite.hotspotY = v; }), { min: 0 })), 'Pixel der Grafik, der die Klickposition markiert.'),
      f.row('Höhe', f.number(sprite.height, v => change(() => { sprite.height = v; }), { min: 0, max: 256 }), '0 = Höhe der PNG.'),
      ...sprite.states.map((st, i) => h('div', { class: 'state-card' },
        h('div', { class: 'head' },
          f.choice(st.name, [['hover', 'hover (über einem Element)'], ['click', 'click (beim Klicken)'], ...(['hover', 'click'].includes(st.name) ? [] : [[st.name, st.name]])], v => change(() => { st.name = v; })),
          h('button', { class: 'icon danger-text', text: '×', onclick: () => change(() => sprite.states.splice(i, 1), true) })),
        f.row('Textur', f.asset(st.texture, v => change(() => { st.texture = v; }, true), { clearable: false })))),
      h('div', { class: 'button-row' }, h('button', {
        text: '+ Cursor-State', onclick: () => change(() => sprite.states.push({ name: sprite.states.some(s => s.name === 'hover') ? 'click' : 'hover', texture: '' }), true)
      })),
      h('p', { class: 'muted small', text: `Öffnen im Code: ${M.cursorClass(c)}().open(player). Registrieren mit register(${M.cursorClass(c)}()).` })
    );
    return nodes;
  }

  function elementInspector(c, e) {
    const f = F();
    const actionValue = () => {
      const set = v => change(() => { e.action.value = v; });
      switch (e.action.type) {
        case 'message': return f.row('Nachricht', f.text(e.action.value, set, { placeholder: '<green>Gekauft!' }));
        case 'command': return f.row('Befehl', f.text(e.action.value, set, { placeholder: 'spawn' }));
        case 'open': return f.row('Screen', f.text(e.action.value, set, { list: 'screenIds', placeholder: 'shop:menu' }), 'Schließt die Cursor-UI und öffnet den Screen.');
        case 'dialog': return TCA.panels.dialogChoice(e.action.value, set);
        case 'state': return f.row('State', f.choice(e.action.value, e.states.map(s => [s.name, s.name]), set), 'Wechselt bei jedem Klick zwischen Basis und diesem State.');
        case 'custom': return f.row('Methode', f.text(e.action.value, set, { placeholder: 'buy' }), 'Erzeugt private fun name(click: ElementClick) {}.');
        default: return null;
      }
    };
    const size = e.texture ? TCA.assets.size(e.texture) : null;
    return [
      h('h3', { text: `Element ${e.id}` }),
      f.row('ID', f.text(e.id, v => change(() => { e.id = v; }, true))),
      f.row('z', f.number(e.z, v => change(() => { e.z = v; }, true)), 'Höher = weiter vorne; gewinnt bei Überlappung.'),
      f.row('Position', f.pair(f.number(e.x, v => change(() => { e.x = v; })), f.number(e.y, v => change(() => { e.y = v; })))),
      f.row('Größe', f.pair(f.number(e.w, v => change(() => { e.w = v; }), { min: 1 }), f.number(e.h, v => change(() => { e.h = v; }), { min: 1 }), ['B', 'H']), 'Klickbereich; die Textur wird auf die Höhe skaliert. Auf der Fläche: Griffe ziehen, Shift hält das Seitenverhältnis.'),
      f.row('Textur', f.asset(e.texture, v => change(() => { e.texture = v; }, true)), F().sizeInfo(e.texture)),
      size ? h('div', { class: 'button-row' },
        h('button', { text: 'Größe der Textur', title: 'Breite und Höhe auf die Maße der PNG setzen', onclick: () => change(() => { e.w = size.w; e.h = size.h; }, true) }),
        h('button', { text: 'Breite passend', title: 'Breite so, dass die Textur bei dieser Höhe genau hineinpasst', onclick: () => change(() => { e.w = Math.round(size.w * e.h / size.h); }, true) }),
        F().editButton(e.texture)) : null,
      f.row('Sichtbar', f.check(e.visible, v => change(() => { e.visible = v; }, true), 'beim Öffnen sichtbar')),
      f.row('Aktiv', f.check(e.interactive, v => change(() => { e.interactive = v; }), 'reagiert auf Hover und Klicks')),
      f.section('Aktion beim Klick'),
      f.row('Aktion', f.choice(e.action.type, Object.entries(ACTIONS), v => change(() => {
        e.action.type = v;
        if (v === 'custom' && !M.KOTLIN_ID_RE.test(e.action.value)) e.action.value = 'on' + e.id.replace(/(^|[_.-])(\w)/g, (m, a, b) => b.toUpperCase()).replace(/[^A-Za-z0-9_]/g, '');
        if (v === 'state' && e.states.length && !e.states.some(s => s.name === e.action.value)) e.action.value = e.states.find(s => !['hover', 'pressed'].includes(s.name))?.name || e.states[0].name;
      }, true))),
      actionValue(),
      f.section('States'),
      h('p', { class: 'muted small', text: 'hover und pressed setzt TCA-Core selbst (hover nur virtuell); andere States setzt dein Code mit session.state(…).' }),
      ...e.states.map((st, i) => stateCard(e, st, i)),
      h('div', { class: 'button-row' },
        ...['hover', 'pressed', 'disabled'].filter(n => !e.states.some(s => s.name === n)).map(n => h('button', {
          text: '+ ' + n, onclick: () => change(() => e.states.push({ ...M.newElementState(n), texture: TCA.assets.has(`${e.texture}_${n}`) ? `${e.texture}_${n}` : '', interactive: n === 'disabled' ? 'false' : 'inherit' }), true)
        })),
        h('button', { text: '+ State', onclick: () => change(() => e.states.push(M.newElementState(M.uniqueName('state', e.states.map(s => s.name)))), true) })),
      f.row('Start-State', f.choice(e.initialState, [['', '— Basis —'], ...e.states.map(s => [s.name, s.name])], v => change(() => { e.initialState = v; }))),
      f.row('Vorschau', f.choice(e.previewState, [['', '— Start-State —'], ...e.states.map(s => [s.name, s.name])], v => { e.previewState = v; app().changed({ inspector: false }); }), 'Nur im Editor.'),
      h('div', { class: 'button-row' },
        h('button', { text: 'Duplizieren', onclick: () => duplicate(e) }),
        h('button', { class: 'danger-text', text: 'Löschen', onclick: () => removeElement(e.uid) }))
    ];
  }

  function stateCard(e, st, index) {
    const f = F();
    const b = st.bounds;
    return h('div', { class: 'state-card' },
      h('div', { class: 'head' },
        f.text(st.name, v => change(() => {
          if (e.initialState === st.name) e.initialState = v;
          if (e.action.type === 'state' && e.action.value === st.name) e.action.value = v;
          st.name = v;
        }, true), { placeholder: 'name' }),
        h('button', { class: 'icon danger-text', text: '×', onclick: () => change(() => { e.states.splice(index, 1); if (e.initialState === st.name) e.initialState = ''; }, true) })),
      f.row('Textur', f.asset(st.texture, v => change(() => { st.texture = v; }, true), { placeholder: 'wie Basis' })),
      f.row('Bereich', f.check(!!b, v => change(() => { st.bounds = v ? { x: e.x, y: e.y, w: e.w, h: e.h } : null; }, true), 'eigene Position und Größe')),
      b ? f.row('', f.pair(f.number(b.x, v => change(() => { b.x = v; })), f.number(b.y, v => change(() => { b.y = v; })))) : null,
      b ? f.row('', f.pair(f.number(b.w, v => change(() => { b.w = v; }), { min: 1 }), f.number(b.h, v => change(() => { b.h = v; }), { min: 1 }), ['B', 'H'])) : null,
      f.row('Sichtbar', f.choice(st.visible, [['inherit', 'wie Basis'], ['true', 'sichtbar'], ['false', 'versteckt']], v => change(() => { st.visible = v; }))),
      f.row('Aktiv', f.choice(st.interactive, [['inherit', 'wie Basis'], ['true', 'aktiv'], ['false', 'gesperrt']], v => change(() => { st.interactive = v; }))));
  }

  function renderProblems() {
    const root = $('cursorProblems');
    root.innerHTML = '';
    const c = cursor();
    const problems = c ? TCA.validate.checkCursor(app().state.project, c) : [];
    const errors = problems.filter(p => p.severity === 'error').length;
    $('cursorProblemCount').textContent = problems.length ? `${errors} Fehler · ${problems.length - errors} Hinweise` : '';
    if (!problems.length) { root.append(h('div', { class: 'all-good', text: c ? '✓ Keine Probleme gefunden.' : '' })); return; }
    const icon = { error: '✕', warn: '!', info: 'i' };
    for (const p of problems) {
      root.append(h('div', { class: 'problem ' + p.severity, onclick: () => select(p.target.uid ? { type: 'element', uid: p.target.uid } : { type: 'cursor' }) },
        h('span', { class: 'sev', text: icon[p.severity] }), h('span', { text: p.message })));
    }
  }

  // ---------- drawing ----------

  /** Effective values of an element in the state the preview shows. */
  function resolve(e, hovered) {
    let name = e.previewState || e.initialState || '';
    if (hovered && $('cursorHoverPreview').checked && e.states.some(s => s.name === 'hover')) name = 'hover';
    const st = name ? e.states.find(s => s.name === name) : null;
    const r = { texture: e.texture, x: e.x, y: e.y, w: e.w, h: e.h, visible: e.visible, interactive: e.interactive };
    if (st) {
      if (st.texture) r.texture = st.texture;
      if (st.bounds) Object.assign(r, st.bounds);
      if (st.visible !== 'inherit') r.visible = st.visible === 'true';
      if (st.interactive !== 'inherit') r.interactive = st.interactive === 'true';
    }
    return r;
  }

  const ordered = c => c.elements.map((e, i) => ({ e, i })).sort((a, b) => a.e.z - b.e.z || a.i - b.i).map(x => x.e);

  function elementAt(p) {
    const c = cursor();
    if (!c) return null;
    const list = ordered(c);
    for (let i = list.length - 1; i >= 0; i--) {
      const r = resolve(list[i]);
      if (!r.visible && list[i].uid !== sel.uid) continue;
      if (p.x >= r.x && p.y >= r.y && p.x < r.x + r.w && p.y < r.y + r.h) return list[i];
    }
    return null;
  }

  function draw() {
    const c = cursor();
    if (!canvas || !c || app().state.tab !== 'cursor') return;
    const a = area(c);
    const z = zoom();
    const dpr = window.devicePixelRatio || 1;
    const cssW = (a.w + MARGIN * 2) * z;
    const cssH = (a.h + MARGIN * 2) * z;
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';
    if (canvas.width !== Math.round(cssW * dpr)) canvas.width = Math.round(cssW * dpr);
    if (canvas.height !== Math.round(cssH * dpr)) canvas.height = Math.round(cssH * dpr);
    const s = z * dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(s, 0, 0, s, MARGIN * s, MARGIN * s);
    ctx.imageSmoothingEnabled = false;

    if (c.mode === 'CLIENT') TCA.render.drawVanilla(ctx, c.rows, true);
    else {
      ctx.fillStyle = '#0d0f13';
      ctx.fillRect(0, 0, a.w, a.h);
    }
    if (c.background) {
      const img = TCA.assets.image(c.background);
      if (img) ctx.drawImage(img, 0, 0, Math.round(img.naturalWidth * a.h / img.naturalHeight), a.h);
    }
    if (c.mode === 'CLIENT' && c.titleKey) TCA.font.draw(ctx, c.titlePreview || c.titleKey, 8, 6, { color: '#404040' });
    const hovered = pointer && !drag ? elementAt(pointer) : null;
    for (const e of ordered(c)) {
      const r = resolve(e, hovered === e);
      if (!r.visible && e.uid !== sel.uid) continue;
      ctx.globalAlpha = r.visible ? 1 : 0.35;
      const img = r.texture ? TCA.assets.image(r.texture) : null;
      if (img) ctx.drawImage(img, r.x, r.y, Math.max(1, Math.round(img.naturalWidth * r.h / img.naturalHeight)), r.h);
      else {
        ctx.fillStyle = r.texture && !TCA.assets.has(r.texture) ? '#ff00ff44' : '#4fb3ff22';
        ctx.fillRect(r.x, r.y, r.w, r.h);
        TCA.font.draw(ctx, e.id, r.x + 2, r.y + 2, { color: '#9fc9ff' });
      }
      ctx.globalAlpha = 1;
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const box = (r, color, dashed, width = 1) => {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = width * dpr;
      if (dashed) ctx.setLineDash([4 * dpr, 3 * dpr]);
      ctx.strokeRect(Math.round((r.x + MARGIN) * s) + 0.5, Math.round((r.y + MARGIN) * s) + 0.5, Math.round(r.w * s) - 1, Math.round(r.h * s) - 1);
      ctx.restore();
    };
    box({ x: 0, y: 0, w: a.w, h: a.h }, '#4fb3ff66', true);
    if ($('cursorGrid').checked) {
      ctx.save();
      ctx.strokeStyle = '#ffffff22';
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (c.mode === 'CLIENT') {
        for (let i = 0; i <= 9; i++) { const x = Math.round((7 + i * 18 + MARGIN) * s) + 0.5; ctx.moveTo(x, (17 + MARGIN) * s); ctx.lineTo(x, (17 + c.rows * 18 + MARGIN) * s); }
        for (let r = 0; r <= c.rows; r++) { const y = Math.round((17 + r * 18 + MARGIN) * s) + 0.5; ctx.moveTo((7 + MARGIN) * s, y); ctx.lineTo((169 + MARGIN) * s, y); }
      } else {
        for (let x = 0; x <= a.w; x += 16) { ctx.moveTo(Math.round((x + MARGIN) * s) + 0.5, MARGIN * s); ctx.lineTo(Math.round((x + MARGIN) * s) + 0.5, (a.h + MARGIN) * s); }
        for (let y = 0; y <= a.h; y += 16) { ctx.moveTo(MARGIN * s, Math.round((y + MARGIN) * s) + 0.5); ctx.lineTo((a.w + MARGIN) * s, Math.round((y + MARGIN) * s) + 0.5); }
      }
      ctx.stroke();
      ctx.restore();
    }
    for (const e of c.elements) {
      const r = resolve(e);
      if (e.uid !== sel.uid) box(r, e.interactive ? '#ffffff40' : '#ffffff1a', true);
    }
    if (hover && hover.uid !== sel.uid) box(resolve(hover), '#ffffffaa', true, 2);
    const current = selected();
    if (current) {
      const r = resolve(current);
      box(r, '#4fb3ff', false, 2);
      const size = 7 * dpr;
      for (const handle of HANDLES) {
        const p = handlePoint(r, handle);
        const x = (p.x + MARGIN) * s;
        const y = (p.y + MARGIN) * s;
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#1b6fd1';
        ctx.lineWidth = dpr;
        ctx.fillRect(Math.round(x - size / 2), Math.round(y - size / 2), size, size);
        ctx.strokeRect(Math.round(x - size / 2) + 0.5, Math.round(y - size / 2) + 0.5, size - 1, size - 1);
      }
    }
    if (drag && drag.guides) {
      ctx.save();
      ctx.strokeStyle = '#ff5fd2';
      ctx.lineWidth = dpr;
      for (const x of drag.guides.xs) { ctx.beginPath(); ctx.moveTo(Math.round((x + MARGIN) * s) + 0.5, 0); ctx.lineTo(Math.round((x + MARGIN) * s) + 0.5, canvas.height); ctx.stroke(); }
      for (const y of drag.guides.ys) { ctx.beginPath(); ctx.moveTo(0, Math.round((y + MARGIN) * s) + 0.5); ctx.lineTo(canvas.width, Math.round((y + MARGIN) * s) + 0.5); ctx.stroke(); }
      ctx.restore();
    }
    const sprite = c.cursor;
    if (pointer && $('cursorShowPointer').checked && sprite.texture && !drag) {
      const over = hovered && resolve(hovered).interactive;
      const state = over ? sprite.states.find(st => st.name === 'hover') : null;
      const img = TCA.assets.image(state && state.texture ? state.texture : sprite.texture);
      if (img) {
        const hh = sprite.height || img.naturalHeight;
        const ww = Math.round(img.naturalWidth * hh / img.naturalHeight);
        const factor = hh / img.naturalHeight;
        ctx.setTransform(s, 0, 0, s, MARGIN * s, MARGIN * s);
        ctx.drawImage(img, pointer.x - sprite.hotspotX * factor, pointer.y - sprite.hotspotY * factor, ww, hh);
      }
    }
    canvas.style.cursor = pointer && $('cursorShowPointer').checked && sprite.texture && !drag && !handleAt(pointer) ? 'none' : canvas.style.cursor;
    status();
  }

  function status() {
    const c = cursor();
    const parts = [`${c.mode === 'CLIENT' ? 'Client' : 'Virtuell'} ${area(c).w} × ${area(c).h} px`];
    if (pointer) parts.push(`x ${Math.floor(pointer.x)}  y ${Math.floor(pointer.y)}`);
    const e = selected();
    if (e) parts.push(`${e.id}: ${e.x}, ${e.y}, ${e.w} × ${e.h}`);
    parts.push('Textur aus der Bibliothek ziehen legt ein Element an · Griffe ändern die Größe (Shift = Seitenverhältnis, Strg = ohne Einrasten) · Pfeiltasten ±1, Shift ±10 · Entf löscht · Strg+D dupliziert');
    $('cursorStatus').innerHTML = parts.map(p => `<span>${p.replace(/</g, '&lt;')}</span>`).join('');
  }

  // ---------- pointer ----------

  function pointOf(ev) {
    const rect = canvas.getBoundingClientRect();
    const z = zoom();
    return { x: (ev.clientX - rect.left) / z - MARGIN, y: (ev.clientY - rect.top) / z - MARGIN };
  }

  function handlePoint(r, handle) {
    return {
      x: r.x + (handle.includes('e') ? r.w : handle.includes('w') ? 0 : r.w / 2),
      y: r.y + (handle.includes('s') ? r.h : handle.includes('n') ? 0 : r.h / 2)
    };
  }

  function handleAt(p) {
    const e = selected();
    if (!e) return null;
    const r = resolve(e);
    const reach = 6 / zoom();
    return HANDLES.find(handle => {
      const q = handlePoint(r, handle);
      return Math.abs(p.x - q.x) <= reach && Math.abs(p.y - q.y) <= reach;
    }) || null;
  }

  function snapTargets(c, except) {
    const a = area(c);
    const xs = [0, a.w, a.w / 2];
    const ys = [0, a.h, a.h / 2];
    if (c.mode === 'CLIENT') {
      for (let i = 0; i <= 9; i++) xs.push(7 + i * 18);
      for (let r = 0; r <= c.rows + 5; r++) ys.push(17 + r * 18);
    }
    for (const e of c.elements) {
      if (e === except) continue;
      xs.push(e.x, e.x + e.w);
      ys.push(e.y, e.y + e.h);
    }
    return { xs, ys };
  }

  /** Moves edges that are close to a target onto it; returns the offset and the guide lines. */
  function snapEdges(edges, targets, free) {
    if (free) return { delta: 0, guide: null };
    const threshold = Math.max(1.5, 8 / zoom());
    let best = null;
    for (const edge of edges) for (const t of targets) {
      const d = t - edge;
      if (Math.abs(d) <= threshold && (!best || Math.abs(d) < Math.abs(best.delta))) best = { delta: d, guide: t };
    }
    return best || { delta: 0, guide: null };
  }

  function onDown(ev) {
    if (ev.button !== 0 || !cursor()) return;
    wrap.focus({ preventScroll: true });
    const p = pointOf(ev);
    const c = cursor();
    const handle = handleAt(p);
    const current = selected();
    if (handle && current) {
      drag = { type: 'resize', handle, e: current, start: p, orig: { x: current.x, y: current.y, w: current.w, h: current.h }, moved: false, targets: snapTargets(c, current) };
      ev.preventDefault();
      return;
    }
    const hit = elementAt(p);
    if (!hit) { select({ type: 'cursor' }); return; }
    if (hit.uid !== sel.uid) select({ type: 'element', uid: hit.uid });
    drag = { type: 'move', e: hit, start: p, orig: { x: hit.x, y: hit.y, w: hit.w, h: hit.h }, moved: false, targets: snapTargets(c, hit) };
    ev.preventDefault();
  }

  function onMove(ev) {
    if (app().state.tab !== 'cursor' || !cursor()) return;
    if (drag) {
      const p = pointOf(ev);
      const dx = Math.round(p.x - drag.start.x);
      const dy = Math.round(p.y - drag.start.y);
      if (!drag.moved && !dx && !dy) return;
      if (!drag.moved) { app().beginChange(); drag.moved = true; }
      const free = ev.ctrlKey || ev.metaKey;
      const e = drag.e;
      const o = drag.orig;
      drag.guides = { xs: [], ys: [] };
      if (drag.type === 'move') {
        const sx = snapEdges([o.x + dx, o.x + o.w + dx, o.x + o.w / 2 + dx], drag.targets.xs, free);
        const sy = snapEdges([o.y + dy, o.y + o.h + dy, o.y + o.h / 2 + dy], drag.targets.ys, free);
        e.x = Math.round(o.x + dx + sx.delta);
        e.y = Math.round(o.y + dy + sy.delta);
        if (sx.guide != null) drag.guides.xs.push(sx.guide);
        if (sy.guide != null) drag.guides.ys.push(sy.guide);
      } else {
        const hd = drag.handle;
        let left = o.x;
        let top = o.y;
        let right = o.x + o.w;
        let bottom = o.y + o.h;
        if (hd.includes('w')) left += dx;
        if (hd.includes('e')) right += dx;
        if (hd.includes('n')) top += dy;
        if (hd.includes('s')) bottom += dy;
        if (hd.includes('w') || hd.includes('e')) {
          const edge = hd.includes('w') ? left : right;
          const sx = snapEdges([edge], drag.targets.xs, free);
          if (hd.includes('w')) left += sx.delta; else right += sx.delta;
          if (sx.guide != null) drag.guides.xs.push(sx.guide);
        }
        if (hd.includes('n') || hd.includes('s')) {
          const edge = hd.includes('n') ? top : bottom;
          const sy = snapEdges([edge], drag.targets.ys, free);
          if (hd.includes('n')) top += sy.delta; else bottom += sy.delta;
          if (sy.guide != null) drag.guides.ys.push(sy.guide);
        }
        let w = Math.max(1, Math.round(right - left));
        let hh = Math.max(1, Math.round(bottom - top));
        if (ev.shiftKey && o.w && o.h) {
          const ratio = o.w / o.h;
          if (hd === 'n' || hd === 's') w = Math.max(1, Math.round(hh * ratio));
          else hh = Math.max(1, Math.round(w / ratio));
          drag.guides = { xs: [], ys: [] };
        }
        e.w = w;
        e.h = hh;
        e.x = hd.includes('w') ? Math.round(o.x + o.w - w) : o.x;
        e.y = hd.includes('n') ? Math.round(o.y + o.h - hh) : o.y;
      }
      app().changed({ quick: true });
      return;
    }
    if (ev.target !== canvas) return;
    pointer = pointOf(ev);
    const handle = handleAt(pointer);
    canvas.style.cursor = handle ? HANDLE_CURSOR[handle] : '';
    hover = elementAt(pointer);
    draw();
  }

  function onUp() {
    if (!drag) return;
    const moved = drag.moved;
    drag = null;
    if (moved) app().changed({});
    else draw();
  }

  function onKey(ev) {
    if (ev.target !== wrap) return;
    const e = selected();
    if (ev.key === 'Escape') { select({ type: 'cursor' }); return; }
    if (!e) return;
    if (ev.key === 'Delete' || ev.key === 'Backspace') { ev.preventDefault(); removeElement(e.uid); return; }
    if (ev.key.toLowerCase() === 'd' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); duplicate(e); return; }
    const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (!arrows[ev.key]) return;
    ev.preventDefault();
    const step = ev.shiftKey ? (cursor().mode === 'CLIENT' ? 18 : 10) : 1;
    change(() => { e.x += arrows[ev.key][0] * step; e.y += arrows[ev.key][1] * step; });
  }

  return { init, reset, show, render, draw };
})();

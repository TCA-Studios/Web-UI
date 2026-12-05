'use strict';
window.TCA = window.TCA || {};

/** Structure tree, inspector, texture library, custom items and problem list of the editor tab. */
TCA.panels = (() => {
  const M = TCA.model;
  const $ = id => document.getElementById(id);
  const app = () => TCA.app;
  const LIBRARY_LIMIT = 600;

  /** Creates an element: h('div', { class: 'x', onclick }, child, 'text'). */
  function h(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props || {})) {
      if (value == null || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else if (key === 'checked' || key === 'value' || key === 'disabled' || key === 'draggable') node[key] = value;
      else node.setAttribute(key, value);
    }
    for (const child of children.flat()) {
      if (child == null || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  // ---------- form controls ----------

  /** Runs a change with undo; the inspector is only rebuilt when `rebuild` is true. */
  function change(fn, rebuild = false) {
    app().commit(fn, { inspector: rebuild });
  }

  function row(label, control, hint) {
    const nodes = [h('div', { class: 'row' }, h('label', { text: label }), control)];
    if (hint) nodes.push(typeof hint === 'string' ? h('div', { class: 'hint', text: hint }) : h('div', { class: 'hint' }, hint));
    return nodes;
  }

  function text(value, onCommit, props = {}) {
    return h('input', {
      type: 'text', value: value ?? '', placeholder: props.placeholder, list: props.list, spellcheck: 'false',
      onchange: e => onCommit(e.target.value.trim())
    });
  }

  function textarea(value, onCommit, props = {}) {
    const area = h('textarea', { rows: props.rows || 2, spellcheck: 'false', onchange: e => onCommit(e.target.value) });
    area.value = value ?? '';
    return area;
  }

  function number(value, onCommit, props = {}) {
    return h('input', {
      type: 'number', value: String(value ?? 0), min: props.min, max: props.max, step: 1,
      onchange: e => {
        const parsed = parseInt(e.target.value, 10);
        if (Number.isNaN(parsed)) { e.target.value = String(value ?? 0); return; }
        let v = parsed;
        if (props.min != null) v = Math.max(Number(props.min), v);
        if (props.max != null) v = Math.min(Number(props.max), v);
        e.target.value = String(v);
        onCommit(v);
      }
    });
  }

  function choice(value, options, onCommit) {
    const node = h('select', { onchange: e => onCommit(e.target.value) },
      options.map(([v, label]) => h('option', { value: v, text: label })));
    node.value = value ?? '';
    return node;
  }

  function check(value, onCommit, label) {
    return h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!value, onchange: e => onCommit(e.target.checked) }), label || '');
  }

  function pair(a, b, labels = ['x', 'y']) {
    return h('div', { class: 'inline' }, h('span', { class: 'muted small', text: labels[0] }), a, h('span', { class: 'muted small', text: labels[1] }), b);
  }

  function thumb(id) {
    const box = h('div', { class: 'asset-thumb' + (id && !TCA.assets.has(id) ? ' missing' : ''), title: id || '' });
    const url = id ? TCA.assets.url(id) : null;
    if (url) box.append(h('img', { src: url, alt: '' }));
    return box;
  }

  /** Text field for an asset id with preview, a button that takes the library selection and one that clears it. */
  function asset(value, onCommit, props = {}) {
    const input = text(value, v => onCommit(v), { list: 'assetIds', placeholder: props.placeholder || 'namespace:pfad' });
    const take = h('button', {
      class: 'icon', title: 'Ausgewählte Textur aus der Bibliothek übernehmen', text: '◧',
      onclick: () => {
        const pick = app().state.libraryPick;
        if (!pick) { app().toast('Wähle zuerst links eine Textur in der Bibliothek aus.'); return; }
        onCommit(pick);
        renderInspector();
      }
    });
    const nodes = [thumb(value), input, take];
    if (props.clearable !== false) nodes.push(h('button', { class: 'icon', title: 'Leeren', text: '×', onclick: () => { onCommit(''); renderInspector(); } }));
    return h('div', { class: 'asset-field' }, nodes);
  }

  function section(title) {
    return h('div', { class: 'section-title', text: title });
  }

  function sizeInfo(id, displayHeight = 0) {
    if (!id) return null;
    const size = TCA.assets.size(id);
    if (!size) return TCA.assets.has(id) ? 'wird geladen …' : 'nicht geladen';
    const plan = TCA.tiling.plan(id, displayHeight);
    const d = TCA.assets.density(id);
    const gui = TCA.assets.guiSize(id);
    const dense = d > 1 ? ` · ${d}× Dichte: im GUI ${gui.w} × ${gui.h} px` : '';
    if (plan && !plan.error) return `${size.w} × ${size.h} px${dense} · beim Export ${plan.columns} × ${plan.rows} Kacheln à ${plan.tileW} × ${plan.tileH} px`;
    return `${size.w} × ${size.h} px${dense}`;
  }

  /**
   * Picks rows and the player inventory toggle so that the vanilla container ends where the texture ends: either the
   * container alone (17 px head, the rows, up to 7 px foot) or the container with the player inventory below it.
   */
  function fitContainer(screen, layer) {
    let size = TCA.render.displaySize(layer.texture, layer.height, layer.width);
    if (!size) { app().toast('Die Textur ist noch nicht geladen.', true); return; }
    const factor = [2, 3, 4].find(k => Math.abs(size.w - k * M.WIDTH) <= 2) || 1;
    let scaled = '';
    if (factor > 1) {
      size = { w: M.WIDTH, h: Math.round(size.h / factor) };
      change(() => { layer.height = size.h; layer.width = 0; layer.offsetX = 0; layer.offsetY = 0; }, true);
      scaled = ` Die Textur war ${factor}× so breit wie der Container (${factor}× Pixeldichte) und hat jetzt Höhe ${size.h}` +
        (TCA.assets.density(layer.texture) === 1 ? '; stell das Pack im Pack-Dialog auf ' + factor + '×, dann passen auch neue Elemente.' : '.');
    }
    const bottom = layer.offsetY + size.h;
    let best = null;
    for (let rows = 1; rows <= 6; rows++) {
      const top = 17 + rows * 18;
      const alone = bottom < top ? top - bottom : bottom > top + 7 ? bottom - top - 7 : 0;
      const full = Math.abs(bottom - M.containerHeight(rows));
      for (const [inventory, miss] of [[false, alone], [true, full]]) {
        if (!best || miss < best.miss) best = { rows, inventory, miss };
      }
    }
    change(() => { screen.rows = best.rows; screen.hidePlayerInventory = !best.inventory; }, true);
    app().toast(`Container: ${best.rows} Reihen${best.inventory ? ' mit' : ' ohne'} Spielerinventar${best.inventory ? '' : ' (hidePlayerInventory)'}` +
      (best.miss ? ` (weicht um ${best.miss} px ab).` : ', passt genau.') + scaled);
  }

  /**
   * Hint under a height field: what 0 means and, for a texture in double (or higher) density shown at its PNG height, a
   * button that sets the GUI height.
   */
  function heightHint(id, height, set) {
    const d = id ? TCA.assets.density(id) : 1;
    const gui = d > 1 ? TCA.assets.guiSize(id) : null;
    if (!gui || height === gui.h) return '0 = Höhe der PNG. Die Breite skaliert proportional.';
    return h('span', {},
      `0 = Höhe der PNG. Die Textur hat ${d}× Pixeldichte, im GUI ist sie ${gui.h} px hoch. `,
      h('button', { class: 'small', text: `Höhe ${gui.h}`, onclick: () => change(() => set(gui.h), true) }));
  }

  /**
   * Width field of a texture element: 0 follows the height (aspect ratio), anything else stretches the texture; the
   * export then writes a stretched copy because Minecraft scales glyphs by height only.
   */
  function widthRow(id, height, width, set) {
    const natural = TCA.stretch.naturalWidth(id, height);
    const field = number(width || 0, v => change(() => set(v), true), { min: 0, max: 1024 });
    if (!width) return row('Breite', field, `0 = folgt der Höhe${natural ? ` (jetzt ${natural} px)` : ''}. Nur die Breite ändern: Griff rechts/links an der Fläche.`);
    const h0 = height > 0 ? height : TCA.assets.size(id)?.h || height;
    return row('Breite', field, h('span', {},
      TCA.stretch.isStretched(id, width, height) ? `Gestreckt: der Export schreibt die Kopie ${id}_${width}x${h0}. ` : '',
      h('button', { class: 'small', text: 'Seitenverhältnis', title: 'Breite wieder aus der Höhe berechnen', onclick: () => change(() => set(0), true) })));
  }

  /** Button that opens a texture in the design tab (a pack texture becomes an own design with the same id). */
  function editButton(id) {
    if (!id) return null;
    const own = TCA.assets.source(id)?.origin === 'design';
    return h('button', {
      text: own ? 'Design bearbeiten' : 'Als Design bearbeiten',
      title: own ? 'Im Tab „Designs“ öffnen' : 'Kopiert die Textur als eigenes Design (gleiche ID, überschreibt das Pack) und öffnet sie',
      onclick: () => TCA.designer.editTexture(id)
    });
  }

  // ---------- structure tree ----------

  function renderTree() {
    const screen = app().screen();
    const sel = app().state.selection;
    const root = $('tree');
    root.innerHTML = '';
    root.append(h('div', {
      class: 'node' + (sel.type === 'screen' ? ' selected' : ''), onclick: () => app().select({ type: 'screen' })
    }, h('span', { class: 'kind-icon', text: '▣' }), h('span', { class: 'label', text: `${M.screenClass(screen)}  ·  ${screen.id}` })));

    const order = M.drawOrder(screen);
    screen.layers.forEach(layer => {
      const selected = sel.uid === layer.uid;
      const rank = order.indexOf(layer) + 1;
      root.append(h('div', {
        class: 'node' + (selected ? ' selected' : '') + (layer.editorHidden || !layer.visible ? ' dim' : ''),
        onclick: () => app().select({ type: 'layer', uid: layer.uid }),
        title: `Zeichenreihenfolge ${rank} von ${order.length}`
      },
      h('button', {
        class: 'tool', text: layer.collapsed ? '▸' : '▾',
        onclick: e => { e.stopPropagation(); layer.collapsed = !layer.collapsed; renderTree(); }
      }),
      h('span', { class: 'label', text: layer.id }),
      h('span', { class: 'badge ' + layer.kind, text: `${layer.kind.toLowerCase()} z${layer.z}` }),
      h('button', {
        class: 'tool' + (layer.editorHidden ? ' off' : ''), title: 'Im Editor ein-/ausblenden (nicht exportiert)', text: '👁',
        onclick: e => { e.stopPropagation(); layer.editorHidden = !layer.editorHidden; app().changed({ inspector: false }); }
      }),
      h('button', {
        class: 'tool' + (layer.locked ? '' : ' off'), title: 'Textur und Teile gegen Anklicken sperren', text: '🔒',
        onclick: e => { e.stopPropagation(); layer.locked = !layer.locked; app().changed({ inspector: false }); }
      })));
      if (layer.collapsed) return;
      const child = (uid, type, icon, label) => h('div', {
        class: 'node child' + (sel.uid === uid ? ' selected' : ''), onclick: () => app().select({ type, uid })
      }, h('span', { class: 'kind-icon', text: icon }), h('span', { class: 'label', text: label }));
      layer.parts.forEach((part, i) => root.append(part.type === 'tiles'
        ? child(part.uid, 'part', '▦', `Kacheln ${part.columns} × ${part.tileRows}`)
        : child(part.uid, 'part', '▭', `${part.id || 'part' + i}  ${part.texture}`)));
      [...layer.slots].sort((a, b) => a.slot - b.slot).forEach(slot => root.append(
        child(slot.uid, 'slot', '▢', `Slot ${slot.slot}  ${slot.item || slot.button || ''}`)));
      layer.texts.forEach(t => root.append(child(t.uid, 'text', 'T', `${t.id}  „${TCA.render.textContent(t)}“`)));
    });
  }

  function renderItems() {
    const project = app().state.project;
    const sel = app().state.selection;
    const root = $('itemList');
    root.innerHTML = '';
    if (!project.items.length) {
      root.append(h('div', { class: 'muted small', text: 'Noch keine Items. Ziehe eine 16 × 16-Textur auf einen Slot oder klicke auf + Item.' }));
    }
    for (const item of project.items) {
      root.append(h('div', {
        class: 'node' + (sel.type === 'item' && sel.uid === item.uid ? ' selected' : ''),
        onclick: () => app().select({ type: 'item', uid: item.uid })
      }, thumb(item.texture), h('span', { class: 'label', text: item.id })));
    }
  }

  // ---------- inspector ----------

  function renderInspector() {
    const root = $('inspector');
    const sel = app().state.selection;
    const screen = app().screen();
    root.innerHTML = '';
    let nodes;
    if (sel.type === 'item') {
      const item = app().state.project.items.find(i => i.uid === sel.uid);
      nodes = item ? itemInspector(item) : screenInspector(screen);
    } else if (sel.type === 'emptySlot') {
      nodes = emptySlotInspector(screen, sel.slot);
    } else if (sel.uid) {
      const found = M.find(screen, sel.uid);
      if (!found) nodes = screenInspector(screen);
      else if (found.type === 'layer') nodes = layerInspector(screen, found.layer);
      else if (found.type === 'slot') nodes = slotInspector(screen, found.layer, found.element);
      else if (found.type === 'text') nodes = textInspector(screen, found.layer, found.element);
      else nodes = partInspector(screen, found.layer, found.element);
    } else nodes = screenInspector(screen);
    root.append(...nodes.flat());
  }

  function screenInspector(screen) {
    const project = app().state.project;
    return [
      h('h3', { text: 'Screen' }),
      row('Screen-ID', text(screen.id, v => change(() => renameScreen(project, screen, v), true))),
      row('Klasse', text(screen.className, v => change(() => { screen.className = v; }, true), { placeholder: M.className(screen.id, 'Screen') })),
      row('Package', text(screen.packageName, v => change(() => { screen.packageName = v; }))),
      row('Reihen', number(screen.rows, v => change(() => { screen.rows = v; }, true), { min: 1, max: 6 })),
      row('Titel-Key', text(screen.titleKey, v => change(() => { screen.titleKey = v; }), { placeholder: 'z. B. shop.title' }), 'Übersetzungs-Key des normalen Titels; leer = kein Titel.'),
      row('Titel-Vorschau', text(screen.titlePreview, v => change(() => { screen.titlePreview = v; }), { placeholder: 'Text, der im Editor statt des Keys steht' })),
      section('Maße'),
      h('p', { class: 'muted small', text: `Container 176 × ${M.containerHeight(screen.rows)} px. Slot n liegt bei x = 7 + (n % 9) · 18, y = 17 + (n / 9) · 18. Grafiken dürfen links, rechts, oben und unten über den Container hinausragen.` }),
      section('Schnellstart'),
      h('p', { class: 'muted small', text: '1. Texture Pack laden (oben rechts). 2. Hintergrund aus der Bibliothek auf die Fläche ziehen. 3. Buttons auf Slots ziehen, Aktion im Inspektor wählen. 4. Im Tab „Code“ kopieren oder als ZIP herunterladen.' })
    ];
  }

  function renameScreen(project, screen, id) {
    const old = screen.id;
    screen.id = id;
    for (const other of project.screens) {
      for (const layer of other.layers) for (const slot of layer.slots) {
        if (slot.action.type === 'open' && slot.action.value === old) slot.action.value = id;
      }
    }
  }

  function moveTo(screen, fromLayer, element, kind, layerId) {
    const target = screen.layers.find(l => l.id === layerId);
    if (!target || target === fromLayer) return;
    const list = kind === 'slot' ? 'slots' : kind === 'text' ? 'texts' : 'parts';
    fromLayer[list] = fromLayer[list].filter(e => e !== element);
    target[list].push(element);
  }

  function layerChoice(screen, layer, element, kind) {
    return row('Layer', choice(layer.id, screen.layers.map(l => [l.id, `${l.id} (${l.kind.toLowerCase()} z${l.z})`]),
      v => change(() => moveTo(screen, layer, element, kind, v), true)));
  }

  function stateOptions(element) {
    return [['', '— Basis —'], ...element.states.map(s => [s.name, s.name])];
  }

  function layerInspector(screen, layer) {
    const size = layer.texture ? TCA.assets.size(layer.texture) : null;
    const order = M.drawOrder(screen);
    const nodes = [
      h('h3', { text: `Layer ${layer.id}` }),
      row('ID', text(layer.id, v => change(() => { layer.id = v; }, true))),
      row('Art', choice(layer.kind, M.KINDS.map(k => [k, k]), v => change(() => { layer.kind = v; }, true))),
      row('z', number(layer.z, v => change(() => { layer.z = v; }, true)), `Zeichenreihenfolge ${order.indexOf(layer) + 1} von ${order.length}: Art vor z vor Deklaration.`),
      row('Textur', asset(layer.texture, v => change(() => { layer.texture = v; if (!layer.height) layer.height = TCA.assets.defaultHeight(v); }, true)), sizeInfo(layer.texture, layer.height)),
      row('Offset', pair(number(layer.offsetX, v => change(() => { layer.offsetX = v; })), number(layer.offsetY, v => change(() => { layer.offsetY = v; })))),
      row('Höhe', number(layer.height, v => change(() => { layer.height = v; }, true), { min: 0, max: 512 }), heightHint(layer.texture, layer.height, v => { layer.height = v; })),
      layer.texture ? widthRow(layer.texture, layer.height, layer.width, v => { layer.width = v; }) : null,
      row('Sichtbar', check(layer.visible, v => change(() => { layer.visible = v; }), 'beim Öffnen sichtbar')),
      h('div', { class: 'button-row' },
        layer.texture ? h('button', {
          text: 'An Container ausrichten', title: 'Offset 0, 0 und Breite des Containers (176 px)',
          onclick: () => change(() => { layer.offsetX = 0; layer.offsetY = 0; layer.width = 0; layer.height = size && size.w !== 176 ? Math.round(size.h * 176 / size.w) : 0; }, true)
        }) : null,
        layer.texture ? h('button', {
          text: 'Container an Textur anpassen', title: 'Reihen und Spielerinventar so wählen, dass der Vanilla-Container zur Textur passt',
          onclick: () => fitContainer(screen, layer)
        }) : null,
        editButton(layer.texture),
        h('button', { text: '↑', title: 'In der Deklaration nach oben', onclick: () => moveLayer(screen, layer, -1) }),
        h('button', { text: '↓', title: 'In der Deklaration nach unten', onclick: () => moveLayer(screen, layer, 1) }),
        h('button', { text: 'Duplizieren', onclick: duplicateSelected }),
        h('button', { class: 'danger-text', text: 'Löschen', onclick: removeSelected })
      ),
      section('States')
    ];
    layer.states.forEach((state, index) => {
      nodes.push(h('div', { class: 'state-card' },
        h('div', { class: 'head' },
          text(state.name, v => change(() => renameState(layer, state, v), true), { placeholder: 'name' }),
          h('button', { class: 'icon danger-text', text: '×', title: 'State löschen', onclick: () => change(() => { layer.states.splice(index, 1); if (layer.initialState === state.name) layer.initialState = ''; if (layer.previewState === state.name) layer.previewState = ''; }, true) })),
        layer.texture || state.texture || !layer.parts.length ? row('Textur', asset(state.texture, v => change(() => { state.texture = v; }, true), { placeholder: 'wie Basis' })) : null,
        row('Sichtbar', choice(state.visible || 'inherit', [['inherit', 'wie Basis'], ['true', 'sichtbar'], ['false', 'versteckt']], v => change(() => { state.visible = v; }))),
        layer.parts.length ? partOverrides(layer, state) : null
      ));
    });
    nodes.push(
      h('div', { class: 'button-row' }, h('button', {
        text: '+ State', onclick: () => change(() => layer.states.push(M.newLayerState(M.uniqueName(layer.states.length ? 'state' : 'night', layer.states.map(s => s.name)))), true)
      })),
      row('Start-State', choice(layer.initialState, stateOptions(layer), v => change(() => { layer.initialState = v; }))),
      row('Vorschau', choice(layer.previewState, [['', '— Start-State —'], ...layer.states.map(s => [s.name, s.name])], v => { layer.previewState = v; app().changed({ inspector: false }); }), 'Nur im Editor: welchen State die Fläche zeigt.')
    );
    return nodes;
  }

  /** Per-part values of a layer state: another texture (or texture group for tiles) and the visibility. */
  function partOverrides(layer, state) {
    state.parts = state.parts || {};
    const get = part => state.parts[part.uid] || {};
    const set = (part, key, value) => change(() => {
      const entry = { texture: '', assets: [], visible: 'inherit', ...get(part), [key]: value };
      const empty = !entry.texture && !(entry.assets && entry.assets.length) && entry.visible === 'inherit';
      if (empty) delete state.parts[part.uid];
      else state.parts[part.uid] = entry;
    }, true);
    const nodes = [h('div', { class: 'sub-title', text: 'Teile in diesem State' })];
    layer.parts.forEach(part => {
      const o = get(part);
      const label = part.type === 'tiles' ? `Kacheln ${part.columns}×${part.tileRows}` : M.partName(layer, part);
      const visibility = choice(o.visible || 'inherit', [['inherit', 'wie Basis'], ['true', 'sichtbar'], ['false', 'versteckt']], v => set(part, 'visible', v));
      if (part.type === 'tiles') {
        const takeGroup = () => {
          const pick = app().state.libraryPick;
          const group = pick ? TCA.tiling.group(pick) : null;
          if (!group) { app().toast('Wähle in der Bibliothek eine Textur, die zu einer Gruppe gehört (z. B. …_tl_night).'); return; }
          if (group.columns !== part.columns || group.rows !== part.tileRows) { app().toast(`Die Gruppe hat ${group.columns} × ${group.rows} Kacheln, gebraucht werden ${part.columns} × ${part.tileRows}.`, true); return; }
          set(part, 'assets', [...group.assets]);
        };
        const current = o.assets && o.assets.length ? (TCA.tiling.group(o.assets[0])?.label || o.assets[0]) : '';
        nodes.push(row(label, h('div', { class: 'asset-field' },
          thumb(o.assets && o.assets[0]),
          h('input', { type: 'text', value: current, placeholder: 'wie Basis', readonly: 'readonly', title: (o.assets || []).join('\n') }),
          h('button', { class: 'icon', text: '◧', title: 'Gruppe der ausgewählten Bibliothekstextur übernehmen', onclick: takeGroup }),
          h('button', { class: 'icon', text: '×', title: 'Wie Basis', onclick: () => set(part, 'assets', []) }))));
      } else {
        nodes.push(row(label, asset(o.texture, v => set(part, 'texture', v), { placeholder: 'wie Basis' })));
      }
      nodes.push(row('', visibility));
    });
    return nodes.flat();
  }

  function renameState(owner, state, name) {
    const old = state.name;
    state.name = name;
    if (owner.initialState === old) owner.initialState = name;
    if (owner.previewState === old) owner.previewState = name;
    if (owner.action && owner.action.type === 'state' && owner.action.value === old) owner.action.value = name;
  }

  function moveLayer(screen, layer, delta) {
    const index = screen.layers.indexOf(layer);
    const target = index + delta;
    if (target < 0 || target >= screen.layers.length) return;
    change(() => {
      screen.layers.splice(index, 1);
      screen.layers.splice(target, 0, layer);
    }, true);
  }

  function slotInspector(screen, layer, slot) {
    const project = app().state.project;
    const action = slot.action;
    const actionValue = () => {
      const set = v => change(() => { action.value = v; });
      switch (action.type) {
        case 'open': return row('Ziel-Screen', text(action.value, set, { list: 'screenIds', placeholder: 'shop:other' }), 'Ein Screen dieses Projekts wird als Klasse referenziert.');
        case 'command': return row('Befehl', text(action.value, set, { placeholder: 'spawn' }), 'Ohne Schrägstrich; der Spieler führt ihn aus.');
        case 'message': return row('Nachricht', text(action.value, set, { placeholder: '<green>Gekauft!' }), 'MiniMessage, z. B. <green>Text.');
        case 'state': return row('State', choice(action.value, slot.states.map(s => [s.name, s.name]), set), 'Wechselt bei jedem Klick zwischen Basis und diesem State.');
        case 'custom': return row('Methode', text(action.value, set, { placeholder: 'buy' }), 'Erzeugt private fun name(click: ClickContext) {} in der Klasse.');
        case 'dialog': return dialogChoice(action.value, set);
        default: return null;
      }
    };
    const spanFits = (x, y) => TCA.editor.fits(layer, { ...slot, spanX: x, spanY: y }, slot.slot, screen.rows, slot);
    const setSpan = (x, y) => {
      if (!spanFits(x, y)) { app().toast('So breit passt der Button hier nicht: er würde über den Rand oder auf einen anderen Slot reichen.', true); renderInspector(); return; }
      change(() => { slot.spanX = x; slot.spanY = y; }, true);
    };
    const nodes = [
      h('h3', { text: `Slot ${slot.slot}` }),
      row('Slot', number(slot.slot, v => change(() => { slot.slot = v; }, true), { min: 0, max: screen.rows * 9 - 1 }), `Pixel (${M.slotX(slot.slot)}, ${M.slotY(slot.slot)})`),
      layerChoice(screen, layer, slot, 'slot'),
      row('Item', h('div', { class: 'asset-field' },
        thumb(TCA.render.itemTexture(project, slot.item)),
        text(slot.item, v => change(() => { slot.item = v; }, true), { list: 'itemIds', placeholder: 'shop:ruby oder minecraft:diamond' }),
        h('button', {
          class: 'icon', text: '◧', title: 'Ausgewählte Textur als Custom Item verwenden',
          onclick: () => {
            const pick = app().state.libraryPick;
            if (!pick) { app().toast('Wähle zuerst eine Textur in der Bibliothek aus.'); return; }
            change(() => { slot.item = TCA.editor.ensureItem(project, pick); }, true);
          }
        }),
        h('button', { class: 'icon', text: '×', title: 'Leeren', onclick: () => change(() => { slot.item = ''; }, true) })
      ), 'Custom Item des Projekts, Item eines Plugins oder minecraft:<name>.'),
      row('Button', asset(slot.button, v => change(() => { slot.button = v; }, true)), sizeInfo(slot.button)),
      row('Höhe', number(slot.buttonHeight, v => change(() => { slot.buttonHeight = v; }), { min: 1, max: 256 }), 'Dargestellte Höhe des Buttons (Standard 18). Auf der Fläche: Ecke unten rechts ziehen, Griff unten = nur Höhe.'),
      slot.button ? widthRow(slot.button, slot.buttonHeight, slot.buttonWidth, v => { slot.buttonWidth = v; }) : null,
      row('Größe in Slots', pair(number(slot.spanX || 1, v => setSpan(v, slot.spanY || 1), { min: 1, max: 9 }), number(slot.spanY || 1, v => setSpan(slot.spanX || 1, v), { min: 1, max: 6 }), ['Breite', 'Höhe']),
        (slot.spanX || 1) * (slot.spanY || 1) > 1 ? `Mehrteiliger Button: auch Slot ${M.coveredSlots(slot, screen.rows).join(', ')} lösen die Aktion aus.` : 'Mehr als 1: der Button deckt Nachbar-Slots ab, die alle klickbar sind.'),
      row('Feinjustierung', pair(number(slot.offsetX, v => change(() => { slot.offsetX = v; })), number(slot.offsetY, v => change(() => { slot.offsetY = v; }))), 'Abstand der Grafik zum Slot (buttonOffset). Ziehen auf der Fläche setzt ihn und die Klick-Slots selbst.'),
      row('Klicks', check(slot.clickable, v => change(() => { slot.clickable = v; }), 'klickbar')),
      row('Hover', check(slot.hover, v => change(() => { slot.hover = v; }), 'Hover-Effekt')),
      section('Aktion beim Klick'),
      row('Aktion', choice(action.type, Object.entries(M.ACTIONS), v => change(() => {
        action.type = v;
        if (v === 'custom' && !M.KOTLIN_ID_RE.test(action.value)) action.value = 'onSlot' + slot.slot;
        if (v === 'state' && slot.states.length && !slot.states.some(s => s.name === action.value)) action.value = slot.states[0].name;
      }, true))),
      actionValue() || [],
      section('States')
    ];
    slot.states.forEach((state, index) => {
      nodes.push(h('div', { class: 'state-card' },
        h('div', { class: 'head' },
          text(state.name, v => change(() => renameState(slot, state, v), true), { placeholder: 'name' }),
          h('button', { class: 'icon danger-text', text: '×', onclick: () => change(() => { slot.states.splice(index, 1); if (slot.initialState === state.name) slot.initialState = ''; if (slot.previewState === state.name) slot.previewState = ''; }, true) })),
        row('Item', text(state.item, v => change(() => { state.item = v; }), { list: 'itemIds', placeholder: 'wie Basis' })),
        row('Button', asset(state.button, v => change(() => { state.button = v; }, true), { placeholder: 'wie Basis' })),
        state.button ? h('div', { class: 'button-row' }, editButton(state.button)) : null,
        row('Klicks', choice(state.clickable || 'inherit', [['inherit', 'wie Basis'], ['true', 'klickbar'], ['false', 'gesperrt']], v => change(() => { state.clickable = v; })))
      ));
    });
    nodes.push(
      h('div', { class: 'button-row' }, h('button', {
        text: '+ State', onclick: () => change(() => slot.states.push({ name: M.uniqueName(slot.states.length ? 'state' : 'selected', slot.states.map(s => s.name)), item: '', button: '', clickable: 'inherit' }), true)
      })),
      row('Start-State', choice(slot.initialState, stateOptions(slot), v => change(() => { slot.initialState = v; }))),
      row('Vorschau', choice(slot.previewState, [['', '— Start-State —'], ...slot.states.map(s => [s.name, s.name])], v => { slot.previewState = v; app().changed({ inspector: false }); })),
      h('div', { class: 'button-row' },
        editButton(slot.button),
        h('button', { text: 'Duplizieren', onclick: duplicateSelected }),
        h('button', { class: 'danger-text', text: 'Löschen', onclick: removeSelected }))
    );
    return nodes;
  }

  function textInspector(screen, layer, t) {
    const content = () => {
      if (t.mode === 'fixed') return row('Text', text(t.value, v => change(() => { t.value = v; })), 'Wörtlich, ohne MiniMessage.');
      if (t.mode === 'translated') return [
        row('Key', text(t.key, v => change(() => { t.key = v; }), { placeholder: 'shop.stats.level' })),
        row('Vorschau', text(t.sample, v => change(() => { t.sample = v; }), { placeholder: 'Text im Editor' }))
      ];
      return [
        row('Ausdruck', textarea(t.expr, v => change(() => { t.expr = v.trim(); })), 'Kotlin-Ausdruck mit player, Ergebnis String?, z. B. "Lv. ${player.level}"'),
        row('Vorschau', text(t.sample, v => change(() => { t.sample = v; }), { placeholder: 'Beispielwert im Editor' }))
      ];
    };
    return [
      h('h3', { text: `Text ${t.id}` }),
      row('ID', text(t.id, v => change(() => { t.id = v; }, true))),
      layerChoice(screen, layer, t, 'text'),
      row('Position', pair(number(t.x, v => change(() => { t.x = v; })), number(t.y, v => change(() => { t.y = v; })))),
      row('Ausrichtung', choice(t.align, [['LEFT', 'links'], ['CENTER', 'mittig'], ['RIGHT', 'rechts']], v => change(() => { t.align = v; })), 'x ist linke Kante, Mitte oder rechtes Ende.'),
      row('Farbe', h('div', { class: 'inline' },
        h('input', { type: 'color', value: t.color.length === 7 ? t.color : '#ffffff', onchange: e => change(() => { t.color = e.target.value.toUpperCase(); }, true) }),
        text(t.color, v => change(() => { t.color = v.toUpperCase(); }, true)))),
      row('Inhalt', choice(t.mode, [['fixed', 'Fester Text'], ['translated', 'Übersetzung'], ['dynamic', 'Pro Spieler (Kotlin)']], v => change(() => { t.mode = v; }, true))),
      content(),
      section('Schrift'),
      row('Schriftblatt', asset(t.font, v => change(() => { t.font = v; }, true), { placeholder: 'leer = Minecraft-Schrift' }), 'PNG mit 16 × 16 Zellen im Aufbau der Spiel-Schrift.'),
      t.font ? row('Höhe', number(t.fontHeight, v => change(() => { t.fontHeight = v; }), { min: 1, max: 64 })) : null,
      h('p', { class: 'muted small', text: `y muss mindestens ${13 - (t.font ? t.fontHeight : 8)} sein. Jede Zeilenhöhe y wird im Pack eine eigene kleine Font.` }),
      h('div', { class: 'button-row' },
        h('button', { text: 'Duplizieren', onclick: duplicateSelected }),
        h('button', { class: 'danger-text', text: 'Löschen', onclick: removeSelected }))
    ];
  }

  function partInspector(screen, layer, part) {
    if (part.type === 'tiles') {
      const group = TCA.tiling.group(part.assets[0]);
      return [
        h('h3', { text: `Kacheln ${part.columns} × ${part.tileRows}` }),
        h('p', { class: 'muted small', text: `${group ? group.label + ': ' : ''}${part.assets.length} Texturen ergeben zusammen ein Bild. Im Code wird daraus ${part.columns === 2 && part.tileRows === 2 ? 'quadrants(...)' : 'tiles(...)'}.` }),
        h('div', { class: 'button-row' },
          h('button', { class: 'primary', text: 'Als ein Bild bearbeiten', title: 'Fügt die Kacheln zu einem eigenen Design zusammen; beim Export wird es wieder geteilt', onclick: () => mergeTiles(screen, layer, part) }),
          h('button', {
            text: 'An Container ausrichten', title: 'Position 0, 0 und Größe des Containers',
            onclick: () => change(() => { part.x = 0; part.y = 0; part.width = 0; part.height = 0; layer.offsetX = 0; layer.offsetY = 0; }, true)
          })),
        layerChoice(screen, layer, part, 'part'),
        row('Raster', pair(number(part.columns, v => change(() => { part.columns = v; }, true), { min: 1, max: 16 }), number(part.tileRows, v => change(() => { part.tileRows = v; }, true), { min: 1, max: 16 }), ['Spalten', 'Reihen'])),
        row('Position', pair(number(part.x, v => change(() => { part.x = v; })), number(part.y, v => change(() => { part.y = v; })))),
        row('Gesamtgröße', pair(number(part.width, v => change(() => { part.width = v; }), { min: 0 }), number(part.height, v => change(() => { part.height = v; }), { min: 0 }), ['B', 'H']), '0 = Containergröße. Muss sich glatt durch Spalten bzw. Reihen teilen lassen.'),
        section('Texturen (zeilenweise)'),
        ...part.assets.map((a, i) => row(`#${i + 1}`, asset(a, v => change(() => { part.assets[i] = v; }, true), { clearable: false }))),
        h('div', { class: 'button-row' },
          h('button', { text: '+ Textur', onclick: () => change(() => part.assets.push(''), true) }),
          part.assets.length ? h('button', { text: '− Textur', onclick: () => change(() => part.assets.pop(), true) }) : null,
          h('button', { class: 'danger-text', text: 'Löschen', onclick: removeSelected }))
      ];
    }
    return [
      h('h3', { text: `Teil ${part.id || 'part' + layer.parts.indexOf(part)}` }),
      layerChoice(screen, layer, part, 'part'),
      row('ID', text(part.id, v => change(() => { part.id = v; }, true), { placeholder: 'part' + layer.parts.indexOf(part) }), 'Nötig, wenn ein State dieses Teil tauschen soll.'),
      row('Textur', asset(part.texture, v => change(() => { part.texture = v; if (!part.height) part.height = TCA.assets.defaultHeight(v); }, true), { clearable: false }), sizeInfo(part.texture, part.height)),
      row('Position', pair(number(part.x, v => change(() => { part.x = v; })), number(part.y, v => change(() => { part.y = v; }))), 'Relativ zum Offset des Layers.'),
      row('Höhe', number(part.height, v => change(() => { part.height = v; }, true), { min: 0, max: 512 }), '0 = Höhe der PNG.'),
      widthRow(part.texture, part.height, part.width, v => { part.width = v; }),
      row('Sichtbar', check(part.visible, v => change(() => { part.visible = v; }), 'im Basis-State sichtbar')),
      h('div', { class: 'button-row' },
        editButton(part.texture),
        h('button', { text: 'Duplizieren', onclick: duplicateSelected }),
        h('button', { class: 'danger-text', text: 'Löschen', onclick: removeSelected }))
    ];
  }

  /** Select of the dialogs of the project for the action "open dialog". */
  function dialogChoice(value, set) {
    const dialogs = app().state.project.dialogs;
    if (!dialogs.length) return h('p', { class: 'muted small', text: 'Lege zuerst im Tab „Dialog“ einen Dialog an.' });
    return row('Dialog', choice(value, [['', '— wählen —'], ...dialogs.map(d => [d.id, `${M.dialogClass(d)} (${d.id})`])], set), 'Öffnet den Dialog für den klickenden Spieler.');
  }

  function emptySlotInspector(screen, slot) {
    const create = button => {
      let created = null;
      change(() => {
        const layer = TCA.editor.targetLayer(screen);
        created = M.newSlot(slot);
        if (button) created.button = button;
        layer.slots.push(created);
      });
      app().select({ type: 'slot', uid: created.uid });
    };
    const pick = app().state.libraryPick;
    return [
      h('h3', { text: `Leerer Slot ${slot}` }),
      h('p', { class: 'muted', text: `Pixel (${M.slotX(slot)}, ${M.slotY(slot)}). Hier liegt noch nichts.` }),
      h('div', { class: 'button-row' },
        h('button', { class: 'primary', text: 'Slot anlegen', onclick: () => create('') }),
        pick ? h('button', { text: `Mit Button ${pick}`, onclick: () => create(pick) }) : null)
    ];
  }

  function itemInspector(item) {
    const project = app().state.project;
    return [
      h('h3', { text: 'Custom Item' }),
      row('Item-ID', text(item.id, v => change(() => renameItem(project, item, v), true))),
      row('Textur', asset(item.texture, v => change(() => { item.texture = v; }, true), { clearable: false }), sizeInfo(item.texture)),
      row('Name-Key', text(item.nameKey, v => change(() => { item.nameKey = v; }), { placeholder: 'shop.item.ruby' })),
      row('Material', choice(item.material, M.MATERIALS.map(m => [m, m]), v => change(() => { item.material = v; }))),
      row('Klasse', text(item.className, v => change(() => { item.className = v; }), { placeholder: M.className(item.id, 'Item') })),
      h('p', { class: 'muted small', text: 'Wird als eigene Klasse CustomItem exportiert. Slots verweisen mit item("…") auf die Item-ID.' }),
      h('div', { class: 'button-row' },
        h('button', { class: 'danger-text', text: 'Item löschen', onclick: () => {
          app().commit(() => { project.items = project.items.filter(i => i !== item); });
          app().select({ type: 'screen' });
        } }))
    ];
  }

  function renameItem(project, item, id) {
    const old = item.id;
    item.id = id;
    for (const screen of project.screens) for (const layer of screen.layers) for (const slot of layer.slots) {
      if (slot.item === old) slot.item = id;
      for (const state of slot.states) if (state.item === old) state.item = id;
    }
  }

  // ---------- actions ----------

  function selectedLayer(screen) {
    const sel = app().state.selection;
    const found = sel.uid ? M.find(screen, sel.uid) : null;
    return found ? found.layer : null;
  }

  function addLayer() {
    const screen = app().screen();
    const layer = M.newLayer(M.uniqueName('layer', screen.layers.map(l => l.id)), 'CONTENT', 0);
    const pick = app().state.libraryPick;
    if (pick) layer.texture = pick;
    app().commit(() => TCA.editor.insertLayer(screen, layer));
    app().select({ type: 'layer', uid: layer.uid });
  }

  function addSlot() {
    const screen = app().screen();
    let created = null;
    app().commit(() => {
      const layer = TCA.editor.targetLayer(screen);
      const taken = new Set(layer.slots.map(s => s.slot));
      let free = 0;
      while (taken.has(free) && free < screen.rows * 9) free++;
      created = M.newSlot(free);
      layer.slots.push(created);
    });
    app().select({ type: 'slot', uid: created.uid });
  }

  function addText() {
    const screen = app().screen();
    let created = null;
    app().commit(() => {
      const layer = selectedLayer(screen) || TCA.editor.targetLayer(screen);
      const ids = screen.layers.flatMap(l => l.texts.map(t => t.id));
      created = M.newText(M.uniqueName('text', ids), 88, 20);
      created.align = 'CENTER';
      layer.texts.push(created);
    });
    app().select({ type: 'text', uid: created.uid });
  }

  function addPart() {
    const screen = app().screen();
    const pick = app().state.libraryPick;
    if (!pick) { app().toast('Wähle zuerst eine Textur in der Bibliothek, sie wird das neue Teil.'); return; }
    let created = null;
    app().commit(() => {
      const layer = selectedLayer(screen) || screen.layers[0];
      created = M.newPart(pick, 0, 0);
      layer.parts.push(created);
    });
    app().select({ type: 'part', uid: created.uid });
  }

  function addItem() {
    const project = app().state.project;
    const pick = app().state.libraryPick || '';
    const ns = app().screen().id.split(':')[0];
    const id = M.uniqueName(`${ns}:${pick ? M.baseName(pick) : 'item'}`, project.items.map(i => i.id));
    const item = M.newItem(id, pick);
    app().commit(() => project.items.push(item));
    app().select({ type: 'item', uid: item.uid });
  }

  function removeSelected() {
    const screen = app().screen();
    const sel = app().state.selection;
    const found = sel.uid ? M.find(screen, sel.uid) : null;
    if (!found) return;
    app().commit(() => {
      if (found.type === 'layer') screen.layers = screen.layers.filter(l => l !== found.layer);
      else {
        const list = found.type === 'slot' ? 'slots' : found.type === 'text' ? 'texts' : 'parts';
        found.layer[list] = found.layer[list].filter(e => e !== found.element);
      }
    });
    app().select(found.type === 'layer' ? { type: 'screen' } : { type: 'layer', uid: found.layer.uid });
  }

  function duplicateSelected() {
    const screen = app().screen();
    const sel = app().state.selection;
    const found = sel.uid ? M.find(screen, sel.uid) : null;
    if (!found) return;
    const copy = M.cloneFresh(found.element);
    app().commit(() => {
      if (found.type === 'layer') {
        copy.id = M.uniqueName(copy.id, screen.layers.map(l => l.id));
        screen.layers.splice(screen.layers.indexOf(found.layer) + 1, 0, copy);
      } else if (found.type === 'slot') {
        const taken = new Set(found.layer.slots.map(s => s.slot));
        let next = copy.slot + 1;
        while (taken.has(next)) next++;
        copy.slot = next < screen.rows * 9 ? next : copy.slot;
        found.layer.slots.push(copy);
      } else if (found.type === 'text') {
        copy.id = M.uniqueName(copy.id, found.layer.texts.map(t => t.id));
        copy.y += 10;
        found.layer.texts.push(copy);
      } else {
        if (copy.id) copy.id = M.uniqueName(copy.id, found.layer.parts.map(p => p.id));
        copy.x += 4;
        copy.y += 4;
        found.layer.parts.push(copy);
      }
    });
    app().select({ type: found.type, uid: copy.uid });
  }

  /**
   * Joins the tiles of a part (and the tiles its layer states use) into own designs and replaces the part by one
   * texture. The design stays whole in the editor; the export cuts it into tiles again.
   */
  async function mergeTiles(screen, layer, part) {
    const project = app().state.project;
    const lists = [part.assets, ...layer.states.map(s => s.parts && s.parts[part.uid] && s.parts[part.uid].assets).filter(a => a && a.length)];
    const created = new Map();
    const taken = new Set(TCA.assets.ids);
    for (const list of lists) {
      const key = list.join('|');
      if (created.has(key)) continue;
      const group = TCA.tiling.group(list[0]);
      const pseudo = { columns: part.columns, rows: part.tileRows, assets: list, key: group && group.columns === part.columns && group.rows === part.tileRows ? group.key : list[0] + '_*' };
      const canvas = await TCA.tiling.merge(pseudo);
      if (!canvas) { app().toast('Die Kacheln sind nicht alle geladen.', true); return; }
      const id = M.uniqueName(TCA.tiling.mergedId(pseudo), taken);
      taken.add(id);
      created.set(key, { id, canvas });
    }
    const containerH = M.containerHeight(screen.rows);
    app().commit(() => {
      for (const { id, canvas } of created.values()) project.designs.push(TCA.designer.designFromCanvas(id, canvas));
      TCA.assets.rebuild();
      const index = layer.parts.indexOf(part);
      const merged = { ...M.newPart(created.get(part.assets.join('|')).id, part.x, part.y), uid: part.uid, height: part.height || containerH };
      layer.parts[index] = merged;
      for (const state of layer.states) {
        const o = state.parts && state.parts[part.uid];
        if (o && o.assets && o.assets.length) {
          o.texture = created.get(o.assets.join('|')).id;
          o.assets = [];
        }
      }
    });
    app().designsChanged(true);
    app().select({ type: 'part', uid: part.uid });
    app().toast(`${[...created.values()].map(c => c.id).join(', ')} als eigenes Design angelegt. Bearbeiten im Tab „Designs“; der Export teilt es wieder in Kacheln.`);
  }

  // ---------- library ----------

  function renderLibrarySources() {
    const select = $('librarySource');
    const current = select.value || 'all';
    select.innerHTML = '';
    select.append(h('option', { value: 'all', text: 'Alle' }), h('option', { value: 'designs', text: 'Eigene Designs' }));
    TCA.assets.packs.forEach((p, i) => select.append(h('option', { value: String(i), text: p.name })));
    select.value = [...select.options].some(o => o.value === current) ? current : 'all';
  }

  function renderLibrary() {
    const grid = $('libraryGrid');
    const entries = TCA.assets.list($('librarySearch').value, $('librarySource').value);
    grid.innerHTML = '';
    const pick = app().state.libraryPick;
    for (const entry of entries.slice(0, LIBRARY_LIMIT)) {
      const group = TCA.tiling.group(entry.id);
      const tile = h('div', {
        class: 'tex' + (entry.design ? ' design' : '') + (group ? ' grouped' : '') + (entry.id === pick ? ' selected' : ''),
        title: entry.id + (group ? `\nTeil von ${group.label} (${group.columns} × ${group.rows}); wird als ganzes Bild eingefügt` : ''),
        'data-id': entry.id,
        draggable: true,
        ondragstart: e => {
          e.dataTransfer.setData(TCA.editor.DRAG_TYPE, entry.id);
          e.dataTransfer.effectAllowed = 'copy';
          TCA.editor.setDragging(entry.id);
          TCA.assets.load(entry.id);
        },
        ondragend: () => TCA.editor.setDragging(null),
        onclick: () => pickTexture(entry.id),
        ondblclick: () => applyPick(entry.id)
      }, h('img', { src: TCA.assets.url(entry.id), loading: 'lazy', alt: '' }),
      group ? h('span', { class: 'group-badge', text: `${group.columns}×${group.rows}` }) : null);
      grid.append(tile);
    }
    $('libraryCount').textContent = entries.length > LIBRARY_LIMIT ? `${LIBRARY_LIMIT} von ${entries.length}` : `${entries.length}`;
    if (!TCA.assets.ids.length) {
      grid.append(h('div', { class: 'muted small', style: 'grid-column: 1 / -1; padding: 8px 0', text: 'Noch keine Texturen. Lade oben rechts ein Texture Pack oder lege im Tab „Designs“ eigene an.' }));
    }
    renderLibraryInfo();
  }

  function pickTexture(id) {
    app().state.libraryPick = id;
    for (const tile of $('libraryGrid').children) tile.classList.toggle('selected', tile.dataset.id === id);
    renderLibraryInfo();
    if (app().state.selection.type === 'emptySlot') renderInspector();
  }

  async function renderLibraryInfo() {
    const id = app().state.libraryPick;
    const info = $('libraryInfo');
    if (!id) return;
    const src = TCA.assets.source(id);
    const img = await TCA.assets.load(id);
    const origin = src ? (src.origin === 'design' ? 'eigenes Design' : src.pack.name) : 'fehlt';
    const group = TCA.tiling.group(id);
    const big = img && TCA.tiling.isBig({ w: img.naturalWidth, h: img.naturalHeight }) ? ' Größer als 256 px: bleibt im Editor ganz, der Export teilt sie.' : '';
    info.textContent = `${id} · ${img ? `${img.naturalWidth} × ${img.naturalHeight} px` : '?'} · ${origin}.` +
      (group ? ` Gehört zu ${group.label} (${group.columns} × ${group.rows}) und wird beim Ziehen als ganzes Bild eingefügt.` : ' Doppelklick setzt sie im ausgewählten Element ein.') + big;
  }

  /** Double-click in the library: puts the texture into the selected element. */
  function applyPick(id) {
    pickTexture(id);
    const screen = app().screen();
    const sel = app().state.selection;
    const found = sel.uid ? M.find(screen, sel.uid) : null;
    if (sel.type === 'item') {
      const item = app().state.project.items.find(i => i.uid === sel.uid);
      if (item) change(() => { item.texture = id; }, true);
      return;
    }
    if (sel.type === 'emptySlot') {
      TCA.editor.dropTexture(id, { x: M.slotX(sel.slot) + 9, y: M.slotY(sel.slot) + 9 }, 'button');
      return;
    }
    if (!found) return;
    change(() => {
      if (found.type === 'layer') found.element.texture = id;
      else if (found.type === 'slot') found.element.button = id;
      else if (found.type === 'part' && found.element.type !== 'tiles') found.element.texture = id;
      else if (found.type === 'text') found.element.font = id;
    }, true);
  }

  function renderDatalists() {
    const project = app().state.project;
    const assetList = $('assetIds');
    assetList.innerHTML = '';
    for (const id of TCA.assets.ids) assetList.append(h('option', { value: id }));
    const itemList = $('itemIds');
    itemList.innerHTML = '';
    const items = new Set(project.items.map(i => i.id));
    for (const id of TCA.assets.ids) if (id.startsWith('minecraft:item/')) items.add('minecraft:' + id.slice('minecraft:item/'.length));
    for (const id of items) itemList.append(h('option', { value: id }));
    let screens = $('screenIds');
    if (!screens) {
      screens = h('datalist', { id: 'screenIds' });
      document.body.append(screens);
    }
    screens.innerHTML = '';
    for (const s of project.screens) screens.append(h('option', { value: s.id }));
  }

  // ---------- problems ----------

  function renderProblems(problems) {
    const root = $('problems');
    root.innerHTML = '';
    const errors = problems.filter(p => p.severity === 'error').length;
    const warnings = problems.filter(p => p.severity === 'warn').length;
    $('problemCount').textContent = problems.length ? `${errors} Fehler · ${warnings} Warnungen` : '';
    if (!problems.length) {
      root.append(h('div', { class: 'all-good', text: '✓ Keine Probleme gefunden.' }));
      return;
    }
    const icon = { error: '✕', warn: '!', info: 'i' };
    for (const problem of problems) {
      root.append(h('div', {
        class: 'problem ' + problem.severity,
        onclick: () => {
          const t = problem.target;
          if (t.type === 'screen') app().select({ type: 'screen' });
          else app().select({ type: t.type, uid: t.uid });
        }
      }, h('span', { class: 'sev', text: icon[problem.severity] }), h('span', { text: problem.message })));
    }
  }

  function init() {
    $('addLayer').addEventListener('click', addLayer);
    $('addSlot').addEventListener('click', addSlot);
    $('addText').addEventListener('click', addText);
    $('addPart').addEventListener('click', addPart);
    $('addItem').addEventListener('click', addItem);
    $('librarySearch').addEventListener('input', renderLibrary);
    $('librarySource').addEventListener('change', renderLibrary);
  }

  return {
    h, init, renderTree, renderItems, renderInspector, renderLibrary, renderLibrarySources, renderDatalists, renderProblems,
    removeSelected, duplicateSelected, mergeTiles, thumb, dialogChoice,
    form: { row, text, textarea, number, choice, check, pair, asset, section, sizeInfo, editButton }
  };
})();

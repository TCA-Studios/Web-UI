'use strict';
window.TCA = window.TCA || {};

/**
 * Dialog tab: builds a `Dialog` of TCA-Core (Minecraft dialog screen, 1.21.6+) from texts, items, inputs and buttons.
 * The preview follows the layout of the game's dialog screen (title on top, body in the middle, buttons at the bottom)
 * without being pixel exact; all texts are translation keys with a preview text.
 */
TCA.dialogs = (() => {
  const M = TCA.model;
  const $ = id => document.getElementById(id);
  const app = () => TCA.app;
  const h = (...args) => TCA.panels.h(...args);
  const F = () => TCA.panels.form;
  const HEADER = 33;
  const FOOTER = 33;
  const SPACING = 10;
  const SPRITE = 'minecraft:gui/sprites/widget/';
  const ACTIONS = {
    none: 'Nur schließen',
    message: 'Nachricht senden',
    command: 'Befehl ausführen',
    open: 'Screen öffnen',
    dialog: 'Anderen Dialog öffnen',
    custom: 'Eigene Methode'
  };
  const TYPES = [['notice', 'Hinweis (ein Button)'], ['confirm', 'Bestätigung (Ja / Nein)'], ['actions', 'Aktionen (mehrere Buttons)']];
  const INPUT_LABELS = { text: 'Textfeld', bool: 'Häkchen', number: 'Schieberegler', options: 'Auswahl' };

  let canvas;
  let ctx;
  let sel = { type: 'dialog' };
  let hits = [];
  let hover = null;
  let scroll = 0;
  let maxScroll = 0;
  let resizing = null;
  let scrolledDialog = null;
  const HANDLE = 4;

  const dialog = () => app().dialog();

  function init() {
    canvas = $('dialogCanvas');
    ctx = canvas.getContext('2d');
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    window.addEventListener('pointermove', onDrag);
    window.addEventListener('pointerup', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('pointerleave', () => { hover = null; draw(); });
    $('dialogScreenSize').addEventListener('change', draw);
    $('dialogZoom').addEventListener('change', draw);
    $('dialogShowKeys').addEventListener('change', draw);
    $('dialogEmptyNew').addEventListener('click', () => { app().setTab('dialog'); document.getElementById('screenAdd').click(); });
    $('dialogWrap').addEventListener('keydown', onKey);
    canvas.addEventListener('dragover', ev => { if (ev.dataTransfer.types.includes(TCA.editor.DRAG_TYPE)) { ev.preventDefault(); ev.dataTransfer.dropEffect = 'copy'; } });
    canvas.addEventListener('drop', onDrop);
    const add = $('dialogAdd');
    const button = (text, title, fn) => h('button', { text, title, onclick: fn });
    add.append(
      h('div', { class: 'sub-title', text: 'Hinzufügen' }),
      button('+ Text', 'Absatz mit Text (message)', () => addBody('message')),
      button('+ Item', 'Item mit Beschreibung (item)', () => addBody('item')),
      button('+ Bild', 'Eigene Textur als Bild in eigener Zeile (image, über DialogImage)', () => addBody('image')),
      button('+ Hintergrund', 'Textur hinter Texten, Items und Eingaben (DialogImage mit background = true); nimmt die in der Bibliothek markierte Textur', addBackground),
      button('+ Textfeld', 'Eingabe von Text (text)', () => addInput('text')),
      button('+ Häkchen', 'Ja/Nein-Feld (bool)', () => addInput('bool')),
      button('+ Schieberegler', 'Zahl zwischen min und max (number)', () => addInput('number')),
      button('+ Auswahl', 'Eine von mehreren Optionen (options)', () => addInput('options')),
      button('+ Button', 'Button am Ende', addButton),
      button('+ Verlassen', 'Button zum Verlassen (nur bei Aktionen)', addExit)
    );
  }

  function reset() {
    sel = { type: 'dialog' };
    hover = null;
  }

  function show() {
    render({});
  }

  /** Called by the app after every change while the tab is visible. */
  function render(opts = {}) {
    const d = dialog();
    $('dialogEmpty').style.display = d ? 'none' : 'flex';
    canvas.style.display = d ? 'block' : 'none';
    if (d && sel.uid && !find(d, sel.uid)) sel = { type: 'dialog' };
    renderTree();
    if (opts.inspector !== false) renderInspector();
    renderProblems();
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

  /** The element with a uid and the list it lives in. */
  function find(d, uid) {
    for (const [type, list] of [['body', d.body], ['input', d.inputs], ['button', d.buttons]]) {
      const element = list.find(x => x.uid === uid);
      if (element) return { type, list, element };
    }
    if (d.exit && d.exit.uid === uid) return { type: 'button', list: null, element: d.exit, exit: true };
    return null;
  }

  // ---------- adding ----------

  function prefix(d) {
    return M.keyPrefix(d.id);
  }

  /**
   * Adds a background image at the top, with the texture marked in the library. A texture 2, 3 or 4 times as wide as a
   * container (a pack in higher pixel density) gets the matching smaller height.
   */
  function addBackground() {
    const d = dialog();
    if (!d) return;
    const existing = d.body.find(b => b.kind === 'image' && b.background);
    if (existing) { select({ type: 'body', uid: existing.uid }); app().toast('Der Dialog hat schon einen Hintergrund; die Textur änderst du im Inspektor.'); return; }
    const b = M.newDialogBody('image');
    b.background = true;
    const pick = app().state.libraryPick;
    if (pick) {
      b.texture = pick;
      const gui = TCA.assets.guiSize(pick);
      if (gui) {
        const factor = [2, 3, 4].find(k => Math.abs(gui.w - k * 176) <= 2) || 1;
        b.height = Math.min(256, Math.round(gui.h / factor));
      }
    }
    change(() => d.body.unshift(b), true);
    select({ type: 'body', uid: b.uid });
    app().toast(pick ? `Hintergrund ${pick} eingefügt (Höhe ${b.height}).` : 'Hintergrund eingefügt: wähle im Inspektor die Textur (oder markiere vorher eine in der Bibliothek).');
  }

  function addBody(kind) {
    const d = dialog();
    if (!d) return;
    const b = M.newDialogBody(kind);
    if (kind === 'message') b.key = M.uniqueName(prefix(d) + '.text', allKeys(d));
    change(() => d.body.push(b), true);
    select({ type: 'body', uid: b.uid });
  }

  function addInput(kind) {
    const d = dialog();
    if (!d) return;
    const name = { text: 'name', bool: 'aktiv', number: 'menge', options: 'wahl' }[kind];
    const key = M.uniqueName(name, d.inputs.map(i => i.key)).replace(/[^a-zA-Z0-9_]/g, '_');
    const input = M.newDialogInput(kind, key);
    input.labelKey = `${prefix(d)}.${key}`;
    input.labelPreview = key[0].toUpperCase() + key.slice(1);
    (input.options || []).forEach(o => { o.labelKey = `${prefix(d)}.${key}.${o.id}`; });
    change(() => d.inputs.push(input), true);
    select({ type: 'input', uid: input.uid });
  }

  function addButton() {
    const d = dialog();
    if (!d) return;
    const name = M.uniqueName('button', d.buttons.map(b => b.name));
    const b = { ...M.newDialogButton('Button'), name, labelKey: `${prefix(d)}.${name}` };
    change(() => {
      d.buttons.push(b);
      if (d.type === 'notice' && d.buttons.length > 1) d.type = d.buttons.length === 2 ? 'confirm' : 'actions';
      else if (d.type === 'confirm' && d.buttons.length > 2) d.type = 'actions';
    }, true);
    select({ type: 'button', uid: b.uid });
  }

  function addExit() {
    const d = dialog();
    if (!d) return;
    if (d.exit) { select({ type: 'button', uid: d.exit.uid }); return; }
    const b = { ...M.newDialogButton('Zurück', 'exit'), labelKey: `${prefix(d)}.back` };
    change(() => { d.exit = b; d.type = 'actions'; }, true);
    select({ type: 'button', uid: b.uid });
  }

  function allKeys(d) {
    return [d.titleKey, ...d.body.map(b => b.key || b.descriptionKey), ...d.inputs.map(i => i.labelKey), ...d.buttons.map(b => b.labelKey)].filter(Boolean);
  }

  // ---------- structure list ----------

  function renderTree() {
    const root = $('dialogTree');
    root.innerHTML = '';
    const d = dialog();
    if (!d) return;
    const node = (label, kind, target, actions) => h('div', {
      class: 'node' + (target && sel.uid === target.uid || (!target && sel.type === 'dialog') ? ' selected' : ''),
      onclick: () => select(target ? { type: kind, uid: target.uid } : { type: 'dialog' })
    }, h('span', { class: 'label', text: label }), actions || null);
    const mover = (list, item) => h('span', { class: 'move' },
      h('button', { text: '↑', title: 'Nach oben', onclick: e => { e.stopPropagation(); move(list, item, -1); } }),
      h('button', { text: '↓', title: 'Nach unten', onclick: e => { e.stopPropagation(); move(list, item, 1); } }),
      h('button', { class: 'danger-text', text: '×', title: 'Löschen', onclick: e => { e.stopPropagation(); remove(item.uid); } }));
    const text = (preview, key) => preview || key || '…';
    root.append(node(`▣ ${M.dialogClass(d)} · ${text(d.titlePreview, d.titleKey)}`, 'dialog', null));
    root.append(h('div', { class: 'node group', text: 'Inhalt' }));
    for (const b of d.body) {
      const label = b.kind === 'item' ? `◆ Item ${b.item}` : b.kind === 'image' ? `▧ ${b.background ? 'Hintergrund' : 'Bild'} ${b.texture ? M.baseName(b.texture) : '(leer)'} · ${b.height} px` : `¶ ${text(b.preview, b.key)}`;
      root.append(node(label, 'body', b, mover(d.body, b)));
    }
    if (!d.body.length) root.append(h('div', { class: 'muted small', style: 'padding: 2px 10px', text: 'leer' }));
    root.append(h('div', { class: 'node group', text: 'Eingaben' }));
    for (const i of d.inputs) root.append(node(`${INPUT_LABELS[i.kind]} „${i.key}“`, 'input', i, mover(d.inputs, i)));
    if (!d.inputs.length) root.append(h('div', { class: 'muted small', style: 'padding: 2px 10px', text: 'keine' }));
    root.append(h('div', { class: 'node group', text: `Buttons · ${TYPES.find(t => t[0] === d.type)[1]}` }));
    d.buttons.forEach((b, i) => {
      const role = d.type === 'confirm' ? (i === 0 ? 'Ja: ' : i === 1 ? 'Nein: ' : '(ungenutzt) ') : d.type === 'notice' && i > 0 ? '(ungenutzt) ' : '';
      root.append(node(`▭ ${role}${text(b.labelPreview, b.labelKey)}`, 'button', b, mover(d.buttons, b)));
    });
    if (d.exit) root.append(node(`⤺ Verlassen: ${text(d.exit.labelPreview, d.exit.labelKey)}${d.type !== 'actions' ? ' (nur bei Aktionen)' : ''}`, 'button', d.exit,
      h('span', { class: 'move' }, h('button', { class: 'danger-text', text: '×', onclick: e => { e.stopPropagation(); remove(d.exit.uid); } }))));
  }

  function move(list, item, delta) {
    const index = list.indexOf(item);
    const next = index + delta;
    if (next < 0 || next >= list.length) return;
    change(() => { list.splice(index, 1); list.splice(next, 0, item); });
  }

  function remove(uid) {
    const d = dialog();
    const found = find(d, uid);
    if (!found) return;
    change(() => {
      if (found.exit) d.exit = null;
      else found.list.splice(found.list.indexOf(found.element), 1);
    }, true);
    if (sel.uid === uid) select({ type: 'dialog' });
  }

  // ---------- inspector ----------

  function renderInspector() {
    const root = $('dialogInspector');
    root.innerHTML = '';
    const d = dialog();
    if (!d) return;
    const found = sel.uid ? find(d, sel.uid) : null;
    let nodes;
    if (!found) nodes = dialogInspector(d);
    else if (found.type === 'body') nodes = { item: itemInspector, image: imageInspector }[found.element.kind]?.(d, found.element) || messageInspector(d, found.element);
    else if (found.type === 'input') nodes = inputInspector(d, found.element);
    else nodes = buttonInspector(d, found.element, found.exit);
    root.append(...nodes.flat().filter(Boolean));
  }

  /** Key field plus preview text field; the preview is what the editor shows and what the translation file gets. */
  function keyRows(label, keyValue, previewValue, setKey, setPreview, area = false) {
    const f = F();
    return [
      f.row(label, f.text(keyValue, setKey, { placeholder: 'translation.key' })),
      f.row('Vorschau', area ? f.textarea(previewValue, v => setPreview(v)) : f.text(previewValue, setPreview, { placeholder: 'Text im Editor' }))
    ];
  }

  function dialogInspector(d) {
    const f = F();
    return [
      h('h3', { text: `Dialog ${M.dialogClass(d)}` }),
      f.row('ID', f.text(d.id, v => change(() => { d.id = v; }, true)), 'Nur für den Editor und als Basis der Keys; Dialoge werden nicht registriert.'),
      f.row('Klasse', f.text(d.className, v => change(() => { d.className = v; }, true), { placeholder: M.dialogClass({ ...d, className: '' }) })),
      f.row('Package', f.text(d.packageName, v => change(() => { d.packageName = v; }))),
      f.section('Titel'),
      ...keyRows('Titel-Key', d.titleKey, d.titlePreview, v => change(() => { d.titleKey = v; }, true), v => change(() => { d.titlePreview = v; })),
      f.section('Art'),
      f.row('Buttons', f.choice(d.type, TYPES, v => change(() => {
        d.type = v;
        if (v === 'confirm') while (d.buttons.length < 2) d.buttons.push({ ...M.newDialogButton(d.buttons.length ? 'Nein' : 'Ja'), labelKey: `${prefix(d)}.${d.buttons.length ? 'no' : 'yes'}` });
        if (v === 'notice' && !d.buttons.length) d.buttons.push({ ...M.newDialogButton('OK'), labelKey: `${prefix(d)}.ok` });
      }, true)), d.type === 'confirm' ? 'Erster Button = Ja, zweiter = Nein.' : d.type === 'notice' ? 'Nur der erste Button wird benutzt.' : 'Alle Buttons im Raster, optional ein Button zum Verlassen.'),
      d.type === 'actions' ? f.row('Spalten', f.number(d.columns, v => change(() => { d.columns = v; }), { min: 1, max: 6 })) : null,
      f.section('Verhalten'),
      f.row('Esc', f.check(d.canCloseWithEscape, v => change(() => { d.canCloseWithEscape = v; }), 'Esc schließt den Dialog')),
      f.row('Pause', f.choice(d.pause, [['default', 'Standard des Clients'], ['true', 'pausiert (Einzelspieler)'], ['false', 'pausiert nicht']], v => change(() => { d.pause = v; }))),
      f.row('Nach Klick', f.choice(d.afterAction, [['CLOSE', 'schließen'], ['NONE', 'offen lassen'], ['WAIT_FOR_RESPONSE', 'auf Antwort warten']], v => change(() => { d.afterAction = v; }))),
      h('div', { class: 'button-row' },
        h('button', { text: 'Leere Keys vergeben', title: `Füllt leere Übersetzungs-Keys mit ${prefix(d)}.…`, onclick: () => fillKeys(d) })),
      h('p', { class: 'muted small', text: `Öffnen im Code: ${M.dialogClass(d)}(player).open(). Im GUI-Tab gibt es die Slot-Aktion „Dialog öffnen“.` })
    ];
  }

  function fillKeys(d) {
    const p = prefix(d);
    change(() => {
      if (!d.titleKey) d.titleKey = `${p}.title`;
      d.body.forEach((b, i) => {
        if (b.kind === 'message' && !b.key) b.key = `${p}.text${i ? i + 1 : ''}`;
        if (b.kind === 'item' && b.descriptionPreview && !b.descriptionKey) b.descriptionKey = `${p}.item${i ? i + 1 : ''}`;
      });
      d.inputs.forEach(i => {
        if (!i.labelKey) i.labelKey = `${p}.${i.key}`;
        (i.options || []).forEach(o => { if (!o.labelKey) o.labelKey = `${p}.${i.key}.${o.id}`; });
      });
      [...d.buttons, ...(d.exit ? [d.exit] : [])].forEach((b, i) => { if (!b.labelKey) b.labelKey = `${p}.${b.name || 'button' + i}`; });
    }, true);
  }

  function messageInspector(d, b) {
    const f = F();
    return [
      h('h3', { text: 'Text (message)' }),
      ...keyRows('Key', b.key, b.preview, v => change(() => { b.key = v; }, true), v => change(() => { b.preview = v; }), true),
      f.row('Breite', f.number(b.width, v => change(() => { b.width = v; }), { min: 1, max: 1024 }), 'In Pixeln; längere Zeilen brechen um.'),
      removeRow(b.uid)
    ];
  }

  function imageInspector(d, b) {
    const f = F();
    const size = b.texture ? TCA.assets.guiSize(b.texture) : null;
    const width = size ? Math.round(size.w * b.height / size.h) : 0;
    const lines = b.background ? 'liegt hinter dem folgenden Inhalt' : `${Math.ceil(b.height / 9)} Textzeile(n) hoch`;
    return [
      h('h3', { text: b.background ? 'Hintergrund (image)' : 'Bild (image)' }),
      f.row('Textur', f.asset(b.texture, v => change(() => {
        b.texture = v;
        const gui = v ? TCA.assets.guiSize(v) : null;
        if (gui) b.height = Math.min(256, gui.h);
      }, true)), F().sizeInfo(b.texture)),
      f.row('Höhe', f.number(b.height, v => change(() => { b.height = v; }, true), { min: 1, max: 256 }),
        size ? `Im Spiel ${width} × ${b.height} px, ${lines}.` : 'Die Breite folgt dem Seitenverhältnis.'),
      f.row('Hintergrund', f.check(!!b.background, v => change(() => {
        b.background = v;
        if (v) { d.body.splice(d.body.indexOf(b), 1); d.body.unshift(b); }
      }, true), 'hinter Texten, Items und Eingaben'),
      'Steht dann ganz oben und nimmt nur eine Zeile ein; der folgende Inhalt liegt darauf. Buttons unten deckt er nicht ab.'),
      ...(size ? [h('div', { class: 'button-row' },
        h('button', { text: 'Höhe der PNG', title: 'Höhe der PNG geteilt durch die Pixeldichte des Packs', onclick: () => change(() => { b.height = Math.min(256, size.h); }, true) }),
        h('button', { text: '× 2', onclick: () => change(() => { b.height = Math.min(256, b.height * 2); }, true) }),
        h('button', { text: '÷ 2', onclick: () => change(() => { b.height = Math.max(1, Math.round(b.height / 2)); }, true) }))] : []),
      h('p', { class: 'muted small', text: 'Der Proxy baut das Bild als Schrift-Zeichen ins Resource Pack. Im Code entsteht dafür eine Klasse …Image : DialogImage(…), die du wie einen Screen registrierst; im Dialog steht image(…Image()). PNGs über 256 px teilt der Export in Kacheln nebeneinander. Ohne geladenes Pack fehlt das Bild einfach.' }),
      removeRow(b.uid)
    ];
  }

  function itemInspector(d, b) {
    const f = F();
    const project = app().state.project;
    return [
      h('h3', { text: 'Item (item)' }),
      f.row('Item', h('div', { class: 'asset-field' },
        TCA.panels.thumb(TCA.render.itemTexture(project, b.item)),
        f.text(b.item, v => change(() => { b.item = v; }, true), { list: 'itemIds', placeholder: 'minecraft:diamond' })),
      'Item des Spiels (minecraft:…) oder ein Custom Item des Projekts.'),
      f.row('Eigene Textur', f.asset(project.items.find(i => i.id === b.item)?.texture || '', v => change(() => {
        b.item = v ? TCA.editor.ensureItem(project, v, d.id.split(':')[0]) : 'minecraft:diamond';
      }, true), { placeholder: 'Textur aus der Bibliothek' }),
      'Legt dafür ein Custom Item an (oder nimmt das vorhandene). Minecraft zeigt es im Dialog 16 × 16 groß; das Item muss registriert sein (Registrierung.txt).'),
      f.row('Beschreibung', f.text(b.descriptionKey, v => change(() => { b.descriptionKey = v; }, true), { placeholder: 'Key, optional' })),
      b.descriptionKey ? f.row('Vorschau', f.text(b.descriptionPreview, v => change(() => { b.descriptionPreview = v; }))) : null,
      f.row('Anzeige', h('div', {},
        f.check(b.showDecorations, v => change(() => { b.showDecorations = v; }), 'Menge und Haltbarkeit'),
        f.check(b.showTooltip, v => change(() => { b.showTooltip = v; }), 'Tooltip beim Überfahren'))),
      f.row('Größe', f.pair(f.number(b.width, v => change(() => { b.width = v; }), { min: 1, max: 256 }), f.number(b.height, v => change(() => { b.height = v; }), { min: 1, max: 256 }), ['B', 'H'])),
      removeRow(b.uid)
    ];
  }

  function inputInspector(d, input) {
    const f = F();
    const common = [
      h('h3', { text: `${INPUT_LABELS[input.kind]} (${input.kind})` }),
      f.row('Schlüssel', f.text(input.key, v => change(() => { input.key = v; }, true)), `Im Code: response.${{ text: 'text', bool: 'bool', number: 'number', options: 'option' }[input.kind]}("${input.key}")`),
      ...keyRows('Label-Key', input.labelKey, input.labelPreview, v => change(() => { input.labelKey = v; }, true), v => change(() => { input.labelPreview = v; }))
    ];
    let extra = [];
    if (input.kind === 'text') {
      extra = [
        f.row('Startwert', f.text(input.initial, v => change(() => { input.initial = v; }))),
        f.row('Max. Länge', f.number(input.maxLength, v => change(() => { input.maxLength = v; }), { min: 1, max: 32767 })),
        f.row('Zeilen', f.number(input.maxLines, v => change(() => { input.maxLines = v; }), { min: 1, max: 16 }), 'Mehr als 1: mehrzeiliges Feld.'),
        f.row('Breite', f.number(input.width, v => change(() => { input.width = v; }), { min: 1, max: 1024 })),
        f.row('Label', f.check(input.labelVisible, v => change(() => { input.labelVisible = v; }), 'über dem Feld zeigen'))
      ];
    } else if (input.kind === 'bool') {
      extra = [f.row('Startwert', f.check(input.initial, v => change(() => { input.initial = v; }), 'angehakt'))];
    } else if (input.kind === 'number') {
      const num = (key, label) => f.row(label, h('input', {
        type: 'number', value: String(input[key] ?? ''), step: 'any',
        onchange: e => { const v = e.target.value === '' ? '' : Number(e.target.value); change(() => { input[key] = v; }); }
      }));
      extra = [
        num('min', 'Min'), num('max', 'Max'), num('initial', 'Startwert'), num('step', 'Schritt'),
        f.row('Breite', f.number(input.width, v => change(() => { input.width = v; }), { min: 1, max: 1024 })),
        f.row('Format', f.text(input.labelFormat, v => change(() => { input.labelFormat = v; }), { placeholder: 'options.generic_value' }), 'Optional: Key mit %s für Label und Wert.')
      ];
    } else if (input.kind === 'options') {
      extra = [
        f.row('Breite', f.number(input.width, v => change(() => { input.width = v; }), { min: 1, max: 1024 })),
        f.section('Optionen (ID · Key · Vorschau · Start)'),
        ...input.options.map((o, i) => h('div', { class: 'option-row' },
          f.text(o.id, v => change(() => { o.id = v; })),
          f.text(o.labelKey, v => change(() => { o.labelKey = v; }), { placeholder: 'key' }),
          f.text(o.labelPreview, v => change(() => { o.labelPreview = v; }), { placeholder: 'Vorschau' }),
          h('input', { type: 'radio', name: 'initial-' + input.uid, checked: o.initial, title: 'vorausgewählt', onchange: () => change(() => input.options.forEach(x => { x.initial = x === o; })) }),
          h('button', { class: 'icon danger-text', text: '×', onclick: () => change(() => input.options.splice(i, 1), true) }))),
        h('div', { class: 'button-row' }, h('button', {
          text: '+ Option', onclick: () => change(() => {
            const id = M.uniqueName('option', input.options.map(o => o.id));
            input.options.push({ uid: M.uid(), id, labelKey: `${prefix(d)}.${input.key}.${id}`, labelPreview: id, initial: false });
          }, true)
        }))
      ];
    }
    return [...common, ...extra, removeRow(input.uid)];
  }

  function buttonInspector(d, b, exit) {
    const f = F();
    const actionValue = () => {
      const set = v => change(() => { b.action.value = v; });
      switch (b.action.type) {
        case 'message': return f.row('Nachricht', f.text(b.action.value, set, { placeholder: '<green>Gespeichert!' }), 'MiniMessage.');
        case 'command': return f.row('Befehl', f.text(b.action.value, set, { placeholder: 'spawn' }), 'Ohne Schrägstrich.');
        case 'open': return f.row('Screen', f.text(b.action.value, set, { list: 'screenIds', placeholder: 'shop:menu' }));
        case 'dialog': return TCA.panels.dialogChoice(b.action.value, set);
        case 'custom': return f.row('Methode', f.text(b.action.value, set, { placeholder: 'save' }), 'Erzeugt private fun name(response: DialogResponse) {} mit allen Eingaben.');
        default: return null;
      }
    };
    return [
      h('h3', { text: exit ? 'Button zum Verlassen' : 'Button' }),
      ...keyRows('Label-Key', b.labelKey, b.labelPreview, v => change(() => { b.labelKey = v; }, true), v => change(() => { b.labelPreview = v; }, true)),
      f.row('Tooltip-Key', f.text(b.tooltipKey, v => change(() => { b.tooltipKey = v; }, true), { placeholder: 'optional' })),
      b.tooltipKey ? f.row('Tooltip', f.text(b.tooltipPreview, v => change(() => { b.tooltipPreview = v; }))) : null,
      f.row('Breite', f.number(b.width, v => change(() => { b.width = v; }), { min: 1, max: 1024 }), 'Standard 150.'),
      f.section('Aktion beim Klick'),
      f.row('Aktion', f.choice(b.action.type, Object.entries(ACTIONS), v => change(() => {
        b.action.type = v;
        if (v === 'custom' && !M.KOTLIN_ID_RE.test(b.action.value)) b.action.value = 'on' + (b.name || 'Click').replace(/^./, c => c.toUpperCase()).replace(/[^A-Za-z0-9_]/g, '');
      }, true)), 'Danach gilt „Nach Klick“ des Dialogs (Standard: schließen).'),
      actionValue(),
      removeRow(b.uid)
    ];
  }

  function removeRow(uid) {
    return h('div', { class: 'button-row' }, h('button', { class: 'danger-text', text: 'Löschen', onclick: () => remove(uid) }));
  }

  function renderProblems() {
    const root = $('dialogProblems');
    root.innerHTML = '';
    const d = dialog();
    const problems = d ? TCA.validate.checkDialog(app().state.project, d) : [];
    const errors = problems.filter(p => p.severity === 'error').length;
    $('dialogProblemCount').textContent = problems.length ? `${errors} Fehler · ${problems.length - errors} Hinweise` : '';
    if (!problems.length) { root.append(h('div', { class: 'all-good', text: d ? '✓ Keine Probleme gefunden.' : '' })); return; }
    const icon = { error: '✕', warn: '!', info: 'i' };
    for (const p of problems) {
      root.append(h('div', {
        class: 'problem ' + p.severity,
        onclick: () => select(p.target.uid ? { type: p.target.type, uid: p.target.uid } : { type: 'dialog' })
      }, h('span', { class: 'sev', text: icon[p.severity] }), h('span', { text: p.message })));
    }
  }

  // ---------- preview ----------

  function screenSize() {
    const [w, hh] = $('dialogScreenSize').value.split('x').map(Number);
    return { w, h: hh };
  }

  const label = (key, preview) => ($('dialogShowKeys').checked ? key || preview : preview || key) || '';

  /** Words that fit into a width, like the game's multi-line text. */
  function wrap(text, width) {
    const lines = [];
    for (const paragraph of String(text).split('\n')) {
      let line = '';
      for (const word of paragraph.split(' ')) {
        const next = line ? line + ' ' + word : word;
        if (line && TCA.font.measure(next, TCA.font.VANILLA, 8) > width) { lines.push(line); line = word; } else line = next;
      }
      lines.push(line);
    }
    return lines;
  }

  function shadowText(text, x, y, color = '#FFFFFF', align = 'LEFT') {
    TCA.font.draw(ctx, text, x + 1, y + 1, { color: '#3F3F3F', align });
    return TCA.font.draw(ctx, text, x, y, { color, align });
  }

  /** A widget sprite of the client jar drawn in two halves (like the game's 200 px sprites), or a plain bevel. */
  function widget(name, x, y, w, hh, fallback) {
    const img = TCA.assets.image(SPRITE + name);
    if (img) {
      const half = Math.min(w / 2, img.naturalWidth / 2);
      const sh = img.naturalHeight;
      ctx.drawImage(img, 0, 0, Math.ceil(half), sh, x, y, Math.ceil(half), hh);
      ctx.drawImage(img, img.naturalWidth - Math.floor(w - half), 0, Math.floor(w - half), sh, x + Math.ceil(half), y, Math.floor(w - half), hh);
      return;
    }
    fallback();
  }

  function button(text, x, y, w, highlighted) {
    widget(highlighted ? 'button_highlighted' : 'button', x, y, w, 20, () => {
      ctx.fillStyle = '#000000';
      ctx.fillRect(x, y, w, 20);
      ctx.fillStyle = highlighted ? '#8f9fd0' : '#6f6f6f';
      ctx.fillRect(x + 1, y + 1, w - 2, 18);
      ctx.fillStyle = highlighted ? '#c6d2ff' : '#a8a8a8';
      ctx.fillRect(x + 1, y + 1, w - 2, 1);
      ctx.fillStyle = '#4a4a4a';
      ctx.fillRect(x + 1, y + 18, w - 2, 1);
    });
    const max = w - 8;
    let shown = text;
    while (shown.length > 1 && TCA.font.measure(shown, TCA.font.VANILLA, 8) > max) shown = shown.slice(0, -2) + '…';
    shadowText(shown, x + Math.floor(w / 2), y + 6, '#FFFFFF', 'CENTER');
  }

  function draw() {
    const d = dialog();
    if (!canvas || !d || app().state.tab !== 'dialog') return;
    if (scrolledDialog !== d.uid) { scrolledDialog = d.uid; scroll = 0; }
    const size = screenSize();
    const zoom = Number($('dialogZoom').value) || 2;
    const dpr = window.devicePixelRatio || 1;
    canvas.style.width = size.w * zoom + 'px';
    canvas.style.height = size.h * zoom + 'px';
    canvas.width = Math.round(size.w * zoom * dpr);
    canvas.height = Math.round(size.h * zoom * dpr);
    ctx.setTransform(zoom * dpr, 0, 0, zoom * dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;
    hits = [];
    const W = size.w;
    const H = size.h;

    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#2b3b52');
    sky.addColorStop(1, '#1d2a1f');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(0, HEADER - 2, W, 1);
    ctx.fillRect(0, H - FOOTER + 1, W, 1);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(0, HEADER - 1, W, 1);
    ctx.fillRect(0, H - FOOTER + 2, W, 1);

    const title = shadowText(label(d.titleKey, d.titlePreview), Math.floor(W / 2), 12, '#FFFFFF', 'CENTER');
    hits.push({ type: 'dialog', uid: null, rect: { x: title.x - 4, y: 8, w: title.w + 8, h: 16 } });

    const project = app().state.project;
    const cx = Math.floor(W / 2);
    const buttonAt = (b, x, by) => {
      button(label(b.labelKey, b.labelPreview), x, by, b.width, hover && hover.uid === b.uid);
      hits.push({ type: 'button', uid: b.uid, rect: { x: x - 1, y: by - 1, w: b.width + 2, h: 22 } });
    };
    const footerY = H - FOOTER + 7;
    if (d.type === 'notice' && d.buttons[0]) buttonAt(d.buttons[0], cx - Math.floor(d.buttons[0].width / 2), footerY);
    else if (d.type === 'confirm' && d.buttons.length >= 2) {
      const [yes, no] = d.buttons;
      const total = yes.width + 8 + no.width;
      buttonAt(yes, cx - Math.floor(total / 2), footerY);
      buttonAt(no, cx - Math.floor(total / 2) + yes.width + 8, footerY);
    } else if (d.type === 'actions' && d.exit) buttonAt(d.exit, cx - Math.floor(d.exit.width / 2), footerY);

    const areaTop = HEADER;
    const areaBottom = H - FOOTER;
    const firstBodyHit = hits.length;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, areaTop, W, areaBottom - areaTop);
    ctx.clip();
    ctx.translate(0, -scroll);
    let y = HEADER + 8;
    for (const b of d.body) {
      if (b.kind === 'image') {
        const img = b.texture ? TCA.assets.image(b.texture) : null;
        const w = img ? Math.max(1, Math.round(img.naturalWidth * b.height / img.naturalHeight)) : b.height;
        const x = cx - Math.floor(w / 2);
        if (img) ctx.drawImage(img, x, y, w, b.height);
        else {
          ctx.fillStyle = '#ff00ff55';
          ctx.fillRect(x, y, w, b.height);
        }
        const hgt = Math.ceil(b.height / 9) * 9;
        hits.push({ type: 'body', uid: b.uid, rect: { x: x - 2, y: y - 2, w: w + 4, h: (b.background ? 9 : hgt) + 4 }, image: { x, y, w, h: b.height } });
        y += (b.background ? 9 : hgt) + SPACING;
      } else if (b.kind === 'item') {
        const desc = b.descriptionKey ? label(b.descriptionKey, b.descriptionPreview) : '';
        const descW = desc ? Math.min(200, TCA.font.measure(desc, TCA.font.VANILLA, 8)) : 0;
        const total = b.width + (desc ? 4 + descW : 0);
        const x = cx - Math.floor(total / 2);
        const texture = TCA.render.itemTexture(project, b.item);
        const img = texture ? TCA.assets.image(texture) : null;
        if (img) {
          const side = Math.min(img.naturalWidth, img.naturalHeight);
          ctx.drawImage(img, 0, 0, side, side, x + Math.floor((b.width - 16) / 2), y + Math.floor((b.height - 16) / 2), 16, 16);
        } else TCA.render.drawItem(ctx, project, b.item, x + Math.floor((b.width - 16) / 2), y + Math.floor((b.height - 16) / 2));
        let descH = 0;
        if (desc) {
          const lines = wrap(desc, 200);
          lines.forEach((line, i) => shadowText(line, x + b.width + 4, y + Math.max(0, Math.floor((b.height - lines.length * 9) / 2)) + i * 9));
          descH = lines.length * 9;
        }
        const hgt = Math.max(b.height, descH);
        hits.push({ type: 'body', uid: b.uid, rect: { x: x - 2, y: y - 2, w: total + 4, h: hgt + 4 } });
        y += hgt + SPACING;
      } else {
        const lines = wrap(label(b.key, b.preview), b.width);
        lines.forEach((line, i) => shadowText(line, cx, y + i * 9, '#FFFFFF', 'CENTER'));
        const hgt = Math.max(9, lines.length * 9);
        hits.push({ type: 'body', uid: b.uid, rect: { x: cx - Math.floor(b.width / 2) - 2, y: y - 2, w: b.width + 4, h: hgt + 3 } });
        y += hgt + SPACING;
      }
    }
    for (const input of d.inputs) {
      const top = y;
      const text = label(input.labelKey, input.labelPreview);
      if (input.kind === 'text') {
        const x = cx - Math.floor(input.width / 2);
        if (input.labelVisible) { shadowText(text, x, y, '#E0E0E0'); y += 11; }
        const fieldH = input.maxLines > 1 ? Math.min(input.maxLines, 8) * 9 + 11 : 20;
        widget('text_field', x, y, input.width, fieldH, () => {
          ctx.fillStyle = '#A0A0A0';
          ctx.fillRect(x, y, input.width, fieldH);
          ctx.fillStyle = '#000000';
          ctx.fillRect(x + 1, y + 1, input.width - 2, fieldH - 2);
        });
        if (input.initial) shadowText(input.initial, x + 4, y + 6, '#E0E0E0');
        y += fieldH;
        hits.push({ type: 'input', uid: input.uid, rect: { x: x - 2, y: top - 2, w: input.width + 4, h: y - top + 4 } });
      } else if (input.kind === 'bool') {
        const width = 17 + 4 + TCA.font.measure(text, TCA.font.VANILLA, 8);
        const x = cx - Math.floor(width / 2);
        const sprite = TCA.assets.image(SPRITE + (input.initial ? 'checkbox_selected' : 'checkbox'));
        if (sprite) ctx.drawImage(sprite, x, y, 17, 17);
        else {
          ctx.fillStyle = '#A0A0A0'; ctx.fillRect(x, y, 17, 17);
          ctx.fillStyle = '#000000'; ctx.fillRect(x + 1, y + 1, 15, 15);
          if (input.initial) { ctx.fillStyle = '#FFFFFF'; ctx.fillRect(x + 4, y + 4, 9, 9); }
        }
        shadowText(text, x + 21, y + 5, '#E0E0E0');
        y += 17;
        hits.push({ type: 'input', uid: input.uid, rect: { x: x - 2, y: top - 2, w: width + 4, h: 21 } });
      } else if (input.kind === 'number') {
        const x = cx - Math.floor(input.width / 2);
        widget('slider', x, y, input.width, 20, () => { ctx.fillStyle = '#1e1e1e'; ctx.fillRect(x, y, input.width, 20); });
        const min = Number(input.min) || 0;
        const max = Number(input.max) || 1;
        const value = input.initial === '' || input.initial == null ? min : Number(input.initial);
        const t = max > min ? Math.max(0, Math.min(1, (value - min) / (max - min))) : 0;
        const hx = x + Math.round(t * (input.width - 8));
        const handle = TCA.assets.image(SPRITE + 'slider_handle');
        if (handle) ctx.drawImage(handle, hx, y, 8, 20);
        else { ctx.fillStyle = '#c0c0c0'; ctx.fillRect(hx, y, 8, 20); }
        const shown = Number.isInteger(value) ? String(value) : value.toFixed(1);
        shadowText(`${text}: ${shown}`, cx, y + 6, '#FFFFFF', 'CENTER');
        y += 20;
        hits.push({ type: 'input', uid: input.uid, rect: { x: x - 2, y: top - 2, w: input.width + 4, h: 24 } });
      } else {
        const x = cx - Math.floor(input.width / 2);
        const chosen = input.options.find(o => o.initial) || input.options[0];
        button(`${text}: ${chosen ? label(chosen.labelKey, chosen.labelPreview) : '—'}`, x, y, input.width, hover && hover.uid === input.uid);
        y += 20;
        hits.push({ type: 'input', uid: input.uid, rect: { x: x - 2, y: top - 2, w: input.width + 4, h: 24 } });
      }
      y += SPACING;
    }

    if (d.type === 'actions') {
      const columns = Math.max(1, d.columns);
      for (let i = 0; i < d.buttons.length; i += columns) {
        const row = d.buttons.slice(i, i + columns);
        const total = row.reduce((sum, b) => sum + b.width, 0) + (row.length - 1) * 2;
        let x = cx - Math.floor(total / 2);
        for (const b of row) { buttonAt(b, x, y); x += b.width + 2; }
        y += 22;
      }
    }
    ctx.restore();

    // Body hits move with the scroll offset; those outside the scroll area cannot be clicked.
    const bodyHits = hits.splice(firstBodyHit);
    for (const hit of bodyHits) {
      hit.rect = { ...hit.rect, y: hit.rect.y - scroll };
      if (hit.image) hit.image = { ...hit.image, y: hit.image.y - scroll };
      const top = Math.max(hit.rect.y, areaTop);
      const bottom = Math.min(hit.rect.y + hit.rect.h, areaBottom);
      if (bottom > top) hits.push({ ...hit, rect: { ...hit.rect, y: top, h: bottom - top } });
    }
    maxScroll = Math.max(0, y - areaBottom + 4);
    if (scroll > maxScroll) { scroll = maxScroll; draw(); return; }
    if (maxScroll > 0) {
      const track = areaBottom - areaTop;
      const thumb = Math.max(12, Math.round(track * track / (track + maxScroll)));
      const thumbY = areaTop + Math.round((track - thumb) * scroll / maxScroll);
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fillRect(W - 6, areaTop, 6, track);
      ctx.fillStyle = '#C0C0C0';
      ctx.fillRect(W - 6, thumbY, 6, thumb);
      ctx.fillStyle = '#808080';
      ctx.fillRect(W - 1, thumbY, 1, thumb);
      ctx.fillRect(W - 6, thumbY + thumb - 1, 6, 1);
    }

    const selected = hits.find(x => (sel.uid ? x.uid === sel.uid : x.type === 'dialog'));
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const s = zoom * dpr;
    const frame = (r, color, dashed) => {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2 * dpr;
      if (dashed) ctx.setLineDash([5 * dpr, 3 * dpr]);
      ctx.strokeRect(Math.round(r.x * s), Math.round(r.y * s), Math.round(r.w * s), Math.round(r.h * s));
      ctx.restore();
    };
    if (hover && (!selected || hover.uid !== selected.uid)) frame(hover.rect, '#ffffff66', true);
    if (selected) frame(selected.rect, '#4fb3ff', false);
    const handle = imageHandle();
    if (handle) {
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#4fb3ff';
      ctx.lineWidth = 1 * dpr;
      ctx.fillRect(Math.round(handle.x * s), Math.round(handle.y * s), Math.round(handle.w * s), Math.round(handle.h * s));
      ctx.strokeRect(Math.round(handle.x * s), Math.round(handle.y * s), Math.round(handle.w * s), Math.round(handle.h * s));
    }
    $('dialogStatus').textContent = `${W} × ${H} GUI-Pixel · ${d.body.length} Inhalte, ${d.inputs.length} Eingaben, ${d.buttons.length} Buttons` +
      (maxScroll ? ` · Inhalt ${maxScroll} px länger als der Bildschirm: Mausrad scrollt (im Spiel genauso)` : '') +
      ' · Klick wählt aus, Bild-Griff ändert die Größe, Entf löscht, Pfeil hoch/runter ändert die Reihenfolge';
  }

  function pointOf(ev) {
    const rect = canvas.getBoundingClientRect();
    const zoom = Number($('dialogZoom').value) || 2;
    return { x: (ev.clientX - rect.left) / zoom, y: (ev.clientY - rect.top) / zoom };
  }

  const hitAt = p => [...hits].reverse().find(x => p.x >= x.rect.x && p.y >= x.rect.y && p.x < x.rect.x + x.rect.w && p.y < x.rect.y + x.rect.h) || null;

  /**
   * A texture from the library: on an item it replaces that item's texture, elsewhere it becomes a new item in the
   * content, placed by height. Textures that are not vanilla items become custom items of the project.
   */
  async function onDrop(ev) {
    const id = ev.dataTransfer.getData(TCA.editor.DRAG_TYPE);
    TCA.editor.setDragging(null);
    const d = dialog();
    if (!id || !d) return;
    ev.preventDefault();
    await TCA.assets.load(id);
    const project = app().state.project;
    const p = pointOf(ev);
    const hit = hitAt(p);
    const target = hit && hit.type === 'body' ? d.body.find(b => b.uid === hit.uid && b.kind !== 'message') : null;
    const size = TCA.assets.guiSize(id) || { w: 16, h: 16 };
    const asItem = target ? target.kind === 'item' : /(^|\/)(item|items)\//.test(id.split(':')[1] || '') || (size.w <= 16 && size.h <= 16);
    let uid = target ? target.uid : null;
    change(() => {
      if (target && target.kind === 'image') { target.texture = id; return; }
      const item = asItem ? TCA.editor.ensureItem(project, id, d.id.split(':')[0]) : '';
      if (target) { target.item = item; return; }
      const b = M.newDialogBody(asItem ? 'item' : 'image');
      if (asItem) b.item = item;
      else { b.texture = id; b.height = Math.min(256, size.h); }
      const index = hits.filter(x => x.type === 'body' && x.rect.y + x.rect.h / 2 < p.y).length;
      d.body.splice(Math.min(index, d.body.length), 0, b);
      uid = b.uid;
    }, true);
    select({ type: 'body', uid });
    const custom = asItem ? project.items.find(i => i.texture === id) : null;
    app().toast(!asItem ? `${id} ist als Bild im Dialog (${Math.min(256, size.h)} px hoch). Die Höhe änderst du im Inspektor.`
      : custom ? `${id} ist als Custom Item ${custom.id} im Dialog. Es erscheint 16 × 16 groß; registriere das Item (Registrierung.txt).` : `${id} ist im Dialog.`);
  }

  /** The resize handle of the selected image (bottom right corner), in GUI pixels, or null. */
  function imageHandle() {
    const hit = sel.uid ? hits.find(x => x.uid === sel.uid && x.image) : null;
    if (!hit) return null;
    const r = hit.image;
    return { x: r.x + r.w - HANDLE / 2, y: r.y + r.h - HANDLE / 2, w: HANDLE, h: HANDLE };
  }

  function onDown(ev) {
    $('dialogWrap').focus({ preventScroll: true });
    const p = pointOf(ev);
    const handle = imageHandle();
    if (handle && p.x >= handle.x - 1 && p.y >= handle.y - 1 && p.x < handle.x + handle.w + 1 && p.y < handle.y + handle.h + 1) {
      const b = find(dialog(), sel.uid)?.element;
      if (b) {
        resizing = { b, start: p, height: b.height, began: false };
        ev.preventDefault();
        return;
      }
    }
    const hit = hitAt(p);
    select(hit && hit.uid ? { type: hit.type, uid: hit.uid } : { type: 'dialog' });
  }

  /** Dragging the handle changes the height of the image (1 to 256 px, the largest glyph); the width follows. */
  function onDrag(ev) {
    if (!resizing) return;
    const p = pointOf(ev);
    const next = Math.max(1, Math.min(256, Math.round(resizing.height + (p.y - resizing.start.y))));
    if (next === resizing.b.height) return;
    if (!resizing.began) { app().beginChange(); resizing.began = true; }
    resizing.b.height = next;
    draw();
  }

  function onUp() {
    if (!resizing) return;
    const done = resizing;
    resizing = null;
    if (done.began) {
      app().changed({});
      if (done.b.height === 256) app().toast('256 px ist die größte Höhe: Minecraft-Schriftzeichen können nicht höher sein.');
    }
  }

  function onWheel(ev) {
    if (!maxScroll) return;
    ev.preventDefault();
    scroll = Math.max(0, Math.min(maxScroll, scroll + Math.sign(ev.deltaY) * 18));
    draw();
  }

  function onMove(ev) {
    const p = pointOf(ev);
    const handle = imageHandle();
    canvas.style.cursor = handle && p.x >= handle.x - 1 && p.y >= handle.y - 1 && p.x < handle.x + handle.w + 1 && p.y < handle.y + handle.h + 1 ? 'nwse-resize' : '';
    const hit = hitAt(p);
    if (hit !== hover && (!hit || !hover || hit.uid !== hover.uid)) { hover = hit; draw(); }
  }

  function onKey(ev) {
    const d = dialog();
    if (!d || !sel.uid || ev.target !== $('dialogWrap')) return;
    const found = find(d, sel.uid);
    if (!found) return;
    if (ev.key === 'Delete' || ev.key === 'Backspace') { ev.preventDefault(); remove(sel.uid); return; }
    if ((ev.key === 'ArrowUp' || ev.key === 'ArrowDown') && found.list) {
      ev.preventDefault();
      move(found.list, found.element, ev.key === 'ArrowUp' ? -1 : 1);
    }
  }

  return { init, reset, show, render, draw };
})();

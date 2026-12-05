'use strict';
window.TCA = window.TCA || {};

/** Application state, undo/redo, persistence, top bar, pack manager, code tab and exports. */
TCA.app = (() => {
  const M = TCA.model;
  const $ = id => document.getElementById(id);
  const h = (...args) => TCA.panels.h(...args);
  const UNDO_LIMIT = 200;

  const state = {
    project: M.newProject(),
    screenIndex: 0,
    dialogIndex: 0,
    cursorIndex: 0,
    lastKind: 'screens',
    selection: { type: 'screen' },
    libraryPick: null,
    tab: 'editor',
    view: { zoom: 3, dpr: 1, vanilla: true, inventory: true, grid: true, items: true, dropMode: 'auto' },
    codeFile: null
  };
  let undoStack = [];
  let redoStack = [];
  let renderQueued = false;
  let saveTimer = null;
  let toastTimer = null;

  const screen = () => state.project.screens[state.screenIndex] || state.project.screens[0];
  const dialog = () => state.project.dialogs[state.dialogIndex] || state.project.dialogs[0] || null;
  const cursor = () => state.project.cursors[state.cursorIndex] || state.project.cursors[0] || null;

  /** The kinds of documents a project holds: one picker in the top bar serves the tab that shows them. */
  const KINDS = {
    screens: { tab: 'editor', label: 'Screen', index: 'screenIndex', klass: s => M.screenClass(s), create: id => M.newScreen(id), suffix: 'menu', pkg: 'screen' },
    dialogs: { tab: 'dialog', label: 'Dialog', index: 'dialogIndex', klass: d => M.dialogClass(d), create: id => M.newDialog(id), suffix: 'dialog', pkg: 'dialog' },
    cursors: { tab: 'cursor', label: 'Cursor-UI', index: 'cursorIndex', klass: c => M.cursorClass(c), create: id => M.newCursor(id), suffix: 'cursor', pkg: 'cursor' }
  };
  const kindOfTab = tab => Object.keys(KINDS).find(k => KINDS[k].tab === tab) || state.lastKind;

  // ---------- undo / change pipeline ----------

  function snapshot() {
    const p = state.project;
    return JSON.stringify({
      screens: p.screens, items: p.items, dialogs: p.dialogs, cursors: p.cursors,
      screenIndex: state.screenIndex, dialogIndex: state.dialogIndex, cursorIndex: state.cursorIndex
    });
  }

  function beginChange() {
    undoStack.push(snapshot());
    if (undoStack.length > UNDO_LIMIT) undoStack.shift();
    redoStack = [];
  }

  /** Applies a change with an undo step. `opts.inspector === false` keeps the inspector (the user is typing in it). */
  function commit(fn, opts = {}) {
    beginChange();
    fn();
    changed(opts);
  }

  function restore(json) {
    const data = JSON.parse(json);
    state.project.screens = data.screens;
    state.project.items = data.items;
    state.project.dialogs = data.dialogs || [];
    state.project.cursors = data.cursors || [];
    state.screenIndex = Math.min(data.screenIndex, data.screens.length - 1);
    state.dialogIndex = Math.max(0, Math.min(data.dialogIndex || 0, state.project.dialogs.length - 1));
    state.cursorIndex = Math.max(0, Math.min(data.cursorIndex || 0, state.project.cursors.length - 1));
    const sel = state.selection;
    if (sel.uid && !M.find(screen(), sel.uid) && !state.project.items.some(i => i.uid === sel.uid)) state.selection = { type: 'screen' };
    changed({});
  }

  function undo() {
    if (!undoStack.length) return;
    redoStack.push(snapshot());
    restore(undoStack.pop());
  }

  function redo() {
    if (!redoStack.length) return;
    undoStack.push(snapshot());
    restore(redoStack.pop());
  }

  /** Refreshes everything that depends on the project. `quick` skips the slower panels while dragging. */
  function changed(opts = {}) {
    renderScreenPicker();
    syncToolbar();
    TCA.panels.renderTree();
    TCA.panels.renderItems();
    if (opts.inspector !== false) TCA.panels.renderInspector();
    requestRender();
    if (state.tab === 'dialog') TCA.dialogs.render(opts);
    if (state.tab === 'cursor') TCA.cursors.render(opts);
    if (!opts.quick) {
      validate();
      TCA.panels.renderDatalists();
      if (state.tab === 'code') renderCode();
    }
    $('undoBtn').disabled = !undoStack.length;
    $('redoBtn').disabled = !redoStack.length;
    scheduleSave();
  }

  function validate() {
    const problems = [...TCA.validate.check(state.project, screen()), ...TCA.validate.checkItems(state.project)];
    TCA.panels.renderProblems(problems);
    return problems;
  }

  function select(selection) {
    state.selection = selection;
    TCA.panels.renderTree();
    TCA.panels.renderItems();
    TCA.panels.renderInspector();
    requestRender();
  }

  function requestRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      if (state.tab === 'editor') TCA.editor.draw();
      if (state.tab === 'cursor') TCA.cursors.draw();
      if (state.tab === 'dialog') TCA.dialogs.draw();
    });
  }

  /** Called by the designer after a design changed: the library and the editor show it at once. */
  function designsChanged(structural = false) {
    if (structural) TCA.assets.rebuild();
    TCA.panels.renderLibrarySources();
    TCA.panels.renderLibrary();
    TCA.panels.renderDatalists();
    requestRender();
    scheduleSave();
    if (structural) validate();
  }

  // ---------- persistence ----------

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 500);
  }

  async function save() {
    try {
      await TCA.store.set('project', { project: state.project, screenIndex: state.screenIndex, dialogIndex: state.dialogIndex, cursorIndex: state.cursorIndex, view: state.view });
    } catch (error) {
      toast('Automatisches Speichern fehlgeschlagen: ' + error.message, true);
    }
  }

  async function savePacks() {
    try {
      await TCA.store.set('packs', await TCA.assets.serializePacks());
    } catch (error) {
      toast('Packs konnten nicht im Browser gespeichert werden: ' + error.message, true);
    }
  }

  function loadProject(project, screenIndex = 0, indices = {}) {
    state.project = M.migrate(project);
    state.screenIndex = Math.min(screenIndex, state.project.screens.length - 1);
    state.dialogIndex = Math.max(0, Math.min(indices.dialogIndex || 0, state.project.dialogs.length - 1));
    state.cursorIndex = Math.max(0, Math.min(indices.cursorIndex || 0, state.project.cursors.length - 1));
    TCA.dialogs.reset();
    TCA.cursors.reset();
    state.selection = { type: 'screen' };
    undoStack = [];
    redoStack = [];
    TCA.designer.reset();
    TCA.assets.rebuild();
    designsChanged(false);
    changed({});
    if (state.tab === 'designer') TCA.designer.show();
  }

  // ---------- screens ----------

  function pickerKind() {
    return state.tab === 'designer' ? 'screens' : kindOfTab(state.tab);
  }

  function renderScreenPicker() {
    const kind = pickerKind();
    const info = KINDS[kind];
    const list = state.project[kind];
    const select = $('screenSelect');
    $('screenLabel').textContent = info.label;
    select.innerHTML = '';
    if (!list.length) select.append(h('option', { value: '-1', text: `— noch kein ${info.label} —` }));
    list.forEach((d, i) => select.append(h('option', { value: String(i), text: `${info.klass(d)} (${d.id})` })));
    select.value = list.length ? String(state[info.index]) : '-1';
    $('screenDuplicate').disabled = !list.length;
    $('screenDelete').disabled = kind === 'screens' ? list.length < 2 : !list.length;
  }

  function switchScreen(index) {
    const kind = pickerKind();
    if (index < 0) return;
    state[KINDS[kind].index] = index;
    if (kind === 'screens') state.selection = { type: 'screen' };
    if (kind === 'dialogs') TCA.dialogs.reset();
    if (kind === 'cursors') TCA.cursors.reset();
    changed({});
  }

  /** Package for a new document: next to the screens, e.g. `de.example.plugin.dialog`. */
  function packageFor(kind) {
    return screen().packageName.replace(/\.screen$/, '') + '.' + KINDS[kind].pkg;
  }

  async function addScreen() {
    const kind = pickerKind();
    const info = KINDS[kind];
    const list = state.project[kind];
    const ns = screen().id.split(':')[0];
    const id = await prompt(`Neuer ${info.label}`, `Asset-ID (namespace:pfad):`, M.uniqueName(`${ns}:${info.suffix}`, list.map(d => d.id)));
    if (!id) return;
    if (!M.ASSET_RE.test(id)) { toast('Ungültige ID: namespace:pfad mit Kleinbuchstaben.', true); return; }
    commit(() => {
      const created = info.create(id);
      created.packageName = kind === 'screens' ? screen().packageName : packageFor(kind);
      list.push(created);
      state[info.index] = list.length - 1;
    });
    if (kind === 'screens') state.selection = { type: 'screen' };
    if (kind === 'dialogs') TCA.dialogs.reset();
    if (kind === 'cursors') TCA.cursors.reset();
    changed({});
  }

  function duplicateScreen() {
    const kind = pickerKind();
    const info = KINDS[kind];
    const list = state.project[kind];
    if (!list.length) return;
    commit(() => {
      const copy = M.cloneFresh(list[state[info.index]]);
      copy.id = M.uniqueName(copy.id + '_copy', list.map(d => d.id));
      copy.className = '';
      list.splice(state[info.index] + 1, 0, copy);
      state[info.index]++;
    });
  }

  async function deleteScreen() {
    const kind = pickerKind();
    const info = KINDS[kind];
    const list = state.project[kind];
    if (kind === 'screens' ? list.length < 2 : !list.length) return;
    const current = list[state[info.index]];
    const ok = await confirm(`${info.label} ${current.id} löschen?`, 'Mit Rückgängig (Strg+Z) lässt er sich wiederherstellen.');
    if (!ok) return;
    commit(() => {
      list.splice(state[info.index], 1);
      state[info.index] = Math.max(0, state[info.index] - 1);
      if (kind === 'screens') state.selection = { type: 'screen' };
    });
  }

  // ---------- tabs and toolbar ----------

  function setTab(tab) {
    if (state.tab === 'designer' && tab !== 'designer') TCA.designer.save();
    state.tab = tab;
    if (KINDS[kindOfTab(tab)].tab === tab) state.lastKind = kindOfTab(tab);
    for (const button of document.querySelectorAll('.tabs button')) button.classList.toggle('active', button.dataset.tab === tab);
    for (const section of document.querySelectorAll('.tab')) section.classList.toggle('active', section.id === 'tab-' + tab);
    const library = $('libraryPanel');
    const home = $({ cursor: 'cursorLibrarySlot', dialog: 'dialogLibrarySlot' }[tab] || 'editorLibrarySlot');
    if (library.parentNode !== home) home.append(library);
    $('screenPicker').style.visibility = tab === 'code' ? 'hidden' : '';
    renderScreenPicker();
    if (tab === 'editor') requestRender();
    if (tab === 'designer') TCA.designer.show();
    if (tab === 'dialog') TCA.dialogs.show();
    if (tab === 'cursor') TCA.cursors.show();
    if (tab === 'code') renderCode();
  }

  function syncToolbar() {
    $('rowsSelect').value = String(screen().rows);
    $('zoomSelect').value = String(state.view.zoom);
    $('viewVanilla').checked = state.view.vanilla;
    $('viewInventory').checked = !screen().hidePlayerInventory;
    $('viewGrid').checked = state.view.grid;
    $('viewItems').checked = state.view.items;
    $('dropMode').value = state.view.dropMode;
  }

  function bindToolbar() {
    $('rowsSelect').addEventListener('change', e => commit(() => { screen().rows = Number(e.target.value); }));
    $('zoomSelect').addEventListener('change', e => { state.view.zoom = Number(e.target.value); requestRender(); scheduleSave(); });
    const toggle = (id, key) => $(id).addEventListener('change', e => { state.view[key] = e.target.checked; requestRender(); scheduleSave(); });
    toggle('viewVanilla', 'vanilla');
    $('viewInventory').addEventListener('change', e => commit(() => { screen().hidePlayerInventory = !e.target.checked; }));
    toggle('viewGrid', 'grid');
    toggle('viewItems', 'items');
    $('dropMode').addEventListener('change', e => { state.view.dropMode = e.target.value; scheduleSave(); });
  }

  // ---------- packs ----------

  function renderPacks() {
    const list = $('packList');
    list.innerHTML = '';
    if (!TCA.assets.packs.length) list.append(h('div', { class: 'muted', text: 'Noch kein Pack geladen.' }));
    TCA.assets.packs.forEach((pack, index) => {
      list.append(h('div', { class: 'pack' },
        h('span', { class: 'name', text: pack.name, title: pack.name }),
        h('span', { class: 'muted small', text: `${pack.textures.size} Texturen` }),
        densityChoice(pack, index),
        h('button', { class: 'icon', text: '↑', title: 'Weiter nach hinten (wird überschrieben)', disabled: index === 0, onclick: () => movePack(index, -1) }),
        h('button', { class: 'icon', text: '↓', title: 'Weiter nach vorne (überschreibt)', disabled: index === TCA.assets.packs.length - 1, onclick: () => movePack(index, 1) }),
        h('button', { class: 'icon danger-text', text: '×', title: 'Entfernen', onclick: () => removePack(index) })));
    });
  }

  /** Select for the pixel density of a pack: how many texture pixels make one GUI pixel. */
  function densityChoice(pack, index) {
    const select = h('select', { class: 'density', title: 'Pixeldichte: wie viele Textur-Pixel ein GUI-Pixel ergeben. Packs in doppelter Auflösung (z. B. LazyMC) haben 2×.' },
      ...[1, 2, 3, 4].map(d => h('option', { value: String(d), text: d === 1 ? '1× Dichte' : `${d}× Dichte` })));
    select.value = String(pack.density || 1);
    select.addEventListener('change', () => {
      TCA.assets.setDensity(index, Number(select.value));
      const count = applyDensity(pack);
      packsChanged();
      toast(`${pack.name}: Pixeldichte ${select.value}×.` + (count ? ` ${count} Element(e) mit Höhe 0 auf die GUI-Größe gesetzt.` : ''));
    });
    return select;
  }

  /**
   * After a density change: layers, parts and slot buttons with a texture of this pack and no own height get the GUI
   * height, so the preview and the exported code show the texture in GUI pixels.
   */
  function applyDensity(pack) {
    const own = id => id && pack.textures.has(id) && TCA.assets.source(id)?.pack === pack;
    let count = 0;
    commit(() => {
      for (const screen of state.project.screens) for (const layer of screen.layers) {
        if (own(layer.texture) && !layer.height && TCA.assets.defaultHeight(layer.texture)) { layer.height = TCA.assets.defaultHeight(layer.texture); count++; }
        for (const part of layer.parts) {
          if (part.type === 'part' && own(part.texture) && !part.height && TCA.assets.defaultHeight(part.texture)) { part.height = TCA.assets.defaultHeight(part.texture); count++; }
        }
      }
    });
    return count;
  }

  function packsChanged() {
    renderPacks();
    TCA.panels.renderLibrarySources();
    TCA.panels.renderLibrary();
    changed({});
    savePacks();
  }

  function movePack(index, delta) {
    TCA.assets.movePack(index, delta);
    packsChanged();
  }

  function removePack(index) {
    TCA.assets.removePack(index);
    packsChanged();
  }

  async function importZips(files) {
    for (const file of files) {
      $('packProgress').textContent = `${file.name} wird gelesen …`;
      try {
        const textures = await TCA.assets.readZip(file, msg => { $('packProgress').textContent = `${file.name}: ${msg}`; });
        if (!textures.size) { toast(`${file.name} enthält keine Texturen unter assets/<namespace>/textures/.`, true); continue; }
        TCA.assets.addPack(file.name, textures);
        toast(`${file.name}: ${textures.size} Texturen geladen.`);
      } catch (error) {
        toast(`${file.name}: ${error.message}`, true);
      }
    }
    $('packProgress').textContent = '';
    packsChanged();
  }

  function importFolder(files) {
    const list = [...files];
    if (!list.length) return;
    const textures = TCA.assets.readFolder(list);
    const root = (list[0].webkitRelativePath || '').split('/')[0] || 'Ordner';
    if (!textures.size) { toast('Im Ordner liegen keine Texturen unter <namespace>/textures/.', true); return; }
    TCA.assets.addPack(root + '/', textures);
    toast(`${root}: ${textures.size} Texturen geladen.`);
    packsChanged();
  }

  // ---------- project files ----------

  function download(name, blob) {
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  function saveProjectFile() {
    const name = (screen().id.split(':')[0] || 'projekt') + '.tcaui.json';
    const json = JSON.stringify({ format: 'tca-ui-editor', ...state.project }, null, 2);
    download(name, new Blob([json], { type: 'application/json' }));
  }

  async function openProjectFile(file) {
    try {
      const data = JSON.parse(await file.text());
      if (!data.screens) throw new Error('Keine Projektdatei des TCA-UI Editors.');
      state.dialogIndex = 0;
      state.cursorIndex = 0;
      loadProject(data);
      toast(`${file.name} geöffnet.`);
    } catch (error) {
      toast('Öffnen fehlgeschlagen: ' + error.message, true);
    }
  }

  async function newProject() {
    const ok = await confirm('Neues Projekt anlegen?', 'Das aktuelle Projekt wird ersetzt. Speichere es vorher, wenn du es behalten willst. Geladene Texture Packs bleiben.');
    if (ok) loadProject(M.newProject());
  }

  // ---------- code tab ----------

  /** What the code tab exports: everything, or only the current document of the last editor tab. */
  /** What the code tab and the export cover; stretched textures are replaced by their stretched copies. */
  function exportSet() {
    const set = rawExportSet();
    return { ...set, screens: TCA.stretch.apply(set.screens) };
  }

  function rawExportSet() {
    const p = state.project;
    if ($('codeAllScreens').checked) return { screens: p.screens, dialogs: p.dialogs, cursors: p.cursors };
    const kind = state.lastKind;
    return {
      screens: kind === 'screens' ? [screen()] : [],
      dialogs: kind === 'dialogs' && dialog() ? [dialog()] : [],
      cursors: kind === 'cursors' && cursor() ? [cursor()] : []
    };
  }

  /** Loads every texture of the export so stretched copies and tile plans can be made. */
  async function loadExportTextures() {
    const raw = rawExportSet();
    await Promise.all(TCA.codegen.usedTextures(state.project, raw.screens, raw.cursors, raw.dialogs).map(id => TCA.assets.load(id)));
  }

  function exportScreens() {
    return exportSet().screens;
  }

  function renderCode() {
    const set = exportSet();
    for (const id of TCA.codegen.usedTextures(state.project, set.screens, set.cursors, set.dialogs)) TCA.assets.image(id);
    const files = TCA.codegen.files(state.project, set);
    const list = $('codeFiles');
    list.innerHTML = '';
    if (!files.some(f => f.name === state.codeFile)) state.codeFile = files.find(f => f.kind !== 'item' && f.kind !== 'snippet')?.name || files[0].name;
    for (const file of files) {
      list.append(h('div', {
        class: 'file' + (file.name === state.codeFile ? ' selected' : ''),
        onclick: () => { state.codeFile = file.name; renderCode(); }
      }, h('span', { text: file.name }), h('span', { class: 'muted small', text: { screen: 'Screen', dialog: 'Dialog', cursor: 'Cursor-UI', item: 'Item', image: 'Dialog-Bild' }[file.kind] || 'Snippet' })));
    }
    const file = files.find(f => f.name === state.codeFile);
    $('codeTitle').textContent = file.packageName ? `${file.packageName}.${file.name.replace(/\.kt$/, '')}` : file.name;
    $('codeView').innerHTML = TCA.codegen.highlight(file.content);
    const errors = [
      ...set.screens.flatMap(s => TCA.validate.check(state.project, s)),
      ...set.dialogs.flatMap(d => TCA.validate.checkDialog(state.project, d)),
      ...set.cursors.flatMap(c => TCA.validate.checkCursor(state.project, c)),
      ...TCA.validate.checkItems(state.project)
    ].filter(p => p.severity === 'error');
    if (errors.length) $('codeTitle').textContent += `  ·  ${errors.length} Fehler (siehe Hinweise im jeweiligen Tab)`;
    return files;
  }

  function currentCodeFile() {
    return TCA.codegen.files(state.project, exportSet()).find(f => f.name === state.codeFile);
  }

  async function copyCode() {
    const file = currentCodeFile();
    try {
      await navigator.clipboard.writeText(file.content);
      toast(`${file.name} kopiert.`);
    } catch {
      const range = document.createRange();
      range.selectNodeContents($('codeView'));
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      toast('Kopieren nicht erlaubt; der Code ist markiert, kopiere ihn mit Strg+C.');
    }
  }

  /**
   * Resource pack files of an export: own designs, stretched copies and the tiles of every texture over 256 px. Large
   * textures are only written as tiles; the whole image stays in the project file.
   */
  async function resourceFiles(prefix, screens, cursors = [], dialogs = []) {
    const project = state.project;
    await Promise.all(TCA.codegen.usedTextures(project, screens, cursors, dialogs).map(id => TCA.assets.load(id)));
    const out = [];
    const written = new Set();
    const put = (id, blob) => {
      if (written.has(id)) return;
      written.add(id);
      const [ns, path] = id.split(':');
      out.push({ name: `${prefix}${ns}/textures/${path}.png`, data: blob });
    };
    for (const plan of TCA.codegen.splitTextures(project, screens, dialogs)) for (const tile of await TCA.tiling.cut(plan)) put(tile.id, tile.blob);
    for (const id of TCA.codegen.usedTextures(project, screens, cursors, dialogs)) {
      const entry = TCA.assets.derived(id);
      if (entry && !TCA.tiling.isBig(entry)) put(id, await (await fetch(entry.dataUrl)).blob());
    }
    for (const design of project.designs) {
      if (TCA.tiling.isBig({ w: design.w, h: design.h })) {
        const plan = TCA.tiling.plan(design.id);
        if (plan) for (const tile of await TCA.tiling.cut(plan)) put(tile.id, tile.blob);
        continue;
      }
      put(design.id, await (await fetch(design.dataUrl)).blob());
    }
    return out;
  }

  async function exportAll() {
    await loadExportTextures();
    const set = exportSet();
    const screens = set.screens;
    const resources = await resourceFiles('resourcepack/assets/', screens, set.cursors, set.dialogs);
    const files = TCA.codegen.files(state.project, set);
    const entries = files.map(f => ({
      name: f.packageName ? `src/main/kotlin/${f.packageName.replace(/\./g, '/')}/${f.name}` : f.name,
      data: f.content
    }));
    entries.push(...resources);
    entries.push({ name: 'projekt.tcaui.json', data: JSON.stringify({ format: 'tca-ui-editor', ...state.project }, null, 2) });
    download((screen().id.split(':')[0] || 'tca-ui') + '-export.zip', await TCA.zip.write(entries));
    const tiles = TCA.codegen.splitTextures(state.project, screens, set.dialogs);
    if (tiles.length) toast(`${tiles.length} große Textur(en) beim Export in Kacheln geteilt.`);
  }

  async function exportDesigns() {
    await loadExportTextures();
    const screens = exportScreens();
    const resources = await resourceFiles('assets/', screens);
    if (!resources.length) { toast('Es gibt noch keine eigenen Designs oder großen Texturen.'); return; }
    download((screen().id.split(':')[0] || 'tca-ui') + '-designs.zip', await TCA.zip.write(resources));
  }

  // ---------- dialogs ----------

  function toast(message, error = false) {
    const node = $('toast');
    node.textContent = message;
    node.classList.toggle('error', error);
    node.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => node.classList.remove('show'), error ? 6000 : 3500);
  }

  function prompt(title, text, value = '') {
    return new Promise(resolve => {
      const dialog = $('promptDialog');
      $('promptTitle').textContent = title;
      $('promptText').textContent = text;
      const input = $('promptInput');
      input.style.display = '';
      input.value = value;
      const done = result => { cleanup(); dialog.close(); resolve(result); };
      const ok = () => done(input.value.trim() || null);
      const cancel = () => done(null);
      const key = e => { if (e.key === 'Enter') { e.preventDefault(); ok(); } };
      const cleanup = () => {
        $('promptOk').removeEventListener('click', ok);
        $('promptCancel').removeEventListener('click', cancel);
        input.removeEventListener('keydown', key);
        dialog.removeEventListener('cancel', cancel);
      };
      $('promptOk').addEventListener('click', ok);
      $('promptCancel').addEventListener('click', cancel);
      input.addEventListener('keydown', key);
      dialog.addEventListener('cancel', cancel);
      dialog.showModal();
      input.select();
    });
  }

  function confirm(title, text) {
    return new Promise(resolve => {
      const dialog = $('promptDialog');
      $('promptTitle').textContent = title;
      $('promptText').textContent = text;
      $('promptInput').style.display = 'none';
      const done = result => { cleanup(); dialog.close(); resolve(result); };
      const ok = () => done(true);
      const cancel = () => done(false);
      const cleanup = () => {
        $('promptOk').removeEventListener('click', ok);
        $('promptCancel').removeEventListener('click', cancel);
        dialog.removeEventListener('cancel', cancel);
      };
      $('promptOk').addEventListener('click', ok);
      $('promptCancel').addEventListener('click', cancel);
      dialog.addEventListener('cancel', cancel);
      dialog.showModal();
      $('promptOk').focus();
    });
  }

  // ---------- startup ----------

  function bind() {
    for (const button of document.querySelectorAll('.tabs button')) button.addEventListener('click', () => setTab(button.dataset.tab));
    $('screenSelect').addEventListener('change', e => switchScreen(Number(e.target.value)));
    $('screenAdd').addEventListener('click', addScreen);
    $('screenDuplicate').addEventListener('click', duplicateScreen);
    $('screenDelete').addEventListener('click', deleteScreen);
    $('undoBtn').addEventListener('click', undo);
    $('redoBtn').addEventListener('click', redo);
    $('packsBtn').addEventListener('click', () => { renderPacks(); $('packDialog').showModal(); });
    $('packClose').addEventListener('click', () => $('packDialog').close());
    $('packAddZip').addEventListener('click', () => $('fileZip').click());
    $('packAddFolder').addEventListener('click', () => $('fileFolder').click());
    $('fileZip').addEventListener('change', e => { importZips([...e.target.files]); e.target.value = ''; });
    $('fileFolder').addEventListener('change', e => { importFolder(e.target.files); e.target.value = ''; });
    $('projectNew').addEventListener('click', newProject);
    $('projectSave').addEventListener('click', saveProjectFile);
    $('projectOpen').addEventListener('click', () => $('fileProject').click());
    $('fileProject').addEventListener('change', e => { if (e.target.files[0]) openProjectFile(e.target.files[0]); e.target.value = ''; });
    $('codeCopy').addEventListener('click', copyCode);
    $('codeDownload').addEventListener('click', () => { const f = currentCodeFile(); download(f.name, new Blob([f.content], { type: 'text/plain' })); });
    $('codeDownloadAll').addEventListener('click', exportAll);
    $('codeDownloadAssets').addEventListener('click', exportDesigns);
    $('codeAllScreens').addEventListener('change', renderCode);
    bindToolbar();

    document.addEventListener('keydown', e => {
      if (!['editor', 'dialog', 'cursor'].includes(state.tab)) return;
      const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
      if (typing) return;
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && key === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
      else if ((e.ctrlKey || e.metaKey) && key === 'y') { e.preventDefault(); redo(); }
      else if ((e.ctrlKey || e.metaKey) && key === 's') { e.preventDefault(); saveProjectFile(); }
    });
    window.addEventListener('beforeunload', () => { clearTimeout(saveTimer); save(); });

    document.body.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); });
    document.body.addEventListener('drop', e => {
      const files = [...(e.dataTransfer.files || [])];
      if (!files.length) return;
      e.preventDefault();
      const zips = files.filter(f => /\.(zip|jar)$/i.test(f.name));
      const json = files.find(f => /\.json$/i.test(f.name));
      if (zips.length) importZips(zips);
      else if (json) openProjectFile(json);
    });
  }

  async function start() {
    TCA.assets.setDesignsProvider(() => state.project.designs);
    TCA.assets.setOnLoaded(() => {
      requestRender();
      clearTimeout(start.revalidate);
      start.revalidate = setTimeout(() => {
        validate();
        if (state.tab === 'code') renderCode();
        else if (state.tab === 'editor' && !$('inspector').contains(document.activeElement)) TCA.panels.renderInspector();
      }, 150);
    });
    TCA.panels.init();
    TCA.editor.init();
    TCA.designer.init();
    TCA.dialogs.init();
    TCA.cursors.init();
    bind();
    try {
      const packs = await TCA.store.get('packs');
      if (packs) TCA.assets.restorePacks(packs);
      const saved = await TCA.store.get('project');
      if (saved && saved.project) {
        Object.assign(state.view, saved.view || {});
        loadProject(saved.project, saved.screenIndex || 0, saved);
        return;
      }
    } catch (error) {
      toast('Gespeicherter Stand konnte nicht geladen werden: ' + error.message, true);
    }
    loadProject(M.newProject());
  }

  return {
    state, screen, dialog, cursor, commit, beginChange, changed, select, requestRender, designsChanged, undo, redo, setTab, validate,
    toast, prompt, confirm, exportDesigns, importZips, renderCode, start
  };
})();

window.addEventListener('DOMContentLoaded', () => TCA.app.start());

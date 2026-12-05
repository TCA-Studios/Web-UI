'use strict';
window.TCA = window.TCA || {};

/**
 * The project model and the geometry of TCA-UI. Every value here mirrors the Kotlin DSL
 * (ScreenSpec, LayerSpec, SlotSpec, TextSpec) so that the code export is a direct translation.
 */
TCA.model = (() => {
  const WIDTH = 176;
  const SLOT = 18;
  const COLUMNS = 9;
  const KINDS = ['BACKGROUND', 'CONTENT', 'OVERLAY'];
  const ASSET_RE = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/;
  const NAME_RE = /^[a-z0-9_.-]+$/;
  const KOTLIN_ID_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
  const PACKAGE_RE = /^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)*$/;
  const MATERIALS = ['PAPER', 'STICK', 'FEATHER', 'BOOK', 'CARROT_ON_A_STICK', 'IRON_NUGGET', 'GOLD_NUGGET', 'FLINT', 'LEATHER_HORSE_ARMOR'];
  const ACTIONS = {
    none: 'Keine',
    close: 'Menü schließen',
    open: 'Anderen Screen öffnen',
    command: 'Befehl ausführen',
    message: 'Nachricht senden',
    state: 'State umschalten',
    dialog: 'Dialog öffnen',
    custom: 'Eigene Methode'
  };
  const CURSOR_KEYS = ['FORWARD', 'BACKWARD', 'LEFT', 'RIGHT', 'JUMP', 'SPRINT', 'SNEAK', 'SWAP_HANDS', 'DROP',
    'SLOT_1', 'SLOT_2', 'SLOT_3', 'SLOT_4', 'SLOT_5', 'SLOT_6', 'SLOT_7', 'SLOT_8', 'SLOT_9'];

  let counter = 0;
  const uid = () => 'u' + Date.now().toString(36) + (counter++).toString(36) + Math.floor(Math.random() * 1296).toString(36);

  const containerHeight = rows => 114 + rows * SLOT;
  const slotX = slot => 7 + (slot % COLUMNS) * SLOT;
  const slotY = slot => 17 + Math.floor(slot / COLUMNS) * SLOT;

  /** Slot index of the container grid at a point, or -1. */
  function slotAt(x, y, rows) {
    const column = Math.floor((x - 7) / SLOT);
    const row = Math.floor((y - 17) / SLOT);
    if (column < 0 || column >= COLUMNS || row < 0 || row >= rows) return -1;
    return row * COLUMNS + column;
  }

  /** Slot frame of the player inventory at a point (27 main slots, then 9 hotbar slots), or null. */
  function inventorySlotAt(x, y, rows) {
    const column = Math.floor((x - 7) / SLOT);
    if (column < 0 || column >= COLUMNS) return null;
    const mainTop = 30 + rows * SLOT;
    const mainRow = Math.floor((y - mainTop) / SLOT);
    if (mainRow >= 0 && mainRow < 3) return { x: 7 + column * SLOT, y: mainTop + mainRow * SLOT, w: SLOT, h: SLOT };
    const hotbarTop = 88 + rows * SLOT;
    if (y >= hotbarTop && y < hotbarTop + SLOT) return { x: 7 + column * SLOT, y: hotbarTop, w: SLOT, h: SLOT };
    return null;
  }

  /** Slots a button covers besides its own (`spanX` x `spanY`), cut off at the container edge. */
  function coveredSlots(slot, rows) {
    const out = [];
    const column = slot.slot % COLUMNS;
    const row = Math.floor(slot.slot / COLUMNS);
    for (let r = 0; r < (slot.spanY || 1); r++) {
      for (let c = 0; c < (slot.spanX || 1); c++) {
        if (!r && !c) continue;
        if (column + c >= COLUMNS || row + r >= rows) continue;
        out.push((row + r) * COLUMNS + column + c);
      }
    }
    return out;
  }

  /** Rectangle of a slot including the slots its button spans. */
  function slotFrame(slot) {
    return { x: slotX(slot.slot), y: slotY(slot.slot), w: SLOT * (slot.spanX || 1), h: SLOT * (slot.spanY || 1) };
  }

  function newLayer(id, kind = 'CONTENT', z = 0) {
    return {
      uid: uid(), id, kind, z, texture: '', offsetX: 0, offsetY: 0, height: 0, width: 0, visible: true,
      initialState: '', states: [], parts: [], slots: [], texts: [],
      editorHidden: false, locked: false, previewState: '', collapsed: false
    };
  }

  function newSlot(slot) {
    return {
      uid: uid(), slot, item: '', button: '', buttonHeight: 18, buttonWidth: 0, offsetX: 0, offsetY: 0, spanX: 1, spanY: 1,
      clickable: true, hover: true, action: { type: 'none', value: '' },
      states: [], initialState: '', previewState: ''
    };
  }

  function newText(id, x, y) {
    return {
      uid: uid(), id, x, y, mode: 'fixed', value: 'Text', key: '', expr: 'player.name', sample: '',
      color: '#FFFFFF', align: 'LEFT', font: '', fontHeight: 8
    };
  }

  function newPart(texture, x = 0, y = 0) {
    return { uid: uid(), type: 'part', id: '', texture, x, y, height: 0, width: 0, visible: true };
  }

  function newTiles(columns, tileRows, assets, width = 0, height = 0) {
    return { uid: uid(), type: 'tiles', columns, tileRows, assets, x: 0, y: 0, width, height };
  }

  function newItem(id, texture) {
    return { uid: uid(), id, texture, nameKey: id.replace(':', '.item.').replace(/\//g, '.'), material: 'PAPER', className: '' };
  }

  function newScreen(id = 'beispiel:menu') {
    const background = newLayer('background', 'BACKGROUND', 0);
    const content = newLayer('content', 'CONTENT', 0);
    return {
      uid: uid(), id, className: '', packageName: 'de.example.plugin.screen', rows: 3, hidePlayerInventory: false,
      titleKey: '', titlePreview: '', layers: [background, content]
    };
  }

  function newProject() {
    const screen = newScreen();
    return { version: 1, screens: [screen], items: [], designs: [], dialogs: [], cursors: [] };
  }

  /** A click action of a slot, dialog button or cursor element. */
  const newAction = () => ({ type: 'none', value: '' });

  /** Translation key prefix of an asset id: "shop:dialog/rename" -> "shop.dialog.rename". */
  const keyPrefix = id => id.replace(':', '.').replace(/\//g, '.');

  function newDialog(id = 'beispiel:dialog') {
    return {
      uid: uid(), id, className: '', packageName: 'de.example.plugin.dialog',
      titleKey: keyPrefix(id) + '.title', titlePreview: 'Mein Dialog',
      canCloseWithEscape: true, pause: 'default', afterAction: 'CLOSE', type: 'confirm', columns: 1,
      body: [{ ...newDialogBody('message'), key: keyPrefix(id) + '.text' }],
      inputs: [],
      buttons: [
        { ...newDialogButton('Ja', 'yes'), labelKey: keyPrefix(id) + '.yes' },
        { ...newDialogButton('Nein', 'no'), labelKey: keyPrefix(id) + '.no' }
      ],
      exit: null
    };
  }

  function newDialogBody(kind) {
    if (kind === 'item') {
      return { uid: uid(), kind, item: 'minecraft:diamond', descriptionKey: '', descriptionPreview: '', showDecorations: true, showTooltip: true, width: 16, height: 16 };
    }
    if (kind === 'image') return { uid: uid(), kind, texture: '', height: 32, background: false };
    return { uid: uid(), kind: 'message', key: '', preview: 'Ein kurzer Text für den Spieler.', width: 200 };
  }

  function newDialogInput(kind, key = 'eingabe') {
    const base = { uid: uid(), kind, key, labelKey: '', labelPreview: key };
    switch (kind) {
      case 'bool': return { ...base, initial: false };
      case 'number': return { ...base, min: 1, max: 10, initial: 5, step: 1, width: 200, labelFormat: '' };
      case 'options': return {
        ...base, width: 200, options: [
          { uid: uid(), id: 'a', labelKey: '', labelPreview: 'A', initial: true },
          { uid: uid(), id: 'b', labelKey: '', labelPreview: 'B', initial: false }
        ]
      };
      default: return { ...base, kind: 'text', initial: '', maxLength: 32, width: 200, labelVisible: true, maxLines: 1 };
    }
  }

  function newDialogButton(preview, name = 'button') {
    return { uid: uid(), name, labelKey: '', labelPreview: preview, tooltipKey: '', tooltipPreview: '', width: 150, action: newAction() };
  }

  function newCursor(id = 'beispiel:cursor') {
    return {
      uid: uid(), id, className: '', packageName: 'de.example.plugin.cursor', mode: 'VIRTUAL',
      canvasW: 480, canvasH: 270, rows: 6, titleKey: '', titlePreview: '', background: '', sensitivity: 4, closeKey: 'SNEAK',
      cursor: { texture: '', hotspotX: 0, hotspotY: 0, height: 0, states: [] },
      elements: []
    };
  }

  function newElement(id, x = 0, y = 0, w = 16, hgt = 16) {
    return {
      uid: uid(), id, x, y, w, h: hgt, z: 0, texture: '', visible: true, interactive: true,
      initialState: '', previewState: '', states: [], action: newAction()
    };
  }

  function newElementState(name) {
    return { uid: uid(), name, texture: '', bounds: null, visible: 'inherit', interactive: 'inherit' };
  }

  /** Fills in fields that older project files do not have yet. */
  function migrate(project) {
    const fresh = newProject();
    project.screens = project.screens && project.screens.length ? project.screens : fresh.screens;
    project.items = project.items || [];
    project.designs = project.designs || [];
    project.screens = project.screens.map(stored => ({ ...newScreen(stored.id), ...stored, layers: stored.layers || [] }));
    for (const screen of project.screens) {
      screen.layers = screen.layers.map(layer => {
        const base = newLayer(layer.id, layer.kind, layer.z);
        const merged = { ...base, ...layer };
        merged.slots = (layer.slots || []).map(s => ({ ...newSlot(s.slot), ...s, action: { type: 'none', value: '', ...(s.action || {}) } }));
        merged.texts = (layer.texts || []).map(t => ({ ...newText(t.id, t.x, t.y), ...t }));
        merged.parts = (layer.parts || []).map(p => p.type === 'tiles' ? { ...newTiles(1, 1, []), ...p } : { ...newPart(p.texture), ...p });
        merged.states = (layer.states || []).map(s => ({ texture: '', visible: 'inherit', parts: {}, ...s }));
        return merged;
      });
    }
    project.items = project.items.map(item => ({ ...newItem(item.id, item.texture), ...item }));
    const action = a => ({ ...newAction(), ...(a || {}) });
    project.dialogs = (project.dialogs || []).map(d => {
      const merged = { ...newDialog(d.id), ...d };
      merged.body = (d.body || []).map(b => ({ ...newDialogBody(b.kind), ...b }));
      merged.inputs = (d.inputs || []).map(i => ({ ...newDialogInput(i.kind, i.key), ...i }));
      merged.buttons = (d.buttons || []).map(b => ({ ...newDialogButton(''), ...b, action: action(b.action) }));
      merged.exit = d.exit ? { ...newDialogButton(''), ...d.exit, action: action(d.exit.action) } : null;
      return merged;
    });
    project.cursors = (project.cursors || []).map(c => {
      const merged = { ...newCursor(c.id), ...c };
      merged.cursor = { ...newCursor().cursor, ...(c.cursor || {}) };
      merged.elements = (c.elements || []).map(e => ({
        ...newElement(e.id), ...e, action: action(e.action),
        states: (e.states || []).map(st => ({ ...newElementState(st.name), ...st }))
      }));
      return merged;
    });
    return project;
  }

  /** Layers in drawing order: kind, then z, then declaration order (like GlyphPlanner). */
  function drawOrder(screen) {
    return screen.layers
      .map((layer, index) => ({ layer, index }))
      .sort((a, b) => KINDS.indexOf(a.layer.kind) - KINDS.indexOf(b.layer.kind) || a.layer.z - b.layer.z || a.index - b.index)
      .map(entry => entry.layer);
  }

  const previewState = element => element.previewState || element.initialState || '';

  /** Effective values of a layer in a state; unset state values fall back to the base values. */
  function resolveLayer(layer, stateName) {
    const result = { texture: layer.texture, offsetX: layer.offsetX, offsetY: layer.offsetY, height: layer.height, width: layer.width || 0, visible: layer.visible };
    const state = stateName ? layer.states.find(s => s.name === stateName) : null;
    if (state) {
      if (state.texture) result.texture = state.texture;
      if (state.visible === 'true') result.visible = true;
      if (state.visible === 'false') result.visible = false;
    }
    return result;
  }

  /** New layer state; `parts` overrides single parts by uid: `{ texture, assets, visible }`. */
  function newLayerState(name) {
    return { name, texture: '', visible: 'inherit', parts: {} };
  }

  /** Effective texture(s) and visibility of a part of a layer in a state. */
  function resolvePart(layer, part, stateName) {
    const result = { texture: part.texture, assets: part.assets, visible: part.type === 'tiles' ? true : part.visible };
    const state = stateName ? layer.states.find(s => s.name === stateName) : null;
    const override = state && state.parts ? state.parts[part.uid] : null;
    if (override) {
      if (override.texture) result.texture = override.texture;
      if (override.assets && override.assets.length) result.assets = override.assets;
      if (override.visible === 'true') result.visible = true;
      if (override.visible === 'false') result.visible = false;
    }
    return result;
  }

  /** Name of a part in the generated code (explicit id or `part<index>`). */
  const partName = (layer, part) => part.id || 'part' + layer.parts.indexOf(part);

  /** Effective values of a slot in a state. */
  function resolveSlot(slot, stateName) {
    const result = { item: slot.item, button: slot.button, buttonHeight: slot.buttonHeight, buttonWidth: slot.buttonWidth || 0, offsetX: slot.offsetX, offsetY: slot.offsetY, clickable: slot.clickable };
    const state = stateName ? slot.states.find(s => s.name === stateName) : null;
    if (state) {
      if (state.item) result.item = state.item;
      if (state.button) result.button = state.button;
      if (state.clickable === 'true') result.clickable = true;
      if (state.clickable === 'false') result.clickable = false;
    }
    return result;
  }

  /** Every element of a screen with its parent layer, used for lookups by uid. */
  function find(screen, uid) {
    for (const layer of screen.layers) {
      if (layer.uid === uid) return { type: 'layer', layer, element: layer };
      for (const slot of layer.slots) if (slot.uid === uid) return { type: 'slot', layer, element: slot };
      for (const text of layer.texts) if (text.uid === uid) return { type: 'text', layer, element: text };
      for (const part of layer.parts) if (part.uid === uid) return { type: 'part', layer, element: part };
    }
    return null;
  }

  function uniqueName(base, taken) {
    const set = new Set(taken);
    if (!set.has(base)) return base;
    for (let i = 2; ; i++) if (!set.has(base + '_' + i)) return base + '_' + i;
  }

  /** "shop:gui/main_menu" -> "MainMenu" + suffix. */
  function className(assetId, suffix) {
    const last = (assetId.split(':')[1] || assetId).split('/').pop();
    const camel = last.split(/[^a-zA-Z0-9]+/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join('') || 'My';
    const name = /^[0-9]/.test(camel) ? 'X' + camel : camel;
    const full = name.endsWith(suffix) ? name : name + suffix;
    if (full !== suffix) return full;
    const ns = assetId.split(':')[0].split(/[^a-zA-Z0-9]+/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join('');
    return (/^[a-zA-Z]/.test(ns) && ns !== suffix ? ns : 'My') + suffix;
  }

  const screenClass = screen => screen.className || className(screen.id, 'Screen');
  const dialogClass = dialog => dialog.className || className(dialog.id, 'Dialog');
  const cursorClass = cursor => cursor.className || className(cursor.id, 'Cursor');
  const itemClass = item => item.className || className(item.id, 'Item');

  /** Base name of an asset id for new element names: "shop:ui/buy_button" -> "buy_button". */
  function baseName(assetId) {
    return (assetId.split(':')[1] || 'element').split('/').pop().replace(/[^a-z0-9_.-]/g, '_') || 'element';
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  /** Deep copy with fresh uids, for duplicating layers, slots or whole screens. */
  function cloneFresh(value) {
    const copy = clone(value);
    const renamed = new Map();
    const walk = node => {
      if (Array.isArray(node)) node.forEach(walk);
      else if (node && typeof node === 'object') {
        if ('uid' in node) {
          const fresh = uid();
          renamed.set(node.uid, fresh);
          node.uid = fresh;
        }
        Object.values(node).forEach(walk);
      }
    };
    walk(copy);
    const remap = node => {
      if (Array.isArray(node)) node.forEach(remap);
      else if (node && typeof node === 'object') {
        if (node.parts && !Array.isArray(node.parts) && typeof node.parts === 'object') {
          node.parts = Object.fromEntries(Object.entries(node.parts).map(([k, v]) => [renamed.get(k) || k, v]));
        }
        Object.values(node).forEach(remap);
      }
    };
    remap(copy);
    return copy;
  }

  return {
    WIDTH, SLOT, COLUMNS, KINDS, ACTIONS, MATERIALS, CURSOR_KEYS, ASSET_RE, NAME_RE, KOTLIN_ID_RE, PACKAGE_RE,
    uid, containerHeight, slotX, slotY, slotAt, inventorySlotAt, coveredSlots, slotFrame,
    newLayer, newSlot, newText, newPart, newTiles, newItem, newScreen, newProject, migrate, newAction, keyPrefix,
    newDialog, newDialogBody, newDialogInput, newDialogButton, newCursor, newElement, newElementState,
    drawOrder, previewState, resolveLayer, resolveSlot, resolvePart, newLayerState, partName, find, uniqueName, className, screenClass, dialogClass, cursorClass, itemClass,
    baseName, clone, cloneFresh
  };
})();

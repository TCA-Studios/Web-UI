'use strict';
window.TCA = window.TCA || {};

/**
 * Checks a screen against the rules of TCA-UI (ids, slot range, glyph limit of 256 px, text position) and reports
 * problems with a severity: error (the proxy or the DSL rejects it), warn (probably wrong), info.
 */
TCA.validate = (() => {
  const M = TCA.model;
  const MAX_GLYPH = 256;

  function check(project, screen) {
    const out = [];
    const add = (severity, message, target, fix) => out.push({ severity, message, target, fix });
    const assetIds = new Set(TCA.assets.ids);
    if (screen.hidePlayerInventory) add('info', 'Spielerinventar aus: im Spiel verschwinden nur die Items (hidePlayerInventory). Raster und „Inventar“ zeichnet der Client weiter; deck sie mit einer Textur ab (176 × 97 px unter dem Container).', { type: 'screen' });

    if (!M.ASSET_RE.test(screen.id)) add('error', `Screen-ID „${screen.id}“ muss die Form namespace:pfad haben (Kleinbuchstaben, Ziffern, _ . - /).`, { type: 'screen' });
    if (!M.KOTLIN_ID_RE.test(M.screenClass(screen))) add('error', `Klassenname „${M.screenClass(screen)}“ ist kein gültiger Kotlin-Name.`, { type: 'screen' });
    if (!M.PACKAGE_RE.test(screen.packageName)) add('error', `Package „${screen.packageName}“ ist ungültig.`, { type: 'screen' });
    const duplicateScreen = project.screens.filter(s => s.id === screen.id).length > 1;
    if (duplicateScreen) add('error', `Die Screen-ID ${screen.id} ist im Projekt doppelt.`, { type: 'screen' });

    const announced = new Set();
    /** Checks a texture reference; `split` allows textures over 256 px, which the export cuts into tiles. */
    const texture = (id, where, target, height = 0, width = 0, split = false) => {
      if (!id) return null;
      if (!M.ASSET_RE.test(id)) { add('error', `${where}: „${id}“ ist keine gültige Asset-ID.`, target); return null; }
      if (!assetIds.has(id)) { add('warn', `${where}: Textur ${id} ist nicht geladen (Pack laden oder Design anlegen).`, target); return null; }
      const size = TCA.assets.size(id);
      if (!size) return null;
      if (TCA.tiling.isBig(size)) {
        if (!split) {
          add('error', `${where}: ${id} ist ${size.w} × ${size.h} px, hier sind höchstens 256 × 256 px erlaubt.`, target);
          return null;
        }
        const plan = TCA.tiling.plan(id, height);
        if (plan.error) add('error', `${where}: ${plan.error}`, target);
        else if (!announced.has(id + '|' + target.uid)) {
          announced.add(id + '|' + target.uid);
          add('info', `${where}: ${id} (${size.w} × ${size.h} px) bleibt hier ganz; der Export teilt es in ${plan.columns} × ${plan.rows} Kacheln.`, target);
        }
        return plan;
      }
      const h = height > 0 ? height : size.h;
      const w = width > 0 ? width : Math.round(size.w * h / size.h);
      if (w > MAX_GLYPH) add('error', `${where}: ${id} wird ${w} px breit dargestellt, höchstens 256 px sind erlaubt (oder eine größere PNG verwenden, die geteilt wird).`, target);
      return null;
    };
    /** Warns when a texture in double (or higher) density is shown at its PNG height, i.e. too large. */
    const dense = (id, height, where, target) => {
      if (!id || height > 0 || TCA.assets.density(id) <= 1) return;
      const gui = TCA.assets.guiSize(id);
      if (gui) add('warn', `${where}: ${id} hat ${TCA.assets.density(id)}× Pixeldichte, mit Höhe 0 erscheint sie doppelt so groß wie gedacht. Höhe ${gui.h} setzen.`, target);
    };
    const sameGrid = (a, b) => (!a && !b) || (a && b && a.columns === b.columns && a.rows === b.rows && a.w === b.w && a.h === b.h);

    const layerIds = new Set();
    for (const layer of screen.layers) {
      const target = { type: 'layer', uid: layer.uid };
      if (!M.NAME_RE.test(layer.id)) add('error', `Layer-ID „${layer.id}“: nur Kleinbuchstaben, Ziffern und _ . -`, target);
      if (layerIds.has(layer.id)) add('error', `Layer-ID ${layer.id} ist doppelt.`, target);
      layerIds.add(layer.id);
      const basePlan = texture(layer.texture, `Layer ${layer.id}`, target, layer.height, layer.width || 0, true);
      dense(layer.texture, layer.height, `Layer ${layer.id}`, target);
      const top = layer.offsetY;
      if (layer.texture && 13 - top > MAX_GLYPH) add('error', `Layer ${layer.id}: liegt zu weit unten (offset y ${top}), der Ascent wäre größer als 256.`, target);
      let splitImages = basePlan ? 1 : 0;
      for (const state of layer.states) {
        if (!M.NAME_RE.test(state.name || '')) add('error', `Layer ${layer.id}: State-Name „${state.name}“ ist ungültig.`, target);
        const statePlan = texture(state.texture, `Layer ${layer.id}, State ${state.name}`, target, layer.height, layer.width || 0, true);
        if (state.texture && (basePlan || statePlan) && !sameGrid(basePlan, statePlan)) {
          add('error', `Layer ${layer.id}, State ${state.name}: Basis- und State-Textur müssen gleich groß sein, wenn eine davon geteilt wird.`, target);
        }
        for (const [uid, o] of Object.entries(state.parts || {})) {
          const part = layer.parts.find(p => p.uid === uid);
          if (!part) continue;
          const ptarget = { type: 'part', uid };
          if (part.type === 'tiles') {
            if (o.assets && o.assets.length && o.assets.length !== part.assets.length) add('error', `State ${state.name}: die Kacheln in ${layer.id} brauchen ${part.assets.length} Texturen.`, ptarget);
            (o.assets || []).forEach(a => texture(a, `State ${state.name}, Kachel`, ptarget));
          } else if (o.texture) {
            const a = TCA.tiling.plan(part.texture, part.height);
            const b = texture(o.texture, `State ${state.name}, Teil ${M.partName(layer, part)}`, ptarget, part.height, part.width || 0, true);
            if ((a || b) && !sameGrid(a, b)) add('error', `State ${state.name}: Teil ${M.partName(layer, part)} und seine State-Textur müssen gleich groß sein, wenn eine davon geteilt wird.`, ptarget);
          }
        }
      }
      if (layer.initialState && !layer.states.some(s => s.name === layer.initialState)) add('error', `Layer ${layer.id}: Start-State ${layer.initialState} existiert nicht.`, target);
      const empty = !layer.texture && !layer.parts.length && !layer.slots.length && !layer.texts.length && !layer.states.length;
      if (empty) add('info', `Layer ${layer.id} ist leer und wird nicht exportiert.`, target);

      const partIds = new Set();
      layer.parts.forEach((part, index) => {
        const ptarget = { type: 'part', uid: part.uid };
        if (part.type === 'tiles') {
          const totalW = part.width || M.WIDTH;
          const totalH = part.height || M.containerHeight(screen.rows);
          if (part.assets.length !== part.columns * part.tileRows) add('error', `Kacheln in ${layer.id}: ${part.columns} × ${part.tileRows} brauchen ${part.columns * part.tileRows} Texturen.`, ptarget);
          if (totalW % part.columns || totalH % part.tileRows) add('error', `Kacheln in ${layer.id}: ${totalW} × ${totalH} px lassen sich nicht gleichmäßig teilen.`, ptarget);
          part.assets.forEach(a => texture(a, `Kachel in ${layer.id}`, ptarget, totalH / part.tileRows, totalW / part.columns));
          splitImages++;
          return;
        }
        const id = part.id || 'part' + index;
        if (part.id && !M.NAME_RE.test(part.id)) add('error', `Teil-ID „${part.id}“ ist ungültig.`, ptarget);
        if (partIds.has(id)) add('error', `Teil-ID ${id} ist in ${layer.id} doppelt.`, ptarget);
        partIds.add(id);
        if (!part.texture) add('error', `Teil in ${layer.id} hat keine Textur.`, ptarget);
        if (texture(part.texture, `Teil ${id}`, ptarget, part.height, part.width || 0, true)) splitImages++;
        dense(part.texture, part.height, `Teil ${id}`, ptarget);
      });
      if (splitImages > 1) add('error', `Layer ${layer.id} enthält ${splitImages} geteilte Bilder (Kacheln oder Texturen über 256 px); erlaubt ist eins pro Layer, weil die Kacheln gleich heißen. Lege die übrigen in eigene Layer.`, target);

      const slotNumbers = new Set();
      const covered = new Map();
      for (const slot of layer.slots) for (const n of M.coveredSlots(slot, screen.rows)) covered.set(n, slot.slot);
      for (const slot of layer.slots) {
        const starget = { type: 'slot', uid: slot.uid };
        if (slot.slot >= screen.rows * 9 || slot.slot < 0) add('error', `Slot ${slot.slot} liegt außerhalb von ${screen.rows} Reihen (0 bis ${screen.rows * 9 - 1}).`, starget);
        if (slotNumbers.has(slot.slot)) add('error', `Slot ${slot.slot} ist im Layer ${layer.id} doppelt.`, starget);
        slotNumbers.add(slot.slot);
        const span = (slot.spanX || 1) * (slot.spanY || 1);
        if (span > 1 && M.coveredSlots(slot, screen.rows).length !== span - 1) add('error', `Slot ${slot.slot}: der Button über ${slot.spanX} × ${slot.spanY} Slots ragt über den Rand des Containers.`, starget);
        if (covered.has(slot.slot)) add('error', `Slot ${slot.slot} liegt unter dem breiten Button von Slot ${covered.get(slot.slot)}; einer von beiden muss weg.`, starget);
        if (span > 1 && slot.action.type === 'none') add('info', `Slot ${slot.slot}: der Button deckt ${span} Slots ab, hat aber keine Aktion; nur Slot ${slot.slot} wird exportiert.`, starget);
        texture(slot.button, `Slot ${slot.slot} (Button)`, starget, slot.buttonHeight, slot.buttonWidth || 0);
        checkItem(project, slot.item, `Slot ${slot.slot}`, starget, add);
        for (const state of slot.states) {
          if (!M.NAME_RE.test(state.name || '')) add('error', `Slot ${slot.slot}: State-Name „${state.name}“ ist ungültig.`, starget);
          texture(state.button, `Slot ${slot.slot}, State ${state.name}`, starget, slot.buttonHeight, slot.buttonWidth || 0);
          checkItem(project, state.item, `Slot ${slot.slot}, State ${state.name}`, starget, add);
        }
        if (slot.initialState && !slot.states.some(s => s.name === slot.initialState)) add('error', `Slot ${slot.slot}: Start-State ${slot.initialState} existiert nicht.`, starget);
        const action = slot.action;
        if (action.type === 'open' && !M.ASSET_RE.test(action.value)) add('error', `Slot ${slot.slot}: Ziel-Screen fehlt oder ist ungültig.`, starget);
        if (action.type === 'custom' && !M.KOTLIN_ID_RE.test(action.value)) add('error', `Slot ${slot.slot}: Methodenname „${action.value}“ ist ungültig.`, starget);
        if (action.type === 'dialog' && !project.dialogs.some(d => d.id === action.value)) add('error', `Slot ${slot.slot}: der Dialog zur Aktion fehlt (Tab „Dialog“).`, starget);
        if (action.type === 'state' && !slot.states.some(s => s.name === action.value)) add('warn', `Slot ${slot.slot}: State „${action.value}“ zum Umschalten existiert nicht.`, starget);
        if ((action.type === 'command' || action.type === 'message') && !action.value.trim()) add('warn', `Slot ${slot.slot}: Text der Aktion fehlt.`, starget);
        if (!slot.item && !slot.button && action.type === 'none' && !slot.states.length) add('info', `Slot ${slot.slot} hat weder Item, Button noch Aktion.`, starget);
      }

      const textIds = new Set();
      for (const text of layer.texts) {
        const ttarget = { type: 'text', uid: text.uid };
        const height = text.font ? text.fontHeight : TCA.font.VANILLA_HEIGHT;
        if (!M.NAME_RE.test(text.id)) add('error', `Text-ID „${text.id}“: nur Kleinbuchstaben, Ziffern und _ . -`, ttarget);
        if (textIds.has(text.id)) add('error', `Text-ID ${text.id} ist im Layer ${layer.id} doppelt.`, ttarget);
        textIds.add(text.id);
        if (text.y < 13 - height) add('error', `Text ${text.id}: y muss mindestens ${13 - height} sein (Minecraft verlangt ascent ≤ Höhe).`, ttarget);
        if (!/^#[0-9a-fA-F]{6}$/.test(text.color)) add('error', `Text ${text.id}: Farbe muss #RRGGBB sein.`, ttarget);
        if (text.font) texture(text.font, `Schrift von ${text.id}`, ttarget, 0);
        if (text.mode === 'translated' && !text.key) add('error', `Text ${text.id}: Übersetzungs-Key fehlt.`, ttarget);
        if (text.mode === 'dynamic' && !text.expr.trim()) add('error', `Text ${text.id}: Kotlin-Ausdruck fehlt.`, ttarget);
        const content = TCA.render.textContent(text);
        const unsupported = [...new Set([...content].filter(c => !TCA.font.supported(c, text.font)))];
        if (unsupported.length) add('warn', `Text ${text.id}: Zeichen ${unsupported.join(' ')} hat die Schrift nicht, sie werden nicht gezeichnet.`, ttarget);
        const label = M.containerHeight(screen.rows) - 94;
        if (text.y + height > label && text.y < label + 8 && text.x < 60 && text.x + TCA.font.measure(content, text.font, height) > 8) {
          add('info', `Text ${text.id} überlappt das Vanilla-Label „Inventory“ (y ${label}).`, ttarget);
        }
      }
    }

    const fonts = new Set();
    screen.layers.forEach(l => l.texts.forEach(t => fonts.add((t.font || 'vanilla') + '|' + t.fontHeight + '|' + t.y)));
    if (fonts.size > 12) add('info', `Die Texte brauchen ${fonts.size} Font-Varianten (eine pro Zeilenhöhe y). Gleiche y-Werte sparen Fonts.`, { type: 'screen' });
    return out;
  }

  function checkItem(project, id, where, target, add) {
    if (!id) return;
    if (!M.ASSET_RE.test(id)) { add('error', `${where}: Item-ID „${id}“ ist ungültig.`, target); return; }
    if (id.startsWith('minecraft:')) return;
    if (!project.items.some(i => i.id === id)) add('warn', `${where}: ${id} ist kein Custom Item des Projekts; es muss in einem Plugin registriert sein.`, target);
  }

  function checkItems(project) {
    const out = [];
    const seen = new Set();
    for (const item of project.items) {
      const target = { type: 'item', uid: item.uid };
      if (!M.ASSET_RE.test(item.id)) out.push({ severity: 'error', message: `Item-ID „${item.id}“ ist ungültig.`, target });
      if (item.id.startsWith('minecraft:')) out.push({ severity: 'error', message: `Custom Item ${item.id}: der Namespace minecraft gehört dem Spiel. Nimm den Namespace deines Plugins, z. B. ${item.id.replace('minecraft:', 'beispiel:')}.`, target });
      if (seen.has(item.id)) out.push({ severity: 'error', message: `Item ${item.id} ist doppelt.`, target });
      seen.add(item.id);
      if (!item.texture) out.push({ severity: 'error', message: `Item ${item.id} braucht eine Textur.`, target });
      else if (!TCA.assets.has(item.texture)) out.push({ severity: 'warn', message: `Item ${item.id}: Textur ${item.texture} ist nicht geladen.`, target });
      if (!M.KOTLIN_ID_RE.test(M.itemClass(item))) out.push({ severity: 'error', message: `Klassenname ${M.itemClass(item)} ist ungültig.`, target });
    }
    return out;
  }

  /** Shared checks of an action of a dialog button or cursor element. */
  function checkAction(project, action, where, target, add) {
    if (action.type === 'open' && !M.ASSET_RE.test(action.value)) add('error', `${where}: Ziel-Screen fehlt oder ist ungültig.`, target);
    if (action.type === 'dialog' && !project.dialogs.some(d => d.id === action.value)) add('error', `${where}: der Dialog zur Aktion fehlt.`, target);
    if (action.type === 'custom' && !M.KOTLIN_ID_RE.test(action.value)) add('error', `${where}: Methodenname „${action.value}“ ist ungültig.`, target);
    if ((action.type === 'command' || action.type === 'message') && !action.value.trim()) add('warn', `${where}: Text der Aktion fehlt.`, target);
  }

  const KEY_RE = /^[a-z0-9_.-]+$/;

  function checkDialog(project, dialog) {
    const out = [];
    const add = (severity, message, target) => out.push({ severity, message, target });
    const top = { type: 'dialog' };
    const key = (value, where, target) => {
      if (!value) add('error', `${where}: Übersetzungs-Key fehlt.`, target);
      else if (!KEY_RE.test(value)) add('warn', `${where}: Key „${value}“ sollte nur Kleinbuchstaben, Ziffern und _ . - enthalten.`, target);
    };
    if (!M.KOTLIN_ID_RE.test(M.dialogClass(dialog))) add('error', `Klassenname „${M.dialogClass(dialog)}“ ist kein gültiger Kotlin-Name.`, top);
    if (!M.PACKAGE_RE.test(dialog.packageName)) add('error', `Package „${dialog.packageName}“ ist ungültig.`, top);
    if (project.dialogs.filter(d => d.id === dialog.id).length > 1) add('error', `Die Dialog-ID ${dialog.id} ist doppelt.`, top);
    key(dialog.titleKey, 'Titel', top);
    let images = false;
    /** Warns when an image of a pack in double density is shown at its PNG height. */
    const dense = (id, height, target) => {
      const gui = TCA.assets.density(id) > 1 ? TCA.assets.guiSize(id) : null;
      const png = TCA.assets.size(id);
      if (gui && png && height === Math.min(256, png.h) && height !== gui.h) add('warn', `Bild: ${id} hat ${TCA.assets.density(id)}× Pixeldichte; im GUI-Maß ist es ${gui.h} px hoch.`, target);
    };
    for (const b of dialog.body) {
      const t = { type: 'body', uid: b.uid };
      if (b.kind === 'message') {
        key(b.key, 'Text', t);
        if (b.width < 1 || b.width > 1024) add('error', 'Text: Breite muss 1 bis 1024 sein.', t);
      } else if (b.kind === 'image') {
        if (!b.texture) { add('error', 'Bild: es fehlt eine Textur.', t); continue; }
        if (!M.ASSET_RE.test(b.texture)) { add('error', `Bild: „${b.texture}“ ist keine gültige Asset-ID.`, t); continue; }
        if (!(b.height >= 1 && b.height <= 256)) add('error', 'Bild: die Höhe muss 1 bis 256 px sein.', t);
        const size = TCA.assets.size(b.texture);
        const plan = size ? TCA.tiling.plan(b.texture, b.height) : null;
        const columns = plan && !plan.error ? plan.columns : 1;
        const width = size ? Math.round(size.w * b.height / size.h) : 0;
        if (!TCA.assets.has(b.texture)) add('warn', `Bild: Textur ${b.texture} ist nicht geladen.`, t);
        else if (size && size.h > 256) add('error', `Bild: ${b.texture} ist ${size.h} px hoch; Dialog-Bilder dürfen höchstens 256 px hohe PNGs sein (breitere teilt der Export).`, t);
        else if (plan && plan.error) add('error', `Bild: ${plan.error}`, t);
        else if (width / columns > 256) add('warn', `Bild: bei ${b.height} px Höhe wird ein Teil ${Math.round(width / columns)} px breit; Minecraft schneidet Glyphen über 256 px ab.`, t);
        else if (plan) add('info', `Bild: ${b.texture} (${size.w} × ${size.h} px) teilt der Export in ${plan.columns} Kacheln nebeneinander.`, t);
        if (width > 1024) add('error', `Bild: ${width} px breit, ein Dialog-Absatz darf höchstens 1024 px breit sein.`, t);
        if (b.background && dialog.body[0] !== b) add('warn', 'Hintergrund: sollte das erste Element sein, sonst liegt er nur hinter dem Inhalt darunter.', t);
        dense(b.texture, b.height, t);
        if (!images) { images = true; add('info', 'Dialog-Bilder brauchen TCA-Core mit DialogImage auf Paper und Proxy und müssen registriert sein (Registrierung.txt).', top); }
      } else {
        if (!M.ASSET_RE.test(b.item)) add('error', `Item: „${b.item}“ ist keine gültige Item-ID.`, t);
        else if (!b.item.startsWith('minecraft:') && !project.items.some(i => i.id === b.item)) add('warn', `Item: ${b.item} ist weder ein Item des Spiels noch ein Custom Item des Projekts.`, t);
        if (b.width < 1 || b.width > 256 || b.height < 1 || b.height > 256) add('error', 'Item: Breite und Höhe müssen 1 bis 256 sein.', t);
      }
    }
    const keys = new Set();
    for (const input of dialog.inputs) {
      const t = { type: 'input', uid: input.uid };
      if (!/^[a-zA-Z0-9_]+$/.test(input.key)) add('error', `Eingabe „${input.key}“: der Schlüssel darf nur Buchstaben, Ziffern und _ enthalten.`, t);
      if (keys.has(input.key)) add('error', `Eingabe ${input.key} ist doppelt.`, t);
      keys.add(input.key);
      key(input.labelKey, `Eingabe ${input.key}`, t);
      if (input.kind === 'number' && !(Number(input.max) > Number(input.min))) add('error', `Eingabe ${input.key}: max muss größer als min sein.`, t);
      if (input.kind === 'options') {
        if (!input.options.length) add('error', `Eingabe ${input.key}: braucht mindestens eine Option.`, t);
        if (input.options.filter(o => o.initial).length > 1) add('warn', `Eingabe ${input.key}: höchstens eine Option sollte vorausgewählt sein.`, t);
        const ids = new Set();
        input.options.forEach(o => {
          if (!o.id || ids.has(o.id)) add('error', `Eingabe ${input.key}: Option-ID „${o.id}“ fehlt oder ist doppelt.`, t);
          ids.add(o.id);
          key(o.labelKey, `Option ${o.id}`, t);
        });
      }
    }
    const buttons = [...dialog.buttons, ...(dialog.type === 'actions' && dialog.exit ? [dialog.exit] : [])];
    if (dialog.type === 'notice' && dialog.buttons.length < 1) add('error', 'Ein Hinweis-Dialog braucht einen Button.', top);
    if (dialog.type === 'confirm' && dialog.buttons.length < 2) add('error', 'Ein Bestätigungs-Dialog braucht zwei Buttons (Ja und Nein).', top);
    if (dialog.type === 'actions' && !dialog.buttons.length) add('error', 'Ein Dialog mit Aktionen braucht mindestens einen Button.', top);
    for (const b of buttons) {
      const t = { type: 'button', uid: b.uid };
      key(b.labelKey, `Button ${b.labelPreview || ''}`.trim(), t);
      if (b.width < 1 || b.width > 1024) add('error', 'Button: Breite muss 1 bis 1024 sein.', t);
      checkAction(project, b.action, `Button ${b.labelPreview || b.labelKey}`, t, add);
    }
    return out;
  }

  function checkCursor(project, cursor) {
    const out = [];
    const add = (severity, message, target) => out.push({ severity, message, target });
    const top = { type: 'cursor' };
    const assetIds = new Set(TCA.assets.ids);
    const texture = (id, where, target) => {
      if (!id) return;
      if (!M.ASSET_RE.test(id)) { add('error', `${where}: „${id}“ ist keine gültige Asset-ID.`, target); return; }
      if (!assetIds.has(id)) { add('warn', `${where}: Textur ${id} ist nicht geladen.`, target); return; }
      const size = TCA.assets.size(id);
      if (size && TCA.tiling.isBig(size)) add('error', `${where}: ${id} ist ${size.w} × ${size.h} px; Cursor-UIs teilen nicht, höchstens 256 × 256 px.`, target);
    };
    if (!M.ASSET_RE.test(cursor.id)) add('error', `Cursor-ID „${cursor.id}“ muss die Form namespace:pfad haben.`, top);
    if (!M.KOTLIN_ID_RE.test(M.cursorClass(cursor))) add('error', `Klassenname „${M.cursorClass(cursor)}“ ist ungültig.`, top);
    if (!M.PACKAGE_RE.test(cursor.packageName)) add('error', `Package „${cursor.packageName}“ ist ungültig.`, top);
    if (project.cursors.filter(c => c.id === cursor.id).length > 1) add('error', `Die Cursor-ID ${cursor.id} ist doppelt.`, top);
    texture(cursor.background, 'Hintergrund', top);
    texture(cursor.cursor.texture, 'Cursor', top);
    cursor.cursor.states.forEach(st => texture(st.texture, `Cursor-State ${st.name}`, top));
    if (!cursor.cursor.texture && cursor.mode !== 'CLIENT') add('info', 'Ohne Cursor-Grafik sieht der Spieler im virtuellen Modus keinen Zeiger.', top);
    const w = cursor.mode === 'CLIENT' ? M.WIDTH : cursor.canvasW;
    const hh = cursor.mode === 'CLIENT' ? M.containerHeight(cursor.rows) : cursor.canvasH;
    const ids = new Set();
    for (const e of cursor.elements) {
      const t = { type: 'element', uid: e.uid };
      if (!M.NAME_RE.test(e.id)) add('error', `Element-ID „${e.id}“: nur Kleinbuchstaben, Ziffern und _ . -`, t);
      if (ids.has(e.id)) add('error', `Element ${e.id} ist doppelt.`, t);
      ids.add(e.id);
      if (e.w < 1 || e.h < 1) add('error', `Element ${e.id}: Breite und Höhe müssen mindestens 1 sein.`, t);
      if (e.x < 0 || e.y < 0 || e.x + e.w > w || e.y + e.h > hh) add('warn', `Element ${e.id} ragt über die Fläche (${w} × ${hh}).`, t);
      if (cursor.mode === 'CLIENT' && e.interactive && ((e.x - 7) % 18 || (e.y - 17) % 18 || e.w % 18 || e.h % 18)) add('info', `Element ${e.id}: im Client-Modus zählen Klicks pro Slot; Kanten auf dem 18-px-Raster vermeiden Überraschungen.`, t);
      texture(e.texture, `Element ${e.id}`, t);
      for (const st of e.states) {
        if (!M.NAME_RE.test(st.name || '')) add('error', `Element ${e.id}: State-Name „${st.name}“ ist ungültig.`, t);
        texture(st.texture, `Element ${e.id}, State ${st.name}`, t);
      }
      if (e.initialState && !e.states.some(st => st.name === e.initialState)) add('error', `Element ${e.id}: Start-State ${e.initialState} existiert nicht.`, t);
      if (e.action.type === 'state' && !e.states.some(st => st.name === e.action.value)) add('warn', `Element ${e.id}: State „${e.action.value}“ zum Umschalten existiert nicht.`, t);
      checkAction(project, e.action, `Element ${e.id}`, t, add);
    }
    return out;
  }

  return { check, checkItems, checkDialog, checkCursor };
})();

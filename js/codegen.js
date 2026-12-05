'use strict';
window.TCA = window.TCA || {};

/**
 * Generates Kotlin code for TCA-Core: one `Screen` class per screen and one `CustomItem` class per item, in the style of
 * the examples in TCA-Core (class per definition, DSL inside `define()`).
 */
TCA.codegen = (() => {
  const M = TCA.model;
  const INDENT = '    ';

  const IMPORTS = {
    Screen: 'eu.tca.core.paper.ui.api.Screen',
    ScreenSpec: 'eu.tca.core.paper.ui.dsl.ScreenSpec',
    LayerKind: 'eu.tca.core.common.ui.protocol.LayerKind',
    TextAlign: 'eu.tca.core.common.ui.protocol.TextAlign',
    ClickContext: 'eu.tca.core.paper.ui.gui.ClickContext',
    UiApi: 'eu.tca.core.paper.ui.dsl.UiApi',
    CustomItem: 'eu.tca.core.paper.ui.api.CustomItem',
    ItemSpec: 'eu.tca.core.paper.ui.dsl.ItemSpec',
    Material: 'org.bukkit.Material',
    register: 'eu.tca.core.paper.ui.api.register',
    Dialog: 'eu.tca.core.paper.api.dialog.Dialog',
    DialogAfter: 'eu.tca.core.paper.api.dialog.DialogAfter',
    DialogOption: 'eu.tca.core.paper.api.dialog.DialogOption',
    DialogResponse: 'eu.tca.core.paper.api.dialog.DialogResponse',
    Player: 'org.bukkit.entity.Player',
    ItemStack: 'org.bukkit.inventory.ItemStack',
    CursorScreen: 'eu.tca.core.paper.ui.api.CursorScreen',
    CursorSpec: 'eu.tca.core.paper.ui.dsl.CursorSpec',
    CursorMode: 'eu.tca.core.common.ui.protocol.CursorMode',
    CursorKey: 'eu.tca.core.paper.ui.cursor.CursorKey',
    ElementClick: 'eu.tca.core.paper.ui.cursor.ElementClick',
    DialogImage: 'eu.tca.core.paper.ui.api.DialogImage'
  };

  /** Kotlin string literal. */
  function str(value) {
    return '"' + String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$').replace(/\n/g, '\\n') + '"';
  }

  function indent(lines, depth = 1) {
    return lines.map(line => (line ? INDENT.repeat(depth) + line : line));
  }

  /** `header { body }`, or only `header` when the body is empty. */
  function block(header, body) {
    if (!body.length) return [header];
    return [header + ' {', ...indent(body), '}'];
  }

  function isImplicitContent(layer, index, layers) {
    return index === layers.length - 1 && layer.id === 'content' && layer.kind === 'CONTENT' && layer.z === 0 &&
      !layer.texture && !layer.parts.length && !layer.states.length && !layer.offsetX && !layer.offsetY &&
      !layer.height && layer.visible && !layer.initialState;
  }

  const isEmpty = layer => !layer.texture && !layer.parts.length && !layer.slots.length && !layer.texts.length && !layer.states.length;

  class Context {
    constructor(project, screen, base = [IMPORTS.Screen, IMPORTS.ScreenSpec], packageName = screen ? screen.packageName : '') {
      this.project = project;
      this.screen = screen;
      this.packageName = packageName;
      this.imports = new Set(base);
      this.helpers = new Map();
    }

    use(name) {
      this.imports.add(IMPORTS[name]);
    }

    /** Imports a class of the project when it lives in another package. */
    useClass(packageName, className) {
      if (packageName && packageName !== this.packageName) this.imports.add(`${packageName}.${className}`);
    }
  }

  /** `XyzDialog(player).open()` for a dialog of the project, or null when the id is unknown. */
  function dialogCall(ctx, id, player) {
    const dialog = ctx.project.dialogs.find(d => d.id === id);
    if (!dialog) return null;
    ctx.useClass(dialog.packageName, M.dialogClass(dialog));
    return `${M.dialogClass(dialog)}(${player}).open()`;
  }

  /** Reference to a screen id: the class constant of a screen in the project, else the string. */
  function screenRef(ctx, id) {
    const target = ctx.project.screens.find(s => s.id === id && s !== ctx.screen);
    if (!target) return str(id);
    ctx.useClass(target.packageName, M.screenClass(target));
    return `${M.screenClass(target)}.ID`;
  }

  function screenFile(project, screen) {
    const ctx = new Context(project, screen);
    const body = [`rows = ${screen.rows}`];
    if (screen.hidePlayerInventory) body.push('hidePlayerInventory = true');
    if (screen.titleKey) body.push(`title(${str(screen.titleKey)})`);

    const layers = screen.layers.filter(l => !isEmpty(l));
    layers.forEach((layer, index) => {
      body.push('');
      if (isImplicitContent(layer, index, layers)) body.push(...members(ctx, layer));
      else body.push(...layerBlock(ctx, layer));
    });

    const className = M.screenClass(screen);
    const lines = [`class ${className} : Screen(ID) {`];
    lines.push(...indent(block('override fun ScreenSpec.define()', body)));
    for (const [name] of ctx.helpers) {
      lines.push('');
      lines.push(...indent([`private fun ${name}(click: ClickContext) {`, '}']));
    }
    lines.push('');
    lines.push(...indent(['companion object {', `${INDENT}const val ID = ${str(screen.id)}`, '}']));
    lines.push('}');

    return {
      name: `${className}.kt`,
      packageName: screen.packageName,
      content: header(screen.packageName, ctx.imports) + lines.join('\n') + '\n'
    };
  }

  function header(packageName, imports) {
    const sorted = [...imports].sort();
    return `package ${packageName}\n\n` + sorted.map(i => `import ${i}`).join('\n') + '\n\n';
  }

  /** Split plan of a texture that is larger than a glyph, or null. */
  function splitPlan(id, height) {
    const plan = id ? TCA.tiling.plan(id, height) : null;
    return plan && !plan.error ? plan : null;
  }

  const QUADRANT_ARGS = ['topLeft', 'topRight', 'bottomLeft', 'bottomRight'];
  const QUADRANT_NAMES = ['top_left', 'top_right', 'bottom_left', 'bottom_right'];

  /** Part names the DSL gives the tiles of a grid (quadrants for 2 × 2, else tile_<row>_<column>). */
  function tileNames(columns, rows) {
    if (columns === 2 && rows === 2) return QUADRANT_NAMES;
    const names = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) names.push(`tile_${r}_${c}`);
    return names;
  }

  function commaList(items) {
    return items.map((a, i) => a + (i < items.length - 1 ? ',' : ''));
  }

  /**
   * `quadrants(...)` for 2 × 2, else `tiles(...)`. `extra` holds named arguments (x, y, width, height) for the layer;
   * a state call (`inState`) only takes the textures.
   */
  function tilesCall(columns, rows, assets, extra = [], inState = false) {
    if (columns === 2 && rows === 2) {
      const args = inState ? assets.map(str) : assets.map((a, i) => `${QUADRANT_ARGS[i]} = ${str(a)}`).concat(extra);
      return ['quadrants(', ...indent(commaList(args)), ')'];
    }
    const list = ['listOf(', ...indent(commaList(assets.map(str))), ')'];
    if (inState) return [`tiles(${columns}, ${rows}, ${list[0]}`, ...list.slice(1, -1), list[list.length - 1] + ')'];
    const lines = ['tiles(', ...indent([`columns = ${columns},`, `tileRows = ${rows},`, 'assets = ' + list[0], ...list.slice(1, -1), list[list.length - 1] + (extra.length ? ',' : '')])];
    lines.push(...indent(commaList(extra)), ')');
    return lines;
  }

  /** Named size arguments of a tiles call; 0 and the container size are left out because they are the defaults. */
  function tilesExtra(ctx, x, y, width, height) {
    const extra = [];
    if (x) extra.push(`x = ${x}`);
    if (y) extra.push(`y = ${y}`);
    if (width && width !== M.WIDTH) extra.push(`width = ${width}`);
    if (height && height !== M.containerHeight(ctx.screen.rows)) extra.push(`height = ${height}`);
    return extra;
  }

  /** Parts a state of the layer overrides, by uid; these parts need an explicit id in the code. */
  function overriddenParts(layer) {
    const set = new Set();
    for (const state of layer.states) for (const uid of Object.keys(state.parts || {})) set.add(uid);
    return set;
  }

  function layerBlock(ctx, layer) {
    const body = [];
    const basePlan = splitPlan(layer.texture, layer.height);
    const texture = basePlan ? '' : layer.texture;
    let head;
    if (layer.kind === 'BACKGROUND' && layer.id === 'background' && layer.z === 0) {
      head = texture ? `background(${str(texture)})` : 'background';
    } else if (layer.kind === 'OVERLAY' && texture) {
      const args = [str(texture)];
      if (layer.id !== 'overlay') args.push(`id = ${str(layer.id)}`);
      if (layer.z) args.push(`z = ${layer.z}`);
      head = `overlay(${args.join(', ')})`;
    } else {
      const args = [str(layer.id)];
      if (layer.kind !== 'CONTENT' || layer.z) {
        ctx.use('LayerKind');
        args.push(`LayerKind.${layer.kind}`);
      }
      if (layer.z) args.push(`z = ${layer.z}`);
      head = `layer(${args.join(', ')})`;
      if (texture) body.push(`texture(${str(texture)})`);
    }
    if (layer.offsetX || layer.offsetY) body.push(`offset(${layer.offsetX}, ${layer.offsetY})`);
    if (layer.height && !basePlan) body.push(`height(${layer.height})`);
    if (!layer.visible) body.push('visible(false)');
    if (basePlan) body.push(...tilesCall(basePlan.columns, basePlan.rows, basePlan.ids, tilesExtra(ctx, 0, 0, basePlan.displayW, basePlan.displayH)));
    body.push(...partMembers(ctx, layer));
    for (const state of layer.states) {
      const stateBody = [];
      const statePlan = basePlan ? splitPlan(state.texture, layer.height) : null;
      if (statePlan) stateBody.push(...tilesCall(statePlan.columns, statePlan.rows, statePlan.ids, [], true));
      else if (state.texture) stateBody.push(`texture(${str(state.texture)})`);
      if (state.visible === 'true' || state.visible === 'false') stateBody.push(`visible(${state.visible})`);
      stateBody.push(...partStateLines(layer, state));
      if (stateBody.length) body.push(...block(`state(${str(state.name)})`, stateBody));
      else body.push(`state(${str(state.name)}) {}`);
    }
    if (layer.initialState) body.push(`initialState(${str(layer.initialState)})`);
    body.push(...slotAndTextMembers(ctx, layer));
    if (!body.length && head === 'background') return ['background {}'];
    return block(head, body);
  }

  /** The part overrides of a layer state: `part("id") { ... }` or the textures of a tile grid. */
  function partStateLines(layer, state) {
    const lines = [];
    for (const part of layer.parts) {
      const o = (state.parts || {})[part.uid];
      if (!o) continue;
      const visible = o.visible === 'true' || o.visible === 'false' ? `visible(${o.visible})` : null;
      if (part.type === 'tiles') {
        if (o.assets && o.assets.length) lines.push(...tilesCall(part.columns, part.tileRows, o.assets, [], true));
        if (visible) for (const name of tileNames(part.columns, part.tileRows)) lines.push(`part(${str(name)}) { ${visible} }`);
        continue;
      }
      const plan = splitPlan(part.texture, part.height);
      if (plan) {
        const overridePlan = splitPlan(o.texture, part.height);
        if (overridePlan) lines.push(...tilesCall(overridePlan.columns, overridePlan.rows, overridePlan.ids, [], true));
        if (visible) for (const name of tileNames(plan.columns, plan.rows)) lines.push(`part(${str(name)}) { ${visible} }`);
        continue;
      }
      const partBody = [];
      if (o.texture) partBody.push(`texture(${str(o.texture)})`);
      if (visible) partBody.push(visible);
      if (partBody.length) lines.push(`part(${str(M.partName(layer, part))}) { ${partBody.join('; ')} }`);
    }
    return lines;
  }

  /** Parts, slots and texts of a layer (also used for the implicit `content` layer on the screen). */
  function members(ctx, layer) {
    return [...partMembers(ctx, layer), ...slotAndTextMembers(ctx, layer)];
  }

  function partMembers(ctx, layer) {
    const named = overriddenParts(layer);
    return layer.parts.flatMap(part => partLines(ctx, layer, part, named.has(part.uid)));
  }

  function slotAndTextMembers(ctx, layer) {
    return [...slotLines(ctx, layer), ...layer.texts.flatMap(text => textLines(ctx, text))];
  }

  function partLines(ctx, layer, part, needsId) {
    if (part.type === 'tiles') {
      return tilesCall(part.columns, part.tileRows, part.assets, tilesExtra(ctx, part.x, part.y, part.width, part.height));
    }
    const plan = splitPlan(part.texture, part.height);
    if (plan) return tilesCall(plan.columns, plan.rows, plan.ids, tilesExtra(ctx, part.x, part.y, plan.displayW, plan.displayH));
    const args = [str(part.texture)];
    if (part.x) args.push(`x = ${part.x}`);
    if (part.y) args.push(`y = ${part.y}`);
    if (part.height) args.push(`height = ${part.height}`);
    if (part.id || needsId) args.push(`id = ${str(M.partName(layer, part))}`);
    if (!part.visible) args.push('visible = false');
    return [`part(${args.join(', ')})`];
  }

  /** Every texture of the screens and dialog images that the export splits into tiles, as plans (one per texture id). */
  function splitTextures(project, screens, dialogs = []) {
    const plans = new Map();
    const add = (id, height) => {
      const plan = splitPlan(id, height);
      if (plan && !plans.has(plan.id)) plans.set(plan.id, plan);
    };
    for (const screen of screens) {
      for (const layer of screen.layers) {
        add(layer.texture, layer.height);
        for (const state of layer.states) {
          add(state.texture, layer.height);
          for (const [uid, o] of Object.entries(state.parts || {})) {
            const part = layer.parts.find(p => p.uid === uid);
            if (part && part.type !== 'tiles') add(o.texture, part.height);
          }
        }
        for (const part of layer.parts) if (part.type !== 'tiles') add(part.texture, part.height);
      }
    }
    for (const d of dialogs) for (const b of d.body) if (b.kind === 'image') add(b.texture, b.height);
    return [...plans.values()];
  }

  /** Every texture id the screens, cursor UIs and items use, to load them before an export. */
  function usedTextures(project, screens, cursors = [], dialogs = []) {
    const ids = new Set();
    for (const d of dialogs) for (const b of d.body) if (b.kind === 'image') ids.add(b.texture);
    for (const cursor of cursors) {
      ids.add(cursor.background);
      ids.add(cursor.cursor.texture);
      cursor.cursor.states.forEach(st => ids.add(st.texture));
      cursor.elements.forEach(e => { ids.add(e.texture); e.states.forEach(st => ids.add(st.texture)); });
    }
    for (const screen of screens) {
      for (const layer of screen.layers) {
        ids.add(layer.texture);
        layer.states.forEach(s => { ids.add(s.texture); Object.values(s.parts || {}).forEach(o => { ids.add(o.texture); (o.assets || []).forEach(a => ids.add(a)); }); });
        layer.parts.forEach(p => { ids.add(p.texture); (p.assets || []).forEach(a => ids.add(a)); });
        layer.slots.forEach(s => { ids.add(s.button); s.states.forEach(st => ids.add(st.button)); });
      }
    }
    project.items.forEach(i => ids.add(i.texture));
    project.designs.forEach(d => ids.add(d.id));
    ids.delete('');
    ids.delete(undefined);
    return [...ids];
  }

  function slotBody(ctx, layer, slot) {
    const body = [];
    if (slot.item) body.push(`item(${str(slot.item)})`);
    if (slot.button) body.push(slot.buttonHeight === 18 ? `button(${str(slot.button)})` : `button(${str(slot.button)}, height = ${slot.buttonHeight})`);
    if (slot.offsetX || slot.offsetY) body.push(`buttonOffset(${slot.offsetX}, ${slot.offsetY})`);
    if (!slot.hover) body.push('hover(false)');
    if (!slot.clickable) body.push('clickable(false)');
    for (const state of slot.states) {
      const stateBody = [];
      if (state.item) stateBody.push(`item(${str(state.item)})`);
      if (state.button) stateBody.push(`button(${str(state.button)})`);
      if (state.clickable === 'true' || state.clickable === 'false') stateBody.push(`clickable(${state.clickable})`);
      if (stateBody.length) body.push(...block(`state(${str(state.name)})`, stateBody));
      else body.push(`state(${str(state.name)}) {}`);
    }
    if (slot.initialState) body.push(`initialState(${str(slot.initialState)})`);
    body.push(...actionLines(ctx, slot.action));
    return body;
  }

  /** The click handler of a slot; `mainSlot` is set for the extra slots of a wide button (they switch the main slot). */
  function actionLines(ctx, action, mainSlot = null) {
    const value = (action.value || '').trim();
    switch (action.type) {
      case 'close':
        return ['onClick { it.menu.close() }'];
      case 'open':
        ctx.use('UiApi');
        return [`onClick { UiApi.service.open(it.player, ${screenRef(ctx, value)}) }`];
      case 'dialog': {
        const call = dialogCall(ctx, value, 'it.player');
        return call ? [`onClick { ${call} }`] : [];
      }
      case 'command':
        return [`onClick { it.player.performCommand(${str(value.replace(/^\//, ''))}) }`];
      case 'message':
        return [`onClick { it.player.sendRichMessage(${str(value)}) }`];
      case 'state':
        return [
          'onClick {',
          `${INDENT}val handle = it.menu.slot(it.layer, ${mainSlot == null ? 'it.slot' : mainSlot})`,
          `${INDENT}handle.state(if (handle.state == ${str(value)}) null else ${str(value)})`,
          '}'
        ];
      case 'custom':
        if (!value) return [];
        ctx.use('ClickContext');
        ctx.helpers.set(value, true);
        return [`onClick { ${value}(it) }`];
      default:
        return [];
    }
  }

  /**
   * Slots sorted by number; neighbours with identical bodies become `slots(a..b)`. A button that spans several slots
   * also declares the slots it covers, with the same click handler, so that the whole button reacts.
   */
  function slotLines(ctx, layer) {
    const entries = [];
    for (const slot of layer.slots) {
      entries.push({ n: slot.slot, body: slotBody(ctx, layer, slot) });
      const action = actionLines(ctx, slot.action, slot.slot);
      if (!action.length) continue;
      const body = [...(slot.hover ? [] : ['hover(false)']), ...(slot.clickable ? [] : ['clickable(false)']), ...action];
      for (const n of M.coveredSlots(slot, ctx.screen.rows)) entries.push({ n, body });
    }
    entries.sort((a, b) => a.n - b.n);
    const lines = [];
    let i = 0;
    while (i < entries.length) {
      let j = i;
      const key = entries[i].body.join('\n');
      while (j + 1 < entries.length && entries[j + 1].n === entries[j].n + 1 && entries[j + 1].body.join('\n') === key) j++;
      const head = j > i ? `slots(${entries[i].n}..${entries[j].n})` : `slot(${entries[i].n})`;
      lines.push(...block(head, entries[i].body));
      i = j + 1;
    }
    return lines;
  }

  function textLines(ctx, text) {
    const body = [];
    if (text.align !== 'LEFT') {
      ctx.use('TextAlign');
      body.push(`align(TextAlign.${text.align})`);
    }
    if (text.color.toUpperCase() !== '#FFFFFF') body.push(`color(${str(text.color.toUpperCase())})`);
    if (text.font) body.push(`font(${str(text.font)}, height = ${text.fontHeight})`);
    if (text.mode === 'fixed') body.push(`value(${str(text.value)})`);
    else if (text.mode === 'translated') body.push(`translated(${str(text.key)})`);
    else body.push(`plain { player -> ${text.expr.trim() || 'null'} }`);
    return block(`text(${str(text.id)}, x = ${text.x}, y = ${text.y})`, body);
  }

  function itemFile(item, packageName) {
    const imports = new Set([IMPORTS.CustomItem, IMPORTS.ItemSpec]);
    const body = [];
    if (item.material && item.material !== 'PAPER') {
      imports.add(IMPORTS.Material);
      body.push(`material = Material.${item.material}`);
    }
    body.push(`texture(${str(item.texture)})`);
    if (item.nameKey) body.push(`name(${str(item.nameKey)})`);
    const className = M.itemClass(item);
    const lines = [
      `class ${className} : CustomItem(${str(item.id)}) {`,
      ...indent(block('override fun ItemSpec.define()', body)),
      '}'
    ];
    return { name: `${className}.kt`, packageName, content: header(packageName, imports) + lines.join('\n') + '\n' };
  }

  // ---------- dialogs ----------

  const floatLiteral = v => {
    const n = Number(v);
    return (Number.isInteger(n) ? n.toFixed(0) : String(n)) + 'f';
  };

  /** ItemStack expression for the item of a dialog body: a game item or a custom item of the project. */
  function itemStack(ctx, id) {
    const custom = ctx.project.items.find(i => i.id === id);
    ctx.use('ItemStack');
    ctx.use('Material');
    if (custom) {
      const pkg = itemPackage(ctx.project);
      ctx.useClass(pkg, M.itemClass(custom));
      return `${M.itemClass(custom)}().create() ?: ItemStack(Material.PAPER)`;
    }
    const name = (id.split(':')[1] || 'paper').toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    return `ItemStack(Material.${name})`;
  }

  /** The lambda of a dialog button, or '' for a button that only closes the dialog. */
  function dialogButtonLambda(ctx, button) {
    const a = button.action;
    const value = (a.value || '').trim();
    switch (a.type) {
      case 'message': return ` { player.sendRichMessage(${str(value)}) }`;
      case 'command': return ` { player.performCommand(${str(value.replace(/^\//, ''))}) }`;
      case 'open': ctx.use('UiApi'); return ` { UiApi.service.open(player, ${screenRef(ctx, value)}) }`;
      case 'dialog': { const call = dialogCall(ctx, value, 'player'); return call ? ` { ${call} }` : ''; }
      case 'custom':
        if (!M.KOTLIN_ID_RE.test(value)) return '';
        ctx.helpers.set(value, 'DialogResponse');
        ctx.use('DialogResponse');
        return ` { ${value}(it) }`;
      default: return '';
    }
  }

  function dialogButtonCall(ctx, button) {
    const args = [str(button.labelKey)];
    if (button.tooltipKey) args.push(`tooltipKey = ${str(button.tooltipKey)}`);
    if (button.width !== 150) args.push(`width = ${button.width}`);
    return `button(${args.join(', ')})${dialogButtonLambda(ctx, button)}`;
  }

  function dialogFile(project, dialog) {
    const ctx = new Context(project, null, [IMPORTS.Dialog, IMPORTS.Player], dialog.packageName);
    const body = [];
    if (!dialog.canCloseWithEscape) body.push('canCloseWithEscape = false');
    if (dialog.pause === 'true' || dialog.pause === 'false') body.push(`pause = ${dialog.pause}`);
    if (dialog.afterAction !== 'CLOSE') { ctx.use('DialogAfter'); body.push(`afterAction = DialogAfter.${dialog.afterAction}`); }
    if (body.length) body.push('');
    for (const b of dialog.body) {
      if (b.kind === 'item') {
        const args = [itemStack(ctx, b.item)];
        if (b.descriptionKey) args.push(`descriptionKey = ${str(b.descriptionKey)}`);
        if (!b.showDecorations) args.push('showDecorations = false');
        if (!b.showTooltip) args.push('showTooltip = false');
        if (b.width !== 16) args.push(`width = ${b.width}`);
        if (b.height !== 16) args.push(`height = ${b.height}`);
        body.push(`item(${args.join(', ')})`);
      } else if (b.kind === 'image') {
        const image = imageOf(project, b);
        if (!image) continue;
        ctx.useClass(imagePackage(project), image.className);
        body.push(`image(${image.className}())`);
      } else body.push(`message(${str(b.key)}${b.width !== 200 ? `, width = ${b.width}` : ''})`);
    }
    for (const input of dialog.inputs) {
      const args = [str(input.key), str(input.labelKey)];
      if (input.kind === 'text') {
        if (input.initial) args.push(`initial = ${str(input.initial)}`);
        if (input.maxLength !== 32) args.push(`maxLength = ${input.maxLength}`);
        if (input.width !== 200) args.push(`width = ${input.width}`);
        if (!input.labelVisible) args.push('labelVisible = false');
        if (input.maxLines > 1) args.push(`maxLines = ${input.maxLines}`);
        body.push(`text(${args.join(', ')})`);
      } else if (input.kind === 'bool') {
        if (input.initial) args.push('initial = true');
        body.push(`bool(${args.join(', ')})`);
      } else if (input.kind === 'number') {
        args.push(`min = ${floatLiteral(input.min)}`, `max = ${floatLiteral(input.max)}`);
        if (input.initial !== '' && input.initial != null) args.push(`initial = ${floatLiteral(input.initial)}`);
        if (input.step) args.push(`step = ${floatLiteral(input.step)}`);
        if (input.width !== 200) args.push(`width = ${input.width}`);
        if (input.labelFormat) args.push(`labelFormat = ${str(input.labelFormat)}`);
        body.push(`number(${args.join(', ')})`);
      } else if (input.kind === 'options') {
        ctx.use('DialogOption');
        const options = input.options.map(o => `DialogOption(${str(o.id)}, ${str(o.labelKey)}${o.initial ? ', initial = true' : ''})`);
        const tail = input.width !== 200 ? [`width = ${input.width}`] : [];
        body.push('options(', ...indent([`${args[0]},`, `${args[1]},`, 'listOf(', ...indent(commaList(options)), ')' + (tail.length ? ',' : ''), ...tail]), ')');
      }
    }
    const buttons = dialog.buttons;
    if (dialog.type === 'notice' && buttons[0]) {
      body.push(`notice(${dialogButtonCall(ctx, buttons[0])})`);
    } else if (dialog.type === 'confirm' && buttons.length >= 2) {
      body.push('confirm(', `${INDENT}yes = ${dialogButtonCall(ctx, buttons[0])},`, `${INDENT}no = ${dialogButtonCall(ctx, buttons[1])}`, ')');
    } else if (dialog.type === 'actions') {
      const extra = [];
      if (dialog.columns !== 1) extra.push(`columns = ${dialog.columns}`);
      if (dialog.exit) extra.push(`exit = ${dialogButtonCall(ctx, dialog.exit)}`);
      body.push('actions(', `${INDENT}listOf(`, ...indent(commaList(buttons.map(b => dialogButtonCall(ctx, b))), 2), `${INDENT})${extra.length ? ',' : ''}`, ...indent(commaList(extra)), ')');
    }
    const className = M.dialogClass(dialog);
    const lines = [`class ${className}(player: Player) : Dialog(player, ${str(dialog.titleKey)}) {`];
    lines.push(...indent(block('init', body)));
    for (const [name] of ctx.helpers) {
      lines.push('');
      lines.push(...indent([`private fun ${name}(response: DialogResponse) {`, '}']));
    }
    lines.push('}');
    return { name: `${className}.kt`, packageName: dialog.packageName, content: header(dialog.packageName, ctx.imports) + lines.join('\n') + '\n' };
  }

  // ---------- cursor UIs ----------

  function elementActionLines(ctx, element) {
    const a = element.action;
    const value = (a.value || '').trim();
    switch (a.type) {
      case 'close': return ['onClick { it.session.close() }'];
      case 'message': return [`onClick { it.player.sendRichMessage(${str(value)}) }`];
      case 'command': return [`onClick { it.player.performCommand(${str(value.replace(/^\//, ''))}) }`];
      case 'open':
        ctx.use('UiApi');
        return ['onClick {', `${INDENT}it.session.close()`, `${INDENT}UiApi.service.open(it.player, ${screenRef(ctx, value)})`, '}'];
      case 'dialog': { const call = dialogCall(ctx, value, 'it.player'); return call ? [`onClick { ${call} }`] : []; }
      case 'state': {
        const key = str(`${element.id}.${value}`);
        return [
          'onClick {',
          `${INDENT}val on = it.session.data[${key}] != true`,
          `${INDENT}it.session.data[${key}] = on`,
          `${INDENT}it.session.state(${str(element.id)}, if (on) ${str(value)} else null)`,
          '}'
        ];
      }
      case 'custom':
        if (!M.KOTLIN_ID_RE.test(value)) return [];
        ctx.helpers.set(value, 'ElementClick');
        ctx.use('ElementClick');
        return [`onClick { ${value}(it) }`];
      default: return [];
    }
  }

  function elementLines(ctx, e) {
    const body = [];
    if (e.z) body.push(`z = ${e.z}`);
    body.push(`bounds(${e.x}, ${e.y}, ${e.w}, ${e.h})`);
    if (e.texture) body.push(`texture(${str(e.texture)})`);
    if (!e.visible) body.push('visible(false)');
    if (!e.interactive) body.push('interactive(false)');
    for (const st of e.states) {
      const sb = [];
      if (st.texture) sb.push(`texture(${str(st.texture)})`);
      if (st.bounds) sb.push(`bounds(${st.bounds.x}, ${st.bounds.y}, ${st.bounds.w}, ${st.bounds.h})`);
      if (st.visible === 'true' || st.visible === 'false') sb.push(`visible(${st.visible})`);
      if (st.interactive === 'true' || st.interactive === 'false') sb.push(`interactive(${st.interactive})`);
      body.push(...(sb.length ? block(`state(${str(st.name)})`, sb) : [`state(${str(st.name)}) {}`]));
    }
    if (e.initialState) body.push(`initialState(${str(e.initialState)})`);
    body.push(...elementActionLines(ctx, e));
    return block(`element(${str(e.id)})`, body);
  }

  function cursorFile(project, cursor) {
    const ctx = new Context(project, null, [IMPORTS.CursorScreen, IMPORTS.CursorSpec], cursor.packageName);
    const body = [];
    if (cursor.mode === 'CLIENT') {
      ctx.use('CursorMode');
      body.push('mode(CursorMode.CLIENT)');
      if (cursor.rows !== 6) body.push(`rows(${cursor.rows})`);
      if (cursor.titleKey) body.push(`title(${str(cursor.titleKey)})`);
    } else {
      if (cursor.canvasW !== 480 || cursor.canvasH !== 270) body.push(`canvas(${cursor.canvasW}, ${cursor.canvasH})`);
      if (Number(cursor.sensitivity) !== 4) body.push(`sensitivity(${floatLiteral(cursor.sensitivity)})`);
      if (cursor.closeKey !== 'SNEAK') {
        if (cursor.closeKey === 'none') body.push('closeKey(null)');
        else { ctx.use('CursorKey'); body.push(`closeKey(CursorKey.${cursor.closeKey})`); }
      }
    }
    if (cursor.background) body.push(`background(${str(cursor.background)})`);
    const c = cursor.cursor;
    if (c.texture) {
      const cb = [];
      if (c.hotspotX || c.hotspotY) cb.push(`hotspot(${c.hotspotX}, ${c.hotspotY})`);
      if (c.height) cb.push(`height(${c.height})`);
      for (const st of c.states) if (st.name && st.texture) cb.push(`state(${str(st.name)}, ${str(st.texture)})`);
      body.push(...block(`cursor(${str(c.texture)})`, cb));
    }
    for (const e of cursor.elements) {
      body.push('');
      body.push(...elementLines(ctx, e));
    }
    const className = M.cursorClass(cursor);
    const lines = [`class ${className} : CursorScreen(ID) {`];
    lines.push(...indent(block('override fun CursorSpec.define()', body)));
    for (const [name] of ctx.helpers) {
      lines.push('');
      lines.push(...indent([`private fun ${name}(click: ElementClick) {`, '}']));
    }
    lines.push('');
    lines.push(...indent(['companion object {', `${INDENT}const val ID = ${str(cursor.id)}`, '}']));
    lines.push('}');
    return { name: `${className}.kt`, packageName: cursor.packageName, content: header(cursor.packageName, ctx.imports) + lines.join('\n') + '\n' };
  }

  // ---------- registration, translations, file list ----------

  const itemPackage = project => (project.screens[0]?.packageName || 'de.example.plugin').replace(/\.screen$/, '') + '.item';
  const imagePackage = project => itemPackage(project).replace(/\.item$/, '.image');

  /**
   * All dialog images of the project, one per texture, height and background flag. The id is the texture id; a texture
   * used in several ways gets `<texture>_<height>` (plus `_bg` for a background) per use. Taken from the whole project so
   * that names do not depend on the export. PNGs over 256 px carry their tiles (`tiles`), drawn side by side.
   */
  function dialogImages(project) {
    const uses = new Map();
    for (const d of project.dialogs) for (const b of d.body) {
      if (b.kind !== 'image' || !b.texture) continue;
      if (!uses.has(b.texture)) uses.set(b.texture, new Map());
      uses.get(b.texture).set(`${b.height}|${!!b.background}`, { height: b.height, background: !!b.background });
    }
    const list = [];
    const names = new Set();
    for (const [texture, variants] of uses) {
      const sorted = [...variants.values()].sort((a, b) => a.height - b.height || a.background - b.background);
      for (const { height, background } of sorted) {
        const id = variants.size > 1 ? `${texture}_${height}${background ? '_bg' : ''}` : texture;
        let className = M.className(id, background ? 'Background' : 'Image');
        const suffix = background ? 'Background' : 'Image';
        for (let i = 2; names.has(className); i++) className = M.className(id, suffix).replace(new RegExp(suffix + '$'), `${i}${suffix}`);
        names.add(className);
        const plan = splitPlan(texture, height);
        list.push({ id, texture, height, background, className, tiles: plan ? plan.ids : null });
      }
    }
    return list;
  }

  const sameImage = (image, b) => image.texture === b.texture && image.height === b.height && image.background === !!b.background;
  const imageOf = (project, b) => dialogImages(project).find(i => sameImage(i, b)) || null;

  /** Images the dialogs of an export use. */
  const usedImages = (project, dialogs) => {
    const all = dialogImages(project);
    return all.filter(image => dialogs.some(d => d.body.some(b => b.kind === 'image' && sameImage(image, b))));
  };

  function imageFile(image, packageName) {
    const textures = image.tiles || [image.texture];
    const args = [str(textures[0]), `height = ${image.height}`];
    if (image.id !== textures[0]) args.push(`id = ${str(image.id)}`);
    if (textures.length > 1) args.push(`parts = listOf(${textures.slice(1).map(str).join(', ')})`);
    if (image.background) args.push('background = true');
    const call = args.join(', ');
    const declaration = call.length > 80
      ? `class ${image.className} : DialogImage(\n${args.map(a => '    ' + a).join(',\n')}\n)`
      : `class ${image.className} : DialogImage(${call})`;
    const content = header(packageName, [IMPORTS.DialogImage]) + declaration + '\n';
    return { name: `${image.className}.kt`, packageName, content };
  }

  /** The snippet for `onEnable`: registers every screen, cursor UI and item of the export; dialogs need no registration. */
  function registration(project, set) {
    const names = [
      ...set.screens.map(s => M.screenClass(s) + '()'),
      ...set.cursors.map(c => M.cursorClass(c) + '()'),
      ...project.items.map(i => M.itemClass(i) + '()'),
      ...usedImages(project, set.dialogs).map(i => i.className + '()')
    ];
    const call = names.length > 3
      ? ['register(', ...indent(names.map((n, i) => n + (i < names.length - 1 ? ',' : ''))), ')']
      : [`register(${names.join(', ')})`];
    const usage = [
      ...set.screens.slice(0, 1).map(s => `${M.screenClass(s)}().open(player)`),
      ...set.cursors.slice(0, 1).map(c => `${M.cursorClass(c)}().open(player)`),
      ...set.dialogs.slice(0, 1).map(d => `${M.dialogClass(d)}(player).open()`)
    ];
    return [
      `import ${IMPORTS.register}`,
      '',
      'override fun onEnable() {',
      ...indent(names.length ? call : ['// nichts zu registrieren']),
      '}',
      '',
      ...usage
    ].join('\n') + '\n';
  }

  /** Every translation key of the export with the preview text from the editor, `key = text` per line. */
  function translations(project, set) {
    const lines = [];
    const add = (key, text) => { if (key) lines.push(`${key} = ${text || ''}`); };
    for (const screen of set.screens) {
      add(screen.titleKey, screen.titlePreview);
      for (const layer of screen.layers) for (const t of layer.texts) if (t.mode === 'translated') add(t.key, t.sample);
    }
    for (const item of project.items) add(item.nameKey, '');
    for (const d of set.dialogs) {
      add(d.titleKey, d.titlePreview);
      d.body.forEach(b => (b.kind === 'item' ? add(b.descriptionKey, b.descriptionPreview) : b.kind === 'message' ? add(b.key, b.preview) : null));
      d.inputs.forEach(i => { add(i.labelKey, i.labelPreview); (i.options || []).forEach(o => add(o.labelKey, o.labelPreview)); });
      [...d.buttons, ...(d.exit ? [d.exit] : [])].forEach(b => { add(b.labelKey, b.labelPreview); add(b.tooltipKey, b.tooltipPreview); });
    }
    for (const c of set.cursors) if (c.mode === 'CLIENT') add(c.titleKey, c.titlePreview);
    const unique = [...new Map(lines.map(l => [l.split(' = ')[0], l])).values()];
    return ['# Übersetzungs-Keys des Exports mit den Vorschau-Texten aus dem Editor.', '# In den Übersetzungs-Provider von TCA-Core eintragen (locales.json, Datenbank, Tolgee oder Web-UI).', '', ...unique].join('\n') + '\n';
  }

  /** All files of an export: screens, dialogs, cursor UIs, items, the registration snippet and the translation keys. */
  function files(project, set) {
    const list = set.screens.map(s => ({ ...screenFile(project, s), kind: 'screen' }));
    for (const d of set.dialogs) list.push({ ...dialogFile(project, d), kind: 'dialog' });
    for (const c of set.cursors) list.push({ ...cursorFile(project, c), kind: 'cursor' });
    const itemPkg = itemPackage(project);
    for (const item of project.items) list.push({ ...itemFile(item, itemPkg), kind: 'item' });
    for (const image of usedImages(project, set.dialogs)) list.push({ ...imageFile(image, imagePackage(project)), kind: 'image' });
    list.push({ name: 'Registrierung.txt', kind: 'snippet', content: registration(project, set) });
    list.push({ name: 'Uebersetzungen.txt', kind: 'snippet', content: translations(project, set) });
    return list;
  }

  /** Very small Kotlin highlighter for the code view. */
  function highlight(code) {
    const escape = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const re = /("(?:[^"\\]|\\.)*")|\b(package|import|class|override|fun|val|var|private|companion|object|const|if|else|null|true|false|return)\b|\b(\d+)\b|\b([A-Z][A-Za-z0-9_]*)\b|\b([a-z][A-Za-z0-9_]*)(?=\s*[({])/g;
    let out = '';
    let last = 0;
    let match;
    while ((match = re.exec(code))) {
      out += escape(code.slice(last, match.index));
      const [token, s, kw, num, type, fn] = match;
      const cls = s ? 'str' : kw ? 'kw' : num ? 'num' : type ? 'ty' : fn ? 'fn' : '';
      out += `<span class="${cls}">${escape(token)}</span>`;
      last = match.index + token.length;
    }
    return out + escape(code.slice(last));
  }

  return { files, screenFile, dialogFile, cursorFile, itemFile, imageFile, dialogImages, highlight, str, splitTextures, usedTextures };
})();

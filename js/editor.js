'use strict';
window.TCA = window.TCA || {};

/** The editing surface: selection, dragging, keyboard nudging and dropping textures from the library. */
TCA.editor = (() => {
  const M = TCA.model;
  const R = TCA.render;
  const DRAG_TYPE = 'application/x-tca-asset';
  const PRIORITY = { text: 0, slot: 1, part: 2, layer: 2 };
  let canvas;
  let wrap;
  let hits = [];
  let hover = null;
  let drag = null;
  let dropPreview = null;
  let pointer = null;
  let draggingId = null;
  const ITEM_PATH = /(^|\/)(item|items|block|blocks|icon|icons)\//;
  const HANDLE_CURSOR = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', e: 'ew-resize', w: 'ew-resize', n: 'ns-resize', s: 'ns-resize' };

  const app = () => TCA.app;
  const view = () => TCA.app.state.view;

  function init() {
    canvas = document.getElementById('stage');
    wrap = document.getElementById('canvasWrap');
    canvas.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointerleave', () => { hover = null; pointer = null; status(); app().requestRender(); });
    wrap.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('dragover', onDragOver);
    canvas.addEventListener('dragleave', () => { dropPreview = null; app().requestRender(); });
    canvas.addEventListener('drop', onDrop);
    wrap.addEventListener('keydown', onKey);
    new ResizeObserver(() => {
      wrap.scrollLeft = Math.max(0, (canvas.offsetWidth - wrap.clientWidth) / 2);
      wrap.scrollTop = Math.max(0, (canvas.offsetHeight + 48 - wrap.clientHeight) / 2);
    }).observe(wrap);
  }

  function draw() {
    const screen = app().screen();
    const v = view();
    v.dpr = window.devicePixelRatio || 1;
    const world = R.worldSize(screen);
    const cssW = world.w * v.zoom;
    const cssH = world.h * v.zoom;
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';
    const pw = Math.round(cssW * v.dpr);
    const ph = Math.round(cssH * v.dpr);
    const resized = canvas.width !== pw || canvas.height !== ph;
    if (canvas.width !== pw) canvas.width = pw;
    if (canvas.height !== ph) canvas.height = ph;
    if (resized) {
      wrap.scrollLeft = Math.max(0, (cssW - wrap.clientWidth) / 2);
      wrap.scrollTop = Math.max(0, (cssH - wrap.clientHeight) / 2);
    }
    const sel = app().state.selection;
    const focus = new Set();
    if (sel.uid) {
      focus.add(sel.uid);
      const found = M.find(screen, sel.uid);
      if (found) focus.add(found.layer.uid);
    }
    hits = R.render(canvas, app().state.project, screen, v, focus);
    if (hover && (!sel.uid || hover.element.uid !== sel.uid)) R.highlight(canvas, hover.rect, v, '#ffffff88', true);
    const selected = selectionRect();
    if (selected) R.highlight(canvas, selected, v, '#4fb3ff', false);
    const resizable = resizeTarget();
    if (resizable) R.handles(canvas, resizable.rect, v, resizable.corners);
    if (dropPreview) R.highlight(canvas, dropPreview, v, dropPreview.color || '#5ad19a', true);
    if (drag && drag.guides) R.snapLines(canvas, screen, v, drag.guides.xs, drag.guides.ys);
  }

  /**
   * The selected element when its size can be changed, with the rectangle the handles sit on: textures of layers and
   * parts and slot buttons. Corners keep the aspect ratio, edge handles change only the width or only the height (the
   * export then writes a stretched copy). Tile grids only get corners.
   */
  function resizeTarget() {
    const sel = app().state.selection;
    if (!sel.uid || sel.type === 'text') return null;
    const hit = hits.find(x => x.element.uid === sel.uid);
    if (!hit) return null;
    const el = hit.element;
    if (hit.type === 'slot') {
      const rs = M.resolveSlot(el, M.previewState(el));
      if (!rs.button) return null;
      const size = R.displaySize(rs.button, rs.buttonHeight, rs.buttonWidth) || { w: rs.buttonWidth || rs.buttonHeight, h: rs.buttonHeight };
      return { hit, corners: ['se', 'e', 's'], rect: { x: M.slotX(el.slot) + rs.offsetX, y: M.slotY(el.slot) + rs.offsetY, w: size.w, h: size.h } };
    }
    if (hit.type === 'part' && el.type === 'tiles') return { hit, corners: ['nw', 'ne', 'sw', 'se'], rect: hit.rect };
    if (hit.type === 'layer' || hit.type === 'part') return { hit, corners: ['nw', 'ne', 'sw', 'se', 'n', 'e', 's', 'w'], rect: hit.rect };
    return null;
  }

  /** Resize handle under the point, or null. */
  function handleAt(p) {
    const target = resizeTarget();
    if (!target) return null;
    const r = target.rect;
    const reach = 6 / view().zoom;
    for (const c of target.corners) {
      const x = r.x + (c.includes('e') ? r.w : c.includes('w') ? 0 : r.w / 2);
      const y = r.y + (c.includes('s') ? r.h : c.includes('n') ? 0 : r.h / 2);
      if (Math.abs(p.x - x) <= reach && Math.abs(p.y - y) <= reach) return { target, corner: c };
    }
    return null;
  }

  function selectionRect() {
    const sel = app().state.selection;
    if (sel.type === 'emptySlot') return { x: M.slotX(sel.slot), y: M.slotY(sel.slot), w: 18, h: 18 };
    if (!sel.uid) return null;
    const hit = hits.find(h => h.element.uid === sel.uid);
    return hit ? hit.rect : null;
  }

  function point(ev) {
    const rect = canvas.getBoundingClientRect();
    const v = view();
    return { x: (ev.clientX - rect.left) / v.zoom - R.MARGIN_X, y: (ev.clientY - rect.top) / v.zoom - R.MARGIN_Y };
  }

  const inside = (r, p) => p.x >= r.x && p.y >= r.y && p.x < r.x + r.w && p.y < r.y + r.h;

  /** Topmost element under the point; texts and slots win over large textures so they stay reachable under overlays. */
  function pick(p) {
    let best = null;
    for (let i = hits.length - 1; i >= 0; i--) {
      const hit = hits[i];
      if (!inside(hit.rect, p)) continue;
      if (!best || PRIORITY[hit.type] < PRIORITY[best.type]) best = hit;
    }
    return best;
  }

  function onDown(ev) {
    if (ev.button !== 0) return;
    wrap.focus({ preventScroll: true });
    const p = point(ev);
    const screen = app().screen();
    const handle = handleAt(p);
    if (handle) {
      const { hit, rect } = handle.target;
      const el = hit.element;
      drag = {
        resize: handle.corner, hit, start: p, moved: false, rect: { ...rect }, guides: null,
        targets: snapTargets(screen, hit),
        orig: hit.type === 'layer' ? { x: el.offsetX, y: el.offsetY } : hit.type === 'slot' ? { x: el.offsetX, y: el.offsetY } : { x: el.x, y: el.y }
      };
      ev.preventDefault();
      return;
    }
    const hit = pick(p);
    if (hit) {
      app().select({ type: hit.type, uid: hit.element.uid });
      const el = hit.element;
      const graphic = hit.type === 'slot' && !ev.altKey ? buttonRect(el) : null;
      drag = {
        hit, start: p, moved: false, alt: ev.altKey, free: !!graphic, rect: { ...(graphic || hit.rect) }, guides: null,
        targets: hit.type === 'slot' && !graphic ? null : snapTargets(screen, hit),
        orig: hit.type === 'layer' ? { x: el.offsetX, y: el.offsetY }
          : hit.type === 'slot' ? { x: el.offsetX, y: el.offsetY, slot: el.slot, graphic }
          : { x: el.x, y: el.y }
      };
      ev.preventDefault();
    } else {
      const slot = M.slotAt(p.x, p.y, screen.rows);
      app().select(slot >= 0 ? { type: 'emptySlot', slot } : { type: 'screen' });
    }
  }

  /** Where the button graphic of a slot sits (container pixels), or null when the slot shows no button. */
  function buttonRect(slot) {
    const rs = M.resolveSlot(slot, M.previewState(slot));
    if (!rs.button) return null;
    const size = R.displaySize(rs.button, rs.buttonHeight, rs.buttonWidth) || { w: rs.buttonWidth || rs.buttonHeight, h: rs.buttonHeight };
    return { x: M.slotX(slot.slot) + slot.offsetX, y: M.slotY(slot.slot) + slot.offsetY, w: size.w, h: size.h };
  }

  /**
   * The click slots of a button graphic at `rect`: every slot whose centre lies on the graphic. The top left one is the
   * slot of the button, the others are its span. A graphic that covers no centre belongs to the slot under its centre.
   */
  function slotsUnder(rect, rows) {
    const columns = [];
    const lines = [];
    for (let c = 0; c < M.COLUMNS; c++) {
      const cx = 7 + c * 18 + 9;
      if (cx >= rect.x && cx < rect.x + rect.w) columns.push(c);
    }
    for (let r = 0; r < rows; r++) {
      const cy = 17 + r * 18 + 9;
      if (cy >= rect.y && cy < rect.y + rect.h) lines.push(r);
    }
    if (columns.length && lines.length) return { slot: lines[0] * M.COLUMNS + columns[0], spanX: columns.length, spanY: lines.length };
    const slot = M.slotAt(rect.x + rect.w / 2, rect.y + rect.h / 2, rows);
    return slot >= 0 ? { slot, spanX: 1, spanY: 1 } : null;
  }

  /**
   * Moves a button graphic freely and lets the slot grid decide where it can be clicked: slot, span and offset follow
   * the graphic. Refused when the graphic would cover a slot another button or item of the layer already uses.
   */
  function moveButton(d, dx, dy, rows) {
    const el = d.hit.element;
    const rect = { ...d.orig.graphic, x: d.orig.graphic.x + dx, y: d.orig.graphic.y + dy };
    const under = slotsUnder(rect, rows);
    if (!under) return false;
    if (!fits(d.hit.layer, { ...el, spanX: under.spanX, spanY: under.spanY }, under.slot, rows, el)) return false;
    const offsetX = rect.x - M.slotX(under.slot);
    const offsetY = rect.y - M.slotY(under.slot);
    if (el.slot === under.slot && el.spanX === under.spanX && el.spanY === under.spanY && el.offsetX === offsetX && el.offsetY === offsetY) return false;
    Object.assign(el, under, { offsetX, offsetY });
    return true;
  }

  /**
   * Edges a dragged texture or text snaps to: the container, the slot grid, the player inventory and the edges of all
   * other elements (not the dragged one and, for a layer, not its own parts).
   */
  function snapTargets(screen, hit) {
    const height = M.containerHeight(screen.rows);
    const xs = [0, M.WIDTH, M.WIDTH / 2];
    const ys = [0, height, height - 96];
    for (let i = 0; i <= 9; i++) xs.push(7 + i * 18);
    for (let r = 0; r <= screen.rows; r++) ys.push(17 + r * 18);
    for (const other of hits) {
      if (other.element === hit.element) continue;
      if (hit.type === 'layer' && other.layer === hit.layer && other.type !== 'slot') continue;
      const r = other.frame || other.rect;
      xs.push(r.x, r.x + r.w);
      ys.push(r.y, r.y + r.h);
    }
    return { xs: [...new Set(xs)], ys: [...new Set(ys)] };
  }

  /** Adjusts a move so that an edge (or the centre) of the dragged rectangle lands on a nearby target. */
  function snap(d, dx, dy, free) {
    d.guides = null;
    if (free || !d.targets) return { dx, dy };
    const threshold = Math.max(1.5, 8 / view().zoom);
    const best = (edges, targets) => {
      let found = null;
      for (const edge of edges) {
        for (const target of targets) {
          const dist = target - edge;
          if (Math.abs(dist) <= threshold && (!found || Math.abs(dist) < Math.abs(found.dist))) found = { dist, target };
        }
      }
      return found;
    };
    const r = d.rect;
    const pickCloser = (a, b) => (!a ? b : !b ? a : Math.abs(b.dist) < Math.abs(a.dist) ? b : a);
    const height = M.containerHeight(app().screen().rows);
    const sx = pickCloser(best([r.x + dx, r.x + r.w + dx], d.targets.xs), best([r.x + r.w / 2 + dx], [M.WIDTH / 2]));
    const sy = pickCloser(best([r.y + dy, r.y + r.h + dy], d.targets.ys), best([r.y + r.h / 2 + dy], [height / 2]));
    const guides = { xs: [], ys: [] };
    if (sx) { dx = Math.round(dx + sx.dist); guides.xs.push(sx.target); }
    if (sy) { dy = Math.round(dy + sy.dist); guides.ys.push(sy.target); }
    if (sx || sy) d.guides = guides;
    return { dx, dy };
  }

  function onMove(ev) {
    if (drag) {
      const p = point(ev);
      let dx = Math.round(p.x - drag.start.x);
      let dy = Math.round(p.y - drag.start.y);
      if (!drag.moved && dx === 0 && dy === 0) return;
      if (!drag.moved) {
        app().beginChange();
        drag.moved = true;
      }
      if (drag.resize) {
        if (resize(drag, p, ev.ctrlKey || ev.metaKey)) {
          if (drag.hit.type === 'slot') {
            const graphic = buttonRect(drag.hit.element);
            if (graphic) moveButton({ hit: drag.hit, orig: { graphic } }, 0, 0, app().screen().rows);
          }
          app().changed({ quick: true });
        }
        else app().requestRender();
        return;
      }
      if (drag.hit.type !== 'slot' || drag.free) ({ dx, dy } = snap(drag, dx, dy, ev.ctrlKey || ev.metaKey));
      if (apply(drag, dx, dy, p)) app().changed({ quick: true });
      else app().requestRender();
      return;
    }
    if (ev.target !== canvas) return;
    const p = point(ev);
    pointer = p;
    const handle = handleAt(p);
    canvas.style.cursor = handle ? HANDLE_CURSOR[handle.corner] : '';
    const hit = pick(p);
    if (hit !== hover) {
      hover = hit;
      app().requestRender();
    }
    status();
  }

  function onUp() {
    const moved = drag && drag.moved;
    drag = null;
    if (moved) app().changed({});
  }

  /** Moves the dragged element; returns whether something changed. */
  function apply(d, dx, dy, p) {
    const el = d.hit.element;
    const screen = app().screen();
    if (d.hit.type === 'layer') {
      if (el.offsetX === d.orig.x + dx && el.offsetY === d.orig.y + dy) return false;
      el.offsetX = d.orig.x + dx;
      el.offsetY = d.orig.y + dy;
      return true;
    }
    if (d.hit.type === 'slot') {
      if (d.free) return moveButton(d, dx, dy, screen.rows);
      if (d.alt) {
        el.offsetX = d.orig.x + dx;
        el.offsetY = d.orig.y + dy;
        return true;
      }
      const target = M.slotAt(p.x, p.y, screen.rows);
      if (target < 0 || target === el.slot || !fits(d.hit.layer, el, target, screen.rows)) return false;
      el.slot = target;
      return true;
    }
    if (el.x === d.orig.x + dx && el.y === d.orig.y + dy) return false;
    el.x = d.orig.x + dx;
    el.y = d.orig.y + dy;
    return true;
  }

  /** Slots the other slots of a layer occupy, including the slots their buttons span. */
  function occupied(layer, except, rows) {
    const set = new Set();
    for (const s of layer.slots) {
      if (s === except) continue;
      set.add(s.slot);
      M.coveredSlots(s, rows).forEach(n => set.add(n));
    }
    return set;
  }

  /**
   * Whether a slot (with its span) can move to `target` without leaving the container or covering another slot.
   * `except` is the slot entry itself when `slot` is a changed copy of it.
   */
  function fits(layer, slot, target, rows, except = slot) {
    const moved = { ...slot, slot: target };
    const covered = M.coveredSlots(moved, rows);
    if (covered.length !== (slot.spanX || 1) * (slot.spanY || 1) - 1) return false;
    const taken = occupied(layer, except, rows);
    return !taken.has(target) && !covered.some(n => taken.has(n));
  }

  /**
   * Changes the size of the dragged texture from the opposite corner, keeping the aspect ratio. Tile grids keep sizes
   * that divide by their columns and rows; the moving edge snaps like a move does (Ctrl = free).
   */
  function resize(d, p, free) {
    if (d.resize.length === 1) return resizeEdge(d, p, free);
    const r = d.rect;
    const corner = d.resize;
    const el = d.hit.element;
    const aspect = r.w / r.h;
    const anchorX = corner.includes('w') ? r.x + r.w : r.x;
    const anchorY = corner.includes('n') ? r.y + r.h : r.y;
    let height = Math.max(Math.abs(p.y - anchorY), Math.abs(p.x - anchorX) / aspect);
    d.guides = null;
    if (!free && d.targets) {
      const threshold = Math.max(1.5, 8 / view().zoom);
      const edgeY = corner.includes('n') ? anchorY - height : anchorY + height;
      const edgeX = corner.includes('w') ? anchorX - height * aspect : anchorX + height * aspect;
      let best = null;
      for (const t of d.targets.ys) if (Math.abs(t - edgeY) <= threshold && (!best || Math.abs(t - edgeY) < best.dist)) best = { dist: Math.abs(t - edgeY), height: Math.abs(t - anchorY), guide: { xs: [], ys: [t] } };
      for (const t of d.targets.xs) if (Math.abs(t - edgeX) <= threshold && (!best || Math.abs(t - edgeX) < best.dist)) best = { dist: Math.abs(t - edgeX), height: Math.abs(t - anchorX) / aspect, guide: { xs: [t], ys: [] } };
      if (best) { height = best.height; d.guides = best.guide; }
    }
    height = Math.max(2, Math.round(height));
    const type = d.hit.type;
    if (type === 'part' && el.type === 'tiles') height = Math.max(el.tileRows, Math.round(height / el.tileRows) * el.tileRows);
    let width = Math.max(1, Math.round(height * aspect));
    if (type === 'part' && el.type === 'tiles') width = Math.max(el.columns, Math.round(width / el.columns) * el.columns);
    const dx = corner.includes('w') ? r.w - width : 0;
    const dy = corner.includes('n') ? r.h - height : 0;
    if (type === 'slot') {
      if (el.buttonHeight === height && !el.buttonWidth) return false;
      el.buttonHeight = height;
      el.buttonWidth = el.buttonWidth ? width : 0;
      return true;
    }
    if (type === 'layer') {
      el.height = height;
      if (el.width) el.width = width;
      el.offsetX = d.orig.x + dx;
      el.offsetY = d.orig.y + dy;
      return true;
    }
    if (el.type === 'tiles') {
      el.width = width;
      el.height = height;
    } else {
      el.height = height;
      if (el.width) el.width = width;
    }
    el.x = d.orig.x + dx;
    el.y = d.orig.y + dy;
    return true;
  }

  /**
   * Edge handles: only the width (e/w) or only the height (n/s) changes, the other side stays where it is. A width that
   * matches the aspect ratio again goes back to 0 (no stretched copy needed).
   */
  function resizeEdge(d, p, free) {
    const r = d.rect;
    const edge = d.resize;
    const el = d.hit.element;
    const type = d.hit.type;
    const horizontal = edge === 'e' || edge === 'w';
    const anchor = edge === 'e' ? r.x : edge === 'w' ? r.x + r.w : edge === 's' ? r.y : r.y + r.h;
    let pos = horizontal ? p.x : p.y;
    d.guides = null;
    if (!free && d.targets) {
      const threshold = Math.max(1.5, 8 / view().zoom);
      let best = null;
      for (const t of horizontal ? d.targets.xs : d.targets.ys) if (Math.abs(t - pos) <= threshold && (!best || Math.abs(t - pos) < best.dist)) best = { dist: Math.abs(t - pos), t };
      if (best) { pos = best.t; d.guides = horizontal ? { xs: [best.t], ys: [] } : { xs: [], ys: [best.t] }; }
    }
    const max = horizontal ? 1024 : type === 'slot' ? 256 : 512;
    const length = Math.max(1, Math.min(max, Math.round(Math.abs(pos - anchor))));
    const texture = type === 'slot' ? M.resolveSlot(el, M.previewState(el)).button : el.texture;
    const key = type === 'slot' ? { h: 'buttonHeight', w: 'buttonWidth' } : { h: 'height', w: 'width' };
    let width = horizontal ? length : Math.round(r.w);
    const height = horizontal ? Math.round(r.h) : length;
    if (!TCA.stretch.isStretched(texture, width, height)) width = 0;
    if (el[key.h] === height && (el[key.w] || 0) === width) return false;
    el[key.h] = height;
    el[key.w] = width;
    const dx = edge === 'w' ? r.w - length : 0;
    const dy = edge === 'n' ? r.h - length : 0;
    if (type === 'layer') {
      el.offsetX = d.orig.x + dx;
      el.offsetY = d.orig.y + dy;
    } else if (type === 'part') {
      el.x = d.orig.x + dx;
      el.y = d.orig.y + dy;
    }
    return true;
  }

  function onWheel(ev) {
    if (!ev.ctrlKey) return;
    ev.preventDefault();
    const v = view();
    v.zoom = Math.max(1, Math.min(6, v.zoom + (ev.deltaY < 0 ? 1 : -1)));
    document.getElementById('zoomSelect').value = String(v.zoom);
    app().requestRender();
  }

  function onKey(ev) {
    if (ev.target !== wrap) return;
    const sel = app().state.selection;
    const screen = app().screen();
    const found = sel.uid ? M.find(screen, sel.uid) : null;
    if (ev.key === 'Escape') { app().select({ type: 'screen' }); return; }
    if ((ev.key === 'Delete' || ev.key === 'Backspace') && found) {
      ev.preventDefault();
      TCA.panels.removeSelected();
      return;
    }
    if (ev.key.toLowerCase() === 'd' && (ev.ctrlKey || ev.metaKey) && found) {
      ev.preventDefault();
      TCA.panels.duplicateSelected();
      return;
    }
    const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (!arrows[ev.key] || !found) return;
    ev.preventDefault();
    const [ax, ay] = arrows[ev.key];
    const step = ev.shiftKey ? 10 : 1;
    const el = found.element;
    app().commit(() => {
      if (found.type === 'layer') { el.offsetX += ax * step; el.offsetY += ay * step; }
      else if (found.type === 'slot' && ev.altKey) { el.offsetX += ax * step; el.offsetY += ay * step; }
      else if (found.type === 'slot' && buttonRect(el)) {
        moveButton({ hit: found, orig: { graphic: buttonRect(el) } }, ax * step, ay * step, screen.rows);
      } else if (found.type === 'slot') {
        const target = el.slot + ax + ay * 9;
        const sameRow = ay !== 0 || Math.floor(target / 9) === Math.floor(el.slot / 9);
        if (target >= 0 && target < screen.rows * 9 && sameRow && fits(found.layer, el, target, screen.rows)) el.slot = target;
      } else { el.x += ax * step; el.y += ay * step; }
    });
  }

  function status() {
    const bar = document.getElementById('statusbar');
    const screen = app().screen();
    const parts = [`Container 176 × ${M.containerHeight(screen.rows)} px`];
    if (pointer) {
      const x = Math.floor(pointer.x);
      const y = Math.floor(pointer.y);
      parts.push(`x ${x}  y ${y}`);
      const slot = M.slotAt(pointer.x, pointer.y, screen.rows);
      if (slot >= 0) parts.push(`Slot ${slot} (${M.slotX(slot)}, ${M.slotY(slot)})`);
    }
    if (hover) parts.push(describe(hover));
    else if (pointer && M.inventorySlotAt(pointer.x, pointer.y, screen.rows)) parts.push('Spielerinventar (gehört dem Spieler, TCA-UI belegt es nicht)');
    parts.push('Ziehen verschiebt und rastet ein (Strg = frei) · Ecken ziehen ändert die Größe · Buttons frei verschieben, die Klick-Slots folgen dem Raster (Alt = nur die Grafik) · Pfeiltasten ±1, Shift ±10 · Entf löscht · Strg+D dupliziert');
    bar.innerHTML = parts.map(p => `<span>${p.replace(/</g, '&lt;')}</span>`).join('');
  }

  function describe(hit) {
    const el = hit.element;
    if (hit.type === 'layer') return `Layer ${el.id}`;
    if (hit.type === 'slot') return `Slot ${el.slot} in ${hit.layer.id}`;
    if (hit.type === 'text') return `Text ${el.id}`;
    return `Teil in ${hit.layer.id}`;
  }

  /** Called by the library when a texture drag starts; `dragover` cannot read the dragged id itself. */
  function setDragging(id) {
    draggingId = id;
  }

  function looksLikeItem(id, size) {
    if (size.w !== size.h) return false;
    if (size.w <= 16) return true;
    return size.w <= 64 && ITEM_PATH.test(id.split(':')[1] || '');
  }

  /**
   * How a texture sits on a slot: displayed height and the slots it spans. A design made from a button blueprint knows
   * its grid; otherwise heights that are a multiple of 18 count as double resolution of one slot row.
   */
  function buttonGeometry(id, size) {
    const design = app().state.project.designs.find(d => d.id === id);
    const blueprint = design && design.blueprint;
    if (blueprint && blueprint.kind === 'button') return { height: blueprint.rows * 18, spanX: blueprint.columns, spanY: blueprint.rows };
    if (TCA.assets.density(id) > 1) {
      const gui = TCA.assets.guiSize(id) || size;
      return { height: gui.h, spanX: Math.max(1, Math.round(gui.w / 18)), spanY: Math.max(1, Math.round(gui.h / 18)) };
    }
    const height = size.h % 18 === 0 ? 18 : size.h;
    const width = Math.round(size.w * height / size.h);
    return { height, spanX: Math.max(1, Math.round(width / 18)), spanY: Math.max(1, Math.round(height / 18)) };
  }

  /** What a drop at `p` does: item, button, a new layer or part, or nothing (`inventory`: the player's slots). */
  function classify(id, p, mode) {
    const screen = app().screen();
    const png = TCA.assets.size(id) || { w: 16, h: 16 };
    const size = TCA.assets.guiSize(id) || png;
    const slot = M.slotAt(p.x, p.y, screen.rows);
    const inventory = slot < 0 ? M.inventorySlotAt(p.x, p.y, screen.rows) : null;
    const geometry = buttonGeometry(id, png);
    const fitsButton = geometry.spanX <= 9 && geometry.spanY <= 6;
    let kind = mode;
    if (mode === 'auto') {
      if (slot >= 0) kind = looksLikeItem(id, size) ? 'item' : fitsButton ? 'button' : 'layer';
      else if (inventory && (looksLikeItem(id, size) || (fitsButton && geometry.spanX * geometry.spanY <= 4))) kind = 'inventory';
      else kind = 'layer';
      if (kind === 'layer' && TCA.tiling.group(id)) kind = 'group';
    } else if ((mode === 'button' || mode === 'item') && slot < 0) kind = inventory ? 'inventory' : 'noslot';
    return { kind, slot, inventory, size, geometry };
  }

  function onDragOver(ev) {
    if (!ev.dataTransfer.types.includes(DRAG_TYPE)) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = 'copy';
    const p = point(ev);
    const info = draggingId ? classify(draggingId, p, view().dropMode) : null;
    let next;
    if (info && info.kind === 'inventory') next = { ...info.inventory, color: '#ff6b6b' };
    else if (info && (info.kind === 'item' || info.kind === 'button')) {
      const span = info.kind === 'button' ? info.geometry : { spanX: 1, spanY: 1 };
      next = M.slotFrame({ slot: info.slot, ...span });
    } else next = { x: Math.floor(p.x) - 2, y: Math.floor(p.y) - 2, w: 4, h: 4 };
    if (!dropPreview || dropPreview.x !== next.x || dropPreview.y !== next.y || dropPreview.w !== next.w || dropPreview.color !== next.color) {
      dropPreview = next;
      app().requestRender();
    }
  }

  async function onDrop(ev) {
    const id = ev.dataTransfer.getData(DRAG_TYPE);
    dropPreview = null;
    draggingId = null;
    if (!id) return;
    ev.preventDefault();
    await dropTexture(id, point(ev), view().dropMode);
  }

  /** Layer that receives new slots and texts: the layer of the selection unless that is the background. */
  function targetLayer(screen) {
    const sel = app().state.selection;
    const found = sel.uid ? M.find(screen, sel.uid) : null;
    if (found && found.layer.kind !== 'BACKGROUND') return found.layer;
    let content = screen.layers.find(l => l.id === 'content');
    if (!content) {
      content = M.newLayer('content', 'CONTENT', 0);
      screen.layers.push(content);
    }
    return content;
  }

  /** Inserts a new layer before the implicit `content` layer so that it keeps its place at the end. */
  function insertLayer(screen, layer) {
    const last = screen.layers[screen.layers.length - 1];
    if (last && last.id === 'content') screen.layers.splice(screen.layers.length - 1, 0, layer);
    else screen.layers.push(layer);
  }

  /**
   * The item id for a texture: `minecraft:item/<name>` is the game item `minecraft:<name>`; any other texture gets a
   * custom item (created when there is none yet) in the namespace of the texture, or of the screen for vanilla textures.
   */
  function ensureItem(project, texture, ownNamespace = '') {
    const [ns, path] = texture.split(':');
    if (ns === 'minecraft' && path && path.startsWith('item/') && !path.slice(5).includes('/')) return 'minecraft:' + path.slice(5);
    const existing = project.items.find(i => i.texture === texture);
    if (existing) return existing.id;
    const namespace = ns === 'minecraft' ? (ownNamespace || app().screen().id.split(':')[0] || 'beispiel') : ns;
    const id = M.uniqueName(`${namespace}:${M.baseName(texture)}`, project.items.map(i => i.id));
    project.items.push(M.newItem(id, texture));
    return id;
  }

  /**
   * Drops all textures of a group (e.g. `quad_tl/_tr/_bl/_br`) as one tiles part. Images in double resolution are shown
   * at container size; an empty background takes the image and the number of rows that fits it.
   */
  async function dropGroup(group, p) {
    const size = await TCA.tiling.groupSize(group);
    if (!size) return;
    const screen = app().screen();
    const factor = size.w >= M.WIDTH * 2 - 16 ? size.w / M.WIDTH : 1;
    let w = Math.round(size.w / factor);
    let hgt = Math.round(size.h / factor);
    w -= w % group.columns;
    hgt -= hgt % group.rows;
    const background = screen.layers.find(l => l.kind === 'BACKGROUND' && l.id === 'background');
    const intoBackground = background && !background.texture && !background.parts.length && w === M.WIDTH;
    let selection = null;
    let rowsChanged = 0;
    app().commit(() => {
      if (intoBackground) {
        const rows = [1, 2, 3, 4, 5, 6].find(r => M.containerHeight(r) === hgt);
        if (rows && rows !== screen.rows) { screen.rows = rows; rowsChanged = rows; }
        const tiles = M.newTiles(group.columns, group.rows, [...group.assets], 0, hgt === M.containerHeight(screen.rows) ? 0 : hgt);
        background.parts.unshift(tiles);
        selection = { type: 'part', uid: tiles.uid };
        return;
      }
      const layer = M.newLayer(M.uniqueName(M.baseName(TCA.tiling.mergedId(group)), screen.layers.map(l => l.id)), 'CONTENT', 0);
      const tiles = M.newTiles(group.columns, group.rows, [...group.assets], w, hgt);
      tiles.x = Math.round(p.x - w / 2);
      tiles.y = Math.round(p.y - hgt / 2);
      layer.parts.push(tiles);
      insertLayer(screen, layer);
      selection = { type: 'part', uid: tiles.uid };
    });
    if (selection) app().select(selection);
    app().toast(`${group.assets.length} Texturen (${group.label}) als ein Bild eingefügt` +
      (factor > 1 ? `, in ${factor}-facher Auflösung auf ${w} × ${hgt} px` : '') +
      (rowsChanged ? `; Reihen auf ${rowsChanged} gestellt.` : '.') + ' Einzelne Textur: „Ablegen als“ auf Neuer Layer oder Teil stellen.');
  }

  async function dropTexture(id, p, mode) {
    const screen = app().screen();
    const project = app().state.project;
    await TCA.assets.load(id);
    const info = classify(id, p, mode);
    const { kind, slot, size, geometry } = info;
    if (kind === 'group') { await dropGroup(TCA.tiling.group(id), p); return; }
    if (kind === 'inventory') {
      app().toast('Das ist das Inventar des Spielers: TCA-UI kann dort nichts ablegen. Leg Items und Buttons auf einen Slot des Containers (die nummerierten Felder oben). Als Deko geht es mit „Ablegen als: Neuer Layer“.', true);
      return;
    }
    if (kind === 'noslot') {
      app().toast('Buttons und Items legst du auf einem Slot des Containers ab.');
      return;
    }
    let selection = null;
    let note = '';
    app().commit(() => {
      if (kind === 'button' || kind === 'item') {
        const layer = targetLayer(screen);
        let s = layer.slots.find(x => x.slot === slot);
        if (!s) {
          s = M.newSlot(slot);
          layer.slots.push(s);
        }
        if (kind === 'button') {
          s.button = id;
          s.buttonHeight = geometry.height;
          s.spanX = Math.min(geometry.spanX, 9 - (slot % 9));
          s.spanY = Math.min(geometry.spanY, screen.rows - Math.floor(slot / 9));
          if (s.spanX * s.spanY > 1) note = `Button über ${s.spanX} × ${s.spanY} Slots: alle reagieren auf den Klick.`;
          addBlueprintStates(project, s, id);
        } else s.item = ensureItem(project, id);
        selection = { type: 'slot', uid: s.uid };
        return;
      }
      if (kind === 'part') {
        const sel = app().state.selection;
        const found = sel.uid ? M.find(screen, sel.uid) : null;
        const layer = found ? found.layer : screen.layers[0];
        const part = M.newPart(id, Math.round(p.x - layer.offsetX - size.w / 2), Math.round(p.y - layer.offsetY - size.h / 2));
        part.height = TCA.assets.defaultHeight(id);
        layer.parts.push(part);
        selection = { type: 'part', uid: part.uid };
        return;
      }
      const background = screen.layers.find(l => l.kind === 'BACKGROUND' && l.id === 'background');
      if (background && !background.texture && !background.parts.length && size.w >= 160) {
        background.texture = id;
        background.offsetX = 0;
        background.offsetY = 0;
        background.height = TCA.assets.density(id) > 1 ? size.h : size.w > 176 && size.w % 176 === 0 ? size.h * 176 / size.w : 0;
        selection = { type: 'layer', uid: background.uid };
        return;
      }
      const layer = M.newLayer(M.uniqueName(M.baseName(id), screen.layers.map(l => l.id)), 'CONTENT', 0);
      layer.texture = id;
      layer.height = TCA.assets.defaultHeight(id);
      layer.offsetX = Math.round(p.x - size.w / 2);
      layer.offsetY = Math.round(p.y - size.h / 2);
      insertLayer(screen, layer);
      selection = { type: 'layer', uid: layer.uid };
    });
    if (selection) app().select(selection);
    if (note) app().toast(note);
  }

  /** A button from a blueprint brings its variants as slot states (`selected`, `disabled`) and a toggle action. */
  function addBlueprintStates(project, slot, id) {
    const design = project.designs.find(d => d.id === id);
    const variants = design && design.blueprint && design.blueprint.variants;
    if (!variants) return;
    for (const [name, variantId] of Object.entries(variants)) {
      if (!variantId) continue;
      let state = slot.states.find(st => st.name === name);
      if (!state) {
        state = { name, item: '', button: '', clickable: 'inherit' };
        slot.states.push(state);
      }
      state.button = variantId;
      if (name === 'disabled') state.clickable = 'false';
    }
    if (slot.action.type === 'none' && variants.selected) slot.action = { type: 'state', value: 'selected' };
  }

  return { init, draw, targetLayer, insertLayer, ensureItem, dropTexture, dropGroup, setDragging, buttonGeometry, addBlueprintStates, fits, DRAG_TYPE, status };
})();

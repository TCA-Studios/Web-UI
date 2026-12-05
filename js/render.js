'use strict';
window.TCA = window.TCA || {};

/**
 * Draws a screen the way TCA-UI composes it: vanilla container, then the layers in drawing order (texture, parts,
 * slot buttons, texts), then the title and finally the items. Collects hit boxes for the editor.
 */
TCA.render = (() => {
  const M = TCA.model;
  const MIN_MARGIN_X = 168;
  const MIN_MARGIN_Y = 56;
  const GENERIC_54 = 'minecraft:gui/container/generic_54';
  const margin = { x: MIN_MARGIN_X, y: MIN_MARGIN_Y, screen: null };

  /** Outer edges of everything the screen draws (layer textures and parts), in container coordinates. */
  function contentBounds(screen) {
    const b = { left: 0, top: 0, right: M.WIDTH, bottom: M.containerHeight(screen.rows) };
    const add = (x, y, w, h) => {
      b.left = Math.min(b.left, x);
      b.top = Math.min(b.top, y);
      b.right = Math.max(b.right, x + w);
      b.bottom = Math.max(b.bottom, y + h);
    };
    for (const layer of screen.layers) {
      const size = layer.texture ? displaySize(layer.texture, layer.height, layer.width) : null;
      if (size) add(layer.offsetX, layer.offsetY, size.w, size.h);
      for (const part of layer.parts) {
        if (part.type === 'tiles') add(layer.offsetX + part.x, layer.offsetY + part.y, part.width, part.height);
        else {
          const ps = part.texture ? displaySize(part.texture, part.height, part.width) : null;
          if (ps) add(layer.offsetX + part.x, layer.offsetY + part.y, ps.w, ps.h);
        }
      }
    }
    return b;
  }

  /** Size of the drawing area: the container plus a margin that grows (never shrinks) with content outside of it. */
  function worldSize(screen) {
    if (margin.screen !== screen.uid) Object.assign(margin, { x: MIN_MARGIN_X, y: MIN_MARGIN_Y, screen: screen.uid });
    const b = contentBounds(screen);
    const height = M.containerHeight(screen.rows);
    const round = v => Math.ceil(v / 32) * 32;
    margin.x = Math.max(margin.x, round(Math.max(-b.left, b.right - M.WIDTH) + 24));
    margin.y = Math.max(margin.y, round(Math.max(-b.top, b.bottom - height) + 24));
    return { w: M.WIDTH + margin.x * 2, h: height + margin.y * 2 };
  }

  /**
   * Displayed size of a texture at a height (0 = PNG height), scaled like the proxy does. A width above 0 stretches it
   * (the export writes a stretched copy, see TCA.stretch).
   */
  function displaySize(id, height, width = 0) {
    const img = TCA.assets.image(id);
    if (!img) return null;
    const h = height > 0 ? height : img.naturalHeight;
    return { w: width > 0 ? width : Math.max(1, Math.round(img.naturalWidth * h / img.naturalHeight)), h };
  }

  function drawMissing(ctx, x, y, w, h) {
    ctx.save();
    ctx.fillStyle = '#ff00ff55';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = '#ff00ff';
    ctx.lineWidth = 0.5;
    ctx.strokeRect(x + 0.25, y + 0.25, w - 0.5, h - 0.5);
    ctx.beginPath();
    ctx.moveTo(x, y); ctx.lineTo(x + w, y + h);
    ctx.moveTo(x + w, y); ctx.lineTo(x, y + h);
    ctx.stroke();
    ctx.restore();
  }

  /** Draws a texture with its top-left corner at x/y; returns the rectangle it covers. */
  function drawTexture(ctx, id, x, y, height, width = 0) {
    const img = id ? TCA.assets.image(id) : null;
    if (!img) {
      const h = height > 0 ? height : 16;
      const w = width > 0 ? width : h;
      if (id && !TCA.assets.has(id)) drawMissing(ctx, x, y, w, h);
      return { x, y, w, h };
    }
    const size = displaySize(id, height);
    const w = width > 0 ? width : size.w;
    ctx.drawImage(img, x, y, w, size.h);
    return { x, y, w, h: size.h };
  }

  function bevel(ctx, x, y, w, h, light, dark, fill) {
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = light;
    ctx.fillRect(x, y, w - 1, 1);
    ctx.fillRect(x, y, 1, h - 1);
    ctx.fillStyle = dark;
    ctx.fillRect(x + 1, y + h - 1, w - 1, 1);
    ctx.fillRect(x + w - 1, y + 1, 1, h - 1);
  }

  function drawVanilla(ctx, rows, inventory) {
    const top = rows * 18 + 17;
    const height = M.containerHeight(rows);
    const sheet = TCA.assets.has(GENERIC_54) ? TCA.assets.image(GENERIC_54) : null;
    if (sheet) {
      const s = sheet.naturalWidth / 256;
      ctx.drawImage(sheet, 0, 0, 176 * s, top * s, 0, 0, 176, top);
      if (inventory) ctx.drawImage(sheet, 0, 126 * s, 176 * s, 96 * s, 0, top, 176, 96);
      else ctx.drawImage(sheet, 0, 215 * s, 176 * s, 7 * s, 0, top, 176, 7);
      return;
    }
    const h = inventory ? height : top + 7;
    ctx.fillStyle = '#000000';
    ctx.fillRect(1, 0, 174, h);
    ctx.fillRect(0, 1, 176, h - 2);
    ctx.fillStyle = '#C6C6C6';
    ctx.fillRect(1, 1, 174, h - 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(1, 1, 173, 2);
    ctx.fillRect(1, 1, 2, h - 3);
    ctx.fillStyle = '#555555';
    ctx.fillRect(3, h - 3, 172, 2);
    ctx.fillRect(173, 3, 2, h - 4);
    ctx.fillStyle = '#C6C6C6';
    ctx.fillRect(3, 3, 170, h - 6);
    const slot = (x, y) => bevel(ctx, x, y, 18, 18, '#373737', '#FFFFFF', '#8B8B8B');
    for (let i = 0; i < rows * 9; i++) slot(M.slotX(i), M.slotY(i));
    if (inventory) {
      const mainY = 30 + rows * 18;
      for (let i = 0; i < 27; i++) slot(7 + (i % 9) * 18, mainY + Math.floor(i / 9) * 18);
      for (let i = 0; i < 9; i++) slot(7 + i * 18, 88 + rows * 18);
    }
  }

  /** Texture of an item id in the preview: custom item texture, vanilla item/block texture or the id itself. */
  function itemTexture(project, itemId) {
    if (!itemId) return null;
    const custom = project.items.find(i => i.id === itemId);
    if (custom) return custom.texture;
    const [ns, path] = itemId.split(':');
    if (ns === 'minecraft') {
      for (const candidate of [`minecraft:item/${path}`, `minecraft:item/${path}_00`, `minecraft:block/${path}`, `minecraft:block/${path}_front`, `minecraft:block/${path}_side`, `minecraft:block/${path}_top`]) {
        if (TCA.assets.has(candidate)) return candidate;
      }
      return null;
    }
    return TCA.assets.has(itemId) ? itemId : null;
  }

  function drawItem(ctx, project, itemId, x, y) {
    const texture = itemTexture(project, itemId);
    const img = texture ? TCA.assets.image(texture) : null;
    if (img) {
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      ctx.drawImage(img, 0, 0, side, side, x, y, 16, 16);
      return;
    }
    ctx.save();
    ctx.fillStyle = '#3a6ea5';
    ctx.fillRect(x + 2, y + 2, 12, 12);
    ctx.fillStyle = '#ffffff';
    ctx.font = '8px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const letter = (itemId.split(':')[1] || '?')[0].toUpperCase();
    ctx.fillText(letter, x + 8, y + 8.5);
    ctx.restore();
  }

  function textContent(text) {
    if (text.mode === 'translated') return text.sample || text.key || 'key';
    if (text.mode === 'dynamic') return text.sample || (text.expr.trim() === 'player.name' ? 'Steve' : '...');
    return text.value;
  }

  /**
   * Renders the screen. `view` holds zoom, dpr and toggles, `focus` the uids that should stay visible even when their
   * layer is hidden. Returns the hit boxes in drawing order.
   */
  function render(canvas, project, screen, view, focus) {
    const ctx = canvas.getContext('2d');
    const world = worldSize(screen);
    const scale = view.zoom * view.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(scale, 0, 0, scale, margin.x * scale, margin.y * scale);
    ctx.imageSmoothingEnabled = false;

    const rows = screen.rows;
    const height = M.containerHeight(rows);
    const hits = [];
    const inventory = !screen.hidePlayerInventory;
    if (view.vanilla) drawVanilla(ctx, rows, inventory);

    const items = [];
    const spans = [];
    for (const layer of M.drawOrder(screen)) {
      const resolved = M.resolveLayer(layer, M.previewState(layer));
      const focused = focus.has(layer.uid);
      if (layer.editorHidden && !focused) continue;
      if (!resolved.visible && !focused) continue;
      ctx.globalAlpha = resolved.visible && !layer.editorHidden ? 1 : 0.35;
      const lockable = !layer.locked;
      if (resolved.texture) {
        const box = drawTexture(ctx, resolved.texture, resolved.offsetX, resolved.offsetY, resolved.height, resolved.width);
        if (lockable) hits.push({ type: 'layer', layer, element: layer, rect: box });
      }
      const layerState = M.previewState(layer);
      for (const part of layer.parts) {
        const rp = M.resolvePart(layer, part, layerState);
        if (!rp.visible && !focus.has(part.uid)) continue;
        const before = ctx.globalAlpha;
        if (!rp.visible) ctx.globalAlpha = 0.35;
        if (part.type === 'tiles') {
          const totalW = part.width || M.WIDTH;
          const totalH = part.height || height;
          const tileW = totalW / part.columns;
          const tileH = totalH / part.tileRows;
          rp.assets.forEach((asset, i) => {
            drawTexture(ctx, asset, resolved.offsetX + part.x + (i % part.columns) * tileW, resolved.offsetY + part.y + Math.floor(i / part.columns) * tileH, tileH, tileW);
          });
          if (lockable) hits.push({ type: 'part', layer, element: part, rect: { x: resolved.offsetX + part.x, y: resolved.offsetY + part.y, w: totalW, h: totalH } });
        } else {
          const box = drawTexture(ctx, rp.texture, resolved.offsetX + part.x, resolved.offsetY + part.y, part.height, part.width || 0);
          if (lockable) hits.push({ type: 'part', layer, element: part, rect: box });
        }
        ctx.globalAlpha = before;
      }
      for (const slot of layer.slots) {
        if (slot.slot < 0 || slot.slot >= rows * 9) continue;
        const rs = M.resolveSlot(slot, M.previewState(slot));
        const sx = M.slotX(slot.slot);
        const sy = M.slotY(slot.slot);
        const frame = M.slotFrame(slot);
        frame.w = Math.min(frame.w, M.WIDTH - 7 - sx);
        frame.h = Math.min(frame.h, 17 + rows * 18 - sy);
        let rect = { ...frame };
        if (frame.w > 18 || frame.h > 18) spans.push(frame);
        if (rs.button) {
          const box = drawTexture(ctx, rs.button, sx + rs.offsetX, sy + rs.offsetY, rs.buttonHeight, rs.buttonWidth);
          rect = union(rect, box);
        }
        if (rs.item && resolved.visible) items.push({ item: rs.item, x: sx + 1, y: sy + 1, clickable: rs.clickable });
        hits.push({ type: 'slot', layer, element: slot, rect, frame });
      }
      for (const text of layer.texts) {
        const box = TCA.font.draw(ctx, textContent(text), text.x, text.y, {
          color: text.color, align: text.align, font: text.font || TCA.font.VANILLA, height: text.fontHeight
        });
        hits.push({ type: 'text', layer, element: text, rect: box });
      }
      ctx.globalAlpha = 1;
    }

    if (screen.titleKey) TCA.font.draw(ctx, screen.titlePreview || screen.titleKey, 8, 6, { color: '#404040' });
    if (inventory && view.vanilla) TCA.font.draw(ctx, 'Inventory', 8, height - 94, { color: '#404040' });
    if (view.items) for (const entry of items) drawItem(ctx, project, entry.item, entry.x, entry.y);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    drawGuides(ctx, screen, view, spans);
    return hits;
  }

  function union(a, b) {
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
  }

  /** Converts a rectangle in container coordinates to canvas pixels. */
  function toCanvas(rect, view) {
    const s = view.zoom * view.dpr;
    return { x: (rect.x + margin.x) * s, y: (rect.y + margin.y) * s, w: rect.w * s, h: rect.h * s };
  }

  function drawGuides(ctx, screen, view, spans = []) {
    const height = M.containerHeight(screen.rows);
    const outline = toCanvas({ x: 0, y: 0, w: M.WIDTH, h: height }, view);
    ctx.save();
    ctx.strokeStyle = '#4fb3ff66';
    ctx.setLineDash([4 * view.dpr, 4 * view.dpr]);
    ctx.lineWidth = view.dpr;
    ctx.strokeRect(Math.round(outline.x) + 0.5, Math.round(outline.y) + 0.5, Math.round(outline.w), Math.round(outline.h));
    if (view.grid) {
      ctx.strokeStyle = '#ffffff30';
      ctx.setLineDash([]);
      for (let i = 0; i < screen.rows * 9; i++) {
        const r = toCanvas({ x: M.slotX(i), y: M.slotY(i), w: 18, h: 18 }, view);
        ctx.strokeRect(Math.round(r.x) + 0.5, Math.round(r.y) + 0.5, Math.round(r.w) - 1, Math.round(r.h) - 1);
      }
      ctx.fillStyle = '#ffffff55';
      ctx.font = `${9 * view.dpr}px Consolas, monospace`;
      if (view.zoom >= 3) {
        for (let i = 0; i < screen.rows * 9; i++) {
          const r = toCanvas({ x: M.slotX(i), y: M.slotY(i), w: 18, h: 18 }, view);
          ctx.fillText(String(i), r.x + 3 * view.dpr, r.y + 10 * view.dpr);
        }
      }
      ctx.strokeStyle = '#ffd24d99';
      ctx.setLineDash([3 * view.dpr, 2 * view.dpr]);
      for (const frame of spans) {
        const r = toCanvas(frame, view);
        ctx.strokeRect(Math.round(r.x) + 1.5, Math.round(r.y) + 1.5, Math.round(r.w) - 3, Math.round(r.h) - 3);
      }
    }
    ctx.restore();
  }

  /** Snap guides while dragging: vertical lines at `xs`, horizontal lines at `ys` (container coordinates). */
  function snapLines(canvas, screen, view, xs, ys) {
    const ctx = canvas.getContext('2d');
    const world = worldSize(screen);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.strokeStyle = '#ff5fd2';
    ctx.lineWidth = view.dpr;
    for (const x of xs) {
      const r = toCanvas({ x, y: -margin.y, w: 0, h: world.h }, view);
      ctx.beginPath();
      ctx.moveTo(Math.round(r.x) + 0.5, 0);
      ctx.lineTo(Math.round(r.x) + 0.5, canvas.height);
      ctx.stroke();
    }
    for (const y of ys) {
      const r = toCanvas({ x: -margin.x, y, w: world.w, h: 0 }, view);
      ctx.beginPath();
      ctx.moveTo(0, Math.round(r.y) + 0.5);
      ctx.lineTo(canvas.width, Math.round(r.y) + 0.5);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Highlights rectangles (selection, hover, drop target) on top of everything. */
  function highlight(canvas, rect, view, color, dashed) {
    const ctx = canvas.getContext('2d');
    const r = toCanvas(rect, view);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2 * view.dpr;
    if (dashed) ctx.setLineDash([5 * view.dpr, 3 * view.dpr]);
    ctx.strokeRect(Math.round(r.x), Math.round(r.y), Math.round(r.w), Math.round(r.h));
    ctx.restore();
  }

  /** Square resize handles at the given positions of a rectangle (container coordinates). */
  function handles(canvas, rect, view, corners) {
    const ctx = canvas.getContext('2d');
    const r = toCanvas(rect, view);
    const size = 7 * view.dpr;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.setLineDash([]);
    ctx.lineWidth = view.dpr;
    for (const c of corners) {
      const x = r.x + (c.includes('e') ? r.w : c.includes('w') ? 0 : r.w / 2);
      const y = r.y + (c.includes('s') ? r.h : c.includes('n') ? 0 : r.h / 2);
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#1b6fd1';
      ctx.fillRect(Math.round(x - size / 2), Math.round(y - size / 2), size, size);
      ctx.strokeRect(Math.round(x - size / 2) + 0.5, Math.round(y - size / 2) + 0.5, size - 1, size - 1);
    }
    ctx.restore();
  }

  return { get MARGIN_X() { return margin.x; }, get MARGIN_Y() { return margin.y; }, worldSize, displaySize, render, highlight, handles, snapLines, itemTexture, textContent, drawVanilla, drawItem, drawTexture };
})();

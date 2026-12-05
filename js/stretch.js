'use strict';
window.TCA = window.TCA || {};

/**
 * Textures with their own width.
 *
 * Minecraft draws a glyph at a height and derives the width from the PNG's aspect ratio, so a texture cannot be
 * stretched in one direction only. When an element has a width that differs from that ratio, the export writes a
 * stretched copy `<id>_<width>x<height>` (nearest neighbour, PNG height unchanged so the pixel density stays) and the
 * code uses that copy. In the editor the original stays and is only drawn stretched.
 */
TCA.stretch = (() => {
  /** Width of a texture at a GUI height when it keeps its aspect ratio, or 0 while it loads. */
  function naturalWidth(id, height) {
    const size = id ? TCA.assets.size(id) : null;
    if (!size) return 0;
    const h = height > 0 ? height : size.h;
    return Math.max(1, Math.round(size.w * h / size.h));
  }

  /** True when the element's width is set and differs from the aspect ratio. */
  function isStretched(id, width, height) {
    if (!width || !id) return false;
    const natural = naturalWidth(id, height);
    return natural > 0 && natural !== width;
  }

  /**
   * The texture id the code uses for a texture at width × height: the stretched copy (created on first use) or the
   * texture itself. Needs the texture loaded; while it loads the original id is returned.
   */
  function variant(id, width, height) {
    if (!isStretched(id, width, height)) return id;
    const img = TCA.assets.image(id);
    if (!img) return id;
    const h = height > 0 ? height : img.naturalHeight;
    const out = `${id}_${width}x${h}`;
    if (TCA.assets.derived(out)) return out;
    const pngH = img.naturalHeight;
    const pngW = Math.max(1, Math.round(width * pngH / h));
    const canvas = document.createElement('canvas');
    canvas.width = pngW;
    canvas.height = pngH;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, 0, 0, pngW, pngH);
    TCA.assets.addDerived(out, canvas.toDataURL('image/png'), pngW, pngH, TCA.assets.density(id));
    return out;
  }

  /** Copies of the screens where every stretched texture is replaced by its stretched copy (for code and export). */
  function apply(screens) {
    return screens.map(original => {
      const screen = JSON.parse(JSON.stringify(original));
      for (const layer of screen.layers) {
        if (layer.width) {
          layer.texture = variant(layer.texture, layer.width, layer.height);
          for (const state of layer.states) state.texture = variant(state.texture, layer.width, layer.height);
        }
        for (const part of layer.parts) {
          if (part.type === 'tiles' || !part.width) continue;
          part.texture = variant(part.texture, part.width, part.height);
          for (const state of layer.states) {
            const o = (state.parts || {})[part.uid];
            if (o && o.texture) o.texture = variant(o.texture, part.width, part.height);
          }
        }
        for (const slot of layer.slots) {
          if (!slot.buttonWidth) continue;
          slot.button = variant(slot.button, slot.buttonWidth, slot.buttonHeight);
          for (const state of slot.states) if (state.button) state.button = variant(state.button, slot.buttonWidth, slot.buttonHeight);
        }
      }
      return screen;
    });
  }

  return { naturalWidth, isStretched, variant, apply };
})();

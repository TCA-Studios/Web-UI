'use strict';
window.TCA = window.TCA || {};

/**
 * Text preview with the same metrics TCA-UI uses (TextFonts.kt): fixed advances for the font of the game and measured
 * advances for own font sheets (16 × 16 cells). The real glyphs are drawn when the sheet is loaded
 * (`minecraft:font/ascii` from the client jar, or an own sheet); otherwise a browser font stands in.
 */
TCA.font = (() => {
  const VANILLA = 'minecraft:font/ascii';
  const VANILLA_HEIGHT = 8;

  const vanillaWidths = (() => {
    const map = new Map();
    for (let c = 33; c <= 126; c++) map.set(String.fromCharCode(c), 5);
    for (const c of 'ÄÖÜäöüß') map.set(c, 5);
    for (const c of "!',.:;i|") map.set(c, 1);
    for (const c of '`l') map.set(c, 2);
    for (const c of '"()*I[]t{}') map.set(c, 3);
    for (const c of '<>fk°') map.set(c, 4);
    for (const c of '@~€') map.set(c, 6);
    return map;
  })();

  const SHEET_LAYOUT = [
    '', '', '\u0000!"#$%&\'()*+,-./', '0123456789:;<=>?', '@ABCDEFGHIJKLMNO', 'PQRSTUVWXYZ[\\]^_',
    '`abcdefghijklmno', 'pqrstuvwxyz{|}~\u0000', 'ÄÖÜäöüß€°§µ²³'
  ];

  const sheetCells = (() => {
    const map = new Map();
    SHEET_LAYOUT.forEach((row, r) => [...row].forEach((c, col) => { if (c !== '\u0000') map.set(c, r * 16 + col); }));
    return map;
  })();

  const measured = new WeakMap();
  const tinted = new Map();

  const isVanilla = font => !font || font === VANILLA;

  function cellOf(char, vanilla) {
    if (vanilla) {
      if (char === '°') return 15 * 16 + 8;
      const code = char.charCodeAt(0);
      return code >= 33 && code <= 126 ? code : -1;
    }
    return sheetCells.has(char) ? sheetCells.get(char) : -1;
  }

  /** Width in source pixels of every cell of a sheet: rightmost filled column plus one. */
  function cellWidths(img) {
    if (measured.has(img)) return measured.get(img);
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const cw = canvas.width / 16;
    const ch = canvas.height / 16;
    const widths = new Array(256).fill(0);
    for (let cell = 0; cell < 256; cell++) {
      const x0 = Math.floor((cell % 16) * cw);
      const y0 = Math.floor(Math.floor(cell / 16) * ch);
      for (let x = Math.floor(cw) - 1; x >= 0; x--) {
        let filled = false;
        for (let y = 0; y < Math.floor(ch) && !filled; y++) filled = data[((y0 + y) * canvas.width + x0 + x) * 4 + 3] !== 0;
        if (filled) { widths[cell] = x + 1; break; }
      }
    }
    measured.set(img, widths);
    return widths;
  }

  /** Advance of one character in pixels, or 0 when the font has no glyph for it (TCA skips those). */
  function advance(char, font, height) {
    if (isVanilla(font)) {
      if (char === ' ') return 4;
      const width = vanillaWidths.get(char);
      return width == null ? 0 : width + 1;
    }
    if (char === ' ') return Math.max(2, Math.floor(height / 2));
    const img = TCA.assets.image(font);
    const cell = cellOf(char, false);
    if (cell < 0) return 0;
    if (!img) return Math.round(height * 0.6) + 1;
    const scale = height / (img.naturalHeight / 16);
    return Math.floor(cellWidths(img)[cell] * scale + 0.5) + 1;
  }

  function measure(text, font, height) {
    let total = 0;
    for (const char of text) total += advance(char, font, height);
    return total;
  }

  function supported(char, font) {
    return char === ' ' || (isVanilla(font) ? vanillaWidths.has(char) : sheetCells.has(char));
  }

  function tint(img, color) {
    const key = img.src.slice(-64) + '|' + img.naturalWidth + '|' + color;
    if (tinted.has(key)) return tinted.get(key);
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(img, 0, 0);
    tinted.set(key, canvas);
    return canvas;
  }

  /** Left edge of a text for an alignment, like the server computes it. */
  function startX(x, width, align) {
    if (align === 'CENTER') return x - Math.floor(width / 2);
    if (align === 'RIGHT') return x - width;
    return x;
  }

  /**
   * Draws a text in container coordinates (the context is already scaled). Returns its bounding box.
   */
  function draw(ctx, text, x, y, options = {}) {
    const font = options.font || VANILLA;
    const height = isVanilla(font) ? VANILLA_HEIGHT : (options.height || VANILLA_HEIGHT);
    const color = options.color || '#FFFFFF';
    const width = measure(text, font, height);
    let cx = startX(x, width, options.align || 'LEFT');
    const left = cx;
    const sheetId = isVanilla(font) ? VANILLA : font;
    const img = TCA.assets.image(sheetId);
    const vanilla = isVanilla(font);
    if (img) {
      const sheet = tint(img, color);
      const cw = img.naturalWidth / 16;
      const ch = img.naturalHeight / 16;
      const scale = height / ch;
      for (const char of text) {
        const step = advance(char, font, height);
        const cell = cellOf(char, vanilla);
        if (cell >= 0 && step > 0) {
          ctx.drawImage(sheet, (cell % 16) * cw, Math.floor(cell / 16) * ch, cw, ch, cx, y, cw * scale, height);
        }
        cx += step;
      }
    } else {
      ctx.save();
      ctx.fillStyle = color;
      ctx.textBaseline = 'top';
      ctx.font = `${height}px "Lucida Console", Consolas, monospace`;
      for (const char of text) {
        const step = advance(char, font, height);
        if (step > 1 && char !== ' ') ctx.fillText(char, cx, y - 0.5, Math.max(1, step - 1));
        cx += step;
      }
      ctx.restore();
    }
    return { x: left, y, w: Math.max(width, 2), h: height };
  }

  return { VANILLA, VANILLA_HEIGHT, advance, measure, supported, draw, isVanilla };
})();

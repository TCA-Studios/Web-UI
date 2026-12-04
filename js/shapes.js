'use strict';
window.TCA = window.TCA || {};

/**
 * Building blocks of the design studio: parametric layers that stay editable (rows, colours, size) until they are
 * converted to pixels. Every shape is painted at its logical size and scaled by its pixel size `px` (2 = double
 * resolution), so a container with `px: 2` is 352 px wide.
 */
TCA.shapes = (() => {
  const M = TCA.model;

  const STYLES = {
    vanilla: { label: 'Vanilla', fill: '#C6C6C6', light: '#FFFFFF', dark: '#555555', border: '#000000', slotFill: '#8B8B8B', slotDark: '#373737', slotLight: '#FFFFFF' },
    dark: { label: 'Dunkel', fill: '#2B2F3A', light: '#4A5164', dark: '#16181E', border: '#08090C', slotFill: '#1C1F27', slotDark: '#0E1015', slotLight: '#3B4254' },
    night: { label: 'Nacht', fill: '#1E2440', light: '#3A4673', dark: '#0F1224', border: '#05060E', slotFill: '#151A33', slotDark: '#0A0C1A', slotLight: '#34406B' },
    wood: { label: 'Holz', fill: '#9C6B3C', light: '#C4925B', dark: '#5E3D1E', border: '#2A1A0C', slotFill: '#6B4A2B', slotDark: '#3F2A14', slotLight: '#B98756' },
    stone: { label: 'Stein', fill: '#7F7F7F', light: '#ABABAB', dark: '#4C4C4C', border: '#1E1E1E', slotFill: '#5F5F5F', slotDark: '#333333', slotLight: '#9A9A9A' },
    nether: { label: 'Nether', fill: '#5A1E1E', light: '#8C3A32', dark: '#2E0C0C', border: '#120404', slotFill: '#3A1212', slotDark: '#1C0606', slotLight: '#7A2E2A' },
    ocean: { label: 'Ozean', fill: '#2E6F8E', light: '#5FA8C8', dark: '#173D50', border: '#071822', slotFill: '#1F5068', slotDark: '#0E2A38', slotLight: '#4E92B0' },
    gold: { label: 'Gold', fill: '#D9A42B', light: '#FFE08A', dark: '#8A6212', border: '#3A2806', slotFill: '#A97A18', slotDark: '#5C410A', slotLight: '#F3C95A' }
  };

  const styleOptions = Object.entries(STYLES).map(([k, s]) => [k, s.label]);

  /** Field descriptors per shape for the properties panel. */
  const DEFS = {
    container: {
      label: 'GUI-Hintergrund (Container)',
      hint: 'Rahmen, Slot-Reihen und Spielerinventar eines Chest-GUIs.',
      fields: [
        { key: 'rows', label: 'Reihen', type: 'number', min: 1, max: 6 },
        { key: 'inventory', label: 'Inventar', type: 'check', text: 'Spielerinventar zeichnen' },
        { key: 'slots', label: 'Slots', type: 'check', text: 'Slot-Rahmen zeichnen' },
        { key: 'fill', label: 'Fläche', type: 'color' },
        { key: 'light', label: 'Licht', type: 'color' },
        { key: 'dark', label: 'Schatten', type: 'color' },
        { key: 'border', label: 'Rand', type: 'color' },
        { key: 'slotFill', label: 'Slot', type: 'color' },
        { key: 'slotDark', label: 'Slot oben', type: 'color' },
        { key: 'slotLight', label: 'Slot unten', type: 'color' }
      ],
      size: s => ({ w: M.WIDTH, h: s.inventory ? M.containerHeight(s.rows) : 17 + s.rows * 18 + 7 })
    },
    panel: {
      label: 'Panel mit Kante',
      hint: 'Fläche mit hellem und dunklem Rand wie im Vanilla-GUI.',
      fields: [
        { key: 'w', label: 'Breite', type: 'number', min: 4, max: 512 },
        { key: 'h', label: 'Höhe', type: 'number', min: 4, max: 512 },
        { key: 'fill', label: 'Fläche', type: 'color' },
        { key: 'light', label: 'Licht', type: 'color' },
        { key: 'dark', label: 'Schatten', type: 'color' },
        { key: 'border', label: 'Rand', type: 'color' },
        { key: 'rounded', label: 'Ecken', type: 'check', text: 'abgerundet' }
      ],
      size: s => ({ w: s.w, h: s.h })
    },
    slots: {
      label: 'Slot-Raster',
      hint: 'Vertiefte Slot-Rahmen, 18 px pro Slot wie im Container.',
      fields: [
        { key: 'columns', label: 'Spalten', type: 'number', min: 1, max: 28 },
        { key: 'rows', label: 'Reihen', type: 'number', min: 1, max: 28 },
        { key: 'size', label: 'Slotgröße', type: 'number', min: 4, max: 64 },
        { key: 'gap', label: 'Abstand', type: 'number', min: 0, max: 32 },
        { key: 'slotFill', label: 'Slot', type: 'color' },
        { key: 'slotDark', label: 'Oben', type: 'color' },
        { key: 'slotLight', label: 'Unten', type: 'color' }
      ],
      size: s => ({ w: s.columns * s.size + (s.columns - 1) * s.gap, h: s.rows * s.size + (s.rows - 1) * s.gap })
    },
    button: {
      label: 'Button',
      hint: 'Erhabene Taste mit Rand; „gedrückt“ dreht Licht und Schatten um.',
      fields: [
        { key: 'w', label: 'Breite', type: 'number', min: 3, max: 256 },
        { key: 'h', label: 'Höhe', type: 'number', min: 3, max: 256 },
        { key: 'fill', label: 'Fläche', type: 'color' },
        { key: 'light', label: 'Licht', type: 'color' },
        { key: 'dark', label: 'Schatten', type: 'color' },
        { key: 'border', label: 'Rand', type: 'color' },
        { key: 'pressed', label: 'Zustand', type: 'check', text: 'gedrückt' }
      ],
      size: s => ({ w: s.w, h: s.h })
    },
    rect: {
      label: 'Rechteck',
      hint: 'Fläche und/oder Rahmen; Farben dürfen transparent sein (#RRGGBBAA).',
      fields: [
        { key: 'w', label: 'Breite', type: 'number', min: 1, max: 512 },
        { key: 'h', label: 'Höhe', type: 'number', min: 1, max: 512 },
        { key: 'fill', label: 'Fläche', type: 'color' },
        { key: 'stroke', label: 'Rahmen', type: 'color' },
        { key: 'strokeWidth', label: 'Rahmenbreite', type: 'number', min: 0, max: 32 }
      ],
      size: s => ({ w: s.w, h: s.h })
    },
    gradient: {
      label: 'Verlauf',
      hint: 'Farbverlauf, auf Wunsch in Stufen oder mit Dithering für den Pixel-Look.',
      fields: [
        { key: 'w', label: 'Breite', type: 'number', min: 1, max: 512 },
        { key: 'h', label: 'Höhe', type: 'number', min: 1, max: 512 },
        { key: 'from', label: 'Von', type: 'color' },
        { key: 'to', label: 'Nach', type: 'color' },
        { key: 'direction', label: 'Richtung', type: 'select', options: [['v', 'von oben nach unten'], ['h', 'von links nach rechts']] },
        { key: 'steps', label: 'Stufen', type: 'number', min: 0, max: 32 },
        { key: 'dither', label: 'Dithering', type: 'check', text: 'Raster statt harter Stufen' }
      ],
      size: s => ({ w: s.w, h: s.h })
    }
  };

  /** Default parameters of a shape kind in a style, sized for a design of `docW` × `docH`. */
  function create(kind, style = 'vanilla', docW = 176, docH = 166) {
    const st = STYLES[style] || STYLES.vanilla;
    const base = { shape: kind, px: 1, style };
    switch (kind) {
      case 'container':
        return { ...base, rows: 3, inventory: true, slots: true, fill: st.fill, light: st.light, dark: st.dark, border: st.border, slotFill: st.slotFill, slotDark: st.slotDark, slotLight: st.slotLight };
      case 'panel':
        return { ...base, w: Math.max(8, Math.min(docW, 104)), h: Math.max(8, Math.min(docH, 56)), fill: st.fill, light: st.light, dark: st.dark, border: st.border, rounded: true };
      case 'slots':
        return { ...base, columns: 3, rows: 1, size: 18, gap: 0, slotFill: st.slotFill, slotDark: st.slotDark, slotLight: st.slotLight };
      case 'button':
        return { ...base, w: Math.min(docW, 18), h: Math.min(docH, 18), fill: st.slotFill === '#8B8B8B' ? '#8B8B8B' : st.fill, light: st.light, dark: st.dark, border: st.border, pressed: false };
      case 'rect':
        return { ...base, w: Math.max(1, Math.min(docW, 32)), h: Math.max(1, Math.min(docH, 16)), fill: st.fill, stroke: st.border, strokeWidth: 1 };
      case 'gradient':
        return { ...base, w: docW, h: docH, from: st.light, to: st.dark, direction: 'v', steps: 0, dither: false };
      default:
        return base;
    }
  }

  /** Applies the colours of a style to a shape (keeps size and options). */
  function applyStyle(shape, style) {
    const st = STYLES[style];
    if (!st) return;
    const fresh = create(shape.shape, style);
    for (const field of DEFS[shape.shape].fields) {
      if (field.type === 'color' && fresh[field.key] !== undefined) shape[field.key] = fresh[field.key];
    }
    shape.style = style;
  }

  // ---------- colours ----------

  function rgba(hex) {
    const v = (hex || '#00000000').replace('#', '');
    const n = v.length === 3 ? v.split('').map(c => c + c).join('') : v;
    return [parseInt(n.slice(0, 2), 16) || 0, parseInt(n.slice(2, 4), 16) || 0, parseInt(n.slice(4, 6), 16) || 0, n.length >= 8 ? parseInt(n.slice(6, 8), 16) : 255];
  }

  function put(data, x, y, c) {
    if (x < 0 || y < 0 || x >= data.width || y >= data.height || !c[3]) return;
    const i = (y * data.width + x) * 4;
    data.data[i] = c[0];
    data.data[i + 1] = c[1];
    data.data[i + 2] = c[2];
    data.data[i + 3] = c[3];
  }

  // ---------- painters (logical pixels) ----------

  function panel(data, x0, y0, w, h, s) {
    const fill = rgba(s.fill);
    const light = rgba(s.light);
    const dark = rgba(s.dark);
    const border = rgba(s.border);
    const rounded = s.rounded !== false;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const edgeX = x === 0 || x === w - 1;
        const edgeY = y === 0 || y === h - 1;
        if (rounded && edgeX && edgeY) continue;
        let c = fill;
        if (edgeX || edgeY) c = border;
        else if (rounded && (x === 1 || x === w - 2) && (y === 1 || y === h - 2)) c = x === 1 && y === 1 ? light : x === w - 2 && y === h - 2 ? dark : border;
        else {
          const hi = x <= 2 || y <= 2;
          const lo = x >= w - 3 || y >= h - 3;
          c = hi && lo ? fill : hi ? light : lo ? dark : fill;
        }
        put(data, x0 + x, y0 + y, c);
      }
    }
  }

  function slot(data, x0, y0, size, s) {
    const fill = rgba(s.slotFill);
    const top = rgba(s.slotDark);
    const bottom = rgba(s.slotLight);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const tl = x === 0 || y === 0;
        const br = x === size - 1 || y === size - 1;
        put(data, x0 + x, y0 + y, tl && !br ? top : br && !tl ? bottom : fill);
      }
    }
  }

  function button(data, w, h, s) {
    const fill = rgba(s.fill);
    const border = rgba(s.border);
    const light = rgba(s.pressed ? s.dark : s.light);
    const dark = rgba(s.pressed ? s.light : s.dark);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let c = fill;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) c = border;
        else if (x === 1 || y === 1) c = (x === w - 2 || y === h - 2) ? fill : light;
        else if (x === w - 2 || y === h - 2) c = dark;
        put(data, x, y, c);
      }
    }
  }

  const BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];

  function gradient(data, s) {
    const a = rgba(s.from);
    const b = rgba(s.to);
    const vertical = s.direction !== 'h';
    const length = vertical ? data.height : data.width;
    for (let y = 0; y < data.height; y++) {
      for (let x = 0; x < data.width; x++) {
        let t = length > 1 ? (vertical ? y : x) / (length - 1) : 0;
        if (s.steps > 1) {
          if (s.dither) {
            const scaled = t * (s.steps - 1);
            const lower = Math.floor(scaled);
            t = (lower + (scaled - lower > (BAYER[y % 4][x % 4] + 0.5) / 16 ? 1 : 0)) / (s.steps - 1);
          } else t = Math.min(s.steps - 1, Math.floor(t * s.steps)) / (s.steps - 1);
        }
        put(data, x, y, a.map((v, i) => Math.round(v + (b[i] - v) * t)));
      }
    }
  }

  /** Paints a shape at its logical size and returns the ImageData. */
  function paint(shape) {
    const def = DEFS[shape.shape];
    const { w, h } = def.size(shape);
    const data = new ImageData(Math.max(1, w), Math.max(1, h));
    switch (shape.shape) {
      case 'container': {
        panel(data, 0, 0, w, h, { ...shape, rounded: true });
        if (shape.slots) {
          for (let i = 0; i < shape.rows * 9; i++) slot(data, M.slotX(i), M.slotY(i), 18, shape);
          if (shape.inventory) {
            for (let i = 0; i < 27; i++) slot(data, 7 + (i % 9) * 18, 30 + shape.rows * 18 + Math.floor(i / 9) * 18, 18, shape);
            for (let i = 0; i < 9; i++) slot(data, 7 + i * 18, 88 + shape.rows * 18, 18, shape);
          }
        }
        break;
      }
      case 'panel':
        panel(data, 0, 0, w, h, shape);
        break;
      case 'slots':
        for (let r = 0; r < shape.rows; r++) for (let c = 0; c < shape.columns; c++) slot(data, c * (shape.size + shape.gap), r * (shape.size + shape.gap), shape.size, shape);
        break;
      case 'button':
        button(data, w, h, shape);
        break;
      case 'rect': {
        const fill = rgba(shape.fill);
        const stroke = rgba(shape.stroke);
        const sw = shape.strokeWidth || 0;
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const edge = x < sw || y < sw || x >= w - sw || y >= h - sw;
            put(data, x, y, edge ? stroke : fill);
          }
        }
        break;
      }
      case 'gradient':
        gradient(data, shape);
        break;
      default:
        break;
    }
    return data;
  }

  /** Displayed size in design pixels (logical size × px). */
  function size(shape) {
    const s = DEFS[shape.shape].size(shape);
    const px = shape.px || 1;
    return { w: s.w * px, h: s.h * px };
  }

  return { STYLES, styleOptions, DEFS, create, applyStyle, paint, size, rgba };
})();

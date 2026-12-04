'use strict';
window.TCA = window.TCA || {};

/**
 * The design studio. A design is a PNG with an asset id that is used like any pack texture. It is built from layers:
 *
 * - pixels: a paintable bitmap of the design size,
 * - image:  a texture copied from the library, movable and scalable,
 * - shape:  a building block (container, panel, slots, button, rectangle, gradient) whose values stay editable,
 * - text:   text in the Minecraft font.
 *
 * Every change flattens the visible layers into `design.dataUrl`, which the editor and the export use. Designs larger
 * than 256 px stay whole here; the export cuts them into tiles.
 */
TCA.designer = (() => {
  const M = TCA.model;
  const S = TCA.shapes;
  const $ = id => document.getElementById(id);
  const h = (...args) => TCA.panels.h(...args);
  const app = () => TCA.app;

  const PALETTE = [
    '#000000', '#373737', '#555555', '#8B8B8B', '#A0A0A0', '#C6C6C6', '#DBDBDB', '#FFFFFF', '#404040',
    '#3F2A14', '#6B4A2B', '#9C6B3C', '#FFD24A', '#FFAA00', '#FF5555', '#AA0000', '#55FF55', '#00AA00',
    '#55FFFF', '#00AAAA', '#5555FF', '#0000AA', '#FF55FF', '#AA00AA', '#4FB3FF', '#1E2230', '#2B3142'
  ];
  const MAX_SIZE = 512;
  const HISTORY_BYTES = 80 * 1024 * 1024;

  const ICON = {
    move: '<path d="M8 1v14M1 8h14M8 1 5.5 3.5M8 1l2.5 2.5M8 15l-2.5-2.5M8 15l2.5-2.5M1 8l2.5-2.5M1 8l2.5 2.5M15 8l-2.5-2.5M15 8l-2.5 2.5"/>',
    select: '<path d="M2 2h3M7 2h2M11 2h3v3M14 7v2M14 11v3h-3M9 14H7M5 14H2v-3M2 9V7M2 5V2" />',
    pencil: '<path d="M10.5 2.5l3 3L6 13H3v-3z M9 4l3 3"/>',
    eraser: '<path d="M6 14h8M2.5 9.5 8.5 3.5l4 4-6 6H5z M5.5 6.5l4 4"/>',
    fill: '<path d="M7 2 2.5 6.5 7.5 11.5 12 7z M2.5 6.5h9.5 M13.5 10.5c0 1.5 1.5 1.5 1.5 3a1.5 1.5 0 0 1-3 0c0-1.5 1.5-1.5 1.5-3z"/>',
    picker: '<path d="M13.5 2.5a1.5 1.5 0 0 0-2.1 0L9.5 4.4l2.1 2.1 1.9-1.9a1.5 1.5 0 0 0 0-2.1z M10.5 5.5 4 12v2h2l6.5-6.5"/>',
    line: '<path d="M2.5 13.5l11-11"/>',
    rect: '<rect x="2.5" y="3.5" width="11" height="9"/>',
    rectFill: '<rect x="2.5" y="3.5" width="11" height="9" fill="currentColor"/>',
    ellipse: '<ellipse cx="8" cy="8" rx="6" ry="4.5"/>',
    gradient: '<rect x="2.5" y="2.5" width="11" height="11"/><path d="M2.5 6h11M2.5 9h11M5 11.5h1M9 11.5h1M7 12.5h1M11 12.5h1"/>',
    text: '<path d="M3 3.5h10M8 3.5v10M6 13.5h4"/>',
    hand: '<path d="M5 8V3.5a1 1 0 0 1 2 0V7M7 7V2.5a1 1 0 0 1 2 0V7M9 7V3.5a1 1 0 0 1 2 0V8M11 8V5.5a1 1 0 0 1 2 0V10a4.5 4.5 0 0 1-4.5 4.5H8A4.5 4.5 0 0 1 4 12L2.5 9.2a1 1 0 0 1 1.7-1L5 9.5"/>'
  };
  const TOOLS = [
    { id: 'move', key: 'v', label: 'Verschieben', hint: 'Ebene ziehen; ein Klick wählt die oberste Ebene unter dem Zeiger. Pfeiltasten ±1, Shift ±10.' },
    { id: 'select', key: 'm', label: 'Auswahl', hint: 'Rechteck aufziehen. Innen ziehen verschiebt die Pixel. Strg+C/X/V, Entf leert, Esc hebt auf.' },
    { id: 'pencil', key: 'b', label: 'Stift', hint: 'Linksklick Hauptfarbe, Rechtsklick Zweitfarbe. Shift+Klick zieht eine Linie vom letzten Punkt.' },
    { id: 'eraser', key: 'e', label: 'Radierer', hint: 'Macht Pixel der Malebene transparent.' },
    { id: 'fill', key: 'g', label: 'Füllen', hint: 'Füllt die Fläche gleicher Farbe (oder diese Farbe überall).' },
    { id: 'picker', key: 'i', label: 'Pipette', hint: 'Nimmt die sichtbare Farbe auf: links Hauptfarbe, rechts Zweitfarbe.' },
    { id: 'line', key: 'l', label: 'Linie', hint: 'Shift rastet auf 45°.' },
    { id: 'rect', key: 'r', label: 'Rechteck', hint: 'Shift macht ein Quadrat.' },
    { id: 'rectFill', key: 'f', label: 'Fläche', hint: 'Gefülltes Rechteck, Shift macht ein Quadrat.' },
    { id: 'ellipse', key: 'o', label: 'Ellipse', hint: 'Shift macht einen Kreis.' },
    { id: 'gradient', key: 'd', label: 'Verlauf', hint: 'Von Haupt- zu Zweitfarbe ziehen; füllt die Auswahl oder die ganze Ebene.' },
    { id: 'text', key: 't', label: 'Text', hint: 'Klick legt eine Textebene an.' },
    { id: 'hand', key: 'h', label: 'Hand', hint: 'Fläche verschieben (auch Leertaste oder mittlere Maustaste).' }
  ];
  const PAINT_TOOLS = new Set(['pencil', 'eraser', 'fill', 'line', 'rect', 'rectFill', 'ellipse', 'gradient']);

  let canvas;
  let ctx;
  let wrap;
  let doc = null;
  let tool = 'pencil';
  let primary = [255, 255, 255, 255];
  let secondary = [0, 0, 0, 0];
  let recent = [];
  let zoom = 12;
  let gesture = null;
  let hoverPixel = null;
  let lastPaint = null;
  let marquee = null;
  let clipboard = null;
  let spaceDown = false;
  let undoStack = [];
  let redoStack = [];
  let saveTimer = null;
  let renderQueued = false;
  let previewQueued = false;

  /** Per open design: pixel data and render caches of the layers, keyed by layer uid. */
  const pix = new Map();
  const pixCanvas = new Map();
  const dirty = new Set();
  const imageCache = new Map();
  const shapeCache = new Map();

  const designs = () => app().state.project.designs;
  const layers = () => doc.design.layers;
  const active = () => doc && layers().find(l => l.uid === doc.active) || null;

  // ---------- setup ----------

  function init() {
    canvas = $('designCanvas');
    ctx = canvas.getContext('2d');
    wrap = $('designWrap');
    canvas.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointerleave', () => { hoverPixel = null; requestRender(); status(); });
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    wrap.addEventListener('pointerdown', e => {
      if (e.target === wrap && e.button === 0 && !spaceDown && tool !== 'hand') { marquee = null; requestRender(); }
      if (e.target === wrap && (e.button === 1 || spaceDown || tool === 'hand')) startPan(e);
    });
    wrap.addEventListener('wheel', onWheel, { passive: false });
    new ResizeObserver(() => { if (doc) requestRender(); }).observe(wrap);

    const strip = $('toolButtons');
    for (const t of TOOLS) {
      strip.append(h('button', {
        class: 'tool-button', 'data-tool': t.id, title: `${t.label} (${t.key.toUpperCase()}) · ${t.hint}`,
        onclick: () => setTool(t.id)
      }, svg(ICON[t.id])));
    }

    $('designZoomIn').addEventListener('click', () => setZoom(zoom * 1.25 > zoom + 1 ? Math.round(zoom * 1.25) : zoom + 1));
    $('designZoomOut').addEventListener('click', () => setZoom(zoom / 1.25 < zoom - 1 ? Math.round(zoom / 1.25) : zoom - 1));
    $('designZoomFit').addEventListener('click', fitZoom);
    $('designGrid').addEventListener('change', requestRender);
    $('designGuides').addEventListener('change', requestRender);
    $('designUndo').addEventListener('click', undo);
    $('designRedo').addEventListener('click', redo);

    $('colorPrimary').addEventListener('click', () => $('colorInput').click());
    $('colorSecondary').addEventListener('click', swapColors);
    $('colorSwap').addEventListener('click', swapColors);
    $('colorInput').addEventListener('input', e => setPrimary([...S.rgba(e.target.value).slice(0, 3), primary[3] || 255]));
    $('colorHex').addEventListener('change', e => {
      const v = e.target.value.trim().replace(/^#?/, '#');
      if (/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(v)) setPrimary(S.rgba(v));
      else syncColors();
    });
    $('alphaInput').addEventListener('input', e => setPrimary([primary[0], primary[1], primary[2], Number(e.target.value)]));
    const palette = $('palette');
    for (const c of PALETTE) {
      palette.append(h('div', {
        class: 'swatch', style: `background:${c}`, title: `${c} · links Hauptfarbe, rechts Zweitfarbe`,
        onclick: () => setPrimary(S.rgba(c)),
        oncontextmenu: e => { e.preventDefault(); secondary = S.rgba(c); syncColors(); }
      }));
    }
    palette.append(h('div', {
      class: 'swatch transparent', title: 'Transparent',
      onclick: () => setPrimary([primary[0], primary[1], primary[2], 0]),
      oncontextmenu: e => { e.preventDefault(); secondary = [0, 0, 0, 0]; syncColors(); }
    }));

    $('designNew').addEventListener('click', openNewDialog);
    $('designEmptyNew').addEventListener('click', openNewDialog);
    $('designImport').addEventListener('click', () => $('filePng').click());
    $('filePng').addEventListener('change', async e => {
      for (const file of e.target.files) await importPng(file);
      e.target.value = '';
    });
    $('designFromLibrary').addEventListener('click', copyFromLibrary);
    $('designDuplicate').addEventListener('click', duplicateDesign);
    $('designDelete').addEventListener('click', removeDesign);
    $('designExport').addEventListener('click', () => app().exportDesigns());

    $('layerAddPixels').addEventListener('click', () => addLayer(newPixelLayer()));
    $('layerAddShape').addEventListener('click', e => openShapeMenu(e.currentTarget));
    $('layerAddImage').addEventListener('click', addImageFromLibrary);
    $('layerAddText').addEventListener('click', () => addTextLayer(4, 4));
    $('layerUp').addEventListener('click', () => moveLayer(1));
    $('layerDown').addEventListener('click', () => moveLayer(-1));
    $('layerDuplicate').addEventListener('click', duplicateLayer);
    $('layerMerge').addEventListener('click', mergeDown);
    $('layerDelete').addEventListener('click', deleteLayer);

    $('previewMode').addEventListener('change', requestPreview);
    $('previewRows').addEventListener('change', () => { requestPreview(); requestRender(); });
    $('previewUse').addEventListener('click', useInScreen);

    $('ndCancel').addEventListener('click', () => $('newDesignDialog').close());
    $('ndCreate').addEventListener('click', createFromDialog);
    for (const id of ['ndW', 'ndH']) $(id).addEventListener('input', () => { nd.custom = true; drawDialogPreview(); });

    document.addEventListener('keydown', onKey);
    document.addEventListener('keyup', e => { if (e.code === 'Space') { spaceDown = false; updateCursor(); } });
    document.addEventListener('pointerdown', e => {
      const menu = $('shapeMenu');
      if (!menu.hidden && !menu.contains(e.target) && e.target !== $('layerAddShape')) menu.hidden = true;
    });
    setTool('pencil');
    syncColors();
  }

  function svg(paths) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    node.setAttribute('viewBox', '0 0 16 16');
    node.setAttribute('width', '18');
    node.setAttribute('height', '18');
    node.setAttribute('fill', 'none');
    node.setAttribute('stroke', 'currentColor');
    node.setAttribute('stroke-width', '1.3');
    node.setAttribute('stroke-linecap', 'round');
    node.setAttribute('stroke-linejoin', 'round');
    node.innerHTML = paths;
    return node;
  }

  // ---------- colours ----------

  const hex = c => '#' + c.slice(0, 3).map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase();
  const hexA = c => hex(c) + (c[3] < 255 ? c[3].toString(16).padStart(2, '0').toUpperCase() : '');
  const css = c => `rgba(${c[0]},${c[1]},${c[2]},${c[3] / 255})`;

  function setPrimary(c) {
    primary = c;
    syncColors();
  }

  function swapColors() {
    [primary, secondary] = [secondary, primary];
    syncColors();
  }

  function remember(color) {
    if (!color[3]) return;
    const key = hexA(color);
    recent = [color, ...recent.filter(c => hexA(c) !== key)].slice(0, 9);
    renderRecent();
  }

  function syncColors() {
    $('colorInput').value = hex(primary).toLowerCase();
    $('colorHex').value = hexA(primary);
    $('alphaInput').value = String(primary[3]);
    $('alphaValue').textContent = String(primary[3]);
    $('colorPrimary').style.setProperty('--c', css(primary));
    $('colorSecondary').style.setProperty('--c', css(secondary));
  }

  function renderRecent() {
    const root = $('recentColors');
    root.innerHTML = '';
    for (const c of recent) {
      root.append(h('div', {
        class: 'swatch', style: `background:${css(c)}`, title: hexA(c),
        onclick: () => setPrimary([...c]),
        oncontextmenu: e => { e.preventDefault(); secondary = [...c]; syncColors(); }
      }));
    }
  }

  // ---------- layers ----------

  function newPixelLayer(name) {
    return { uid: M.uid(), type: 'pixels', name: name || M.uniqueName('Malebene', doc ? layers().map(l => l.name) : []), visible: true, opacity: 100, locked: false, x: 0, y: 0, data: '' };
  }

  function layerSize(layer) {
    if (layer.type === 'pixels') return { w: doc.design.w, h: doc.design.h };
    if (layer.type === 'image') {
      const img = imageCache.get(layer.uid);
      return img ? { w: Math.round(img.width * layer.scale), h: Math.round(img.height * layer.scale) } : { w: 1, h: 1 };
    }
    if (layer.type === 'shape') return S.size(layer);
    if (layer.type === 'text') {
      const c = textCanvas(layer);
      return { w: c.width * (layer.px || 1), h: c.height * (layer.px || 1) };
    }
    return { w: 1, h: 1 };
  }

  function bounds(layer) {
    const s = layerSize(layer);
    return { x: layer.x || 0, y: layer.y || 0, w: s.w, h: s.h };
  }

  function shapeCanvas(layer) {
    const key = JSON.stringify(layer, (k, v) => (k === 'x' || k === 'y' || k === 'name' || k === 'visible' || k === 'opacity' || k === 'locked' || k === 'uid' ? undefined : v));
    const cached = shapeCache.get(layer.uid);
    if (cached && cached.key === key) return cached.canvas;
    const data = S.paint(layer);
    const c = document.createElement('canvas');
    c.width = data.width;
    c.height = data.height;
    c.getContext('2d').putImageData(data, 0, 0);
    shapeCache.set(layer.uid, { key, canvas: c });
    return c;
  }

  function textCanvas(layer) {
    const key = [layer.text, layer.color, layer.shadow, TCA.assets.image(TCA.font.VANILLA) ? 1 : 0].join('|');
    const cached = shapeCache.get(layer.uid);
    if (cached && cached.key === key) return cached.canvas;
    const width = Math.max(1, TCA.font.measure(layer.text || ' ', TCA.font.VANILLA, 8) + (layer.shadow ? 1 : 0));
    const c = document.createElement('canvas');
    c.width = width;
    c.height = 8 + (layer.shadow ? 1 : 0);
    const tctx = c.getContext('2d');
    tctx.imageSmoothingEnabled = false;
    if (layer.shadow) {
      const rgb = S.rgba(layer.color);
      TCA.font.draw(tctx, layer.text || '', 1, 1, { color: hex(rgb.map((v, i) => (i < 3 ? Math.floor(v / 4) : v))) });
    }
    TCA.font.draw(tctx, layer.text || '', 0, 0, { color: layer.color });
    shapeCache.set(layer.uid, { key, canvas: c });
    return c;
  }

  function canvasOfPixels(layer) {
    let c = pixCanvas.get(layer.uid);
    const data = pix.get(layer.uid);
    if (!data) return null;
    if (!c || c.width !== data.width || c.height !== data.height) {
      c = document.createElement('canvas');
      c.width = data.width;
      c.height = data.height;
      pixCanvas.set(layer.uid, c);
      dirty.add(layer.uid);
    }
    if (dirty.has(layer.uid)) {
      c.getContext('2d').putImageData(data, 0, 0);
      dirty.delete(layer.uid);
    }
    return c;
  }

  /** Draws one layer at design coordinates into a context of the design size. */
  function drawLayer(target, layer) {
    target.globalAlpha = (layer.opacity ?? 100) / 100;
    if (layer.type === 'pixels') {
      const c = canvasOfPixels(layer);
      if (c) target.drawImage(c, layer.x || 0, layer.y || 0);
    } else if (layer.type === 'image') {
      const img = imageCache.get(layer.uid);
      if (img) target.drawImage(img, layer.x, layer.y, Math.round(img.width * layer.scale), Math.round(img.height * layer.scale));
    } else if (layer.type === 'shape') {
      const c = shapeCanvas(layer);
      target.drawImage(c, layer.x, layer.y, c.width * (layer.px || 1), c.height * (layer.px || 1));
    } else if (layer.type === 'text') {
      const c = textCanvas(layer);
      target.drawImage(c, layer.x, layer.y, c.width * (layer.px || 1), c.height * (layer.px || 1));
    }
    target.globalAlpha = 1;
  }

  /** All visible layers, bottom to top, into a new canvas of the design size. */
  function flatten() {
    const out = document.createElement('canvas');
    out.width = doc.design.w;
    out.height = doc.design.h;
    const octx = out.getContext('2d');
    octx.imageSmoothingEnabled = false;
    for (const layer of layers()) if (layer.visible) drawLayer(octx, layer);
    return out;
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
  }

  function imageDataOf(img, w = img.naturalWidth || img.width, hh = img.naturalHeight || img.height) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = hh;
    const cctx = c.getContext('2d');
    cctx.drawImage(img, 0, 0);
    return cctx.getImageData(0, 0, w, hh);
  }

  /** Makes sure every design has layers (older projects only have the PNG). */
  function ensureLayers(design) {
    if (!Array.isArray(design.layers) || !design.layers.length) {
      design.layers = [{ uid: M.uid(), type: 'pixels', name: 'Pixel', visible: true, opacity: 100, locked: false, x: 0, y: 0, data: design.dataUrl || '' }];
    }
  }

  /** A new design object from a canvas (one pixel layer). Used by the editor to merge tiles. */
  function designFromCanvas(id, source) {
    const dataUrl = source.toDataURL('image/png');
    return {
      id, w: source.width, h: source.height, dataUrl,
      layers: [{ uid: M.uid(), type: 'pixels', name: 'Pixel', visible: true, opacity: 100, locked: false, x: 0, y: 0, data: dataUrl }]
    };
  }

  // ---------- open, save ----------

  async function open(id) {
    const design = designs().find(d => d.id === id);
    if (!design) return;
    ensureLayers(design);
    pix.clear();
    pixCanvas.clear();
    dirty.clear();
    imageCache.clear();
    shapeCache.clear();
    for (const layer of design.layers) {
      if (layer.type === 'pixels') {
        let data = new ImageData(design.w, design.h);
        if (layer.data) {
          try {
            const img = await loadImage(layer.data);
            const raw = imageDataOf(img);
            data = raw.width === design.w && raw.height === design.h ? raw : fit(raw, design.w, design.h);
          } catch { /* empty layer */ }
        }
        pix.set(layer.uid, data);
        dirty.add(layer.uid);
      } else if (layer.type === 'image' && layer.src) {
        try { imageCache.set(layer.uid, await loadImage(layer.src)); } catch { /* missing */ }
      }
    }
    doc = { design, active: design.layers[design.layers.length - 1].uid };
    marquee = null;
    undoStack = [];
    redoStack = [];
    const rows = guessRows(design);
    if (rows) $('previewRows').value = String(rows);
    renderList();
    renderLayers();
    renderProps();
    fitZoom();
    requestPreview();
  }

  function fit(raw, w, hh) {
    const out = new ImageData(w, hh);
    for (let y = 0; y < Math.min(hh, raw.height); y++) {
      for (let x = 0; x < Math.min(w, raw.width); x++) {
        const i = (y * raw.width + x) * 4;
        const j = (y * w + x) * 4;
        out.data.set(raw.data.subarray(i, i + 4), j);
      }
    }
    return out;
  }

  /** Writes the layers back into the project and refreshes the editor (debounced for sliders and strokes). */
  function scheduleSave(delay = 120) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, delay);
  }

  function save() {
    clearTimeout(saveTimer);
    if (!doc) return;
    const d = doc.design;
    for (const layer of d.layers) {
      if (layer.type !== 'pixels') continue;
      const c = canvasOfPixels(layer);
      if (c && (layer._saved !== layer._version || !layer.data)) {
        layer.data = c.toDataURL('image/png');
        layer._saved = layer._version;
      }
    }
    d.dataUrl = flatten().toDataURL('image/png');
    TCA.assets.invalidate(d.id);
    app().designsChanged();
    const item = $('designList').querySelector('.design-item.selected');
    if (item) {
      const thumbBox = item.querySelector('.asset-thumb');
      thumbBox.innerHTML = '';
      thumbBox.append(h('img', { src: d.dataUrl, alt: '' }));
      item.querySelector('.meta .muted').textContent = `${d.w} × ${d.h} px` + (TCA.tiling.isBig(d) ? ' · Export in Kacheln' : '');
    }
    requestPreview();
  }

  function touch(layer) {
    layer._version = (layer._version || 0) + 1;
    dirty.add(layer.uid);
  }

  // ---------- history ----------

  function snapshot() {
    const meta = JSON.stringify(layers(), (k, v) => (k === 'data' || k === '_saved' || k === '_version' ? undefined : v));
    const pixels = new Map();
    for (const [uid, data] of pix) pixels.set(uid, new ImageData(new Uint8ClampedArray(data.data), data.width, data.height));
    return { meta, pixels, w: doc.design.w, h: doc.design.h, active: doc.active, bytes: [...pixels.values()].reduce((n, d) => n + d.data.length, 0) };
  }

  function pushHistory() {
    if (!doc) return;
    undoStack.push(snapshot());
    let total = undoStack.reduce((n, s) => n + s.bytes, 0);
    while (undoStack.length > 1 && (total > HISTORY_BYTES || undoStack.length > 100)) total -= undoStack.shift().bytes;
    redoStack = [];
    syncHistoryButtons();
  }

  function restore(snap) {
    const d = doc.design;
    d.w = snap.w;
    d.h = snap.h;
    const old = new Map(d.layers.map(l => [l.uid, l]));
    d.layers = JSON.parse(snap.meta).map(l => ({ ...l, data: old.get(l.uid)?.data || '', _version: (old.get(l.uid)?._version || 0) + 1 }));
    pix.clear();
    for (const [uid, data] of snap.pixels) {
      pix.set(uid, new ImageData(new Uint8ClampedArray(data.data), data.width, data.height));
      dirty.add(uid);
    }
    for (const layer of d.layers) if (layer.type === 'image' && !imageCache.has(layer.uid) && layer.src) loadImage(layer.src).then(img => { imageCache.set(layer.uid, img); requestRender(); });
    doc.active = d.layers.some(l => l.uid === snap.active) ? snap.active : d.layers[d.layers.length - 1]?.uid;
    marquee = null;
    renderLayers();
    renderProps();
    requestRender();
    save();
    syncHistoryButtons();
  }

  function undo() {
    if (!doc || !undoStack.length) return;
    redoStack.push(snapshot());
    restore(undoStack.pop());
  }

  function redo() {
    if (!doc || !redoStack.length) return;
    undoStack.push(snapshot());
    restore(redoStack.pop());
  }

  function syncHistoryButtons() {
    $('designUndo').disabled = !undoStack.length;
    $('designRedo').disabled = !redoStack.length;
  }

  /** Runs a structural change with an undo step and saves. */
  function change(fn, { layersPanel = true, props = true } = {}) {
    if (!doc) return;
    pushHistory();
    fn();
    if (layersPanel) renderLayers();
    if (props) renderProps();
    requestRender();
    scheduleSave();
  }

  // ---------- view ----------

  function requestRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      draw();
    });
  }

  function fitZoom() {
    if (!doc) return;
    const fitZ = Math.floor(Math.min((wrap.clientWidth - 48) / doc.design.w, (wrap.clientHeight - 48) / doc.design.h));
    setZoom(Math.max(1, Math.min(40, fitZ || 8)));
  }

  function setZoom(value, anchor) {
    const old = zoom;
    zoom = Math.max(1, Math.min(48, Math.round(value)));
    $('designZoomValue').textContent = zoom + '×';
    if (!doc) return;
    draw();
    if (anchor && old !== zoom) {
      wrap.scrollLeft += anchor.px * (zoom - old);
      wrap.scrollTop += anchor.py * (zoom - old);
    }
  }

  function draw() {
    const has = !!doc;
    $('designEmpty').style.display = has ? 'none' : 'flex';
    canvas.style.display = has ? 'block' : 'none';
    if (!has) return;
    const { w, h: hh } = doc.design;
    const dpr = window.devicePixelRatio || 1;
    const pad = 24;
    const cssW = w * zoom;
    const cssH = hh * zoom;
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';
    canvas.style.margin = `${Math.max(pad, (wrap.clientHeight - cssH) / 2)}px ${Math.max(pad, (wrap.clientWidth - cssW) / 2)}px`;
    const pw = Math.round(cssW * dpr);
    const ph = Math.round(cssH * dpr);
    if (canvas.width !== pw) canvas.width = pw;
    if (canvas.height !== ph) canvas.height = ph;
    const s = zoom * dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const checker = Math.max(4, Math.round(s * (zoom >= 8 ? 0.5 : 1)));
    for (let y = 0; y < canvas.height; y += checker) {
      for (let x = 0; x < canvas.width; x += checker) {
        ctx.fillStyle = ((x / checker + y / checker) & 1) ? '#2a2e37' : '#22252d';
        ctx.fillRect(x, y, checker, checker);
      }
    }
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(flatten(), 0, 0, canvas.width, canvas.height);

    if ($('designGrid').checked && zoom >= 6) {
      ctx.strokeStyle = '#ffffff12';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 0; x <= w; x++) { ctx.moveTo(Math.round(x * s) + 0.5, 0); ctx.lineTo(Math.round(x * s) + 0.5, canvas.height); }
      for (let y = 0; y <= hh; y++) { ctx.moveTo(0, Math.round(y * s) + 0.5); ctx.lineTo(canvas.width, Math.round(y * s) + 0.5); }
      ctx.stroke();
    }
    if ($('designGuides').checked) drawGuides(s);

    const layer = active();
    if (layer && layer.type !== 'pixels') outline(bounds(layer), s, '#4fb3ff', []);
    if (resizeMode(layer)) {
      const size = 7 * dpr;
      for (const q of Object.values(handlePoints(layer))) {
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#1b6fd1';
        ctx.lineWidth = dpr;
        ctx.fillRect(Math.round(q.x * s - size / 2), Math.round(q.y * s - size / 2), size, size);
        ctx.strokeRect(Math.round(q.x * s - size / 2) + 0.5, Math.round(q.y * s - size / 2) + 0.5, size - 1, size - 1);
      }
    }
    if (layer && layer.type === 'pixels' && (layer.x || layer.y)) outline(bounds(layer), s, '#4fb3ff88', [4, 3]);
    if (marquee && marquee.w && marquee.h) {
      const r = marquee.float ? { ...marquee, x: marquee.float.x, y: marquee.float.y } : marquee;
      outline(r, s, '#ffffff', [4, 4]);
      outline(r, s, '#000000', [0, 4, 4, 0]);
    }
    if (hoverPixel && !gesture && PAINT_TOOLS.has(tool) && tool !== 'fill' && tool !== 'gradient') {
      const size = brushSize();
      ctx.strokeStyle = '#4fb3ff';
      ctx.setLineDash([]);
      ctx.lineWidth = 1;
      ctx.strokeRect(Math.round(hoverPixel.x * s) + 0.5, Math.round(hoverPixel.y * s) + 0.5, Math.round(size * s) - 1, Math.round(size * s) - 1);
    }
  }

  function outline(r, s, color, dash) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.setLineDash(dash);
    ctx.strokeRect(Math.round(r.x * s) + 0.5, Math.round(r.y * s) + 0.5, Math.round(r.w * s) - 1, Math.round(r.h * s) - 1);
    ctx.restore();
  }

  /** Container outline and slot frames, scaled to the design width (176 px = 1×, 352 px = 2×). */
  function drawGuides(s) {
    const d = doc.design;
    const factor = d.w >= 160 ? d.w / 176 : 1;
    const rows = Number($('previewRows').value) || guessRows(d) || 3;
    ctx.save();
    ctx.strokeStyle = '#ffb347aa';
    ctx.lineWidth = 1;
    const frame = (x, y, w = 18, hh = 18) => ctx.strokeRect(Math.round(x * factor * s) + 0.5, Math.round(y * factor * s) + 0.5, Math.round(w * factor * s) - 1, Math.round(hh * factor * s) - 1);
    for (let i = 0; i < rows * 9; i++) frame(M.slotX(i), M.slotY(i));
    for (let i = 0; i < 27; i++) frame(7 + (i % 9) * 18, 30 + rows * 18 + Math.floor(i / 9) * 18);
    for (let i = 0; i < 9; i++) frame(7 + i * 18, 88 + rows * 18);
    ctx.strokeStyle = '#ff5fd2aa';
    ctx.setLineDash([6, 4]);
    frame(0, 0, 176, M.containerHeight(rows));
    ctx.restore();
  }

  function guessRows(design) {
    if (design.w < 160) return 0;
    const factor = design.w / 176;
    const rows = Math.round((design.h / factor - 114) / 18);
    return rows >= 1 && rows <= 6 ? rows : 0;
  }

  function startPan(ev) {
    ev.preventDefault();
    gesture = { type: 'pan', x: ev.clientX, y: ev.clientY, left: wrap.scrollLeft, top: wrap.scrollTop };
    wrap.classList.add('panning');
  }

  function onWheel(ev) {
    if (!doc) return;
    if (!ev.ctrlKey && ev.shiftKey) return;
    ev.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const px = (ev.clientX - rect.left) / zoom;
    const py = (ev.clientY - rect.top) / zoom;
    const factor = ev.deltaY < 0 ? 1.2 : 1 / 1.2;
    let next = zoom * factor;
    next = ev.deltaY < 0 ? Math.max(zoom + 1, next) : Math.min(zoom - 1, next);
    setZoom(next, { px, py });
  }

  // ---------- pixel helpers ----------

  function brushSize() {
    return Number($('brushSize').value) || 1;
  }

  function pixelOf(ev) {
    const rect = canvas.getBoundingClientRect();
    return { x: Math.floor((ev.clientX - rect.left) / zoom), y: Math.floor((ev.clientY - rect.top) / zoom) };
  }

  const inDoc = p => p.x >= 0 && p.y >= 0 && p.x < doc.design.w && p.y < doc.design.h;

  function exactPointOf(ev) {
    const rect = canvas.getBoundingClientRect();
    return { x: (ev.clientX - rect.left) / zoom, y: (ev.clientY - rect.top) / zoom };
  }

  /** How a layer can be resized with the handles: free (shapes with width and height) or by its scale (images, texts). */
  function resizeMode(layer) {
    if (!layer || layer.locked || tool !== 'move') return null;
    if (layer.type === 'shape' && 'w' in layer && 'h' in layer) return 'free';
    if (layer.type === 'image' || layer.type === 'text') return 'scale';
    return null;
  }

  function handlePoints(layer) {
    const b = bounds(layer);
    const points = { se: { x: b.x + b.w, y: b.y + b.h } };
    if (resizeMode(layer) === 'free') {
      points.e = { x: b.x + b.w, y: b.y + b.h / 2 };
      points.s = { x: b.x + b.w / 2, y: b.y + b.h };
    }
    return points;
  }

  function handleAt(q) {
    const layer = active();
    if (!resizeMode(layer)) return null;
    const reach = Math.max(0.6, 7 / zoom);
    const points = handlePoints(layer);
    return Object.keys(points).find(k => Math.abs(points[k].x - q.x) <= reach && Math.abs(points[k].y - q.y) <= reach) || null;
  }

  /** Applies a handle drag: shapes get new width/height in their pixel size, images a new scale, texts a new pixel size. */
  function resizeLayer(g, q, keepRatio) {
    const layer = g.layer;
    const b = g.bounds;
    let w = Math.max(1, Math.round(q.x - b.x));
    let hh = Math.max(1, Math.round(q.y - b.y));
    if (layer.type === 'shape') {
      const px = layer.px || 1;
      if (keepRatio && g.handle === 'se') hh = Math.round(w * b.h / b.w);
      if (g.handle !== 's') layer.w = Math.max(3, Math.round(w / px));
      if (g.handle !== 'e') layer.h = Math.max(3, Math.round(hh / px));
    } else if (layer.type === 'image') {
      const img = imageCache.get(layer.uid);
      if (!img) return;
      const height = Math.max(1, Math.max(hh, Math.round(w * img.height / img.width)));
      layer.scale = height / img.height;
    } else if (layer.type === 'text') {
      const c = textCanvas(layer);
      layer.px = Math.max(1, Math.round(Math.max(hh / c.height, w / c.width)));
    }
  }

  function getPixel(data, x, y) {
    if (x < 0 || y < 0 || x >= data.width || y >= data.height) return [0, 0, 0, 0];
    const i = (y * data.width + x) * 4;
    return [data.data[i], data.data[i + 1], data.data[i + 2], data.data[i + 3]];
  }

  /** Writes a pixel; `p.layer` offsets design coordinates into the layer, the marquee clips. */
  function setPixel(data, x, y, c, layer) {
    if (marquee && marquee.w && !marquee.float && (x < marquee.x || y < marquee.y || x >= marquee.x + marquee.w || y >= marquee.y + marquee.h)) return;
    const lx = x - (layer?.x || 0);
    const ly = y - (layer?.y || 0);
    if (lx < 0 || ly < 0 || lx >= data.width || ly >= data.height) return;
    const i = (ly * data.width + lx) * 4;
    data.data[i] = c[0];
    data.data[i + 1] = c[1];
    data.data[i + 2] = c[2];
    data.data[i + 3] = c[3];
  }

  function stamp(data, layer, x, y, c) {
    const size = brushSize();
    const mx = $('mirrorX').checked;
    const my = $('mirrorY').checked;
    const { w, h: hh } = doc.design;
    for (let dy = 0; dy < size; dy++) {
      for (let dx = 0; dx < size; dx++) {
        const px = x + dx;
        const py = y + dy;
        setPixel(data, px, py, c, layer);
        if (mx) setPixel(data, w - 1 - px, py, c, layer);
        if (my) setPixel(data, px, hh - 1 - py, c, layer);
        if (mx && my) setPixel(data, w - 1 - px, hh - 1 - py, c, layer);
      }
    }
  }

  function linePoints(a, b) {
    const points = [];
    let x0 = a.x;
    let y0 = a.y;
    const dx = Math.abs(b.x - x0);
    const dy = -Math.abs(b.y - y0);
    const sx = x0 < b.x ? 1 : -1;
    const sy = y0 < b.y ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      points.push({ x: x0, y: y0 });
      if (x0 === b.x && y0 === b.y) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
    return points;
  }

  function constrain(a, b, square) {
    if (!square) return b;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (tool === 'line') {
      const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
      const len = Math.max(Math.abs(dx), Math.abs(dy));
      return { x: a.x + Math.round(Math.cos(angle) * len), y: a.y + Math.round(Math.sin(angle) * len) };
    }
    const size = Math.max(Math.abs(dx), Math.abs(dy));
    return { x: a.x + Math.sign(dx || 1) * size, y: a.y + Math.sign(dy || 1) * size };
  }

  function paintShape(data, layer, a, b, c, kind) {
    if (kind === 'line') { for (const p of linePoints(a, b)) stamp(data, layer, p.x, p.y, c); return; }
    const x0 = Math.min(a.x, b.x);
    const x1 = Math.max(a.x, b.x);
    const y0 = Math.min(a.y, b.y);
    const y1 = Math.max(a.y, b.y);
    if (kind === 'rect' || kind === 'rectFill') {
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        if (kind === 'rectFill' || x === x0 || x === x1 || y === y0 || y === y1) setPixel(data, x, y, c, layer);
      }
      return;
    }
    if (kind === 'ellipse') {
      const cx = (x0 + x1) / 2;
      const cy = (y0 + y1) / 2;
      const rx = (x1 - x0) / 2 + 0.5;
      const ry = (y1 - y0) / 2 + 0.5;
      const inside = (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        if (!inside(x, y)) continue;
        if (!inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1)) stamp(data, layer, x, y, c);
      }
    }
  }

  function flood(data, layer, x, y, c, global) {
    const lx = x - (layer.x || 0);
    const ly = y - (layer.y || 0);
    const target = getPixel(data, lx, ly);
    if (target.every((v, i) => v === c[i])) return;
    const same = (px, py) => getPixel(data, px, py).every((v, i) => v === target[i]);
    if (global) {
      for (let py = 0; py < data.height; py++) for (let px = 0; px < data.width; px++) if (same(px, py)) setPixel(data, px + (layer.x || 0), py + (layer.y || 0), c, layer);
      return;
    }
    const seen = new Uint8Array(data.width * data.height);
    const stack = [[lx, ly]];
    while (stack.length) {
      const [px, py] = stack.pop();
      if (px < 0 || py < 0 || px >= data.width || py >= data.height) continue;
      const k = py * data.width + px;
      if (seen[k] || !same(px, py)) continue;
      seen[k] = 1;
      setPixel(data, px + (layer.x || 0), py + (layer.y || 0), c, layer);
      stack.push([px + 1, py], [px - 1, py], [px, py + 1], [px, py - 1]);
    }
  }

  const BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];

  function paintGradient(data, layer, a, b) {
    const area = marquee && marquee.w ? marquee : { x: 0, y: 0, w: doc.design.w, h: doc.design.h };
    const steps = Number($('gradientSteps').value) || 0;
    const dither = $('gradientDither').checked;
    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const len2 = vx * vx + vy * vy || 1;
    for (let y = area.y; y < area.y + area.h; y++) {
      for (let x = area.x; x < area.x + area.w; x++) {
        let t = Math.max(0, Math.min(1, ((x - a.x) * vx + (y - a.y) * vy) / len2));
        if (steps > 1) {
          if (dither) {
            const scaled = t * (steps - 1);
            const lower = Math.floor(scaled);
            t = (lower + (scaled - lower > (BAYER[y & 3][x & 3] + 0.5) / 16 ? 1 : 0)) / (steps - 1);
          } else t = Math.min(steps - 1, Math.floor(t * steps)) / (steps - 1);
        }
        setPixel(data, x, y, primary.map((v, i) => Math.round(v + (secondary[i] - v) * t)), layer);
      }
    }
  }

  // ---------- pointer ----------

  /** The pixel layer paint tools work on; creates one above the active layer when needed. */
  function paintTarget() {
    let layer = active();
    if (layer && layer.type === 'pixels' && !layer.locked) return layer;
    if (layer && layer.locked) { app().toast('Die Ebene ist gesperrt.'); return null; }
    layer = newPixelLayer();
    const index = active() ? layers().indexOf(active()) + 1 : layers().length;
    layers().splice(index, 0, layer);
    pix.set(layer.uid, new ImageData(doc.design.w, doc.design.h));
    doc.active = layer.uid;
    renderLayers();
    renderProps();
    app().toast('Bausteine, Bilder und Texte malt man nicht direkt an: neue Malebene darüber angelegt.');
    return layer;
  }

  /** Topmost visible, unlocked layer with a visible pixel at p. */
  function layerAt(p) {
    const list = layers();
    for (let i = list.length - 1; i >= 0; i--) {
      const layer = list[i];
      if (!layer.visible || layer.locked) continue;
      const b = bounds(layer);
      if (p.x < b.x || p.y < b.y || p.x >= b.x + b.w || p.y >= b.y + b.h) continue;
      if (layer.type === 'pixels') {
        if (getPixel(pix.get(layer.uid), p.x - b.x, p.y - b.y)[3] > 0) return layer;
        continue;
      }
      return layer;
    }
    return null;
  }

  function onDown(ev) {
    if (!doc) return;
    wrap.focus({ preventScroll: true });
    if (ev.button === 1 || spaceDown || tool === 'hand') { startPan(ev); return; }
    ev.preventDefault();
    canvas.setPointerCapture(ev.pointerId);
    const p = pixelOf(ev);
    const right = ev.button === 2;
    const color = tool === 'eraser' ? [0, 0, 0, 0] : right ? secondary : primary;

    if (tool === 'picker') {
      if (!inDoc(p)) return;
      const c = getPixel(flatten().getContext('2d').getImageData(p.x, p.y, 1, 1), 0, 0);
      if (right) secondary = c;
      else primary = c;
      syncColors();
      return;
    }
    if (tool === 'text') {
      addTextLayer(p.x, p.y);
      setTool('move');
      return;
    }
    if (tool === 'move') {
      const handle = handleAt(exactPointOf(ev));
      if (handle) {
        const layer = active();
        gesture = { type: 'resize', handle, layer, bounds: bounds(layer), pushed: false };
        return;
      }
      const hit = layerAt(p);
      if (hit && hit.uid !== doc.active) { doc.active = hit.uid; renderLayers(); renderProps(); }
      const layer = active();
      if (!layer || layer.locked) return;
      gesture = { type: 'move', start: p, orig: { x: layer.x || 0, y: layer.y || 0 }, layer, pushed: false };
      return;
    }
    if (tool === 'select') {
      const layer = active();
      if (marquee && marquee.w && inside(marquee, p) && layer && layer.type === 'pixels' && !layer.locked) {
        pushHistory();
        liftSelection(layer);
        gesture = { type: 'float', start: p, orig: { x: marquee.float.x, y: marquee.float.y } };
        return;
      }
      marquee = null;
      gesture = { type: 'marquee', start: p };
      requestRender();
      return;
    }
    const layer = paintTarget();
    if (!layer) return;
    const data = pix.get(layer.uid);
    pushHistory();
    if (tool === 'fill') {
      if (inDoc(p)) flood(data, layer, p.x, p.y, color, $('fillMode').value === 'global');
      touch(layer);
      remember(color);
      requestRender();
      scheduleSave();
      return;
    }
    if (tool === 'gradient' || tool === 'line' || tool === 'rect' || tool === 'rectFill' || tool === 'ellipse') {
      gesture = { type: 'shape', start: p, base: new ImageData(new Uint8ClampedArray(data.data), data.width, data.height), color, layer };
      return;
    }
    if (ev.shiftKey && lastPaint && lastPaint.layer === layer.uid) {
      for (const q of linePoints(lastPaint, p)) stamp(data, layer, q.x, q.y, color);
    } else stamp(data, layer, p.x, p.y, color);
    gesture = { type: 'paint', last: p, color, layer };
    touch(layer);
    remember(color);
    requestRender();
  }

  const inside = (r, p) => p.x >= r.x && p.y >= r.y && p.x < r.x + r.w && p.y < r.y + r.h;

  function onMove(ev) {
    if (!doc) return;
    if (gesture && gesture.type === 'pan') {
      wrap.scrollLeft = gesture.left - (ev.clientX - gesture.x);
      wrap.scrollTop = gesture.top - (ev.clientY - gesture.y);
      return;
    }
    const p = pixelOf(ev);
    const changedHover = !hoverPixel || hoverPixel.x !== p.x || hoverPixel.y !== p.y;
    hoverPixel = ev.target === canvas || gesture ? p : null;
    if (changedHover) status();
    if (!gesture) {
      if (tool === 'move') { const handle = handleAt(exactPointOf(ev)); canvas.style.cursor = handle === 'e' ? 'ew-resize' : handle === 's' ? 'ns-resize' : handle ? 'nwse-resize' : 'move'; }
      if (changedHover) requestRender();
      return;
    }
    if (gesture.type === 'resize') {
      if (!gesture.pushed) { pushHistory(); gesture.pushed = true; }
      resizeLayer(gesture, exactPointOf(ev), ev.shiftKey);
      requestRender();
      return;
    }
    if (gesture.type === 'move') {
      let dx = p.x - gesture.start.x;
      let dy = p.y - gesture.start.y;
      if (ev.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      if (!gesture.pushed && (dx || dy)) { pushHistory(); gesture.pushed = true; }
      gesture.layer.x = gesture.orig.x + dx;
      gesture.layer.y = gesture.orig.y + dy;
      requestRender();
      return;
    }
    if (gesture.type === 'marquee') {
      const a = gesture.start;
      const b = { x: Math.max(0, Math.min(doc.design.w - 1, p.x)), y: Math.max(0, Math.min(doc.design.h - 1, p.y)) };
      marquee = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x) + 1, h: Math.abs(b.y - a.y) + 1 };
      requestRender();
      return;
    }
    if (gesture.type === 'float') {
      marquee.float.x = gesture.orig.x + p.x - gesture.start.x;
      marquee.float.y = gesture.orig.y + p.y - gesture.start.y;
      renderFloat();
      requestRender();
      return;
    }
    if (gesture.type === 'shape') {
      const { layer, base } = gesture;
      const data = new ImageData(new Uint8ClampedArray(base.data), base.width, base.height);
      const end = constrain(gesture.start, p, ev.shiftKey);
      if (tool === 'gradient') paintGradient(data, layer, gesture.start, p);
      else paintShape(data, layer, gesture.start, end, gesture.color, tool);
      pix.set(layer.uid, data);
      touch(layer);
      requestRender();
      return;
    }
    if (gesture.type === 'paint' && (gesture.last.x !== p.x || gesture.last.y !== p.y)) {
      const data = pix.get(gesture.layer.uid);
      for (const q of linePoints(gesture.last, p)) stamp(data, gesture.layer, q.x, q.y, gesture.color);
      gesture.last = p;
      touch(gesture.layer);
      requestRender();
    }
  }

  function onUp() {
    if (!gesture) return;
    const g = gesture;
    gesture = null;
    wrap.classList.remove('panning');
    if (g.type === 'pan') return;
    if (g.type === 'marquee') {
      if (marquee && marquee.w * marquee.h <= 1) marquee = null;
      requestRender();
      status();
      return;
    }
    if (g.type === 'float') { status(); return; }
    if (g.type === 'paint') lastPaint = { ...g.last, layer: g.layer.uid };
    if (g.type === 'shape') remember(g.color);
    if (g.type === 'move' || g.type === 'resize') { if (!g.pushed) return; renderProps(); renderLayers(); }
    requestRender();
    scheduleSave();
  }

  // ---------- selection ----------

  /** Cuts the marquee pixels out of the layer into a floating piece that moves with the mouse. */
  function liftSelection(layer) {
    if (marquee.float) return;
    const data = pix.get(layer.uid);
    const piece = new ImageData(marquee.w, marquee.h);
    const base = new ImageData(new Uint8ClampedArray(data.data), data.width, data.height);
    for (let y = 0; y < marquee.h; y++) {
      for (let x = 0; x < marquee.w; x++) {
        const lx = marquee.x + x - (layer.x || 0);
        const ly = marquee.y + y - (layer.y || 0);
        const c = getPixel(data, lx, ly);
        const i = (y * marquee.w + x) * 4;
        piece.data[i] = c[0]; piece.data[i + 1] = c[1]; piece.data[i + 2] = c[2]; piece.data[i + 3] = c[3];
        if (lx >= 0 && ly >= 0 && lx < data.width && ly < data.height) base.data.fill(0, (ly * data.width + lx) * 4, (ly * data.width + lx) * 4 + 4);
      }
    }
    marquee.float = { x: marquee.x, y: marquee.y, piece, base, layer };
  }

  function renderFloat() {
    const f = marquee.float;
    const data = new ImageData(new Uint8ClampedArray(f.base.data), f.base.width, f.base.height);
    for (let y = 0; y < f.piece.height; y++) {
      for (let x = 0; x < f.piece.width; x++) {
        const c = getPixel(f.piece, x, y);
        if (!c[3]) continue;
        const lx = f.x + x - (f.layer.x || 0);
        const ly = f.y + y - (f.layer.y || 0);
        if (lx < 0 || ly < 0 || lx >= data.width || ly >= data.height) continue;
        data.data.set(c, (ly * data.width + lx) * 4);
      }
    }
    pix.set(f.layer.uid, data);
    touch(f.layer);
  }

  /** Ends a floating move: the selection stays at the new place. */
  function dropFloat() {
    if (!marquee || !marquee.float) return;
    marquee.x = marquee.float.x;
    marquee.y = marquee.float.y;
    delete marquee.float;
    scheduleSave();
  }

  function copySelection(cut) {
    const layer = active();
    if (!layer || layer.type !== 'pixels') { app().toast('Kopieren geht auf Malebenen; andere Ebenen erst „In Pixel umwandeln“.'); return; }
    dropFloat();
    const area = marquee && marquee.w ? marquee : { x: 0, y: 0, w: doc.design.w, h: doc.design.h };
    const data = pix.get(layer.uid);
    const piece = new ImageData(area.w, area.h);
    for (let y = 0; y < area.h; y++) for (let x = 0; x < area.w; x++) {
      piece.data.set(getPixel(data, area.x + x - (layer.x || 0), area.y + y - (layer.y || 0)), (y * area.w + x) * 4);
    }
    clipboard = { piece, x: area.x, y: area.y };
    if (cut) clearSelection();
    app().toast(cut ? 'Ausgeschnitten.' : 'Kopiert. Strg+V fügt als neue Ebene ein.');
  }

  function paste() {
    if (!clipboard || !doc) return;
    pushHistory();
    const layer = newPixelLayer('Eingefügt');
    const data = new ImageData(doc.design.w, doc.design.h);
    for (let y = 0; y < clipboard.piece.height; y++) for (let x = 0; x < clipboard.piece.width; x++) {
      const tx = clipboard.x + x;
      const ty = clipboard.y + y;
      if (tx < 0 || ty < 0 || tx >= data.width || ty >= data.height) continue;
      data.data.set(getPixel(clipboard.piece, x, y), (ty * data.width + tx) * 4);
    }
    const index = active() ? layers().indexOf(active()) + 1 : layers().length;
    layers().splice(index, 0, layer);
    pix.set(layer.uid, data);
    touch(layer);
    doc.active = layer.uid;
    marquee = null;
    setTool('move');
    renderLayers();
    renderProps();
    requestRender();
    scheduleSave();
  }

  function clearSelection() {
    const layer = active();
    if (!layer || layer.type !== 'pixels' || !marquee || !marquee.w) return;
    dropFloat();
    pushHistory();
    const data = pix.get(layer.uid);
    for (let y = marquee.y; y < marquee.y + marquee.h; y++) for (let x = marquee.x; x < marquee.x + marquee.w; x++) setPixel(data, x, y, [0, 0, 0, 0], layer);
    touch(layer);
    requestRender();
    scheduleSave();
  }

  // ---------- keyboard ----------

  function onKey(ev) {
    if (!$('tab-designer').classList.contains('active')) return;
    if (document.querySelector('dialog[open]')) return;
    const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
    if (typing) return;
    const key = ev.key.toLowerCase();
    const mod = ev.ctrlKey || ev.metaKey;
    if (ev.code === 'Space') { if (!spaceDown) { spaceDown = true; updateCursor(); } ev.preventDefault(); return; }
    if (mod && key === 'z') { ev.preventDefault(); ev.shiftKey ? redo() : undo(); return; }
    if (mod && key === 'y') { ev.preventDefault(); redo(); return; }
    if (!doc) return;
    if (mod && key === 'a') { ev.preventDefault(); dropFloat(); marquee = { x: 0, y: 0, w: doc.design.w, h: doc.design.h }; setTool('select'); requestRender(); return; }
    if (mod && key === 'd') { ev.preventDefault(); dropFloat(); marquee = null; requestRender(); return; }
    if (mod && key === 'c') { ev.preventDefault(); copySelection(false); return; }
    if (mod && key === 'x') { ev.preventDefault(); copySelection(true); return; }
    if (mod && key === 'v') { ev.preventDefault(); paste(); return; }
    if (mod && key === 'j') { ev.preventDefault(); duplicateLayer(); return; }
    if (mod && key === 'e') { ev.preventDefault(); mergeDown(); return; }
    if (mod) return;
    if (key === 'escape') { dropFloat(); marquee = null; requestRender(); return; }
    if (key === 'delete' || key === 'backspace') { ev.preventDefault(); clearSelection(); return; }
    if (key === 'x') { swapColors(); return; }
    if (key === '[') { stepBrush(-1); return; }
    if (key === ']') { stepBrush(1); return; }
    if (key === '+' || key === '=') { setZoom(zoom + Math.max(1, Math.round(zoom * 0.25))); return; }
    if (key === '-') { setZoom(zoom - Math.max(1, Math.round(zoom * 0.2))); return; }
    if (key === '0') { fitZoom(); return; }
    const arrows = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] };
    if (arrows[key]) {
      const layer = active();
      if (!layer || layer.locked) return;
      ev.preventDefault();
      const step = ev.shiftKey ? 10 : 1;
      change(() => { layer.x = (layer.x || 0) + arrows[key][0] * step; layer.y = (layer.y || 0) + arrows[key][1] * step; }, { layersPanel: false });
      return;
    }
    const match = TOOLS.find(t => t.key === key);
    if (match) setTool(match.id);
  }

  function stepBrush(delta) {
    const select = $('brushSize');
    const index = Math.max(0, Math.min(select.options.length - 1, select.selectedIndex + delta));
    select.selectedIndex = index;
    requestRender();
  }

  function setTool(name) {
    if (tool === 'select' && name !== 'select') dropFloat();
    tool = name;
    const info = TOOLS.find(t => t.id === name);
    for (const button of $('toolButtons').querySelectorAll('button')) button.classList.toggle('active', button.dataset.tool === name);
    $('toolName').textContent = info ? info.label : '';
    const group = { pencil: 'brush', eraser: 'brush', line: 'brush', ellipse: 'brush', fill: 'fill', gradient: 'gradient' }[name] || '';
    for (const label of $('toolOptions').querySelectorAll('[data-for]')) label.style.display = label.dataset.for === group ? '' : 'none';
    updateCursor();
    status();
  }

  function updateCursor() {
    canvas.style.cursor = spaceDown || tool === 'hand' ? 'grab' : tool === 'move' ? 'move' : tool === 'text' ? 'text' : 'crosshair';
  }

  function status() {
    const bar = $('designStatus');
    if (!doc) { bar.textContent = ''; return; }
    const info = TOOLS.find(t => t.id === tool);
    const p = hoverPixel;
    const parts = [`<span>${doc.design.id}</span>`, `<span>${doc.design.w} × ${doc.design.h} px</span>`];
    if (p && inDoc(p)) {
      const layer = active();
      const c = layer && layer.type === 'pixels' ? getPixel(pix.get(layer.uid), p.x - (layer.x || 0), p.y - (layer.y || 0)) : null;
      parts.push(`<span>x ${p.x}  y ${p.y}</span>`);
      if (c) parts.push(`<span>${hexA(c)}</span>`);
    }
    if (marquee && marquee.w) parts.push(`<span>Auswahl ${marquee.w} × ${marquee.h}</span>`);
    if (info) parts.push(`<span>${info.label}: ${info.hint}</span>`);
    parts.push('<span>Mausrad zoomt · Leertaste/Mitte verschiebt · X tauscht Farben</span>');
    bar.innerHTML = parts.join('');
  }

  // ---------- layer list and properties ----------

  function renderLayers() {
    const root = $('layerList');
    root.innerHTML = '';
    if (!doc) {
      root.append(h('div', { class: 'muted small', style: 'padding: 6px 10px', text: 'Kein Design geöffnet.' }));
      return;
    }
    const list = layers();
    for (let i = list.length - 1; i >= 0; i--) {
      const layer = list[i];
      const typeLabel = { pixels: 'Malebene', image: 'Bild', shape: S.DEFS[layer.shape]?.label || 'Baustein', text: 'Text' }[layer.type];
      const thumb = h('canvas', { class: 'layer-thumb', width: 28, height: 28 });
      drawThumb(thumb, layer);
      const row = h('div', {
        class: 'layer-row' + (layer.uid === doc.active ? ' selected' : '') + (layer.visible ? '' : ' hidden-layer'),
        draggable: true,
        onclick: () => { doc.active = layer.uid; renderLayers(); renderProps(); requestRender(); },
        ondragstart: e => { e.dataTransfer.setData('text/x-layer', layer.uid); e.dataTransfer.effectAllowed = 'move'; },
        ondragover: e => { if (e.dataTransfer.types.includes('text/x-layer')) { e.preventDefault(); row.classList.add('drop'); } },
        ondragleave: () => row.classList.remove('drop'),
        ondrop: e => {
          e.preventDefault();
          row.classList.remove('drop');
          const uid = e.dataTransfer.getData('text/x-layer');
          if (!uid || uid === layer.uid) return;
          change(() => {
            const moving = list.find(l => l.uid === uid);
            list.splice(list.indexOf(moving), 1);
            list.splice(list.indexOf(layer) + 1, 0, moving);
          });
        }
      },
      h('button', {
        class: 'tool' + (layer.visible ? '' : ' off'), title: 'Sichtbar', text: '👁',
        onclick: e => { e.stopPropagation(); change(() => { layer.visible = !layer.visible; }, { props: false }); }
      }),
      thumb,
      h('div', { class: 'layer-meta' },
        h('div', { class: 'layer-name', text: layer.name }),
        h('div', { class: 'muted small', text: typeLabel + (layer.opacity < 100 ? ` · ${layer.opacity} %` : '') })),
      h('button', {
        class: 'tool' + (layer.locked ? '' : ' off'), title: 'Sperren (nicht verschieben oder bemalen)', text: '🔒',
        onclick: e => { e.stopPropagation(); change(() => { layer.locked = !layer.locked; }, { props: false }); }
      }));
      root.append(row);
    }
    const layer = active();
    const index = layer ? list.indexOf(layer) : -1;
    $('layerUp').disabled = !layer || index === list.length - 1;
    $('layerDown').disabled = !layer || index <= 0;
    $('layerMerge').disabled = !layer || index <= 0;
    $('layerDuplicate').disabled = !layer;
    $('layerDelete').disabled = !layer || list.length < 2;
  }

  function drawThumb(c, layer) {
    const tctx = c.getContext('2d');
    tctx.imageSmoothingEnabled = false;
    const temp = document.createElement('canvas');
    temp.width = doc.design.w;
    temp.height = doc.design.h;
    const t2 = temp.getContext('2d');
    t2.imageSmoothingEnabled = false;
    drawLayer(t2, { ...layer, opacity: 100 });
    const scale = Math.min(28 / temp.width, 28 / temp.height);
    const w = Math.max(1, temp.width * scale);
    const hh = Math.max(1, temp.height * scale);
    tctx.drawImage(temp, (28 - w) / 2, (28 - hh) / 2, w, hh);
  }

  function field(label, control, hint) {
    const nodes = [h('div', { class: 'row' }, h('label', { text: label }), control)];
    if (hint) nodes.push(h('div', { class: 'hint', text: hint }));
    return nodes;
  }

  function num(value, onCommit, props = {}) {
    return h('input', {
      type: 'number', value: String(value ?? 0), min: props.min, max: props.max, step: 1,
      onchange: e => {
        let v = parseInt(e.target.value, 10);
        if (Number.isNaN(v)) { e.target.value = String(value ?? 0); return; }
        if (props.min != null) v = Math.max(props.min, v);
        if (props.max != null) v = Math.min(props.max, v);
        onCommit(v);
      }
    });
  }

  function colorField(value, onCommit) {
    const c = S.rgba(value);
    const picker = h('input', { type: 'color', value: hex(c).toLowerCase(), oninput: e => onCommit(hex(S.rgba(e.target.value)) + (c[3] < 255 ? c[3].toString(16).padStart(2, '0').toUpperCase() : ''), true) });
    const text = h('input', {
      type: 'text', value: hexA(c), maxlength: 9, spellcheck: 'false',
      onchange: e => {
        const v = e.target.value.trim().replace(/^#?/, '#').toUpperCase();
        if (/^#[0-9A-F]{6}([0-9A-F]{2})?$/.test(v)) onCommit(v);
        else e.target.value = hexA(c);
      }
    });
    const take = h('button', { class: 'icon', text: '●', title: 'Hauptfarbe übernehmen', style: `color:${css(primary)}`, onclick: () => onCommit(hexA(primary)) });
    return h('div', { class: 'inline' }, picker, text, take);
  }

  /** Changes a layer value; live updates (colour picker dragging) only take one undo step. */
  function setValue(layer, key, value, live = false) {
    if (live) {
      if (!doc.liveKey || doc.liveKey !== layer.uid + key) { pushHistory(); doc.liveKey = layer.uid + key; }
      layer[key] = value;
      requestRender();
      scheduleSave(250);
      renderLayersSoon();
      return;
    }
    doc.liveKey = null;
    change(() => { layer[key] = value; }, { props: true });
  }

  let layersSoon = null;
  function renderLayersSoon() {
    clearTimeout(layersSoon);
    layersSoon = setTimeout(renderLayers, 200);
  }

  function renderProps() {
    const root = $('layerProps');
    root.innerHTML = '';
    renderDesignProps();
    const layer = doc ? active() : null;
    if (!layer) {
      root.append(h('p', { class: 'muted small', text: doc ? 'Keine Ebene ausgewählt.' : 'Kein Design geöffnet.' }));
      return;
    }
    const nodes = [
      ...field('Name', h('input', { type: 'text', value: layer.name, onchange: e => setValue(layer, 'name', e.target.value.trim() || layer.name) })),
      ...field('Deckkraft', h('div', { class: 'inline' },
        h('input', { type: 'range', min: 0, max: 100, value: String(layer.opacity ?? 100), oninput: e => setValue(layer, 'opacity', Number(e.target.value), true) }),
        h('span', { class: 'muted small', text: `${layer.opacity ?? 100} %` }))),
      ...field('Position', h('div', { class: 'inline' },
        h('span', { class: 'muted small', text: 'x' }), num(layer.x || 0, v => setValue(layer, 'x', v)),
        h('span', { class: 'muted small', text: 'y' }), num(layer.y || 0, v => setValue(layer, 'y', v))))
    ];
    if (layer.type === 'pixels') {
      nodes.push(h('div', { class: 'button-row' },
        h('button', { text: '⇋ Spiegeln', onclick: () => flipLayer(layer, true) }),
        h('button', { text: '⇵ Spiegeln', onclick: () => flipLayer(layer, false) }),
        h('button', { text: 'Mit Hauptfarbe füllen', onclick: () => fillLayer(layer, primary) }),
        h('button', { text: 'Leeren', onclick: () => fillLayer(layer, [0, 0, 0, 0]) })));
    }
    if (layer.type === 'image') {
      nodes.push(
        ...field('Quelle', h('input', { type: 'text', value: layer.asset || '', readonly: 'readonly' })),
        ...field('Skalierung', choiceOf(String(layer.scale), [...([0.25, 0.5, 1, 2, 3, 4].includes(layer.scale) ? [] : [[String(layer.scale), `${Math.round(layer.scale * 100)} %`]]), ['0.25', '¼'], ['0.5', '½'], ['1', '1×'], ['2', '2×'], ['3', '3×'], ['4', '4×']], v => setValue(layer, 'scale', Number(v))), 'Oder im Verschieben-Werkzeug am Griff unten rechts ziehen.'),
        h('div', { class: 'button-row' }, h('button', { text: 'In Pixel umwandeln', onclick: () => rasterize(layer) })));
    }
    if (layer.type === 'text') {
      nodes.push(
        ...field('Text', h('input', { type: 'text', value: layer.text, id: 'textLayerInput', oninput: e => setValue(layer, 'text', e.target.value, true) })),
        ...field('Farbe', colorField(layer.color, (v, live) => setValue(layer, 'color', v, live))),
        ...field('Schatten', h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!layer.shadow, onchange: e => setValue(layer, 'shadow', e.target.checked) }), 'wie im Spiel')),
        ...field('Pixelgröße', choiceOf(String(layer.px || 1), [['1', '1×'], ['2', '2×'], ['3', '3×'], ['4', '4×']], v => setValue(layer, 'px', Number(v)))),
        h('p', { class: 'muted small', text: TCA.assets.has(TCA.font.VANILLA) ? 'Minecraft-Schrift aus dem geladenen Pack.' : 'Lade die Client-JAR als Pack, dann wird die echte Minecraft-Schrift verwendet.' }),
        h('div', { class: 'button-row' }, h('button', { text: 'In Pixel umwandeln', onclick: () => rasterize(layer) })));
    }
    if (layer.type === 'shape') {
      const def = S.DEFS[layer.shape];
      nodes.push(h('div', { class: 'sub-title', text: def.label }), h('p', { class: 'muted small', text: def.hint }));
      nodes.push(...field('Stil', choiceOf(layer.style || '', [['', '— eigene Farben —'], ...S.styleOptions], v => { if (v) change(() => S.applyStyle(layer, v)); })));
      for (const f of def.fields) {
        let control;
        if (f.type === 'number') control = num(layer[f.key], v => setValue(layer, f.key, v), f);
        else if (f.type === 'color') control = colorField(layer[f.key], (v, live) => { layer.style = ''; setValue(layer, f.key, v, live); });
        else if (f.type === 'check') control = h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!layer[f.key], onchange: e => setValue(layer, f.key, e.target.checked) }), f.text || '');
        else if (f.type === 'select') control = choiceOf(layer[f.key], f.options, v => setValue(layer, f.key, v));
        nodes.push(...field(f.label, control));
      }
      const size = S.size(layer);
      nodes.push(...field('Pixelgröße', choiceOf(String(layer.px || 1), [['1', '1× (normal)'], ['2', '2× (doppelte Auflösung)'], ['3', '3×'], ['4', '4×']], v => setValue(layer, 'px', Number(v))), `Ergibt ${size.w} × ${size.h} px.`));
      nodes.push(h('div', { class: 'button-row' },
        h('button', { text: 'Design auf diese Größe', title: 'Leinwand an den Baustein anpassen', onclick: () => resizeDesign(size.w + (layer.x || 0), size.h + (layer.y || 0), 'tl') }),
        h('button', { text: 'In Pixel umwandeln', onclick: () => rasterize(layer) })));
    }
    root.append(...nodes);
  }

  function choiceOf(value, options, onCommit) {
    const node = h('select', { onchange: e => onCommit(e.target.value) }, options.map(([v, label]) => h('option', { value: v, text: label })));
    node.value = value ?? '';
    return node;
  }

  function renderDesignProps() {
    const root = $('designProps');
    root.innerHTML = '';
    if (!doc) return;
    const d = doc.design;
    const plan = TCA.tiling.isBig(d) ? TCA.tiling.plan(d.id) : null;
    const wInput = h('input', { type: 'number', value: String(d.w), min: 1, max: MAX_SIZE });
    const hInput = h('input', { type: 'number', value: String(d.h), min: 1, max: MAX_SIZE });
    const anchor = choiceOf('tl', [['tl', 'oben links'], ['c', 'Mitte'], ['bl', 'unten links']], () => {});
    root.append(
      ...field('Asset-ID', h('input', { type: 'text', value: d.id, spellcheck: 'false', onchange: e => rename(e.target.value.trim()) })),
      h('div', { class: 'hint', text: `Datei: assets/${d.id.split(':')[0]}/textures/${d.id.split(':')[1] || ''}.png` }),
      ...field('Größe', h('div', { class: 'inline' }, wInput, '×', hInput)),
      ...field('Anker', anchor),
      h('div', { class: 'button-row' },
        h('button', { text: 'Größe ändern', onclick: () => resizeDesign(Number(wInput.value), Number(hInput.value), anchor.value) }),
        h('button', { text: '× 2', title: 'Alles verdoppeln (doppelte Auflösung)', onclick: () => scaleDesign(2) }),
        h('button', { text: '÷ 2', title: 'Alles halbieren', onclick: () => scaleDesign(0.5) })),
      ...(TCA.tiling.isBig(d)
        ? [h('p', { class: 'small note', text: plan && !plan.error ? `Größer als 256 px: bleibt hier ganz; der Export teilt es in ${plan.columns} × ${plan.rows} Kacheln à ${plan.tileW} × ${plan.tileH} px (${d.id}_0_0 …).` : (plan?.error || '') })]
        : []),
      ...blueprintProps(d)
    );
  }

  /** Blueprint info: slot size, variants and a button to rebuild them after the base was changed. */
  function blueprintProps(d) {
    if (d.blueprintOf) {
      return [
        h('div', { class: 'section-title', text: 'Button-Variante' }),
        h('p', { class: 'small muted', text: `Variante „${d.variant}“ von ${d.blueprintOf}. Änderungen hier gehen verloren, wenn die Basis ihre Varianten neu erzeugt.` }),
        h('div', { class: 'button-row' }, h('button', { text: 'Basis öffnen', onclick: () => { save(); open(d.blueprintOf); } }))
      ];
    }
    const bp = d.blueprint;
    if (!bp || bp.kind !== 'button') return [];
    const regenerate = async names => {
      save();
      await buildVariants(d, names);
      app().designsChanged(true);
      renderList();
      renderDesignProps();
      app().toast(`Varianten ${names.map(n => bp.variants[n]).join(', ')} neu erzeugt.`);
    };
    const existing = Object.keys(bp.variants).filter(n => bp.variants[n] && designs().some(x => x.id === bp.variants[n]));
    const missing = ['selected', 'disabled'].filter(n => !existing.includes(n));
    return [
      h('div', { class: 'section-title', text: 'Button-Blueprint' }),
      h('p', { class: 'small muted', text: `Deckt ${bp.columns} × ${bp.rows} Slot${bp.columns * bp.rows > 1 ? 's' : ''} ab. ` + (existing.length ? `Varianten: ${existing.map(n => bp.variants[n]).join(', ')}.` : 'Noch keine Varianten.') }),
      h('div', { class: 'button-row' },
        existing.length ? h('button', { text: 'Varianten aktualisieren', title: 'Erzeugt die Varianten neu aus den Ebenen dieses Designs (gedrückt / grau)', onclick: () => regenerate(existing) }) : null,
        ...missing.map(n => h('button', { text: `+ ${n}`, onclick: () => regenerate([n]) })))
    ];
  }

  // ---------- layer actions ----------

  function addLayer(layer, data) {
    if (!doc) { app().toast('Lege zuerst ein Design an.'); return; }
    change(() => {
      const index = active() ? layers().indexOf(active()) + 1 : layers().length;
      layers().splice(index, 0, layer);
      if (layer.type === 'pixels') pix.set(layer.uid, data || new ImageData(doc.design.w, doc.design.h));
      doc.active = layer.uid;
    });
  }

  /** Pixel size new shapes and texts get: that of the existing shapes (2 in a double resolution GUI). */
  function defaultPx() {
    const shape = layers().find(l => l.type === 'shape');
    if (shape) return shape.px || 1;
    return doc.design.w >= 320 ? Math.round(doc.design.w / 176) : 1;
  }

  function addShape(kind) {
    if (!doc) return;
    const style = layers().find(l => l.type === 'shape')?.style || 'vanilla';
    const px = defaultPx();
    const shape = { ...S.create(kind, style, Math.round(doc.design.w / px), Math.round(doc.design.h / px)), px };
    if (kind === 'container' && doc.design.w >= 160) {
      shape.px = Math.max(1, Math.round(doc.design.w / 176));
      shape.rows = guessRows(doc.design) || 3;
    }
    const size = S.size(shape);
    const layer = {
      uid: M.uid(), type: 'shape', name: S.DEFS[kind].label.split(' (')[0], visible: true, opacity: 100, locked: false,
      x: Math.max(0, Math.floor((doc.design.w - size.w) / 2)), y: Math.max(0, Math.floor((doc.design.h - size.h) / 2)), ...shape
    };
    if (kind === 'container' || kind === 'gradient') { layer.x = 0; layer.y = 0; }
    addLayer(layer);
  }

  function openShapeMenu(anchor) {
    const menu = $('shapeMenu');
    menu.innerHTML = '';
    for (const [kind, def] of Object.entries(S.DEFS)) {
      menu.append(h('button', { onclick: () => { menu.hidden = true; addShape(kind); } },
        h('strong', { text: def.label }), h('span', { class: 'muted small', text: def.hint })));
    }
    const r = anchor.getBoundingClientRect();
    menu.style.top = r.bottom + 4 + 'px';
    menu.style.left = Math.max(8, r.right - 280) + 'px';
    menu.hidden = false;
  }

  async function addImageFromLibrary() {
    if (!doc) return;
    const pick = app().state.libraryPick;
    if (!pick) { app().toast('Wähle im Tab „Editor“ eine Textur in der Bibliothek aus, sie wird hier als Bildebene eingefügt.'); return; }
    const group = TCA.tiling.group(pick);
    const source = group ? await TCA.tiling.merge(group) : await TCA.assets.load(pick);
    if (!source) return;
    const c = document.createElement('canvas');
    c.width = source.naturalWidth || source.width;
    c.height = source.naturalHeight || source.height;
    c.getContext('2d').drawImage(source, 0, 0);
    const src = c.toDataURL('image/png');
    const img = await loadImage(src);
    const layer = { uid: M.uid(), type: 'image', name: M.baseName(group ? TCA.tiling.mergedId(group) : pick), visible: true, opacity: 100, locked: false, x: 0, y: 0, scale: 1, asset: group ? group.label : pick, src };
    imageCache.set(layer.uid, img);
    addLayer(layer);
    if (group) app().toast(`Gruppe ${group.label} als ein Bild eingefügt.`);
  }

  function addTextLayer(x, y) {
    if (!doc) return;
    addLayer({ uid: M.uid(), type: 'text', name: 'Text', visible: true, opacity: 100, locked: false, x, y, text: 'Text', color: hex(primary[3] ? primary : [64, 64, 64, 255]), shadow: false, px: defaultPx() });
    setTimeout(() => { const input = $('textLayerInput'); if (input) { input.focus(); input.select(); } }, 0);
  }

  function moveLayer(delta) {
    const layer = active();
    if (!layer) return;
    const list = layers();
    const index = list.indexOf(layer);
    const target = index + delta;
    if (target < 0 || target >= list.length) return;
    change(() => { list.splice(index, 1); list.splice(target, 0, layer); });
  }

  function duplicateLayer() {
    const layer = active();
    if (!layer) return;
    const copy = { ...JSON.parse(JSON.stringify(layer, (k, v) => (k === '_saved' || k === '_version' ? undefined : v))), uid: M.uid(), name: layer.name + ' Kopie' };
    if (layer.type === 'image' && imageCache.has(layer.uid)) imageCache.set(copy.uid, imageCache.get(layer.uid));
    const data = layer.type === 'pixels' ? new ImageData(new Uint8ClampedArray(pix.get(layer.uid).data), doc.design.w, doc.design.h) : null;
    addLayer(copy, data);
  }

  function deleteLayer() {
    const layer = active();
    if (!layer || layers().length < 2) return;
    change(() => {
      const list = layers();
      const index = list.indexOf(layer);
      list.splice(index, 1);
      pix.delete(layer.uid);
      doc.active = list[Math.max(0, index - 1)].uid;
    });
  }

  /** Renders a layer into a pixel layer of the design size (keeps name, visibility and opacity). */
  function rasterData(layer) {
    const c = document.createElement('canvas');
    c.width = doc.design.w;
    c.height = doc.design.h;
    const cctx = c.getContext('2d');
    cctx.imageSmoothingEnabled = false;
    drawLayer(cctx, { ...layer, opacity: 100 });
    return cctx.getImageData(0, 0, c.width, c.height);
  }

  function rasterize(layer) {
    change(() => {
      const data = rasterData(layer);
      const keep = { uid: layer.uid, name: layer.name, visible: layer.visible, opacity: layer.opacity, locked: false };
      for (const key of Object.keys(layer)) delete layer[key];
      Object.assign(layer, keep, { type: 'pixels', x: 0, y: 0, data: '' });
      pix.set(layer.uid, data);
      touch(layer);
      shapeCache.delete(layer.uid);
      imageCache.delete(layer.uid);
    });
  }

  function mergeDown() {
    const layer = active();
    const list = layers();
    const index = layer ? list.indexOf(layer) : -1;
    if (index <= 0) return;
    const below = list[index - 1];
    change(() => {
      const c = document.createElement('canvas');
      c.width = doc.design.w;
      c.height = doc.design.h;
      const cctx = c.getContext('2d');
      cctx.imageSmoothingEnabled = false;
      drawLayer(cctx, below);
      drawLayer(cctx, layer);
      const data = cctx.getImageData(0, 0, c.width, c.height);
      const keep = { uid: below.uid, name: below.name, visible: true, opacity: 100, locked: false };
      for (const key of Object.keys(below)) delete below[key];
      Object.assign(below, keep, { type: 'pixels', x: 0, y: 0, data: '' });
      pix.set(below.uid, data);
      touch(below);
      shapeCache.delete(below.uid);
      list.splice(index, 1);
      pix.delete(layer.uid);
      doc.active = below.uid;
    });
  }

  function flipLayer(layer, horizontal) {
    change(() => {
      const old = pix.get(layer.uid);
      const next = new ImageData(old.width, old.height);
      for (let y = 0; y < old.height; y++) for (let x = 0; x < old.width; x++) {
        next.data.set(getPixel(old, horizontal ? old.width - 1 - x : x, horizontal ? y : old.height - 1 - y), (y * old.width + x) * 4);
      }
      pix.set(layer.uid, next);
      touch(layer);
    }, { layersPanel: true, props: false });
  }

  function fillLayer(layer, color) {
    change(() => {
      const data = pix.get(layer.uid);
      for (let y = 0; y < doc.design.h; y++) for (let x = 0; x < doc.design.w; x++) setPixel(data, x, y, color, { x: 0, y: 0 });
      touch(layer);
    }, { props: false });
  }

  // ---------- design size ----------

  function resizeDesign(w, hh, anchor) {
    if (!doc) return;
    if (!(w >= 1 && w <= MAX_SIZE && hh >= 1 && hh <= MAX_SIZE)) { app().toast(`Größe 1 bis ${MAX_SIZE} px.`, true); return; }
    const d = doc.design;
    const ox = anchor === 'c' ? Math.floor((w - d.w) / 2) : 0;
    const oy = anchor === 'c' ? Math.floor((hh - d.h) / 2) : anchor === 'bl' ? hh - d.h : 0;
    change(() => {
      for (const layer of d.layers) {
        if (layer.type === 'pixels') {
          const old = pix.get(layer.uid);
          const next = new ImageData(w, hh);
          for (let y = 0; y < old.height; y++) for (let x = 0; x < old.width; x++) {
            const tx = x + ox;
            const ty = y + oy;
            if (tx >= 0 && ty >= 0 && tx < w && ty < hh) next.data.set(getPixel(old, x, y), (ty * w + tx) * 4);
          }
          pix.set(layer.uid, next);
          touch(layer);
        } else {
          layer.x = (layer.x || 0) + ox;
          layer.y = (layer.y || 0) + oy;
        }
      }
      d.w = w;
      d.h = hh;
    });
    fitZoom();
  }

  function scaleDesign(factor) {
    if (!doc) return;
    const d = doc.design;
    const w = Math.round(d.w * factor);
    const hh = Math.round(d.h * factor);
    if (w < 1 || hh < 1 || w > MAX_SIZE || hh > MAX_SIZE) { app().toast(`Höchstens ${MAX_SIZE} px.`, true); return; }
    change(() => {
      for (const layer of d.layers) {
        if ((layer.type === 'shape' || layer.type === 'text') && factor < 1 && (layer.px || 1) < 2) {
          const data = rasterData(layer);
          Object.assign(layer, { type: 'pixels', x: 0, y: 0, data: '' });
          pix.set(layer.uid, data);
        }
        if (layer.type === 'pixels') {
          const old = pix.get(layer.uid);
          const next = new ImageData(w, hh);
          for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) next.data.set(getPixel(old, Math.floor(x / factor), Math.floor(y / factor)), (y * w + x) * 4);
          pix.set(layer.uid, next);
          touch(layer);
          layer.x = Math.round((layer.x || 0) * factor);
          layer.y = Math.round((layer.y || 0) * factor);
        } else {
          layer.x = Math.round((layer.x || 0) * factor);
          layer.y = Math.round((layer.y || 0) * factor);
          if (layer.type === 'image') layer.scale *= factor;
          else layer.px = Math.max(1, Math.round((layer.px || 1) * factor));
        }
      }
      d.w = w;
      d.h = hh;
    });
    fitZoom();
  }

  // ---------- GUI preview ----------

  function requestPreview() {
    if (previewQueued) return;
    previewQueued = true;
    requestAnimationFrame(() => { previewQueued = false; drawPreview(); });
  }

  function previewMode() {
    const mode = $('previewMode').value;
    if (mode !== 'auto' || !doc) return mode;
    const d = doc.design;
    if (d.blueprint || d.blueprintOf) return 'button';
    if (d.w >= 160) return 'background';
    if (d.w <= 16 && d.h <= 16) return 'item';
    return 'button';
  }

  function drawPreview() {
    const c = $('designPreview');
    const rows = Number($('previewRows').value) || 3;
    const height = M.containerHeight(rows);
    const pad = 8;
    const scale = 2;
    c.width = (176 + pad * 2) * scale;
    c.height = (height + pad * 2) * scale;
    const pctx = c.getContext('2d');
    pctx.imageSmoothingEnabled = false;
    pctx.setTransform(scale, 0, 0, scale, pad * scale, pad * scale);
    const mode = previewMode();
    TCA.render.drawVanilla(pctx, rows, true);
    if (!doc) return;
    const img = flatten();
    const d = doc.design;
    if (mode === 'background') {
      const factor = d.w >= 160 ? d.w / 176 : 1;
      pctx.drawImage(img, 0, 0, d.w / factor, d.h / factor);
    } else if (mode === 'button') {
      const bp = d.blueprint || designs().find(x => x.id === d.blueprintOf)?.blueprint;
      const bh = bp ? bp.rows * 18 : d.h % 18 === 0 && d.h > 18 ? 18 : d.h;
      const bw = Math.round(d.w * bh / d.h);
      const slots = bw <= 18 && bh <= 18 ? [0, 1, 2, 9, 10, 11] : bh <= 18 * Math.floor(rows / 2) ? [0, 9 * (bh / 18)] : [0];
      for (const s of slots) pctx.drawImage(img, M.slotX(s), M.slotY(s), bw, bh);
    } else {
      for (const s of [0, 1, 2, 3]) pctx.drawImage(img, 0, 0, Math.min(d.w, d.h), Math.min(d.w, d.h), M.slotX(s) + 1, M.slotY(s) + 1, 16, 16);
    }
    const label = mode === 'background' ? 'Hintergrund des Screens' : mode === 'button' ? 'Button im Slot' : 'Custom Item';
    $('previewUse').textContent = `Im Screen verwenden (${label})`;
  }

  /** Puts the design into the current screen: as background, as button of the selected slot or as item. */
  function useInScreen() {
    if (!doc) return;
    save();
    const d = doc.design;
    const screen = app().screen();
    const mode = previewMode();
    if (mode === 'background') {
      const rows = guessRows(d);
      let replaced = 0;
      app().commit(() => {
        let bg = screen.layers.find(l => l.kind === 'BACKGROUND' && l.id === 'background');
        if (!bg) { bg = M.newLayer('background', 'BACKGROUND', 0); screen.layers.unshift(bg); }
        replaced = bg.parts.length;
        bg.parts = [];
        bg.states.forEach(s => { s.parts = {}; });
        bg.texture = d.id;
        bg.offsetX = 0;
        bg.offsetY = 0;
        bg.height = d.w !== 176 ? Math.round(d.h * 176 / d.w) : 0;
        if (rows) screen.rows = rows;
      });
      app().toast(`${d.id} ist jetzt der Hintergrund von ${screen.id}${rows ? ` (${rows} Reihen)` : ''}.` + (replaced ? ` ${replaced} alte Teile entfernt (Strg+Z im Editor holt sie zurück).` : ''));
      return;
    }
    const sel = app().state.selection;
    const found = sel.uid ? M.find(screen, sel.uid) : null;
    if ((!found || found.type !== 'slot') && sel.type !== 'emptySlot') {
      app().toast('Wähle im Tab „GUI“ zuerst einen Slot aus; das Design kommt dann dort hinein.');
      return;
    }
    let slot = found && found.type === 'slot' ? found.element : null;
    let note = '';
    app().commit(() => {
      if (!slot) {
        slot = M.newSlot(sel.slot);
        TCA.editor.targetLayer(screen).slots.push(slot);
      }
      if (mode === 'item') slot.item = TCA.editor.ensureItem(app().state.project, d.id);
      else {
        const g = TCA.editor.buttonGeometry(d.id, { w: d.w, h: d.h });
        slot.button = d.id;
        slot.buttonHeight = g.height;
        slot.spanX = Math.min(g.spanX, 9 - (slot.slot % 9));
        slot.spanY = Math.min(g.spanY, screen.rows - Math.floor(slot.slot / 9));
        if (slot.spanX !== g.spanX || slot.spanY !== g.spanY) note = ` Er passt hier nur auf ${slot.spanX} × ${slot.spanY} Slots; nimm einen Slot weiter links oder oben.`;
        TCA.editor.addBlueprintStates(app().state.project, slot, d.id);
      }
    });
    app().select({ type: 'slot', uid: slot.uid });
    const states = slot.states.filter(st => d.blueprint && Object.values(d.blueprint.variants).includes(st.button)).map(st => st.name);
    app().toast(`${d.id} im Slot ${slot.slot} eingesetzt` + (slot.spanX * slot.spanY > 1 ? ` (${slot.spanX} × ${slot.spanY} Slots)` : '') + (states.length ? `, States ${states.join(', ')}` : '') + '.' + note);
  }

  // ---------- design list ----------

  function renderList() {
    const root = $('designList');
    root.innerHTML = '';
    if (!designs().length) root.append(h('div', { class: 'muted small', style: 'padding: 6px', text: 'Noch keine eigenen Designs.' }));
    for (const design of designs()) {
      const big = TCA.tiling.isBig(design);
      root.append(h('div', {
        class: 'design-item' + (doc && doc.design === design ? ' selected' : ''),
        onclick: () => { if (!doc || doc.design !== design) { save(); open(design.id); } }
      }, TCA.panels.thumb(design.id), h('div', { class: 'meta' },
        h('div', { text: design.id }),
        h('div', { class: 'muted small', text: `${design.w} × ${design.h} px` + (big ? ' · Export in Kacheln' : '') }))));
    }
    $('designDuplicate').disabled = !doc;
    $('designDelete').disabled = !doc;
    $('designExport').disabled = !designs().length;
    syncHistoryButtons();
  }

  // ---------- new design dialog ----------

  const TEMPLATES = [
    { id: 'gui', label: 'GUI-Hintergrund', hint: 'Container mit Slots und Inventar', path: 'gui/menu' },
    { id: 'panel', label: 'Panel', hint: 'Fläche mit Kante, z. B. Infokasten', path: 'gui/panel' },
    { id: 'button', label: 'Button', hint: 'Taste für einen Slot (18 × 18)', path: 'ui/button' },
    { id: 'wide', label: 'Breiter Button', hint: '3 Slots breit (54 × 18)', path: 'ui/button_wide' },
    { id: 'bp1', label: 'Button-Blueprint (einteilig)', hint: '1 Slot, Text/Icon, Varianten selected + disabled', path: 'ui/button' },
    { id: 'bpN', label: 'Button-Blueprint (mehrteilig)', hint: 'Über mehrere Slots, Text/Icon, Varianten', path: 'ui/button_big' },
    { id: 'slot', label: 'Slot-Rahmen', hint: 'Einzelner vertiefter Slot', path: 'ui/slot' },
    { id: 'item', label: 'Item / Icon', hint: '16 × 16 zum Malen', path: 'item/icon' },
    { id: 'empty', label: 'Leer', hint: 'Eigene Größe, transparent', path: 'ui/design' }
  ];
  const BLUEPRINT_DEFAULTS = { label: 'Kaufen', icon: '', columns: 3, bpRows: 1, textColor: '#FFFFFF', selected: true, disabled: true };
  const nd = { template: 'gui', options: { rows: 3, scale: 1, inventory: true, style: 'vanilla', ...BLUEPRINT_DEFAULTS }, custom: false };
  const isBlueprint = () => nd.template === 'bp1' || nd.template === 'bpN';

  function defaultNamespace() {
    return app().screen().id.split(':')[0] || 'beispiel';
  }

  function openNewDialog() {
    nd.template = 'gui';
    nd.options = { rows: app().screen().rows, scale: 1, inventory: true, style: 'vanilla', ...BLUEPRINT_DEFAULTS };
    nd.custom = false;
    renderDialog();
    $('newDesignDialog').showModal();
  }

  function templateSize() {
    const o = nd.options;
    switch (nd.template) {
      case 'gui': return { w: 176 * o.scale, h: (o.inventory ? M.containerHeight(o.rows) : 17 + o.rows * 18 + 7) * o.scale };
      case 'panel': return { w: 104 * o.scale, h: 56 * o.scale };
      case 'button': case 'slot': return { w: 18 * o.scale, h: 18 * o.scale };
      case 'wide': return { w: 54 * o.scale, h: 18 * o.scale };
      case 'bp1': return { w: 18 * o.scale, h: 18 * o.scale };
      case 'bpN': return { w: o.columns * 18 * o.scale, h: o.bpRows * 18 * o.scale };
      case 'item': return { w: 16, h: 16 };
      default: return { w: 32, h: 32 };
    }
  }

  function renderDialog() {
    const list = $('ndTemplates');
    list.innerHTML = '';
    for (const t of TEMPLATES) {
      list.append(h('button', {
        class: 'nd-template' + (t.id === nd.template ? ' active' : ''),
        onclick: () => { nd.template = t.id; nd.custom = false; renderDialog(); }
      }, h('strong', { text: t.label }), h('span', { class: 'muted small', text: t.hint })));
    }
    const t = TEMPLATES.find(x => x.id === nd.template);
    const ns = defaultNamespace();
    const base = nd.template === 'gui' ? `gui/${M.baseName(app().screen().id)}` : t.path;
    $('ndId').value = M.uniqueName(`${ns}:${base}`, TCA.assets.ids);
    const opts = $('ndOptions');
    opts.innerHTML = '';
    const set = (key, value) => { nd.options[key] = value; nd.custom = false; syncDialogSize(); drawDialogPreview(); };
    const styled = ['gui', 'panel', 'button', 'wide', 'slot', 'bp1', 'bpN'].includes(nd.template);
    if (isBlueprint()) opts.append(...blueprintOptions(set));
    if (nd.template === 'gui') {
      opts.append(
        ...field('Reihen', choiceOf(String(nd.options.rows), [1, 2, 3, 4, 5, 6].map(n => [String(n), `${n} (${n * 9} Slots)`]), v => set('rows', Number(v)))),
        ...field('Inventar', h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: nd.options.inventory, onchange: e => set('inventory', e.target.checked) }), 'Spielerinventar mit zeichnen')));
    }
    if (styled) {
      opts.append(
        ...field('Stil', choiceOf(nd.options.style, S.styleOptions, v => set('style', v))),
        ...field('Auflösung', choiceOf(String(nd.options.scale), [['1', 'normal (1×)'], ['2', 'doppelt (2×), feinere Details']], v => set('scale', Number(v))),
          nd.options.scale > 1 ? 'Wird im Editor auf Containergröße skaliert; über 256 px teilt der Export in Kacheln.' : null));
    }
    syncDialogSize();
    drawDialogPreview();
  }

  function syncDialogSize() {
    const size = templateSize();
    $('ndW').value = size.w;
    $('ndH').value = size.h;
    $('ndW').disabled = isBlueprint();
    $('ndH').disabled = isBlueprint();
    $('ndSizeHint').textContent = isBlueprint() ? 'aus der Slot-Anzahl' : nd.template !== 'empty' ? 'aus der Vorlage; änderbar' : '';
  }

  /** Fields of the button blueprints: label, icon, size in slots and the variants that are created with it. */
  function blueprintOptions(set) {
    const o = nd.options;
    const iconInput = h('input', { type: 'text', list: 'assetIds', value: o.icon, placeholder: 'optional, z. B. minecraft:item/emerald', spellcheck: 'false', onchange: e => setIcon(e.target.value.trim()) });
    const setIcon = async id => {
      o.icon = id;
      iconInput.value = id;
      if (id) await TCA.assets.load(id);
      set('icon', id);
    };
    const nodes = [
      ...field('Text', h('input', { type: 'text', value: o.label, maxlength: 40, placeholder: 'leer = nur Icon', oninput: e => set('label', e.target.value) })),
      ...field('Textfarbe', h('input', { type: 'color', value: o.textColor, oninput: e => set('textColor', e.target.value) })),
      ...field('Icon', h('div', { class: 'inline' }, iconInput, h('button', {
        class: 'icon', text: '◧', title: 'Ausgewählte Textur der Bibliothek übernehmen',
        onclick: () => { const pick = app().state.libraryPick; if (pick) setIcon(pick); else app().toast('Wähle zuerst im Tab „GUI“ eine Textur in der Bibliothek aus.'); }
      })), 'Wird links vom Text auf höchstens 16 px Höhe gesetzt.')
    ];
    if (nd.template === 'bpN') {
      nodes.push(...field('Größe in Slots', h('div', { class: 'inline' },
        choiceOf(String(o.columns), [1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => [String(n), String(n)]), v => set('columns', Number(v))), '×',
        choiceOf(String(o.bpRows), [1, 2, 3, 4, 5, 6].map(n => [String(n), String(n)]), v => set('bpRows', Number(v)))), 'Spalten × Reihen. Im Screen deckt der Button so viele Slots ab; alle reagieren auf den Klick.'));
    }
    nodes.push(...field('Varianten', h('div', {},
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: o.selected, onchange: e => set('selected', e.target.checked) }), 'selected (gedrückt)'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: o.disabled, onchange: e => set('disabled', e.target.checked) }), 'disabled (grau)')),
      'Eigene Designs <id>_selected / <id>_disabled. Im Slot werden daraus States.'));
    return nodes;
  }

  /** Layers of a button blueprint: button shape, painting layer, optional icon and centered text. */
  function blueprintLayers(o, w, hh, iconImg) {
    const px = o.scale;
    const base = { visible: true, opacity: 100, locked: false };
    const st = S.STYLES[o.style] || S.STYLES.vanilla;
    const list = [
      { uid: M.uid(), type: 'shape', name: 'Button', ...base, x: 0, y: 0, ...S.create('button', o.style), w: Math.round(w / px), h: Math.round(hh / px), fill: st.slotFill, px },
      { uid: M.uid(), type: 'pixels', name: 'Details', ...base, x: 0, y: 0, data: '' }
    ];
    const label = (o.label || '').trim();
    const textW = label ? (TCA.font.measure(label, TCA.font.VANILLA, 8) + 1) * px : 0;
    let iconW = 0;
    let iconH = 0;
    if (iconImg) {
      iconH = Math.max(1, Math.min(16 * px, hh - 4 * px));
      iconW = Math.round(iconImg.width * iconH / iconImg.height);
    }
    const gap = label && iconImg ? 2 * px : 0;
    const left = Math.round((w - iconW - gap - textW) / 2);
    if (iconImg) {
      list.push({ uid: M.uid(), type: 'image', name: 'Icon', ...base, x: left, y: Math.round((hh - iconH) / 2), scale: iconH / iconImg.height, asset: o.icon, src: iconImg.src });
    }
    if (label) {
      list.push({ uid: M.uid(), type: 'text', name: 'Text', ...base, x: left + iconW + gap, y: Math.round((hh - 8 * px) / 2), text: label, color: o.textColor, shadow: true, px });
    }
    return list;
  }

  /** Icon of the blueprint as an image (data url), so the design does not depend on the pack later. */
  async function blueprintIcon(id) {
    if (!id) return null;
    const source = await TCA.assets.load(id);
    if (!source) return null;
    const c = document.createElement('canvas');
    c.width = source.naturalWidth;
    c.height = source.naturalHeight;
    c.getContext('2d').drawImage(source, 0, 0);
    return loadImage(c.toDataURL('image/png'));
  }

  /** The layers of a variant: selected presses the button and moves the content down, disabled turns it grey. */
  function variantLayers(base, name) {
    const px = base.blueprint?.scale || 1;
    const grey = value => {
      const c = S.rgba(value);
      const v = Math.round((0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]) * 0.7 + 30);
      return hex([v, v, v, 255]);
    };
    return base.layers.map(layer => {
      const copy = JSON.parse(JSON.stringify(layer, (k, v) => (k.startsWith('_') ? undefined : v)));
      copy.uid = M.uid();
      const isButton = copy.type === 'shape' && copy.shape === 'button';
      if (name === 'selected') {
        if (isButton) copy.pressed = !copy.pressed;
        else if (copy.type === 'text' || copy.type === 'image') copy.y += px;
      } else if (name === 'disabled') {
        if (isButton) { copy.fill = grey(copy.fill); copy.light = grey(copy.light); copy.dark = grey(copy.dark); }
        if (copy.type === 'text') copy.color = '#A0A0A0';
        if (copy.type === 'image' || copy.type === 'pixels') copy.opacity = Math.round((copy.opacity ?? 100) * 0.45);
      }
      return copy;
    });
  }

  /** Flattens a design that is not open (variants) into a data url. */
  async function renderDetached(design) {
    const out = document.createElement('canvas');
    out.width = design.w;
    out.height = design.h;
    const octx = out.getContext('2d');
    octx.imageSmoothingEnabled = false;
    for (const layer of design.layers) {
      if (!layer.visible) continue;
      octx.globalAlpha = (layer.opacity ?? 100) / 100;
      if ((layer.type === 'pixels' && layer.data) || (layer.type === 'image' && layer.src)) {
        try {
          const img = await loadImage(layer.type === 'pixels' ? layer.data : layer.src);
          if (layer.type === 'pixels') octx.drawImage(img, layer.x || 0, layer.y || 0);
          else octx.drawImage(img, layer.x, layer.y, Math.round(img.width * layer.scale), Math.round(img.height * layer.scale));
        } catch { /* missing image */ }
      } else if (layer.type === 'shape' || layer.type === 'text') {
        const c = layer.type === 'shape' ? shapeCanvas(layer) : textCanvas(layer);
        octx.drawImage(c, layer.x, layer.y, c.width * (layer.px || 1), c.height * (layer.px || 1));
        shapeCache.delete(layer.uid);
      }
    }
    octx.globalAlpha = 1;
    return out.toDataURL('image/png');
  }

  /** Writes (or rewrites) the variant designs of a blueprint from its current layers. */
  async function buildVariants(base, names) {
    const variants = base.blueprint.variants;
    for (const name of names) {
      const id = variants[name] || M.uniqueName(`${base.id}_${name}`, designs().map(d => d.id));
      let variant = designs().find(d => d.id === id);
      if (!variant) {
        variant = { id, w: base.w, h: base.h, dataUrl: '', layers: [] };
        designs().push(variant);
      }
      variant.w = base.w;
      variant.h = base.h;
      variant.blueprintOf = base.id;
      variant.variant = name;
      variant.layers = variantLayers(base, name);
      variant.dataUrl = await renderDetached(variant);
      variants[name] = id;
      TCA.assets.invalidate(id);
    }
  }

  async function createBlueprint(id, w, hh) {
    const o = nd.options;
    const iconImg = await blueprintIcon(o.icon);
    if (o.icon && !iconImg) app().toast(`Icon ${o.icon} ist nicht geladen und fehlt im Button.`, true);
    const columns = nd.template === 'bpN' ? o.columns : 1;
    const rows = nd.template === 'bpN' ? o.bpRows : 1;
    const design = { id, w, h: hh, dataUrl: '', layers: blueprintLayers(o, w, hh, iconImg), blueprint: { kind: 'button', columns, rows, scale: o.scale, variants: {} } };
    design.dataUrl = await renderDetached(design);
    designs().push(design);
    await buildVariants(design, ['selected', 'disabled'].filter(n => o[n]));
    $('newDesignDialog').close();
    await openNew(design);
    const label = (o.label || '').trim();
    if (label && (TCA.font.measure(label, TCA.font.VANILLA, 8) + 1) * o.scale > w - 4 * o.scale) app().toast('Der Text ist breiter als der Button. Kürzer schreiben oder mehr Spalten nehmen.', true);
    else app().toast(`Blueprint ${id} angelegt` + (Object.keys(design.blueprint.variants).length ? ` mit ${Object.values(design.blueprint.variants).join(', ')}.` : '.') + ' „Im Screen verwenden“ setzt ihn in den gewählten Slot.');
  }

  /** The layers a template creates for a design of w × h. */
  function templateLayers(w, hh) {
    const o = nd.options;
    const pixels = () => ({ uid: M.uid(), type: 'pixels', name: 'Details', visible: true, opacity: 100, locked: false, x: 0, y: 0, data: '' });
    const shape = (kind, extra) => ({ uid: M.uid(), type: 'shape', name: S.DEFS[kind].label.split(' (')[0], visible: true, opacity: 100, locked: false, x: 0, y: 0, ...S.create(kind, o.style), px: o.scale, ...extra });
    const lw = Math.max(3, Math.round(w / o.scale));
    const lh = Math.max(3, Math.round(hh / o.scale));
    switch (nd.template) {
      case 'gui': return [shape('container', { rows: o.rows, inventory: o.inventory }), pixels()];
      case 'panel': return [shape('panel', { w: lw, h: lh }), pixels()];
      case 'button': case 'wide': return [shape('button', { w: lw, h: lh, fill: S.STYLES[o.style].slotFill }), pixels()];
      case 'slot': return [shape('slots', { columns: 1, rows: 1, size: lw }), pixels()];
      case 'bp1': case 'bpN': return blueprintLayers(o, w, hh, null);
      default: return [{ ...pixels(), name: 'Pixel' }];
    }
  }

  function drawDialogPreview() {
    const w = Math.max(1, Math.min(MAX_SIZE, Number($('ndW').value) || 1));
    const hh = Math.max(1, Math.min(MAX_SIZE, Number($('ndH').value) || 1));
    const c = $('ndPreview');
    const scale = Math.max(1, Math.floor(Math.min(260 / w, 200 / hh)));
    c.width = w * scale;
    c.height = hh * scale;
    const pctx = c.getContext('2d');
    pctx.imageSmoothingEnabled = false;
    const tmp = document.createElement('canvas');
    tmp.width = w;
    tmp.height = hh;
    const tctx = tmp.getContext('2d');
    tctx.imageSmoothingEnabled = false;
    const icon = isBlueprint() && nd.options.icon ? TCA.assets.image(nd.options.icon) : null;
    for (const layer of isBlueprint() ? blueprintLayers(nd.options, w, hh, icon) : templateLayers(w, hh)) {
      if (layer.type === 'shape' || layer.type === 'text') {
        const sc = layer.type === 'shape' ? shapeCanvas(layer) : textCanvas(layer);
        tctx.drawImage(sc, layer.x, layer.y, sc.width * layer.px, sc.height * layer.px);
        shapeCache.delete(layer.uid);
      } else if (layer.type === 'image' && icon) tctx.drawImage(icon, layer.x, layer.y, Math.round(icon.width * layer.scale), Math.round(icon.height * layer.scale));
    }
    pctx.drawImage(tmp, 0, 0, c.width, c.height);
  }

  function createFromDialog() {
    const id = $('ndId').value.trim();
    const w = Math.max(1, Math.min(MAX_SIZE, Number($('ndW').value) || 18));
    const hh = Math.max(1, Math.min(MAX_SIZE, Number($('ndH').value) || 18));
    if (!M.ASSET_RE.test(id)) { app().toast('Die Asset-ID braucht die Form namespace:pfad (Kleinbuchstaben).', true); return; }
    if (designs().some(d => d.id === id)) { app().toast('Diese Asset-ID gibt es schon.', true); return; }
    if (isBlueprint()) { createBlueprint(id, w, hh); return; }
    const design = { id, w, h: hh, dataUrl: '', layers: templateLayers(w, hh) };
    designs().push(design);
    $('newDesignDialog').close();
    openNew(design);
  }

  /** Opens a design that was just added and writes its first PNG. */
  async function openNew(design) {
    if (!design.dataUrl) {
      const blank = document.createElement('canvas');
      blank.width = design.w;
      blank.height = design.h;
      design.dataUrl = blank.toDataURL('image/png');
    }
    app().designsChanged(true);
    await open(design.id);
    save();
  }

  async function importPng(file) {
    const base = file.name.replace(/\.png$/i, '').toLowerCase().replace(/[^a-z0-9_.-]+/g, '_');
    const suggested = M.uniqueName(`${defaultNamespace()}:gui/${base}`, TCA.assets.ids);
    const id = await app().prompt('PNG importieren', `Asset-ID für ${file.name}:`, suggested);
    if (!id) return;
    if (!M.ASSET_RE.test(id)) { app().toast('Ungültige Asset-ID.', true); return; }
    const url = URL.createObjectURL(file);
    const img = await loadImage(url);
    URL.revokeObjectURL(url);
    const c = document.createElement('canvas');
    c.width = Math.min(MAX_SIZE, img.naturalWidth);
    c.height = Math.min(MAX_SIZE, img.naturalHeight);
    c.getContext('2d').drawImage(img, 0, 0);
    const existing = designs().find(d => d.id === id);
    if (existing) designs().splice(designs().indexOf(existing), 1);
    const design = designFromCanvas(id, c);
    designs().push(design);
    await openNew(design);
  }

  /** Copies the library selection (or its whole group) into an own design. */
  async function copyFromLibrary() {
    const pick = app().state.libraryPick;
    if (!pick) { app().toast('Wähle im Tab „Editor“ zuerst eine Textur in der Bibliothek aus.'); return; }
    const group = TCA.tiling.group(pick);
    if (group) {
      const canvas = await TCA.tiling.merge(group);
      const id = M.uniqueName(TCA.tiling.mergedId(group), TCA.assets.ids);
      const design = designFromCanvas(id, canvas);
      designs().push(design);
      await openNew(design);
      app().toast(`Gruppe ${group.label} als ein Design ${id} (${canvas.width} × ${canvas.height} px). Der Export teilt es wieder in Kacheln.`);
      return;
    }
    await editTexture(pick, true);
  }

  /** Opens a texture for editing; a pack texture becomes an own design with the same id (or a copy). */
  async function editTexture(id, forceCopy = false) {
    const existing = designs().find(d => d.id === id);
    if (existing && !forceCopy) {
      app().setTab('designer');
      await open(id);
      return;
    }
    const img = await TCA.assets.load(id);
    if (!img) { app().toast(`${id} ist nicht geladen.`, true); return; }
    const newId = existing ? M.uniqueName(id + '_copy', TCA.assets.ids) : id;
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    c.getContext('2d').drawImage(img, 0, 0);
    const design = designFromCanvas(newId, c);
    designs().push(design);
    app().setTab('designer');
    await openNew(design);
    app().toast(existing ? `Kopie ${newId} angelegt.` : `${newId} ist jetzt ein eigenes Design und überschreibt die Textur des Packs.`);
  }

  function duplicateDesign() {
    if (!doc) return;
    save();
    const copy = JSON.parse(JSON.stringify(doc.design, (k, v) => (k === '_saved' || k === '_version' ? undefined : v)));
    copy.id = M.uniqueName(doc.design.id + '_copy', TCA.assets.ids);
    copy.layers.forEach(l => { l.uid = M.uid(); });
    designs().push(copy);
    openNew(copy);
  }

  async function removeDesign() {
    if (!doc) return;
    const id = doc.design.id;
    const ok = await app().confirm(`Design ${id} löschen?`, 'Das Design wird aus dem Projekt entfernt. Verweise darauf im Screen bleiben bestehen und zeigen dann die Textur eines Packs oder nichts.');
    if (!ok) return;
    const list = designs();
    list.splice(list.indexOf(doc.design), 1);
    doc = null;
    TCA.assets.invalidate(id);
    app().designsChanged(true);
    renderList();
    renderLayers();
    renderProps();
    draw();
    if (list.length) open(list[0].id);
  }

  /** Changes the asset id of the open design and every reference to it in the project. */
  function rename(id) {
    if (!doc || id === doc.design.id) return;
    if (!M.ASSET_RE.test(id)) { app().toast('Ungültige Asset-ID.', true); renderDesignProps(); return; }
    if (designs().some(d => d.id === id)) { app().toast('Diese Asset-ID gibt es schon.', true); renderDesignProps(); return; }
    const old = doc.design.id;
    app().commit(() => {
      doc.design.id = id;
      replaceReferences(app().state.project, old, id);
    });
    TCA.assets.invalidate(old);
    app().designsChanged(true);
    renderList();
    renderDesignProps();
  }

  function replaceReferences(project, from, to) {
    const swap = v => (v === from ? to : v);
    for (const screen of project.screens) {
      for (const layer of screen.layers) {
        layer.texture = swap(layer.texture);
        layer.states.forEach(s => {
          s.texture = swap(s.texture);
          Object.values(s.parts || {}).forEach(o => { o.texture = swap(o.texture); if (o.assets) o.assets = o.assets.map(swap); });
        });
        layer.parts.forEach(p => {
          if (p.type === 'tiles') p.assets = p.assets.map(swap);
          else p.texture = swap(p.texture);
        });
        layer.slots.forEach(s => {
          s.button = swap(s.button);
          s.states.forEach(st => { st.button = swap(st.button); });
        });
        layer.texts.forEach(t => { t.font = swap(t.font); });
      }
    }
    project.items.forEach(i => { i.texture = swap(i.texture); });
    for (const c of project.cursors || []) {
      c.background = swap(c.background);
      c.cursor.texture = swap(c.cursor.texture);
      c.cursor.states.forEach(st => { st.texture = swap(st.texture); });
      c.elements.forEach(e => { e.texture = swap(e.texture); e.states.forEach(st => { st.texture = swap(st.texture); }); });
    }
    for (const d of project.designs) {
      if (d.blueprintOf === from) d.blueprintOf = to;
      if (d.blueprint) for (const name of Object.keys(d.blueprint.variants)) d.blueprint.variants[name] = swap(d.blueprint.variants[name]);
    }
  }

  // ---------- tab ----------

  function show() {
    renderList();
    if (doc && !designs().includes(doc.design)) doc = null;
    if (!doc && designs().length) open(designs()[0].id);
    else {
      renderLayers();
      renderProps();
      requestRender();
      requestPreview();
    }
    status();
  }

  function reset() {
    doc = null;
    pix.clear();
    pixCanvas.clear();
    imageCache.clear();
    shapeCache.clear();
    undoStack = [];
    redoStack = [];
  }

  return { init, show, renderList, reset, replaceReferences, designFromCanvas, editTexture, save };
})();

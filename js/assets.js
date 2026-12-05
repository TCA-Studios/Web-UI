'use strict';
window.TCA = window.TCA || {};

/**
 * The texture library: imported packs (ZIP, JAR or folder) plus the own designs of the project.
 * Textures are addressed by asset id `namespace:path`, exactly like `assets/<namespace>/textures/<path>.png` on the proxy.
 * Own designs win over packs, later packs win over earlier ones.
 */
TCA.assets = (() => {
  const packs = [];
  const images = new Map();
  const thumbs = new Map();
  /** Textures the editor makes itself for the export (stretched copies): id -> { dataUrl, w, h, density }. */
  const derivedTextures = new Map();
  let designsProvider = () => [];
  let onLoaded = () => {};
  let ids = [];

  const TEXTURE_RE = /(?:^|\/)assets\/([a-z0-9_.-]+)\/textures\/(.+)\.png$/;

  /** Asset id of a file path inside a pack, or null when the path is not a texture. */
  function idFromPath(path) {
    const clean = path.replace(/\\/g, '/');
    const match = TEXTURE_RE.exec(clean);
    let id = null;
    if (match) id = match[1] + ':' + match[2];
    else {
      const parts = clean.split('/');
      const index = parts.lastIndexOf('textures');
      if (index >= 1 && clean.endsWith('.png')) id = parts[index - 1] + ':' + parts.slice(index + 1).join('/').replace(/\.png$/, '');
    }
    return id && TCA.model.ASSET_RE.test(id) ? id : null;
  }

  const DENSITY_RE = /(\d+)\s*texture\s*px\s*=\s*1\s*GUI\s*px/i;

  /** Pixel density a pack declares in a `manifest.json` ("2 texture px = 1 GUI px"), or 1. */
  async function declaredDensity(entries) {
    const manifest = entries.find(e => /(^|\/)manifest\.json$/.test(e.name) && e.name.split('/').length <= 2);
    if (!manifest) return 1;
    try {
      const text = await new Blob([await manifest.read()]).text();
      const match = DENSITY_RE.exec(text);
      return match ? Math.min(4, Math.max(1, Number(match[1]))) : 1;
    } catch (error) {
      return 1;
    }
  }

  /** Reads the textures of a ZIP or JAR; the map carries the declared pixel density as `density`. */
  async function readZip(file, progress) {
    const entries = await TCA.zip.open(file);
    const textures = new Map();
    textures.density = await declaredDensity(entries);
    const wanted = entries.map(e => [idFromPath(e.name), e]).filter(([id]) => id);
    let done = 0;
    for (const [id, entry] of wanted) {
      const blob = await entry.read();
      textures.set(id, new Blob([blob], { type: 'image/png' }));
      if (++done % 200 === 0) progress?.(`${done} / ${wanted.length} Texturen gelesen …`);
    }
    return textures;
  }

  function readFolder(files) {
    const textures = new Map();
    for (const file of files) {
      const id = idFromPath(file.webkitRelativePath || file.name);
      if (id) textures.set(id, file);
    }
    return textures;
  }

  function rebuild() {
    for (const url of thumbs.values()) if (url.startsWith('blob:')) URL.revokeObjectURL(url);
    thumbs.clear();
    images.clear();
    const set = new Set();
    packs.forEach(p => p.textures.forEach((_, id) => set.add(id)));
    designsProvider().forEach(d => set.add(d.id));
    ids = [...set].sort();
  }

  function addPack(name, textures, density = textures.density || 1) {
    packs.push({ name, textures, density });
    rebuild();
  }

  /** Texture pixels per GUI pixel of a pack (2 for packs drawn in double resolution). */
  function setDensity(index, density) {
    if (packs[index]) packs[index].density = density;
  }

  /** Texture pixels per GUI pixel of a texture: the density of its pack, 1 for own designs. */
  function density(id) {
    const src = source(id);
    if (src && src.origin === 'derived') return src.entry.density || 1;
    return src && src.origin === 'pack' ? src.pack.density || 1 : 1;
  }

  /** Size of a texture in GUI pixels: its PNG size divided by the pixel density, or null while it loads. */
  function guiSize(id) {
    const png = size(id);
    if (!png) return null;
    const d = density(id);
    return { w: Math.max(1, Math.round(png.w / d)), h: Math.max(1, Math.round(png.h / d)) };
  }

  /** Height a new element with this texture gets: 0 (the PNG height) at density 1, else the GUI height. */
  function defaultHeight(id) {
    return density(id) > 1 ? guiSize(id)?.h || 0 : 0;
  }

  function removePack(index) {
    packs.splice(index, 1);
    rebuild();
  }

  function movePack(index, delta) {
    const target = index + delta;
    if (target < 0 || target >= packs.length) return;
    const [pack] = packs.splice(index, 1);
    packs.splice(target, 0, pack);
    rebuild();
  }

  /** Where a texture comes from: `{ origin: 'design', design }`, `{ origin: 'pack', pack, blob }` or null. */
  function source(id) {
    if (!id) return null;
    const design = designsProvider().find(d => d.id === id);
    if (design) return { origin: 'design', design };
    const entry = derivedTextures.get(id);
    if (entry) return { origin: 'derived', entry };
    for (let i = packs.length - 1; i >= 0; i--) {
      const blob = packs[i].textures.get(id);
      if (blob) return { origin: 'pack', pack: packs[i], blob };
    }
    return null;
  }

  const has = id => !!source(id);

  function url(id) {
    if (thumbs.has(id)) return thumbs.get(id);
    const src = source(id);
    if (!src) return null;
    const value = src.origin === 'design' ? src.design.dataUrl : src.origin === 'derived' ? src.entry.dataUrl : URL.createObjectURL(src.blob);
    thumbs.set(id, value);
    return value;
  }

  /** The decoded image of a texture, or null while it loads (onLoaded fires afterwards) or when it is missing. */
  function image(id) {
    if (!id) return null;
    const entry = images.get(id);
    if (entry) return entry.status === 'ok' ? entry.img : null;
    const src = url(id);
    if (!src) return null;
    const img = new Image();
    const record = { status: 'loading', img };
    images.set(id, record);
    img.onload = () => { record.status = 'ok'; onLoaded(id); };
    img.onerror = () => { record.status = 'error'; };
    img.src = src;
    return null;
  }

  /** Loads a texture and resolves with the image (or null when it does not exist). */
  function load(id) {
    const ready = image(id);
    if (ready) return Promise.resolve(ready);
    const record = images.get(id);
    if (!record) return Promise.resolve(null);
    return new Promise(resolve => {
      const check = () => {
        if (record.status === 'ok') resolve(record.img);
        else if (record.status === 'error') resolve(null);
        else setTimeout(check, 20);
      };
      check();
    });
  }

  /** Forgets the cached image of one texture, e.g. after a design was edited. */
  function invalidate(id) {
    images.delete(id);
    const old = thumbs.get(id);
    if (old && old.startsWith('blob:')) URL.revokeObjectURL(old);
    thumbs.delete(id);
  }

  function size(id) {
    const img = image(id);
    if (img) return { w: img.naturalWidth, h: img.naturalHeight };
    const entry = derivedTextures.get(id);
    return entry ? { w: entry.w, h: entry.h } : null;
  }

  /** Registers a texture made by the editor (not listed in the library, not saved). */
  function addDerived(id, dataUrl, w, h, density = 1) {
    invalidate(id);
    derivedTextures.set(id, { dataUrl, w, h, density });
  }

  const derived = id => derivedTextures.get(id) || null;

  function list(filter = '', sourceFilter = 'all') {
    const designIds = new Set(designsProvider().map(d => d.id));
    const needle = filter.trim().toLowerCase();
    return ids.filter(id => {
      if (needle && !id.includes(needle)) return false;
      if (sourceFilter === 'all') return true;
      if (sourceFilter === 'designs') return designIds.has(id);
      const pack = packs[Number(sourceFilter)];
      return pack ? pack.textures.has(id) : false;
    }).map(id => ({ id, design: designIds.has(id) }));
  }

  async function serializePacks() {
    return packs.map(p => ({ name: p.name, density: p.density || 1, entries: [...p.textures.entries()] }));
  }

  function restorePacks(stored) {
    packs.length = 0;
    for (const p of stored || []) packs.push({ name: p.name, density: p.density || 1, textures: new Map(p.entries) });
    rebuild();
  }

  return {
    get packs() { return packs; },
    get ids() { return ids; },
    setDesignsProvider(fn) { designsProvider = fn; },
    setOnLoaded(fn) { onLoaded = fn; },
    idFromPath, readZip, readFolder, addPack, removePack, movePack, rebuild,
    source, has, url, image, load, invalidate, size, addDerived, derived, list, serializePacks, restorePacks, setDensity, density, guiSize, defaultHeight
  };
})();

'use strict';
window.TCA = window.TCA || {};

/**
 * Large textures and texture groups.
 *
 * - Minecraft allows at most 256 × 256 px per glyph. In the editor a larger texture stays one image; only the export
 *   cuts it into equal tiles `<id>_<row>_<column>` and writes `tiles(...)` / `quadrants(...)` into the code.
 * - A group is a set of pack textures that together form one image: `name_tl/_tr/_bl/_br` (also with a suffix such as
 *   `name_tl_night`) or a grid `name_<row>_<column>`. The editor drops a group as one tiles part.
 */
TCA.tiling = (() => {
  const MAX = 256;
  const MAX_TILES = 16;
  const QUADRANTS = ['tl', 'tr', 'bl', 'br'];
  let groupCache = new Map();
  let cacheIds = null;

  /** Smallest count n with total divisible by n and tiles of at most 256 px. */
  function count(total) {
    for (let n = Math.max(1, Math.ceil(total / MAX)); n <= MAX_TILES; n++) if (total % n === 0) return n;
    return 0;
  }

  const isBig = size => !!size && (size.w > MAX || size.h > MAX);

  function tileIds(id, columns, rows) {
    const ids = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) ids.push(`${id}_${r}_${c}`);
    return ids;
  }

  /**
   * How a texture is split at export, or null when it is small enough (or not loaded yet).
   * `displayHeight` 0 means the height of the PNG. The grid depends on the PNG only, so every use of a texture gets the
   * same tile names; `error` says why the displayed size does not fit the grid.
   */
  function plan(id, displayHeight = 0) {
    const size = id ? TCA.assets.size(id) : null;
    if (!isBig(size)) return null;
    const columns = count(size.w);
    const rows = count(size.h);
    const displayH = displayHeight > 0 ? displayHeight : size.h;
    const displayW = Math.max(1, Math.round(size.w * displayH / size.h));
    const result = { id, w: size.w, h: size.h, columns, rows, displayW, displayH, error: null, ids: [] };
    if (!columns || !rows) {
      result.error = `${size.w} × ${size.h} px lassen sich nicht in gleich große Kacheln bis 256 px teilen. Ändere die Größe im Design-Tab (z. B. auf gerade Zahlen).`;
      return result;
    }
    result.tileW = size.w / columns;
    result.tileH = size.h / rows;
    result.ids = tileIds(id, columns, rows);
    if (displayW % columns || displayH % rows) {
      const suggestion = nearestHeight(size, columns, rows, displayH);
      result.error = `Dargestellt ${displayW} × ${displayH} px lässt sich nicht in ${columns} × ${rows} Kacheln teilen` +
        (suggestion ? `; nimm z. B. Höhe ${suggestion}.` : '.');
    }
    return result;
  }

  function nearestHeight(size, columns, rows, wanted) {
    for (let d = 0; d < 200; d++) {
      for (const hgt of [wanted - d, wanted + d]) {
        if (hgt <= 0) continue;
        const w = Math.round(size.w * hgt / size.h);
        if (hgt % rows === 0 && w % columns === 0) return hgt;
      }
    }
    return 0;
  }

  /** Cuts a texture by its plan; resolves with `[{ id, blob }]` in row order. */
  async function cut(plan) {
    const img = await TCA.assets.load(plan.id);
    if (!img || plan.error && !plan.ids.length) return [];
    const out = [];
    for (let r = 0; r < plan.rows; r++) {
      for (let c = 0; c < plan.columns; c++) {
        const canvas = document.createElement('canvas');
        canvas.width = plan.tileW;
        canvas.height = plan.tileH;
        canvas.getContext('2d').drawImage(img, c * plan.tileW, r * plan.tileH, plan.tileW, plan.tileH, 0, 0, plan.tileW, plan.tileH);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        out.push({ id: plan.ids[r * plan.columns + c], blob });
      }
    }
    return out;
  }

  // ---------- groups ----------

  function split(id) {
    const [ns, path = ''] = id.split(':');
    const slash = path.lastIndexOf('/');
    return { ns, dir: path.slice(0, slash + 1), name: path.slice(slash + 1) };
  }

  /**
   * The group a texture belongs to: `{ key, label, columns, rows, assets }` with the assets row by row, or null.
   */
  function group(id) {
    if (!id) return null;
    if (cacheIds !== TCA.assets.ids) {
      groupCache = new Map();
      cacheIds = TCA.assets.ids;
    }
    if (groupCache.has(id)) return groupCache.get(id);
    const found = findGroup(id);
    groupCache.set(id, found);
    return found;
  }

  function findGroup(id) {
    const { ns, dir, name } = split(id);
    const quad = /^(.*_)?(tl|tr|bl|br)(_.*)?$/.exec(name);
    if (quad) {
      const pre = quad[1] || '';
      const post = quad[3] || '';
      const assets = QUADRANTS.map(t => `${ns}:${dir}${pre}${t}${post}`);
      if (assets.every(a => TCA.assets.has(a))) {
        return { key: `${ns}:${dir}${pre}*${post}`, label: `${dir}${pre}*${post}`, columns: 2, rows: 2, assets };
      }
    }
    const grid = /^(.*)_(\d+)_(\d+)$/.exec(name);
    if (grid) {
      const prefix = `${ns}:${dir}${grid[1]}_`;
      const cells = new Map();
      let maxR = 0;
      let maxC = 0;
      for (const other of TCA.assets.ids) {
        if (!other.startsWith(prefix)) continue;
        const m = /^(\d+)_(\d+)$/.exec(other.slice(prefix.length));
        if (!m) continue;
        const r = Number(m[1]);
        const c = Number(m[2]);
        cells.set(`${r}_${c}`, other);
        maxR = Math.max(maxR, r);
        maxC = Math.max(maxC, c);
      }
      const rows = maxR + 1;
      const columns = maxC + 1;
      if (cells.size >= 2 && cells.size === rows * columns) {
        const assets = [];
        for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) assets.push(cells.get(`${r}_${c}`));
        return { key: prefix + '*', label: `${dir}${grid[1]}_*`, columns, rows, assets };
      }
    }
    return null;
  }

  /** Pixel size of a group (all tiles have the size of the first one). */
  async function groupSize(g) {
    const img = await TCA.assets.load(g.assets[0]);
    if (!img) return null;
    return { tileW: img.naturalWidth, tileH: img.naturalHeight, w: img.naturalWidth * g.columns, h: img.naturalHeight * g.rows };
  }

  /** Draws all tiles of a group into one canvas. */
  async function merge(g) {
    const size = await groupSize(g);
    if (!size) return null;
    const canvas = document.createElement('canvas');
    canvas.width = size.w;
    canvas.height = size.h;
    const ctx = canvas.getContext('2d');
    for (let i = 0; i < g.assets.length; i++) {
      const img = await TCA.assets.load(g.assets[i]);
      if (img) ctx.drawImage(img, (i % g.columns) * size.tileW, Math.floor(i / g.columns) * size.tileH, size.tileW, size.tileH);
    }
    return canvas;
  }

  /** Asset id for a merged group: "demo:gui/quad_*_night" -> "demo:gui/quad_night". */
  function mergedId(g) {
    return g.key.replace(/_\*_/, '_').replace(/_?\*_?/, '').replace(/_$/, '') || g.assets[0] + '_whole';
  }

  return { MAX, isBig, plan, cut, tileIds, group, groupSize, merge, mergedId };
})();

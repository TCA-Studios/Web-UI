'use strict';
window.TCA = window.TCA || {};

/**
 * Minimal ZIP support without libraries: reading uses the browser's DecompressionStream ("deflate-raw"),
 * writing stores the files uncompressed. Enough for resource packs, client jars and exports.
 */
TCA.zip = (() => {
  const SIG_EOCD = 0x06054b50;
  const SIG_EOCD64_LOCATOR = 0x07064b50;
  const SIG_CENTRAL = 0x02014b50;
  const SIG_LOCAL = 0x04034b50;

  const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  /** Reads the central directory of a ZIP blob. Returns entries with `name` and a lazy `read()` that yields a Blob. */
  async function open(blob) {
    const buffer = new Uint8Array(await blob.arrayBuffer());
    const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    let eocd = -1;
    for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
      if (view.getUint32(i, true) === SIG_EOCD) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Das ist keine gültige ZIP- oder JAR-Datei.');
    let count = view.getUint16(eocd + 10, true);
    let directory = view.getUint32(eocd + 16, true);
    const locator = eocd - 20;
    if ((directory === 0xFFFFFFFF || count === 0xFFFF) && locator >= 0 && view.getUint32(locator, true) === SIG_EOCD64_LOCATOR) {
      const eocd64 = Number(view.getBigUint64(locator + 8, true));
      count = Number(view.getBigUint64(eocd64 + 32, true));
      directory = Number(view.getBigUint64(eocd64 + 48, true));
    }
    const decoder = new TextDecoder();
    const entries = [];
    let p = directory;
    for (let i = 0; i < count; i++) {
      if (view.getUint32(p, true) !== SIG_CENTRAL) break;
      const method = view.getUint16(p + 10, true);
      let compressed = view.getUint32(p + 20, true);
      let size = view.getUint32(p + 24, true);
      const nameLength = view.getUint16(p + 28, true);
      const extraLength = view.getUint16(p + 30, true);
      const commentLength = view.getUint16(p + 32, true);
      let local = view.getUint32(p + 42, true);
      const name = decoder.decode(buffer.subarray(p + 46, p + 46 + nameLength));
      if (compressed === 0xFFFFFFFF || size === 0xFFFFFFFF || local === 0xFFFFFFFF) {
        let e = p + 46 + nameLength;
        const end = e + extraLength;
        while (e + 4 <= end) {
          const id = view.getUint16(e, true);
          const length = view.getUint16(e + 2, true);
          if (id === 1) {
            let q = e + 4;
            if (size === 0xFFFFFFFF) { size = Number(view.getBigUint64(q, true)); q += 8; }
            if (compressed === 0xFFFFFFFF) { compressed = Number(view.getBigUint64(q, true)); q += 8; }
            if (local === 0xFFFFFFFF) local = Number(view.getBigUint64(q, true));
          }
          e += 4 + length;
        }
      }
      p += 46 + nameLength + extraLength + commentLength;
      if (name.endsWith('/')) continue;
      entries.push({ name, size, read: () => extract(buffer, view, local, compressed, method) });
    }
    return entries;
  }

  async function extract(buffer, view, local, compressed, method) {
    if (view.getUint32(local, true) !== SIG_LOCAL) throw new Error('Beschädigter ZIP-Eintrag');
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = buffer.subarray(start, start + compressed);
    if (method === 0) return new Blob([data]);
    if (method !== 8) throw new Error('Nicht unterstützte ZIP-Kompression ' + method);
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Response(stream).blob();
  }

  /** Writes a ZIP (stored, not compressed). `files` holds `{ name, data }` with a string, Uint8Array or Blob. */
  async function write(files) {
    const encoder = new TextEncoder();
    const now = new Date();
    const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    const parts = [];
    const central = [];
    let offset = 0;
    for (const file of files) {
      let data = file.data;
      if (typeof data === 'string') data = encoder.encode(data);
      else if (data instanceof Blob) data = new Uint8Array(await data.arrayBuffer());
      const name = encoder.encode(file.name);
      const crc = crc32(data);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, SIG_LOCAL, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true);
      local.setUint16(10, time, true);
      local.setUint16(12, date, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, data.length, true);
      local.setUint32(22, data.length, true);
      local.setUint16(26, name.length, true);
      parts.push(local, name, data);
      const entry = new DataView(new ArrayBuffer(46));
      entry.setUint32(0, SIG_CENTRAL, true);
      entry.setUint16(4, 20, true);
      entry.setUint16(6, 20, true);
      entry.setUint16(8, 0x0800, true);
      entry.setUint16(12, time, true);
      entry.setUint16(14, date, true);
      entry.setUint32(16, crc, true);
      entry.setUint32(20, data.length, true);
      entry.setUint32(24, data.length, true);
      entry.setUint16(28, name.length, true);
      entry.setUint32(42, offset, true);
      central.push(entry, name);
      offset += 30 + name.length + data.length;
    }
    const directorySize = central.reduce((sum, part) => sum + part.byteLength, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, SIG_EOCD, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, directorySize, true);
    end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, end], { type: 'application/zip' });
  }

  return { open, write, crc32 };
})();

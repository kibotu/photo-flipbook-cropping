/* Store-only ZIP writer.
 * JPEG, PNG and WebP are already compressed, so deflating them again buys nothing.
 * Entries are emitted as Blob parts, so a 100-photo batch is streamed instead of
 * being concatenated into one giant buffer. */
const Zip = (() => {
  'use strict';

  const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
      let c = i;
      for (let bit = 0; bit < 8; bit += 1) c = (c & 1 ? 0xedb88320 : 0) ^ (c >>> 1);
      table[i] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i += 1) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  /**
   * Archive members are named after whatever the user dropped in, so '..' segments,
   * leading slashes and control characters are removed: an entry can never extract
   * itself outside the folder the archive lands in.
   */
  function safeName(name) {
    const parts = String(name)
      .replace(/[\u0000-\u001f]/g, '')
      .replace(/\\/g, '/')
      .split('/')
      .filter((part) => part && part !== '.' && part !== '..');
    return parts.join('/');
  }

  function header(size) {
    const bytes = new Uint8Array(size);
    return { bytes, view: new DataView(bytes.buffer) };
  }

  function localHeader(nameLength, size, crc, time, day, offset) {
    const { bytes, view } = header(30 + nameLength);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true); // version needed
    view.setUint16(6, 0x0800, true); // UTF-8 names
    view.setUint16(8, 0, true); // stored, not deflated
    view.setUint16(10, time, true);
    view.setUint16(12, day, true);
    view.setUint32(14, crc, true);
    view.setUint32(18, size, true);
    view.setUint32(22, size, true);
    view.setUint16(26, nameLength, true);
    view.setUint16(28, 0, true); // no extra field
    return bytes;
  }

  function centralHeader(nameLength, size, crc, time, day, offset, nameBytes) {
    const { bytes, view } = header(46 + nameLength);
    view.setUint32(0, 0x02014b50, true);
    view.setUint16(4, 20, true); // version made by
    view.setUint16(6, 20, true); // version needed
    view.setUint16(8, 0x0800, true);
    view.setUint16(10, 0, true);
    view.setUint16(12, time, true);
    view.setUint16(14, day, true);
    view.setUint32(16, crc, true);
    view.setUint32(20, size, true);
    view.setUint32(24, size, true);
    view.setUint16(28, nameLength, true);
    view.setUint16(30, 0, true); // extra
    view.setUint16(32, 0, true); // comment
    view.setUint16(34, 0, true); // disk number
    view.setUint16(36, 0, true); // internal attributes
    view.setUint32(38, 0x20, true); // archive bit
    view.setUint32(42, offset, true);
    bytes.set(nameBytes, 46);
    return bytes;
  }

  async function entry(data) {
    if (data instanceof Uint8Array) return { size: data.length, crc: crc32(data), part: data };
    if (typeof Blob !== 'undefined' && data instanceof Blob) {
      const buffer = await data.arrayBuffer();
      const crc = crc32(new Uint8Array(buffer));
      return { size: buffer.byteLength, crc, part: data }; // keep the Blob, drop the copy
    }
    throw new TypeError('A zip entry needs a Blob or a Uint8Array');
  }

  /** entries: [{ name, data }] -> a Blob holding a valid, stored ZIP archive. */
  async function create(entries, options = {}) {
    const date = options.date instanceof Date ? options.date : new Date();
    const time = ((date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2)) & 0xffff;
    const day = (((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()) & 0xffff;
    const encode = new TextEncoder();

    const parts = [];
    const directory = [];
    let offset = 0;

    for (const item of entries || []) {
      const nameBytes = encode.encode(safeName(item.name));
      const { size, crc, part } = await entry(item.data);
      const local = localHeader(nameBytes.length, size, crc, time, day, offset);
      local.set(nameBytes, 30);
      parts.push(local, part);
      directory.push(centralHeader(nameBytes.length, size, crc, time, day, offset, nameBytes));
      offset += local.length + size;
    }

    const end = header(22);
    end.view.setUint32(0, 0x06054b50, true);
    end.view.setUint16(8, directory.length, true);
    end.view.setUint16(10, directory.length, true);
    const directorySize = directory.reduce((sum, block) => sum + block.length, 0);
    end.view.setUint32(12, directorySize, true);
    end.view.setUint32(16, offset, true);

    return new Blob([...parts, ...directory, end.bytes], { type: 'application/zip' });
  }

  return { crc32, safeName, create };
})();

if (typeof module === 'object' && module.exports) module.exports = Zip;

/* Import-side image logic: EXIF orientation, raw dimensions, and the deterministic
 * cut-off check. Pure: no DOM, no Cropper, require()-able from node --test. */
const Imaging = (() => {
  'use strict';

  function toBytes(input) {
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (input && ArrayBuffer.isView(input)) {
      return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    }
    return null;
  }

  // Segment walk shared by the EXIF and the dimension reader. Markers that carry no
  // length are stepped over; scanning stops at the start of the pixel data.
  function segments(bytes, visit) {
    let pos = 2;
    while (pos + 4 <= bytes.length) {
      if (bytes[pos] !== 0xff) return false;
      const marker = bytes[pos + 1];
      if (marker === 0xda || marker === 0xd9) return false;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
        pos += 2;
        continue;
      }
      const length = (bytes[pos + 2] << 8) | bytes[pos + 3];
      if (length < 2) return false;
      if (visit(marker, pos + 4, pos + 2 + length) === true) return true;
      pos += 2 + length;
    }
    return false;
  }

  function orientationFromTiff(bytes, tiff, end) {
    if (tiff + 8 > end) return null;
    const little = bytes[tiff] === 0x49 && bytes[tiff + 1] === 0x49;
    const big = bytes[tiff] === 0x4d && bytes[tiff + 1] === 0x4d;
    if (!little && !big) return null;

    const u16 = (at) => (little ? bytes[at] | (bytes[at + 1] << 8) : (bytes[at] << 8) | bytes[at + 1]);
    const u32 = (at) => (little
      ? (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0
      : ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0);

    if (u16(tiff + 2) !== 42) return null;
    const ifd = tiff + u32(tiff + 4);
    if (ifd + 2 > end) return null;

    const entries = u16(ifd);
    for (let i = 0; i < entries; i += 1) {
      const entry = ifd + 2 + i * 12;
      if (entry + 12 > end) return null;
      if (u16(entry) !== 0x0112) continue;
      // Orientation is always one SHORT. Anything else is a file we do not trust.
      if (u16(entry + 2) !== 3 || u32(entry + 4) !== 1) return null;
      const value = u16(entry + 8);
      return value >= 1 && value <= 8 ? value : null;
    }
    return null;
  }

  function isExifApp1(bytes, start) {
    return bytes[start] === 0x45 && bytes[start + 1] === 0x78 && bytes[start + 2] === 0x69
      && bytes[start + 3] === 0x66 && bytes[start + 4] === 0 && bytes[start + 5] === 0;
  }

  /** EXIF orientation 1..8 of a JPEG, or null when the file has none. */
  function readOrientation(input) {
    const bytes = toBytes(input);
    if (!bytes || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
    let orientation = null;
    segments(bytes, (marker, start, end) => {
      // An XMP-only APP1 is not EXIF: keep looking.
      if (marker !== 0xe1 || end - start < 14 || !isExifApp1(bytes, start)) return false;
      orientation = orientationFromTiff(bytes, start + 6, end);
      return orientation !== null;
    });
    return orientation;
  }

  /** Pixel dimensions straight out of the file header, before any rotation. */
  function readDimensions(input) {
    const bytes = toBytes(input);
    if (!bytes || bytes.length < 24) return null;

    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      const u32 = (at) => ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
      const width = u32(16);
      const height = u32(20);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;

    let size = null;
    segments(bytes, (marker, start) => {
      const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (!isFrame) return false;
      const height = (bytes[start + 1] << 8) | bytes[start + 2];
      const width = (bytes[start + 3] << 8) | bytes[start + 4];
      if (width > 0 && height > 0) {
        size = { width, height };
        return true;
      }
      return false;
    });
    return size;
  }

  /**
   * The canvas transform that turns stored pixels into the photo as it should be
   * seen: ctx.setTransform(a, b, c, d, e, f). Width and height are the size after
   * the correction, which is what the rest of the app calls the natural size.
   */
  function orientationTransform(orientation, width, height) {
    const w = width;
    const h = height;
    const table = {
      1: [1, 0, 0, 1, 0, 0, w, h],
      2: [-1, 0, 0, 1, w, 0, w, h],
      3: [-1, 0, 0, -1, w, h, w, h],
      4: [1, 0, 0, -1, 0, h, w, h],
      5: [0, 1, 1, 0, 0, 0, h, w],
      6: [0, 1, -1, 0, h, 0, h, w],
      7: [0, -1, -1, 0, h, w, h, w],
      8: [0, -1, 1, 0, 0, w, h, w],
    };
    const t = table[orientation];
    if (!t) return null;
    return { a: t[0], b: t[1], c: t[2], d: t[3], e: t[4], f: t[5], width: t[6], height: t[7] };
  }

  function mapPoint(t, x, y) {
    return { x: t.a * x + t.c * y + t.e, y: t.b * x + t.d * y + t.f };
  }

  /**
   * Modern browsers already apply EXIF orientation to <img> and to canvas drawing.
   * A quarter turn is the one case that proves it: if the shown size is swapped
   * compared to the file header, the browser did the rotation for us.
   * Returns true, false, or null when the pair says nothing.
   */
  function normalizationObserved(fileSize, shownSize, orientation) {
    if (!fileSize || !shownSize || !(orientation >= 5)) return null;
    if (fileSize.width === fileSize.height) return null;
    return shownSize.width !== fileSize.width || shownSize.height !== fileSize.height;
  }

  // Only rotate by hand when we measured that the browser did not do it.
  function needsManualOrientation(orientation, browserNormalizes) {
    return Number.isInteger(orientation) && orientation > 1 && orientation <= 8 && browserNormalizes === false;
  }

  /* ---------- Cut-off check ----------
   * "Important content close to the crop boundary", measured rather than guessed.
   * Detail energy along each edge is compared with the detail energy in the middle:
   * a hard edge that the crop actually cut is far busier than the rest of the photo.
   * The middle of the crop is the fold, so it is deliberately never reported. */

  function luminance(rgba, at) {
    return 0.299 * rgba[at] + 0.587 * rgba[at + 1] + 0.114 * rgba[at + 2];
  }

  function grayscale(rgba, width, height) {
    const out = new Float64Array(width * height);
    for (let i = 0; i < width * height; i += 1) out[i] = luminance(rgba, i * 4);
    return out;
  }

  // Directional detail energy: a step sideways for the left and right edges,
  // a step up and down for the top and bottom edges. Without that split a single
  // vertical cut gets reported on all four sides.
  function energy(gray, width, height, x0, y0, x1, y1, sideways) {
    let sum = 0;
    let count = 0;
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const at = y * width + x;
        const next = sideways ? (x + 1 < width ? at + 1 : at) : (y + 1 < height ? at + width : at);
        sum += Math.abs(gray[next] - gray[at]);
        count += 1;
      }
    }
    return count ? sum / count : 0;
  }

  function edgeRisk(rgba, width, height, options = {}) {
    const empty = { edges: [], inside: { sideways: 0, upright: 0 }, energies: null, band: 0 };
    if (!rgba || width < 4 || height < 4) return empty;
    const minRatio = Number.isFinite(options.minRatio) ? options.minRatio : 2.5;
    const floor = Number.isFinite(options.floor) ? options.floor : 1.5;
    const band = Math.max(2, Math.min(12, Math.round(Math.min(width, height) * 0.05)));

    const gray = grayscale(rgba, width, height);
    const inside = {
      sideways: energy(gray, width, height, Math.floor(width * 0.35), Math.floor(height * 0.35), Math.ceil(width * 0.65), Math.ceil(height * 0.65), true),
      upright: energy(gray, width, height, Math.floor(width * 0.35), Math.floor(height * 0.35), Math.ceil(width * 0.65), Math.ceil(height * 0.65), false),
    };

    const energies = {
      left: energy(gray, width, height, 0, 0, band, height, true),
      right: energy(gray, width, height, width - band, 0, width, height, true),
      top: energy(gray, width, height, 0, 0, width, band, false),
      bottom: energy(gray, width, height, 0, height - band, width, height, false),
    };

    const compared = {
      left: [energies.left, inside.sideways],
      right: [energies.right, inside.sideways],
      top: [energies.top, inside.upright],
      bottom: [energies.bottom, inside.upright],
    };
    const edges = Object.keys(compared)
      .filter((side) => compared[side][0] > floor && compared[side][0] > compared[side][1] * minRatio)
      .sort((a, b) => Object.keys(energies).indexOf(a) - Object.keys(energies).indexOf(b));

    return { edges, inside, energies, band };
  }

  return {
    readOrientation,
    readDimensions,
    orientationTransform,
    mapPoint,
    normalizationObserved,
    needsManualOrientation,
    edgeRisk,
  };
})();

if (typeof module === 'object' && module.exports) module.exports = Imaging;

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Imaging = require('../src/image.js');

/* ---------- fixtures: just enough of a JPEG to carry real EXIF ---------- */

const be16 = (n) => [(n >> 8) & 255, n & 255];

function tiff(orientation, options = {}) {
  const big = !!options.bigEndian;
  const u16 = (n) => (big ? be16(n) : [n & 255, (n >> 8) & 255]);
  const u32 = (n) => (big
    ? [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
    : [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]);
  const ifdOffset = options.ifdOffset ?? 8;
  const entries = options.entries
    ?? [...(options.before ?? []), [0x0112, 3, 1, orientation], ...(options.after ?? [])];
  return [
    ...(big ? [0x4d, 0x4d] : [0x49, 0x49]),
    ...u16(42),
    ...u32(ifdOffset),
    ...new Array(ifdOffset - 8).fill(0),
    ...u16(entries.length),
    ...entries.flatMap(([tag, type, count, value]) => [...u16(tag), ...u16(type), ...u32(count), ...u16(value), 0, 0]),
    ...u32(0),
  ];
}

function segment(marker, payload) {
  return [0xff, marker, ...be16(2 + payload.length), ...payload];
}

const app1 = (block) => segment(0xe1, [0x45, 0x78, 0x69, 0x66, 0, 0, ...block]);
const app0 = () => segment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const xmp = () => segment(0xe1, [0x78, 0x6d, 0x70, 0, 1, 2, 3, 4, 5, 6, 7, 8]);
const adobe = () => segment(0xee, [0x41, 0x64, 0x6f, 0x62, 0x65, 0, 128, 128]);
const sof = (marker = 0xc0, width = 4000, height = 3000) => segment(marker, [8, (height >> 8) & 255, height & 255, (width >> 8) & 255, width & 255, 3, 1, 17, 0, 2, 17, 1, 3, 17, 1]);
const dht = () => segment(0xc4, [0, ...new Array(16).fill(0), 1, 2, 3]);
const sos = () => segment(0xda, [3, 1, 0x11, 0, 2, 11, 1, 3, 11, 1, 0, 0, 0, 0]);

const jpeg = (...parts) => new Uint8Array([0xff, 0xd8, ...parts.flat(), 0xff, 0xd9]);

test('all eight EXIF orientations are read back', () => {
  for (let value = 1; value <= 8; value += 1) {
    assert.equal(Imaging.readOrientation(jpeg(app0(), app1(tiff(value)))), value, `orientation ${value}`);
  }
});

test('big-endian (Motorola) TIFF is read the same way', () => {
  assert.equal(Imaging.readOrientation(jpeg(app1(tiff(6, { bigEndian: true })))), 6);
});

test('orientation is found among other IFD entries and a moved IFD', () => {
  const before = [[0x010f, 2, 8, 0x16], [0x0110, 2, 8, 0x26]];
  const after = [[0x8298, 4, 1, 300], [0x011a, 1, 3, 0x010203]];
  assert.equal(Imaging.readOrientation(jpeg(app1(tiff(8, { before, after })))), 8);
  assert.equal(Imaging.readOrientation(jpeg(app1(tiff(3, { before, after, ifdOffset: 40 })))), 3, 'IFD0 does not have to start at byte 8');
});

test('EXIF behind XMP, JFIF and Adobe segments is still found', () => {
  assert.equal(Imaging.readOrientation(jpeg(app0(), xmp(), adobe(), app1(tiff(6)), sof())), 6);
  assert.equal(Imaging.readOrientation(jpeg(xmp(), app0(), sos(), app1(tiff(5)))), null, 'EXIF after the pixel data is not read');
});

test('files without usable EXIF report no orientation instead of guessing', () => {
  assert.equal(Imaging.readOrientation(jpeg(app0(), sof(), sos())), null);
  assert.equal(Imaging.readOrientation(jpeg(segment(0xe1, [1, 2, 3, 4, 5, 6, 7, 8]))), null);
  assert.equal(Imaging.readOrientation(jpeg(app1(tiff(0)))), null, 'orientation 0 is not a thing');
  assert.equal(Imaging.readOrientation(jpeg(app1(tiff(9)))), null);
  assert.equal(Imaging.readOrientation(jpeg(app1(tiff(6, { entries: [[0x0112, 2, 3, 0x363636]] })))), null, 'orientation is a SHORT');
  const truncated = jpeg(app1(tiff(6))).slice(0, 30);
  assert.equal(Imaging.readOrientation(truncated), null);
  assert.equal(Imaging.readOrientation(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])), null);
  assert.equal(Imaging.readOrientation(new Uint8Array([0xff, 0xd8, 0x00, 0x11, 0x22, 0x33, 0xff, 0xd9])), null);
  assert.equal(Imaging.readOrientation(new Uint8Array([0x89, 0x50, 0x4e, 0x47, ...new Array(40).fill(0)])), null, 'PNG has no orientation');
  assert.equal(Imaging.readOrientation(null), null);
});

test('an ArrayBuffer from file.arrayBuffer() works as well as a Uint8Array', () => {
  const file = jpeg(app0(), app1(tiff(8)), sof());
  const buffer = new ArrayBuffer(file.byteLength);
  new Uint8Array(buffer).set(file);
  assert.equal(Imaging.readOrientation(buffer), 8);
  const view = new Uint8Array(buffer, 0, file.byteLength);
  assert.equal(Imaging.readOrientation(view), 8);
});

test('raw pixel dimensions come from the file header', () => {
  assert.deepEqual(Imaging.readDimensions(jpeg(app0(), app1(tiff(6)), sof(0xc0, 4032, 3024))), { width: 4032, height: 3024 });
  assert.deepEqual(Imaging.readDimensions(jpeg(sof(0xc2, 6000, 4000), dht(), sos())), { width: 6000, height: 4000 }, 'progressive JPEG');
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13,
    0x49, 0x48, 0x44, 0x52, 0, 0, 0x0e, 0x10, 0, 0, 0x0a, 0xc0, 8, 6, 0, 0, 0]);
  assert.deepEqual(Imaging.readDimensions(png), { width: 3600, height: 2752 });
  assert.equal(Imaging.readDimensions(new Uint8Array([0x52, 0x49, 0x46, 0x46, ...new Array(40).fill(0)])), null, 'WebP is not claimed');
  assert.equal(Imaging.readDimensions(jpeg(app0(), sos(), sof())), null, 'dimensions live before the pixel data');
  assert.equal(Imaging.readDimensions(null), null);
});

/* ---------- orientation transforms ---------- */

const CORNERS = [[0, 0], [100, 0], [0, 50], [100, 50]];
const EXPECTED = {
  1: [[0, 0], [100, 0], [0, 50], [100, 50]],
  2: [[100, 0], [0, 0], [100, 50], [0, 50]],
  3: [[100, 50], [0, 50], [100, 0], [0, 0]],
  4: [[0, 50], [100, 50], [0, 0], [100, 0]],
  5: [[0, 0], [0, 100], [50, 0], [50, 100]],
  6: [[50, 0], [50, 100], [0, 0], [0, 100]],
  7: [[50, 100], [50, 0], [0, 100], [0, 0]],
  8: [[0, 100], [0, 0], [50, 100], [50, 0]],
};

test('every orientation moves the corners where EXIF says they belong', () => {
  for (let value = 1; value <= 8; value += 1) {
    const t = Imaging.orientationTransform(value, 100, 50);
    const mapped = CORNERS.map(([x, y]) => {
      const p = Imaging.mapPoint(t, x, y);
      return [p.x, p.y];
    });
    assert.deepEqual(mapped, EXPECTED[value], `orientation ${value}`);
    for (const [x, y] of mapped) {
      assert.ok(x >= 0 && x <= t.width && y >= 0 && y <= t.height, `orientation ${value} leaves the canvas`);
    }
  }
});

test('quarter turns swap the natural dimensions', () => {
  for (const value of [1, 2, 3, 4]) {
    const t = Imaging.orientationTransform(value, 4032, 3024);
    assert.deepEqual({ width: t.width, height: t.height }, { width: 4032, height: 3024 });
  }
  for (const value of [5, 6, 7, 8]) {
    const t = Imaging.orientationTransform(value, 4032, 3024);
    assert.deepEqual({ width: t.width, height: t.height }, { width: 3024, height: 4032 });
  }
  assert.equal(Imaging.orientationTransform(9, 100, 50), null);
  assert.equal(Imaging.orientationTransform(null, 100, 50), null);
});

/* ---------- who does the rotating ---------- */

test('a swapped display size proves the browser already rotated the photo', () => {
  assert.equal(Imaging.normalizationObserved({ width: 4032, height: 3024 }, { width: 3024, height: 4032 }, 6), true);
  assert.equal(Imaging.normalizationObserved({ width: 4032, height: 3024 }, { width: 4032, height: 3024 }, 6), false);
  assert.equal(Imaging.normalizationObserved({ width: 4032, height: 3024 }, { width: 4032, height: 3024 }, 2), null, 'a mirror proves nothing');
  assert.equal(Imaging.normalizationObserved({ width: 3000, height: 3000 }, { width: 3000, height: 3000 }, 8), null, 'a square proves nothing');
  assert.equal(Imaging.normalizationObserved(null, { width: 1, height: 1 }, 6), null);
});

test('rotation is only done by hand when the browser demonstrably did not', () => {
  assert.equal(Imaging.needsManualOrientation(6, false), true);
  assert.equal(Imaging.needsManualOrientation(2, false), true);
  assert.equal(Imaging.needsManualOrientation(6, true), false, 'no double rotation');
  assert.equal(Imaging.needsManualOrientation(6, null), false, 'an unknown browser is trusted');
  assert.equal(Imaging.needsManualOrientation(1, false), false, 'nothing to correct');
  assert.equal(Imaging.needsManualOrientation(null, false), false);
  assert.equal(Imaging.needsManualOrientation(9, false), false);
});

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Imaging = require('../src/image.js');

function plane(width, height, colorAt) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = colorAt(x, y);
      const at = (y * width + x) * 4;
      data[at] = r;
      data[at + 1] = g;
      data[at + 2] = b;
      data[at + 3] = 255;
    }
  }
  return data;
}

const size = 64;

test('a flat photo has nothing cut off', () => {
  const flat = plane(size, size, () => [128, 128, 128]);
  const result = Imaging.edgeRisk(flat, size, size);
  assert.deepEqual(result.edges, []);
  assert.deepEqual(result.inside, { sideways: 0, upright: 0 });
});

test('sensor noise alone does not produce a warning', () => {
  const noisy = plane(size, size, (x, y) => [(x + y) % 2 === 0 ? 128 : 129, 128, 128]);
  assert.deepEqual(Imaging.edgeRisk(noisy, size, size).edges, []);
});

test('an edge the crop actually cut is reported on that side only', () => {
  const leftCut = plane(size, size, (x) => (x < 2 ? [250, 250, 250] : [10, 10, 10]));
  assert.deepEqual(Imaging.edgeRisk(leftCut, size, size).edges, ['left']);

  const rightCut = plane(size, size, (x) => (x >= size - 2 ? [250, 250, 250] : [10, 10, 10]));
  assert.deepEqual(Imaging.edgeRisk(rightCut, size, size).edges, ['right']);

  const topCut = plane(size, size, (x, y) => (y < 2 ? [250, 250, 250] : [10, 10, 10]));
  assert.deepEqual(Imaging.edgeRisk(topCut, size, size).edges, ['top']);

  const bottomCut = plane(size, size, (x, y) => (y >= size - 2 ? [250, 250, 250] : [10, 10, 10]));
  assert.deepEqual(Imaging.edgeRisk(bottomCut, size, size).edges, ['bottom']);
});

test('detail in the middle of the crop is not reported, because that is the fold', () => {
  const middle = plane(size, size, (x) => (x < size / 2 ? [250, 250, 250] : [10, 10, 10]));
  assert.deepEqual(Imaging.edgeRisk(middle, size, size).edges, []);
});

test('a smooth gradient is not a cut-off', () => {
  const gradient = plane(size, size, (x) => [x * 4, x * 4, x * 4]);
  assert.deepEqual(Imaging.edgeRisk(gradient, size, size).edges, []);
});

test('a subject clipped at one side is found even when it covers only part of it', () => {
  const clipped = plane(size, size, (x, y) => {
    if (x < 3 && y >= 20 && y < 40) return [10, 10, 10];
    return [180, 180, 180];
  });
  const result = Imaging.edgeRisk(clipped, size, size);
  assert.deepEqual(result.edges, ['left']);
});

test('the band scales with the sample but stays small', () => {
  assert.equal(Imaging.edgeRisk(plane(64, 64, () => [0, 0, 0]), 64, 64).band, 3);
  assert.equal(Imaging.edgeRisk(plane(256, 384, () => [0, 0, 0]), 256, 384).band, 12);
  assert.equal(Imaging.edgeRisk(plane(16, 16, () => [0, 0, 0]), 16, 16).band, 2);
});

test('degenerate samples are refused instead of throwing', () => {
  assert.deepEqual(Imaging.edgeRisk(new Uint8ClampedArray(4), 1, 1).edges, []);
  assert.deepEqual(Imaging.edgeRisk(null, 64, 64).edges, []);
});

test('the thresholds are configurable', () => {
  const verticalStripes = plane(size, size, (x) => (x % 2 ? [255, 255, 255] : [0, 0, 0]));
  assert.deepEqual(Imaging.edgeRisk(verticalStripes, size, size).edges, [], 'busy everywhere is not a cut-off');
  assert.deepEqual(Imaging.edgeRisk(verticalStripes, size, size, { minRatio: 0.5 }).edges, ['left', 'right']);
  assert.deepEqual(Imaging.edgeRisk(verticalStripes, size, size, { floor: 1000 }).edges, [], 'nothing is busy enough');
});

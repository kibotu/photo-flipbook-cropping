const { test } = require('node:test');
const assert = require('node:assert/strict');
const Crop = require('../src/crop.js');

test('presets are small, unique and versionable', () => {
  assert.equal(Crop.PRESET_VERSION, 1);
  assert.ok(Crop.PRESETS.length >= 4);
  const ids = Crop.PRESETS.map((preset) => preset.id);
  assert.equal(new Set(ids).size, ids.length, 'preset ids must be unique');
  assert.ok(Crop.PRESETS.every((preset) => preset.label && preset.hint));
  assert.equal(Crop.presetById('print').ratio, 2 / 3);
  assert.equal(Crop.presetById('nope'), null);
});

test('a ratio matches its preset, custom sizes do not', () => {
  assert.equal(Crop.presetForRatio(0.6666666666666666).id, 'print');
  assert.equal(Crop.presetForRatio(1).id, 'square');
  assert.equal(Crop.presetForRatio(0.667), null);
  assert.deepEqual(Crop.customPreset(1163, 945), { id: 'custom', label: 'Custom', ratio: 1163 / 945, hint: '1163 : 945' });
  assert.equal(Crop.customPreset(0, 10), null);
  assert.equal(Crop.customPreset('abc', 10), null);
});

test('clamped crops always stay inside the image', () => {
  assert.deepEqual(Crop.clampCrop({ x: 0.2, y: 0.2, w: 0.5, h: 0.5 }), { x: 0.2, y: 0.2, w: 0.5, h: 0.5 });
  // Off the right and bottom edge: the rect slides back in, it never shrinks.
  assert.deepEqual(Crop.clampCrop({ x: 0.8, y: 0.9, w: 0.4, h: 0.4 }), { x: 0.6, y: 0.6, w: 0.4, h: 0.4 });
  // Bigger than the image: it is clipped to the image, not dropped.
  assert.deepEqual(Crop.clampCrop({ x: -0.2, y: -0.1, w: 1.4, h: 1.2 }), { x: 0, y: 0, w: 1, h: 1 });
  assert.deepEqual(Crop.clampCrop({ x: NaN, y: undefined, w: 0.5, h: 0.5 }), { x: 0, y: 0, w: 0.5, h: 0.5 });
  assert.deepEqual(Crop.clampCrop(null), { x: 0, y: 0, w: 0, h: 0 });
});

test('screen rect and normalized crop round-trip exactly', () => {
  const canvas = { left: 40, top: 25, width: 800, height: 600 };
  const box = { left: 240, top: 175, width: 400, height: 300 };
  const crop = Crop.cropFromBox(box, canvas);
  assert.deepEqual(crop, { x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
  assert.deepEqual(Crop.boxFromCrop(crop, canvas), box);
  assert.equal(Crop.cropFromBox(box, { left: 0, top: 0, width: 0, height: 0 }), null);
});

test('output dimensions are deterministic', () => {
  assert.deepEqual(Crop.scaleToFit(4000, 3000, 3500), { w: 3500, h: 2625 });
  assert.deepEqual(Crop.scaleToFit(1000, 2000, 1500), { w: 750, h: 1500 });
  assert.deepEqual(Crop.scaleToFit(800, 600, 3500), { w: 800, h: 600 });
  assert.deepEqual(Crop.scaleToFit(800, 600, Infinity), { w: 800, h: 600 });
  assert.deepEqual(Crop.scaleToFit(800, 600, 0), { w: 800, h: 600 });
  assert.deepEqual(Crop.scaleToFit(0.4, 0.2, 3500), { w: 1, h: 1 });
});

test('cropPlan reproduces a full-image export at the capped size', () => {
  const plan = Crop.cropPlan({ x: 0, y: 0, w: 1, h: 1 }, 4000, 3000, 0, 3500);
  assert.equal(plan.width, 3500);
  assert.equal(plan.height, 2625);
  assert.equal(plan.rotated, false);
  assert.equal(plan.offsetX, 0);
  assert.equal(plan.offsetY, 0);
  assert.equal(plan.scale, 3500 / 4000);
});

test('cropPlan swaps dimensions for a quarter turn', () => {
  const plan = Crop.cropPlan({ x: 0, y: 0, w: 1, h: 1 }, 4000, 3000, -90, 3500);
  assert.equal(plan.rotated, true);
  assert.deepEqual({ w: plan.width, h: plan.height }, { w: 2625, h: 3500 });

  // Half the width and height, centred: the offsets are measured from the image centre.
  const centre = Crop.cropPlan({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 }, 4000, 3000, 0, 3500);
  assert.deepEqual({ w: centre.width, h: centre.height }, { w: 2000, h: 1500 });
  assert.equal(centre.offsetX, 0);
  assert.equal(centre.offsetY, 0);

  const corner = Crop.cropPlan({ x: 0, y: 0, w: 0.5, h: 0.5 }, 4000, 3000, 0, 3500);
  assert.equal(corner.offsetX, -1000);
  assert.equal(corner.offsetY, -750);
  assert.equal(corner.scale, 1);

  assert.equal(Crop.cropPlan({ x: 0, y: 0, w: 0, h: 0.5 }, 4000, 3000, 0, 3500), null);
  // An out-of-bounds crop is pulled back inside instead of exporting garbage.
  assert.equal(Crop.cropPlan({ x: 0.9, y: 0.9, w: 0.5, h: 0.5 }, 1000, 1000, 0, 3500).width, 500);
});

test('an unframed photo gets the largest centred crop of the chosen ratio', () => {
  // 3:2 photo, 2:3 crop: the whole height, a third of the width, centred.
  assert.deepEqual(Crop.centeredCrop(2 / 3, 3000, 2000), { x: (1 - 4 / 9) / 2, y: 0, w: 4 / 9, h: 1 });
  // 1:1 photo, 2:3 crop.
  assert.deepEqual(Crop.centeredCrop(2 / 3, 1000, 1000), { x: (1 - 2 / 3) / 2, y: 0, w: 2 / 3, h: 1 });
  // Wide crop on a tall photo: the whole width, a quarter of the height.
  assert.deepEqual(Crop.centeredCrop(2, 1000, 2000), { x: 0, y: 0.375, w: 1, h: 0.25 });
  // Free ratio keeps the whole photo.
  assert.deepEqual(Crop.centeredCrop(0, 1000, 2000), { x: 0, y: 0, w: 1, h: 1 });
  assert.deepEqual(Crop.centeredCrop(2 / 3, 0, 2000), { x: 0, y: 0, w: 1, h: 1 });

  // The centred crop really has the requested shape.
  const crop = Crop.centeredCrop(2 / 3, 4032, 3024);
  const plan = Crop.cropPlan(crop, 4032, 3024, 0, Infinity);
  assert.ok(Math.abs(plan.width / plan.height - 2 / 3) < 0.01);
});

test('state signatures follow the frame, not the preview zoom', () => {
  const base = { x: 0.1, y: 0.2, w: 0.5, h: 0.5, zoom: 1, rotate: 0, scaleX: 1, ratio: 2 / 3 };
  assert.equal(Crop.signature(base), Crop.signature({ ...base, x: 0.100001 }), 'sub-pixel noise is not an edit');
  assert.notEqual(Crop.signature(base), Crop.signature({ ...base, x: 0.11 }));
  assert.notEqual(Crop.signature(base), Crop.signature({ ...base, rotate: 90 }));
  assert.notEqual(Crop.signature(base), Crop.signature({ ...base, scaleX: -1 }));
  assert.equal(Crop.signature(base), Crop.signature({ ...base, zoom: 1.7 }), 'zoom cannot change the export');

  // The app saves { crop, rotate, ... }; the geometry tests pass the box directly.
  const saved = { crop: { x: 0.1, y: 0.2, w: 0.5, h: 0.5 }, rotate: 90, scaleX: -1, ratio: 2 / 3 };
  assert.equal(Crop.signature(saved), Crop.signature({ x: 0.1, y: 0.2, w: 0.5, h: 0.5, rotate: 90, scaleX: -1, ratio: 2 / 3 }));
  assert.notEqual(Crop.signature(saved), Crop.signature({ x: 0.2, y: 0.2, w: 0.5, h: 0.5, rotate: 90, scaleX: -1, ratio: 2 / 3 }));
  assert.equal(Crop.signature(null), '');
});

test('crop state is independent per photo and survives re-selecting the same files', () => {
  const saved = Crop.store();
  const a = { name: 'DSC_0102.JPG', size: 100, lastModified: 1 };
  const b = { name: 'DSC_0102.JPG', size: 240, lastModified: 2 };
  assert.notEqual(Crop.fileKey(a), Crop.fileKey(b), 'same name, different photo');

  saved.save(Crop.fileKey(a), { x: 0.2, y: 0.2, w: 0.5, h: 0.5 });
  assert.equal(saved.size(), 1);
  assert.deepEqual(saved.load(Crop.fileKey(a)), { x: 0.2, y: 0.2, w: 0.5, h: 0.5 });
  assert.equal(saved.load(Crop.fileKey(b)), null);
  saved.save(Crop.fileKey(a), { x: 0.3, y: 0.2, w: 0.5, h: 0.5 });
  assert.equal(saved.size(), 1, 'updating a photo replaces its state');
  assert.equal(saved.load(Crop.fileKey(a)).x, 0.3);
  saved.clear();
  assert.equal(saved.load(Crop.fileKey(a)), null);
});

test('undo and redo walk the stack and stop at both ends', () => {
  const history = Crop.history();
  const at = (x) => ({ x, y: 0, w: 0.5, h: 0.5, zoom: 1, rotate: 0, scaleX: 1, ratio: 0 });
  assert.equal(history.canUndo(), false);
  assert.equal(history.undo(), null);

  history.push(at(0));
  history.push(at(0.1));
  history.push(at(0.2));
  assert.equal(history.size(), 3);

  assert.deepEqual(history.undo(), at(0.1));
  assert.deepEqual(history.undo(), at(0));
  assert.equal(history.undo(), null, 'reset state is the floor');
  assert.deepEqual(history.redo(), at(0.1));
  assert.deepEqual(history.redo(), at(0.2));
  assert.equal(history.redo(), null);
  assert.equal(history.canRedo(), false);
});

test('a push after an undo discards the redo branch', () => {
  const history = Crop.history();
  const at = (x) => ({ x, y: 0, w: 0.5, h: 0.5, zoom: 1, rotate: 0, scaleX: 1, ratio: 0 });
  history.push(at(0));
  history.push(at(0.1));
  history.push(at(0.2));
  history.undo();
  history.push(at(0.9));
  assert.equal(history.size(), 3);
  assert.equal(history.canRedo(), false);
  assert.deepEqual(history.undo(), at(0.1));
});

test('a late re-push of a restored frame does not grow the history', () => {
  const history = Crop.history();
  const at = (x, zoom) => ({ x, y: 0, w: 0.5, h: 0.5, zoom, rotate: 0, scaleX: 1, ratio: 0 });
  history.push(at(0, 1));
  history.push(at(0.1, 1));
  history.push(at(0.2, 1));

  assert.deepEqual(history.undo(), at(0.1, 1));
  // Cropper answers the restore with its own crop event a frame later, zoom clamped.
  assert.equal(history.push(at(0.1, 1.4)), false, 'the same frame is not a new edit');
  assert.equal(history.size(), 3);
  assert.equal(history.canRedo(), true, 'the redo branch survived the restore');
  assert.deepEqual(history.redo(), at(0.2, 1));
});

test('a restored frame is corrected in its own slot, not pushed on top', () => {
  const history = Crop.history();
  const at = (y) => ({ x: 0, y, w: 1, h: 0.84, zoom: 0.2, rotate: 0, scaleX: 1, ratio: 2 / 3 });
  history.push(at(0.08));
  history.push(at(0.4));
  history.push(at(0.6));

  assert.deepEqual(history.undo(), at(0.4));
  // Cropper clamped the restore: the frame on screen is 0.44, not 0.4.
  assert.equal(history.replace(at(0.44)), true);
  assert.equal(history.size(), 3, 'no frame was inserted');
  assert.equal(history.canRedo(), true, 'the redo branch survived');
  assert.deepEqual(history.current(), at(0.44));
  assert.deepEqual(history.redo(), at(0.6));
  assert.deepEqual(history.undo(), at(0.44));
  assert.equal(history.replace(at(0.44)), false, 'the same frame is not a correction');
  assert.equal(Crop.history().replace(at(0.1)), false, 'nothing to replace before the first push');
});

test('history ignores no-op edits and stays bounded', () => {
  const history = Crop.history(5);
  const at = (x) => ({ x, y: 0, w: 0.5, h: 0.5, zoom: 1, rotate: 0, scaleX: 1, ratio: 0 });
  history.push(at(0));
  assert.equal(history.push(at(0)), false, 'the same state is not an edit');
  assert.equal(history.size(), 1);

  for (let i = 1; i <= 20; i += 1) history.push(at(i / 100));
  assert.equal(history.size(), 5, 'history is capped');
  assert.equal(history.canUndo(), true);
  assert.deepEqual(history.current(), at(0.2));
  history.clear();
  assert.equal(history.size(), 0);
  assert.equal(history.current(), null);
  assert.equal(history.push(null), false);
});

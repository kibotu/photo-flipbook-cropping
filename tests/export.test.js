const { test } = require('node:test');
const assert = require('node:assert/strict');
const Export = require('../src/export.js');

test('the defaults are the ones the tool has always used', () => {
  const options = Export.normalize();
  assert.deepEqual(options, { format: 'jpeg', quality: 0.94, maxSize: 3500, suffix: '-flipbook' });
  assert.deepEqual(Export.normalize({}), Export.DEFAULTS);
  assert.deepEqual(Object.keys(Export.FORMATS), ['jpeg', 'png', 'webp']);
  assert.deepEqual(Export.MAX_SIZES.map((size) => size.value), [1500, 2500, 3500, 0]);
});

test('formats are accepted in the shapes a UI hands over', () => {
  assert.equal(Export.normalize({ format: 'jpg' }).format, 'jpeg');
  assert.equal(Export.normalize({ format: 'PNG' }).format, 'png');
  assert.equal(Export.normalize({ format: 'image/webp' }).format, 'webp');
  assert.equal(Export.normalize({ format: 'tiff' }).format, 'jpeg', 'unknown formats fall back');
  assert.equal(Export.normalize({ format: '' }).format, 'jpeg');
  assert.equal(Export.FORMATS.jpeg.extension, 'jpg');
  assert.equal(Export.FORMATS.jpeg.mime, 'image/jpeg');
});

test('quality is normalised to what canvas wants, inside the honest range', () => {
  assert.equal(Export.normalize({ quality: 94 }).quality, 0.94);
  assert.equal(Export.normalize({ quality: 0.94 }).quality, 0.94);
  assert.equal(Export.normalize({ quality: '85' }).quality, 0.85);
  assert.equal(Export.normalize({ quality: 40 }).quality, Export.QUALITY_MIN, 'no lossy surprises');
  assert.equal(Export.normalize({ quality: 100 }).quality, 1);
  assert.equal(Export.normalize({ quality: 'nonsense' }).quality, Export.DEFAULTS.quality);
  assert.equal(Export.normalize({ quality: null }).quality, Export.DEFAULTS.quality);
  assert.equal(Export.qualityLabel(94), '94%');
  assert.equal(Export.qualityLabel(0.8), '80%');
});

test('maximum dimensions: a cap, or none at all', () => {
  assert.equal(Export.normalize({ maxSize: 1500 }).maxSize, 1500);
  assert.equal(Export.normalize({ maxSize: '2500' }).maxSize, 2500);
  assert.equal(Export.normalize({ maxSize: 'original' }).maxSize, 0);
  assert.equal(Export.normalize({ maxSize: 0 }).maxSize, 0);
  assert.equal(Export.normalize({ maxSize: -10 }).maxSize, Export.DEFAULTS.maxSize);
  assert.equal(Export.normalize({ maxSize: 'sideways' }).maxSize, Export.DEFAULTS.maxSize);
});

test('filename parts are made safe for Windows without mangling the photo name', () => {
  assert.equal(Export.baseName('DSC_0102.JPG'), 'DSC_0102');
  assert.equal(Export.baseName('Bild gescannt 30_12_2005 um 17_54.jpg'), 'Bild gescannt 30_12_2005 um 17_54');
  assert.equal(Export.baseName('Goldene.Hochzeit.2005.png'), 'Goldene.Hochzeit.2005');
  assert.equal(Export.baseName('no extension'), 'no extension');
  assert.equal(Export.baseName('trailing.'), 'trailing');
  assert.equal(Export.baseName('weird<>:"/\\|?*.jpg'), 'weird', 'illegal characters are gone');
  assert.equal(Export.baseName(''), 'photo');
  assert.equal(Export.baseName(null), 'photo');
  assert.equal(Export.baseName('x'.repeat(200)).length, 80);
  assert.equal(Export.normalize({ suffix: '-print<>:' }).suffix, '-print');
  assert.equal(Export.normalize({ suffix: '' }).suffix, '', 'an empty suffix is a decision, not a mistake');
  assert.equal(Export.normalize({ suffix: '-a very long suffix '.repeat(4) }).suffix.length, 40);
});

test('batch names stay unique, including the case-insensitive way Windows thinks', () => {
  const taken = new Set();
  assert.equal(Export.fileName('DSC_0102', '-flipbook', 'jpeg', taken), 'DSC_0102-flipbook.jpg');
  assert.equal(Export.fileName('DSC_0102', '-flipbook', 'jpeg', taken), 'DSC_0102-flipbook-2.jpg');
  assert.equal(Export.fileName('DSC_0102', '-flipbook', 'jpeg', taken), 'DSC_0102-flipbook-3.jpg');
  assert.equal(Export.fileName('dsc_0102', '-flipbook', 'jpeg', taken), 'dsc_0102-flipbook-4.jpg');
  assert.equal(Export.fileName('photo', '', 'png', taken), 'photo.png');
  assert.equal(Export.fileName('photo', '', 'png', taken), 'photo-2.png');
  assert.equal(Export.fileName('Bild gescannt 30_12_2005 um 17_54', '-flipbook', 'webp', taken), 'Bild gescannt 30_12_2005 um 17_54-flipbook.webp');
  assert.equal(Export.fileName('x', '', 'jpeg', null), 'x.jpg', 'without a taken set nothing is remembered');
});

test('a retry re-exports what failed or changed and leaves the rest alone', () => {
  const batch = Export.batch();
  assert.equal(batch.needs('a', 'crop-1'), true, 'never exported');
  batch.mark('a', 'crop-1');
  assert.equal(batch.needs('a', 'crop-1'), false, 'already has this exact crop');
  assert.equal(batch.needs('a', 'crop-2'), true, 'the crop moved, so the export is stale');

  batch.mark('a', 'crop-2');
  batch.markFailed('b');
  assert.equal(batch.needs('b', 'crop-1'), true, 'a failure is retried');
  batch.mark('b', 'crop-1');
  assert.equal(batch.needs('b', 'crop-1'), false, 'the retry worked');

  batch.skip('c');
  assert.equal(batch.needs('c', 'crop-1'), false);
  assert.equal(batch.isSkipped('c'), true);
  batch.skip('c', false);
  assert.equal(batch.needs('c', 'crop-1'), true);

  assert.deepEqual(batch.summary(), { exported: 2, failed: 0, skipped: 0 });
  batch.skip('d');
  batch.markFailed('e');
  assert.deepEqual(batch.summary(), { exported: 2, failed: 1, skipped: 1 });
  batch.clear();
  assert.deepEqual(batch.summary(), { exported: 0, failed: 0, skipped: 0 });
});

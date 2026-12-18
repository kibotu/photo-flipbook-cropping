const { test } = require('node:test');
const assert = require('node:assert/strict');
const Zip = require('../src/zip.js');

const text = new TextEncoder();

test('crc32 matches the published check values', () => {
  assert.equal(Zip.crc32(text.encode('123456789')), 0xcbf43926);
  assert.equal(Zip.crc32(new Uint8Array(0)), 0);
  assert.equal(Zip.crc32(text.encode('a')), 0xe8b7be43);
});

test('entry names cannot escape the folder the archive extracts into', () => {
  assert.equal(Zip.safeName('../../evil.png'), 'evil.png');
  assert.equal(Zip.safeName('a/../../b.jpg'), 'a/b.jpg');
  assert.equal(Zip.safeName('/etc/passwd'), 'etc/passwd');
  assert.equal(Zip.safeName('..\\..\\evil.png'), 'evil.png');
  assert.equal(Zip.safeName('a/./b/c.jpg'), 'a/b/c.jpg');
  assert.equal(Zip.safeName('..'), '');
  assert.equal(Zip.safeName('bad\u0007name.jpg'), 'badname.jpg');
  assert.equal(Zip.safeName('ü ä.jpg'), 'ü ä.jpg');
});

/** A reader small enough to trust, big enough to prove the archive is a real ZIP. */
async function readArchive(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const decode = new TextDecoder();

  let eocd = -1;
  for (let at = bytes.length - 22; at >= 0 && at >= bytes.length - 100; at -= 1) {
    if (view.getUint32(at, true) === 0x06054b50) {
      eocd = at;
      break;
    }
  }
  assert.ok(eocd >= 0, 'end of central directory record');
  const count = view.getUint16(eocd + 10, true);
  const directoryOffset = view.getUint32(eocd + 16, true);
  assert.equal(eocd, directoryOffset + view.getUint32(eocd + 12, true), 'the directory sits before the footer');

  const entries = [];
  let at = directoryOffset;
  for (let i = 0; i < count; i += 1) {
    assert.equal(view.getUint32(at, true), 0x02014b50, 'central directory signature');
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const extra = view.getUint16(at + 30, true);
    const comment = view.getUint16(at + 32, true);
    const localOffset = view.getUint32(at + 42, true);
    const name = decode.decode(bytes.subarray(at + 46, at + 46 + nameLength));

    assert.equal(view.getUint32(localOffset, true), 0x04034b50, `local header for ${name}`);
    assert.equal(view.getUint16(localOffset + 8, true), method, `method for ${name}`);
    assert.equal(view.getUint32(localOffset + 14, true), crc, `crc in the local header for ${name}`);
    const dataAt = localOffset + 30 + view.getUint16(localOffset + 26, true) + view.getUint16(localOffset + 28, true);
    const data = bytes.subarray(dataAt, dataAt + size);
    assert.equal(Zip.crc32(data), crc, `stored bytes of ${name} match their crc`);
    entries.push({ name, method, data });
    at += 46 + nameLength + extra + comment;
  }
  assert.equal(at, eocd, 'the directory entries fill the directory');
  return entries;
}

test('an empty archive is still a valid archive', async () => {
  const blob = await Zip.create([], { date: new Date(2026, 0, 18, 12, 0, 0) });
  assert.equal(blob.type, 'application/zip');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  assert.equal(bytes.length, 22);
  assert.deepEqual(await readArchive(blob), []);
});

test('entries round-trip: names, sizes and bytes', async () => {
  const date = new Date(2026, 0, 18, 12, 30, 4);
  const blob = await Zip.create([
    { name: 'photo-flipbook.jpg', data: text.encode('the first photo') },
    { name: 'Bild gescannt 30_12_2005 um 17_54.png', data: text.encode('x') },
    { name: 'nested/second.webp', data: new Uint8Array([0, 1, 2, 255, 254]) },
    { name: '../../escaped.jpg', data: text.encode('never outside') },
  ], { date });

  const entries = await readArchive(blob);
  assert.deepEqual(entries.map((entry) => entry.name), [
    'photo-flipbook.jpg',
    'Bild gescannt 30_12_2005 um 17_54.png',
    'nested/second.webp',
    'escaped.jpg',
  ]);
  assert.equal(entries[0].data.byteLength, 'the first photo'.length);
  assert.equal(new TextDecoder().decode(entries[0].data), 'the first photo');
  assert.deepEqual([...entries[2].data], [0, 1, 2, 255, 254]);
  assert.deepEqual([...entries[3].data], [...text.encode('never outside')]);
  assert.ok(entries.every((entry) => entry.method === 0), 'stored, not deflated');
});

test('Blobs are used as-is, so a batch is streamed instead of buffered', async () => {
  const big = new Blob([new Uint8Array(1 << 20).fill(7)], { type: 'image/jpeg' });
  const blob = await Zip.create([{ name: 'big.jpg', data: big }], { date: new Date(2026, 0, 18) });
  const [entry] = await readArchive(blob);
  assert.equal(entry.name, 'big.jpg');
  assert.equal(entry.data.byteLength, 1 << 20);
  assert.ok(entry.data[0] === 7 && entry.data[(1 << 20) - 1] === 7);
});

test('the same input and the same clock produce the same archive', async () => {
  const date = new Date(2026, 0, 18, 9, 5, 2);
  const entries = [{ name: 'a.jpg', data: text.encode('same') }, { name: 'b.jpg', data: text.encode('same too') }];
  const first = new Uint8Array(await (await Zip.create(entries, { date })).arrayBuffer());
  const second = new Uint8Array(await (await Zip.create(entries, { date })).arrayBuffer());
  assert.deepEqual([...first], [...second]);
});

test('bad entry data is refused, not silently written as an empty file', async () => {
  await assert.rejects(() => Zip.create([{ name: 'x.jpg', data: 'not bytes' }]), TypeError);
});

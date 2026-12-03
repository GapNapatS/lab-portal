// Fill & Sign (row 12b): the pure part (date formats, page-coordinate mapping, flattening onto a PDF). No database.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const PDFLib = require(path.join(root, 'vendor', 'pdf-lib-1.17.1.min.js'));
const fontkit = require(path.join(root, 'vendor', 'fontkit-1.1.1.umd.min.js'));
const FS = require(path.join(root, 'fillsign.js'));
const fontBytes = new Uint8Array(fs.readFileSync(path.join(root, 'vendor', 'Sarabun-Regular.ttf')));
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));

// a 3-page test PDF: page 1 plain, page 2 rotated 90, page 3 with an offset crop box
async function sample() {
  const { PDFDocument, degrees } = PDFLib, d = await PDFDocument.create();
  d.addPage([612, 792]); const p2 = d.addPage([612, 792]); p2.setRotation(degrees(90));
  const p3 = d.addPage([612, 792]); p3.setCropBox(50, 100, 400, 500);
  return new Uint8Array(await d.save());
}
const contentLen = async (bytes, i) => { const d = await PDFLib.PDFDocument.load(bytes); const c = d.getPage(i).node.Contents(); return c ? (c.contents ? c.contents.length : c.size()) : 0; };

test('FS1 date formats: English, dd/mm/yyyy and Thai Buddhist year, in Bangkok time', () => {
  const d = new Date('2026-12-03T05:00:00Z');
  assert.equal(FS.formatDate(d, 'en'), '3 Dec 2026');
  assert.equal(FS.formatDate(d, 'dmy'), '03/12/2026');
  assert.equal(FS.formatDate(d, 'th'), '3 ธันวาคม 2569');
  // 17:30 UTC on 31 Dec is already 1 Jan in Bangkok
  assert.equal(FS.formatDate(new Date('2026-12-31T17:30:00Z'), 'en'), '1 Jan 2027');
});

test('FS2 mapPoint turns a point on the displayed page into PDF space for every rotation and crop box', () => {
  const box = { cx: 0, cy: 0, cw: 600, ch: 800 };
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' vs ' + b);
  let r = FS.mapPoint({ ...box, rot: 0 }, 100, 50); near(r.x, 100); near(r.y, 750);
  r = FS.mapPoint({ ...box, rot: 90 }, 100, 50); near(r.x, 50); near(r.y, 100);        // displayed is 800 wide x 600 tall
  r = FS.mapPoint({ ...box, rot: 180 }, 100, 50); near(r.x, 500); near(r.y, 50);
  r = FS.mapPoint({ ...box, rot: 270 }, 100, 50); near(r.x, 550); near(r.y, 700);
  r = FS.mapPoint({ cx: 50, cy: 100, cw: 400, ch: 500, rot: 0 }, 0, 0); near(r.x, 50); near(r.y, 600);   // top-left of the crop box
  assert.deepEqual(FS.displaySize({ ...box, rot: 90 }), { w: 800, h: 600 });
  assert.deepEqual(FS.displaySize({ ...box, rot: 0 }), { w: 600, h: 800 });
});

test('FS3 stamp puts items on the pages they belong to and leaves the others byte-for-byte alone', async () => {
  const src = await sample();
  const out = await FS.stamp(PDFLib, fontkit, src, [
    { t: 'text', p: 0, x: 0.1, y: 0.1, fs: 0.03, s: 'Hello' },
    { t: 'check', p: 0, x: 0.5, y: 0.5, w: 0.04 },
    { t: 'cross', p: 2, x: 0.5, y: 0.5, w: 0.04 },
    { t: 'dot', p: 2, x: 0.3, y: 0.3, w: 0.04 },
    { t: 'line', p: 2, x: 0.3, y: 0.6, w: 0.2 },
    { t: 'sig', p: 2, x: 0.7, y: 0.8, w: 0.2 }], { fontBytes, sigBytes: PNG });
  const d = await PDFLib.PDFDocument.load(out);
  assert.equal(d.getPageCount(), 3);
  assert.ok(await contentLen(out, 0) > await contentLen(src, 0), 'page 1 gained content');
  assert.equal(await contentLen(out, 1), await contentLen(src, 1), 'page 2 untouched');
  assert.ok(await contentLen(out, 2) > await contentLen(src, 2), 'page 3 gained content');
});

test('FS4 Thai and English text embed Sarabun and the file reloads; empty text stamps nothing', async () => {
  const src = await sample();
  const out = await FS.stamp(PDFLib, fontkit, src, [
    { t: 'text', p: 0, x: 0.1, y: 0.1, fs: 0.03, s: 'ชื่อ-นามสกุล สมชาย ใจดี Somchai 12/3/2569' },
    { t: 'text', p: 1, x: 0.1, y: 0.2, fs: 0.03, s: 'ที่ ผู้ ปั้น\nsecond line' },
    { t: 'text', p: 1, x: 0.1, y: 0.5, fs: 0.03, s: '   ' }], { fontBytes });
  const d = await PDFLib.PDFDocument.load(out);
  assert.equal(d.getPageCount(), 3);
  assert.ok(out.length > src.length + 1000, 'font embedded');
  const same = await FS.stamp(PDFLib, fontkit, src, [{ t: 'text', p: 0, x: 0.1, y: 0.1, fs: 0.03, s: '' }], { fontBytes });
  assert.equal(await contentLen(same, 0), await contentLen(src, 0));
});

test('FS5 a character the font lacks (emoji) does not break signing', async () => {
  const out = await FS.stamp(PDFLib, fontkit, await sample(), [{ t: 'text', p: 0, x: 0.1, y: 0.1, fs: 0.03, s: 'ok 😀 done' }], { fontBytes });
  assert.equal((await PDFLib.PDFDocument.load(out)).getPageCount(), 3);
});

test('FS6 no items: the PDF comes back valid with the same pages', async () => {
  const out = await FS.stamp(PDFLib, fontkit, await sample(), [], { fontBytes });
  assert.equal((await PDFLib.PDFDocument.load(out)).getPageCount(), 3);
});

test('FS7 undo history keeps at most 100 steps and restores exact copies', () => {
  const h = FS.history(100);
  let items = [];
  for (let i = 0; i < 120; i++) { h.push(items); items = items.concat([{ t: 'dot', p: 0, x: 0, y: 0, w: .01, n: i }]); }
  assert.equal(h.size(), 100);
  const back = h.undo(items); assert.equal(back.length, 119);
  items.push({ extra: 1 }); assert.equal(back.length, 119, 'a restored copy is not the live array');
  const empty = FS.history(5); assert.equal(empty.undo([1]), null);
});

test('FS8 a line with Thai vowel/tone marks goes through the raster callback as a picture; plain lines stay text', async () => {
  const calls = [];
  const raster = async (ln, size, drop) => { calls.push([ln, size, drop]); return { png: PNG, w: 50, pad: 5 }; };
  const out = await FS.stamp(PDFLib, fontkit, await sample(), [
    { t: 'text', p: 0, x: 0.1, y: 0.1, fs: 0.03, s: 'plain line\nที่ ผู้ ปั้น' },
    { t: 'text', p: 1, x: 0.1, y: 0.1, fs: 0.03, s: 'ชื่อ' }], { fontBytes, raster });
  assert.deepEqual(calls.map(c => c[0]), ['ที่ ผู้ ปั้น', 'ชื่อ']);
  assert.ok(calls[0][2] > 0.5 && calls[0][2] < 1.2, 'baseline drop passed');
  assert.equal((await PDFLib.PDFDocument.load(out)).getPageCount(), 3);
});

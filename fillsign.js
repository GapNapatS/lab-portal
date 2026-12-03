// Fill & Sign for signature requests (row 12b): the parts that need no screen. Used by app.js (browser) and tests/fillsign.test.js (node).
// An item sits on the DISPLAYED page (after /Rotate, inside the crop box), as fractions of its width and height:
//   text  {t,p,x,y,fs,s}  x,y = top-left of the text box, fs = font size as a fraction of the page width, s = the text (may hold line breaks)
//   check | cross | dot | line  {t,p,x,y,w}  x,y = centre, w = size as a fraction of the page width
//   sig   {t,p,x,y,w}  centre and width of the signature picture
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(); else root.FillSign = factory(); })(typeof self !== 'undefined' ? self : this, function () {
  const LINE = 1.2;                       // line spacing in em, the same in the page overlay and in the PDF
  const DATE_FORMATS = [['en', '3 Dec 2026'], ['dmy', '03/12/2026'], ['th', '3 ธันวาคม 2569']];

  // today (or d) in Bangkok time, three ways
  function formatDate(d, fmt) {
    const o = (loc, opt) => new Intl.DateTimeFormat(loc, { timeZone: 'Asia/Bangkok', ...opt }).format(d);
    if (fmt === 'dmy') return o('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
    if (fmt === 'th') return o('th-TH-u-ca-buddhist-nu-latn', { day: 'numeric', month: 'long', year: 'numeric' });
    return o('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  // box = { cx, cy, cw, ch, rot }: the page's crop box origin and size in PDF points, and its /Rotate (0, 90, 180, 270)
  const displaySize = (b) => (b.rot === 90 || b.rot === 270) ? { w: b.ch, h: b.cw } : { w: b.cw, h: b.ch };
  // (u, v) = points right of and below the top-left corner of the page as it is DISPLAYED  →  PDF user space
  function mapPoint(b, u, v) {
    let x, y;
    if (b.rot === 90) { x = v; y = u; }
    else if (b.rot === 180) { x = b.cw - u; y = v; }
    else if (b.rot === 270) { x = b.cw - v; y = b.ch - u; }
    else { x = u; y = b.ch - v; }
    return { x: b.cx + x, y: b.cy + y };
  }

  // shapes drawn on the page overlay (as SVG) and in the PDF (as lines and circles) come from this one table: points in units of the item's size, centre = 0,0, y down
  const SHAPES = {
    check: { lines: [[[-0.40, 0.02], [-0.12, 0.30]], [[-0.12, 0.30], [0.42, -0.32]]], stroke: 0.12 },
    cross: { lines: [[[-0.38, -0.38], [0.38, 0.38]], [[-0.38, 0.38], [0.38, -0.38]]], stroke: 0.12 },
    line: { lines: [[[-0.5, 0], [0.5, 0]]], stroke: 0.03 },
    dot: { circle: 0.3 },
  };

  const THAI_MARKS = /[ัิ-ฺ็-๎]/;
  const keepGlyphs = (font, s) => { const f = font.embedder && font.embedder.font; if (!f || !f.hasGlyphForCodePoint) return s;
    return Array.from(s).filter(ch => ch === '\n' || f.hasGlyphForCodePoint(ch.codePointAt(0))).join(''); };
  // where the baseline sits below the top of a line box that is `LINE` em tall
  const baselineDrop = (font) => { const f = font.embedder && font.embedder.font; if (!f) return 0.9;
    const asc = f.ascent / f.unitsPerEm, desc = -f.descent / f.unitsPerEm; return (LINE - (asc + desc)) / 2 + asc; };

  // flatten every item onto the PDF and return the new bytes
  async function stamp(PDFLib, fontkit, bytes, items, opt = {}) {
    const { PDFDocument, rgb, degrees } = PDFLib, doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const texts = items.filter(i => i.t === 'text' && /\S/.test(i.s || ''));
    let font = null, sig = null; const ink = rgb(0.05, 0.05, 0.1);
    if (texts.length) { doc.registerFontkit(fontkit); font = await doc.embedFont(opt.fontBytes, { subset: false }); }
    if (items.some(i => i.t === 'sig')) sig = await doc.embedPng(opt.sigBytes);
    const pages = doc.getPages();
    for (const it of items) {
      const page = pages[it.p]; if (!page) continue;
      const cb = page.getCropBox(), rot = ((page.getRotation().angle % 360) + 360) % 360;
      const b = { cx: cb.x, cy: cb.y, cw: cb.width, ch: cb.height, rot }, D = displaySize(b), at = (u, v) => mapPoint(b, u, v);
      if (it.t === 'text') {
        if (!/\S/.test(it.s || '')) continue;
        const size = it.fs * D.w, drop = baselineDrop(font), lines = keepGlyphs(font, it.s).split('\n');
        for (let k = 0; k < lines.length; k++) { const ln = lines[k]; if (!ln) continue;
          if (opt.raster && THAI_MARKS.test(ln)) {   // pdf-lib does not place Thai vowel and tone marks: the browser draws the line as a picture instead
            const r = await opt.raster(ln, size, drop); if (r) { const img = await doc.embedPng(r.png), h = LINE * size, p = at(it.x * D.w, it.y * D.h + k * LINE * size + h);
              page.drawImage(img, { x: p.x, y: p.y, width: r.w, height: h + r.pad, rotate: degrees(rot) }); continue; } }
          const p = at(it.x * D.w, it.y * D.h + (k * LINE + drop) * size);
          page.drawText(ln, { x: p.x, y: p.y, size, font, color: ink, rotate: degrees(rot) }); }
      } else if (it.t === 'sig') {
        const w = it.w * D.w, h = w * sig.height / sig.width, p = at(it.x * D.w - w / 2, it.y * D.h + h / 2);
        page.drawImage(sig, { x: p.x, y: p.y, width: w, height: h, rotate: degrees(rot) });
      } else if (SHAPES[it.t]) {
        const s = it.w * D.w, sh = SHAPES[it.t], cu = it.x * D.w, cv = it.y * D.h;
        if (sh.circle) { const c = at(cu, cv); page.drawCircle({ x: c.x, y: c.y, size: sh.circle * s, color: ink, borderWidth: 0 }); }
        for (const [a, c] of sh.lines || []) { page.drawLine({ start: at(cu + a[0] * s, cv + a[1] * s), end: at(cu + c[0] * s, cv + c[1] * s), thickness: Math.max(0.6, sh.stroke * s), color: ink, lineCap: 1 }); }
      }
    }
    return doc.save();
  }

  // undo: snapshots of the item list (copies), newest last
  function history(max) {
    const st = [];
    return { push(items) { st.push(JSON.parse(JSON.stringify(items))); if (st.length > max) st.shift(); },
      undo() { return st.length ? st.pop() : null; }, size: () => st.length };
  }

  return { LINE, DATE_FORMATS, SHAPES, formatDate, displaySize, mapPoint, stamp, history, baselineDrop };
});

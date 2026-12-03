// Front-end guards (security pass 2, fixes 1 and 3): no database needed.
const test = require('node:test');
const fs = require('fs'), path = require('path');
const assert = require('node:assert/strict');
const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

test('F1 every pdf.js getDocument call turns off eval and XFA (CVE-2024-4367)', () => {
  const calls = src.match(/getDocument\(\{[^}]*\}\)/g) || [];
  assert.ok(calls.length >= 1);
  for (const c of calls) { assert.match(c, /isEvalSupported:\s*false/); assert.match(c, /enableXfa:\s*false/); }
});

test('F2 safeUrl lets only http(s) through, and every link built from a card URL uses it', () => {
  const m = src.match(/const safeUrl = [^\n]+/);
  assert.ok(m, 'safeUrl is defined');
  const safeUrl = new Function(m[0].replace(/^const safeUrl = /, 'return ') )();
  for (const bad of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', '  javascript:alert(1)', 'data:text/html,x', 'vbscript:x', '', null, undefined, 'not a url']) assert.equal(safeUrl(bad), null, String(bad));
  assert.equal(safeUrl('https://example.org/a b'), 'https://example.org/a%20b');
  assert.equal(safeUrl('http://example.org'), 'http://example.org/');
  assert.ok(!/href="\$\{esc\(t\.(brief_url|done_url)\)\}"/.test(src), 'no raw card URL in an href');
});

test('F3 a sign-in refusal from the server is shown as plain text, never as HTML', () => {
  assert.match(src, /el\.textContent = why/);
  assert.ok(!/auth-err[^\n]*innerHTML/.test(src));
});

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

test('F4 the Admin tab lists sign-in requests with Allow and Dismiss, wired to the two admin functions', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'app.js'), 'utf8');
  for (const s of ['admin_signup_requests', 'dismiss_signup_request', 'data-req-allow', 'data-req-no']) assert.ok(src.includes(s), s);
  assert.ok(/esc\(r\.email\)/.test(src), 'request email is shown through esc()');
});

test('F5 the admin sees a red bubble on the People button (join requests + sign-in requests) and a link to Settings > Admin', () => {
  for (const s of ['function paintPeopleBadge', 'pp-badge', 'req-open', "openSettings('admin')"]) assert.ok(src.includes(s), s);
  assert.ok(/isAdmin\(\) && !preview\(\) \? \(S\.pendN \|\| 0\) \+ \(S\.reqN \|\| 0\)/.test(src), 'badge counts only for the real admin');
});

test('F6 page hardening: CSP meta is the first thing in head, no inline scripts, no third-party script or CDN anywhere, vendored files unchanged, PKCE, anti-framing', () => {
  const root = path.join(__dirname, '..'), html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const head = html.slice(html.indexOf('<head>') + 6);
  assert.ok(head.startsWith('<meta charset="utf-8"><meta http-equiv="Content-Security-Policy"'), 'CSP must come right after charset');
  const csp = /Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
  assert.ok(/(^|; )script-src 'self'(;|$)/.test(csp), "script-src is 'self' only");
  for (const bad of ["'unsafe-eval'", 'cdn.', 'http:', '*']) assert.ok(!csp.split(';').find(d => /^\s*script-src/.test(d) && d.includes(bad)), 'script-src has ' + bad);
  for (const d of ["object-src 'none'", "base-uri 'none'", "frame-src 'none'", "default-src 'self'"]) assert.ok(csp.includes(d), d);
  assert.equal([...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>/g)].length, 0, 'no inline <script>');
  for (const f of ['index.html', 'privacy.html', 'app.js', 'style.css']) {
    const t = fs.readFileSync(path.join(root, f), 'utf8');
    assert.ok(!/(src|href)=["']https?:\/\/(cdn|unpkg|.*cdnjs)/.test(t), f + ' loads from a CDN');
    assert.ok(!/loadScript\(['"]https?:/.test(t), f + ' loads a script from another site');
  }
  assert.ok(/flowType: 'pkce'/.test(src), 'PKCE sign-in');
  assert.ok(fs.readFileSync(path.join(root, 'theme.js'), 'utf8').includes('window.top !== window.self'), 'anti-framing');
  const sums = fs.readFileSync(path.join(root, 'vendor', 'SHA256SUMS'), 'utf8').trim().split('\n');
  assert.ok(sums.length >= 4);
  for (const l of sums) { const [h, n] = l.split(/\s+\*?/); assert.equal(require('crypto').createHash('sha256').update(fs.readFileSync(path.join(root, 'vendor', n))).digest('hex'), h, n + ' changed'); }
});

test('F8 privacy notice: states backups and retention, names the PDPC, and is linked from the sign-in screen', () => {
  const root = path.join(__dirname, '..');
  const p = fs.readFileSync(path.join(root, 'privacy.html'), 'utf8'), a = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  for (const w of [/Backups/, /30 days/, /2 years/, /PDPC/, /72 hours/, /Singapore/, /online right now/i, /who has read it/i, /sign-in email/i, /withdraw consent/i]) assert.match(p, w, String(w));
  for (const w of [/within 90 days/, /stay in a bin/, /by email/]) assert.doesNotMatch(p, w, 'claim the code does not back: ' + w);
  assert.match(a, /signedOut\(\)[\s\S]{0,900}privacy\.html/);
});

test('F9 every Realtime channel is private (needs the realtime.messages policies from migration sec4)', () => {
  const a = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const calls = a.match(/sb\.channel\([^\n]*/g) || []; assert.equal(calls.length, 3);
  for (const c of calls) assert.match(c, /private:\s*true/, c);
});

// Row 20: Getting-started checklist (draws only what the database says; student-facing text signed)
const gsSrc = fs.readFileSync(path.join(__dirname, '..', 'started.js'), 'utf8');
test('F-GS1 the checklist file is loaded, shipped, signed, and every database-supplied text goes through esc()', () => {
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'), /<script src="started\.js\?v=/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'scripts', 'release_lib.js'), 'utf8'), /notify\|started/);
  assert.ok(gsSrc.includes("'Written by AI, approved by Aj Gap.'"));
  assert.ok(/esc\(s\.note\)/.test(gsSrc), 'the practice text is escaped');
  assert.ok(!/innerHTML\s*=\s*[^;\n]*\bs\.note\b(?!\))/.test(gsSrc.replace(/esc\(s\.note\)/g, '')), 'no raw note in innerHTML');
});
test('F-GS2 writes go only through mark_getting_started; the student view shows a sample and never writes', () => {
  assert.ok(!/sb\.from\('onboarding_steps'\)\.(insert|update|upsert|delete)/.test(gsSrc));
  assert.ok(/preview\(\)\) return gsDemo\(\)/.test(gsSrc));
  assert.ok(/mark_getting_started/.test(gsSrc) && /mark_/.test(fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8').match(/sb\.rpc = [^\n]+/)[0]), 'preview blocks mark_* writes');
});
test('F-GS3 the card sits on My tasks, the admin sees progress on the profile card, and the account menu can reopen it', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  for (const s of ['gsCard()', 'gsBind(box)', 'gsAdminBlock(id', 'id="pc-gs"', 'open-gs', 'gsFileOpened(path)']) assert.ok(app.includes(s), s);
});

test('F-GS4 the privacy notice says what the Getting-started checklist keeps and for how long', () => {
  const p = fs.readFileSync(path.join(__dirname, '..', 'privacy.html'), 'utf8');
  assert.equal((p.match(/Getting-started checklist/g) || []).length, 2);
});

// nm1: @ and # in News
test('F-NM1 News bodies render through showMentions (escaped first), post and edit store tokens, and the bell can open a post', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8'), nj = fs.readFileSync(path.join(__dirname, '..', 'notify.js'), 'utf8');
  assert.ok(app.includes('<div class="fb-text">${showMentions(a.body, L)}</div>'), 'card renders mentions');
  assert.ok(!/class="fb-text">\$\{esc\(a\.body\)/.test(app), 'no plain body render left');
  assert.ok(/showMentions = \(body, L\) => esc\(body\)/.test(app), 'text is escaped before tokens turn into markup');
  assert.ok(app.includes("toStored(document.getElementById('n-body').value.trim(), L)") && app.includes("toStored(document.getElementById('e-body').value.trim(), L)"), 'post and edit store tokens');
  assert.ok(app.includes('toTyped(a.body, L)'), 'the edit box shows names, not ids');
  assert.ok(app.includes("data-pid") && app.includes("profileCard(el.dataset.pid)") && app.includes('data-cid'), 'names open the profile card, channels open Chat');
  assert.ok(/type === 'news'/.test(nj) && /news_mention/.test(nj), 'the bell knows News mentions');
});
test('F-NM2 the emoji pass skips markup already built (a link href must stay intact)', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  assert.ok(app.includes("(/(<[^>]*>)|:([a-z0-9_]{2,12}):/g"), 'emoji replacement skips tags');
});

// Whats new (Gap, 3 Dec): a list in the account menu, newest first, shipped with the site, signed; each release that changes something visible adds a top entry
test('F-WN1 the What is new list is loaded, shipped, signed, escaped, and its top entry matches the newest release tag', () => {
  const wn = fs.readFileSync(path.join(__dirname, '..', 'whatsnew.js'), 'utf8'), app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'), /<script src="whatsnew\.js\?v=/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'scripts', 'release_lib.js'), 'utf8'), /started\|whatsnew/);
  assert.ok(wn.includes("'Written by AI, approved by Aj Gap.'") && /esc\(i\)/.test(wn) && /esc\(r\.v\)/.test(wn));
  assert.ok(app.includes('open-wn') && app.includes('wnShow()'));
  const tags = [...fs.readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf8').matchAll(/^- (v\d+\.\d+\.\d+)/gm)].map(m => m[1]);
  assert.ok(wn.includes("v: '" + tags[tags.length - 1] + "'"), 'the newest changelog tag has an entry in whatsnew.js');
});

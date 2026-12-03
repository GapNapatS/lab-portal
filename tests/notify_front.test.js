// Row 15b front end: guards that need no browser and no database (the real-phone check is Gap's test on the beta Home-Screen app).
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path'), vm = require('vm');
const rd = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const notify = rd('notify.js'), sw = rd('sw.js'), app = rd('app.js'), manifest = JSON.parse(rd('manifest.webmanifest')), html = rd('index.html');

test('NF1 manifest: relative id/scope/start_url (stable and beta apps never share a subscription), standalone, icons exist', () => {
  for (const k of ['id', 'scope', 'start_url']) assert.ok(!/^(https?:)?\//.test(manifest[k]), k + ' must be relative: ' + manifest[k]);
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.icons.some(i => i.sizes === '192x192') && manifest.icons.some(i => i.sizes === '512x512'));
  for (const i of manifest.icons) assert.ok(fs.existsSync(path.join(__dirname, '..', i.src)), i.src);
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'icons', 'apple-touch-icon.png')));
  assert.match(html, /rel="manifest" href="manifest\.webmanifest"/); assert.match(html, /rel="apple-touch-icon"/); assert.match(html, /src="notify\.js/);
});

test('NF2 service worker is push-only: no fetch handler, no caches, relative URLs only', () => {
  assert.ok(!/addEventListener\(\s*['"]fetch['"]/.test(sw), 'no fetch handler');
  assert.ok(!/\bcaches\b/.test(sw), 'no Cache API');
  assert.ok(!/https?:\/\//.test(sw), 'no absolute URL');
  assert.match(notify, /register\('sw\.js', \{ scope: '\.\/' \}\)/);
});

test('NF3 the service worker shows what was pushed, opens the tapped screen, and ignores a link outside its own scope', async () => {
  const handlers = {}, shown = [], opened = [];
  const self = { addEventListener: (t, f) => { handlers[t] = f; }, skipWaiting() {}, clients: { claim() {}, matchAll: async () => [], openWindow: async (u) => opened.push(u) },
    registration: { scope: 'https://x.example/lab-portal/', showNotification: async (t, o) => shown.push([t, o]) } };
  vm.runInContext(sw, vm.createContext({ self, URL, String }));
  const wait = []; await handlers.push({ data: { json: () => ({ title: 'T', body: 'B', url: './?open=task%3A1' }) }, waitUntil: (p) => wait.push(p) }); await Promise.all(wait);
  assert.equal(shown[0][0], 'T'); assert.equal(shown[0][1].body, 'B'); assert.equal(shown[0][1].tag, undefined); assert.equal(shown[0][1].data.url, './?open=task%3A1');
  const w2 = []; handlers.notificationclick({ notification: { close() {}, data: { url: './?open=task%3A1' } }, waitUntil: (p) => w2.push(p) }); await Promise.all(w2);
  assert.equal(opened[0], 'https://x.example/lab-portal/?open=task%3A1');
  const w3 = []; handlers.notificationclick({ notification: { close() {}, data: { url: 'https://evil.example/' } }, waitUntil: (p) => w3.push(p) }); await Promise.all(w3);
  assert.equal(opened[1], 'https://x.example/lab-portal/', 'a foreign address falls back to the portal itself');
  const w4 = []; await handlers.push({ data: { json: () => { throw new Error('bad'); } }, waitUntil: (p) => w4.push(p) }); await Promise.all(w4);
  assert.equal(shown[1][0], 'Lab Portal', 'a garbled push still shows something (iOS requires it)');
});

test('NF4 wording approved by Gap 3 Dec: students see the bell; no AI signature on bell entries or pushes', () => {
  assert.match(notify, /const WORDING_APPROVED = true;/);
  assert.match(notify, /WORDING_APPROVED \|\| S\.me\.role === 'admin'/);
  assert.ok(!/approved by Aj Gap/.test(notify), 'bell entries carry no AI line (Gap 3 Dec)');
  assert.ok(!/approved by Aj Gap/.test(sw) && !/approved by Aj Gap/.test(rd('supabase/functions/send-push/index.ts')) && !/approved by Aj Gap/.test(rd('scripts/notify_rules.js')), 'never on a push');
});

test('NF5 weekend check asks only for Saturday/Sunday dates', () => {
  const src = notify.match(/function weekendOk\(values\) \{[\s\S]*?\n\}/)[0];
  const asked = []; const weekendOk = vm.runInNewContext('(' + src.replace('function weekendOk', 'function') + ')', { confirm: (m) => { asked.push(m); return false; }, Date, String });
  assert.equal(weekendOk(['2026-12-07', '2026-12-08T10:00']), true, 'Monday and Tuesday: no question');
  assert.equal(asked.length, 0);
  assert.equal(weekendOk(['2026-12-05']), false, 'Saturday: asks, and "no" stops the save');
  assert.equal(weekendOk(['2026-12-06T09:00']), false); assert.equal(asked.length, 2); assert.match(asked[0], /Saturday/);
  assert.equal(weekendOk([]), true); assert.equal(weekendOk([null, '']), true);
});

test('NF6 app.js is wired: bell started after sign-in, weekend check on both deadline forms, move-request and snooze buttons, settings tab, device forgotten on sign-out', () => {
  for (const s of ['notifyInit()', 'weekendOk(', 'data-move=', 'data-sg-snooze=', "['notifications', '🔔', 'Notifications']", 'settingsNotifications(main)', 'notifyForgetDevice()']) assert.ok(app.includes(s), s);
  assert.equal((app.match(/weekendOk\(/g) || []).length, 2, 'one call on each deadline form');
});

test('NF7 every database object the front end calls exists in a migration', () => {
  const mig = fs.readdirSync(path.join(__dirname, '..', 'supabase', 'migrations')).map(f => rd('supabase/migrations/' + f)).join('\n');
  for (const n of ['notifications', 'notification_prefs', 'push_subscriptions', 'deadline_move_requests', 'save_push_subscription', 'mark_notifications_read', 'decide_move_request', 'snooze_signature']) {
    assert.ok(notify.includes(n), n + ' used by notify.js'); assert.ok(mig.includes(n), n + ' in a migration');
  }
});

const css = rd('style.css');
test('NF8 phone fixes (Gap 3 Dec): signature tool never dead, pad inside the editor, toolbar + Save pinned on top, outside click closes, tap blocked while a notification target loads', () => {
  assert.ok(!/if \(k === 'sig' && !img\) b\.disabled = true/.test(app), 'the signature button must not be disabled when no signature is saved');
  assert.match(app, /id="fs-pad"/); assert.match(app, /saveSigBlob\(/); assert.match(app, /function padCanvas/);
  const bar = app.slice(app.indexOf('class="fs-top"'), app.indexOf('id="fs-pad"')); assert.ok(bar.includes('id="fs-save"'), 'Save sits in the top bar');
  assert.ok(/\.fs-pages\{flex:1/.test(css) && !/\.fs-bar\{[^}]*position:sticky/.test(css), 'only the pages scroll');
  assert.match(app, /e\.target === d && \(e\.clientX < r\.left/, 'backdrop click closes the pop-up');
  assert.match(notify, /id = 'busy'/); assert.match(notify, /finally \{ busy\.remove\(\)/); assert.match(css, /#busy\{position:fixed/);
});

test('NF9 phone fixes round 2 (Gap 3 Dec): toolbar buttons do not stretch, line tool visible, smooth pad, no zoom', () => {
  assert.match(css, /\.fs-bar \.row>\*[^}]*flex:0 0 auto/, 'tool buttons keep their own width');
  assert.ok(!/\.fs-line \.fs-svg\{[^}]*height:0/.test(css), 'the line must have a height or it is invisible');
  assert.match(app, /it\.t === 'line' \? '-0\.5 -0\.06 1 0\.12'/);
  assert.match(app, /getCoalescedEvents/); assert.match(app, /quadraticCurveTo/);
  assert.match(html, /maximum-scale=1,user-scalable=no/); assert.match(app, /gesturestart/);
});

test('NF10 the signature is cropped to its ink and the pad is tall enough for a big stroke', () => {
  assert.match(app, /crop to the ink/); assert.match(app, /id="fs-padc" width="520" height="240"/);
});

test('NF11 editor round 3 (Gap 3 Dec): tool strip is one scrolling row, quick texts, redraw signature, thinner line', () => {
  assert.match(css, /#fs-tools\{flex:1 1 100%!important;flex-wrap:nowrap;overflow-x:auto/);
  assert.match(app, /id="fs-quick"/); assert.match(app, /id="fs-redraw"/); assert.match(app, /localStorage\.setItem\(QK/);
  assert.match(rd('fillsign.js'), /line: \{ lines: \[\[\[-0\.5, 0\], \[0\.5, 0\]\]\], stroke: 0\.03/);
});

test('NF12 the bell reloads when a notice is cleared', () => { assert.match(notify, /event: 'DELETE', schema: 'public', table: 'notifications'/); });

test('NF13 editor layout round 4: tools in a bottom dock, page-only zoom, taller text boxes', () => {
  for (const id of ['fs-top', 'fs-dock', 'fs-zp', 'fs-zm']) assert.ok(app.includes(id), id);
  assert.match(app, /pagesBox\.style\.setProperty\('--z'/); assert.match(app, /touchmove/);
  assert.match(css, /\.fs-ta\{overflow:visible;padding-top/); assert.match(css, /\.fs-pg\{width:calc\(100% \* var\(--z,1\)\)/);
});

test('NF14 suggestions: the label finder spots Name/Date/Signature (English and Thai) as labels, not words in sentences', () => {
  const src = app.match(/const LAB = (\/.*\/gi);/)[1], LAB = eval(src);
  const hits = (str) => { LAB.lastIndex = 0; const out = []; let m; while ((m = LAB.exec(str))) { const rest = str.slice(m.index + m[0].length).trim(); if (/[:：]/.test(m[0]) || rest === '' || /^[_.\-…\s]/.test(rest)) out.push(m[0].trim()); } return out; };
  assert.deepEqual(hits('Name: ______________________    Date: ____________'), ['Name:', 'Date:']);
  assert.deepEqual(hits('Signature: ______'), ['Signature:']);
  assert.deepEqual(hits('ลงชื่อ ................'), ['ลงชื่อ']); assert.deepEqual(hits('วันที่ ........'), ['วันที่']);
  assert.deepEqual(hits('The name of the study is not a label'), [], 'a word in a sentence is not a label');
  assert.deepEqual(hits('Design the update'), [], 'no match inside other words');
  assert.match(app, /fs-gok/); assert.match(css, /\.fs-ta\{min-height:0;width:auto\}/);
  const order = [...app.matchAll(/\['(select|sig|text|date|check|cross|dot|line)', '/g)].map(m => m[1]).slice(0, 8); assert.deepEqual(order.slice(0, 3), ['select', 'sig', 'text'], 'Sign is second, not last');
});

test('NF15 dock round 6: icon row, Name tool, contextual selection bar, quick texts only for Text, more-menu, suggestions bar, floating zoom', () => {
  assert.match(app, /\['name', '👤', 'My name'\]/); assert.match(app, /tool === 'name' \? myName/);
  assert.match(app, /id="fs-sugg"/); assert.match(app, /id="fs-gall"/); assert.match(app, /fs-more-tools/);
  assert.match(app, /\$q\('fs-tools'\)\.hidden = i >= 0/, 'selection bar replaces the tool row');
  assert.match(app, /\$q\('fs-quick'\)\.hidden = k !== 'text'/, 'quick texts only when Text is armed');
  assert.match(app, /h\.hidden = k === 'select'/, 'no standing hint');
  assert.match(css, /\.fs-zoom\{position:absolute/); assert.match(css, /\.fs-gbtns button\{width:34px/);
});

test('NF16 3 Dec: Send wording, no page rubber-band, page locked behind the editor, BETA ribbon in flow (not over the header)', () => {
  assert.match(app, /id="fs-save">Send</); assert.doesNotMatch(app, /Save and send back/);
  assert.match(css, /html,body\{overscroll-behavior-y:none\}/); assert.match(css, /body:has\(dialog\[open\]\)\{overflow:hidden\}/);
  assert.match(app, /_fsLock/); assert.match(app, /passive: false/);
  assert.match(require('fs').readFileSync(require('path').join(__dirname, '..', 'scripts', 'release_lib.js'), 'utf8'), /id="beta-ribbon" style="position:relative/);
});

test('NF17 security fixes: bell channel private, CA certificate in the repo for the cron runner, redirects not followed, quiet-hours switch, privacy page covers notifications', () => {
  assert.match(notify, /config: \{ private: true \}/);
  const fsx = require('fs'), pth = require('path'), root = pth.join(__dirname, '..');
  assert.match(fsx.readFileSync(pth.join(root, 'scripts', 'ca', 'supabase-ca.crt'), 'utf8'), /BEGIN CERTIFICATE/);
  assert.match(fsx.readFileSync(pth.join(root, 'scripts', 'db_ssl.js'), 'utf8'), /DB_CA_PATH/);
  assert.match(fsx.readFileSync(pth.join(root, 'supabase', 'functions', '_shared', 'webpush.mjs'), 'utf8'), /redirect: 'manual'/);
  assert.match(notify, /id="ns-qon"/); assert.match(fsx.readFileSync(pth.join(root, 'privacy.html'), 'utf8'), /Notifications about your tasks/);
});

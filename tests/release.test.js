// Row 16d: release / rollback / beta build helpers (pure, no network). Gap 3 Dec 2026: stable for students, beta for building, one clean rollback.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const L = require('../scripts/release_lib.js');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const PROD = 'besicdfanpioxyteqlrg', BETA = { ref: 'gcaubicfljdwsjwdoxfh', anonKey: 'BETA-ANON-KEY', label: 'BETA' };

test('RL1 version tags: vMAJOR.MINOR.PATCH only; a new release must be newer than the latest', () => {
  assert.equal(L.validTag('v0.1.0'), true); assert.equal(L.validTag('0.1.0'), false); assert.equal(L.validTag('v1.2'), false); assert.equal(L.validTag('v1.2.3-beta'), false);
  assert.equal(L.isNewer('v0.2.0', 'v0.1.9'), true); assert.equal(L.isNewer('v0.1.0', 'v0.1.0'), false); assert.equal(L.isNewer('v0.10.0', 'v0.9.0'), true);
  assert.equal(L.latestTag(['v0.1.0', 'v0.10.0', 'v0.9.0', 'junk']), 'v0.10.0'); assert.equal(L.latestTag([]), null);
});
test('RL2 stampAssets rewrites every ?v= in a page and nothing else', () => {
  const html = '<script src="app.js?v=m7i"></script><link href="style.css?v=m7i"><a href="x?y=1">';
  assert.equal(L.stampAssets(html, 'v0.1.0'), '<script src="app.js?v=v0.1.0"></script><link href="style.css?v=v0.1.0"><a href="x?y=1">');
});
test('RL3 the live site only ships web files (no scripts, tests, migrations, workflows, secrets)', () => {
  const files = ['index.html', 'app.js', 'vendor/a.js', 'scripts/backup.js', 'tests/lib.js', 'supabase/migrations/x.sql', '.github/workflows/k.yml', 'README.md', 'sw.js', 'icons/i.png', 'manifest.webmanifest', 'config.js'];
  assert.deepEqual(L.siteFiles(files).sort(), ['app.js', 'config.js', 'icons/i.png', 'index.html', 'manifest.webmanifest', 'sw.js', 'vendor/a.js']);
});
test('RL4 toBeta points the copy at the beta database and leaves NO trace of production', () => {
  const idx = read('index.html'), cfg = read('config.js');
  const out = L.toBeta({ 'index.html': idx, 'config.js': cfg, 'app.js': 'x' }, BETA);
  assert.ok(!out['index.html'].includes(PROD) && !out['config.js'].includes(PROD), 'production ref still present');
  assert.ok(out['index.html'].includes(BETA.ref + '.supabase.co') && out['config.js'].includes(BETA.ref + '.supabase.co'));
  assert.match(out['config.js'], /anonKey: "BETA-ANON-KEY"/);
  assert.ok(!out['config.js'].includes(cfg.match(/anonKey: "([^"]+)"/)[1]), 'production anon key still present');
  assert.equal(out['app.js'], 'x');
});
test('RL5 toBeta shows an unmissable BETA ribbon and a distinct page title', () => {
  const out = L.toBeta({ 'index.html': read('index.html'), 'config.js': read('config.js') }, BETA);
  assert.match(out['index.html'], /id="beta-ribbon"/); assert.match(out['index.html'], /<title>[^<]*BETA/i);
});
test('RL6 toBeta fails loudly if the page no longer has what it rewrites (so a silent half-swap cannot ship)', () => {
  assert.throws(() => L.toBeta({ 'index.html': '<html></html>', 'config.js': read('config.js') }, BETA), /index\.html/);
  assert.throws(() => L.toBeta({ 'index.html': read('index.html'), 'config.js': '// empty' }, BETA), /config\.js/);
});
test('RL7 CHANGELOG line format and rollback target choice', () => {
  assert.equal(L.changelogLine('v0.2.0', '2026-12-04', 'notifications'), '- v0.2.0 (2026-12-04): notifications');
  assert.equal(L.rollbackTarget(['v0.1.0', 'v0.2.0', 'v0.3.0'], 'v0.3.0'), 'v0.2.0');   // default: the one before the current
  assert.equal(L.rollbackTarget(['v0.1.0', 'v0.2.0', 'v0.3.0'], 'v0.3.0', 'v0.1.0'), 'v0.1.0'); // explicit
  assert.throws(() => L.rollbackTarget(['v0.1.0'], 'v0.1.0'), /nothing to roll back/);
  assert.throws(() => L.rollbackTarget(['v0.1.0', 'v0.2.0'], 'v0.2.0', 'v0.9.0'), /not a release/);
});

test('RL8 the beta build swaps in the red BETA icons (Home Screen icon, manifest, push icon) and the real copy keeps the blue ones', () => {
  const fs = require('fs'), p = (f) => fs.readFileSync(require('path').join(__dirname, '..', f), 'utf8');
  const out = L.toBeta({ 'index.html': p('index.html'), 'config.js': p('config.js'), 'manifest.webmanifest': p('manifest.webmanifest'), 'sw.js': p('sw.js') }, BETA);
  assert.match(out['index.html'], /icons\/beta-apple-touch-icon\.png/); assert.ok(!/href="icons\/apple-touch-icon\.png"/.test(out['index.html']));
  assert.match(out['manifest.webmanifest'], /beta-icon-192\.png/); assert.match(out['manifest.webmanifest'], /beta-icon-512\.png/); assert.ok(!/"icons\/icon-/.test(out['manifest.webmanifest']));
  assert.match(out['sw.js'], /beta-icon-192\.png/);
  for (const f of ['beta-icon-192.png', 'beta-icon-512.png', 'beta-apple-touch-icon.png']) assert.ok(fs.existsSync(require('path').join(__dirname, '..', 'icons', f)), f);
  assert.match(p('manifest.webmanifest'), /"icons\/icon-192\.png"/, 'the real manifest is untouched');
});

test('RL9 the beta copy gets ONLY the beta push key even when the production config already has its own', () => {
  const out = L.toBeta({ 'index.html': read('index.html'), 'config.js': read('config.js'), 'app.js': 'x' }, { ref: 'betaref', anonKey: 'betaanon', vapidKey: 'BETAVAPID', label: 'BETA x' });
  assert.equal((out['config.js'].match(/vapidKey/g) || []).length, 1); assert.match(out['config.js'], /vapidKey: "BETAVAPID"/);
});

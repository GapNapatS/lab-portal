// Row 16d: put a version on the LIVE site, or take it back.
//   node scripts/release.js release v0.2.0 "what changed in one line"
//   node scripts/release.js rollback [v0.1.0]      (default: the release before the current one)
//   node scripts/release.js status
// The live site (GitHub Pages) is served from the `release` branch, never from `main`. A release copies the web files of `main` onto
// `release`, stamps the asset versions, tags it. A rollback adds a NEW commit on `release` holding an older tag's files (no force-push).
// A site rollback cannot undo a database change: migrations must be additive (the old site must keep working on the new schema).
const cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const L = require('./release_lib.js');
const root = path.join(__dirname, '..');
const git = (args, o = {}) => cp.execFileSync('git', args, { cwd: o.cwd || root, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 });
const gitS = (args, o) => git(args, o).toString().trim();
const sh = (cmd, args, o = {}) => cp.execFileSync(cmd, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32', ...o });
const tags = () => gitS(['tag', '--list', 'v*']).split('\n').filter(L.validTag);
const currentOnRelease = () => { try { return gitS(['show', 'release:VERSION']); } catch { return null; } };
const die = (m) => { console.error('STOP: ' + m); process.exit(1); };

function worktree(branchExists) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-release-'));
  if (branchExists) git(['worktree', 'add', dir, 'release']);
  else { git(['worktree', 'add', '--detach', dir]); git(['checkout', '--orphan', 'release'], { cwd: dir }); }
  return dir;
}
function wipe(dir) { for (const f of fs.readdirSync(dir)) if (f !== '.git') fs.rmSync(path.join(dir, f), { recursive: true, force: true }); }
function cleanup(dir) { try { git(['worktree', 'remove', '--force', dir]); } catch { /* temp dir */ } }

function release(tag, note) {
  if (!L.validTag(tag)) die('version must look like v0.2.0');
  if (!note) die('give a one-line note: release v0.2.0 "what changed"');
  const have = tags(), latest = L.latestTag(have);
  if (latest && !L.isNewer(tag, latest)) die(`${tag} is not newer than the latest release ${latest}`);
  if (gitS(['rev-parse', '--abbrev-ref', 'HEAD']) !== 'main') die('release from the main branch');
  if (gitS(['status', '--porcelain'])) die('uncommitted changes: commit them first');
  // 1. production database must already have every migration (additive-first order: database, then site)
  const pend = cp.execSync('npx supabase db push --remote --dry-run', { cwd: root, encoding: 'utf8' });
  if (/^ • /m.test(pend)) die('production database has migrations the site may need: run `bash scripts/push_db.sh prod` first');
  // 2. the whole test suite must be green on beta
  const out = cp.spawnSync('node', ['--test', '--test-concurrency=1'], { cwd: path.join(root, 'tests'), encoding: 'utf8', env: { ...process.env, LAB_TARGET: 'beta' } }).stdout;
  const fail = /^# fail (\d+)/m.exec(out), pass = /^# pass (\d+)/m.exec(out);
  if (!fail || fail[1] !== '0' || !pass || pass[1] === '0') die('tests are not all green on beta:\n' + out.split('\n').filter(l => /^not ok|^# (pass|fail)/.test(l)).join('\n'));
  // 3. changelog (on main), then build the release branch from main's committed files
  const date = new Date().toISOString().slice(0, 10), cl = path.join(root, 'CHANGELOG.md');
  const prev = fs.existsSync(cl) ? fs.readFileSync(cl, 'utf8') : '# Lab Portal changelog\n\n';
  fs.writeFileSync(cl, prev.trimEnd() + '\n' + L.changelogLine(tag, date, note) + '\n');
  git(['add', 'CHANGELOG.md']); git(['commit', '-m', `changelog ${tag}`]);
  const files = L.siteFiles(gitS(['ls-files']).split('\n'));
  const hasRelease = !!gitS(['branch', '--list', 'release']);
  const dir = worktree(hasRelease);
  try {
    wipe(dir);
    for (const f of files) {
      const dest = path.join(dir, f); fs.mkdirSync(path.dirname(dest), { recursive: true });
      let buf = git(['show', 'HEAD:' + f]);
      if (/\.html$/.test(f)) buf = Buffer.from(L.stampAssets(buf.toString('utf8'), tag));
      fs.writeFileSync(dest, buf);
    }
    fs.writeFileSync(path.join(dir, 'VERSION'), tag);
    fs.writeFileSync(path.join(dir, '.nojekyll'), '');
    git(['add', '-A'], { cwd: dir }); git(['commit', '-m', `release ${tag}: ${note}`], { cwd: dir });
    git(['tag', '-a', tag, '-m', note], { cwd: dir });
    git(['push', 'origin', 'release'], { cwd: dir }); git(['push', 'origin', tag], { cwd: dir });
  } finally { cleanup(dir); }
  git(['push', 'origin', 'main']);
  console.log(`Released ${tag}. Pages rebuilds in about a minute: https://gapnapats.github.io/lab-portal/`);
}

function rollback(explicit) {
  const current = currentOnRelease();
  if (!current) die('no release exists yet');
  const target = L.rollbackTarget(tags(), current, explicit);
  const dir = worktree(true);
  try {
    wipe(dir);
    git(['checkout', target, '--', '.'], { cwd: dir });
    fs.writeFileSync(path.join(dir, 'VERSION'), target);
    git(['add', '-A'], { cwd: dir }); git(['commit', '--allow-empty', '-m', `rollback to ${target} (was ${current})`], { cwd: dir });
    git(['push', 'origin', 'release'], { cwd: dir });
  } finally { cleanup(dir); }
  console.log(`Rolled back: the live site is now ${target} (was ${current}). Pages rebuilds in about a minute.`);
  console.log('Note: the database is NOT rolled back. If the bad release came with a migration, tell Claude: migrations are additive, so the older site should still work.');
}

const [cmd, a, b] = process.argv.slice(2);
if (cmd === 'release') release(a, b);
else if (cmd === 'rollback') rollback(a);
else if (cmd === 'status') console.log('live:', currentOnRelease() || '(none)', '| releases:', tags().sort(L.cmp).join(' ') || '(none)');
else die('usage: node scripts/release.js release <vX.Y.Z> "<note>" | rollback [vX.Y.Z] | status');

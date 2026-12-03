// Row 16d: publish the current committed `main` as the BETA site (own repo + own address + the beta database + a red BETA ribbon).
//   node scripts/deploy_beta.js        -> https://sim-lab-portal-beta.github.io/lab-portal-beta/
const cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const L = require('./release_lib.js');
const root = path.join(__dirname, '..'), REPO = 'SIM-Lab-Portal-Beta/lab-portal-beta', BETA_REF = 'gcaubicfljdwsjwdoxfh';
const run = (cmd, args, o = {}) => cp.execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28, shell: false, ...o });
const git = (args, cwd = root) => run('git', args, { cwd });
const anonKey = fs.readFileSync(path.join(os.homedir(), '.lab-portal', 'beta-anon.key'), 'utf8').trim();
if (!anonKey) { console.error('STOP: ~/.lab-portal/beta-anon.key is empty'); process.exit(1); }
if (git(['status', '--porcelain']).toString().trim()) console.log('Note: uncommitted changes are NOT in the beta build (only committed files).');
const sha = git(['rev-parse', '--short', 'HEAD']).toString().trim();
const names = L.siteFiles(git(['ls-files']).toString().trim().split('\n'));
const text = {}, bin = {};
for (const f of names) { const b = git(['show', 'HEAD:' + f]); (/\.(html|js|css|webmanifest|json)$/.test(f) ? text : bin)[f] = /\.(html|js|css|webmanifest|json)$/.test(f) ? b.toString('utf8') : b; }
let vapidKey = ''; try { vapidKey = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.lab-portal', 'beta-vapid.json'), 'utf8')).publicKey || ''; } catch { console.log('Note: no ~/.lab-portal/beta-vapid.json yet: the beta site will have no phone-notification button (run scripts/setup_push.js).'); }
const out = L.toBeta(text, { ref: BETA_REF, anonKey, vapidKey, label: 'BETA ' + sha });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-beta-'));
for (const [f, c] of Object.entries({ ...out, ...bin })) {
  const dest = path.join(dir, f); fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, typeof c === 'string' ? (/\.html$/.test(f) ? L.stampAssets(c, 'beta-' + sha) : c) : c);
}
fs.writeFileSync(path.join(dir, 'VERSION'), 'beta-' + sha); fs.writeFileSync(path.join(dir, '.nojekyll'), '');
let exists = true; try { run('gh', ['repo', 'view', REPO]); } catch { exists = false; }
if (!exists) { run('gh', ['repo', 'create', REPO, '--public', '--description', 'Lab Portal BETA (generated from lab-portal main; do not edit)']); console.log('created ' + REPO); }
git(['init', '-q', '-b', 'main'], dir); git(['add', '-A'], dir);
git(['-c', 'user.name=lab-portal-beta', '-c', 'user.email=noreply@example.invalid', 'commit', '-qm', 'beta build of lab-portal ' + sha], dir);
git(['push', '-f', `https://github.com/${REPO}.git`, 'main'], dir);
if (!exists) { try { run('gh', ['api', '-X', 'POST', `repos/${REPO}/pages`, '-f', 'source[branch]=main', '-f', 'source[path]=/']); console.log('Pages enabled'); } catch (e) { console.log('Pages enable failed: ' + e.stderr); } }
fs.rmSync(dir, { recursive: true, force: true });
console.log('Beta published (' + sha + '): https://sim-lab-portal-beta.github.io/lab-portal-beta/');

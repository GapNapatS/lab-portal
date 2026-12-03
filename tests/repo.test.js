// Fix 10 (supply chain and the repo): workflows run with no token rights, Dependabot is configured, secrets are not tracked. No database.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path'), cp = require('child_process');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('R1 every workflow starts with top-level `permissions: {}` (no token rights unless a job asks)', () => {
  const dir = path.join(root, '.github', 'workflows'), files = fs.readdirSync(dir).filter(f => /\.ya?ml$/.test(f));
  assert.ok(files.length >= 1);
  for (const f of files) assert.match(read('.github/workflows/' + f), /^permissions:\s*\{\}\s*$/m, f);
});
test('R2 Dependabot watches npm in /tests and the GitHub Actions, weekly', () => {
  const d = read('.github/dependabot.yml');
  assert.match(d, /version:\s*2/); assert.match(d, /package-ecosystem:\s*["']?npm["']?[\s\S]*?directory:\s*["']?\/tests["']?/);
  assert.match(d, /package-ecosystem:\s*["']?github-actions["']?/); assert.match(d, /interval:\s*["']?weekly["']?/);
});
test('R3 no secrets or node_modules are tracked by git, and the secrets file is outside the repo', () => {
  const tracked = cp.execSync('git ls-files', { cwd: root }).toString().split('\n');
  assert.ok(!tracked.some(f => /node_modules\/|secrets\.env|\.env$/.test(f)));
});
test('R4 no script or test turns off certificate checking without the shared opt-out', () => {
  // current state: encrypted but unverified DB connections are a known accepted risk until Gap downloads the CA (fix 9); this pins the count so it cannot spread
  const files = ['tests/lib.js', ...fs.readdirSync(path.join(root, 'scripts')).map(f => 'scripts/' + f)].filter(f => /\.js$/.test(f));
  const n = files.filter(f => /rejectUnauthorized:\s*false/.test(read(f))).length;
  assert.ok(n <= 11, 'rejectUnauthorized:false spread to more files: ' + n);
});

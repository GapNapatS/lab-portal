// Row 15b: one-time (re-runnable) set-up of the push sender for ONE environment. Default BETA; production only with LAB_TARGET=prod
// AND after security-manager has passed (Gap's rule). Does, in order:
//   1. makes the VAPID key pair and the shared secret if ~/.lab-portal/<env>-vapid.json / <env>-push-secret do not exist (private key never printed)
//   2. sets the function secrets, deploys send-push (no JWT check: the caller is the database, authenticated by the shared secret)
//   3. stores the function address + shared secret in private.push_config (the database triggers read it there)
// Prints the PUBLIC key only (it goes into the site config).
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), crypto = require('crypto');
const T = require('./target.js'); const { Client } = require('../tests/node_modules/pg');
const dir = path.join(os.homedir(), '.lab-portal'), vf = path.join(dir, T.name + '-vapid.json'), sf = path.join(dir, T.name + '-push-secret');
const b64u = (b) => Buffer.from(b).toString('base64url');
(async () => {
  if (!T.password) { console.error(T.pwEnv + ' not set (source ~/.lab-portal/secrets.env)'); process.exit(1); }
  if (!fs.existsSync(vf)) {
    const kp = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }), j = kp.privateKey.export({ format: 'jwk' });
    fs.writeFileSync(vf, JSON.stringify({ publicKey: b64u(Buffer.concat([Buffer.from([4]), Buffer.from(j.x, 'base64url'), Buffer.from(j.y, 'base64url')])), privateKey: j.d }), { mode: 0o600 });
    console.log('made ' + vf);
  }
  if (!fs.existsSync(sf)) fs.writeFileSync(sf, b64u(crypto.randomBytes(32)), { mode: 0o600 });
  const V = JSON.parse(fs.readFileSync(vf, 'utf8')), secret = fs.readFileSync(sf, 'utf8').trim();
  const run = (args) => cp.execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['supabase', ...args], { cwd: path.join(__dirname, '..'), stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' }).toString();
  console.log(run(['secrets', 'set', '--remote=' + T.ref, 'VAPID_PUBLIC_KEY=' + V.publicKey, 'VAPID_PRIVATE_KEY=' + V.privateKey, 'PUSH_SHARED_SECRET=' + secret, '--yes']).trim());
  console.log(run(['functions', 'deploy', 'send-push', '--remote=' + T.ref, '--no-verify-jwt', '--use-api', '--yes']).trim());
  const c = new Client({ host: T.host, port: 5432, database: 'postgres', user: 'postgres.' + T.ref, password: T.password, ssl: require('./db_ssl.js') });
  await c.connect();
  const url = `https://${T.ref}.supabase.co/functions/v1/send-push`;
  await c.query("insert into private.push_config (key, value) values ('url', $1), ('secret', $2) on conflict (key) do update set value = excluded.value", [url, secret]);
  await c.end();
  console.log(`[${T.name}] sender ready: ${url}\nPUBLIC key (for config.js): ${V.publicKey}`);
})().catch((e) => { console.error('FAILED: ' + (e.stderr ? e.stderr.toString() : e.message)); process.exit(1); });

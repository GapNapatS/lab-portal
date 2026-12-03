// Which database the tests and scripts talk to. DEFAULT = BETA (safe). Production only with LAB_TARGET=prod (push_db.sh prod does that after a backup).
const TARGETS = {
  beta: { ref: 'gcaubicfljdwsjwdoxfh', host: 'aws-1-ap-southeast-1.pooler.supabase.com', pwEnv: 'BETA_DB_PASSWORD' },
  prod: { ref: 'besicdfanpioxyteqlrg', host: 'aws-0-ap-southeast-1.pooler.supabase.com', pwEnv: 'SUPABASE_DB_PASSWORD' },
};
const name = process.env.LAB_TARGET || 'beta';
if (!TARGETS[name]) { console.error('LAB_TARGET must be beta or prod, got: ' + name); process.exit(1); }
const t = TARGETS[name];
module.exports = { name, ref: t.ref, host: t.host, pwEnv: t.pwEnv, password: process.env[t.pwEnv] };

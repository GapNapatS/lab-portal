// Nightly Lab Portal backup (security fix 5). Dumps every table in public + the member list + a storage listing + the access policies
// to ONE encrypted file in OneDrive. Reads the database as the owner role, read-only. No file bytes are copied (only their names and sizes).
//   node scripts/backup.js run      → writes lab-portal-YYYY-MM-DD.enc, keeps the newest 30
//   node scripts/backup.js drill    → restore drill on a scratch schema in the same database: decrypt the newest file, load every table, compare row counts, drop the scratch schema
// Needs ~/.lab-portal/secrets.env: SUPABASE_DB_PASSWORD and BACKUP_PASSPHRASE (made on first run if missing; keep a copy in your password manager, without it the files cannot be opened).
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const { Client } = require('../tests/node_modules/pg');
const L = require('./backup_lib.js');
const SECRETS = path.join(os.homedir(), '.lab-portal', 'secrets.env');
const DIR = process.env.BACKUP_DIR || path.join(os.homedir(), 'OneDrive', '1_Area', 'Backups', 'Lab Portal');
const KEEP = 30, cmd = process.argv[2];

function passphrase() {
  if (process.env.BACKUP_PASSPHRASE) return process.env.BACKUP_PASSPHRASE;
  const p = crypto.randomBytes(24).toString('base64url'); fs.appendFileSync(SECRETS, `\nBACKUP_PASSPHRASE=${p}\n`);
  console.log('Made BACKUP_PASSPHRASE in secrets.env. Copy it to your password manager now.'); return p;
}
const client = () => new Client({ host: 'aws-0-ap-southeast-1.pooler.supabase.com', port: 5432, database: 'postgres', user: 'postgres.besicdfanpioxyteqlrg', password: process.env.SUPABASE_DB_PASSWORD, ssl: { rejectUnauthorized: false } });

async function dump(c) {
  const { rows: tabs } = await c.query("select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1");
  const tables = {};
  for (const { table_name: t } of tabs) tables[t] = (await c.query(`select * from public."${t}"`)).rows;
  const users = (await c.query('select id, email, created_at, last_sign_in_at from auth.users order by created_at')).rows;
  const storage = (await c.query("select bucket_id, name, (metadata->>'size')::bigint as size, created_at from storage.objects order by bucket_id, name")).rows;
  const buckets = (await c.query('select id, public, file_size_limit, allowed_mime_types from storage.buckets order by id')).rows;
  const policies = (await c.query("select schemaname, tablename, policyname, cmd, qual, with_check from pg_policies where schemaname in ('public','storage','realtime') order by 1,2,3")).rows;
  return { format: 1, taken_at: new Date().toISOString(), counts: Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, v.length])), tables, auth_users: users, storage, buckets, policies };
}

(async () => {
  if (!process.env.SUPABASE_DB_PASSWORD) { try { for (const l of fs.readFileSync(SECRETS, 'utf8').split(/\r?\n/)) { const m = l.match(/^([A-Z_]+)=(.*)$/); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2]; } } catch {} }
  if (!process.env.SUPABASE_DB_PASSWORD) throw new Error('no SUPABASE_DB_PASSWORD (secrets.env)');
  const pw = passphrase(); fs.mkdirSync(DIR, { recursive: true });
  const c = client(); await c.connect();
  try {
    if (cmd === 'run') {
      await c.query('begin isolation level repeatable read read only'); const data = await dump(c); await c.query('rollback');
      const file = path.join(DIR, L.fileName(new Date())), tmp = file + '.part';
      fs.writeFileSync(tmp, L.encrypt(Buffer.from(JSON.stringify(data)), pw)); fs.renameSync(tmp, file);
      for (const n of L.toDelete(fs.readdirSync(DIR), KEEP)) fs.unlinkSync(path.join(DIR, n));
      console.log(`backup ok: ${file} (${fs.statSync(file).size} bytes, ${Object.keys(data.tables).length} tables, ${data.storage.length} storage objects)`);
    } else if (cmd === 'drill') {
      const names = fs.readdirSync(DIR).filter(n => /^lab-portal-.*\.enc$/.test(n)).sort(); if (!names.length) throw new Error('no backup file yet');
      const data = JSON.parse(L.decrypt(fs.readFileSync(path.join(DIR, names.at(-1))), pw).toString());
      await c.query('begin'); await c.query('create schema restore_drill');   // all inside one transaction that is always rolled back: nothing can be left behind
      let bad = 0;
      try {
        for (const [t, rows] of Object.entries(data.tables)) {
          await c.query(`create table restore_drill."${t}" (like public."${t}")`);
          if (rows.length) await c.query(`insert into restore_drill."${t}" select * from json_populate_recordset(null::restore_drill."${t}", $1::json)`, [JSON.stringify(rows)]);
          const n = +(await c.query(`select count(*) from restore_drill."${t}"`)).rows[0].count, live = +(await c.query(`select count(*) from public."${t}"`)).rows[0].count;
          const ok = n === rows.length; if (!ok) bad++;
          console.log(`${ok ? 'PASS' : 'FAIL'}  ${t}: backup ${rows.length}, restored ${n}, live now ${live}`);
        }
      } finally { await c.query('rollback'); }
      console.log(bad ? `DRILL FAILED (${bad} tables)` : `DRILL OK from ${names.at(-1)} (taken ${data.taken_at}); scratch copy rolled back`); if (bad) process.exitCode = 1;
    } else console.log('usage: node scripts/backup.js run | drill');
  } finally { await c.end(); }
})().catch(e => { console.error('ERROR:', e.message); process.exit(1); });

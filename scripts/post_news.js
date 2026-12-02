// Claude posts an announcement for Gap, as Gap's admin account (rule: memory feedback_ai_posts_signed_for_students).
// The post is marked ai_written, so the site prints "Written by AI, approved by Aj Gap." as its last line.
// Gap OKs the exact text first: without --yes this only PRINTS the preview and posts nothing.
// Usage: load ~/.lab-portal/secrets.env, then
//   node scripts/post_news.js --title "Lab meeting" --body-file draft.md [--to "Group name"] [--no-email] [--yes]
//   (--body "text" instead of --body-file; --to omitted = whole lab)
const fs = require('fs');
const { Client } = require('../tests/node_modules/pg');
const ADMIN_EMAIL = process.env.LAB_ADMIN_EMAIL || 'napat.sr@chula.ac.th';
const SIGN_OFF = 'Written by AI, approved by Aj Gap.';
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const has = (k) => process.argv.includes(k);
if (!process.env.SUPABASE_DB_PASSWORD) { console.error('load ~/.lab-portal/secrets.env first'); process.exit(1); }

const title = (arg('--title') || '').trim();
let body = arg('--body-file') ? fs.readFileSync(arg('--body-file'), 'utf8') : (arg('--body') || '');
body = body.trim();
// the site adds the sign-off itself; drop a typed copy so it never shows twice
if (body.endsWith(SIGN_OFF)) body = body.slice(0, -SIGN_OFF.length).trim();
if (!title) { console.error('--title is required'); process.exit(1); }
if (title.length > 120) { console.error('title is over 120 characters'); process.exit(1); }

(async () => {
  const c = new Client({ host: 'aws-0-ap-southeast-1.pooler.supabase.com', port: 5432, database: 'postgres',
    user: 'postgres.besicdfanpioxyteqlrg', password: process.env.SUPABASE_DB_PASSWORD, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    await c.query('begin');
    const { rows: [a] } = await c.query('select id, name from public.members where lower(email) = lower($1)', [ADMIN_EMAIL]);
    if (!a) throw new Error('admin not found: ' + ADMIN_EMAIL);
    let group = null;
    if (arg('--to')) {
      const { rows } = await c.query('select id, name from public.groups where lower(name) = lower($1)', [arg('--to')]);
      if (!rows.length) throw new Error('no group called ' + arg('--to'));
      group = rows[0];
    }
    const email = !has('--no-email');
    console.log(`\n--- PREVIEW (as ${a.name}, to ${group ? 'group ' + group.name : 'the whole lab'}, email ${email ? 'on' : 'off'}) ---`);
    console.log(title.toUpperCase() + '\n\n' + (body ? body + '\n\n' : '') + SIGN_OFF + '\n---');
    if (!has('--yes')) { console.log('Not posted. Re-run with --yes once Gap has OKed this exact text.'); await c.query('rollback'); return; }
    // act as Gap through the same access rules the site uses (row-level security applies)
    await c.query('set local role authenticated');
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: a.id, role: 'authenticated' })]);
    const { rows: [p] } = await c.query(
      'insert into public.announcements (title, body, group_id, ai_written, email_on_post) values ($1, $2, $3, true, $4) returning id, created_at',
      [title, body, group && group.id, email]);
    await c.query('commit');
    console.log(`Posted ✅ id ${p.id} at ${new Date(p.created_at).toISOString()}`);
  } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { await c.end(); }
})().catch(e => { console.error(e.message); process.exit(1); });

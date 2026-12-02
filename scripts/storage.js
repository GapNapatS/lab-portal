// Claude organises Files for Gap: list, make folders, upload from Gap's folders / the vault, move, rename, delete.
// Database changes run as Gap through the site's rules; file bytes go through the Storage API with the service key
// (SUPABASE_SERVICE_KEY in ~/.lab-portal/secrets.env, never in the browser or git).
// Gap OKs first: without --yes every change only PRINTS what it would do.
// Places are written "Drive/Folder/Sub" where Drive is "Whole lab" or a group name.
//   node scripts/storage.js ls ["Whole lab/Papers"]
//   node scripts/storage.js mkdir "RA/Coding round 1" [--yes]
//   node scripts/storage.js put <file> [<file> …] --to "Whole lab/Papers" [--title "…"] [--yes]
//   node scripts/storage.js mv <file id> --to "RA/Coding round 1" [--title "New name"] [--yes]   (across drives too)
//   node scripts/storage.js rm <file id> [--yes]        node scripts/storage.js rm-news <path> [<path> …] [--yes]
const fs = require('fs'), path = require('path');
const { Client } = require('../tests/node_modules/pg');
const URL = 'https://besicdfanpioxyteqlrg.supabase.co', KEY = process.env.SUPABASE_SERVICE_KEY;
const ADMIN_EMAIL = process.env.LAB_ADMIN_EMAIL || 'napat.sr@chula.ac.th', MAX = 20 * 1024 * 1024;
const argv = process.argv.slice(2), cmd = argv[0];
const arg = (k) => { const i = argv.indexOf(k); return i > 0 ? argv[i + 1] : undefined; };
const yes = argv.includes('--yes');
const pos = argv.slice(1).filter((a, i, all) => !a.startsWith('--') && !(i > 0 && ['--to', '--title'].includes(all[i - 1])));
if (!process.env.SUPABASE_DB_PASSWORD || !KEY) { console.error('load ~/.lab-portal/secrets.env first (needs SUPABASE_SERVICE_KEY)'); process.exit(1); }
const MIME = { '.pdf': 'application/pdf', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.csv': 'text/csv', '.md': 'text/markdown', '.txt': 'text/plain', '.mp4': 'video/mp4', '.zip': 'application/zip' };
const api = async (method, p, body, type) => { const r = await fetch(URL + '/storage/v1/' + p, { method, body,
  headers: { Authorization: 'Bearer ' + KEY, apikey: KEY, ...(type ? { 'Content-Type': type } : {}) } }); if (!r.ok) throw new Error(`storage ${method} ${p}: ${r.status} ${await r.text()}`); return r; };

(async () => {
  const c = new Client({ host: 'aws-0-ap-southeast-1.pooler.supabase.com', port: 5432, database: 'postgres',
    user: 'postgres.besicdfanpioxyteqlrg', password: process.env.SUPABASE_DB_PASSWORD, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const q = async (s, p) => (await c.query(s, p)).rows;
  try {
    await c.query('begin');
    const [gap] = await q('select id from public.members where lower(email) = lower($1)', [ADMIN_EMAIL]);
    await c.query('set local role authenticated');
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: gap.id, role: 'authenticated' })]);
    const groups = await q('select id, name from public.groups'), folders = await q('select * from public.library_folders');
    // "Drive/Folder/Sub" → { gid, folder }; with make=true, missing folders are listed to create
    const place = (p, make) => {
      const [d, ...rest] = (p || '').split('/').map(s => s.trim()).filter(Boolean);
      if (!d) throw new Error('give a place like "Whole lab/Papers"');
      const g = /^(whole )?lab$/i.test(d) ? null : groups.find(x => x.name.toLowerCase() === d.toLowerCase());
      if (g === undefined) throw new Error('no drive called ' + d);
      let folder = null; const missing = [];
      for (const name of rest) {
        const f = folders.find(x => (x.group_id || null) === (g ? g.id : null) && (x.parent_id || null) === folder && x.name.toLowerCase() === name.toLowerCase() && !missing.length);
        if (f) folder = f.id; else if (make) missing.push(name); else throw new Error(`no folder "${name}" in ${p}`);
      }
      return { gid: g ? g.id : null, folder, missing, label: [g ? g.name : 'Whole lab', ...rest].join(' › ') };
    };
    const ensure = async (pl) => { let parent = pl.folder;
      for (const name of pl.missing) parent = (await q('insert into public.library_folders (name, group_id, parent_id) values ($1, $2, $3) returning id', [name, pl.gid, parent]))[0].id;
      return parent; };
    const done = async (msg) => { if (!yes) { console.log('Nothing changed. Re-run with --yes once Gap has OKed it.'); await c.query('rollback'); return; } await c.query('commit'); console.log(msg); };

    if (cmd === 'ls') {
      const files = await q('select id, title, file_name, file_size, group_id, folder_id from public.library_files order by title');
      const pl = pos[0] ? place(pos[0]) : null;
      const drives = pl ? [pl.gid] : [null, ...groups.map(g => g.id)];
      const tree = (gid, parent, ind) => { for (const f of folders.filter(x => (x.group_id || null) === gid && (x.parent_id || null) === parent)) { console.log(`${ind}📁 ${f.name}`); tree(gid, f.id, ind + '  '); }
        for (const f of files.filter(x => (x.group_id || null) === gid && (x.folder_id || null) === parent)) console.log(`${ind}• ${f.title}  (${f.file_name}, ${Math.round((f.file_size || 0) / 1e3)} KB)  ${f.id}`); };
      for (const gid of drives) { console.log(`\n🗂️ ${gid ? groups.find(g => g.id === gid).name : 'Whole lab'}`); tree(gid, pl ? pl.folder : null, '  '); }
      await c.query('rollback'); return;
    }
    if (cmd === 'mkdir') { const pl = place(pos[0], true); if (!pl.missing.length) throw new Error('already there: ' + pl.label);
      console.log('Would create folder(s): ' + pl.label); await ensure(pl); return await done('Created ✅'); }
    if (cmd === 'put') {
      const pl = place(arg('--to'), true); if (!pos.length) throw new Error('give file(s) to upload');
      for (const f of pos) { const st = fs.statSync(f); if (st.size > MAX) throw new Error(`${f} is over 20 MB`); }
      console.log(`Would upload to ${pl.label}${pl.missing.length ? ' (making folder ' + pl.missing.join(' › ') + ')' : ''}:\n` + pos.map(f => `  • ${path.basename(f)} (${Math.round(fs.statSync(f).size / 1e3)} KB)`).join('\n'));
      if (!yes) return await done();
      const folder = await ensure(pl);
      for (const [i, f] of pos.entries()) {
        const ext = path.extname(f).toLowerCase(), key = `${pl.gid || 'lab'}/${Date.now()}-${i}${ext}`;
        await api('POST', `object/library/${key}`, fs.readFileSync(f), MIME[ext] || 'application/octet-stream');
        try { await q('insert into public.library_files (title, file_path, file_name, file_size, group_id, folder_id) values ($1, $2, $3, $4, $5, $6)',
          [pos.length === 1 && arg('--title') ? arg('--title') : path.basename(f, ext), key, path.basename(f), fs.statSync(f).size, pl.gid, folder]);
        } catch (e) { await api('DELETE', `object/library/${key}`); throw e; }
      }
      return await done(`Uploaded ${pos.length} ✅`);
    }
    const id = pos[0], [file] = id ? await q('select * from public.library_files where id = $1', [id]) : [];
    if (cmd === 'mv') {
      if (!file) throw new Error('no file with that id (see ls)');
      const pl = place(arg('--to'), true), title = arg('--title') || file.title;
      console.log(`Would move "${file.title}" → ${pl.label}${title !== file.title ? ` as "${title}"` : ''}`);
      if (!yes) return await done();
      const folder = await ensure(pl);
      if ((file.group_id || null) === pl.gid) await q('update public.library_files set folder_id = $2, title = $3 where id = $1', [id, folder, title]);
      else {   // across drives: the stored path names the drive, so copy the bytes to the new drive's folder, then swap the row
        const key = `${pl.gid || 'lab'}/${Date.now()}${path.extname(file.file_name).toLowerCase()}`;
        await api('POST', 'object/copy', JSON.stringify({ bucketId: 'library', sourceKey: file.file_path, destinationKey: key }), 'application/json');
        await q('insert into public.library_files (title, note, file_path, file_name, file_size, group_id, folder_id) values ($1, $2, $3, $4, $5, $6, $7)', [title, file.note, key, file.file_name, file.file_size, pl.gid, folder]);
        await q('delete from public.library_files where id = $1', [id]);
        await c.query('commit'); await api('DELETE', `object/library/${file.file_path}`); console.log('Moved ✅'); return;
      }
      return await done('Moved ✅');
    }
    if (cmd === 'rm') { if (!file) throw new Error('no file with that id'); console.log(`Would delete "${file.title}" (${file.file_name})`);
      if (!yes) return await done(); await q('delete from public.library_files where id = $1', [id]); await c.query('commit');
      await api('DELETE', `object/library/${file.file_path}`); console.log('Deleted ✅'); return; }
    if (cmd === 'rm-news') { console.log('Would delete news photo file(s): ' + pos.join(', ')); if (!yes) return await done();
      await api('DELETE', 'object/news', JSON.stringify({ prefixes: pos }), 'application/json'); await c.query('rollback'); console.log('Deleted ✅'); return; }
    throw new Error('commands: ls | mkdir | put | mv | rm | rm-news');
  } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { await c.end(); }
})().catch(e => { console.error(e.message); process.exit(1); });

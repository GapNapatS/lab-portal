// Lab Portal front end. All access rules are enforced by the database (row-level security);
// this file only decides what to show. Times are shown and typed in Bangkok time.
const sb = supabase.createClient(LAB.url, LAB.anonKey);
const $app = document.getElementById('app');
const MAX = 20 * 1024 * 1024;
const S = { user: null, me: null, leadOf: [], tab: 'mine' };

// ---------- helpers ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (t) => new Date(t).toLocaleString('en-GB', { timeZone: 'Asia/Bangkok', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const bkkDate = (t) => new Date(new Date(t).getTime() + 7 * 3600e3).toISOString().slice(0, 10);
const toLocalInput = (t) => new Date(new Date(t).getTime() + 7 * 3600e3).toISOString().slice(0, 16); // for datetime-local, Bangkok
const fromLocalInput = (v) => new Date(v + ':00+07:00').toISOString();
const ICON = { 'on-time': '✅', late: '🟧', missing: '❌', pending: '⏳', 'not-assigned': '—' };
const LABEL = { 'on-time': 'on time', late: 'late', missing: 'missing', pending: 'not yet due', 'not-assigned': 'not assigned' };
const isAdmin = () => S.me && S.me.role === 'admin';
const isLead = () => S.leadOf.length > 0;
function must({ data, error }) { if (error) throw error; return data; }
function flash(msg, err) { const d = document.createElement('div'); d.className = 'msg' + (err ? ' err' : ''); d.textContent = msg; $app.prepend(d); setTimeout(() => d.remove(), 6000); }
async function guard(fn) { try { await fn(); } catch (e) { console.error(e); flash(e.message || String(e), true); } }
function dialog(html) { document.getElementById('dlg-body').innerHTML = html; document.getElementById('dlg').showModal(); }
document.getElementById('dlg-close').onclick = () => document.getElementById('dlg').close();

// ---------- sign-in ----------
function signedOut() {
  document.getElementById('who').textContent = ''; document.getElementById('out-btn').innerHTML = '';
  $app.innerHTML = `<div class="center"><h2>Sign in to see your lab tasks</h2>
    <button class="primary" id="chula">Sign in with your Chula account</button>
    <button id="gmail">Sign in with Google (personal Gmail)</button>
    <p class="dim">Use the same account every time: your tasks and submissions belong to the account you joined with.</p></div>`;
  const back = location.origin + location.pathname;
  // hd=chula.ac.th sends Google straight to Chula's own login page (tested 2026-12-02)
  document.getElementById('chula').onclick = () => sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: back, queryParams: { hd: 'chula.ac.th' } } });
  document.getElementById('gmail').onclick = () => sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: back, queryParams: { prompt: 'select_account' } } });
}

async function start(user) {
  S.user = user;
  document.getElementById('who').textContent = user.email;
  document.getElementById('out-btn').innerHTML = '<button class="small" id="bye">Sign out</button>';
  document.getElementById('bye').onclick = async () => { await sb.auth.signOut(); S.user = S.me = null; signedOut(); };
  const rows = must(await sb.from('members').select('id,email,name,role,status').eq('id', user.id));
  S.me = rows[0] || null;
  if (!S.me) return joinForm();
  if (S.me.status === 'pending') return info('Your request to join is waiting for Gap to approve it. You will see your tasks here once approved.');
  if (S.me.status === 'removed') return info('Your access to the lab portal has ended. If this is a mistake, ask Gap.');
  S.leadOf = must(await sb.from('group_members').select('group_id').eq('member_id', user.id).eq('is_lead', true)).map(r => r.group_id);
  render();
}
function info(text) { $app.innerHTML = `<div class="card center"><p>${esc(text)}</p></div>`; }

function joinForm() {
  $app.innerHTML = `<div class="card" style="max-width:520px;margin:6vh auto">
    <h2>Join the lab portal</h2>
    <p class="dim">You're signed in as <b>${esc(S.user.email)}</b>, which isn't on the lab list yet. Send a request and Gap will approve it.</p>
    <label>Your name (as the lab knows you)</label><input id="j-name" maxlength="80" value="${esc(S.user.user_metadata?.full_name || '')}">
    <label>Personal email (optional, for when your university account stops working)</label><input id="j-personal" type="email">
    <p><button class="primary" id="j-send">Send request</button></p></div>`;
  document.getElementById('j-send').onclick = () => guard(async () => {
    const name = document.getElementById('j-name').value.trim();
    const personal = document.getElementById('j-personal').value.trim() || null;
    if (!name) throw new Error('Please type your name.');
    must(await sb.from('members').insert({ id: S.user.id, email: S.user.email, name, personal_email: personal }));
    await start(S.user);
  });
}

// ---------- layout ----------
function render() {
  if (S.rt) { sb.removeChannel(S.rt); S.rt = null; }
  if (S.obs) { S.obs.disconnect(); S.obs = null; }
  const tabs = [['mine', 'My tasks'], ['news', 'News'], ['files', 'Files'], ['chat', 'Chat']];
  if (isAdmin() || isLead()) tabs.push(['grid', 'Who submitted'], ['manage', 'Set tasks']);
  if (isAdmin()) tabs.push(['people', 'People']);
  $app.innerHTML = `<nav class="tabs">${tabs.map(([k, l]) => `<button data-tab="${k}" class="${S.tab === k ? 'on' : ''}">${l}</button>`).join('')}</nav>` + '<div id="view"><p class="dim">Loading…</p></div>';
  $app.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { S.tab = b.dataset.tab; render(); });
  guard(({ mine: viewMine, news: viewNews, files: viewFiles, chat: viewChat, grid: viewGrid, manage: viewManage, people: viewPeople })[S.tab]);
}
const $view = () => document.getElementById('view');

// ---------- My tasks ----------
async function loadTasks() {
  const [tasks, parts, tg, tm, gm] = await Promise.all([
    sb.from('tasks').select('*').order('created_at', { ascending: false }),
    sb.from('task_parts').select('*').order('position'),
    sb.from('task_groups').select('*'),
    sb.from('task_members').select('*'),
    sb.from('group_members').select('*'),
  ]).then(rs => rs.map(must));
  return { tasks, parts, tg, tm, gm };
}
function assignedToMe(t, d) {
  const myGroups = d.gm.filter(r => r.member_id === S.user.id).map(r => r.group_id);
  return t.assign_all || d.tm.some(r => r.task_id === t.id && r.member_id === S.user.id) || d.tg.some(r => r.task_id === t.id && myGroups.includes(r.group_id));
}

async function viewMine() {
  const d = await loadTasks();
  const mine = d.tasks.filter(t => t.status !== 'draft' && assignedToMe(t, d));
  const subs = must(await sb.from('submissions').select('*').order('submitted_at', { ascending: false }));
  const names = Object.fromEntries(must(await sb.from('members').select('id,name')).map(m => [m.id, m.name]));
  if (!mine.length) { $view().innerHTML = '<div class="card"><p>No tasks for you right now.</p></div>'; return; }
  $view().innerHTML = mine.map(t => {
    const ps = d.parts.filter(p => p.task_id === t.id);
    return `<div class="card"><h2>${esc(t.title)}</h2>
      <p>${t.status === 'closed' ? '<span class="chip">closed</span>' : ''}${t.mode === 'group' ? '<span class="chip">group task: your group sees each other\'s work</span>' : ''}</p>
      ${t.brief ? `<pre class="text">${esc(t.brief)}</pre>` : ''}
      ${t.brief_url ? `<p><a href="${esc(t.brief_url)}" target="_blank" rel="noopener">Open the brief</a></p>` : ''}
      ${ps.map(p => partBlock(t, p, subs, names)).join('')}</div>`;
  }).join('');
  bindSubmit(d, subs);
  bindOpen();
}
function partBlock(t, p, subs, names) {
  const mineSubs = subs.filter(s => s.part_id === p.id && s.member_id === S.user.id);
  const latest = mineSubs[0];
  const st = latest ? (new Date(latest.submitted_at) > new Date(p.deadline) ? 'late' : 'on-time') : (Date.now() > new Date(p.deadline) ? 'missing' : 'pending');
  const others = t.mode === 'group' ? subs.filter(s => s.part_id === p.id && s.member_id !== S.user.id) : [];
  const can = t.status === 'open';
  return `<div class="part"><div class="part-head"><b>${esc(p.title)}</b>
      <span class="dim">due ${fmt(p.deadline)} · <span class="s-${st}">${ICON[st]} ${latest ? 'submitted ' + LABEL[st] : LABEL[st]}</span></span></div>
    ${mineSubs.length ? `<ul class="list">${mineSubs.map((s, i) => `<li>${i === 0 ? '<b>Latest</b>' : 'Earlier'} · ${fmt(s.submitted_at)} · ${subLink(s)}</li>`).join('')}</ul>` : ''}
    ${others.length ? `<p class="dim" style="margin:8px 0 0">Your group:</p><ul class="list">${others.map(s => `<li>${esc(names[s.member_id] || '?')} · ${fmt(s.submitted_at)} · ${subLink(s)}</li>`).join('')}</ul>` : ''}
    ${can ? `<details style="margin-top:8px"><summary>${latest ? 'Submit a new version' : 'Submit'}</summary>
      <label>Text (optional if you attach a file)</label><textarea data-text="${p.id}"></textarea>
      <label>File (up to 20 MB; bigger files: paste a Drive link in the text box)</label><input type="file" data-file="${p.id}">
      <p><button class="primary" data-submit="${p.id}" data-task="${t.id}">Submit</button></p></details>` : ''}</div>`;
}
const subLink = (s) => `<a href="#" data-open="${s.id}">${s.file_path ? esc(s.file_name || 'file') : 'text'}</a>${s.file_path && s.text ? ' + text' : ''}`;

function bindSubmit(d, subs) {
  $view().querySelectorAll('[data-submit]').forEach(b => b.onclick = () => guard(async () => {
    const partId = b.dataset.submit, taskId = b.dataset.task;
    const text = $view().querySelector(`[data-text="${partId}"]`).value.trim();
    const file = $view().querySelector(`[data-file="${partId}"]`).files[0];
    if (!text && !file) throw new Error('Add some text or a file first.');
    if (file && file.size > MAX) throw new Error('File is over 20 MB. Put it in your Drive and paste the link as text instead.');
    b.disabled = true; b.textContent = 'Sending…';
    try {
      const row = { part_id: partId, text: text || null };
      if (file) {
        const part = d.parts.find(p => p.id === partId);
        const ext = (/\.[A-Za-z0-9]{1,6}$/.exec(file.name) || [''])[0];
        const key = `${taskId}/${S.user.id}/${Date.now()}${ext.toLowerCase()}`;
        must(await sb.storage.from('submissions').upload(key, file, { contentType: file.type || 'application/octet-stream' }));
        Object.assign(row, { file_path: key, file_size: file.size, file_name: `${S.me.name} — ${part.title} — ${bkkDate(Date.now())}${ext}` });
      }
      must(await sb.from('submissions').insert(row));
      flash('Submitted ✅'); render();
    } finally { b.disabled = false; b.textContent = 'Submit'; }
  }));
}

// Open a submission: text in a dialog, file through a 5-minute private link.
function bindOpen(root = $view()) {
  root.querySelectorAll('[data-open]').forEach(a => a.onclick = (e) => { e.preventDefault(); guard(() => openSub(a.dataset.open)); });
}
async function openSub(id) {
  const s = must(await sb.from('submissions').select('*').eq('id', id).single());
  let link = '';
  if (s.file_path) {
    const u = must(await sb.storage.from('submissions').createSignedUrl(s.file_path, 300, { download: s.file_name || true }));
    link = `<p><a class="btn" href="${esc(u.signedUrl)}">Download ${esc(s.file_name || 'file')}</a></p>`;
  }
  dialog(`<h2>Submission</h2><p class="dim">${fmt(s.submitted_at)}</p>${link}${s.text ? `<pre class="text">${esc(s.text)}</pre>` : ''}`);
}

// ---------- Who submitted (admin + leads) ----------
async function viewGrid() {
  const rows = must(await sb.rpc('who_submitted'));
  if (!rows.length) { $view().innerHTML = '<div class="card"><p>Nothing to show yet: the grid lists members (admins are left out) against open or closed tasks.</p></div>'; return; }
  const byTask = {};
  rows.forEach(r => { (byTask[r.task_id] ||= { title: r.task_title, parts: new Map(), members: new Map(), cells: {} });
    const t = byTask[r.task_id]; t.parts.set(r.part_id, r); t.members.set(r.member_id, r.member_name); t.cells[r.part_id + '|' + r.member_id] = r; });
  const open = rows.filter(r => r.status === 'missing').length;
  $view().innerHTML = `<p class="legend">✅ on time · 🟧 late · ❌ missing (deadline passed) · ⏳ not yet due · — not assigned. Click a ✅ or 🟧 to open it. ${open ? `<b class="s-missing">${open} missing</b>` : ''}</p>` +
    Object.values(byTask).map(t => `<div class="card"><h2>${esc(t.title)}</h2><div class="grid-wrap"><table class="grid">
      <tr><th>Member</th>${[...t.parts.values()].map(p => `<th>${esc(p.part_title)}<br><span class="dim">${fmt(p.deadline)}</span></th>`).join('')}</tr>
      ${[...t.members.entries()].map(([mid, name]) => `<tr><td>${esc(name)}</td>${[...t.parts.keys()].map(pid => {
        const c = t.cells[pid + '|' + mid];
        return `<td class="cell s-${c.status}" ${c.submission_id ? `data-open="${c.submission_id}"` : ''} title="${LABEL[c.status]}">${ICON[c.status]}${c.submitted_at ? ` <span class="dim">${fmt(c.submitted_at)}${c.versions > 1 ? ' · v' + c.versions : ''}</span>` : ''}</td>`;
      }).join('')}</tr>`).join('')}</table></div></div>`).join('');
  $view().querySelectorAll('td[data-open]').forEach(td => td.onclick = () => guard(() => openSub(td.dataset.open)));
}

// ---------- Set tasks (admin + leads) ----------
async function viewManage() {
  const d = await loadTasks();
  const groups = must(await sb.from('groups').select('*').order('name'));
  const people = must(await sb.from('members').select('id,name,status,role').eq('status', 'active').order('name'));
  const editable = d.tasks.filter(t => isAdmin() || t.created_by === S.user.id);
  $view().innerHTML = `<p><button class="primary" id="new-task">New task</button></p>` + (editable.length ? editable.map(t => {
    const ps = d.parts.filter(p => p.task_id === t.id);
    const who = t.assign_all ? 'whole lab' : [...d.tg.filter(r => r.task_id === t.id).map(r => (groups.find(g => g.id === r.group_id) || {}).name),
      ...d.tm.filter(r => r.task_id === t.id).map(r => (people.find(m => m.id === r.member_id) || {}).name)].filter(Boolean).join(', ') || 'nobody yet';
    return `<div class="card"><h2>${esc(t.title)} <span class="chip">${t.status}</span>${t.mode === 'group' ? '<span class="chip">group</span>' : ''}</h2>
      <p class="dim">For: ${esc(who)} · ${ps.map(p => esc(p.title) + ' due ' + fmt(p.deadline)).join(' · ') || 'no parts yet'}</p>
      <div class="row" style="flex:0"><button class="small" data-edit="${t.id}">Edit</button>
      ${t.status !== 'open' ? `<button class="small" data-status="open" data-id="${t.id}">Open it (members see it)</button>` : ''}
      ${t.status === 'open' ? `<button class="small" data-status="closed" data-id="${t.id}">Close (no more submissions)</button>` : ''}
      ${t.status !== 'draft' ? `<button class="small" data-status="draft" data-id="${t.id}">Back to draft (hide)</button>` : ''}</div></div>`;
  }).join('') : '<div class="card"><p class="dim">No tasks yet.</p></div>');
  document.getElementById('new-task').onclick = () => taskForm(null, d, groups, people);
  $view().querySelectorAll('[data-edit]').forEach(b => b.onclick = () => taskForm(d.tasks.find(t => t.id === b.dataset.edit), d, groups, people));
  $view().querySelectorAll('[data-status]').forEach(b => b.onclick = () => guard(async () => {
    must(await sb.from('tasks').update({ status: b.dataset.status }).eq('id', b.dataset.id)); render();
  }));
}

function taskForm(t, d, groups, people) {
  const myGroups = isAdmin() ? groups : groups.filter(g => S.leadOf.includes(g.id));
  const inMyGroups = new Set(d.gm.filter(r => myGroups.some(g => g.id === r.group_id)).map(r => r.member_id));
  const pickable = isAdmin() ? people : people.filter(m => inMyGroups.has(m.id));
  const tgSet = new Set(t ? d.tg.filter(r => r.task_id === t.id).map(r => r.group_id) : []);
  const tmSet = new Set(t ? d.tm.filter(r => r.task_id === t.id).map(r => r.member_id) : []);
  const parts = t ? d.parts.filter(p => p.task_id === t.id) : [];
  const partRow = (p = {}) => `<div class="row part-row" data-pid="${p.id || ''}"><input placeholder="Part name, e.g. Draft" class="p-title" value="${esc(p.title || '')}">
    <input type="datetime-local" class="p-dl" value="${p.deadline ? toLocalInput(p.deadline) : ''}"><button class="small p-del" style="flex:0">Remove</button></div>`;
  $view().innerHTML = `<div class="card"><h2>${t ? 'Edit task' : 'New task'}</h2>
    <label>Title</label><input id="f-title" maxlength="120" value="${esc(t?.title || '')}">
    <label>Brief (what to do)</label><textarea id="f-brief">${esc(t?.brief || '')}</textarea>
    <label>Link to a brief file (optional)</label><input id="f-url" value="${esc(t?.brief_url || '')}" placeholder="https://…">
    <label>Who sees each other's work</label><select id="f-mode"><option value="individual">Individual: each member sees only their own</option>
      <option value="group" ${t?.mode === 'group' ? 'selected' : ''}>Group task: group mates see each other's submissions</option></select>
    <label>Who it's for</label>
    ${isAdmin() ? `<label style="color:inherit"><input type="checkbox" id="f-all" style="width:auto" ${t?.assign_all ? 'checked' : ''}> Whole lab</label>` : ''}
    ${myGroups.map(g => `<label style="color:inherit"><input type="checkbox" class="f-g" value="${g.id}" style="width:auto" ${tgSet.has(g.id) ? 'checked' : ''}> Group: ${esc(g.name)}</label>`).join('')}
    <details ${tmSet.size ? 'open' : ''}><summary class="dim">Or pick people by name</summary>${pickable.map(m => `<label style="color:inherit"><input type="checkbox" class="f-m" value="${m.id}" style="width:auto" ${tmSet.has(m.id) ? 'checked' : ''}> ${esc(m.name)}</label>`).join('')}</details>
    <label>Parts and deadlines (Bangkok time)</label><div id="f-parts">${(parts.length ? parts : [{}]).map(partRow).join('')}</div>
    <p><button class="small" id="f-add">Add a part</button></p>
    <label>Status</label><select id="f-status">${['draft', 'open', 'closed'].map(s => `<option ${((t?.status) || 'draft') === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
    <p class="dim">Draft = only you see it. Open = members see it and can submit. Closed = visible, no more submissions.</p>
    <p class="row" style="flex:0"><button class="primary" id="f-save">Save</button><button id="f-cancel">Cancel</button></p></div>`;
  const wire = () => document.querySelectorAll('.p-del').forEach(b => b.onclick = () => b.closest('.part-row').remove());
  wire();
  document.getElementById('f-add').onclick = () => { document.getElementById('f-parts').insertAdjacentHTML('beforeend', partRow()); wire(); };
  document.getElementById('f-cancel').onclick = () => render();
  document.getElementById('f-save').onclick = () => guard(async () => {
    const v = (id) => document.getElementById(id).value.trim();
    const rec = { title: v('f-title'), brief: v('f-brief') || null, brief_url: v('f-url') || null, mode: v('f-mode'), status: v('f-status'),
      assign_all: isAdmin() ? document.getElementById('f-all').checked : false };
    if (!rec.title) throw new Error('Give the task a title.');
    const rows = [...document.querySelectorAll('.part-row')].map(r => ({ id: r.dataset.pid || null, title: r.querySelector('.p-title').value.trim(), dl: r.querySelector('.p-dl').value }));
    if (!rows.length) throw new Error('Add at least one part with a deadline.');
    if (rows.some(r => !r.title || !r.dl)) throw new Error('Every part needs a name and a deadline.');
    const gs = [...document.querySelectorAll('.f-g:checked')].map(c => c.value), ms = [...document.querySelectorAll('.f-m:checked')].map(c => c.value);
    if (!rec.assign_all && !gs.length && !ms.length && rec.status !== 'draft') throw new Error('Pick who the task is for (or keep it as a draft).');
    const removed = parts.filter(p => !rows.some(r => r.id === p.id));
    if (removed.length && !confirm(`Remove part(s): ${removed.map(p => p.title).join(', ')}? Any submissions to them are deleted too.`)) return;
    let id = t?.id;
    if (t) must(await sb.from('tasks').update(rec).eq('id', id));
    else id = must(await sb.from('tasks').insert(rec).select('id').single()).id;
    // assignment: replace
    must(await sb.from('task_groups').delete().eq('task_id', id));
    must(await sb.from('task_members').delete().eq('task_id', id));
    if (gs.length) must(await sb.from('task_groups').insert(gs.map(g => ({ task_id: id, group_id: g }))));
    if (ms.length) must(await sb.from('task_members').insert(ms.map(m => ({ task_id: id, member_id: m }))));
    for (const p of removed) must(await sb.from('task_parts').delete().eq('id', p.id));
    for (const [i, r] of rows.entries()) {
      const pr = { task_id: id, title: r.title, deadline: fromLocalInput(r.dl), position: i + 1 };
      if (r.id) must(await sb.from('task_parts').update(pr).eq('id', r.id)); else must(await sb.from('task_parts').insert(pr));
    }
    flash('Saved ✅'); render();
  });
}

// ---------- People (admin) ----------
async function viewPeople() {
  const [roster, groups, gm] = await Promise.all([sb.rpc('admin_roster'), sb.from('groups').select('*').order('name'), sb.from('group_members').select('*')]).then(rs => rs.map(must));
  const gname = Object.fromEntries(groups.map(g => [g.id, g.name]));
  const groupSel = (cls, mid) => `<select class="${cls}" data-m="${mid}" style="width:auto"><option value="">add to group…</option>${groups.map(g => `<option value="${g.id}">${esc(g.name)}</option>`).join('')}</select>`;
  const pending = roster.filter(r => r.status === 'pending'), active = roster.filter(r => r.status === 'active'), gone = roster.filter(r => r.status === 'removed');
  $view().innerHTML = `
    <div class="card"><h2>Join requests ${pending.length ? `(${pending.length})` : ''}</h2>${pending.length ? pending.map(r => `<div class="part">
      <b>${esc(r.name)}</b> <span class="dim">${esc(r.email)}${r.personal_email ? ' · ' + esc(r.personal_email) : ''} · asked ${fmt(r.created_at)}</span>
      <div class="row" style="margin-top:6px">${groupSel('approve-g', r.id)}<button class="small primary" data-approve="${r.id}" style="flex:0">Approve</button><button class="small" data-reject="${r.id}" style="flex:0">Reject</button></div></div>`).join('') : '<p class="dim">None waiting.</p>'}</div>
    <div class="card"><h2>Members</h2>${active.map(r => {
      const mine = gm.filter(x => x.member_id === r.id);
      return `<div class="part"><b>${esc(r.name)}</b>${r.role === 'admin' ? ' <span class="chip">admin</span>' : ''} <span class="dim">${esc(r.email)}${r.personal_email ? ' · ' + esc(r.personal_email) : ''}</span>
      <div class="row" style="margin-top:6px">${mine.map(x => `<span class="chip" style="flex:0">${esc(gname[x.group_id])}${x.is_lead ? ' (lead)' : ''}
        <a href="#" data-lead="${x.group_id}|${r.id}|${!x.is_lead}">${x.is_lead ? 'unmake lead' : 'make lead'}</a> · <a href="#" data-ungroup="${x.group_id}|${r.id}">remove</a></span>`).join('')}
        ${groupSel('add-g', r.id)}${r.role !== 'admin' ? `<button class="small" data-remove="${r.id}" style="flex:0">End access</button>` : ''}</div></div>`; }).join('')}</div>
    <div class="card"><h2>Groups</h2><p class="dim">${groups.map(g => esc(g.name)).join(' · ') || 'No groups yet.'}</p>
      <div class="row"><input id="g-name" placeholder="New group name, e.g. RA"><button class="small" id="g-add" style="flex:0">Add group</button></div></div>
    ${gone.length ? `<div class="card"><h2>Access ended</h2>${gone.map(r => `<p>${esc(r.name)} <span class="dim">${esc(r.email)}</span> <button class="small" data-restore="${r.id}">Restore</button></p>`).join('')}</div>` : ''}`;
  const q = (sel, fn) => $view().querySelectorAll(sel).forEach(el => (el.tagName === 'SELECT' ? (el.onchange = () => el.value && guard(() => fn(el))) : (el.onclick = (e) => { e.preventDefault(); guard(() => fn(el)); })));
  const setStatus = async (id, status) => { must(await sb.from('members').update({ status }).eq('id', id)); render(); };
  q('[data-approve]', async (b) => {
    const g = $view().querySelector(`.approve-g[data-m="${b.dataset.approve}"]`).value;
    if (g) must(await sb.from('group_members').insert({ group_id: g, member_id: b.dataset.approve }));
    await setStatus(b.dataset.approve, 'active');
  });
  q('[data-reject]', (b) => confirm('Reject this request?') && setStatus(b.dataset.reject, 'removed'));
  q('[data-remove]', (b) => confirm('End this member\'s access? Their work stays.') && setStatus(b.dataset.remove, 'removed'));
  q('[data-restore]', (b) => setStatus(b.dataset.restore, 'active'));
  q('.add-g', async (s) => { must(await sb.from('group_members').insert({ group_id: s.value, member_id: s.dataset.m })); render(); });
  q('[data-lead]', async (a) => { const [g, m, v] = a.dataset.lead.split('|'); must(await sb.from('group_members').update({ is_lead: v === 'true' }).eq('group_id', g).eq('member_id', m)); render(); });
  q('[data-ungroup]', async (a) => { const [g, m] = a.dataset.ungroup.split('|'); must(await sb.from('group_members').delete().eq('group_id', g).eq('member_id', m)); render(); });
  document.getElementById('g-add').onclick = () => guard(async () => {
    const name = document.getElementById('g-name').value.trim(); if (!name) return;
    must(await sb.from('groups').insert({ name })); render();
  });
}

// ---------- shared bits for M3 ----------
async function lookups() {
  const [groups, names] = await Promise.all([sb.from('groups').select('id,name').order('name'), sb.rpc('member_names')]).then(rs => rs.map(must));
  return { gname: Object.fromEntries(groups.map(g => [g.id, g.name])), groups, name: Object.fromEntries(names.map(n => [n.id, n.name])) };
}
// Where I may post: admin = whole lab + every group; lead = groups they lead.
const targetSelect = (id, groups) => `<select id="${id}">${isAdmin() ? '<option value="">Whole lab</option>' : ''}${groups.filter(g => isAdmin() || S.leadOf.includes(g.id)).map(g => `<option value="${g.id}">Group: ${esc(g.name)}</option>`).join('')}</select>`;
const scopeChip = (gid, L) => `<span class="chip">${gid ? esc(L.gname[gid] || 'group') : 'whole lab'}</span>`;
const safeExt = (n) => ((/\.[A-Za-z0-9]{1,6}$/.exec(n) || [''])[0]).toLowerCase();
async function download(bucket, path, name) {
  const u = must(await sb.storage.from(bucket).createSignedUrl(path, 300, { download: name || true }));
  location.href = u.signedUrl;
}

// ---------- News (Facebook-style: newest first, Read button; admin alone sees who has seen each post) ----------
const SIGN_OFF = 'Written by AI, approved by Aj Gap.';
async function viewNews() {
  const L = await lookups();
  const items = must(await sb.from('announcements').select('*').order('created_at', { ascending: false }).limit(100));
  const ids = items.map(a => a.id);
  const reads = ids.length ? must(await sb.from('announcement_reads').select('*').in('announcement_id', ids)) : [];
  let views = [], people = [], gm = [];
  if (isAdmin() && ids.length) [views, people, gm] = await Promise.all([
    sb.from('announcement_views').select('*').in('announcement_id', ids),
    sb.from('members').select('id,name,role,status').eq('status', 'active').neq('role', 'admin').order('name'),
    sb.from('group_members').select('group_id,member_id'),
  ]).then(rs => rs.map(must));
  const canPost = isAdmin() || isLead();
  const short = (t) => new Date(t).toLocaleString('en-GB', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const seenBlock = (a) => {   // admin only; members are never shown this
    const audience = a.group_id ? people.filter(p => gm.some(g => g.group_id === a.group_id && g.member_id === p.id)) : people;
    const v = views.filter(x => x.announcement_id === a.id);
    const seen = audience.filter(p => v.some(x => x.member_id === p.id)), not = audience.filter(p => !seen.includes(p));
    return `<details class="seen"><summary>Seen by ${seen.length} of ${audience.length}</summary>
      ${seen.length ? `<p>Seen: ${seen.map(p => `${esc(p.name)} <span class="dim">(${short(v.find(x => x.member_id === p.id).first_seen_at)})</span>`).join(', ')}</p>` : ''}
      ${not.length ? `<p class="dim">Not seen yet: ${not.map(p => esc(p.name)).join(', ')}</p>` : ''}</details>`;
  };
  const card = (a) => {
    const r = reads.filter(x => x.announcement_id === a.id), mine = r.some(x => x.member_id === S.user.id);
    return `<div class="card post" data-post="${a.id}"><h2>${esc(a.title)}</h2>
      <p class="dim">${scopeChip(a.group_id, L)}${esc(L.name[a.author_id] || '')} · ${fmt(a.created_at)}</p>
      ${a.body ? `<pre class="text">${esc(a.body)}</pre>` : ''}${a.ai_written ? `<p class="signoff">${SIGN_OFF}</p>` : ''}
      <div class="post-bar">${isAdmin() ? '' : `<button class="read-btn ${mine ? 'on' : ''}" data-read="${a.id}">${mine ? "✓ I've read this" : "I've read this"}</button>`}
        ${r.length ? `<span class="dim">Read by ${r.map(x => esc(L.name[x.member_id] || '?')).join(', ')}</span>` : ''}
        ${isAdmin() || a.author_id === S.user.id ? `<button class="small" data-del-news="${a.id}">Delete</button>` : ''}</div>
      ${isAdmin() ? seenBlock(a) : ''}</div>`;
  };
  $view().innerHTML = (canPost ? `<div class="card"><h2>Post an announcement</h2>
      <label>Title</label><input id="n-title" maxlength="120"><label>Message</label><textarea id="n-body"></textarea>
      <label>For</label>${targetSelect('n-to', L.groups)}
      <label class="check"><input type="checkbox" id="n-email" checked> Also email it to everyone it's for (sending starts with M4)</label>
      <p><button class="primary" id="n-post">Post</button></p></div>` : '') +
    (items.length ? items.map(card).join('') : '<div class="card"><p class="dim">No announcements yet.</p></div>');
  if (canPost) document.getElementById('n-post').onclick = () => guard(async () => {
    const title = document.getElementById('n-title').value.trim(); if (!title) throw new Error('Give it a title.');
    must(await sb.from('announcements').insert({ title, body: document.getElementById('n-body').value.trim(),
      group_id: document.getElementById('n-to').value || null, email_on_post: document.getElementById('n-email').checked }));
    flash('Posted ✅'); render();
  });
  $view().querySelectorAll('[data-read]').forEach(b => b.onclick = () => guard(async () => {
    const id = b.dataset.read;
    if (b.classList.contains('on')) must(await sb.from('announcement_reads').delete().eq('announcement_id', id).eq('member_id', S.user.id));
    else must(await sb.from('announcement_reads').insert({ announcement_id: id }));
    render();
  }));
  $view().querySelectorAll('[data-del-news]').forEach(b => b.onclick = () => guard(async () => {
    if (!confirm('Delete this announcement?')) return;
    must(await sb.from('announcement_reads').delete().eq('announcement_id', b.dataset.delNews).eq('member_id', S.user.id));
    must(await sb.from('announcements').delete().eq('id', b.dataset.delNews)); render();
  }));
  if (!isAdmin()) watchSeen();
}
// A post counts as seen once at least 60% of it has been on screen for 1.5 s. Sent in small batches.
function watchSeen() {
  const timers = new Map(), queue = new Set();
  let flushT = null;
  const flush = () => { flushT = null; const ids = [...queue]; queue.clear(); if (ids.length) sb.rpc('mark_seen', { ids }).then(() => {}, () => {}); };
  S.obs = new IntersectionObserver((entries) => entries.forEach(e => {
    const id = e.target.dataset.post;
    if (e.isIntersecting) { if (!timers.has(id)) timers.set(id, setTimeout(() => { queue.add(id); S.obs?.unobserve(e.target); flushT = flushT || setTimeout(flush, 500); }, 1500)); }
    else { clearTimeout(timers.get(id)); timers.delete(id); }
  }), { threshold: 0.6 });
  $view().querySelectorAll('[data-post]').forEach(el => S.obs.observe(el));
}

// ---------- Files library ----------
async function viewFiles() {
  const L = await lookups();
  const files = must(await sb.from('library_files').select('*').order('created_at', { ascending: false }));
  const canAdd = isAdmin() || isLead();
  $view().innerHTML = (canAdd ? `<div class="card"><h2>Add a file</h2>
      <label>Title</label><input id="l-title" maxlength="160"><label>Note (optional)</label><input id="l-note" maxlength="2000">
      <label>For</label>${targetSelect('l-to', L.groups)}<label>File (up to 20 MB)</label><input type="file" id="l-file">
      <p><button class="primary" id="l-add">Upload</button></p></div>` : '') +
    `<div class="card"><h2>Shared files</h2>${files.length ? `<ul class="list">${files.map(f => `<li><a href="#" data-dl="${f.id}">${esc(f.title)}</a> ${scopeChip(f.group_id, L)}
      <span class="dim">${esc(L.name[f.uploaded_by] || '')} · ${fmt(f.created_at)}${f.note ? ' · ' + esc(f.note) : ''}</span>
      ${isAdmin() || f.uploaded_by === S.user.id ? ` <a href="#" data-del-file="${f.id}" class="dim">remove</a>` : ''}</li>`).join('')}</ul>` : '<p class="dim">No files yet.</p>'}</div>`;
  $view().querySelectorAll('[data-dl]').forEach(a => a.onclick = (e) => { e.preventDefault(); const f = files.find(x => x.id === a.dataset.dl); guard(() => download('library', f.file_path, f.file_name)); });
  $view().querySelectorAll('[data-del-file]').forEach(a => a.onclick = (e) => { e.preventDefault(); guard(async () => {
    const f = files.find(x => x.id === a.dataset.delFile); if (!confirm(`Remove "${f.title}"?`)) return;
    must(await sb.from('library_files').delete().eq('id', f.id));
    await sb.storage.from('library').remove([f.file_path]); render(); }); });
  if (canAdd) document.getElementById('l-add').onclick = () => guard(async () => {
    const title = document.getElementById('l-title').value.trim(), file = document.getElementById('l-file').files[0], gid = document.getElementById('l-to').value || null;
    if (!title || !file) throw new Error('Add a title and choose a file.');
    if (file.size > MAX) throw new Error('File is over 20 MB. Share a Drive link in an announcement instead.');
    const key = `${gid || 'lab'}/${Date.now()}${safeExt(file.name)}`;
    must(await sb.storage.from('library').upload(key, file, { contentType: file.type || 'application/octet-stream' }));
    must(await sb.from('library_files').insert({ title, note: document.getElementById('l-note').value.trim() || null, file_path: key, file_name: file.name, file_size: file.size, group_id: gid }));
    flash('Uploaded ✅'); render();
  });
}

// ---------- Chat (Discord-style, slice 1: sidebar with categories, unread + mentions, grouping, replies, reactions, edit/delete) ----------
const EMOJI = ['👍', '❤️', '😂', '🎉', '😮', '🙏', '✅', '👀'];
const GROUP_MIN = 7 * 60e3;   // Discord groups a person's messages sent within 7 minutes
const hhmm = (t) => new Date(t).toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' });
const dayLabel = (t) => new Date(t).toLocaleDateString('en-GB', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'long', year: 'numeric' });
const initials = (n) => (n || '?').split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
const hue = (id) => [...(id || '')].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7) % 360;

async function viewChat() {
  const L = await lookups();
  const [chans, un, mineIds] = await Promise.all([sb.from('channels').select('*').order('name'), sb.rpc('channel_unread'),
    sb.from('messages').select('id').eq('author_id', S.user.id).order('created_at', { ascending: false }).limit(500)]).then(rs => rs.map(must));
  const C = S.chat = { L, chans, msgs: [], rx: [], unread: Object.fromEntries(un.map(r => [r.channel_id, { n: +r.unread, m: +r.mentions }])),
    mine: new Set(mineIds.map(r => r.id)), replyTo: null, editing: null, collapsed: S.chat?.collapsed || {}, lastRead: null };
  if (!S.chan || !chans.some(c => c.id === S.chan)) S.chan = chans[0]?.id || null;
  // phones show either the channel list or one channel (Discord mobile); the list alone opens nothing and marks nothing read
  C.listOnly = matchMedia('(max-width:720px)').matches && S.chatPane !== 'chat';
  $view().innerHTML = `<div class="discord ${S.chatPane === 'chat' ? 'show-chat' : ''}">
    <aside class="side" id="side"></aside>
    <section class="pane">${S.chan ? `<div class="pane-head"><button class="back" id="back" aria-label="Channels">‹</button>
        <b># ${esc(chans.find(c => c.id === S.chan).name)}</b><span class="dim">${scopeChip(chans.find(c => c.id === S.chan).group_id, L)}Gap can read every group channel.</span></div>
      <div class="msgs2" id="msgs"></div>
      <div class="composer"><div id="mention-pop" class="mention-pop" hidden></div><div id="reply-bar"></div>
        <div class="comp-row"><label class="attach" title="Attach a file">＋<input type="file" id="m-file" hidden></label>
          <textarea id="m-body" rows="1" placeholder="Message #${esc(chans.find(c => c.id === S.chan).name)}"></textarea>
          <button class="primary" id="m-send">Send</button></div><div id="m-filename" class="dim"></div></div>`
      : '<div class="pane-head"><span class="dim">No channels yet.</span></div>'}</section></div>`;
  renderSide();
  S.rt = sb.channel('chat-live')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, (p) => onNewMessage(p.new))
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages', filter: 'channel_id=eq.' + S.chan }, (p) => {
      const i = C.msgs.findIndex(m => m.id === p.new.id); if (i >= 0) { C.msgs[i] = p.new; renderMsgs(); } })
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'messages' }, (p) => {
      if (C.msgs.some(m => m.id === p.old.id)) { C.msgs = C.msgs.filter(m => m.id !== p.old.id); renderMsgs(); } })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'message_reactions' }, (p) => {
      const r = p.eventType === 'DELETE' ? p.old : p.new; if (!C.msgs.some(m => m.id === r.message_id)) return;
      C.rx = C.rx.filter(x => !(x.message_id === r.message_id && x.member_id === r.member_id && x.emoji === r.emoji));
      if (p.eventType === 'INSERT') C.rx.push(r);
      renderMsgs(); })
    .subscribe();
  if (!S.chan || C.listOnly) return;
  document.getElementById('back').onclick = () => { S.chatPane = 'list'; render(); };
  const mine = must(await sb.from('channel_reads').select('last_read_at').eq('channel_id', S.chan));
  C.lastRead = mine[0]?.last_read_at || null;
  C.msgs = must(await sb.from('messages').select('*').eq('channel_id', S.chan).order('created_at', { ascending: false }).limit(100)).reverse();
  C.rx = C.msgs.length ? must(await sb.from('message_reactions').select('*').in('message_id', C.msgs.map(m => m.id))) : [];
  renderMsgs(true);
  markRead();
  bindChat();
}

function renderSide() {
  const C = S.chat, cats = [[null, 'Whole lab'], ...C.L.groups.map(g => [g.id, g.name])];
  const html = cats.map(([gid, label]) => {
    const list = C.chans.filter(c => (c.group_id || null) === gid); if (!list.length) return '';
    const key = gid || 'lab', shut = C.collapsed[key];
    return `<div class="cat"><button class="cat-head" data-cat="${key}">${shut ? '›' : '⌄'} ${esc(label)}</button>
      ${list.filter(c => !shut || c.id === S.chan || C.unread[c.id]?.m).map(c => {
        const u = C.unread[c.id] || { n: 0, m: 0 }, on = c.id === S.chan && !C.listOnly;
        return `<button class="ch ${on ? 'on' : ''} ${!on && u.n ? 'unread' : ''}" data-chan="${c.id}"><span class="hash">#</span>${esc(c.name)}${!on && u.m ? `<span class="badge">${u.m}</span>` : ''}</button>`;
      }).join('')}</div>`;
  }).join('');
  const side = document.getElementById('side');
  side.innerHTML = (html || '<p class="dim" style="padding:8px">No channels yet.</p>') + (isAdmin() ? '<button class="ch add-ch" id="c-new">＋ New channel</button>' : '');
  side.querySelectorAll('[data-chan]').forEach(b => b.onclick = () => { S.chan = b.dataset.chan; S.chatPane = 'chat'; render(); });
  side.querySelectorAll('[data-cat]').forEach(b => b.onclick = () => { C.collapsed[b.dataset.cat] = !C.collapsed[b.dataset.cat]; renderSide(); });
  if (isAdmin()) document.getElementById('c-new').onclick = () => {
    dialog(`<h2>New channel</h2><label>Name</label><input id="c-name" maxlength="40" placeholder="e.g. ra-chat">
      <label>Who's in it</label><select id="c-to"><option value="">Whole lab</option>${C.L.groups.map(g => `<option value="${g.id}">Group: ${esc(g.name)}</option>`).join('')}</select>
      <p><button class="primary" id="c-add">Create</button></p>`);
    document.getElementById('c-add').onclick = () => guard(async () => {
      const name = document.getElementById('c-name').value.trim().toLowerCase().replace(/\s+/g, '-'); if (!name) throw new Error('Name the channel.');
      const c = must(await sb.from('channels').insert({ name, group_id: document.getElementById('c-to').value || null }).select('id').single());
      document.getElementById('dlg').close(); S.chan = c.id; S.chatPane = 'chat'; render();
    });
  };
}

// Mentions are stored as <@member id> (as Discord does) and typed as @Full Name.
const showMentions = (body, L) => esc(body).replace(/&lt;@([0-9a-f-]{36})&gt;/g, (_, id) => `<span class="mention ${id === S.user.id ? 'me' : ''}">@${esc(L.name[id] || 'unknown')}</span>`);
const toTyped = (body, L) => (body || '').replace(/<@([0-9a-f-]{36})>/g, (_, id) => '@' + (L.name[id] || 'unknown'));
function toStored(text, L) {
  const names = Object.entries(L.name).sort((a, b) => b[1].length - a[1].length);
  for (const [id, n] of names) text = text.split('@' + n).join(`<@${id}>`);
  return text;
}

function renderMsgs(toBottom) {
  const C = S.chat, L = C.L, box = document.getElementById('msgs'); if (!box) return;
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  const draft = C.editing && document.getElementById('edit-box')?.value;   // live updates must not wipe an edit in progress
  let html = '', prev = null, newShown = false;
  for (const m of C.msgs) {
    const isNew = !newShown && C.lastRead && m.author_id !== S.user.id && new Date(m.created_at) > new Date(C.lastRead);
    if (!prev || bkkDate(prev.created_at) !== bkkDate(m.created_at)) html += `<div class="divider"><span>${dayLabel(m.created_at)}</span></div>`;
    if (isNew) { html += '<div class="divider new"><span>NEW</span></div>'; newShown = true; }
    const compact = prev && !isNew && !m.reply_to && prev.author_id === m.author_id && bkkDate(prev.created_at) === bkkDate(m.created_at)
      && new Date(m.created_at) - new Date(prev.created_at) < GROUP_MIN;
    html += msgHtml(m, compact, L);
    prev = m;
  }
  box.innerHTML = html || '<p class="dim" style="padding:14px">No messages yet. Say hello.</p>';
  if (toBottom) { const nw = box.querySelector('.divider.new'); if (nw) nw.scrollIntoView({ block: 'center' }); else box.scrollTop = box.scrollHeight; }
  else if (nearBottom) box.scrollTop = box.scrollHeight;
  if (C.editing) { const t = document.getElementById('edit-box'); if (t) { if (typeof draft === 'string') t.value = draft; t.focus(); t.setSelectionRange(t.value.length, t.value.length); } }
}
function msgHtml(m, compact, L) {
  const C = S.chat, name = L.name[m.author_id] || 'Former member', own = m.author_id === S.user.id;
  const ref = m.reply_to && C.msgs.find(x => x.id === m.reply_to);
  const rx = {}; C.rx.filter(r => r.message_id === m.id).forEach(r => (rx[r.emoji] = rx[r.emoji] || []).push(r.member_id));
  const mentionsMe = (m.body || '').includes(`<@${S.user.id}>`) || (ref && ref.author_id === S.user.id && !own);
  const body = C.editing === m.id
    ? `<textarea id="edit-box" class="edit-box">${esc(toTyped(m.body, L))}</textarea><div class="dim small-note">Enter to save · Esc to cancel</div>`
    : `${m.body ? showMentions(m.body, L) : ''}${m.edited_at ? ' <span class="dim edited">(edited)</span>' : ''}`;
  return `<div class="m ${compact ? 'compact' : ''} ${m.reply_to ? 'has-ref' : ''} ${mentionsMe ? 'mentioned' : ''}" data-mid="${m.id}">
    ${m.reply_to ? `<div class="reply-ref" data-jump="${m.reply_to}">↱ ${ref ? `<b>@${esc(L.name[ref.author_id] || '?')}</b> ${esc(toTyped(ref.body, L).slice(0, 90)) || '📎 file'}` : '<i>an earlier message</i>'}</div>` : ''}
    ${compact ? `<span class="hover-time">${hhmm(m.created_at)}</span>`
      : `<span class="avatar" style="background:hsl(${hue(m.author_id)} 45% 45%)">${esc(initials(name))}</span>
         <div class="m-head"><b>${esc(name)}</b> <span class="dim time">${fmt(m.created_at)}</span></div>`}
    <div class="m-body">${body}</div>
    ${m.file_path ? `<div class="m-file"><a href="#" data-mfile="${esc(m.file_path)}" data-mname="${esc(m.file_name || 'file')}">📎 ${esc(m.file_name || 'file')}</a></div>` : ''}
    ${Object.keys(rx).length ? `<div class="rx">${Object.entries(rx).map(([e, who]) => `<button class="rx-chip ${who.includes(S.user.id) ? 'on' : ''}" data-rx="${esc(e)}" title="${esc(who.map(w => L.name[w] || '?').join(', '))}">${esc(e)} ${who.length}</button>`).join('')}</div>` : ''}
    <div class="m-actions"><button data-act="react" title="Add reaction">😊</button><button data-act="reply" title="Reply">↩</button>
      ${own ? '<button data-act="edit" title="Edit">✏️</button>' : ''}${own || isAdmin() ? '<button data-act="del" title="Delete">🗑</button>' : ''}</div>
  </div>`;
}

function onNewMessage(m) {
  const C = S.chat;
  if (m.channel_id === S.chan && !C.listOnly) {
    if (C.msgs.some(x => x.id === m.id)) return;
    C.msgs.push(m); renderMsgs(); markRead();
  } else if (m.author_id !== S.user.id && C.chans.some(c => c.id === m.channel_id)) {
    const u = C.unread[m.channel_id] = C.unread[m.channel_id] || { n: 0, m: 0 };
    u.n++; if ((m.body || '').includes(`<@${S.user.id}>`) || (m.reply_to && S.chat.mine?.has(m.reply_to))) u.m++;
    renderSide();
  }
}
let markT = null;
function markRead() {
  // Discord marks a channel read only while you are looking at it: not while the window is hidden
  if (document.hidden) return;
  const ch = S.chan; clearTimeout(markT);
  markT = setTimeout(() => { if (S.tab === 'chat' && S.chan === ch && !S.chat?.listOnly) sb.rpc('mark_channel_read', { ch }).then(() => {}, () => {}); }, 800);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.tab === 'chat' && S.chan && S.chat && !S.chat.listOnly) markRead(); });

function setReply(id) {
  const C = S.chat; C.replyTo = id;
  const m = id && C.msgs.find(x => x.id === id);
  document.getElementById('reply-bar').innerHTML = m ? `<div class="reply-bar"><span>Replying to <b>${esc(C.L.name[m.author_id] || '?')}</b></span><button class="small" id="reply-x">✕</button></div>` : '';
  if (m) { document.getElementById('reply-x').onclick = () => setReply(null); document.getElementById('m-body').focus(); }
}

async function toggleReaction(mid, emoji) {
  const C = S.chat, have = C.rx.find(r => r.message_id === mid && r.member_id === S.user.id && r.emoji === emoji);
  if (have) { must(await sb.from('message_reactions').delete().eq('message_id', mid).eq('member_id', S.user.id).eq('emoji', emoji)); C.rx = C.rx.filter(r => r !== have); }
  else { const r = must(await sb.from('message_reactions').insert({ message_id: mid, emoji }).select('*').single());
    if (!C.rx.some(x => x.message_id === mid && x.member_id === S.user.id && x.emoji === emoji)) C.rx.push(r); }
  renderMsgs();
}
async function saveEdit(mid) {
  const C = S.chat, t = document.getElementById('edit-box'), m = C.msgs.find(x => x.id === mid);
  const body = toStored(t.value.trim(), C.L);
  if (!body && !m.file_path) throw new Error('A message needs some text. Use delete to remove it.');
  if (body !== m.body) Object.assign(m, must(await sb.from('messages').update({ body: body || null }).eq('id', mid).select('*').single()));
  C.editing = null; renderMsgs();
}

function bindChat() {
  const C = S.chat, box = document.getElementById('msgs'), ta = document.getElementById('m-body'), send = document.getElementById('m-send'), fileIn = document.getElementById('m-file');
  box.onclick = (e) => guard(async () => {
    const el = e.target, row = el.closest('.m'), mid = row?.dataset.mid;
    if (el.closest('[data-mfile]')) { e.preventDefault(); const a = el.closest('[data-mfile]'); return download('chat', a.dataset.mfile, a.dataset.mname); }
    if (el.closest('[data-jump]')) { const t = box.querySelector(`[data-mid="${el.closest('[data-jump]').dataset.jump}"]`); if (t) { t.scrollIntoView({ block: 'center' }); t.classList.add('flash'); setTimeout(() => t.classList.remove('flash'), 1500); } return; }
    if (el.closest('[data-rx]')) return toggleReaction(mid, el.closest('[data-rx]').dataset.rx);
    if (el.closest('[data-pick]')) return toggleReaction(mid, el.closest('[data-pick]').dataset.pick);
    const act = el.closest('[data-act]')?.dataset.act;
    if (act === 'reply') return setReply(mid);
    if (act === 'edit') { C.editing = mid; return renderMsgs(); }
    if (act === 'del') { if (!confirm('Delete this message?')) return; must(await sb.from('messages').delete().eq('id', mid)); C.msgs = C.msgs.filter(m => m.id !== mid); return renderMsgs(); }
    if (act === 'react') { box.querySelectorAll('.rx-pick').forEach(p => p.remove());
      row.insertAdjacentHTML('beforeend', `<div class="rx-pick">${EMOJI.map(x => `<button data-pick="${x}">${x}</button>`).join('')}</div>`); return; }
    if (row && !el.closest('textarea')) { box.querySelectorAll('.m.show-actions').forEach(r => r !== row && r.classList.remove('show-actions')); row.classList.toggle('show-actions'); }
  });
  box.onkeydown = (e) => {
    if (e.target.id !== 'edit-box') return;
    if (e.key === 'Escape') { C.editing = null; renderMsgs(); }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); guard(() => saveEdit(C.editing)); }
  };
  // @mention picker
  const pop = document.getElementById('mention-pop'); let sel = 0, hits = [];
  const query = () => { const m = /@([^@\n]{0,30})$/.exec(ta.value.slice(0, ta.selectionStart)); return m ? m[1] : null; };
  const showPop = () => {
    const q = query(); hits = q === null ? [] : Object.entries(C.L.name).filter(([id, n]) => id !== S.user.id && n.toLowerCase().startsWith(q.toLowerCase())).slice(0, 6);
    pop.hidden = !hits.length; sel = Math.min(sel, Math.max(hits.length - 1, 0));
    pop.innerHTML = hits.map(([id, n], i) => `<div class="${i === sel ? 'sel' : ''}" data-pick-name="${i}">@${esc(n)}</div>`).join('');
  };
  const pick = (i) => { const q = query(); const pos = ta.selectionStart - q.length - 1;
    ta.value = ta.value.slice(0, pos) + '@' + hits[i][1] + ' ' + ta.value.slice(ta.selectionStart); ta.focus();
    ta.selectionStart = ta.selectionEnd = pos + hits[i][1].length + 2; pop.hidden = true; };
  pop.onmousedown = (e) => { const d = e.target.closest('[data-pick-name]'); if (d) { e.preventDefault(); pick(+d.dataset.pickName); } };
  ta.oninput = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 160) + 'px'; showPop(); };
  ta.onkeydown = (e) => {
    if (!pop.hidden && hits.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length; return showPop(); }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); return pick(sel); }
      if (e.key === 'Escape') { pop.hidden = true; return; }
    }
    if (e.key === 'Escape' && C.replyTo) return setReply(null);
    if (e.key === 'ArrowUp' && !ta.value) {   // Discord: Up in an empty box edits your last message
      const last = [...C.msgs].reverse().find(m => m.author_id === S.user.id); if (last) { e.preventDefault(); C.editing = last.id; renderMsgs(); } return;
    }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send.click(); }
  };
  fileIn.onchange = () => { document.getElementById('m-filename').textContent = fileIn.files[0] ? '📎 ' + fileIn.files[0].name : ''; };
  send.onclick = () => guard(async () => {
    const body = toStored(ta.value.trim(), C.L), file = fileIn.files[0];
    if (!body && !file) return;
    if (file && file.size > MAX) throw new Error('File is over 20 MB.');
    send.disabled = true;
    try {
      const row = { channel_id: S.chan, body: body || null, reply_to: C.replyTo };
      if (file) {
        const key = `${S.chan}/${S.user.id}/${Date.now()}${safeExt(file.name)}`;
        must(await sb.storage.from('chat').upload(key, file, { contentType: file.type || 'application/octet-stream' }));
        Object.assign(row, { file_path: key, file_name: file.name });
      }
      const m = must(await sb.from('messages').insert(row).select('*').single());
      if (!C.msgs.some(x => x.id === m.id)) C.msgs.push(m);
      C.mine.add(m.id);
      ta.value = ''; ta.style.height = 'auto'; fileIn.value = ''; document.getElementById('m-filename').textContent = '';
      setReply(null); C.lastRead = new Date().toISOString(); renderMsgs(true); markRead();
    } finally { send.disabled = false; }
  });
}

// ---------- boot ----------
sb.auth.getSession().then(({ data }) => data.session ? guard(() => start(data.session.user)) : signedOut());
sb.auth.onAuthStateChange((ev, s) => { if (ev === 'SIGNED_IN' && s && (!S.user || S.user.id !== s.user.id)) guard(() => start(s.user)); });

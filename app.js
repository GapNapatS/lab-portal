// Lab Portal front end. All access rules are enforced by the database (row-level security);
// this file only decides what to show. Times are shown and typed in Bangkok time.
// Version shown in the footer and account menu: read from this file's own ?v= stamp (release = v0.5.0, beta = beta-<commit>)
const APP_VER = (/[?&]v=([^&]+)/.exec(document.currentScript?.src || '') || [])[1] || 'dev';
document.querySelector('footer')?.insertAdjacentHTML('beforeend', ` <span class="dim" id="ver">· ${APP_VER}</span>`);
const sb = supabase.createClient(LAB.url, LAB.anonKey, { auth: { flowType: 'pkce' } });   // PKCE: the sign-in code, not the token, travels in the address bar (security fix 6, 3 Dec 2026)
// Student view is read-only: every write is stopped here, before it reaches the database.
const RO = 'Student view: nothing is saved. Exit it (account menu) to make changes.';
{ const from = sb.from.bind(sb), rpc = sb.rpc.bind(sb), stFrom = sb.storage.from.bind(sb.storage);
  sb.from = (t) => { const q = from(t); if (S.viewAs) for (const m of ['insert', 'update', 'upsert', 'delete']) q[m] = () => { throw new Error(RO); }; return q; };
  sb.rpc = (fn, args) => (S.viewAs && /^mark_/.test(fn)) ? Promise.resolve({ data: null, error: null }) : rpc(fn, args);
  sb.storage.from = (b) => { const s = stFrom(b); if (S.viewAs) s.upload = async () => { throw new Error(RO); }; return s; }; }
const $app = document.getElementById('app');
const MAX = 20 * 1024 * 1024;
const S = { user: null, me: null, leadOf: [], tab: 'tasks' };

// ---------- helpers ----------
// A link from user content is shown only if it is http(s); javascript:, data: and the rest never reach an href (security pass 2, 3 Dec 2026)
const safeUrl = (u) => { try { const x = new URL(String(u ?? '').trim()); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; } };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (t) => new Date(t).toLocaleString('en-GB', { timeZone: 'Asia/Bangkok', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const bkkDate = (t) => new Date(new Date(t).getTime() + 7 * 3600e3).toISOString().slice(0, 10);
const toLocalInput = (t) => new Date(new Date(t).getTime() + 7 * 3600e3).toISOString().slice(0, 16); // for datetime-local, Bangkok
const fromLocalInput = (v) => new Date(v + ':00+07:00').toISOString();
const ICON = { 'on-time': '✅', late: '🟧', missing: '❌', pending: '⏳', 'not-assigned': '—' };
const LABEL = { 'on-time': 'on time', late: 'late', missing: 'missing', pending: 'not yet due', 'not-assigned': 'not assigned' };
// "View as student" (admin): the screens act as a member of the chosen group; nothing can be saved.
const preview = () => !!S.viewAs;
const isAdmin = () => !preview() && S.me && S.me.role === 'admin';
// groups I lead; in "View as a lead" (admin preview) the group the admin picked
const leadGroups = () => preview() ? (S.viewAs.lead || []) : S.leadOf;
const isLead = () => leadGroups().length > 0;
const myGroupIds = (gm) => preview() ? S.viewAs.groups : gm.filter(r => r.member_id === S.user.id).map(r => r.group_id);
const seesGroup = (gid) => !gid || !preview() || S.viewAs.groups.includes(gid);
function must({ data, error }) { if (error) throw error; return data; }
// toasts sit above any open dialog; successes fade after 4 s, errors stay until dismissed (design review C1, C17)
function flash(msg, err) {
  const host = document.querySelector('dialog[open]') || document.body;
  let box = host.querySelector(':scope > .toasts'); if (!box) { box = document.createElement('div'); box.className = 'toasts'; host.appendChild(box); }
  const d = document.createElement('div'); d.className = 'toast' + (err ? ' err' : ''); d.setAttribute('role', err ? 'alert' : 'status');
  const t = document.createElement('span'); t.textContent = msg; d.append(t);
  if (err) { const x = document.createElement('button'); x.className = 'toast-x'; x.setAttribute('aria-label', 'Dismiss'); x.textContent = '✕'; x.onclick = () => d.remove(); d.append(x); } else setTimeout(() => d.remove(), 4000);
  box.append(d);
}
// students should not read database text (design review C18); our own sentences pass through unchanged
function friendly(e) {
  const m = (e && e.message) || String(e);
  if (/row-level security|permission denied|not authorized|not allowed/i.test(m)) return "You don't have permission to do that.";
  if (/failed to fetch|networkerror|load failed|network request/i.test(m)) return "Couldn't reach the server. Check your connection and try again.";
  if (/duplicate key|already exists/i.test(m)) return 'That already exists.';
  if (/jwt|token.*expired|refresh_token/i.test(m)) return 'Your sign-in expired. Reload the page and sign in again.';
  if (/violates|constraint|column|relation|syntax|PGRST|schema cache|null value/i.test(m)) return 'Something went wrong. Try again, and tell Gap if it keeps happening.';
  return m;
}
async function guard(fn) { try { await fn(); } catch (e) { console.error(e); flash(friendly(e), true); } }
document.addEventListener('click', (e) => { if ((e.target.id === 'dlg-close' || e.target.id === 'dlg-x') && S.setDirty && document.querySelector('.set') && !confirm('You have unsaved changes. Close without saving?')) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
function dialog(html) { document.querySelectorAll('#dlg > .toasts').forEach(x => x.remove()); document.getElementById('dlg-body').innerHTML = html; document.getElementById('dlg').showModal(); }
['gesturestart', 'gesturechange'].forEach(t => document.addEventListener(t, (e) => e.preventDefault()));   // iOS pinch zoom off (Gap, 3 Dec)
document.getElementById('dlg-close').onclick = () => document.getElementById('dlg').close();
document.getElementById('dlg-x').onclick = () => document.getElementById('dlg').close();
// a click on the dimmed area outside a pop-up closes it (Gap, 3 Dec); only when the press AND the click both landed outside the box, so a drag that ends outside does not close it
(() => { const d = document.getElementById('dlg'); let downOut = false; const outside = (e) => { const r = d.getBoundingClientRect(); return e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom); };
  d.addEventListener('pointerdown', (e) => { downOut = outside(e); }); d.addEventListener('click', (e) => { if (downOut && outside(e)) d.close(); downOut = false; }); })();

// ---------- sign-in ----------
function signedOut() {
  document.getElementById('acct').innerHTML = ''; document.getElementById('people-btn').innerHTML = '';
  document.getElementById('bar').hidden = document.getElementById('people').hidden = document.getElementById('scrim').hidden = true; document.body.classList.remove('app');
  $app.innerHTML = `<div class="center"><h2>Sign in to see your lab tasks</h2>
    <button class="primary" id="chula">Sign in with your Chula account</button>
    <button id="gmail">Sign in with Google (personal Gmail)</button>
    <p class="dim">Use the same account every time: your tasks and submissions belong to the account you joined with.</p>
    <p class="dim">Before you sign in, read how the lab handles your data: <a href="privacy.html">privacy notice</a>.</p>
    <p id="auth-err" class="msg err" role="alert" hidden></p></div>`;
  // Sign-up refused by the server (invite-only): the reason comes back in the address; show it as plain text, then clean the address
  const ap = new URLSearchParams(location.search + '&' + location.hash.replace(/^#/, '')), why = ap.get('error_description') || (ap.get('error') ? 'Sign-in did not work. Try again.' : '');
  if (why) { const el = document.getElementById('auth-err'); el.textContent = why.slice(0, 300); el.hidden = false; history.replaceState(null, '', location.origin + location.pathname); }
  const back = location.origin + location.pathname;
  // hd=chula.ac.th sends Google straight to Chula's own login page (tested 2026-12-02)
  document.getElementById('chula').onclick = () => sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: back, queryParams: { hd: 'chula.ac.th' } } });
  document.getElementById('gmail').onclick = () => sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: back, queryParams: { prompt: 'select_account' } } });
}

async function start(user) {
  S.user = user;
  accountMenu();
  const rows = must(await sb.from('members').select('id,email,name,role,status').eq('id', user.id));
  S.me = rows[0] || null;
  if (!S.me) return joinForm();
  if (S.me.status === 'pending') return info('Your request to join is waiting for Gap to approve it. You will see your tasks here once approved.');
  if (S.me.status === 'removed') return info('Your access to the lab portal has ended. If this is a mistake, ask Gap.');
  S.leadOf = must(await sb.from('group_members').select('group_id').eq('member_id', user.id).eq('is_lead', true)).map(r => r.group_id);
  await Promise.all([loadAvatars(), loadPrefs()]);
  accountMenu();
  initPeople();
  render();
  startPresence();
  if (typeof notifyInit === 'function') { await notifyInit(); if (NOTE.pending) { const t = NOTE.pending; NOTE.pending = null; notifyGo(t); } }
}
// ---------- account menu (drop-down card under the avatar; Sign out is always last) ----------
function themePref() { try { return localStorage.getItem('theme') || 'system'; } catch { return 'system'; } }
function setTheme(t) {
  try { t === 'system' ? localStorage.removeItem('theme') : localStorage.setItem('theme', t); } catch {}
  if (t === 'system') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
}
function accountMenu() {
  const name = S.me?.name || S.user.user_metadata?.full_name || S.user.email;
  const av = `<span class="avatar" style="background:hsl(${hue(S.user.id)} 45% 45%)">${avInner(S.user.id, name)}</span>`;
  const box = document.getElementById('acct');
  box.innerHTML = `<button class="acct-btn" id="acct-btn" aria-haspopup="true" aria-expanded="false" title="${esc(S.user.email)}">${av}<span class="nm">${esc(name)}</span>${typeof wnUnseen === 'function' && wnUnseen() ? '<i class="new-dot" aria-label="New"></i>' : ''}</button><div class="acct-menu" id="acct-menu" hidden></div>`;
  const menu = document.getElementById('acct-menu'), btn = document.getElementById('acct-btn');
  const close = () => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
  const fill = async () => {
    const admin = S.me && S.me.role === 'admin' && S.me.status === 'active';
    const groups = admin ? must(await sb.from('groups').select('id,name').order('name')) : [];
    const th = themePref();
    menu.innerHTML = `<div class="acct-card">${av}<div><b>${esc(name)}</b><span>${esc(S.user.email)}</span></div></div>
      ${admin ? (preview() ? `<button class="menu-item" id="mv-exit"><span class="mi">🛡️</span>Back to admin view</button>`
        : `<div class="menu-item" style="cursor:default"><span class="mi">👀</span>View as student</div>
           <div class="menu-sub"><select id="mv-as"><option value="">Choose a group…</option>${groups.map(g => `<option value="${g.id}">A student in ${esc(g.name)}</option>`).join('')}${groups.map(g => `<option value="lead:${g.id}">The lead of ${esc(g.name)}</option>`).join('')}<option value="none">A student with no group</option></select></div>`) : ''}
      <button class="menu-item" id="open-settings"><span class="mi">⚙️</span>Settings</button>
      ${typeof gsHow === 'function' ? '<button class="menu-item" id="open-gs"><span class="mi">❓</span>How this works</button>' : ''}
      ${typeof wnShow === 'function' ? `<button class="menu-item" id="open-wn"><span class="mi">✨</span>What’s new ${typeof wnUnseen === 'function' && localStorage.getItem('wnSeen') !== wnLatest() ? '<i class="new-dot inline"></i>' : ''}</button>` : ''}
      <a class="menu-item" href="privacy.html"><span class="mi">🔒</span>Privacy</a>
      <div class="menu-sep"></div>
      <div class="dim" style="padding:4px 12px;font-size:12px">Lab Portal ${APP_VER}</div>
      <button class="menu-item" id="bye"><span class="mi">↪</span>Sign out</button>`;
    document.getElementById('open-settings').onclick = () => { close(); guard(() => openSettings('profile')); };
    const wnb = document.getElementById('open-wn'); if (wnb) wnb.onclick = () => { close(); wnShow(); };
    const gsb = document.getElementById('open-gs'); if (gsb) gsb.onclick = () => { close(); guard(gsHow); };
    const as = document.getElementById('mv-as');
    if (as) as.onchange = () => { if (!as.value) return; const g = groups.find(x => x.id === as.value);
      const lg = as.value.startsWith('lead:') ? groups.find(x => x.id === as.value.slice(5)) : null;
      S.viewAs = lg ? { groups: [lg.id], lead: [lg.id], label: 'the lead of ' + lg.name } : { groups: as.value === 'none' ? [] : [as.value], label: g ? 'a student in ' + g.name : 'a student with no group' };
      S.tab = 'tasks'; close(); initPeople(); render(); };
    const ex = document.getElementById('mv-exit'); if (ex) ex.onclick = () => { S.viewAs = null; close(); initPeople(); render(); };
    document.getElementById('bye').onclick = async () => { if (typeof notifyForgetDevice === 'function') await notifyForgetDevice(); await sb.auth.signOut(); S.user = S.me = null; S.viewAs = null; close(); signedOut(); };
  };
  btn.onclick = (e) => { e.stopPropagation(); if (!menu.hidden) return close(); menu.hidden = false; btn.setAttribute('aria-expanded', 'true'); guard(fill); };
  menu.onclick = (e) => e.stopPropagation();
  document.addEventListener('click', close);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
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

// ---------- layout: Instagram-style bottom bar (Tasks · News · ＋ · Files · Chat) + People side panel ----------
const canCreate = () => isAdmin() || isLead();
const TABS = [['tasks', '☑️', 'Tasks'], ['projects', '🗂️', 'Projects'], ['news', '📰', 'News'], ['create'], ['schedule', '📅', 'Schedule'], ['files', '📁', 'Files'], ['chat', '💬', 'Chat']];
function render() {
  S.seq = (S.seq || 0) + 1;
  if (S.rt) { sb.removeChannel(S.rt); S.rt = null; }
  if (S.tch) { sb.removeChannel(S.tch); S.tch = null; }
  if (S.obs) { S.obs.disconnect(); S.obs = null; }
  if (!['tasks', 'projects', 'news', 'schedule', 'files', 'chat'].includes(S.tab)) S.tab = 'tasks';
  document.body.classList.add('app');
  const bar = document.getElementById('bar'); bar.hidden = false;
  bar.innerHTML = TABS.map(([k, ic, l]) => k === 'create'
    ? (canCreate() ? '<button class="create" id="create" aria-label="Create" title="Create">＋</button>' : '')
    : `<button data-tab="${k}" class="${S.tab === k ? 'on' : ''}" title="${l}" aria-label="${l}"><span class="ic">${ic}${S.bd?.[k] ? `<span class="tab-badge">${S.bd[k] > 99 ? '99+' : S.bd[k]}</span>` : ''}</span>${l}</button>`).join('');
  refreshBadges();
  bar.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { S.tab = b.dataset.tab; S.compose = null; render(); scrollTo(0, 0); });
  if (canCreate()) document.getElementById('create').onclick = createChooser;
  $app.innerHTML = (preview() ? `<div class="preview-banner"><b>👀 Student view: what ${esc(S.viewAs.label)} sees. Nothing is saved.</b><button class="small" id="pv-exit">Exit</button></div>` : '') + '<div id="view"><p class="dim">Loading…</p></div>';
  if (preview()) document.getElementById('pv-exit').onclick = () => { S.viewAs = null; initPeople(); render(); };
  guard(({ tasks: viewTasks, projects: viewProjects, news: viewNews, schedule: () => viewSchedule(), files: viewFiles, chat: viewChat })[S.tab]);
}
const $view = () => document.getElementById('view');

// ＋ Create (TikTok-style centre button): choose what to make
function createChooser() {
  dialog(`<h2>Create</h2><div class="choose">
    <button data-make="news"><span class="big">📣</span><span><b>Announcement</b><small>Post to the whole lab or one group</small></span></button>
    <button data-make="task"><span class="big">📝</span><span><b>Task</b><small>Set work with parts and deadlines</small></span></button></div>`);
  document.querySelectorAll('[data-make]').forEach(b => b.onclick = () => {
    document.getElementById('dlg').close();
    if (b.dataset.make === 'news') { S.tab = 'news'; S.compose = 'news'; render(); }
    else { S.tab = 'projects'; S.compose = 'task'; render(); }
  });
}

// ---------- Tasks tab = My tasks only. Tracking who has sent what lives on the Projects tab (Gap, 2 Dec 2026: one place, not two) ----------
async function viewTasks() {
  if (S.compose === 'task') { S.tab = 'projects'; return viewProjects(); }
  const my = S.seq;
  await viewMine();
  if (my === S.seq) await sigPanel();
}
async function formLists() {
  return Promise.all([sb.from('groups').select('*').order('name'), sb.from('members').select('id,name,status,role').in('status', ['active', 'invited']).order('name')]).then(rs => rs.map(must));
}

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
  const myGroups = myGroupIds(d.gm);
  return t.assign_all || d.tm.some(r => r.task_id === t.id && r.member_id === S.user.id) || d.tg.some(r => r.task_id === t.id && myGroups.includes(r.group_id));
}

async function viewMine(box = $view()) {
  const my = S.seq;
  const d = await loadTasks();
  const mine = d.tasks.filter(t => t.status !== 'draft' && assignedToMe(t, d)); S.gmAll = d.gm;
  const subs = must(await sb.from('submissions').select('*').order('submitted_at', { ascending: false }));
  const names = Object.fromEntries(must(await sb.from('members').select('id,name')).map(m => [m.id, m.name]));
  const gsHtml = typeof gsCard === 'function' ? await gsCard() : '';   // Getting-started checklist (started.js); empty for anyone who has no checklist or has finished it
  if (my !== S.seq) return;
  if (!mine.length) { box.innerHTML = gsHtml + '<div class="card"><p>No tasks for you yet.</p><p class="dim">When Aj Gap or your lead sets you a task, it appears here with its deadline and a Submit button.</p></div>'; if (gsHtml) gsBind(box); return; }
  // most urgent first: something missing, then the nearest deadline, then everything already handled (design review A13)
  const mySubs = new Set(subs.filter(s => s.member_id === S.user.id).map(s => s.part_id));
  const rank = (t) => { const open = d.parts.filter(p => p.task_id === t.id && !mySubs.has(p.id)); const gone = open.filter(p => Date.now() > new Date(p.deadline)); const next = open.filter(p => Date.now() <= new Date(p.deadline)).map(p => +new Date(p.deadline)).sort((a, b) => a - b)[0];
    return gone.length ? [0, Math.min(...gone.map(p => +new Date(p.deadline)))] : next ? [1, next] : [2, 0]; };
  mine.sort((a, b) => { const x = rank(a), y = rank(b); return x[0] - y[0] || x[1] - y[1]; });
  box.innerHTML = gsHtml + mine.map(t => {
    const ps = d.parts.filter(p => p.task_id === t.id);
    return `<div class="card"><h2>${esc(t.title)}</h2>
      <p>${t.status === 'closed' ? '<span class="chip">closed</span>' : ''}${t.mode === 'group' ? '<span class="chip" title="Your group sees each other\'s work">Group task</span>' : ''}</p>
      ${t.brief ? `<pre class="text">${esc(t.brief)}</pre>` : ''}
      ${safeUrl(t.brief_url) ? `<p><a href="${esc(safeUrl(t.brief_url))}" target="_blank" rel="noopener noreferrer">Open the brief</a></p>` : ''}
      ${ps.map(p => partBlock(t, p, subs, names)).join('')}</div>`;
  }).join('');
  bindSubmit(d, subs);
  bindOpen();
  if (gsHtml) gsBind(box);
}
function partBlock(t, p, subs, names) {
  const mineSubs = subs.filter(s => s.part_id === p.id && s.member_id === S.user.id);
  const latest = mineSubs[0];
  const st = latest ? (new Date(latest.submitted_at) > new Date(p.deadline) ? 'late' : 'on-time') : (Date.now() > new Date(p.deadline) ? 'missing' : 'pending');
  const mates = preview() ? new Set(S.gmAll.filter(r => S.viewAs.groups.includes(r.group_id)).map(r => r.member_id)) : null;
  const others = t.mode === 'group' ? subs.filter(s => s.part_id === p.id && s.member_id !== S.user.id && (!mates || mates.has(s.member_id))) : [];
  const can = t.status === 'open';
  return `<div class="part"><div class="part-head"><b>${esc(p.title)}</b>
      <span class="dim">due ${fmt(p.deadline)} · <span class="s-${st}">${ICON[st]} ${latest ? 'submitted ' + LABEL[st] : LABEL[st]}</span></span></div>
    ${mineSubs.length ? `<ul class="list">${mineSubs.map((s, i) => `<li>${i === 0 ? '<b>Latest</b>' : 'Earlier'} · ${fmt(s.submitted_at)} · ${subLink(s)}</li>`).join('')}</ul>` : ''}
    ${others.length ? `<p class="dim" style="margin:8px 0 0">Your group:</p><ul class="list">${others.map(s => `<li>${esc(names[s.member_id] || '?')} · ${fmt(s.submitted_at)} · ${subLink(s)}</li>`).join('')}</ul>` : ''}
    ${can ? `<details class="submit-box" style="margin-top:8px"><summary>${latest ? 'Submit a new version' : 'Submit'}</summary>
      <label>Text (optional if you attach a file)</label><textarea data-text="${p.id}"></textarea>
      <label>File (up to 20 MB; bigger files: paste a Drive link in the text box)</label><input type="file" data-file="${p.id}">
      <p><button class="primary" data-submit="${p.id}" data-task="${t.id}">Submit</button></p></details>` : ''}
    ${can && !preview() ? `<p style="margin:6px 0 0"><button class="linkbtn" data-move="${p.id}" data-dl="${esc(p.deadline)}">Ask to move this deadline</button></p>` : ''}</div>`;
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

function taskForm(t, d, groups, people) {
  const myGroups = isAdmin() ? groups : groups.filter(g => leadGroups().includes(g.id));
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
    if (typeof weekendOk === 'function' && !weekendOk(rows.filter(r => r.dl && !((parts || []).find(x => x.id === r.id && toLocalInput(x.deadline) === r.dl))).map(r => r.dl))) return;   // weekend deadline: "are you sure?" (only for new or changed dates)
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

// ---------- Projects (M3e): one model, Project › Stage › Card › Part. Courses show a week grid, studies show phases. ----------
// Colour rule (Gap, 2 Dec): other people's cards grey; your own marked; someone else's card lights amber when it needs you
// (you own the project or the stage, and it is due within 7 days or was sent and waits for review); overdue red.
const PHASES = ['Idea', 'Design', 'Approval', 'Run', 'Write + share'];
const GRID_COLS = ['Lecture', 'Menti', 'Lab'];
const dayFmt = (t) => new Date(t).toLocaleDateString('en-GB', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short' });
const endOfDay = (d) => new Date(d + 'T23:59:00+07:00').toISOString();
async function loadProjects() {
  const [projects, stages, tasks, parts, tg, tm, gm, people, subs] = await Promise.all([
    sb.from('projects').select('*').order('position').order('created_at'),
    sb.from('stages').select('*').order('position'),
    sb.from('tasks').select('*').not('project_id', 'is', null).order('created_at'),
    sb.from('task_parts').select('*').order('position'),
    sb.from('task_groups').select('*'), sb.from('task_members').select('*'), sb.from('group_members').select('*'),
    sb.from('members').select('id,name,status'),
    sb.from('submissions').select('id,part_id,task_id,member_id,submitted_at'),
  ]).then(rs => rs.map(must));
  const vis = projects.filter(p => seesGroup(p.group_id));
  return { projects: vis, stages, tasks: tasks.filter(t => vis.some(p => p.id === t.project_id) && (!preview() || t.status !== 'draft')), parts, tg, tm, gm, subs,
    name: Object.fromEntries(people.map(m => [m.id, m.name])), people };
}
const meId = () => preview() ? null : S.user.id;
function cardPeople(t, d) {
  const ids = new Set(t.assign_all ? d.people.filter(m => m.status === 'active').map(m => m.id) : []);
  d.tm.filter(r => r.task_id === t.id).forEach(r => ids.add(r.member_id));
  d.tg.filter(r => r.task_id === t.id).forEach(r => d.gm.filter(g => g.group_id === r.group_id).forEach(g => ids.add(g.member_id)));
  return [...ids];
}
// What is this card to the viewer? → { k: done | late | needs | mine | other, why, due, sent }
function cardState(t, d) {
  const me = meId(), p = d.projects.find(x => x.id === t.project_id) || {}, s = d.stages.find(x => x.id === t.stage_id) || {};
  const ps = d.parts.filter(x => x.task_id === t.id), who = cardPeople(t, d);
  const mine = !!me && (t.owner_id === me || who.includes(me));
  const reviewer = !mine && ((!!me && (p.owner_id === me || s.owner_id === me)) || !!(p.group_id && leadGroups().includes(p.group_id)));   // a group lead reviews her own group's cards (Gap, 4 Dec: Ploy sees her team's progress)
  const upcoming = ps.filter(x => new Date(x.deadline) > Date.now());
  const due = t.due_at || (upcoming[0] || ps[ps.length - 1] || {}).deadline || null;
  const subs = d.subs.filter(x => x.task_id === t.id);
  const sentBy = new Set(subs.map(x => x.member_id));
  const sent = ps.length > 0 && subs.length > 0 && (who.length ? who.every(m => ps.every(pt => subs.some(x => x.part_id === pt.id && x.member_id === m))) || (!mine && sentBy.size > 0) : true);
  const days = due ? (new Date(due) - Date.now()) / 864e5 : null;
  const base = { mine, due, sent, who, sentBy, ps };
  if (t.done_at) return { ...base, k: (reviewer && (sent || (t.done_by && t.done_by !== t.owner_id))) ? 'checked' : 'done' };
  if (mine && sent) return { ...base, k: 'sentmine' };   // sent: no longer hers to do (Gap, 2 Dec)
  if (sent && reviewer) return { ...base, k: 'needs', why: 'to review' };
  if (days !== null && days < 0 && !sent && (mine || reviewer)) return { ...base, k: 'late', why: 'overdue' };
  if (reviewer && days !== null && days <= 7) return { ...base, k: 'needs', why: 'due ' + dayFmt(due) };
  return { ...base, k: mine ? 'mine' : 'other' };
}
function cardFace(t, d, p) {
  const c = cardState(t, d);
  const owner = t.owner_id ? (d.name[t.owner_id] || '?') : (c.who.length === 1 ? d.name[c.who[0]] : c.who.length ? c.who.length + ' people' : '');
  const when = c.k === 'checked' ? '✓ checked' : t.done_at ? '✅ done' : c.sent ? '⏳ sent' : c.due ? 'due ' + dayFmt(c.due) : 'no date';
  const count = c.who.length >= 1 && c.ps.length ? ` · ${c.sentBy.size}/${c.who.length} sent` : '';
  return `<button class="pcard ${c.mine ? 'mine' : 'other'} ${c.k}" style="--pc:${esc(p.colour)}" data-card="${t.id}" data-i="${esc(initials(S.me?.name).slice(0, 1))}">
    <b>${esc(t.title)}</b><small>${esc(owner)} · <span class="nowrap">${when}</span>${count}${t.status === 'draft' ? ' · draft' : ''}</small>
    ${c.k === 'needs' ? `<span class="pflag">needs you · ${esc(c.why)}</span>` : ''}${c.k === 'late' ? '<span class="pflag late">overdue</span>' : ''}</button>`;
}

async function viewProjects() {
  const my = S.seq;
  const d = await loadProjects();
  if (my !== S.seq) return;
  if (S.compose === 'task') { S.compose = null; return newTaskPicker(d); }
  const p = S.project && d.projects.find(x => x.id === S.project);
  if (!p) { S.project = null; return projectList(d); }
  const box = $view();
  const total = d.tasks.filter(t => t.project_id === p.id), done = total.filter(t => t.done_at).length;
  box.innerHTML = `<p class="row" style="justify-content:space-between"><button class="small" id="pj-back" style="flex:0 0 auto">← All projects</button>${isAdmin() ? `<button class="small" id="pj-edit" style="flex:0 0 auto">${S.editPlan ? 'Done editing' : '✏️ Edit plan'}</button>` : ''}</p>
    <div class="pj-head" style="--pc:${esc(p.colour)}"><h2><span class="pdot"></span>${esc(p.name)}</h2>
    <span class="dim">${p.kind === 'course' ? 'Course' : 'Study'} · owner ${esc(d.name[p.owner_id] || '—')} · ${done}/${total.length} cards done</span></div>
    <p class="legend">Grey = someone else's, or already done or sent · tinted = yours to do · <span class="pflag">amber</span> = needs you · <span class="pflag late">red</span> = overdue. Tap a card to open it.</p>
    <div id="pj-body"></div>`;
  document.getElementById('pj-back').onclick = () => { S.project = null; S.editPlan = false; render(); };
  const pe = document.getElementById('pj-edit'); if (pe) pe.onclick = () => { S.editPlan = !S.editPlan; render(); };
  const body = document.getElementById('pj-body');
  if (p.kind === 'course') courseGrid(body, p, d); else studyStages(body, p, d);
  body.querySelectorAll('[data-card]').forEach(b => b.onclick = () => openCard(b.dataset.card, d));
  body.querySelectorAll('[data-add]').forEach(b => b.onclick = () => cardForm(null, d, p, b.dataset.add, b.dataset.col || null));
  body.querySelectorAll('[data-sstate]').forEach(sel => sel.onchange = () => guard(async () => {
    must(await sb.from('stages').update({ state: sel.value }).eq('id', sel.dataset.sstate)); render();
  }));
}
function projectList(d) {
  const box = $view();
  if (!d.projects.length) { box.innerHTML = '<div class="card"><p>No projects yet.</p><p class="dim">Your projects appear here once Aj Gap or your lead adds you to one.</p></div>'; return; }
  box.innerHTML = ['course', 'study'].map(kind => {
    const ps = d.projects.filter(p => p.kind === kind);
    if (!ps.length) return '';
    return `<h2 class="pj-kind">${kind === 'course' ? 'Courses' : 'Studies'}</h2>` + ps.map(p => {
      const ts = d.tasks.filter(t => t.project_id === p.id), done = ts.filter(t => t.done_at).length;
      const st = ts.map(t => cardState(t, d).k), lit = st.filter(k => k === 'needs').length, late = st.filter(k => k === 'late').length;
      const ss = d.stages.filter(s => s.project_id === p.id), now = ss.find(s => s.state === 'now');
      const pct = p.kind === 'study' ? (ss.length ? Math.round(100 * ss.filter(s => s.state === 'done').length / ss.length) : 0) : (ts.length ? Math.round(100 * done / ts.length) : 0);
      return `<button class="card pj-row" data-pj="${p.id}" style="--pc:${esc(p.colour)}"><span class="pj-title"><span class="pdot"></span><b>${esc(p.name)}</b></span>
        <span class="dim">${p.kind === 'study' ? (now ? 'Now: ' + esc(now.name) : 'Not started') : `${ss.length} weeks · ${done}/${ts.length} cards done`}</span>
        <span class="track"><i style="width:${pct}%"></i></span>
        <span>${lit ? `<span class="pflag">${lit} need${lit > 1 ? '' : 's'} you</span>` : ''}${late ? `<span class="pflag late">${late} overdue</span>` : ''}</span></button>`;
    }).join('');
  }).join('');
  box.querySelectorAll('[data-pj]').forEach(b => b.onclick = () => { S.project = b.dataset.pj; render(); scrollTo(0, 0); });
}
function courseGrid(box, p, d) {
  const ss = d.stages.filter(s => s.project_id === p.id), ts = d.tasks.filter(t => t.project_id === p.id);
  const add = (s, col) => isAdmin() && S.editPlan ? `<button class="padd" data-add="${s.id}" data-col="${col}" title="Add a card">＋</button>` : '';
  const cell = (s, col) => ts.filter(t => t.stage_id === s.id && (t.col || 'Lecture') === col).map(t => cardFace(t, d, p)).join('') + add(s, col);
  box.innerHTML = `<div class="grid-wrap"><table class="pgrid"><tr><th>Week</th>${GRID_COLS.map(c => `<th>${c}</th>`).join('')}</tr>
    ${ss.map(s => `<tr><th class="wk">${esc(s.name)}${s.starts_on ? `<br><span class="dim">${dayFmt(s.starts_on + 'T12:00:00+07:00')}</span>` : ''}</th>
      ${s.is_exam ? `<td colspan="3" data-col="Exam">${cell(s, 'Exam')}</td>` : GRID_COLS.map(c => `<td data-col="${c}">${cell(s, c)}</td>`).join('')}</tr>`).join('')}</table></div>`;
}
function studyStages(box, p, d) {
  const ss = d.stages.filter(s => s.project_id === p.id), ts = d.tasks.filter(t => t.project_id === p.id);
  const phases = [...new Set([...PHASES.filter(ph => ss.some(s => s.phase === ph)), ...ss.map(s => s.phase || 'Other')])];
  S.openPhase = S.openPhase || {};
  box.innerHTML = phases.map(ph => {
    const st = ss.filter(s => (s.phase || 'Other') === ph), dn = st.filter(s => s.state === 'done').length;
    const now = st.some(s => s.state === 'now'), key = p.id + ph;
    const open = key in S.openPhase ? S.openPhase[key] : (now || st.some(s => ts.some(t => t.stage_id === s.id && !t.done_at)));
    const pct = Math.round(100 * (dn + (now ? 0.5 : 0)) / Math.max(1, st.length));
    return `<details class="phase" data-ph="${esc(key)}" ${open ? 'open' : ''}><summary><span class="ph-name">${esc(ph)}${now ? ' <span class="chip">now</span>' : ''}</span>
      <span class="dim">${dn}/${st.length} stages</span><span class="track"><i style="width:${pct}%;background:${esc(p.colour)}"></i></span></summary>
      ${st.map(s => { const cs = ts.filter(t => t.stage_id === s.id);
        return `<div class="stage-row ${s.state}"><div class="stage-head"><span class="sdot ${s.state}">${s.state === 'done' ? '✓' : s.state === 'now' ? '●' : '○'}</span><b>${esc(s.name)}</b>
          ${s.owner_id ? `<span class="dim">${esc(d.name[s.owner_id] || '')}</span>` : ''}
          ${(isAdmin() || p.owner_id === meId()) ? `<select class="sstate" data-sstate="${s.id}">${['todo', 'now', 'done'].map(v => `<option ${s.state === v ? 'selected' : ''} value="${v}">${({ todo: 'to do', now: 'now', done: 'done' })[v]}</option>`).join('')}</select>` : ''}
          ${isAdmin() && S.editPlan ? `<button class="padd" data-add="${s.id}" title="Add a card">＋</button>` : ''}</div>
          ${cs.length ? `<div class="pcards">${cs.map(t => cardFace(t, d, p)).join('')}</div>` : ''}</div>`; }).join('')}</details>`;
  }).join('');
  box.querySelectorAll('details.phase').forEach(el => el.ontoggle = () => { S.openPhase[el.dataset.ph] = el.open; });
}
async function openCard(id, d) {
  const t = d.tasks.find(x => x.id === id); if (!t) return;
  const p = d.projects.find(x => x.id === t.project_id), s = d.stages.find(x => x.id === t.stage_id) || {}, c = cardState(t, d);
  const boss = isAdmin() || p.owner_id === meId() || !!(p.group_id && leadGroups().includes(p.group_id));
  const canDone = !preview() && (boss || (t.owner_id === meId() && !c.ps.length));   // a card with parts is finished by submitting; marking done with evidence is for cards without parts
  const assigned = c.who.includes(meId());
  const partRows = c.ps.map(pt => `<li><b>${esc(pt.title)}</b> · due ${fmt(pt.deadline)}${c.who.length ? ' · ' + c.who.map(m => {
      const sub = d.subs.filter(x => x.part_id === pt.id && x.member_id === m).sort((a, b) => b.submitted_at.localeCompare(a.submitted_at))[0];
      const st = sub ? (new Date(sub.submitted_at) > new Date(pt.deadline) ? 'late' : 'on-time') : (Date.now() > new Date(pt.deadline) ? 'missing' : 'pending');
      return `<span class="s-${st}" ${sub ? `data-sub="${sub.id}" style="cursor:pointer"` : ''} title="${esc(d.name[m] || '')}: ${LABEL[st]}">${ICON[st]} ${esc((d.name[m] || '?').split(/\s+/)[0])}</span>`; }).join(' ') : ''}</li>`).join('');
  let ev = '';
  if (t.done_at) ev = `<div class="evidence"><b>✅ Done ${fmt(t.done_at)}${t.done_by ? ' by ' + esc(d.name[t.done_by] || '?') : ''}</b>
    ${t.done_note ? `<pre class="text">${esc(t.done_note)}</pre>` : ''}${safeUrl(t.done_url) ? `<p><a href="${esc(safeUrl(t.done_url))}" target="_blank" rel="noopener noreferrer">${esc(t.done_url)}</a></p>` : ''}
    ${t.done_file_path ? `<p><a href="#" id="cd-file">📎 ${esc(t.done_file_name || 'evidence file')}</a></p>` : ''}</div>`;
  dialog(`<h2>${esc(t.title)}</h2>
    <p class="dim">${esc(p.name)} › ${esc(s.name || '')}${t.col ? ' › ' + esc(t.col) : ''}<br>Owner: ${esc(d.name[t.owner_id] || '—')} · ${c.due ? 'due ' + fmt(c.due) : 'no date'}${t.status === 'draft' ? ' · <span class="chip">draft</span>' : ''}</p>
    ${t.brief ? `<pre class="text">${esc(t.brief)}</pre>` : ''}${safeUrl(t.brief_url) ? `<p><a href="${esc(safeUrl(t.brief_url))}" target="_blank" rel="noopener noreferrer">Open the brief</a></p>` : ''}
    ${partRows ? `<ul class="list">${partRows}</ul>` : ''}
    ${assigned && c.ps.length ? '<p><button class="small" id="cd-submit">Open in My tasks to submit</button></p>' : ''}
    ${ev}
    ${canDone && !t.done_at ? `<details class="done-form submit-box" ${(t.owner_id === meId() || (boss && c.sent)) ? 'open' : ''}><summary><b>${boss && c.sent ? 'Mark checked' : 'Mark done'}</b></summary>
      <p class="dim">${boss ? 'Evidence is optional for you.' : 'Add your evidence: a note, a link or a file (at least one).'}</p>
      <label>Note</label><textarea id="cd-note" maxlength="4000" placeholder="What was done, where it is"></textarea>
      <label>Link</label><input id="cd-url" placeholder="https://…">
      <label>File (up to 20 MB)</label><input type="file" id="cd-fileup">
      <p><button class="primary" id="cd-done">${boss && c.sent ? 'Mark checked' : 'Mark done'}</button></p></details>` : ''}
    ${t.done_at && (boss || t.owner_id === meId()) && !preview() ? '<p><button class="small" id="cd-reopen">Reopen</button></p>' : ''}
    ${isAdmin() ? `<p class="dim" style="margin:10px 0 0">Status: Draft = only you see it · Open = members can submit · Closed = visible, no more submissions</p>
    <div class="seg" role="group" aria-label="Task status"><button id="cd-st-draft" class="${t.status === 'draft' ? 'on' : ''}">Draft</button><button id="cd-st-open" class="${t.status === 'open' ? 'on' : ''}">Open</button><button id="cd-st-closed" class="${t.status === 'closed' ? 'on' : ''}">Closed</button></div>
    <p class="row" style="flex:0"><button class="small" id="cd-edit">✏️ Edit card</button><button class="small" id="cd-parts">Parts and people</button></p>` : ''}`);
  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
  document.querySelectorAll('#dlg [data-sub]').forEach(el => el.onclick = () => guard(() => openSub(el.dataset.sub)));
  for (const k of ['open', 'closed', 'draft']) on('cd-st-' + k, () => guard(async () => { must(await sb.from('tasks').update({ status: k }).eq('id', t.id)); document.getElementById('dlg').close(); render(); }));
  on('cd-file', (e) => { e.preventDefault(); guard(() => download('submissions', t.done_file_path, t.done_file_name || 'evidence')); });
  on('cd-submit', () => { document.getElementById('dlg').close(); S.tab = 'tasks'; S.taskView = 'mine'; render(); });
  on('cd-reopen', () => guard(async () => { must(await sb.rpc('reopen_card', { card: t.id })); document.getElementById('dlg').close(); render(); }));
  on('cd-edit', () => { document.getElementById('dlg').close(); cardForm(t, d, p); });
  on('cd-parts', () => guard(async () => { document.getElementById('dlg').close(); const td = await loadTasks(); taskForm(td.tasks.find(x => x.id === t.id), td, ...(await formLists())); }));
  on('cd-done', () => guard(async () => {
    const b = document.getElementById('cd-done');
    const note = document.getElementById('cd-note').value.trim(), url = document.getElementById('cd-url').value.trim(), file = document.getElementById('cd-fileup').files[0];
    if (!boss && !note && !url && !file) throw new Error('Add a note, a link or a file as evidence first.');
    if (file && file.size > MAX) throw new Error('File is over 20 MB. Put it in your Drive and paste the link instead.');
    b.disabled = true; b.textContent = 'Saving…';
    try {
      let path = null, name = null;
      if (file) {
        path = `${t.id}/${S.user.id}/evidence-${Date.now()}${safeExt(file.name)}`; name = file.name;
        must(await sb.storage.from('submissions').upload(path, file, { contentType: file.type || 'application/octet-stream' }));
      }
      must(await sb.rpc('mark_card_done', { card: t.id, note: note || null, url: url || null, file_path: path, file_name: name }));
      document.getElementById('dlg').close(); flash('Marked done ✅'); render();
    } finally { b.disabled = false; }
  }));
}
// ＋ Create > New task: every task lives in a project (Gap, 2 Dec 2026); pick which one, then fill the card, then its parts and people.
function newTaskPicker(d) {
  if (!d.projects.length) { projectList(d); return; }
  const misc = d.projects.find(p => p.name === 'Lab Misc');
  dialog(`<h2>New task</h2><p class="dim">Which project does it belong to? One-off things go in Lab Misc.</p>
    <label>Project</label><select id="np-proj">${d.projects.map(p => `<option value="${p.id}" ${misc ? (p === misc ? 'selected' : '') : ''}>${esc(p.name)}</option>`).join('')}</select>
    <p><button class="primary" id="np-go">Next</button></p>`);
  document.getElementById('np-go').onclick = () => {
    const p = d.projects.find(x => x.id === document.getElementById('np-proj').value);
    const ss = d.stages.filter(s => s.project_id === p.id);
    document.getElementById('dlg').close();
    cardForm(null, d, p, (ss.find(s => s.state === 'now') || ss[0] || {}).id);
  };
}
// Admin: add or edit a card's face (title, owner, date, place). Parts and assignees use the full task form.
function cardForm(t, d, p, stageId, col) {
  const ss = d.stages.filter(s => s.project_id === p.id);
  const sid = t ? t.stage_id : stageId, cur = t ? t.col : col;
  const ppl = d.people.filter(m => ['active', 'invited'].includes(m.status)).sort((a, b) => a.name.localeCompare(b.name));
  dialog(`<h2>${t ? 'Edit card' : 'New card'}</h2><p class="dim">${esc(p.name)}</p>
    <label>Title</label><input id="cf-title" maxlength="120" value="${esc(t?.title || '')}">
    <label>${p.kind === 'course' ? 'Week' : 'Stage'}</label><select id="cf-stage">${ss.map(s => `<option value="${s.id}" ${s.id === sid ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>
    ${p.kind === 'course' ? `<label>Column</label><select id="cf-col">${[...GRID_COLS, 'Exam'].map(c => `<option ${c === cur ? 'selected' : ''}>${c}</option>`).join('')}</select>` : ''}
    <label>Owner (who does it)</label><select id="cf-owner"><option value="">—</option>${ppl.map(m => `<option value="${m.id}" ${m.id === (t ? t.owner_id : S.user.id) ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>
    <label>Date on the card (optional if it has parts)</label><input type="date" id="cf-due" value="${t?.due_at ? bkkDate(t.due_at) : ''}">
    <label>Status</label><select id="cf-status">${['open', 'draft', 'closed'].map(s => `<option ${((t?.status) || 'open') === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
    <p class="dim">Draft = only admins see it. Open = everyone in the project sees the card.</p>
    <p class="row" style="flex:0"><button class="primary" id="cf-save">Save</button>${t ? '<button id="cf-del" class="danger">Delete card</button>' : ''}</p>`);
  document.getElementById('cf-save').onclick = () => guard(async () => {
    const v = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : null; };
    const rec = { title: v('cf-title'), stage_id: v('cf-stage'), col: p.kind === 'course' ? v('cf-col') : null, owner_id: v('cf-owner') || null,
      due_at: v('cf-due') ? endOfDay(v('cf-due')) : null, status: v('cf-status') };
    if (!rec.title) throw new Error('Give the card a title.');
    if (typeof weekendOk === 'function' && v('cf-due') && v('cf-due') !== (t?.due_at ? bkkDate(t.due_at) : '') && !weekendOk([v('cf-due')])) return;
    let made = null;
    if (t) must(await sb.from('tasks').update(rec).eq('id', t.id)); else made = must(await sb.from('tasks').insert(rec).select('id').single());
    document.getElementById('dlg').close(); flash('Saved ✅');
    if (made) { const td = await loadTasks(); const nt = td.tasks.find(x => x.id === made.id); if (nt) return taskForm(nt, td, ...(await formLists())); }   // new card: straight on to its parts and people
    render();
  });
  const del = document.getElementById('cf-del');
  if (del) del.onclick = () => guard(async () => {
    if (!confirm(`Delete the card "${t.title}"? Its parts and any submissions go too.`)) return;
    must(await sb.from('tasks').delete().eq('id', t.id)); document.getElementById('dlg').close(); render();
  });
}

// ---------- Who is online (Teams-style dots; Gap, 2 Dec 2026). Supabase Realtime presence: nothing is stored. ----------
// online = the site is open and in front; away = open but hidden (other tab, phone screen off); no dot colour = offline.
function startPresence() {
  if (S.pres) return;
  const ch = sb.channel('lab-online', { config: { private: true, presence: { key: S.user.id } } });
  const mine = () => ({ state: document.hidden ? 'away' : 'online' });
  ch.on('presence', { event: 'sync' }, () => {
    S.online = {};
    for (const [id, metas] of Object.entries(ch.presenceState())) S.online[id] = metas.some(m => m.state === 'online') ? 'online' : 'away';
    paintPresence();
  }).subscribe(async (st) => { if (st === 'SUBSCRIBED') await ch.track(mine()); });
  document.addEventListener('visibilitychange', () => { ch.track(mine()); });
  S.pres = ch;
}
function paintPresence() {
  const on = S.online || {};
  document.querySelectorAll('[data-pres]').forEach(el => { const st = on[el.dataset.pres] || 'offline';
    el.className = 'pres ' + st; el.title = { online: 'Online', away: 'Away', offline: 'Offline' }[st]; });
  const n = document.getElementById('pp-online'); if (n) n.textContent = Object.values(on).filter(x => x === 'online').length + ' online';
}

//// ---------- People: Discord-style member list with roles; persistent right panel (VS Code-style collapse), drawer on phones ----------
const phone = () => matchMedia('(max-width:720px)').matches;
const ADMIN_COLOR = '#f0b232';
const PALETTE = ['#5865f2', '#3ba55d', '#faa61a', '#ed4245', '#eb459e', '#9b59b6', '#1abc9c', '#e67e22', '#99aab5'];
function panelPref() { try { return localStorage.getItem('peoplePanel') !== 'closed'; } catch { return true; } }
function setPanelPref(open) { try { localStorage.setItem('peoplePanel', open ? 'open' : 'closed'); } catch {} }
function setPeople(open) {
  S.peopleOpen = open; if (!phone()) setPanelPref(open);
  document.getElementById('people').hidden = !open;
  document.getElementById('scrim').hidden = !(open && phone());
  const b = document.getElementById('pp'); if (b) { b.classList.toggle('on', open); b.setAttribute('aria-expanded', open); }
}
function initPeople() {
  document.getElementById('people-btn').innerHTML = '<button class="small" id="pp" title="People" aria-label="People">👥</button>';
  paintPeopleBadge(); checkPending();
  document.getElementById('pp').onclick = () => setPeople(!S.peopleOpen);
  document.getElementById('scrim').onclick = () => setPeople(false);
  setPeople(phone() ? false : panelPref());
  guard(renderPeople);
}
// Highest role decides where a person is listed and their name colour (Discord hoisting): Admin, then groups by name.
function topRole(p, groups) {
  if (p.is_admin) return { label: 'Admin', color: ADMIN_COLOR };
  const g = groups.find(g => p.groups.some(x => x.group_id === g.id));
  return g ? { label: g.name, color: g.color || '#99aab5', id: g.id } : null;
}
async function renderPeople() {
  const box = document.getElementById('people');
  const [groups, list] = await Promise.all([sb.from('groups').select('*').order('position').order('name'), sb.rpc('member_list')]).then(rs => rs.map(must));
  const roster = isAdmin() ? must(await sb.rpc('admin_roster')) : [];
  let people = list.map(p => ({ ...p, groups: p.groups || [] }));
  if (preview()) people = people.map(p => ({ ...p, is_admin: p.id === S.user.id ? false : p.is_admin }));
  const P = S.people = { groups, people, roster };
  const pending = roster.filter(r => r.status === 'pending'), invited = roster.filter(r => r.status === 'invited'), gone = roster.filter(r => r.status === 'removed');
  const sections = new Map([['admin', { label: 'Admin', color: ADMIN_COLOR, list: [] }], ...groups.map(g => [g.id, { label: g.name, color: g.color, list: [] }]), ['none', { label: 'Members', color: null, list: [] }]]);
  people.forEach(p => { const t = topRole(p, groups); sections.get(t ? (t.id || 'admin') : 'none').list.push(p); });
  const isLeadAny = (p) => p.groups.some(x => x.is_lead);
  const row = (p) => { const t = topRole(p, groups);
    return `<button class="person" data-person="${p.id}"><span class="av-wrap"><span class="avatar" style="background:hsl(${hue(p.id)} 45% 45%)">${avInner(p.id, p.name)}</span><i class="pres" data-pres="${p.id}"></i></span>
      <span class="pname" style="${t ? `--rc:${t.color}` : ''}">${esc(p.name)}</span>${isLeadAny(p) ? '<span class="tag" title="Lead">👑</span>' : ''}</button>`; };
  const linkOpts = invited.length ? `<option value="">New person</option>${invited.map(r => `<option value="${r.id}">This is ${esc(r.name)}</option>`).join('')}` : '';
  box.innerHTML = `<div class="people-head"><span>People — ${people.length} · <span id="pp-online"></span></span><button id="pp-x" title="Hide panel" aria-label="Hide people panel">${phone() ? '✕' : '»'}</button></div>
    ${isAdmin() && !preview() && S.reqN ? `<button class="req-link" id="req-open">🔔 ${S.reqN} sign-in request${S.reqN === 1 ? '' : 's'} waiting: review in Settings</button>` : ''}
    ${pending.length ? `<div class="role-head">Join requests — ${pending.length}</div>${pending.map(r => `<div class="req"><b>${esc(r.name)}</b><br><span class="dim">${esc(r.email)}</span>
      ${linkOpts ? `<select class="link-to" data-m="${r.id}">${linkOpts}</select>` : ''}
      <div class="row"><select class="approve-g" data-m="${r.id}"><option value="">No group</option>${groups.map(g => `<option value="${g.id}">${esc(g.name)}</option>`).join('')}</select>
        <button class="small primary" data-approve="${r.id}">Approve</button><button class="small" data-reject="${r.id}" aria-label="Reject">✕</button></div></div>`).join('')}` : ''}
    ${[...sections.values()].filter(s => s.list.length).map(s => `<div class="role-head">${s.color ? `<span class="dot" style="background:${s.color}"></span>` : ''}${esc(s.label)} — ${s.list.length}</div>${s.list.map(row).join('')}`).join('')}
    ${invited.length ? `<div class="role-head">Invited, not joined yet — ${invited.length}</div>${invited.map(r => `<button class="person invited" data-invited="${r.id}"><span class="avatar">${esc(initials(r.name))}</span><span class="pname">${esc(r.name)}</span></button>`).join('')}` : ''}
`;
  document.getElementById('pp-x').onclick = () => setPeople(false);
  const ro = document.getElementById('req-open'); if (ro) ro.onclick = () => guard(() => openSettings('admin'));
  paintPeopleBadge();
  const again = async () => { await renderPeople(); };
  const setStatus = async (id, status) => { must(await sb.from('members').update({ status }).eq('id', id)); await again(); };
  box.querySelectorAll('[data-approve]').forEach(b => b.onclick = () => guard(async () => {
    const id = b.dataset.approve, g = box.querySelector(`.approve-g[data-m="${id}"]`).value, link = box.querySelector(`.link-to[data-m="${id}"]`)?.value;
    if (link) must(await sb.rpc('link_member', { invited: link, account: id }));
    if (g) must(await sb.from('group_members').upsert({ group_id: g, member_id: id }, { onConflict: 'group_id,member_id', ignoreDuplicates: true }));
    if (!link) await setStatus(id, 'active'); else await again();
    if (S.tab === 'tasks') render();
  }));
  box.querySelectorAll('[data-reject]').forEach(b => b.onclick = () => guard(async () => { if (confirm('Reject this request?')) await setStatus(b.dataset.reject, 'removed'); }));
  box.querySelectorAll('[data-restore]').forEach(b => b.onclick = () => guard(() => setStatus(b.dataset.restore, 'active')));
  box.querySelectorAll('[data-person]').forEach(b => b.onclick = () => profileCard(b.dataset.person));
  paintPresence();
  box.querySelectorAll('[data-invited]').forEach(b => b.onclick = () => guard(() => invitedCard(b.dataset.invited)));
}
// Discord-style profile pop-out: banner in the top role colour, roles as chips; the admin adds (＋) and removes (✕) roles here.
function profileCard(id) {
  const P = S.people, p = P.people.find(x => x.id === id); if (!p) return;
  const r = P.roster.find(x => x.id === id), t = topRole(p, P.groups), gname = Object.fromEntries(P.groups.map(g => [g.id, g]));
  const roles = [...(p.is_admin ? [{ k: 'admin', label: 'Admin', color: ADMIN_COLOR }] : []),
    ...p.groups.map(x => ({ k: 'g:' + x.group_id, label: gname[x.group_id]?.name || 'group', color: gname[x.group_id]?.color })),
    ...p.groups.filter(x => x.is_lead).map(x => ({ k: 'lead:' + x.group_id, label: '👑 Lead · ' + (gname[x.group_id]?.name || ''), color: gname[x.group_id]?.color }))];
  const addable = isAdmin() ? [...(p.is_admin ? [] : [{ k: 'admin', label: 'Admin' }]),
    ...P.groups.filter(g => !p.groups.some(x => x.group_id === g.id)).map(g => ({ k: 'g:' + g.id, label: g.name })),
    ...p.groups.filter(x => !x.is_lead).map(x => ({ k: 'lead:' + x.group_id, label: '👑 Lead of ' + (gname[x.group_id]?.name || '') }))] : [];
  dialog(`<div class="pop"><div class="pop-banner" style="background:${t ? t.color : 'var(--chip)'}"></div>
      <span class="avatar pop-av" style="background:hsl(${hue(id)} 45% 45%)">${avInner(id, p.name)}</span>
      <div class="pop-body"><h2>${esc(p.name)}</h2>${r ? `<p class="dim" style="margin:0">${esc(r.email || '')}${r.personal_email ? ' · ' + esc(r.personal_email) : ''}</p>` : ''}
        <div id="pc-prof"></div>
        <div id="pc-gs"></div>
        <div class="role-head" style="margin-top:14px">Roles</div>
        <div class="roles">${roles.map(x => `<span class="role-chip"><span class="dot" style="background:${x.color || '#99aab5'}"></span>${esc(x.label)}${isAdmin() ? `<button data-unrole="${x.k}" aria-label="Remove ${esc(x.label)}">✕</button>` : ''}</span>`).join('') || '<span class="dim">No roles</span>'}
          ${addable.length ? `<span class="role-add"><select id="add-role" aria-label="Add a role"><option value="">＋</option>${addable.map(x => `<option value="${x.k}">${esc(x.label)}</option>`).join('')}</select></span>` : ''}</div>
        ${isAdmin() && id !== S.user.id ? '<p style="margin-top:16px"><button class="small" id="pc-end">End access</button></p>' : ''}</div></div>`);
  guard(async () => {   // what this person chose to show you (first/last name, nickname, pronouns, about, phone), through profile_of
    const pr = must(await sb.rpc('profile_of', { target: id })) || {}, box = document.getElementById('pc-prof'); if (!box) return;
    const lines = [['nickname', 'Nickname'], ['first_name', 'First name'], ['last_name', 'Last name'], ['pronouns', 'Pronouns'], ['phone', 'Phone'], ['about', 'About']].filter(([k]) => pr[k]);
    box.innerHTML = lines.length ? lines.map(([k, l]) => `<p style="margin:6px 0"><span class="dim">${l}</span><br>${esc(pr[k])}</p>`).join('') : '';
  });
  if (!isAdmin()) return;
  if (typeof gsAdminBlock === 'function') guard(() => gsAdminBlock(id, document.getElementById('pc-gs')));   // how far they got on the Getting-started checklist
  const done = async () => { document.getElementById('dlg').close(); await renderPeople(); };
  const apply = (k, on) => guard(async () => {
    const [kind, gid] = k.split(':');
    if (kind === 'admin') {
      if (!on && id === S.user.id && !confirm('Remove your own Admin role? You will lose the admin screens.')) return;
      if (on && !confirm(`Make ${p.name} an admin? Admins see and manage everything.`)) return;
      must(await sb.from('members').update({ role: on ? 'admin' : 'member' }).eq('id', id));
      if (id === S.user.id) { S.me.role = on ? 'admin' : 'member'; render(); }
    } else if (kind === 'g') {
      if (on) must(await sb.from('group_members').insert({ group_id: gid, member_id: id }));
      else must(await sb.from('group_members').delete().eq('group_id', gid).eq('member_id', id));
    } else must(await sb.from('group_members').update({ is_lead: on }).eq('group_id', gid).eq('member_id', id));
    await done();
  });
  document.querySelectorAll('[data-unrole]').forEach(b => b.onclick = () => apply(b.dataset.unrole, false));
  const add = document.getElementById('add-role'); if (add) add.onchange = () => add.value && apply(add.value, true);
  const end = document.getElementById('pc-end');
  if (end) end.onclick = () => guard(async () => { if (!confirm('End this member\'s access? Their work stays.')) return;
    must(await sb.from('members').update({ status: 'removed' }).eq('id', id)); await done(); });
}
async function invitedCard(id) {
  const r = S.people.roster.find(x => x.id === id); if (!r) return;
  const P = S.people, gm = must(await sb.from('group_members').select('*').eq('member_id', id)), gname = Object.fromEntries(P.groups.map(g => [g.id, g]));
  const roles = [...gm.map(x => ({ k: 'g:' + x.group_id, label: gname[x.group_id]?.name, color: gname[x.group_id]?.color })),
    ...gm.filter(x => x.is_lead).map(x => ({ k: 'lead:' + x.group_id, label: '👑 Lead · ' + gname[x.group_id]?.name, color: gname[x.group_id]?.color }))];
  const addable = [...P.groups.filter(g => !gm.some(x => x.group_id === g.id)).map(g => ({ k: 'g:' + g.id, label: g.name })),
    ...gm.filter(x => !x.is_lead).map(x => ({ k: 'lead:' + x.group_id, label: '👑 Lead of ' + gname[x.group_id]?.name }))];
  dialog(`<div class="pop"><div class="pop-banner" style="background:var(--chip)"></div><span class="avatar pop-av" style="background:var(--dim)">${esc(initials(r.name))}</span>
    <div class="pop-body"><h2>${esc(r.name)}</h2><p class="dim" style="margin:0">Invited, not joined yet. Give them roles and tasks now; when they sign in and ask to join, pick "This is ${esc(r.name)}" on their request and everything moves to their account.</p>
    <div class="role-head" style="margin-top:14px">Roles</div>
    <div class="roles">${roles.map(x => `<span class="role-chip"><span class="dot" style="background:${x.color || '#99aab5'}"></span>${esc(x.label)}<button data-unrole="${x.k}" aria-label="Remove ${esc(x.label)}">✕</button></span>`).join('') || '<span class="dim">No roles</span>'}
      ${addable.length ? `<span class="role-add"><select id="add-role" aria-label="Add a role"><option value="">＋</option>${addable.map(x => `<option value="${x.k}">${esc(x.label)}</option>`).join('')}</select></span>` : ''}</div>
    <p style="margin-top:16px"><button class="small" id="inv-del">Remove from the list</button></p></div></div>`);
  const apply = (k, on) => guard(async () => { const [kind, gid] = k.split(':');
    if (kind === 'g') { if (on) must(await sb.from('group_members').insert({ group_id: gid, member_id: id })); else must(await sb.from('group_members').delete().eq('group_id', gid).eq('member_id', id)); }
    else must(await sb.from('group_members').update({ is_lead: on }).eq('group_id', gid).eq('member_id', id));
    document.getElementById('dlg').close(); await renderPeople(); });
  document.querySelectorAll('[data-unrole]').forEach(b => b.onclick = () => apply(b.dataset.unrole, false));
  const add = document.getElementById('add-role'); if (add) add.onchange = () => add.value && apply(add.value, true);
  document.getElementById('inv-del').onclick = () => guard(async () => {
    if (!confirm(`Remove ${r.name}? Their task assignments and recorded work go too.`)) return;
    must(await sb.from('members').delete().eq('id', id)); document.getElementById('dlg').close(); await renderPeople();
  });
}

// ---------- shared bits for M3 ----------
async function lookups() {
  const [groups, names] = await Promise.all([sb.from('groups').select('id,name').order('name'), sb.rpc('member_names')]).then(rs => rs.map(must));
  return { gname: Object.fromEntries(groups.map(g => [g.id, g.name])), groups, name: Object.fromEntries(names.map(n => [n.id, n.name])) };
}
// Where I may post: admin = whole lab + every group; lead = groups they lead.
const targetSelect = (id, groups) => `<select id="${id}">${isAdmin() ? '<option value="">Lab (everyone)</option>' : ''}${groups.filter(g => isAdmin() || leadGroups().includes(g.id)).map(g => `<option value="${g.id}">Group: ${esc(g.name)}</option>`).join('')}</select>`;
const scopeChip = (gid, L) => `<span class="chip">${gid ? esc(L.gname[gid] || 'group') : 'Lab'}</span>`;
const safeExt = (n) => ((/\.[A-Za-z0-9]{1,6}$/.exec(n) || [''])[0]).toLowerCase();
async function download(bucket, path, name) {
  const u = must(await sb.storage.from(bucket).createSignedUrl(path, 300, { download: name || true }));
  if (bucket === 'library' && typeof gsFileOpened === 'function') gsFileOpened(path);   // step 4 of the Getting-started checklist
  location.href = u.signedUrl;
}

/// ---------- News (Facebook-style feed: slim composer, photo grid, card with action row; admin alone sees who has seen each post) ----------
const SIGN_OFF = 'Written by AI, approved by Aj Gap.';
const firstName = () => (S.me?.name || '').split(/\s+/)[0] || 'there';
// Shrink photos before upload (long side 1600 px, JPEG) so the free 1 GB lasts; GIFs and small files go as they are.
async function shrink(file) {
  const okType = /^image\/(jpeg|png|gif|webp)$/.test(file.type);   // the news bucket takes only these (no SVG); anything else is converted to JPEG here
  if (okType && (file.type === 'image/gif' || file.size < 400e3)) return { blob: file, ext: safeExt(file.name) || '.jpg' };
  try {
    const bmp = await createImageBitmap(file), k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const cv = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.85));
    if (blob && (!okType || blob.size < file.size)) return { blob, ext: '.jpg', w: cv.width, h: cv.height };
  } catch {}
  if (okType) return { blob: file, ext: safeExt(file.name) || '.jpg' };
  throw new Error('This photo type cannot be used. Please send a JPG or PNG.');
}
const photoGrid = (ps, urls) => {
  if (!ps.length) return '';
  const n = ps.length, show = ps.slice(0, 5);
  return `<div class="pg pg-${Math.min(n, 5)}">${show.map((p, i) => `<button class="pg-cell" data-photo="${p.announcement_id}|${i}" aria-label="Open photo ${i + 1} of ${n}">
    <img src="${esc(urls[p.path] || '')}" alt="" loading="lazy">${i === 4 && n > 5 ? `<span class="pg-more">+${n - 5}</span>` : ''}</button>`).join('')}</div>`;
};
function lightbox(list, urls, start) {
  let i = start;
  const show = () => {
    dialog(`<div class="lb"><img src="${esc(urls[list[i].path] || '')}" alt="Photo ${i + 1} of ${list.length}">
      ${list.length > 1 ? `<div class="lb-nav"><button id="lb-prev" aria-label="Previous">‹</button><span class="dim">${i + 1} / ${list.length}</span><button id="lb-next" aria-label="Next">›</button></div>` : ''}</div>`);
    const go = (d) => { i = (i + d + list.length) % list.length; show(); };
    if (list.length > 1) { document.getElementById('lb-prev').onclick = () => go(-1); document.getElementById('lb-next').onclick = () => go(1); }
  };
  show();
}

async function viewNews() {
  const my = S.seq;
  const L = await lookups();
  S.newsChans = must(await sb.from('channels').select('id,name').order('name'));
  const items = must(await sb.from('announcements').select('*').order('created_at', { ascending: false }).limit(100)).filter(a => seesGroup(a.group_id));
  const ids = items.map(a => a.id);
  const [reads, photos] = ids.length ? await Promise.all([sb.from('announcement_reads').select('*').in('announcement_id', ids),
    sb.from('announcement_photos').select('*').in('announcement_id', ids).order('position')]).then(rs => rs.map(must)) : [[], []];
  const urls = {};
  if (photos.length) must(await sb.storage.from('news').createSignedUrls(photos.map(p => p.path), 3600)).forEach(u => { if (u.signedUrl) urls[u.path] = u.signedUrl; });
  // Your own seen list decides the order: posts you have not seen stay on top, then a line, then the rest (order fixed at load, so nothing jumps while you scroll)
  const seenIds = new Set(preview() ? [] : (await sb.rpc('my_seen_ids')).data || []);
  const isNew = (a) => !seenIds.has(a.id) && a.author_id !== S.user.id;
  const fresh = items.filter(isNew), older = items.filter(a => !isNew(a));
  let views = [], people = [], gm = [];
  if (isAdmin() && ids.length) [views, people, gm] = await Promise.all([
    sb.from('announcement_views').select('*').in('announcement_id', ids),
    sb.from('members').select('id,name,role,status').eq('status', 'active').neq('role', 'admin').order('name'),
    sb.from('group_members').select('group_id,member_id'),
  ]).then(rs => rs.map(must));
  const canPost = isAdmin() || isLead();
  const short = (t) => new Date(t).toLocaleString('en-GB', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const ago = (t) => { const m = (Date.now() - new Date(t)) / 60e3; return m < 1 ? 'just now' : m < 60 ? Math.floor(m) + ' min' : m < 1440 ? Math.floor(m / 60) + ' h' : m < 10080 ? Math.floor(m / 1440) + ' d' : short(t); };
  const av = (id, name) => `<span class="avatar" style="background:hsl(${hue(id)} 45% 45%)">${avInner(id, name)}</span>`;
  const seenBlock = (a) => {   // admin only; members are never shown this
    const audience = a.group_id ? people.filter(p => gm.some(g => g.group_id === a.group_id && g.member_id === p.id)) : people;
    const v = views.filter(x => x.announcement_id === a.id);
    const rd = reads.filter(x => x.announcement_id === a.id);   // pressing "I've read this" also counts as seen (a very tall post may never reach 60% on screen)
    const when = (p) => v.find(x => x.member_id === p.id)?.first_seen_at || rd.find(x => x.member_id === p.id)?.read_at;
    const seen = audience.filter(p => when(p)), not = audience.filter(p => !seen.includes(p));
    return `<details class="seen"><summary>👁 Seen by ${seen.length} of ${audience.length} <span class="dim">(only you see this)</span></summary>
      ${seen.length ? `<p>Seen: ${seen.map(p => `${esc(p.name)} <span class="dim">(${short(when(p))})</span>`).join(', ')}</p>` : ''}
      ${not.length ? `<p class="dim">Not seen yet: ${not.map(p => esc(p.name)).join(', ')}</p>` : ''}</details>`;
  };
  const card = (a) => {
    const r = reads.filter(x => x.announcement_id === a.id), mine = r.some(x => x.member_id === S.user.id);
    const name = L.name[a.author_id] || 'Former member', own = !preview() && a.author_id === S.user.id;
    return `<article class="fb-card" data-post="${a.id}">
      <div class="fb-head">${av(a.author_id || '', name)}<div class="fb-who"><b>${esc(name)}</b>
        <span class="dim" title="${esc(fmt(a.created_at))}">${ago(a.created_at)}${a.edited_at ? ' · edited' : ''} · ${a.group_id ? '👥 ' + esc(L.gname[a.group_id] || 'group') : '🌐 Lab'}</span></div>
        ${own || isAdmin() ? `<button class="fb-more" data-more="${a.id}" aria-label="Post options">⋯</button>` : ''}</div>
      <div class="fb-body"><h2>${esc(a.title)}</h2>${a.body ? `<div class="fb-text">${showMentions(a.body, L)}</div>` : ''}${a.ai_written ? `<p class="signoff">${SIGN_OFF}</p>` : ''}</div>
      ${photoGrid(photos.filter(p => p.announcement_id === a.id), urls)}
      ${r.length ? `<div class="fb-count dim">✓ Read by ${r.map(x => esc(L.name[x.member_id] || '?')).join(', ')}</div>` : ''}
      ${isAdmin() ? '' : `<div class="fb-actions"><button class="read-btn ${mine ? 'on' : ''}" data-read="${a.id}">${mine ? "✓ I've read this" : "I've read this"}</button></div>`}
      ${isAdmin() ? seenBlock(a) : ''}</article>`;
  };
  const composer = canPost ? `<div class="fb-card composer-card" id="composer">
      <div class="fb-compose">${av(S.user.id, S.me.name)}<button class="pill" id="c-open">Got news for the lab, ${esc(firstName())}?</button>
        <button class="pill-icon" id="c-photo" title="Add photos" aria-label="Post with photos">🖼️</button></div>
      <div id="c-form" hidden>
        <input id="n-title" maxlength="120" placeholder="Headline">
        <div class="mp-wrap"><div id="n-pop" class="mention-pop" hidden></div><textarea id="n-body" placeholder="Say more (optional). Type @ to mention someone, # for a channel"></textarea></div>
        <div id="n-thumbs" class="thumbs"></div>
        <div class="c-row"><label class="attach-btn">🖼️ Photos<input type="file" id="n-photos" accept="image/*" multiple hidden></label>
          ${targetSelect('n-to', L.groups)}</div>
        <input type="checkbox" id="n-email" hidden>
        <div class="c-row end"><button id="n-cancel">Cancel</button><button class="primary" id="n-post">Post</button></div></div></div>` : '';
  if (my !== S.seq) return;
  $view().innerHTML = composer + (items.length ? (fresh.length ? '<div class="news-sep new">New for you</div>' + fresh.map(card).join('') : '') + '<div class="news-sep caught"><span>✓ You’re all caught up</span><small>' + (fresh.length && older.length ? 'Everything above is new to you. Below is what you’ve already seen.' : '') + '</small></div>' + older.map(card).join('') : '<div class="fb-card"><p class="dim" style="padding:16px">No announcements yet.</p></div>');

  if (canPost) {
    let files = [];
    const form = document.getElementById('c-form'), pick = document.getElementById('n-photos');
    const open = (withPhotos) => { form.hidden = false; document.getElementById('c-open').hidden = true; document.getElementById('c-photo').hidden = true;
      document.getElementById('n-title').focus(); if (withPhotos) pick.click(); };
    document.getElementById('c-open').onclick = () => open(false);
    document.getElementById('c-photo').onclick = () => open(true);
    const thumbs = () => { document.getElementById('n-thumbs').innerHTML = files.map((f, i) => `<span class="thumb"><img src="${URL.createObjectURL(f)}" alt=""><button data-unpick="${i}" aria-label="Remove photo">✕</button></span>`).join('');
      document.querySelectorAll('[data-unpick]').forEach(b => b.onclick = () => { files.splice(+b.dataset.unpick, 1); thumbs(); }); };
    pick.onchange = () => { files = files.concat([...pick.files].filter(f => f.type.startsWith('image/'))).slice(0, 20); pick.value = ''; thumbs(); };
    mentionPicker(document.getElementById('n-body'), document.getElementById('n-pop'), L);
    document.getElementById('n-cancel').onclick = () => render();
    document.getElementById('n-post').onclick = () => guard(async () => {
      const title = document.getElementById('n-title').value.trim(); if (!title) throw new Error('Give it a headline.');
      const btn = document.getElementById('n-post'); btn.disabled = true; btn.textContent = files.length ? 'Uploading…' : 'Posting…';
      try {
        const a = must(await sb.from('announcements').insert({ title, body: toStored(document.getElementById('n-body').value.trim(), L),
          group_id: document.getElementById('n-to').value || null, email_on_post: document.getElementById('n-email').checked }).select('id').single());
        const rows = [];
        for (const [i, f] of files.entries()) {
          const s = await shrink(f), key = `${a.id}/${i + 1}-${Date.now()}${s.ext}`;
          must(await sb.storage.from('news').upload(key, s.blob, { contentType: s.blob.type || f.type }));
          rows.push({ announcement_id: a.id, path: key, position: i + 1, width: s.w || null, height: s.h || null });
        }
        if (rows.length) must(await sb.from('announcement_photos').insert(rows));
        flash('Posted ✅'); render();
      } finally { btn.disabled = false; btn.textContent = 'Post'; }
    });
    if (S.compose === 'news') { S.compose = null; open(false); }
  }
  $view().querySelectorAll('.fb-text [data-pid]').forEach(el => { el.style.cursor = 'pointer'; el.onclick = () => { if (S.people) profileCard(el.dataset.pid); }; });
  $view().querySelectorAll('.fb-text [data-cid]').forEach(el => el.onclick = (e) => { e.preventDefault(); S.chan = el.dataset.cid; S.chatPane = 'chat'; S.tab = 'chat'; render(); });
  $view().querySelectorAll('[data-photo]').forEach(b => b.onclick = () => { const [aid, i] = b.dataset.photo.split('|'); lightbox(photos.filter(p => p.announcement_id === aid), urls, +i); });
  $view().querySelectorAll('[data-read]').forEach(b => b.onclick = () => guard(async () => {
    const id = b.dataset.read;
    if (b.classList.contains('on')) must(await sb.from('announcement_reads').delete().eq('announcement_id', id).eq('member_id', S.user.id));
    else { must(await sb.from('announcement_reads').insert({ announcement_id: id })); sb.rpc('mark_seen', { ids: [id] }).then(() => refreshBadges(), () => {}); }
    render();
  }));
  $view().querySelectorAll('[data-more]').forEach(b => b.onclick = () => {
    const a = items.find(x => x.id === b.dataset.more), own = a.author_id === S.user.id;
    dialog(`<div class="choose">${own ? '<button id="p-edit"><span class="big">✏️</span><span><b>Edit post</b><small>Change the headline or text</small></span></button>' : ''}
      <button id="p-del"><span class="big">🗑️</span><span><b>Delete post</b><small>Removes it and its photos for everyone</small></span></button></div>`);
    if (own) document.getElementById('p-edit').onclick = () => {
      dialog(`<h2>Edit post</h2><label>Headline</label><input id="e-title" maxlength="120" value="${esc(a.title)}"><label>Text</label><div class="mp-wrap"><div id="e-pop" class="mention-pop" hidden></div><textarea id="e-body">${esc(toTyped(a.body, L))}</textarea></div>
        <p><button class="primary" id="e-save">Save</button></p>`);
      mentionPicker(document.getElementById('e-body'), document.getElementById('e-pop'), L);
      document.getElementById('e-save').onclick = () => guard(async () => {
        const title = document.getElementById('e-title').value.trim(); if (!title) throw new Error('Give it a headline.');
        must(await sb.from('announcements').update({ title, body: toStored(document.getElementById('e-body').value.trim(), L) }).eq('id', a.id));
        document.getElementById('dlg').close(); render();
      });
    };
    document.getElementById('p-del').onclick = () => guard(async () => {
      if (!confirm('Delete this post and its photos?')) return;
      const ps = photos.filter(p => p.announcement_id === a.id).map(p => p.path);
      if (ps.length) await sb.storage.from('news').remove(ps);
      must(await sb.from('announcement_reads').delete().eq('announcement_id', a.id).eq('member_id', S.user.id));
      must(await sb.from('announcements').delete().eq('id', a.id));
      document.getElementById('dlg').close(); render();
    });
  });
  if (!preview()) watchSeen();
}
// A post counts as seen once at least 60% of it has been on screen for 1.5 s. Sent in small batches.
function watchSeen() {
  const timers = new Map(), queue = new Set();
  let flushT = null;
  const flush = () => { flushT = null; const ids = [...queue]; queue.clear(); if (ids.length) sb.rpc('mark_seen', { ids }).then(() => refreshBadges(), () => {}); };
  S.obs = new IntersectionObserver((entries) => entries.forEach(e => {
    const id = e.target.dataset.post;
    // 60% of the post, or 60% of the screen for a post taller than the screen (the plain 0.6 threshold can never be met by a tall post)
    const enough = e.isIntersecting && e.intersectionRect.height >= Math.min(e.boundingClientRect.height * 0.6, innerHeight * 0.6);
    if (enough) { if (!timers.has(id)) timers.set(id, setTimeout(() => { queue.add(id); S.obs?.unobserve(e.target); flushT = flushT || setTimeout(flush, 500); }, 1500)); }
    else { clearTimeout(timers.get(id)); timers.delete(id); }
  }), { threshold: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1] });
  $view().querySelectorAll('[data-post]').forEach(el => S.obs.observe(el));
}


// ---------- Settings: Discord-style pop-up (tabs on the left, controls in the middle). Admin tab = roles and invites ----------
const VIS = [['me', 'Only me'], ['admins', 'Admins'], ['groups', 'My groups'], ['lab', 'Everyone in the lab']];
const PFIELDS = [['first_name', 'First name', 60], ['last_name', 'Last name', 60], ['nickname', 'Nickname', 40], ['phone', 'Phone', 30], ['pronouns', 'Pronouns', 30], ['about', 'About me', 300]];
const avatarCache = {};
// every member's photo (if they set one), signed once and kept in S.avatars; shown in News, Chat, People and profile cards
async function loadAvatars() {
  try {
    const rows = (await sb.rpc('avatar_paths')).data || [], m = {};
    const urls = rows.length ? ((await sb.storage.from('avatars').createSignedUrls(rows.map(r => r.photo_path), 3600)).data || []) : [];
    rows.forEach(r => { const u = urls.find(x => x.path === r.photo_path); if (u && u.signedUrl) m[r.member_id] = u.signedUrl; });
    S.avatars = m;
  } catch { S.avatars = S.avatars || {}; }
}
const avInner = (id, name) => (S.avatars && S.avatars[id]) ? `<img src="${esc(S.avatars[id])}" alt="">` : esc(initials(name));
async function avatarUrl(path) {
  if (!path) return '';
  if (!avatarCache[path]) { const { data } = await sb.storage.from('avatars').createSignedUrl(path, 3600); avatarCache[path] = data?.signedUrl || ''; }
  return avatarCache[path];
}
// shrink a profile photo to 256 px (square crop, JPEG) so a photo costs about 15 KB
async function avatarBlob(file) {
  const bmp = await createImageBitmap(file), k = Math.min(bmp.width, bmp.height), cv = Object.assign(document.createElement('canvas'), { width: 256, height: 256 });
  cv.getContext('2d').drawImage(bmp, (bmp.width - k) / 2, (bmp.height - k) / 2, k, k, 0, 0, 256, 256);
  return await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.82));
}
function rolesHtml(groups, gone, reqs = []) { return `<div class="roles-admin">
      <p class="dim small-note" style="margin:4px 0">Drag ⠿ (or ↑ ↓) to set the order: a person is listed under their highest role.</p>
      ${groups.map((g, i) => `<div class="role-edit" draggable="true" data-gpos="${g.id}"><span class="grip" title="Drag to reorder">⠿</span><input type="color" value="${g.color || '#99aab5'}" data-gcolor="${g.id}" aria-label="Colour of ${esc(g.name)}"><input value="${esc(g.name)}" data-gname="${g.id}" aria-label="Role name"><button class="small" data-gmove="${g.id}|-1" ${i ? '' : 'disabled'} aria-label="Move up">↑</button><button class="small" data-gmove="${g.id}|1" ${i < groups.length - 1 ? '' : 'disabled'} aria-label="Move down">↓</button><button class="small" data-gdel="${g.id}" aria-label="Delete ${esc(g.name)}" title="Delete role">🗑</button></div>`).join('')}
      <div class="row" style="margin-top:6px"><input id="g-name" placeholder="New group role"><button class="small" id="g-add" style="flex:0">Add</button></div>
      <div class="row" style="margin-top:6px"><input id="i-name" placeholder="Invite by name (before they join)"><button class="small" id="i-add" style="flex:0">Invite</button></div>
      <div class="row" style="margin-top:6px"><input id="a-mail" type="email" placeholder="Allow a personal Gmail to sign in (14 days)"><button class="small" id="a-add" style="flex:0">Allow</button></div>
      ${reqs.length ? `<p style="margin:12px 0 4px"><b>Sign-in requests — ${reqs.length}</b> <span class="dim small-note">Refused at the door. Allow lets them in for 14 days. Requests vanish after 14 days.</span></p>${reqs.map(r => `<div class="row" style="margin:2px 0"><span style="flex:1;overflow-wrap:anywhere">${esc(r.email)} <span class="dim small-note">${r.attempts > 1 ? r.attempts + ' tries · ' : ''}last ${fmt(r.last_seen)}</span></span><button class="small" data-req-allow="${esc(r.email)}" style="flex:0">Allow</button><button class="small" data-req-no="${esc(r.email)}" style="flex:0">Dismiss</button></div>`).join('')}` : ''}
      <p class="dim small-note" style="margin:2px 0">Any Chula address can already sign in. Other addresses are refused unless added here; they then wait for your approval like everyone else.</p>
      ${gone.length ? `<p class="dim" style="margin:10px 0 4px">Access ended — ${gone.length}</p>${gone.map(r => `<p style="margin:2px 0">${esc(r.name)} <button class="small" data-restore="${r.id}">Restore</button></p>`).join('')}` : ''}</div>`; }
function bindRoles(root, groups, again) {
  const setStatus = async (id, status) => { must(await sb.from('members').update({ status }).eq('id', id)); await again(); };
  root.querySelectorAll('[data-restore]').forEach(b => b.onclick = () => guard(() => setStatus(b.dataset.restore, 'active')));
  root.querySelectorAll('[data-gcolor]').forEach(i => i.onchange = () => guard(async () => { must(await sb.from('groups').update({ color: i.value }).eq('id', i.dataset.gcolor)); await again(); }));
  root.querySelectorAll('[data-gname]').forEach(i => i.onchange = () => guard(async () => { const name = i.value.trim(); if (!name) return;
    must(await sb.from('groups').update({ name }).eq('id', i.dataset.gname)); await again(); }));
  const saveOrder = async (ids) => { for (const [i, gid] of ids.entries()) must(await sb.from('groups').update({ position: i + 1 }).eq('id', gid)); await again(); };
  const order = groups.map(g => g.id);
  root.querySelectorAll('[data-gmove]').forEach(b => b.onclick = () => guard(async () => {
    const [gid, d] = b.dataset.gmove.split('|'), i = order.indexOf(gid), j = i + +d; [order[i], order[j]] = [order[j], order[i]]; await saveOrder(order); }));
  let dragId = null;
  root.querySelectorAll('[data-gpos]').forEach(row => {
    row.ondragstart = (e) => { dragId = row.dataset.gpos; e.dataTransfer.effectAllowed = 'move'; row.classList.add('dragging'); };
    row.ondragend = () => row.classList.remove('dragging');
    row.ondragover = (e) => { e.preventDefault(); row.classList.add('drop'); };
    row.ondragleave = () => row.classList.remove('drop');
    row.ondrop = (e) => { e.preventDefault(); row.classList.remove('drop'); const to = row.dataset.gpos; if (!dragId || dragId === to) return;
      order.splice(order.indexOf(dragId), 1); order.splice(order.indexOf(to), 0, dragId); guard(() => saveOrder(order)); };
  });
  root.querySelectorAll('[data-gdel]').forEach(b => b.onclick = () => guard(async () => {
    const g = groups.find(x => x.id === b.dataset.gdel);
    if (!confirm(`Delete the role "${g.name}"? Its members keep their accounts, but its group-only announcements, files and channels are deleted too, and tasks lose it as an audience.`)) return;
    must(await sb.from('groups').delete().eq('id', g.id)); await again(); render();
  }));
  document.getElementById('g-add').onclick = () => guard(async () => {
    const name = document.getElementById('g-name').value.trim(); if (!name) return;
    must(await sb.from('groups').insert({ name })); await again();
  });
  root.querySelectorAll('[data-req-allow]').forEach(b => b.onclick = () => guard(async () => { must(await sb.rpc('allow_signup', { addr: b.dataset.reqAllow, why: 'asked at the sign-in page' })); flash(`${b.dataset.reqAllow} may sign in for the next 14 days`); S.reqN = undefined; await again(); checkPending(); }));
  root.querySelectorAll('[data-req-no]').forEach(b => b.onclick = () => guard(async () => { must(await sb.rpc('dismiss_signup_request', { addr: b.dataset.reqNo })); S.reqN = undefined; await again(); checkPending(); }));
  document.getElementById('a-add').onclick = () => guard(async () => {
    const addr = document.getElementById('a-mail').value.trim(); if (!addr) return;
    must(await sb.rpc('allow_signup', { addr, why: null })); document.getElementById('a-mail').value = ''; flash(`${addr} may sign in for the next 14 days`);
  });
  document.getElementById('i-add').onclick = () => guard(async () => {
    const name = document.getElementById('i-name').value.trim(); if (!name) return;
    must(await sb.from('members').insert({ name, status: 'invited' })); await again();
  });
}
async function openSettings(tab) {
  const admin = isAdmin() && !preview();
  const tabs = [['profile', '👤', 'My profile'], ['appearance', '🌓', 'Appearance'], ['notifications', '🔔', 'Notifications'], ['privacy', '🔒', 'Privacy'], ...(admin ? [['admin', '🛡️', S.reqN ? `Admin (${S.reqN})` : 'Admin']] : [])];
  tab = tabs.some(t => t[0] === tab) ? tab : 'profile';
  dialog(`<div class="set"><nav class="set-tabs" aria-label="Settings">${tabs.map(([k, i, l]) => `<button data-st="${k}" class="${k === tab ? 'on' : ''}"><span>${i}</span>${l}</button>`).join('')}</nav><section class="set-main" id="set-main"><p class="dim">Loading…</p></section></div>`);
  S.setDirty = false;
  document.querySelectorAll('[data-st]').forEach(b => b.onclick = () => { if (S.setDirty && !confirm('You have unsaved changes. Leave without saving?')) return; guard(() => openSettings(b.dataset.st)); });
  const main = document.getElementById('set-main');
  if (tab === 'profile') return settingsProfile(main);
  if (tab === 'appearance') {
    const th = themePref();
    main.innerHTML = `<h2>Appearance</h2><p class="dim">How the portal looks on this device.</p><div class="seg">${[['system', 'System'], ['light', 'Light'], ['dark', 'Dark']].map(([k, l]) => `<button data-theme-set="${k}" class="${th === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
    main.querySelectorAll('[data-theme-set]').forEach(b => b.onclick = () => { setTheme(b.dataset.themeSet); openSettings('appearance'); });
    return;
  }
  if (tab === 'notifications') return settingsNotifications(main);
  if (tab === 'privacy') {
    main.innerHTML = `<h2>Privacy</h2><p>Your profile fields are private until you choose who can see them (My profile). Your name and photo are shown to the lab, like a Discord display name.</p>
      <p>Signed in as <b>${esc(S.user.email)}</b>.</p><p><a href="privacy.html">Read the privacy page</a></p>`;
    return;
  }
  if (tab === 'admin') {
    const [groups, roster, reqs] = await Promise.all([sb.from('groups').select('*').order('position').order('name'), sb.rpc('admin_roster'), sb.rpc('admin_signup_requests')]).then(rs => rs.map(must));
    const gone = roster.filter(r => r.status === 'removed');
    main.innerHTML = `<h2>Admin</h2>${rolesHtml(groups, gone, reqs)}`;
    bindRoles(main, groups, async () => { await openSettings('admin'); guard(renderPeople); });
  }
}
async function settingsProfile(main) {
  const mine = (await sb.from('member_profiles').select('*').eq('member_id', S.user.id).maybeSingle()).data || {};
  const vis = mine.vis || {};
  const photo = await avatarUrl(mine.photo_path);
  main.innerHTML = `<h2>My profile</h2><p class="dim">Only the first box is required. Everything else is optional, and each line has its own “who can see this”.</p>
    <div class="set-photo"><span class="avatar big" style="background:hsl(${hue(S.user.id)} 45% 45%)">${photo ? `<img src="${esc(photo)}" alt="">` : esc(initials(S.me.name))}</span>
      <div><button class="small" id="s-ph">Change photo</button> ${mine.photo_path ? '<button class="small" id="s-phx">Remove</button>' : ''}<input type="file" id="s-file" accept="image/*" hidden><p class="dim small-note" style="margin:4px 0 0">Shown to the whole lab. Shrunk to 256 px.</p></div></div>
    <label for="s-name">What should we call you? <span class="req-mark">required</span></label><input id="s-name" maxlength="80" value="${esc(S.me.name)}">
    ${PFIELDS.map(([k, l, max]) => `<label for="s-${k}">${l}</label><div class="vis-row">${k === 'about' ? `<textarea id="s-${k}" maxlength="${max}">${esc(mine[k] || '')}</textarea>` : `<input id="s-${k}" maxlength="${max}" value="${esc(mine[k] || '')}">`}
      <select id="v-${k}" aria-label="Who can see ${l}">${VIS.map(([v, t]) => `<option value="${v}" ${(vis[k] || 'me') === v ? 'selected' : ''}>${t}</option>`).join('')}</select></div>`).join('')}
    <p><button class="primary" id="s-save">Save</button></p>`;
  const setPic = (url) => { document.querySelector('.set-photo .avatar').innerHTML = url ? `<img src="${esc(url)}" alt="">` : esc(initials(S.me.name)); };
  main.querySelectorAll('input:not([type=file]),textarea,select').forEach(el => el.addEventListener('input', () => { S.setDirty = true; }));
  const fileIn = document.getElementById('s-file');
  document.getElementById('s-ph').onclick = () => fileIn.click();
  fileIn.onchange = () => guard(async () => {
    const f = fileIn.files[0]; if (!f) return;
    const blob = await avatarBlob(f), key = `${S.user.id}/avatar-${Date.now()}.jpg`;
    must(await sb.storage.from('avatars').upload(key, blob, { contentType: 'image/jpeg' }));
    if (mine.photo_path) await sb.storage.from('avatars').remove([mine.photo_path]);
    must(await sb.from('member_profiles').upsert({ member_id: S.user.id, photo_path: key }, { onConflict: 'member_id' }));
    await loadAvatars(); accountMenu(); guard(renderPeople); setPic(await avatarUrl(key));
  });
  const rm = document.getElementById('s-phx');
  if (rm) rm.onclick = () => guard(async () => {
    await sb.storage.from('avatars').remove([mine.photo_path]);
    must(await sb.from('member_profiles').update({ photo_path: null }).eq('member_id', S.user.id));
    await loadAvatars(); accountMenu(); guard(renderPeople); setPic(''); rm.remove();
  });
  document.getElementById('s-save').onclick = () => guard(async () => {
    const name = document.getElementById('s-name').value.trim();
    if (!name) return alert('Please tell us what to call you (a first name or nickname is fine).');
    must(await sb.rpc('set_my_name', { new_name: name }));
    const row = { member_id: S.user.id, vis: {} };
    for (const [k] of PFIELDS) { row[k] = document.getElementById('s-' + k).value.trim() || null; row.vis[k] = document.getElementById('v-' + k).value; }
    must(await sb.from('member_profiles').upsert(row, { onConflict: 'member_id' }));
    S.me.name = name; accountMenu(); guard(renderPeople); const sv = document.getElementById('s-save'); S.setDirty = false; sv.textContent = 'Saved ✅'; setTimeout(() => { sv.textContent = 'Save'; }, 2500);
  });
}

// ---------- Files like Google Drive: drives (Whole lab + each group), folders, breadcrumb, search, icons, grid/list ----------
const FICON = [[/\.pdf$/i, '📕'], [/\.(docx?|odt|rtf)$/i, '📘'], [/\.(xlsx?|csv|ods|sav)$/i, '📗'], [/\.(pptx?|key|odp)$/i, '📙'],
  [/\.(png|jpe?g|gif|webp|heic|svg)$/i, '🖼️'], [/\.(mp4|mov|avi|mkv|webm)$/i, '🎬'], [/\.(mp3|wav|m4a|ogg)$/i, '🎵'], [/\.(zip|rar|7z|gz)$/i, '🗜️']];
const ficon = (n) => (FICON.find(([r]) => r.test(n || '')) || [0, '📄'])[1];
const kb = (b) => b == null ? '' : b < 1e6 ? Math.max(1, Math.round(b / 1e3)) + ' KB' : (b / 1e6).toFixed(1) + ' MB';
function fileViewPref() { const p = S.prefs && S.prefs.fileView; if (p) return p; try { return localStorage.getItem('fileView') || 'grid'; } catch { return 'grid'; } }
async function loadPrefs() { try { const r = await sb.from('member_profiles').select('prefs').eq('member_id', S.user.id).maybeSingle(); S.prefs = (r.data && r.data.prefs) || {}; } catch { S.prefs = {}; } }
function savePref(k, v) { S.prefs = { ...(S.prefs || {}), [k]: v }; try { localStorage.setItem(k, v); } catch {}
  if (!preview()) sb.from('member_profiles').upsert({ member_id: S.user.id, prefs: S.prefs }, { onConflict: 'member_id' }).then(() => {}, () => {}); }
// Files (row 14): sort, breadcrumbs, details menu, multi-select, drag and drop, trash, thumbnails, recent/starred, filters.
const FTYPES = { doc: ['Documents', /\.(docx?|odt|rtf|txt|md)$/i], sheet: ['Spreadsheets', /\.(xlsx?|csv|ods|sav)$/i], slide: ['Slides', /\.(pptx?|key|odp)$/i], pdf: ['PDFs', /\.pdf$/i],
  img: ['Images', /\.(png|jpe?g|gif|webp|heic|svg)$/i], av: ['Audio and video', /\.(mp3|wav|m4a|aac|mp4|mov|webm|mkv)$/i] };
const FSORTS = [['name:asc', 'Name A–Z'], ['name:desc', 'Name Z–A'], ['date:desc', 'Newest first'], ['date:asc', 'Oldest first'], ['size:desc', 'Largest first'], ['size:asc', 'Smallest first'], ['type:asc', 'Type']];
const TRASH_DAYS = 30;
const isImg = (n) => FTYPES.img[1].test(n || '');
const fext = (n) => ((n || '').match(/\.([^.]+)$/) || [, ''])[1].toLowerCase();
const ago = (t) => { const d = Math.floor((Date.now() - new Date(t)) / 864e5); return d < 1 ? 'today' : d === 1 ? 'yesterday' : d + ' days ago'; };
const fileSortPref = () => (S.prefs && S.prefs.fileSort) || 'name:asc';
const cmpTxt = (a, b) => String(a || '').localeCompare(String(b || ''), undefined, { numeric: true, sensitivity: 'base' });
async function viewFiles() {
  const my = S.seq;
  const L = await lookups();
  const [folders, files, mine] = await Promise.all([sb.from('library_folders').select('*').order('name'),
    sb.from('library_files').select('*').order('title'), sb.from('group_members').select('group_id').eq('member_id', S.user.id)]).then(rs => rs.map(must));
  const myG = preview() ? S.viewAs.groups : mine.map(r => r.group_id);
  const drives = [{ gid: null, name: 'Lab' }, ...L.groups.filter(g => isAdmin() || myG.includes(g.id)).map(g => ({ gid: g.id, name: g.name }))];
  const hasTrash = folders.some(x => 'deleted_at' in x) || files.some(x => 'deleted_at' in x);   // false until the trash update is on the database
  let fo0 = folders.filter(f => seesGroup(f.group_id)), fi0 = files.filter(f => seesGroup(f.group_id));
  const subtree = (fid) => { const ids = [fid]; for (let i = 0; i < ids.length; i++) fo0.filter(f => f.parent_id === ids[i]).forEach(f => ids.push(f.id)); return ids; };
  const purgeFolder = async (fid) => {
    const ids = subtree(fid), fl = fi0.filter(f => ids.includes(f.folder_id));
    if (fl.length) { await sb.storage.from('library').remove(fl.map(f => f.file_path)); must(await sb.from('library_files').delete().in('id', fl.map(f => f.id))); }
    for (const id of [...ids].reverse()) must(await sb.from('library_folders').delete().eq('id', id));
    fo0 = fo0.filter(f => !ids.includes(f.id)); fi0 = fi0.filter(f => !ids.includes(f.folder_id));
  };
  const purgeFile = async (f) => { must(await sb.from('library_files').delete().eq('id', f.id)); await sb.storage.from('library').remove([f.file_path]); fi0 = fi0.filter(x => x.id !== f.id); };
  if (hasTrash && isAdmin() && !preview()) {   // an admin's visit empties what has sat in Trash over 30 days
    const old = (x) => x.deleted_at && Date.now() - new Date(x.deleted_at) > TRASH_DAYS * 864e5;
    try {
      for (const f of fo0.filter(old)) if (fo0.some(x => x.id === f.id)) await purgeFolder(f.id);
      for (const f of fi0.filter(old)) await purgeFile(f);
    } catch (e) { console.warn('trash purge', e); }
  }
  if (my !== S.seq) return;
  const byId = new Map(fo0.map(f => [f.id, f]));
  const dead = (fid) => { for (let f = byId.get(fid); f; f = byId.get(f.parent_id)) if (f.deleted_at) return true; return false; };
  const fo = fo0.filter(f => !dead(f.id)), fi = fi0.filter(f => !f.deleted_at && !dead(f.folder_id));
  const trashFo = fo0.filter(f => f.deleted_at && !dead(f.parent_id)), trashFi = fi0.filter(f => f.deleted_at && !dead(f.folder_id));
  S.fsel = new Set(); S.thumbs = S.thumbs || {};
  const canEdit = (gid) => isAdmin() || (gid && leadGroups().includes(gid));
  const anyEdit = isAdmin() || leadGroups().length > 0;
  const dname = (gid) => gid ? (L.gname[gid] || 'Group') : 'Lab';
  const pathOf = (fid) => { const out = []; let f = byId.get(fid); while (f) { out.unshift(f); f = byId.get(f.parent_id); } return out; };
  const nameOf = (kind, x) => kind === 'folder' ? x.name : x.title;
  const rowsOf = (keys) => keys.map(k => { const [kind, id] = k.split('|'); return { kind, id, x: (kind === 'folder' ? fo : fi).find(y => y.id === id) }; }).filter(s => s.x);
  const targetsFor = (gid, exclude) => [{ id: '', name: dname(gid) + ' (top)' }, ...fo.filter(f => (f.group_id || null) === gid && !exclude.includes(f.id) && !pathOf(f.id).some(p => exclude.includes(p.id)))
    .map(f => ({ id: f.id, name: [dname(gid), ...pathOf(f.id).map(p => p.name)].join(' › ') }))];
  const sortFo = (a) => { const d = fileSortPref() === 'name:desc' ? -1 : 1; return a.slice().sort((x, y) => d * cmpTxt(x.name, y.name)); };
  const sortFi = (a) => {
    const [k, dr] = fileSortPref().split(':'), d = dr === 'desc' ? -1 : 1;
    return a.slice().sort((x, y) => {
      const c = k === 'date' ? new Date(x.created_at) - new Date(y.created_at) : k === 'size' ? (x.file_size || 0) - (y.file_size || 0) : k === 'type' ? cmpTxt(fext(x.file_name), fext(y.file_name)) : cmpTxt(x.title, y.title);
      return (k === 'type' ? c : c * d) || cmpTxt(x.title, y.title);
    });
  };
  const kids = (gid, parent) => [sortFo(fo.filter(f => (f.group_id || null) === gid && (f.parent_id || null) === parent)), sortFi(fi.filter(f => (f.group_id || null) === gid && (f.folder_id || null) === parent))];

  // ----- actions that change data: they refetch with render() -----
  const moveItems = (list, to, gid) => guard(async () => {
    let n = 0, skipped = 0;
    for (const { kind, x } of list) {
      if ((x.group_id || null) !== gid) { skipped++; continue; }
      if (kind === 'folder') {
        if (x.id === to || (to && pathOf(to).some(p => p.id === x.id))) { skipped++; continue; }
        if ((x.parent_id || null) === (to || null)) continue;
        must(await sb.from('library_folders').update({ parent_id: to || null }).eq('id', x.id));
      } else {
        if ((x.folder_id || null) === (to || null)) continue;
        must(await sb.from('library_files').update({ folder_id: to || null }).eq('id', x.id));
      }
      n++;
    }
    document.getElementById('dlg').close();
    flash(`Moved ${n} item${n === 1 ? '' : 's'}${skipped ? `; ${skipped} could not go there (another drive, or into itself)` : ''}`, !n && !!skipped);
    render();
  });
  const trashItems = (list) => guard(async () => {
    if (!list.length) return;
    const nm = list.length === 1 ? `"${nameOf(list[0].kind, list[0].x)}"` : `${list.length} items`;
    if (!confirm(hasTrash ? `Move ${nm} to Trash? You can restore ${list.length === 1 ? 'it' : 'them'} for ${TRASH_DAYS} days.` : `Delete ${nm}? This cannot be undone.`)) return;
    for (const { kind, x } of list) {
      const t = kind === 'folder' ? 'library_folders' : 'library_files';
      if (hasTrash) must(await sb.from(t).update({ deleted_at: new Date().toISOString() }).eq('id', x.id));
      else if (kind === 'folder') { const r = await sb.from(t).delete().eq('id', x.id); if (r.error) throw new Error('Empty the folder first (move or delete what is inside).'); }
      else { must(await sb.from(t).delete().eq('id', x.id)); await sb.storage.from('library').remove([x.file_path]); }
    }
    document.getElementById('dlg').close(); flash(hasTrash ? 'Moved to Trash' : 'Deleted'); render();
  });
  const restoreItem = (key) => guard(async () => {
    const [kind, id] = key.split('|');
    must(await sb.from(kind === 'folder' ? 'library_folders' : 'library_files').update({ deleted_at: null }).eq('id', id)); flash('Restored'); render();
  });
  const purgeItem = (key) => guard(async () => {
    const [kind, id] = key.split('|'), x = (kind === 'folder' ? trashFo : trashFi).find(y => y.id === id); if (!x) return;
    if (!confirm(`Delete "${nameOf(kind, x)}" forever? This cannot be undone.`)) return;
    if (kind === 'folder') await purgeFolder(id); else await purgeFile(x);
    flash('Deleted for good'); render();
  });
  const uploadFiles = (list, gid, folder) => guard(async () => {
    if (!list.length) return;
    const big = list.find(f => f.size > MAX); if (big) throw new Error(`"${big.name}" is over 20 MB. Share a Drive link in an announcement instead.`);
    const bar = document.createElement('div'); bar.className = 'msg'; $app.prepend(bar);
    let ok = 0;
    try { for (const [i, f] of list.entries()) {
      bar.textContent = `Uploading ${i + 1} of ${list.length}: ${f.name}…`;
      const key = `${gid || 'lab'}/${Date.now()}-${i}${safeExt(f.name)}`;
      must(await sb.storage.from('library').upload(key, f, { contentType: f.type || 'application/octet-stream' }));
      must(await sb.from('library_files').insert({ title: f.name.replace(/\.[^.]+$/, ''), file_path: key, file_name: f.name, file_size: f.size, group_id: gid, folder_id: folder || null }));
      ok++;
    } } finally { bar.remove(); if (ok) flash(ok === list.length ? `Uploaded ${ok} ✅` : `Uploaded ${ok} of ${list.length}; the rest failed (see the message below)`, ok < list.length); render(); }
  });
  const editDlg = (kind, id) => {
    const x = (kind === 'folder' ? fo : fi).find(y => y.id === id); if (!x) return;
    const gid = x.group_id || null, targets = targetsFor(gid, kind === 'folder' ? [id] : []);
    dialog(`<h2>${kind === 'folder' ? '📁' : ficon(x.file_name)} ${esc(nameOf(kind, x))}</h2>
      <label>Name</label><input id="dv-name" value="${esc(nameOf(kind, x))}">
      <label>Move to</label><select id="dv-to">${targets.map(t => `<option value="${t.id}" ${(t.id || null) === (kind === 'folder' ? x.parent_id : x.folder_id) ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
      <p class="row" style="flex:0"><button class="primary" id="dv-save">Save</button><button id="dv-del">🗑 ${hasTrash ? 'Move to Trash' : 'Delete'}</button></p>`);
    document.getElementById('dv-save').onclick = () => guard(async () => {
      const name = document.getElementById('dv-name').value.trim(), to = document.getElementById('dv-to').value || null; if (!name) throw new Error('Give it a name.');
      if (kind === 'folder') must(await sb.from('library_folders').update({ name, parent_id: to }).eq('id', id));
      else must(await sb.from('library_files').update({ title: name, folder_id: to }).eq('id', id));
      document.getElementById('dlg').close(); render();
    });
    document.getElementById('dv-del').onclick = () => trashItems([{ kind, id, x }]);
  };

  // ----- the screen: paint() redraws from the data already loaded (no refetch), so sorting, selecting and searching are instant -----
  const paint = () => {
    if (my !== S.seq) return;
    const view = (matchMedia('(max-width:720px)').matches && ['cols', 'tree'].includes(fileViewPref())) ? 'list' : fileViewPref(), q = (S.fileSearch || '').trim().toLowerCase(), mode = q ? '' : (S.fileMode === 'trash' && !anyEdit ? '' : (S.fileMode || ''));
    const D = S.drive = S.drive || { gid: undefined, folder: null };
    const sel = S.fsel, stars = new Set((S.prefs && S.prefs.fstar) || []), ft = S.fType || '', fw = S.fOwn || '', filtering = !!(ft || fw);
    const keepFile = (f) => (!ft || FTYPES[ft][1].test(f.file_name)) && (!fw || f.uploaded_by === fw);
    const item = (kind, x, o = {}) => {
      const name = nameOf(kind, x), key = kind + '|' + x.id, picked = sel.has(key);
      const sub = kind === 'folder' ? 'Folder' : `${esc(L.name[x.uploaded_by] || '')} · ${fmt(x.created_at)}${x.file_size ? ' · ' + kb(x.file_size) : ''}`;
      const where = (q || mode) ? `<span class="dim small-note">${esc([dname(x.group_id), ...pathOf(kind === 'folder' ? x.parent_id : x.folder_id).map(f => f.name)].join(' › '))}</span>` : '';
      const th = kind === 'file' && view === 'grid' && S.thumbs[x.file_path];
      return `<div class="dv-item${picked ? ' picked' : ''}${o.cls ? ' ' + o.cls : ''}" ${o.style ? `style="${o.style}"` : ''} data-kind="${kind}" data-id="${x.id}" tabindex="0" ${canEdit(x.group_id) ? 'draggable="true"' : ''} title="${esc(kind === 'file' ? x.file_name : name)}">
        ${o.pre || ''}<span class="dv-ic"><input type="checkbox" class="dv-ck" data-ck="${key}" ${picked ? 'checked' : ''} aria-label="Select ${esc(name)}">${th ? `<img class="dv-th" src="${th}" alt="">` : kind === 'folder' ? '📁' : ficon(x.file_name)}</span><span class="dv-name">${stars.has(x.id) ? '⭐ ' : ''}${esc(name)}${where ? '<br>' + where : ''}</span>
        ${o.chev !== undefined ? `<span class="dv-chev">${o.chev}</span>` : ''}<span class="dv-sub dim">${sub}</span><button class="dv-more" data-more="${key}" aria-label="More">⋯</button></div>`;
    };
    let body = '', crumbs = '', shown = [];
    const listOf = (ff, fl) => { shown = [...ff.map(f => 'folder|' + f.id), ...fl.map(f => 'file|' + f.id)]; return ff.map(f => item('folder', f)).join('') + fl.map(f => item('file', f)).join(''); };
    if (q) {
      const ff = filtering ? [] : sortFo(fo.filter(f => f.name.toLowerCase().includes(q))), fl = sortFi(fi.filter(f => (f.title + ' ' + f.file_name + ' ' + (f.note || '')).toLowerCase().includes(q)).filter(keepFile));
      body = ff.length + fl.length ? listOf(ff, fl) : '<p class="dim">Nothing matches.</p>';
      crumbs = `<span>Search results for “${esc(S.fileSearch)}”</span>`;
    } else if (mode === 'recent') {
      const fl = fi.filter(keepFile).sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, 40);
      body = fl.length ? listOf([], fl) : '<p class="dim">Nothing here yet.</p>'; crumbs = '<b>Recent files</b> <span class="dim">(the 40 newest)</span>';
    } else if (mode === 'starred') {
      const ff = filtering ? [] : sortFo(fo.filter(f => stars.has(f.id))), fl = sortFi(fi.filter(f => stars.has(f.id)).filter(keepFile));
      body = ff.length + fl.length ? listOf(ff, fl) : '<p class="dim">Nothing starred yet. Open ⋯ on a file or folder and choose Star.</p>'; crumbs = '<b>Starred</b>';
    } else if (mode === 'trash') {
      const rows = [...trashFo.map(f => ['folder', f]), ...trashFi.map(f => ['file', f])].filter(([, x]) => canEdit(x.group_id)).sort((a, b) => new Date(b[1].deleted_at) - new Date(a[1].deleted_at));
      body = rows.length ? rows.map(([k, x]) => `<div class="dv-item" data-trash="${k}|${x.id}"><span class="dv-ic">${k === 'folder' ? '📁' : ficon(x.file_name)}</span><span class="dv-name">${esc(nameOf(k, x))}<br><span class="dim small-note">${esc(dname(x.group_id))} · deleted ${ago(x.deleted_at)}${x.deleted_by ? ' by ' + esc(L.name[x.deleted_by] || '') : ''} · gone for good in ${Math.max(0, TRASH_DAYS - Math.floor((Date.now() - new Date(x.deleted_at)) / 864e5))} days</span></span>
        <span class="dv-sub dim"><button class="small" data-restore="${k}|${x.id}">↩ Restore</button>${isAdmin() ? `<button class="small danger" data-purge="${k}|${x.id}">Delete forever</button>` : ''}</span></div>`).join('') : '<p class="dim">Trash is empty.</p>';
      crumbs = `<b>Trash</b> <span class="dim">(items are deleted for good after ${TRASH_DAYS} days)</span>`;
    } else if (D.gid === undefined) {
      body = drives.map(d => `<div class="dv-item drive" data-drive="${d.gid || ''}" tabindex="0"><span class="dv-ic">🗂️</span><span class="dv-name">${esc(d.name)}</span>
        <span class="dv-sub dim">${fi.filter(f => (f.group_id || null) === d.gid).length + fo.filter(f => (f.group_id || null) === d.gid).length} items</span></div>`).join('');
      crumbs = '<b>Files</b>';
    } else {
      const [ff, fl] = kids(D.gid, D.folder);
      body = ff.length + fl.length ? listOf(ff, fl) : `<p class="dim">This folder is empty.${canEdit(D.gid) ? ' Use ＋ New, or drop files here, to add some.' : ''}</p>`;
      crumbs = `<a href="#" data-crumb="root">Files</a> › ${D.folder ? `<a href="#" data-crumb="top">${esc(dname(D.gid))}</a>` : `<b>${esc(dname(D.gid))}</b>`}` +
        pathOf(D.folder).map((f, i, a) => ' › ' + (i === a.length - 1 ? `<b>${esc(f.name)}</b>` : `<a href="#" data-crumb="${f.id}">${esc(f.name)}</a>`)).join('');
    }
    const plain = !q && !mode;
    if (view === 'cols' && plain) {   // Finder-style column view: every folder you open adds a column to the right
      const chain = D.gid === undefined ? [] : [null, ...pathOf(D.folder).map(f => f.id)], open = new Set(chain);
      const colItem = (kind, x) => item(kind, x, { cls: 'col-item' + ((kind === 'folder' ? open.has(x.id) : S.colFile === x.id) ? ' sel' : ''), chev: kind === 'folder' ? '›' : '' });
      const cols = [`<div class="col">${drives.map(d => `<div class="dv-item drive col-item ${D.gid !== undefined && (d.gid || null) === D.gid ? 'sel' : ''}" data-drive="${d.gid || ''}" tabindex="0"><span class="dv-ic">🗂️</span><span class="dv-name">${esc(d.name)}</span><span class="dv-chev">›</span></div>`).join('')}</div>`];
      let last = [];
      chain.forEach((parent) => {
        const [ff, fl] = kids(D.gid, parent);
        last = fl; cols.push(`<div class="col">${ff.length + fl.length ? ff.map(f => colItem('folder', f)).join('') + fl.map(f => colItem('file', f)).join('') : '<p class="dim small-note" style="padding:10px">Empty.</p>'}</div>`);
      });
      const pf = last.find(f => f.id === S.colFile);
      if (pf) cols.push(`<div class="col col-prev"><div class="prev-ic">${ficon(pf.file_name)}</div><b>${esc(pf.title)}</b><p class="dim small-note">${esc(pf.file_name)}<br>${esc(L.name[pf.uploaded_by] || '')} · ${fmt(pf.created_at)}${pf.file_size ? ' · ' + kb(pf.file_size) : ''}</p><button class="primary" data-dl="${pf.id}">Open / download</button></div>`);
      body = cols.join('');
    }
    if (view === 'tree' && plain) {
      const open = S.treeOpen = S.treeOpen || new Set();
      const rows = (gid, parent, depth) => {
        const [ff, fl] = kids(gid, parent);
        if (!ff.length && !fl.length) return depth ? `<div class="tr-empty dim" style="padding-left:${depth * 20 + 40}px">Empty</div>` : '<p class="dim" style="padding:10px">This folder is empty.</p>';
        return ff.map(f => item('folder', f, { cls: 'tr-row', style: `--d:${depth}`, pre: `<button class="tr-tog" data-tog="${f.id}" aria-label="${open.has(f.id) ? 'Close' : 'Open'} ${esc(f.name)}">${open.has(f.id) ? '▾' : '▸'}</button>` })
          + (open.has(f.id) ? rows(gid, f.id, depth + 1) : '')).join('')
          + fl.map(f => item('file', f, { cls: 'tr-row', style: `--d:${depth}`, pre: '<span class="tr-tog"></span>' })).join('');
      };
      body = D.gid === undefined
        ? drives.map(d => { const k = 'd:' + (d.gid || 'lab'); return `<div class="dv-item tr-row drive" style="--d:0" data-tdrive="${k}" tabindex="0"><button class="tr-tog" data-tog="${k}" aria-label="Open ${esc(d.name)}">${open.has(k) ? '▾' : '▸'}</button><span class="dv-ic">🗂️</span><span class="dv-name">${esc(d.name)}</span><span class="dv-sub dim"></span></div>` + (open.has(k) ? rows(d.gid, null, 1) : ''); }).join('')
        : rows(D.gid, D.folder, 0);
    }
    const inDrive = plain && D.gid !== undefined;
    const sr = rowsOf([...sel]), allEd = sr.length && sr.every(s => canEdit(s.x.group_id)), oneDrive = new Set(sr.map(s => s.x.group_id || null)).size === 1;
    const selbar = sr.length ? `<div class="dv-sel"><b>${sr.length} selected</b><button class="small" data-sel="all">Select all</button>
      ${sr.some(s => s.kind === 'file') ? '<button class="small" data-sel="dl">⬇ Download</button>' : ''}${allEd && oneDrive ? '<button class="small" data-sel="move">📂 Move</button>' : ''}
      <button class="small" data-sel="star">⭐ ${sr.every(s => stars.has(s.x.id)) ? 'Unstar' : 'Star'}</button>${allEd ? `<button class="small danger" data-sel="trash">🗑 ${hasTrash ? 'Trash' : 'Delete'}</button>` : ''}<button class="small" data-sel="none">Clear</button></div>` : '';
    const owners = [...new Set(fi.map(f => f.uploaded_by).filter(Boolean))].sort((a, b) => cmpTxt(L.name[a], L.name[b]));
    const filters = (q || mode === 'recent' || mode === 'starred') ? `<select id="dv-ft" aria-label="File type"><option value="">Any type</option>${Object.entries(FTYPES).map(([k, [n]]) => `<option value="${k}" ${ft === k ? 'selected' : ''}>${n}</option>`).join('')}</select>
      <select id="dv-fw" aria-label="Added by"><option value="">Anyone</option>${owners.map(o => `<option value="${o}" ${fw === o ? 'selected' : ''}>${esc(L.name[o] || '')}</option>`).join('')}</select>` : '';
    const nTrash = trashFo.filter(f => canEdit(f.group_id)).length + trashFi.filter(f => canEdit(f.group_id)).length;
    const chip = (m, label) => `<button data-mode="${m}" class="${(mode === m && !q) ? 'on' : ''}">${label}</button>`;
    const hadFocus = document.activeElement && document.activeElement.id === 'dv-q', caret = hadFocus ? document.activeElement.selectionStart : 0;
    $view().innerHTML = `<div class="dv-bar"><input id="dv-q" type="search" placeholder="Search files and folders" value="${esc(S.fileSearch || '')}">
        <select id="dv-sort" aria-label="Sort by">${FSORTS.map(([v, n]) => `<option value="${v}" ${fileSortPref() === v ? 'selected' : ''}>${n}</option>`).join('')}</select>
        <div class="seg dv-seg"><button data-fv="grid" class="${view === 'grid' ? 'on' : ''}" aria-label="Grid">▦</button><button data-fv="list" class="${view === 'list' ? 'on' : ''}" aria-label="List">☰</button><button data-fv="tree" class="${view === 'tree' ? 'on' : ''}" aria-label="List with folders that open in place" title="List with folders that open in place">▸≡</button><button data-fv="cols" class="${view === 'cols' ? 'on' : ''}" aria-label="Columns" title="Columns">▥</button></div>
        ${inDrive && canEdit(D.gid) ? '<button class="primary" id="dv-new">＋ New</button>' : ''}</div>
      <div class="dv-chips">${chip('', 'All files')}${chip('recent', 'Recent')}${chip('starred', 'Starred')}${hasTrash && anyEdit ? chip('trash', 'Trash' + (nTrash ? ` (${nTrash})` : '')) : ''}${filters}</div>
      <div class="dv-crumbs">${crumbs}</div>${selbar}<div class="dv ${mode === 'trash' ? 'list trash' : view}${sel.size ? ' selecting' : ''}">${body}</div><input type="file" id="dv-up" multiple hidden>`;
    const root = $view();
    const qi = document.getElementById('dv-q'); let qt;
    if (hadFocus) { qi.focus(); qi.setSelectionRange(caret, caret); }
    qi.oninput = () => { clearTimeout(qt); qt = setTimeout(() => { S.fileSearch = qi.value; S.fsel = new Set(); paint(); }, 250); };
    const go = (gid, folder) => { S.drive = { gid, folder }; S.fileSearch = ''; S.fileMode = ''; S.colFile = null; S.fsel = new Set(); paint(); };
    document.getElementById('dv-sort').onchange = (e) => { savePref('fileSort', e.target.value); paint(); };
    const f1 = document.getElementById('dv-ft'), f2 = document.getElementById('dv-fw');
    if (f1) f1.onchange = () => { S.fType = f1.value; paint(); }; if (f2) f2.onchange = () => { S.fOwn = f2.value; paint(); };
    root.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => { S.fileMode = b.dataset.mode; S.fileSearch = ''; S.fsel = new Set(); S.fType = ''; S.fOwn = ''; paint(); });
    root.querySelectorAll('[data-fv]').forEach(b => b.onclick = () => { savePref('fileView', b.dataset.fv); paint(); });
    root.querySelectorAll('[data-crumb]').forEach(a => a.onclick = (e) => { e.preventDefault(); const c = a.dataset.crumb; c === 'root' ? go(undefined, null) : go(D.gid, c === 'top' ? null : c); });
    root.querySelectorAll('[data-drive]').forEach(el => el.onclick = () => go(el.dataset.drive || null, null));
    root.querySelectorAll('.dv-ck').forEach(c => { c.onclick = (e) => e.stopPropagation(); c.onchange = () => { c.checked ? sel.add(c.dataset.ck) : sel.delete(c.dataset.ck); paint(); }; });
    root.querySelectorAll('.dv-item[data-kind]').forEach(el => {
      el.onclick = (e) => {
        if (e.target.closest('[data-more]') || e.target.closest('.dv-ck')) return;
        if (sel.size) { const k = el.dataset.kind + '|' + el.dataset.id; sel.has(k) ? sel.delete(k) : sel.add(k); paint(); return; }   // while something is ticked, a click ticks more
        if (el.dataset.kind === 'folder' && view === 'tree' && plain) { const t = S.treeOpen; t.has(el.dataset.id) ? t.delete(el.dataset.id) : t.add(el.dataset.id); paint(); }
        else if (el.dataset.kind === 'folder') { const f = fo.find(x => x.id === el.dataset.id); go(f.group_id || null, f.id); }
        else if (view === 'cols' && plain) { S.colFile = el.dataset.id; paint(); }
        else { const f = fi.find(x => x.id === el.dataset.id); guard(() => download('library', f.file_path, f.file_name)); }
      };
      el.onkeydown = (e) => { if (e.key === 'Enter' && e.target === el) el.click(); };
    });
    root.querySelectorAll('[data-tog]').forEach(b => b.onclick = (e) => { e.stopPropagation(); const t = S.treeOpen, k = b.dataset.tog; t.has(k) ? t.delete(k) : t.add(k); paint(); });
    root.querySelectorAll('[data-tdrive]').forEach(el => el.onclick = () => { const t = S.treeOpen, k = el.dataset.tdrive; t.has(k) ? t.delete(k) : t.add(k); paint(); });
    root.querySelectorAll('[data-dl]').forEach(b => b.onclick = () => { const f = fi.find(x => x.id === b.dataset.dl); guard(() => download('library', f.file_path, f.file_name)); });
    root.querySelectorAll('[data-restore]').forEach(b => b.onclick = () => restoreItem(b.dataset.restore));
    root.querySelectorAll('[data-purge]').forEach(b => b.onclick = () => purgeItem(b.dataset.purge));
    const dvEl = root.querySelector('.dv.cols'); if (dvEl) dvEl.scrollLeft = dvEl.scrollWidth;

    const toggleStar = (ids, on) => { const s = new Set((S.prefs && S.prefs.fstar) || []); ids.forEach(i => on ? s.add(i) : s.delete(i)); savePref('fstar', [...s]); paint(); };
    // ⋯ opens the details of one file or folder: where it is, who added it, a preview for pictures, and what you can do with it
    const details = (key) => {
      const [kind, id] = key.split('|'), x = (kind === 'folder' ? fo : fi).find(y => y.id === id); if (!x) return;
      const ed = canEdit(x.group_id), starred = stars.has(id), nm = nameOf(kind, x);
      const where = [dname(x.group_id), ...pathOf(kind === 'folder' ? x.parent_id : x.folder_id).map(f => f.name)].join(' › ');
      dialog(`<h2>${kind === 'folder' ? '📁' : ficon(x.file_name)} ${esc(nm)}</h2>${kind === 'file' && isImg(x.file_name) ? '<div class="dv-pv" id="dv-pv"></div>' : ''}
        <dl class="dv-dl"><dt>Where</dt><dd>${esc(where)}</dd>${kind === 'file' ? `<dt>File</dt><dd>${esc(x.file_name)}${x.file_size ? ' · ' + kb(x.file_size) : ''}</dd>` : ''}
          <dt>Added</dt><dd>${fmt(x.created_at)}${(x.uploaded_by || x.created_by) ? ' by ' + esc(L.name[x.uploaded_by || x.created_by] || '') : ''}</dd></dl>
        <p class="row" style="flex:0 0 auto;flex-wrap:wrap"><button class="primary" id="dd-open">${kind === 'folder' ? 'Open folder' : 'Open / download'}</button><button id="dd-star">${starred ? 'Unstar' : '⭐ Star'}</button>
          ${ed ? '<button id="dd-edit">✏️ Rename / move</button>' : ''}${ed ? `<button id="dd-del" class="danger">🗑 ${hasTrash ? 'Move to Trash' : 'Delete'}</button>` : ''}</p>`);
      document.getElementById('dd-open').onclick = () => { document.getElementById('dlg').close(); if (kind === 'folder') { S.drive = { gid: x.group_id || null, folder: x.id }; S.fileSearch = ''; S.fileMode = ''; S.fsel = new Set(); paint(); } else guard(() => download('library', x.file_path, x.file_name)); };
      document.getElementById('dd-star').onclick = () => { document.getElementById('dlg').close(); toggleStar([id], !starred); };
      if (ed) { document.getElementById('dd-edit').onclick = () => editDlg(kind, id); document.getElementById('dd-del').onclick = () => trashItems([{ kind, id, x }]); }
      if (kind === 'file' && isImg(x.file_name)) sb.storage.from('library').createSignedUrl(x.file_path, 3600).then(r => { const pv = document.getElementById('dv-pv'); if (pv && r.data && r.data.signedUrl) pv.innerHTML = `<img src="${r.data.signedUrl}" alt="">`; }, () => {});
    };
    root.querySelectorAll('[data-more]').forEach(b => b.onclick = (e) => { e.stopPropagation(); details(b.dataset.more); });

    // ----- ticked items: download, move, star, trash -----
    root.querySelectorAll('[data-sel]').forEach(b => b.onclick = () => {
      const a = b.dataset.sel;
      if (a === 'none') { S.fsel = new Set(); paint(); }
      else if (a === 'all') { shown.forEach(k => sel.add(k)); paint(); }
      else if (a === 'star') toggleStar(sr.map(s => s.x.id), !sr.every(s => stars.has(s.x.id)));
      else if (a === 'trash') trashItems(sr);
      else if (a === 'dl') guard(async () => { const fl = sr.filter(s => s.kind === 'file'); for (const [i, s] of fl.entries()) { await download('library', s.x.file_path, s.x.file_name); if (i < fl.length - 1) await new Promise(r => setTimeout(r, 400)); }
        if (sr.some(s => s.kind === 'folder')) flash('Folders are skipped: download their files one by one.'); });
      else if (a === 'move') {
        const gid = sr[0].x.group_id || null, targets = targetsFor(gid, sr.filter(s => s.kind === 'folder').map(s => s.x.id));
        dialog(`<h2>📂 Move ${sr.length} item${sr.length === 1 ? '' : 's'}</h2><label>Move to</label><select id="mv-to">${targets.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select><p><button class="primary" id="mv-go">Move</button></p>`);
        document.getElementById('mv-go').onclick = () => moveItems(sr, document.getElementById('mv-to').value || null, gid);
      }
    });

    // ----- drag and drop: files and folders onto a folder (or a path link above) to move them; files from the desktop onto the list to upload -----
    const hasOS = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    root.querySelectorAll('.dv-item[draggable]').forEach(el => {
      el.ondragstart = (e) => { const k = el.dataset.kind + '|' + el.dataset.id; S.fdrag = sel.has(k) ? [...sel] : [k]; e.dataTransfer.setData('text/plain', 'lab-files'); e.dataTransfer.effectAllowed = 'move'; };
      el.ondragend = () => { S.fdrag = null; root.querySelectorAll('.drop').forEach(n => n.classList.remove('drop')); };
    });
    const dropOn = (e, to, gid) => {
      e.preventDefault(); e.stopPropagation(); root.querySelectorAll('.drop').forEach(n => n.classList.remove('drop'));
      if (S.fdrag) { const list = rowsOf(S.fdrag).filter(s => canEdit(s.x.group_id)); S.fdrag = null; if (list.length) moveItems(list, to, gid); }
      else if (hasOS(e) && e.dataTransfer.files.length) { if (!canEdit(gid)) { flash('You cannot add files to this drive.', true); return; } uploadFiles([...e.dataTransfer.files], gid, to); }
    };
    const over = (e, el) => { if (S.fdrag || hasOS(e)) { e.preventDefault(); el.classList.add('drop'); } };
    root.querySelectorAll('.dv-item[data-kind="folder"]').forEach(el => { el.ondragover = (e) => over(e, el); el.ondragleave = () => el.classList.remove('drop');
      el.ondrop = (e) => { const f = fo.find(x => x.id === el.dataset.id); dropOn(e, f.id, f.group_id || null); }; });
    root.querySelectorAll('[data-crumb]').forEach(el => { if (el.dataset.crumb === 'root') return; el.ondragover = (e) => over(e, el); el.ondragleave = () => el.classList.remove('drop');
      el.ondrop = (e) => dropOn(e, el.dataset.crumb === 'top' ? null : el.dataset.crumb, D.gid); });
    const area = root.querySelector('.dv');
    if (inDrive) { area.ondragover = (e) => over(e, area); area.ondragleave = (e) => { if (e.target === area) area.classList.remove('drop'); }; area.ondrop = (e) => dropOn(e, D.folder, D.gid); }

    // ----- new folder / upload buttons -----
    const nb = document.getElementById('dv-new'), up = document.getElementById('dv-up');
    if (nb) nb.onclick = () => {
      dialog(`<div class="choose"><button id="dv-mk"><span class="big">📁</span><span><b>New folder</b><small>Inside ${esc(D.folder ? pathOf(D.folder).at(-1).name : dname(D.gid))}</small></span></button>
        <button id="dv-pick"><span class="big">⬆️</span><span><b>Upload files</b><small>Up to 20 MB each, or drop them on the list</small></span></button></div>`);
      document.getElementById('dv-mk').onclick = () => {
        dialog(`<h2>📁 New folder</h2><input id="dv-fname" maxlength="120" value="Untitled folder"><p><button class="primary" id="dv-fmake">Create</button></p>`);
        const i = document.getElementById('dv-fname'); i.focus(); i.select();
        const make = () => guard(async () => { const name = i.value.trim(); if (!name) return;
          must(await sb.from('library_folders').insert({ name, group_id: D.gid, parent_id: D.folder })); document.getElementById('dlg').close(); render(); });
        document.getElementById('dv-fmake').onclick = make; i.onkeydown = (e) => { if (e.key === 'Enter') make(); };
      };
      document.getElementById('dv-pick').onclick = () => { document.getElementById('dlg').close(); up.click(); };
    };
    if (up) up.onchange = () => uploadFiles([...up.files], D.gid, D.folder);

    // ----- thumbnails for pictures (grid view): signed links fetched once per file, then the grid redraws -----
    if (view === 'grid') {
      const need = [...new Set(shown.map(k => k.split('|')).filter(([kd]) => kd === 'file').map(([, id]) => fi.find(f => f.id === id)).filter(f => f && isImg(f.file_name) && S.thumbs[f.file_path] === undefined).map(f => f.file_path))].slice(0, 60);
      if (need.length) { need.forEach(p => S.thumbs[p] = '');
        sb.storage.from('library').createSignedUrls(need, 3000).then(r => { let got = 0; ((r && r.data) || []).forEach(o => { if (o.signedUrl) { S.thumbs[o.path] = o.signedUrl; got++; } }); if (got) paint(); }, () => {}); }
    }
  };
  paint();
}
// ---------- Chat (Discord-style, slice 1: sidebar with categories, unread + mentions, grouping, replies, reactions, edit/delete) ----------
const EMOJI = ['👍', '❤️', '🫀', '😂', '🎉', '😮', '🙏', '✅', '👀'];
const GROUP_MIN = 7 * 60e3;   // Discord groups a person's messages sent within 7 minutes
const hhmm = (t) => new Date(t).toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' });
const dayLabel = (t) => new Date(t).toLocaleDateString('en-GB', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'long', year: 'numeric' });
const initials = (n) => (n || '?').split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
const hue = (id) => [...(id || '')].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7) % 360;

async function viewChat() {
  const my = S.seq;
  const L = await lookups();
  let [chans, un, mineIds] = await Promise.all([sb.from('channels').select('*').order('name'), sb.rpc('channel_unread'),
    sb.from('messages').select('id').eq('author_id', S.user.id).order('created_at', { ascending: false }).limit(500)]).then(rs => rs.map(must));
  if (my !== S.seq) return;
  chans = chans.filter(c => seesGroup(c.group_id));
  const picks = isAdmin() ? must(await sb.from('channel_members').select('*')) : [];
  const C = S.chat = { L, chans, picks, msgs: [], rx: [], unread: Object.fromEntries(un.map(r => [r.channel_id, { n: +r.unread, m: +r.mentions }])),
    mine: new Set(mineIds.map(r => r.id)), replyTo: null, editing: null, collapsed: S.chat?.collapsed || {}, lastRead: null, imgs: {}, more: false, typing: {}, files: {}, links: {} };
  C.files = Object.fromEntries(must(await sb.from('library_files').select('id,title,group_id,folder_id')).map(f => [f.id, f]));
  C.links = Object.fromEntries(Object.values(C.files).map(f => [f.title, f.id]));
  C.emo = Object.fromEntries(((await sb.from('custom_emoji').select('name,path,created_by')).data || []).map(e => [e.name, e]));   // an app update before the database update just shows no custom emoji   // lab custom emoji, used as :name:
  C.emoUrl = {}; C.polls = {};
  C.mutes = Object.fromEntries(((await sb.from('channel_mutes').select('channel_id,muted_until')).data || []).map(r => [r.channel_id, r.muted_until]));   // an app update before the database update just shows no mutes
  C.myGroups = preview() ? S.viewAs.groups : must(await sb.from('group_members').select('group_id').eq('member_id', S.user.id)).map(r => r.group_id);
  const fbGroup = C.fb = L.groups.find(g => g.name === 'Beta testing' && seesGroup(g.id)) || null;   // bugs and suggestions list lives in the Beta testing group
  if (!(S.chan === 'fb' && fbGroup) && (!S.chan || !chans.some(c => c.id === S.chan))) S.chan = chans[0]?.id || null;
  // phones show either the channel list or one channel (Discord mobile); the list alone opens nothing and marks nothing read
  C.listOnly = matchMedia('(max-width:720px)').matches && S.chatPane !== 'chat';
  if (S.chan === 'fb' && fbGroup) {
    $view().innerHTML = `<div class="discord ${S.chatPane === 'chat' ? 'show-chat' : ''}"><aside class="side" id="side"></aside><section class="pane" id="fbpane"></section></div>`;
    renderSide(); return viewFeedback(fbGroup, my);
  }
  $view().innerHTML = `<div class="discord ${S.chatPane === 'chat' ? 'show-chat' : ''}">
    <aside class="side" id="side"></aside>
    <section class="pane">${S.chan ? `<div class="pane-head"><button class="back" id="back" aria-label="Channels">‹</button>
        <b># ${esc(chans.find(c => c.id === S.chan).name)}</b>${chans.find(c => c.id === S.chan).description ? `<span class="chan-desc">${esc(chans.find(c => c.id === S.chan).description)}</span>` : ''}<span class="dim">${(() => { const n = picks.filter(x => x.channel_id === S.chan).length; return n ? `<span class="chip">${n} picked ${n > 1 ? 'people' : 'person'}</span>` : scopeChip(chans.find(c => c.id === S.chan).group_id, L); })()}Messages here aren't private. Use another app for private chats.</span><button class="small" id="pins" title="Pinned messages" style="margin-left:auto">📌 Pinned</button><button class="small" id="mute" title="Notifications for this chat">${chatMutedNow(S.chan) ? '🔕 Muted' : '🔔'}</button>${isAdmin() ? '<button class="small" id="ch-edit" title="Edit channel">⚙</button>' : (!preview() && S.leadOf.includes(chans.find(c => c.id === S.chan).group_id) ? '<button class="small" id="ch-desc" title="Edit the description">✏️ Description</button>' : '')}</div>
      <div class="msgs2" id="msgs"></div>
      <div class="composer"><div id="mention-pop" class="mention-pop" hidden></div><div id="reply-bar"></div>
        <div id="plus-menu" class="plus-menu" hidden><button type="button" data-plus="file">📎 Attach a file</button><button type="button" data-plus="poll">📊 Create a poll</button></div>
        <div class="comp-row"><button class="attach" id="m-plus" type="button" title="Attach a file, create a poll">＋</button><input type="file" id="m-file" hidden>
          <button class="attach" id="m-link" title="Link a file from Files" type="button">🔗</button><button class="attach" id="m-emoji" title="Emoji" type="button">😊</button>
          <textarea id="m-body" rows="1" placeholder="Message #${esc(chans.find(c => c.id === S.chan).name)}"></textarea>
          <button class="primary" id="m-send">Send</button></div><div id="m-filename" class="dim"></div><div id="typing" class="dim small-note"></div><div id="emoji-pop" class="emoji-pop" hidden></div></div>`
      : '<div class="pane-head"><span class="dim">No channels yet.</span></div>'}</section></div>`;
  renderSide();
  S.rt = sb.channel('chat-live', { config: { private: true } })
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
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'polls' }, (p) => {   // a vote or a close: refetch the bars
      const e = Object.values(C.polls).find(x => x.poll.id === p.new.id); if (e) refreshPoll(p.new.message_id).then(() => renderMsgs()).catch(() => {}); })
    .subscribe();
  if (!S.chan || C.listOnly) return;
  document.getElementById('back').onclick = () => { S.chatPane = 'list'; render(); };
  const cdsc = document.getElementById('ch-desc'); if (cdsc) cdsc.onclick = () => { const ch = chans.find(c => c.id === S.chan);
    dialog(`<h2>Description of # ${esc(ch.name)}</h2><label>What is this channel for?</label><textarea id="cd-text" maxlength="300" rows="3">${esc(ch.description || '')}</textarea><p><button class="primary" id="cd-save">Save</button></p>`);
    document.getElementById('cd-save').onclick = () => guard(async () => { must(await sb.rpc('set_channel_description', { p_channel: ch.id, p_desc: document.getElementById('cd-text').value })); document.getElementById('dlg').close(); render(); }); };
  const ce = document.getElementById('ch-edit'); if (ce) ce.onclick = () => guard(() => channelForm(chans.find(c => c.id === S.chan)));
  const mine = must(await sb.from('channel_reads').select('last_read_at').eq('channel_id', S.chan));
  C.lastRead = mine[0]?.last_read_at || null;
  C.msgs = must(await sb.from('messages').select('*').eq('channel_id', S.chan).order('created_at', { ascending: false }).limit(100)).reverse();
  C.rx = C.msgs.length ? must(await sb.from('message_reactions').select('*').in('message_id', C.msgs.map(m => m.id))) : [];
  C.more = C.msgs.length >= 100;
  await loadPolls(C.msgs).catch(() => {});
  await loadEmojiUrls().catch(() => {});
  renderMsgs(true);
  markRead();
  bindChat();
  flashPending();
}

function renderSide() {
  const C = S.chat, ORDER = ['Lab', 'Courses', 'Projects'];
  const cats = [...new Set(C.chans.map(c => c.category || 'Lab'))].sort((a, b) => ((ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99)) || a.localeCompare(b));
  const html = cats.map((label) => {
    const list = C.chans.filter(c => (c.category || 'Lab') === label); if (!list.length) return '';
    const key = label, shut = C.collapsed[key];
    return `<div class="cat"><button class="cat-head" data-cat="${key}">${shut ? '›' : '⌄'} ${esc(label)}</button>
      ${list.filter(c => !shut || c.id === S.chan || C.unread[c.id]?.m).map(c => {
        const u = C.unread[c.id] || { n: 0, m: 0 }, on = c.id === S.chan && !C.listOnly;
        return `<button class="ch ${on ? 'on' : ''} ${!on && u.n ? 'unread' : ''} ${chatMutedNow(c.id) ? 'muted' : ''}" data-chan="${c.id}"><span class="hash">#</span>${esc(c.name)}${chatMutedNow(c.id) ? ' 🔕' : ''}${!on && u.m ? `<span class="badge">${u.m}</span>` : ''}</button>`;
      }).join('')}</div>`;
  }).join('');
  const side = document.getElementById('side');
  const fbBtn = C.fb ? `<div class="cat"><button class="cat-head" disabled>${esc(C.fb.name)}</button><button class="ch ${S.chan === 'fb' && !C.listOnly ? 'on' : ''}" data-chan="fb">☑️ Bugs and suggestions</button></div>` : '';
  side.innerHTML = '<button class="ch" id="c-search" type="button">🔍 Search messages</button>' + (html || '<p class="dim" style="padding:8px">No channels yet.</p>') + fbBtn + (isAdmin() ? '<button class="ch add-ch" id="c-new">＋ New channel</button>' : '');
  document.getElementById('c-search').onclick = () => searchMessages();
  side.querySelectorAll('[data-chan]').forEach(b => b.onclick = () => { S.chan = b.dataset.chan; S.chatPane = 'chat'; render(); });
  side.querySelectorAll('[data-cat]').forEach(b => b.onclick = () => { C.collapsed[b.dataset.cat] = !C.collapsed[b.dataset.cat]; renderSide(); });
  if (isAdmin()) document.getElementById('c-new').onclick = () => channelForm(null);
}
// New or edit channel (admin). "Who's in it": everyone, one group, or hand-picked people (Gap, 2 Dec 2026), changeable later.
async function channelForm(ch) {
  const C = S.chat;
  const secs = [...new Set(['Lab', 'Courses', 'Projects', ...C.chans.map(c => c.category || 'Lab')])];
  const people = must(await sb.from('members').select('id,name,status').in('status', ['active', 'invited']).order('name'));
  const picked = new Set(ch ? C.picks.filter(x => x.channel_id === ch.id).map(x => x.member_id) : []);
  const who = picked.size ? 'pick' : (ch?.group_id || '');
  dialog(`<h2>${ch ? 'Edit channel' : 'New channel'}</h2><label>Name</label><input id="c-name" maxlength="40" placeholder="e.g. RA" value="${esc(ch?.name || '')}">
    <label>What is this channel for? (shown at the top of the channel)</label><textarea id="c-desc" maxlength="300" rows="2" placeholder="e.g. Day-to-day questions for research assistants">${esc(ch?.description || '')}</textarea>
    <label>Section in the sidebar</label><input id="c-cat" list="c-cats" maxlength="40" value="${esc(ch?.category || 'Lab')}"><datalist id="c-cats">${secs.map(x => `<option value="${esc(x)}">`).join('')}</datalist>
    <label>Who's in it (only they see it; admins see every channel)</label><select id="c-to"><option value="">Everyone in the lab</option>
      ${C.L.groups.map(g => `<option value="${g.id}" ${who === g.id ? 'selected' : ''}>Group: ${esc(g.name)}</option>`).join('')}
      <option value="pick" ${who === 'pick' ? 'selected' : ''}>Pick people…</option></select>
    <div id="c-people" ${who === 'pick' ? '' : 'hidden'} class="pick-list">${people.filter(m => m.id !== S.user.id).map(m => `<label style="color:inherit"><input type="checkbox" class="c-p" value="${m.id}" style="width:auto" ${picked.has(m.id) ? 'checked' : ''}> ${esc(m.name)}${m.status === 'invited' ? ' <span class="dim">(invited)</span>' : ''}</label>`).join('')}</div>
    <p><button class="primary" id="c-add">${ch ? 'Save' : 'Create'}</button></p>`);
  const to = document.getElementById('c-to');
  to.onchange = () => { document.getElementById('c-people').hidden = to.value !== 'pick'; };
  document.getElementById('c-add').onclick = () => guard(async () => {
    const name = document.getElementById('c-name').value.trim(); if (!name) throw new Error('Name the channel.');
    const pick = to.value === 'pick', ids = pick ? [...document.querySelectorAll('.c-p:checked')].map(x => x.value) : [];
    if (pick && !ids.length) throw new Error('Pick at least one person.');
    const rec = { name, category: document.getElementById('c-cat').value.trim() || 'Lab', group_id: pick ? null : (to.value || null), description: document.getElementById('c-desc').value.trim() || null };
    const id = ch ? (must(await sb.from('channels').update(rec).eq('id', ch.id)), ch.id) : must(await sb.from('channels').insert(rec).select('id').single()).id;
    must(await sb.from('channel_members').delete().eq('channel_id', id));
    if (ids.length) must(await sb.from('channel_members').insert(ids.map(m => ({ channel_id: id, member_id: m }))));
    document.getElementById('dlg').close(); S.chan = id; S.chatPane = 'chat'; render();
  });
}

// Mentions are stored as <@member id> (as Discord does) and typed as @Full Name.
// channels a token can name: Chat's own list when Chat is open, else the list News loaded
const chanList = () => S.chat?.chans || S.newsChans || [];
const showMentions = (body, L) => esc(body)
  .replace(/&lt;@everyone&gt;/g, '<span class="mention me">@everyone</span>')
  .replace(/&lt;@&amp;([0-9a-f-]{36}|admins)&gt;/g, (_, id) => `<span class="mention role ${rolePingsMe(id) ? 'me' : ''}">@${esc(roleName(id))}</span>`)
  .replace(/&lt;@([0-9a-f-]{36})&gt;/g, (_, id) => `<span class="mention ${id === S.user.id ? 'me' : ''}" data-pid="${id}">@${esc(L.name[id] || 'unknown')}</span>`)
  .replace(/&lt;#c:([0-9a-f-]{36})&gt;/g, (_, id) => { const c = chanList().find(x => x.id === id); return c ? `<a href="#" class="flink" data-cid="${id}" title="Go to channel">#${esc(c.name)}</a>` : '<span class="dim">#private-channel</span>'; })
  .replace(/&lt;#f:([0-9a-f-]{36})&gt;/g, (_, id) => `<a href="#" class="flink" data-fid="${id}" title="Open in Files">📎 ${esc(S.chat?.files?.[id]?.title || 'a file')}</a>`)
  .replace(/(https?:\/\/[^\s<]*[^\s<.,;:!?)])/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer" class="ext">${u.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60)} ↗</a>`)
  .replace(/(<[^>]*>)|:([a-z0-9_]{2,12}):/g, (all, tag, n) => tag || (S.chat?.emo?.[n] ? emojiHtml(all) : all));   // never inside a tag already built (a link's href)
// Roles are groups (<@&group id>) plus "admins". Custom emoji are :name: (a small picture from the lab's shared library).
const roleName = (id) => id === 'admins' ? 'admins' : (S.chat?.L?.groups?.find(g => g.id === id)?.name || S.people?.groups?.find(g => g.id === id)?.name || 'group');
const rolePingsMe = (id) => id === 'admins' ? isAdmin() : (S.chat?.myGroups || []).includes(id);
const pingsMe = (body) => { const b = body || ''; return b.includes(`<@${S.user.id}>`) || b.includes('<@everyone>') || [...b.matchAll(/<@&([0-9a-f-]{36}|admins)>/g)].some(x => rolePingsMe(x[1])); };
const emojiHtml = (e) => /^:[a-z0-9_]{2,12}:$/.test(e) && S.chat?.emo?.[e.slice(1, -1)] ? `<img class="cemo" data-emo="${e.slice(1, -1)}" alt="${esc(e)}" title="${esc(e)}"${S.chat.emoUrl[S.chat.emo[e.slice(1, -1)].path] ? ` src="${S.chat.emoUrl[S.chat.emo[e.slice(1, -1)].path]}"` : ''}>` : esc(e);
async function loadEmojiUrls() {
  const C = S.chat, need = Object.values(C.emo).map(e => e.path).filter(p => !C.emoUrl[p]); if (!need.length) return;
  ((await sb.storage.from('emoji').createSignedUrls(need, 3600)).data || []).forEach(u => { if (u.signedUrl) C.emoUrl[u.path] = u.signedUrl; });
}
const fillEmoji = (root) => (root || document).querySelectorAll('img[data-emo]').forEach(i => { const e = S.chat?.emo?.[i.dataset.emo], u = e && S.chat.emoUrl[e.path]; if (u && i.getAttribute('src') !== u) i.src = u; });
const toTyped = (body, L) => (body || '').replace(/<@everyone>/g, '@everyone').replace(/<@&([0-9a-f-]{36}|admins)>/g, (_, id) => '@' + roleName(id)).replace(/<@([0-9a-f-]{36})>/g, (_, id) => '@' + (L.name[id] || 'unknown'))
  .replace(/<#f:([0-9a-f-]{36})>/g, (_, id) => '📎 ' + (S.chat?.files?.[id]?.title || 'file'))
  .replace(/<#c:([0-9a-f-]{36})>/g, (_, id) => '#' + (chanList().find(x => x.id === id)?.name || 'channel'));
function toStored(text, L) {
  const names = [...Object.entries(L.name), ...(L.groups || []).map(g => ['&' + g.id, g.name]), ['&admins', 'admins']].sort((a, b) => b[1].length - a[1].length);
  if (isAdmin()) text = text.split('@everyone').join('<@everyone>');
  for (const [id, n] of names) text = text.split('@' + n).join(`<@${id}>`);
  for (const c of [...chanList()].sort((a, b) => b.name.length - a.name.length))
    text = text.replace(new RegExp('(^|\\s)#' + c.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=$|[\\s.,!?;:])', 'g'), (_, pre) => pre + `<#c:${c.id}>`);
  for (const [t, id] of Object.entries(S.chat?.links || {}).sort((a, b) => b[0].length - a[0].length)) text = text.split('📎 ' + t).join(`<#f:${id}>`);
  return text;
}
// @ and # picker for a plain textarea (News composer and edit box); Chat has its own, wired into its send box
function mentionPicker(ta, pop, L) {
  let sel = 0, hits = [];
  const ctx = () => { const m = /([@#])([^@#\n]{0,30})$/.exec(ta.value.slice(0, ta.selectionStart)); return m ? { t: m[1], q: m[2] } : null; };
  const show = () => {
    const c = ctx();
    if (!c) hits = []; else {
      const q = c.q.toLowerCase(), ok = (n) => { const l = n.toLowerCase(); return l.startsWith(q) || l.split(/\s+/).some(w => w.startsWith(q)); };
      const pool = c.t === '#' ? chanList().map(x => x.name) : [...(isAdmin() ? ['everyone'] : []), 'admins', ...L.groups.map(g => g.name), ...Object.values(L.name)];
      hits = [...new Set(pool)].filter(ok).slice(0, 8).map(n => [c.t, n]);
    }
    pop.hidden = !hits.length; sel = Math.min(sel, Math.max(hits.length - 1, 0));
    pop.innerHTML = hits.map(([tt, n], i) => `<div class="${i === sel ? 'sel' : ''}" data-i="${i}">${tt}${esc(n)}</div>`).join('');
  };
  const pick = (i) => { const c = ctx(), pos = ta.selectionStart - c.q.length - 1, name = hits[i][1];
    ta.value = ta.value.slice(0, pos) + c.t + name + ' ' + ta.value.slice(ta.selectionStart); ta.focus();
    ta.selectionStart = ta.selectionEnd = pos + name.length + 2; hits = []; pop.hidden = true; };
  pop.onmousedown = (e) => { const d = e.target.closest('[data-i]'); if (d) { e.preventDefault(); pick(+d.dataset.i); } };
  ta.addEventListener('input', show);
  ta.addEventListener('keydown', (e) => {
    if (pop.hidden || !hits.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length; show(); }
    else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(sel); }
    else if (e.key === 'Escape') { e.preventDefault(); pop.hidden = true; }
  });
  ta.addEventListener('blur', () => setTimeout(() => { pop.hidden = true; }, 150));
}
const IMG_RE = /\.(png|jpe?g|gif|webp|avif)$/i;
const DIGEST_MARK = '✅ Digested up to here';   // scripts/feedback.js mark posts this; the chat folds everything before the latest one
// signed URLs for images shown inline in chat (private bucket); cached per chat visit
async function fillImages() {
  const C = S.chat; if (!C) return;
  const els = [...document.querySelectorAll('#msgs img[data-mimg]')], need = [...new Set(els.map(e => e.dataset.mimg).filter(p => !C.imgs[p]))];
  if (need.length) ((await sb.storage.from('chat').createSignedUrls(need, 3600)).data || []).forEach(u => { if (u.signedUrl) C.imgs[u.path] = u.signedUrl; });
  // an image that finishes loading makes the page taller: if you were at the bottom, stay at the bottom (Gap, 2 Dec: latest messages got pushed out of view)
  const box = document.getElementById('msgs');
  els.forEach(e => { const u = C.imgs[e.dataset.mimg]; if (!u) return; e.onload = () => { if (C.stick && box) box.scrollTop = box.scrollHeight; };
    if (e.getAttribute('src') !== u) e.src = u; else if (e.complete && C.stick && box) box.scrollTop = box.scrollHeight; });
}

function renderMsgs(toBottom) {
  const C = S.chat, L = C.L, box = document.getElementById('msgs'); if (!box) return;
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  const draft = C.editing && document.getElementById('edit-box')?.value;   // live updates must not wipe an edit in progress
  let newShown = false;
  const build = (list) => { let html = '', prev = null;
    for (const m of list) {
      const isNew = !newShown && C.lastRead && m.author_id !== S.user.id && new Date(m.created_at) > new Date(C.lastRead);
      if (!prev || bkkDate(prev.created_at) !== bkkDate(m.created_at)) html += `<div class="divider"><span>${dayLabel(m.created_at)}</span></div>`;
      if (isNew) { html += '<div class="divider new"><span>NEW</span></div>'; newShown = true; }
      const compact = prev && !isNew && !m.reply_to && prev.author_id === m.author_id && bkkDate(prev.created_at) === bkkDate(m.created_at)
        && new Date(m.created_at) - new Date(prev.created_at) < GROUP_MIN;
      html += msgHtml(m, compact, L);
      prev = m;
    }
    return html; };
  // A "Digested up to here" marker (posted by the AI after it works through a channel, e.g. #bugs) folds everything before it behind a toggle,
  // so the channel stays clean and only the new conversation shows (Gap 2 Dec). Nothing is deleted; open the toggle for the history.
  const mk = C.msgs.reduce((k, m, i) => (m.body || '').startsWith(DIGEST_MARK) ? i : k, -1);
  let html;
  if (mk >= 0) {
    const before = C.msgs.slice(0, mk + 1);   // the marker goes INTO the fold (Gap, 2 Dec: no visible "digested" message; it stays in the database for the next AI)
    html = (mk > 0 ? `<details class="hist" ${C.histOpen ? 'open' : ''}><summary>History: ${mk} earlier message${mk > 1 ? 's' : ''}, already worked on</summary>${build(before)}</details>` : '')
      + build(C.msgs.slice(mk + 1));
  } else html = build(C.msgs);
  box.innerHTML = (C.more ? '<div class="older"><button class="small" id="older">Load older messages</button></div>' : '') + (html || '<p class="dim" style="padding:14px">No messages yet. Say hello.</p>');
  const hd = box.querySelector('details.hist'); if (hd) hd.ontoggle = () => { C.histOpen = hd.open; };
  fillImages().catch(() => {}); fillEmoji(box);
  if (toBottom) { const nw = box.querySelector('.divider.new'); if (nw) { nw.scrollIntoView({ block: 'center' }); C.stick = false; } else { box.scrollTop = box.scrollHeight; C.stick = true; } }
  else if (nearBottom) { box.scrollTop = box.scrollHeight; C.stick = true; }
  if (C.editing) { const t = document.getElementById('edit-box'); if (t) { if (typeof draft === 'string') t.value = draft; t.focus(); t.setSelectionRange(t.value.length, t.value.length); } }
}
function msgHtml(m, compact, L) {
  const C = S.chat, name = L.name[m.author_id] || 'Former member', own = m.author_id === S.user.id;
  const ref = m.reply_to && C.msgs.find(x => x.id === m.reply_to);
  const rx = {}; C.rx.filter(r => r.message_id === m.id).forEach(r => (rx[r.emoji] = rx[r.emoji] || []).push(r.member_id));
  const mentionsMe = pingsMe(m.body) || (ref && ref.author_id === S.user.id && !own);
  const body = C.editing === m.id
    ? `<textarea id="edit-box" class="edit-box">${esc(toTyped(m.body, L))}</textarea><div class="row" style="margin-top:4px;align-items:center"><button class="small primary" data-act="editsave" style="flex:0">Save</button><button class="small" data-act="editcancel" style="flex:0">Cancel</button><span class="dim small-note">Enter to save</span></div>`
    : C.polls[m.id] ? pollHtml(C.polls[m.id])
    : `${m.body ? showMentions(m.body, L) : ''}${m.edited_at ? ' <span class="dim edited">(edited)</span>' : ''}`;
  return `<div class="m ${compact ? 'compact' : ''} ${m.pinned_at ? 'pinned' : ''} ${m.reply_to ? 'has-ref' : ''} ${mentionsMe ? 'mentioned' : ''}" data-mid="${m.id}">
    ${m.reply_to ? `<div class="reply-ref" data-jump="${m.reply_to}">↱ ${ref ? `<b>@${esc(L.name[ref.author_id] || '?')}</b> ${esc(toTyped(ref.body, L).slice(0, 90)) || '📎 file'}` : '<i>an earlier message</i>'}</div>` : ''}
    ${compact ? `<span class="hover-time">${hhmm(m.created_at)}</span>`
      : `<span class="avatar" style="background:hsl(${hue(m.author_id)} 45% 45%)">${avInner(m.author_id, name)}</span>
         <div class="m-head"><b>${esc(name)}</b> <span class="dim time">${fmt(m.created_at)}</span></div>`}
    ${m.pinned_at ? `<div class="pin-tag">📌 Pinned${m.pinned_by && L.name[m.pinned_by] ? ' by ' + esc(L.name[m.pinned_by]) : ''}</div>` : ''}
    <div class="m-body">${body}</div>
    ${m.file_path && IMG_RE.test(m.file_name || m.file_path) ? `<img class="m-img" data-mimg="${esc(m.file_path)}" alt="${esc(m.file_name || 'image')}">` : ''}
    ${m.file_path ? `<div class="m-file"><a href="#" data-mfile="${esc(m.file_path)}" data-mname="${esc(m.file_name || 'file')}">📎 ${esc(m.file_name || 'file')}</a></div>` : ''}
    ${Object.keys(rx).length ? `<div class="rx">${Object.entries(rx).map(([e, who]) => `<button class="rx-chip ${who.includes(S.user.id) ? 'on' : ''}" data-rx="${esc(e)}" title="${esc(who.map(w => L.name[w] || '?').join(', '))}">${emojiHtml(e)} ${who.length}</button>`).join('')}</div>` : ''}
    <div class="m-actions"><button data-act="react" title="Add reaction">😊</button><button data-act="reply" title="Reply">↩</button>${m.reply_to || C.msgs.some(x => x.reply_to === m.id) ? '<button data-act="thread" title="Open the thread">🧵</button>' : ''}
      ${isAdmin() || isLead() ? `<button data-act="pin" title="${m.pinned_at ? 'Unpin' : 'Pin'}">📌</button>` : ''}${own && !C.polls[m.id] ? '<button data-act="edit" title="Edit">✏️</button>' : ''}${own || isAdmin() ? '<button data-act="del" title="Delete">🗑</button>' : ''}</div>
  </div>`;
}

function onNewMessage(m) {
  const C = S.chat;
  if (m.channel_id === S.chan && !C.listOnly) {
    if (C.msgs.some(x => x.id === m.id)) return;
    C.msgs.push(m); renderMsgs(); markRead();
    if ((m.body || '').startsWith('📊 ')) loadPolls([m]).then(() => renderMsgs()).catch(() => {});
  } else if (m.author_id !== S.user.id && C.chans.some(c => c.id === m.channel_id)) {
    const u = C.unread[m.channel_id] = C.unread[m.channel_id] || { n: 0, m: 0 };
    u.n++; if (pingsMe(m.body) || (m.reply_to && S.chat.mine?.has(m.reply_to))) u.m++;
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

// search every channel you can see (the database's access rules already limit which messages come back)
function searchMessages() {
  const C = S.chat;
  dialog(`<h2>Search messages</h2><input id="ms-q" type="search" placeholder="Words in a message, at least 2 letters" autocomplete="off"><div id="ms-res" class="ms-res dim" style="margin-top:10px">Type to search all channels you can see.</div>`);
  const q = document.getElementById('ms-q'), res = document.getElementById('ms-res'); let t = null, seq = 0;
  q.focus();
  q.oninput = () => { clearTimeout(t); t = setTimeout(() => guard(async () => {
    const term = q.value.trim(), my = ++seq; if (term.length < 2) { res.className = 'ms-res dim'; res.textContent = 'Type to search all channels you can see.'; return; }
    const like = '%' + term.replace(/[\\%_]/g, '\\$&') + '%';
    const rows = must(await sb.from('messages').select('id,channel_id,author_id,body,created_at').ilike('body', like).order('created_at', { ascending: false }).limit(40));
    if (my !== seq) return;
    const cn = Object.fromEntries(C.chans.map(c => [c.id, c.name]));
    res.className = 'ms-res';
    res.innerHTML = rows.length ? rows.map(m => { const txt = toTyped(m.body, C.L), i = Math.max(0, txt.toLowerCase().indexOf(term.toLowerCase()));
      return `<button class="ms-hit" data-ch="${m.channel_id}" data-mid="${m.id}"><span class="dim">#${esc(cn[m.channel_id] || '?')} · ${esc(C.L.name[m.author_id] || 'Former member')} · ${fmt(m.created_at)}</span><br>${esc((i > 30 ? '…' : '') + txt.slice(Math.max(0, i - 30), i + 90))}</button>`; }).join('')
      : '<p class="dim">Nothing found.</p>';
  }), 250); };
  res.onclick = (e) => { const b = e.target.closest('.ms-hit'); if (!b) return; document.getElementById('dlg').close();
    S.chan = b.dataset.ch; S.chatPane = 'chat'; S.flashMsg = b.dataset.mid; render(); };
}
// after a search hit opens its channel: scroll to the message and flash it (if it is among the loaded ones)
function flashPending() {
  const id = S.flashMsg; if (!id) return; S.flashMsg = null;
  const t = document.querySelector(`#msgs [data-mid="${id}"]`);
  if (t) { const h = t.closest('details.hist'); if (h) { h.open = true; S.chat.histOpen = true; } t.scrollIntoView({ block: 'center' }); t.classList.add('flash'); setTimeout(() => t.classList.remove('flash'), 2000); }
  else flash('That message is older than what is loaded: use "Load older messages".');
}

// older messages: 100 at a time, keeping your place
async function loadOlder() {
  const C = S.chat, box = document.getElementById('msgs'); if (!C.msgs.length) return;
  const got = must(await sb.from('messages').select('*').eq('channel_id', S.chan).lt('created_at', C.msgs[0].created_at).order('created_at', { ascending: false }).limit(100)).reverse();
  C.more = got.length >= 100;
  if (got.length) { C.rx.push(...must(await sb.from('message_reactions').select('*').in('message_id', got.map(m => m.id)))); C.msgs = [...got, ...C.msgs]; await loadPolls(got).catch(() => {}); }
  const h = box.scrollHeight, t = box.scrollTop; renderMsgs(false); box.scrollTop = box.scrollHeight - h + t;
}
// ---------- Polls (a poll rides on a chat message that starts with 📊; votes and names come from database functions) ----------
async function loadPolls(msgs) {
  const C = S.chat, ids = msgs.filter(m => (m.body || '').startsWith('📊 ')).map(m => m.id); if (!ids.length) return;
  const polls = must(await sb.from('polls').select('*').in('message_id', ids)); if (!polls.length) return;
  const pid = polls.map(p => p.id);
  const [opts, mine, res] = await Promise.all([sb.from('poll_options').select('*').in('poll_id', pid).order('pos'), sb.from('poll_votes').select('poll_id,option_id').in('poll_id', pid),
    Promise.all(pid.map(id => sb.rpc('poll_results', { pid: id })))]);
  must(opts); must(mine);
  polls.forEach((p, i) => {
    const r = must(res[i]);
    C.polls[p.message_id] = { poll: p, opts: must(opts).filter(o => o.poll_id === p.id), res: Object.fromEntries(r.map(x => [x.option_id, { n: +x.votes, who: x.voters }])),
      mine: new Set(must(mine).filter(v => v.poll_id === p.id).map(v => v.option_id)) };
  });
}
const refreshPoll = (mid) => loadPolls([{ id: mid, body: '📊 ' }]);
function pollHtml(e) {
  const p = e.poll, L = S.chat.L, closed = p.closes_at && new Date(p.closes_at) <= Date.now();
  const tot = e.opts.reduce((a, o) => a + (e.res[o.id]?.n || 0), 0), top = Math.max(1, ...e.opts.map(o => e.res[o.id]?.n || 0));
  const meta = [p.multi ? 'pick several' : 'pick one', p.anonymous ? 'anonymous' : 'names shown', closed ? 'closed' : (p.closes_at ? 'closes ' + fmt(p.closes_at) : 'open')].join(' · ');
  return `<div class="poll ${closed ? 'closed' : ''}"><div class="poll-q">📊 ${esc(p.question)}</div><div class="dim small-note">${esc(meta)}</div>
    ${e.opts.map(o => { const r = e.res[o.id] || { n: 0, who: [] }, w = p.multi ? r.n / top * 100 : (tot ? r.n / tot * 100 : 0);
      return `<button class="poll-opt ${e.mine.has(o.id) ? 'on' : ''}" data-popt="${o.id}" ${closed ? 'disabled' : ''}><span class="bar" style="width:${w}%"></span>
        <span class="lbl">${e.mine.has(o.id) ? '✓ ' : ''}${esc(o.label)}</span><span class="cnt">${r.n}${!p.multi && tot ? ' · ' + Math.round(r.n / tot * 100) + '%' : ''}</span></button>
        ${!p.anonymous && r.who && r.who.length ? `<div class="voters dim small-note">${esc(r.who.map(w => L.name[w] || '?').join(', '))}</div>` : ''}`; }).join('')}
    <div class="dim small-note">${tot} vote${tot === 1 ? '' : 's'}${!closed && (p.created_by === S.user.id || isAdmin()) ? ' · <button class="small" data-act="closepoll">Close poll</button>' : ''}</div></div>`;
}
async function votePoll(mid, opt) {
  const C = S.chat, e = C.polls[mid]; if (!e) return;
  if (e.poll.closes_at && new Date(e.poll.closes_at) <= Date.now()) return flash('This poll is closed.', true);
  const cur = new Set(e.mine); if (e.poll.multi) { cur.has(opt) ? cur.delete(opt) : cur.add(opt); } else { const had = cur.has(opt); cur.clear(); if (!had) cur.add(opt); }
  must(await sb.rpc('cast_vote', { pid: e.poll.id, picks: [...cur] }));
  await refreshPoll(mid); renderMsgs();
}
function pollForm() {
  const C = S.chat;
  dialog(`<h2>Create a poll</h2><label>Question</label><input id="pl-q" maxlength="300" placeholder="e.g. Which day for the lab meeting?">
    <label>Choices (2 to 10)</label><div id="pl-opts">${[1, 2, 3].map(() => '<input class="pl-opt" maxlength="100" placeholder="Choice">').join('')}</div>
    <p><button class="small" id="pl-more" type="button">＋ Add a choice</button></p>
    <label style="color:inherit"><input type="checkbox" id="pl-multi" style="width:auto"> People can pick more than one choice</label>
    <label style="color:inherit"><input type="checkbox" id="pl-anon" style="width:auto"> Anonymous (nobody sees who voted for what)</label>
    <label>Closing time (optional)</label><input type="datetime-local" id="pl-close">
    <p><button class="primary" id="pl-go">Post the poll</button></p>`);
  document.getElementById('pl-more').onclick = () => { const box = document.getElementById('pl-opts'); if (box.children.length < 10) box.insertAdjacentHTML('beforeend', '<input class="pl-opt" maxlength="100" placeholder="Choice">'); };
  document.getElementById('pl-go').onclick = () => guard(async () => {
    const q = document.getElementById('pl-q').value.trim(), opts = [...document.querySelectorAll('.pl-opt')].map(i => i.value.trim()).filter(Boolean), cl = document.getElementById('pl-close').value;
    if (!q) throw new Error('Write the question.'); if (opts.length < 2) throw new Error('Give at least two choices.');
    if (cl && new Date(cl) <= Date.now()) throw new Error('The closing time must be in the future.');
    const mid = must(await sb.rpc('create_poll', { ch: S.chan, question: q, options: opts, multi: document.getElementById('pl-multi').checked,
      anon: document.getElementById('pl-anon').checked, closes: cl ? new Date(cl).toISOString() : null }));
    document.getElementById('dlg').close();
    const m = must(await sb.from('messages').select('*').eq('id', mid).single());
    if (!C.msgs.some(x => x.id === m.id)) C.msgs.push(m);
    C.mine.add(m.id); await loadPolls([m]); renderMsgs(true);
  });
}

// ---------- Pinned messages ----------
async function pinsDialog() {
  const C = S.chat, rows = must(await sb.from('messages').select('*').eq('channel_id', S.chan).not('pinned_at', 'is', null).order('pinned_at', { ascending: false }));
  dialog(`<h2>📌 Pinned messages</h2>${rows.length ? `<div class="pin-list">${rows.map(m => `<button class="ms-hit" data-pj="${m.id}"><span class="dim">${esc(C.L.name[m.author_id] || 'Former member')} · ${fmt(m.created_at)}</span><br>${esc((toTyped(m.body, C.L) || '📎 ' + (m.file_name || 'file')).slice(0, 160))}</button>`).join('')}</div>`
    : `<p class="dim">Nothing pinned in this channel yet. ${isAdmin() || isLead() ? 'Hover a message and tap 📌.' : 'Admins and group leads can pin.'}</p>`}`);
  const list = document.querySelector('.pin-list'); if (list) list.onclick = (e) => { const b = e.target.closest('[data-pj]'); if (!b) return; document.getElementById('dlg').close(); guard(() => jumpTo(b.dataset.pj)); };
}
async function jumpTo(mid) {
  const C = S.chat;
  for (let i = 0; i < 30 && !C.msgs.some(m => m.id === mid) && C.more; i++) await loadOlder();
  S.flashMsg = mid; flashPending();
}

// ---------- Emoji: a bigger set, plus the lab's own pictures (one shared library; a picture becomes :name:) ----------
const EMOJI_SETS = { 'Faces': '😀 😃 😄 😁 😆 😅 😂 🤣 🙂 😉 😊 😇 🥰 😍 🤩 😘 😋 😛 😜 🤪 🤗 🤭 🤔 🤨 😐 😑 😶 🙄 😏 😬 😌 😔 😴 🤤 😷 🤒 🤕 🤢 🤮 🥵 🥶 🥴 😵 🤯 🥳 😎 🤓 🧐 😕 😟 🙁 😮 😯 😲 😳 🥺 😦 😨 😰 😢 😭 😱 😖 😞 😓 😩 😫 🥱 😤 😡 😠 🤬 💀 🤡 👻 👽 🤖',
  'Hands and people': '👍 👎 👌 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ ✋ 🤚 🖐 🖖 👋 🤝 🙏 👏 🙌 👐 🤲 💪 ✍️ 🧠 👀 👂 👃 🤷 🙋 🙇 🤦',
  'Hearts and symbols': '❤️ 🫀 🧡 💛 💚 💙 💜 🖤 🤍 💔 ❣️ 💕 💖 💯 💢 💥 💫 💦 💤 ✨ ⭐ 🌟 🔥 ⚡ 🎉 🎊 🏆 🥇 ✅ ☑️ ✔️ ❌ ❎ ⚠️ ❓ ❗ ➕ ➖ ➡️ ⬅️ ⬆️ ⬇️ 🔔 🔕 💡 📌 📍',
  'Animals and food': '🐶 🐱 🐭 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🙈 🙉 🙊 🐔 🐧 🐦 🦆 🦉 🐢 🐍 🐙 🐬 🐳 🦋 🐝 🌸 🌻 🌲 🍎 🍌 🍉 🍓 🍕 🍔 🍟 🌮 🍜 🍣 🍰 🍪 🍩 🍫 ☕ 🍵 🍺 🍷',
  'Things and places': '📎 📝 📅 📆 ⏰ ⌛ 📊 📈 📉 📚 📖 📄 📁 💻 🖥 📱 ⌨️ 🖱 🔬 🧪 🧬 🔭 💊 🩺 🧭 🎯 🎧 🎤 🎬 📷 🔑 🔒 🔓 ✉️ 📧 📞 🚀 ✈️ 🚗 🚲 🏠 🏫 🌍 ☀️ 🌧 ❄️ ⛅ 🌈' };
function emojiDialog(onPick) {
  const C = S.chat, mine = (n) => C.emo[n].created_by === S.user.id || isAdmin(), names = Object.keys(C.emo).sort();
  dialog(`<h2>Emoji</h2>
    <h3>Lab emoji</h3>${names.length ? `<div class="emoji-grid">${names.map(n => `<span class="ecell"><button data-ec="${n}" title=":${n}:">${emojiHtml(':' + n + ':')}</button>${mine(n) ? `<button class="edel" data-edel="${n}" title="Remove this emoji">×</button>` : ''}</span>`).join('')}</div>` : '<p class="dim">None yet. Add the first one below.</p>'}
    <h3>Add your own picture</h3><div class="row" style="align-items:center;gap:6px"><input type="file" id="ec-file" accept="image/*" style="flex:1 1 160px"><input id="ec-name" maxlength="12" placeholder="name (letters, numbers, _)" style="flex:1 1 140px"><button class="primary" id="ec-add" type="button" style="flex:0">Add</button></div>
    <p class="dim small-note">Shrunk to a small square. Everyone in the lab can use it by tapping it here or typing :name:. Animated pictures become still.</p>
    ${Object.entries(EMOJI_SETS).map(([k, v]) => `<h3>${k}</h3><div class="emoji-grid">${v.split(' ').map(x => `<button data-eo="${x}">${x}</button>`).join('')}</div>`).join('')}`);
  fillEmoji(document.getElementById('dlg-body'));
  const body = document.getElementById('dlg-body'), pick = (e) => { document.getElementById('dlg').close(); onPick(e); };
  body.onclick = (e) => guard(async () => {
    const eo = e.target.closest('[data-eo]'), ec = e.target.closest('[data-ec]'), ed = e.target.closest('[data-edel]');
    if (eo) return pick(eo.dataset.eo);
    if (ed) { const n = ed.dataset.edel; if (!confirm(`Remove :${n}: for everyone? Old reactions with it will show as text.`)) return;
      must(await sb.from('custom_emoji').delete().eq('name', n)); await sb.storage.from('emoji').remove([C.emo[n].path]); delete C.emo[n]; renderMsgs(); return emojiDialog(onPick); }
    if (ec) return pick(':' + ec.dataset.ec + ':');
    if (e.target.id === 'ec-add') {
      const f = document.getElementById('ec-file').files[0], name = document.getElementById('ec-name').value.trim().toLowerCase();
      if (!f) throw new Error('Choose a picture.'); if (!/^[a-z0-9_]{2,12}$/.test(name)) throw new Error('Name it with 2 to 12 letters, numbers or _ (no spaces).');
      if (C.emo[name]) throw new Error('That name is taken.');
      const bmp = await createImageBitmap(f), cv = document.createElement('canvas'); cv.width = cv.height = 96;
      const sc = Math.min(96 / bmp.width, 96 / bmp.height), w = bmp.width * sc, h = bmp.height * sc; cv.getContext('2d').drawImage(bmp, (96 - w) / 2, (96 - h) / 2, w, h);
      const blob = await new Promise(ok => cv.toBlob(ok, 'image/png')), path = `${S.user.id}/${Date.now()}.png`;
      must(await sb.storage.from('emoji').upload(path, blob, { contentType: 'image/png' }));
      must(await sb.from('custom_emoji').insert({ name, path }));
      C.emo[name] = { name, path, created_by: S.user.id }; await loadEmojiUrls(); renderMsgs(); flash(`Added :${name}:`); emojiDialog(onPick);
    }
  });
}

// a thread = the message you tapped, what it replies to, and everything that answers it
function openThread(mid) {
  const C = S.chat, byId = Object.fromEntries(C.msgs.map(m => [m.id, m]));
  let root = byId[mid]; while (root && root.reply_to && byId[root.reply_to]) root = byId[root.reply_to];
  if (!root) return;
  const seen = new Set([root.id]), order = [root]; let grew = true;
  while (grew) { grew = false; for (const m of C.msgs) if (!seen.has(m.id) && seen.has(m.reply_to)) { seen.add(m.id); order.push(m); grew = true; } }
  order.sort((a, b) => a.created_at.localeCompare(b.created_at));
  dialog(`<h2>Thread</h2><div class="thread">${order.map(m => `<div class="thr-m ${m.id === mid ? 'sel' : ''}"><b>${esc(C.L.name[m.author_id] || 'Former member')}</b> <span class="dim">${fmt(m.created_at)}</span>
    <div>${m.body ? showMentions(m.body, C.L) : '📎 ' + esc(m.file_name || 'file')}</div></div>`).join('')}</div><p><button class="primary" id="thr-reply">Reply to the last message</button></p>`);
  document.getElementById('thr-reply').onclick = () => { document.getElementById('dlg').close(); setReply(order[order.length - 1].id); document.getElementById('m-body')?.focus(); };
}
function bindChat() {
  const C = S.chat, box = document.getElementById('msgs'), ta = document.getElementById('m-body'), send = document.getElementById('m-send'), fileIn = document.getElementById('m-file');
  box.onclick = (e) => guard(async () => {
    const el = e.target, row = el.closest('.m'), mid = row?.dataset.mid;
    if (el.closest('#older')) return loadOlder();
    if (el.closest('[data-cid]')) { e.preventDefault(); S.chan = el.closest('[data-cid]').dataset.cid; S.chatPane = 'chat'; render(); return; }
    if (el.matches('img[data-mimg]')) { const u = C.imgs[el.dataset.mimg]; if (u) window.open(u, '_blank', 'noopener'); return; }
    if (el.closest('[data-fid]')) { e.preventDefault(); const f = C.files[el.closest('[data-fid]').dataset.fid]; if (!f) return flash('You cannot open that file.');
      S.drive = { gid: f.group_id || null, folder: f.folder_id || null }; S.fileSearch = ''; S.fileMode = ''; S.tab = 'files'; render();
      let n = 0; const iv = setInterval(() => { const x = document.querySelector(`.dv-item[data-id="${f.id}"]`); if (x) { x.scrollIntoView({ block: 'center' }); x.classList.add('flash'); setTimeout(() => x.classList.remove('flash'), 2500); clearInterval(iv); } else if (++n > 30) clearInterval(iv); }, 150);
      return; }
    if (el.closest('[data-mfile]')) { e.preventDefault(); const a = el.closest('[data-mfile]'); return download('chat', a.dataset.mfile, a.dataset.mname); }
    if (el.closest('[data-jump]')) { const t = box.querySelector(`[data-mid="${el.closest('[data-jump]').dataset.jump}"]`); if (t) { t.scrollIntoView({ block: 'center' }); t.classList.add('flash'); setTimeout(() => t.classList.remove('flash'), 1500); } return; }
    if (el.closest('[data-popt]')) return votePoll(mid, el.closest('[data-popt]').dataset.popt);
    if (el.closest('[data-act="closepoll"]')) { if (!confirm('Close this poll? Nobody can vote after that.')) return; must(await sb.rpc('close_poll', { pid: C.polls[mid].poll.id })); await refreshPoll(mid); return renderMsgs(); }
    if (el.closest('[data-rx]')) return toggleReaction(mid, el.closest('[data-rx]').dataset.rx);
    if (el.closest('[data-pick]')) return toggleReaction(mid, el.closest('[data-pick]').dataset.pick);
    const act = el.closest('[data-act]')?.dataset.act;
    if (act === 'pin') { const m = C.msgs.find(x => x.id === mid), pin = !m.pinned_at; must(await sb.rpc('set_pin', { mid, pin })); m.pinned_at = pin ? new Date().toISOString() : null; m.pinned_by = pin ? S.user.id : null; flash(pin ? 'Pinned.' : 'Unpinned.'); return renderMsgs(); }
    if (act === 'reply') return setReply(mid);
    if (act === 'thread') return openThread(mid);
    if (act === 'edit') { C.editing = mid; return renderMsgs(); }
    if (act === 'editcancel') { C.editing = null; return renderMsgs(); }   // a visible Cancel: Esc is taken by the browser while full screen
    if (act === 'editsave') return saveEdit(C.editing);
    if (act === 'del') { if (!confirm('Delete this message?')) return; must(await sb.from('messages').delete().eq('id', mid)); C.msgs = C.msgs.filter(m => m.id !== mid); return renderMsgs(); }
    if (act === 'react') { box.querySelectorAll('.rx-pick').forEach(p => p.remove());
      row.insertAdjacentHTML('beforeend', `<div class="rx-pick">${EMOJI.map(x => `<button data-pick="${x}">${x}</button>`).join('')}${Object.keys(C.emo).slice(0, 8).map(n => `<button data-pick=":${n}:">${emojiHtml(':' + n + ':')}</button>`).join('')}<button data-act="rxmore" title="More emoji, or add your own picture">＋</button></div>`); fillEmoji(row); return; }
    if (act === 'rxmore') return emojiDialog((e) => guard(() => toggleReaction(mid, e)), true);
    if (row && !el.closest('textarea')) { box.querySelectorAll('.m.show-actions').forEach(r => r !== row && r.classList.remove('show-actions')); row.classList.toggle('show-actions'); }
  });
  box.onscroll = () => { C.stick = box.scrollHeight - box.scrollTop - box.clientHeight < 80; };
  box.onkeydown = (e) => {
    if (e.target.id !== 'edit-box') return;
    if (e.key === 'Escape') { C.editing = null; renderMsgs(); }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); guard(() => saveEdit(C.editing)); }
  };
  // @mention picker
  const pop = document.getElementById('mention-pop'); let sel = 0, hits = [];
  const query = () => { const m = /([@#])([^@#\n]{0,30})$/.exec(ta.value.slice(0, ta.selectionStart)); return m ? m[2] : null; };
  const trig = () => { const m = /([@#])([^@#\n]{0,30})$/.exec(ta.value.slice(0, ta.selectionStart)); return m ? m[1] : '@'; };
  const showPop = () => {
    const q = query(), t = trig(); hits = q === null ? [] : t === '#' ? C.chans.map(c => [c.id, c.name]).filter(([, n]) => n.toLowerCase().startsWith(q.toLowerCase())).slice(0, 8) : [...(isAdmin() ? [['everyone', 'everyone']] : []), ...C.L.groups.map(g => ['&' + g.id, g.name]), ['&admins', 'admins'], ...Object.entries(C.L.name).filter(([id]) => id !== S.user.id)].filter(([, n]) => n.toLowerCase().startsWith(q.toLowerCase())).slice(0, 6);
    pop.hidden = !hits.length; sel = Math.min(sel, Math.max(hits.length - 1, 0));
    pop.innerHTML = hits.map(([id, n], i) => `<div class="${i === sel ? 'sel' : ''}" data-pick-name="${i}">${t}${esc(n)}</div>`).join('');
  };
  const pick = (i) => { const q = query(); const pos = ta.selectionStart - q.length - 1;
    ta.value = ta.value.slice(0, pos) + trig() + hits[i][1] + ' ' + ta.value.slice(ta.selectionStart); ta.focus();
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
  // typing indicator (Realtime broadcast, nothing stored)
  const tch = S.tch = sb.channel('typing:' + S.chan, { config: { private: true, broadcast: { self: false } } });
  const paintTyping = () => { const now = Date.now(), who = Object.entries(C.typing).filter(([, t]) => now - t < 4000).map(([id]) => (C.L.name[id] || 'Someone').split(/\s+/)[0]);
    const el = document.getElementById('typing'); if (el) el.textContent = who.length ? (who.length > 2 ? 'Several people are typing…' : who.join(' and ') + (who.length > 1 ? ' are' : ' is') + ' typing…') : ''; };
  tch.on('broadcast', { event: 'typing' }, ({ payload }) => { C.typing[payload.id] = Date.now(); paintTyping(); setTimeout(paintTyping, 4200); }).subscribe();
  let lastTyped = 0; const prevInput = ta.oninput;
  ta.oninput = () => { prevInput(); if (ta.value.trim() && Date.now() - lastTyped > 2500) { lastTyped = Date.now(); tch.send({ type: 'broadcast', event: 'typing', payload: { id: S.user.id } }); } };
  // emoji picker and "link a file from Files"
  const EMO = '😀 😂 🙂 😉 😍 🤔 😅 😭 😮 🙏 👍 👎 👏 🙌 💪 🎉 ✅ ❌ ⚠️ ❤️ 🔥 ✨ 👀 📌 📎 📝 📅 ⏰ 💡 🧠 📊 🧪 ☕'.split(' ');
  const insert = (txt) => { const p = ta.selectionStart; ta.value = ta.value.slice(0, p) + txt + ta.value.slice(ta.selectionEnd); ta.focus(); ta.selectionStart = ta.selectionEnd = p + txt.length; ta.oninput(); };
  const ep = document.getElementById('emoji-pop');
  document.getElementById('m-emoji').onclick = () => { ep.hidden = !ep.hidden; ep.innerHTML = EMO.map(x => `<button type="button" data-e="${x}">${x}</button>`).join('') + Object.keys(C.emo).map(n => `<button type="button" data-e=":${n}:">${emojiHtml(':' + n + ':')}</button>`).join('') + '<button type="button" id="e-more" title="More emoji, or add your own picture">＋</button>'; fillEmoji(ep); };
  ep.onclick = (e) => { const b = e.target.closest('[data-e]'); if (b) { insert(b.dataset.e); } else if (e.target.closest('#e-more')) emojiDialog((x) => insert(x), false); };
  document.getElementById('m-link').onclick = () => {
    const list = Object.values(C.files).sort((a, b) => a.title.localeCompare(b.title));
    if (!list.length) return flash('No files to link yet.');
    dialog(`<h2>Link a file</h2><p class="dim">The message shows the file name; tapping it opens the file in Files.</p><input id="lk-q" type="search" placeholder="Search files">
      <div id="lk-list" class="pick-list">${list.map(f => `<button class="small lk" data-lk="${f.id}" type="button">📎 ${esc(f.title)}</button>`).join('')}</div>`);
    document.getElementById('lk-q').oninput = (e) => document.querySelectorAll('#lk-list .lk').forEach(b => { b.hidden = !b.textContent.toLowerCase().includes(e.target.value.toLowerCase()); });
    document.getElementById('lk-list').onclick = (e) => { const b = e.target.closest('[data-lk]'); if (!b) return; document.getElementById('dlg').close(); insert('📎 ' + C.files[b.dataset.lk].title + ' '); };
  };
  const pm = document.getElementById('plus-menu');
  document.getElementById('m-plus').onclick = (e) => { e.stopPropagation(); pm.hidden = !pm.hidden; };
  pm.onclick = (e) => { const b = e.target.closest('[data-plus]'); if (!b) return; pm.hidden = true; if (b.dataset.plus === 'file') fileIn.click(); else pollForm(); };
  document.addEventListener('click', () => { if (!pm.hidden) pm.hidden = true; }, { once: false });
  document.getElementById('pins').onclick = () => guard(pinsDialog);
  document.getElementById('mute').onclick = () => guard(() => chatMuteDialog(S.chan));
  fileIn.onchange = () => { document.getElementById('m-filename').textContent = fileIn.files[0] ? '📎 ' + fileIn.files[0].name : ''; };
  // paste an image (screenshot, copied picture) straight into the message box, no upload dialog (Gap 2 Dec)
  ta.addEventListener('paste', (e) => {
    const img = [...(e.clipboardData?.files || [])].find(f => /^image\//.test(f.type)); if (!img) return;
    e.preventDefault();
    const dt = new DataTransfer(); dt.items.add(new File([img], `pasted-${Date.now()}.${(img.type.split('/')[1] || 'png').replace('jpeg', 'jpg')}`, { type: img.type }));
    fileIn.files = dt.files; fileIn.onchange();
    document.getElementById('m-filename').textContent += '  (pasted image, press Send)';
  });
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

// ---------- Signature requests (Gap, 2 Dec 2026): a member sends a PDF to be signed, it queues for the admin, the signed copy comes back ----------
// The PDF is stamped in the admin's browser (pdf.js draws the page, pdf-lib places the signature image); nothing leaves Supabase.
const loadScript = (src) => new Promise((ok, no) => { if (document.querySelector(`script[src="${src}"]`)) return ok(); const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('Could not load ' + src)); document.head.appendChild(s); });
async function pdfTools() {
  await Promise.all([loadScript('vendor/pdf-3.11.174.min.js'), loadScript('vendor/pdf-lib-1.17.1.min.js'), loadScript('vendor/fontkit-1.1.1.umd.min.js'), loadScript('fillsign.js?v=m7i')]);
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker-3.11.174.min.js';
}
const SIGCHIP = { pending: '⏳ waiting for Gap', signed: '✅ signed', declined: '✖ declined' };
async function sigPanel() {
  const my = S.seq, box = $view(); if (!box || preview()) return;
  const rows = must(await sb.from('signature_requests').select('*').order('created_at', { ascending: false }));
  if (my !== S.seq) return;
  const names = Object.fromEntries(must(await sb.from('members').select('id,name')).map(m => [m.id, m.name]));
  const mineRows = rows.filter(r => r.requester_id === S.user.id && !(isAdmin() && r.status === 'pending')), waiting = rows.filter(r => r.status === 'pending' && (r.requester_id !== S.user.id || isAdmin()));
  const line = (r, admin) => `<li class="sig-row"><b>${esc(r.title)}</b> <span class="chip">${SIGCHIP[r.status]}</span>${admin ? ` <span class="dim">from ${esc(names[r.requester_id] || '?')}</span>` : ''}
    <span class="dim"> · ${fmt(r.created_at)}</span>${admin && r.status === 'pending' && r.snoozed_until && new Date(r.snoozed_until) > Date.now() ? ` <span class="chip">moved to ${fmt(r.snoozed_until)}</span>` : ''}${r.note ? `<br><span class="dim">${esc(r.note)}</span>` : ''}${r.reply ? `<br><i>Reply: ${esc(r.reply)}</i>` : ''}
    <span class="row" style="flex:0;gap:6px;margin-top:4px">
      ${admin && r.status === 'pending' ? `<button class="small primary" data-sg-sign="${r.id}">Open, fill and sign</button><button class="small" data-sg-snooze="${r.id}">Not now</button><button class="small" data-sg-no="${r.id}">Decline</button>` : ''}
      ${!admin && r.status === 'signed' ? `<button class="small primary" data-sg-get="${r.id}">⬇ Download signed copy</button>` : ''}
      ${!admin && r.status !== 'signed' ? `<button class="small" data-sg-del="${r.id}">${r.status === 'pending' ? 'Withdraw' : 'Clear'}</button>` : ''}
      ${admin || r.status === 'signed' ? '' : `<button class="small" data-sg-orig="${r.id}">View what I sent</button>`}</span></li>`;
  const html = `<div class="card sig"><h2>✍️ Signatures</h2>
    <p class="dim">Need Gap to sign a PDF (a form, a letter)? Send it here and the signed copy comes back to this page.</p>
    <p><button class="small primary" id="sg-new">＋ Ask for a signature</button>${isAdmin() ? ' <button class="small" id="sg-mysig">My signature image</button>' : ''}</p>
    ${isAdmin() && waiting.length ? `<h3>Waiting for you (${waiting.length})</h3><ul class="list">${waiting.map(r => line(r, true)).join('')}</ul>` : ''}
    ${mineRows.length ? `<h3>${isAdmin() ? 'My own requests' : 'Your requests'}</h3><ul class="list">${mineRows.map(r => line(r, false)).join('')}</ul>` : ''}</div>`;
  box.insertAdjacentHTML((isAdmin() && waiting.length) || mineRows.length ? 'afterbegin' : 'beforeend', html);
  const R = (id) => rows.find(r => r.id === id);
  document.getElementById('sg-new').onclick = () => sigNew();
  const ms = document.getElementById('sg-mysig'); if (ms) ms.onclick = () => guard(sigPad);
  box.querySelectorAll('[data-sg-sign]').forEach(b => b.onclick = () => guard(() => sigSign(R(b.dataset.sgSign), names)));
  box.querySelectorAll('[data-sg-no]').forEach(b => b.onclick = () => guard(async () => { const why = prompt('Why not? (the student sees this)', ''); if (why === null) return;
    must(await sb.from('signature_requests').update({ status: 'declined', reply: why.trim() || null }).eq('id', b.dataset.sgNo)); render(); }));
  box.querySelectorAll('[data-sg-get]').forEach(b => b.onclick = () => guard(() => { const r = R(b.dataset.sgGet); return download('signatures', r.signed_path, r.signed_name || 'signed.pdf'); }));
  box.querySelectorAll('[data-sg-orig]').forEach(b => b.onclick = () => guard(() => { const r = R(b.dataset.sgOrig); return download('signatures', r.file_path, r.file_name); }));
  box.querySelectorAll('[data-sg-del]').forEach(b => b.onclick = () => guard(async () => { const r = R(b.dataset.sgDel);
    if (!confirm(r.status === 'pending' ? 'Withdraw this request?' : 'Remove it from your list?')) return;
    must(await sb.from('signature_requests').delete().eq('id', r.id));
    await sb.storage.from('signatures').remove([r.file_path, ...(r.signed_path ? [r.signed_path] : [])]); render(); }));
}
function sigNew() {
  dialog(`<h2>Ask for a signature</h2><label>What is it?</label><input id="sg-title" maxlength="160" placeholder="e.g. Leave form, recommendation letter">
    <label>Note for Gap (optional: where to sign, deadline)</label><textarea id="sg-note" maxlength="2000"></textarea>
    <label>The PDF (up to 20 MB)</label><input type="file" id="sg-file" accept="application/pdf,.pdf">
    <p class="dim">Only you and Gap can see it. When he has signed, the copy appears on this page.</p>
    <p><button class="primary" id="sg-send">Send</button></p>`);
  document.getElementById('sg-send').onclick = () => guard(async () => {
    const title = document.getElementById('sg-title').value.trim(), note = document.getElementById('sg-note').value.trim(), f = document.getElementById('sg-file').files[0];
    if (!title) throw new Error('Say what it is.'); if (!f) throw new Error('Choose the PDF.');
    if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') throw new Error('It has to be a PDF.');
    if (f.size > MAX) throw new Error('File is over 20 MB.');
    // a photo (HEIC/AVIF/JPG) renamed .pdf cannot be signed; the first bytes of a real PDF contain %PDF-
    if (!(new TextDecoder('latin1').decode(await f.slice(0, 1024).arrayBuffer())).includes('%PDF-')) throw new Error('This file is not really a PDF (it may be a photo or another format with .pdf in its name). Open it, choose Print or Save as PDF, and send that file.');
    const b = document.getElementById('sg-send'); b.disabled = true; b.textContent = 'Sending…';
    try {
      const id = crypto.randomUUID(), path = `${S.user.id}/${id}/original.pdf`;
      must(await sb.storage.from('signatures').upload(path, f, { contentType: 'application/pdf' }));
      const { error } = await sb.from('signature_requests').insert({ id, title, note: note || null, file_path: path, file_name: f.name });
      if (error) { await sb.storage.from('signatures').remove([path]); throw error; }
      document.getElementById('dlg').close(); flash('Sent to Gap ✅'); render();
    } finally { b.disabled = false; }
  });
}
// finger/mouse drawing on a transparent canvas (used by the My signature dialog and by the pad inside the fill-and-sign editor)
function padCanvas(cv) {
  cv.width *= 2; cv.height *= 2;   // twice the pixels, so a finger stroke stays smooth when the pad is shown small
  const g = cv.getContext('2d'); g.lineWidth = 5; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#111'; let down = false, ink = false, p0 = null, mid = null;
  const pt = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height]; };
  cv.onpointerdown = (e) => { down = true; ink = true; cv.setPointerCapture(e.pointerId); p0 = pt(e); mid = p0; g.beginPath(); g.moveTo(p0[0], p0[1]); g.lineTo(p0[0] + .1, p0[1] + .1); g.stroke(); };
  // every sample the browser batched between frames, joined by curves through the midpoints, so fast strokes are not jagged
  cv.onpointermove = (e) => { if (!down) return; const co = e.getCoalescedEvents ? e.getCoalescedEvents() : []; for (const ev of co.length ? co : [e]) {
    const p = pt(ev), m = [(p0[0] + p[0]) / 2, (p0[1] + p[1]) / 2]; g.beginPath(); g.moveTo(mid[0], mid[1]); g.quadraticCurveTo(p0[0], p0[1], m[0], m[1]); g.stroke(); p0 = p; mid = m; } };
  cv.onpointerup = () => { if (down && p0) { g.beginPath(); g.moveTo(mid[0], mid[1]); g.lineTo(p0[0], p0[1]); g.stroke(); } down = false; };
  return { hasInk: () => ink, clear: () => { g.clearRect(0, 0, cv.width, cv.height); ink = false; }, blob: () => { // crop to the ink (plus a margin) so the signature has no empty edges and sizes predictably on the page
    const w = cv.width, h = cv.height, d = g.getImageData(0, 0, w, h).data; let x0 = w, y0 = h, x1 = 0, y1 = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const m = 10; x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m); x1 = Math.min(w - 1, x1 + m); y1 = Math.min(h - 1, y1 + m);
    const o = document.createElement('canvas'); o.width = x1 - x0 + 1; o.height = y1 - y0 + 1; o.getContext('2d').drawImage(cv, x0, y0, o.width, o.height, 0, 0, o.width, o.height);
    return new Promise(ok => o.toBlob(ok, 'image/png')); } };
}
// upload under a NEW name first, then remove the older ones: remove-then-upload left a gap where the image did not exist,
// and storage caches the same path for an hour, so it "vanished, then reappeared" (Gap 2 Dec)
async function saveSigBlob(blob) {
  must(await sb.storage.from('signatures').upload(`admin/signature-${Date.now()}.png`, blob, { contentType: 'image/png' }));
  const old = (await sigNames()).slice(1); if (old.length) await sb.storage.from('signatures').remove(old.map(n => 'admin/' + n));
  S.sigImg = null;
}
// the admin's signature image: draw it once, stored where only the admin can read it
async function sigPad() {
  dialog(`<h2>My signature</h2><p class="dim">Sign with your finger or mouse. It is saved privately and used when you place it on a PDF.</p>
    <canvas id="sp" width="520" height="260" style="width:100%;max-width:520px;border:1px dashed var(--line);border-radius:8px;touch-action:none;background:#fff"></canvas>
    <p class="row" style="flex:0"><button class="primary" id="sp-save">Save</button><button id="sp-clear">Clear</button><label class="attach-btn" style="margin:0">Or upload a PNG<input type="file" id="sp-up" accept="image/png" hidden></label></p>`);
  // show the signature that is saved now, so it never looks like it is gone (Gap, 2 Dec: "still disappears")
  document.getElementById('dlg-body').querySelector('p.dim').insertAdjacentHTML('afterend', '<div id="sp-cur" class="dim" style="margin:6px 0">Checking your saved signature…</div>');
  sigImage().then((buf) => { const el = document.getElementById('sp-cur'); if (!el) return;
    if (!buf) { el.textContent = 'No signature saved yet.'; return; }
    el.innerHTML = 'Saved now (drawing a new one replaces it):<br><img alt="saved signature" style="max-width:260px;max-height:90px;background:#fff;border:1px solid var(--line);border-radius:6px;padding:4px">';
    el.querySelector('img').src = URL.createObjectURL(new Blob([buf], { type: 'image/png' })); }).catch(() => { const el = document.getElementById('sp-cur'); if (el) el.textContent = 'Could not check the saved signature.'; });
  const pad = padCanvas(document.getElementById('sp'));
  document.getElementById('sp-clear').onclick = pad.clear;
  document.getElementById('sp-save').onclick = () => guard(async () => { if (!pad.hasInk()) throw new Error('Draw your signature first.');
    // the pad is transparent where nothing is drawn, so the PNG sits cleanly on the page
    await saveSigBlob(await pad.blob()); document.getElementById('dlg').close(); flash('Signature saved ✅'); });
  document.getElementById('sp-up').onchange = (e) => guard(async () => { const f = e.target.files[0]; if (f) { await saveSigBlob(f); document.getElementById('dlg').close(); flash('Signature saved ✅'); } });
}
// stored signature files, newest first (signature-<time>.png; the old fixed name signature.png counts as oldest)
async function sigNames() {
  const { data } = await sb.storage.from('signatures').list('admin');
  const rank = (n) => n === 'signature.png' ? 0 : +(/^signature-(\d+)\.png$/.exec(n) || [])[1] || -1;
  return (data || []).map(f => f.name).filter(n => rank(n) >= 0).sort((a, b) => rank(b) - rank(a));
}
async function sigImage() {
  if (S.sigImg) return S.sigImg;
  const [name] = await sigNames(); if (!name) return null;
  const { data } = await sb.storage.from('signatures').createSignedUrl('admin/' + name, 300);
  if (!data) return null;
  const r = await fetch(data.signedUrl); if (!r.ok) return null;
  return (S.sigImg = await r.arrayBuffer());
}
// Fill & Sign (Gap, 3 Dec 2026, row 12b): the admin opens a request and fills the PDF like Adobe Acrobat's Fill & Sign: text, date, ✓ ✗ ● ─, signature;
// click a tool, click the page to place it; drag to move; size buttons or the corner handle; duplicate, delete, undo; every page scrolls in one list.
// Saving flattens everything onto a copy (fillsign.js); the original upload is kept. Fonts: Sarabun (OFL) so Thai forms work too.
async function sigSign(r, names) {
  await pdfTools();
  const FSg = window.FillSign;
  if (!FSg) throw new Error('The editor file did not load. Reload the page.');
  let img = await sigImage().catch(() => null);
  const u = must(await sb.storage.from('signatures').createSignedUrl(r.file_path, 300)).signedUrl;
  const resp = await fetch(u); if (!resp.ok) throw new Error('Could not download the file (' + resp.status + ').');
  const bytes = new Uint8Array(await resp.arrayBuffer());
  if (!new TextDecoder('latin1').decode(bytes.slice(0, 1024)).includes('%PDF-')) throw new Error('This file is not really a PDF (it looks like a photo or another format renamed .pdf), so it cannot be filled or signed. Decline it and ask the sender to send a real PDF.');
  const pdf = await window.pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false, enableXfa: false }).promise;
  let imgUrl = img ? URL.createObjectURL(new Blob([img], { type: 'image/png' })) : null;
  const TOOLS = [['select', '➤', 'Select and move'], ['sig', '✍', 'My signature (draw it here the first time)'], ['name', '👤', 'My name'], ['text', 'T', 'Text'], ['date', '📅', 'Date'], ['check', '✓', 'Tick'], ['cross', '✗', 'Cross'], ['dot', '●', 'Dot (for round boxes)'], ['line', '─', 'Line (strike out or underline)']];
  let justPlaced = false, items = [], sel = -1, tool = 'select', dfmt = 'en', dirty = false;
  const hist = FSg.history(100), last = { text: .022, check: .028, cross: .028, dot: .02, line: .14, sig: .22 }, pageEls = [];
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), SVGNS = 'http://www.w3.org/2000/svg';
  const shapeSvg = (it) => { const sh = FSg.SHAPES[it.t], st = sh.stroke || 0, el = document.createElementNS(SVGNS, 'svg'); el.setAttribute('viewBox', it.t === 'line' ? '-0.5 -0.06 1 0.12' : '-0.5 -0.5 1 1'); el.setAttribute('class', 'fs-svg');
    if (sh.circle) { const c = document.createElementNS(SVGNS, 'circle'); c.setAttribute('r', sh.circle); c.setAttribute('fill', 'currentColor'); el.appendChild(c); }
    for (const [a, b] of sh.lines || []) { const l = document.createElementNS(SVGNS, 'line'); [['x1', a[0]], ['y1', a[1]], ['x2', b[0]], ['y2', b[1]]].forEach(([k, v]) => l.setAttribute(k, v));
      l.setAttribute('stroke', 'currentColor'); l.setAttribute('stroke-width', st); l.setAttribute('stroke-linecap', 'round'); el.appendChild(l); }
    return el; };
  // Layout after the mobile fill-and-sign pattern (Adobe Acrobat Fill & Sign and others): slim top bar (close, title, undo, save), the page takes all the room,
  // the tools sit in a dock at the bottom where a thumb reaches; item buttons (size, copy, delete) appear in the dock only while an item is selected.
  dialog(`<div class="fs"><div class="fs-top"><button class="small" id="fs-x" aria-label="Close">✕</button><div class="fs-title"><h2 class="fs-h">${esc(r.title)}</h2><p class="dim fs-from">From ${esc(names[r.requester_id] || '?')}${r.note ? ' · ' + esc(r.note) : ''}</p></div>
      <button class="small" id="fs-undo" title="Undo (Ctrl+Z)">↶ Undo</button><button class="primary small" id="fs-save">Send</button></div>
    <div id="fs-pad" class="fs-padbox" hidden><p class="dim" style="margin:0 0 4px">Draw your signature once; it is saved privately and used on every PDF.</p>
      <canvas id="fs-padc" width="520" height="240"></canvas><p class="row" style="flex:0;margin:6px 0 0"><button class="primary small" id="fs-padok">Use this signature</button><button class="small" id="fs-padclear">Clear</button><button class="small" id="fs-padx">Cancel</button></p></div>
    <div class="fs-stage"><div class="fs-pages" id="fs-pages"></div><span class="fs-zoom"><button id="fs-zp" aria-label="Zoom in">＋</button><button id="fs-zm" aria-label="Zoom out">−</button></span></div>
    <div class="fs-dock">
      <p class="dim fs-hint" id="fs-hint" hidden></p>
      <div class="fs-ctx" id="fs-sugg" hidden><span>Suggestions on the page</span><button class="primary small" id="fs-gall">✓ Accept all</button><button class="small" id="fs-gnone">Dismiss</button></div>
      <div class="fs-quick" id="fs-quick" hidden></div>
      <div class="fs-more" id="fs-more" hidden><div class="fs-row" id="fs-more-tools"></div><button class="small" id="fs-redraw">✍ Redraw my signature</button>
        <label class="dim">Date format <select id="fs-dfmt" title="Date format">${FSg.DATE_FORMATS.map(([k, ex]) => `<option value="${k}">${esc(ex)}</option>`).join('')}</select></label></div>
      <div class="fs-row" id="fs-tools"></div>
      <div class="fs-row" id="fs-selbar" hidden><button id="fs-sm" aria-label="Smaller" title="Smaller">A−</button><button id="fs-lg" aria-label="Larger" title="Larger">A+</button><button id="fs-dup" aria-label="Copy" title="Copy">⧉</button><button id="fs-del" class="danger" aria-label="Delete" title="Delete">🗑</button><button id="fs-done" class="primary" aria-label="Done" title="Done">✓</button></div>
    </div></div>`);
  const dlg = document.getElementById('dlg'), pagesBox = document.getElementById('fs-pages'), $q = (id) => document.getElementById(id);
  $q('fs-x').onclick = () => dlg.close();
  // zoom the sheet only (the page itself cannot be pinch-zoomed): + / − buttons and a two-finger pinch on the sheet
  let zoom = 1; const setZoom = (z, keep) => { z = clamp(z, 1, 4); const f = z / zoom; const cx = keep ? keep.x : pagesBox.clientWidth / 2, cy = keep ? keep.y : pagesBox.clientHeight / 2;
    const sx = pagesBox.scrollLeft + cx, sy = pagesBox.scrollTop + cy; zoom = z; pagesBox.style.setProperty('--z', z); pagesBox.scrollLeft = sx * f - cx; pagesBox.scrollTop = sy * f - cy; };
  $q('fs-zp').onclick = () => setZoom(zoom * 1.35); $q('fs-zm').onclick = () => setZoom(zoom / 1.35);
  let pinch = null; const tdist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  pagesBox.addEventListener('touchstart', (e) => { if (e.touches.length === 2) pinch = { d: tdist(e.touches), z: zoom }; }, { passive: true });
  pagesBox.addEventListener('touchmove', (e) => { if (pinch && e.touches.length === 2) { e.preventDefault(); const r = pagesBox.getBoundingClientRect();
    setZoom(pinch.z * tdist(e.touches) / pinch.d, { x: (e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left, y: (e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top }); } }, { passive: false });
  pagesBox.addEventListener('touchend', (e) => { if (e.touches.length < 2) pinch = null; });
  let escAt = 0;
  const onCancel = (e) => { if (Date.now() - escAt < 400) e.preventDefault(); };   // an Esc that only ended typing in a text box
  dlg.addEventListener('cancel', onCancel);
  const cleanup = () => { dlg.removeEventListener('cancel', onCancel); dlg.removeEventListener('close', onClose); document.removeEventListener('keydown', onKey, true); if (imgUrl) URL.revokeObjectURL(imgUrl); };
  // however the dialog closes (Close button, Esc, backdrop), unsaved work gets one question, and answering No brings the editor back untouched
  const onClose = () => { if (dirty && !confirm('Close without saving what you filled in?')) { dlg.showModal(); return; } cleanup(); };
  dlg.addEventListener('close', onClose);
  const hints = { select: '', name: 'Tap where your name goes.', text: 'Tap where the text goes, then type. Thai works too.', date: 'Tap where the date goes. You can edit it after.',
    check: 'Tap to place a check mark.', cross: 'Tap to place a cross.', dot: 'Tap to place a dot (for round boxes).', line: 'Tap to place a line; stretch it with the corner handle.', sig: 'Tap where your signature goes.' };
  const toolBtns = $q('fs-tools');
  TOOLS.forEach(([k, ic, tip]) => { const b = document.createElement('button'); b.className = 'small fs-tool'; b.dataset.tool = k; b.textContent = ic;   // icons only, like Acrobat; the name is in title/aria-label
    b.title = tip; b.setAttribute('aria-label', tip);
    b.onclick = () => { if (k === 'sig' && !img) { showPad(); return; } hidePad(); setTool(tool === k && k !== 'select' ? 'select' : k); };
    if (k === 'select') return; (k === 'dot' || k === 'line' ? $q('fs-more-tools') : toolBtns).appendChild(b); });
  const moreBtn = document.createElement('button'); moreBtn.className = 'small'; moreBtn.textContent = '⋯'; moreBtn.title = moreBtn.ariaLabel = 'More: dot, line, date format, redraw signature';
  moreBtn.onclick = () => { $q('fs-more').hidden = !$q('fs-more').hidden; }; toolBtns.appendChild(moreBtn);
  // quick texts: your name and anything you add (kept on this device); tap one, then tap the page to drop it there
  let preset = '';
  const QK = 'fs-quick', myName = names[S.user.id] || '';
  const quickList = () => { let l = []; try { l = JSON.parse(localStorage.getItem(QK) || '[]'); } catch (e) {} return [...new Set([myName, ...l].filter(Boolean))]; };
  const paintQuick = () => { const box = $q('fs-quick'); box.textContent = '';
    for (const t of quickList()) { const b = document.createElement('button'); b.className = 'small fs-chip'; b.textContent = t; b.title = 'Tap, then tap the page. Long-press to remove.';
      b.onclick = () => { setTool('text'); preset = t; $q('fs-quick').hidden = false; $q('fs-hint').textContent = 'Now tap where "' + t + '" goes.'; };
      let timer = null; b.onpointerdown = () => { timer = setTimeout(() => { timer = 'x'; if (t !== myName && confirm('Remove "' + t + '" from quick texts?')) { localStorage.setItem(QK, JSON.stringify(quickList().filter(v => v !== t && v !== myName))); paintQuick(); } }, 700); };
      b.onpointerup = b.onpointerleave = () => { if (timer && timer !== 'x') clearTimeout(timer); }; box.appendChild(b); }
    const add = document.createElement('button'); add.className = 'small fs-chipadd'; add.textContent = '＋ Add';
    add.onclick = () => { const v = (prompt('Text to keep as a quick text (for example your ID number or address):') || '').trim(); if (!v) return; localStorage.setItem(QK, JSON.stringify([...quickList().filter(x => x !== myName), v])); paintQuick(); }; box.appendChild(add); };
  let padC = null; const hidePad = () => { $q('fs-pad').hidden = true; };
  const showPad = () => { $q('fs-pad').hidden = false; if (!padC) { padC = padCanvas($q('fs-padc')); $q('fs-padclear').onclick = padC.clear; $q('fs-padx').onclick = hidePad;
    $q('fs-padok').onclick = () => guard(async () => { if (!padC.hasInk()) throw new Error('Draw your signature first.'); const b = await padC.blob(); await saveSigBlob(b); img = await b.arrayBuffer(); S.sigImg = img;
      imgUrl = URL.createObjectURL(new Blob([img], { type: 'image/png' })); hidePad(); padC.clear(); repaint(); setTool('sig'); flash('Signature saved ✅'); }); } };
  const setTool = (k) => { tool = k; document.querySelectorAll('#dlg-body .fs-tool').forEach(b => b.classList.toggle('on', b.dataset.tool === k)); pagesBox.classList.toggle('placing', k !== 'select');
    const h = $q('fs-hint'); h.textContent = hints[k] || ''; h.hidden = k === 'select'; $q('fs-quick').hidden = k !== 'text'; $q('fs-more').hidden = true; };
  const touch = () => { dirty = true; };
  const snap = () => { hist.push(items); touch(); };
  const setSel = (i) => { sel = i; pagesBox.querySelectorAll('.fs-it').forEach(e => e.classList.toggle('sel', +e.dataset.i === i)); $q('fs-selbar').hidden = i < 0; $q('fs-tools').hidden = i >= 0; if (i >= 0) { $q('fs-more').hidden = true; $q('fs-quick').hidden = true; } };

  // page overlays: one element per item, positioned in % of its page so it stays put at any width; text size via container units
  const paintPage = (pi) => { const ov = pageEls[pi].ov; ov.textContent = '';
    items.forEach((it, i) => { if (it.p !== pi) return;
      const el = document.createElement('div'); el.className = 'fs-it fs-' + it.t + (i === sel ? ' sel' : ''); el.dataset.i = i; el.style.left = it.x * 100 + '%'; el.style.top = it.y * 100 + '%';
      if (it.t === 'text') {
        const ta = document.createElement('textarea'); ta.value = it.s; ta.spellcheck = false; ta.wrap = 'off'; ta.className = 'fs-ta'; el.style.fontSize = `calc(${it.fs} * 100cqw)`;
        const fit = () => { const ls = ta.value.split('\n'); ta.rows = ls.length; ta.cols = Math.max(2, ...ls.map(l => l.length)) + 2; };
        fit(); ta.oninput = () => { it.s = ta.value; fit(); touch(); }; ta.onfocus = () => { setSel(i); snapOnce = true; };
        let snapOnce = false; ta.onkeydown = (e) => { if (snapOnce && e.key.length === 1) { snap(); snapOnce = false; } };
        ta.onblur = () => { if (!ta.value.trim()) { const k = items.indexOf(it); if (k >= 0) { items.splice(k, 1); setSel(-1); paintPage(pi); } } };
        const grip = document.createElement('span'); grip.className = 'fs-grip'; grip.textContent = '✥'; grip.title = 'Drag to move';
        el.append(grip, ta); grip.onpointerdown = (e) => startDrag(e, it, el, pi);
        el.onpointerdown = (e) => { if (e.target === el) startDrag(e, it, el, pi); };
      } else {
        el.style.width = it.w * 100 + '%'; el.style.transform = 'translate(-50%,-50%)';
        if (it.t === 'sig') { const im = document.createElement('img'); im.src = imgUrl; im.alt = 'signature'; im.draggable = false; el.appendChild(im); } else { el.appendChild(shapeSvg(it)); }
        if (it.t === 'line') el.style.height = '0';
        const h = document.createElement('span'); h.className = 'fs-handle'; h.title = 'Drag to resize'; el.appendChild(h);
        h.onpointerdown = (e) => startResize(e, it, el, pi); el.onpointerdown = (e) => { if (e.target !== h) startDrag(e, it, el, pi); };
      }
      ov.appendChild(el); }); paintGhosts(pi, ov); };
  // suggestions: where the name, date and signature probably go, drawn on the page as faint ghosts with a tick (accept) and a cross (dismiss)
  const ghosts = [];
  const acceptGhost = (g) => { if (g.t === 'sig' && !img) { showPad(); return false; } snap(); items.push(g.t === 'text' ? { t: 'text', p: g.p, x: g.x, y: g.y, fs: g.fs, s: g.s, date: !!g.date } : { t: 'sig', p: g.p, x: g.x, y: g.y, w: g.w }); ghosts.splice(ghosts.indexOf(g), 1); return true; };
  const paintGhosts = (pi, ov) => { const sg = document.getElementById('fs-sugg'); if (sg) sg.hidden = !ghosts.length; ghosts.forEach((g, gi) => { if (g.p !== pi) return;
    const el = document.createElement('div'); el.className = 'fs-ghost fs-g-' + g.t; el.style.left = g.x * 100 + '%'; el.style.top = g.y * 100 + '%';
    if (g.t === 'text') { el.style.fontSize = `calc(${g.fs} * 100cqw)`; el.textContent = g.s; }
    else { el.style.width = g.w * 100 + '%'; el.style.transform = 'translate(-50%,-50%)'; if (imgUrl) { const im = document.createElement('img'); im.src = imgUrl; im.alt = ''; el.appendChild(im); } else el.textContent = '✍ sign here'; }
    const bx = document.createElement('span'); bx.className = 'fs-gbtns';
    const ok = document.createElement('button'), no = document.createElement('button'); ok.textContent = '✓'; no.textContent = '✗'; ok.setAttribute('aria-label', 'Accept suggestion'); no.setAttribute('aria-label', 'Dismiss suggestion'); ok.className = 'fs-gok'; no.className = 'fs-gno';
    for (const b of [ok, no]) b.onpointerdown = (e) => e.stopPropagation();
    no.onclick = () => { ghosts.splice(ghosts.indexOf(g), 1); paintPage(pi); };
    ok.onclick = () => { if (acceptGhost(g)) { setSel(items.length - 1); paintPage(pi); } };
    bx.append(ok, no); el.appendChild(bx); ov.appendChild(el); }); };
  const repaint = () => pageEls.forEach((_, pi) => paintPage(pi));
  const startDrag = (e, it, el, pi) => { e.stopPropagation(); if (tool !== 'select') setTool('select'); setSel(items.indexOf(it)); e.preventDefault();
    const pg = pageEls[pi].wrap.getBoundingClientRect(), x0 = it.x, y0 = it.y, px = e.clientX, py = e.clientY; let moved = false; el.setPointerCapture(e.pointerId);
    el.onpointermove = (ev) => { const dx = (ev.clientX - px) / pg.width, dy = (ev.clientY - py) / pg.height; if (!moved && Math.abs(dx * pg.width) + Math.abs(dy * pg.height) > 3) { moved = true; hist.push(items.map(o => o === it ? { ...o, x: x0, y: y0 } : o)); touch(); }
      if (moved) { it.x = clamp(x0 + dx, 0, 1); it.y = clamp(y0 + dy, 0, 1); el.style.left = it.x * 100 + '%'; el.style.top = it.y * 100 + '%'; } };
    el.onpointerup = () => { el.onpointermove = el.onpointerup = null; if (it.t === 'text' && !moved) el.querySelector('textarea').focus(); }; };
  const startResize = (e, it, el, pi) => { e.stopPropagation(); e.preventDefault(); setSel(items.indexOf(it)); const pg = pageEls[pi].wrap.getBoundingClientRect(), w0 = it.w, px = e.clientX; let moved = false; e.target.setPointerCapture(e.pointerId);
    e.target.onpointermove = (ev) => { if (!moved) { moved = true; hist.push(items.map(o => o === it ? { ...o, w: w0 } : o)); touch(); } it.w = clamp(w0 + 2 * (ev.clientX - px) / pg.width, 0.01, 0.9); last[it.t] = it.w; el.style.width = it.w * 100 + '%'; };
    e.target.onpointerup = () => { e.target.onpointermove = e.target.onpointerup = null; }; };
  const place = (pi, e) => { const pg = pageEls[pi].wrap.getBoundingClientRect(), fx = clamp((e.clientX - pg.left) / pg.width, 0, 1), fy = clamp((e.clientY - pg.top) / pg.height, 0, 1);
    snap(); let it; justPlaced = true; setTimeout(() => { justPlaced = false; }, 500);
    if (tool === 'text' || tool === 'date' || tool === 'name') { const fs = last.text; it = { t: 'text', p: pi, x: fx, y: clamp(fy - 0.6 * fs * pg.width / pg.height, 0, 1), fs, s: tool === 'date' ? FSg.formatDate(new Date(), dfmt) : (tool === 'name' ? myName : tool === 'text' ? preset : ''), date: tool === 'date' }; preset = ''; }
    else it = { t: tool, p: pi, x: fx, y: fy, w: last[tool] };
    items.push(it); const was = tool; setTool('select'); setSel(items.length - 1); paintPage(pi);
    if (it.t === 'text' && !it.s) pageEls[pi].ov.querySelector(`[data-i="${items.length - 1}"] textarea`).focus(); else if (was === 'date') pageEls[pi].ov.querySelector(`[data-i="${items.length - 1}"] textarea`).focus(); };
  const resizeSel = (f) => { const it = items[sel]; if (!it) return; snap(); if (it.t === 'text') { it.fs = clamp(it.fs * f, 0.008, 0.12); last.text = it.fs; } else { it.w = clamp(it.w * f, 0.01, 0.9); last[it.t] = it.w; } paintPage(it.p); };
  const dupSel = () => { const it = items[sel]; if (!it) return; snap(); const c = { ...it, x: clamp(it.x + 0.02, 0, 1), y: clamp(it.y + 0.02, 0, 1) }; items.push(c); setSel(items.length - 1); paintPage(it.p); };
  const delSel = () => { const it = items[sel]; if (!it) return; snap(); items.splice(sel, 1); setSel(-1); paintPage(it.p); };
  const undo = () => { const b = hist.undo(); if (!b) return; items = b; setSel(-1); repaint(); };
  $q('fs-sm').onclick = () => resizeSel(1 / 1.12); $q('fs-lg').onclick = () => resizeSel(1.12); $q('fs-dup').onclick = dupSel; $q('fs-del').onclick = delSel; $q('fs-undo').onclick = undo;
  $q('fs-dfmt').onchange = (e) => { dfmt = e.target.value; const it = items[sel]; if (it && it.date) { snap(); it.s = FSg.formatDate(new Date(), dfmt); paintPage(it.p); } };
  function onKey(e) { if (!dlg.open || !document.getElementById('fs-pages')) return; const typing = e.target && e.target.tagName === 'TEXTAREA';
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); undo(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && !typing) { e.preventDefault(); dupSel(); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && !typing && sel >= 0) { e.preventDefault(); delSel(); }
    else if (e.key === 'Escape' && typing) { escAt = Date.now(); e.preventDefault(); e.target.blur(); } }
  document.addEventListener('keydown', onKey, true);

  // build the pages (canvas first, items on top), then draw them one after the other so the first page shows quickly
  for (let n = 1; n <= pdf.numPages; n++) { const wrap = document.createElement('div'); wrap.className = 'fs-pg'; const cv = document.createElement('canvas'), ov = document.createElement('div'); ov.className = 'fs-ov';
    const lab = document.createElement('div'); lab.className = 'fs-lab dim'; lab.textContent = `Page ${n} of ${pdf.numPages}`; wrap.append(cv, ov); pagesBox.append(lab, wrap); const pi = n - 1; pageEls.push({ wrap, ov, cv });
    wrap.onpointerdown = (e) => { if (e.target.closest('.fs-it, .fs-ghost')) return; if (tool === 'select') { setSel(-1); if (document.activeElement) document.activeElement.blur(); return; } place(pi, e); }; }

  // look for "Name:", "Date:", "Signature:" (and the Thai ลายมือชื่อ / วันที่ / ชื่อ) in the PDF's own text and suggest the name, today's date and the saved signature next to them
  const suggest = async () => {
    const LAB = /(?:\b(?:full\s+name|your\s+name|student\s+name|name|date|signature|signed|sign\s+here|sign)\b|ลายมือชื่อ|ลงชื่อ|วันที่|ชื่อ(?:-?(?:นามสกุล|สกุล))?)\s*[:：]?/gi;
    const kindOf = (w) => /signature|sign|ลายมือชื่อ|ลงชื่อ/i.test(w) ? 'sig' : /date|วันที่/i.test(w) ? 'date' : 'name';
    let natural = null; if (imgUrl) natural = await new Promise((ok) => { const im = new Image(); im.onload = () => ok([im.naturalWidth, im.naturalHeight]); im.onerror = () => ok(null); im.src = imgUrl; });
    const found = {}; const myName = names[S.user.id] || '';
    for (let n = 1; n <= pdf.numPages; n++) { const pg = await pdf.getPage(n), vp = pg.getViewport({ scale: 1.6 }), tc = await pg.getTextContent();
      for (const it of tc.items) { if (!it.str || !it.transform) continue; const str = it.str; LAB.lastIndex = 0; let m;
        while ((m = LAB.exec(str))) { const rest = str.slice(m.index + m[0].length).trim(), colon = /[:：]/.test(m[0]);
          if (!(colon || rest === '' || /^[_.\-…\s]/.test(rest))) continue;            // a label, not a word inside a sentence
          const k = kindOf(m[0]); if (found[k] && k !== 'sig') continue;
          const [bx, by] = vp.convertToViewportPoint(it.transform[4], it.transform[5]), wpx = (it.width || 0) * vp.scale;
          const x0 = (bx + wpx * ((m.index + m[0].length) / Math.max(1, str.length)) + 8) / vp.width, base = by / vp.height, ratio = vp.width / vp.height;
          const fs = clamp((it.height || 10) * vp.scale / vp.width, 0.014, 0.04);
          if (k === 'sig') { if (!natural && imgUrl) continue; const w = 0.22, h = natural ? w * natural[1] / natural[0] * ratio : 0.06; found.sig = { p: n - 1, t: 'sig', x: clamp(x0 + w / 2, 0, 1), y: clamp(base - h / 2 + 0.005, 0, 1), w }; }
          else found[k] = { p: n - 1, t: 'text', x: clamp(x0, 0, 1), y: clamp(base - 0.9 * fs * ratio, 0, 1), fs, s: k === 'date' ? FSg.formatDate(new Date(), dfmt) : myName, date: k === 'date' };
        } } }
    for (const k of ['sig', 'name', 'date']) if (found[k] && (found[k].t !== 'text' || found[k].s)) ghosts.push(found[k]);
    if (ghosts.length) repaint();
  };
  suggest().catch((e) => console.warn('suggestions failed', e));
  // placing: a real click would move focus away from the new text box a moment later, so stop that default
  pagesBox.addEventListener('mousedown', (e) => { if ((tool !== 'select' || justPlaced) && !e.target.closest('.fs-it')) e.preventDefault(); });
  setTool('select'); setSel(-1); paintQuick(); $q('fs-redraw').onclick = () => { setTool('select'); showPad(); };
  $q('fs-done').onclick = () => setSel(-1);
  // the page behind must never scroll: block one-finger drags that cannot scroll the sheet itself (Gap 3 Dec)
  const dlgEl = document.getElementById('dlg'); const lockMove = (e) => { if (e.touches.length > 1 || !dlgEl || !dlgEl.querySelector('.fs')) return; const sc = e.target.closest && e.target.closest('.fs-pages'); if (!sc || (sc.scrollHeight <= sc.clientHeight + 1 && sc.scrollWidth <= sc.clientWidth + 1)) e.preventDefault(); };
  if (dlgEl && !dlgEl._fsLock) { dlgEl._fsLock = true; dlgEl.addEventListener('touchmove', lockMove, { passive: false }); }
  $q('fs-gall').onclick = () => { for (const g of [...ghosts]) if (!acceptGhost(g)) break; repaint(); };
  $q('fs-gnone').onclick = () => { ghosts.length = 0; repaint(); };
  for (let n = 1; n <= pdf.numPages; n++) { const pg = await pdf.getPage(n), vp = pg.getViewport({ scale: 1.6 }), { cv } = pageEls[n - 1]; cv.width = vp.width; cv.height = vp.height; cv.style.aspectRatio = vp.width + ' / ' + vp.height;
    await pg.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise; if (!dlg.open) return; }

  $q('fs-save').onclick = () => guard(async () => {
    const btn = $q('fs-save'); const real = items.filter(i => i.t !== 'text' || /\S/.test(i.s));
    if (!real.length && !confirm('Nothing has been placed on the PDF. Send it back unchanged?')) return;
    btn.disabled = true; btn.textContent = 'Sending…';
    try {
      const fontBytes = new Uint8Array(await (await fetch('vendor/Sarabun-Regular.ttf')).arrayBuffer());
      await document.fonts.load('20px Sarabun', 'ก');
      const raster = async (ln, size, drop) => { const K = 4, c = document.createElement('canvas'), x = c.getContext('2d'); x.font = `${size * K}px Sarabun`;
        const w = x.measureText(ln).width; c.width = Math.ceil(w) + 4; const padPx = Math.ceil(0.5 * size * K); c.height = Math.ceil(FSg.LINE * size * K) + padPx; x.font = `${size * K}px Sarabun`; x.fillStyle = '#0d0d1a'; x.textBaseline = 'alphabetic';
        x.fillText(ln, 0, drop * size * K + padPx);
        const png = new Uint8Array(await (await new Promise(ok => c.toBlob(ok, 'image/png'))).arrayBuffer()); return { png, w: c.width / K, pad: padPx / K }; };
      const out = await FSg.stamp(window.PDFLib, window.fontkit, bytes, real, { fontBytes, raster, sigBytes: img ? new Uint8Array(img) : null }), path = `${r.requester_id}/${r.id}/signed.pdf`;
      await sb.storage.from('signatures').remove([path]);
      must(await sb.storage.from('signatures').upload(path, new Blob([out], { type: 'application/pdf' }), { contentType: 'application/pdf' }));
      must(await sb.from('signature_requests').update({ status: 'signed', signed_path: path, signed_name: r.file_name.replace(/\.pdf$/i, '') + ' (signed).pdf', signed_at: new Date().toISOString() }).eq('id', r.id));
      dirty = false; dlg.close(); flash('Filled, signed and sent back ✅'); render();
    } finally { btn.disabled = false; btn.textContent = 'Send'; }
  });
}

// Red counts on the bottom bar: tasks waiting on me, unread chat, unseen news (at most one check every 15 s)
async function refreshBadges() {
  if (preview() || !S.user || (S.bdAt && Date.now() - S.bdAt < 15000)) return;
  S.bdAt = Date.now();
  try {
    const [d, subs, un, seen, ann] = await Promise.all([loadTasks(), sb.from('submissions').select('part_id').eq('member_id', S.user.id), sb.rpc('channel_unread'),
      sb.rpc('my_seen_ids'), sb.from('announcements').select('id,author_id')]);
    const done = new Set((subs.data || []).map(x => x.part_id));
    const tasks = d.tasks.filter(t => t.status === 'open' && assignedToMe(t, d) && d.parts.some(p => p.task_id === t.id && !done.has(p.id))).length;
    const chat = (un.data || []).reduce((n, r) => n + Number(r.unread || 0), 0);
    const seenIds = new Set(seen.data || []);
    const news = (ann.data || []).filter(a => !seenIds.has(a.id) && a.author_id !== S.user.id).length;
    // Projects: cards that are mine, open and not done; members only (Gap 3 Dec: his own cards would keep a permanent number on his tab)
    const projects = isAdmin() ? 0 : d.tasks.filter(t => t.project_id && t.status === 'open' && !t.done_at && t.owner_id === S.user.id
      && !(d.parts.some(p => p.task_id === t.id) && d.parts.filter(p => p.task_id === t.id).every(p => done.has(p.id)))).length;
    const bd = { tasks, projects, chat, news };
    if (JSON.stringify(bd) !== JSON.stringify(S.bd)) {
      S.bd = bd;
      document.querySelectorAll('#bar [data-tab]').forEach(b => { b.querySelector('.tab-badge')?.remove(); const n = bd[b.dataset.tab];
        if (n) (b.querySelector('.ic') || b).insertAdjacentHTML('beforeend', `<span class="tab-badge">${n > 99 ? '99+' : n}</span>`); });
    }
  } catch (e) { /* badges are a nicety; never break the page */ }
}
setInterval(() => { S.bdAt = 0; refreshBadges(); }, 60000);
// Gap's join-request approval used to appear only after a refresh (Gap 2 Dec): the admin's page now checks for waiting requests every 20 s and when the tab comes back
async function checkPending() {
  if (preview() || !S.user || !isAdmin() || document.hidden) return;
  try {
    const { data } = await sb.from('members').select('id').eq('status', 'pending'); const n = (data || []).length;
    if (S.pendN !== n) {
      const grew = S.pendN !== undefined && n > S.pendN; S.pendN = n;
      if (document.getElementById('people')) guard(renderPeople);
      if (grew) flash(n === 1 ? 'Someone is waiting for your approval: see People' : `${n} people are waiting for your approval: see People`);
    }
  } catch (e) { /* a nicety; never break the page */ }
  try {   // refused sign-ins waiting for Allow / Dismiss (Settings > Admin)
    const r = must(await sb.rpc('admin_signup_requests')).length;
    if (S.reqN !== r) { const grew = S.reqN !== undefined && r > S.reqN; S.reqN = r; paintPeopleBadge(); if (grew) { if (document.getElementById('people')) guard(renderPeople); } if (grew) flash(r === 1 ? 'Someone tried to sign in and was refused: Settings > Admin to allow them' : `${r} sign-in requests are waiting: Settings > Admin`); }
  } catch (e) { /* a nicety */ }
  paintPeopleBadge();
}
// Red bubble on the 👥 button, visible from the first page: join requests + refused sign-ins waiting for the admin (Gap 3 Dec)
function paintPeopleBadge() {
  const b = document.getElementById('pp'); if (!b) return;
  b.querySelector('.tab-badge')?.remove();
  const n = isAdmin() && !preview() ? (S.pendN || 0) + (S.reqN || 0) : 0;
  if (n) { b.insertAdjacentHTML('beforeend', `<span class="tab-badge pp-badge" aria-label="${n} waiting for you">${n > 99 ? '99+' : n}</span>`); b.title = `People: ${n} waiting for you`; } else b.title = 'People';
}
setInterval(checkPending, 20000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkPending(); });

// Bugs and suggestions: a to-do list. Members add; nobody ticks in the app; the AI ticks and writes what was done (scripts/feedback.js).
async function viewFeedback(g, my) {
  const items = must(await sb.from('feedback_items').select('*').eq('group_id', g.id).order('created_at'));
  const names = Object.fromEntries(must(await sb.from('members').select('id,name')).map(m => [m.id, m.name]));
  if (my !== S.seq) return;
  const open = items.filter(i => i.status === 'open'), done = items.filter(i => i.status === 'done').reverse();
  // Notion-style: one line per item, tap to open the full text and the AI's note (Gap 2 Dec)
  const row = (i) => `<details class="fb-row ${i.status}"><summary><span class="fb-dot ${i.status}"></span><span class="chip">${i.kind}</span><span class="bug-text">${esc(i.body)}</span><span class="dim bug-who">${esc((names[i.author_id] || '?').split(/\s+/)[0])}</span></summary>
    <div class="fb-open"><div class="bug-body">${esc(i.body)}</div><div class="dim">${esc(names[i.author_id] || '?')} · ${fmt(i.created_at)}</div>
      ${i.status === 'done' ? `<div class="fb-res"><b>✅ Done ${fmt(i.resolved_at)}</b><pre class="text">${esc(i.resolution)}</pre></div>` : '<div class="dim">Waiting for the AI to pick it up</div>'}
      ${isAdmin() || (i.author_id === S.user.id && i.status === 'open') ? `<button class="small fb-del" data-id="${i.id}" title="Delete" aria-label="Delete">🗑 Delete</button>` : ''}</div></details>`;
  document.getElementById('fbpane').innerHTML = `<div class="pane-head"><button class="back" id="back" aria-label="Channels">‹</button><b>Bugs and suggestions</b><span class="dim">Add what you find. The AI ticks it off and says what it did.</span></div>
    <div class="fb-wrap">${done.length ? `<details class="fb-done"><summary>Done (${done.length})</summary>${done.map(row).join('')}</details>` : ''}
      ${open.length ? open.map(row).join('') : '<p class="dim">Nothing waiting. Add the first one below.</p>'}
      <div class="fb-add"><select id="fb-kind"><option value="bug">Bug</option><option value="suggestion">Suggestion</option></select>
        <textarea id="fb-body" maxlength="2000" rows="2" placeholder="What happened, or what would help?"></textarea><button class="primary" id="fb-send">Add</button></div></div>`;
  document.getElementById('back').onclick = () => { S.chatPane = 'list'; render(); };
  document.getElementById('fb-send').onclick = () => guard(async () => {
    const body = document.getElementById('fb-body').value.trim(); if (!body) throw new Error('Write what you found first.');
    must(await sb.from('feedback_items').insert({ group_id: g.id, kind: document.getElementById('fb-kind').value, body })); render();
  });
  document.querySelectorAll('.fb-del').forEach(b => b.onclick = () => guard(async () => {
    if (!confirm('Delete this item?')) return;
    must(await sb.from('feedback_items').delete().eq('id', b.dataset.id)); render();
  }));
}

// ---------- Icons instead of emoji in the interface (Yanida's #bugs suggestion, Gap 2 Dec 2026: "emojis all around is a bit odd") ----------
// Interface text keeps its emoji characters in the code; this swaps them for line icons (inline SVG, drawn in the current text colour) after every render.
// What people write (messages, news, reactions, the emoji picker, names) is never touched.
const P = (d) => `<path d="${d}"/>`;
const ICON_SVG = {
  check: P('M20 6 9 17l-5-5'), x: P('M18 6 6 18M6 6l12 12'), clock: '<circle cx="12" cy="12" r="10"/>' + P('M12 6v6l4 2'),
  clip: P('m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48'),
  folder: P('M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z'),
  crown: P('m2 4 3 12h14l3-12-6 7-4-7-4 7-6-7zm3 16h14'), eye: P('M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z') + '<circle cx="12" cy="12" r="3"/>',
  layers: P('m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z') + P('M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12') + P('M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17'),
  pencil: P('M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z'), image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/>' + P('m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21'),
  trash: P('M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'),
  shield: P('M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z'),
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/>' + P('M7 11V7a5 5 0 0 1 10 0v4'),
  doc: P('M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z') + P('M14 2v4a2 2 0 0 0 2 2h4M10 9H8M16 13H8M16 17H8'),
  file: P('M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z') + P('M14 2v4a2 2 0 0 0 2 2h4'),
  users: P('M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2') + '<circle cx="9" cy="7" r="4"/>' + P('M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75'),
  user: P('M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2') + '<circle cx="12" cy="7" r="4"/>',
  sliders: P('M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6'),
  tasks: P('m9 11 3 3L22 4') + P('M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11'),
  news: P('M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-2 2Zm0 0a2 2 0 0 1-2-2v-9c0-1.1.9-2 2-2h2M18 14h-8M15 18h-5M10 6h8v4h-8V6Z'),
  chat: P('M7.9 20A9 9 0 1 0 4 16.1L2 22Z'), horn: P('m3 11 18-5v12L3 14v-3z') + P('M11.6 16.8a3 3 0 1 1-5.8-1.6'),
  globe: '<circle cx="12" cy="12" r="10"/>' + P('M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z'),
  contrast: '<circle cx="12" cy="12" r="10"/>' + P('M12 18a6 6 0 0 0 0-12v12z'),
  film: '<rect x="2" y="2" width="20" height="20" rx="2.18"/>' + P('M7 2v20M17 2v20M2 12h20M2 7h5M2 17h5M17 17h5M17 7h5'),
  music: P('M9 18V5l12-2v13') + '<circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  archive: '<rect x="2" y="3" width="20" height="5" rx="1"/>' + P('M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8M10 12h4'),
  search: '<circle cx="11" cy="11" r="8"/>' + P('m21 21-4.3-4.3'), up: P('m5 12 7-7 7 7M12 19V5'),
  down: P('M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3'),
  link: P('M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71'),
  reply: P('M9 14 4 9l5-5M20 20v-7a4 4 0 0 0-4-4H4'),
  thread: P('M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2zM18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1'),
  sign: P('M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z'),
  alert: P('M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0zM12 9v4M12 17h.01'),
  cal: '<rect x="3" y="4" width="18" height="18" rx="2"/>' + P('M16 2v4M8 2v4M3 10h18'),
  bell: P('M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0'),
  bellOff: P('M8.7 3A6 6 0 0 1 18 8a21.3 21.3 0 0 0 .6 5M17 17H3s3-2 3-9a4.67 4.67 0 0 1 .3-1.7M10.3 21a1.94 1.94 0 0 0 3.4 0M2 2l20 20'),
  smile: '<circle cx="12" cy="12" r="10"/>' + P('M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01'),
};
const EMOJI_ICON = { '✅': 'check', '✓': 'check', '❌': 'x', '✕': 'x', '✖': 'x', '📎': 'clip', '📁': 'folder', '👑': 'crown', '👀': 'eye', '👁': 'eye', '🗂': 'layers',
  '✏': 'pencil', '⏳': 'clock', '⏰': 'clock', '🖼': 'image', '🗑': 'trash', '🛡': 'shield', '🔒': 'lock', '📝': 'doc', '👥': 'users', '👤': 'user', '⚙': 'sliders',
  '☑': 'tasks', '📰': 'news', '💬': 'chat', '📣': 'horn', '🌐': 'globe', '🌓': 'contrast', '📕': 'doc', '📘': 'doc', '📗': 'doc', '📙': 'doc', '🎬': 'film', '🎵': 'music',
  '🗜': 'archive', '📄': 'file', '🔍': 'search', '⬆': 'up', '⬇': 'down', '🔗': 'link', '↩': 'reply', '🧵': 'thread', '✍': 'sign', '🟧': 'alert', '⚠': 'alert', '📅': 'cal', '😊': 'smile', '🔔': 'bell', '🔕': 'bellOff' };
const EMO_RE = new RegExp('(' + Object.keys(EMOJI_ICON).join('|') + ')\\uFE0F?', 'g');
const icoSvg = (n) => `<svg class="ico" viewBox="0 0 24 24" width="1.1em" height="1.1em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_SVG[n]}</svg>`;
// interface parts only: buttons, headings, chips, file icons, status cells. Messages, news and reactions are people's own words.
const ICO_SEL = 'button:not(.rx-chip):not([data-e]):not([data-pick]):not(.rx-pick button), h1, h2, h3, summary, .chip, .dv-ic, .ic, td.cell, .pflag, span[class^="s-"], .legend, .m-file a, a.flink, .prev-ic, .tr-ic, .dim, .mi';
function iconify(root = document.body) {
  const els = [...(root.matches && root.matches(ICO_SEL) ? [root] : []), ...root.querySelectorAll(ICO_SEL)];
  for (const el of els) {
    if (el.closest('textarea, .emoji-pop, .rx, .rx-pick') || (el.closest('.m-body') && !el.matches('a.flink'))) continue;
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), hits = [];
    for (let n = w.nextNode(); n; n = w.nextNode()) { EMO_RE.lastIndex = 0; if (EMO_RE.test(n.nodeValue)) hits.push(n); }
    for (const n of hits) {
      const holder = document.createElement('span'); holder.innerHTML = esc(n.nodeValue).replace(EMO_RE, (_, e) => icoSvg(EMOJI_ICON[e]));
      n.replaceWith(...holder.childNodes);
    }
  }
}
let icoQueued = false;
function startIcons() {
  new MutationObserver(() => { if (icoQueued) return; icoQueued = true; requestAnimationFrame(() => { icoQueued = false; iconify(); }); }).observe(document.body, { childList: true, subtree: true });
  iconify();
}

// ---------- boot ----------
startIcons();
sb.auth.getSession().then(({ data }) => data.session ? guard(() => start(data.session.user)) : signedOut());
sb.auth.onAuthStateChange((ev, s) => { if (ev === 'SIGNED_IN' && s && (!S.user || S.user.id !== s.user.id)) guard(() => start(s.user)); });

// Row 15b front end: bell list, phone notifications (web push), settings, deadline-move requests, signature snooze, weekend check.
// Loaded after app.js (shares its globals: S, sb, esc, guard, must, dialog, fmt, render ...). Rules: "Lab Portal — Notifications (row 15b).md".
// Until Gap OKs the wording (WORDING_APPROVED), only an admin sees the bell list; students see nothing, and the database sends them nothing.
const WORDING_APPROVED = true;   // Gap OK'd all 12 wordings, 3 Dec
const NKIND = {
  submission: ['📥', 'New submission to check'], signature: ['✍️', 'Document waiting for your signature'], signature_nudge: ['✍️', 'Still waiting for your signature'],
  mention: ['💬', 'You were mentioned in chat'], news_mention: ['📰', 'You were mentioned in News'], chat: ['💬', 'New messages in this chat'], assigned: ['📝', 'New task for you'], reminder: ['⏰', 'You have a task due tomorrow'], late: ['⚠️', 'A task is overdue'],
  escalation: ['⚠️', 'A task is still overdue'], move_request: ['📅', 'Deadline move requested'], move_decision: ['📅', 'Your deadline request was answered'], checked: ['✅', 'Your submission was checked'],
};
const wasOn = () => { try { return localStorage.getItem('pushOn') === '1'; } catch { return false; } };
const NOTE = { list: [], prefs: null, ch: null, ready: false, pending: null };
const noteVisible = () => !!S.me && S.me.status === 'active' && (WORDING_APPROVED || S.me.role === 'admin');
const b64uBytes = (s) => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), c => c.charCodeAt(0));

// ---------- weekend check (Gap, 3 Dec: "this is a weekend, are you sure?" before saving a weekend deadline) ----------
// `values` are Bangkok-time strings: 'YYYY-MM-DD' or 'YYYY-MM-DDTHH:MM'. Returns false when the person says no.
function weekendOk(values) {
  const day = (v) => new Date(String(v).slice(0, 10) + 'T00:00:00Z').getUTCDay();
  const bad = values.filter(v => v && [0, 6].includes(day(v)));
  return !bad.length || confirm('This deadline falls on a weekend (' + bad.map(v => new Date(String(v).slice(0, 10) + 'T00:00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'short' })).join(', ') + '). Are you sure?');
}

// ---------- start-up ----------
async function notifyInit() {
  if (!S.me || S.me.status !== 'active') return;
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { scope: './' }).catch(() => {});   // push-only worker: no caching
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.open) notifyOpenUrl(e.data.open); });
  await loadNotePrefs();
  if (noteVisible()) { await loadNotes(); subscribeNotes(); }
  paintBell();
  await pushHealth();
  const q = new URLSearchParams(location.search).get('open');
  if (q) { history.replaceState(null, '', location.pathname); notifyGo(q); }
}
const notifyOpenUrl = (url) => { try { const q = new URL(url, location.href).searchParams.get('open'); if (q) notifyGo(q); } catch {} };

async function loadNotePrefs() { try { NOTE.prefs = (await sb.from('notification_prefs').select('*').eq('member_id', S.user.id).maybeSingle()).data || null; } catch { NOTE.prefs = null; } }
async function loadNotes() {
  try { NOTE.list = must(await sb.from('notifications').select('id,kind,title,target,created_at,read_at').order('created_at', { ascending: false }).limit(40)); } catch { NOTE.list = []; }
  paintBell();
}
function subscribeNotes() {
  if (NOTE.ch) sb.removeChannel(NOTE.ch);
  NOTE.ch = sb.channel('notes-' + S.user.id, { config: { private: true } }).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: 'member_id=eq.' + S.user.id }, () => loadNotes())
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'notifications' }, () => loadNotes()).subscribe();   // a notice cleared because its task is done (the filter cannot be used on a delete)
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.user) { loadNotes(); pushHealth(); } });
}

// ---------- the bell ----------
const unreadN = () => NOTE.list.filter(n => !n.read_at).length;
function paintBell() {
  let box = document.getElementById('bell');
  if (!box) { box = document.createElement('span'); box.id = 'bell'; box.className = 'bell-wrap'; const a = document.getElementById('acct'); if (!a) return; a.parentNode.insertBefore(box, a); }
  if (!noteVisible()) { box.innerHTML = ''; return; }
  const n = unreadN();
  box.innerHTML = `<button class="bell-btn" id="bell-btn" aria-label="Notifications${n ? ', ' + n + ' unread' : ''}" aria-haspopup="true" title="Notifications"><span aria-hidden="true">🔔</span>${n ? `<span class="bell-badge">${n > 99 ? '99+' : n}</span>` : ''}</button><div class="bell-menu" id="bell-menu" hidden></div>`;
  document.getElementById('bell-btn').onclick = (e) => { e.stopPropagation(); const m = document.getElementById('bell-menu'); if (!m.hidden) return (m.hidden = true); fillBell(); m.hidden = false; };
  document.getElementById('bell-menu').onclick = (e) => e.stopPropagation();
}
document.addEventListener('click', () => { const m = document.getElementById('bell-menu'); if (m) m.hidden = true; });
function fillBell() {
  const m = document.getElementById('bell-menu'), on = pushState();
  m.innerHTML = `<div class="bell-head"><b>Notifications</b>${unreadN() ? '<button class="small" id="bell-read">Mark all read</button>' : ''}</div>
    ${on === 'off' && LAB.vapidKey ? '<div class="bell-push"><button class="small primary" id="bell-enable">🔔 Get notifications on this phone</button></div>' : ''}
    ${on === 'ios-install' ? '<p class="dim bell-push">To get notifications on an iPhone: tap Share, then “Add to Home Screen”, and open the portal from there.</p>' : ''}
    <ul class="bell-list">${NOTE.list.length ? NOTE.list.map(n => { const k = NKIND[n.kind] || ['🔔', 'Update'];
      return `<li><button class="bell-item ${n.read_at ? '' : 'unread'}" data-bn="${n.id}"><span class="bi">${k[0]}</span><span><b>${esc(n.title)}</b><br><span class="dim">${esc(k[1])} · ${fmt(n.created_at)}</span></span></button></li>`; }).join('')
      : '<li class="dim" style="padding:10px">Nothing yet.</li>'}</ul>
    <p class="bell-foot"><button class="small" id="bell-set">Notification settings</button></p>`;
  const r = document.getElementById('bell-read'); if (r) r.onclick = () => guard(markAllRead);
  const e = document.getElementById('bell-enable'); if (e) e.onclick = () => guard(async () => { await enablePush(); fillBell(); flash('Notifications are on for this phone.'); });
  document.getElementById('bell-set').onclick = () => { m.hidden = true; guard(() => openSettings('notifications')); };
  m.querySelectorAll('[data-bn]').forEach(b => b.onclick = () => { const n = NOTE.list.find(x => x.id === b.dataset.bn); m.hidden = true; if (n && !n.read_at) { n.read_at = new Date().toISOString(); sb.rpc('mark_notifications_read').then(() => {}); paintBell(); } if (n && n.target) notifyGo(n.target); });
}
async function markAllRead() { must(await sb.rpc('mark_notifications_read')); NOTE.list.forEach(n => n.read_at = n.read_at || new Date().toISOString()); paintBell(); fillBell(); }

// ---------- where a tap goes ----------
async function notifyGo(target) {
  const [type, id] = String(target).split(':');
  if (!/^[0-9a-f-]{36}$/.test(id || '')) return;
  if (!S.me) { NOTE.pending = target; return; }
  // the page below is not ready until the target has loaded: block taps meanwhile (Gap, 3 Dec: he could press things during the delay)
  const busy = document.createElement('div'); busy.id = 'busy'; busy.innerHTML = '<span>Opening…</span>'; document.body.appendChild(busy);
  try { await guard(async () => {
    if (type === 'chan') { S.tab = 'chat'; S.chan = id; S.compose = null; render(); }
    else if (type === 'sig') {   // the request itself: the admin lands straight in the fill-and-sign screen for that PDF; anyone else on the Signatures list
      S.tab = 'tasks'; S.compose = null; render(); scrollTo(0, 0);
      const r = (await sb.from('signature_requests').select('*').eq('id', id).maybeSingle()).data;
      if (r && r.status === 'pending' && isAdmin()) {
        const names = Object.fromEntries(must(await sb.from('members').select('id,name')).map(m => [m.id, m.name]));
        await sigSign(r, names);
      }
    }
    else if (type === 'moves') await moveDecisionDialog(id);
    else if (type === 'news') {   // a News post that named me: land on it
      S.tab = 'news'; S.compose = null; render(); await new Promise(res => setTimeout(res, 800));
      const el = document.querySelector(`[data-post="${id}"]`);
      if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('pulse'); setTimeout(() => el.classList.remove('pulse'), 2500); }
    }
    else if (type === 'task') {
      const d = await loadProjects();
      if (d.tasks.some(t => t.id === id)) { S.tab = 'projects'; S.compose = null; render(); await openCard(id, d); }
      else { S.tab = 'tasks'; S.taskView = 'mine'; S.compose = null; render(); }
    }
  }); } finally { busy.remove(); }
}

// ---------- phone notifications (web push) ----------
const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
// 'unsupported' | 'ios-install' | 'blocked' | 'off' | 'on'
function pushState() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return isIos() && !standalone() ? 'ios-install' : 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  return NOTE.hasSub ? 'on' : 'off';
}
async function currentSub() { try { const reg = await navigator.serviceWorker.ready; return await reg.pushManager.getSubscription(); } catch { return null; } }
async function savePush(sub) {
  const j = sub.toJSON();
  must(await sb.rpc('save_push_subscription', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_ua: navigator.userAgent.slice(0, 300) }));
  NOTE.hasSub = true; try { localStorage.setItem('pushOn', '1'); } catch {}
  if (NOTE.prefs) NOTE.prefs.push_lost_at = null;
}
async function enablePush() {   // must run from a tap (Apple requires it)
  if (!LAB.vapidKey) throw new Error('Phone notifications are not set up on this copy of the portal yet.');
  const st = pushState();
  if (st === 'ios-install') throw new Error('On iPhone: tap Share, then “Add to Home Screen”, and open the portal from there first.');
  if (st === 'unsupported') throw new Error('This browser cannot receive notifications.');
  if (st === 'blocked') throw new Error('Notifications are blocked for this site. Allow them in your phone settings, then try again.');
  const reg = await navigator.serviceWorker.register('sw.js', { scope: './' }); await navigator.serviceWorker.ready;
  if (await Notification.requestPermission() !== 'granted') throw new Error('Notifications were not allowed.');
  const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uBytes(LAB.vapidKey) });
  await savePush(sub); paintBanner();
}
// On every open: if this phone had notifications on, make sure the subscription is alive and saved under THIS person (silent, no prompt).
async function pushHealth() {
  if (!LAB.vapidKey || !('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return paintBanner();
  let sub = await currentSub();
  if (!sub && Notification.permission === 'granted' && NOTE.prefs && NOTE.prefs.push_lost_at) {   // lost on the server side: quietly make a new one
    try { sub = await (await navigator.serviceWorker.ready).pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uBytes(LAB.vapidKey) }); } catch {}
  }
  if (sub) { try { await savePush(sub); } catch { NOTE.hasSub = false; } } else NOTE.hasSub = false;
  paintBanner();
}
function paintBanner() {
  let el = document.getElementById('push-banner');
  const lost = (NOTE.prefs && NOTE.prefs.push_lost_at) || (!NOTE.hasSub && wasOn() && Notification.permission === 'granted');
  if (!lost || NOTE.hasSub || pushState() === 'unsupported' || pushState() === 'ios-install') { if (el) el.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'push-banner'; el.className = 'msg'; $app.prepend(el); }
  el.innerHTML = 'Notifications on this phone have stopped working. <button class="small primary" id="pb-on">Turn them back on</button>';
  document.getElementById('pb-on').onclick = () => guard(async () => { await enablePush(); flash('Notifications are back on.'); });
}
async function notifyForgetDevice() {   // sign-out: this phone stops getting this person's notifications
  try { const sub = await currentSub(); if (sub) { await sb.from('push_subscriptions').delete().eq('endpoint', sub.endpoint); await sub.unsubscribe(); } } catch {}
  try { localStorage.removeItem('pushOn'); } catch {}
  NOTE.hasSub = false; NOTE.list = []; NOTE.prefs = null; if (NOTE.ch) { sb.removeChannel(NOTE.ch); NOTE.ch = null; }
  const b = document.getElementById('bell'); if (b) b.innerHTML = '';
}

// ---------- settings tab ----------
async function settingsNotifications(main) {
  await loadNotePrefs(); const sub = await currentSub(); NOTE.hasSub = !!sub;
  const p = NOTE.prefs || { tz: 'Asia/Bangkok', quiet_start: '17:00', quiet_end: '08:00', weekends: true };
  const zones = (Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : ['Asia/Bangkok']).filter(z => z); if (!zones.includes(p.tz)) zones.unshift(p.tz);
  const st = pushState();
  main.innerHTML = `<h2>Notifications</h2>
    <p class="dim">The bell at the top lists what happened. Phone notifications are optional; without them you only see the bell and its red number.</p>
    <p>Phone notifications: <b>${{ on: 'on for this phone', off: 'off', blocked: 'blocked in your phone settings', unsupported: 'not available in this browser', 'ios-install': 'needs the Home Screen app (Share → Add to Home Screen)' }[st]}</b>
      ${st === 'off' && LAB.vapidKey ? ' <button class="small primary" id="ns-on">Turn on</button>' : ''}${st === 'on' ? ' <button class="small" id="ns-off">Turn off on this phone</button>' : ''}</p>
    <h3>Quiet hours</h3>
    <p class="dim">Nothing is sent to your phone during quiet hours. It waits, and you get one short message when quiet hours end.</p>
    <label><input type="checkbox" id="ns-qon" ${String(p.quiet_start).slice(0, 5) === String(p.quiet_end).slice(0, 5) ? '' : 'checked'}> Use daily quiet hours (untick to get messages at any hour)</label>
    <label>Quiet from</label><input type="time" id="ns-qs" value="${String(p.quiet_start).slice(0, 5) === String(p.quiet_end).slice(0, 5) ? '17:00' : String(p.quiet_start).slice(0, 5)}">
    <label>Quiet until</label><input type="time" id="ns-qe" value="${String(p.quiet_start).slice(0, 5) === String(p.quiet_end).slice(0, 5) ? '08:00' : String(p.quiet_end).slice(0, 5)}">
    <label><input type="checkbox" id="ns-we" ${p.weekends ? 'checked' : ''}> Quiet all weekend (Saturday and Sunday)</label>
    <label>Your time zone</label><select id="ns-tz">${zones.map(z => `<option ${z === p.tz ? 'selected' : ''}>${esc(z)}</option>`).join('')}</select>
    <p><button class="primary" id="ns-save">Save</button></p>`;
  const on = document.getElementById('ns-on'); if (on) on.onclick = () => guard(async () => { await enablePush(); settingsNotifications(main); });
  const off = document.getElementById('ns-off'); if (off) off.onclick = () => guard(async () => { await notifyForgetDevice(); settingsNotifications(main); });
  const qsync = () => { const q = document.getElementById('ns-qon').checked; document.getElementById('ns-qs').disabled = !q; document.getElementById('ns-qe').disabled = !q; }; document.getElementById('ns-qon').onchange = qsync; qsync();
  document.getElementById('ns-save').onclick = () => guard(async () => {
    const qon = document.getElementById('ns-qon').checked;
    const row = { tz: document.getElementById('ns-tz').value, quiet_start: qon ? document.getElementById('ns-qs').value : '00:00', quiet_end: qon ? document.getElementById('ns-qe').value : '00:00', weekends: document.getElementById('ns-we').checked };
    if (!row.quiet_start || !row.quiet_end) throw new Error('Please set both times.');
    if (NOTE.prefs) must(await sb.from('notification_prefs').update(row).eq('member_id', S.user.id)); else must(await sb.from('notification_prefs').insert({ member_id: S.user.id, ...row }));
    await loadNotePrefs(); flash('Saved.');
  });
}

// ---------- deadline-move requests ----------
function moveRequestDialog(partId, current) {
  dialog(`<h2>Ask to move this deadline</h2><p class="dim">Now: ${fmt(current)}. ${S.me.role === 'admin' ? '' : 'Your request goes to the lead of this project (or to Gap if there is none).'}</p>
    <label>New deadline (Bangkok time)</label><input type="datetime-local" id="mv-when" value="${toLocalInput(new Date(new Date(current).getTime() + 7 * 864e5))}">
    <label>Why do you need more time?</label><textarea id="mv-why" maxlength="1000" rows="3"></textarea>
    <p><button class="primary" id="mv-send">Send request</button></p>`);
  document.getElementById('mv-send').onclick = () => guard(async () => {
    const when = document.getElementById('mv-when').value, why = document.getElementById('mv-why').value.trim();
    if (!when) throw new Error('Pick the new deadline.'); if (why.length < 3) throw new Error('Please say why.');
    if (!weekendOk([when])) return;
    must(await sb.from('deadline_move_requests').insert({ part_id: partId, requester_id: S.user.id, reason: why, requested_deadline: fromLocalInput(when) }));
    document.getElementById('dlg').close(); flash('Request sent.');
  });
}
async function moveDecisionDialog(rid) {
  const r = (await sb.from('deadline_move_requests').select('*').eq('id', rid).maybeSingle()).data;
  if (!r) return flash('This request is no longer available.', true);
  const [part, who] = await Promise.all([sb.from('task_parts').select('title,deadline,tasks(title)').eq('id', r.part_id).maybeSingle(), sb.from('members').select('name').eq('id', r.requester_id).maybeSingle()]);
  const pt = part.data || {}, name = (who.data || {}).name || 'A student';
  dialog(`<h2>Deadline move requested</h2><p><b>${esc(name)}</b> asks to move <b>${esc((pt.tasks || {}).title || 'a task')}</b>${pt.title ? ' › ' + esc(pt.title) : ''}</p>
    <p>From ${pt.deadline ? fmt(pt.deadline) : '?'}<br>To <b>${fmt(r.requested_deadline)}</b></p><blockquote class="text">${esc(r.reason)}</blockquote>
    ${r.status === 'pending' ? '<p><button class="primary" id="dm-yes">Approve</button> <button id="dm-no">Refuse</button></p>' : `<p class="chip">${r.status}</p>`}`);
  const decide = (ok) => guard(async () => { must(await sb.rpc('decide_move_request', { rid, approve: ok })); document.getElementById('dlg').close(); flash(ok ? 'Approved: the deadline is moved.' : 'Refused.'); render(); });
  const y = document.getElementById('dm-yes'); if (y) { y.onclick = () => decide(true); document.getElementById('dm-no').onclick = () => decide(false); }
}

// ---------- signature snooze ("Not signing this now, move it", default 2 days) ----------
function snoozeDialog(sid) {
  dialog(`<h2>Not signing this now</h2><p class="dim">You will be reminded again on the date below.</p>
    <label>Remind me on (Bangkok time)</label><input type="datetime-local" id="sn-when" value="${toLocalInput(new Date(Date.now() + 2 * 864e5))}">
    <p><button class="primary" id="sn-go">Move it</button></p>`);
  document.getElementById('sn-go').onclick = () => guard(async () => {
    const v = document.getElementById('sn-when').value; if (!v) throw new Error('Pick a date.');
    if (!weekendOk([v])) return;
    must(await sb.rpc('snooze_signature', { sid, until: fromLocalInput(v) })); document.getElementById('dlg').close(); flash('Moved.'); render();
  });
}
document.addEventListener('click', (e) => {
  const m = e.target.closest('[data-move]'), s = e.target.closest('[data-sg-snooze]');
  if (m) { e.preventDefault(); moveRequestDialog(m.dataset.move, m.dataset.dl); }
  if (s) { e.preventDefault(); snoozeDialog(s.dataset.sgSnooze); }
});

// ---------- mute a chat (v1.1, Gap 3-4 Dec): for a chosen time, or until you unmute. Mentions still reach you. Database: mute_channel / unmute_channel (migration cm1) ----------
const chatMutedNow = (ch) => { const m = S.chat?.mutes; return !!m && ch in m && (m[ch] === null || new Date(m[ch]).getTime() > Date.now()); };
function chatMuteDialog(ch) {
  const C = S.chat, name = C.chans.find(c => c.id === ch)?.name || 'this chat', now = chatMutedNow(ch);
  const set = (mins) => guard(async () => {
    must(await sb.rpc('mute_channel', { p_channel: ch, p_minutes: mins }));
    C.mutes[ch] = mins === null ? null : new Date(Date.now() + mins * 60000).toISOString();
    document.getElementById('dlg').close(); flash(mins === null ? 'Muted until you unmute.' : 'Muted.'); render();
  });
  dialog(`<h2>Notifications for # ${esc(name)}</h2>
    ${now ? `<p>${C.mutes[ch] === null ? 'Muted until you turn it back on.' : 'Muted until ' + esc(fmt(C.mutes[ch])) + '.'} You are still told when someone mentions you.</p><p><button class="primary" id="mu-off">Turn notifications back on</button></p><hr>` : '<p class="dim">You get a notification when there are new messages here. Mute it for a while if you want quiet. You are still told when someone mentions you.</p>'}
    <div class="choose">${[['1 hour', 60], ['8 hours', 480], ['1 week', 10080], ['Until I turn it back on', null]].map(([l, m]) => `<button data-mu="${m === null ? '' : m}"><span><b>${esc(l)}</b></span></button>`).join('')}</div>
    <label>Or for a time you choose</label><div style="display:flex;gap:8px"><input id="mu-n" type="number" min="1" max="365" value="2" style="width:80px"><select id="mu-u"><option value="60">hours</option><option value="1440">days</option></select><button id="mu-go">Mute</button></div>`);
  document.querySelectorAll('[data-mu]').forEach(b => b.onclick = () => set(b.dataset.mu === '' ? null : +b.dataset.mu));
  document.getElementById('mu-go').onclick = () => { const n = Math.floor(+document.getElementById('mu-n').value), u = +document.getElementById('mu-u').value; if (!(n >= 1) || n * u > 525600) return flash('Choose between 1 hour and 1 year.', true); set(n * u); };
  const off = document.getElementById('mu-off'); if (off) off.onclick = () => guard(async () => { must(await sb.rpc('unmute_channel', { p_channel: ch })); delete C.mutes[ch]; document.getElementById('dlg').close(); flash('Notifications are back on.'); render(); });
}

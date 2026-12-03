// Getting-started checklist (row 20, Gap 3 Dec 2026). A card at the top of My tasks: five steps so the portal feels familiar.
// It is NOT a task: no project, deadline, reminder or grid row. The database decides who sees it and which steps already tick by themselves
// (getting_started / mark_getting_started, migration gs1). This file only draws it. Loaded after app.js and notify.js (uses their helpers).
'use strict';
const GS_SIGN = 'Written by AI, approved by Aj Gap.';
const GS_WELCOME = 'Welcome to the lab';   // title of the example file in Files (whole lab) that step 4 asks them to open
const GS_STEPS = [
  { k: 'profile', title: 'Fill in your personal information', hint: 'Your name, a nickname, a photo, anything you want the lab to know. You choose who sees what.', go: 'Open Settings' },
  { k: 'hello', title: 'Say hello in Chat', hint: 'Open Chat, go to General and say hello to everyone.', go: 'Go to Chat' },
  { k: 'practice', title: 'Try a practice task', hint: 'Most tasks ask you to attach a file and say what it is. Try it: pick any file from your device, describe it, press Submit. This one is only practice. The file is not uploaded and nobody is notified.' },
  { k: 'file', title: 'Open the Welcome file', hint: `Open Files, find “${GS_WELCOME}” and open it. It explains how the lab uses the portal.`, go: 'Go to Files' },
  { k: 'phone', title: 'Get notifications on your phone', hint: 'Optional. Your phone tells you when a task or message needs you.' },
];
const GS_WHO = { auto: 'ticked by the portal', self: 'ticked by you', skipped: 'skipped' };
const gsDemo = () => ({ eligible: true, finished: false, steps: GS_STEPS.map(s => ({ step: s.k, state: 'todo', how: null, at: null, note: null })) });
const gsOneDone = (s) => s.state !== 'todo';

async function gsLoad() {
  if (typeof preview === 'function' && preview()) return gsDemo();   // "View as student" shows what a new member sees; nothing is saved
  return must(await sb.rpc('getting_started'));
}

function gsCardHtml(g, { always } = {}) {
  const by = Object.fromEntries(g.steps.map(s => [s.step, s]));
  const doneN = g.steps.filter(s => s.state !== 'todo').length, unlocked = GS_STEPS.slice(0, 4).every(s => gsOneDone(by[s.k]));
  const row = (def, i) => {
    const s = by[def.k], done = s.state !== 'todo', locked = def.k === 'phone' && !unlocked && !done;
    const tick = s.state === 'skipped' ? '⏭' : done ? '✅' : locked ? '🔒' : '⬜';
    let act = '';
    if (!done && !locked) {
      if (def.k === 'practice') act = `<label class="dim" for="gs-pf">1. Attach any file (a photo, a PDF, anything)</label><input type="file" id="gs-pf"><label class="dim" for="gs-pr" style="display:block;margin-top:6px">2. Describe it in a sentence</label><textarea id="gs-pr" maxlength="300" rows="2"></textarea><p style="margin:6px 0 0"><button class="primary small" data-gs-practice>Submit</button></p>`;
      else if (def.k === 'phone') act = `<p style="margin:6px 0 0"><button class="primary small" data-gs-phone>Set it up</button> <button class="small" data-gs-skip>No thanks</button></p>`;
      else act = `<p style="margin:6px 0 0"><button class="primary small" data-gs-go="${def.k}">${def.go}</button> <button class="small" data-gs-did="${def.k}">I did it</button></p>`;
    }
    const meta = done ? `<span class="dim">${GS_WHO[s.how] || ''}${s.at ? ' · ' + fmt(s.at) : ''}</span>` : locked ? '<span class="dim">Opens after steps 1 to 4</span>' : '';
    const note = def.k === 'practice' && s.note ? `<p class="dim" style="margin:4px 0 0">You sent: ${esc(s.note)}</p>` : '';
    return `<div class="gs-step ${done ? 'done' : ''}"><span class="gs-tick" aria-hidden="true">${tick}</span><div class="gs-body"><b class="gs-title">${i + 1}. ${esc(def.title)}</b> ${meta}
      ${done || locked ? '' : `<p class="dim" style="margin:2px 0 0">${esc(def.hint)}</p>`}${note}${act}</div></div>`;
  };
  return `<div class="card gs" id="gs-card"><div class="gs-head"><h2>Getting started</h2><span class="dim">${doneN} of 5</span></div>
    <div class="gs-bar" aria-hidden="true"><i style="width:${doneN * 20}%"></i></div>
    ${always && g.finished ? '<p style="margin:10px 0 0">All done. Thank you! You can come back to this list any time from your account menu.</p>' : ''}
    ${GS_STEPS.map(row).join('')}<p class="dim gs-sign">${esc(GS_SIGN)}</p></div>`;
}

// The card for the top of My tasks: nothing when this person has no checklist or has finished it.
async function gsCard() {
  let g; try { g = await gsLoad(); } catch (e) { console.error(e); return ''; }
  if (!g || !g.eligible || g.finished) return '';
  GS.data = g;
  return gsCardHtml(g);
}
const GS = { data: null };

function gsBind(root) {
  if (!root || !root.querySelector('#gs-card')) return;
  const refresh = () => { if (document.getElementById('dlg').open) document.getElementById('dlg').close(); render(); };
  root.querySelectorAll('[data-gs-go]').forEach(b => b.onclick = () => {
    const k = b.dataset.gsGo;
    if (document.getElementById('dlg').open) document.getElementById('dlg').close();
    if (k === 'profile') { document.getElementById('dlg').addEventListener('close', () => { if (S.tab === 'tasks') render(); }, { once: true }); guard(() => openSettings('profile')); }
    else { S.tab = k === 'hello' ? 'chat' : 'files'; render(); scrollTo(0, 0); }
  });
  root.querySelectorAll('[data-gs-did]').forEach(b => b.onclick = () => guard(async () => { must(await sb.rpc('mark_getting_started', { p_step: b.dataset.gsDid, p_how: 'self' })); flash('Ticked ✅'); refresh(); }));
  const pr = root.querySelector('[data-gs-practice]');
  if (pr) pr.onclick = () => guard(async () => {
    const f = root.querySelector('#gs-pf').files[0], d = root.querySelector('#gs-pr').value.trim();
    if (!f) throw new Error('Attach a file first.'); if (!d) throw new Error('Describe the file in a sentence.');
    const kb = f.size < 1048576 ? Math.max(1, Math.round(f.size / 1024)) + ' KB' : (f.size / 1048576).toFixed(1) + ' MB', t = `${f.name.slice(0, 120)} (${kb}): ${d}`.slice(0, 500);
    must(await sb.rpc('mark_getting_started', { p_step: 'practice', p_how: 'self', p_note: t })); flash('Done. That is how every task works ✅'); refresh();
  });
  const ph = root.querySelector('[data-gs-phone]'); if (ph) ph.onclick = () => gsPhoneGuide();
  const sk = root.querySelector('[data-gs-skip]'); if (sk) sk.onclick = () => guard(async () => { must(await sb.rpc('mark_getting_started', { p_step: 'phone', p_how: 'skipped' })); refresh(); });
  // steps 1 to 4 done and the phone not answered yet: ask once per sign-in
  const g = GS.data;
  if (g && !(typeof preview === 'function' && preview()) && g.steps.slice(0, 4).every(gsOneDone) && g.steps[4].state === 'todo' && !sessionStorage.getItem('gsAsked') && !document.getElementById('dlg').open) {
    try { sessionStorage.setItem('gsAsked', '1'); } catch {}
    setTimeout(gsPhoneAsk, 400);
  }
}

function gsPhoneAsk() {
  dialog(`<h2>Would you like notifications on your phone?</h2><p>Your phone will tell you when a task or message needs you. You choose the quiet hours, and you can turn it off any time in Settings.</p>
    <p><button class="primary" id="gs-yes">Yes, set it up</button> <button id="gs-no">No thanks</button></p>`);
  document.getElementById('gs-yes').onclick = () => gsPhoneGuide();
  document.getElementById('gs-no').onclick = () => guard(async () => { must(await sb.rpc('mark_getting_started', { p_step: 'phone', p_how: 'skipped' })); document.getElementById('dlg').close(); render(); });
}

// Phone set-up, shown for the phone this person is holding (iPhone, Android, or a computer).
const gsInApp = () => /\bLine\/|FBAN|FBAV|Instagram|MicroMessenger|MSTeams|Teams\/|\bGSA\//i.test(navigator.userAgent);
function gsPhoneGuide() {
  const st = typeof pushState === 'function' ? pushState() : 'unsupported', ios = typeof isIos === 'function' && isIos(), inApp = gsInApp();
  const link = location.origin + location.pathname;
  const warn = inApp ? `<div class="gs-warn"><b>You are inside another app.</b> Notifications need a real browser. Tap “Copy link”, then open ${ios ? 'Safari' : 'Chrome'} and paste it.<p style="margin:6px 0 0"><button class="small" id="gs-copy">Copy link</button></p></div>` : '';
  let body;
  if (st === 'on') body = '<p>Notifications are already on for this device ✅</p>';
  else if (st === 'ios-install') body = `${warn}<ol class="gs-ol"><li>${inApp ? 'Open the link in Safari.' : 'You are in Safari. Good.'}</li><li>Tap the <b>Share</b> button (a square with an arrow) at the bottom of the screen.</li><li>Scroll down and tap <b>Add to Home Screen</b>, then <b>Add</b>.</li><li>Open <b>Lab Portal</b> from your Home Screen (not from Safari). Sign in, and this checklist will show a <b>Turn on notifications</b> button.</li></ol>`;
  else if (st === 'blocked') body = `<p>Notifications are blocked for this site. ${ios ? 'On your iPhone open Settings › Notifications › Lab Portal and allow them.' : 'Tap the lock icon next to the address, open Permissions and allow Notifications.'} Then come back and press the button below.</p><p><button class="primary" id="gs-on">Turn on notifications</button></p>`;
  else if (st === 'unsupported') body = `${warn}<p>This browser cannot receive notifications. Use Safari on iPhone or Chrome on Android, or skip this step.</p>`;
  else body = `${warn}${ios ? '<p>You opened the portal from your Home Screen. Now turn notifications on:</p>' : '<p>Press the button, then tap <b>Allow</b> when your phone asks.</p>'}<p><button class="primary" id="gs-on">Turn on notifications</button></p>${ios ? '' : '<p class="dim">On Android you can also tap the Chrome menu (⋮) and choose <b>Install app</b> to get an icon on your Home Screen.</p>'}`;
  dialog(`<h2>Phone notifications</h2>${body}<p class="dim"><button class="linkbtn" id="gs-later">Not now</button> · <button class="linkbtn" id="gs-skip2">Skip this step</button></p>`);
  const c = document.getElementById('gs-copy'); if (c) c.onclick = async () => { try { await navigator.clipboard.writeText(link); flash('Link copied'); } catch { flash('Copy the address from your browser instead.', true); } };
  const on = document.getElementById('gs-on'); if (on) on.onclick = () => guard(async () => { await enablePush(); flash('Notifications are on ✅'); document.getElementById('dlg').close(); render(); });
  document.getElementById('gs-later').onclick = () => document.getElementById('dlg').close();
  document.getElementById('gs-skip2').onclick = () => guard(async () => { must(await sb.rpc('mark_getting_started', { p_step: 'phone', p_how: 'skipped' })); document.getElementById('dlg').close(); render(); });
}

// Step 4: Files calls this when any library file is opened; only the Welcome file counts.
async function gsFileOpened(path) {
  try {
    if (typeof preview === 'function' && preview()) return;
    const r = await sb.from('library_files').select('title').eq('file_path', path).maybeSingle();
    if (r.data && r.data.title === GS_WELCOME) { await sb.rpc('mark_getting_started', { p_step: 'file', p_how: 'auto' }); }
  } catch { /* the tick is a convenience: the member can always press "I did it" */ }
}

// Admin's profile card: how far this person got.
async function gsAdminBlock(id, box) {
  if (!box) return;
  const g = must(await sb.rpc('getting_started', { p_member: id }));
  if (!g || !g.eligible) { box.innerHTML = ''; return; }
  const doneN = g.steps.filter(s => s.state !== 'todo').length, by = Object.fromEntries(g.steps.map(s => [s.step, s]));
  box.innerHTML = `<div class="role-head" style="margin-top:14px">Getting started · ${doneN} of 5</div>` + GS_STEPS.map(d => { const s = by[d.k];
    return `<p style="margin:4px 0">${s.state === 'skipped' ? '⏭' : s.state === 'done' ? '✅' : '⬜'} ${esc(d.title)} <span class="dim">${s.state === 'todo' ? 'not yet' : (GS_WHO[s.how] || '') + (s.at ? ' · ' + fmt(s.at) : '')}</span></p>`; }).join('');
}

// Account menu › How this works: the checklist again, finished or not.
async function gsHow() {
  const g = await gsLoad();
  if (!g || !g.eligible) { dialog('<h2>How this works</h2><p>This checklist is for new members, so there is nothing to do here.</p>'); return; }
  GS.data = g;
  dialog(gsCardHtml(g, { always: true }));
  gsBind(document.getElementById('dlg-body'));
}

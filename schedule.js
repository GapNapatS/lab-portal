// Schedule page (v1.1, Gap 3-4 Dec 2026): meetings and events on one page. Only the people invited see an event (database rule, migration ev1).
// "Add to my calendar" builds a Google / Outlook link or an .ics file in the browser from the event itself: no calendar is ever linked to this site.
// The calendar a person picks is remembered on this device only (asked once). Loaded after app.js (uses its helpers: sb, S, must, guard, esc, dialog, flash, lookups, canCreate...).
'use strict';
const SCH_CAL_KEY = 'calPref';   // 'google' | 'outlook' | 'ics'
const SCH_CALS = { google: 'Google Calendar', outlook: 'Outlook', ics: 'Apple or other (a file)' };
const schPref = () => { try { const v = localStorage.getItem(SCH_CAL_KEY); return SCH_CALS[v] ? v : null; } catch { return null; } };
const schSetPref = (v) => { try { v ? localStorage.setItem(SCH_CAL_KEY, v) : localStorage.removeItem(SCH_CAL_KEY); } catch {} };

// ---------- pure helpers (tested in tests/schedule.test.js) ----------
const schStamp = (t) => new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');   // 20261210T030000Z
const schEnd = (ev) => ev.ends_at || new Date(new Date(ev.starts_at).getTime() + 3600e3).toISOString();   // no end given: one hour
const schText = (ev) => [ev.notes, ev.link ? 'Meeting link: ' + ev.link : ''].filter(Boolean).join('\n\n');
function schGoogleUrl(ev) {
  const p = new URLSearchParams({ action: 'TEMPLATE', text: ev.title, dates: schStamp(ev.starts_at) + '/' + schStamp(schEnd(ev)), details: schText(ev), location: ev.location || '' });
  return 'https://calendar.google.com/calendar/render?' + p.toString();
}
function schOutlookUrl(ev) {
  const p = new URLSearchParams({ path: '/calendar/action/compose', rru: 'addevent', subject: ev.title, startdt: new Date(ev.starts_at).toISOString(), enddt: new Date(schEnd(ev)).toISOString(), body: schText(ev), location: ev.location || '' });
  return 'https://outlook.office.com/calendar/0/deeplink/compose?' + p.toString();
}
const icsEsc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/([,;])/g, '\\$1');
function schIcs(ev) {
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Lab Portal//Schedule//EN', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT', 'UID:' + ev.id + '@lab-portal', 'DTSTAMP:' + schStamp(Date.now()),
    'DTSTART:' + schStamp(ev.starts_at), 'DTEND:' + schStamp(schEnd(ev)), 'SUMMARY:' + icsEsc(ev.title), ev.location ? 'LOCATION:' + icsEsc(ev.location) : '', schText(ev) ? 'DESCRIPTION:' + icsEsc(schText(ev)) : '',
    'END:VEVENT', 'END:VCALENDAR'].filter(Boolean).join('\r\n') + '\r\n';
}
const schDay = (t) => new Date(t).toLocaleDateString('en-GB', { timeZone: 'Asia/Bangkok', weekday: 'long', day: 'numeric', month: 'long' });
const schTime = (t) => new Date(t).toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' });
const schWhen = (ev) => ev.ends_at && schDay(ev.ends_at) === schDay(ev.starts_at) ? `${schTime(ev.starts_at)}–${schTime(ev.ends_at)}` : schTime(ev.starts_at) + (ev.ends_at ? ` – ${schDay(ev.ends_at)} ${schTime(ev.ends_at)}` : '');
const schIsPast = (ev, now = Date.now()) => new Date(schEnd(ev)).getTime() < now;
const schLinkOk = (u) => /^https?:\/\//i.test(String(u || ''));

// ---------- add to calendar ----------
function schAdd(ev, kind) {
  if (kind === 'google' || kind === 'outlook') { window.open(kind === 'google' ? schGoogleUrl(ev) : schOutlookUrl(ev), '_blank', 'noopener'); return; }
  const a = document.createElement('a'), url = URL.createObjectURL(new Blob([schIcs(ev)], { type: 'text/calendar;charset=utf-8' }));
  a.href = url; a.download = ev.title.replace(/[^\w\- ]+/g, '').trim().slice(0, 60).replace(/ /g, '-') + '.ics'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
}
function schAddFlow(ev) {
  const p = schPref();
  if (p) return schAdd(ev, p);
  dialog(`<h2>Add to your calendar</h2><p class="dim">Which calendar do you use? You are asked once; change it any time from “Change calendar” on this page. Nothing is linked to this site: the event is just opened in your calendar.</p>
    <div class="choose">${Object.entries(SCH_CALS).map(([k, l]) => `<button data-cal="${k}"><span><b>${esc(l)}</b></span></button>`).join('')}</div>`);
  document.querySelectorAll('[data-cal]').forEach(b => b.onclick = () => { schSetPref(b.dataset.cal); document.getElementById('dlg').close(); schAdd(ev, b.dataset.cal); if (S.tab === 'schedule') render(); });
}

// ---------- the page ----------
async function viewSchedule() {
  const my = S.seq;
  const [evs, em, eg, L] = await Promise.all([sb.from('events').select('*').order('starts_at'), sb.from('event_members').select('*'), sb.from('event_groups').select('*'), lookups()]).then(rs => rs.map((r, i) => i === 3 ? r : must(r)));
  if (my !== S.seq) return;
  const mem = (id) => em.filter(x => x.event_id === id).map(x => L.name[x.member_id] || 'someone'), grp = (id) => eg.filter(x => x.event_id === id).map(x => L.gname[x.group_id] || 'a group');
  const now = Date.now(), up = evs.filter(e => !schIsPast(e, now)), past = evs.filter(e => schIsPast(e, now)).reverse();
  const manage = (e) => isAdmin() || e.created_by === S.user.id;
  const card = (e) => {
    const who = e.everyone ? ['The whole lab'] : [...grp(e.id).map(n => 'Group: ' + n), ...mem(e.id)];
    return `<div class="card ev" data-ev="${e.id}"><div class="ev-date"><b>${new Date(e.starts_at).toLocaleDateString('en-GB', { timeZone: 'Asia/Bangkok', day: 'numeric' })}</b><span>${new Date(e.starts_at).toLocaleDateString('en-GB', { timeZone: 'Asia/Bangkok', month: 'short' })}</span></div>
      <div class="ev-main"><h3>${esc(e.title)}</h3><div class="dim">${esc(schDay(e.starts_at))} · ${esc(schWhen(e))}${e.location ? ' · ' + esc(e.location) : ''}</div>
      ${e.notes ? `<p class="ev-notes">${esc(e.notes)}</p>` : ''}
      ${who.length ? `<div class="ev-who">${who.slice(0, 12).map(n => `<span class="chip">${esc(n)}</span>`).join('')}${who.length > 12 ? `<span class="dim">+${who.length - 12} more</span>` : ''}</div>` : ''}
      <div class="ev-act">${schLinkOk(e.link) ? `<a class="btn small" href="${esc(e.link)}" target="_blank" rel="noopener noreferrer">Open meeting link</a>` : ''}
        ${schIsPast(e, now) ? '' : '<button class="small primary" data-add="' + e.id + '">📅 Add to my calendar</button>'}
        ${manage(e) ? `<button class="small" data-edit="${e.id}">✏️ Edit</button><button class="small danger" data-del="${e.id}">🗑 Delete</button>` : ''}</div></div></div>`;
  };
  $view().innerHTML = `<div class="sch"><div class="sch-head"><h2>Schedule</h2>${canCreate() && !preview() ? '<button class="primary" id="sch-new">＋ New event</button>' : ''}
      ${schPref() ? `<span class="dim">Calendar: ${esc(SCH_CALS[schPref()])} · <a href="#" id="sch-chg">Change calendar</a></span>` : ''}</div>
    ${up.length ? up.map(card).join('') : '<div class="card"><p>No upcoming events for you.</p><p class="dim">' + (canCreate() ? 'Press “New event” to add a meeting and choose who is invited.' : 'When Aj Gap or your lead invites you to a meeting, it appears here.') + '</p></div>'}
    ${past.length ? `<details class="sch-past"><summary>Past events (${past.length})</summary>${past.map(card).join('')}</details>` : ''}</div>`;
  const byId = (id) => evs.find(e => e.id === id);
  $view().onclick = (ev) => {
    const t = ev.target.closest('[data-add],[data-edit],[data-del]'); if (!t) return;
    if (t.dataset.add) return schAddFlow(byId(t.dataset.add));
    if (t.dataset.edit) return guard(() => schForm(byId(t.dataset.edit), em, eg, L));
    if (t.dataset.del && confirm('Delete this event for everyone invited?')) guard(async () => { must(await sb.from('events').delete().eq('id', t.dataset.del)); flash('Event deleted.'); render(); });
  };
  const nb = document.getElementById('sch-new'); if (nb) nb.onclick = () => guard(() => schForm(null, em, eg, L));
  const cg = document.getElementById('sch-chg'); if (cg) cg.onclick = (e) => { e.preventDefault(); schSetPref(null); render(); flash('You will be asked which calendar next time.'); };
  if (typeof iconify === 'function') iconify($view());
}

// New or edit event. Times are typed in Bangkok time. Invite: the whole lab (admin only), groups, or hand-picked people.
async function schForm(ev, em, eg, L) {
  const people = must(await sb.from('members').select('id,name,status').in('status', ['active', 'invited']).order('name')).filter(m => m.id !== S.user.id);
  const pickedM = new Set(ev ? em.filter(x => x.event_id === ev.id).map(x => x.member_id) : []), pickedG = new Set(ev ? eg.filter(x => x.event_id === ev.id).map(x => x.group_id) : []);
  const groups = L.groups.filter(g => isAdmin() || leadGroups().includes(g.id));
  dialog(`<h2>${ev ? 'Edit event' : 'New event'}</h2><label>Title</label><input id="ev-title" maxlength="120" value="${esc(ev?.title || '')}" placeholder="e.g. Lab meeting">
    <label>Starts (Bangkok time)</label><input type="datetime-local" id="ev-start" value="${ev ? toLocalInput(ev.starts_at) : ''}">
    <label>Ends (optional)</label><input type="datetime-local" id="ev-end" value="${ev?.ends_at ? toLocalInput(ev.ends_at) : ''}">
    <label>Where (optional)</label><input id="ev-loc" maxlength="200" value="${esc(ev?.location || '')}" placeholder="Room, or “online”">
    <label>Meeting link (optional)</label><input id="ev-link" maxlength="500" value="${esc(ev?.link || '')}" placeholder="https://…">
    <label>Notes (optional)</label><textarea id="ev-notes" rows="3" maxlength="2000">${esc(ev?.notes || '')}</textarea>
    <label>Who is invited? Only they see this event</label>
    ${isAdmin() ? `<label class="inline"><input type="checkbox" id="ev-all" style="width:auto" ${ev?.everyone ? 'checked' : ''}> Everyone in the lab</label>` : ''}
    <div id="ev-who">${groups.length ? '<div class="dim">Groups</div>' + groups.map(g => `<label class="inline"><input type="checkbox" class="ev-g" value="${g.id}" style="width:auto" ${pickedG.has(g.id) ? 'checked' : ''}> ${esc(g.name)}</label>`).join('') : ''}
      <div class="dim">People</div><div class="pick-list">${people.map(m => `<label style="color:inherit"><input type="checkbox" class="ev-m" value="${m.id}" style="width:auto" ${pickedM.has(m.id) ? 'checked' : ''}> ${esc(m.name)}${m.status === 'invited' ? ' <span class="dim">(not signed in yet)</span>' : ''}</label>`).join('')}</div></div>
    <p><button class="primary" id="ev-save">Save</button></p>`);
  const all = document.getElementById('ev-all'), who = document.getElementById('ev-who');
  if (all) { const sync = () => { who.hidden = all.checked; }; all.onchange = sync; sync(); }
  document.getElementById('ev-save').onclick = () => guard(async () => {
    const v = (id) => document.getElementById(id).value.trim();
    if (!v('ev-title')) throw new Error('Please give the event a title.');
    if (!v('ev-start')) throw new Error('Please choose when it starts.');
    if (v('ev-link') && !schLinkOk(v('ev-link'))) throw new Error('The meeting link must start with https://');
    const start = fromLocalInput(v('ev-start')), end = v('ev-end') ? fromLocalInput(v('ev-end')) : null;
    if (end && new Date(end) <= new Date(start)) throw new Error('The end must be after the start.');
    const everyone = !!(all && all.checked), gs = everyone ? [] : [...document.querySelectorAll('.ev-g:checked')].map(x => x.value), ms = everyone ? [] : [...document.querySelectorAll('.ev-m:checked')].map(x => x.value);
    if (!everyone && !gs.length && !ms.length && !confirm('Nobody is invited, so only you (and Aj Gap) will see this event. Save anyway?')) return;
    const row = { title: v('ev-title'), starts_at: start, ends_at: end, location: v('ev-loc') || null, link: v('ev-link') || null, notes: v('ev-notes') || null, everyone };
    let id = ev?.id;
    if (ev) { must(await sb.from('events').update(row).eq('id', id)); must(await sb.from('event_members').delete().eq('event_id', id)); must(await sb.from('event_groups').delete().eq('event_id', id)); }
    else id = must(await sb.from('events').insert({ ...row, created_by: S.user.id }).select('id'))[0].id;
    if (ms.length) must(await sb.from('event_members').insert(ms.map(member_id => ({ event_id: id, member_id }))));
    if (gs.length) must(await sb.from('event_groups').insert(gs.map(group_id => ({ event_id: id, group_id }))));
    document.getElementById('dlg').close(); flash(ev ? 'Event saved.' : 'Event added.'); render();
  });
}

if (typeof module !== 'undefined') module.exports = { schGoogleUrl, schOutlookUrl, schIcs, schStamp, schEnd, schIsPast, schLinkOk };

// GENERATED from scripts/notify_rules.js by scripts/sync_function_rules.js: edit that file, never this one.
// Row 15b: the notification rules as pure functions (no database, no network), so they can be tested and reused by the sender.
// Source of every rule: Gap, 3 Dec 2026 ("Lab Portal — Notifications (row 15b).md"). Tests: tests/notify_rules.test.js.
'use strict';

const DAILY_CAP = 10;            // pushes per person per day, so a bug cannot spam anyone
const DAY = 24 * 3600 * 1000;
const DEFAULT_TZ = 'Asia/Bangkok';

// ---------- time zones (no library: Intl is enough) ----------
const fmtCache = new Map();
function fmt(tz) {
  if (!fmtCache.has(tz)) fmtCache.set(tz, new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short' }));
  return fmtCache.get(tz);
}
const DOW = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
function localParts(date, tz = DEFAULT_TZ) {
  const o = {};
  for (const p of fmt(tz).formatToParts(date)) o[p.type] = p.value;
  return { y: +o.year, m: +o.month, d: +o.day, h: +o.hour, min: +o.minute, s: +o.second, dow: DOW[o.weekday] };
}
function offsetMs(date, tz) { const p = localParts(date, tz); return Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s) - Math.floor(date.getTime() / 1000) * 1000; }
// local wall-clock -> real instant (two passes so daylight-saving changes come out right)
function fromLocal(tz, y, m, d, h, min) {
  const guess = Date.UTC(y, m - 1, d, h, min);
  const off = offsetMs(new Date(guess), tz);
  let r = guess - off;
  const off2 = offsetMs(new Date(r), tz);
  if (off2 !== off) r = guess - off2;
  return new Date(r);
}
const addDays = (p, n) => { const t = new Date(Date.UTC(p.y, p.m - 1, p.d + n)); return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }; };
const mins = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + (m || 0); };
const isWeekend = (dow) => dow === 0 || dow === 6;

function norm(prefs) { return { tz: DEFAULT_TZ, quietStart: '17:00', quietEnd: '08:00', weekends: true, ...(prefs || {}) }; }

// ---------- quiet hours ----------
function isQuiet(date, prefs) {
  const q = norm(prefs), p = localParts(date, q.tz), t = p.h * 60 + p.min, qs = mins(q.quietStart), qe = mins(q.quietEnd);
  if (q.weekends && isWeekend(p.dow)) return true;
  if (qs === qe) return false;   // quiet hours switched off (start = end); the weekend option is separate
  return qs > qe ? (t >= qs || t < qe) : (t >= qs && t < qe);
}
// a quiet moment held FORWARD to the end of quiet hours on the next working day
function nextAllowed(date, prefs) {
  const q = norm(prefs), qs = mins(q.quietStart), qe = mins(q.quietEnd);
  let cur = date;
  for (let i = 0; i < 14 && isQuiet(cur, q); i++) {
    const p = localParts(cur, q.tz), t = p.h * 60 + p.min;
    const sameDay = !(q.weekends && isWeekend(p.dow)) && (qs > qe ? t < qe : true);
    const day = sameDay ? p : { ...p, ...addDays(p, 1) };
    cur = fromLocal(q.tz, day.y, day.m, day.d, Math.floor(qe / 60), qe % 60);
  }
  return cur;
}
// a quiet moment moved BACK to 30 min before quiet hours start, on a working day
function prevAllowed(date, prefs) {
  const q = norm(prefs), qs = mins(q.quietStart), qe = mins(q.quietEnd), at = qs - 30;
  let cur = date;
  for (let i = 0; i < 14 && isQuiet(cur, q); i++) {
    const p = localParts(cur, q.tz), t = p.h * 60 + p.min;
    const back = (q.weekends && isWeekend(p.dow)) || (qs > qe && t < qe);
    const day = back ? { ...p, ...addDays(p, -1) } : p;
    cur = fromLocal(q.tz, day.y, day.m, day.d, Math.floor(at / 60), at % 60);
  }
  return cur;
}

// ---------- reminders ----------
// 1 day before the deadline, same clock time; a weekend day moves to the Friday before (Gap 3 Dec, final); never in quiet hours (goes back, not forward).
function reminderAt(deadline, prefs) {
  const q = norm(prefs);
  let t = new Date(deadline.getTime() - DAY);
  let p = localParts(t, q.tz);
  if (isWeekend(p.dow)) {
    const back = p.dow === 6 ? 1 : 2;
    const day = addDays(p, -back);
    t = fromLocal(q.tz, day.y, day.m, day.d, p.h, p.min);
  }
  return isQuiet(t, q) ? prevAllowed(t, q) : t;
}
const weekendWarning = (deadline, tz = DEFAULT_TZ) => isWeekend(localParts(deadline, tz).dow);
// late: every 2 days after the deadline, 3 reminders; the one-step-up notice goes on the next slot (the 4th) once the student stayed silent
const lateReminderTimes = (deadline) => [2, 4, 6].map(n => new Date(deadline.getTime() + n * DAY));
const escalationAt = (deadline) => new Date(deadline.getTime() + 8 * DAY);

// ---------- who ----------
function reminderRecipients({ mode, owners, submitters }) {
  const done = new Set(submitters || []);
  if (mode === 'group') return done.size ? [] : [...owners];   // one report is done for everyone
  return owners.filter(o => !done.has(o));                      // individual: each person on their own
}
function oneStepUp({ personId, leadIds, adminId }) {
  const leads = (leadIds || []).filter(l => l !== personId);
  return leads.length ? leads : [adminId];
}
const escalationTarget = ({ lateMemberId, leadIds, adminId }) => oneStepUp({ personId: lateMemberId, leadIds, adminId });
const moveRequestTarget = ({ requesterId, leadIds, adminId }) => oneStepUp({ personId: requesterId, leadIds, adminId });

// ---------- the program's "done" check (not Claude) ----------
function doneCheck({ deadline, submission }) {
  if (!submission) return { ok: false, late: false, reason: 'no submission yet' };
  const hasText = submission.text != null && String(submission.text).trim() !== '';
  if (!hasText && !submission.file_path) return { ok: false, late: false, reason: 'no file or text attached' };
  const late = new Date(submission.submitted_at).getTime() > new Date(deadline).getTime();
  return { ok: true, late, reason: late ? 'submitted after the deadline' : null };
}

// ---------- signature requests (Gap only) ----------
const SIGN_INTERVAL_DAYS = 2;
const defaultSnoozeUntil = (now) => new Date(now.getTime() + SIGN_INTERVAL_DAYS * DAY);
function nextSignatureNudge({ createdAt, lastNudgeAt, snoozeUntil }, intervalDays = SIGN_INTERVAL_DAYS) {
  const step = intervalDays * DAY;
  const first = snoozeUntil ? new Date(snoozeUntil) : new Date(createdAt.getTime() + step);
  if (lastNudgeAt && lastNudgeAt.getTime() >= first.getTime()) return new Date(lastNudgeAt.getTime() + step); // no cap: until signed
  return first;
}

// ---------- sending: quiet hours held, digest, daily cap ----------
// items = unsent notifications [{id, createdAt}] in creation order. Everything stays in the bell list; this only decides pushes.
function dispatchPlan(items, prefs, now, sentToday = 0, cap = DAILY_CAP) {
  if (isQuiet(now, prefs)) return { push: [], digest: null, suppressed: [] };
  let room = cap - sentToday;
  const held = items.filter(i => isQuiet(i.createdAt, prefs)), fresh = items.filter(i => !isQuiet(i.createdAt, prefs));
  const out = { push: [], digest: null, suppressed: [] };
  if (held.length) {
    if (room > 0) { out.digest = { ids: held.map(i => i.id) }; room--; }
    else out.suppressed.push(...held.map(i => i.id));
  }
  for (const i of fresh) { if (room > 0) { out.push.push(i.id); room--; } else out.suppressed.push(i.id); }
  return out;
}

// ---------- what the phone shows (lock screen) ----------
// approved:false = wording not yet OK'd by Gap: such a template may only go to Gap. All 12 approved by Gap 3 Dec (titles, bodies = item title only).
const TEMPLATES = {
  submission:     { title: 'New submission to check',          approved: true },
  signature:      { title: 'Document waiting for your signature', approved: true },
  signature_nudge:{ title: 'Still waiting for your signature', approved: true },
  mention:        { title: 'You were mentioned in chat',       approved: true },
  news_mention:   { title: 'You were mentioned in News',       approved: true },   // wording OK'd by Gap, 4 Dec 2026
  chat:           { title: 'New messages in a chat',           approved: false },  // v1.1 (4 Dec): proposed wording, body = channel name only; students get the bell entry, push goes only to Gap until he OKs it
  assigned:       { title: 'New task for you',                 approved: true },
  reminder:       { title: 'You have a task due tomorrow',  approved: true },
  late:           { title: 'A task is overdue',             approved: true },
  escalation:     { title: 'A task is still overdue',          approved: true },
  move_request:   { title: 'Deadline move requested',          approved: true },
  move_decision:  { title: 'Your deadline request was answered', approved: true },
  checked:        { title: 'Your submission was checked',      approved: true },
  digest:         { title: 'Lab Portal: notifications waiting', approved: true, body: 'There were notifications while you were away. Open the Lab Portal.' },
};
const canSend = ({ template, recipientIsAdmin }) => !!TEMPLATES[template] && (!!recipientIsAdmin || TEMPLATES[template].approved === true);
const cut = (s, n) => { s = String(s || ''); return s.length <= n ? s : s.slice(0, n - 1) + '…'; };
// ONLY the card title and the link are used: feedback, marks and names are never read from `data`.
function pushPayload(kind, data = {}) {
  const t = TEMPLATES[kind];
  if (!t) throw new Error('unknown notification kind: ' + kind);
  return { title: cut(t.title, 60), body: cut(t.body || data.title || '', 120), url: data.url || '#/', tag: kind };
}
const isInstantForAdmin = (kind) => ['submission', 'signature', 'mention', 'news_mention'].includes(kind);
const isPushForStudent = (kind) => ['assigned', 'mention', 'news_mention', 'chat', 'move_decision', 'checked'].includes(kind);

export { DAILY_CAP, DEFAULT_TZ, localParts, fromLocal, isQuiet, nextAllowed, prevAllowed, reminderAt, weekendWarning, lateReminderTimes, escalationAt,
  reminderRecipients, escalationTarget, moveRequestTarget, doneCheck, defaultSnoozeUntil, nextSignatureNudge, dispatchPlan, TEMPLATES, canSend, pushPayload,
  isInstantForAdmin, isPushForStudent };

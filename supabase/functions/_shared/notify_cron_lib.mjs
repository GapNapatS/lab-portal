// GENERATED from scripts/notify_cron_lib.js by scripts/sync_function_rules.js: edit that file, never this one.
// Row 15b step 4: WHAT the 5-minute cron should add to the bell list, as one pure function (no database, no network).
// Uses the tested rules in notify_rules.js (N1-N29). Tests: tests/notify_cron.test.js.
// The database's unique (member_id, dedupe_key) makes a second run a no-op, so the cron may overlap, repeat or catch up safely.
import * as R from './notify_rules.mjs';
const DAY = 24 * 3600 * 1000;

// snapshot = {
//   parts:      [{ partId, taskId, title, mode: 'individual'|'group', deadline: Date, owners: [memberId], submitters: [memberId], leadIds: [memberId], doneCard: bool }]   (open tasks only; owners are non-admin active members)
//   prefs:      { memberId: { tz, quietStart, quietEnd, weekends } }
//   adminIds:   [memberId]
//   signatures: [{ id, title, createdAt: Date, lastNudgeAt: Date|null, snoozeUntil: Date|null }]    (pending only)
//   submissions:[{ id, memberId, taskId, title, submittedAt: Date }]                                  (recent)
// }
function plan(snapshot, now) {
  const items = [], nudged = [];
  const add = (memberId, kind, title, target, dedupe) => items.push({ memberId, kind, title, target, dedupe });
  const adminId = (snapshot.adminIds || [])[0];
  for (const p of snapshot.parts || []) {
    if (p.doneCard) continue;
    const todo = R.reminderRecipients({ mode: p.mode, owners: p.owners, submitters: p.submitters });
    if (!todo.length) continue;                                   // everyone finished (a group: one report finishes it for all)
    const dl = p.deadline.getTime(), key = (s) => `${s}:${p.partId}:${dl}`, target = 'task:' + p.taskId;
    if (now.getTime() < dl) {
      for (const m of todo) { const at = R.reminderAt(p.deadline, (snapshot.prefs || {})[m]); if (now >= at) add(m, 'reminder', p.title, target, key('rem')); }
    } else {
      const due = R.lateReminderTimes(p.deadline).map((t, i) => [t, i]).filter(([t]) => now >= t);
      if (due.length) { const i = due[due.length - 1][1]; for (const m of todo) add(m, 'late', p.title, target, key('late' + i)); }   // after an outage send only the latest
      if (now >= R.escalationAt(p.deadline)) {
        for (const m of todo) for (const up of R.escalationTarget({ lateMemberId: m, leadIds: p.leadIds, adminId })) if (up) add(up, 'escalation', p.title, target, key(`esc:${m}:${up}`));
      }
    }
  }
  for (const s of snapshot.signatures || []) {
    const at = R.nextSignatureNudge({ createdAt: s.createdAt, lastNudgeAt: s.lastNudgeAt, snoozeUntil: s.snoozeUntil });
    if (now >= at) { for (const a of snapshot.adminIds || []) add(a, 'signature_nudge', s.title, 'sig:' + s.id, `signudge:${s.id}:${at.getTime()}`); nudged.push({ id: s.id, at: now }); }
  }
  for (const s of snapshot.submissions || []) add(s.memberId, 'checked', s.title, 'task:' + s.taskId, 'chk:' + s.id);   // "your submission was checked" (the done-check itself: doneCheck in notify_rules)
  return { items, nudged };
}
export { plan };

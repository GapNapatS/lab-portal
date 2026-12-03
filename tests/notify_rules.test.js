// Row 15b: the notification rules (pure functions, no database). Gap's decisions of 3 Dec 2026, see
// "Lab Portal — Notifications (row 15b).md". Times are real instants; each person has a time zone (default Bangkok).
const test = require('node:test'), assert = require('node:assert/strict');
const R = require('../scripts/notify_rules.js');

const BKK = { tz: 'Asia/Bangkok', quietStart: '17:00', quietEnd: '08:00', weekends: true };
const at = (iso) => new Date(iso); // all literals below are UTC; Bangkok = UTC+7
// Bangkok helper: local 'YYYY-MM-DD HH:MM' -> Date
const bkk = (s) => new Date(s.replace(' ', 'T') + ':00+07:00');
// 2026-12-07 is a Monday, 12-04 Friday, 12-05 Saturday, 12-06 Sunday.

test('N1 isQuiet: weekdays 17:00-08:00 and all weekend are quiet, working hours are not', () => {
  assert.equal(R.isQuiet(bkk('2026-12-07 07:59'), BKK), true);
  assert.equal(R.isQuiet(bkk('2026-12-07 08:00'), BKK), false);
  assert.equal(R.isQuiet(bkk('2026-12-07 16:59'), BKK), false);
  assert.equal(R.isQuiet(bkk('2026-12-07 17:00'), BKK), true);
  assert.equal(R.isQuiet(bkk('2026-12-05 12:00'), BKK), true);  // Saturday noon
  assert.equal(R.isQuiet(bkk('2026-12-06 12:00'), BKK), true);  // Sunday noon
  assert.equal(R.isQuiet(bkk('2026-12-05 12:00'), { ...BKK, weekends: false }), false); // weekend quiet switched off
});
test('N2 isQuiet follows the person\'s own time zone, not Bangkok', () => {
  const ldn = { tz: 'Europe/London', quietStart: '17:00', quietEnd: '08:00', weekends: true };
  // 2026-12-07 10:00Z = 17:00 Bangkok (quiet there) but 10:00 London (not quiet)
  assert.equal(R.isQuiet(at('2026-12-07T10:00:00Z'), BKK), true);
  assert.equal(R.isQuiet(at('2026-12-07T10:00:00Z'), ldn), false);
});
test('N3 nextAllowed holds a quiet moment forward to 08:00 of the next working day', () => {
  assert.deepEqual(R.nextAllowed(bkk('2026-12-07 06:00'), BKK), bkk('2026-12-07 08:00'));   // early Monday
  assert.deepEqual(R.nextAllowed(bkk('2026-12-07 18:30'), BKK), bkk('2026-12-08 08:00'));   // Monday evening -> Tuesday
  assert.deepEqual(R.nextAllowed(bkk('2026-12-04 18:30'), BKK), bkk('2026-12-07 08:00'));   // Friday evening -> Monday
  assert.deepEqual(R.nextAllowed(bkk('2026-12-06 12:00'), BKK), bkk('2026-12-07 08:00'));   // Sunday -> Monday
  assert.deepEqual(R.nextAllowed(bkk('2026-12-07 10:00'), BKK), bkk('2026-12-07 10:00'));   // not quiet: unchanged
});
test('N4 prevAllowed moves a quiet moment back to 30 min before quiet hours start, on a working day', () => {
  assert.deepEqual(R.prevAllowed(bkk('2026-12-04 17:00'), BKK), bkk('2026-12-04 16:30'));
  assert.deepEqual(R.prevAllowed(bkk('2026-12-06 12:00'), BKK), bkk('2026-12-04 16:30'));   // Sunday -> Friday
  assert.deepEqual(R.prevAllowed(bkk('2026-12-07 06:00'), BKK), bkk('2026-12-04 16:30'));   // before 08:00 Monday -> Friday
  assert.deepEqual(R.prevAllowed(bkk('2026-12-08 06:00'), BKK), bkk('2026-12-07 16:30'));   // before 08:00 Tuesday -> Monday
  assert.deepEqual(R.prevAllowed(bkk('2026-12-07 10:00'), BKK), bkk('2026-12-07 10:00'));
});

test('N5 reminderAt: one day before, same clock time', () => {
  assert.deepEqual(R.reminderAt(bkk('2026-12-10 12:00'), BKK), bkk('2026-12-09 12:00')); // Thursday deadline -> Wednesday
});
test('N6 reminderAt: a Monday deadline is reminded on the Friday before (Gap 3 Dec)', () => {
  assert.deepEqual(R.reminderAt(bkk('2026-12-07 12:00'), BKK), bkk('2026-12-04 12:00'));
});
test('N7 reminderAt: a Saturday or Sunday deadline is also moved to the Friday (Gap 3 Dec, final)', () => {
  assert.deepEqual(R.reminderAt(bkk('2026-12-05 12:00'), BKK), bkk('2026-12-04 12:00')); // Saturday deadline: day before is Friday
  assert.deepEqual(R.reminderAt(bkk('2026-12-06 12:00'), BKK), bkk('2026-12-04 12:00')); // Sunday deadline: day before is Saturday -> Friday
});
test('N8 reminderAt: a 17:00 deadline (the usual one) never lands in quiet hours: goes back to 16:30', () => {
  assert.deepEqual(R.reminderAt(bkk('2026-12-10 17:00'), BKK), bkk('2026-12-09 16:30')); // Thursday 17:00
  assert.deepEqual(R.reminderAt(bkk('2026-12-07 17:00'), BKK), bkk('2026-12-04 16:30')); // Monday 17:00 -> Friday 16:30
  assert.deepEqual(R.reminderAt(bkk('2026-12-06 17:00'), BKK), bkk('2026-12-04 16:30')); // Sunday 17:00 -> Friday 16:30
});
test('N9 reminderAt: an early-morning deadline goes back to the last allowed time before quiet hours', () => {
  assert.deepEqual(R.reminderAt(bkk('2026-12-09 07:00'), BKK), bkk('2026-12-07 16:30')); // target Tue 07:00 is quiet -> Mon 16:30
});
test('N10 reminderAt survives daylight saving (New York, deadline Monday 9 Mar 2026 17:00 after clocks went forward on 8 Mar)', () => {
  const ny = { tz: 'America/New_York', quietStart: '17:00', quietEnd: '08:00', weekends: true };
  // Friday 6 Mar 16:30 EST = 21:30Z
  assert.deepEqual(R.reminderAt(at('2026-03-09T21:00:00Z'), ny), at('2026-03-06T21:30:00Z'));
});
test('N11 reminderAt uses the recipient\'s time zone to decide what a weekend is', () => {
  // Deadline Monday 08:30 in Auckland (UTC+13 in Dec) = Sunday 2026-12-06 19:30Z. Reminder target Sunday 08:30 Auckland -> weekend -> Friday.
  const akl = { tz: 'Pacific/Auckland', quietStart: '17:00', quietEnd: '08:00', weekends: true };
  const r = R.reminderAt(at('2026-12-06T19:30:00Z'), akl);
  assert.deepEqual(R.localParts(r, 'Pacific/Auckland').dow, 5); // Friday
});

test('N12 weekendWarning: true only when the deadline falls on Saturday or Sunday in the setter\'s zone', () => {
  assert.equal(R.weekendWarning(bkk('2026-12-05 12:00'), 'Asia/Bangkok'), true);
  assert.equal(R.weekendWarning(bkk('2026-12-06 23:30'), 'Asia/Bangkok'), true);
  assert.equal(R.weekendWarning(bkk('2026-12-07 00:30'), 'Asia/Bangkok'), false);
  assert.equal(R.weekendWarning(bkk('2026-12-04 12:00'), 'Asia/Bangkok'), false);
});

test('N13 late reminders: every 2 days after the deadline, 3 of them, then the one-step-up notice on the next slot', () => {
  const d = bkk('2026-12-04 17:00');
  assert.deepEqual(R.lateReminderTimes(d), [bkk('2026-12-06 17:00'), bkk('2026-12-08 17:00'), bkk('2026-12-10 17:00')]);
  assert.deepEqual(R.escalationAt(d), bkk('2026-12-12 17:00'));
});

test('N14 who is reminded: individual cards remind only owners who have not reported', () => {
  assert.deepEqual(R.reminderRecipients({ mode: 'individual', owners: ['a', 'b', 'c'], submitters: ['b'] }), ['a', 'c']);
});
test('N15 who is reminded: on a group card one report is done for everyone (Gap 3 Dec)', () => {
  assert.deepEqual(R.reminderRecipients({ mode: 'group', owners: ['a', 'b', 'c'], submitters: ['b'] }), []);
  assert.deepEqual(R.reminderRecipients({ mode: 'group', owners: ['a', 'b', 'c'], submitters: [] }), ['a', 'b', 'c']);
});
test('N16 one step up: the lead; Gap when there is no lead or the lead is the late person', () => {
  assert.deepEqual(R.escalationTarget({ lateMemberId: 'a', leadIds: ['ploy'], adminId: 'gap' }), ['ploy']);
  assert.deepEqual(R.escalationTarget({ lateMemberId: 'a', leadIds: [], adminId: 'gap' }), ['gap']);
  assert.deepEqual(R.escalationTarget({ lateMemberId: 'ploy', leadIds: ['ploy'], adminId: 'gap' }), ['gap']);
  assert.deepEqual(R.escalationTarget({ lateMemberId: 'a', leadIds: ['ploy', 'a'], adminId: 'gap' }), ['ploy']);
});
test('N17 deadline-move requests go to the lead; no lead or the lead asking goes to Gap (same rule as one step up)', () => {
  assert.deepEqual(R.moveRequestTarget({ requesterId: 'a', leadIds: ['ploy'], adminId: 'gap' }), ['ploy']);
  assert.deepEqual(R.moveRequestTarget({ requesterId: 'ploy', leadIds: ['ploy'], adminId: 'gap' }), ['gap']);
  assert.deepEqual(R.moveRequestTarget({ requesterId: 'a', leadIds: [], adminId: 'gap' }), ['gap']);
});

test('N18 doneCheck: no submission, empty submission, ok, and late (exact reasons)', () => {
  const dl = bkk('2026-12-04 17:00');
  assert.deepEqual(R.doneCheck({ deadline: dl, submission: null }), { ok: false, late: false, reason: 'no submission yet' });
  assert.deepEqual(R.doneCheck({ deadline: dl, submission: { text: '  ', file_path: null, submitted_at: bkk('2026-12-04 10:00') } }),
    { ok: false, late: false, reason: 'no file or text attached' });
  assert.deepEqual(R.doneCheck({ deadline: dl, submission: { text: 'done', file_path: null, submitted_at: bkk('2026-12-04 16:59') } }),
    { ok: true, late: false, reason: null });
  assert.deepEqual(R.doneCheck({ deadline: dl, submission: { text: null, file_path: 'x/y.pdf', submitted_at: bkk('2026-12-04 17:00') } }),
    { ok: true, late: false, reason: null }); // exactly on the deadline counts as on time
  assert.deepEqual(R.doneCheck({ deadline: dl, submission: { text: null, file_path: 'x/y.pdf', submitted_at: bkk('2026-12-04 17:01') } }),
    { ok: true, late: true, reason: 'submitted after the deadline' });
});

test('N19 signature nudges: first after 2 days, then every 2 days with no cap (Gap 3 Dec)', () => {
  const c = bkk('2026-12-04 10:00');
  assert.deepEqual(R.nextSignatureNudge({ createdAt: c }), bkk('2026-12-06 10:00'));
  assert.deepEqual(R.nextSignatureNudge({ createdAt: c, lastNudgeAt: bkk('2026-12-06 10:00') }), bkk('2026-12-08 10:00'));
  assert.deepEqual(R.nextSignatureNudge({ createdAt: c, lastNudgeAt: bkk('2026-12-20 10:00') }), bkk('2026-12-22 10:00')); // no cap
});
test('N20 signature snooze: "not now" sets a due date (default 2 days); the next nudge is that date, then every 2 days', () => {
  const c = bkk('2026-12-04 10:00');
  assert.deepEqual(R.defaultSnoozeUntil(bkk('2026-12-04 15:00')), bkk('2026-12-06 15:00'));
  assert.deepEqual(R.nextSignatureNudge({ createdAt: c, lastNudgeAt: bkk('2026-12-06 10:00'), snoozeUntil: bkk('2026-12-11 09:00') }), bkk('2026-12-11 09:00'));
  assert.deepEqual(R.nextSignatureNudge({ createdAt: c, lastNudgeAt: bkk('2026-12-11 09:00'), snoozeUntil: bkk('2026-12-11 09:00') }), bkk('2026-12-13 09:00'));
});

test('N21 dispatchPlan: during quiet hours nothing is pushed, everything is held', () => {
  const items = [{ id: 1, createdAt: bkk('2026-12-04 10:00') }, { id: 2, createdAt: bkk('2026-12-04 12:00') }];
  assert.deepEqual(R.dispatchPlan(items, BKK, bkk('2026-12-04 18:00'), 0), { push: [], digest: null, suppressed: [] });
});
test('N22 dispatchPlan: at 08:00 the items that arrived in quiet hours become ONE digest push; fresh ones go singly', () => {
  const items = [
    { id: 1, createdAt: bkk('2026-12-06 11:00') },   // Sunday (quiet)
    { id: 2, createdAt: bkk('2026-12-06 21:00') },   // Sunday night (quiet)
    { id: 3, createdAt: bkk('2026-12-07 07:50') },   // early Monday (quiet)
    { id: 4, createdAt: bkk('2026-12-07 08:00') },   // arrived at 08:00, allowed: sent on its own
  ];
  const p = R.dispatchPlan(items, BKK, bkk('2026-12-07 08:05'), 0);
  assert.deepEqual(p.push, [4]);
  assert.deepEqual(p.digest, { ids: [1, 2, 3] });
  assert.deepEqual(p.suppressed, []);
});
test('N23 dispatchPlan: the daily cap (10) stops pushes; the items stay in the bell list (suppressed)', () => {
  const items = Array.from({ length: 5 }, (_, i) => ({ id: i + 1, createdAt: bkk('2026-12-07 09:00') }));
  const p = R.dispatchPlan(items, BKK, bkk('2026-12-07 09:30'), 8, 10); // 8 already sent today
  assert.deepEqual(p.push, [1, 2]);
  assert.deepEqual(p.suppressed, [3, 4, 5]);
  assert.equal(R.DAILY_CAP, 10);
});
test('N24 dispatchPlan: a digest counts as one push against the cap', () => {
  const items = [{ id: 1, createdAt: bkk('2026-12-06 11:00') }, { id: 2, createdAt: bkk('2026-12-06 12:00') }];
  const p = R.dispatchPlan(items, BKK, bkk('2026-12-07 08:05'), 9, 10);
  assert.deepEqual(p.digest, { ids: [1, 2] });
  assert.deepEqual(p.suppressed, []);
});

test('N25 pushPayload shows the card title only: no feedback text, marks or personal data, even if they are passed in', () => {
  const p = R.pushPayload('checked', { title: 'Write the RA protocol', feedback: 'SECRET-FEEDBACK', mark: 'MARK-88', student_name: 'NAME-X', url: '#/tasks/123' });
  const s = JSON.stringify(p);
  assert.ok(!/SECRET-FEEDBACK|MARK-88|NAME-X/.test(s));
  assert.match(p.body, /Write the RA protocol/);
  assert.equal(p.url, '#/tasks/123');
  assert.ok(p.title.length > 0 && p.title.length <= 60);
});
test('N26 pushPayload titles are capped so the lock screen stays short', () => {
  const p = R.pushPayload('reminder', { title: 'x'.repeat(500), url: '#/tasks/1' });
  assert.ok(p.body.length <= 120);
});
test('N27 all 12 wordings approved by Gap (3 Dec): students may get them; an unknown or unapproved template still only goes to Gap', () => {
  assert.ok(Object.entries(R.TEMPLATES).every(([k, t]) => t.approved === true || k === 'chat'));   // 'chat' (v1.1) waits for Gap's OK of the wording
  assert.equal(R.canSend({ template: 'chat', recipientIsAdmin: false }), false); assert.equal(R.canSend({ template: 'chat', recipientIsAdmin: true }), true);
  assert.equal(R.canSend({ template: 'news_mention', recipientIsAdmin: false }), true); assert.equal(R.canSend({ template: 'news_mention', recipientIsAdmin: true }), true);
  assert.equal(R.canSend({ template: 'reminder', recipientIsAdmin: false }), true);
  assert.equal(R.TEMPLATES.reminder.title, 'You have a task due tomorrow'); assert.equal(R.TEMPLATES.late.title, 'A task is overdue');
  assert.equal(R.canSend({ template: 'reminder', recipientIsAdmin: true }), true);
  assert.equal(R.canSend({ template: 'signature', recipientIsAdmin: true }), true);
  assert.equal(R.canSend({ template: 'no_such_template', recipientIsAdmin: true }), false);
});
test('N28 which events push Gap instantly: submissions, signature requests, @mentions of him; not join requests or plain chat', () => {
  assert.equal(R.isInstantForAdmin('submission'), true);
  assert.equal(R.isInstantForAdmin('signature'), true);
  assert.equal(R.isInstantForAdmin('mention'), true);
  assert.equal(R.isInstantForAdmin('join_request'), false);
  assert.equal(R.isInstantForAdmin('chat_message'), false);
  assert.equal(R.isInstantForAdmin('card_done'), false);
});
test('N29 students also get push for: new task assigned, @mention, move decision, submission checked; plain chat does not', () => {
  for (const k of ['assigned', 'mention', 'move_decision', 'checked']) assert.equal(R.isPushForStudent(k), true, k);
  assert.equal(R.isPushForStudent('chat_message'), false);
});

test('N29 quiet hours can be switched off (start = end); weekends stay a separate option', () => {
  const wed = new Date('2026-12-02T20:00:00+07:00'), sat = new Date('2026-12-05T12:00:00+07:00');
  assert.equal(R.isQuiet(wed, { quietStart: '17:00', quietEnd: '08:00', weekends: true }), true);
  assert.equal(R.isQuiet(wed, { quietStart: '00:00', quietEnd: '00:00', weekends: true }), false, 'off: any hour');
  assert.equal(R.isQuiet(sat, { quietStart: '00:00', quietEnd: '00:00', weekends: true }), true, 'weekend option still applies');
  assert.equal(R.isQuiet(sat, { quietStart: '00:00', quietEnd: '00:00', weekends: false }), false);
});

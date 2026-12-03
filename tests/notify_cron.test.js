// Row 15b step 4: the cron's plan (pure). Times: Bangkok = UTC+7; 2026-12-07 is a Monday.
const test = require('node:test'), assert = require('node:assert/strict');
const { plan } = require('../scripts/notify_cron_lib.js');
const bkk = (s) => new Date(s.replace(' ', 'T') + ':00+07:00');
const part = (o = {}) => ({ partId: 'p1', taskId: 't1', title: 'Write the report', mode: 'individual', deadline: bkk('2026-12-10 12:00'), owners: ['a', 'b'], submitters: [], leadIds: ['lead'], doneCard: false, ...o });
const kinds = (r, k) => r.items.filter(i => i.kind === k);

test('NC1 reminder: a day before, to every owner who has not reported; not earlier; not after someone reported (individual)', () => {
  const s = { parts: [part({ submitters: ['b'] })], adminIds: ['gap'] };
  assert.equal(kinds(plan(s, bkk('2026-12-09 07:00')), 'reminder').length, 0, 'before the reminder time');
  const r = plan(s, bkk('2026-12-09 12:05'));
  assert.deepEqual(kinds(r, 'reminder').map(i => i.memberId), ['a'], 'b already reported');
  assert.equal(kinds(r, 'reminder')[0].title, 'Write the report'); assert.equal(kinds(r, 'reminder')[0].target, 'task:t1');
});
test('NC2 group card: one report finishes it for everyone, so nobody is reminded', () => {
  assert.equal(plan({ parts: [part({ mode: 'group', submitters: ['a'] })], adminIds: ['gap'] }, bkk('2026-12-09 12:05')).items.length, 0);
  assert.equal(kinds(plan({ parts: [part({ mode: 'group' })], adminIds: ['gap'] }, bkk('2026-12-09 12:05')), 'reminder').length, 2);
});
test('NC3 weekend deadline: the reminder moves to the Friday before', () => {
  const s = { parts: [part({ deadline: bkk('2026-12-07 12:00') })], adminIds: ['gap'] };   // Monday noon: a day before = Sunday -> Friday
  assert.equal(kinds(plan(s, bkk('2026-12-04 11:55')), 'reminder').length, 0, 'Friday morning: not yet');
  assert.equal(kinds(plan(s, bkk('2026-12-04 12:00')), 'reminder').length, 2, 'Friday noon: sent (not on the Sunday)');
});
test('NC4 late: every 2 days after the deadline, three times; after an outage only the latest; each slot has its own key', () => {
  const s = { parts: [part()], adminIds: ['gap'] };
  assert.equal(kinds(plan(s, bkk('2026-12-11 12:00')), 'late').length, 0, 'one day late: not yet');
  const r2 = kinds(plan(s, bkk('2026-12-12 12:00')), 'late'); assert.equal(r2.length, 2); assert.ok(r2[0].dedupe.includes('late0'));
  const r6 = kinds(plan(s, bkk('2026-12-16 12:00')), 'late'); assert.equal(r6.length, 2); assert.ok(r6[0].dedupe.includes('late2'));
  assert.ok(kinds(plan(s, bkk('2026-12-14 13:00')), 'late').every(i => i.dedupe.includes('late1')), 'catch-up sends only the latest slot');
});
test('NC5 escalation: at day 8 the lead is told once per late person; with no lead (or the lead herself is late) it goes to the admin', () => {
  const day8 = bkk('2026-12-18 12:00');
  const r = kinds(plan({ parts: [part()], adminIds: ['gap'] }, day8), 'escalation');
  assert.deepEqual(r.map(i => i.memberId).sort(), ['lead', 'lead'], 'a and b both late: the lead hears about both');
  assert.equal(new Set(r.map(i => i.dedupe)).size, 2, 'one notice per late person');
  assert.deepEqual(kinds(plan({ parts: [part({ leadIds: [] })], adminIds: ['gap'] }, day8), 'escalation').map(i => i.memberId), ['gap', 'gap']);
  assert.deepEqual(kinds(plan({ parts: [part({ owners: ['lead'], leadIds: ['lead'] })], adminIds: ['gap'] }, day8), 'escalation').map(i => i.memberId), ['gap'], 'the lead herself is late -> admin');
  assert.equal(kinds(plan({ parts: [part({ submitters: ['a', 'b'] })], adminIds: ['gap'] }, day8), 'escalation').length, 0, 'everyone reported: nothing');
});
test('NC6 a finished card sends nothing at all', () => {
  assert.equal(plan({ parts: [part({ doneCard: true })], adminIds: ['gap'] }, bkk('2026-12-12 12:00')).items.length, 0);
});
test('NC7 signature nudge: 2 days after it arrived, then every 2 days with no cap; "Not now" moves the first nudge to the chosen date', () => {
  const sig = (o = {}) => ({ id: 's1', title: 'Leave form', createdAt: bkk('2026-12-04 10:00'), lastNudgeAt: null, snoozeUntil: null, ...o });
  assert.equal(plan({ signatures: [sig()], adminIds: ['gap'] }, bkk('2026-12-06 09:59')).items.length, 0);
  const r = plan({ signatures: [sig()], adminIds: ['gap'] }, bkk('2026-12-06 10:00'));
  assert.deepEqual(r.items.map(i => [i.memberId, i.kind, i.target]), [['gap', 'signature_nudge', 'sig:s1']]); assert.equal(r.nudged[0].id, 's1');
  assert.equal(plan({ signatures: [sig({ lastNudgeAt: bkk('2026-12-06 10:00') })], adminIds: ['gap'] }, bkk('2026-12-07 10:00')).items.length, 0);
  assert.equal(plan({ signatures: [sig({ lastNudgeAt: bkk('2026-12-06 10:00') })], adminIds: ['gap'] }, bkk('2026-12-08 10:00')).items.length, 1, 'repeats');
  assert.equal(plan({ signatures: [sig({ snoozeUntil: bkk('2026-12-10 10:00') })], adminIds: ['gap'] }, bkk('2026-12-08 10:00')).items.length, 0, 'moved: quiet until the new date');
  assert.equal(plan({ signatures: [sig({ snoozeUntil: bkk('2026-12-10 10:00') })], adminIds: ['gap'] }, bkk('2026-12-10 10:00')).items.length, 1);
});
test('NC8 a fresh submission does NOT tell the student anything (the "checked" notice waits for Gap marking it reviewed)', () => {
  const r = plan({ submissions: [{ id: 'x1', memberId: 'a', taskId: 't1', title: 'Write the report', submittedAt: bkk('2026-12-09 10:00') }] }, bkk('2026-12-09 10:03'));
  assert.deepEqual(r.items.filter(i => i.kind === 'checked'), []);
});

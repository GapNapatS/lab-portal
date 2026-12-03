// Schedule page (v1.1): the calendar links and .ics file are built in the browser from the event; no calendar is ever linked to the site.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const S = require('../schedule.js');
const ev = { id: '11111111-1111-4111-8111-111111111111', title: 'Lab meeting, room 2; bring laptop', starts_at: '2026-12-10T03:00:00Z', ends_at: '2026-12-10T04:30:00Z', location: 'Room 1', link: 'https://teams.example/join', notes: 'Line one\nLine two' };

test('SC1 Google link: right host, UTC start/end stamps, title, place and the meeting link in the details', () => {
  const u = new URL(S.schGoogleUrl(ev));
  assert.equal(u.origin + u.pathname, 'https://calendar.google.com/calendar/render');
  assert.equal(u.searchParams.get('action'), 'TEMPLATE'); assert.equal(u.searchParams.get('dates'), '20261210T030000Z/20261210T043000Z');
  assert.equal(u.searchParams.get('text'), ev.title); assert.equal(u.searchParams.get('location'), 'Room 1');
  assert.match(u.searchParams.get('details'), /Line one\nLine two\n\nMeeting link: https:\/\/teams\.example\/join/);
});
test('SC2 Outlook link: right host, ISO start/end, subject', () => {
  const u = new URL(S.schOutlookUrl(ev));
  assert.equal(u.origin + u.pathname, 'https://outlook.office.com/calendar/0/deeplink/compose');
  assert.equal(u.searchParams.get('startdt'), '2026-12-10T03:00:00.000Z'); assert.equal(u.searchParams.get('enddt'), '2026-12-10T04:30:00.000Z'); assert.equal(u.searchParams.get('subject'), ev.title);
});
test('SC3 .ics: valid shape, CRLF lines, escaped commas/semicolons/newlines, stable UID', () => {
  const t = S.schIcs(ev);
  assert.ok(t.startsWith('BEGIN:VCALENDAR\r\n') && t.trimEnd().endsWith('END:VCALENDAR') && t.includes('BEGIN:VEVENT') && t.includes('END:VEVENT'));
  assert.ok(t.includes('SUMMARY:Lab meeting\\, room 2\\; bring laptop') && t.includes('DTSTART:20261210T030000Z') && t.includes('DTEND:20261210T043000Z'));
  assert.ok(t.includes('DESCRIPTION:Line one\\nLine two\\n\\nMeeting link: https://teams.example/join'));
  assert.ok(t.includes('UID:' + ev.id + '@lab-portal'));
  assert.ok(t.split('\r\n').every(l => !l.includes('\n')), 'no stray newlines inside a field');
});
test('SC4 no end time = one hour; past events are recognised by their end', () => {
  const open = { ...ev, ends_at: null };
  assert.equal(S.schEnd(open), '2026-12-10T04:00:00.000Z'); assert.ok(S.schIcs(open).includes('DTEND:20261210T040000Z'));
  assert.equal(S.schIsPast(ev, Date.parse('2026-12-10T04:29:00Z')), false); assert.equal(S.schIsPast(ev, Date.parse('2026-12-10T04:31:00Z')), true);
});
test('SC5 only http(s) meeting links are shown as links', () => {
  assert.equal(S.schLinkOk('https://a.b/c'), true); assert.equal(S.schLinkOk('http://a.b'), true);
  assert.equal(S.schLinkOk('javascript:alert(1)'), false); assert.equal(S.schLinkOk(''), false); assert.equal(S.schLinkOk(null), false);
});
test('SC6 the page is wired in: tab, script tag, release file list, escaped output, remembers the calendar on this device only', () => {
  const r = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  assert.match(r('app.js'), /\['schedule', '📅', 'Schedule'\]/); assert.ok(r('app.js').includes('schedule: () => viewSchedule()'));
  assert.match(r('index.html'), /<script src="schedule\.js\?v=/); assert.match(r('scripts/release_lib.js'), /whatsnew\|schedule/);
  const s = r('schedule.js');
  assert.ok(/esc\(e\.title\)/.test(s) && /esc\(e\.notes\)/.test(s) && /esc\(e\.location\)/.test(s) && /esc\(e\.link\)/.test(s), 'every event field is escaped');
  assert.ok(/localStorage/.test(s) && !/sb\.(from|rpc)\('[a-z_]*(calendar|pref)/.test(s), 'preference stays in the browser');
});
test('SC7 chat mute is wired in: header button, dialog, loaded mutes, bell kind', () => {
  const r = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  assert.ok(r('app.js').includes("id=\"mute\"") && r('app.js').includes('chatMuteDialog(S.chan)') && r('app.js').includes("from('channel_mutes')"));
  assert.ok(r('notify.js').includes("rpc('mute_channel'") && r('notify.js').includes("rpc('unmute_channel'") && r('notify.js').includes("chat: ['💬'"));
  assert.ok(r('app.js').includes("'🫀'"), 'the anatomical heart is in the picker');
});
test('SC8 a bare carriage return in a title cannot add a line to the .ics file', () => {
  const t = S.schIcs({ ...ev, title: 'Hi\rEVIL:injected', notes: 'a\rb' });
  assert.ok(!t.split('\r\n').some(l => l.startsWith('EVIL')) && !t.includes('\rEVIL'));
});

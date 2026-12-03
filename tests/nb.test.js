// Row 15b, build step 1+2: notification tables, who may read/write what, the instant-event triggers, deadline-move requests, signature snooze.
// Rules: "Lab Portal — Notifications (row 15b).md". Written BEFORE the migration (watched red first). Runs on BETA by default.
const test = require('node:test');
const { withTx, U, G, T, P, assert } = require('./lib.js');
const CH = '00000000-0000-4000-e000-0000000000c1';
const SIG = '00000000-0000-4000-e000-0000000000c2';
const n = async (root, sql, p = []) => Number((await root(sql, p))[0].n);
const chan = (root, gid = G.g1) => root("insert into public.channels (id, name, group_id, created_by) values ($1, 'chat', $2, $3)", [CH, gid, U.admin]);
const fresh = (root) => root('delete from public.notifications');
const say = (root, who, body) => root('insert into public.messages (channel_id, author_id, body) values ($1, $2, $3)', [CH, who, body]);
const count = (root, who, kind) => n(root, 'select count(*) n from public.notifications where member_id = $1 and kind = $2', [who, kind]);
const FIX = Object.values(U);   // beta also holds the real admin: only the fixture people are counted
const EP = 'https://fcm.googleapis.com/fcm/send/abc123';   // only real push-service hosts are accepted

// ---------- tables and access ----------
test('NB1 a person reads only their own bell list, cannot write rows, can only mark their own as read', () => withTx(async ({ as, root }) => {
  await fresh(root);
  await root("insert into public.notifications (member_id, kind, title) values ($1, 'assigned', 'Mine'), ($2, 'assigned', 'Hers')", [U.m1, U.m2]);
  const mine = await as(U.m1, 'select title from public.notifications');
  assert.deepEqual(mine.map(r => r.title), ['Mine']);
  await assert.rejects(as(U.m1, "insert into public.notifications (member_id, kind, title) values ($1, 'assigned', 'forged')", [U.m1]));
  await assert.rejects(as(U.m1, "update public.notifications set title = 'x'"));
  await assert.rejects(as(U.m1, 'delete from public.notifications'));
  await as(U.m1, 'select public.mark_notifications_read()');
  assert.equal(await n(root, 'select count(*) n from public.notifications where member_id = $1 and read_at is not null', [U.m1]), 1);
  assert.equal(await n(root, 'select count(*) n from public.notifications where member_id = $1 and read_at is not null', [U.m2]), 0, "someone else's stays unread");
  assert.equal((await as(null, 'select 1 from public.notifications').catch(() => 'denied')), 'denied', 'anonymous cannot read');
}));

test('NB2 push subscriptions: saved only through save_push_subscription (no direct insert); own read/delete only; https push-service hosts only; one row per endpoint; at most 5 devices', () => withTx(async ({ as, root }) => {
  await root('delete from public.push_subscriptions'); await root('delete from private.push_enabled_log');   // beta holds the real admin's phone; the rolled-back transaction starts from empty
  const save = (who, ep = EP) => as(who, 'select public.save_push_subscription($1, $2, $3, $4)', [ep, 'p'.repeat(20), 'a'.repeat(10), 'ua']);
  await save(U.m1);
  await assert.rejects(as(U.m1, 'insert into public.push_subscriptions (member_id, endpoint, p256dh, auth_key) values ($1, $2, $3, $4)', [U.m1, EP + '9', 'p'.repeat(20), 'a'.repeat(10)]), 'no direct insert');
  await assert.rejects(save(U.m1, 'http://insecure.example.test/x'), 'https only');
  await assert.rejects(save(U.m1, 'https://evil.example/x'), 'only known push-service hosts');
  await save(U.m1, 'https://web.push.apple.com/abc'); await save(U.m1, 'https://updates.push.services.mozilla.com/wpush/v2/x'); await save(U.m1, 'https://wns2-par02p.notify.windows.com/w/?token=x'); await save(U.m1, EP + '5');
  await assert.rejects(save(U.m1, EP + '6'), 'a 6th device is refused');
  await save(U.m1, EP + '5');   // re-saving an existing device is fine
  await save(U.m2);   // a phone that changes hands moves to the new person
  assert.equal(await n(root, 'select count(*) n from public.push_subscriptions where endpoint = $1 and member_id = $2', [EP, U.m2]), 1);
  assert.equal((await as(U.m1, 'select * from public.push_subscriptions')).length, 4);
  assert.equal((await as(U.admin, 'select * from public.push_subscriptions')).length, 0, 'not even the admin reads device keys');
  await as(U.m1, 'delete from public.push_subscriptions');
  assert.equal(await n(root, 'select count(*) n from public.push_subscriptions where member_id = $1', [U.m1]), 0);
}));

test('NB3 a private log keeps who ever turned push on, even after they turn it off; members cannot read it', () => withTx(async ({ as, root }) => {
  await root('delete from public.push_subscriptions'); await root('delete from private.push_enabled_log');   // beta holds the real admin's phone; the rolled-back transaction starts from empty
  await as(U.m1, 'select public.save_push_subscription($1, $2, $3, $4)', [EP, 'p'.repeat(20), 'a'.repeat(10), 'ua']);
  await as(U.m1, 'delete from public.push_subscriptions');
  const r = await root('select member_id, first_enabled_at from private.push_enabled_log');
  assert.equal(r.length, 1); assert.equal(r[0].member_id, U.m1);
  await assert.rejects(as(U.admin, 'select * from private.push_enabled_log'), /permission denied/);
}));

test('NB4 notification settings: own row only; time zone and times must be valid; defaults are Bangkok 17:00-08:00 no weekends', () => withTx(async ({ as, root }) => {
  await as(U.m1, 'insert into public.notification_prefs (member_id) values ($1)', [U.m1]);
  const d = (await as(U.m1, 'select * from public.notification_prefs'))[0];
  assert.equal(d.tz, 'Asia/Bangkok'); assert.equal(String(d.quiet_start).slice(0, 5), '17:00'); assert.equal(String(d.quiet_end).slice(0, 5), '08:00'); assert.equal(d.weekends, true);
  await as(U.m1, "update public.notification_prefs set tz = 'Europe/London', quiet_start = '18:30', weekends = false where member_id = $1", [U.m1]);
  await assert.rejects(as(U.m1, "update public.notification_prefs set tz = 'Mars/Olympus' where member_id = $1", [U.m1]), 'a made-up time zone is refused');
  await assert.rejects(as(U.m1, "update public.notification_prefs set quiet_start = '25:00' where member_id = $1", [U.m1]));
  await assert.rejects(as(U.m2, 'insert into public.notification_prefs (member_id) values ($1)', [U.m1]), 'not for someone else');
  assert.equal((await as(U.m2, 'select * from public.notification_prefs')).length, 0);
  await assert.rejects(as(U.m1, "update public.notification_prefs set push_lost_at = now() where member_id = $1", [U.m1]), 'the lost-push flag is set by the sender, not the browser');
}));

// ---------- instant events ----------
test('NB5 a submission tells every admin once (card title only), never the student or the lead', () => withTx(async ({ as, root }) => {
  await fresh(root);
  await as(U.m1, "insert into public.submissions (part_id, task_id, member_id, text) values ($1, $2, $3, 'my work')", [P.p2, T.t1, U.m1]);
  const rows = await root("select member_id, title, target from public.notifications where kind = 'submission' and member_id = any($1)", [FIX]);
  assert.equal(rows.length, 1); assert.equal(rows[0].member_id, U.admin); assert.equal(rows[0].title, 'Individual task');
  assert.equal(rows[0].target, 'task:' + T.t1);
}));

test('NB6 a signature request tells the admin; the requester gets nothing', () => withTx(async ({ as, root }) => {
  await fresh(root);
  await as(U.m1, "insert into public.signature_requests (id, requester_id, title, file_path, file_name) values ($1, $2, 'Leave form', $3, 'form.pdf')", [SIG, U.m1, U.m1 + '/' + SIG + '/form.pdf']);
  assert.equal(await count(root, U.admin, 'signature'), 1);
  assert.equal(await n(root, 'select count(*) n from public.notifications where member_id <> $1 and member_id = any($2)', [U.admin, FIX]), 0);
  assert.equal((await root("select target from public.notifications where kind = 'signature' and member_id = $1", [U.admin]))[0].target, 'sig:' + SIG);
}));

test('NB7 mentions: a named person, the admins role, or a group role is told; self, people who cannot see the channel, and plain chat are not', () => withTx(async ({ as, root }) => {
  await fresh(root); await chan(root);
  await say(root, U.m1, 'hi <@' + U.m2 + '> and <@' + U.m3 + '> and <@' + U.m1 + '>');   // m3 is in group two: cannot see this channel
  assert.equal(await count(root, U.m2, 'mention'), 1);
  assert.equal(await count(root, U.m3, 'mention'), 0, 'cannot see the channel');
  assert.equal(await count(root, U.m1, 'mention'), 0, 'not yourself');
  await say(root, U.m1, 'ping <@&admins>');
  assert.equal(await count(root, U.admin, 'mention'), 1, 'admins role');
  await say(root, U.m1, 'group <@&' + G.g1 + '>');
  assert.equal(await count(root, U.lead, 'mention'), 1, 'group role reaches members of that group');
  assert.equal(await count(root, U.m2, 'mention'), 2);
  await say(root, U.m1, 'just chatting, no mention');
  assert.equal(await n(root, "select count(*) n from public.notifications where kind = 'mention' and member_id = any($1)", [FIX]), 4);
  await as(U.admin, 'insert into public.messages (channel_id, author_id, body) values ($1, $2, $3)', [CH, U.admin, 'hey <@everyone>']);
  assert.equal(await n(root, "select count(*) n from public.notifications where kind = 'mention' and member_id = any($1)", [FIX]), 4, '@everyone is a red bubble only, no bell entry or push');
  assert.equal((await root("select title from public.notifications where kind = 'mention' and member_id = $1 limit 1", [U.m2]))[0].title, 'chat', 'lock screen shows the channel name, never the message');
}));

test('NB8 a new task assigned to people tells them (named, group, whole lab) once the task is open', () => withTx(async ({ root }) => {
  await fresh(root);
  await root("update public.tasks set status = 'open' where id = $1", [T.t3]);   // draft -> open, assign_all
  assert.ok(await count(root, U.m3, 'assigned') >= 1 && await count(root, U.lead, 'assigned') >= 1);
  const m1before = await count(root, U.m1, 'assigned');
  assert.equal(await count(root, U.pend, 'assigned'), 0, 'pending and removed people get nothing');
  assert.equal(await count(root, U.gone, 'assigned'), 0);
  await root("update public.tasks set title = 'renamed' where id = $1", [T.t3]);
  assert.equal(await count(root, U.m1, 'assigned'), m1before, 'an edit does not tell them again');
}));

// ---------- deadline-move requests ----------
const ask = (as, who, part = P.p2, reason = 'I have an exam that week', when = "now() + interval '9 days'") =>
  as(who, `insert into public.deadline_move_requests (part_id, requester_id, reason, requested_deadline) values ($1, $2, $3, ${when}) returning id`, [part, who, reason]);

test('NB9 move request goes to the lead of the card (not the admin); a lead asking goes to the admin; a card with no lead goes to the admin', () => withTx(async ({ as, root }) => {
  await fresh(root);
  await ask(as, U.m1);
  assert.equal(await count(root, U.lead, 'move_request'), 1);
  assert.equal(await count(root, U.admin, 'move_request'), 0, 'Gap is not told about moves a lead can approve');
  await ask(as, U.lead);
  assert.equal(await count(root, U.admin, 'move_request'), 1, 'the lead herself asks -> admin');
  await root("update public.tasks set status = 'open' where id = $1", [T.t4]);
  await root("insert into public.task_parts (id, task_id, title, deadline) values ('00000000-0000-4000-d000-0000000000a9', $1, 'solo', now() + interval '4 days')", [T.t4]);
  await ask(as, U.m3, '00000000-0000-4000-d000-0000000000a9');
  assert.equal(await count(root, U.admin, 'move_request'), 2, 'no lead on the card -> admin');
}));

test('NB10 request rules: reason needed, must be assigned, future date, one open request per part and person', () => withTx(async ({ as }) => {
  await assert.rejects(ask(as, U.m1, P.p2, 'x'), 'reason too short');
  await assert.rejects(ask(as, U.m1, P.p2, 'a fine reason', "now() - interval '1 day'"), 'must be in the future');
  await assert.rejects(ask(as, U.m3, P.p2), 'not assigned to that task');
  await ask(as, U.m1);
  await assert.rejects(ask(as, U.m1), 'one open request at a time');
  await assert.rejects(as(U.m2, 'insert into public.deadline_move_requests (part_id, requester_id, reason, requested_deadline) values ($1, $2, $3, now() + interval \'9 days\')', [P.p2, U.m1, 'pretending to be Mo']));
}));

test('NB11 the target decides: approving moves the deadline and tells the student; refusing keeps it; others cannot decide; no second decision', () => withTx(async ({ as, root }) => {
  const r1 = (await ask(as, U.m1))[0].id;
  const before = (await root('select deadline from public.task_parts where id = $1', [P.p2]))[0].deadline;
  await assert.rejects(as(U.m2, 'select public.decide_move_request($1, true)', [r1]), 'a classmate cannot decide');
  await assert.rejects(as(U.m1, 'select public.decide_move_request($1, true)', [r1]), 'nor can the requester');
  await as(U.lead, 'select public.decide_move_request($1, false)', [r1]);
  assert.equal(+(await root('select deadline from public.task_parts where id = $1', [P.p2]))[0].deadline, +before, 'refused: deadline unchanged');
  assert.equal(await count(root, U.m1, 'move_decision'), 1);
  await assert.rejects(as(U.lead, 'select public.decide_move_request($1, true)', [r1]), 'a second decision is refused');
  const r2 = (await ask(as, U.m1))[0].id;
  await as(U.lead, 'select public.decide_move_request($1, true)', [r2]);
  const want = (await root('select requested_deadline from public.deadline_move_requests where id = $1', [r2]))[0].requested_deadline;
  assert.equal(+(await root('select deadline from public.task_parts where id = $1', [P.p2]))[0].deadline, +want, 'approved: deadline moved');
  assert.equal(await count(root, U.m1, 'move_decision'), 2);
  const r3 = (await ask(as, U.m2))[0].id;
  await as(U.admin, 'select public.decide_move_request($1, true)', [r3]);   // the admin may always decide
  assert.equal((await root('select status from public.deadline_move_requests where id = $1', [r3]))[0].status, 'approved');
}));

test('NB12 who can read a move request: the requester and the person it was sent to (and the admin), nobody else', () => withTx(async ({ as }) => {
  await ask(as, U.m1);
  assert.equal((await as(U.m1, 'select * from public.deadline_move_requests')).length, 1);
  assert.equal((await as(U.lead, 'select * from public.deadline_move_requests')).length, 1);
  assert.equal((await as(U.admin, 'select * from public.deadline_move_requests')).length, 1);
  assert.equal((await as(U.m2, 'select * from public.deadline_move_requests')).length, 0);
  await assert.rejects(as(U.m1, "update public.deadline_move_requests set status = 'approved'"), 'status is set only through decide_move_request');
}));

// ---------- signature snooze ----------
test('NB13 snooze a signature: default 2 days, own choice allowed; admin only; only while pending', () => withTx(async ({ as, root }) => {
  await as(U.m1, "insert into public.signature_requests (id, requester_id, title, file_path, file_name) values ($1, $2, 'Leave form', $3, 'form.pdf')", [SIG, U.m1, U.m1 + '/' + SIG + '/form.pdf']);
  await assert.rejects(as(U.m1, 'select public.snooze_signature($1)', [SIG]), 'the requester cannot snooze');
  await as(U.admin, 'select public.snooze_signature($1)', [SIG]);
  const d = (await root("select extract(epoch from (snoozed_until - now())) / 86400 as days from public.signature_requests where id = $1", [SIG]))[0].days;
  assert.ok(d > 1.99 && d < 2.01, 'default 2 days, got ' + d);
  await as(U.admin, "select public.snooze_signature($1, now() + interval '5 days')", [SIG]);
  assert.ok((await root("select extract(epoch from (snoozed_until - now())) / 86400 as days from public.signature_requests where id = $1", [SIG]))[0].days > 4.9);
  await assert.rejects(as(U.admin, "select public.snooze_signature($1, now() - interval '1 day')", [SIG]), 'must be in the future');
  await root("update public.signature_requests set status = 'declined' where id = $1", [SIG]);
  await assert.rejects(as(U.admin, 'select public.snooze_signature($1)', [SIG]), 'only pending ones');
}));

// ---------- the call to the sender ----------
test('NB14 an instant event calls the sender once when the sender is configured, and quietly does nothing when it is not', () => withTx(async ({ as, root }) => {
  await root('delete from private.push_config');   // beta is configured for real; this test starts unconfigured (rolled back)
  const sub = () => as(U.m1, "insert into public.submissions (part_id, task_id, member_id, text) values ($1, $2, $3, 'work')", [P.p2, T.t1, U.m1]);
  const queued = () => n(root, "select count(*) n from net.http_request_queue where url like 'https://sender.example.test/%'");
  await sub();
  assert.equal(await queued(), 0, 'no configuration: no call, no error');
  await root("insert into private.push_config (key, value) values ('url', 'https://sender.example.test/send-push'), ('secret', 'test-secret')");
  await as(U.m1, "insert into public.submissions (part_id, task_id, member_id, text) values ($1, $2, $3, 'more')", [P.p2, T.t1, U.m1]);
  assert.equal(await queued(), 1);
  const h = (await root("select headers from net.http_request_queue where url like 'https://sender.example.test/%'"))[0].headers;
  assert.equal(h['x-push-secret'], 'test-secret');
  await assert.rejects(as(U.admin, 'select * from private.push_config'), /permission denied/, 'the shared secret is unreadable to members, admin included');
}));

// ---------- a notice goes away when the thing it is about is done (Gap, 3 Dec) ----------
test('NB15 a signature notice disappears when the request is signed or declined; a deadline notice when my parts are all handed in or the task closes; a move request when decided', () => withTx(async ({ as, root }) => {
  await fresh(root);
  const sigReq = (id) => root("insert into public.signature_requests (id, requester_id, title, file_path, file_name) values ($1, $2, 'Form', $3, 'f.pdf')", [id, U.m1, U.m1 + '/' + id + '/f.pdf']);
  await sigReq(SIG);
  assert.equal(await count(root, U.admin, 'signature'), 1);
  await root("update public.signature_requests set status = 'signed', signed_path = $2 where id = $1", [SIG, U.m1 + '/' + SIG + '/signed.pdf']);
  assert.equal(await count(root, U.admin, 'signature'), 0, 'signed: gone');
  const SIG2 = '00000000-0000-4000-e000-0000000000c3'; await sigReq(SIG2);
  await root("update public.signature_requests set status = 'declined' where id = $1", [SIG2]);
  assert.equal(await count(root, U.admin, 'signature'), 0, 'declined: gone');
  // deadline notices for task t1 (parts p1, p2)
  await root("insert into public.notifications (member_id, kind, title, target, dedupe_key) values ($1, 'reminder', 'Individual task', $2, 'x1'), ($3, 'reminder', 'Individual task', $2, 'x2')", [U.m1, 'task:' + T.t1, U.m2]);
  await as(U.m1, "insert into public.submissions (part_id, task_id, member_id, text) values ($1, $2, $3, 'a')", [P.p1, T.t1, U.m1]);
  assert.equal(await count(root, U.m1, 'reminder'), 1, 'one part still open: stays');
  await as(U.m1, "insert into public.submissions (part_id, task_id, member_id, text) values ($1, $2, $3, 'b')", [P.p2, T.t1, U.m1]);
  assert.equal(await count(root, U.m1, 'reminder'), 0, 'all my parts handed in: gone');
  assert.equal(await count(root, U.m2, 'reminder'), 1, "someone else's notice stays");
  await root("update public.tasks set status = 'closed' where id = $1", [T.t1]);
  assert.equal(await count(root, U.m2, 'reminder'), 0, 'task closed: gone for everyone');
  // a move request notice goes once somebody decides
  const rid = (await root("insert into public.deadline_move_requests (part_id, requester_id, reason, requested_deadline) values ($1, $2, 'sick', now() + interval '9 days') returning id", [P.p3, U.m1]))[0].id;
  await root("insert into public.notifications (member_id, kind, title, target, dedupe_key) values ($1, 'move_request', 'Poster', $2, 'mv')", [U.lead, 'moves:' + rid]);
  await root("update public.deadline_move_requests set status = 'refused', decided_at = now() where id = $1", [rid]);
  assert.equal(await count(root, U.lead, 'move_request'), 0, 'decided: gone');
}));

// ---------- security gate fixes before production (security-manager, 3 Dec) ----------
test('NB16 the bell channel is private: a person joins only their own notes-<id> topic', () => withTx(async ({ as, root }) => {
  const see = async (u, topic) => (await as(u, "with s as (select set_config('realtime.topic',$1,true)) select count(*)::int n from realtime.messages, s", [topic]))[0].n;
  await root("insert into realtime.messages (topic, extension, payload, event, private) values ($1, 'postgres_changes', '{}', 'x', true)", ['notes-' + U.m1]);
  assert.equal(await see(U.m1, 'notes-' + U.m1), 1, 'own topic');
  assert.equal(await see(U.m2, 'notes-' + U.m1), 0, "someone else's topic");
  assert.equal((await as(null, "with s as (select set_config('realtime.topic',$1,true)) select count(*)::int n from realtime.messages, s", ['notes-' + U.m1]).catch(() => [{ n: 0 }]))[0].n, 0, 'anonymous');
}));

test('NB17 forgetting a person (keep submissions or not) removes their notices, devices, settings, move requests and push log; retention drops old notices and decided requests', () => withTx(async ({ root }) => {
  await fresh(root); await root('delete from public.push_subscriptions'); await root('delete from private.push_enabled_log');
  const seed = async () => {
    await root("insert into public.notifications (member_id, kind, title) values ($1, 'assigned', 'x')", [U.m1]);
    await root("insert into public.push_subscriptions (member_id, endpoint, p256dh, auth_key) values ($1, $2, $3, $4)", [U.m1, EP, 'p'.repeat(20), 'a'.repeat(10)]);
    await root("insert into public.notification_prefs (member_id) values ($1) on conflict do nothing", [U.m1]);
    await root("insert into public.deadline_move_requests (part_id, requester_id, reason, requested_deadline) values ($1, $2, 'sick', now() + interval '9 days')", [P.p3, U.m1]);
    await root("insert into private.push_enabled_log (member_id) values ($1) on conflict do nothing", [U.m1]);
  };
  const left = () => n(root, `select (select count(*) from public.notifications where member_id = $1) + (select count(*) from public.push_subscriptions where member_id = $1)
    + (select count(*) from public.notification_prefs where member_id = $1) + (select count(*) from public.deadline_move_requests where requester_id = $1) + (select count(*) from private.push_enabled_log where member_id = $1) n`, [U.m1]);
  await seed(); assert.ok(await left() >= 5);
  await root('select * from private.forget_member($1, true)', [U.m1]);
  assert.equal(await left(), 0, 'scrubbed account keeps no notification data');
  // retention
  await root("insert into public.notifications (member_id, kind, title, created_at) values ($1, 'assigned', 'old', now() - interval '100 days'), ($1, 'assigned', 'new', now())", [U.m2]);
  await root("insert into public.deadline_move_requests (part_id, requester_id, reason, requested_deadline, status, decided_at) values ($1, $2, 'old', now() + interval '9 days', 'refused', now() - interval '400 days')", [P.p3, U.m2]);
  const dry = await root('select * from private.apply_retention(true)'); assert.ok(dry.some(r => r.what === 'notifications' && Number(r.n) >= 1) && dry.some(r => r.what === 'decided move requests' && Number(r.n) >= 1));
  await root('select * from private.apply_retention(false)');
  assert.equal(await n(root, "select count(*) n from public.notifications where member_id = $1", [U.m2]), 1, 'only the recent notice stays');
  assert.equal(await n(root, "select count(*) n from public.deadline_move_requests where requester_id = $1 and reason = 'old'", [U.m2]), 0);
}));

test('NB18 anonymous callers cannot run any of the new functions', () => withTx(async ({ root }) => {
  const fns = ['public.mark_notifications_read()', 'public.save_push_subscription(text,text,text,text)', 'public.snooze_signature(uuid,timestamptz)', 'public.decide_move_request(uuid,boolean)', 'public.is_move_target(uuid,uuid)'];
  for (const f of fns) {
    const ok = await root("select to_regprocedure($1) is not null e", [f]);
    assert.equal(ok[0].e, true, f + ' exists');
    assert.equal((await root("select has_function_privilege('anon', $1::regprocedure, 'execute') a", [f]))[0].a, false, f + ' must not be callable by anon');
  }
  assert.equal((await root("select count(*)::int n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'private' and p.proname like 'tg\\_clear\\_%' and has_function_privilege('anon', p.oid, 'execute')"))[0].n, 0, 'trigger helpers closed too');
}));

test('NB19 the 5-minute reminder job runs inside the database (pg_cron calls the notify-cron function); nobody outside can start it', () => withTx(async ({ root }) => {
  assert.equal((await root("select count(*)::int n from cron.job where jobname = 'notify-cron' and schedule = '*/5 * * * *'"))[0].n, 1);
  assert.equal((await root("select has_function_privilege('anon', 'private.kick_cron()', 'execute') a, has_function_privilege('authenticated', 'private.kick_cron()', 'execute') b"))[0].a, false);
  assert.equal((await root("select has_function_privilege('authenticated', 'private.kick_cron()', 'execute') b"))[0].b, false);
}));

test('NB20 a removed member reads NOTHING from any table (own notices and devices included) and cannot call the notification functions', () => withTx(async ({ as, root }) => {
  await root("insert into public.notifications (member_id, kind, title) values ($1, 'assigned', 'old')", [U.m1]);
  await root("update public.members set status = 'removed' where id = $1", [U.m1]);
  const tables = (await root("select tablename t from pg_tables where schemaname = 'public' order by 1")).map(r => r.t);
  const leaks = [];
  for (const t of tables) {
    const rows = await as(U.m1, `select count(*)::int n from public."${t}"`).catch(() => [{ n: 0 }]);
    if (t !== 'members' && rows[0].n > 0) leaks.push(t + ':' + rows[0].n);
  }
  assert.deepEqual(leaks, [], 'a removed member can still read these tables');
  assert.equal((await as(U.m1, 'select count(*)::int n from storage.objects'))[0].n, 0, 'and no stored files');
  await as(U.m1, 'select public.mark_notifications_read()');
  assert.equal((await root('select count(*)::int n from public.notifications where member_id = $1 and read_at is not null', [U.m1]))[0].n, 0, 'a removed member changes nothing');
}));

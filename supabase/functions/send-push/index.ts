// Row 15b: the sender. Called (a) by the database right after an instant event, (b) by the 5-minute GitHub Actions cron. Same job both times:
// take every unsent bell entry, apply the rules (wording approved? quiet hours? daily cap? does the person even have push on?), send, record what happened.
// Auth: header x-push-secret must equal the function secret PUSH_SHARED_SECRET (deployed with --no-verify-jwt, because the caller is the database, not a signed-in person).
// Secrets (function secrets, never in the repo): PUSH_SHARED_SECRET, VAPID_PRIVATE_KEY, VAPID_PUBLIC_KEY, VAPID_SUBJECT. SUPABASE_URL and the service key are provided by the platform.
// The rules come from ../_shared/notify_rules.mjs (generated from scripts/notify_rules.js, tested N1-N29).
import { sendPush } from '../_shared/webpush.mjs';
import * as R from '../_shared/notify_rules.mjs';

const BASE = Deno.env.get('SUPABASE_URL')!, KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, SECRET = Deno.env.get('PUSH_SHARED_SECRET') || '';
const vapid = { publicKey: Deno.env.get('VAPID_PUBLIC_KEY')!, privateKey: Deno.env.get('VAPID_PRIVATE_KEY')!, subject: Deno.env.get('VAPID_SUBJECT') || 'https://gapnapats.github.io/lab-portal/' };

const rest = (path: string, init: RequestInit = {}) => fetch(`${BASE}/rest/v1/${path}`, {
  ...init, headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'content-type': 'application/json', Prefer: 'return=representation', ...(init.headers || {}) } });
const get = async (path: string) => { const r = await rest(path); if (!r.ok) throw new Error(`GET ${path.split('?')[0]} ${r.status}`); return await r.json(); };
const patch = async (path: string, body: unknown) => { const r = await rest(path, { method: 'PATCH', body: JSON.stringify(body) }); if (!r.ok) throw new Error(`PATCH ${path.split('?')[0]} ${r.status}`); return await r.json(); };
const inList = (a: string[]) => '(' + a.join(',') + ')';
const same = (a: string, b: string) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

const urlFor = (target: string | null) => target ? `./?open=${encodeURIComponent(target)}` : './';

async function flush() {
  const now = new Date(), iso = (d: Date) => d.toISOString();
  // claim: stamp pushed_at on everything unsent so a second, overlapping call skips it (a claim older than 5 minutes is a crashed call and is taken over)
  const claimed: any[] = await patch(
    `notifications?push_state=eq.pending&created_at=gte.${iso(new Date(+now - 7 * 864e5))}&or=(pushed_at.is.null,pushed_at.lt.${iso(new Date(+now - 5 * 6e4))})&select=id,member_id,kind,title,target,created_at`,
    { pushed_at: iso(now) });
  const out = { claimed: claimed.length, sent: 0, digest: 0, held: 0, unapproved: 0, no_subscription: 0, suppressed: 0, failed: 0, dropped_subscriptions: 0 };
  if (!claimed.length) return out;
  const mids = [...new Set(claimed.map((c) => c.member_id))];
  const [members, prefsRows, subs, recent] = await Promise.all([
    get(`members?id=in.${inList(mids)}&select=id,role`),
    get(`notification_prefs?member_id=in.${inList(mids)}`),
    get(`push_subscriptions?member_id=in.${inList(mids)}&select=id,member_id,endpoint,p256dh,auth_key`),
    get(`notifications?member_id=in.${inList(mids)}&push_state=in.(sent,digest)&pushed_at=gte.${iso(new Date(+now - 864e5))}&select=member_id`),
  ]);
  const setState = (ids: string[], state: string) => ids.length ? patch(`notifications?id=in.${inList(ids)}`, { push_state: state, pushed_at: iso(now) }) : Promise.resolve();
  const release = (ids: string[]) => ids.length ? patch(`notifications?id=in.${inList(ids)}`, { pushed_at: null }) : Promise.resolve();

  for (const mid of mids) {
    const mine = claimed.filter((c) => c.member_id === mid), isAdmin = members.find((m: any) => m.id === mid)?.role === 'admin';
    const p = prefsRows.find((x: any) => x.member_id === mid);
    const prefs = p ? { tz: p.tz, quietStart: String(p.quiet_start).slice(0, 5), quietEnd: String(p.quiet_end).slice(0, 5), weekends: p.weekends } : undefined;
    // 1. wording not approved yet -> only an admin may receive it; students keep the bell entry only
    const okItems = mine.filter((c) => R.canSend({ template: c.kind, recipientIsAdmin: isAdmin }));
    const blocked = mine.filter((c) => !okItems.includes(c));
    await setState(blocked.map((c) => c.id), 'unapproved'); out.unapproved += blocked.length;
    if (!okItems.length) continue;
    // 2. no device registered -> bell only
    const mySubs = subs.filter((s: any) => s.member_id === mid);
    if (!mySubs.length) { await setState(okItems.map((c) => c.id), 'no_subscription'); out.no_subscription += okItems.length; continue; }
    // 3. quiet hours / daily cap
    const sentToday = recent.filter((r: any) => r.member_id === mid).length;
    const plan = R.dispatchPlan(okItems.map((c) => ({ id: c.id, createdAt: new Date(c.created_at) })), prefs, now, sentToday);
    const decided = new Set([...plan.push, ...(plan.digest?.ids || []), ...plan.suppressed]);
    const waiting = okItems.filter((c) => !decided.has(c.id)).map((c) => c.id);
    await release(waiting); out.held += waiting.length;
    await setState(plan.suppressed, 'suppressed'); out.suppressed += plan.suppressed.length;
    // 4. send
    const deliver = async (payload: unknown) => {
      let ok = false;
      for (const s of mySubs) {
        const r = await sendPush({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth_key } }, payload, vapid).catch(() => ({ ok: false, gone: false, status: 0 }));
        if (r.ok) ok = true;
        if (r.gone) { await rest(`push_subscriptions?id=eq.${s.id}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }); out.dropped_subscriptions++; }
      }
      return ok;
    };
    for (const id of plan.push) {
      const c = okItems.find((x) => x.id === id)!;
      const ok = await deliver(R.pushPayload(c.kind, { title: c.title, url: urlFor(c.target) }));
      await setState([id], ok ? 'sent' : 'failed'); ok ? out.sent++ : out.failed++;
    }
    if (plan.digest) {
      const ok = await deliver(R.pushPayload('digest', { url: './' }));
      await setState(plan.digest.ids, ok ? 'digest' : 'failed'); ok ? out.digest++ : out.failed++;
    }
    // every device of this person died -> the site shows "turn notifications back on"
    const left = await get(`push_subscriptions?member_id=eq.${mid}&select=id`);
    if (!left.length) await patch(`notification_prefs?member_id=eq.${mid}`, { push_lost_at: iso(now) });
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 });
  if (!SECRET || !same(req.headers.get('x-push-secret') || '', SECRET)) return new Response('forbidden', { status: 403 });
  try { return Response.json(await flush()); }
  catch (e) { console.error('flush failed', String(e)); return Response.json({ error: 'flush failed' }, { status: 500 }); }
});

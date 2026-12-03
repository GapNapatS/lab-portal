// Row 15b: our own Web Push sender (supabase/functions/_shared/webpush.mjs). No database, no network.
// Cross-check: the `web-push` package (the common reference implementation) encrypts a message; OUR decrypt must read it.
// Then OUR encrypt must be read by that same decrypt. Both directions agreeing is the evidence the format is right.
const test = require('node:test'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const subtle = globalThis.crypto.subtle;
const load = () => import('../supabase/functions/_shared/webpush.mjs');

async function receiver() {   // a fake phone: P-256 key + 16 byte auth secret
  const kp = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const pub = new Uint8Array(await subtle.exportKey('raw', kp.publicKey)), auth = crypto.randomBytes(16);
  const { b64u } = await load();
  return { kp, pub, auth, sub: { endpoint: 'https://push.example.test/abc', keys: { p256dh: b64u.enc(pub), auth: b64u.enc(auth) } } };
}
async function decrypt(body, r) {   // RFC 8291 section 3.4, written independently from the encrypt side
  const { } = await load();
  const salt = body.slice(0, 16), idlen = body[20], asPub = body.slice(21, 21 + idlen), ct = body.slice(21 + idlen);
  const hk = async (s, ikm, info, n) => new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: s, info }, await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8));
  const ecdh = new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: await subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []) }, r.kp.privateKey, 256));
  const ikm = await hk(r.auth, ecdh, Buffer.concat([Buffer.from('WebPush: info\0'), r.pub, asPub]), 32);
  const cek = await hk(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16), nonce = await hk(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const pt = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: nonce }, await subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']), ct));
  assert.equal(pt[pt.length - 1], 2, 'last-record delimiter');
  return Buffer.from(pt.slice(0, -1)).toString('utf8');
}

test('WP1 our decrypt reads a message encrypted by the reference web-push package', async () => {
  const webpush = await import('web-push'), r = await receiver();
  const d = await webpush.generateRequestDetails(r.sub, 'hello from the reference');
  assert.equal(await decrypt(new Uint8Array(d.body), r), 'hello from the reference');
});
test('WP2 the reference decrypt-side agrees with OUR encryption (message, Thai text, and a long one)', async () => {
  const { encryptPayload } = await load(), r = await receiver();
  for (const m of ['{"title":"Due tomorrow"}', 'ส่งงานแล้วหรือยัง ✓', 'x'.repeat(3000)]) assert.equal(await decrypt(await encryptPayload(m, r.sub), r), m);
  await assert.rejects(encryptPayload('x'.repeat(4000), r.sub), /too large/);
});
test('WP3 body layout: 16 byte salt, record size 4096, 65 byte sender key, then ciphertext; two sends never share a salt', async () => {
  const { encryptPayload } = await load(), r = await receiver();
  const a = await encryptPayload('hi', r.sub), b = await encryptPayload('hi', r.sub);
  assert.equal(new DataView(a.buffer).getUint32(16), 4096); assert.equal(a[20], 65); assert.equal(a[21], 4);
  assert.notDeepEqual(a.slice(0, 16), b.slice(0, 16));
});
test('WP4 the VAPID token verifies against the public key and names the push service origin', async () => {
  const { vapidHeaders, b64u } = await load();
  const kp = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }), jwk = kp.privateKey.export({ format: 'jwk' });
  const pub = Buffer.concat([Buffer.from([4]), b64u.dec(jwk.x), b64u.dec(jwk.y)]);
  const h = await vapidHeaders('https://web.push.apple.com/some/long/path', { publicKey: b64u.enc(pub), privateKey: jwk.d, subject: 'https://example.test/' }, 1000);
  const m = h.Authorization.match(/^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/); assert.ok(m, h.Authorization);
  assert.equal(m[4], b64u.enc(pub));
  const claims = JSON.parse(Buffer.from(m[2], 'base64url')); assert.deepEqual(claims, { aud: 'https://web.push.apple.com', exp: 1000 + 43200, sub: 'https://example.test/' });
  const ok = crypto.verify('sha256', Buffer.from(m[1] + '.' + m[2]), { key: kp.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(m[3], 'base64url'));
  assert.equal(ok, true);
});
test('WP5 sendPush reports success, and "gone" for 404/410 so the dead subscription can be dropped', async () => {
  const { sendPush, b64u } = await load(), r = await receiver();
  const kp = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }), jwk = kp.privateKey.export({ format: 'jwk' });
  const vapid = { publicKey: b64u.enc(Buffer.concat([Buffer.from([4]), b64u.dec(jwk.x), b64u.dec(jwk.y)])), privateKey: jwk.d, subject: 'https://example.test/' };
  let seen; const mk = (status) => async (url, o) => { seen = { url, o }; return { status, arrayBuffer: async () => new ArrayBuffer(0) }; };
  assert.deepEqual(await sendPush(r.sub, { title: 'x' }, vapid, { fetchImpl: mk(201) }), { ok: true, status: 201, gone: false });
  assert.equal(seen.o.headers['Content-Encoding'], 'aes128gcm'); assert.equal(seen.o.headers.TTL, '86400'); assert.match(seen.o.headers.Authorization, /^vapid t=/);
  assert.equal((await sendPush(r.sub, {}, vapid, { fetchImpl: mk(410) })).gone, true);
  assert.equal((await sendPush(r.sub, {}, vapid, { fetchImpl: mk(404) })).gone, true);
  assert.deepEqual(await sendPush(r.sub, {}, vapid, { fetchImpl: mk(500) }), { ok: false, status: 500, gone: false });
});
test('WP6 the Edge Function\'s copy of the rules is the generated copy of scripts/notify_rules.js (never edited by hand)', () => {
  const S = require('../scripts/sync_function_rules.js'), fs = require('fs');
  assert.equal(fs.readFileSync(S.dst, 'utf8'), S.build());
});
test('WP7 the Edge Function cron plan is the generated copy of scripts/notify_cron_lib.js', () => {
  const S = require('../scripts/sync_function_rules.js'), fs = require('fs');
  assert.equal(fs.readFileSync(S.dst2, 'utf8'), S.build2()); assert.match(fs.readFileSync(S.dst2, 'utf8'), /import \* as R from '\.\/notify_rules\.mjs'/);
});

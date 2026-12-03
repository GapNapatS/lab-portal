// Row 15b: Web Push with nothing but WebCrypto + fetch (RFC 8030 delivery, RFC 8291 aes128gcm encryption, RFC 8292 VAPID).
// Runs unchanged in Deno (the Edge Function) and Node 20+ (tests). No dependency, so nothing to audit or to break on an update.
// Tests: tests/webpush.test.js (round trip, cross-checked against the `web-push` package's encryption, VAPID signature verified).
const enc = new TextEncoder();
const subtle = globalThis.crypto.subtle;

export const b64u = {
  enc: (buf) => { const u = new Uint8Array(buf); let s = ''; for (const c of u) s += String.fromCharCode(c); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); },
  dec: (str) => { const s = atob(String(str).replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(String(str).length / 4) * 4, '=')); return Uint8Array.from(s, (c) => c.charCodeAt(0)); },
};
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };

async function hkdf(salt, ikm, info, bytes) {
  const k = await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, bytes * 8));
}

// Encrypt `payload` (string) for one subscription {endpoint, keys:{p256dh, auth}} -> body bytes (single record, RFC 8188 header included)
export async function encryptPayload(payload, sub, { salt, ephemeral } = {}) {
  const uaPub = b64u.dec(sub.keys.p256dh), authSecret = b64u.dec(sub.keys.auth);
  const eph = ephemeral || await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPub = new Uint8Array(await subtle.exportKey('raw', eph.publicKey));
  const uaKey = await subtle.importKey('raw', uaPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: uaKey }, eph.privateKey, 256));
  const ikm = await hkdf(authSecret, ecdh, cat(enc.encode('WebPush: info\0'), uaPub, asPub), 32);
  const s = salt || globalThis.crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(s, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(s, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const data = enc.encode(payload);
  if (data.length > 3990) throw new Error('payload too large');
  const key = await subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, cat(data, Uint8Array.of(2))));   // 0x02 = last record
  const rs = Uint8Array.of(0, 0, 0x10, 0);                                                                              // record size 4096
  return cat(s, rs, Uint8Array.of(asPub.length), asPub, ct);
}

// VAPID: a signed token proving the call comes from the server that owns the public key the phone subscribed with
export async function vapidHeaders(endpoint, { publicKey, privateKey, subject }, nowSec = Math.floor(Date.now() / 1000)) {
  const pub = b64u.dec(publicKey);
  const jwk = { kty: 'EC', crv: 'P-256', x: b64u.enc(pub.slice(1, 33)), y: b64u.enc(pub.slice(33, 65)), d: privateKey, ext: true };
  const key = await subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = b64u.enc(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64u.enc(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: nowSec + 12 * 3600, sub: subject })));
  const sig = new Uint8Array(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(head + '.' + body)));
  return { Authorization: `vapid t=${head}.${body}.${b64u.enc(sig)}, k=${publicKey}` };
}

// Send one push. Returns {ok, status, gone}: gone = the phone's subscription is dead (404/410) and must be dropped.
export async function sendPush(sub, payload, vapid, { ttl = 86400, urgency = 'normal', fetchImpl = fetch } = {}) {
  const body = await encryptPayload(JSON.stringify(payload), sub);
  const res = await fetchImpl(sub.endpoint, {
    method: 'POST', body, redirect: 'manual',
    headers: { ...(await vapidHeaders(sub.endpoint, vapid)), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(ttl), Urgency: urgency },
  });
  try { await res.arrayBuffer(); } catch { /* body is irrelevant */ }
  return { ok: res.status >= 200 && res.status < 300, status: res.status, gone: res.status === 404 || res.status === 410 };
}

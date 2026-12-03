// Backup file format: "LPB1" + salt(16) + iv(12) + tag(16) + AES-256-GCM ciphertext; key = scrypt(passphrase, salt).
const crypto = require('crypto');
const MAGIC = Buffer.from('LPB1');
const key = (pw, salt) => crypto.scryptSync(String(pw), salt, 32);
function encrypt(buf, pw) {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key(pw, salt), iv);
  const ct = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([MAGIC, salt, iv, c.getAuthTag(), ct]);
}
function decrypt(blob, pw) {
  if (blob.length < 48 || !blob.subarray(0, 4).equals(MAGIC)) throw new Error('not a Lab Portal backup');
  const salt = blob.subarray(4, 20), iv = blob.subarray(20, 32), tag = blob.subarray(32, 48), d = crypto.createDecipheriv('aes-256-gcm', key(pw, salt), iv);
  d.setAuthTag(tag); return Buffer.concat([d.update(blob.subarray(48)), d.final()]);
}
const fileName = (d) => 'lab-portal-' + new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(d) + '.enc';
const toDelete = (names, keep) => names.filter(n => /^lab-portal-\d{4}-\d{2}-\d{2}\.enc$/.test(n)).sort().reverse().slice(keep).sort();
module.exports = { encrypt, decrypt, fileName, toDelete };

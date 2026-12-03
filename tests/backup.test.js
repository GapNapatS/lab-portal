// Fix 5: the nightly backup file. Pure part only (encrypt, decrypt, pack); the live dump is checked by the restore drill.
const test = require('node:test'), assert = require('node:assert/strict');
const L = require('../scripts/backup_lib.js');

test('B1 a packed backup decrypts to the same tables with the right key', () => {
  const data = { taken_at: '2026-12-03T00:00:00Z', tables: { members: [{ id: 'a', name: 'ก ข' }], messages: [] }, storage: [{ name: 'x/y.pdf', size: 3 }] };
  const blob = L.encrypt(Buffer.from(JSON.stringify(data)), 'correct horse');
  assert.ok(blob.length > 30);
  assert.deepEqual(JSON.parse(L.decrypt(blob, 'correct horse').toString()), data);
});
test('B2 a wrong passphrase or a changed byte is refused, never returns garbage', () => {
  const blob = L.encrypt(Buffer.from('secret rows'), 'pw1');
  assert.throws(() => L.decrypt(blob, 'pw2'));
  const bad = Buffer.from(blob); bad[bad.length - 5] ^= 1;
  assert.throws(() => L.decrypt(bad, 'pw1'));
  assert.throws(() => L.decrypt(Buffer.from('not a backup'), 'pw1'));
});
test('B3 the file never contains the rows in clear text, and two backups of the same data differ', () => {
  const clear = Buffer.from('Somchai Jaidee 6670012345');
  const a = L.encrypt(clear, 'pw'), b = L.encrypt(clear, 'pw');
  assert.ok(!a.includes('Somchai'));
  assert.notDeepEqual(a, b);
});
test('B4 file names carry the date, and retention keeps the newest N only', () => {
  assert.equal(L.fileName(new Date('2026-12-03T20:15:00Z')), 'lab-portal-2026-12-04.enc');   // Bangkok date
  const names = ['lab-portal-2026-11-01.enc', 'lab-portal-2026-12-02.enc', 'lab-portal-2026-12-01.enc', 'notes.txt'];
  assert.deepEqual(L.toDelete(names, 2), ['lab-portal-2026-11-01.enc']);
});

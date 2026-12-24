import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanName, cleanRecord, greet, mergeProfile, profile, profileRecord, saveProfile } from '../js/profile.js?v=50';

test('hitap: ad varsa cümle küçük harfle sürer, Türkçe harfler doğru', () => {
  assert.equal(greet('Bugün saatli işin yok.', 'Arda'), 'Arda, bugün saatli işin yok.');
  assert.equal(greet('İşin var.', 'Işıl'), 'Işıl, işin var.');
  assert.equal(greet('Şu an boşsun.', ''), 'Şu an boşsun.');
});

test('profil: ad temizlenir, geçersiz fotoğraf ve bozuk kayıt atılır', () => {
  const box = new Map();
  globalThis.localStorage = { getItem: k => box.get(k) ?? null, setItem: (k, v) => box.set(k, v) };
  assert.deepEqual(profile(), { name: '', photo: null, pending: false });
  assert.equal(cleanName('  Ar\nda  B '), 'Ar da B');
  assert.equal([...cleanName('ş'.repeat(50))].length, 40);
  saveProfile({ name: 'Arda', photo: 'javascript:alert(1)' });
  assert.deepEqual(profile(), { name: 'Arda', photo: null, pending: false });
  saveProfile({ photo: 'data:image/webp;base64,AAAA' });
  assert.equal(profile().photo, 'data:image/webp;base64,AAAA');
  box.set('notita-profile', '{bozuk');
  assert.equal(profile().name, '');
  delete globalThis.localStorage;
});

test('profil eşitleme: alan alan son değişen geçer, silinen fotoğraf geri gelmez, tarihsiz alanda dolu olan kalır', () => {
  const photo = 'data:image/webp;base64,AAAA', other = 'data:image/webp;base64,BBBB';
  const row = (name, nameAt, image, photoAt) => cleanRecord({ name, nameAt, photo: image, photoAt });
  const old = '2026-12-01T00:00:00.000Z', late = '2026-12-02T00:00:00.000Z';
  assert.deepEqual(mergeProfile(row('Eski', old, photo, late), row('Yeni', late, other, old)), row('Yeni', late, photo, late));
  assert.deepEqual(mergeProfile(row('A', old, null, late), row('A', old, photo, old)).photo, null);
  assert.deepEqual(mergeProfile(row('', null, null, null), row('Arch', null, photo, null)), row('Arch', null, photo, null));
  assert.deepEqual(mergeProfile(row('Arch', null, photo, null), row('', null, null, null)), row('Arch', null, photo, null));
  assert.deepEqual(mergeProfile(row('A', null, null, null), null), row('A', null, null, null));
  assert.deepEqual(cleanRecord({ name: 5, nameAt: 'dün', photo: 'https://x', photoAt: 3 }), { name: '5', nameAt: null, photo: null, photoAt: null });
  const box = new Map();
  globalThis.localStorage = { getItem: k => box.get(k) ?? null, setItem: (k, v) => box.set(k, v) };
  saveProfile({ name: 'Arch' }, false); assert.equal(profileRecord().nameAt, null);
  saveProfile({ name: 'Arda' }); const { nameAt } = profileRecord(); assert.ok(nameAt);
  saveProfile({ pending: true }); assert.equal(profileRecord().nameAt, nameAt);
  delete globalThis.localStorage;
});

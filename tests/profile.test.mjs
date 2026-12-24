import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanName, greet, profile, saveProfile } from '../js/profile.js?v=48';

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

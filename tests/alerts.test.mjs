import assert from 'node:assert/strict';
import test from 'node:test';
import { planAlerts } from '../js/alerts.js?v=44';

const now = new Date('2026-12-22T12:00');
const note = over => ({ id: 'a', title: 'Ders', date: null, event: null, repeat: null, location: '',
  remindAt: null, remindDone: false, remindBefore: null, ...over });
const local = at => `${at.getFullYear()}-${at.getMonth() + 1}-${at.getDate()} ${at.toTimeString().slice(0, 5)}`;

test('gelecek hatırlatma kurulur; geçmiş ve tamamlanan kurulmaz', () => {
  const plan = planAlerts([
    note({ id: 'ileri', remindAt: '2026-12-22T18:30' }),
    note({ id: 'gecmis', remindAt: '2026-12-22T11:59' }),
    note({ id: 'bitti', remindAt: '2026-12-23T10:00', remindDone: true }),
    note({ id: 'yok' }),
  ], now);
  assert.deepEqual(plan.map(item => [item.noteId, local(item.at)]), [['ileri', '2026-12-22 18:30']]);
});

test('saatsiz hatırlatma sabah 9da çalar', () => {
  assert.equal(local(planAlerts([note({ remindAt: '2026-12-24' })], now)[0].at), '2026-12-24 09:00');
});

test('haftalık dersin sonraki haftaları da kurulur, bitişi aşılmaz', () => {
  const plan = planAlerts([note({ date: '2026-12-23', event: { start: '10:00', end: '11:00' }, location: 'Amfi 3',
    repeat: { freq: 'week', interval: 1, days: [3], until: '2027-01-13', count: null, except: [] },
    remindBefore: 15, remindAt: '2026-12-23T09:45' })], now);
  assert.deepEqual(plan.map(item => local(item.at)), ['2026-12-23 09:45', '2026-12-30 09:45', '2027-1-6 09:45', '2027-1-13 09:45']);
  assert.equal(plan[0].body, '10:00–11:00 · Amfi 3');
  assert.equal(new Set(plan.map(item => item.id)).size, 4);
});

test('bir gün önceki hatırlatma etkinliğin gününü söyler', () => {
  const [item] = planAlerts([note({ date: '2026-12-24', event: { start: '14:00', end: '15:00' }, remindBefore: 1440, remindAt: '2026-12-23T14:00' })], now);
  assert.equal(item.body, 'Yarın · 14:00–15:00');
});

test('kimlik aynı kayıtta sabittir, saat ya da başlık değişince değişir', () => {
  const id = over => planAlerts([note({ remindAt: '2026-12-24T10:00', ...over })], now)[0].id;
  assert.equal(id(), id());
  assert.notEqual(id(), id({ remindAt: '2026-12-24T10:30' }));
  assert.notEqual(id(), id({ title: 'Başka' }));
  assert.ok(id() > 0 && id() <= 0x7fffffff);
});

test('toplam sınır en yakın hatırlatmaları tutar', () => {
  const many = Array.from({ length: 20 }, (_, i) => note({ id: 'n' + i, remindAt: `2027-01-${String(20 - i).padStart(2, '0')}T10:00` }));
  assert.deepEqual(planAlerts(many, now, 3).map(item => item.noteId), ['n19', 'n18', 'n17']);
});

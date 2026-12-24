import assert from 'node:assert/strict';
import test from 'node:test';
import { createAlarm, daysLabel, listAlarms, normalizeAlarm, normalizeAlarms } from '../js/alarms.js?v=50';
import { planAlarms } from '../js/alerts.js?v=50';
import { makeExport, validateImport } from '../js/backup.js?v=50';
import { driveStore } from '../js/drive.js?v=50';
import { archivesEqual, mergeArchives } from '../js/model.js?v=50';

const at = '2026-12-20T10:00:00.000Z';
const later = '2026-12-21T10:00:00.000Z';
const kreatin = createAlarm('Kreatin', ['23:00'], undefined, 'a1', at);
const file = alarms => ({ ...makeExport([], [], [], [], [], alarms), rev: 1, writtenBy: 'A', deleted: [] });

test('her gün çalan hatırlatıcı tek yinelenen alarm olur', () => {
  assert.deepEqual(planAlarms([kreatin]).map(({ alarmId, title, body, on }) => ({ alarmId, title, body, on })),
    [{ alarmId: 'a1', title: 'Kreatin', body: '23:00', on: { hour: 23, minute: 0 } }]);
});

test('seçili günler ve birden çok saat ayrı alarmlardır; pazar 1 sayılır', () => {
  const plan = planAlarms([createAlarm('İlaç', ['21:30', '09:00', '09:00', '25:00'], [0, 1], 'b', at)]);
  assert.deepEqual(plan.map(item => item.on), [
    { weekday: 2, hour: 9, minute: 0 }, { weekday: 1, hour: 9, minute: 0 },
    { weekday: 2, hour: 21, minute: 30 }, { weekday: 1, hour: 21, minute: 30 }]);
  assert.equal(new Set(plan.map(item => item.id)).size, 4);
});

test('kapalı ve silinmiş hatırlatıcı çalmaz; kimlik saat ya da ad değişince değişir', () => {
  assert.deepEqual(planAlarms([{ ...kreatin, on: false }, { ...kreatin, removed: true }]), []);
  const id = over => planAlarms([{ ...kreatin, ...over }])[0].id;
  assert.equal(id({ updatedAt: later }), id());
  assert.notEqual(id({ times: ['22:00'] }), id());
  assert.notEqual(id({ name: 'Magnezyum' }), id());
});

test('bozuk satır alınmaz, sıralama saate göredir, gün adları kısalır', () => {
  for (const bad of [null, {}, { ...kreatin, times: ['9:00'] }, { ...kreatin, days: [] }, { ...kreatin, name: ' ' }]) assert.equal(normalizeAlarm(bad), null);
  assert.equal(normalizeAlarms([kreatin, kreatin]).length, 1);
  const sabah = createAlarm('D vitamini', ['08:00'], undefined, 'a2', at);
  assert.deepEqual(listAlarms([kreatin, sabah, { ...sabah, id: 'x', removed: true }]).map(row => row.id), ['a2', 'a1']);
  assert.deepEqual([[0, 1, 2, 3, 4, 5, 6], [1, 2, 3, 4, 5], [0, 6], [1, 3]].map(daysLabel), ['Her gün', 'Hafta içi', 'Hafta sonu', 'Pzt Çar']);
});

test('yedek hatırlatıcıyı taşır; hatırlatıcısız eski yedek geçerli kalır', () => {
  assert.deepEqual(validateImport(JSON.parse(JSON.stringify(file([kreatin])))).alarms, [kreatin]);
  const { alarms, ...oldFile } = file([]);
  assert.deepEqual([validateImport(oldFile).alarms, validateImport(oldFile).skipped], [[], 0]);
});

test('birleştirmede son yazan kalır, silme geri gelmez ve tanınmayan silme izi yazılmaz', () => {
  const removed = { ...kreatin, removed: true, updatedAt: later };
  for (const [a, b] of [[file([kreatin]), file([removed])], [file([removed]), file([kreatin])]]) {
    const merged = mergeArchives(a, b);
    assert.deepEqual(merged.alarms, [removed]);
    assert.deepEqual(merged.deleted, []); // v50 ve öncesi bilmediği store'da eşitlemeyi keser
  }
});

test('eski sürüm Drive dosyasından hatırlatıcıları düşürürse bu cihaz yeniden yazar', () => {
  const { alarms, ...oldFile } = file([]);
  const merged = mergeArchives(file([kreatin]), oldFile);
  assert.deepEqual(merged.alarms, [kreatin]);
  assert.equal(archivesEqual(merged, oldFile), false);
});

test('Drive okuması hatırlatıcıyı verir, bozuk satır eşitlemeyi kilitlemez', async () => {
  const body = { ...file([kreatin]), alarms: [kreatin, { id: 'bozuk' }] };
  for (const strict of [true, false]) {
    const store = driveStore('t', async () => Response.json(body));
    assert.deepEqual((await store.read({ id: 'd' }, { strict })).alarms, [kreatin]);
  }
});

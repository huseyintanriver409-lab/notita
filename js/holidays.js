import { addDays } from './model.js?v=33';

const fixed = [
  ['01-01', 'Yılbaşı'], ['04-23', 'Ulusal Egemenlik ve Çocuk Bayramı'], ['05-01', 'Emek ve Dayanışma Günü'],
  ['05-19', "Atatürk'ü Anma, Gençlik ve Spor Bayramı"], ['07-15', 'Demokrasi ve Millî Birlik Günü'],
  ['08-30', 'Zafer Bayramı'], ['10-28', 'Cumhuriyet Bayramı arifesi', true], ['10-29', 'Cumhuriyet Bayramı'],
];
// Bayramların birinci günü, Diyanet takviminden. Yeni yıl, takvim açıklanınca eklenir; tahmin yazılmaz.
const religious = {
  2025: ['03-30', '06-06'], 2026: ['03-20', '05-27'], 2027: ['03-09', '05-16'],
};

// Yılın resmî tatilleri, tarihe göre sıralı. half: öğleden sonra tatil.
export function holidaysFor(year) {
  const list = fixed.map(([day, name, half = false]) => ({ date: `${year}-${day}`, name, half }));
  (religious[year] ?? []).forEach((day, index) => {
    const name = index ? 'Kurban Bayramı' : 'Ramazan Bayramı';
    const first = `${year}-${day}`;
    list.push({ date: addDays(first, -1), name: `${name} arifesi`, half: true });
    for (let i = 0; i < (index ? 4 : 3); i++) list.push({ date: addDays(first, i), name: `${name} ${i + 1}. gün`, half: false });
  });
  return list.sort((a, b) => a.date.localeCompare(b.date));
}

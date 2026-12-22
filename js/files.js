// Dosya kaydetme: tarayıcıda indirme, Android uygulamasında İndirilenler klasörü.
export async function saveFile(name, text, type) {
  const native = globalThis.Capacitor?.Plugins?.Notita;
  if (native) {
    await native.saveFile({ name, text, type });
    return `İndirilenler klasörüne kaydedildi: ${name}`;
  }
  const href = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = href;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 15_000);
  return '';
}

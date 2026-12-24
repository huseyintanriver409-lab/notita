import { validateImport } from './backup.js?v=50';
import { normalizeAlarms } from './alarms.js?v=50';
import { checkKey, isValidDateKey } from './model.js?v=50';

const api = 'https://www.googleapis.com/drive/v3/files';
const upload = 'https://www.googleapis.com/upload/drive/v3/files';
const fields = 'id,version,modifiedTime,createdTime';
const stores = ['groups', 'notes', 'routines', 'checks', 'kinds'];
const invalid = () => new Error('Drive dosyasının biçimi geçersiz.');

function timestamp(value) {
  return typeof value === 'string' && isValidDateKey(value.slice(0, 10))
    && /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/u.test(value)
    && Number.isFinite(Date.parse(value));
}

function validateNote(row, checked) {
  if (typeof row.text !== 'string' || typeof row.title !== 'string') throw invalid();
  if (row.review !== undefined && typeof row.review !== 'string') throw invalid();
  if (row.source != null && typeof row.source !== 'string') throw invalid();
  for (const field of ['remindDone', 'inbox']) {
    if (row[field] !== undefined && typeof row[field] !== 'boolean') throw invalid();
  }
  for (const field of ['url', 'date', 'remindAt', 'doneAt', 'event', 'endDate', 'color', 'remindBefore', 'icsUid']) {
    if (row[field] != null && checked[field] == null) throw invalid();
  }
  if (row.location !== undefined && row.location !== checked.location) throw invalid();
  if (row.repeat != null) {
    if (!checked.repeat) throw invalid();
    for (const [field, value] of Object.entries(row.repeat)) {
      const normalized = checked.repeat[field];
      if (Array.isArray(value) && Array.isArray(normalized)) {
        const items = field === 'days' ? [...value].sort((a, b) => a - b) : value;
        if (items.length !== normalized.length || items.some((item, i) => item !== normalized[i])) throw invalid();
      } else if (value !== normalized) throw invalid();
    }
  }
  if (row.event != null && (typeof row.event.start !== 'string' || typeof row.event.end !== 'string')) throw invalid();
  if (row.doneAt != null && !timestamp(row.doneAt)) throw invalid();
  if (row.groupId != null && row.groupId !== checked.groupId) throw invalid();
  if (row.status != null && row.status !== checked.status) throw invalid();
  if (row.progress != null && row.progress !== checked.progress) throw invalid();
  if (row.score != null && row.score !== checked.score) throw invalid();
  // Görev alanının içeriği denetlenmez: eski istemcinin taşıdığı ya da dağınık tikler eşitlemeyi kilitlemesin.
  if (row.task != null && !Array.isArray(row.task)) throw invalid();
  if (row.kind !== checked.kind) throw invalid();
}

function archive(value) {
  if (![4,5].includes(value?.schema) || !Number.isSafeInteger(value.rev) || value.rev < 0
      || typeof value.writtenBy !== 'string' || !value.writtenBy.trim() || !Array.isArray(value.deleted)) throw invalid();
  const valid = validateImport(value);
  if (valid.skipped) throw invalid();
  for (const store of stores) {
    const seen = new Set();
    for (const [index, row] of (value[store] ?? []).entries()) {
      const checked = valid[store][index];
      const key = store === 'checks' ? checkKey(row.routineId, row.date) : row.id;
      if (seen.has(key) || row.id !== checked.id || row.routineId !== checked.routineId) throw invalid();
      seen.add(key);
      if (store !== 'checks' && !timestamp(row.createdAt)) throw invalid();
      if (row.updatedAt != null && !timestamp(row.updatedAt)) throw invalid();
      if (row.checkedAt != null && !timestamp(row.checkedAt)) throw invalid();
      if (store === 'groups' && row.color != null && typeof row.color !== 'string') throw invalid();
      if (store === 'notes') validateNote(row, checked);
    }
  }
  const marks = new Set();
  for (const mark of value.deleted) {
    if (!stores.includes(mark?.store) || typeof mark.id !== 'string' || !mark.id.trim()
        || !timestamp(mark.deletedAt)) throw invalid();
    const key = JSON.stringify([mark.store, mark.id]);
    if (marks.has(key)) throw invalid();
    marks.add(key);
  }
  // İçe aktarıcının varsayılanları eski kayıtları yeniden yazmasın.
  const notes = value.notes.map((row, index) => row.cover === undefined ? row : { ...row, cover: valid.notes[index].cover });
  return { ...value, notes, kinds: valid.kinds, ...(value.alarms !== undefined && { alarms: normalizeAlarms(value.alarms) }) };
}

// Yalnız okuyup gösterecek olan (Claude'un okuma araçları) için: satırlar tek tek denetlenmez. Yazılacak veri buradan geçmez.
function readable(value) {
  if (value?.app !== 'notita' || ![4,5].includes(value.schema) || !Array.isArray(value.deleted)
      || !['groups', 'notes', 'routines', 'checks'].every(store => Array.isArray(value[store]))
      || (value.kinds !== undefined && !Array.isArray(value.kinds))) throw invalid();
  return { ...value, kinds: value.kinds ?? [], alarms: normalizeAlarms(value.alarms) };
}

function metadata(value) {
  if (typeof value?.id !== 'string' || !value.id.trim()) throw invalid();
  return value;
}

const failure = (code, message) => Object.assign(new Error(message), { code });

export function driveStore(token, fetchImpl = fetch) {
  async function request(url, options = {}) {
    let response;
    try {
      response = await fetchImpl(url, {
        ...options, cache: 'no-store',
        headers: { Authorization: `Bearer ${token}`, ...options.headers },
      });
    } catch {
      throw failure('offline', 'Drive bağlantısı kurulamadı.');
    }
    if (!response.ok) {
      const detail = await response.json().catch(() => null);
      const errors = Array.isArray(detail?.error?.errors) ? detail.error.errors : [];
      const quota = response.status === 429 || detail?.error?.status === 'RESOURCE_EXHAUSTED'
        || errors.some(item => item?.domain === 'usageLimits' || /quota|limit/i.test(item?.reason));
      let code = 'error';
      if (quota) code = 'quota';
      else if ([401, 403].includes(response.status)) code = 'auth';
      else if (response.status === 412) code = 'conflict';
      throw failure(code, `Drive isteği başarısız (${response.status}).`);
    }
    return response;
  }

  const profileName = 'notita-profil.json';
  return {
    // Profil ayrı küçük dosyadadır: eski sürümler ve Claude bağlayıcısı ona dokunmaz, her eşitlemede fotoğraf taşınmaz.
    async findProfile() {
      const query = new URLSearchParams({ spaces: 'appDataFolder', q: `name = '${profileName}' and trashed = false`,
        fields: `files(${fields})`, orderBy: 'createdTime', pageSize: '1' });
      const { files } = await (await request(`${api}?${query}`)).json();
      return files?.[0] ? metadata(files[0]) : null;
    },
    readProfile: async meta => (await request(`${api}/${encodeURIComponent(meta.id)}?alt=media`)).json(),
    async writeProfile(meta, value) {
      const id = meta?.id ?? metadata(await (await request(`${api}?fields=${fields}`, { method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=UTF-8' },
        body: JSON.stringify({ name: profileName, mimeType: 'application/json', parents: ['appDataFolder'] }) })).json()).id;
      return metadata(await (await request(`${upload}/${encodeURIComponent(id)}?uploadType=media&fields=${fields}`, { method: 'PATCH',
        headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify(value) })).json());
    },
    async find() {
      const query = new URLSearchParams({
        spaces: 'appDataFolder', q: "name = 'notita.json' and trashed = false",
        fields: `nextPageToken,files(${fields})`, pageSize: '10',
      });
      const files = [];
      do {
        const page = await (await request(`${api}?${query}`)).json();
        if (!Array.isArray(page.files)) throw invalid();
        for (const item of page.files) files.push(metadata(item));
        if (!page.nextPageToken) break;
        query.set('pageToken', page.nextPageToken);
      } while (true);
      if (!files.length) return null;
      // İki cihaz aynı anda ilk dosyayı oluşturduysa en eskisi asıl dosyadır; ötekiler birleştirilip silinir.
      files.sort((a, b) => String(a.createdTime ?? '').localeCompare(String(b.createdTime ?? '')) || a.id.localeCompare(b.id));
      const [file, ...extras] = files;
      if (extras.length) file.extras = extras;
      return file;
    },
    async remove(meta) {
      await request(`${api}/${encodeURIComponent(metadata(meta).id)}`, { method: 'DELETE' });
    },
    async read(meta, { strict = true } = {}) {
      const response = await request(`${api}/${encodeURIComponent(metadata(meta).id)}?alt=media`);
      const value = (strict ? archive : readable)(await response.json());
      meta.etag = response.headers.get('etag');
      return value;
    },
    async write(meta, payload) {
      const body = JSON.stringify({ ...archive(payload), schema: 5 });
      if (meta) {
        const headers = { 'Content-Type': 'application/json; charset=UTF-8' };
        if (meta.etag) headers['If-Match'] = meta.etag;
        const response = await request(`${upload}/${encodeURIComponent(metadata(meta).id)}?uploadType=media&fields=${fields}`, {
          method: 'PATCH', headers, body,
        });
        return metadata(await response.json());
      }
      const boundary = `notita_${crypto.randomUUID()}`;
      const file = { name: 'notita.json', mimeType: 'application/json', parents: ['appDataFolder'] };
      const parts = [JSON.stringify(file), body].map(json =>
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${json}\r\n`);
      const response = await request(`${upload}?uploadType=multipart&fields=${fields}`, {
        method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body: parts.join('') + `--${boundary}--\r\n`,
      });
      return metadata(await response.json());
    },
  };
}

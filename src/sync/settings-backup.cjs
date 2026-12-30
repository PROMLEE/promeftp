const fs = require('node:fs/promises');
const { promisify } = require('node:util');
const { scrypt, randomBytes, randomUUID, createCipheriv, createDecipheriv, createHash } = require('node:crypto');
const { groups, groupOf, recordKey, project, apply } = require('./portable-settings.cjs');

const magic = Buffer.from('PromeFTP-backup-v1\0');
const limit = 16 * 1024 * 1024;
const lifetime = 5 * 60 * 1000;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const string = value => typeof value === 'string';
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const allowed = Object.keys(groups).filter(group => group !== 'keys');

function selection(selected, available = allowed) {
  if (!Array.isArray(selected) || !selected.length || new Set(selected).size !== selected.length ||
      selected.some(group => !available.includes(group))) throw Error('Select valid backup categories.');
  return [...selected];
}

const singletons = {
  language: v => ['system', 'en', 'ko', 'ja', 'zh-Hans'].includes(v),
  appearance: v => ['system', 'dark', 'light'].includes(v),
  globalOtpId: string,
  terminalPreferences: object,
  shortcuts: object,
  useStoredAuthOnConnect: v => typeof v === 'boolean',
  useSavedRepliesAutomatically: v => typeof v === 'boolean',
  bookmarkOrder: v => object(v) && Object.entries(v).every(([key, list]) =>
    ['folders', 'bookmarks'].includes(key) && Array.isArray(list) && list.every(string)),
};
function validRecord(field, id, value) {
  if (Object.hasOwn(singletons, field)) return !id && singletons[field](value);
  if (!id || ['__proto__', 'prototype', 'constructor'].includes(id)) return false;
  if (['bookmarkFolders', 'workspaceFolders'].includes(field)) return id === value;
  if (!object(value)) return false;
  if (field === 'credential') return string(value.profile) && string(value.prompt) && string(value.answer) &&
    Array.isArray(value.route) && value.route.length === 3 && value.route.every(string) &&
    id === digest([value.profile, value.route, value.prompt]);
  if (field === 'folderRule') return string(value.name) && string(value.folder) && object(value.grant) &&
    id === digest([value.name, value.folder]);
  if (value.id !== id) return false;
  if (field === 'snippets') return string(value.name) && string(value.command);
  if (field === 'terminalTriggers') return string(value.pattern);
  if (field === 'sftpPathFavorites') return string(value.scope) && string(value.path);
  if (field === 'comparePresets') return string(value.localPath) && string(value.remotePath);
  if (field === 'globalAuthRules') return string(value.prompt) && string(value.answer) && !Object.hasOwn(value, 'ciphertext');
  if (field === 'nativeOtp') return string(value.seed) && !!value.seed;
  if (field === 'otpCommands') return !value.kind && !value.sealed && string(value.scripts?.mac) && string(value.scripts?.windows);
  if (field === 'workspaces') return Array.isArray(value.tabs);
  return true;
}
function validate({ createdAt, records }) {
  if (!Number.isSafeInteger(createdAt) || createdAt <= 0 || createdAt > 8640000000000000 ||
      !Array.isArray(records) || !records.length || records.length > 30000) throw Error();
  const seen = new Set();
  for (const pair of records) {
    if (!Array.isArray(pair) || pair.length !== 2) throw Error();
    const [key, value] = pair;
    const [field, id] = JSON.parse(key);
    if (!string(id) || key !== recordKey(field, id) || !allowed.includes(groupOf(field)) ||
        seen.has(key) || !validRecord(field, id, value)) throw Error();
    seen.add(key);
  }
}

// v1 authenticates the entire fixed header (magic, salt, nonce). The last 16 bytes are the GCM tag.
async function crypt(password, salt, run) {
  const key = await promisify(scrypt)(password, salt, 32, { N: 65536, r: 8, p: 1, maxmem: 96 * 1024 * 1024 });
  try { return run(key); } finally { key.fill(0); }
}
async function write(file, data, password) {
  validate(data);
  const salt = randomBytes(16), nonce = randomBytes(12);
  const header = Buffer.concat([magic, salt, nonce]);
  const payload = JSON.stringify(data);
  if (Buffer.byteLength(payload) + header.length + 16 > limit) throw Error();
  const bytes = await crypt(password, salt, key => {
    const cipher = createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(header);
    return Buffer.concat([header, cipher.update(payload), cipher.final(), cipher.getAuthTag()]);
  });
  const temp = file + '.' + randomUUID() + '.tmp';
  const handle = await fs.open(temp, 'wx', 0o600);
  try {
    try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
    await fs.rename(temp, file);
  } finally { await fs.rm(temp, { force: true }).catch(() => {}); }
}
async function read(file, password) {
  const info = await fs.lstat(file);
  const { size } = info;
  if (!info.isFile() || size > limit || size <= magic.length + 44) throw Error();
  const bytes = Buffer.alloc(size + 1);
  const handle = await fs.open(file, 'r');
  try {
    let offset = 0;
    while (offset <= size) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== size) throw Error();
  } finally { await handle.close(); }
  const start = magic.length, end = start + 28;
  if (!bytes.subarray(0, start).equals(magic)) throw Error();
  const data = await crypt(password, bytes.subarray(start, start + 16), key => {
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(start + 16, end));
    decipher.setAAD(bytes.subarray(0, end));
    decipher.setAuthTag(bytes.subarray(size - 16, size));
    const plain = Buffer.concat([decipher.update(bytes.subarray(end, size - 16)), decipher.final()]);
    try {
      return JSON.parse(plain.toString(), (name, value) => {
        if (['__proto__', 'prototype', 'constructor'].includes(name)) throw Error();
        return value;
      });
    } finally { plain.fill(0); }
  });
  validate(data);
  return data;
}

function mergeSettings(changes, state) {
  for (const field of ['terminalPreferences', 'shortcuts']) {
    const key = recordKey(field);
    if (changes.has(key)) changes.set(key, { ...state[field], ...changes.get(key) });
  }
  const order = changes.get(recordKey('bookmarkOrder'));
  if (order) for (const field of ['bookmarks', 'folders']) {
    order[field] = [...new Set([...(order[field] || []), ...(state.bookmarkOrder?.[field] || [])])];
  }
  // A global default can refer to a TOTP entry whose category was left unchecked.
  const key = recordKey('globalOtpId'), id = changes.get(key);
  if (id && !changes.has(recordKey('nativeOtp', id)) && !changes.has(recordKey('otpCommands', id)) &&
      !state.otpCommands?.some(item => item.id === id)) changes.delete(key);
}

function createBackup({ get, commit, afterApply, env, pickFile, saveFile }) {
  let pending, timer, busy = false, generation = 0;
  function clear() {
    generation++;
    clearTimeout(timer);
    pending = undefined;
  }
  async function preview(password) {
    const current = generation;
    const file = await pickFile();
    if (!file) return { canceled: true };
    const { createdAt, records } = await read(file, password);
    const original = get(), fingerprint = digest(original);
    const group = key => groupOf(JSON.parse(key)[0]);
    const selected = [...new Set(records.map(([key]) => group(key)))];
    // Count matching IDs without opening local secrets.
    const existing = await project(original, { ...env, selected, readAnswer: () => 'present',
      nativeOtp: { read: () => 'present' }, credentialCache: undefined });
    const counts = {};
    for (const [key] of records) {
      const row = counts[group(key)] ??= { add: 0, update: 0 };
      row[existing.has(key) ? 'update' : 'add']++;
    }
    if (current !== generation) return { canceled: true };
    const token = randomUUID();
    pending = { token, original, fingerprint, records, selected, expires: Date.now() + lifetime };
    timer = setTimeout(clear, lifetime);
    timer.unref();
    return { token, counts, createdAt };
  }
  async function command(action, input = {}) {
    if (action === 'cancel') { clear(); return { canceled: true }; }
    if (busy) throw Error('Backup operation in progress.');
    const snapshot = pending;
    clear();
    busy = true;
    try {
      if (action === 'restore') {
        if (!snapshot || snapshot.token !== input?.token || Date.now() >= snapshot.expires ||
            get() !== snapshot.original || digest(get()) !== snapshot.fingerprint) throw Error('Preview the backup again.');
        const selected = selection(input.selected, snapshot.selected);
        const changes = new Map(snapshot.records.filter(([key]) => selected.includes(groupOf(JSON.parse(key)[0]))));
        try {
          mergeSettings(changes, snapshot.original);
          if (!changes.size) return { count: 0 };
          await commit(snapshot.original, next => apply(next, changes, { ...env, selected }));
        } catch { throw Error('Cannot restore selected settings.'); }
        try { await afterApply(changes); }
        catch { throw Error('Settings restored. Restart the app to refresh.'); }
        return { count: changes.size };
      }
      if (!['export', 'preview'].includes(action)) throw Error('Invalid backup operation.');
      const password = input?.password;
      if (!string(password) || password.length < 12 || password.length > 512) throw Error('Use a backup password of 12–512 characters.');
      if (action === 'preview') {
        try { return await preview(password); }
        catch { throw Error('Incorrect backup password or invalid backup file.'); }
      }
      const selected = selection(input.selected);
      let file, records;
      try {
        file = await saveFile();
        if (!file) return { canceled: true };
        const entries = await project(get(), { ...env, selected });
        const id = entries.get(recordKey('globalOtpId'));
        if (id && !entries.has(recordKey('nativeOtp', id)) && !entries.has(recordKey('otpCommands', id))) {
          entries.delete(recordKey('globalOtpId'));
        }
        records = [...entries];
      } catch { throw Error('Cannot export settings backup.'); }
      if (!records.length) throw Error('No settings to back up.');
      try {
        await write(file, { createdAt: Date.now(), records }, password);
        return { count: records.length };
      } catch { throw Error('Cannot export settings backup.'); }
    } finally { busy = false; }
  }
  return { command, clear };
}
module.exports = { createBackup };

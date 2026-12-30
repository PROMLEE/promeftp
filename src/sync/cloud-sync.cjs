// A Drive client replicates these files. Each device writes only its own snapshot.
// Per-record version vectors distinguish offline concurrent edits from later edits.
const fs = require('node:fs/promises');
const path = require('node:path');
const { promisify, isDeepStrictEqual: equal } = require('node:util');
const { scrypt, createHash, randomUUID, randomBytes, createCipheriv, createDecipheriv } = require('node:crypto');
const { groups, groupOf, project, apply, recordKey } = require('./portable-settings.cjs');
const limit = 16 * 1024 * 1024;
const uuid = /^[0-9a-f-]{36}$/;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function seal(key, purpose, value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from('PromeFTP-sync-v1:' + purpose));
  const body = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
  const text = Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
  if (text.length > limit) throw Error('Sync data exceeds 16 MiB.');
  return text;
}
function open(key, purpose, text) {
  try {
    const data = Buffer.from(text, 'base64');
    if (data.toString('base64') !== text.trim()) throw Error('Invalid encoding');
    const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0,12));
    decipher.setAAD(Buffer.from('PromeFTP-sync-v1:' + purpose));
    decipher.setAuthTag(data.subarray(12,28));
    return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString());
  } catch { throw Error('Incorrect sync password or damaged encrypted data.'); }
}
async function derive(password, salt) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 512) throw Error('Use a sync password of 12–512 characters.');
  return promisify(scrypt)(password, salt, 32, { N: 65536, r: 8, p: 1, maxmem: 96 * 1024 * 1024 });
}
async function read(file) {
  const info = await fs.lstat(file);
  if (!info.isFile() || info.size > limit) throw Error('Invalid sync file.');
  return fs.readFile(file, 'utf8');
}
async function atomic(file, data) {
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    await fs.writeFile(temp, data, { flag: 'wx', mode: 0o600 });
    await fs.rename(temp, file);
  } finally { await fs.rm(temp, { force: true }).catch(() => {}); }
}
const covers = (a, b) => Object.entries(b).every(([id, n]) => (a[id] || 0) >= n);
function union(a, b) {
  const result = { ...a };
  for (const [id, n] of Object.entries(b)) result[id] = Math.max(n, result[id] || 0);
  return result;
}
function revision(id, clock, value) {
  return { clock: { ...clock, [id]: (clock[id] || 0) + 1 }, value };
}
function merge(id, local, others, choices = {}) {
  const records = new Map(local);
  const conflicts = [];
  const keys = new Set([ ...local.keys(), ...others.flatMap(m => [...m.keys()]) ]);
  for (const key of keys) {
    const versions = [local, ...others].map(map => map.get(key)).filter(Boolean);
    const heads = versions.filter(a => !versions.some(b => covers(b.clock, a.clock) && !covers(a.clock, b.clock)));
    const clock = heads.reduce((c, h) => union(c, h.clock), {});
    const values = [];
    for (const h of heads) if (!values.some(v => equal(v, h.value))) values.push(h.value);
    if (values.length === 1) records.set(key, { clock, value: values[0] });
    else {
      const token = digest([key, heads]);
      if (Number.isInteger(choices[token]) && Object.hasOwn(values, choices[token])) {
        records.set(key, revision(id, clock, values[choices[token]]));
      } else conflicts.push({ key, token, values, local: heads.includes(local.get(key)) });
    }
  }
  return { records, conflicts };
}
function describe(key, v) {
  const [field, id] = JSON.parse(key);
  if (v === null) return field + ' · Delete · ' + id;
  if (field === 'credential') return 'SSH / PAM · ' + v.route.join(' · ') + ' ' + v.prompt;
  if (field === 'globalAuthRules') return 'PAM · ' + v.prompt;
  if (field === 'privateKey') return 'SSH key · ' + v.name;
  if (field === 'folderRule') return v.name + ' → ' + v.folder + ' · ' + JSON.stringify(v.grant);
  if (field === 'nativeOtp') return 'TOTP · ' + v.name + ' · ' + v.prompt;
  if (field === 'otpCommands') return 'OTP · ' + v.name + ' · ' + v.prompt + '\n' + JSON.stringify(Object.fromEntries(Object.entries(v.scripts).map(([os, cmd]) => [os, require('../auth/native-otp.cjs').literalTotp(cmd) ? '[oathtool]' : cmd])));
  if (field === 'profiles') return v.label + ' · ' + [v.username, v.hostname || v.host, v.port, v.group, v.configPath, v.keyPath].filter(Boolean).join(' · ');
  return field + ' · ' + (v.name || v.displayName || id || '') + ' ' + JSON.stringify(v).slice(0, 1200);
}
function validate(snapshot) {
  if (!uuid.test(snapshot.id) || !Array.isArray(snapshot.records) || snapshot.records.length > 30000) throw Error('Invalid sync snapshot.');
  for (const [key, row] of snapshot.records) {
    const [field, id] = JSON.parse(key);
    if (!groupOf(field) || typeof id !== 'string' || key !== recordKey(field, id) || !Object.hasOwn(row, 'value') ||
      !Object.keys(row.clock).length || Object.entries(row.clock).some(([device, n]) => !uuid.test(device) || !Number.isSafeInteger(n) || n < 1)) throw Error('Invalid sync record.');
  }
  return snapshot;
}

function createSync({ get, commit, safeStorage, local, env, afterApply, pickFolder, pickKey, saveKey, deviceName }) {
  const archive = path.join(local, 'sync-backups');
  const config = () => get().cloudSync;
  let key, busy = false, error = '', last = 0, pending, devices = [], backups = [], keys = [], timer, poll;
  const status = () => ({
    enabled: !!config(), locked: !!config() && !key, busy, error, last, devices, backups, keys,
    folder: config()?.folder, selected: config()?.selected, remembered: !!config()?.wrapped,
    conflicts: pending?.conflicts || [], review: pending?.review || [], token: pending?.token,
  });
  async function exclusive(task) {
    if (busy) throw Error('Sync is already running.');
    busy = true; error = '';
    try { await task(); }
    catch (e) { error = e.message; throw e; }
    finally { busy = false; }
    return status();
  }
  async function header(folder) {
    const data = JSON.parse(await read(path.join(folder, 'vault.json')));
    if (data.version !== 1 || !uuid.test(data.id) || !/^[a-f0-9]{32}$/.test(data.salt)) throw Error('Invalid PromeFTP sync folder.');
    return data;
  }
  async function connect({ password, selected, remember, create }) {
    if (config() || !Array.isArray(selected) || !selected.length || selected.some(s => !Object.hasOwn(groups, s))) throw Error('Choose sync categories.');
    if (selected.includes('auth') && !selected.includes('bookmarks')) throw Error('Include bookmarks to sync authentication.');
    const folder = await pickFolder();
    if (!folder) return;
    const meta = create ? { version: 1, id: randomUUID(), salt: randomBytes(16).toString('hex') } : await header(folder);
    const secret = await derive(password, meta.salt);
    const wrapped = remember ? safeStorage.encryptString(secret.toString('base64')).toString('base64') : '';
    if (create) {
      if ((await fs.readdir(folder)).some(name => name !== '.DS_Store' && name !== 'desktop.ini')) throw Error('Choose an empty folder for a new vault.');
      meta.check = seal(secret, 'check', meta.id);
      await fs.writeFile(path.join(folder, 'vault.json'), JSON.stringify(meta), { flag: 'wx', mode: 0o600 });
    }
    if (open(secret, 'check', meta.check) !== meta.id) throw Error('Incorrect sync password.');
    const initial = { folder, vault: meta.id, id: randomUUID(), selected, wrapped };
    await commit(get(), next => { next.cloudSync = initial; });
    key = secret;
    await run();
  }
  async function backup(c, records) {
    await fs.mkdir(archive, { recursive: true, mode: 0o700 });
    const file = c.vault + '-' + Date.now() + '.bak';
    await atomic(path.join(archive, file), seal(key, 'backup:' + c.vault, [...records]));
    await listBackups(c);
    for (const old of backups.splice(10)) await fs.rm(path.join(archive, old));
  }
  async function listBackups(c) {
    backups = (await fs.readdir(archive).catch(e => { if (e.code === 'ENOENT') return []; throw e; }))
      .filter(file => file.startsWith(c.vault + '-') && /^[0-9]{13}\.bak$/.test(file.slice(37))).sort().reverse();
  }
  function cache(c) {
    const { records } = c.cache ? open(key, 'cache:' + c.id, c.cache) : { records: [] };
    return { records, baseline: records.filter(([, row]) => row.value !== null).map(([k, row]) => [k, row.value]) };
  }
  // ssh -G can invoke Match exec. Do not run it on every poll when no identity or secret changed.
  let credentialCache = {};

  async function run(request = {}) {
    const original = get(), c = original.cloudSync;
    if (!c || !key) throw Error('Unlock cloud sync first.');
    const meta = await header(c.folder);
    if (meta.id !== c.vault || open(key, 'check', meta.check) !== c.vault) throw Error('The sync folder changed.');
    const self = path.join(c.folder, c.id + '.pftp');
    const files = (await fs.readdir(c.folder)).filter(f => f.endsWith('.pftp')).sort();
    if (files.length > 64) throw Error('Too many device snapshots.');
    const previous = cache(c);
    const localRecords = new Map(previous.records), baseline = new Map(previous.baseline);
    const context = { ...env, selected: c.selected, previous: baseline, credentialCache };
    const current = await project(original, context);
    for (const [k, v] of baseline) if (groupOf(JSON.parse(k)[0]) === 'keys') current.set(k, v);
    const initial = new Map(current);
    if (request.add) current.set(recordKey('privateKey', randomUUID()), request.add);
    if (request.remove) current.delete(recordKey('privateKey', request.remove));
    for (const k of new Set([...current.keys(), ...baseline.keys()])) {
      if (!equal(current.get(k), baseline.get(k))) localRecords.set(k, revision(c.id, localRecords.get(k)?.clock || {}, current.get(k) ?? null));
    }
    const others = [], seen = [];
    let ownFile, total = 0;
    for (const file of files) {
      const text = await read(path.join(c.folder, file));
      total += text.length;
      if (total > 64 * 1024 * 1024) throw Error('Sync folder exceeds 64 MiB.');
      const snapshot = validate(open(key, 'snapshot:' + c.vault, text));
      if (file === c.id + '.pftp') {
        if (snapshot.id !== c.id) throw Error('Device snapshot mismatch.');
        ownFile = snapshot;
      }
      seen.push({ name: snapshot.name, date: snapshot.date, own: snapshot.id === c.id });
      others.push(new Map(snapshot.records.filter(([k]) => c.selected.includes(groupOf(JSON.parse(k)[0])))));
    }
    devices = seen;
    await listBackups(c);
    const { records, conflicts } = merge(c.id, localRecords, others, request.choices);
    if (request.restore && conflicts.length) throw Error('Resolve sync conflicts before restoring.');
    if (request.restore) {
      if (!backups.includes(request.restore)) throw Error('Choose a local backup.');
      const target = new Map(open(key, 'backup:' + c.vault, await read(path.join(archive, request.restore))));
      for (const k of new Set([...records.keys(), ...target.keys()])) {
        if (c.selected.includes(groupOf(JSON.parse(k)[0]))) records.set(k, revision(c.id, records.get(k)?.clock || {}, target.get(k) ?? null));
      }
    }
    const changes = new Map(), review = [];
    for (const [k, row] of records) {
      if (equal(current.get(k) ?? null, row.value)) continue;
      changes.set(k, row.value);
      const [field] = JSON.parse(k);
      const value = row.value;
      if (value !== null && (['nativeOtp','otpCommands','folderRule','terminalTriggers','globalAuthRules','credential','globalOtpId','useStoredAuthOnConnect','useSavedRepliesAutomatically'].includes(field)
        || (field === 'profiles' && (value.configPath || value.keyPath || value.usesAlias || original.agent?.clients?.some(client => client.folderGrants?.some(rule => rule.folder === value.group)))))) {
        review.push(describe(k, value));
      }
    }
    const token = digest([c.id, [...localRecords], others.map(m => [...m]), request.restore || '',
      original.agent?.clients?.map(client => [client.id, client.name, client.folderGrants])]);
    if (request.token && request.token !== token) throw Error('Sync data changed. Refresh before approving.');
    if (conflicts.length || (review.length && !request.token && !request.restore)) {
      if (request.add || request.remove) throw Error('Review incoming changes before editing keys.');
      pending = { token, review, conflicts: conflicts.map(f => ({ token: f.token, local: f.local, values: f.values.map(v => describe(f.key, v)) })) };
      return;
    }
    pending = undefined;
    const nextBaseline = new Map([...records].filter(([,r]) => r.value !== null).map(([k,r]) => [k,r.value]));
    const checkpoint = { records: [...records] };
    const updated = !equal(previous.records, checkpoint.records) || !c.cache;
    if (updated) {
      if (changes.size || previous.records.length) await backup(c, changes.size ? initial : baseline);
      await commit(original, async next => {
        if (changes.size) await apply(next, changes, context);
        next.cloudSync.cache = seal(key, 'cache:' + c.id, checkpoint);
      });
      if (changes.size) afterApply(changes);
    }
    if (!ownFile || !equal(ownFile.records, checkpoint.records)) {
      const snapshot = { id: c.id, name: deviceName, date: Date.now(), records: checkpoint.records };
      await atomic(self, seal(key, 'snapshot:' + c.vault, snapshot));
      devices = [...seen.filter(d => !d.own), { name: deviceName, date: snapshot.date, own: true }];
    }
    keys = [...nextBaseline].filter(([k]) => JSON.parse(k)[0] === 'privateKey').map(([k,v]) => ({ id: JSON.parse(k)[1], name: v.name }));
    last = Date.now();
  }
  function schedule() {
    if (!key || !config()) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      if (busy) schedule();
      else exclusive(run).catch(() => {});
    }, 1400);
    timer.unref();
  }
  async function start() {
    if (config()?.wrapped) {
      try { key = Buffer.from(safeStorage.decryptString(Buffer.from(config().wrapped, 'base64')), 'base64'); }
      catch { error = 'Unlock with your sync password.'; }
    }
    schedule();
    poll = setInterval(() => { if (!busy && key && config()) exclusive(run).catch(() => {}); }, 30000);
    poll.unref();
  }
  async function command(action, input = {}) {
    if (action === 'status') return status();
    return exclusive(async () => {
      if (action === 'connect') return connect(input);
      const c = config();
      if (!c) throw Error('Connect a folder first.');
      if (action === 'disconnect') {
        await commit(get(), next => { delete next.cloudSync; });
        credentialCache = {};
        key?.fill(0); key = pending = undefined; devices = backups = keys = []; last = 0;
        return;
      }
      if (action === 'unlock') {
        if (key) throw Error('Already unlocked.');
        const meta = await header(c.folder);
        const secret = await derive(input.password, meta.salt);
        if (open(secret, 'check', meta.check) !== c.vault) throw Error('Incorrect sync password.');
        key = secret;
        return run();
      }
      if (action === 'sync') return run();
      if (action === 'approve' && pending && input.token === pending.token) return run({ token: input.token, choices: input.choices });
      if (action === 'restore' && !pending && input.file) return run({ restore: input.file });
      if (c.selected.includes('keys') && key && !pending) {
        if (action === 'add-key') {
          const file = await pickKey();
          if (!file) return;
          const bytes = await read(file);
          if (bytes.length > 65536 || !/^-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(bytes)) throw Error('Choose an SSH private key.');
          return run({ add: { name: path.basename(file), bytes } });
        }
        if (action === 'remove-key') return run({ remove: input.id });
        if (action === 'save-key') {
          const entry = new Map(cache(c).baseline).get(recordKey('privateKey', input.id));
          if (!entry) throw Error('Unknown key.');
          const file = await saveKey();
          if (file) await fs.writeFile(file, entry.bytes, { mode: 0o600, flag: 'wx' });
          return;
        }
      }
      throw Error('Refresh the sync status and try again.');
    });
  }
  function flush() {
    if (!key || !config() || (!timer && !busy)) return null;
    clearTimeout(timer);
    timer = undefined;
    return (async () => {
      while (busy) await new Promise(resolve => setTimeout(resolve, 50));
      if (key && config() && !pending) await exclusive(run);
    })();
  }
  return { start, schedule, command, flush, stop() { clearTimeout(timer); clearInterval(poll); } };
}
module.exports = { createSync, merge, seal, open };

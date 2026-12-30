// Explicit portable fields. Never serialize the entire app state, agent tokens, trust database or local history.
const { authScope, replyKey } = require('../auth/saved-auth.cjs');
const { scopeFor } = require('../sftp/path-favorites.cjs');
const { createHash } = require('node:crypto');
const path = require('node:path');
const groups = {
  bookmarks: ['profiles', 'bookmarkFolders', 'bookmarkOrder'],
  workspace: ['workspaces', 'workspaceFolders'],
  files: ['comparePresets', 'sftpPathFavorites'],
  commands: ['snippets', 'terminalTriggers'],
  auth: ['globalAuthRules', 'credential', 'useStoredAuthOnConnect', 'useSavedRepliesAutomatically'],
  otp: ['otpCommands', 'globalOtpId'],
  totp: ['nativeOtp'],
  preferences: ['language', 'appearance', 'terminalPreferences', 'shortcuts'],
  agents: ['folderRule'],
  keys: ['privateKey'],
};
const arrays = new Set(['profiles','workspaces','snippets','terminalTriggers','sftpPathFavorites','comparePresets','globalAuthRules','otpCommands']);
const folders = new Set(['bookmarkFolders','workspaceFolders']);
const groupOf = field => Object.keys(groups).find(group => groups[group].includes(field));
const recordKey = (field, id = '') => JSON.stringify([field, id]);
const hash = input => createHash('sha256').update(JSON.stringify(input)).digest('hex');
const slash = file => file.replaceAll('\\', '/');
function mapper({ windows, home }, importing) {
  const base = windows ? slash(home) : home;
  return file => {
    if (!file || typeof file !== 'string') return file;
    if (!importing) {
      const native = windows ? slash(file) : file;
      if (native === base || native.startsWith(base + '/')) return '~' + native.slice(base.length);
      return native;
    }
    if (file === '~' || file.startsWith('~/')) {
      const parts = file.slice(2).split('/');
      if (parts.some(part => part === '..' || (windows && part && !require('../platform/windows-path.cjs').validLeaf(part)))) throw Error('Invalid home-relative path.');
      return (windows ? path.win32 : path.posix).join(home, ...parts);
    }
    // Never turn an absolute path on another OS into a relative file on this one.
    if (windows ? !/^[a-z]:\//i.test(file) : !file.startsWith('/')) throw Error('Use a folder inside your home directory for cross-platform sync.');
    return windows ? file.replaceAll('/', '\\') : file;
  };
}
function convert(field, original, env, importing, scopes) {
  const v = structuredClone(original);
  const map = mapper(env, importing);
  const profile = p => {
    for (const key of ['configPath','keyPath']) if (p?.[key]) p[key] = map(p[key]);
  };
  function split(node) {
    if (!node) return;
    if (node.directory) node.directory = map(node.directory);
    split(node.first); split(node.second);
  }
  if (field === 'profiles') profile(v);
  if (field === 'workspaces') {
    for (const tab of v.tabs) { profile(tab.input); if (tab.local) tab.local = map(tab.local); }
    for (const pane of v.panes || []) split(pane.localSplit?.tree);
  }
  if (field === 'comparePresets') v.localPath = map(v.localPath);
  if (field === 'sftpPathFavorites') {
    if (v.scope === 'local') {
      v.path = map(v.path);
      if (importing && env.windows) v.path = slash(v.path);
    } else v.scope = scopes.get(v.scope) || v.scope;
  }
  if (['snippets','terminalTriggers'].includes(field) && v.scope?.startsWith('[')) {
    const scope = JSON.parse(v.scope);
    if (scope[0] === 'ssh' && scope[5]) { scope[5] = map(scope[5]); v.scope = JSON.stringify(scope); }
  }
  if (field === 'otpCommands') {
    const here = env.windows ? 'windows' : 'mac';
    const other = env.windows ? 'mac' : 'windows';
    if (importing) {
      v.command = v.scripts[here] || '';
      v.otherCommand = v.scripts[other] || '';
      delete v.scripts;
    } else {
      v.scripts = { [here]: v.command || '', [other]: v.otherCommand || '' };
      delete v.command; delete v.otherCommand;
    }
  }
  return v;
}
function scopeMap(state, env, importing) {
  const scopes = new Map();
  for (const p of state.profiles) {
    const a = scopeFor(p), b = scopeFor(convert('profiles', p, env, false));
    scopes.set(importing ? b : a, importing ? a : b);
  }
  return scopes;
}
// A saved reply is scoped to ssh -G output, including machine-specific identity paths.
// Only rebind a direct connection after matching its effective user, host and port.
async function binding(p, env) {
  const endpoint = await env.effective(p);
  if (!endpoint || /^(?:proxyjump|proxycommand) (?!none$)/m.test(endpoint)) return;
  const route = ['hostname','user','port'].map(k => endpoint.split('\n').find(line => line.startsWith(k + ' '))?.slice(k.length + 1).trim());
  if (!route.every(Boolean)) return;
  return { route, scope: authScope(p, endpoint), endpoint };
}
function grantFields(g) {
  return { sftp: g.sftp === true, root: g.root || null, download: g.download === true,
    commandApproval: g.commandApproval === true, savedAuth: g.savedAuth === true };
}
async function project(state, env) {
  const entries = new Map();
  const scopes = scopeMap(state, env, false);
  const put = (field, id, value) => entries.set(recordKey(field, id), value);
  for (const group of env.selected) for (const field of groups[group]) {
    if (['credential','folderRule','privateKey'].includes(field)) continue;
    if (field === 'nativeOtp') {
      for (const entry of state.otpCommands || []) {
        if (entry.kind !== 'totp') continue;
        const { id, name, prompt, match } = entry;
        put(field, id, { id, name, prompt, match, seed: await (env.nativeOtp.readAsync || env.nativeOtp.read)(entry) });
      }
      continue;
    }
    const value = state[field];
    if (arrays.has(field)) {
      for (const item of value || []) {
        if (field === 'otpCommands' && item.kind === 'totp') continue;
        const v = convert(field, item, env, false, scopes);
        if (field === 'globalAuthRules') { v.answer = await env.readAnswer(item); delete v.ciphertext; }
        put(field, item.id, v);
      }
    } else if (folders.has(field)) {
      for (const name of value || []) put(field, name, name);
    } else if (value != null) put(field, '', value);
  }
  if (env.selected.includes('agents')) for (const client of state.agent?.clients || []) {
    for (const rule of client.folderGrants || []) {
      if (state.agent.clients.filter(c => c.name === client.name).length !== 1) throw Error('Give each agent a unique name before syncing folder rules.');
      put('folderRule', hash([client.name, rule.folder]), { name: client.name, folder: rule.folder, grant: grantFields(rule.grant) });
    }
  }
  if (env.selected.includes('auth') && (Object.keys(state.sshPasswords || {}).length || Object.keys(state.authReplies || {}).length)) {
    const fingerprint = hash([state.profiles, state.sshPasswords, state.authReplies]);
    if (env.credentialCache?.fingerprint === fingerprint) {
      for (const [k,v] of env.credentialCache.items) entries.set(k, v);
      return entries;
    }
    for (const p of state.profiles) {
      const target = await binding(p, env);
      if (!target) continue;
      const { route, scope, endpoint } = target;
      const save = async (item, prompt = '') => {
        const answer = await env.readAnswer(item);
        if (answer) put('credential', hash([p.id, route, prompt]), { profile: p.id, route, prompt, answer });
      };
      if (state.sshPasswords?.[scope]) await save(state.sshPasswords[scope]);
      for (const [key, entry] of Object.entries(state.authReplies || {})) {
        if (entry.scope === scope && entry.prompt && key === replyKey(p, endpoint, entry.prompt)) await save(entry, entry.prompt);
      }
    }
    if (env.credentialCache) Object.assign(env.credentialCache, {
      fingerprint, items: [...entries].filter(([k]) => JSON.parse(k)[0] === 'credential'),
    });
  } else if (env.credentialCache) {
    delete env.credentialCache.fingerprint;
    delete env.credentialCache.items;
  }
  return entries;
}
async function apply(state, changes, env) {
  const before = structuredClone(state.profiles);
  const ordered = [...changes].sort(([a], [b]) => Number(!a.startsWith('["profiles"')) - Number(!b.startsWith('["profiles"')));
  let scopes;
  for (const [key, value] of ordered) {
    const [field, id] = JSON.parse(key);
    if (!env.selected.includes(groupOf(field))) throw Error('Unexpected sync field.');
    if (field === 'nativeOtp' || field === 'otpCommands') {
      const existing = state.otpCommands?.find(e => e.id === id);
      if (existing && (existing.kind === 'totp') !== (field === 'nativeOtp')) {
        // A conversion publishes a command tombstone and a native record with the same ID.
        if (value === null) continue;
        if (field !== 'nativeOtp' || changes.get(recordKey('otpCommands', id)) !== null) throw Error('Conflicting OTP type.');
      }
      if (field === 'nativeOtp') {
        const list = state.otpCommands ??= [];
        if (value === null) {
          if (existing) list.splice(list.indexOf(existing), 1);
          continue;
        }
        if (!id || value.id !== id) throw Error('Invalid sync record.');
        const data = require('../auth/auth-command.cjs').validEntry(value, { entries: list, id, builtin: true });
        const item = { ...data, id, kind: 'totp', sealed: env.nativeOtp.protect(value.seed) };
        if (existing) list[list.indexOf(existing)] = item;
        else list.push(item);
        continue;
      }
      if (value?.kind || value?.sealed) throw Error('Invalid OTP command.');
    }
    if (arrays.has(field)) {
      const list = state[field] ??= [];
      const index = list.findIndex(item => item.id === id);
      if (value === null) { if (index >= 0) list.splice(index, 1); continue; }
      if (!id || value.id !== id) throw Error('Invalid sync record.');
      if (field === 'sftpPathFavorites') scopes ??= scopeMap(state, env, true);
      const item = convert(field, value, env, true, scopes);
      if (field === 'profiles') env.validateProfile(item);
      if (field === 'workspaces') env.validateWorkspace(item);
      if (index >= 0) list[index] = item;
      else list.push(item);
    } else if (folders.has(field)) {
      const names = new Set(state[field]);
      if (value === null) names.delete(id);
      else names.add(id);
      state[field] = [...names];
    } else if (field === 'credential') {
      const data = value ?? env.previous.get(key);
      if (!data) continue;
      const p = (value ? state.profiles : before).find(item => item.id === data.profile);
      if (!p) { if (value) throw Error('Sync the matching bookmark before importing credentials.'); continue; }
      const target = await binding(p, env);
      if (!target || hash(target.route) !== hash(data.route)) throw Error('SSH target differs for ' + p.label + '. Check user, host and port.');
      const { scope, endpoint } = target;
      if (!data.prompt) {
        if (value) (state.sshPasswords ??= {})[scope] = { answer: value.answer };
        else delete state.sshPasswords?.[scope];
      } else {
        const k = replyKey(p, endpoint, data.prompt);
        if (value) (state.authReplies ??= {})[k] = { scope, host: p.label, prompt: data.prompt, answer: value.answer };
        else delete state.authReplies?.[k];
      }
    } else if (field === 'folderRule') {
      const data = value ?? env.previous.get(key);
      if (!data) continue;
      const clients = (state.agent?.clients || []).filter(c => c.name === data.name);
      if (clients.length !== 1) throw Error('Register one local agent named ' + data.name + ' before importing its rules.');
      const client = clients[0];
      client.folderGrants = (client.folderGrants || []).filter(rule => rule.folder !== data.folder);
      if (value) client.folderGrants.push({ folder: data.folder, grant: grantFields(data.grant) });
    } else if (field !== 'privateKey') {
      if (value === null) delete state[field];
      else state[field] = value;
    }
  }
  for (const p of before) {
    const current = state.profiles.find(item => item.id === p.id);
    if (!current || ['host','hostname','port','username','configPath','keyPath','usesAlias','pam'].some(k => p[k] !== current[k])) {
      for (const c of state.agent?.clients || []) delete c.grants?.[p.id];
    }
  }
}
module.exports = { groups, groupOf, recordKey, project, apply, mapper };

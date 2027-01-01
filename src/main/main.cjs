const { app, BrowserWindow, ipcMain, dialog, clipboard, shell, Menu, nativeTheme, safeStorage, nativeImage } = require('electron');
const { createDecipheriv, createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const { existsSync } = require('node:fs');
const { execFile } = require('node:child_process');
const { AsyncLocalStorage } = require('node:async_hooks');
const { promisify } = require('node:util');
const os = require('node:os');
const path = require('node:path');
const { downloadParallel, uploadParallel } = require('../sftp/sftp-parallel.cjs');
const windows = process.platform === 'win32';
const openssh = require('../ssh/openssh.cjs');
const { compileTrigger, scanTriggers, splitSendLines, formatTriggerPayload, previewTrigger, validatePreviewChunks, LINE_SEND_DELAY_MS } = require('../ssh/terminal-triggers.cjs');
const { translate, supportedLocale } = require('../renderer/localization.js');
const { createAgentService, historyOf } = require('../agent/agent-service.cjs');
const { backupStamp, backupName, backupCommand, classifyBackupFailure, collectCommand, copyAttributes } = require('../sftp/remote-backup.cjs');
const conflicts = require('../sftp/transfer-conflicts.cjs');
const { createTransport } = require('../agent/agent-transport.cjs');
const { manageSkill, agentTargets, detectAgents } = require('../agent/agent-skills.cjs');
const pathFavorites = require('../sftp/path-favorites.cjs');
const { createTransferService, canResend } = require('../sftp/transfer-service.cjs');
const directoryCompare = require('../sftp/directory-compare.cjs');
const { normalizedAuthQuestion, globalPattern, matchesGlobalPattern, checkAuthPattern, patternFromSample } = require('../auth/auth-rules.cjs');
const stateRules = require('./state-rules.cjs');
const savedAuth = require('../auth/saved-auth.cjs');
const authCommand = require('../auth/auth-command.cjs');
const hostKeyTrust = require('../auth/host-key-trust.cjs');
const { createWindowRegistry, ownedBy, cascadeBounds } = require('./window-registry.cjs');
const { menuTemplate } = require('./context-menu.cjs');
const { bookmarkFolderName, bookmarkFolderNames, bookmarkOrder, workspaceFolderNames, workspaceName } = stateRules;
const expandHome = value => stateRules.expandHome(value, app.getPath('home'));
const profile = input => stateRules.profile(input, app.getPath('home'));
const snippetScope = context => stateRules.snippetScope(context, app.getPath('home'));
// Maps the validation errors the pure helpers throw to the active language; unknown messages pass through unchanged.
function localizedErrorMessage(message) {
  switch (message) {
    case 'Bookmark no longer exists.': return localized('Bookmark no longer exists.');
    case 'Snippet no longer exists.': return localized('Snippet no longer exists.');
    case 'Enter a name and command.': return localized('Enter a name and command.');
    case 'Choose a valid target.': return localized('Choose a valid target.');
    case 'Choose an SSH or local terminal.': return localized('Choose an SSH or local terminal.');
    case 'Favorite no longer exists.': return localized('Favorite no longer exists.');
    case 'Favorite path must be absolute.': return localized('Favorite path must be absolute.');
    case 'This path is already in the target favorites.': return localized('This path is already in the target favorites.');
    case 'Target favorite limit reached.': return localized('Target favorite limit reached.');
    case 'Unsupported favorite action.': return localized('Unsupported favorite action.');
    case 'A folder can only be saved once.': return localized('A folder can only be saved once.');
    default: return localized(message);
  }
}
// SNIPPET_COPY_HELPERS_START
function resolveSnippetScope(state, context, home) {
  if (!context) return '';
  if (context.mode === 'bookmark') {
    const bookmark = state.profiles.find(item => item.id === context.bookmarkId);
    if (!bookmark) throw Error('Bookmark no longer exists.');
    return stateRules.snippetScope({ mode: 'ssh', input: bookmark }, home);
  }
  return stateRules.snippetScope(context, home);
}
function listSnippets(state, context, home) {
  if (context?.mode === 'all') return state.snippets;
  if (context?.mode === 'bookmark') {
    const bookmark = state.profiles.find(item => item.id === context.bookmarkId);
    if (!bookmark) throw Error('Bookmark no longer exists.');
    const scope = stateRules.snippetScope({ mode: 'ssh', input: bookmark }, home);
    return state.snippets.filter(snippet => context.onlyScoped ? snippet.scope === scope : !snippet.scope || snippet.scope === scope);
  }
  const scope = stateRules.snippetScope(context, home);
  return state.snippets.filter(snippet => !snippet.scope || snippet.scope === scope);
}
function saveSnippetInState(state, name, command, context, id, home, lineByLine) {
  if (typeof name !== 'string' || typeof command !== 'string' || !name.trim() || !command.trim()) {
    throw Error('Enter a name and command.');
  }
  const existing = id ? state.snippets.find(item => item.id === id) : undefined;
  let scope;
  if (context?.mode === 'keep') {
    if (id && !existing) throw Error('Snippet no longer exists.');
    scope = existing?.scope;
  } else {
    scope = resolveSnippetScope(state, context, home);
  }
  const snippet = { id: id || randomUUID(), name: name.trim(), command, ...(scope && { scope }), ...(Boolean(lineByLine) && { lineByLine: true }) };
  if (!id) state.snippets.push(snippet);
  else {
    const index = state.snippets.findIndex(item => item.id === id);
    if (index < 0) throw Error('Snippet no longer exists.');
    const { lastUsedAt } = state.snippets[index];
    state.snippets[index] = { ...snippet, ...(lastUsedAt && { lastUsedAt }) };
  }
  return id ? state.snippets.find(item => item.id === id) : snippet;
}
function copySnippetInState(state, id, target, options, home) {
  const source = state.snippets.find(item => item.id === id);
  if (!source) throw Error('Snippet no longer exists.');
  let nextScope;
  if (!target || target.mode === 'same') nextScope = source.scope;
  else if (target.mode === 'global') nextScope = undefined;
  else if (target.mode === 'local') nextScope = 'local';
  else if (target.mode === 'bookmark') {
    const bookmark = state.profiles.find(item => item.id === target.bookmarkId);
    if (!bookmark) throw Error('Bookmark no longer exists.');
    nextScope = stateRules.snippetScope({ mode: 'ssh', input: bookmark }, home);
  } else if (target.mode === 'ssh') nextScope = stateRules.snippetScope({ mode: 'ssh', input: target.input }, home);
  else throw Error('Choose a valid target.');
  const nextName = options?.name !== undefined ? String(options.name).trim() : source.name;
  if (!nextName) throw Error('Enter a name and command.');
  if (options?.move) {
    const entry = state.snippets.find(item => item.id === id);
    if (!entry) throw Error('Snippet no longer exists.');
    entry.name = nextName;
    if (nextScope) entry.scope = nextScope;
    else delete entry.scope;
    return { ...entry };
  }
  const created = { id: randomUUID(), name: nextName, command: source.command, ...(nextScope ? { scope: nextScope } : {}),
    ...(source.lineByLine === true && { lineByLine: true }) };
  state.snippets.push(created);
  return { ...created };
}
// SNIPPET_COPY_HELPERS_END

// Main windows. Each session belongs to the window that opened it; see window-registry.cjs.
const mainWindows = createWindowRegistry();
// The window whose IPC request is running, so dialogs open over it and new sessions belong to it.
const requestContext = new AsyncLocalStorage();
let preferencesWindow;
let preferencesLaunch;
let state;
let updater;
let pendingWrites = 0;
let queuedTransferBusy = false;
let transferQueue;
// Job states that are written to the transfer history log; the history list reloads when one of them is published.
const loggedTransferStates = new Set(['completed', 'skipped', 'cancelled', 'failed']);
const comparisonPlans = new Map();
const comparisonControllers = new Map();
const transferConflictRequests = new Map();
// Answers given for one transfer request ("apply to the remaining"), kept in memory until its jobs are gone.
const decisionStore = conflicts.createDecisionStore();
const transferConflictGroups = new Map();
const decisionGroups = conflicts.createDecisionGroups();
let agentConnections = 0;
let agent;
// Terminal tabs for agent SSH sessions, by view id ('agent:' + session id). The user's own shell opens on the first resize.
const agentViews = new Map();
let agentTransport;
let agentStartupError;
const sessions = new Map();
// Local folder comparison stats at most this many entries at a time.
const localStatConcurrency = 32;
let cloudSync, settingsBackup;
const statePath = () => path.join(app.getPath('userData'), windows ? 'profiles.dat' : 'profiles.json');

function syncUpdateBusy() {
  updater?.setBusy(sessions.size > 0 || agentConnections > 0 || pendingWrites > 0 || queuedTransferBusy);
}

// Lists every main window shows. When one of them changes, the other windows reload it.
const sharedStateKeys = ['profiles', 'bookmarkFolders', 'bookmarkOrder', 'workspaces', 'workspaceFolders', 'connectionHistory'];
async function updateState(change, fromCloud = false) {
  const origin = requestContext.getStore()?.window;
  pendingWrites++;
  syncUpdateBusy();
  const operation = stateWrites.then(async () => {
    const next = structuredClone(state);
    await change(next);
    const temp = statePath() + '.tmp';
    const json = JSON.stringify(next, null, 2);
    await fs.writeFile(temp, windows ? safeStorage.encryptString(json) : json, { mode: 0o600 });
    await fs.rename(temp, statePath());
    const previous = state;
    state = next;
    if (!fromCloud) cloudSync?.schedule();
    agent?.reconcile();
    const changed = sharedStateKeys.filter(key => JSON.stringify(previous?.[key]) !== JSON.stringify(next[key]));
    if (changed.length) {
      for (const target of mainWindows.list()) if (target !== origin) send(target, 'session', { id: '*', event: 'state-changed', value: changed });
    }
  });
  stateWrites = operation.catch(() => {});
  try { return await operation; }
  finally {
    pendingWrites--;
    syncUpdateBusy();
  }
}
let stateWrites = Promise.resolve();

function editableConfigPath(file) {
  const defaultPath = path.join(app.getPath('home'), '.ssh', 'config');
  const requested = path.resolve(expandHome(file || '') || defaultPath);
  const allowed = new Set([defaultPath, ...(state.configFiles || []).map(value => path.resolve(expandHome(value)))]);
  if (!allowed.has(requested)) throw Error('Add this SSH config file to PromeFTP before editing it.');
  return requested;
}

const preferencesMethods = new Set([
  'cloud-sync', 'settings-backup',
  'appearance', 'application-info', 'preferences-data', 'save-preferences', 'open-config-from-preferences', 'close-preferences',
  'keyboard-shortcuts', 'update-status', 'open-link', 'open-sponsors', 'open-project-license', 'open-license-notices', 'check-for-updates', 'set-automatic-updates',
  'saved-auth-replies', 'reveal-auth-answer', 'move-auth-reply-to-global', 'saved-auto-setting',
  'set-saved-auto-setting', 'transfer-conflict-policy', 'set-transfer-conflict-policy', 'global-auth-rules', 'save-global-auth-rule', 'remove-global-auth-rule',
  'update-auth-reply', 'remove-auth-reply', 'otp-list', 'save-otp-command', 'remove-otp-command', 'set-global-otp', 'test-otp-command', 'check-auth-question', 'build-auth-pattern', 'keychain-preferences', 'set-keychain-preferences',
  'shortcut-set', 'shortcut-reset', 'shortcut-capture', 'shortcut-diagnostics',
  'agent-info', 'agent-diagnostic', 'agent-enable', 'agent-register', 'agent-revoke', 'agent-save-token', 'agent-clear-token', 'agent-grant', 'agent-grant-bulk', 'agent-folder-grant', 'agent-answer',
  'agent-history', 'agent-retention', 'agent-export', 'agent-skill',
  'write-clipboard',
]);
function handle(name, fn) {
  ipcMain.handle(name, async (event, ...args) => {
    const trusted = (name !== 'cloud-sync' && name !== 'settings-backup' && !name.startsWith('agent-') && mainWindows.owns(event.sender)) ||
      (event.sender === preferencesWindow?.webContents && preferencesMethods.has(name));
    if (!trusted || event.senderFrame !== event.sender.mainFrame) throw Error('Untrusted request.');
    return requestContext.run({ window: BrowserWindow.fromWebContents(event.sender) }, () => fn(...args));
  });
}
function send(target, channel, payload) {
  if (target && !target.isDestroyed()) target.webContents.send(channel, payload);
}
function broadcast(channel, payload) {
  for (const target of mainWindows.list()) send(target, channel, payload);
}
// The main window that should show something with no window of its own (an agent tab, a menu command).
function primaryWindow() {
  return mainWindows.primary(BrowserWindow.getFocusedWindow());
}
// The main window that made the current request, or the primary one.
function requestWindow() {
  const caller = requestContext.getStore()?.window;
  return mainWindows.has(caller) ? caller : primaryWindow();
}
// The parent for a dialog: the window that asked (Settings included), else the primary main window.
function dialogParent() {
  const caller = requestContext.getStore()?.window;
  return caller && !caller.isDestroyed() ? caller : primaryWindow();
}
const ownerOf = id => sessions.get(id)?.owner || agentViews.get(id)?.owner;
function tell(id, event, value, owner = ownerOf(id)) {
  send(owner, 'session', { id, event, value });
}

const agentViewId = session => 'agent:' + session;
// Shows an agent SSH session in a terminal tab. Only lifecycle, command and output events arrive here. The user's shell
// output goes straight to the tab and never reaches the agent service.
function onAgentView({ session, type, ...payload }) {
  const id = agentViewId(session);
  if (type === 'open') agentViews.set(id, { session, shell: null, shellEnded: false, owner: primaryWindow() });
  const view = agentViews.get(id);
  if (!view) return;
  if (type === 'closed') {
    agentViews.delete(id);
    view.shell?.close();
    view.shell = null;
  }
  tell(id, 'agent-' + type, payload, view.owner);
}
function openAgentShell(id, view, cols, rows) {
  if (view.shell || view.shellEnded || !agent) return;
  try {
    view.shell = agent.openShell(view.session, { cols, rows },
      data => tell(id, 'data', data),
      () => { view.shell = null; view.shellEnded = true; tell(id, 'agent-shell-closed', undefined, view.owner); });
  } catch {
    view.shellEnded = true;
    tell(id, 'agent-shell-closed', undefined, view.owner);
  }
}

function favoriteScope(input) {
  if (input === 'local') return 'local';
  return pathFavorites.scopeFor(profile(input));
}
function emitFavorites(scope) {
  const value = pathFavorites.list(state, scope);
  for (const [id, record] of sessions) {
    if (record.mode !== 'sftp') continue;
    const target = scope === 'local' ? 'local' : record.input && pathFavorites.scopeFor(record.input);
    if (target === scope) tell(id, 'sftp-favorites', { scope, items: value });
  }
}
handle('sftp-favorites', async (id, legacy = []) => {
  const scope = favoriteScope(id);
  if (!pathFavorites.list(state, scope).length && Array.isArray(legacy) && legacy.length) {
    await updateState(next => pathFavorites.migrate(next, scope, legacy));
  }
  return pathFavorites.list(state, scope);
});
handle('mutate-sftp-favorite', async (id, change) => {
  const scope = favoriteScope(id);
  await updateState(next => pathFavorites.mutate(next, scope, change));
  emitFavorites(scope);
  return pathFavorites.list(state, scope);
});
function favoriteSourceScope(source) {
  if (source === 'local' || source?.mode === 'local') return 'local';
  if (source?.input) return favoriteScope(source.input);
  if (source && typeof source === 'object') return favoriteScope(source);
  throw Error('Choose a valid target.');
}
handle('copy-sftp-favorite', async (payload = {}) => {
  try {
    const sourceScope = favoriteSourceScope(payload?.source);
    let result;
    await updateState(next => {
      let targetScope = sourceScope;
      if (payload?.target && payload.target.mode !== 'same') {
        if (payload.target.mode === 'local') targetScope = 'local';
        else if (payload.target.mode === 'bookmark') {
          const bookmark = next.profiles.find(item => item.id === payload.target.bookmarkId);
          if (!bookmark) throw Error('Bookmark no longer exists.');
          targetScope = favoriteScope(bookmark);
        } else throw Error('Choose a valid target.');
      }
      const base = { sourceScope, targetScope, id: payload?.id, displayName: payload?.displayName, path: payload?.path };
      switch (payload?.action) {
        case 'duplicate':
          result = pathFavorites.copyFavorite(next, { ...base, targetScope: sourceScope, move: false });
          break;
        case 'copy':
          result = pathFavorites.copyFavorite(next, { ...base, move: false });
          break;
        case 'move':
          result = pathFavorites.copyFavorite(next, { ...base, move: true });
          break;
        case 'copy-all':
          result = pathFavorites.copyAllFavorites(next, { sourceScope, targetScope });
          break;
        default:
          throw Error('Unsupported favorite action.');
      }
    });
    for (const scope of result.changedScopes || []) emitFavorites(scope);
    return { ...result, favorites: pathFavorites.list(state, sourceScope) };
  } catch (error) {
    throw Error(localizedErrorMessage(error.message));
  }
});
handle('bookmark-folders', () => [...bookmarkFolderNames(state)]);
handle('save-bookmark-folder', (value, previous) => updateState(next => {
  const name = bookmarkFolderName(value);
  const names = bookmarkFolderNames(next);
  if (name !== previous && names.has(name)) throw Error('A folder already uses that name.');
  if (previous && !names.has(previous)) throw Error('Folder no longer exists.');
  names.delete(previous);
  names.add(name);
  next.bookmarkFolders = [...names];
  if (previous) {
    for (const entry of next.profiles) if (entry.group === previous) entry.group = name;
    for (const client of next.agent?.clients || []) {
      const rule = client.folderGrants?.find(rule => rule.folder === previous);
      if (rule) rule.folder = name;
    }
    // A renamed folder keeps its place in the dragged order.
    if (next.bookmarkOrder?.folders) next.bookmarkOrder.folders = next.bookmarkOrder.folders.map(folder => folder === previous ? name : folder);
  }
}));
handle('remove-bookmark-folder', name => updateState(next => {
  next.bookmarkFolders = [...bookmarkFolderNames(next)].filter(folder => folder !== name);
  for (const entry of next.profiles) if (entry.group === name) entry.group = '';
  for (const client of next.agent?.clients || []) {
    if (client.folderGrants) client.folderGrants = client.folderGrants.filter(rule => rule.folder !== name);
  }
}));
handle('bookmark-order', () => bookmarkOrder(state.bookmarkOrder, state));
handle('set-bookmark-order', order => updateState(next => {
  next.bookmarkOrder = bookmarkOrder({ ...next.bookmarkOrder, ...order }, next);
}));
handle('move-bookmark', (id, folder) => updateState(next => {
  if (folder && !bookmarkFolderNames(next).has(folder)) throw Error('Folder no longer exists.');
  const entry = next.profiles.find(item => item.id === id);
  if (!entry) throw Error('Bookmark no longer exists.');
  entry.group = folder || '';
}));

handle('profiles', () => state.profiles);
handle('save-profile', async (input) => {
  const entry = { ...profile(input), id: input.id || randomUUID() };
  let automatic = { events: [], skipped: 0 };
  await updateState(async next => {
    const index = next.profiles.findIndex(item => item.id === entry.id);
    if (index < 0) {
      next.profiles.push(entry);
      if (agent) automatic = await agent.grantNewBookmark(next.agent, entry);
      else if (entry.group) automatic.skipped = (next.agent?.clients || [])
        .filter(client => client.folderGrants?.some(rule => rule.folder === entry.group)).length;
    } else {
      const identity = ['host', 'hostname', 'username', 'port', 'configPath', 'usesAlias'];
      if (identity.some(key => next.profiles[index][key] !== entry[key])) {
        next.comparePresets = (next.comparePresets || []).filter(item => item.bookmarkId !== entry.id);
      }
      next.profiles[index] = entry;
    }
    if (entry.group) next.bookmarkFolders = [...bookmarkFolderNames(next)];
  });
  for (const event of automatic.events) {
    try { agent.audit(event); } catch (error) { console.error('Could not record automatic bookmark access:', error.message); }
  }
  return automatic.skipped ? { ...entry, agentGrantSkipped: automatic.skipped } : entry;
});
// Removing a bookmark also forgets the saved SSH password and saved replies for its scope, unless another bookmark uses it.
handle('remove-profile', async id => {
  const removed = state.profiles.find(item => item.id === id);
  const removedScopes = removed ? [await sshPasswordScope(removed).catch(() => '')] : [];
  const usedScopes = new Set(await Promise.all(state.profiles.filter(item => item.id !== id).map(item => sshPasswordScope(item).catch(() => ''))));
  await updateState(next => {
    next.profiles = next.profiles.filter(item => item.id !== id);
    next.comparePresets = (next.comparePresets || []).filter(preset => preset.bookmarkId !== id);
    for (const client of next.agent?.clients || []) {
      if (client.grants) delete client.grants[id];
    }
    savedAuth.forgetRemovedScopes(next, removedScopes, usedScopes);
  });
});
handle('choose-key', async () => {
  const result = await dialog.showOpenDialog(dialogParent(), { title: 'Choose SSH private key', defaultPath: path.join(app.getPath('home'), '.ssh'), properties: ['openFile', 'showHiddenFiles'] });
  return result.filePaths[0];
});

// Without names: the alias names (array of strings), as before. With names: { name, hostname, user } for those aliases.
handle('config-aliases', (configPath, names) => Array.isArray(names)
  ? openssh.aliasDetails(expandHome(configPath), names)
  : openssh.aliases(expandHome(configPath)));
handle('effective-config', input => openssh.effective(profile(input)));
handle('inspect-identity-file', value => openssh.inspectIdentityFile(value));
handle('choose-config', async () => {
  const result = await dialog.showOpenDialog(dialogParent(), {
    title: 'Choose OpenSSH config', defaultPath: path.join(app.getPath('home'), '.ssh'),
    properties: ['openFile', 'showHiddenFiles'],
  });
  return result.filePaths[0];
});
handle('config-files', () => state.configFiles || []);
handle('register-config', file => {
  const expanded = expandHome(file || '');
  if (!expanded || !path.isAbsolute(expanded)) throw Error('Choose an absolute config file path.');
  const name = path.resolve(expanded);
  return updateState(next => {
    next.configFiles ??= [];
    if (!next.configFiles.includes(name)) next.configFiles.push(name);
  });
});
handle('unregister-config', file => updateState(next => {
  next.configFiles = (next.configFiles || []).filter(entry => entry !== file);
}));
handle('edit-config-file', async file => {
  const name = editableConfigPath(file);
  let target = name;
  let info = await fs.lstat(name).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
  if (info?.isSymbolicLink()) { target = await fs.realpath(name); info = await fs.stat(target); }
  if (info && !info.isFile()) throw Error('Choose an SSH config file.');
  if (info && info.size > 2_000_000) throw Error('SSH config file is too large to edit in PromeFTP.');
  return { path: name, content: info ? await fs.readFile(target, 'utf8') : '' };
});
handle('save-config-file', async (file, content, baseline) => {
  const name = editableConfigPath(file);
  if (typeof content !== 'string' || content.length > 2_000_000 || content.includes('\0')) throw Error('Invalid SSH config contents.');
  let target = name;
  let info = await fs.lstat(name).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
  if (info?.isSymbolicLink()) {
    target = await fs.realpath(name);
    info = await fs.stat(target);
  }
  if (info && !info.isFile()) throw Error('Choose an SSH config file.');
  const current = info ? await fs.readFile(target, 'utf8') : '';
  if (typeof baseline === 'string' && current !== baseline) throw Error('This SSH config changed outside PromeFTP. Reload it before saving.');
  await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  const temp = target + '.promeftp-' + randomUUID() + '.tmp';
  try {
    await fs.writeFile(temp, content, { mode: info ? info.mode & 0o777 : 0o600, flag: 'wx' });
    await fs.rename(temp, target);
    await fs.chmod(target, info ? info.mode & 0o777 : 0o600);
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => {});
    throw error;
  }
});
function historyIdentity({ input }) {
  const config = input.configPath || path.join(app.getPath('home'), '.ssh', 'config');
  const host = input.host.toLowerCase();
  const isAlias = input.usesAlias || !/[.:@]/.test(host);
  return JSON.stringify(isAlias ? [config, host] : [config, host, input.username || '', input.port || 22]);
}
function latestConnections(entries) {
  const seen = new Set();
  return entries.filter(entry => {
    const key = historyIdentity(entry);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 100);
}
handle('connection-history', () => latestConnections(state.connectionHistory || []));
handle('remove-history-item', id => updateState(next => {
  next.connectionHistory = (next.connectionHistory || []).filter(entry => entry.id !== id);
}));

handle('workspaces', () => windows ? state.workspaces.map(saved => stateRules.windowsWorkspace(saved, state.profiles)) : state.workspaces);
handle('rename-workspace', (id, value) => {
  const name = workspaceName(value);
  return updateState(next => {
    const current = next.workspaces.find(item => item.id === id);
    if (!current) throw Error('Workspace no longer exists.');
    if (next.workspaces.some(item => item.id !== id && item.name.toLowerCase() === name.toLowerCase())) {
      throw Error('A workspace already uses that name.');
    }
    current.name = name;
  });
});
// Validates the tabs and split layout sent by a window and returns the saved fields (everything except id and name).
function workspaceLayout(tabs, layout = {}) {
  if (!Array.isArray(tabs) || tabs.length < 1 || tabs.length > 20) throw Error('Open 1–20 sessions to save a layout.');
  const entries = tabs.map(({ mode, input, group, local, remote }) => {
    if (!['ssh', 'sftp', 'local'].includes(mode)) throw Error('Unsupported session type.');
    const text = value => typeof value === 'string' ? value.slice(0, 4096) : '';
    const connection = mode === 'local' ? { label: 'Local Shell' } : profile(input);
    if (mode !== 'local' && input.id && state.profiles.some(p => p.id === input.id && p.host === connection.host))
      connection.id = input.id;
    return { mode, input: connection, group: text(group).slice(0, 40), local: text(local), remote: text(remote) };
  });
  const index = value => Number.isInteger(value) && value >= 0 && value < entries.length ? value : null;
  const seen = new Set();
  function tree(node, depth = 0) {
    if (index(node) !== null && !seen.has(node)) {
      seen.add(node);
      return node;
    }
    if (depth >= 20 || !['row', 'column'].includes(node?.axis) || !Number.isFinite(node.ratio)) {
      throw Error('Invalid split layout.');
    }
    return {
      axis: node.axis, ratio: Math.max(0.1, Math.min(0.9, node.ratio)),
      first: tree(node.first, depth + 1), second: tree(node.second, depth + 1),
    };
  }
  const clean = (value, length) => typeof value === 'string' ? value.trim().slice(0, length) : '';
  const panes = layout.panes?.map(item => {
    const preceding = new Set(seen);
    const root = tree(item.tree);
    const focus = seen.has(item.focus) && !preceding.has(item.focus) ? item.focus : null;
    const localRatio = Number.isFinite(item.localRatio) ? Math.max(0.2, Math.min(0.75, item.localRatio)) : undefined;
    const entry = { name: clean(item.name, 80), group: clean(item.group, 40), groupColor: stateRules.workspacePaneColor(item.groupColor), color: stateRules.workspacePaneColor(item.color), tree: root, focus, localRatio,
      localSplit: stateRules.workspaceLocalSplit(item.localSplit) };
    if (item.colorOverride === true && entry.color) entry.colorOverride = true;
    return entry;
  });
  if (panes && seen.size !== entries.length) throw Error('Invalid workspace layout.');
  const color = stateRules.workspaceColor(layout.color);
  return {
    tabs: entries,
    ...(panes && { panes }),
    ...(color && { color }),
    active: index(layout.active), pinned: index(layout.pinned),
    ratio: Number.isFinite(layout.ratio) ? Math.max(0.28, Math.min(0.72, layout.ratio)) : 0.5,
  };
}
handle('save-workspace', async (value, tabs, layout = {}) => {
  const name = workspaceName(value);
  const saved = { id: randomUUID(), name, ...workspaceLayout(tabs, layout) };
  await updateState(next => {
    if (next.workspaces.some(item => item.name.toLowerCase() === name.toLowerCase())) {
      throw Error('A workspace already uses that name.');
    }
    next.workspaces.push(saved);
  });
  return saved;
});
// Replaces a saved workspace's tabs and layout with the chosen open tabs. Keeps its id, name and place in the list.
// The tab picker in the renderer is the confirmation and passes confirmed: true. Other callers get the native dialog.
handle('update-workspace', async (id, tabs, layout = {}, options = {}) => {
  const saved = state.workspaces.find(item => item.id === id);
  if (!saved) throw Error('Workspace no longer exists.');
  const fields = workspaceLayout(tabs, layout);
  if (!options.confirmed) {
    const count = fields.panes?.length ?? fields.tabs.length;
    const { response } = await dialog.showMessageBox(dialogParent(), {
      type: 'question', message: localized('Update saved workspace with the current tabs?'),
      detail: `${saved.name}\n${localized('Tabs to include')}: ${count}`,
      buttons: [localized('Cancel'), localized('Update')], defaultId: 1, cancelId: 0,
    });
    if (response !== 1) return null;
  }
  let updated = null;
  await updateState(next => {
    const index = next.workspaces.findIndex(item => item.id === id);
    if (index < 0) throw Error('Workspace no longer exists.');
    updated = stateRules.mergeWorkspaceUpdate(next.workspaces[index], fields);
    next.workspaces[index] = updated;
  });
  return updated;
});
// Sets a saved workspace's color, or clears it with an empty value. Only a #rrggbb value is accepted.
handle('set-workspace-color', (id, value) => {
  const color = stateRules.workspaceColor(value);
  if (value && !color) throw Error('Invalid workspace color.');
  return updateState(next => {
    const saved = next.workspaces.find(item => item.id === id);
    if (!saved) throw Error('Workspace no longer exists.');
    if (color) saved.color = color;
    else {
      delete saved.color;
      for (const pane of saved.panes || []) delete pane.groupColor;
    }
  });
});
// Auto-update keeps a workspace with its flag on in step with the tabs of the one window that opened it. Only that window
// may save to it, so two windows never take turns overwriting the same workspace. The map holds workspace id → window.
const workspaceAutoOwners = new Map();
function releaseWorkspaceAutoUpdates(window) {
  for (const [id, owner] of workspaceAutoOwners) if (owner === window) workspaceAutoOwners.delete(id);
}
handle('set-workspace-auto-update', async (id, enabled) => {
  await updateState(next => {
    const saved = next.workspaces.find(item => item.id === id);
    if (!saved) throw Error('Workspace no longer exists.');
    if (enabled) saved.autoUpdate = true;
    else delete saved.autoUpdate;
  });
  if (!enabled) workspaceAutoOwners.delete(id);
});
// A window asks to keep this workspace up to date. It is refused while another open window already holds it.
handle('claim-workspace-auto-update', id => {
  const window = requestContext.getStore()?.window;
  if (!window || !state.workspaces.some(item => item.id === id && item.autoUpdate)) return false;
  const owner = workspaceAutoOwners.get(id);
  if (owner && owner !== window && mainWindows.has(owner)) return false;
  workspaceAutoOwners.set(id, window);
  return true;
});
handle('release-workspace-auto-update', id => {
  const window = requestContext.getStore()?.window;
  if (workspaceAutoOwners.get(id) === window) workspaceAutoOwners.delete(id);
});
// Saves the tabs a window holds to its auto-update workspace. Unlike update-workspace it asks no confirmation, and it
// returns null when this window no longer holds the workspace or the flag is off, so the window stops sending saves.
handle('autosave-workspace', async (id, tabs, layout = {}) => {
  const window = requestContext.getStore()?.window;
  const saved = state.workspaces.find(item => item.id === id);
  if (!saved?.autoUpdate || !window || workspaceAutoOwners.get(id) !== window) return null;
  const fields = workspaceLayout(tabs, layout);
  let updated = null;
  await updateState(next => {
    const index = next.workspaces.findIndex(item => item.id === id);
    if (index < 0) return;
    updated = stateRules.mergeWorkspaceUpdate(next.workspaces[index], fields);
    next.workspaces[index] = updated;
  });
  return updated;
});
handle('confirm-remove-workspace', async id => {
  const saved = state.workspaces.find(item => item.id === id);
  if (!saved) return false;
  const { response } = await dialog.showMessageBox(dialogParent(), {
    type: 'warning', message: localized('Remove saved workspace?'), detail: saved.name,
    buttons: [localized('Cancel'), localized('Remove')], defaultId: 0, cancelId: 0,
  });
  if (response !== 1) return false;
  await updateState(next => {
    next.workspaces = next.workspaces.filter(item => item.id !== id);
  });
  workspaceAutoOwners.delete(id);
  return true;
});
// Workspace folders follow the bookmark folders: a folder is a name, a workspace names the folder it is in ('' is the top
// level), and removing a folder moves its workspaces to the top level.
handle('workspace-folders', () => [...workspaceFolderNames(state)].sort((a, b) => a.localeCompare(b)));
handle('save-workspace-folder', (value, previous) => updateState(next => {
  const name = bookmarkFolderName(value);
  const names = workspaceFolderNames(next);
  if (name !== previous && names.has(name)) throw Error('A folder already uses that name.');
  if (previous && !names.has(previous)) throw Error('Folder no longer exists.');
  names.delete(previous);
  names.add(name);
  next.workspaceFolders = [...names];
  if (previous) for (const item of next.workspaces) if (item.folder === previous) item.folder = name;
}));
handle('remove-workspace-folder', name => updateState(next => {
  next.workspaceFolders = [...workspaceFolderNames(next)].filter(folder => folder !== name);
  for (const item of next.workspaces) if (item.folder === name) item.folder = '';
}));
handle('move-workspace', (id, folder) => updateState(next => {
  if (folder && !workspaceFolderNames(next).has(folder)) throw Error('Folder no longer exists.');
  const saved = next.workspaces.find(item => item.id === id);
  if (!saved) throw Error('Workspace no longer exists.');
  saved.folder = folder || '';
}));
handle('snippets', context => {
  try {
    return listSnippets(state, context, app.getPath('home'));
  } catch (error) {
    throw Error(localizedErrorMessage(error.message));
  }
});
handle('save-snippet', async (name, command, context, id, lineByLine) => {
  try {
    await updateState(next => saveSnippetInState(next, name, command, context, id, app.getPath('home'), lineByLine));
  } catch (error) {
    throw Error(localizedErrorMessage(error.message));
  }
});
handle('copy-snippet', async (id, target, options = {}) => {
  let result;
  try {
    await updateState(next => { result = copySnippetInState(next, id, target, options, app.getPath('home')); });
  } catch (error) {
    throw Error(localizedErrorMessage(error.message));
  }
  return result;
});
// Records when a snippet was pasted, so the snippet list can show recent ones first.
handle('use-snippet', id => updateState(next => {
  const snippet = next.snippets.find(item => item.id === id);
  if (snippet) snippet.lastUsedAt = Date.now();
}));
// TERMINAL_TRIGGER_HELPERS_START
const pendingTriggerLimit = 16384;
const triggerAuthEvents = new Set(['prompt', 'prompt-clear', 'auto-answer', 'password-used', 'auth-info']);
function appendPendingTriggerOutput(record, chunk) {
  if (typeof chunk !== 'string' || !chunk) return;
  record.pendingTriggerChunks ??= [];
  record.pendingTriggerLength ??= 0;
  record.pendingTriggerChunks.push(chunk);
  record.pendingTriggerLength += chunk.length;
  while (record.pendingTriggerLength > pendingTriggerLimit && record.pendingTriggerChunks.length) {
    const excess = record.pendingTriggerLength - pendingTriggerLimit;
    const first = record.pendingTriggerChunks[0];
    if (first.length <= excess) {
      record.pendingTriggerChunks.shift();
      record.pendingTriggerLength -= first.length;
    } else {
      record.pendingTriggerChunks[0] = first.slice(excess);
      record.pendingTriggerLength -= excess;
    }
  }
}
function clearPendingTriggerOutput(record) {
  if (record.pendingTriggerChunks) record.pendingTriggerChunks.length = 0;
  record.pendingTriggerLength = 0;
}
function takePendingTriggerOutput(record) {
  const output = (record.pendingTriggerChunks || []).join('');
  clearPendingTriggerOutput(record);
  return output;
}
// Keeps pre-ready output until the session is ready, and drops it when an authentication prompt or challenge appears
// so password, OTP and host-key questions can never match a trigger meant for the logged-in shell.
function handleTriggerEvent(record, id, event, value, mode, scan) {
  if (event === 'ready') {
    record.ready = true;
    if (mode !== 'sftp') {
      const buffered = takePendingTriggerOutput(record);
      if (buffered) scan(record, id, buffered);
    }
    return;
  }
  if (mode === 'sftp') return;
  if (event === 'data') {
    if (record.ready) scan(record, id, value);
    else appendPendingTriggerOutput(record, value);
    return;
  }
  if (!record.ready && triggerAuthEvents.has(event)) clearPendingTriggerOutput(record);
}
// Clears delayed line writes for a session that closed, disconnected or reconnected.
function clearPendingLineTimers(record) {
  for (const timer of record?.pendingSendTimers || []) clearTimeout(timer);
  record?.pendingSendTimers?.clear?.();
}
// Types each line as its own `line + '\r'` write, waiting between lines. Stops as soon as the session is gone.
function sendLinesSequentially(sessionId, lines, sendFn, delayMs = LINE_SEND_DELAY_MS) {
  if (!Array.isArray(lines) || !lines.length) return;
  if (typeof sendFn !== 'function') throw TypeError('Missing trigger writer.');
  const current = () => sessions.get(sessionId);
  const sendAt = index => {
    const session = current();
    if (!session?.connection) return false;
    sendFn(sessionId, lines[index] + '\r');
    if (index + 1 >= lines.length) return;
    const timer = setTimeout(() => {
      session.pendingSendTimers?.delete(timer);
      try { sendAt(index + 1); }
      catch (error) { tell(sessionId, 'error', error.message); }
    }, delayMs);
    (session.pendingSendTimers ??= new Set()).add(timer);
  };
  return sendAt(0);
}
function saveTriggerInState(state, name, pattern, action, response, context, id, once, home, lineByLine) {
  if (typeof name !== 'string' || !name.trim() || name.length > 80) throw Error('Enter a trigger name.');
  compileTrigger(pattern);
  if (!['notify', 'ask', 'send'].includes(action) || typeof response !== 'string') {
    throw Error('Choose a trigger action and enter a valid response.');
  }
  response = action === 'send' ? response.replace(/\r\n?/g, '\n') : '';
  if (Buffer.byteLength(response) > 1023 || /\0/.test(response) || (action !== 'send' && /[\r\n]/.test(response))) {
    throw Error('Enter a valid response up to 1023 bytes.');
  }
  if (action === 'send' && !response) throw Error('Enter the response to send.');
  const rules = state.terminalTriggers ??= [];
  const existing = id ? rules.find(item => item.id === id) : undefined;
  if (id && !existing) throw Error('Trigger no longer exists.');
  let scope;
  if (context?.mode === 'keep') {
    if (id && !existing) throw Error('Trigger no longer exists.');
    scope = existing?.scope;
  } else scope = context ? stateRules.snippetScope(context, home) : '';
  const rule = { id: id || randomUUID(), name: name.trim(), pattern, action, response,
    ...(existing?.enabled === false && { enabled: false }), ...(scope && { scope }), ...(Boolean(once) && { once: true }),
    ...(action === 'send' && Boolean(lineByLine) && { lineByLine: true }) };
  if (!id) {
    if (rules.length >= 50) throw Error('Up to 50 terminal triggers can be saved.');
    rules.push(rule);
  } else {
    rules[rules.indexOf(existing)] = rule;
  }
  return rule;
}
function scanTriggerOutput(record, id, output, deps) {
  record.firedOnceTriggerIds ??= new Set();
  const rules = (deps.rules || []).filter(rule => rule.enabled !== false && (!rule.scope || rule.scope === record.triggerScope)
    && !(rule.once && record.firedOnceTriggerIds.has(rule.id)));
  if (!rules.length) { record.triggerTail = ''; return; }
  const compiled = rules.map(rule => {
    const cached = deps.cache.get(rule.id);
    if (!cached || cached.pattern !== rule.pattern || cached.name !== rule.name || cached.action !== rule.action
      || cached.response !== rule.response || Boolean(cached.once) !== Boolean(rule.once)
      || Boolean(cached.lineByLine) !== Boolean(rule.lineByLine)) {
      deps.cache.set(rule.id, { ...rule, regex: deps.compileTrigger(rule.pattern) });
    }
    return deps.cache.get(rule.id);
  });
  const { tail, matches, lines } = deps.scanTriggers(record.triggerTail || '', output, compiled);
  record.triggerTail = tail;
  for (const rule of matches) {
    const line = lines.get(rule);
    if (rule.action === 'send') {
      const payload = deps.formatTriggerPayload(rule.response, Boolean(rule.lineByLine));
      if (!payload.writes.length) continue;
      if (rule.lineByLine) {
        if (deps.sendLines) {
          if (deps.sendLines(id, payload.lines) === false) continue;
        } else payload.writes.forEach(write => deps.send(id, write));
      } else {
        deps.send(id, payload.payload);
      }
    }
    if (rule.once) record.firedOnceTriggerIds.add(rule.id);
    const action = rule.action === 'send' ? 'sent' : rule.action || 'notify';
    deps.tell(id, 'terminal-trigger', { id: rule.id, name: rule.name, action, line });
  }
}
// TERMINAL_TRIGGER_HELPERS_END
const triggerCache = new Map();
handle('terminal-triggers', context => {
  const scope = snippetScope(context);
  return (state.terminalTriggers || []).filter(rule => !rule.scope || rule.scope === scope);
});
handle('save-terminal-trigger', (name, pattern, action, response, context, id, once, lineByLine) => {
  return updateState(next => {
    saveTriggerInState(next, name, pattern, action, response, context, id, once, app.getPath('home'), lineByLine);
  }).then(() => triggerCache.delete(id));
});
handle('set-terminal-trigger-enabled', (id, enabled) => {
  if (typeof enabled !== 'boolean') throw Error('Invalid trigger state.');
  return updateState(next => {
    const rule = (next.terminalTriggers || []).find(item => item.id === id);
    if (!rule) throw Error('Trigger no longer exists.');
    rule.enabled = enabled;
  }).then(() => triggerCache.delete(id));
});
handle('remove-terminal-trigger', id => updateState(next => {
  next.terminalTriggers = (next.terminalTriggers || []).filter(rule => rule.id !== id);
}).then(() => triggerCache.delete(id)));
// Read-only dry-run for the Trigger Editor preview: never writes to a session, state or the compiled-rule cache.
handle('preview-terminal-trigger', input => {
  try {
    if (!input || typeof input !== 'object') throw Error('Invalid preview input.');
    const sampleChunks = validatePreviewChunks(Array.isArray(input.chunks) ? input.chunks : input.sample, input.splitChunks);
    return previewTrigger({
      pattern: input.pattern,
      action: input.action,
      response: typeof input.response === 'string' ? input.response : '',
      once: Boolean(input.once),
      lineByLine: Boolean(input.lineByLine),
    }, sampleChunks);
  } catch (error) {
    return { ok: false, error: error.message };
  }
});
function scanSessionOutput(record, id, output) {
  const send = (sessionId, payload) => sessions.get(sessionId)?.connection?.input(payload);
  try {
    scanTriggerOutput(record, id, output, {
      rules: state.terminalTriggers || [], compileTrigger, scanTriggers, formatTriggerPayload, cache: triggerCache,
      send, sendLines: (sessionId, lines) => sendLinesSequentially(sessionId, lines, send),
      tell,
    });
  } catch (error) {
    tell(id, 'error', error.message);
  }
}
const languages = ['system', 'en', 'ko', 'ja', 'zh-Hans'];
function activeLocale() {
  return supportedLocale(state.language === 'system' || !state.language ? app.getLocale() : state.language);
}
function localized(key) { return translate(activeLocale(), key); }
function terminalSettings(input) {
  const font = typeof input?.font === 'string' ? input.font.trim().slice(0, 80) : '';
  return {
    font: font || 'Menlo',
    size: Number.isInteger(input?.size) && input.size >= 9 && input.size <= 30 ? input.size : 13,
    scrollback: Number.isInteger(input?.scrollback) && input.scrollback >= 100 && input.scrollback <= 100000 ? input.scrollback : 20000,
    unlimited: input?.unlimited === true,
    optionMeta: input?.optionMeta === true,
    opacity: Number.isInteger(input?.opacity) && input.opacity >= 55 && input.opacity <= 100 ? input.opacity : 100,
  };
}
function openPreferences(page, legacyTerminal) {
  page = ['authentication', 'about', 'agent', 'backup'].includes(page) ? page : 'general';
  const owner = windows ? requestWindow() : primaryWindow();
  if (preferencesWindow) {
    if (windows && owner && preferencesWindow.getParentWindow() !== owner)
      preferencesWindow.setParentWindow(owner);
    if (page !== 'general') {
      preferencesLaunch.page = page;
      preferencesWindow.webContents.send('command', 'preferences-' + page);
    }
    preferencesWindow.show();
    preferencesWindow.focus();
    return;
  }
  preferencesLaunch = { page, terminal: terminalSettings(legacyTerminal) };
  const panel = new BrowserWindow({
    width: 650, height: 510, useContentSize: true, resizable: false, minimizable: false,
    maximizable: false, fullscreenable: false, parent: owner, show: false,
    title: localized('Preferences'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true },
  });
  preferencesWindow = panel;
  panel.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  panel.webContents.on('will-navigate', event => event.preventDefault());
  panel.webContents.on('before-input-event', (event, input) => {
    recordKey(input);
    if (shortcutCapture || input.type !== 'keyDown') return;
    // ⌘W always closes Settings, whatever Close Tab is set to. Close Tab never reaches the main window from here.
    if ((windows ? input.control && !input.meta : input.meta && !input.control) && !input.shift && !input.alt && keyOfInput(input) === 'w') { event.preventDefault(); panel.close(); return; }
    // Other app shortcuts pressed in Settings act on the main window, the same as the menu.
    const item = shortcutCatalog.find(entry => entry.scope === 'app' && !['preferences', 'close-tab'].includes(entry.id) && matchAccelerator(input, effectiveShortcut(entry.id)));
    if (item) { event.preventDefault(); runCommand(primaryWindow(), item.id); }
  });
  // Activate the owner while Windows still considers the panel foreground.
  // Never bring a background or deliberately minimized window to the front.
  if (windows) panel.on('close', () => {
    const parent = panel.getParentWindow();
    if (panel.isFocused() && mainWindows.has(parent) && parent.isVisible() && !parent.isMinimized())
      parent.focus();
  });
  panel.on('closed', () => {
    settingsBackup?.clear();
    preferencesWindow = undefined;
    preferencesLaunch = undefined;
    shortcutCapture = false;
  });
  panel.once('ready-to-show', () => panel.show());
  return panel.loadFile('src/renderer/preferences.html');
}
handle('open-preferences', openPreferences);
handle('close-preferences', () => preferencesWindow?.close());
handle('cloud-sync', (action, input) => cloudSync.command(action, input));
handle('settings-backup', async (action, input) => {
  try { return await settingsBackup.command(action, input); }
  catch (error) { throw Error(localized(error.message)); }
});
const { literalTotp, conversion } = require('../auth/native-otp.cjs');
const nativeOtp = require('../auth/native-otp.cjs').createNativeOtp(safeStorage);
const otpRunner = entry => entry.kind === 'totp' ? Object.assign(() => nativeOtp.codeAsync(entry), { builtinTotp: true }) : authCommand.runLoginShell;

function initializeCloudSync() {
  async function choose(properties) {
    const choice = await dialog.showOpenDialog(preferencesWindow, { properties });
    if (!choice.canceled) return choice.filePaths[0];
  }
  const portable = {
    get: () => state,
    env: { windows, nativeOtp, home: app.getPath('home'), effective: openssh.effective, readAnswer,
      validateProfile: profile, validateWorkspace: item => workspaceLayout(item.tabs, item) },
    async commit(original, change, fromCloud = false) {
      const events = [];
      await updateState(async next => {
        if (state !== original) throw Error(fromCloud ? 'Settings changed during sync. Retry.' : 'Preview the backup again.');
        await change(next);
        if (agent) for (const p of next.profiles) {
          if (p.group && !state.profiles.some(old => old.id === p.id)) {
            const result = await agent.grantNewBookmark(next.agent, p);
            events.push(...result.events);
          }
        }
      }, fromCloud);
      for (const event of events) agent.audit(event);
    },
    afterApply(changes) {
      const fields = new Set([...changes.keys()].map(k => JSON.parse(k)[0]));
      if (fields.has('nativeOtp')) fields.add('otpCommands');
      if (fields.has('otpCommands')) otpStates.clear();
      if (fields.has('terminalTriggers')) triggerCache.clear();
      if (fields.has('sftpPathFavorites')) {
        emitFavorites('local');
        for (const s of sessions.values()) if (s.mode === 'sftp') emitFavorites(favoriteScope(s.input));
      }
      if (['language','appearance','terminalPreferences','shortcuts'].some(f => fields.has(f))) {
        preferencesWindow?.setTitle(localized('Preferences'));
        nativeTheme.themeSource = state.appearance || 'system';
        buildApplicationMenu();
        broadcast('preferences-changed', { terminal: terminalSettings(state.terminalPreferences), locale: activeLocale(),
          version: app.getVersion(), build: process.defaultApp ? 'development' : app.getVersion() });
      }
      broadcast('session', { id: '*', event: 'state-changed', value: [...fields] });
    },
  };
  const filters = [{ name: 'PromeFTP', extensions: ['pftpbackup'] }];
  settingsBackup = require('../sync/settings-backup.cjs').createBackup({
    ...portable,
    async pickFile() {
      const result = await dialog.showOpenDialog(preferencesWindow, { properties: ['openFile'], filters });
      if (!result.canceled) return result.filePaths[0];
    },
    async saveFile() {
      const date = new Date().toISOString().slice(0, 10);
      const result = await dialog.showSaveDialog(preferencesWindow, {
        defaultPath: 'PromeFTP-' + date + '.pftpbackup', filters,
      });
      if (!result.canceled && result.filePath) {
        if (!result.filePath.toLowerCase().endsWith('.pftpbackup')) throw Error('Use the .pftpbackup file extension.');
        return result.filePath;
      }
    },
  });
  cloudSync = require('../sync/cloud-sync.cjs').createSync({
    ...portable,
    commit: (original, change) => portable.commit(original, change, true),
    safeStorage, local: app.getPath('userData'), deviceName: os.hostname(),
    pickFolder: () => choose(['openDirectory', 'createDirectory']),
    pickKey: () => choose(['openFile', 'showHiddenFiles']),
    saveKey: async () => (await dialog.showSaveDialog(preferencesWindow, { defaultPath: 'id_promeftp' })).filePath,
  });
  return cloudSync.start();
}
handle('update-status', () => ({ lastCheck: updater?.lastUpdateCheck() ?? null, ...(windows && updater?.status()) }));
handle('preferences-data', () => ({
  locale: activeLocale(), language: state.language || 'system',
  terminal: state.terminalPreferences || preferencesLaunch?.terminal,
  page: preferencesLaunch?.page,
}));
handle('save-preferences', async ({ appearance, language, terminal } = {}) => {
  if (!languages.includes(language) || !['system', 'light', 'dark'].includes(appearance)) {
    throw Error('Choose a supported language and appearance.');
  }
  const next = terminalSettings(terminal);
  await updateState(data => Object.assign(data, { appearance, language, terminalPreferences: next }));
  nativeTheme.themeSource = appearance;
  buildApplicationMenu();
  preferencesWindow?.setTitle(localized('Preferences'));
  const settings = { terminal: next, locale: activeLocale(), version: app.getVersion(),
    build: process.defaultApp ? 'development' : app.getVersion() };
  broadcast('preferences-changed', settings);
  return settings;
});
handle('open-config-from-preferences', () => {
  const target = primaryWindow();
  if (!target) return;
  if (target.isMinimized()) target.restore();
  preferencesWindow?.hide();
  target.show();
  target.focus();
  target.webContents.send('command', 'open-config');
});

const defaultFonts = windows ? ['Consolas', 'Cascadia Mono', 'Courier New'] : ['Menlo', 'Monaco', 'SF Mono', 'Courier New'];
handle('application-info', () => ({
  version: app.getVersion(),
  build: process.defaultApp ? 'development' : app.getVersion(),
  fonts: [...new Set(updater?.fontFamilies?.() || defaultFonts)].sort((a, b) => a.localeCompare(b)),
  architecture: process.arch,
  systemVersion: process.getSystemVersion(),
  automatic: updater?.automatic() ?? null,
}));
function checkForUpdates() {
  if (windows) return updater?.check();
  if (sessions.size || agentConnections || pendingWrites) {
    return dialog.showMessageBox(BrowserWindow.getFocusedWindow() || primaryWindow(), { type: 'info', message: localized('Close active sessions before updating.') }).then(() => {});
  }
  updater?.check();
}
async function setAutomaticUpdates(enabled) {
  const automatic = (await updater?.setAutomatic(enabled === true)) ?? false;
  const menuItem = Menu.getApplicationMenu()?.getMenuItemById('automatic-updates');
  if (menuItem) menuItem.checked = automatic;
  return automatic;
}
handle('check-for-updates', checkForUpdates);
handle('set-automatic-updates', setAutomaticUpdates);
handle('appearance', () => nativeTheme.themeSource);
handle('remove-snippet', id => updateState(next => {
  next.snippets = next.snippets.filter(snippet => snippet.id !== id);
}));
handle('export-log', async (label, output) => {
  if (typeof output !== 'string' || output.length > 10_000_000) throw Error('Scrollback export is too large.');
  const name = label.replace(/[^a-z0-9가-힣_.-]+/gi, '-').slice(0, 80);
  const result = await dialog.showSaveDialog(dialogParent(), { defaultPath: (name || 'promeftp') + '.log' });
  if (!result.canceled) await fs.writeFile(result.filePath, output, { mode: 0o600 });
});
const { authScope, replyKey, findGlobalRule } = savedAuth;
async function sshPasswordScope(input) {
  const config = profile(input);
  const effective = await openssh.effective(config).catch(() => '');
  return authScope(config, effective || config.host);
}
handle('ssh-password-saved', async input => {
  const scope = await sshPasswordScope(input);
  const saved = state.sshPasswords?.[scope];
  if (!saved) return '';
  try { return await readAnswer(saved); }
  catch { return ''; }
});

function validAuthAnswer(value) {
  return typeof value === 'string' && value && Buffer.byteLength(value) <= 1023 && !/[\r\n\0]/.test(value);
}

const legacyAnswerReads = new Map();

async function decryptAuthAnswer(ciphertext) {
  if (ciphertext.startsWith('v2:')) {
    if (!state.authEncryptionKey) throw Error('Legacy encryption key is missing.');
    const { result } = await safeStorage.decryptStringAsync(Buffer.from(state.authEncryptionKey, 'base64'));
    const key = Buffer.from(result, 'base64');
    if (key.length !== 32) throw Error('Invalid authentication encryption key.');
    const bytes = Buffer.from(ciphertext.slice(3), 'base64');
    if (bytes.length < 29) throw Error('Invalid encrypted authentication answer.');
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
  }
  if (!legacyAnswerReads.has(ciphertext)) {
    const pending = safeStorage.decryptStringAsync(Buffer.from(ciphertext, 'base64')).then(({ result }) => result);
    legacyAnswerReads.set(ciphertext, pending);
    setTimeout(() => legacyAnswerReads.delete(ciphertext), 30000).unref();
  }
  return legacyAnswerReads.get(ciphertext);
}

function answerValue(entry) {
  return typeof entry?.answer === 'string' ? entry.answer : undefined;
}
async function readAnswer(entry) {
  if (typeof entry === 'string') return decryptAuthAnswer(entry);
  if (typeof entry?.answer === 'string') return entry.answer;
  if (typeof entry?.ciphertext !== 'string') return undefined;
  return decryptAuthAnswer(entry.ciphertext);
}
function migrateAuthAnswer(ciphertext, answer, apply) {
  if (!ciphertext || !validAuthAnswer(answer)) return;
  updateState(next => {
    apply(next, answer);
    const hasEncrypted = Object.values(next.sshPasswords || {}).some(entry => entry?.ciphertext) ||
      Object.values(next.authReplies || {}).some(entry => typeof entry === 'string' || entry?.ciphertext) ||
      (next.globalAuthRules || []).some(entry => entry?.ciphertext);
    if (!hasEncrypted) delete next.authEncryptionKey;
  }).catch(() => {});
}
function detailsWithoutKey(details) {
  const { key, ...metadata } = details;
  return metadata;
}

handle('reveal-auth-answer', async (kind, id) => {
  const entry = kind === 'global' ? state.globalAuthRules?.find(rule => rule.id === id)
    : kind === 'saved' && Object.hasOwn(state.authReplies || {}, id) ? state.authReplies[id] : undefined;
  const answer = await readAnswer(entry);
  if (!validAuthAnswer(answer)) throw Error('Saved answer no longer exists.');
  if (entry?.ciphertext) migrateAuthAnswer(entry.ciphertext, answer, (next, plain) => {
    const current = kind === 'global' ? next.globalAuthRules?.find(rule => rule.id === id) : next.authReplies?.[id];
    if (current?.ciphertext === entry.ciphertext) { current.answer = plain; delete current.ciphertext; }
  });
  return answer;
});

handle('keychain-preferences', () => ({
  openssh: state.useOpenSSHKeychain === true,
  pam: state.useStoredAuthOnConnect !== false,
}));
handle('set-keychain-preferences', (kind, enabled) => {
  if (!['openssh', 'pam'].includes(kind) || typeof enabled !== 'boolean') throw Error('Invalid Keychain preference.');
  return updateState(next => {
    next[kind === 'openssh' ? 'useOpenSSHKeychain' : 'useStoredAuthOnConnect'] = enabled;
  });
});
handle('saved-auto-setting', () => state.useSavedRepliesAutomatically !== false);
handle('set-saved-auto-setting', value => updateState(next => {
  next.useSavedRepliesAutomatically = value === true;
}));
const autoSavedReply = entry => savedAuth.autoSavedReply(state, entry);

handle('saved-auth-replies', () => Object.entries(state.authReplies || {})
  .filter(([, entry]) => typeof entry === 'object' && (entry?.answer || entry?.ciphertext))
  .map(([id, { host, prompt }]) => ({ id, host, prompt })));
handle('update-auth-reply', async (id, value) => {
  if (value !== '' && !validAuthAnswer(value)) throw Error('Enter a single-line authentication answer.');
  await updateState(next => {
    const entry = next.authReplies?.[id];
    if (!(entry?.answer || entry?.ciphertext)) throw Error('Saved answer no longer exists.');
    if (value) { entry.answer = value; delete entry.ciphertext; }
  });
});
handle('remove-auth-reply', id => updateState(next => {
  if (next.authReplies && Object.hasOwn(next.authReplies, id)) delete next.authReplies[id];
}));

handle('move-auth-reply-to-global', async id => {
  const entry = state.authReplies?.[id];
  if (!(entry?.answer || entry?.ciphertext)) throw Error('Saved answer no longer exists.');
  const answer = await readAnswer(entry);
  const result = await dialog.showMessageBox(BrowserWindow.getFocusedWindow() || primaryWindow(), {
    type: 'warning', message: localized('Use this answer across all SSH and SFTP connections?'),
    detail: normalizedAuthQuestion(entry.prompt), buttons: [localized('Cancel'), localized('Move to Global')], defaultId: 0, cancelId: 0,
  });
  if (result.response !== 1) return false;
  await updateState(next => {
    const current = next.authReplies?.[id];
    if (!(current?.answer || current?.ciphertext)) throw Error('The saved answer changed. Try again.');
    const prompt = normalizedAuthQuestion(current.prompt);
    const entries = next.globalAuthRules ??= [];
    if (entries.some(rule => rule.match !== 'regex' && rule.prompt === prompt)) throw Error('That question already has a global rule.');
    entries.push({ id: randomUUID(), prompt, match: 'exact', answer });
    delete next.authReplies[id];
  });
  return true;
});

// OTP commands: named shell commands that print the current one-time code. Entries live in state.otpCommands. A bookmark
// picks one with its otp field ('' = the global entry, an entry id, or 'off'). Commands run in an interactive login shell.
// Neither the output nor the code is logged, put in an event, or shown in a status line; only the reply goes to the
// connection. The per-entry answer state (mode and recent codes) is kept in memory only; see auth-command.cjs answerOtp.
const otpStates = new Map();
function otpStateFor(entryId) {
  if (!otpStates.has(entryId)) otpStates.set(entryId, authCommand.createOtpState());
  return otpStates.get(entryId);
}
function localizedFailure(run) {
  try { return run(); }
  catch (error) { throw Error(localizedErrorMessage(error.message)); }
}
function otpFailure(result, entry) {
  if (result.reason === 'failed' && entry?.kind === 'totp') return Error(localized('Cannot open the local TOTP key.'));
  if (result.reason === 'failed' && entry && !entry.command) return Error(localized('No OTP command for this device. Edit the entry or switch to built-in TOTP.'));
  return Error(localized(result.reason === 'unchanged' ? 'The authenticator code did not change in time.' : 'Authenticator command failed.'));
}
const { otpLabel, importOtp } = require('../auth/otp-import.cjs');
const otpSnapshot = () => ({
  entries: (state.otpCommands || []).filter(entry => typeof entry === 'object' && entry)
    .map(({ id, name, kind, command, otherCommand, prompt, match }) => ({ id, name, kind, command, otherCommand, prompt, match,
      macLabel: otpLabel(windows ? otherCommand : command),
      convertible: Boolean(literalTotp(command) || literalTotp(otherCommand)) })),
  globalOtpId: state.globalOtpId || '',
});
handle('otp-list', () => otpSnapshot());
handle('save-otp-command', async input => {
  const requested = typeof input?.id === 'string' && /^[\w-]{1,64}$/.test(input.id) ? input.id : randomUUID();
  let imported, prior, active;
  if (input?.keychainImport) {
    const panel = preferencesWindow;
    if (windows || !updater?.importOtpItem || !panel || requestContext.getStore()?.window !== panel ||
        !panel.isVisible() || input.kind !== 'totp' || !input.convert || input.seed) throw Error(localized('Import this entry on the original Mac.'));
    prior = state.otpCommands?.find(item => item.id === requested);
    const sync = state.cloudSync;
    if (sync?.selected?.includes('otp') && !sync.selected.includes('totp'))
      throw Error(localized('Enable Built-in TOTP keys on both devices before importing a synced command.'));
    const changed = () => JSON.stringify(state.otpCommands?.find(e => e.id === requested)) !== JSON.stringify(prior)
      || state.cloudSync?.vault !== sync?.vault || JSON.stringify(state.cloudSync?.selected) !== JSON.stringify(sync?.selected);
    active = () => preferencesWindow === panel && !panel.isDestroyed() && panel.isVisible() && !changed();
    try {
      imported = await importOtp(prior, input.keychainImport, {
        confirm: async ({ label, service, account }) => {
          const result = await dialog.showMessageBox(panel, {
            type: 'question', buttons: [localized('Cancel'), localized('Import TOTP')], defaultId: 0, cancelId: 0,
            message: localized('Import this Keychain item as built-in TOTP?'),
            detail: ['otp code ' + label, localized('Keychain service') + ' · ' + service,
              localized('Keychain account') + ' · ' + account,
              localized(sync?.selected?.includes('totp') ? 'This key will sync to connected devices.' : 'This key will stay on this Mac.'),
              localized('Saving replaces both commands. The original Keychain item stays intact.')].join('\n'),
          });
          return result.response === 1 && active();
        },
        read: (service, account) => updater.importOtpItem(service, account),
        seal: async uri => {
          const sealed = (await safeStorage.encryptStringAsync(uri)).toString('base64');
          if (await nativeOtp.readAsync({ sealed }) !== uri) throw Error();
          return sealed;
        },
      });
    } catch (error) { throw Error(localized(error.message)); }
    if (!active()) throw Error(localized('Import cancelled.'));
  }
  let saved;
  await updateState(next => {
    const entries = next.otpCommands ??= [];
    const existing = entries.find(item => item.id === requested);
    if (imported && !active()) throw Error(localized('Import cancelled.'));
    const builtin = input?.kind === 'totp';
    if (input.convert && (!existing || existing.kind === 'totp')) throw Error(localized('OTP command no longer exists.'));
    if (existing?.kind === 'totp' && !builtin) throw Error('Cannot change OTP type.');
    const entry = localizedFailure(() => authCommand.validEntry(input, { entries, id: requested, builtin }));
    if (builtin) {
      entry.kind = 'totp';
      entry.sealed = imported || localizedFailure(() => {
        if (existing && existing.kind !== 'totp') return nativeOtp.protect(conversion(existing, input));
        return !input.seed && existing ? existing.sealed : nativeOtp.protect(input.seed);
      });
    } else if (typeof input.otherCommand === 'string') entry.otherCommand = input.otherCommand.trim() ? authCommand.validCommand(input.otherCommand) : '';
    if (existing && !builtin) Object.assign(existing, entry);
    else if (existing) entries[entries.indexOf(existing)] = { id: requested, ...entry };
    else entries.push({ id: requested, ...entry });
    if (input?.useForAll === true) next.globalOtpId = requested;
    else if (next.globalOtpId === requested) next.globalOtpId = '';
    saved = requested;
  });
  if (input.kind === 'totp') otpStates.delete(saved);
  return saved;
});
handle('remove-otp-command', id => updateState(next => {
  next.otpCommands = (next.otpCommands || []).filter(entry => entry.id !== id);
  if (next.globalOtpId === id) next.globalOtpId = '';
  otpStates.delete(id);
}));
handle('set-global-otp', id => updateState(next => {
  if (id && !(next.otpCommands || []).some(entry => entry.id === id)) throw Error(localized('OTP command no longer exists.'));
  next.globalOtpId = id || '';
}));
handle('test-otp-command', async command => {
  if (command?.kind === 'totp') {
    const original = state.otpCommands?.find(item => item.id === command.id);
    if (original && original.kind !== 'totp') {
      const uri = localizedFailure(() => conversion(original, command));
      return { code: nativeOtp.code({ sealed: nativeOtp.protect(uri) }) };
    }
    const entry = command.seed ? { sealed: localizedFailure(() => nativeOtp.protect(command.seed)) }
      : state.otpCommands?.find(item => item.id === command.id && item.kind === 'totp');
    if (!entry) throw Error(localized('Invalid TOTP key or URI.'));
    return { code: await nativeOtp.codeAsync(entry) };
  }
  if (!command) throw otpFailure({ reason: 'failed' }, {});
  const result = await authCommand.fetchCode({ run: authCommand.runLoginShell, command: localizedFailure(() => authCommand.validCommand(command)) });
  if (!result.ok) throw otpFailure(result);
  return { code: result.code };
});
// Answers the open question with a chosen entry (or a new one), and sets this bookmark's otp to it.
handle('use-otp-for-prompt', async (id, promptId, choice) => {
  const record = sessions.get(id);
  const details = record?.prompts.get(promptId);
  if (!record?.prompts.has(promptId) || !details) throw Error(localized('This question can no longer use an OTP command.'));
  const question = normalizedAuthQuestion(details.prompt);
  const created = typeof choice?.entryId === 'string' ? undefined
    : localizedFailure(() => authCommand.validEntry(choice?.create, { entries: state.otpCommands || [] }));
  const entry = created ? { id: randomUUID(), ...created } : (state.otpCommands || []).find(item => item.id === choice?.entryId);
  if (!entry) throw Error(localized('OTP command no longer exists.'));
  if (!entry.command && entry.kind !== 'totp') throw otpFailure({ reason: 'failed' }, entry);
  const result = await authCommand.answerOtp(otpStateFor(entry.id), {
    run: otpRunner(entry), command: entry.command,
    cancelled: () => sessions.get(id) !== record || !record.prompts.has(promptId),
    deliver: async (code, reused) => {
      await updateState(next => {
        if (created) (next.otpCommands ??= []).push(entry);
        else if (!(next.otpCommands || []).some(item => item.id === entry.id)) throw Error(localized('OTP command no longer exists.'));
        const bookmark = record.bookmarkId && next.profiles?.find(item => item.id === record.bookmarkId);
        if (bookmark) bookmark.otp = entry.id;
      });
      if (sessions.get(id) !== record || !record.prompts.has(promptId) || !record.connection?.answer(promptId, code)) return false;
      record.otpAnswers.set(question, { entryId: entry.id, reused });
      record.autoAnswered.add(question);
      record.prompts.delete(promptId);
      tell(id, 'auto-answer', { question, source: 'OTP command' });
      return true;
    },
  });
  if (result.reason === 'failed' || result.reason === 'unchanged') throw otpFailure(result, entry);
  if (!result.ok) throw Error(localized('This question is no longer waiting for an answer.'));
});

// The regex helper in Preferences: the live result for a pattern and a sample, and a pattern built from a sample.
handle('check-auth-question', ({ match, pattern, sample } = {}) => {
  if (typeof pattern !== 'string' || typeof sample !== 'string' || pattern.length > 1000 || sample.length > 1000) {
    throw Error('Enter a question and a pattern.');
  }
  return checkAuthPattern({ match, pattern, sample });
});
handle('build-auth-pattern', sample => {
  if (typeof sample !== 'string' || sample.length > 1000) throw Error('Enter a question.');
  return patternFromSample(sample);
});

handle('global-auth-rules', () => (state.globalAuthRules || []).map(({ id, prompt, match }) => ({
  id, prompt, match: match === 'regex' ? 'regex' : 'exact',
})));
handle('save-global-auth-rule', async (question, value, id, match = 'exact') => {
  const prompt = typeof question === 'string' ? question.trim() : '';
  if (!prompt || prompt.length > 1000 || /[\r\n\0]/.test(prompt) || !['exact', 'regex'].includes(match) ||
      (!(id && value === '') && !validAuthAnswer(value))) throw Error('Enter a question and a single-line answer.');
  if (match === 'regex') {
    try { globalPattern(prompt); }
    catch { throw Error('Invalid or unsupported regular expression.'); }
  }
  await updateState(next => {
    const entries = next.globalAuthRules ??= [];
    const existing = entries.find(entry => entry.id === id);
    if (id && !existing) throw Error('Global rule no longer exists.');
    if (entries.some(entry => entry.id !== id && entry.prompt === prompt && (entry.match || 'exact') === match)) {
      throw Error('That question already has a global rule.');
    }
    if (existing) {
      Object.assign(existing, { prompt, match });
      if (value) { existing.answer = value; delete existing.ciphertext; }
    } else entries.push({ id: randomUUID(), prompt, match, answer: value });
  });
});
handle('remove-global-auth-rule', id => updateState(next => {
  next.globalAuthRules = (next.globalAuthRules || []).filter(entry => entry.id !== id);
}));

handle('connect', async (id, input, mode, dimensions, rules = [], enteredPassword = '', rememberPassword = false) => {
  const config = mode === 'local' ? null : profile(input);
  if (sessions.has(id) || !['ssh', 'sftp', 'local'].includes(mode)) throw Error('Invalid session request.');
  if (typeof enteredPassword !== 'string' || Buffer.byteLength(enteredPassword) > 1023 || /[\r\n\0]/.test(enteredPassword)) {
    throw Error('Enter a single-line password up to 1023 bytes.');
  }
  const record = { owner: requestWindow(), input: config, bookmarkId: typeof input?.id === 'string' ? input.id : '', mode, generation: randomUUID(), triggerScope: mode !== 'sftp' ? snippetScope({ mode, input }) : undefined,
    ...(mode !== 'sftp' && { pendingTriggerChunks: [], pendingTriggerLength: 0, firedOnceTriggerIds: new Set() }),
    prompts: new Map(), remembered: new Map(), autoAnswered: new Set(), hostKeyDialogs: new Map(),
    otpAnswers: new Map(), otpRetried: new Set(), otpRestarted: false };
  sessions.set(id, record);
  syncUpdateBusy();
  try {
    let password = enteredPassword;
    if (config) {
      if (windows) Object.defineProperty(config, 'windowsResolved', { value: await openssh.effectiveOutput(config) });
      record.authEndpoint = windows ? Promise.resolve(openssh.authEndpoint(config.windowsResolved)) : openssh.effective(config).catch(() => '');
      const endpoint = await record.authEndpoint;
      if (sessions.get(id) !== record) return;
      const scope = authScope(config, endpoint || config.host);
      if (endpoint) record.transferIdentity = scope;
      record.passwordScope = scope;
      if (!password && (state.sshPasswords?.[scope]?.answer || state.sshPasswords?.[scope]?.ciphertext)) {
        try {
          const saved = state.sshPasswords[scope];
          password = await readAnswer(saved);
          if (saved.ciphertext) migrateAuthAnswer(saved.ciphertext, password, (next, plain) => {
            if (next.sshPasswords?.[scope]?.ciphertext === saved.ciphertext) {
              next.sshPasswords[scope] = { answer: plain };
            }
          });
        }
        catch { tell(id, 'error', 'Could not read the saved SSH password.'); }
      }
      if (enteredPassword && rememberPassword) {
        await updateState(next => {
          next.sshPasswords ??= {};
          next.sshPasswords[scope] = { answer: enteredPassword };
        });
      }
      if (endpoint && state.useStoredAuthOnConnect !== false && Object.values(state.authReplies || {}).some(autoSavedReply)) {
        record.strictAuthScope = Object.values(state.authReplies || {}).some(entry => autoSavedReply(entry) && entry.scope === scope)
          ? scope : undefined;
      }
    }
    record.globalAuth = Boolean(config && state.useStoredAuthOnConnect !== false && state.globalAuthRules?.length);
    const notify = (event, value) => {
      if (sessions.get(id) !== record) return;
      handleTriggerEvent(record, id, event, value, mode, scanSessionOutput);
      if (event === 'prompt') {
        record.prompts.set(value.id, null);
        if (value.hostKey) {
          showHostKeyPrompt(id, record, config, value).catch(() => {
            record.connection?.answer(value.id, 'no');
            record.prompts.delete(value.id);
            tell(id, 'error', 'Could not show the host key confirmation.');
          });
        } else showAuthPrompt(id, record, config, value);
        return;
      }
      if (event === 'prompt-clear') {
        record.prompts.delete(value);
        record.hostKeyDialogs.get(value)?.abort();
      }
      if (event === 'auto-answer' && value) record.autoAnswered.add(value.question);
      if (event === 'password-used') { record.passwordUsed = true; return; }
      if (event === 'ready') {
        for (const previous of record.otpAnswers.values()) authCommand.learnAllowed(otpStateFor(previous.entryId), previous.reused);
      }
      if (event === 'ready' && config && !record.historyRecorded) {
        record.historyRecorded = true;
        const history = { id: randomUUID(), mode, input: config, connectedAt: Date.now() };
        updateState(next => {
          next.connectionHistory = latestConnections([history, ...(next.connectionHistory || [])]);
        }).then(() => tell(id, 'history-changed'))
          .catch(() => tell(id, 'history-error', 'Could not save connection history.'));
      }
      if (event === 'ready' && record.remembered.size) {
        const answers = [...record.remembered];
        record.remembered.clear();
        updateState(next => {
          next.authReplies ??= {};
          for (const [key, { answer, metadata }] of answers) next.authReplies[key] = { ...metadata, answer };
        }).catch(() => tell(id, 'auth-storage-error', 'Could not save the authentication answer.'));
      }
      if (event === 'closed') {
        authCommand.refusedBeforeReady(record, otpStateFor);
        clearPendingTriggerOutput(record);
        clearPendingLineTimers(record);
        for (const dialog of record.hostKeyDialogs.values()) dialog.abort();
        sessions.delete(id);
        syncUpdateBusy();
      }
      tell(id, event, value, record.owner);
    };
    record.connection = mode === 'local' ? openssh.startLocal(dimensions, notify)
      : await openssh.start(config, mode, dimensions, notify, rules, record.strictAuthScope || record.globalAuth ? 'ask' : '',
        state.useOpenSSHKeychain === true, password, () => notify('password-used'));
    if (sessions.get(id) !== record) record.connection.close();
  } catch (error) {
    clearPendingLineTimers(record);
    sessions.delete(id);
    syncUpdateBusy();
    throw error;
  }
});
handle('read-clipboard', () => clipboard.readText());
handle('write-clipboard', value => {
  if (typeof value === 'string' && value.length <= 2_000_000) clipboard.writeText(value);
});
handle('open-link', value => {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol)) throw Error('Unsupported link.');
  return shell.openExternal(url.href);
});
function openSponsors() {
  return shell.openExternal('https://github.com/sponsors/PROMLEE');
}
handle('open-sponsors', openSponsors);
handle('open-project-license', () => shell.openPath(path.join(app.getAppPath(), 'LICENSE')));
handle('open-license-notices', () => shell.openPath(path.join(app.getAppPath(), 'THIRD-PARTY-NOTICES.md')));
handle('disconnect', id => {
  const view = agentViews.get(id);
  if (view) {
    // Closing the tab ends the agent session too, so no hidden session stays behind.
    agentViews.delete(id);
    view.shell?.close();
    agent?.closeFromUser(view.session);
    return;
  }
  const record = sessions.get(id);
  clearPendingLineTimers(record);
  sessions.delete(id);
  for (const dialog of record?.hostKeyDialogs.values() || []) dialog.abort();
  record?.connection?.close();
  syncUpdateBusy();
});
// A changed host key accepted under "Don't ask again": the change is recorded in state with the old fingerprint and the
// time, and reported in the tab (warning style) and as a macOS notification, with old -> new fingerprint.
async function warnChangedHostKey(id, scope, { previous = '', save }) {
  const host = scope.replace(/^host:/, '');
  await updateState(next => hostKeyTrust.recordHostKeyChange(next, scope, previous, save)).catch(() => {});
  tell(id, 'host-key-changed', { host, previous, current: save });
  try {
    const { Notification } = require('electron');
    if (Notification.isSupported()) {
      new Notification({
        title: localized('Host key changed'),
        body: [host, localized('Accepted because Don’t ask again is on.'),
          localized('Previous fingerprint') + ' ' + (previous || '-'), localized('New fingerprint') + ' ' + save].join('\n'),
      }).show();
    }
  } catch { /* the tab warning is still shown when notifications are unavailable */ }
}
async function showHostKeyPrompt(id, record, config, value) {
  const { fingerprint, accept, host } = openssh.parseHostKeyPrompt(value.prompt) || {};
  const scope = fingerprint && host ? 'host:' + host : '';
  let legacyScope;
  if (scope && value.targetProcess && !state.trustedHostKeys?.[scope]) {
    record.authEndpoint ??= openssh.effective(config).catch(() => '');
    const endpoint = await record.authEndpoint;
    if (endpoint) legacyScope = authScope(config, endpoint);
  }
  const remember = (alwaysAccept = false) => updateState(next => hostKeyTrust.rememberHostKey(next, scope, fingerprint, alwaysAccept))
    .catch(() => tell(id, 'auth-storage-error', 'Could not remember the verified host key.'));
  const pending = () => sessions.get(id) === record && record.prompts.has(value.id);
  function reply(answer) {
    if (!pending() || !record.connection?.answer(value.id, answer)) return false;
    record.prompts.delete(value.id);
    return true;
  }
  if (!pending()) return;
  const decision = hostKeyTrust.savedHostKeyDecision({ trustedHostKeys: state.trustedHostKeys, hostKeyAutoAccept: state.hostKeyAutoAccept,
    scope, legacyScope, fingerprint });
  if (decision) {
    if (decision.save) await remember();
    // A changed key accepted because the user chose not to be asked again is reported loudly, not as a normal status.
    if (reply(accept)) {
      if (decision.kind === 'changed') await warnChangedHostKey(id, scope, decision);
      else tell(id, 'auth-info', 'Verified saved host key');
    }
    return;
  }
  const controller = new AbortController();
  record.hostKeyDialogs.set(value.id, controller);
  try {
    const parent = record.owner && !record.owner.isDestroyed() ? record.owner : primaryWindow();
    const result = await dialog.showMessageBox(parent, {
      type: 'warning', message: localized('Verify SSH host key'),
      detail: value.prompt.slice(0, 4000),
      buttons: [localized('Cancel'), localized('Trust and Connect')], defaultId: 0, cancelId: 0,
      ...(scope && { checkboxLabel: localized('Don’t ask again for this server, even if its key changes'), checkboxChecked: false }),
      signal: controller.signal,
    });
    if (result.response !== 1) {
      reply('no');
      return;
    }
    if (pending() && result.checkboxChecked && scope) await remember(true);
    reply(accept);
  } finally {
    record.hostKeyDialogs.delete(value.id);
  }
}

// Answers a question with the OTP command chosen for this bookmark. Returns true when it answered.
// Prompts for one entry run in order (auth-command.cjs answerOtp). A command that failed, or gave no fresh code in
// time, leaves the question to the user, with the reason in the tab.
async function answerWithOtp(id, record, value, config) {
  const entry = authCommand.selectOtpEntry({ entries: state.otpCommands || [], globalId: state.globalOtpId, value: config.otp });
  if (!entry || !authCommand.otpMatches(entry, value.prompt, matchesGlobalPattern)) return false;
  if (!entry.command && entry.kind !== 'totp') {
    tell(id, 'auth-storage-error', otpFailure({ reason: 'failed' }, entry).message);
    return false;
  }
  const result = await authCommand.answerQuestion({
    state: otpStateFor(entry.id), record, question: normalizedAuthQuestion(value.prompt), promptId: value.id, entryId: entry.id,
    connection: record.connection ?? { answer: () => false }, run: otpRunner(entry), command: entry.command,
    isCurrent: () => sessions.get(id) === record,
    onQueued: ahead => tell(id, 'auth-info', localized('Waiting for a new authenticator code… (%s ahead)').replace('%s', String(ahead))),
    onWait: () => tell(id, 'auth-info', localized('Waiting for a new authenticator code…')),
    onAnswered: () => tell(id, 'auto-answer', { question: normalizedAuthQuestion(value.prompt), source: 'OTP command' }),
  });
  if (['repeated', 'cancelled', 'not-answered'].includes(result.reason)) return false;
  if (!result.ok) {
    tell(id, 'auth-storage-error', otpFailure(result, entry).message);
    return false;
  }
  return true;
}

// The agent's OTP path (agent-transport.cjs `otp`). It picks the entry the same way as answerWithOtp and uses the same
// per-entry state, so app tabs and agent sessions share codes, the reuse learning and the 'rejected' ordering. The
// transport only passes the audit event on; a code or an entry's text never goes to the agent or to any event.
const agentOtp = authCommand.agentOtpAdapter({ runner: otpRunner, entries: () => state.otpCommands || [], globalId: () => state.globalOtpId,
  stateFor: otpStateFor, matches: matchesGlobalPattern });

async function showAuthPrompt(id, record, config, value) {
  let details;
  let savedAnswer;
  let entry;
  let globalRule;
  let globalAnswer;
  const question = normalizedAuthQuestion(value.prompt);
  // A refused reused OTP code can restart the PAM sequence: the answered set is cleared once, then answered again in order.
  authCommand.restartAfterRefusal(record, question, otpStateFor);
  if (config && value.canRemember && value.prompt) {
    try {
      record.authEndpoint ??= openssh.effective(config);
      const endpoint = await record.authEndpoint;
      if (endpoint) {
        const key = replyKey(config, endpoint, value.prompt);
        const scope = authScope(config, endpoint);
        const address = /^hostname (.+)$/m.exec(endpoint)?.[1];
        const user = /^user (.+)$/m.exec(endpoint)?.[1];
        const port = /^port (.+)$/m.exec(endpoint)?.[1];
        const host = [config.host, [user, address, port].filter(Boolean).join(' · ')].filter(Boolean).join(' — ');
        details = { key, scope, host, prompt: value.prompt };
        entry = state.authReplies?.[key];
        const encrypted = typeof entry === 'string' ? entry : entry?.ciphertext;
        if ((encrypted || entry?.answer) && state.useStoredAuthOnConnect !== false) {
          savedAnswer = await readAnswer(entry);
          if (encrypted && validAuthAnswer(savedAnswer)) migrateAuthAnswer(encrypted, savedAnswer, (next, plain) => {
            const current = next.authReplies?.[key];
            if (typeof current === 'string' && current === encrypted) next.authReplies[key] = { ...detailsWithoutKey(details), answer: plain };
            else if (current?.ciphertext === encrypted) { current.answer = plain; delete current.ciphertext; }
          });
        }
      }
    } catch { /* Authentication remains available if the system Keychain is unavailable. */ }
  }
  if (sessions.get(id) !== record || !record.prompts.has(value.id)) return;
  const savedCiphertext = typeof entry === 'string' ? entry : entry?.ciphertext;
  const migrateSaved = () => {
    if (!details || !savedCiphertext || !validAuthAnswer(savedAnswer)) return;
    migrateAuthAnswer(savedCiphertext, savedAnswer, (next, answer) => {
      const current = next.authReplies?.[details.key];
      if (typeof current === 'string' && current === savedCiphertext) next.authReplies[details.key] = { ...detailsWithoutKey(details), answer };
      else if (current?.ciphertext === savedCiphertext) { current.answer = answer; delete current.ciphertext; }
    });
  };
  const current = details && state.authReplies?.[details.key];
  if (state.useStoredAuthOnConnect !== false && validAuthAnswer(savedAnswer) && autoSavedReply(current) &&
      current.scope === record.strictAuthScope && !record.autoAnswered.has(question) &&
      record.connection?.answer(value.id, savedAnswer)) {
    record.autoAnswered.add(question);
    record.prompts.delete(value.id);
    tell(id, 'auto-answer', { question, source: 'Saved answer' });
    migrateSaved();
    return;
  }
  if (config && value.canRemember && state.useStoredAuthOnConnect !== false) {
    if (await answerWithOtp(id, record, value, config)) return;
    if (sessions.get(id) !== record || !record.prompts.has(value.id)) return;
  }
  if (record.globalAuth && state.useStoredAuthOnConnect !== false && value.canRemember && value.prompt) {
    globalRule = findGlobalRule(state.globalAuthRules || [], value.prompt, matchesGlobalPattern);
    if (globalRule && !record.autoAnswered.has(question) && !record.autoAnswered.has(globalRule.id)) {
      try { globalAnswer = await readAnswer(globalRule); } catch {}
    }
  }
  if (sessions.get(id) !== record || !record.prompts.has(value.id)) return;
  if (globalRule && validAuthAnswer(globalAnswer) && state.globalAuthRules?.some(rule =>
    rule.id === globalRule.id && rule.prompt === globalRule.prompt && rule.match === globalRule.match &&
    (rule.answer === globalRule.answer && rule.ciphertext === globalRule.ciphertext)) &&
    !record.autoAnswered.has(question) && !record.autoAnswered.has(globalRule.id) && record.connection?.answer(value.id, globalAnswer)) {
    record.autoAnswered.add(question);
    record.autoAnswered.add(globalRule.id);
    record.prompts.delete(value.id);
    tell(id, 'auto-answer', { question, source: globalRule.match === 'regex' ? 'Global regex' : 'Global rule' });
    migrateAuthAnswer(globalRule.ciphertext, globalAnswer, (next, answer) => {
      const rule = next.globalAuthRules?.find(item => item.id === globalRule.id);
      if (rule?.ciphertext === globalRule.ciphertext) { rule.answer = answer; delete rule.ciphertext; }
    });
    return;
  }
  migrateSaved();
  record.prompts.set(value.id, details && { ...details, savedAnswer, savedEntry: entry });
  tell(id, 'prompt', {
    id: value.id, prompt: value.prompt, hint: value.hint,
    canRemember: Boolean(details), savedAnswer,
    rememberChecked: details ? state.authSaveChoices?.[details.key] ?? (savedAnswer !== undefined) : false,
    repeated: record.autoAnswered.has(question),
  });
}

handle('auth-answer', async (id, prompt, value, remember) => {
  const record = sessions.get(id);
  if (!record?.prompts.has(prompt)) return;
  const details = record.prompts.get(prompt);
  if (!record.connection?.answer(prompt, value)) return;
  record.prompts.delete(prompt);
  if (!details) return;
  const { key, savedAnswer, savedEntry, ...metadata } = details;
  if (typeof remember === 'boolean') {
    updateState(next => {
      (next.authSaveChoices ??= {})[key] = remember;
      if (!remember && next.authReplies?.[key]) delete next.authReplies[key];
    }).catch(() => tell(id, 'auth-storage-error', 'Could not save the authentication preference.'));
  }
  if (remember === true && validAuthAnswer(value)) {
    const latest = state.authReplies?.[key];
    const previousSaved = typeof savedEntry === 'string' ? savedEntry : savedEntry?.answer ?? savedEntry?.ciphertext;
    const latestSaved = typeof latest === 'string' ? latest : latest?.answer ?? latest?.ciphertext;
    if (value === savedAnswer && previousSaved && latestSaved) return;
    record.remembered.set(key, { answer: value, metadata });
  } else if (remember === false) {
    record.remembered.delete(key);
  }
});
handle('input', (id, data) => {
  const record = sessions.get(id);
  if (record) return record.connection?.input(data);
  const view = agentViews.get(id);
  if (typeof data === 'string' && view?.shell) {
    view.shell.input(data);
    agent?.touchFromUser(view.session);
  }
});
handle('resize', (id, cols, rows) => {
  const record = sessions.get(id);
  if (record) return record.connection?.resize(cols, rows);
  const view = agentViews.get(id);
  if (!view || !Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1 || cols > 1000 || rows > 1000) return;
  if (view.shell) view.shell.resize(cols, rows);
  else openAgentShell(id, view, cols, rows);
});
handle('context-menu', entries => new Promise(resolve => {
  let template;
  try {
    template = menuTemplate(entries, {
      // Only catalog ids are shown, so the renderer cannot put an arbitrary accelerator in the menu.
      accelerator: id => shortcutById.has(id) ? effectiveShortcut(id) : undefined,
      onClick: id => resolve(id),
    });
  } catch {
    // A malformed menu from the renderer is not shown.
    resolve(null);
    return;
  }
  Menu.buildFromTemplate(template).popup({ window: dialogParent(), callback: () => setImmediate(() => resolve(null)) });
}));

// A request on a stuck connection never gets an answer. The limit keeps the pane's busy flag from staying set,
// which would leave its toolbar buttons unresponsive until the session is reconnected.
const sftpRequestTimeout = 60_000;
// An AbortSignal passed as the last argument lets the caller stop waiting; the server request itself is not cancelled.
function sftpCall(channel, method, ...args) {
  const signal = args.at(-1) instanceof AbortSignal ? args.pop() : undefined;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(Error('Transfer cancelled.')); return; }
    const abort = () => { clearTimeout(timer); reject(Error('Transfer cancelled.')); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); reject(Object.assign(Error('The server did not answer in time. Reconnect and try again.'), { code: 'ETIMEDOUT' })); }, sftpRequestTimeout);
    signal?.addEventListener('abort', abort, { once: true });
    try {
      channel[method](...args, (error, value) => {
        clearTimeout(timer); signal?.removeEventListener('abort', abort);
        if (error) reject(error);
        else resolve(value);
      });
    } catch (error) {
      clearTimeout(timer); signal?.removeEventListener('abort', abort);
      reject(error);
    }
  });
}
function validName(name) {
  if (windows) return require('../platform/windows-path.cjs').validLeaf(name);
  return typeof name === 'string' && name.length > 0 && !/[\/\x00]/.test(name) && !['.', '..'].includes(name);
}
function verifySource(attrs, expected, remote, name) {
  if (expected && (!attrs.isFile() || attrs.size !== expected.size || (remote ? attrs.mtime * 1000 : attrs.mtimeMs) !== expected.modifiedAt)) throw Error(`Source changed since comparison: ${name}. Compare again.`);
}
// Shown on the job when a folder transfer left out links or special files.
const skippedNote = count => (count ? localized('{count} symbolic links or special files skipped').replace('{count}', String(count)) : undefined);
// Total size of the regular files under a folder, so a folder job can show one progress bar from the start.
async function localTreeBytes(directory) {
  let total = 0;
  for (const name of await fs.readdir(directory)) {
    const attributes = await fs.lstat(path.join(directory, name));
    if (attributes.isDirectory()) total += await localTreeBytes(path.join(directory, name));
    else if (attributes.isFile()) total += attributes.size;
  }
  return total;
}
async function remoteTreeBytes(channel, directory) {
  let total = 0;
  for (const entry of await sftpCall(channel, 'readdir', directory)) {
    if (!validName(entry.filename)) continue;
    if (entry.attrs.isDirectory()) total += await remoteTreeBytes(channel, path.posix.join(directory, entry.filename));
    else if (entry.attrs.isFile()) total += entry.attrs.size;
  }
  return total;
}
// Job-level progress for a folder: bytes of finished files plus the current file, against the folder total.
const folderProgress = (tracker, progress) => ({ bytes: tracker.done + progress.bytes, total: tracker.total, path: progress.path });
async function upload(channel, local, remote, depth = 0, signal, progress = () => {}, expectedDestination, conflictPolicy, expectedSource, decision, tracker) {
  await signal?.pausePoint?.();
  if (depth > 50) throw Error('Folder nesting is too deep.');
  if (signal?.aborted) throw Error('Transfer cancelled.');
  const attributes = await fs.lstat(local);
  verifySource(attributes, expectedSource, false, local);
  if (attributes.isDirectory()) {
    const existing = await sftpCall(channel, 'lstat', remote, signal).catch(error => error.code === 2 ? null : Promise.reject(error));
    if (existing && !existing.isDirectory()) throw Error('Destination is not a folder. ' + remote);
    if (!existing) await sftpCall(channel, 'mkdir', remote, signal);
    const folder = tracker ?? (depth === 0 ? { total: await localTreeBytes(local), done: 0 } : undefined);
    let skippedCount = 0;
    for (const name of (await fs.readdir(local)).sort((a, b) => a.localeCompare(b))) {
      // Links and special files inside a folder are skipped and counted, so the rest of the folder still transfers.
      const childLocal = path.join(local, name);
      const childAttributes = await fs.lstat(childLocal);
      if (!childAttributes.isFile() && !childAttributes.isDirectory()) { skippedCount += 1; continue; }
      const result = await upload(channel, childLocal, path.posix.join(remote, name), depth + 1, signal, progress, undefined, conflictPolicy, undefined, decision, folder);
      if (childAttributes.isFile() && folder) folder.done += childAttributes.size;
      skippedCount += result?.skippedCount || (result?.status === 'skipped' ? 1 : 0);
    }
    return { status: 'completed', skippedCount, note: skippedNote(skippedCount) };
  }
  if (!attributes.isFile()) throw Error('Only regular files and folders can be uploaded. ' + local);
  const comparedRemote = remote;
  let keepBoth = false;
  const existing = await sftpCall(channel, 'lstat', remote, signal).catch(error => {
    if (error.code !== 2) throw error;
    return null;
  });
  if (expectedDestination?.absent && existing) throw Error(`Destination appeared since comparison: ${remote}`);
  if (expectedDestination && !expectedDestination.absent && (!existing || existing.size !== expectedDestination.size || existing.mtime * 1000 !== expectedDestination.modifiedAt)) throw Error(`Destination changed since comparison: ${remote}`);
  if (existing && !existing.isFile()) throw Error('Destination is not a regular file. ' + remote);
  if (existing) {
    expectedDestination ??= { size: existing.size, modifiedAt: existing.mtime * 1000 };
    const choice = await conflictChoice('Replace the remote file?', remote, conflictPolicy, signal, { ...decision, name: path.posix.basename(remote), direction: 'upload',
      source: { size: attributes.size, modifiedAt: attributes.mtimeMs }, destination: { size: existing.size, modifiedAt: existing.mtime * 1000 } });
    if (choice === 'skip') return { status: 'skipped' };
    if (choice === 'keep-both') {
      keepBoth = true;
      const extension = path.posix.extname(remote), stem = remote.slice(0, remote.length - extension.length);
      for (let index = 1; index <= 1000; index++) {
        const candidate = `${stem} (${index})${extension}`;
        const found = await sftpCall(channel, 'lstat', candidate).catch(error => error.code === 2 ? null : Promise.reject(error));
        if (!found) { remote = candidate; break; }
        if (index === 1000) throw Error('Could not create a unique remote filename.');
      }
    }
  }
  const target = path.posix.join(path.posix.dirname(remote), '.promeftp-' + randomUUID());
  const handle = await sftpCall(channel, 'open', target, 'wx');
  try {
    await uploadParallel(channel, handle, local, { size: attributes.size, signal, progress: tracker ? event => progress(folderProgress(tracker, event)) : progress });
    if (signal?.aborted) throw Error('Transfer cancelled.');
    if (expectedSource) verifySource(await fs.lstat(local), expectedSource, false, local);
    if (expectedDestination) {
      const current = await sftpCall(channel, 'lstat', comparedRemote).catch(error => error.code === 2 ? null : Promise.reject(error));
      if (expectedDestination.absent ? Boolean(current) : (!current || current.size !== expectedDestination.size || current.mtime * 1000 !== expectedDestination.modifiedAt)) throw Error(`Destination changed during transfer: ${comparedRemote}`);
    }
    if (keepBoth && await sftpCall(channel, 'lstat', remote).then(() => true, error => error.code === 2 ? false : Promise.reject(error))) throw Error(`Keep Both destination was created during transfer: ${remote}`);
    if (keepBoth) {
      if (typeof channel.ext_openssh_hardlink !== 'function') throw Error('This SFTP server does not support safe Keep Both commits.');
      await sftpCall(channel, 'ext_openssh_hardlink', target, remote);
      await sftpCall(channel, 'unlink', target);
    } else if (existing) {
      try { await sftpCall(channel, 'ext_openssh_rename', target, remote); }
      catch (error) {
        if (error.code !== 8 && error.message !== 'Server does not support this extended request') throw error;
        try { await sftpCall(channel, 'rename', target, remote); }
        catch { throw Error('The server refused to replace the file. ' + remote); }
      }
    } else await sftpCall(channel, 'rename', target, remote);
    if (signal) signal.committed = true;
  } catch (error) {
    await sftpCall(channel, 'unlink', target).catch(() => {});
    throw error;
  }
  return { status: 'completed' };
}
// Finds the answer for one file in the order of the design: the job's own policy, the batch answer, the saved setting.
// Only a request from a queued job (saved: true) reads the saved setting; a direct edit upload always asks.
async function conflictChoice(message, detail, policy, signal, { group, saved = false, total, index, source, destination, direction, name, owner: preferred } = {}) {
  if (signal?.aborted) throw Error('Transfer cancelled.');
  const choice = conflicts.pickChoice({ jobPolicy: policy, groupChoice: decisionStore.get(group),
    savedPolicy: saved ? state.transferConflictPolicy : undefined });
  if (choice) return conflicts.resolveChoice(choice, source, destination);
  const owner = mainWindows.has(preferred) ? preferred : requestWindow();
  if (!owner) return 'skip';
  const id = randomUUID();
  const request = () => new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(Error('Transfer cancelled.')); return; }
    const finish = answer => {
      transferConflictRequests.delete(id);
      transferConflictGroups.delete(id);
      signal?.removeEventListener('abort', abort);
      owner.removeListener('closed', abort);
      if (answer) resolve(answer);
      else {
        if (!owner.isDestroyed()) owner.webContents.send('session', { id: '*', event: 'transfer-conflict-dismissed', value: id });
        reject(Error('Transfer cancelled.'));
      }
    };
    const abort = () => finish();
    transferConflictRequests.set(id, finish);
    transferConflictGroups.set(id, group);
    signal?.addEventListener('abort', abort, { once: true });
    owner.once('closed', abort);
    owner.webContents.send('session', { id: '*', event: 'transfer-conflict', value: {
      id, message, detail, name, direction, source, destination, remaining: conflicts.remainingAfter(total, index),
    } });
  });
  const answer = await (signal?.waitForDecision ? signal.waitForDecision(request) : request());
  return conflicts.resolveChoice(answer, source, destination);
}
// The window answers with { choice, applyToGroup, remember }. A bare choice string is still accepted.
// "Apply to the remaining" answers the other conflicts of the same request; "remember" saves the choice and answers
// every waiting conflict with it.
handle('transfer-resolve-conflict', async (id, answer) => {
  const value = typeof answer === 'string' ? { choice: answer } : (answer || {});
  if (!conflicts.validChoice(value.choice)) throw Error('Invalid conflict choice.');
  const finish = transferConflictRequests.get(id);
  if (!finish) return false;
  const group = transferConflictGroups.get(id);
  if (value.remember === true) await updateState(next => { next.transferConflictPolicy = value.choice; });
  if (value.applyToGroup === true && group) decisionStore.set(group, value.choice);
  finish(value.choice);
  for (const [otherId, otherGroup] of [...transferConflictGroups]) {
    const covered = value.remember === true || (value.applyToGroup === true && group && otherGroup === group);
    if (otherId === id || !covered) continue;
    transferConflictRequests.get(otherId)?.(value.choice);
    broadcast('session', { id: '*', event: 'transfer-conflict-dismissed', value: otherId });
  }
  return true;
});
handle('transfer-conflict-policy', () => (conflicts.validPolicy(state.transferConflictPolicy) ? state.transferConflictPolicy : 'ask'));
handle('set-transfer-conflict-policy', async policy => {
  if (!conflicts.validPolicy(policy)) throw Error('Invalid conflict policy.');
  await updateState(next => { if (policy === 'ask') delete next.transferConflictPolicy; else next.transferConflictPolicy = policy; });
  return policy;
});
async function download(channel, remote, local, replace = false, depth = 0, signal, progress = () => {}, expectedDestination, conflictPolicy, expectedSource, decision, tracker) {
  await signal?.pausePoint?.();
  if (depth > 50) throw Error('Folder nesting is too deep.');
  if (signal?.aborted) throw Error('Transfer cancelled.');
  const attributes = await sftpCall(channel, 'lstat', remote, signal);
  verifySource(attributes, expectedSource, true, remote);
  if (attributes.isDirectory()) {
    await fs.mkdir(local, { mode: 0o700, recursive: true });
    const folder = tracker ?? (depth === 0 ? { total: await remoteTreeBytes(channel, remote), done: 0 } : undefined);
    let skippedCount = 0;
    for (const entry of (await sftpCall(channel, 'readdir', remote, signal)).sort((a, b) => a.filename.localeCompare(b.filename))) {
      const name = entry.filename;
      if (!validName(name)) {
        if (['.', '..'].includes(name)) continue;
        throw Error('Invalid remote name.');
      }
      // Links and special files inside a folder are skipped and counted, so the rest of the folder still transfers.
      const kind = entry.attrs;
      if (kind?.mode !== undefined && !kind.isFile?.() && !kind.isDirectory?.()) { skippedCount += 1; continue; }
      const result = await download(channel, path.posix.join(remote, name), path.join(local, name), false, depth + 1, signal, progress, undefined, conflictPolicy, undefined, decision, folder);
      if (kind.isFile?.() && folder) folder.done += kind.size;
      skippedCount += result?.skippedCount || (result?.status === 'skipped' ? 1 : 0);
    }
    return { status: 'completed', skippedCount, note: skippedNote(skippedCount) };
  }
  if (!attributes.isFile()) throw Error('Only regular files and folders can be downloaded. ' + remote);
  const comparedLocal = local;
  let keepBoth = false;
  const present = await fs.lstat(local).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
  if (expectedDestination?.absent && present) throw Error(`Destination appeared since comparison: ${local}`);
  if (expectedDestination && !expectedDestination.absent && (!present || present.size !== expectedDestination.size || present.mtimeMs !== expectedDestination.modifiedAt)) throw Error(`Destination changed since comparison: ${local}`);
  if (present && (!replace || (conflictPolicy && conflictPolicy !== 'replace'))) {
    expectedDestination ??= { size: present.size, modifiedAt: present.mtimeMs };
    const choice = await conflictChoice('Replace the local file?', local, conflictPolicy, signal, { ...decision, name: path.basename(local), direction: 'download',
      source: { size: attributes.size, modifiedAt: attributes.mtime * 1000 }, destination: { size: present.size, modifiedAt: present.mtimeMs } });
    if (choice === 'skip') return { status: 'skipped' };
    if (choice === 'keep-both') {
      keepBoth = true;
      const extension = path.extname(local), stem = local.slice(0, local.length - extension.length);
      for (let index = 1; index <= 1000; index++) {
        const candidate = `${stem} (${index})${extension}`;
        if (!await fs.lstat(candidate).then(() => true, error => error.code === 'ENOENT' ? false : Promise.reject(error))) { local = candidate; break; }
        if (index === 1000) throw Error('Could not create a unique local filename.');
      }
    } else replace = true;
  }
  const temp = path.join(path.dirname(local), '.promeftp-' + randomUUID());
  try {
    await downloadParallel(channel, remote, temp, { size: attributes.size, signal, progress: tracker ? event => progress(folderProgress(tracker, event)) : progress });
    if (signal?.aborted) throw Error('Transfer cancelled.');
    if (expectedSource) verifySource(await sftpCall(channel, 'lstat', remote), expectedSource, true, remote);
    if (expectedDestination) {
      const current = await fs.lstat(comparedLocal).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
      if (expectedDestination.absent ? Boolean(current) : (!current || current.size !== expectedDestination.size || current.mtimeMs !== expectedDestination.modifiedAt)) throw Error(`Destination changed during transfer: ${comparedLocal}`);
    }
    if (keepBoth && await fs.lstat(local).then(() => true, error => error.code === 'ENOENT' ? false : Promise.reject(error))) throw Error(`Keep Both destination was created during transfer: ${local}`);
    if (keepBoth) await fs.link(temp, local);
    else if (replace) await fs.rename(temp, local);
    else await fs.link(temp, local);
    if (signal) signal.committed = true;
  } finally {
    await fs.rm(temp, { force: true });
  }
}
// Answers given for a request ("apply to the remaining") last only while the request still has jobs in the queue.
function queuedDecision(job) {
  return { group: job.decisionGroup, saved: true, total: job.decisionTotal, index: job.decisionIndex, owner: sessions.get(job.sessionId)?.owner };
}
// A decision group is handed over to the tracker with each job; answers are dropped only when the tracker finishes it.
function trackDecisionJob(group, total, id) {
  if (!group) return;
  for (const dropped of decisionGroups.add(group, total, id)) decisionStore.clear(dropped);
}
function releaseFinishedDecisions(jobs) {
  for (const group of decisionGroups.settle(jobs)) decisionStore.clear(group);
}
transferQueue = createTransferService({
  file: path.join(app.getPath('userData'), 'sftp-transfer-queue.json'),
  historyFile: path.join(app.getPath('userData'), 'sftp-transfer-history.jsonl'),
  emit: (jobs, job) => {
    releaseFinishedDecisions(jobs);
    broadcast('session', { id: '*', event: 'transfer-jobs', value: jobs });
    // The history row is written before the job is published, so an open history list can reload now and show it.
    if (job && loggedTransferStates.has(job.state)) broadcast('session', { id: '*', event: 'transfer-history-changed' });
  },
  onBusy: busy => { queuedTransferBusy = busy; syncUpdateBusy(); },
  execute: async (job, signal, progress) => {
    if (job.operation === 'mkdir-local') { await fs.mkdir(job.localPath, { recursive: true, mode: 0o700 }); return { status: 'completed' }; }
    let record = sessions.get(job.sessionId);
    if ((!record || !record.connection?.channel) && !job.connectionGeneration && job.connectionScope) record = [...sessions.values()].find(item => item.mode === 'sftp' && pathFavorites.scopeFor(item.input) === job.connectionScope);
    if (job.connectionGeneration && record?.generation !== job.connectionGeneration) throw Error('Connection changed. Open the matching SFTP connection and retry.');
    const channel = record?.connection?.channel;
    if (!channel?.readdir || record.mode !== 'sftp') throw Error('Reconnect this SFTP session before retrying.');
    if (job.operation === 'mkdir-remote') {
      const existing = await sftpCall(channel, 'lstat', job.remotePath).catch(error => error.code === 2 ? null : Promise.reject(error));
      if (!existing) await sftpCall(channel, 'mkdir', job.remotePath);
      else if (!existing.isDirectory()) throw Error(`Destination is not a folder: ${job.remotePath}`);
      return { status: 'completed' };
    }
    if (job.operation === 'upload') {
      return await upload(channel, job.localPath, job.remotePath, 0, signal, progress, job.expectedDestination, job.conflictPolicy, job.expectedSource, queuedDecision(job));
    } else if (job.operation === 'download') {
      return await download(channel, job.remotePath, job.localPath, Boolean(job.replace), 0, signal, progress, job.expectedDestination, job.conflictPolicy, job.expectedSource, queuedDecision(job));
    } else if (job.operation === 'remote-duplicate') {
      // Fallback for a server without shell commands: download the item, then upload it under its backup name.
      const stage = await fs.mkdtemp(path.join(app.getPath('temp'), 'promeftp-duplicate-'));
      try {
        if (!validName(path.posix.basename(job.sourcePath))) throw Error('Invalid remote name.');
        const local = path.join(stage, path.posix.basename(job.sourcePath));
        await download(channel, job.sourcePath, local, false, 0, signal, progress, undefined, undefined, job.expectedSource);
        if (signal.aborted) throw Error('Transfer cancelled.');
        const uploaded = await upload(channel, local, job.targetPath, 0, signal, progress, { absent: true });
        if (uploaded?.status !== 'completed') return uploaded;
        // The upload writes new files, so their mode and dates are copied from the original, as cp -p would.
        const failures = await copyAttributes(attributeOps(channel), job.sourcePath, job.targetPath);
        if (!failures.length) return uploaded;
        const note = `Permissions or dates were not copied for ${failures.length} item(s). First: ${failures[0]}`;
        console.warn('Backup copy: ' + note);
        return { ...uploaded, note };
      } finally { await fs.rm(stage, { recursive: true, force: true }); }
    } else {
      const targetRecord = sessions.get(job.targetSessionId) || [...sessions.values()].find(item => item.mode === 'sftp' && pathFavorites.scopeFor(item.input) === job.targetScope);
      if (job.targetGeneration && targetRecord?.generation !== job.targetGeneration) throw Error('Destination connection changed. Open the matching SFTP connection and retry.');
      const target = targetRecord?.connection?.channel;
      if (!target?.readdir || target === channel) throw Error('Both SFTP connections must be open.');
      const stage = await fs.mkdtemp(path.join(app.getPath('temp'), 'promeftp-transfer-'));
      try {
        if (!validName(path.posix.basename(job.sourcePath))) throw Error('Invalid remote name.');
        const local = path.join(stage, path.posix.basename(job.sourcePath));
        await download(channel, job.sourcePath, local, false, 0, signal, progress, undefined, undefined, job.expectedSource);
        if (signal.aborted) throw Error('Transfer cancelled.');
        return await upload(target, local, path.posix.join(job.targetDirectory, path.posix.basename(job.sourcePath)), 0, signal, progress, job.expectedDestination, job.conflictPolicy, undefined, queuedDecision(job));
      } finally { await fs.rm(stage, { recursive: true, force: true }); }
    }
  },
});
handle('transfer-list', () => transferQueue.list());
handle('transfer-history', (query, limit) => transferQueue.history(typeof query === 'string' ? query.slice(0, 200) : '', Math.min(Number(limit) || 300, 500)));
async function enqueueTransfer(input) {
  const source = sessions.get(input?.sessionId);
  if (!source || source.mode !== 'sftp') throw Error('Open the source SFTP connection first.');
  const sourceName = input.operation === 'upload' ? 'Local' : source.input.label || source.input.host;
  const decisionGroup = conflicts.validGroup(input.decisionGroup) ? input.decisionGroup : undefined;
  const decisionTotal = decisionGroup && conflicts.validCount(input.decisionTotal) ? input.decisionTotal : undefined;
  const decisionIndex = decisionTotal !== undefined && conflicts.validIndex(input.decisionIndex, decisionTotal) ? input.decisionIndex : undefined;
  const enriched = { ...input, sourceName, connectionGeneration: source.generation, connectionIdentity: source.transferIdentity, connectionScope: pathFavorites.scopeFor(source.input),
    decisionGroup, decisionTotal, decisionIndex };
  if (input.operation === 'remote-copy') {
    const target = sessions.get(input.targetSessionId);
    if (!target || target.mode !== 'sftp') throw Error('Open the destination SFTP connection first.');
    enriched.targetScope = pathFavorites.scopeFor(target.input); enriched.targetName = target.input.label || target.input.host; enriched.targetGeneration = target.generation; enriched.targetIdentity = target.transferIdentity;
  }
  const id = await transferQueue.enqueue(enriched);
  trackDecisionJob(decisionGroup, decisionTotal, id);
  return id;
}
handle('transfer-enqueue', enqueueTransfer);
function retryBinding(job) {
  const binding = {};
  function bind(idKey, generationKey, identityKey) {
    const record = sessions.get(job[idKey]);
    if (record?.connection?.channel?.readdir && record.mode === 'sftp' && record.generation === job[generationKey]) return;
    const identity = job[identityKey];
    const matches = identity ? [...sessions].filter(([, candidate]) =>
      candidate.mode === 'sftp' && candidate.connection?.channel?.readdir && candidate.transferIdentity === identity) : [];
    if (matches.length !== 1) throw Error('Open one matching SFTP connection, then retry. If the connection settings changed, queue the transfer again.');
    const [id, candidate] = matches[0];
    binding[idKey] = id;
    binding[generationKey] = candidate.generation;
  }
  if (job.operation !== 'mkdir-local') bind('sessionId', 'connectionGeneration', 'connectionIdentity');
  if (job.operation === 'remote-copy') bind('targetSessionId', 'targetGeneration', 'targetIdentity');
  return binding;
}
handle('transfer-control', (id, action) => {
  const job = transferQueue.list().find(item => item.id === id);
  return transferQueue.control(id, action, action === 'retry' && job ? retryBinding(job) : undefined);
});
// Queues the file a history row names again, read from disk when the transfer runs, so it sends the current version.
// Returns a reason instead of throwing when the file or connection is missing, so the page can say so in its own language.
handle('transfer-resend', async id => {
  const entry = await transferQueue.historyEntry(typeof id === 'string' ? id.slice(0, 80) : '');
  if (!entry) return { status: 'blocked', reason: 'missing' };
  if (!canResend(entry)) return { status: 'blocked', reason: 'unsupported' };
  const match = [...sessions].find(([, item]) => item.mode === 'sftp' && item.connection?.channel?.readdir &&
    (entry.connectionIdentity ? item.transferIdentity === entry.connectionIdentity : pathFavorites.scopeFor(item.input) === entry.connectionScope));
  if (!match) return { status: 'blocked', reason: 'no-connection' };
  const [sessionId, record] = match;
  if (entry.operation === 'upload') {
    const local = await fs.lstat(entry.localPath).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
    if (!local) return { status: 'blocked', reason: 'local-missing' };
  } else {
    const remote = await sftpCall(record.connection.channel, 'lstat', entry.remotePath).catch(error => error.code === 2 ? null : Promise.reject(error));
    if (!remote) return { status: 'blocked', reason: 'remote-missing' };
  }
  await enqueueTransfer({ operation: entry.operation, sessionId, targetName: entry.targetName, localPath: entry.localPath, remotePath: entry.remotePath, label: entry.label });
  return { status: 'queued' };
});
handle('transfer-batch-control', async (batchId, action) => {
  if (typeof batchId !== 'string' || !['cancel', 'pause', 'resume', 'retry', 'clear'].includes(action)) throw Error('Invalid batch control.');
  const jobs = transferQueue.list().filter(job => job.batchId === batchId);
  if (!jobs.length) throw Error('Transfer batch no longer exists.');
  const eligible = jobs.filter(job => action === 'cancel' ? ['queued','running','paused','waiting-conflict'].includes(job.state) : action === 'pause' ? ['queued','running'].includes(job.state) : action === 'resume' ? job.state === 'paused' : action === 'retry' ? ['failed','interrupted'].includes(job.state) : ['completed','failed','cancelled','skipped','interrupted'].includes(job.state));
  const bindings = eligible.map(job => action === 'retry' ? retryBinding(job) : undefined);
  await Promise.all(eligible.map((job, index) => transferQueue.control(job.id, action, bindings[index])));
  return transferQueue.list();
});
function compareEndpoint(input) {
  if (!input || !['local', 'remote'].includes(input.kind) || typeof input.path !== 'string') throw Error('Invalid comparison folder.');
  if (input.kind === 'local') return { ...input, path: path.resolve(expandHome(input.path)) };
  const record = sessions.get(input.sessionId);
  if (!record || record.mode !== 'sftp' || !record.connection?.channel) throw Error('Reconnect the SFTP session before comparing.');
  if (!input.path.startsWith('/') || input.path.split('/').includes('..')) throw Error('Remote comparison path must be absolute and normalized.');
  return { ...input, scope: pathFavorites.scopeFor(record.input), generation: record.generation };
}
// Runs fn over items with at most `limit` calls in flight. Results keep the order of items.
async function mapLimited(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]);
    }
  }));
  return results;
}
function comparisonAdapter(endpoint) {
  if (endpoint.kind === 'local') return {
    join: (base, name) => path.join(base, name),
    async list(directory) {
      const rows = await fs.readdir(directory, { withFileTypes: true });
      return mapLimited(rows, localStatConcurrency, async row => {
        const attrs = await fs.lstat(path.join(directory, row.name));
        return { name: row.name, directory: attrs.isDirectory(), link: attrs.isSymbolicLink(), size: attrs.size, modifiedAt: attrs.mtimeMs };
      });
    },
  };
  const channel = sessions.get(endpoint.sessionId)?.connection?.channel;
  return {
    join: (base, name) => path.posix.join(base, name),
    async list(directory) {
      const rows = await sftpCall(channel, 'readdir', directory);
      return rows.filter(row => validName(row.filename)).map(row => ({ name: row.filename, directory: row.attrs.isDirectory(), link: row.attrs.isSymbolicLink(), size: row.attrs.size, modifiedAt: row.attrs.mtime * 1000 }));
    },
  };
}
handle('compare-start', async (sourceInput, destinationInput, requestId, options = {}) => {
  const caller = requestWindow();
  const controller = new AbortController();
  if (requestId) comparisonControllers.set(requestId, controller);
  try {
    let excludes;
    if (options?.presetId !== undefined && options.presetId !== null && options.presetId !== '') {
      const preset = typeof options.presetId === 'string' && (state.comparePresets || []).find(item => item.id === options.presetId);
      if (!preset) throw Error('Compare preset no longer exists.');
      excludes = directoryCompare.normalizeCompareExcludes(preset.excludes || []);
    }
    if (options?.excludes !== undefined) excludes = directoryCompare.normalizeCompareExcludes(options.excludes);
    excludes ??= [];
    const excludeMatcher = directoryCompare.createExcludeMatcher(excludes);
    const source = compareEndpoint(sourceInput), destination = compareEndpoint(destinationInput);
    const [sourceRoot, destinationRoot] = await Promise.all([
      source.kind === 'local' ? fs.realpath(source.path) : path.posix.normalize(source.path),
      destination.kind === 'local' ? fs.realpath(destination.path) : path.posix.normalize(destination.path),
    ]);
    let lastProgress = 0;
    const entries = await directoryCompare.compare({
      sourceRoot, destinationRoot, source: comparisonAdapter(source), destination: comparisonAdapter(destination),
      signal: controller.signal, excludeMatcher,
      onProgress: count => {
        const now = Date.now();
        if (!requestId || now - lastProgress < 120) return;
        lastProgress = now;
        send(caller, 'session', { id: '*', event: 'compare-progress', value: { requestId, count } });
      },
    });
    if (controller.signal.aborted) throw Error('Comparison cancelled.');
    const id = randomUUID();
    comparisonPlans.set(id, { source, destination, sourceRoot, destinationRoot, entries, excludes, createdAt: Date.now() });
    while (comparisonPlans.size > 10) comparisonPlans.delete(comparisonPlans.keys().next().value);
    const describe = (endpoint, root) => {
      const input = sessions.get(endpoint.sessionId)?.input;
      return input ? `${input.label || input.host} ${root}` : root;
    };
    return { id, source: describe(source, sourceRoot), destination: describe(destination, destinationRoot), entries, excludes };
  } finally {
    if (requestId) comparisonControllers.delete(requestId);
  }
});
handle('compare-cancel', requestId => { const controller = comparisonControllers.get(requestId); if (!controller) return false; controller.abort(); return true; });
handle('compare-apply', async (id, selectedPaths, conflictPolicy = 'ask', requestId) => {
  const plan = comparisonPlans.get(id);
  if (!plan || !Array.isArray(selectedPaths) || selectedPaths.length > 20_000) throw Error('Comparison plan expired. Compare again.');
  if (!conflicts.validPolicy(conflictPolicy)) throw Error('Invalid conflict policy.');
  for (const endpoint of [plan.source, plan.destination]) if (endpoint.kind === 'remote' && sessions.get(endpoint.sessionId)?.generation !== endpoint.generation) throw Error('Connection changed since comparison. Compare again.');
  const caller = requestWindow();
  const selection = directoryCompare.selectedFilePlan(plan.entries, selectedPaths);
  const entries = selection.files;
  const controller = new AbortController();
  if (requestId) comparisonControllers.set(requestId, controller);
  let check;
  try {
    let lastProgress = 0;
    check = await directoryCompare.compare({ sourceRoot: plan.sourceRoot, destinationRoot: plan.destinationRoot, source: comparisonAdapter(plan.source), destination: comparisonAdapter(plan.destination), signal: controller.signal,
      excludeMatcher: directoryCompare.createExcludeMatcher(plan.excludes || []),
      onProgress: count => {
        const now = Date.now();
        if (!requestId || now - lastProgress < 120) return;
        lastProgress = now;
        send(caller, 'session', { id: '*', event: 'compare-progress', value: { requestId, count } });
      },
    });
    if (controller.signal.aborted) throw Error('Comparison cancelled.');
  } finally { if (requestId) comparisonControllers.delete(requestId); }
  const checkByPath = new Map(check.map(item => [item.relativePath, item]));
  for (const row of entries) {
    const current = checkByPath.get(row.relativePath);
    if (!current || current.reason !== row.reason || current.source?.size !== row.source?.size || current.source?.modifiedAt !== row.source?.modifiedAt || current.destination?.size !== row.destination?.size || current.destination?.modifiedAt !== row.destination?.modifiedAt) throw Error(`Folder changed since preview: ${row.relativePath}. Compare again.`);
  }
  for (const row of selection.emptyDirectories) {
    const current = checkByPath.get(row.relativePath);
    if (!current || current.reason !== row.reason || current.operation !== row.operation || current.source?.type !== 'directory' || !current.source?.emptyDirectory || current.destination) throw Error(`Folder changed since preview: ${row.relativePath}. Compare again.`);
  }
  const ids = [];
  const batchId = randomUUID();
  const sourceRecord = plan.source.kind === 'remote' ? sessions.get(plan.source.sessionId) : null;
  const destinationRecord = plan.destination.kind === 'remote' ? sessions.get(plan.destination.sessionId) : null;
  const sourceScope = sourceRecord && pathFavorites.scopeFor(sourceRecord.input);
  const destinationScope = destinationRecord && pathFavorites.scopeFor(destinationRecord.input);
  for (const [endpoint, record] of [[plan.source, sourceRecord], [plan.destination, destinationRecord]]) {
    if (endpoint.kind === 'remote' && record?.generation !== endpoint.generation) throw Error('Connection changed since comparison. Compare again.');
  }
  const labelEndpoint = (record, root) => [record?.input.label || record?.input.host, root].filter(Boolean).join(' ');
  const batchLabel = `${labelEndpoint(sourceRecord, plan.sourceRoot)} → ${labelEndpoint(destinationRecord, plan.destinationRoot)}`;
  for (const relativeDirectory of selection.directories) {
    const localPath = plan.destination.kind === 'local' ? path.join(plan.destinationRoot, ...relativeDirectory.split('/')) : null;
    const remotePath = plan.destination.kind === 'remote' ? path.posix.join(plan.destinationRoot, relativeDirectory) : null;
    if (plan.destination.kind === 'local') ids.push(await transferQueue.enqueue({ operation: 'mkdir-local', batchId, batchLabel, localPath, label: relativeDirectory }));
    else ids.push(await transferQueue.enqueue({ operation: 'mkdir-remote', batchId, batchLabel, sessionId: plan.destination.sessionId, connectionScope: destinationScope, connectionGeneration: destinationRecord.generation, connectionIdentity: destinationRecord.transferIdentity, localPath: '', remotePath, targetName: destinationRecord?.input.label || destinationRecord?.input.host, label: relativeDirectory }));
  }
  for (const row of selection.emptyDirectories) {
    if (selection.directories.includes(row.relativePath)) continue;
    const localPath = plan.destination.kind === 'local' ? path.join(plan.destinationRoot, ...row.relativePath.split('/')) : null;
    const remotePath = plan.destination.kind === 'remote' ? path.posix.join(plan.destinationRoot, row.relativePath) : null;
    if (plan.destination.kind === 'local') ids.push(await transferQueue.enqueue({ operation: 'mkdir-local', batchId, batchLabel, localPath, label: row.relativePath }));
    else ids.push(await transferQueue.enqueue({ operation: 'mkdir-remote', batchId, batchLabel, sessionId: plan.destination.sessionId, connectionScope: destinationScope, connectionGeneration: destinationRecord.generation, connectionIdentity: destinationRecord.transferIdentity, remotePath, label: row.relativePath }));
  }
  const batchTotal = conflicts.validCount(entries.length) ? entries.length : undefined;
  // Each file job is tracked as it is queued, with its place in the batch.
  const enqueueFile = async job => { const id = await transferQueue.enqueue(job); trackDecisionJob(job.decisionGroup, job.decisionTotal, id); return id; };
  for (const [index, row] of entries.entries()) {
    const sourcePath = plan.source.kind === 'local' ? path.join(plan.sourceRoot, ...row.relativePath.split('/')) : path.posix.join(plan.sourceRoot, row.relativePath);
    const destinationPath = plan.destination.kind === 'local' ? path.join(plan.destinationRoot, ...row.relativePath.split('/')) : path.posix.join(plan.destinationRoot, row.relativePath);
    const label = row.relativePath;
    if (plan.source.kind === 'local' && plan.destination.kind === 'remote') {
      const destination = sessions.get(plan.destination.sessionId);
      ids.push(await enqueueFile({ operation: 'upload', batchId, batchLabel, conflictPolicy, decisionGroup: batchId, decisionTotal: batchTotal, decisionIndex: index, sessionId: plan.destination.sessionId, connectionScope: destinationScope, connectionGeneration: destination.generation, connectionIdentity: destination.transferIdentity, sourceName: 'Local', targetName: destination?.input.label || destination?.input.host, localPath: sourcePath, remotePath: destinationPath, expectedSource: { size: row.source.size, modifiedAt: row.source.modifiedAt }, expectedDestination: row.destination ? { size: row.destination.size, modifiedAt: row.destination.modifiedAt } : { absent: true }, label }));
    } else if (plan.source.kind === 'remote' && plan.destination.kind === 'local') {
      const source = sessions.get(plan.source.sessionId);
      ids.push(await enqueueFile({ operation: 'download', batchId, batchLabel, conflictPolicy, decisionGroup: batchId, decisionTotal: batchTotal, decisionIndex: index, sessionId: plan.source.sessionId, connectionScope: sourceScope, connectionGeneration: source.generation, connectionIdentity: source.transferIdentity, sourceName: source?.input.label || source?.input.host, targetName: 'Local', remotePath: sourcePath, localPath: destinationPath, replace: row.operation === 'update', expectedSource: { size: row.source.size, modifiedAt: row.source.modifiedAt }, expectedDestination: row.destination ? { size: row.destination.size, modifiedAt: row.destination.modifiedAt } : { absent: true }, label }));
    } else if (plan.source.kind === 'remote' && plan.destination.kind === 'remote') {
      const source = sessions.get(plan.source.sessionId), destination = sessions.get(plan.destination.sessionId);
      ids.push(await enqueueFile({ operation: 'remote-copy', batchId, batchLabel, conflictPolicy, decisionGroup: batchId, decisionTotal: batchTotal, decisionIndex: index, sessionId: plan.source.sessionId, connectionScope: sourceScope, connectionGeneration: source.generation, connectionIdentity: source.transferIdentity, sourceName: source?.input.label || source?.input.host, targetName: destination?.input.label || destination?.input.host, sourcePath, targetSessionId: plan.destination.sessionId, targetScope: destinationScope, targetGeneration: destination.generation, targetIdentity: destination.transferIdentity, targetDirectory: path.posix.dirname(destinationPath), expectedSource: { size: row.source.size, modifiedAt: row.source.modifiedAt }, expectedDestination: row.destination ? { size: row.destination.size, modifiedAt: row.destination.modifiedAt } : { absent: true }, label }));
    }
    else throw Error('Local-to-local folder comparison is unnecessary.');
  }
  comparisonPlans.delete(id);
  return ids;
});
handle('compare-presets', filter => {
  const presets = state.comparePresets || [];
  const bookmarkId = filter && typeof filter === 'object' ? filter.bookmarkId : undefined;
  return structuredClone(typeof bookmarkId === 'string' && bookmarkId ? presets.filter(preset => preset.bookmarkId === bookmarkId) : presets);
});
handle('mutate-compare-preset', async (payload = {}) => {
  if (!payload || typeof payload !== 'object' || !['save', 'remove'].includes(payload.action)) throw Error('Unsupported compare preset action.');
  if (payload.action === 'remove') {
    if (typeof payload.id !== 'string' || !payload.id.trim()) throw Error('Compare preset no longer exists.');
    await updateState(next => { next.comparePresets = (next.comparePresets || []).filter(preset => preset.id !== payload.id); });
    return structuredClone(state.comparePresets || []);
  }
  const presetInput = payload.preset;
  if (!presetInput || typeof presetInput !== 'object' || Array.isArray(presetInput)) throw Error('Invalid compare preset.');
  await updateState(next => {
    next.comparePresets ??= [];
    const preset = stateRules.comparePreset(presetInput, next.comparePresets.map(item => item.id));
    if (!next.profiles.some(item => item.id === preset.bookmarkId)) throw Error('Bookmark no longer exists.');
    const index = next.comparePresets.findIndex(item => item.id === preset.id);
    if (index < 0) {
      if (next.comparePresets.length >= 100) throw Error('Compare preset limit reached.');
      next.comparePresets.push(preset);
    } else next.comparePresets[index] = preset;
  });
  return structuredClone(state.comparePresets || []);
});

// Drag from a file row, or from the pane's Drag to Finder handle, to Finder. Local files are dragged where they are.
// Remote files are first downloaded into a staging folder in the system temp directory, and the native drag starts with
// those copies. A mouse release before the drag starts cancels the download. Electron reports no drop-complete event, so
// a staging folder is removed when the next drag starts, when the app quits, and at launch.
const dragStagingRoot = () => path.join(app.getPath('temp'), 'promeftp-drag-out');
let dragStagingDir;
let pendingDragOut;
const dragIcon = nativeImage.createFromDataURL('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAGUlEQVR4nGOoqGj4TwlmGDVg1IBRA4aLAQD3oG8foPQ4VQAAAABJRU5ErkJggg==');
async function clearDragStaging() {
  const directory = dragStagingDir;
  dragStagingDir = undefined;
  if (directory) await fs.rm(directory, { recursive: true, force: true }).catch(() => {});
}
async function startFinderDrag(sender, payload) {
  if (pendingDragOut) pendingDragOut.signal.aborted = true;
  const pending = { sender, signal: { aborted: false } };
  pendingDragOut = pending;
  const { signal } = pending;
  await clearDragStaging();
  let ownDirectory;
  let files = [];
  try {
    if (Array.isArray(payload?.local)) {
      files = await Promise.all(payload.local.map(async target => {
        if (typeof target !== 'string' || !path.isAbsolute(target)) throw Error('Invalid file.');
        await fs.lstat(target);
        return target;
      }));
    } else {
      const record = sessions.get(payload?.sessionId);
      const channel = record?.connection?.channel;
      if (record?.mode !== 'sftp' || !channel?.readdir) throw Error('Reconnect this SFTP session before dragging.');
      if (!Array.isArray(payload.entries) || !payload.entries.length) throw Error('Nothing to drag.');
      await fs.mkdir(dragStagingRoot(), { recursive: true, mode: 0o700 });
      dragStagingDir = await fs.mkdtemp(path.join(dragStagingRoot(), 'run-'));
      ownDirectory = dragStagingDir;
      let last = 0;
      for (const [index, entry] of payload.entries.entries()) {
        if (typeof entry?.name !== 'string' || !validName(entry.name)) throw Error('Invalid file name.');
        if (typeof entry.remotePath !== 'string' || !entry.remotePath.startsWith('/')) throw Error('Invalid remote path.');
        const local = path.join(ownDirectory, entry.name);
        await download(channel, entry.remotePath, local, false, 0, signal, progress => {
          // Progress is sent at most every 200 ms; the renderer only shows the latest one.
          const now = Date.now();
          if (now - last < 200 || sender.isDestroyed()) return;
          last = now;
          sender.send('drag-out-progress', { sessionId: payload.sessionId, done: index, count: payload.entries.length, bytes: progress.bytes, total: progress.total });
        });
        files.push(local);
      }
    }
    if (signal.aborted) throw Error('Drag to Finder cancelled.');
    if (!files.length) throw Error('Nothing to drag.');
    if (pendingDragOut === pending) pendingDragOut = undefined;
    sender.startDrag({ file: files[0], files, icon: dragIcon });
  } catch (error) {
    if (pendingDragOut === pending) pendingDragOut = undefined;
    if (ownDirectory && dragStagingDir === ownDirectory) await clearDragStaging();
    throw signal.aborted ? Object.assign(error, { cancelled: true }) : error;
  }
}
ipcMain.on('drag-out', (event, payload) => {
  if (!mainWindows.owns(event.sender) || event.senderFrame !== event.sender.mainFrame) return;
  const reply = result => { if (!event.sender.isDestroyed()) event.sender.send('drag-out-result', { sessionId: payload?.sessionId, ...result }); };
  startFinderDrag(event.sender, payload).then(
    () => reply({ ok: true }),
    error => reply(error.cancelled ? { cancelled: true } : { error: error.message }));
});
ipcMain.on('drag-out-cancel', event => {
  if (pendingDragOut?.sender === event.sender) pendingDragOut.signal.aborted = true;
});
function openAsText(target) {
  return windows ? promisify(execFile)(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/notepad.exe'), [target])
    : promisify(execFile)('/usr/bin/open', ['-t', target]);
}
handle('local-directory', async directory => {
  const result = await dialog.showOpenDialog(dialogParent(), {
    title: 'Choose local folder', defaultPath: directory || app.getPath('home'), properties: ['openDirectory'],
  });
  return result.filePaths[0];
});
handle('local-list', async directory => {
  const resolved = await fs.realpath(directory ? expandHome(directory) : app.getPath('home'));
  const entries = await fs.readdir(resolved, { withFileTypes: true });
  return { directory: windows ? resolved.replaceAll('\\', '/') : resolved, entries: await Promise.all(entries.filter(entry => entry.isFile() || entry.isDirectory() || entry.isSymbolicLink()).map(async entry => {
    const link = entry.isSymbolicLink();
    // A link is followed with stat, so it shows its target's kind. A dangling link is still listed, without size or time.
    const attributes = await fs.stat(path.join(resolved, entry.name)).catch(error => { if (link) return null; throw error; });
    return { name: entry.name, directory: attributes ? attributes.isDirectory() : false, link, size: attributes?.isFile() ? attributes.size : undefined, modifiedAt: attributes?.mtimeMs };
  })) };
});
handle('local-mkdir', async (directory, name) => {
  if (!validName(name) || !name.trim()) throw Error('Invalid folder name.');
  const parent = await fs.realpath(directory ? expandHome(directory) : app.getPath('home'));
  await fs.mkdir(path.join(parent, name), { mode: 0o700 });
});
// Copy and Move to Trash for several items of one folder. The clipboard gets every path; Trash asks once for the whole list.
async function localItemsAction(action, directory, names) {
  if (!names.length || !names.every(item => validName(item))) throw Error('Invalid file name.');
  const parent = await fs.realpath(directory ? expandHome(directory) : app.getPath('home'));
  const targets = [];
  for (const item of names) {
    const target = path.join(parent, item);
    await fs.lstat(target);
    targets.push(target);
  }
  if (action === 'copy') {
    clipboard.writeText(targets.join('\n'));
    // The file-URL slot holds one item, so Finder pastes the first one. Electron has no multi-file clipboard.
    clipboard.writeBuffer('public.file-url', Buffer.from(require('node:url').pathToFileURL(targets[0]).href));
  } else if (action === 'trash') {
    const result = await dialog.showMessageBox(dialogParent(), {
      type: 'warning', message: localized('Move {count} items to Trash?').replace('{count}', String(targets.length)), detail: targets.join('\n'),
      buttons: [localized('Cancel'), localized('Move to Trash')], defaultId: 0, cancelId: 0,
    });
    if (result.response !== 1) return;
    const failed = [];
    for (const target of targets) await shell.trashItem(target).catch(error => failed.push(`${path.basename(target)}: ${error.message}`));
    if (failed.length) throw Error(`Could not move ${failed.length} of ${targets.length} items to Trash.\n${failed.join('\n')}`);
  } else throw Error('Unsupported local file action.');
}
// The common folders shown on the Local line. Only the ones that exist on this Mac are returned.
handle('local-shortcuts', async () => {
  const places = ['home', 'desktop', 'documents', 'downloads'];
  const found = await Promise.all(places.map(async key => {
    let directory;
    try { directory = app.getPath(key); } catch { return undefined; }
    const attributes = await fs.stat(directory).catch(() => undefined);
    return attributes?.isDirectory() ? { key, directory } : undefined;
  }));
  return found.filter(Boolean);
});
handle('local-action', async (action, directory, name, nextName) => {
  if (Array.isArray(name)) return localItemsAction(action, directory, name);
  if (!validName(name)) throw Error('Invalid file name.');
  const parent = await fs.realpath(directory ? expandHome(directory) : app.getPath('home'));
  const target = path.join(parent, name);
  const attributes = await fs.lstat(target);
  if (action === 'open') {
    const error = await shell.openPath(target);
    if (error) throw Error(error);
  } else if (action === 'edit') {
    if (!attributes.isFile()) throw Error('Only files can be edited.');
    await openAsText(target);
  } else if (action === 'reveal') shell.showItemInFolder(target);
  else if (action === 'copy') {
    clipboard.writeText(target);
    clipboard.writeBuffer('public.file-url', Buffer.from(require('node:url').pathToFileURL(target).href));
  } else if (action === 'rename') {
    if (!validName(nextName) || !nextName.trim()) throw Error('Invalid new name.');
    const destination = path.join(parent, nextName.trim());
    if (await fs.lstat(destination).then(() => true, error => {
      if (error.code === 'ENOENT') return false;
      throw error;
    })) throw Error('An item with that name already exists. Choose another name.');
    await fs.rename(target, destination);
  } else if (action === 'trash') {
    const result = await dialog.showMessageBox(dialogParent(), {
      type: 'warning', message: localized('Move item to Trash?'), detail: target,
      buttons: [localized('Cancel'), localized('Move to Trash')], defaultId: 0, cancelId: 0,
    });
    if (result.response === 1) await shell.trashItem(target);
  } else if (action === 'info') {
    const kind = attributes.isDirectory() ? localized('Folder') : attributes.isFile() ? localized('File') : localized('Other');
    await dialog.showMessageBox(dialogParent(), {
      type: 'info', message: name,
      detail: `${kind}\n${attributes.isFile() ? `${localized('Size')}: ${attributes.size} ${localized('bytes')}\n` : ''}${localized('Permissions')}: ${(attributes.mode & 0o777).toString(8).padStart(3, '0')}\n${localized('Modified')}: ${attributes.mtime.toLocaleString()}\n${localized('Path')}: ${target}`,
      buttons: [localized('OK')],
    });
  } else throw Error('Unsupported local file action.');
});
// Backups run `cp` on the server through the session's own connection. Limits: one file 60 seconds, one folder 10 minutes.
const backupLimits = { file: 60_000, folder: 600_000, stderr: 4096, names: 50 };
// Runs one remote command on the SFTP connection. Resolves with the exit code and the first 4 KiB of stdout and stderr.
// A command that cannot start (for example the connection dropped) throws, so it is a plain failure.
function runRemote(connection, command, timeout) {
  const controller = new AbortController();
  const child = connection.exec(command, controller.signal);
  return collectCommand(child, { controller, timeout, limit: backupLimits.stderr });
}
// The first name in a free slot. A name that appears on the server after the listing is skipped, not overwritten.
async function freeBackupName(channel, directory, name, stamp, taken) {
  for (;;) {
    const candidate = backupName(name, stamp, taken);
    const exists = await sftpCall(channel, 'lstat', path.posix.join(directory, candidate)).then(() => true, error => {
      if (error.code === 2) return false;
      throw error;
    });
    if (!exists) return candidate;
    taken.add(candidate);
  }
}
// The SFTP calls that copy attributes (see copyAttributes in remote-backup.cjs).
function attributeOps(channel) {
  return {
    lstat: target => sftpCall(channel, 'lstat', target),
    readdir: target => sftpCall(channel, 'readdir', target).then(rows => rows.map(row => row.filename)),
    chmod: (target, mode) => sftpCall(channel, 'chmod', target, mode),
    utimes: (target, atime, mtime) => sftpCall(channel, 'utimes', target, atime, mtime),
  };
}
// Backs up the named items of one folder, one by one. A server that refuses shell commands gets each copy through
// PromeFTP instead (remote-duplicate), and the session remembers that until it reconnects.
async function backupRemote(id, directory, names) {
  if (!Array.isArray(names) || names.length < 1 || names.length > backupLimits.names || !names.every(validName)) throw Error('Invalid name.');
  const record = sessions.get(id);
  const channel = record.connection.channel;
  const taken = new Set((await sftpCall(channel, 'readdir', directory)).map(row => row.filename));
  const stamp = backupStamp();
  const results = [];
  const queueCopy = async (name, backup, source, target, attrs) => {
    await enqueueTransfer({ operation: 'remote-duplicate', sessionId: id, sourcePath: source, targetPath: target, label: name,
      ...(attrs.isFile() && { expectedSource: { size: attrs.size, modifiedAt: attrs.mtime * 1000 } }) });
    return { name, backup, method: 'stream', queued: true };
  };
  for (const name of names) {
    const source = path.posix.join(directory, name);
    let attrs;
    try { attrs = await sftpCall(channel, 'lstat', source); }
    catch (error) { results.push({ name, error: 'FAILED', detail: error.message }); continue; }
    if (attrs.isSymbolicLink()) { results.push({ name, error: 'LINK' }); continue; }
    let backup;
    try { backup = await freeBackupName(channel, directory, name, stamp, taken); }
    catch (error) { results.push({ name, error: error.agentCode || 'FAILED' }); continue; }
    taken.add(backup);
    const target = path.posix.join(directory, backup);
    // Once a server has refused shell commands, this session copies through PromeFTP without trying cp again.
    if (record.backupShell !== false) {
      let outcome;
      try {
        outcome = await runRemote(record.connection, backupCommand(source, target, attrs.isDirectory()),
          attrs.isDirectory() ? backupLimits.folder : backupLimits.file);
      } catch (error) {
        // The command never ran (the connection is unavailable). That is a failure; the server is not refusing shells.
        results.push({ name, error: 'FAILED', detail: error.message.slice(0, 200) });
        continue;
      }
      if (outcome.timedOut) { results.push({ name, error: 'TIMEOUT' }); continue; }
      if (outcome.code === 0) { results.push({ name, backup, method: 'cp' }); continue; }
      const reason = classifyBackupFailure(outcome);
      if (reason !== 'NO_SHELL' && reason !== 'NO_CP' && reason !== 'NO_SESSION') {
        const firstLine = (outcome.stderr || outcome.stdout || '').split('\n').find(line => line.trim()) || '';
        results.push({ name, error: reason, detail: firstLine.trim().slice(0, 200) });
        continue;
      }
      // Only a refusal of shell commands, a missing cp, or a refused extra session on this connection moves this session
      // to the fallback. Each copies through the SFTP channel, which does not need another session.
      record.backupShell = false;
    }
    results.push(await queueCopy(name, backup, source, target, attrs));
  }
  return { results };
}
handle('sftp', async (id, action, target, name) => {
  const channel = sessions.get(id)?.connection?.channel;
  if (!channel?.readdir) throw Error('SFTP disconnected.');
  if (action === 'backup') return backupRemote(id, target, name);
  if (action === 'list') {
    const directory = await sftpCall(channel, 'realpath', target);
    const rows = await sftpCall(channel, 'readdir', directory);
    return { directory, entries: rows.filter(row => validName(row.filename)).map(row => ({
      name: row.filename, size: row.attrs.isDirectory() ? undefined : row.attrs.size, directory: row.attrs.isDirectory(), link: row.attrs.isSymbolicLink(),
      modifiedAt: row.attrs.mtime ? row.attrs.mtime * 1000 : undefined,
    })) };
  }
  if (action === 'upload' || action === 'upload-local') {
    const locals = action === 'upload-local' ? [name] :
      (await dialog.showOpenDialog(dialogParent(), { properties: ['openFile', 'multiSelections'] })).filePaths;
    for (const local of locals) await enqueueTransfer({ operation: 'upload', sessionId: id, sourceName: 'Local', targetName: sessions.get(id)?.input.label || sessions.get(id)?.input.host, localPath: local, remotePath: path.posix.join(target, path.basename(local)), label: path.basename(local) });
  } else if (action === 'download-local') {
    const basename = path.posix.basename(target);
    if (!validName(basename)) throw Error('Invalid remote name.');
    await download(channel, target, path.join(name, basename));
  } else if (action === 'download') {
    const result = await dialog.showSaveDialog(dialogParent(), { defaultPath: path.posix.basename(target) });
    if (!result.canceled) await enqueueTransfer({ operation: 'download', sessionId: id, sourceName: sessions.get(id)?.input.label || sessions.get(id)?.input.host, targetName: 'Local', remotePath: target, localPath: result.filePath, label: path.posix.basename(target), replace: true, conflictPolicy: 'replace' });
  } else if (action === 'edit') {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'promeftp-edit-'));
    if (!validName(path.posix.basename(target))) throw Error('Invalid remote name.');
    const local = path.join(directory, path.posix.basename(target));
    let preserve = false;
    try {
      await download(channel, target, local, true);
      preserve = true;
      // What the remote file looked like when it was opened; the upload must not replace a newer remote version silently.
      const opened = await sftpCall(channel, 'lstat', target);
      const openedRemote = { size: opened.size, modifiedAt: opened.mtime * 1000 };
      await openAsText(local);
      const decision = await dialog.showMessageBox(dialogParent(), {
        type: 'question', message: localized('Save your changes in the editor before uploading.'),
        detail: path.posix.basename(target),
        buttons: [localized('Keep Local Copy'), localized('Upload')], defaultId: 0, cancelId: 0,
      });
      if (decision.response !== 1) {
        shell.showItemInFolder(local);
        return { savedLocalPath: local };
      }
      let expectedDestination = openedRemote, uploadPolicy;
      const current = await sftpCall(channel, 'lstat', target).catch(error => error.code === 2 ? null : Promise.reject(error));
      if (!current || current.size !== openedRemote.size || current.mtime * 1000 !== openedRemote.modifiedAt) {
        const overwrite = await dialog.showMessageBox(dialogParent(), {
          type: 'warning', message: localized('The remote file changed after you opened it.'),
          detail: path.posix.basename(target),
          buttons: [localized('Keep Local Copy'), localized('Overwrite Remote File')], defaultId: 0, cancelId: 0,
        });
        if (overwrite.response !== 1) {
          shell.showItemInFolder(local);
          return { savedLocalPath: local, uploadStatus: 'remote-changed' };
        }
        // The user chose to overwrite, so the check uses the current remote version and the replace prompt is not asked again.
        expectedDestination = current ? { size: current.size, modifiedAt: current.mtime * 1000 } : { absent: true };
        uploadPolicy = 'replace';
      }
      const uploaded = await upload(channel, local, target, 0, undefined, undefined, expectedDestination, uploadPolicy);
      if (uploaded?.status !== 'completed') {
        shell.showItemInFolder(local);
        return { savedLocalPath: local, uploadStatus: uploaded?.status || 'failed' };
      }
      preserve = false;
    } catch (error) {
      if (!preserve) throw error;
      await dialog.showMessageBox(dialogParent(), {
        type: 'warning', message: localized('The remote file was not updated.'),
        detail: `${error.message}\n\n${localized('Your edited copy is saved at:')}\n${local}`,
        buttons: [localized('Reveal Copy')],
      }).then(() => shell.showItemInFolder(local)).catch(() => {});
      throw error;
    } finally {
      if (!preserve) await fs.rm(directory, { recursive: true, force: true });
    }
  } else if (action === 'info') {
    const attributes = await sftpCall(channel, 'lstat', target);
    const kind = attributes.isDirectory() ? localized('Folder') : attributes.isSymbolicLink() ? localized('Link') : localized('File');
    await dialog.showMessageBox(dialogParent(), {
      type: 'info', message: path.posix.basename(target),
      detail: `${kind}\n${attributes.size !== undefined ? `${localized('Size')}: ${attributes.size} ${localized('bytes')}\n` : ''}${localized('Permissions')}: ${(attributes.mode & 0o777).toString(8).padStart(3, '0')}\n${attributes.uid !== undefined ? `${localized('Owner')}: ${attributes.uid}:${attributes.gid}\n` : ''}${localized('Modified')}: ${attributes.mtime ? new Date(attributes.mtime * 1000).toLocaleString() : '—'}\n${localized('Path')}: ${target}`,
      buttons: [localized('OK')],
    });
  } else if (action === 'mkdir' || action === 'rename') {
    if (!validName(name) || !name.trim()) throw Error('Invalid name.');
    if (action === 'mkdir') await sftpCall(channel, 'mkdir', path.posix.join(target, name));
    else await sftpCall(channel, 'rename', target, path.posix.join(path.posix.dirname(target), name));
  } else if (action === 'delete') {
    const attributes = await sftpCall(channel, 'lstat', target);
    const result = await dialog.showMessageBox(dialogParent(), {
      type: 'warning', message: localized('Delete remote item?'), detail: target,
      buttons: [localized('Cancel'), localized('Delete')], defaultId: 0, cancelId: 0,
    });
    if (result.response === 1) await sftpCall(channel, attributes.isDirectory() ? 'rmdir' : 'unlink', target);
  } else if (action === 'delete-many') {
    // Several items of one folder: one confirmation for the whole list, then each item in turn. Failures are reported together.
    if (!Array.isArray(name) || !name.length || !name.every(item => validName(item))) throw Error('Invalid name.');
    const targets = name.map(item => path.posix.join(target, item));
    const result = await dialog.showMessageBox(dialogParent(), {
      type: 'warning', message: localized('Delete {count} remote items?').replace('{count}', String(targets.length)), detail: targets.join('\n'),
      buttons: [localized('Cancel'), localized('Delete')], defaultId: 0, cancelId: 0,
    });
    if (result.response !== 1) return;
    const failed = [];
    for (const item of targets) {
      try {
        const attributes = await sftpCall(channel, 'lstat', item);
        await sftpCall(channel, attributes.isDirectory() ? 'rmdir' : 'unlink', item);
      } catch (error) { failed.push(`${path.posix.basename(item)}: ${error.message}`); }
    }
    if (failed.length) throw Error(`Could not delete ${failed.length} of ${targets.length} items.\n${failed.join('\n')}`);
  } else throw Error('Unsupported SFTP action.');
});

// Every shortcut the app acts on. The menu only displays these; before-input-event performs them, in every window.
const shortcutCatalog = [
  { id: 'new-host', label: 'New Host', accel: 'CmdOrCtrl+N', scope: 'app', menu: 'File' },
  { id: 'new-window', label: 'New Window', accel: 'CmdOrCtrl+Shift+N', scope: 'app', menu: 'File' },
  { id: 'local', label: 'Local Shell', accel: 'CmdOrCtrl+T', scope: 'app', menu: 'File' },
  { id: 'open-switcher', label: 'Switch Session…', accel: 'CmdOrCtrl+Shift+O', scope: 'app', menu: 'File' },
  { id: 'close-tab', label: 'Close Tab', accel: 'CmdOrCtrl+W', scope: 'app', menu: 'File' },
  // Restarts the focused SSH or SFTP pane. The File menu item is enabled only while a remote pane is focused.
  { id: 'force-reconnect', label: 'Force Reconnect', accel: 'CmdOrCtrl+Shift+R', scope: 'app', menu: 'File' },
  { id: 'preferences', label: 'Preferences…', accel: 'CmdOrCtrl+,', scope: 'app', menu: 'App' },
  { id: 'snippets', label: 'Snippets', accel: 'CmdOrCtrl+P', scope: 'terminal', menu: 'Terminal' },
  { id: 'snippets-alt', label: 'Snippets (alternate key)', accel: 'CmdOrCtrl+Shift+P', scope: 'terminal' },
  { id: 'triggers', label: 'Terminal Triggers', accel: '', scope: 'terminal', menu: 'Terminal' },
  { id: 'find', label: 'Find', accel: 'CmdOrCtrl+F', scope: 'terminal', menu: 'Terminal' },
  { id: 'split', label: 'Split Right', accel: 'CmdOrCtrl+D', scope: 'terminal', menu: 'Terminal' },
  { id: 'split-down', label: 'Split Down', accel: 'CmdOrCtrl+Shift+D', scope: 'terminal', menu: 'Terminal' },
  { id: 'clear', label: 'Clear Buffer', accel: 'CmdOrCtrl+K', scope: 'terminal', menu: 'Terminal' },
  // A second key for Clear Buffer. It has no default, so it does nothing until the user records one in Settings.
  { id: 'clear-alt', label: 'Clear Buffer (alternate key)', accel: '', scope: 'terminal' },
  { id: 'zoom-in', label: 'Increase Font Size', accel: 'CmdOrCtrl+=', scope: 'terminal', menu: 'Terminal' },
  { id: 'zoom-out', label: 'Decrease Font Size', accel: 'CmdOrCtrl+-', scope: 'terminal', menu: 'Terminal' },
  { id: 'zoom-reset', label: 'Reset Font Size', accel: 'CmdOrCtrl+0', scope: 'terminal', menu: 'Terminal' },
];
const shortcutById = new Map(shortcutCatalog.map(item => [item.id, item]));
// Fixed: shown in Settings, never rebound. The renderer handles copy and paste itself.
const fixedShortcuts = [['Copy selection', 'CmdOrCtrl+C'], ['Paste', 'CmdOrCtrl+V'],
  ['Previous prompt mark', 'CmdOrCtrl+Alt+Up'], ['Next prompt mark', 'CmdOrCtrl+Alt+Down']];
// macOS keeps these for itself; the app refuses to take them.
const reservedAccelerators = ['CmdOrCtrl+Q', 'CmdOrCtrl+H', 'CmdOrCtrl+M', 'CmdOrCtrl+Tab', 'CmdOrCtrl+Space', 'Control+Space',
  'CmdOrCtrl+`', 'CmdOrCtrl+Shift+3', 'CmdOrCtrl+Shift+4', 'CmdOrCtrl+Shift+5'];
// Editing shortcuts can be rebound only after a warning in Settings.
const editingAccelerators = ['CmdOrCtrl+C', 'CmdOrCtrl+V', 'CmdOrCtrl+X', 'CmdOrCtrl+Z', 'CmdOrCtrl+A', 'CmdOrCtrl+S'];
let shortcutCapture = false;
let keyLog = [];
const keyNames = { Equal: '=', Minus: '-', Comma: ',', Period: '.', Slash: '/', Backquote: '`', NumpadAdd: '=', NumpadSubtract: '-', Digit0: '0' };
function parseAccelerator(accel) {
  const parts = String(accel || '').split('+').filter(Boolean);
  const key = parts.pop() || '';
  return { meta: parts.some(part => ['CmdOrCtrl', 'Command', 'Cmd'].includes(part)), control: parts.includes('Control'),
    alt: parts.includes('Alt'), shift: parts.includes('Shift'), key };
}
function normalizeAccelerator(accel) {
  if (!accel) return '';
  const parsed = parseAccelerator(accel);
  const key = /^[a-z]$/i.test(parsed.key) ? parsed.key.toUpperCase() : parsed.key;
  return [parsed.meta && 'CmdOrCtrl', parsed.control && 'Control', parsed.alt && 'Alt', parsed.shift && 'Shift', key].filter(Boolean).join('+');
}
function effectiveShortcut(id) {
  const item = shortcutById.get(id);
  if (!item) return '';
  const custom = state.shortcuts?.[id];
  return custom === undefined ? item.accel : custom;
}
// A Latin character wins, so Dvorak, Colemak, AZERTY and German layouts keep their own letters and symbols.
// Non-Latin input sources (Korean, Japanese, Russian) report a non-Latin key, so the physical key is used instead.
function keyOfInput(input) {
  const typed = /^[\x21-\x7e]$/.test(input.key) ? input.key.toLowerCase() : '';
  const physical = input.code?.startsWith('Key') ? input.code.slice(3).toLowerCase() : (keyNames[input.code] || '');
  const key = typed || physical;
  return ({ '+': '=', _: '-' })[key] || key;
}
function matchAccelerator(input, accel) {
  if (input.type !== 'keyDown' || !accel) return false;
  const want = parseAccelerator(accel);
  if (windows && want.meta) { want.meta = false; want.control = true; }
  if (input.meta !== want.meta || input.control !== want.control || input.alt !== want.alt) return false;
  // Shift matters for letters and digits only: ⌘+ arrives as ⌘⇧= on many layouts.
  if (/^[a-z0-9]$/i.test(want.key) && input.shift !== want.shift) return false;
  return keyOfInput(input) === want.key.toLowerCase();
}
function recordKey(input) {
  if (!state.keyDiagnostics || !(input.meta || input.control)) return;
  keyLog.push(JSON.stringify({ time: new Date().toISOString(), key: input.key, code: input.code, meta: input.meta,
    shift: input.shift, control: input.control, alt: input.alt, repeat: input.isAutoRepeat }));
  if (keyLog.length > 200) keyLog = keyLog.slice(-200);
  fs.mkdir(path.join(app.getPath('userData'), 'logs'), { recursive: true })
    .then(() => fs.writeFile(path.join(app.getPath('userData'), 'logs', 'keys.log'), keyLog.join('\n') + '\n', { mode: 0o600 }))
    .catch(() => {});
}
const fileShortcuts = shortcutCatalog.filter(item => item.menu === 'File').map(item => [item.label, item.accel, item.id]);
const terminalShortcuts = shortcutCatalog.filter(item => item.menu === 'Terminal').map(item => [item.label, item.accel, item.id]);
const preferencesShortcut = ['Preferences…', 'CmdOrCtrl+,', 'preferences'];
handle('keyboard-shortcuts', () => {
  const row = item => ({ id: item.id, label: item.label, accelerator: effectiveShortcut(item.id), defaultAccelerator: item.accel,
    editable: true, custom: state.shortcuts?.[item.id] !== undefined });
  return [
    { title: 'App', shortcuts: shortcutCatalog.filter(item => item.scope === 'app').map(row) },
    { title: 'Terminal', shortcuts: [...shortcutCatalog.filter(item => item.scope === 'terminal').map(row),
      ...fixedShortcuts.map(([label, accelerator]) => ({ label, accelerator, editable: false }))] },
  ];
});
handle('shortcut-set', (id, accelerator, options) => {
  const item = shortcutById.get(id);
  if (!item) throw Error('Unknown shortcut.');
  const next = normalizeAccelerator(typeof accelerator === 'string' ? accelerator : '');
  const choice = options && typeof options === 'object' ? options : {};
  if (next) {
    const parsed = parseAccelerator(next);
    const functionKey = /^F([1-9]|1[0-9])$/.test(parsed.key);
    if (!functionKey && !(parsed.meta || parsed.control || parsed.alt)) throw Error('A shortcut needs a modifier key.');
    if (!parsed.key || (parsed.key.length > 1 && !functionKey && !['Up', 'Down', 'Left', 'Right'].includes(parsed.key))) throw Error('This key cannot be used.');
    if (reservedAccelerators.map(normalizeAccelerator).includes(next)) throw Error('macOS reserves this shortcut.');
    // The main window runs the first matching shortcut whatever its scope, so every shortcut is compared.
    const fixed = fixedShortcuts.find(([, accel]) => normalizeAccelerator(accel) === next);
    if (fixed) throw Error(`FIXED:${fixed[0]}`);
    if (editingAccelerators.map(normalizeAccelerator).includes(next) && choice.allowEditing !== true) throw Error('EDITING');
    const other = shortcutCatalog.find(entry => entry.id !== id && normalizeAccelerator(effectiveShortcut(entry.id)) === next);
    if (other && choice.replace !== true) throw Error(`CONFLICT:${other.id}`);
    return updateState(change => {
      change.shortcuts ??= {};
      if (other) change.shortcuts[other.id] = '';
      change.shortcuts[id] = next;
    }).then(() => buildApplicationMenu());
  }
  return updateState(change => { change.shortcuts ??= {}; change.shortcuts[id] = ''; }).then(() => buildApplicationMenu());
});
handle('shortcut-reset', (id) => updateState(change => {
  if (id === '*') delete change.shortcuts;
  else if (change.shortcuts && shortcutById.has(id)) delete change.shortcuts[id];
}).then(() => buildApplicationMenu()));
handle('shortcut-capture', enabled => { shortcutCapture = enabled === true; });
handle('shortcut-diagnostics', async enabled => {
  if (typeof enabled === 'boolean') await updateState(change => { change.keyDiagnostics = enabled; });
  return { enabled: state.keyDiagnostics === true, lines: keyLog.slice(-200) };
});

function buildApplicationMenu() {
  const updateMenu = updater ? [
    { label: localized('Check for Updates…'), click: checkForUpdates },
    { id: 'automatic-updates', label: localized(windows ? 'Download updates automatically' : 'Install Updates Automatically'), type: 'checkbox', checked: updater.automatic(), enabled: !windows || updater.status().installed,
      click: item => setAutomaticUpdates(item.checked).catch(() => { item.checked = updater.automatic(); }) },
    { type: 'separator' },
  ] : [];
  // Catalog shortcuts are displayed from the user's settings; before-input-event performs them.
  const command = (label, accelerator, id) => {
    const shown = shortcutById.has(id) ? effectiveShortcut(id) : accelerator;
    return { id, label: localized(label), ...(shown && { accelerator: shown }), ...(shortcutById.has(id) && { registerAccelerator: false }),
      ...(id === 'force-reconnect' && { enabled: remotePaneFocusWindows.has(BrowserWindow.getFocusedWindow()) }),
      click: () => runCommand(primaryWindow(), id) };
  };
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: app.name, submenu: [
      { label: localized('About PromeFTP'), click: () => openPreferences('about') },
      command(...preferencesShortcut),
      ...updateMenu,
      {
        label: localized('Support Development…'),
        click: () => openSponsors().catch(error => dialog.showErrorBox(app.name, error.message)),
      },
      { role: 'services' }, { type: 'separator' },
      { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' },
    ] },
    { label: localized('File'), submenu: fileShortcuts.map(args => command(...args)) },
    { role: 'editMenu', label: localized('Edit') },
    { label: localized('Terminal'), submenu: [
      ...terminalShortcuts.map(args => command(...args)),

    ] },
    { role: 'windowMenu', label: localized('Window') },
  ]));
  // Right-clicking the Dock icon offers New Window, the same command as File > New Window.
  if (process.platform === 'darwin') app.dock.setMenu(Menu.buildFromTemplate([
    { label: localized('New Window'), click: () => runCommand(undefined, 'new-window') },
  ]));
}
// Windows whose focused pane is an SSH or SFTP pane. The renderer reports it; the menu follows the focused window.
const remotePaneFocusWindows = new Set();
function refreshForceReconnectItem() {
  const enabled = remotePaneFocusWindows.has(BrowserWindow.getFocusedWindow());
  const item = Menu.getApplicationMenu()?.getMenuItemById('force-reconnect');
  if (item) item.enabled = enabled;
}
handle('remote-pane-focus', enabled => {
  const owner = requestWindow();
  if (enabled === true) remotePaneFocusWindows.add(owner);
  else remotePaneFocusWindows.delete(owner);
  refreshForceReconnectItem();
});

function getAgent() {
  if (!agent) throw Error(agentStartupError || 'Agent integration is unavailable.');
  return agent;
}
// Resolves to 'session' when the user allows this command and every later command of this agent session without asking,
// true when only this command is allowed, and false when it is denied. The agent session keeps that choice in memory only.
// approvalSignal closes the dialog when the agent request gives up waiting for the answer.
function approveAgentCommand(session, command, profile, client, approvalSignal) {
  const endpoint = session.endpoint || '';
  const resolvedHost = /^hostname (.+)$/m.exec(endpoint)?.[1] || profile.host;
  const resolvedUser = /^user (.+)$/m.exec(endpoint)?.[1] || profile.username || os.userInfo().username;
  const resolvedPort = /^port (.+)$/m.exec(endpoint)?.[1] || String(profile.port || 22);
  const jumpHost = /^proxyjump (.+)$/m.exec(endpoint)?.[1];
  return dialog.showMessageBox(preferencesWindow || primaryWindow(), {
    type: 'warning', message: localized('Allow this SSH command?'),
    detail: [String(client).replace(/[\p{C}]/gu, ''), `${localized('Bookmark')}: ${profile.label || profile.host}`,
      `${localized('SSH target')}: ${resolvedUser}@${resolvedHost}:${resolvedPort}`,
      ...(jumpHost && jumpHost !== 'none' ? [`${localized('Jump host')}: ${jumpHost}`] : []),
      '', command].join('\n'),
    buttons: [localized('Deny'), localized('Run Command'), localized('Always Allow This Session')],
    defaultId: 0, cancelId: 0, noLink: true,
    signal: approvalSignal ? AbortSignal.any([session.controller.signal, approvalSignal]) : session.controller.signal,
  }).then(({ response }) => (response === 2 ? 'session' : response === 1));
}
function agentKnownHostsPath() {
  return path.join(app.getPath('userData'), 'agent', 'known_hosts');
}
// Asks the user before an agent connection trusts a host key the app has not trusted. Requests for the same host and
// fingerprint share one dialog. The dialog closes only when every request waiting on it has been aborted, and each
// request leaves by its own signal. A dialog that is not answered in 60 seconds counts as declined.
const agentHostKeyDialogs = new Map();
function confirmAgentHostKey({ profile: bookmark, host, fingerprint, previous, source, endpoint, signal }) {
  if (signal?.aborted) return Promise.resolve(false);
  const key = host + '\n' + fingerprint;
  let shared = agentHostKeyDialogs.get(key);
  if (!shared) {
    const controller = new AbortController();
    shared = { controller, waiting: 0, result: null };
    shared.result = (async () => {
      const target = /^hostname (.+)$/m.exec(endpoint || '')?.[1] || bookmark.host;
      const user = /^user (.+)$/m.exec(endpoint || '')?.[1];
      const port = /^port (.+)$/m.exec(endpoint || '')?.[1] || String(bookmark.port || 22);
      const { response } = await dialog.showMessageBox(preferencesWindow || primaryWindow(), {
        type: 'warning', message: localized(previous ? 'The server host key changed' : 'Verify SSH host key'),
        detail: [`${localized('Bookmark')}: ${bookmark.label || bookmark.host}`,
          `${localized('SSH target')}: ${user ? user + '@' : ''}${target}:${port}`,
          `${localized('New fingerprint')}: ${fingerprint}`,
          ...(previous ? [`${localized('Previous fingerprint')}: ${previous}`] : []),
          ...(source ? [`${localized('Source')}: ${{ app: 'PromeFTP', agent: 'PromeFTP (agent)', user_known_hosts: '~/.ssh/known_hosts' }[source] || source}`] : []),
          '', localized('Trust this key only after you verify its fingerprint with the server administrator.')].join('\n'),
        buttons: [localized('Cancel'), localized('Trust and Connect')], defaultId: 0, cancelId: 0, noLink: true,
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]),
      });
      if (response !== 1) return false;
      await updateState(next => {
        (next.trustedHostKeys ??= {})['host:' + host] = fingerprint;
      });
      return true;
    })().finally(() => { if (agentHostKeyDialogs.get(key) === shared) agentHostKeyDialogs.delete(key); });
    agentHostKeyDialogs.set(key, shared);
  }
  const entry = shared;
  entry.waiting++;
  return new Promise(resolve => {
    let left = false;
    const leave = () => {
      if (left) return;
      left = true;
      signal?.removeEventListener('abort', onAbort);
      entry.waiting--;
    };
    function onAbort() {
      leave();
      if (entry.waiting === 0) {
        if (agentHostKeyDialogs.get(key) === entry) agentHostKeyDialogs.delete(key);
        entry.controller.abort();
      }
      resolve(false);
    }
    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener('abort', onAbort, { once: true });
    entry.result.then(result => { leave(); resolve(result); }, () => { leave(); resolve(false); });
  });
}
// Automatic trust from an agent grant. It is stored in the agent's own state, never in the app's trusted host keys.
function trustAgentHostKey(host, fingerprint) {
  return updateState(next => {
    (((next.agent ??= {}).trustedHostKeys ??= {})['host:' + host] = fingerprint);
  });
}
async function initializeAgent() {
  const directory = path.join(app.getPath('userData'), 'agent');
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  // Earlier versions kept an agent known_hosts file. Each connection now has its own, so the old file is removed.
  await Promise.all(['', '.old'].map(suffix => fs.rm(agentKnownHostsPath() + suffix, { force: true })));
  agentTransport = createTransport({
    directory, state: () => state, readAnswer, validAuthAnswer, matchesGlobalPattern, snippetScope,
    approve: approveAgentCommand, profile, userKnownHosts: path.join(os.homedir(), '.ssh', 'known_hosts'),
    confirmHostKey: confirmAgentHostKey, trustHostKey: trustAgentHostKey, otp: agentOtp,
  });
  agent = await createAgentService({
    directory, state: () => state, profiles: () => state.profiles, transport: agentTransport, sftpCall,
    save: change => updateState(next => change(next.agent ??= {})),
    busy: count => { agentConnections = count; syncUpdateBusy(); },
    onPrompt: () => openPreferences('agent'),
    onView: onAgentView,
  });
  // Not awaited: the app keeps starting while the socket is busy, for example just after an update when the old
  // process still holds it. The preferences window shows the offline state and offers a retry.
  if (state.agent?.enabled) startAgentListening();
}
// Tries to listen again while the socket is busy (10 tries, one second apart). A socket that is not safe to use is
// not retried, since the same answer comes back.
async function startAgentListening(attempts = 10, delayMs = 1000) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    try { await agent.listen(); return true; }
    catch (error) {
      if (!state.agent?.enabled || error.agentCode === 'UNSAFE_SOCKET') return false;
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }
  }
  return false;
}
let detectedAgents;
handle('agent-diagnostic', id => getAgent().diagnostic(typeof id === 'string' ? id : ''));
// Whether the server's host key is trusted: by the app, by an agent grant, or by a known_hosts file on this Mac.
async function profileTrusted(p) {
  const key = (p.port && Number(p.port) !== 22 ? `[${p.host}]:${p.port}` : p.host).toLowerCase();
  if (state.trustedHostKeys?.['host:' + key] || state.agent?.trustedHostKeys?.['host:' + key]) return true;
  const files = [path.join(os.homedir(), '.ssh', 'known_hosts'), '/etc/ssh/ssh_known_hosts'];
  return (await Promise.all(files.map(file => openssh.knownHostFingerprints(file, key).catch(() => []))))
    .some(fingerprints => fingerprints.length > 0);
}
handle('agent-info', async () => {
  // Saved authentication also needs these two global switches. The preferences window explains it when they are off.
  const savedAuthReady = state.useStoredAuthOnConnect !== false && state.useSavedRepliesAutomatically !== false;
  // Startup can fail before the service exists. The window still opens and shows the offline state.
  if (!agent) return { enabled: state.agent?.enabled === true, online: false, offlineReason: 'STARTUP_FAILED', days: 30,
    clients: [], profiles: [], bookmarkFolders: [], prompts: [], targets: [], skills: [], hasSavedToken: false, cli: null, savedAuthReady, unavailable: true };
  const info = agent.info();
  return { ...info, savedAuthReady, bookmarkFolders: [...bookmarkFolderNames(state)], profiles: await Promise.all(info.profiles.map(async p => ({ ...p,
    trusted: await profileTrusted(p),
    ...(!p.eligible && { reason: agentTransport.eligibilityReason(state.profiles.find(entry => entry.id === p.id)) }),
    ...(p.eligible && agentTransport.catalog(state.profiles.find(entry => entry.id === p.id))),
  }))), targets: await (detectedAgents ??= detectAgents(app.getPath('home'))),
    skills: Object.values(state.agent?.skills || {}),
    hasSavedToken: await fs.access(agentSkillTokenPath()).then(() => true, () => false),
    cli: process.defaultApp ? null : path.join(path.dirname(process.execPath), windows ? 'bin/promeftp.exe' : 'promeftp') };
});
handle('agent-enable', enabled => getAgent().enable(enabled));
handle('agent-register', async name => {
  const { response } = await dialog.showMessageBox(preferencesWindow || primaryWindow(), {
    message: localized('Register an agent client?'), buttons: [localized('Cancel'), localized('Register')], defaultId: 0, cancelId: 0,
  });
  if (response !== 1) return null;
  const { id, token } = await getAgent().register(name);
  return { id, token };
});
const agentSkillTokenPath = () => path.join(app.getPath('userData'), 'agent', 'skill-token.json');
handle('agent-save-token', async (clientId, token) => {
  if (typeof clientId !== 'string' || typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw Error('Invalid agent token.');
  const client = state.agent?.clients?.find(entry => entry.id === clientId);
  const digest = createHash('sha256').update(token).digest('hex');
  if (!client || client.digest !== digest) throw Error('This token does not match the selected client.');
  const directory = path.dirname(agentSkillTokenPath());
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const directoryInfo = await fs.lstat(directory);
  if (!directoryInfo.isDirectory() || (!windows && directoryInfo.uid !== process.getuid())) throw Error('Unsafe agent token directory.');
  if (!windows) await fs.chmod(directory, 0o700);
  const target = agentSkillTokenPath();
  const temp = `${target}.${randomUUID()}.tmp`;
  try {
    let data = { clientId, token };
    if (windows) {
      const encrypted = await new Promise((resolve, reject) => {
        const cli = execFile(path.join(path.dirname(process.execPath), 'bin/promeftp.exe'), ['--protect-token'],
          { windowsHide: true, timeout: 5000 }, (error, output) => error ? reject(error) : resolve(output));
        cli.stdin.on('error', reject);
        cli.stdin.end(token);
      });
      data = { clientId, protected: JSON.parse(encrypted) };
    }
    await fs.writeFile(temp, JSON.stringify(data), { flag: 'wx', mode: 0o600 });
    await fs.chmod(temp, 0o600);
    await fs.rename(temp, target);
  } catch (error) { await fs.rm(temp, { force: true }); throw error; }
  return true;
});
handle('agent-clear-token', async () => { await fs.rm(agentSkillTokenPath(), { force: true }); return true; });
handle('agent-revoke', async id => {
  await getAgent().revoke(id);
  try {
    const saved = JSON.parse(await fs.readFile(agentSkillTokenPath(), 'utf8'));
    if (saved.clientId === id) await fs.rm(agentSkillTokenPath(), { force: true });
  } catch (error) { if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error; }
});
handle('agent-grant', (client, profileId, grant) => getAgent().grant(client, profileId, grant));
handle('agent-folder-grant', (client, folder, grant) => getAgent().setFolderGrant(client, folder, grant));
handle('agent-grant-bulk', (client, ids, grant) => {
  if (!Array.isArray(ids) || ids.length > 200 || ids.some(id => typeof id !== 'string')) throw Error('Invalid bookmark list.');
  return getAgent().grantMany(client, ids, grant);
});
handle('agent-answer', (session, id, value) => getAgent().answer(session, id, value));
handle('agent-history', filter => historyOf(agent, filter));
handle('agent-retention', days => getAgent().retention(days));
handle('agent-export', async (filter, includePaths) => {
  const service = getAgent();
  const { canceled, filePath } = await dialog.showSaveDialog(preferencesWindow || primaryWindow(), {
    defaultPath: 'PromeFTP-agent-activity.json', filters: [{ name: 'JSON', extensions: ['json'] }],
  });
  if (canceled) return;
  const rows = service.history(filter, 50000).map(row => {
    if (includePaths !== true && row.operation.startsWith('sftp.')) row.detail = null;
    return row;
  });
  service.audit({ operation: 'history.export', result: 'allowed' });
  await fs.writeFile(filePath, JSON.stringify(rows, null, 2), { mode: 0o600 });
  service.audit({ operation: 'history.export', result: 'success' });
});

let skillQueue = Promise.resolve();
function installAgentSkill(options, base) {
  const run = skillQueue.then(async () => {
    const { target, action, project, automatic } = options;
    const service = getAgent();
    const resolved = await fs.realpath(base);
    const key = createHash('sha256').update(JSON.stringify([target, project === true, resolved])).digest('hex');
    const receipt = state.agent?.skills?.[key];
    const event = { operation: 'skill.' + action, detail: JSON.stringify({ target, scope: project ? 'project' : 'user',
      ...(project && { project: path.basename(resolved) }), previous: receipt?.version }) };
    service.audit({ ...event, result: 'allowed' });
    try {
      const installed = await manageSkill({ target, action, base: resolved, project: project === true,
        appVersion: app.getVersion(), publicKey: (await fs.readFile(path.join(__dirname, '../../updates/public-key.txt'), 'utf8')).trim(), receipt });
      await updateState(next => {
        const skills = (next.agent ??= {}).skills ??= {};
        if (installed.removed) delete skills[key];
        else skills[key] = { ...installed, target, base: resolved, project: project === true, automatic: automatic === true };
      });
      service.audit({ ...event, result: 'success', detail: JSON.stringify({ ...JSON.parse(event.detail), version: installed.version }) });
      return installed;
    } catch (error) {
      service.audit({ ...event, result: 'failed', reason: error.agentCode || 'SKILL_INSTALL_FAILED' });
      throw error;
    }
  });
  skillQueue = run.catch(() => {});
  return run;
}
handle('agent-skill', async options => {
  if (!options || !Object.hasOwn(agentTargets, options.target) || !['install', 'remove'].includes(options.action)) throw Error('Invalid skill request.');
  let base = app.getPath('home');
  if (options.project) {
    const result = await dialog.showOpenDialog(preferencesWindow || primaryWindow(), {
      title: 'Choose skill project', properties: ['openDirectory', 'showHiddenFiles'],
    });
    if (result.canceled) return null;
    [base] = result.filePaths;
  }
  return installAgentSkill(options, base);
});

// Commands the main process runs itself; every other command goes to the renderer of `target`.
function runCommand(target, id) {
  if (id === 'new-window') { createMainWindow().catch(error => dialog.showErrorBox(app.name, error.message)); return; }
  if (!target) return;
  target.webContents.send('command', id);
  target.focus();
}
// Ends the sessions and agent tabs of a closed main window, as closing each tab would.
function closeWindowSessions(owner) {
  for (const id of ownedBy(sessions, owner)) {
    const record = sessions.get(id);
    clearPendingLineTimers(record);
    sessions.delete(id);
    for (const pending of record.hostKeyDialogs.values()) pending.abort();
    record.connection?.close();
  }
  for (const id of ownedBy(agentViews, owner)) {
    const view = agentViews.get(id);
    agentViews.delete(id);
    view.shell?.close();
    agent?.closeFromUser(view.session);
  }
  syncUpdateBusy();
}
async function createMainWindow() {
  const from = primaryWindow();
  const created = new BrowserWindow({
    width: 1200, height: 760, minWidth: 800, minHeight: 530, ...cascadeBounds(from?.getBounds()),
    ...(windows ? { backgroundColor: '#161a20' } : {
      titleBarStyle: 'hidden', trafficLightPosition: { x: 16, y: 17 },
      transparent: true, backgroundColor: '#00000000',
    }),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true },
  });
  mainWindows.add(created);
  created.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  created.webContents.on('before-input-event', (event, input) => {
    recordKey(input);
    if (shortcutCapture || input.type !== 'keyDown') return;
    const item = shortcutCatalog.find(entry => matchAccelerator(input, effectiveShortcut(entry.id)));
    if (!item) return;
    event.preventDefault();
    runCommand(created, item.id);
  });
  created.webContents.on('will-navigate', event => event.preventDefault());
  created.on('focus', () => { mainWindows.focused(created); refreshForceReconnectItem(); });
  created.on('close', () => { if (mainWindows.size <= 1) preferencesWindow?.close(); });
  created.on('closed', () => {
    mainWindows.remove(created);
    closeWindowSessions(created);
    releaseWorkspaceAutoUpdates(created);
    remotePaneFocusWindows.delete(created);
  });
  await created.loadFile('src/renderer/index.html');
  return created;
}

// Opens a new window that restores the given tab. The renderer closes the original tab once this resolves.
handle('open-tabs-window', async (tabs, layout = {}) => {
  const fields = workspaceLayout(tabs, layout);
  const created = await createMainWindow();
  created.webContents.send('restore-tabs', fields);
  return true;
});

// Set once the first window has opened; a relaunch during startup does not open a second one.
let windowsReady = false;
app.setName('PromeFTP');
if (windows && !app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', path.join(app.getPath('appData'), 'PromeFTP'));
if (!app.requestSingleInstanceLock()) app.quit();
else fs.rm(dragStagingRoot(), { recursive: true, force: true }).catch(() => {});
// Opening PromeFTP again while it runs opens another window.
app.on('second-instance', () => {
  if (windowsReady) runCommand(undefined, 'new-window');
  else primaryWindow()?.focus();
});
// Clicking the Dock icon with no window open opens one.
app.on('activate', () => {
  if (windowsReady && !mainWindows.size) runCommand(undefined, 'new-window');
});
app.whenReady().then(async () => {
  try {
    state = windows ? JSON.parse(safeStorage.decryptString(await fs.readFile(statePath())))
      : JSON.parse(await fs.readFile(statePath(), 'utf8'));
    state.snippets ??= [];
    state.sftpPathFavorites ??= [];
    state.workspaces ??= [];
    state.comparePresets ??= [];
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    state = { profiles: [], snippets: [], workspaces: [], sftpPathFavorites: [], comparePresets: [] };
  }
  await transferQueue.start();
  if (['system', 'light', 'dark'].includes(state.appearance)) nativeTheme.themeSource = state.appearance;
  const bridge = path.join(process.resourcesPath, '..', 'Frameworks', 'PromeFTPUpdate.node');
  if (windows && app.isPackaged) {
    const local = process.env.LOCALAPPDATA;
    const installed = Boolean(local && path.resolve(process.execPath).toLowerCase() === path.join(local, 'Programs', 'PromeFTP', 'PromeFTP.exe').toLowerCase());
    const parent = () => BrowserWindow.getFocusedWindow() || primaryWindow();
    updater = require('../platform/windows-update.cjs').createUpdater({
      current: app.getVersion(), publicKey: (await fs.readFile(path.join(__dirname,'../../updates/public-key.txt'),'utf8')).trim(),
      cache: path.join(local || app.getPath('userData'),'PromeFTP','Updates'), installed,
      enabled: installed && state.windowsAutoUpdate !== false,
      persist: value => updateState(next => { next.windowsAutoUpdate = value; }),
      quit: () => app.quit(),
      notify: (message, detail = '') => dialog.showMessageBox(parent(), {type:'info', message:localized(message), detail}),
      prompt: async (version, portable) => {
        const result = await dialog.showMessageBox(parent(), {
          type:'info', message: app.name + ' ' + version,
          detail: localized(portable ? 'Download the new ZIP and replace the extracted folder.' : 'The update is verified. Quit PromeFTP, install and restart?'),
          buttons:[localized('Later'),localized(portable ? 'Download' : 'Install and restart')], defaultId:1,cancelId:0,
        });
        if (result.response === 1 && portable) await shell.openExternal('https://github.com/PROMLEE/promeftp/releases/tag/v'+version);
        return result.response === 1 && !portable;
      },
    });
    syncUpdateBusy();
  }
  if (!windows && existsSync(bridge)) {
    updater = require(bridge);
    updater.start();
  }
  buildApplicationMenu();
  await initializeAgent().catch(error => { agentStartupError = error.agentCode || 'Could not start agent integration.'; });
  await initializeCloudSync();
  await createMainWindow();
  windowsReady = true;
  if (windows) updater?.start();
  const refreshSkills = () => {
    for (const skill of Object.values(state.agent?.skills || {})) {
      if (skill.automatic) installAgentSkill({ ...skill, action: 'install' }, skill.base).catch(() => {});
    }
  };
  setTimeout(refreshSkills, 60_000).unref();
  setInterval(refreshSkills, 24 * 60 * 60_000).unref();
}).catch(error => {
  dialog.showErrorBox('PromeFTP', error.message);
  app.exit(1);
});
let waitingForTransfersBeforeQuit = false;
let cloudQuitAttempted = false;
// Set once the user confirms quitting while sessions are open, so the quit that follows does not ask again.
let quitConfirmed = false;
let quitPromptOpen = false;
// Sessions and agent tabs that quitting would close.
const openSessionCount = () => sessions.size + agentViews.size;
async function confirmQuitWithSessions() {
  const count = openSessionCount();
  const { response } = await dialog.showMessageBox(primaryWindow(), {
    type: 'warning', message: localized('Quit with open sessions?'),
    detail: `${localized('Sessions')}: ${count}\n${localized('Quitting closes every open session and agent tab.')}`,
    buttons: [localized('Cancel'), localized('Quit')], defaultId: 0, cancelId: 0,
  });
  return response === 1;
}
app.on('before-quit', event => {
  if (waitingForTransfersBeforeQuit) return;
  if (!quitConfirmed && openSessionCount() > 0) {
    event.preventDefault();
    if (quitPromptOpen) return;
    quitPromptOpen = true;
    confirmQuitWithSessions().catch(() => false).then(confirmed => {
      quitPromptOpen = false;
      if (!confirmed) return;
      quitConfirmed = true;
      app.quit();
    });
    return;
  }
  if (!cloudQuitAttempted) {
    cloudQuitAttempted = true;
    const flush = cloudSync?.flush();
    if (flush) {
      event.preventDefault();
      // A provider may be offline. Local edits survive and will sync on the next launch.
      Promise.race([flush, new Promise(resolve => setTimeout(resolve, 3000))]).catch(() => {}).finally(() => app.quit());
      return;
    }
  }
  if (!queuedTransferBusy) { agent?.stop(); return; }
  event.preventDefault(); waitingForTransfersBeforeQuit = true; agent?.stop();
  Promise.resolve(transferQueue?.stop()).finally(() => app.quit());
});
app.on('will-quit', () => {
  if (windows) updater?.stop();
  cloudSync?.stop();
  if (dragStagingDir) require('node:fs').rmSync(dragStagingDir, { recursive: true, force: true });
});
app.on('window-all-closed', () => {
  for (const { connection } of sessions.values()) connection?.close();
  app.quit();
});

// Validation and normalization for saved profiles, folder and workspace names, and snippet scopes. No Electron dependency.
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { normalizeCompareExcludes } = require('../sftp/directory-compare.cjs');

function expandHome(value, home) {
  const trimmed = value.trim();
  return trimmed.startsWith('~/') ? path.join(home, trimmed.slice(2)) : trimmed;
}
function profile(input, home) {
  const { label = '', host = '', hostname = '', port = null, username = '', keyPath = '', group = '', configPath = '', pam = false, otp = '' } = input;
  const address = host.trim();
  if (!address || address.startsWith('-') || /[\s\x00]/.test(address)) throw Error('Enter an SSH host or alias.');
  if (port !== null && (!Number.isInteger(port) || port < 1 || port > 65535)) throw Error('Port must be between 1 and 65535.');
  const override = input.usesAlias === true ? hostname.trim() : '';
  if (override && (override.startsWith('-') || !/^[\p{L}\p{N}._:%-]+$/u.test(override))) {
    throw Error('Enter a hostname or IP address.');
  }
  return {
    ...(override && { hostname: override }),
    label: label.trim() || address, host: address, port, username: username.trim(),
    keyPath: expandHome(keyPath, home), group: group.trim(), configPath: expandHome(configPath, home), pam: Boolean(pam),
    usesAlias: input.usesAlias === true,
    // Empty (the default) uses the global OTP command, 'off' turns it off, and any other value names an OTP command.
    // An unknown id acts as empty. The key is left out when empty so bookmarks without one save as before.
    ...(typeof otp === 'string' && otp && otp.length <= 64 && { otp }),
  };
}
// Workspace snapshots historically dropped the bookmark ID. Only fill an absent
// alias destination when a single bookmark matches the saved connection.
function windowsWorkspace(saved, profiles) {
  return { ...saved, tabs: saved.tabs.map(tab => {
    const input = tab.input;
    if (!['ssh', 'sftp'].includes(tab.mode) || !input?.host || input.usesAlias === false ||
        (input.hostname && input.hostname !== input.host)) return tab;
    const keys = ['host', 'username', 'port', 'configPath', 'keyPath'];
    if (!input.id) keys.push('label', 'group');
    const matches = profiles.filter(p => (!input.id || p.id === input.id) &&
      keys.every(k => (p[k] ?? '') === (input[k] ?? '')));
    if (matches.length !== 1) return tab;
    const p = matches[0];
    if (!p.usesAlias || !p.hostname || p.hostname === input.host) return tab;
    return { ...tab, input: { ...input, id: p.id, usesAlias: true, hostname: p.hostname } };
  }) };
}
function bookmarkFolderNames(snapshot) {
  return new Set([...(snapshot.bookmarkFolders || []), ...snapshot.profiles.map(entry => entry.group).filter(Boolean)]);
}
function bookmarkFolderName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 80) throw Error('Enter a folder name (1–80 characters).');
  return name;
}
// The order the user dragged bookmark folders and bookmarks into: { folders: [name], bookmarks: [id] }. Only strings
// that still name a folder or a bookmark are kept, each once, so a stale or malformed value cannot grow the state file.
// Folders and bookmarks missing from the lists are shown after the ordered ones (folders by name, bookmarks as saved).
function bookmarkOrder(value, snapshot) {
  const pick = (list, known) => {
    const seen = new Set();
    return (Array.isArray(list) ? list : []).filter(item => typeof item === 'string' && known.has(item) && !seen.has(item) && seen.add(item));
  };
  return {
    folders: pick(value?.folders, bookmarkFolderNames(snapshot)),
    bookmarks: pick(value?.bookmarks, new Set(snapshot.profiles.map(entry => entry.id))),
  };
}
// Folder names of saved workspaces: the folders the user made (kept while empty) plus any folder a workspace names.
function workspaceFolderNames(snapshot) {
  return new Set([...(snapshot.workspaceFolders || []), ...(snapshot.workspaces || []).map(item => item.folder).filter(Boolean)]);
}
function workspaceName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 80) throw Error('Enter a workspace name (1–80 characters).');
  return name;
}
function snippetScope(context, home) {
  if (!context) return '';
  if (context.mode === 'local') return 'local';
  if (context.mode !== 'ssh') throw Error('Choose an SSH or local terminal.');
  const { host, hostname, username, port, configPath } = profile(context.input, home);
  return JSON.stringify(['ssh', host.toLowerCase(), hostname || '', username, port, configPath]);
}

// The local split saved with a workspace pane: a tree of up to MAX_LOCAL_PANES panes. A malformed value is dropped
// (undefined), so the pane still opens with one local pane. The ratio is kept within 0.1 to 0.9. Each directory must be
// a string and is cut to 4096 characters. A node is { directory } or { axis, ratio, first, second }; focus is the index
// of the focused pane in tree order. The 1.1.10 shape { axis, ratio, directories: [a, b], focus } is read as a two-pane tree.
// Keep in sync with MAX_LOCAL_PANES in renderer.js
const MAX_LOCAL_PANES = 6;
function workspaceLocalSplit(value) {
  if (!value || typeof value !== 'object') return undefined;
  let tree = value.tree;
  if ((tree === undefined || tree === null) && Array.isArray(value.directories)) {
    if (value.directories.length !== 2) return undefined;
    tree = { axis: value.axis, ratio: value.ratio, first: { directory: value.directories[0] }, second: { directory: value.directories[1] } };
  }
  let leaves = 0;
  const clean = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > MAX_LOCAL_PANES) return undefined;
    if (typeof node.directory === 'string') {
      leaves += 1;
      return leaves > MAX_LOCAL_PANES ? undefined : { directory: node.directory.slice(0, 4096) };
    }
    if (!['row', 'column'].includes(node.axis)) return undefined;
    const first = clean(node.first, depth + 1);
    const second = first && clean(node.second, depth + 1);
    if (!second) return undefined;
    const ratio = Number.isFinite(node.ratio) ? Math.max(0.1, Math.min(0.9, node.ratio)) : 0.5;
    return { axis: node.axis, ratio, first, second };
  };
  const cleaned = clean(tree, 0);
  if (!cleaned || cleaned.directory !== undefined) return undefined;
  const focus = Number.isInteger(value.focus) && value.focus >= 0 && value.focus < leaves ? value.focus : 0;
  return { tree: cleaned, focus };
}

// A saved workspace's color is a #rrggbb value. Anything else means the workspace has no color, so older workspaces stay as they are.
function workspaceColor(value) {
  return typeof value === 'string' && /^#[\da-f]{6}$/i.test(value) ? value : undefined;
}

// Tab and workspace preset colors, kept in step with tabColors in renderer.js. Pane colors may be saved as a preset
// name (any case) or a #rrggbb value, and are stored as canonical lowercase #rrggbb; anything else is dropped.
const workspaceColorPresets = {
  red: '#ef626b', orange: '#e68c45', yellow: '#d5a631', green: '#55ab73', blue: '#559cf2', purple: '#a582e5',
  pink: '#e879a8', cyan: '#48b9c7', indigo: '#7777e8', teal: '#32a995', lime: '#98b94d', brown: '#b17a57',
};
function workspacePaneColor(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return '';
  if (/^#[\da-f]{6}$/i.test(text)) return text.toLowerCase();
  return workspaceColorPresets[text.toLowerCase()] || '';
}
// Applies freshly captured workspace fields to an existing saved workspace. A missing layout color means the workspace
// has no color now (cleared to Default), so the old color is removed instead of being carried over by the spread.
function mergeWorkspaceUpdate(existing, fields) {
  const updated = { ...existing, ...fields };
  if (!fields.panes) delete updated.panes;
  if (fields.color) updated.color = fields.color;
  else delete updated.color;
  return updated;
}

// A saved folder-compare preset belongs to one bookmark and only fills in compare parameters; applying a comparison
// always goes through a fresh scan and the user's explicit Queue selected action.
function comparePreset(input, existingIds) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('Invalid compare preset.');
  const taken = new Set(Array.isArray(existingIds) || existingIds instanceof Set ? existingIds : []);
  let id;
  if (input.id === undefined || input.id === null || input.id === '') {
    do { id = randomUUID(); } while (taken.has(id));
  } else {
    id = typeof input.id === 'string' ? input.id.trim() : '';
    if (!id || id.length > 64 || /[\x00-\x1f\x7f]/.test(id)) throw Error('Invalid compare preset id.');
  }
  const bookmarkId = typeof input.bookmarkId === 'string' ? input.bookmarkId.trim() : '';
  if (!bookmarkId || bookmarkId.length > 64) throw Error('Choose a bookmark for this compare preset.');
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 80) throw Error('Enter a compare preset name (1–80 characters).');
  if (typeof input.localPath !== 'string') throw Error('Enter an absolute local folder path.');
  const localRaw = input.localPath.trim();
  if (!localRaw || localRaw.length > 1024 || /[\x00-\x1f\x7f]/.test(localRaw) || !path.isAbsolute(localRaw)) throw Error('Enter an absolute local folder path.');
  const localPath = path.resolve(localRaw);
  if (localPath.length > 1024) throw Error('Local folder path is too long.');
  if (typeof input.remotePath !== 'string') throw Error('Enter an absolute remote folder path.');
  const remoteRaw = input.remotePath.trim();
  if (!remoteRaw || remoteRaw.length > 1024 || /[\x00-\x1f\x7f]/.test(remoteRaw) || !remoteRaw.startsWith('/') || remoteRaw.split('/').includes('..')) throw Error('Enter an absolute remote folder path.');
  const remotePath = path.posix.normalize(remoteRaw).replace(/\/+$/, '') || '/';
  if (remotePath.length > 1024) throw Error('Remote folder path is too long.');
  const excludes = normalizeCompareExcludes(input.excludes === undefined ? [] : input.excludes);
  return { id, bookmarkId, name, localPath, remotePath, excludes };
}

module.exports = { windowsWorkspace, expandHome, profile, bookmarkFolderNames, bookmarkFolderName, bookmarkOrder, workspaceFolderNames, workspaceName, snippetScope, workspaceLocalSplit, workspaceColor, workspacePaneColor, mergeWorkspaceUpdate, MAX_LOCAL_PANES, comparePreset };

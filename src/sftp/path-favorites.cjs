const path = require('node:path').posix;
const { createHash, randomUUID } = require('node:crypto');
// Colors a favorite can take. The neutral family comes first and is the default look; '' means no color was chosen.
const favoriteColors = ['charcoal', 'graphite', 'gray', 'silver', 'pearl', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'cyan', 'indigo', 'teal', 'lime', 'brown'];
const MAX_FAVORITES = 200;
// Any other color is a custom #rrggbb hex value, stored in lowercase.
const hexColor = /^#[\da-f]{6}$/i;
function normalizeColor(value) {
  if (typeof value !== 'string') return null;
  if (value === '' || favoriteColors.includes(value)) return value;
  return hexColor.test(value) ? value.toLowerCase() : null;
}
function scopeFor(input = {}) {
  return createHash('sha256').update(JSON.stringify([input.configPath || '', input.host || '', input.hostname || '', input.port ?? null, input.username || ''])).digest('hex');
}
function normalizePath(value) {
  if (process.platform === 'win32' && typeof value === 'string' && /^[A-Za-z]:[\\/]/.test(value) && !value.includes('\0'))
    return require('node:path').win32.normalize(value).replaceAll('\\', '/');
  if (typeof value !== 'string' || !value.startsWith('/') || value.includes('\0')) throw Error('Favorite path must be absolute.');
  return path.normalize(value);
}
function makeFavorite(scope, input, order) {
  const target = normalizePath(input.path);
  const fallback = target.split('/').filter(Boolean).at(-1) || '/';
  const displayName = typeof input.displayName === 'string' ? input.displayName.trim().slice(0, 80) : '';
  const color = normalizeColor(input.color) || '';
  return { id: typeof input.id === 'string' && input.id.length <= 80 ? input.id : randomUUID(), scope, path: target, displayName: displayName || fallback, color, order, createdAt: Number.isFinite(input.createdAt) ? input.createdAt : Date.now(), updatedAt: Date.now() };
}
function list(state, scope) {
  const items = (state.sftpPathFavorites || []).filter(item => item.scope === scope);
  return items.sort(state.sftpFavoriteManual?.[scope] ? (a, b) => a.order - b.order : (a, b) => a.displayName.localeCompare(b.displayName) || a.path.localeCompare(b.path));
}
function replace(state, scope, values, manualOrder = false) {
  if (!Array.isArray(values) || values.length > MAX_FAVORITES) throw Error('Invalid folder favorites.');
  const seen = new Set();
  const items = values.map((item, order) => { const favorite = makeFavorite(scope, item, order); if (seen.has(favorite.path)) throw Error('A folder can only be saved once.'); seen.add(favorite.path); return favorite; });
  state.sftpFavoriteManual ??= {};
  if (manualOrder) state.sftpFavoriteManual[scope] = true;
  state.sftpPathFavorites = (state.sftpPathFavorites || []).filter(item => item.scope !== scope).concat(items);
}
function mutate(state, scope, change) {
  const current = list(state, scope);
  const index = current.findIndex(item => item.id === change?.id);
  let next = [...current];
  switch (change?.action) {
    case 'add': {
      const target = normalizePath(change.path);
      if (next.some(item => item.path === target)) throw Error('A folder can only be saved once.');
      next.push(makeFavorite(scope, { path: target, displayName: change.displayName }, next.length)); break;
    }
    case 'rename':
      if (index < 0 || typeof change.displayName !== 'string') throw Error('Favorite no longer exists.');
      next[index] = { ...next[index], displayName: change.displayName.trim().slice(0, 80) || path.basename(next[index].path) || '/', updatedAt: Date.now() }; break;
    case 'color': {
      if (index < 0) throw Error('Favorite no longer exists.');
      const color = normalizeColor(change.color);
      if (color === null) throw Error('Unsupported favorite color.');
      next[index] = { ...next[index], color, updatedAt: Date.now() }; break;
    }
    case 'edit-path': {
      if (index < 0) throw Error('Favorite no longer exists.');
      const target = normalizePath(change.path);
      if (next.some((item, itemIndex) => itemIndex !== index && item.path === target)) throw Error('A folder can only be saved once.');
      next[index] = { ...next[index], path: target, updatedAt: Date.now() }; break;
    }
    case 'remove':
      if (index < 0) throw Error('Favorite no longer exists.');
      next.splice(index, 1); break;
    case 'reorder': {
      if (!Array.isArray(change.ids) || change.ids.length !== next.length || new Set(change.ids).size !== next.length || next.some(item => !change.ids.includes(item.id))) throw Error('Favorite list changed. Refresh it and try again.');
      next = change.ids.map(id => next.find(item => item.id === id));
      state.sftpFavoriteManual ??= {}; state.sftpFavoriteManual[scope] = true; break;
    }
    default: throw Error('Unsupported favorite action.');
  }
  state.sftpPathFavorites = (state.sftpPathFavorites || []).filter(item => item.scope !== scope).concat(next.map((item, order) => ({ ...item, order })));
}
function migrate(state, scope, paths) {
  if (list(state, scope).length || !Array.isArray(paths)) return false;
  const unique = [...new Set(paths.slice(0, MAX_FAVORITES).map(normalizePath))].sort((a, b) => a.split('/').at(-1).localeCompare(b.split('/').at(-1)) || a.localeCompare(b));
  if (!unique.length) return false;
  replace(state, scope, unique.map(path => ({ path })));
  return true;
}
function favoriteDisplayName(value, target) {
  const name = typeof value === 'string' ? value.trim().slice(0, 80) : '';
  return name || path.basename(target) || '/';
}
// Copies, duplicates or moves one favorite. Pure over state: the caller saves state and broadcasts changedScopes.
function copyFavorite(state, { sourceScope, targetScope, id, displayName, path: requestedPath, move = false, now = Date.now() }) {
  const favorites = state.sftpPathFavorites || (state.sftpPathFavorites = []);
  const source = favorites.find(item => item.id === id && item.scope === sourceScope);
  if (!source) throw Error('Favorite no longer exists.');
  const target = normalizePath(requestedPath ?? source.path);
  const nextName = favoriteDisplayName(displayName ?? source.displayName, target);
  const color = source.color || '';
  if (move && targetScope === sourceScope) {
    if (target !== source.path && favorites.some(item => item.scope === sourceScope && item.id !== source.id && item.path === target)) {
      throw Error('This path is already in the target favorites.');
    }
    source.path = target;
    source.displayName = nextName;
    source.updatedAt = now;
    return { item: source, changedScopes: [sourceScope] };
  }
  const targetItems = favorites.filter(item => item.scope === targetScope);
  if (targetItems.some(item => item.path === target)) throw Error('This path is already in the target favorites.');
  if (targetItems.length >= MAX_FAVORITES) throw Error('Target favorite limit reached.');
  const nextOrder = targetItems.length ? Math.max(...targetItems.map(item => item.order ?? 0)) + 1 : 0;
  const created = {
    id: randomUUID(), scope: targetScope, path: target, displayName: nextName, color,
    order: nextOrder, createdAt: now, updatedAt: now,
  };
  favorites.push(created);
  if (move) {
    state.sftpPathFavorites = favorites.filter(item => !(item.id === source.id && item.scope === sourceScope));
    return { item: created, changedScopes: [sourceScope, targetScope] };
  }
  return { item: created, changedScopes: [targetScope] };
}
// Copies every favorite in sourceScope to targetScope in the source's displayed order, skipping duplicate paths and
// stopping at the favorite limit. Pure over state: the caller saves state and broadcasts changedScopes.
function copyAllFavorites(state, { sourceScope, targetScope, now = Date.now() }) {
  if (sourceScope === targetScope) return { copied: 0, skipped: 0, changedScopes: [] };
  const favorites = state.sftpPathFavorites || (state.sftpPathFavorites = []);
  const sourceItems = list(state, sourceScope);
  const targetItems = favorites.filter(item => item.scope === targetScope);
  const targetCountBefore = targetItems.length;
  const seen = new Set(targetItems.map(item => normalizePath(item.path)));
  let targetCount = targetCountBefore;
  let nextOrder = targetItems.length ? Math.max(...targetItems.map(item => item.order ?? 0)) + 1 : 0;
  let copied = 0;
  let skipped = 0;
  let limitReached = false;
  for (const item of sourceItems) {
    const target = normalizePath(item.path);
    if (seen.has(target)) { skipped += 1; continue; }
    if (targetCount >= MAX_FAVORITES) { limitReached = true; skipped += 1; continue; }
    favorites.push({
      id: randomUUID(), scope: targetScope, path: target, displayName: item.displayName, color: item.color || '',
      order: nextOrder++, createdAt: now, updatedAt: now,
    });
    seen.add(target);
    targetCount += 1;
    copied += 1;
  }
  if (copied > 0 && targetCountBefore === 0 && state.sftpFavoriteManual?.[sourceScope]) {
    state.sftpFavoriteManual ??= {};
    state.sftpFavoriteManual[targetScope] = true;
  }
  return { copied, skipped, limitReached, changedScopes: copied > 0 ? [targetScope] : [] };
}
module.exports = { scopeFor, normalizePath, list, replace, mutate, migrate, copyFavorite, copyAllFavorites, favoriteColors, normalizeColor, MAX_FAVORITES };

// Characterization tests for path-favorites.cjs. The module works on a plain state object, so no files are touched.
const test = require('node:test');
const assert = require('node:assert/strict');
const pathFavorites = require('../src/sftp/path-favorites.cjs');

const scope = 'scope-a';
const itemsFor = (state, value) => (state.sftpPathFavorites || []).filter(item => item.scope === value);

test('scopeFor is a 64-character hash that changes with the connection identity', () => {
  const base = { host: 'example.invalid', port: 22, username: 'user' };
  assert.match(pathFavorites.scopeFor(base), /^[0-9a-f]{64}$/);
  assert.equal(pathFavorites.scopeFor(base), pathFavorites.scopeFor({ ...base }));
  assert.notEqual(pathFavorites.scopeFor(base), pathFavorites.scopeFor({ ...base, port: 2222 }));
  assert.notEqual(pathFavorites.scopeFor(base), pathFavorites.scopeFor({ ...base, username: 'other' }));
  assert.notEqual(pathFavorites.scopeFor(base), pathFavorites.scopeFor({ ...base, configPath: '/x/config' }));
});

test('scopeFor treats missing fields the same as empty values', () => {
  assert.equal(pathFavorites.scopeFor(), pathFavorites.scopeFor({}));
  assert.equal(pathFavorites.scopeFor({}), pathFavorites.scopeFor({ configPath: '', host: '', hostname: '', port: null, username: '' }));
});

test('normalizePath collapses dot segments and duplicate slashes', () => {
  assert.equal(pathFavorites.normalizePath('/a//b/../c'), '/a/c');
  assert.equal(pathFavorites.normalizePath('/'), '/');
});

test('normalizePath rejects relative paths, NUL bytes and non-strings', () => {
  for (const bad of ['relative/path', '', '\0/etc', 42, undefined]) {
    assert.throws(() => pathFavorites.normalizePath(bad), { message: 'Favorite path must be absolute.' }, String(bad));
  }
});

test('replace stores favorites in order, trims names, and falls back to the last path segment', () => {
  const state = {};
  pathFavorites.replace(state, scope, [{ path: '/b', displayName: '  Beta  ' }, { path: '/a/projects' }]);
  const items = itemsFor(state, scope);
  assert.deepEqual(items.map(item => [item.path, item.displayName, item.order]), [['/b', 'Beta', 0], ['/a/projects', 'projects', 1]]);
  assert.equal(state.sftpFavoriteManual[scope], undefined, 'manual order is not set by default');
});

test('replace marks the scope manual only when asked, and keeps other scopes', () => {
  const state = {};
  pathFavorites.replace(state, 'other', [{ path: '/keep' }]);
  pathFavorites.replace(state, scope, [{ path: '/x' }], true);
  assert.equal(state.sftpFavoriteManual[scope], true);
  assert.deepEqual(itemsFor(state, 'other').map(item => item.path), ['/keep']);
});

test('replace rejects duplicates and more than 200 entries', () => {
  // Paths are compared after normalization, so "/x/../a" is the same folder as "/a".
  assert.throws(() => pathFavorites.replace({}, scope, [{ path: '/a' }, { path: '/x/../a' }]), { message: 'A folder can only be saved once.' });
  assert.throws(() => pathFavorites.replace({}, scope, Array.from({ length: 201 }, (_, i) => ({ path: `/p${i}` }))), { message: 'Invalid folder favorites.' });
  assert.throws(() => pathFavorites.replace({}, scope, 'nope'), { message: 'Invalid folder favorites.' });
  const state = {};
  pathFavorites.replace(state, scope, Array.from({ length: 200 }, (_, i) => ({ path: `/p${i}` })));
  assert.equal(itemsFor(state, scope).length, 200, 'exactly 200 is accepted');
});

test('display names are cut to 80 characters', () => {
  const state = {};
  pathFavorites.replace(state, scope, [{ path: '/a', displayName: 'n'.repeat(120) }]);
  assert.equal(itemsFor(state, scope)[0].displayName.length, 80);
});

test('list sorts by name unless the user ordered the favorites manually', () => {
  const state = {};
  pathFavorites.replace(state, scope, [{ path: '/z', displayName: 'Zeta' }, { path: '/a', displayName: 'alpha' }]);
  assert.deepEqual(pathFavorites.list(state, scope).map(item => item.displayName), ['alpha', 'Zeta']);
  pathFavorites.replace(state, scope, [{ path: '/z', displayName: 'Zeta' }, { path: '/a', displayName: 'alpha' }], true);
  assert.deepEqual(pathFavorites.list(state, scope).map(item => item.displayName), ['Zeta', 'alpha']);
  assert.deepEqual(pathFavorites.list({}, scope), [], 'empty state lists nothing');
});

test('mutate add appends a new favorite and rejects a duplicate path', () => {
  const state = {};
  pathFavorites.mutate(state, scope, { action: 'add', path: '/one', displayName: 'One' });
  pathFavorites.mutate(state, scope, { action: 'add', path: '/two' });
  assert.deepEqual(itemsFor(state, scope).map(item => [item.path, item.order]), [['/one', 0], ['/two', 1]]);
  assert.throws(() => pathFavorites.mutate(state, scope, { action: 'add', path: '/one' }), { message: 'A folder can only be saved once.' });
  assert.throws(() => pathFavorites.mutate(state, scope, { action: 'add', path: 'rel' }), { message: 'Favorite path must be absolute.' });
});

test('mutate rename trims the name, and an empty name falls back to the folder name', () => {
  const state = {};
  pathFavorites.mutate(state, scope, { action: 'add', path: '/data/logs', displayName: 'Logs' });
  const id = itemsFor(state, scope)[0].id;
  pathFavorites.mutate(state, scope, { action: 'rename', id, displayName: '  Renamed  ' });
  assert.equal(itemsFor(state, scope)[0].displayName, 'Renamed');
  pathFavorites.mutate(state, scope, { action: 'rename', id, displayName: '   ' });
  assert.equal(itemsFor(state, scope)[0].displayName, 'logs');
  assert.throws(() => pathFavorites.mutate(state, scope, { action: 'rename', id: 'missing', displayName: 'x' }), { message: 'Favorite no longer exists.' });
});

test('mutate edit-path changes the path and rejects a path another favorite uses', () => {
  const state = {};
  pathFavorites.mutate(state, scope, { action: 'add', path: '/one' });
  pathFavorites.mutate(state, scope, { action: 'add', path: '/two' });
  const [first, second] = itemsFor(state, scope);
  pathFavorites.mutate(state, scope, { action: 'edit-path', id: first.id, path: '/moved' });
  assert.equal(itemsFor(state, scope)[0].path, '/moved');
  assert.throws(() => pathFavorites.mutate(state, scope, { action: 'edit-path', id: first.id, path: '/two' }), { message: 'A folder can only be saved once.' });
  assert.throws(() => pathFavorites.mutate(state, scope, { action: 'edit-path', id: 'missing', path: '/x' }), { message: 'Favorite no longer exists.' });
  assert.equal(second.path, '/two');
});

test('mutate remove deletes a favorite and reports a missing one', () => {
  const state = {};
  pathFavorites.mutate(state, scope, { action: 'add', path: '/one' });
  const id = itemsFor(state, scope)[0].id;
  pathFavorites.mutate(state, scope, { action: 'remove', id });
  assert.deepEqual(itemsFor(state, scope), []);
  assert.throws(() => pathFavorites.mutate(state, scope, { action: 'remove', id }), { message: 'Favorite no longer exists.' });
});

test('mutate reorder applies the new order and marks the scope manual', () => {
  const state = {};
  pathFavorites.mutate(state, scope, { action: 'add', path: '/one' });
  pathFavorites.mutate(state, scope, { action: 'add', path: '/two' });
  const [one, two] = itemsFor(state, scope);
  pathFavorites.mutate(state, scope, { action: 'reorder', ids: [two.id, one.id] });
  assert.deepEqual(pathFavorites.list(state, scope).map(item => item.path), ['/two', '/one']);
  assert.equal(state.sftpFavoriteManual[scope], true);
  const stale = { action: 'reorder', ids: [two.id] };
  assert.throws(() => pathFavorites.mutate(state, scope, stale), { message: 'Favorite list changed. Refresh it and try again.' });
  const duplicated = { action: 'reorder', ids: [two.id, two.id] };
  assert.throws(() => pathFavorites.mutate(state, scope, duplicated), { message: 'Favorite list changed. Refresh it and try again.' });
});

test('mutate rejects unknown actions', () => {
  assert.throws(() => pathFavorites.mutate({}, scope, { action: 'explode' }), { message: 'Unsupported favorite action.' });
  assert.throws(() => pathFavorites.mutate({}, scope, undefined), { message: 'Unsupported favorite action.' });
});

test('migrate seeds an empty scope from old paths, sorted by folder name, and does nothing otherwise', () => {
  const state = {};
  assert.equal(pathFavorites.migrate(state, scope, ['/home/zed', '/srv/alpha', '/home/zed', '/srv/alpha']), true);
  assert.deepEqual(pathFavorites.list(state, scope).map(item => item.path), ['/srv/alpha', '/home/zed']);
  assert.equal(pathFavorites.migrate(state, scope, ['/another']), false, 'a scope that already has favorites is left alone');
  assert.equal(pathFavorites.migrate({}, 'empty', []), false, 'an empty list migrates nothing');
  assert.equal(pathFavorites.migrate({}, 'missing', 'not-an-array'), false);
});

test('favorites have no color by default, and a stored color survives rename, reorder and path edits', () => {
  const state = {};
  pathFavorites.mutate(state, scope, { action: 'add', path: '/srv/alpha' });
  pathFavorites.mutate(state, scope, { action: 'add', path: '/srv/beta' });
  const [alpha] = pathFavorites.list(state, scope);
  assert.equal(alpha.color, '', 'a new favorite has no color, so the renderer shows the neutral default');
  pathFavorites.mutate(state, scope, { action: 'color', id: alpha.id, color: 'teal' });
  pathFavorites.mutate(state, scope, { action: 'rename', id: alpha.id, displayName: 'Alpha' });
  pathFavorites.mutate(state, scope, { action: 'edit-path', id: alpha.id, path: '/srv/alpha2' });
  const ids = pathFavorites.list(state, scope).map(item => item.id).reverse();
  pathFavorites.mutate(state, scope, { action: 'reorder', ids });
  const kept = pathFavorites.list(state, scope).find(item => item.id === alpha.id);
  assert.equal(kept.color, 'teal');
  assert.equal(kept.path, '/srv/alpha2');
});

test('mutate color accepts known colors and the empty default, and rejects anything else', () => {
  const state = {};
  pathFavorites.mutate(state, scope, { action: 'add', path: '/srv/alpha' });
  const [alpha] = pathFavorites.list(state, scope);
  for (const color of pathFavorites.favoriteColors) pathFavorites.mutate(state, scope, { action: 'color', id: alpha.id, color });
  pathFavorites.mutate(state, scope, { action: 'color', id: alpha.id, color: '' });
  assert.equal(pathFavorites.list(state, scope)[0].color, '');
  for (const color of ['#ff00', '#gg0000', 'ff0000', 'Red', 'constructor', 'red;', 42, null]) {
    assert.throws(() => pathFavorites.mutate(state, scope, { action: 'color', id: alpha.id, color }), { message: 'Unsupported favorite color.' }, String(color));
  }
  assert.throws(() => pathFavorites.mutate(state, scope, { action: 'color', id: 'missing', color: 'red' }), { message: 'Favorite no longer exists.' });
});

test('a custom #rrggbb color is stored in lowercase, and it survives later edits', () => {
  const state = {};
  pathFavorites.mutate(state, scope, { action: 'add', path: '/srv/alpha' });
  const [alpha] = pathFavorites.list(state, scope);
  pathFavorites.mutate(state, scope, { action: 'color', id: alpha.id, color: '#FF8800' });
  assert.equal(pathFavorites.list(state, scope)[0].color, '#ff8800');
  pathFavorites.mutate(state, scope, { action: 'rename', id: alpha.id, displayName: 'Alpha' });
  pathFavorites.mutate(state, scope, { action: 'edit-path', id: alpha.id, path: '/srv/alpha2' });
  assert.equal(pathFavorites.list(state, scope)[0].color, '#ff8800');
  assert.equal(pathFavorites.normalizeColor('teal'), 'teal');
  assert.equal(pathFavorites.normalizeColor('#12345G'), null);
});

test('the neutral family comes first, so the default look is achromatic', () => {
  assert.deepEqual(pathFavorites.favoriteColors.slice(0, 5), ['charcoal', 'graphite', 'gray', 'silver', 'pearl']);
});

test('copyFavorite duplicates within a scope when given a new path and preserves the color', () => {
  const state = {};
  pathFavorites.mutate(state, scope, { action: 'add', path: '/srv/alpha', displayName: 'Alpha' });
  const [original] = pathFavorites.list(state, scope);
  pathFavorites.mutate(state, scope, { action: 'color', id: original.id, color: 'teal' });
  const result = pathFavorites.copyFavorite(state, { sourceScope: scope, targetScope: scope, id: original.id, displayName: '  Alpha Copy  ', path: '/srv/alpha-copy', now: 1000 });
  assert.deepEqual(result.changedScopes, [scope]);
  assert.notEqual(result.item.id, original.id);
  assert.equal(result.item.scope, scope);
  assert.equal(result.item.path, '/srv/alpha-copy');
  assert.equal(result.item.displayName, 'Alpha Copy');
  assert.equal(result.item.color, 'teal');
  assert.equal(result.item.createdAt, 1000);
  assert.equal(result.item.updatedAt, 1000);
  const items = pathFavorites.list(state, scope);
  assert.equal(items.length, 2);
  assert.equal(items.find(item => item.path === '/srv/alpha').displayName, 'Alpha');
});

test('copyFavorite rejects a duplicate path and a missing favorite', () => {
  const state = {};
  pathFavorites.mutate(state, scope, { action: 'add', path: '/one' });
  const [original] = pathFavorites.list(state, scope);
  assert.throws(() => pathFavorites.copyFavorite(state, { sourceScope: scope, targetScope: scope, id: original.id }),
    { message: 'This path is already in the target favorites.' });
  assert.throws(() => pathFavorites.copyFavorite(state, { sourceScope: scope, targetScope: 'other', id: 'missing' }),
    { message: 'Favorite no longer exists.' });
  assert.throws(() => pathFavorites.copyFavorite(state, { sourceScope: scope, targetScope: scope, id: original.id, path: 'relative' }),
    { message: 'Favorite path must be absolute.' });
});

test('copyFavorite copies to another scope preserving color and copying display name', () => {
  const state = {};
  pathFavorites.mutate(state, scope, { action: 'add', path: '/srv/alpha', displayName: 'Alpha' });
  const [original] = pathFavorites.list(state, scope);
  pathFavorites.mutate(state, scope, { action: 'color', id: original.id, color: '#123456' });
  const result = pathFavorites.copyFavorite(state, { sourceScope: scope, targetScope: 'other', id: original.id, now: 2000 });
  assert.deepEqual(result.changedScopes, ['other']);
  assert.equal(result.item.scope, 'other');
  assert.equal(result.item.path, '/srv/alpha');
  assert.equal(result.item.displayName, 'Alpha');
  assert.equal(result.item.color, '#123456');
  assert.equal(result.item.order, 0);
  assert.equal(result.item.createdAt, 2000);
  assert.equal(result.item.updatedAt, 2000);
  assert.equal(itemsFor(state, scope).length, 1, 'the source favorite stays');
  assert.equal(itemsFor(state, 'other').length, 1);
});

test('copyFavorite move cross-scope removes the source and reports both scopes', () => {
  const state = {};
  pathFavorites.mutate(state, scope, { action: 'add', path: '/srv/alpha', displayName: 'Alpha' });
  pathFavorites.mutate(state, 'other', { action: 'add', path: '/srv/beta' });
  const [original] = pathFavorites.list(state, scope);
  const result = pathFavorites.copyFavorite(state, { sourceScope: scope, targetScope: 'other', id: original.id, displayName: 'Moved', move: true, now: 3000 });
  assert.deepEqual(result.changedScopes, [scope, 'other']);
  assert.equal(itemsFor(state, scope).length, 0);
  assert.equal(itemsFor(state, 'other').length, 2);
  assert.equal(result.item.scope, 'other');
  assert.equal(result.item.displayName, 'Moved');
  assert.equal(result.item.order, 1, 'appended after existing favorites');
});

test('copyFavorite move within the same scope edits in place and rejects a used path', () => {
  const state = {};
  pathFavorites.mutate(state, scope, { action: 'add', path: '/one' });
  pathFavorites.mutate(state, scope, { action: 'add', path: '/two' });
  const [first] = pathFavorites.list(state, scope);
  const result = pathFavorites.copyFavorite(state, { sourceScope: scope, targetScope: scope, id: first.id, path: '/renamed', displayName: 'Renamed', move: true, now: 4000 });
  assert.deepEqual(result.changedScopes, [scope]);
  assert.equal(result.item.id, first.id);
  assert.equal(result.item.path, '/renamed');
  assert.equal(result.item.displayName, 'Renamed');
  assert.equal(result.item.updatedAt, 4000);
  assert.equal(itemsFor(state, scope).length, 2, 'no new favorite is created');
  assert.throws(() => pathFavorites.copyFavorite(state, { sourceScope: scope, targetScope: scope, id: first.id, path: '/two', move: true }),
    { message: 'This path is already in the target favorites.' });
  // The same path with a new name is allowed.
  const renamed = pathFavorites.copyFavorite(state, { sourceScope: scope, targetScope: scope, id: first.id, path: '/renamed', displayName: 'Again', move: true, now: 5000 });
  assert.equal(renamed.item.displayName, 'Again');
  assert.equal(itemsFor(state, scope).length, 2);
});

test('copyFavorite refuses more than the scope limit', () => {
  const state = {};
  pathFavorites.replace(state, 'full', Array.from({ length: 200 }, (_, i) => ({ path: `/p${i}` })));
  pathFavorites.mutate(state, scope, { action: 'add', path: '/one' });
  const [original] = pathFavorites.list(state, scope);
  assert.throws(() => pathFavorites.copyFavorite(state, { sourceScope: scope, targetScope: 'full', id: original.id }),
    { message: 'Target favorite limit reached.' });
});

test('copyAllFavorites copies every source favorite preserving order, colors and names', () => {
  const state = {};
  pathFavorites.replace(state, scope, [{ path: '/z', displayName: 'Zeta' }, { path: '/a', displayName: 'Alpha' }], true);
  const [zeta] = pathFavorites.list(state, scope);
  pathFavorites.mutate(state, scope, { action: 'color', id: zeta.id, color: 'blue' });
  const result = pathFavorites.copyAllFavorites(state, { sourceScope: scope, targetScope: 'other', now: 7000 });
  assert.deepEqual(result, { copied: 2, skipped: 0, limitReached: false, changedScopes: ['other'] });
  const copied = pathFavorites.list(state, 'other');
  assert.deepEqual(copied.map(item => [item.path, item.displayName, item.color, item.order]), [['/z', 'Zeta', 'blue', 0], ['/a', 'Alpha', '', 1]]);
  assert.ok(copied.every(item => item.createdAt === 7000 && item.updatedAt === 7000));
  assert.equal(state.sftpFavoriteManual.other, true, 'manual order carries to a previously empty target');
});

test('copyAllFavorites skips duplicate paths and respects the target limit', () => {
  const state = {};
  pathFavorites.replace(state, scope, [{ path: '/one' }, { path: '/two' }, { path: '/three' }], true);
  pathFavorites.replace(state, 'other', [{ path: '/two', displayName: 'Existing' }], true);
  const partial = pathFavorites.copyAllFavorites(state, { sourceScope: scope, targetScope: 'other' });
  assert.equal(partial.copied, 2);
  assert.equal(partial.skipped, 1);
  assert.equal(partial.limitReached, false);
  assert.equal(itemsFor(state, 'other').length, 3);

  const full = {};
  pathFavorites.replace(full, scope, [{ path: '/one' }, { path: '/two' }], true);
  pathFavorites.replace(full, 'full', Array.from({ length: 199 }, (_, i) => ({ path: `/p${i}` })));
  const limited = pathFavorites.copyAllFavorites(full, { sourceScope: scope, targetScope: 'full' });
  assert.equal(limited.copied, 1);
  assert.equal(limited.skipped, 1);
  assert.equal(limited.limitReached, true);
  assert.equal(itemsFor(full, 'full').length, 200);
});

test('copyAllFavorites is a no-op for the same scope', () => {
  const state = {};
  pathFavorites.replace(state, scope, [{ path: '/one' }]);
  assert.deepEqual(pathFavorites.copyAllFavorites(state, { sourceScope: scope, targetScope: scope }), { copied: 0, skipped: 0, changedScopes: [] });
  assert.equal(itemsFor(state, scope).length, 1);
});

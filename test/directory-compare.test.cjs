// Characterization tests for directory-compare.cjs against real temporary folders.
// The adapter has the same shape as the local branch of comparisonAdapter in main.cjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { compare, selectedFilePlan, normalizeCompareExcludes, createExcludeMatcher, MAX_COMPARE_EXCLUDES, MAX_EXCLUDE_LENGTH } = require('../src/sftp/directory-compare.cjs');

const localAdapter = {
  join: (base, name) => path.join(base, name),
  async list(directory) {
    const rows = await fs.readdir(directory, { withFileTypes: true });
    return Promise.all(rows.map(async row => {
      const attrs = await fs.lstat(path.join(directory, row.name));
      return { name: row.name, directory: attrs.isDirectory(), link: attrs.isSymbolicLink(), size: attrs.size, modifiedAt: attrs.mtimeMs };
    }));
  },
};

// Creates a folder tree from { 'a/b.txt': 'text', 'dir/': null, 'link': { link: target } } and sets every file's mtime.
async function makeTree(root, spec, mtime = new Date('2026-01-01T00:00:00Z')) {
  await fs.mkdir(root, { recursive: true });
  for (const [name, value] of Object.entries(spec)) {
    const target = path.join(root, name);
    if (value === null) await fs.mkdir(target, { recursive: true });
    // Only objects of the form { link: target } are symlinks. A string's .link is the legacy String.prototype.link method.
    else if (typeof value === 'object' && typeof value.link === 'string') await fs.symlink(value.link, target);
    else {
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, value);
      await fs.utimes(target, mtime, mtime);
    }
  }
  return root;
}

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'promeftp-compare-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

async function run(t, sourceSpec, destinationSpec, options = {}) {
  const base = await fixture(t);
  const sourceRoot = await makeTree(path.join(base, 'src'), sourceSpec, options.sourceMtime);
  const destinationRoot = await makeTree(path.join(base, 'dst'), destinationSpec, options.destinationMtime);
  return compare({ sourceRoot, destinationRoot, source: localAdapter, destination: localAdapter, ...options.extra });
}

const byPath = rows => Object.fromEntries(rows.map(row => [row.relativePath, row]));

test('empty trees produce no rows', async t => {
  assert.deepEqual(await run(t, {}, {}), []);
});

test('a file only on the source is copied, and a file only on the destination is not selected', async t => {
  const rows = byPath(await run(t, { 'only-source.txt': 'a' }, { 'only-destination.txt': 'b' }));
  assert.equal(rows['only-source.txt'].reason, 'source-only');
  assert.equal(rows['only-source.txt'].operation, 'copy');
  assert.equal(rows['only-source.txt'].selected, true);
  assert.equal(rows['only-destination.txt'].reason, 'destination-only');
  assert.equal(rows['only-destination.txt'].operation, null);
  assert.equal(rows['only-destination.txt'].selected, false);
});

test('files with the same size and a modification time within 2 seconds are probably equal', async t => {
  const same = new Date('2026-01-01T00:00:00Z');
  const near = new Date(same.getTime() + 1500);
  const base = await fixture(t);
  const sourceRoot = await makeTree(path.join(base, 'src'), { 'f.txt': 'hello' }, same);
  const destinationRoot = await makeTree(path.join(base, 'dst'), { 'f.txt': 'world' }, near);
  const [row] = await compare({ sourceRoot, destinationRoot, source: localAdapter, destination: localAdapter });
  assert.equal(row.reason, 'probably-equal');
  assert.equal(row.selected, false);
});

test('files with the same size but a modification time 10 seconds apart are different', async t => {
  const base = await fixture(t);
  const sourceRoot = await makeTree(path.join(base, 'src'), { 'f.txt': 'hello' }, new Date('2026-01-01T00:00:00Z'));
  const destinationRoot = await makeTree(path.join(base, 'dst'), { 'f.txt': 'world' }, new Date('2026-01-01T00:00:10Z'));
  const [row] = await compare({ sourceRoot, destinationRoot, source: localAdapter, destination: localAdapter });
  assert.equal(row.reason, 'different');
  assert.equal(row.operation, 'update');
  assert.equal(row.selected, true);
});

test('a file whose size differs is an update even when the times match', async t => {
  const rows = byPath(await run(t, { 'f.txt': 'longer text' }, { 'f.txt': 'short' }));
  assert.equal(rows['f.txt'].reason, 'different');
  assert.equal(rows['f.txt'].operation, 'update');
});

test('a file on one side and a folder on the other is a type conflict that blocks its children', async t => {
  const rows = byPath(await run(t, { 'x': 'file' }, { 'x/inner.txt': 'nested' }));
  assert.equal(rows['x'].reason, 'type-conflict');
  assert.equal(rows['x'].operation, 'conflict');
  assert.equal(rows['x/inner.txt'].reason, 'path-conflict');
  assert.equal(rows['x/inner.txt'].selected, false);
});

test('a source name that differs from a destination name only by case is a path conflict', async t => {
  const rows = byPath(await run(t, { 'Readme.md': 'a' }, { 'readme.md': 'a' }));
  assert.equal(rows['Readme.md'].reason, 'path-conflict');
  assert.equal(rows['Readme.md'].operation, 'conflict');
  assert.equal(rows['Readme.md'].selected, false);
  assert.equal(rows['readme.md'].selected, false);
});

test('symbolic links are listed as links and are not followed', async t => {
  const rows = byPath(await run(t, { 'target.txt': 'x', 'link': { link: 'target.txt' } }, {}));
  assert.equal(rows['link'].source.type, 'link');
  assert.equal(rows['link'].reason, 'link');
  assert.equal(rows['link'].operation, null);
  assert.equal(rows['link'].selected, false);
});

// R04: a link row must not look copyable in the preview, and the apply plan must match the selected rows.
test('a selected symbolic link is not in the apply plan and no row is selected without a plan file', async t => {
  const rows = await run(t, { 'a.txt': 'a', 'link.txt': { link: 'a.txt' } }, {});
  const byName = byPath(rows);
  assert.equal(byName['link.txt'].selected, false);
  const plan = selectedFilePlan(rows, ['a.txt', 'link.txt']);
  assert.deepEqual(plan.files.map(row => row.relativePath), ['a.txt']);
  const selectedRows = rows.filter(row => row.selected).map(row => row.relativePath);
  assert.deepEqual(selectedRows, ['a.txt']);
});

// R10: a large compare must stay well under a second on the main thread.
test('a compare of about 20k rows with 10k folders finishes well under one second', async () => {
  const folderCount = 10_000;
  const entriesOf = directory => {
    if (directory === '/src') return Array.from({ length: folderCount }, (_, i) => ({ name: `d${i}`, directory: true, size: 0, modifiedAt: 0 }));
    const match = /^\/src\/d(\d+)$/.exec(directory);
    if (!match) return [];
    // Every tenth folder is empty; the others hold one file each.
    if (Number(match[1]) % 10 === 0) return [];
    return [{ name: 'f.txt', directory: false, size: 1, modifiedAt: 1 }];
  };
  const adapter = { join: (base, name) => `${base}/${name}`, async list(directory) { return entriesOf(directory); } };
  const started = performance.now();
  const rows = await compare({ sourceRoot: '/src', destinationRoot: '/dst', source: adapter, destination: { join: adapter.join, list: async () => [] }, limits: { maxEntries: 50_000 } });
  const plan = selectedFilePlan(rows, rows.map(row => row.relativePath));
  const elapsed = performance.now() - started;
  assert.equal(rows.length, folderCount + (folderCount - folderCount / 10), '10k folders and 9k files');
  assert.equal(rows.filter(row => row.source?.emptyDirectory).length, folderCount / 10);
  assert.equal(plan.files.length, folderCount - folderCount / 10);
  assert.ok(elapsed < 500, `compare took ${Math.round(elapsed)} ms`);
});

test('an empty source folder is marked and selected as an empty directory copy', async t => {
  const base = await fixture(t);
  const sourceRoot = await makeTree(path.join(base, 'src'), { 'empty/': null, 'full/a.txt': 'a' });
  const destinationRoot = await makeTree(path.join(base, 'dst'), {});
  const rows = byPath(await compare({ sourceRoot, destinationRoot, source: localAdapter, destination: localAdapter }));
  assert.equal(rows['empty'].source.type, 'directory');
  assert.equal(rows['empty'].source.emptyDirectory, true);
  assert.equal(rows['full'].source.emptyDirectory, false);
  const plan = selectedFilePlan(Object.values(rows), ['empty', 'full']);
  assert.deepEqual(plan.emptyDirectories.map(row => row.relativePath), ['empty']);
  assert.deepEqual(plan.directories, ['empty']);
  assert.deepEqual(plan.files, [], 'selected folders without a selected file add no files');
});

test('rows are sorted with natural number order', async t => {
  const rows = await run(t, { 'file10.txt': 'a', 'file2.txt': 'b', 'file1.txt': 'c' }, {});
  assert.deepEqual(rows.map(row => row.relativePath), ['file1.txt', 'file2.txt', 'file10.txt']);
});

test('the comparison stops at maxEntries and at maxDepth with the existing messages', async t => {
  await assert.rejects(run(t, { 'a.txt': '1', 'b.txt': '2', 'c.txt': '3' }, {}, { extra: { limits: { maxEntries: 2 } } }), { message: 'Comparison exceeds 2 items.' });
  await assert.rejects(run(t, { 'a/b/c.txt': 'deep' }, {}, { extra: { limits: { maxDepth: 1 } } }), { message: 'Comparison exceeds 1 folder levels.' });
});

test('an aborted signal cancels the comparison', async t => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(run(t, { 'a.txt': '1' }, {}, { extra: { signal: controller.signal } }), { message: 'Comparison cancelled.' });
});

test('a missing folder is reported as an error and not as an empty result', async t => {
  const base = await fixture(t);
  await assert.rejects(compare({ sourceRoot: path.join(base, 'missing'), destinationRoot: base, source: localAdapter, destination: localAdapter }), { code: 'ENOENT' });
});

test('selectedFilePlan drops selected paths under a conflict and lists parent folders in depth order', async t => {
  const rows = await run(t, { 'keep/deep/file.txt': 'a', 'clash': 'file' }, { 'clash/inner.txt': 'nested' });
  const plan = selectedFilePlan(rows, ['keep/deep/file.txt', 'clash', 'clash/inner.txt']);
  assert.deepEqual(plan.files.map(row => row.relativePath), ['keep/deep/file.txt']);
  assert.deepEqual(plan.directories, ['keep', 'keep/deep']);
  assert.deepEqual(plan.emptyDirectories, []);
});

test('selectedFilePlan returns nothing for an empty selection', async t => {
  const rows = await run(t, { 'a.txt': '1' }, {});
  assert.deepEqual(selectedFilePlan(rows, []), { files: [], emptyDirectories: [], directories: [] });
});

test('normalizeCompareExcludes trims, skips blanks, normalizes backslashes and deduplicates patterns', () => {
  assert.deepEqual(normalizeCompareExcludes(['  node_modules  ', '', '*.log', 'build\\out', './dist/', '*.log']), ['node_modules', '*.log', 'build/out', 'dist']);
  assert.deepEqual(normalizeCompareExcludes('node_modules\n\n  *.log  \r\n.DS_Store'), ['node_modules', '*.log', '.DS_Store']);
  assert.deepEqual(normalizeCompareExcludes(undefined), []);
  assert.deepEqual(normalizeCompareExcludes(null), []);
  assert.deepEqual(normalizeCompareExcludes([]), []);
});

test('normalizeCompareExcludes rejects absolute, parent-traversal, control and oversized patterns', () => {
  for (const pattern of ['/etc', 'C:\\Users\\x', '..', '../secret', 'src/../../x', 'a\0b', 'a\tb', 'line\nbreak']) {
    assert.throws(() => normalizeCompareExcludes([pattern]), /Exclude patterns|Use at most/, pattern);
  }
  assert.throws(() => normalizeCompareExcludes(['x'.repeat(MAX_EXCLUDE_LENGTH + 1)]), /at most 128/);
  assert.equal(normalizeCompareExcludes(['x'.repeat(MAX_EXCLUDE_LENGTH)])[0].length, MAX_EXCLUDE_LENGTH);
  assert.throws(() => normalizeCompareExcludes(Array.from({ length: MAX_COMPARE_EXCLUDES + 1 }, (_, i) => `x${i}`)), /at most 32/);
  assert.equal(normalizeCompareExcludes(Array.from({ length: MAX_COMPARE_EXCLUDES }, (_, i) => `x${i}`)).length, MAX_COMPARE_EXCLUDES);
  assert.throws(() => normalizeCompareExcludes([1]), /must be text/);
  assert.throws(() => normalizeCompareExcludes(123), /list of glob/);
});

test('createExcludeMatcher matches basename globs, nested **, single-character ? and dot-files case-sensitively', () => {
  const matcher = createExcludeMatcher(['node_modules', '*.log', '.DS_Store', '**/dist', 'file?.txt', 'src/*.tmp', 'build/**']);
  assert.equal(typeof matcher, 'function');
  assert.equal(matcher.isEmpty, false);
  // Basename patterns match files and folders at any depth, including dot-files.
  assert.equal(matcher('node_modules'), true);
  assert.equal(matcher('app/node_modules'), true);
  assert.equal(matcher('debug.log'), true);
  assert.equal(matcher('logs/2026/debug.log'), true);
  assert.equal(matcher('.debug.log'), true);
  assert.equal(matcher('.DS_Store'), true);
  assert.equal(matcher('src/.DS_Store'), true);
  // Case-sensitive on POSIX.
  assert.equal(matcher('debug.LOG'), false);
  assert.equal(matcher('Node_Modules/x'), false);
  // Nested **/dist matches the folder at any depth, but not a similarly named sibling.
  assert.equal(matcher('dist'), true);
  assert.equal(matcher('packages/web/dist'), true);
  assert.equal(matcher('packages/web/dist-old'), false);
  assert.equal(matcher('dist-old'), false);
  // ? is one character inside one segment.
  assert.equal(matcher('file1.txt'), true);
  assert.equal(matcher('nested/filea.txt'), true);
  assert.equal(matcher('file12.txt'), false);
  assert.equal(matcher('file/.txt'), false);
  // Patterns with / match the relative path, not just the basename.
  assert.equal(matcher('src/a.tmp'), true);
  assert.equal(matcher('other/a.tmp'), false);
  assert.equal(matcher('other/src/a.tmp'), false);
  // A trailing /** excludes the folder itself as well as everything under it.
  assert.equal(matcher('build'), true);
  assert.equal(matcher('build/out/app.js'), true);
  assert.equal(matcher('builder/app.js'), false);
  // Empty matcher and plain path calls.
  const none = createExcludeMatcher([]);
  assert.equal(none.isEmpty, true);
  assert.equal(none('anything.log'), false);
  assert.equal(matcher.matches('a/b.log'), true);
});

test('compare prunes excluded files and folders on both sides without false empty folder entries', async t => {
  const base = await fixture(t);
  const sourceRoot = await makeTree(path.join(base, 'src'), {
    'keep.txt': 'keep',
    'src/app.js': 'app',
    'src/node_modules/pkg/index.js': 'pkg',
    'logs/a.log': 'log',
    'logs/deep/b.log': 'log',
    'only-excluded/a.log': 'log',
    '.DS_Store': 'ds',
    'empty/': null,
    'cache/big.bin': 'cache',
  });
  const destinationRoot = await makeTree(path.join(base, 'dst'), {
    'logs/old.log': 'old',
    'src/node_modules/other.js': 'other',
  });
  const rows = byPath(await compare({
    sourceRoot, destinationRoot, source: localAdapter, destination: localAdapter,
    excludes: ['node_modules', '*.log', '.DS_Store', 'cache/**'],
  }));
  assert.deepEqual(Object.keys(rows).sort(), ['empty', 'keep.txt', 'src', 'src/app.js']);
  assert.equal(rows['empty'].source.emptyDirectory, true);
  assert.equal(rows['src'].source.emptyDirectory, false);
  assert.equal(rows['empty'].operation, 'copy');
  assert.equal(rows['keep.txt'].operation, 'copy');
  assert.equal(rows['src/app.js'].operation, 'copy');
  // Excluded folders are pruned as folders, never listed as copyable empty folders.
  assert.equal(rows['logs'], undefined);
  assert.equal(rows['only-excluded'], undefined);
  assert.equal(rows['src/node_modules'], undefined);
  assert.equal(rows['cache'], undefined);
  // The selected empty folder is still available to the apply plan.
  const plan = selectedFilePlan(Object.values(rows), ['empty', 'src/app.js']);
  assert.deepEqual(plan.emptyDirectories.map(row => row.relativePath), ['empty']);
  assert.deepEqual(plan.files.map(row => row.relativePath), ['src/app.js']);
  assert.deepEqual(plan.directories, ['empty', 'src']);
});

test('compare counts excluded entries toward the maxEntries cap and does not descend into excluded folders', async t => {
  const entriesOf = directory => {
    if (directory === '/src') return [
      { name: 'a.log', directory: false, size: 1, modifiedAt: 0 },
      { name: 'b.log', directory: false, size: 1, modifiedAt: 0 },
      { name: 'c.log', directory: false, size: 1, modifiedAt: 0 },
    ];
    return [];
  };
  const adapter = { join: (base, name) => `${base}/${name}`, async list(directory) { return entriesOf(directory); } };
  await assert.rejects(compare({ sourceRoot: '/src', destinationRoot: '/dst', source: adapter, destination: { join: adapter.join, list: async () => [] }, excludes: ['*.log'], limits: { maxEntries: 2 } }), { message: 'Comparison exceeds 2 items.' });
  // An excluded deep folder is not visited, so its depth cannot trip maxDepth.
  const treeAdapter = {
    join: (base, name) => `${base}/${name}`,
    async list(directory) {
      if (directory === '/src') return [{ name: 'skip', directory: true, size: 0, modifiedAt: 0 }];
      if (directory === '/src/skip') return [{ name: 'a', directory: true, size: 0, modifiedAt: 0 }];
      if (directory === '/src/skip/a') return [{ name: 'b', directory: true, size: 0, modifiedAt: 0 }];
      return [];
    },
  };
  const rows = await compare({ sourceRoot: '/src', destinationRoot: '/dst', source: treeAdapter, destination: { join: treeAdapter.join, list: async () => [] }, excludes: ['skip'], limits: { maxDepth: 0 } });
  assert.deepEqual(rows, []);
});

test('main.cjs freezes resolved excludes on the compare plan and rechecks selected empty folders on apply', async () => {
  const main = await fs.readFile(path.join(__dirname, '..', 'src/main/main.cjs'), 'utf8');
  assert.match(main, /comparisonPlans\.set\(id, \{ source, destination, sourceRoot, destinationRoot, entries, excludes, createdAt: Date\.now\(\) \}\);/);
  assert.match(main, /excludeMatcher: directoryCompare\.createExcludeMatcher\(plan\.excludes \|\| \[\]\)/);
  assert.match(main, /for \(const row of selection\.emptyDirectories\) \{\s*\n\s*const current = checkByPath\.get\(row\.relativePath\);\s*\n\s*if \(!current \|\| current\.reason !== row\.reason \|\| current\.operation !== row\.operation \|\| current\.source\?\.type !== 'directory' \|\| !current\.source\?\.emptyDirectory \|\| current\.destination\) throw Error\(`Folder changed since preview: \$\{row\.relativePath\}\. Compare again\.`\);/);
});

test('adversarial glob misses remain bounded on long paths', () => {
  for (const [pattern, target] of [['*a*a*a*a*a*a*a*a*b', 'a'.repeat(8192)], ['**/*a**/*a**/*a**/*b', 'aa/'.repeat(2500) + 'a']]) {
    const match = createExcludeMatcher([pattern]);
    match(target);
    const start = performance.now();
    assert.equal(match(target), false);
    assert.ok(performance.now() - start < 10);
  }
});

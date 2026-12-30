const path = require('node:path');

// Exclude globs are relative POSIX-style patterns. They are kept small and deterministic so a compare plan can freeze
// the exact rules and apply rescans behave the same way as the preview.
const MAX_COMPARE_EXCLUDES = 32;
const MAX_EXCLUDE_LENGTH = 128;
const EXCLUDE_ABSOLUTE_OR_PARENT = /^\/|^[a-zA-Z]:|(^|\/)\.\.(\/|$)/;

function normalizeCompareExcludes(input) {
  let items;
  if (input == null) items = [];
  else if (typeof input === 'string') items = input.split(/\r?\n/);
  else if (Array.isArray(input)) items = input;
  else throw Error('Excludes must be a list of glob patterns.');
  const patterns = [];
  for (const raw of items) {
    if (typeof raw !== 'string') throw Error('Exclude patterns must be text.');
    if (/[\x00-\x1f\x7f]/.test(raw)) throw Error('Exclude patterns must not contain control characters.');
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (trimmed.length > MAX_EXCLUDE_LENGTH) throw Error(`Exclude patterns must be at most ${MAX_EXCLUDE_LENGTH} characters.`);
    let pattern = trimmed.replace(/\\/g, '/').replace(/\/+/g, '/');
    const invalid = EXCLUDE_ABSOLUTE_OR_PARENT.test(pattern);
    while (pattern.startsWith('./')) pattern = pattern.slice(2);
    pattern = pattern.replace(/\/+$/, '');
    if (!pattern) {
      if (invalid) throw Error('Exclude patterns must be relative paths without "..".');
      continue;
    }
    if (invalid || EXCLUDE_ABSOLUTE_OR_PARENT.test(pattern)) throw Error('Exclude patterns must be relative paths without "..".');
    patterns.push(pattern);
  }
  if (patterns.length > MAX_COMPARE_EXCLUDES) throw Error(`Use at most ${MAX_COMPARE_EXCLUDES} exclude patterns.`);
  return [...new Set(patterns)];
}

// Each cell records whether the processed pattern matches that prefix of the target.
// One pass per token, bounded by MAX_EXCLUDE_LENGTH, with no recursive retries.
function compileGlob(pattern) {
  const tokens = pattern.match(/\*{2,}\/?|[\s\S]/g);
  return target => {
    const reachable = new Uint8Array(target.length + 1);
    reachable[0] = 1;
    for (const token of tokens) {
      if (token.endsWith('*/')) {
        // **/ consumes zero or more complete, nonempty segments.
        let inside = 0;
        for (let i = 0; i < target.length; i++) {
          if (target[i] === '/') {
            reachable[i + 1] |= inside;
            inside = 0;
          } else inside |= reachable[i];
        }
      } else if (token[0] === '*') {
        for (let i = 0; i < target.length; i++) {
          if (token.length > 1 || target[i] !== '/') reachable[i + 1] |= reachable[i];
        }
      } else {
        for (let i = target.length; i > 0; i--) {
          reachable[i] = reachable[i - 1] && (token === '?' ? target[i - 1] !== '/' : target[i - 1] === token);
        }
        reachable[0] = 0;
      }
    }
    return Boolean(reachable[target.length]);
  };
}

function createExcludeMatcher(patterns) {
  const normalized = normalizeCompareExcludes(patterns);
  const compiled = normalized.map(pattern => {
    const tests = [compileGlob(pattern)];
    if (pattern.endsWith('/**') && pattern.length > 3) tests.push(compileGlob(pattern.slice(0, -3)));
    return { hasSlash: pattern.includes('/'), tests };
  });
  const matcher = relativePath => {
    if (!compiled.length || typeof relativePath !== 'string' || !relativePath) return false;
    let clean = relativePath.replace(/\\/g, '/').replace(/^\.\//, '');
    let end = clean.length;
    while (end && clean[end - 1] === '/') end--;
    clean = clean.slice(0, end);
    if (!clean) return false;
    const basename = clean.slice(clean.lastIndexOf('/') + 1);
    for (const item of compiled) {
      const target = item.hasSlash ? clean : basename;
      if (item.tests.some(test => test(target))) return true;
    }
    return false;
  };
  matcher.matches = matcher;
  matcher.patterns = normalized;
  matcher.isEmpty = normalized.length === 0;
  return matcher;
}

async function scan(root, adapter, { maxEntries = 20_000, maxDepth = 40, signal, onProgress = () => {}, excludeMatcher } = {}) {
  const rows = new Map();
  const excluded = relative => (excludeMatcher ? excludeMatcher(relative) : false);
  let visited = 0;
  // Returns 'kept' when the folder has visible entries, 'empty' when it is truly empty, and 'dropped' when every
  // entry inside it was excluded. A dropped folder is not listed, so excluded contents never leave a false empty folder.
  const visit = async (absolute, relative, depth) => {
    if (signal?.aborted) throw Error('Comparison cancelled.');
    if (depth > maxDepth) throw Error(`Comparison exceeds ${maxDepth} folder levels.`);
    const children = await adapter.list(absolute);
    if (signal?.aborted) throw Error('Comparison cancelled.');
    let kept = false;
    let hadEntries = false;
    for (const entry of children) {
      if (signal?.aborted) throw Error('Comparison cancelled.');
      if (entry.name === '.' || entry.name === '..') continue;
      hadEntries = true;
      visited++;
      if (visited > maxEntries) throw Error(`Comparison exceeds ${maxEntries} items.`);
      const rel = relative ? path.posix.join(relative, entry.name) : entry.name;
      if (excluded(rel)) continue;
      const target = adapter.join(absolute, entry.name);
      if (entry.link) {
        rows.set(rel, { relativePath: rel, type: 'link', size: entry.size, modifiedAt: entry.modifiedAt });
        onProgress(visited);
        kept = true;
        continue;
      }
      if (entry.directory) {
        const state = await visit(target, rel, depth + 1);
        if (state === 'dropped') continue;
        rows.set(rel, { relativePath: rel, type: 'directory', size: entry.size, modifiedAt: entry.modifiedAt });
        onProgress(visited);
        kept = true;
      } else {
        rows.set(rel, { relativePath: rel, type: 'file', size: entry.size, modifiedAt: entry.modifiedAt });
        onProgress(visited);
        kept = true;
      }
    }
    if (!hadEntries) return 'empty';
    return kept ? 'kept' : 'dropped';
  };
  await visit(root, '', 0);
  return rows;
}

async function compare({ sourceRoot, destinationRoot, source, destination, timestampPrecisionMs = 2000, limits, signal, onProgress, excludes, excludeMatcher }) {
  const matcher = excludeMatcher || (excludes === undefined ? undefined : createExcludeMatcher(excludes));
  const counts = [0, 0];
  const track = side => count => {
    counts[side] = count;
    onProgress?.(counts[0] + counts[1]);
  };
  const [left, right] = await Promise.all([
    scan(sourceRoot, source, { ...limits, signal, onProgress: track(0), excludeMatcher: matcher }),
    scan(destinationRoot, destination, { ...limits, signal, onProgress: track(1), excludeMatcher: matcher }),
  ]);
  // Every ancestor of every source row, so each folder's emptiness is one Set lookup instead of a scan of all rows.
  const parentFolders = new Set();
  for (const name of left.keys()) {
    for (let index = name.indexOf('/'); index !== -1; index = name.indexOf('/', index + 1)) parentFolders.add(name.slice(0, index));
  }
  for (const [name, entry] of left) if (entry.type === 'directory') entry.emptyDirectory = !parentFolders.has(name);
  const normalizeCollision = value => value.normalize('NFC').toLocaleLowerCase('en-US');
  const indexNames = rows => {
    const index = new Map();
    for (const name of rows.keys()) {
      const key = normalizeCollision(name);
      if (!index.has(key)) index.set(key, new Set());
      index.get(key).add(name);
    }
    return index;
  };
  const targetNames = indexNames(right), sourceNames = indexNames(left);
  const names = [...new Set([...left.keys(), ...right.keys()])].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
  const result = names.map(relativePath => {
    const sourceEntry = left.get(relativePath) || null;
    const destinationEntry = right.get(relativePath) || null;
    let reason; let operation = null;
    const collisionTarget = targetNames.get(normalizeCollision(relativePath));
    const collisionSource = sourceNames.get(normalizeCollision(relativePath));
    if ((collisionTarget && (collisionTarget.size > 1 || !collisionTarget.has(relativePath))) || collisionSource?.size > 1) { reason = 'path-conflict'; operation = 'conflict'; }
    // Symbolic links are listed but never transferred, so they are not selected and have no operation.
    else if (sourceEntry?.type === 'link') reason = 'link';
    else if (!destinationEntry) { reason = 'source-only'; operation = 'copy'; }
    else if (!sourceEntry) reason = 'destination-only';
    else if (sourceEntry.type !== destinationEntry.type) { reason = 'type-conflict'; operation = 'conflict'; }
    else if (sourceEntry.type !== 'file') reason = 'probably-equal';
    else if (sourceEntry.size === destinationEntry.size && Math.abs(sourceEntry.modifiedAt - destinationEntry.modifiedAt) <= timestampPrecisionMs) reason = 'probably-equal';
    else { reason = 'different'; operation = 'update'; }
    return { relativePath, source: sourceEntry, destination: destinationEntry, reason, operation, selected: operation === 'copy' || operation === 'update' };
  });
  const conflicts = new Set(result.filter(row => row.operation === 'conflict').map(row => row.relativePath));
  for (const row of result) {
    const parts = row.relativePath.split('/');
    if (parts.slice(0, -1).some((_, i) => conflicts.has(parts.slice(0, i + 1).join('/')))) {
      row.reason = 'path-conflict'; row.operation = 'conflict'; row.selected = false;
    }
  }
  return result;
}

function selectedFilePlan(entries, selectedPaths) {
  const conflicts = new Set(entries.filter(row => row.operation === 'conflict').map(row => row.relativePath));
  const selected = new Set(selectedPaths.filter(name => {
    const parts = name.split('/');
    return !parts.some((_, i) => conflicts.has(parts.slice(0, i + 1).join('/')));
  }));
  const files = entries.filter(row => selected.has(row.relativePath) && row.source?.type === 'file' && row.operation && row.operation !== 'conflict');
  const emptyDirectories = entries.filter(row => selected.has(row.relativePath) && row.source?.type === 'directory' && row.source.emptyDirectory && row.operation === 'copy');
  const directories = new Set();
  for (const row of files) {
    const components = row.relativePath.split('/').slice(0, -1);
    for (let depth = 1; depth <= components.length; depth++) directories.add(components.slice(0, depth).join('/'));
  }
  for (const row of emptyDirectories) {
    const components = row.relativePath.split('/');
    for (let depth = 1; depth <= components.length; depth++) directories.add(components.slice(0, depth).join('/'));
  }
  return { files, emptyDirectories, directories: [...directories].sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b)) };
}

module.exports = { compare, selectedFilePlan, normalizeCompareExcludes, createExcludeMatcher, MAX_COMPARE_EXCLUDES, MAX_EXCLUDE_LENGTH };

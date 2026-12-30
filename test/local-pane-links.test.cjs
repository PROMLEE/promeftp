// R07: the Local pane lists symbolic links the way the remote pane does. Reads main.cjs source text, because the
// handler needs Electron (the same approach as auth-command-wiring.test.cjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const main = fs.readFileSync(path.join(__dirname, '..', 'src/main/main.cjs'), 'utf8');
const start = main.indexOf("handle('local-list', async directory => {");
const end = main.indexOf("\n});", start);
const handler = main.slice(start, end);

test('the local listing keeps symbolic links in the entry filter', () => {
  assert.match(handler, /entry\.isFile\(\) \|\| entry\.isDirectory\(\) \|\| entry\.isSymbolicLink\(\)/);
});

test('each local entry is marked as a link and follows the link with stat', () => {
  assert.match(handler, /const link = entry\.isSymbolicLink\(\);/);
  assert.match(handler, /fs\.stat\(path\.join\(resolved, entry\.name\)\)/);
  assert.match(handler, /return \{ name: entry\.name, directory: attributes \? attributes\.isDirectory\(\) : false, link, /);
});

test('a dangling link is listed without failing the whole listing', () => {
  assert.match(handler, /\.catch\(error => \{ if \(link\) return null; throw error; \}\)/);
  assert.match(handler, /size: attributes\?\.isFile\(\) \? attributes\.size : undefined/);
});

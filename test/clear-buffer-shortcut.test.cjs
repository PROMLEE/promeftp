// Clear Buffer has a second, user-recorded key. It is a catalog entry like Snippets (alternate key): Settings lists it
// under Terminal, it has no default, and it is not shown in the Terminal menu. Reads the source text, so Electron is not needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const main = fs.readFileSync(path.join(root, 'src/main/main.cjs'), 'utf8');
const renderer = fs.readFileSync(path.join(root, 'src/renderer/renderer.js'), 'utf8');
const localization = fs.readFileSync(path.join(root, 'src/renderer/localization.js'), 'utf8');

const catalogStart = main.indexOf('const shortcutCatalog = [');
const catalog = main.slice(catalogStart, main.indexOf('];', catalogStart));
const entryLine = id => catalog.split('\n').find(line => line.includes(`{ id: '${id}',`));

test('Clear Buffer keeps its default key and has a second, empty catalog entry', () => {
  assert.match(entryLine('clear'), /accel: 'CmdOrCtrl\+K', scope: 'terminal', menu: 'Terminal'/);
  const alt = entryLine('clear-alt');
  assert.ok(alt, 'clear-alt is in the shortcut catalog');
  assert.match(alt, /label: 'Clear Buffer \(alternate key\)', accel: '', scope: 'terminal' \}/);
  assert.doesNotMatch(alt, /menu:/, 'the alternate key does not add a Terminal menu item');
});

test('the renderer runs Clear Buffer for either key', () => {
  assert.match(renderer, /if \(command === 'clear' \|\| command === 'clear-alt'\) session\.terminal\.clear\(\);/);
});

test('the alternate label has a translation row in every language', () => {
  const row = localization.split('\n').find(line => line.startsWith('Clear Buffer (alternate key)|'));
  assert.ok(row, 'translation row exists');
  const fields = row.split('|');
  assert.equal(fields.length, 4);
  assert.ok(fields.slice(1).every(field => field.trim()), 'ko, ja and zh are filled');
});

test('the terminal context menu shows the current key of Clear Buffer, Find and the split items', () => {
  const menu = renderer.slice(renderer.indexOf("[t('Find…'), showSearch"), renderer.indexOf("[t('Close Pane')"));
  assert.match(menu, /\[t\('Find…'\), showSearch, true, undefined, 'find'\]/);
  assert.match(menu, /\[t\('Clear Buffer'\), [^\n]*, true, undefined, 'clear'\]/);
  assert.match(menu, /t\('Split Right'\), [^\n]*'split'\]/);
  assert.match(menu, /t\('Split Down'\), [^\n]*'split-down'\]/);
  assert.match(renderer, /\.\.\.\(entry\[4\] && \{ shortcutId: entry\[4\] \}\)/);
  assert.match(main, /shortcutById\.has\(id\) \? effectiveShortcut\(id\) : undefined/);
});

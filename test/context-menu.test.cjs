// The context-menu template built from the renderer's entries (context-menu.cjs). Pure: Electron is not needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { menuTemplate, MAX_ITEMS, MAX_LABEL } = require('../src/main/context-menu.cjs');

const root = path.join(__dirname, '..');

// Records what the builder asks for: accelerators and clicked ids.
function options() {
  const clicks = [], accelerators = [];
  return {
    clicks, accelerators,
    accelerator: id => { accelerators.push(id); return id === 'tab.close' ? 'Cmd+W' : undefined; },
    onClick: id => clicks.push(id),
  };
}

test('a flat list keeps its order, separators and enabled state', () => {
  const template = menuTemplate([
    { id: 0, label: 'Rename Tab…' },
    null,
    { id: 1, label: 'Close Tab', enabled: false, shortcutId: 'tab.close' },
  ], options());
  assert.deepEqual(template.map(item => item.label ?? item.type), ['Rename Tab…', 'separator', 'Close Tab']);
  assert.equal(template[0].enabled, true);
  assert.equal(template[2].enabled, false);
  assert.equal(template[2].accelerator, 'Cmd+W');
  assert.equal(template[0].accelerator, undefined);
});

test('a checked entry becomes a checkbox item', () => {
  const [item] = menuTemplate([{ id: 0, label: 'Default', checked: true }], options());
  assert.equal(item.type, 'checkbox');
  assert.equal(item.checked, true);
});

test('labels longer than 120 characters or not strings are rejected', () => {
  assert.throws(() => menuTemplate([{ id: 0, label: 'x'.repeat(MAX_LABEL + 1) }], options()), /label/);
  assert.equal(menuTemplate([{ id: 0, label: 'x'.repeat(MAX_LABEL) }], options()).length, 1);
  assert.throws(() => menuTemplate([{ id: 0, label: 5 }], options()), /label/);
});

test('ids must be integers', () => {
  assert.throws(() => menuTemplate([{ id: '0', label: 'x' }], options()), /id must be an integer/);
  assert.throws(() => menuTemplate([{ label: 'x' }], options()), /id must be an integer/);
});

test('main.cjs routes context-menu through the template and rejects malformed menus quietly', () => {
  const main = fs.readFileSync(path.join(root, 'src/main/main.cjs'), 'utf8');
  assert.match(main, /require\('\.\/context-menu\.cjs'\)/);
  assert.match(main, /menuTemplate\(entries, \{/);
  assert.doesNotMatch(main, /swatch/i);
  assert.match(main, /catch \{\s*\/\/ A malformed menu[^\n]*\n\s*resolve\(null\);/);
});

test('build-macos.sh copies context-menu.cjs with the other main-process modules', () => {
  const build = fs.readFileSync(path.join(root, 'scripts/build-macos.sh'), 'utf8');
  assert.ok(build.includes('ditto src "$resource/src"'));
  assert.ok(fs.existsSync(path.join(root, 'src/main/context-menu.cjs')));
});

test('a click reports the id of the item that was chosen', () => {
  const opts = options();
  const template = menuTemplate([{ id: 3, label: 'Rename Tab…' }, null, { id: 4, label: 'Close Tab' }], opts);
  template[2].click();
  template[0].click();
  assert.deepEqual(opts.clicks, [4, 3]);
});

test('more than 64 items are rejected, separators included', () => {
  const flat = Array.from({ length: MAX_ITEMS + 1 }, (_, id) => ({ id, label: 'x' }));
  assert.throws(() => menuTemplate(flat, options()), /more than 64 items/);
  const exact = Array.from({ length: MAX_ITEMS }, (_, id) => ({ id, label: 'x' }));
  assert.equal(menuTemplate(exact, options()).length, MAX_ITEMS);
});

test('submenu and swatch fields are ignored: menus are flat', () => {
  const [item] = menuTemplate([{ id: 0, label: 'Tab Color', submenu: [{ id: 1, label: 'Red' }], swatch: '#ef626b' }], options());
  assert.equal(item.submenu, undefined);
  assert.equal(item.icon, undefined);
  assert.equal(item.label, 'Tab Color');
});


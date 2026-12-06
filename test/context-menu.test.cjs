// The context-menu template built from the renderer's entries (context-menu.cjs). Pure: Electron is not needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { menuTemplate, swatchBitmap, MAX_ITEMS, MAX_LABEL } = require('../context-menu.cjs');

const root = path.join(__dirname, '..');

// Records what the builder asks for: swatch colors, accelerators and clicked ids.
function options() {
  const clicks = [], swatches = [], accelerators = [];
  return {
    clicks, swatches, accelerators,
    accelerator: id => { accelerators.push(id); return id === 'tab.close' ? 'Cmd+W' : undefined; },
    swatch: hex => { swatches.push(hex); return { hex }; },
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

test('a submenu nests its entries and has no click of its own', () => {
  const [parent] = menuTemplate([{ id: 0, label: 'Tab Color', submenu: [{ id: 1, label: 'Red' }, null, { id: 2, label: 'Blue' }] }], options());
  assert.equal(parent.label, 'Tab Color');
  assert.equal(parent.click, undefined);
  assert.deepEqual(parent.submenu.map(item => item.label ?? item.type), ['Red', 'separator', 'Blue']);
});

test('a click reports the id of the item that was chosen, at any level', () => {
  const opts = options();
  const template = menuTemplate([{ id: 4, label: 'Tab Color', submenu: [{ id: 5, label: 'Red' }] }, { id: 6, label: 'Close' }], opts);
  template[0].submenu[0].click();
  template[1].click();
  assert.deepEqual(opts.clicks, [5, 6]);
});

test('a valid #rrggbb swatch sets the icon from the swatch builder', () => {
  const opts = options();
  const [item] = menuTemplate([{ id: 0, label: 'Red', swatch: '#ef626b' }], opts);
  assert.deepEqual(opts.swatches, ['#ef626b']);
  assert.deepEqual(item.icon, { hex: '#ef626b' });
});

test('no swatch leaves the icon unset', () => {
  const opts = options();
  const [item] = menuTemplate([{ id: 0, label: 'Default' }], opts);
  assert.equal(item.icon, undefined);
  assert.deepEqual(opts.swatches, []);
});

test('an invalid swatch is rejected', () => {
  for (const swatch of ['red', '#abc', '#ef626bff', 'url(https://example.com/x.png)', '#ef626g', 7]) {
    assert.throws(() => menuTemplate([{ id: 0, label: 'Red', swatch }], options()), /swatch must be a #rrggbb/, String(swatch));
  }
});

test('a second submenu level is rejected', () => {
  const nested = [{ id: 0, label: 'A', submenu: [{ id: 1, label: 'B', submenu: [{ id: 2, label: 'C' }] }] }];
  assert.throws(() => menuTemplate(nested, options()), /submenus nest at most 1 level/);
});

test('more than 64 items are rejected, counting submenu items and separators', () => {
  const flat = Array.from({ length: MAX_ITEMS + 1 }, (_, id) => ({ id, label: 'x' }));
  assert.throws(() => menuTemplate(flat, options()), /more than 64 items/);
  const exact = Array.from({ length: MAX_ITEMS }, (_, id) => ({ id, label: 'x' }));
  assert.equal(menuTemplate(exact, options()).length, MAX_ITEMS);
  const nested = [{ id: 0, label: 'Parent', submenu: Array.from({ length: MAX_ITEMS }, (_, id) => ({ id: id + 1, label: 'x' })) }];
  assert.throws(() => menuTemplate(nested, options()), /more than 64 items/);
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

test('a submenu must be a list and entries must be objects or null', () => {
  assert.throws(() => menuTemplate('nope', options()), /list/);
  assert.throws(() => menuTemplate([{ id: 0, label: 'A', submenu: 'x' }], options()), /submenu must be a list/);
  assert.throws(() => menuTemplate([42], options()), /null or an object/);
});

test('unknown fields are ignored and the entries are not mutated', () => {
  const entry = { id: 0, label: 'Red', extra: { deep: true }, click: () => {}, icon: 'x' };
  const [item] = menuTemplate([entry], options());
  assert.equal(item.icon, undefined);
  assert.equal(item.extra, undefined);
  assert.equal(typeof item.click, 'function');
  assert.notEqual(item.click, entry.click);
});

test('swatchBitmap draws a filled dot with transparent corners', () => {
  const size = 32;
  const buffer = swatchBitmap('#ef626b', size);
  assert.equal(buffer.length, size * size * 4);
  const pixel = (x, y) => [...buffer.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)];
  // BGRA: blue, green, red, alpha.
  assert.deepEqual(pixel(16, 16), [0x6b, 0x62, 0xef, 255]);
  assert.equal(pixel(0, 0)[3], 0);
  assert.equal(pixel(31, 31)[3], 0);
  const edge = pixel(2, 16)[3];
  assert.ok(edge > 0 && edge < 255, `edge alpha ${edge} should be antialiased`);
  assert.throws(() => swatchBitmap('url(x)'), /swatch must be a #rrggbb/);
});

test('main.cjs routes context-menu through the template and rejects malformed menus quietly', () => {
  const main = fs.readFileSync(path.join(root, 'main.cjs'), 'utf8');
  assert.match(main, /require\('\.\/context-menu\.cjs'\)/);
  assert.match(main, /menuTemplate\(entries, \{/);
  assert.match(main, /catch \{\s*\/\/ A malformed menu[^\n]*\n\s*resolve\(null\);/);
});

test('build-macos.sh copies context-menu.cjs with the other main-process modules', () => {
  const build = fs.readFileSync(path.join(root, 'build-macos.sh'), 'utf8');
  assert.match(build, /\bcontext-menu\.cjs\b/);
});

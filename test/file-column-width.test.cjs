// The size, modified and type columns of the SFTP file list take their width from one saved setting.
// The helpers are pure; the drag test runs the renderer in a headless Chromium (Playwright) against a stubbed
// window.promeftp bridge. When Playwright or its browser is not installed, the drag test is skipped with that reason.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { clampColumnWidth, normalizeColumnWidths, fileColumnWidthDefaults } = require('../src/renderer/file-view.js');

const root = path.join(__dirname, '..');
let chromium;
try { ({ chromium } = require('playwright')); } catch {}

test('a column width is clamped to its range, and a missing or non-numeric width is the default', () => {
  assert.equal(clampColumnWidth('size', 10), 44);
  assert.equal(clampColumnWidth('size', 500), 140);
  assert.equal(clampColumnWidth('size', 90.4), 90);
  assert.equal(clampColumnWidth('modifiedAt', 150), 150);
  assert.equal(clampColumnWidth('type', 'wide'), 52);
  assert.equal(clampColumnWidth('name', 80), undefined);
});

test('saved column widths are read back with defaults for anything missing or damaged', () => {
  assert.deepEqual(normalizeColumnWidths(null), fileColumnWidthDefaults);
  assert.deepEqual(normalizeColumnWidths('nope'), fileColumnWidthDefaults);
  assert.deepEqual(normalizeColumnWidths({ size: '90', type: 'x' }), { size: 90, modifiedAt: 118, type: 52 });
  assert.deepEqual(normalizeColumnWidths({ size: 999, modifiedAt: 1, type: 80 }), { size: 140, modifiedAt: 84, type: 80 });
});

// A bridge where every call resolves. Sessions only change when the test emits an event.
function stubBridge() {
  const defaults = { profiles: [], 'bookmark-folders': [], 'connection-history': [], snippets: [], workspaces: [], 'transfer-list': [],
    'config-aliases': [], 'config-files': [], 'terminal-triggers': [], 'keyboard-shortcuts': {}, appearance: {}, 'preferences-data': {},
    'application-info': {}, 'local-shortcuts': [], 'global-auth-rules': [], 'sftp-favorites': [], 'agent-info': {}, 'update-status': {} };
  let onSession = () => {};
  window.__emit = payload => onSession(payload);
  window.promeftp = new Proxy({}, { get(_, name) {
    if (name === 'onSession') return callback => { onSession = callback; };
    if (name.startsWith('on')) return () => {};
    return (...args) => {
      if (name === 'local-list') return Promise.resolve({ directory: '/local', entries: [{ name: 'local.txt', size: 1, modifiedAt: 0 }] });
      if (name === 'sftp' && args[1] === 'list') return Promise.resolve({ directory: '/remote', entries: [{ name: 'remote.txt', size: 1234, modifiedAt: 1700000000000 }] });
      return Promise.resolve(name in defaults ? defaults[name] : null);
    };
  } });
}

async function withPage(t, run) {
  if (!chromium) return t.skip('Playwright is not installed');
  let browser;
  try { browser = await chromium.launch(); } catch (error) { return t.skip('Chromium is not available: ' + error.message.split('\n')[0]); }
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(stubBridge);
    await page.goto('file://' + path.join(root, 'src/renderer/index.html'));
    await page.waitForFunction(() => typeof start === 'function' && typeof createSplit === 'function');
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

test('dragging a column edge in the SFTP header widens that column without sorting, and double-click restores it', t => withPage(t, async page => {
  await page.evaluate(async () => {
    const settle = () => new Promise(resolve => setTimeout(resolve, 50));
    const id = start({ label: 'one', host: 'one' }, 'sftp', {});
    __emit({ id, event: 'ready' });
    await settle();
  });
  const sizeHeader = page.locator('.remote-file-panes .file-sort button[data-column=size]').first();
  const sizeCell = page.locator('.remote-file-panes .file-size').first();
  const grip = sizeHeader.locator('.file-col-grip');
  const cellWidth = () => sizeCell.evaluate(element => element.getBoundingClientRect().width);
  const headerWidth = () => sizeHeader.evaluate(element => element.getBoundingClientRect().width);
  const before = await cellWidth();

  // Drag the size column's left edge 20px to the left. The column grows by the same amount.
  const box = await grip.boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 20, y, { steps: 5 });
  await page.mouse.up();
  const dragged = await cellWidth();
  const result = await page.evaluate(() => ({
    variable: document.documentElement.style.getPropertyValue('--file-size-width'),
    modifiedVariable: document.documentElement.style.getPropertyValue('--file-modified-width'),
    saved: localStorage.getItem('sftp-column-widths'),
    sortSaved: localStorage.getItem('sftp-sort'),
    sizeSort: document.querySelector('.remote-file-panes .file-sort button[data-column=size]').getAttribute('aria-sort'),
    nameSort: document.querySelector('.remote-file-panes .file-sort button[data-column=name]').getAttribute('aria-sort'),
  }));
  assert.equal(result.variable, '86px');
  assert.equal(result.modifiedVariable, '118px');
  assert.equal(JSON.parse(result.saved).size, 86);
  // The click that ends the drag does not sort the list.
  assert.equal(result.sortSaved, null);
  assert.equal(result.sizeSort, 'none');
  assert.equal(result.nameSort, 'ascending');
  // Rows and the header share the same width for the size column.
  assert.equal(Math.round(dragged - before), 20);
  assert.equal(Math.round(await headerWidth()), Math.round(dragged));

  // Double-clicking the grip restores the default width and saves it.
  await grip.dblclick();
  const restored = await page.evaluate(() => ({
    variable: document.documentElement.style.getPropertyValue('--file-size-width'),
    saved: JSON.parse(localStorage.getItem('sftp-column-widths')).size,
    sizeSort: document.querySelector('.remote-file-panes .file-sort button[data-column=size]').getAttribute('aria-sort'),
  }));
  assert.equal(restored.variable, '66px');
  assert.equal(restored.saved, 66);
  assert.equal(restored.sizeSort, 'none');
}));

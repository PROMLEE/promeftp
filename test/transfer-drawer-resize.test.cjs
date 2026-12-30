// The transfer panel's height can be set by dragging its top edge or with the arrow keys. The height is saved on this
// device, kept between the minimum and 80% of the workspace, and used again after the window reloads.
// The renderer runs in a headless Chromium (Playwright) against a stubbed window.promeftp bridge.
// When Playwright or its browser is not installed, these tests are skipped with that reason.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.join(__dirname, '..');
let chromium;
try { ({ chromium } = require('playwright')); } catch {}

// A bridge where every call resolves with its default. The transfer panel needs no sessions.
function stubBridge() {
  const defaults = { profiles: [], 'bookmark-folders': [], 'connection-history': [], snippets: [], workspaces: [], 'transfer-list': [],
    'config-aliases': [], 'config-files': [], 'terminal-triggers': [], 'keyboard-shortcuts': {}, appearance: {}, 'preferences-data': {},
    'application-info': {}, 'local-shortcuts': [], 'global-auth-rules': [], 'sftp-favorites': [], 'agent-info': {}, 'update-status': {} };
  window.__emit = () => {};
  window.promeftp = new Proxy({}, { get(_, name) {
    if (name === 'onSession') return () => {};
    if (name.startsWith('on')) return () => {};
    return () => Promise.resolve(name in defaults ? defaults[name] : null);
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
    await page.waitForFunction(() => typeof showTransferDrawer === 'function' && typeof applyTransferDrawerHeight === 'function');
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

// The panel's height in pixels, and the workspace's height, measured from the page.
const panelHeight = page => page.evaluate(() => Math.round(document.getElementById('transfer-drawer').getBoundingClientRect().height));
const workspaceHeight = page => page.evaluate(() => Math.round(document.getElementById('workspace').getBoundingClientRect().height));

// Drags the panel's top edge so that the panel's bottom stays where it is and its top moves to targetY.
async function dragEdgeTo(page, targetY) {
  const handle = await page.locator('#transfer-drawer-resize').boundingBox();
  const x = handle.x + handle.width / 2;
  await page.mouse.move(x, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, targetY, { steps: 6 });
  await page.mouse.up();
}

async function openPanel(page) {
  await page.evaluate(() => showTransferDrawer());
  await page.waitForFunction(() => !document.getElementById('transfer-drawer').hidden);
}

test('the transfer panel keeps its fitted height until its edge is dragged', t => withPage(t, async page => {
  await openPanel(page);
  const workspace = await workspaceHeight(page);
  assert.ok(await panelHeight(page) <= Math.round(workspace * 0.38) + 1, 'fitted height is at most 38% of the workspace');
  assert.equal(await page.evaluate(() => localStorage.getItem('transfer-drawer-height')), null);
  assert.equal(await page.locator('#transfer-drawer-resize').isVisible(), true);
}));

test('dragging the top edge sets a height that is saved and used after a reload', t => withPage(t, async page => {
  await openPanel(page);
  const bottom = await page.evaluate(() => document.getElementById('workspace').getBoundingClientRect().bottom);
  await dragEdgeTo(page, bottom - 320);
  assert.ok(Math.abs(await panelHeight(page) - 320) <= 2, `panel is about 320px, got ${await panelHeight(page)}`);
  assert.equal(await page.evaluate(() => localStorage.getItem('transfer-drawer-height')), String(await panelHeight(page)));

  await page.reload();
  await page.waitForFunction(() => typeof showTransferDrawer === 'function');
  await openPanel(page);
  assert.ok(Math.abs(await panelHeight(page) - 320) <= 2, 'the saved height is used after reload');
}));

test('the panel height stays between 120px and 80% of the workspace', t => withPage(t, async page => {
  await openPanel(page);
  const bottom = await page.evaluate(() => document.getElementById('workspace').getBoundingClientRect().bottom);
  const workspace = await workspaceHeight(page);

  await dragEdgeTo(page, 0);
  assert.ok(Math.abs(await panelHeight(page) - Math.round(workspace * 0.8)) <= 2, 'dragging to the top stops at 80%');

  await dragEdgeTo(page, bottom - 10);
  assert.equal(await panelHeight(page), 120, 'dragging to the bottom stops at 120px');
}));

test('arrow keys on the panel edge change its height by 24px', t => withPage(t, async page => {
  await openPanel(page);
  const bottom = await page.evaluate(() => document.getElementById('workspace').getBoundingClientRect().bottom);
  await dragEdgeTo(page, bottom - 300);
  const before = await panelHeight(page);
  await page.locator('#transfer-drawer-resize').focus();
  await page.keyboard.press('ArrowUp');
  assert.equal(await panelHeight(page), before + 24);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  assert.equal(await panelHeight(page), before - 24);
  assert.equal(await page.locator('#transfer-drawer-resize').getAttribute('aria-valuenow'), String(before - 24));
}));

test('the edge handle is hidden while the panel is closed', t => withPage(t, async page => {
  await openPanel(page);
  await page.evaluate(() => hideTransferDrawer());
  assert.equal(await page.locator('#transfer-drawer-resize').isHidden(), true);
  assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('workspace')).getPropertyValue('--transfer-drawer-height').trim()), '0px');
}));

// The "Update with Open Tabs" picker lists the open tabs, starts with all of them selected, and never resolves
// an empty selection. The renderer runs in a headless Chromium (Playwright) against a stubbed window.promeftp bridge.
// When Playwright or its browser is not installed, these tests are skipped with that reason.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.join(__dirname, '..');
let chromium;
try { ({ chromium } = require('playwright')); } catch {}

// A bridge where every call resolves to an empty default. Sessions only change when the test emits an event.
function stubBridge() {
  const defaults = { profiles: [], 'bookmark-folders': [], 'connection-history': [], snippets: [], workspaces: [], 'transfer-list': [],
    'config-aliases': [], 'config-files': [], 'terminal-triggers': [], 'keyboard-shortcuts': {}, appearance: {}, 'preferences-data': {},
    'application-info': {}, 'global-auth-rules': [], 'sftp-favorites': [], 'agent-info': {}, 'update-status': {} };
  let onSession = () => {};
  window.__emit = payload => onSession(payload);
  window.promeftp = new Proxy({}, { get(_, name) {
    if (name === 'onSession') return callback => { onSession = callback; };
    if (name.startsWith('on')) return () => {};
    return (...args) => {
      if (name === 'local-list') return Promise.resolve({ directory: '/local', entries: [] });
      if (name === 'sftp' && args[1] === 'list') return Promise.resolve({ directory: '/remote', entries: [] });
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
    await page.waitForFunction(() => typeof start === 'function' && typeof pickUpdateTabs === 'function');
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

// Opens an SFTP tab (its folder comes from the stubbed listing, /remote) and a terminal tab, then starts the picker for a saved workspace.
// The picker's result lands on window.__picked as the labels of the chosen tabs, or null when cancelled.
async function openPicker(page, groups = ['', '']) {
  await page.evaluate(async groups => {
    const settle = () => new Promise(resolve => setTimeout(resolve, 50));
    const first = start({ label: 'one', host: 'one' }, 'sftp', {});
    __emit({ id: first, event: 'ready' });
    const second = start({ label: 'two', host: 'two' }, 'ssh', {});
    __emit({ id: second, event: 'ready' });
    await settle();
    const tabs = tabRecords.filter(tab => !tab.agent);
    tabs.forEach((tab, index) => { tab.group = groups[index]; });
    window.__picked = undefined;
    pickUpdateTabs({ id: 'w1', name: 'Work' }).then(chosen => {
      window.__picked = chosen && tabRecords.filter(tab => chosen.has(tab.element)).map(tab => tab.label);
    });
    await settle();
  }, groups);
}

function readDialog(page) {
  return page.evaluate(() => {
    const dialog = document.querySelector('dialog.workspace-update-dialog');
    const boxes = [...dialog.querySelectorAll('.workspace-update-list input[type=checkbox]')];
    return {
      open: dialog.open,
      boxes: boxes.map(box => box.checked),
      labels: [...dialog.querySelectorAll('.workspace-update-text')].map(node => node.textContent),
      status: dialog.querySelector('.workspace-update-status').textContent,
      applyDisabled: [...dialog.querySelectorAll('button.primary')][0].disabled,
    };
  });
}

function clickBox(page, index) {
  return page.evaluate(index => document.querySelectorAll('.workspace-update-list input[type=checkbox]')[index].click(), index);
}

function clickButton(page, className) {
  return page.evaluate(className => document.querySelector(`dialog.workspace-update-dialog button.${className}`).click(), className);
}

test('the picker starts with every open tab selected and never resolves an empty selection', async t => {
  await withPage(t, async page => {
    await openPicker(page);
    const start = await readDialog(page);
    assert.equal(start.open, true);
    assert.deepEqual(start.boxes, [true, true]);
    assert.match(start.labels[0], /one · SFTP/);
    assert.match(start.labels[0], /\/remote/, 'the SFTP folder shows under the tab name');
    assert.match(start.labels[1], /two · SSH/);
    assert.equal(start.status, 'Selected tabs: 2 / 2');
    assert.equal(start.applyDisabled, false);

    await clickBox(page, 0);
    assert.equal((await readDialog(page)).status, 'Selected tabs: 1 / 2');
    await clickBox(page, 1);
    const none = await readDialog(page);
    assert.equal(none.status, 'Selected tabs: 0 / 2');
    assert.equal(none.applyDisabled, true);

    await clickBox(page, 1);
    await clickButton(page, 'primary');
    await page.waitForFunction(() => window.__picked !== undefined);
    assert.deepEqual(await page.evaluate(() => window.__picked), ['two']);
  });
});

test('the picker resolves null when cancelled and the group box selects its whole group', async t => {
  await withPage(t, async page => {
    await openPicker(page, ['Prod', 'Prod']);
    const grouped = await readDialog(page);
    assert.deepEqual(grouped.boxes, [true, true, true], 'group box, then each tab');

    await clickBox(page, 0);
    const cleared = await readDialog(page);
    assert.deepEqual(cleared.boxes, [false, false, false]);
    assert.equal(cleared.applyDisabled, true);

    await clickBox(page, 0);
    assert.equal((await readDialog(page)).status, 'Selected tabs: 2 / 2');

    await page.evaluate(() => document.querySelector('dialog.workspace-update-dialog button:not(.primary)').click());
    await page.waitForFunction(() => window.__picked !== undefined);
    assert.equal(await page.evaluate(() => window.__picked), null);
  });
});

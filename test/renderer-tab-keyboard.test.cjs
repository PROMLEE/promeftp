// The session tab strip is a tablist (review R-10): its tabs are tab roles inside it, one tab is in the tab order (roving
// tabindex), and Left, Right, Home and End move focus between the visible tabs.
// The renderer runs in a headless Chromium (Playwright) against a stubbed window.promeftp bridge.
// When Playwright or its browser is not installed, these tests are skipped with that reason.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.join(__dirname, '..');
let chromium;
try { ({ chromium } = require('playwright')); } catch {}

// Every bridge call resolves with an empty or default value.
function stubBridge() {
  const defaults = { profiles: [], 'bookmark-folders': [], 'connection-history': [], snippets: [], workspaces: [], 'workspace-folders': [],
    'transfer-list': [], 'config-aliases': [], 'config-files': [], 'terminal-triggers': [], 'keyboard-shortcuts': {}, appearance: {},
    'preferences-data': {}, 'application-info': {}, 'global-auth-rules': [], 'sftp-favorites': [], 'agent-info': {}, 'update-status': {} };
  window.promeftp = new Proxy({}, { get(_, name) {
    if (name.startsWith('on')) return () => {};
    return (...args) => Promise.resolve(name in defaults ? defaults[name] : null);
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
    await page.waitForFunction(() => typeof restoreWorkspace === 'function');
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

// Opens local tabs under one workspace, the same way the tab menu tests do.
const openTabs = (page, count) => page.evaluate(count => {
  const panes = Array.from({ length: count }, (_, index) => index);
  restoreWorkspace({ name: 'Work', tabs: panes.map(() => ({ mode: 'local', input: { label: 'Local Shell' } })),
    panes: panes.map(index => ({ name: '', group: '', groupColor: '', color: '', tree: index, focus: index })), active: 0 });
  panes.forEach(index => { tabRecords[index].group = ''; });
  renderTabs();
}, count);

const settle = page => page.evaluate(() => new Promise(resolve => setTimeout(resolve, 50)));

test('R10: the tab strip is a tablist that owns every tab', t => withPage(t, async page => {
  await openTabs(page, 3);
  await settle(page);
  const result = await page.evaluate(() => {
    const strip = document.querySelector('.tab-groups');
    const tabsInStrip = strip ? [...strip.querySelectorAll('[role=tab]')].length : -1;
    return { role: strip?.getAttribute('role'), tabsInStrip, allTabs: document.querySelectorAll('#tabs [role=tab]').length };
  });
  assert.deepEqual(result, { role: 'tablist', tabsInStrip: 3, allTabs: 3 });
}));

test('R10: one visible tab is in the tab order, and arrow, Home and End keys move focus between tabs', t => withPage(t, async page => {
  await openTabs(page, 3);
  await settle(page);
  const stops = () => page.evaluate(() => [...document.querySelectorAll('#tabs [role=tab]')].map(tab => tab.tabIndex));
  const focused = () => page.evaluate(() => [...document.querySelectorAll('#tabs [role=tab]')].indexOf(document.activeElement));
  const press = async (key) => {
    await page.evaluate(key => {
      const tabs = [...document.querySelectorAll('#tabs [role=tab]')];
      const current = tabs.indexOf(document.activeElement);
      tabs[current < 0 ? 0 : current].dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    }, key);
  };
  const initial = await stops();
  assert.equal(initial.filter(index => index === 0).length, 1, `one tab stop expected, got ${initial}`);
  await page.evaluate(() => document.querySelector('#tabs [role=tab][tabindex="0"]').focus());
  await press('ArrowRight');
  assert.equal(await focused(), 1, 'ArrowRight moves to the next tab');
  await press('End');
  assert.equal(await focused(), 2, 'End moves to the last tab');
  await press('ArrowRight');
  assert.equal(await focused(), 0, 'ArrowRight wraps to the first tab');
  await press('ArrowLeft');
  assert.equal(await focused(), 2, 'ArrowLeft wraps to the last tab');
  await press('Home');
  assert.equal(await focused(), 0, 'Home moves to the first tab');
  const after = await stops();
  assert.equal(after.filter(index => index === 0).length, 1, 'the focused tab becomes the single tab stop');
  assert.equal(after[0], 0);
}));

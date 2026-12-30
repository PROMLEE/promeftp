// Moving a tab to a new window: the new window must show the tab with its name and group, and the original tab closes.
// The renderer runs in a headless Chromium (Playwright) against a stubbed window.promeftp bridge.
// When Playwright or its browser is not installed, these tests are skipped with that reason.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.join(__dirname, '..');
let chromium;
try { ({ chromium } = require('playwright')); } catch {}

// A bridge where every call resolves. The restore-tabs and open-tabs-window calls are recorded for the test.
function stubBridge() {
  const defaults = { profiles: [], 'bookmark-folders': [], 'connection-history': [], snippets: [], workspaces: [], 'workspace-folders': [],
    'transfer-list': [], 'config-aliases': [], 'config-files': [], 'terminal-triggers': [], 'keyboard-shortcuts': {}, appearance: {},
    'preferences-data': {}, 'application-info': {}, 'global-auth-rules': [], 'sftp-favorites': [], 'agent-info': {}, 'update-status': {} };
  window.__calls = [];
  window.__restore = () => {};
  window.promeftp = new Proxy({}, { get(_, name) {
    if (name === 'onRestoreTabs') return callback => { window.__restore = callback; };
    if (name.startsWith('on')) return () => {};
    return (...args) => {
      window.__calls.push({ name, args });
      if (name === 'open-tabs-window') return Promise.resolve(true);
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
    await page.waitForFunction(() => typeof restoreWorkspace === 'function' && typeof moveTabToNewWindow === 'function');
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

test('a tab restored from another window keeps its name and group and shows no error', t => withPage(t, async page => {
  const result = await page.evaluate(() => {
    // The payload the main process sends for a moved tab: no workspace name, only the tab's own fields.
    window.__restore({ tabs: [{ mode: 'local', input: { label: 'Local Shell' } }],
      panes: [{ name: 'Moved', group: 'Team', groupColor: '', color: '', tree: 0, focus: 0 }], active: 0 });
    const record = tabRecords[0];
    return { count: tabRecords.length, name: record?.name, group: record?.group, error: message.className };
  });
  assert.deepEqual(result, { count: 1, name: 'Moved', group: 'Team', error: '' });
}));

test('moving a tab opens it in a new window and closes it here', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    restoreWorkspace({ name: 'Work', tabs: [{ mode: 'local', input: { label: 'Local Shell' } }, { mode: 'local', input: { label: 'Local Shell' } }],
      panes: [{ name: 'Keep', group: '', tree: 0, focus: 0 }, { name: 'Move', group: '', tree: 1, focus: 1 }], active: 0 });
    const moved = tabRecords[1];
    await moveTabToNewWindow(moved);
    return { count: tabRecords.length, remaining: tabRecords[0]?.name, stillThere: tabRecords.includes(moved) };
  });
  assert.deepEqual(result, { count: 1, remaining: 'Keep', stillThere: false });
}));

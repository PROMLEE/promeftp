// A language change re-renders the dynamic parts of the window (review R-16): the tab group filter and the transfer summary
// are built with t() when they are drawn, so they must be drawn again when the language changes.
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

test('R16: switching the language re-renders the tab group filter and the transfer summary', t => withPage(t, async page => {
  await page.evaluate(() => {
    restoreWorkspace({ name: 'Work', tabs: [{ mode: 'local', input: { label: 'Local Shell' } }],
      panes: [{ name: '', group: '', groupColor: '', color: '', tree: 0, focus: 0 }], active: 0 });
    renderTabs();
  });
  const before = await page.evaluate(() => ({ option: groupFilter.options[0].textContent, summary: byId('transfer-summary').textContent }));
  assert.equal(before.option, 'All Workspaces');
  await page.evaluate(() => applyPreferences({ locale: 'ko' }));
  const after = await page.evaluate(() => ({ option: groupFilter.options[0].textContent, summary: byId('transfer-summary').textContent, lang: document.documentElement.lang }));
  assert.equal(after.lang, 'ko');
  assert.equal(after.option, '모든 워크스페이스', 'the group filter option is translated after the language change');
  assert.notEqual(after.summary, before.summary, 'the transfer summary is drawn again in the new language');
  assert.ok(after.summary.includes('진행 중'), `summary: ${after.summary}`);
  await page.evaluate(() => applyPreferences({ locale: 'en' }));
  assert.equal(await page.evaluate(() => groupFilter.options[0].textContent), 'All Workspaces');
}));

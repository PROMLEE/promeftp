// Resending a history row keeps the History tab open, and the list reloads when the resent transfer is logged.
// The renderer runs in a headless Chromium (Playwright) against a stubbed window.promeftp bridge.
// When Playwright or its browser is not installed, these tests are skipped with that reason.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.join(__dirname, '..');
let chromium;
try { ({ chromium } = require('playwright')); } catch {}

// A bridge for the History tab. transfer-history returns window.__historyRows and transfer-resend records the id it was given.
function historyBridge() {
  const defaults = { profiles: [], 'bookmark-folders': [], 'connection-history': [], snippets: [], workspaces: [], 'transfer-list': [],
    'config-aliases': [], 'config-files': [], 'terminal-triggers': [], 'keyboard-shortcuts': {}, appearance: {}, 'preferences-data': {},
    'application-info': {}, 'local-shortcuts': [], 'global-auth-rules': [], 'sftp-favorites': [], 'agent-info': {}, 'update-status': {} };
  let onSession = () => {};
  window.__historyRows = [];
  window.__resends = [];
  window.__emit = payload => onSession(payload);
  window.promeftp = new Proxy({}, { get(_, name) {
    if (name === 'onSession') return callback => { onSession = callback; };
    if (name.startsWith('on')) return () => {};
    return (...args) => {
      if (name === 'transfer-history') return Promise.resolve(window.__historyRows.map(row => ({ ...row })));
      if (name === 'transfer-resend') { window.__resends.push(args[0]); return Promise.resolve({ status: 'queued' }); }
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
    await page.addInitScript(historyBridge);
    await page.goto('file://' + path.join(root, 'src/renderer/index.html'));
    await page.waitForFunction(() => typeof start === 'function' && typeof showTransferDrawer === 'function');
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

function historyRow(id, label) {
  return { id, label, operation: 'upload', state: 'completed', resendable: true, createdAt: 1, finishedAt: 1, sourceName: label, targetName: label };
}

test('resending from the History tab keeps the History tab and lists the new transfer once it is logged', t => withPage(t, async page => {
  await page.evaluate(row => { window.__historyRows = [row]; showTransferDrawer(); }, historyRow('h1', 'a.txt'));
  await page.click('#transfer-tab-history');
  await page.waitForSelector('.transfer-history-row');

  await page.click('.transfer-history-row button[aria-label="Send latest version again"]');
  await page.waitForFunction(() => window.__resends.length === 1);
  await page.waitForTimeout(100);

  const afterResend = await page.evaluate(() => ({
    resends: window.__resends,
    view: transferView,
    historyVisible: !byId('transfer-history').hidden,
    liveVisible: !byId('transfer-list').hidden,
    drawerOpen: !byId('transfer-drawer').hidden,
  }));
  assert.deepEqual(afterResend.resends, ['h1']);
  assert.equal(afterResend.view, 'history');
  assert.equal(afterResend.historyVisible, true);
  assert.equal(afterResend.liveVisible, false);
  assert.equal(afterResend.drawerOpen, true);

  // The resent transfer finishes and the main process broadcasts the history change: the list must pick up the new row.
  await page.evaluate(row => {
    window.__historyRows = [row, ...window.__historyRows];
    __emit({ id: '*', event: 'transfer-history-changed' });
  }, historyRow('h2', 'b.txt'));
  await page.waitForFunction(() => document.querySelectorAll('.transfer-history-row').length === 2, null, { timeout: 2000 });
  const labels = await page.$$eval('.transfer-history-row strong', nodes => nodes.map(node => node.textContent));
  assert.deepEqual(labels, ['b.txt', 'a.txt']);
}));

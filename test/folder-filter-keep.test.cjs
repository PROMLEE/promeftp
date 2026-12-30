// The name filter stays when another folder opens, and it filters the new folder's rows.
// The renderer runs in a headless Chromium (Playwright) against a stubbed window.promeftp bridge.
// When Playwright or its browser is not installed, these tests are skipped with that reason.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.join(__dirname, '..');
let chromium;
try { ({ chromium } = require('playwright')); } catch {}

// The local folder tree: /local holds a folder and two files, and /local/sub.d holds files with and without an extension.
function stubBridge() {
  const defaults = { profiles: [], 'bookmark-folders': [], 'connection-history': [], snippets: [], workspaces: [], 'transfer-list': [],
    'config-aliases': [], 'config-files': [], 'terminal-triggers': [], 'keyboard-shortcuts': {}, appearance: {}, 'preferences-data': {},
    'application-info': {}, 'global-auth-rules': [], 'sftp-favorites': [], 'agent-info': {}, 'update-status': {} };
  const folders = {
    '/local': [{ name: 'sub.d', directory: true }, { name: 'a.log' }, { name: 'plain' }],
    '/local/sub.d': [{ name: 'x.log' }, { name: 'y.txt' }, { name: 'README' }],
  };
  window.__calls = [];
  let onSession = () => {};
  window.__emit = payload => onSession(payload);
  window.promeftp = new Proxy({}, { get(_, name) {
    if (name === 'onSession') return callback => { onSession = callback; };
    if (name.startsWith('on')) return () => {};
    return (...args) => {
      window.__calls.push([name, ...args]);
      if (name === 'sftp' && args[1] === 'list') {
        return Promise.resolve({ directory: '/remote', entries: [{ name: 'r1.txt', size: 1, modifiedAt: 0 }] });
      }
      if (name === 'local-list') {
        const directory = args[0] && folders[args[0]] ? args[0] : '/local';
        return Promise.resolve({ directory, entries: folders[directory].map(item => ({ size: 1, modifiedAt: 0, ...item })) });
      }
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
    await page.waitForFunction(() => typeof start === 'function' && typeof reconnect === 'function');
    // The local panel lives inside an SFTP pane, so one connected SFTP session shows it.
    await page.evaluate(() => { const id = start({ label: 'one', host: 'one' }, 'sftp', {}); __emit({ id, event: 'ready' }); });
    await page.waitForSelector('.file-row .file-name[data-name="a.log"]');
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

// Names shown in the local panel, the one whose filter field the test uses.
const visibleNames = page => page.$$eval('.file-filter', bars => {
  const panel = bars[0].closest('.file-browser');
  return [...panel.querySelectorAll('.file-row .file-name[data-name]')].map(item => item.dataset.name);
});

test('the name filter stays after opening another folder and applies to its rows', t => withPage(t, async page => {
  await page.locator('.file-browser button[aria-label="Filter by name"]').first().click();
  const field = page.locator('.file-browser .file-filter input[type="search"]').first();
  await field.fill('*.*');
  await page.waitForFunction(() => document.querySelector('.file-browser .file-row .file-name[data-name="a.log"]') && !document.querySelector('.file-browser .file-row .file-name[data-name="plain"]'));
  assert.deepEqual(await visibleNames(page), ['sub.d', 'a.log']);

  await page.dblclick('.file-browser .file-row .file-name[data-name="sub.d"]');
  await page.waitForFunction(() => document.querySelector('.file-browser .file-row .file-name[data-name="y.txt"]'));
  assert.equal(await field.inputValue(), '*.*');
  assert.deepEqual(await visibleNames(page), ['x.log', 'y.txt']);
}));

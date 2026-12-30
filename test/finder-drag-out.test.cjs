// Option-drag from a file row sends the files to the main process for Finder. Local rows send their paths; remote rows
// send the remote paths, which the main process downloads to a staging folder. A plain drag sends nothing.
// The renderer runs in headless Chromium against a stubbed window.promeftp bridge. Skipped without Playwright.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.join(__dirname, '..');
let chromium;
try { ({ chromium } = require('playwright')); } catch {}

function stubBridge() {
  const defaults = { profiles: [], 'bookmark-folders': [], 'connection-history': [], snippets: [], workspaces: [], 'transfer-list': [],
    'config-aliases': [], 'config-files': [], 'terminal-triggers': [], 'keyboard-shortcuts': {}, appearance: {}, 'preferences-data': {},
    'application-info': {}, 'local-shortcuts': [], 'global-auth-rules': [], 'sftp-favorites': [], 'agent-info': {}, 'update-status': {} };
  window.__dragCalls = [];
  let onSession = () => {};
  window.__emit = payload => onSession(payload);
  window.promeftp = new Proxy({}, { get(_, name) {
    if (name === 'onSession') return callback => { onSession = callback; };
    if (name === 'dragOut') return payload => { window.__dragCalls.push(payload); };
    if (name.startsWith('on')) return () => {};
    return (...args) => {
      if (name === 'local-list') return Promise.resolve({ directory: '/local', entries: [{ name: 'local.txt', size: 1, modifiedAt: 0 }] });
      if (name === 'sftp' && args[1] === 'list') return Promise.resolve({ directory: '/remote', entries: [{ name: 'remote.txt', size: 1, modifiedAt: 0 }] });
      return Promise.resolve(name in defaults ? defaults[name] : null);
    };
  } });
}

function dragStart(page, fileName, altKey) {
  return page.evaluate(([fileName, altKey]) => {
    const name = [...document.querySelectorAll('.file-name')].find(node => node.textContent.trim() === fileName);
    if (!name) throw Error('no row for ' + fileName);
    const event = new DragEvent('dragstart', { altKey, bubbles: true, cancelable: true, dataTransfer: new DataTransfer() });
    name.closest('.file-row').dispatchEvent(event);
    return event.defaultPrevented;
  }, [fileName, altKey]);
}

function handleDragStart(page, fileName) {
  return page.evaluate(fileName => {
    const name = [...document.querySelectorAll('.file-name')].find(node => node.textContent.trim() === fileName);
    const handle = name.closest('.file-panel').querySelector('.finder-drag-handle');
    const event = new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() });
    handle.dispatchEvent(event);
    return event.defaultPrevented;
  }, fileName);
}

test('Option-drag sends local and remote file rows to Finder, and a plain drag sends nothing', async t => {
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
    const id = await page.evaluate(() => {
      const id = start({ label: 'one', host: 'one' }, 'sftp', {});
      __emit({ id, event: 'ready' });
      return id;
    });
    await page.waitForFunction(() => [...document.querySelectorAll('.file-name')].some(node => node.textContent.trim() === 'remote.txt'));

    // A plain drag keeps the in-app drag and sends nothing to Finder.
    assert.equal(await dragStart(page, 'remote.txt', false), false);
    assert.deepEqual(await page.evaluate(() => window.__dragCalls), []);

    // Option-drag from the remote row: the remote path goes to the main process for staging.
    assert.equal(await dragStart(page, 'remote.txt', true), true);
    assert.deepEqual(await page.evaluate(() => window.__dragCalls), [
      { sessionId: id, entries: [{ name: 'remote.txt', remotePath: '/remote/remote.txt' }] },
    ]);

    // Option-drag from the local row: the local path is dragged as it is.
    assert.equal(await dragStart(page, 'local.txt', true), true);
    const calls = await page.evaluate(() => window.__dragCalls);
    assert.deepEqual(calls[1], { local: ['/local/local.txt'] });
    // The Drag to Finder button in the remote pane: nothing selected sends nothing, and the selected file is sent.
    await page.evaluate(() => { window.__dragCalls.length = 0; });
    assert.equal(await handleDragStart(page, 'remote.txt'), true);
    assert.deepEqual(await page.evaluate(() => window.__dragCalls), []);
    await page.locator('.file-name', { hasText: /^remote\.txt$/ }).first().click();
    assert.equal(await handleDragStart(page, 'remote.txt'), true);
    assert.deepEqual(await page.evaluate(() => window.__dragCalls), [
      { sessionId: id, entries: [{ name: 'remote.txt', remotePath: '/remote/remote.txt' }] },
    ]);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

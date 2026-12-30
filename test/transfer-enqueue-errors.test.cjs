// A transfer batch that fails to enqueue stops at the first failure and says how many items were queued before it.
// The renderer runs in a headless Chromium (Playwright) against a stubbed window.promeftp bridge.
// When Playwright or its browser is not installed, these tests are skipped with that reason.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.join(__dirname, '..');
let chromium;
try { ({ chromium } = require('playwright')); } catch {}

// Every call resolves, except transfer-enqueue, which rejects on the call numbered window.__failAt (1-based).
function stubBridge() {
  const defaults = { profiles: [], 'bookmark-folders': [], 'connection-history': [], snippets: [], workspaces: [], 'transfer-list': [],
    'config-aliases': [], 'config-files': [], 'terminal-triggers': [], 'keyboard-shortcuts': {}, appearance: {}, 'preferences-data': {},
    'application-info': {}, 'local-shortcuts': [], 'global-auth-rules': [], 'sftp-favorites': [], 'agent-info': {}, 'update-status': {} };
  let onSession = () => {};
  window.__calls = [];
  window.__emit = payload => onSession(payload);
  window.__failAt = 0;
  window.promeftp = new Proxy({}, { get(_, name) {
    if (name === 'onSession') return callback => { onSession = callback; };
    if (name.startsWith('on')) return () => {};
    return (...args) => {
      if (name === 'transfer-enqueue') {
        window.__calls.push({ name, args: args.slice(0, 1) });
        if (window.__calls.filter(call => call.name === name).length === window.__failAt) return Promise.reject(new Error('Open the destination SFTP connection first.'));
        return Promise.resolve({ id: 'job-' + window.__calls.length });
      }
      if (name === 'local-list') return Promise.resolve({ directory: '/local', entries: [] });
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
    await page.waitForFunction(() => typeof start === 'function' && typeof forceReconnect === 'function');
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

// An SFTP pane that is connected and has a remote folder, with three files to download.
const connectedSftp = `() => {
  const id = start({ label: 'files', host: 'files' }, 'sftp', {});
  __emit({ id, event: 'ready' });
  const session = sessions.get(id);
  session.remoteDirectory = '/remote';
  return session;
}`;

test('a failed enqueue stops the batch and names how many items were queued before it', t => withPage(t, async page => {
  const result = await page.evaluate(async source => {
    const session = eval('(' + source + ')')();
    window.__failAt = 2;
    const entries = [{ name: 'a.txt' }, { name: 'b.txt' }, { name: 'c.txt' }];
    await session.transferFiles(true, entries, undefined, { directory: '/local' });
    return {
      enqueueCalls: __calls.filter(call => call.name === 'transfer-enqueue').length,
      message: document.getElementById('transfer-message').textContent,
      shown: !document.getElementById('transfer-message').hidden,
    };
  }, connectedSftp);
  assert.equal(result.enqueueCalls, 2, 'the third file is never queued');
  assert.equal(result.shown, true);
  assert.equal(result.message, 'Open the destination SFTP connection first. 1 of 3 items were queued before the error.');
}));

test('a batch that fails on its first item reports zero queued and does not throw into the caller', t => withPage(t, async page => {
  const result = await page.evaluate(async source => {
    const session = eval('(' + source + ')')();
    window.__failAt = 1;
    let thrown = null;
    try { await session.transferFiles(false, [{ name: 'a.txt' }, { name: 'b.txt' }], undefined, { directory: '/local' }); } catch (error) { thrown = error.message; }
    return { thrown, message: document.getElementById('transfer-message').textContent,
      enqueueCalls: __calls.filter(call => call.name === 'transfer-enqueue').length };
  }, connectedSftp);
  assert.equal(result.thrown, null);
  assert.equal(result.enqueueCalls, 1);
  assert.equal(result.message, 'Open the destination SFTP connection first. 0 of 2 items were queued before the error.');
}));

test('a batch that queues every item reports success and leaves the error line hidden', t => withPage(t, async page => {
  const result = await page.evaluate(async source => {
    const session = eval('(' + source + ')')();
    await session.transferFiles(true, [{ name: 'a.txt' }, { name: 'b.txt' }], undefined, { directory: '/local' });
    return { enqueueCalls: __calls.filter(call => call.name === 'transfer-enqueue').length,
      hidden: document.getElementById('transfer-message').hidden };
  }, connectedSftp);
  assert.deepEqual(result, { enqueueCalls: 2, hidden: true });
}));

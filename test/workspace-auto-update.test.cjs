// Workspace auto-update: a window that opens a workspace with auto-update on saves its own tabs back to it.
// The renderer runs in a headless Chromium (Playwright) against a stubbed window.promeftp bridge that records calls.
// When Playwright or its browser is not installed, these tests are skipped with that reason.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.join(__dirname, '..');
let chromium;
try { ({ chromium } = require('playwright')); } catch {}

function stubBridge() {
  const defaults = { profiles: [], 'bookmark-folders': [], 'connection-history': [], snippets: [], workspaces: [], 'workspace-folders': [],
    'transfer-list': [], 'config-aliases': [], 'config-files': [], 'terminal-triggers': [], 'keyboard-shortcuts': {}, appearance: {},
    'preferences-data': {}, 'application-info': {}, 'global-auth-rules': [], 'sftp-favorites': [], 'agent-info': {}, 'update-status': {} };
  // Replies to the auto-update calls; a test changes them before it runs a step.
  const replies = { 'claim-workspace-auto-update': true, 'autosave-workspace': entries => ({ entries }) };
  window.__replies = replies;
  window.__calls = [];
  let onSession = () => {};
  window.__emit = payload => onSession(payload);
  window.promeftp = new Proxy({}, { get(_, name) {
    if (name === 'onSession') return callback => { onSession = callback; };
    if (name.startsWith('on')) return () => {};
    return (...args) => {
      window.__calls.push({ name, args });
      if (name in replies) {
        const reply = typeof replies[name] === 'function' ? replies[name](...args) : replies[name];
        return Promise.resolve(reply);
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
    await page.waitForFunction(() => typeof restoreWorkspace === 'function' && typeof autoUpdateTick === 'function');
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

// A saved workspace with two local tabs. Its tabs open as they would from the list.
const saved = (overrides = {}) => ({
  id: 'w1', name: 'Work', ratio: 0.5, active: 0,
  tabs: [{ mode: 'local', input: { label: 'Local Shell' }, group: '' }, { mode: 'local', input: { label: 'Local Shell' }, group: '' }],
  ...overrides,
});

test('a window that opens an auto-update workspace saves only the tabs it adds after opening', t => withPage(t, async page => {
  const result = await page.evaluate(async workspace => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const existing = start({ label: 'Already open' }, 'local', {});
    __emit({ id: existing, event: 'ready' });
    const existingRecord = sessions.get(existing).tabRecord;
    restoreWorkspace(workspace);
    await wait(20);
    const bound = autoUpdateTarget?.id;
    for (const session of sessions.values()) if (session.tabRecord !== existingRecord) __emit({ id: session.id, event: 'ready' });
    // Drive the timer by hand: the settle time and the one-tick debounce are waited out with calls, not seconds.
    clearInterval(autoUpdateTimer);
    autoUpdateSettleAt = 0;
    autoUpdateTick();
    const added = start({ label: 'Added' }, 'local', {});
    __emit({ id: added, event: 'ready' });
    autoUpdateTick();
    autoUpdateTick();
    await wait(20);
    const saves = __calls.filter(call => call.name === 'autosave-workspace');
    return { bound, saveCount: saves.length, savedTabs: saves[0]?.args[1].length };
  }, saved({ autoUpdate: true }));
  assert.deepEqual(result, { bound: 'w1', saveCount: 1, savedTabs: 3 });
}));

test('a workspace without auto-update does not bind the window or save anything', t => withPage(t, async page => {
  const result = await page.evaluate(async workspace => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    restoreWorkspace(workspace);
    await wait(20);
    for (const session of sessions.values()) __emit({ id: session.id, event: 'ready' });
    clearInterval(autoUpdateTimer);
    autoUpdateSettleAt = 0;
    autoUpdateTick();
    autoUpdateTick();
    await wait(20);
    return {
      bound: autoUpdateTarget,
      claims: __calls.filter(call => call.name === 'claim-workspace-auto-update').length,
      saves: __calls.filter(call => call.name === 'autosave-workspace').length,
    };
  }, saved({ autoUpdate: undefined }));
  assert.deepEqual(result, { bound: null, claims: 0, saves: 0 });
}));

test('saves wait while a restored tab is still connecting', t => withPage(t, async page => {
  const result = await page.evaluate(async workspace => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    restoreWorkspace(workspace);
    await wait(20);
    clearInterval(autoUpdateTimer);
    autoUpdateSettleAt = 0;
    autoUpdateTick();
    autoUpdateTick();
    await wait(20);
    const whileConnecting = __calls.filter(call => call.name === 'autosave-workspace').length;
    for (const session of sessions.values()) __emit({ id: session.id, event: 'ready' });
    autoUpdateSettleAt = 0;
    autoUpdateTick();
    const added = start({ label: 'Added' }, 'local', {});
    __emit({ id: added, event: 'ready' });
    autoUpdateTick();
    autoUpdateTick();
    await wait(20);
    return { whileConnecting, afterConnect: __calls.filter(call => call.name === 'autosave-workspace').length };
  }, saved({ autoUpdate: true }));
  assert.deepEqual(result, { whileConnecting: 0, afterConnect: 1 });
}));

test('a window does not bind a workspace another window is already updating', t => withPage(t, async page => {
  const result = await page.evaluate(async workspace => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    __replies['claim-workspace-auto-update'] = false;
    restoreWorkspace(workspace);
    await wait(20);
    return { bound: autoUpdateTarget, message: message.textContent };
  }, saved({ autoUpdate: true }));
  assert.equal(result.bound, null);
  assert.match(result.message, /already auto-updating/);
}));

test('opening a workspace without auto-update releases the window binding', t => withPage(t, async page => {
  const result = await page.evaluate(async ([first, second]) => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    restoreWorkspace(first);
    await wait(20);
    const boundBefore = autoUpdateTarget?.id;
    restoreWorkspace(second);
    await wait(20);
    return {
      boundBefore,
      boundAfter: autoUpdateTarget,
      released: __calls.filter(call => call.name === 'release-workspace-auto-update').map(call => call.args[0]),
    };
  }, [saved({ autoUpdate: true }), saved({ id: 'w2', name: 'Other' })]);
  assert.deepEqual(result, { boundBefore: 'w1', boundAfter: null, released: ['w1'] });
}));

test('a tab added right after turning auto-update on is saved, even while the window is still settling', t => withPage(t, async page => {
  const result = await page.evaluate(async workspace => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    restoreWorkspace(workspace);
    await wait(20);
    for (const session of sessions.values()) __emit({ id: session.id, event: 'ready' });
    // Still inside the settle time that began when the window bound: the change must not be absorbed.
    clearInterval(autoUpdateTimer);
    const settling = Date.now() < autoUpdateSettleAt;
    const added = start({ label: 'Added' }, 'local', {});
    __emit({ id: added, event: 'ready' });
    autoUpdateTick();
    autoUpdateTick();
    await wait(20);
    const saves = __calls.filter(call => call.name === 'autosave-workspace');
    return { settling, saveCount: saves.length, savedTabs: saves[0]?.args[1].length };
  }, saved({ autoUpdate: true }));
  assert.deepEqual(result, { settling: true, saveCount: 1, savedTabs: 3 });
}));

test('a folder a connection reports while it settles is not saved, but a later folder change is', t => withPage(t, async page => {
  const result = await page.evaluate(async workspace => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    restoreWorkspace(workspace);
    await wait(20);
    const sessionList = [...sessions.values()];
    for (const session of sessionList) __emit({ id: session.id, event: 'ready' });
    clearInterval(autoUpdateTimer);
    // The connection reports its own local folder during the settle time.
    for (const session of sessionList) session.localDirectory = '/reported';
    autoUpdateTick();
    autoUpdateTick();
    await wait(20);
    const duringSettle = __calls.filter(call => call.name === 'autosave-workspace').length;
    // After the settle time, a folder the user changes is saved.
    autoUpdateSettleAt = 0;
    for (const session of sessionList) session.localDirectory = '/chosen';
    autoUpdateTick();
    autoUpdateTick();
    await wait(20);
    const saves = __calls.filter(call => call.name === 'autosave-workspace');
    return { duringSettle, afterSettle: saves.length, savedLocal: saves[0]?.args[1][0].local };
  }, saved({ autoUpdate: true, tabs: [{ mode: 'local', input: { label: 'Local Shell' }, group: '', local: '/start' }] }));
  assert.deepEqual(result, { duringSettle: 0, afterSettle: 1, savedLocal: '/chosen' });
}));

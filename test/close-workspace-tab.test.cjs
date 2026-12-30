// Closing a tab of a workspace (tab group) asks first, and the workspace menu can close or move the whole workspace.
// The renderer runs in a headless Chromium (Playwright) against a stubbed window.promeftp bridge.
// When Playwright or its browser is not installed, these tests are skipped with that reason.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.join(__dirname, '..');
let chromium;
try { ({ chromium } = require('playwright')); } catch {}

// A bridge where every call resolves. Calls are recorded in window.__calls for the test.
function stubBridge() {
  const defaults = { profiles: [], 'bookmark-folders': [], 'connection-history': [], snippets: [], workspaces: [], 'workspace-folders': [],
    'transfer-list': [], 'config-aliases': [], 'config-files': [], 'terminal-triggers': [], 'keyboard-shortcuts': {}, appearance: {},
    'preferences-data': {}, 'application-info': {}, 'global-auth-rules': [], 'sftp-favorites': [], 'agent-info': {}, 'update-status': {} };
  window.__calls = [];
  window.promeftp = new Proxy({}, { get(_, name) {
    if (name === 'onSession') return callback => { window.__sessionEvent = callback; };
    if (name === 'onRestoreTabs') return () => {};
    if (name.startsWith('on')) return () => {};
    return (...args) => {
      window.__calls.push({ name, args });
      if (name === 'open-tabs-window') return Promise.resolve(true);
      // The native context menu picks the entry whose label is window.__menuPick.
      if (name === 'context-menu') {
        const pick = args[0].findIndex(item => item && item.label === window.__menuPick);
        return Promise.resolve(pick >= 0 ? args[0][pick].id : null);
      }
      return Promise.resolve(name in defaults ? defaults[name] : null);
    };
  } });
}

test('the tab bar closes disconnected agent tabs across workspaces and keeps live agent and regular tabs', t => withPage(t, async page => {
  const cleanup = page.getByRole('button', { name: 'Close disconnected agent tabs', exact: true });
  await page.evaluate(() => {
    const emit = (id, event, value) => window.__sessionEvent({ id, event, value });
    start({ label: 'Regular SSH', host: 'example.test' }, 'ssh', { id: 'regular' });
    emit('regular', 'closed');
    for (const id of ['ended-ssh', 'ended-sftp', 'connecting', 'waiting', 'shell-ended']) {
      emit(id, 'agent-open', { label: id, client: 'Test agent', mode: id === 'ended-sftp' ? 'sftp' : 'ssh' });
    }
    emit('waiting', 'agent-status', { status: 'waiting_for_user' });
    emit('shell-ended', 'agent-status', { status: 'ready' });
    emit('shell-ended', 'agent-shell-closed');
  });
  assert.equal(await cleanup.isVisible(), false);
  await page.evaluate(() => {
    for (const id of ['ended-ssh', 'ended-sftp']) window.__sessionEvent({ id, event: 'agent-closed', value: { reason: 'REMOTE_CLOSED' } });
    sessions.get('ended-sftp').tabRecord.group = 'Hidden workspace';
    selectedTabGroup = '_';
    renderTabs();
    activate('ended-ssh');
  });
  await cleanup.click();
  assert.equal(await cleanup.isVisible(), false);
  assert.deepEqual(await page.evaluate(() => ({
    kept: [...sessions.keys()],
    disconnected: window.__calls.filter(call => call.name === 'disconnect').map(call => call.args[0]),
    activeTab: active,
  })), {
    kept: ['regular', 'connecting', 'waiting', 'shell-ended'],
    disconnected: ['ended-ssh', 'ended-sftp'],
    activeTab: 'connecting',
  });
}));

// Page-side helpers. They run inside the page, so they are defined there from their source text.
// Opens a two-tab workspace named "Work", the same way a saved workspace opens.
function openWork() {
  restoreWorkspace({ name: 'Work', tabs: [{ mode: 'local', input: { label: 'Local Shell' } }, { mode: 'local', input: { label: 'Local Shell' } }],
    panes: [{ name: 'One', group: '', tree: 0, focus: 0 }, { name: 'Two', group: '', tree: 1, focus: 1 }], active: 0 });
}
// Closes tab 1 through requestCloseTab, clicks the dialog button with this label, and waits for the close to finish.
// Resolves to whether the dialog is still on the page.
async function closeSecondTabAndChoose(label) {
  const pending = requestCloseTab(tabRecords[1]);
  await new Promise(resolve => setTimeout(resolve, 0));
  const dialog = document.querySelector('.close-workspace-dialog');
  const button = [...dialog.querySelectorAll('button')].find(item => item.textContent === label);
  button.click();
  await pending;
  return Boolean(document.querySelector('.close-workspace-dialog'));
}
const helpers = `window.openWork = ${openWork.toString()}; window.closeSecondTabAndChoose = ${closeSecondTabAndChoose.toString()};
  window.closeWorkspaceFromMenuAndChoose = ${closeWorkspaceFromMenuAndChoose.toString()};
  window.closeBusyTabAndChoose = ${closeBusyTabAndChoose.toString()};`;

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
    await page.waitForFunction(() => typeof restoreWorkspace === 'function' && typeof requestCloseTab === 'function');
    await page.evaluate(helpers);
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

test('closing one tab of a workspace with other tabs asks, and "Close This Tab" closes only that tab', t => withPage(t, async page => {
  const result = await page.evaluate(async label => {
    openWork();
    const dialogLeft = await closeSecondTabAndChoose(label);
    return { after: tabRecords.length, remaining: tabRecords[0]?.name, dialogLeft };
  }, 'Close This Tab');
  assert.deepEqual(result, { after: 1, remaining: 'One', dialogLeft: false });
}));

test('"Close Entire Workspace" closes every tab in the workspace', t => withPage(t, async page => {
  const count = await page.evaluate(async label => {
    openWork();
    await closeSecondTabAndChoose(label);
    return tabRecords.length;
  }, 'Close Entire Workspace');
  assert.equal(count, 0);
}));

test('cancelling the workspace close keeps every tab', t => withPage(t, async page => {
  const count = await page.evaluate(async label => {
    openWork();
    await closeSecondTabAndChoose(label);
    return tabRecords.length;
  }, 'Cancel');
  assert.equal(count, 2);
}));

test('the last tab of a workspace closes without asking', t => withPage(t, async page => {
  const result = await page.evaluate(() => {
    restoreWorkspace({ name: 'Solo', tabs: [{ mode: 'local', input: { label: 'Local Shell' } }], panes: [{ name: 'Only', group: '', tree: 0, focus: 0 }], active: 0 });
    requestCloseTab(tabRecords[0]);
    return { count: tabRecords.length, dialog: Boolean(document.querySelector('.close-workspace-dialog')) };
  });
  assert.deepEqual(result, { count: 0, dialog: false });
}));

test('closing a workspace that auto-updates releases the binding before its tabs close', t => withPage(t, async page => {
  const result = await page.evaluate(() => {
    openWork();
    // Stand in for a bound auto-update: this window owns workspace "ws-1" and the group is linked to it.
    const name = tabRecords[0].group;
    groupWorkspaceIds.set(name, 'ws-1');
    autoUpdateTarget = { id: 'ws-1', excluded: new Set() };
    closeWorkspace(name);
    return { count: tabRecords.length, target: autoUpdateTarget };
  });
  assert.deepEqual(result, { count: 0, target: null });
}));

test('moving a workspace opens all its tabs in a new window and closes them here', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    openWork();
    const name = tabRecords[0].group;
    await moveWorkspaceToNewWindow(name);
    const call = window.__calls.find(item => item.name === 'open-tabs-window');
    return { count: tabRecords.length, tabs: call?.args[0].length, panes: call?.args[1].panes.length };
  });
  assert.deepEqual(result, { count: 0, tabs: 2, panes: 2 });
}));

test('closing the active tab of a filtered workspace selects its neighbour in the strip, not a tab the filter hides', t => withPage(t, async page => {
  const result = await page.evaluate(() => {
    // Strip order: Work One, Work Two, Other. The filter shows only "Work", so the last tab overall is hidden.
    restoreWorkspace({ tabs: [0, 1, 2].map(() => ({ mode: 'local', input: { label: 'Local Shell' } })),
      panes: [{ group: 'Work', tree: 0, focus: 0 }, { group: 'Work', tree: 1, focus: 1 }, { group: 'Other', tree: 2, focus: 2 }], active: 1 },
    { keepGroups: true });
    selectedTabGroup = 'Work';
    renderTabs();
    activate(tabRecords[1].focus);
    closeTab(tabRecords[1]);
    const visibleActive = tabRecords.find(tab => tab.focus === active);
    return { count: tabRecords.length, activeIsWorkOne: visibleActive === tabRecords[0], shownRoot: !tabRecords[0].root.hidden };
  });
  assert.deepEqual(result, { count: 2, activeIsWorkOne: true, shownRoot: true });
}));

// Picks "Close Workspace" from the workspace label's menu, then clicks the dialog button with this label, if a dialog opens.
// Resolves to whether a confirmation dialog appeared.
async function closeWorkspaceFromMenuAndChoose(label) {
  window.__menuPick = 'Close Workspace';
  document.querySelector('.tab-group-label').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  for (let i = 0; i < 100 && !document.querySelector('.close-workspace-dialog'); i++) await new Promise(resolve => setTimeout(resolve, 5));
  const dialog = document.querySelector('.close-workspace-dialog');
  if (!dialog) return false;
  [...dialog.querySelectorAll('button')].find(item => item.textContent === label).click();
  for (let i = 0; i < 100 && document.querySelector('.close-workspace-dialog'); i++) await new Promise(resolve => setTimeout(resolve, 5));
  return true;
}

test('Close Workspace from the workspace menu asks first when a tab has a live session, and Cancel keeps the tabs', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    openWork();
    const asked = await closeWorkspaceFromMenuAndChoose('Cancel');
    return { asked, count: tabRecords.length };
  });
  assert.deepEqual(result, { asked: true, count: 2 });
}));

test('Close Workspace from the workspace menu closes every tab after confirmation', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    openWork();
    const asked = await closeWorkspaceFromMenuAndChoose('Close Entire Workspace');
    return { asked, count: tabRecords.length };
  });
  assert.deepEqual(result, { asked: true, count: 0 });
}));

test('Close Workspace from the workspace menu does not ask when every session in the workspace has ended', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    openWork();
    for (const session of sessions.values()) session.closed = true;
    const asked = await closeWorkspaceFromMenuAndChoose('Close Entire Workspace');
    return { asked, count: tabRecords.length };
  });
  assert.deepEqual(result, { asked: false, count: 0 });
}));

// Closing a tab whose session has a running transfer asks first. Cancel keeps the tab; Close Tab closes it.
async function closeBusyTabAndChoose(label) {
  const id = [...sessions.keys()][0];
  transferJobs = [{ id: 'job-1', sessionId: id, targetSessionId: null, state: 'running' }];
  const pending = requestCloseTab(tabRecords[0]);
  await new Promise(resolve => setTimeout(resolve, 0));
  const dialog = document.querySelector('.close-workspace-dialog');
  const asked = Boolean(dialog);
  if (dialog) [...dialog.querySelectorAll('button')].find(item => item.textContent === label).click();
  await pending;
  return { asked, count: tabRecords.length };
}

const soloTab = `restoreWorkspace({ name: 'Solo', tabs: [{ mode: 'local', input: { label: 'Local Shell' } }], panes: [{ name: 'Only', group: '', tree: 0, focus: 0 }], active: 0 });`;

test('closing a tab with a running transfer asks first, and Close Tab closes it', t => withPage(t, async page => {
  const result = await page.evaluate(async solo => {
    eval(solo);
    return closeBusyTabAndChoose('Close Tab');
  }, soloTab);
  assert.deepEqual(result, { asked: true, count: 0 });
}));

test('cancelling the transfer warning keeps the tab open', t => withPage(t, async page => {
  const result = await page.evaluate(async solo => {
    eval(solo);
    return closeBusyTabAndChoose('Cancel');
  }, soloTab);
  assert.deepEqual(result, { asked: true, count: 1 });
}));

test('a tab with no transfer bound to its session closes without asking', t => withPage(t, async page => {
  const result = await page.evaluate(solo => {
    eval(solo);
    transferJobs = [{ id: 'job-2', sessionId: 'someone-else', targetSessionId: null, state: 'running' }];
    requestCloseTab(tabRecords[0]);
    return { count: tabRecords.length, dialog: Boolean(document.querySelector('.close-workspace-dialog')) };
  }, soloTab);
  assert.deepEqual(result, { count: 0, dialog: false });
}));

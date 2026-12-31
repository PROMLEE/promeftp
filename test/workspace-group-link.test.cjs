// Tab groups and saved workspaces: a group opened from a workspace stays linked to it, and a group can be saved as a
// workspace or update the one it is linked to. The renderer runs in a headless Chromium (Playwright) against the same
// stubbed window.promeftp bridge as workspace-auto-update.test.cjs. Without Playwright these tests are skipped.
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
    await page.waitForFunction(() => typeof restoreWorkspace === 'function' && typeof saveGroupWorkspace === 'function');
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

const saved = (overrides = {}) => ({
  id: 'w1', name: 'Work', ratio: 0.5, active: 0,
  tabs: [{ mode: 'local', input: { label: 'Local Shell' }, group: '' }, { mode: 'local', input: { label: 'Local Shell' }, group: '' }],
  ...overrides,
});

test('opening a workspace links its tab group to the workspace', t => withPage(t, async page => {
  const result = await page.evaluate(workspace => {
    restoreWorkspace(workspace);
    const group = tabRecords[0].group;
    return {
      group,
      linkedId: groupWorkspaceIds.get(group),
      linkedClass: document.querySelectorAll('.tab-group.linked').length,
    };
  }, saved());
  assert.deepEqual(result, { group: 'Work', linkedId: 'w1', linkedClass: 1 });
}));

test('a duplicated tab keeps its group and the group link', t => withPage(t, async page => {
  const result = await page.evaluate(workspace => {
    restoreWorkspace(workspace);
    const record = tabRecords[0];
    const before = groupWorkspaceIds.get(record.group);
    restoreWorkspace({ tabs: [{ mode: 'local', input: { label: 'Copy' } }], panes: [{ name: '', group: record.group, tree: 0, focus: 0 }], active: 0 },
      { keepGroups: true });
    return { before, after: groupWorkspaceIds.get(record.group), copies: tabRecords.filter(tab => tab.group === record.group).length };
  }, saved());
  assert.deepEqual(result, { before: 'w1', after: 'w1', copies: 3 });
}));

test('saving an unlinked group creates a workspace from its non-agent tabs and links the group', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    __replies['save-workspace'] = (name, tabs, layout) => ({ id: 'new1', name, tabs, ...layout });
    askName = async () => 'Dev saved';
    for (const label of ['One', 'Two']) {
      const id = start({ label }, 'local', {});
      __emit({ id, event: 'ready' });
      sessions.get(id).tabRecord.group = 'Dev';
    }
    renderTabs();
    await wait(10);
    const entries = tabRecords.filter(tab => tab.group === 'Dev');
    await saveGroupWorkspace('Dev', entries);
    await wait(10);
    const call = __calls.find(entry => entry.name === 'save-workspace');
    return { name: call?.args[0], tabCount: call?.args[1].length, linked: groupWorkspaceIds.get('Dev') };
  });
  assert.deepEqual(result, { name: 'Dev saved', tabCount: 2, linked: 'new1' });
}));

test('updating a linked group replaces its linked workspace and saves nothing new', t => withPage(t, async page => {
  const result = await page.evaluate(async workspace => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    __replies.workspaces = [workspace];
    __replies['update-workspace'] = (id, tabs) => ({ id, tabs });
    restoreWorkspace(workspace);
    await wait(10);
    const group = tabRecords[0].group;
    const entries = tabRecords.filter(tab => tab.group === group);
    await saveGroupWorkspace(group, entries);
    await wait(10);
    return {
      updated: __calls.filter(entry => entry.name === 'update-workspace').map(entry => entry.args[0]),
      created: __calls.filter(entry => entry.name === 'save-workspace').length,
    };
  }, saved());
  assert.deepEqual(result, { updated: ['w1'], created: 0 });
}));

test('a group whose linked workspace was deleted is saved again as a new workspace', t => withPage(t, async page => {
  const result = await page.evaluate(async workspace => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    __replies.workspaces = [];
    __replies['save-workspace'] = (name, tabs, layout) => ({ id: 'new2', name, tabs, ...layout });
    askName = async () => 'Again';
    restoreWorkspace(workspace);
    await wait(10);
    const group = tabRecords[0].group;
    await saveGroupWorkspace(group, tabRecords.filter(tab => tab.group === group));
    await wait(10);
    return { linked: groupWorkspaceIds.get(group), created: __calls.filter(entry => entry.name === 'save-workspace').length };
  }, saved());
  assert.deepEqual(result, { linked: 'new2', created: 1 });
}));

test('a link is dropped once its group has no tabs left', t => withPage(t, async page => {
  const result = await page.evaluate(workspace => {
    restoreWorkspace(workspace);
    const group = tabRecords[0].group;
    for (const tab of tabRecords) tab.group = '';
    renderTabs();
    return { linked: groupWorkspaceIds.has(group), classes: document.querySelectorAll('.tab-group.linked').length };
  }, saved());
  assert.deepEqual(result, { linked: false, classes: 0 });
}));

test('a saved workspace color applies to the tabs it opens with', t => withPage(t, async page => {
  const result = await page.evaluate(workspace => {
    restoreWorkspace(workspace);
    return { color: tabRecords[0].groupColor, bar: document.querySelector('.tab-group.named')?.style.getPropertyValue('--group-color') };
  }, saved({ color: '#ff0000' }));
  assert.deepEqual(result, { color: '#ff0000', bar: '#ff0000' });
}));

test('a workspace saved before colors existed opens without one', t => withPage(t, async page => {
  const result = await page.evaluate(workspace => {
    restoreWorkspace(workspace);
    return tabRecords.map(tab => tab.groupColor);
  }, saved());
  assert.deepEqual(result, ['', '']);
}));

test('saving or updating from open tabs captures the open workspace color', t => withPage(t, async page => {
  const result = await page.evaluate(() => {
    const id = start({ label: 'Colored' }, 'local', {});
    __emit({ id, event: 'ready' });
    const record = sessions.get(id).tabRecord;
    record.group = 'Colored';
    record.groupColor = '#00ff00';
    const plain = start({ label: 'Plain' }, 'local', {});
    __emit({ id: plain, event: 'ready' });
    const withColor = captureWorkspace(new Set([record.element]));
    const withoutColor = captureWorkspace(new Set([sessions.get(plain).tabRecord.element]));
    return { withColor: withColor.layout.color, withoutColor: withoutColor.layout.color };
  });
  assert.deepEqual(result, { withColor: '#00ff00', withoutColor: undefined });
}));

test('setting a saved workspace color sends the color to the main process', t => withPage(t, async page => {
  const result = await page.evaluate(async workspace => {
    await setWorkspaceColor(workspace, '#123456');
    await setWorkspaceColor(workspace, '');
    return __calls.filter(entry => entry.name === 'set-workspace-color').map(entry => entry.args);
  }, saved());
  assert.deepEqual(result, [['w1', '#123456'], ['w1', '']]);
}));

test('Set Workspace immediately lists a live group and saving replaces it with one saved row', t => withPage(t, async page => {
  await page.evaluate(async () => {
    selectSidebarTab('workspaces');
    await refreshSidebarWorkspaces();
    start({label:'Local Shell'}, 'local');
    assignTabToWorkspace(tabRecords[0], 'Dev');
    renderTabs();
    askName = async () => 'Dev';
    __replies['save-workspace'] = (name,tabs,layout) => {
      const item = {id:'dev',name,tabs,...layout};
      __replies.workspaces = [item];
      return item;
    };
  });
  const list = page.locator('#sidebar-workspace-list');
  const row = list.locator('.open-workspace-row');
  assert.equal(await row.isVisible(),true);
  assert.equal(await list.locator('.empty-hosts').isVisible(),false);
  await row.locator('.host').click();
  assert.equal(await page.evaluate(()=>tabRecords.length),1);
  await page.fill('#workspace-search','other');
  await row.waitFor({state:'detached'});
  await page.fill('#workspace-search','');
  await row.locator('button:not(.host)').click();
  await list.locator('[data-workspace-id="dev"]').waitFor({timeout:3000});
  assert.equal(await list.locator('.workspace-sidebar-row').count(),1);
}));

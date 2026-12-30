// The tab right-click menu and the shared swatch color dialog (tab, workspace and favorite colors).
// The renderer runs in a headless Chromium (Playwright) against a stubbed window.promeftp bridge that records context-menu.
// When Playwright or its browser is not installed, these tests are skipped with that reason.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.join(__dirname, '..');
let chromium;
try { ({ chromium } = require('playwright')); } catch {}

// Every call resolves. context-menu records its entries and answers with the id of window.__pick, a label (null means the
// menu is dismissed). workspaces answers with window.__workspaceList.
function stubBridge() {
  const defaults = { profiles: [], 'bookmark-folders': [], 'connection-history': [], snippets: [], workspaces: [], 'workspace-folders': [],
    'transfer-list': [], 'config-aliases': [], 'config-files': [], 'terminal-triggers': [], 'keyboard-shortcuts': {}, appearance: {},
    'preferences-data': {}, 'application-info': {}, 'global-auth-rules': [], 'sftp-favorites': [], 'agent-info': {}, 'update-status': {} };
  window.__calls = [];
  window.__menus = [];
  window.__pick = null;
  window.__restore = () => {};
  window.promeftp = new Proxy({}, { get(_, name) {
    if (name === 'onRestoreTabs') return callback => { window.__restore = callback; };
    if (name.startsWith('on')) return () => {};
    return (...args) => {
      window.__calls.push({ name, args });
      if (name === 'context-menu') {
        window.__menus.push(args[0]);
        const label = window.__pick;
        window.__pick = null;
        const item = label && args[0].find(entry => entry && entry.label === label);
        return Promise.resolve(item ? item.id : null);
      }
      if (name === 'open-tabs-window') return Promise.resolve(true);
      if (name === 'workspaces') return Promise.resolve(window.__workspaceList || []);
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
    await page.waitForFunction(() => typeof restoreWorkspace === 'function');
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

// Opens one local tab per pane. Restoring a workspace groups its tabs under the workspace name, so each tab's group and
// color are set to the pane's own values afterwards.
const openTabs = (page, panes) => page.evaluate(panes => {
  restoreWorkspace({ name: 'Work', tabs: panes.map(() => ({ mode: 'local', input: { label: 'Local Shell' } })),
    panes: panes.map((pane, index) => ({ name: pane.name || '', group: '', groupColor: '', color: pane.color || '',
      ...(pane.color ? { colorOverride: true } : {}), tree: index, focus: index })), active: 0 });
  panes.forEach((pane, index) => {
    tabRecords[index].group = pane.group || '';
    tabRecords[index].groupColor = pane.groupColor || '';
  });
  renderTabs();
}, panes);

// The top-level labels of the menu that the last right-click sent: null for a separator.
const topLabels = page => page.evaluate(() => window.__menus.at(-1).map(entry => entry ? entry.label : null));
const rightClick = page => page.evaluate(() => {
  tabRecords[0].element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
});
// Right-clicks tab 0 and picks a top-level item, which opens its dialog.
async function pickFromTabMenu(page, label) {
  await page.evaluate(label => { window.__pick = label; }, label);
  await rightClick(page);
  await page.waitForSelector('.swatch-color-dialog[open]');
}
// The swatches of the open dialog: label, pressed state, and the dialog title.
const dialogInfo = page => page.evaluate(() => {
  const dialog = document.querySelector('.swatch-color-dialog[open]');
  return {
    title: dialog?.querySelector('h3')?.textContent,
    swatches: [...(dialog?.querySelectorAll('.swatch-option') || [])].map(swatch => ({
      label: swatch.getAttribute('aria-label'), pressed: swatch.getAttribute('aria-pressed') === 'true',
    })),
  };
});
// Clicks a swatch of the open dialog and waits for it to close.
async function clickSwatch(page, label) {
  await page.evaluate(label => {
    const swatch = document.querySelector(`.swatch-color-dialog[open] .swatch-option[aria-label="${label}"]`);
    swatch.click();
  }, label);
  await page.waitForFunction(() => !document.querySelector('.swatch-color-dialog'));
}

const presets = ['Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Purple', 'Pink', 'Cyan', 'Indigo', 'Teal', 'Lime', 'Brown'];
const tabDialogLabels = ['Default', ...presets, 'Custom Color'];
const workspaceLabels = [
  'Rename Tab…', 'Duplicate Tab', 'Tab Color…', null,
  'Close Tab', 'Close Other Tabs', 'Close Tabs to the Right', 'Close Tabs to the Left', 'Close All Tabs', null,
  'Move to New Window', null,
  'Set Workspace…', 'Workspace Color…',
];

test('a normal tab shows its actions in the new order', t => withPage(t, async page => {
  await openTabs(page, [{ name: 'Alpha' }]);
  await rightClick(page);
  assert.deepEqual(await topLabels(page), [
    'Rename Tab…', 'Duplicate Tab', 'Tab Color…', null,
    'Close Tab', 'Close Other Tabs', 'Close Tabs to the Right', 'Close Tabs to the Left', 'Close All Tabs', null,
    'Move to New Window', null,
    'Set Workspace…',
  ]);
}));

test('a tab in a workspace adds Workspace Color… after Set Workspace…', t => withPage(t, async page => {
  await openTabs(page, [{ name: 'Alpha', group: 'Team' }, { name: 'Beta', group: 'Team' }]);
  await rightClick(page);
  assert.deepEqual(await topLabels(page), workspaceLabels);
}));

test('an agent tab has no Duplicate Tab and a disabled Move to New Window', t => withPage(t, async page => {
  await openTabs(page, [{ name: 'Alpha' }]);
  await page.evaluate(() => { tabRecords[0].agent = true; });
  await rightClick(page);
  assert.deepEqual(await topLabels(page), [
    'Rename Tab…', 'Tab Color…', null,
    'Close Tab', 'Close Other Tabs', 'Close Tabs to the Right', 'Close Tabs to the Left', 'Close All Tabs', null,
    'Move to New Window', null,
    'Set Workspace…',
  ]);
  const enabled = await page.evaluate(() => window.__menus.at(-1).find(entry => entry && entry.label === 'Move to New Window').enabled);
  assert.equal(enabled, false);
}));

test('the tab color dialog has Default, the 12 presets and a custom swatch, with no neutrals', t => withPage(t, async page => {
  await openTabs(page, [{ name: 'Alpha' }]);
  await pickFromTabMenu(page, 'Tab Color…');
  const info = await dialogInfo(page);
  assert.equal(info.title, 'Tab Color');
  assert.deepEqual(info.swatches.map(swatch => swatch.label), tabDialogLabels);
  assert.deepEqual(info.swatches.filter(swatch => swatch.pressed).map(swatch => swatch.label), ['Default']);
  await clickSwatch(page, 'Default');
}));

test('picking Red in the tab color dialog sets the tab color', t => withPage(t, async page => {
  await openTabs(page, [{ name: 'Alpha' }]);
  await pickFromTabMenu(page, 'Tab Color…');
  await clickSwatch(page, 'Red');
  const result = await page.evaluate(() => ({ color: tabRecords[0].color, tint: getComputedStyle(tabRecords[0].element).getPropertyValue('--tab-color').trim() }));
  assert.equal(result.color, 'red');
  assert.equal(result.tint.toLowerCase(), '#ef626b');
}));

test('Default in the tab color dialog clears the tab color', t => withPage(t, async page => {
  await openTabs(page, [{ name: 'Alpha', color: 'red' }]);
  await pickFromTabMenu(page, 'Tab Color…');
  assert.deepEqual((await dialogInfo(page)).swatches.filter(swatch => swatch.pressed).map(swatch => swatch.label), ['Red']);
  await clickSwatch(page, 'Default');
  assert.equal(await page.evaluate(() => tabRecords[0].color), '');
}));

test('cancelling the tab color dialog keeps the tab color', t => withPage(t, async page => {
  await openTabs(page, [{ name: 'Alpha', color: 'blue' }]);
  await pickFromTabMenu(page, 'Tab Color…');
  await page.click('.swatch-color-dialog[open] .swatch-color-actions button');
  await page.waitForFunction(() => !document.querySelector('.swatch-color-dialog'));
  assert.equal(await page.evaluate(() => tabRecords[0].color), 'blue');
}));

test('a custom hex tab color is shown as a pressed Custom Color swatch', t => withPage(t, async page => {
  await openTabs(page, [{ name: 'Alpha', color: '#123456' }]);
  await pickFromTabMenu(page, 'Tab Color…');
  const info = await dialogInfo(page);
  assert.deepEqual(info.swatches.filter(swatch => swatch.pressed).map(swatch => swatch.label), ['Custom Color']);
  await page.click('.swatch-color-dialog[open] .swatch-color-actions button');
  await page.waitForFunction(() => !document.querySelector('.swatch-color-dialog'));
}));

test('the workspace color dialog from the tab menu colors every tab of that workspace', t => withPage(t, async page => {
  await openTabs(page, [{ name: 'Alpha', group: 'Team' }, { name: 'Beta', group: 'Team' }, { name: 'Other' }]);
  await pickFromTabMenu(page, 'Workspace Color…');
  const info = await dialogInfo(page);
  assert.equal(info.title, 'Workspace Color');
  assert.deepEqual(info.swatches.map(swatch => swatch.label), tabDialogLabels);
  await clickSwatch(page, 'Blue');
  const colors = await page.evaluate(() => tabRecords.map(tab => ({ group: tab.group, groupColor: tab.groupColor })));
  assert.deepEqual(colors.map(tab => tab.groupColor), ['blue', 'blue', '']);
}));

test('the tab strip group header opens the workspace color dialog and a preset colors the group', t => withPage(t, async page => {
  await openTabs(page, [{ name: 'Alpha', group: 'Team' }, { name: 'Beta', group: 'Team' }]);
  await page.evaluate(() => { window.__pick = 'Workspace Color…'; });
  await page.evaluate(() => {
    document.querySelector('.tab-group-label').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  });
  await page.waitForSelector('.swatch-color-dialog[open]');
  assert.equal((await dialogInfo(page)).title, 'Workspace Color');
  await clickSwatch(page, 'Purple');
  assert.deepEqual(await page.evaluate(() => tabRecords.map(tab => tab.groupColor)), ['purple', 'purple']);
}));

test('the saved workspace menu saves a preset as its hex and Default saves no color', t => withPage(t, async page => {
  await page.evaluate(() => {
    window.__workspaceList = [{ id: 'ws1', name: 'Saved', tabs: [{ mode: 'local', input: { label: 'Local Shell' } }],
      panes: [{ name: 'Saved', group: '', tree: 0, focus: 0 }], active: 0, color: '' }];
  });
  await page.evaluate(() => renderWorkspaces(byId('sidebar-workspace-list')));
  const openMenu = async label => {
    await page.evaluate(label => { window.__pick = label; }, label);
    await page.evaluate(() => {
      document.querySelector('#sidebar-workspace-list .workspace-sidebar-row')
        .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });
  };
  await openMenu('Workspace Color…');
  await page.waitForSelector('.swatch-color-dialog[open]');
  assert.equal((await dialogInfo(page)).title, 'Workspace Color');
  await clickSwatch(page, 'Teal');
  await openMenu('Workspace Color…');
  await page.waitForSelector('.swatch-color-dialog[open]');
  await clickSwatch(page, 'Default');
  const saved = await page.evaluate(() => window.__calls.filter(call => call.name === 'set-workspace-color').map(call => call.args));
  assert.deepEqual(saved, [['ws1', '#32a995'], ['ws1', '']]);
}));

test('the favorite color dialog keeps the neutrals and has no Default', t => withPage(t, async page => {
  await page.evaluate(() => { window.__favorite = undefined; pickFavoriteColor('gray').then(value => { window.__favorite = value; }); });
  await page.waitForSelector('.swatch-color-dialog[open]');
  const info = await dialogInfo(page);
  assert.equal(info.title, 'Favorite Color');
  assert.deepEqual(info.swatches.map(swatch => swatch.label), ['Charcoal', 'Graphite', 'Gray', 'Silver', 'Pearl', ...presets, 'Custom Color']);
  assert.deepEqual(info.swatches.filter(swatch => swatch.pressed).map(swatch => swatch.label), ['Gray']);
  await clickSwatch(page, 'Pearl');
  assert.equal(await page.evaluate(() => window.__favorite), 'pearl');
}));

test('cancelling the favorite color dialog resolves to undefined', t => withPage(t, async page => {
  await page.evaluate(() => { window.__favorite = 'unset'; pickFavoriteColor('gray').then(value => { window.__favorite = value; }); });
  await page.waitForSelector('.swatch-color-dialog[open]');
  await page.click('.swatch-color-dialog[open] .swatch-color-actions button');
  await page.waitForFunction(() => window.__favorite !== 'unset');
  assert.equal(await page.evaluate(() => window.__favorite), undefined);
}));

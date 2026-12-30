// Open tab and split pane quick switcher: shortcut catalog entry, dialog markup and keyboard handling, MRU ordering
// across tabs and split panes, workspace filter bypass and duplicate-name ordinals.
// Source checks always run; the renderer checks run in headless Chromium (Playwright) against a stubbed bridge.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const main = fs.readFileSync(path.join(root, 'src/main/main.cjs'), 'utf8');
const renderer = fs.readFileSync(path.join(root, 'src/renderer/renderer.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
const styles = fs.readFileSync(path.join(root, 'src/renderer/style.css'), 'utf8');
let chromium;
try { ({ chromium } = require('playwright')); } catch {}

test('main.cjs registers open-switcher on CmdOrCtrl+Shift+O in the File menu with no accelerator collision', () => {
  const start = main.indexOf('const shortcutCatalog = [');
  const catalog = main.slice(start, main.indexOf('];', start));
  const entry = catalog.split('\n').find(line => line.includes("{ id: 'open-switcher',"));
  assert.ok(entry, 'open-switcher is in the shortcut catalog');
  assert.match(entry, /label: 'Switch Session…'/);
  assert.match(entry, /accel: 'CmdOrCtrl\+Shift\+O'/);
  assert.match(entry, /scope: 'app', menu: 'File'/);
  const accelerators = [...catalog.matchAll(/accel: '([^']*)'/g)].map(match => match[1]).filter(Boolean);
  assert.equal(accelerators.filter(value => value === 'CmdOrCtrl+Shift+O').length, 1, 'the default key is unique');
});

test('the renderer opens the switcher from the command while blocking dialogs keep it out', () => {
  assert.match(renderer, /let sessionActivationSeq = 0;/);
  assert.match(renderer, /if \(session\) \{\s*\n\s*session\.lastActiveSeq = \+\+sessionActivationSeq;\s*\n\s*if \(selectedTab\) selectedTab\.lastActiveSeq = \+\+sessionActivationSeq;/);
  assert.match(renderer, /if \(command === 'open-switcher'\) \{ if \(!blockedDialog \|\| blockedDialog === sessionSwitcherDialog\) showSessionSwitcher\(\); return; \}/);
  assert.match(renderer, /const sessionSwitcherButton = iconButton\('search', 'Switch Session…', \(\) => showSessionSwitcher\(\)\);/);
  assert.match(renderer, /if \(selectedTabGroup !== '\*' && !inTabGroupFilter\(entry\.tabRecord\)\) \{\s*\n\s*selectedTabGroup = '\*';\s*\n\s*localStorage\.setItem\('tab-group-filter', selectedTabGroup\);\s*\n\s*renderTabs\(\);/);
  assert.match(renderer, /tabs\.append\(homeTab, tabScrollLeft, tabStripViewport, tabScrollRight, groupFilter, closeEndedAgentTabsButton, sessionSwitcherButton\);/);
});

test('index.html and style.css provide the switcher dialog, search box, listbox and empty status', () => {
  assert.match(html, /<dialog id="session-switcher-dialog" data-blocking aria-labelledby="session-switcher-title">/);
  assert.match(html, /<h2 id="session-switcher-title">Switch Session<\/h2>/);
  assert.match(html, /<input id="session-switcher-search" type="search" role="searchbox" placeholder="Search tabs, workspaces, hosts, paths…"/);
  assert.match(html, /<div id="session-switcher-list" class="session-switcher-list" role="listbox"/);
  assert.match(html, /<p id="session-switcher-empty" class="empty" hidden>No matching sessions\.<\/p>/);
  assert.match(styles, /\.session-switcher-list \{\s*\n\s*display: grid; gap: var\(--space-2\); max-height: min\(56vh, 460px\);/);
  assert.match(styles, /\.session-switcher-item\.selected \{ background: var\(--selection\);/);
});

function stubBridge() {
  const defaults = { profiles: [], 'bookmark-folders': [], 'connection-history': [], snippets: [], workspaces: [], 'workspace-folders': [],
    'transfer-list': [], 'config-aliases': [], 'config-files': [], 'terminal-triggers': [], 'keyboard-shortcuts': {}, appearance: {},
    'preferences-data': {}, 'application-info': {}, 'global-auth-rules': [], 'sftp-favorites': [], 'agent-info': {}, 'update-status': {} };
  window.__calls = [];
  window.__commands = [];
  let onSession = () => {};
  window.__emit = payload => onSession(payload);
  window.promeftp = new Proxy({}, { get(_, name) {
    if (name === 'onSession') return callback => { onSession = callback; };
    if (name === 'onCommand') return callback => { window.__commands.push(callback); };
    if (name.startsWith('on')) return () => {};
    return (...args) => {
      window.__calls.push({ name, args });
      if (name === 'bookmark-order') return Promise.resolve({ folders: [], bookmarks: [] });
      if (name === 'local-list') return Promise.resolve({ directory: '/local', entries: [] });
      if (name === 'sftp' && args[1] === 'list') return Promise.resolve({ directory: '/remote', entries: [] });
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
    await page.waitForFunction(() => typeof showSessionSwitcher === 'function' && typeof start === 'function');
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

test('switcher lists tabs and split panes, filters by search, orders by MRU, labels duplicates and switches with the keyboard', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const first = start({ label: 'Local Shell' }, 'local', {});
    const second = start({ label: 'Local Shell' }, 'local', {});
    await wait(10);
    createSplit(sessions.get(second), 'row', { label: 'Prod API', host: 'prod.example', username: 'alice' }, 'ssh');
    await wait(10);
    const splitId = [...sessions.keys()].at(-1);
    const session = sessions.get(second);
    window.__emit({ id: second, event: 'ready' });
    window.__emit({ id: splitId, event: 'ready' });
    window.__emit({ id: first, event: 'ready' });
    await wait(20);
    activate(first);
    activate(splitId);
    const beforeOpen = {
      buttonTooltip: sessionSwitcherButton.dataset.tooltip,
      dialogOpen: document.getElementById('session-switcher-dialog').open,
    };
    window.__commands.at(-1)('open-switcher');
    await wait(10);
    const rows = () => [...document.querySelectorAll('#session-switcher-list [role="option"]')];
    const snapshot = rows().map(row => ({
      id: row.dataset.sessionId,
      title: row.querySelector('.session-switcher-title')?.textContent,
      ordinal: row.querySelector('.session-switcher-ordinal')?.textContent || '',
      subtitle: row.querySelector('.session-switcher-subtitle')?.textContent || '',
      mode: row.querySelector('.session-switcher-mode')?.textContent,
      selected: row.getAttribute('aria-selected'),
    }));
    const before = {
      open: document.getElementById('session-switcher-dialog').open,
      focus: document.activeElement?.id,
      listRole: document.getElementById('session-switcher-list').getAttribute('role'),
      busiest: [...document.querySelectorAll('#session-switcher-list [role="option"]')].length,
      snapshot,
      emptyHidden: document.getElementById('session-switcher-empty').hidden,
    };
    const search = document.getElementById('session-switcher-search');
    search.value = 'prod';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    const filtered = rows().map(row => row.querySelector('.session-switcher-title')?.textContent);
    search.value = 'zzzz';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    const noMatch = { count: rows().length, emptyHidden: document.getElementById('session-switcher-empty').hidden,
      emptyText: document.getElementById('session-switcher-empty').textContent };
    search.value = '';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    // ArrowDown moves the selection to the second row, then Enter activates it.
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    const secondRowId = rows()[1].dataset.sessionId;
    const afterArrow = rows().map(row => row.getAttribute('aria-selected'));
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await wait(20);
    const switched = { active, secondRowId, dialogOpen: document.getElementById('session-switcher-dialog').open, activeTab: sessions.get(active)?.tabRecord === tabRecords.find(tab => tab.focus === active) };
    window.__commands.at(-1)('open-switcher');
    await wait(10);
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    const afterEscape = document.getElementById('session-switcher-dialog').open;
    return { first, second, splitId, beforeOpen, before, filtered, noMatch, afterArrow, switched, afterEscape };
  });
  assert.equal(result.beforeOpen.buttonTooltip, 'Switch Session…');
  assert.equal(result.beforeOpen.dialogOpen, false);
  assert.equal(result.before.open, true);
  assert.equal(result.before.focus, 'session-switcher-search');
  assert.equal(result.before.listRole, 'listbox');
  assert.equal(result.before.busiest, 3);
  assert.equal(result.before.emptyHidden, true);
  // MRU: the most recently activated split pane comes first, then the first tab, then the other pane in the split.
  assert.equal(result.before.snapshot[0].id, result.splitId);
  assert.equal(result.before.snapshot[0].selected, 'true');
  assert.equal(result.before.snapshot[0].mode, 'SSH');
  assert.match(result.before.snapshot[0].subtitle, /alice@prod\.example/);
  const shells = result.before.snapshot.filter(entry => entry.title === 'Local Shell');
  assert.deepEqual(shells.map(entry => entry.ordinal), ['#1', '#2']);
  assert.equal(result.before.snapshot[0].title, 'Prod API');
  assert.deepEqual(result.filtered, ['Prod API']);
  assert.deepEqual(result.noMatch, { count: 0, emptyHidden: false, emptyText: 'No matching sessions.' });
  assert.deepEqual(result.afterArrow, ['false', 'true', 'false']);
  assert.equal(result.switched.active, result.switched.secondRowId);
  assert.equal(result.switched.dialogOpen, false);
  assert.equal(result.afterEscape, false);
}));

test('switcher finds a tab hidden by the workspace filter, lists SFTP path and mode, and clears the filter before activating', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const workId = start({ label: 'Work box', host: 'work.example' }, 'ssh', {});
    const otherId = start({ label: 'Other box', host: 'other.example' }, 'ssh', {});
    const sftpId = start({ label: 'Files', host: 'files.example', username: 'bob' }, 'sftp', {});
    await wait(20);
    window.__emit({ id: workId, event: 'ready' });
    window.__emit({ id: otherId, event: 'ready' });
    window.__emit({ id: sftpId, event: 'ready' });
    await wait(20);
    const sftp = sessions.get(sftpId);
    sftp.remoteDirectory = '/srv/app';
    if (sftp.fileLayout?.locals?.[0]) sftp.fileLayout.locals[0].directory = '/tmp/local';
    else if (sftp.fileLayout) sftp.fileLayout.localDirectory = '/tmp/local';
    const workRecord = sessions.get(workId).tabRecord;
    const otherRecord = sessions.get(otherId).tabRecord;
    workRecord.group = 'Work';
    workRecord.groupColor = '#ef626b';
    otherRecord.group = 'Other';
    renderTabs();
    selectedTabGroup = 'Other';
    renderTabs();
    const hiddenBefore = workRecord.root.hidden;
    showSessionSwitcher();
    await wait(10);
    const rows = () => [...document.querySelectorAll('#session-switcher-list [role="option"]')];
    const workRow = rows().find(row => row.dataset.sessionId === workId);
    const sftpRow = rows().find(row => row.dataset.sessionId === sftpId);
    const listed = {
      hiddenBefore,
      count: rows().length,
      workGroup: workRow?.querySelector('.session-switcher-group')?.textContent || '',
      sftpMode: sftpRow?.querySelector('.session-switcher-mode')?.textContent || '',
      sftpSubtitle: sftpRow?.querySelector('.session-switcher-subtitle')?.textContent || '',
    };
    workRow.click();
    await wait(20);
    const after = {
      selectedTabGroup, filterValue: groupFilter.value, active: active === workId,
      hiddenAfter: workRecord.root.hidden,
      dialogOpen: document.getElementById('session-switcher-dialog').open,
    };
    // The toolbar button opens the switcher for mouse users too.
    sessionSwitcherButton.click();
    await wait(10);
    const buttonOpened = document.getElementById('session-switcher-dialog').open;
    document.getElementById('close-session-switcher').click();
    const buttonClosed = !document.getElementById('session-switcher-dialog').open;
    return { listed, after, buttonOpened, buttonClosed };
  });
  assert.equal(result.listed.hiddenBefore, true);
  assert.equal(result.listed.count, 3);
  assert.equal(result.listed.workGroup, 'Work');
  assert.equal(result.listed.sftpMode, 'SFTP');
  assert.match(result.listed.sftpSubtitle, /\/srv\/app/);
  assert.match(result.listed.sftpSubtitle, /\/tmp\/local/);
  assert.deepEqual(result.after, { selectedTabGroup: '*', filterValue: '*', active: true, hiddenAfter: false, dialogOpen: false });
  assert.equal(result.buttonOpened, true);
  assert.equal(result.buttonClosed, true);
}));

test('switcher exposes keyboard selection and restores SSH authentication focus', t => withPage(t, async page => {
  const id = await page.evaluate(() => {
    const ssh = start({ label: 'Auth', host: 'auth.example' }, 'ssh', {});
    const input = document.createElement('input');
    input.type = 'password';
    input.id = 'auth-test';
    sessions.get(ssh).auth.replaceChildren(input);
    start({ label: 'Other' }, 'local', {});
    showSessionSwitcher();
    return ssh;
  });
  const search = page.locator('#session-switcher-search');
  assert.equal(await search.getAttribute('aria-controls'), 'session-switcher-list');
  const activeId = () => search.getAttribute('aria-activedescendant');
  const first = await activeId();
  assert.ok(first);
  await search.press('ArrowDown');
  const second = await activeId();
  assert.equal(second, 'session-switcher-option-' + id);
  await search.press('ArrowUp');
  assert.equal(await activeId(), first);
  await search.fill('no match');
  assert.equal(await activeId(), null);
  await search.fill('auth');
  assert.equal(await activeId(), second);
  await search.press('Enter');
  await page.waitForFunction(() => !document.getElementById('session-switcher-search').hasAttribute('aria-activedescendant'));
  assert.equal(await page.evaluate(() => document.activeElement.id), 'auth-test');
}));

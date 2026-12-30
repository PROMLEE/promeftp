// Snippet duplication, copying and scoped listing. The pure helpers come from main.cjs source text (main.cjs needs
// Electron to load), and the UI checks use headless Chromium (Playwright) against a stubbed window.promeftp bridge.
// When Playwright or its browser is not installed, the UI tests are skipped with that reason.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const stateRules = require('../src/main/state-rules.cjs');

const root = path.join(__dirname, '..');
const mainSource = fs.readFileSync(path.join(root, 'src/main/main.cjs'), 'utf8');
const helperStart = mainSource.indexOf('// SNIPPET_COPY_HELPERS_START');
const helperEnd = mainSource.indexOf('// SNIPPET_COPY_HELPERS_END');
const helpers = new Function('stateRules', 'randomUUID', mainSource.slice(helperStart, helperEnd)
  + '\nreturn { resolveSnippetScope, listSnippets, saveSnippetInState, copySnippetInState };')(stateRules, randomUUID);

const home = '/Users/example-home';
const bookmark = { id: 'b1', label: 'Box', host: 'box.example', username: 'alice', port: 2222, configPath: '' };
const otherBookmark = { id: 'b2', label: 'Other', host: 'other.example', username: 'bob', port: null, configPath: '' };
const bookmarkScope = stateRules.snippetScope({ mode: 'ssh', input: bookmark }, home);
const otherScope = stateRules.snippetScope({ mode: 'ssh', input: otherBookmark }, home);

function sampleState() {
  return {
    profiles: [bookmark, otherBookmark],
    snippets: [
      { id: 'g1', name: 'Global', command: 'echo global' },
      { id: 'l1', name: 'Local', command: 'echo local', scope: 'local' },
      { id: 'b1s', name: 'Boxed', command: 'echo box', scope: bookmarkScope },
      { id: 'b2s', name: 'Other box', command: 'echo other', scope: otherScope, lastUsedAt: 99 },
    ],
  };
}

test('main.cjs registers copy-snippet and the pure snippet helpers', () => {
  assert.ok(helperStart > 0 && helperEnd > helperStart, 'helper block markers exist');
  assert.match(mainSource, /^handle\('copy-snippet', async \(id, target, options = \{\}\) => \{/m);
  assert.match(mainSource, /^handle\('copy-sftp-favorite', async \(payload = \{\}\) => \{/m);
});

test('snippets query supports all, bookmark and onlyScoped views plus the existing contexts', () => {
  const state = sampleState();
  assert.deepEqual(helpers.listSnippets(state, undefined, home).map(item => item.id), ['g1']);
  assert.deepEqual(helpers.listSnippets(state, { mode: 'local' }, home).map(item => item.id), ['g1', 'l1']);
  assert.deepEqual(helpers.listSnippets(state, { mode: 'ssh', input: bookmark }, home).map(item => item.id), ['g1', 'b1s']);
  assert.deepEqual(helpers.listSnippets(state, { mode: 'all' }, home).map(item => item.id), ['g1', 'l1', 'b1s', 'b2s']);
  assert.deepEqual(helpers.listSnippets(state, { mode: 'bookmark', bookmarkId: 'b1' }, home).map(item => item.id), ['g1', 'b1s']);
  assert.deepEqual(helpers.listSnippets(state, { mode: 'bookmark', bookmarkId: 'b1', onlyScoped: true }, home).map(item => item.id), ['b1s']);
  assert.throws(() => helpers.listSnippets(state, { mode: 'bookmark', bookmarkId: 'missing' }, home), { message: 'Bookmark no longer exists.' });
});

test('saveSnippetInState keeps the existing scope when editing with mode keep', () => {
  const state = sampleState();
  helpers.saveSnippetInState(state, 'Renamed', 'echo  box  ', { mode: 'keep' }, 'b1s', home);
  const saved = state.snippets.find(item => item.id === 'b1s');
  assert.equal(saved.name, 'Renamed');
  assert.equal(saved.command, 'echo  box  ', 'the command is kept verbatim');
  assert.equal(saved.scope, bookmarkScope);

  helpers.saveSnippetInState(state, 'Local kept', 'echo local 2', { mode: 'keep' }, 'l1', home);
  assert.equal(state.snippets.find(item => item.id === 'l1').scope, 'local');

  helpers.saveSnippetInState(state, 'Global again', 'echo box', undefined, 'b1s', home);
  assert.equal('scope' in state.snippets.find(item => item.id === 'b1s'), false, 'an explicit global context clears the scope');
});

test('saveSnippetInState resolves bookmark scope and preserves lastUsedAt', () => {
  const state = sampleState();
  helpers.saveSnippetInState(state, 'New box', 'echo new', { mode: 'bookmark', bookmarkId: 'b2' }, undefined, home);
  const created = state.snippets.at(-1);
  assert.equal(created.scope, otherScope);
  helpers.saveSnippetInState(state, 'Updated', 'echo updated', { mode: 'keep' }, 'b2s', home);
  assert.equal(state.snippets.find(item => item.id === 'b2s').lastUsedAt, 99);
  assert.throws(() => helpers.saveSnippetInState(state, 'Missing', 'echo x', { mode: 'keep' }, 'nope', home), { message: 'Snippet no longer exists.' });
  assert.throws(() => helpers.saveSnippetInState(state, ' ', 'echo x', undefined, undefined, home), { message: 'Enter a name and command.' });
  assert.throws(() => helpers.saveSnippetInState(state, 'New', 'echo x', { mode: 'bookmark', bookmarkId: 'missing' }, undefined, home), { message: 'Bookmark no longer exists.' });
});

test('copySnippetInState duplicates a snippet without lastUsedAt and preserves the command', () => {
  const state = sampleState();
  const created = helpers.copySnippetInState(state, 'b2s', { mode: 'same' }, {}, home);
  assert.notEqual(created.id, 'b2s');
  assert.equal(created.name, 'Other box');
  assert.equal(created.command, 'echo other');
  assert.equal(created.scope, otherScope);
  assert.equal('lastUsedAt' in created, false, 'a fresh copy does not copy lastUsedAt');
  assert.equal(state.snippets.length, 5);
  assert.equal(state.snippets.find(item => item.id === 'b2s').lastUsedAt, 99, 'the source is unchanged');

  const renamed = helpers.copySnippetInState(state, 'b1s', undefined, { name: '  Copy name  ' }, home);
  assert.equal(renamed.name, 'Copy name');
  assert.equal(renamed.scope, bookmarkScope);
});

test('copySnippetInState copies to global, local, bookmark and ssh targets, and rejects invalid targets', () => {
  const state = sampleState();
  const globalCopy = helpers.copySnippetInState(state, 'b1s', { mode: 'global' }, {}, home);
  assert.equal('scope' in globalCopy, false);
  const localCopy = helpers.copySnippetInState(state, 'b1s', { mode: 'local' }, {}, home);
  assert.equal(localCopy.scope, 'local');
  const bookmarkCopy = helpers.copySnippetInState(state, 'g1', { mode: 'bookmark', bookmarkId: 'b1' }, {}, home);
  assert.equal(bookmarkCopy.scope, bookmarkScope);
  const sshCopy = helpers.copySnippetInState(state, 'g1', { mode: 'ssh', input: otherBookmark }, {}, home);
  assert.equal(sshCopy.scope, otherScope);
  assert.throws(() => helpers.copySnippetInState(state, 'g1', { mode: 'bookmark', bookmarkId: 'missing' }, {}, home), { message: 'Bookmark no longer exists.' });
  assert.throws(() => helpers.copySnippetInState(state, 'g1', { mode: 'sftp' }, {}, home), { message: 'Choose a valid target.' });
  assert.throws(() => helpers.copySnippetInState(state, 'missing', { mode: 'same' }, {}, home), { message: 'Snippet no longer exists.' });
  assert.throws(() => helpers.copySnippetInState(state, 'g1', { mode: 'same' }, { name: '  ' }, home), { message: 'Enter a name and command.' });
});

test('saveSnippetInState persists and clears lineByLine and copySnippetInState preserves it', () => {
  const state = sampleState();
  helpers.saveSnippetInState(state, 'Multi', 'echo 1\necho 2', undefined, undefined, home, true);
  const created = state.snippets.at(-1);
  assert.equal(created.lineByLine, true);
  helpers.saveSnippetInState(state, 'Global edited', 'echo global', { mode: 'keep' }, 'g1', home, false);
  assert.equal('lineByLine' in state.snippets.find(item => item.id === 'g1'), false, 'false lineByLine is omitted');
  helpers.saveSnippetInState(state, 'Multi kept', 'echo 3\necho 4', { mode: 'keep' }, created.id, home, true);
  assert.equal(state.snippets.find(item => item.id === created.id).lineByLine, true);
  helpers.saveSnippetInState(state, 'Multi cleared', 'echo 3', { mode: 'keep' }, created.id, home, false);
  assert.equal('lineByLine' in state.snippets.find(item => item.id === created.id), false, 'editing with the box unchecked removes lineByLine');

  state.snippets.find(item => item.id === 'b2s').lineByLine = true;
  const duplicate = helpers.copySnippetInState(state, 'b2s', { mode: 'same' }, {}, home);
  assert.equal(duplicate.lineByLine, true);
  const globalCopy = helpers.copySnippetInState(state, 'b2s', { mode: 'global' }, {}, home);
  assert.equal(globalCopy.lineByLine, true);
  const plainCopy = helpers.copySnippetInState(state, 'g1', { mode: 'same' }, {}, home);
  assert.equal('lineByLine' in plainCopy, false);
  const moved = helpers.copySnippetInState(state, 'b2s', { mode: 'local' }, { name: 'Moved', move: true }, home);
  assert.equal(moved.lineByLine, true);
  assert.equal(state.snippets.find(item => item.id === 'b2s').lineByLine, true);
});

test('copySnippetInState move edits the snippet in place and keeps its identity and lastUsedAt', () => {
  const state = sampleState();
  const moved = helpers.copySnippetInState(state, 'b2s', { mode: 'local' }, { name: ' Moved ', move: true }, home);
  assert.equal(moved.id, 'b2s');
  assert.equal(moved.name, 'Moved');
  assert.equal(moved.command, 'echo other');
  assert.equal(moved.scope, 'local');
  assert.equal(moved.lastUsedAt, 99);
  assert.equal(state.snippets.filter(item => item.id === 'b2s').length, 1);
  const globalMoved = helpers.copySnippetInState(state, 'b2s', { mode: 'global' }, { move: true }, home);
  assert.equal('scope' in globalMoved, false);
  assert.equal(state.snippets.find(item => item.id === 'b2s').name, 'Moved');
});

let chromium;
try { ({ chromium } = require('playwright')); } catch {}

function stubBridge() {
  const scope = JSON.stringify(['ssh', 'box.example', '', 'alice', null, '']);
  const baseSnippets = [
    { id: 'g1', name: 'Global one', command: 'echo global' },
    { id: 's1', name: 'Scoped one', command: 'echo scoped', scope },
  ];
  const defaults = {
    'bookmark-folders': [], 'connection-history': [], workspaces: [], 'workspace-folders': [], 'transfer-list': [],
    'config-aliases': [], 'config-files': [], 'terminal-triggers': [], 'keyboard-shortcuts': {}, appearance: {},
    'preferences-data': {}, 'application-info': {}, 'local-shortcuts': [], 'global-auth-rules': [], 'sftp-favorites': [],
    'agent-info': {}, 'update-status': {} };
  window.__calls = [];
  window.__menuLabels = [];
  window.__menuPick = null;
  window.__commands = [];
  window.__profiles = [];
  window.__snippets = undefined;
  let onSession = () => {};
  window.__emit = payload => onSession(payload);
  window.promeftp = new Proxy({}, { get(_, name) {
    if (name === 'onSession') return callback => { onSession = callback; };
    if (name === 'onCommand') return callback => { window.__commands.push(callback); };
    if (name.startsWith('on')) return () => {};
    return (...args) => {
      window.__calls.push({ name, args });
      if (name === 'profiles') return Promise.resolve([{ id: 'b1', label: 'Box', host: 'box.example', username: 'alice', port: null, group: '', configPath: '' }, ...(window.__profiles || [])]);
      if (name === 'bookmark-order') return Promise.resolve({ folders: [], bookmarks: [] });
      if (name === 'snippets') {
        const snippets = window.__snippets || baseSnippets;
        const context = args[0];
        if (context?.mode === 'all') return Promise.resolve(snippets);
        if (context?.mode === 'bookmark') return Promise.resolve(context.onlyScoped ? snippets.filter(item => item.scope) : snippets);
        if (context?.mode === 'local') return Promise.resolve(snippets.filter(item => !item.scope || item.scope === 'local'));
        if (context?.mode === 'ssh') {
          const input = context.input || {};
          const computed = JSON.stringify(['ssh', String(input.host || '').toLowerCase(), input.hostname || '', input.username || '', input.port ?? null, input.configPath || '']);
          return Promise.resolve(snippets.filter(item => !item.scope || item.scope === computed));
        }
        return Promise.resolve(snippets.filter(item => !item.scope));
      }
      if (name === 'context-menu') {
        window.__menuLabels = args[0].map(entry => entry && entry.label);
        const index = window.__menuLabels.indexOf(window.__menuPick);
        if (index < 0) return Promise.resolve(null);
        return Promise.resolve(args[0].findIndex(entry => entry && entry.label === window.__menuPick));
      }
      if (name === 'local-list') return Promise.resolve({ directory: '/local', entries: [] });
      if (name === 'sftp' && args[1] === 'list') return Promise.resolve({ directory: '/remote', entries: [] });
      if (name === 'copy-snippet') return Promise.resolve({ id: 'copy1', name: args[2]?.name || 'copy', command: 'echo scoped', scope });
      if (name === 'save-snippet' || name === 'remove-snippet' || name === 'use-snippet') return Promise.resolve(null);
      if (name in defaults) return Promise.resolve(defaults[name]);
      return Promise.resolve(null);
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
    await page.waitForFunction(() => typeof start === 'function' && typeof showSnippets === 'function');
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

test('an SFTP tab shows connection snippets without paste and has the scope filter and more menu', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const id = start({ label: 'Box', host: 'box.example', username: 'alice', id: 'b1' }, 'sftp', {});
    window.__emit({ id, event: 'ready' });
    await wait(30);
    document.getElementById('rail-snippets').click();
    for (let i = 0; i < 50 && document.querySelectorAll('#snippet-list .snippet-row').length < 2; i++) await wait(10);
    await wait(20);
    const filter = document.getElementById('snippet-filter');
    const rows = [...document.querySelectorAll('#snippet-list .snippet-row')];
    const before = {
      open: document.getElementById('snippets-dialog').open,
      filter: filter.value,
      options: [...filter.options].map(option => option.value),
      hint: document.getElementById('snippet-hint').textContent,
      pasteButtons: document.querySelectorAll('#snippet-list .paste-snippet').length,
      badges: rows.map(row => row.querySelector('.snippet-scope-badge')?.textContent),
      scopeDisabled: document.getElementById('snippet-form').elements.scope.options[1].disabled,
      moreButtons: rows.map(row => row.querySelector('button[aria-label="More actions"]') !== null),
    };
    window.__menuPick = null;
    rows[0].querySelector('button[aria-label="More actions"]').click();
    await wait(20);
    return { before, menuLabels: window.__menuLabels, calls: window.__calls.filter(call => call.name === 'snippets').map(call => call.args[0]) };
  });
  assert.equal(result.before.open, true);
  assert.equal(result.before.filter, 'current');
  assert.deepEqual(result.before.options, ['current', 'all', 'local', 'bookmark:b1']);
  assert.match(result.before.hint, /Connection snippets are shown here/);
  assert.equal(result.before.pasteButtons, 0);
  assert.deepEqual(result.before.badges, ['Global', 'Box']);
  assert.equal(result.before.scopeDisabled, false);
  assert.deepEqual(result.before.moreButtons, [true, true]);
  assert.deepEqual(result.menuLabels.filter(Boolean), ['Copy Command', 'Edit Snippet…', 'Duplicate Snippet…', 'Copy to Bookmark…', 'Move to Bookmark…', 'Remove Snippet']);
  assert.deepEqual(result.calls[0], { mode: 'ssh', input: { label: 'Box', host: 'box.example', username: 'alice', id: 'b1' } });
}));

test('without a session snippets default to All snippets and duplicate opens the copy dialog', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    showSnippets();
    for (let i = 0; i < 50 && document.querySelectorAll('#snippet-list .snippet-row').length < 2; i++) await wait(10);
    await wait(20);
    const filter = document.getElementById('snippet-filter');
    const options = [...filter.options].map(option => [option.value, option.textContent]);
    window.__menuPick = 'Duplicate Snippet…';
    document.querySelector('#snippet-list .snippet-row button[aria-label="More actions"]').click();
    await wait(30);
    const dialog = document.getElementById('copy-target-dialog');
    const opened = dialog.open;
    const title = document.getElementById('copy-target-title').textContent;
    const name = document.getElementById('copy-target-name').value;
    const targetHidden = document.getElementById('copy-target-scope-field').hidden;
    document.getElementById('copy-target-submit').click();
    await wait(30);
    return {
      filter: filter.value, options, opened, title, name, targetHidden,
      closed: !document.getElementById('copy-target-dialog').open,
      copies: window.__calls.filter(call => call.name === 'copy-snippet').map(call => call.args.slice(0, 3)),
    };
  });
  assert.equal(result.filter, 'all');
  assert.deepEqual(result.options[0], ['all', 'All snippets']);
  assert.deepEqual(result.options[2], ['bookmark:b1', 'Box (alice@box.example)']);
  assert.equal(result.opened, true);
  assert.equal(result.title, 'Duplicate Snippet');
  assert.equal(result.name, 'Global one copy');
  assert.equal(result.targetHidden, true);
  assert.equal(result.closed, true);
  assert.deepEqual(result.copies, [['g1', { mode: 'same' }, { name: 'Global one copy' }]]);
}));

test('snippet rows expose Paste and Copy to… buttons with edit and More menus, accessible list items, a status banner and focus restoration', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const id = start({ label: 'Box', host: 'box.example', username: 'alice', id: 'b1' }, 'ssh', {});
    window.__emit({ id, event: 'ready' });
    await wait(30);
    document.getElementById('rail-snippets').click();
    for (let i = 0; i < 50 && document.querySelectorAll('#snippet-list .snippet-row').length < 2; i++) await wait(10);
    await wait(20);
    const dialog = document.getElementById('snippets-dialog');
    const rows = [...document.querySelectorAll('#snippet-list .snippet-row')];
    const first = rows[0];
    const before = {
      blocking: dialog.hasAttribute('data-blocking') && dialog.dataset.blocking === '',
      listRole: document.getElementById('snippet-list').getAttribute('role'),
      rowRoles: rows.map(row => row.getAttribute('role')),
      optionCount: document.querySelectorAll('#snippet-list [role="option"]').length,
      pasteText: first.querySelector('.paste-snippet')?.textContent,
      pasteTitle: first.querySelector('.paste-snippet')?.dataset.tooltip,
      duplicateVisible: [...first.querySelectorAll('button')].some(button => button.textContent === 'Duplicate' && button.classList.contains('snippet-action-btn')),
      copyVisible: [...first.querySelectorAll('button')].some(button => button.textContent === 'Copy to…' && button.classList.contains('snippet-action-btn') && button.dataset.tooltip === 'Copy to Bookmark…'),
      allButtons: [...first.querySelectorAll('button')].every(button => button.tagName === 'BUTTON' && !button.disabled && (button.textContent.trim().length > 0 || button.hasAttribute('aria-label'))),
      buttonLabels: [...first.querySelectorAll('button')].map(button => button.getAttribute('aria-label') || button.textContent.trim()),
      statusHidden: document.getElementById('snippet-status').hidden,
    };
    const tabCount = tabRecords.length;
    window.__commands.at(-1)('close-tab');
    await wait(20);
    const blockedClose = { tabCount: tabRecords.length, expected: tabCount };
    const copyDialog = document.getElementById('copy-target-dialog');
    window.__menuPick = 'Duplicate Snippet…';
    first.querySelector('button[aria-label="More actions"]').click();
    for (let i = 0; i < 50 && !copyDialog.open; i++) await wait(10);
    const opened = { open: copyDialog.open, title: document.getElementById('copy-target-title').textContent, name: document.getElementById('copy-target-name').value };
    document.getElementById('copy-target-submit').click();
    await wait(100);
    const afterDuplicate = {
      statusText: document.getElementById('snippet-status').textContent,
      statusHidden: document.getElementById('snippet-status').hidden,
      focus: document.activeElement?.id,
      closed: !copyDialog.open,
    };
    const search = document.getElementById('snippet-search');
    search.value = 'zzzz';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(10);
    const afterSearch = {
      statusHidden: document.getElementById('snippet-status').hidden,
      emptyHidden: document.getElementById('snippet-empty').hidden,
      emptyText: document.getElementById('snippet-empty').textContent,
    };
    return { before, blockedClose, opened, afterDuplicate, afterSearch };
  });
  assert.deepEqual(result.before, {
    blocking: true, listRole: 'list', rowRoles: ['listitem', 'listitem'], optionCount: 0,
    pasteText: 'Paste', pasteTitle: 'Paste into terminal', duplicateVisible: false, copyVisible: true, allButtons: true,
    buttonLabels: ['Paste into terminal', 'Copy to…', 'Edit snippet', 'More actions'],
    statusHidden: true,
  });
  assert.deepEqual(result.blockedClose, { tabCount: 1, expected: 1 });
  assert.deepEqual(result.opened, { open: true, title: 'Duplicate Snippet', name: 'Global one copy' });
  assert.deepEqual(result.afterDuplicate, { statusText: 'Snippet duplicated.', statusHidden: false, focus: 'snippet-search', closed: true });
  assert.deepEqual(result.afterSearch, { statusHidden: true, emptyHidden: false, emptyText: 'No matching snippets.' });
}));

test('copying a snippet defaults to the first differing bookmark, falls back to Local shell, and confirms the target', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    window.__profiles = [{ id: 'b2', label: 'Other', host: 'other.example', username: 'bob', port: null, group: '', configPath: '' }];
    await refresh();
    showSnippets();
    for (let i = 0; i < 50 && document.querySelectorAll('#snippet-list .snippet-row').length < 2; i++) await wait(10);
    await wait(20);
    const row = name => [...document.querySelectorAll('#snippet-list .snippet-row')].find(item => item.snippet.name === name);
    row('Global one').querySelector('.snippet-copy').click();
    await wait(20);
    const options = [...document.getElementById('copy-target-select').options].map(option => option.value);
    const globalTarget = document.getElementById('copy-target-select').value;
    document.getElementById('copy-target-submit').click();
    await wait(100);
    const copyStatus = document.getElementById('snippet-status').textContent;
    const copies = window.__calls.filter(call => call.name === 'copy-snippet').map(call => call.args.slice(0, 3));
    row('Scoped one').querySelector('.snippet-copy').click();
    await wait(20);
    const scopedTarget = document.getElementById('copy-target-select').value;
    document.getElementById('copy-target-cancel').click();
    await wait(60);
    window.__profiles = [];
    await refresh();
    row('Scoped one').querySelector('.snippet-copy').click();
    await wait(20);
    const scopedFallback = document.getElementById('copy-target-select').value;
    document.getElementById('copy-target-cancel').click();
    await wait(30);
    return { options, globalTarget, scopedTarget, scopedFallback, copyStatus, copies, focus: document.activeElement?.id };
  });
  assert.deepEqual(result.options, ['global', 'local', 'bookmark:b1', 'bookmark:b2']);
  assert.equal(result.globalTarget, 'bookmark:b1');
  assert.equal(result.scopedTarget, 'bookmark:b2');
  assert.equal(result.scopedFallback, 'local');
  assert.equal(result.copyStatus, 'Snippet copied to Box (alice@box.example)');
  assert.deepEqual(result.copies, [['g1', { mode: 'bookmark', bookmarkId: 'b1' }, { name: 'Global one', move: false }]]);
  assert.equal(result.focus, 'snippet-search');
}));

test('Copy Command and Move confirmations show in the status banner, and closing the snippet editor restores search focus', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    showSnippets();
    for (let i = 0; i < 50 && document.querySelectorAll('#snippet-list .snippet-row').length < 2; i++) await wait(10);
    await wait(20);
    window.__menuPick = 'Copy Command';
    document.querySelector('#snippet-list .snippet-row button[aria-label="More actions"]').click();
    for (let i = 0; i < 50 && document.getElementById('snippet-status').hidden; i++) await wait(10);
    const commandStatus = document.getElementById('snippet-status').textContent;
    window.__menuPick = 'Move to Bookmark…';
    document.querySelector('#snippet-list .snippet-row button[aria-label="More actions"]').click();
    for (let i = 0; i < 50 && !document.getElementById('copy-target-dialog').open; i++) await wait(10);
    await wait(10);
    const moveDialog = { title: document.getElementById('copy-target-title').textContent, target: document.getElementById('copy-target-select').value };
    document.getElementById('copy-target-submit').click();
    await wait(100);
    const moveStatus = document.getElementById('snippet-status').textContent;
    const moved = window.__calls.filter(call => call.name === 'copy-snippet').map(call => call.args.slice(0, 3));
    const focusAfterMove = document.activeElement?.id;
    document.getElementById('add-snippet').click();
    await wait(20);
    const editorOpen = document.getElementById('snippet-editor-dialog').open;
    document.getElementById('cancel-snippet-edit').click();
    await wait(60);
    return { commandStatus, moveDialog, moveStatus, moved, focusAfterMove, editorOpen, focusAfterEditor: document.activeElement?.id };
  });
  assert.equal(result.commandStatus, 'Command copied.');
  assert.deepEqual(result.moveDialog, { title: 'Move Snippet', target: 'bookmark:b1' });
  assert.equal(result.moveStatus, 'Snippet moved to Box (alice@box.example)');
  assert.deepEqual(result.moved, [['g1', { mode: 'bookmark', bookmarkId: 'b1' }, { name: 'Global one', move: true }]]);
  assert.equal(result.focusAfterMove, 'snippet-search');
  assert.equal(result.editorOpen, true);
  assert.equal(result.focusAfterEditor, 'snippet-search');
}));

test('a lineByLine multiline snippet shows a compact badge, remembers its checkbox and saves lineByLine', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    window.__snippets = [
      { id: 'ml', name: 'Multi', command: 'echo 1\necho 2', lineByLine: true },
      { id: 'plain', name: 'Plain', command: 'echo a\necho b' },
    ];
    const id = start({ label: 'Box', host: 'box.example', username: 'alice', id: 'b1' }, 'ssh', {});
    window.__emit({ id, event: 'ready' });
    await wait(30);
    document.getElementById('rail-snippets').click();
    for (let i = 0; i < 50 && document.querySelectorAll('#snippet-list .snippet-row').length < 2; i++) await wait(10);
    await wait(20);
    const rowFor = name => [...document.querySelectorAll('#snippet-list .snippet-row')].find(row => row.snippet.name === name);
    const badges = [...document.querySelectorAll('#snippet-list .snippet-row')].map(row => row.querySelector('.snippet-line-badge')?.textContent ?? null);
    const lineBadge = rowFor('Multi').querySelector('.snippet-line-badge');
    const scopeBadge = rowFor('Multi').querySelector('.snippet-scope-badge');
    const rect = lineBadge.getBoundingClientRect();
    const scopeRect = scopeBadge.getBoundingClientRect();
    const style = getComputedStyle(lineBadge);
    const range = document.createRange();
    range.selectNodeContents(lineBadge);
    const textRects = [...range.getClientRects()].map(item => ({ width: item.width, height: item.height }));
    const badge = {
      text: lineBadge.textContent, width: rect.width, height: rect.height,
      sameRowAsScope: Math.abs(rect.top - scopeRect.top) <= 2 && rect.left >= scopeRect.right - 1,
      whiteSpace: style.whiteSpace, textRects,
    };
    const form = document.getElementById('snippet-form');
    rowFor('Multi').querySelector('button[aria-label="Edit snippet"]').click();
    await wait(20);
    const editorOpen = document.getElementById('snippet-editor-dialog').open;
    const editChecked = form.elements.lineByLine.checked;
    form.elements.name.value = 'Multi renamed';
    form.requestSubmit();
    for (let i = 0; i < 50 && document.getElementById('snippet-editor-dialog').open; i++) await wait(10);
    await wait(20);
    const editCall = window.__calls.filter(call => call.name === 'save-snippet').at(-1);

    rowFor('Plain').querySelector('button[aria-label="Edit snippet"]').click();
    await wait(20);
    const plainChecked = form.elements.lineByLine.checked;
    document.getElementById('cancel-snippet-edit').click();
    await wait(20);

    document.getElementById('add-snippet').click();
    await wait(20);
    const addDefault = form.elements.lineByLine.checked;
    form.elements.name.value = 'Brand new';
    form.elements.command.value = 'echo x\necho y';
    form.elements.lineByLine.checked = true;
    form.requestSubmit();
    for (let i = 0; i < 50 && document.getElementById('snippet-editor-dialog').open; i++) await wait(10);
    await wait(20);
    const addCall = window.__calls.filter(call => call.name === 'save-snippet').at(-1);
    return { badges, badge, editorOpen, editChecked, editArgs: editCall?.args, plainChecked, addDefault, addArgs: addCall?.args };
  });
  assert.deepEqual(result.badges, ['Line by line', null]);
  assert.equal(result.badge.text, 'Line by line');
  assert.ok(result.badge.width < 110, `badge too wide: ${result.badge.width}`);
  assert.ok(result.badge.height >= 16 && result.badge.height <= 28, `badge height out of range: ${result.badge.height}`);
  assert.equal(result.badge.sameRowAsScope, true);
  assert.equal(result.badge.whiteSpace, 'nowrap');
  assert.equal(result.badge.textRects.length, 1);
  assert.equal(result.editorOpen, true);
  assert.equal(result.editChecked, true);
  assert.deepEqual(result.editArgs, ['Multi renamed', 'echo 1\necho 2', { mode: 'keep' }, 'ml', true]);
  assert.equal(result.plainChecked, false);
  assert.equal(result.addDefault, false);
  assert.equal(result.addArgs[0], 'Brand new');
  assert.equal(result.addArgs[1], 'echo x\necho y');
  assert.equal(result.addArgs[3], undefined);
  assert.equal(result.addArgs[4], true);
}));

test('Run on a lineByLine multiline snippet types each non-blank line with CR after a delay instead of pasting', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    window.__snippets = [
      { id: 'ml', name: 'Multi', command: 'echo 1\n\necho 2\r\n   \necho 3', lineByLine: true },
      { id: 'plain', name: 'Plain', command: 'echo a\necho b' },
    ];
    const id = start({ label: 'Box', host: 'box.example', username: 'alice', id: 'b1' }, 'ssh', {});
    window.__emit({ id, event: 'ready' });
    await wait(30);
    const session = sessions.get(id);
    window.__pasteCalled = 0;
    session.terminal.paste = () => { window.__pasteCalled++; };
    document.getElementById('rail-snippets').click();
    for (let i = 0; i < 50 && document.querySelectorAll('#snippet-list .snippet-row').length < 2; i++) await wait(10);
    await wait(20);
    const rowFor = name => [...document.querySelectorAll('#snippet-list .snippet-row')].find(row => row.snippet.name === name);
    const marker = window.__calls.length;
    const started = performance.now();
    const run = rowFor('Multi').querySelector('.paste-snippet');
    const action = [run.textContent, run.dataset.tooltip];
    snippetSearch.value = 'Multi';
    snippetSearch.dispatchEvent(new Event('input'));
    const search = [snippetSearch.type, snippetSearch.getAttribute('aria-controls'), snippetSearch.hasAttribute('aria-activedescendant'),
      byId('snippet-selection').textContent];
    run.click();
    await wait(50);
    const early = window.__calls.slice(marker).filter(call => call.name === 'input').map(call => call.args);
    for (let i = 0; i < 150 && window.__calls.slice(marker).filter(call => call.name === 'input').length < 3; i++) await wait(10);
    const elapsed = performance.now() - started;
    const inputs = window.__calls.slice(marker).filter(call => call.name === 'input').map(call => call.args);
    const pasteAfterLineByLine = window.__pasteCalled;
    const closed = !document.getElementById('snippets-dialog').open;

    document.getElementById('rail-snippets').click();
    for (let i = 0; i < 50 && document.querySelectorAll('#snippet-list .snippet-row').length < 2; i++) await wait(10);
    await wait(20);
    const marker2 = window.__calls.length;
    rowFor('Plain').querySelector('.paste-snippet').click();
    await wait(40);
    return {
      action, search, sessionId: id, early, inputs, elapsed, pasteAfterLineByLine, closed,
      plainPaste: window.__pasteCalled,
      plainInputs: window.__calls.slice(marker2).filter(call => call.name === 'input').map(call => call.args),
    };
  });
  assert.deepEqual(result.action, ['Run', 'Run · Box']);
  assert.deepEqual(result.search, ['search', 'snippet-list', false, 'Multi']);
  assert.ok(result.inputs.every(args => args[0] === result.sessionId), 'every line goes to the target session');
  assert.deepEqual(result.early.map(args => args[1]), ['echo 1\r'], 'only the first line goes out immediately');
  assert.deepEqual(result.inputs.map(args => args[1]), ['echo 1\r', 'echo 2\r', 'echo 3\r']);
  assert.ok(result.elapsed >= 250, `lines were sent too quickly: ${result.elapsed}ms`);
  assert.equal(result.pasteAfterLineByLine, 0, 'lineByLine bypasses terminal.paste (no bracketed paste)');
  assert.equal(result.closed, true);
  assert.equal(result.plainPaste, 1, 'a normal snippet still pastes as one block');
  assert.deepEqual(result.plainInputs, []);
}));

test('homeTab keeps its icon-button class and localizes Hosts; empty snippet copy names the Add button', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const classes = [...homeTab.classList];
    applyPreferences({ locale: 'ko' });
    await wait(20);
    const ko = { tooltip: homeTab.dataset.tooltip, aria: homeTab.getAttribute('aria-label') };
    applyPreferences({ locale: 'en' });
    await wait(20);
    const en = { tooltip: homeTab.dataset.tooltip, aria: homeTab.getAttribute('aria-label') };
    window.__snippets = [];
    showSnippets();
    for (let i = 0; i < 50 && document.getElementById('snippets-dialog').open !== true; i++) await wait(10);
    await wait(20);
    const empty = { hidden: document.getElementById('snippet-empty').hidden, text: document.getElementById('snippet-empty').textContent };
    return { classes, ko, en, empty };
  });
  assert.ok(result.classes.includes('icon-button'));
  assert.ok(result.classes.includes('home-tab'));
  assert.deepEqual(result.ko, { tooltip: '호스트', aria: '호스트' });
  assert.deepEqual(result.en, { tooltip: 'Hosts', aria: 'Hosts' });
  assert.deepEqual(result.empty, { hidden: false, text: 'No snippets yet. Click Add to create one.' });
  const rendererSource = fs.readFileSync(path.join(root, 'src/renderer/renderer.js'), 'utf8');
  assert.match(rendererSource, /\[homeTab, 'Hosts'\], \[tabScrollLeft, 'Scroll tabs left'\], \[tabScrollRight, 'Scroll tabs right'\]/);
  assert.match(rendererSource, /homeTab\.classList\.add\('home-tab'\);/);
}));

test('snippet hint shows the target label and non-empty line count for lineByLine snippets', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    window.__snippets = [
      { id: 'ml', name: 'Multi', command: 'echo 1\n\necho 2\r\n   \necho 3\necho 4', lineByLine: true },
      { id: 'plain', name: 'Plain', command: 'echo a\necho b' },
    ];
    const one = start({ label: 'Local Shell' }, 'local', {});
    const two = start({ label: 'Local Shell' }, 'local', {});
    await wait(20);
    window.__emit({ id: one, event: 'ready' });
    window.__emit({ id: two, event: 'ready' });
    await wait(20);
    activate(two);
    document.getElementById('rail-snippets').click();
    for (let i = 0; i < 50 && document.querySelectorAll('#snippet-list .snippet-row').length < 2; i++) await wait(10);
    await wait(20);
    const hintIdle = document.getElementById('snippet-hint').textContent;
    snippetSearch.value = 'Multi';
    snippetSearch.dispatchEvent(new Event('input', { bubbles: true }));
    const hintMulti = document.getElementById('snippet-hint').textContent;
    const summary = snippetRunSummary(snippetActive.snippet, sessions.get(two));
    snippetSearch.value = 'Plain';
    snippetSearch.dispatchEvent(new Event('input', { bubbles: true }));
    const hintPlain = document.getElementById('snippet-hint').textContent;
    return { hintIdle, hintMulti, summary, hintPlain, target: sessionDisplayLabel(sessions.get(two)) };
  });
  assert.equal(result.target, 'Local Shell #2');
  assert.equal(result.hintIdle, 'Paste into Local Shell #2');
  assert.equal(result.summary, 'Run · Local Shell #2 · 4 lines');
  assert.equal(result.hintMulti, result.summary);
  assert.equal(result.hintPlain, 'Paste into Local Shell #2');
}));

test('a lineByLine run shows an in-pane progress pill with Stop, cancels queued runs and clears on reconnect', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const inputsSince = marker => window.__calls.slice(marker).filter(call => call.name === 'input').map(call => call.args[1]);
    const waitForInput = async marker => {
      for (let i = 0; i < 100 && inputsSince(marker).length < 1; i++) await wait(5);
    };
    window.__snippets = [{ id: 'ml', name: 'Multi', command: 'echo 1\necho 2\necho 3\necho 4', lineByLine: true }];
    const id = start({ label: 'Box', host: 'box.example', username: 'alice', id: 'b1' }, 'ssh', {});
    window.__emit({ id, event: 'ready' });
    await wait(30);
    const session = sessions.get(id);
    document.getElementById('rail-snippets').click();
    for (let i = 0; i < 50 && document.querySelectorAll('#snippet-list .snippet-row').length < 1; i++) await wait(10);
    await wait(20);
    const marker = window.__calls.length;
    document.querySelector('#snippet-list .snippet-row .paste-snippet').click();
    await waitForInput(marker);
    const pill = session.pane.querySelector('.session-tools .snippet-run-pill');
    const during = {
      pill: Boolean(pill), progress: pill?.querySelector('.snippet-run-progress')?.textContent,
      stopText: pill?.querySelector('.snippet-run-stop')?.textContent,
      stopAria: pill?.querySelector('.snippet-run-stop')?.getAttribute('aria-label'),
      total: pill?.dataset.total, active: Boolean(session.activeSnippetRun),
    };
    pill.querySelector('.snippet-run-stop').click();
    const afterClick = { pill: Boolean(session.pane.querySelector('.snippet-run-pill')), active: Boolean(session.activeSnippetRun) };
    await wait(400);
    const afterWait = { pill: Boolean(session.pane.querySelector('.snippet-run-pill')), inputs: inputsSince(marker) };

    // A queued run behind the cancelled one is invalidated and does not start.
    const queuedMarker = window.__calls.length;
    sendSnippetLines(session, 'one\ntwo\nthree\nfour', 60);
    sendSnippetLines(session, 'queued\nagain', 60);
    await waitForInput(queuedMarker);
    session.activeSnippetRun?.cancel?.();
    await wait(300);
    const queued = { inputs: inputsSince(queuedMarker), pill: Boolean(session.pane.querySelector('.snippet-run-pill')) };

    // Reconnecting cancels the active run and removes its pill.
    const reconnectMarker = window.__calls.length;
    sendSnippetLines(session, 'alpha\nbeta\ngamma\ndelta', 60);
    await waitForInput(reconnectMarker);
    const hadPill = Boolean(session.pane.querySelector('.snippet-run-pill'));
    reconnect(session, { force: true });
    await wait(300);
    const reconnected = {
      hadPill, oldActive: Boolean(session.activeSnippetRun), oldInputs: inputsSince(reconnectMarker),
      pillInTab: Boolean(sessions.get(active)?.tabRecord.root.querySelector('.snippet-run-pill')),
      oldStillOpen: sessions.has(id),
    };
    return { during, afterClick, afterWait, queued, reconnected };
  });
  assert.equal(result.during.pill, true);
  assert.equal(result.during.progress, 'Sending 1/4…');
  assert.equal(result.during.stopText, 'Stop');
  assert.equal(result.during.stopAria, 'Stop');
  assert.equal(result.during.total, '4');
  assert.equal(result.during.active, true);
  assert.deepEqual(result.afterClick, { pill: false, active: false });
  assert.deepEqual(result.afterWait, { pill: false, inputs: ['echo 1\r'] });
  assert.deepEqual(result.queued, { inputs: ['one\r'], pill: false });
  assert.equal(result.reconnected.hadPill, true);
  assert.equal(result.reconnected.oldActive, false);
  assert.deepEqual(result.reconnected.oldInputs, ['alpha\r']);
  assert.equal(result.reconnected.pillInTab, false);
  assert.equal(result.reconnected.oldStillOpen, false);
}));

test('the snippet dialog reserves the status slot and gives the list its own responsive height', async () => {
  const html = fs.readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
  const styles = fs.readFileSync(path.join(root, 'src/renderer/style.css'), 'utf8');
  assert.match(html, /<div class="snippet-status-slot"><p id="snippet-status" class="snippet-status"/);
  assert.match(styles, /\.snippet-status-slot \{ min-height: 28px;/);
  assert.match(styles, /#snippet-list \{ max-height: min\(56vh, 460px\); overflow: auto; margin: var\(--space-3\) 0; \}/);
  assert.ok(!/#config-dialog #aliases, #snippet-list, #workspace-list/.test(styles), 'the snippet list is isolated from the 240px list cap');
  const rendererSource = fs.readFileSync(path.join(root, 'src/renderer/renderer.js'), 'utf8');
  assert.match(rendererSource, /function snippetRunSummary\(snippet, targetSession\) \{[\s\S]*?splitSendLines\(snippet\.command\)\.length/);
});

test('snippet runs serialize per session and stop on thrown or rejected input', async () => {
  const source = fs.readFileSync(path.join(root, 'src/renderer/renderer.js'), 'utf8');
  const writes = [], errors = [];
  const session = { id: 's', ready: true, terminal: { focus() {} } };
  const send = new Function('sessions', 'api', 'status',
    source.slice(source.indexOf('function splitSendLines('), source.indexOf('function runSnippet('))
    + '\nreturn sendSnippetLines;')(new Map([['s', session]]), { input(id, data) {
      writes.push(data.trim());
      if (data.startsWith('throw')) throw Error('throw');
      if (data.startsWith('reject')) return Promise.reject(Error('reject'));
    } }, (_, message) => errors.push(message));
  await Promise.all(['a\nb', 'c\nd', 'throw\nx', 'reject\ny'].map(text => send(session, text, 1)));
  assert.deepEqual(writes, ['a', 'b', 'c', 'd', 'throw', 'reject']);
  assert.deepEqual(errors, ['throw', 'reject']);
});

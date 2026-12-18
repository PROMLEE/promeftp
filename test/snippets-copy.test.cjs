// Snippet duplication, copying and scoped listing. The pure helpers come from main.cjs source text (main.cjs needs
// Electron to load), and the UI checks use headless Chromium (Playwright) against a stubbed window.promeftp bridge.
// When Playwright or its browser is not installed, the UI tests are skipped with that reason.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const stateRules = require('../state-rules.cjs');

const root = path.join(__dirname, '..');
const mainSource = fs.readFileSync(path.join(root, 'main.cjs'), 'utf8');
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
  const snippets = [
    { id: 'g1', name: 'Global one', command: 'echo global' },
    { id: 's1', name: 'Scoped one', command: 'echo scoped', scope },
  ];
  const defaults = { profiles: [{ id: 'b1', label: 'Box', host: 'box.example', username: 'alice', port: null, group: '', configPath: '' }],
    'bookmark-folders': [], 'connection-history': [], workspaces: [], 'workspace-folders': [], 'transfer-list': [],
    'config-aliases': [], 'config-files': [], 'terminal-triggers': [], 'keyboard-shortcuts': {}, appearance: {},
    'preferences-data': {}, 'application-info': {}, 'local-shortcuts': [], 'global-auth-rules': [], 'sftp-favorites': [],
    'agent-info': {}, 'update-status': {} };
  window.__calls = [];
  window.__menuLabels = [];
  window.__menuPick = null;
  let onSession = () => {};
  window.__emit = payload => onSession(payload);
  window.promeftp = new Proxy({}, { get(_, name) {
    if (name === 'onSession') return callback => { onSession = callback; };
    if (name.startsWith('on')) return () => {};
    return (...args) => {
      window.__calls.push({ name, args });
      if (name === 'snippets') {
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
    await page.goto('file://' + path.join(root, 'index.html'));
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

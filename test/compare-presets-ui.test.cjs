// Saved folder-compare presets, exclude globs and explicit Queue selected review flow in the compare dialog.
// Runs in headless Chromium (Playwright) against a stubbed window.promeftp bridge; skipped when Playwright is absent.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
const styles = fs.readFileSync(path.join(root, 'src/renderer/style.css'), 'utf8');
let chromium;
try { ({ chromium } = require('playwright')); } catch {}

test('index.html and style.css provide the preset picker, path fields, excludes panel and re-scan button', () => {
  assert.match(html, /<select id="compare-preset-select">/);
  assert.match(html, /<button id="compare-save-preset"[^>]*>Save preset…<\/button>/);
  assert.match(html, /<button id="compare-delete-preset"[^>]*disabled[^>]*>Delete preset<\/button>/);
  assert.match(html, /<details class="compare-excludes-panel">/);
  assert.match(html, /<textarea id="compare-excludes" rows="2" placeholder="node_modules&#10;\*\.log&#10;\.DS_Store"/);
  assert.match(html, /<button id="compare-rescan"[^>]*>Re-scan<\/button>/);
  assert.match(styles, /\.compare-dialog\.scanning :is\([^)]*\.compare-preset-bar[^)]*\.compare-excludes-panel/);
});

function stubBridge() {
  const bookmark = { id: 'b1', label: 'Box', host: 'box.example', username: 'alice', port: null, group: '', configPath: '' };
  const defaults = {
    'bookmark-folders': [], 'connection-history': [], workspaces: [], 'workspace-folders': [], 'transfer-list': [],
    'config-aliases': [], 'config-files': [], 'terminal-triggers': [], 'keyboard-shortcuts': {}, appearance: {},
    'preferences-data': {}, 'application-info': {}, 'local-shortcuts': [], 'global-auth-rules': [], 'sftp-favorites': [],
    'agent-info': {}, 'update-status': {}, 'transfer-conflict-policy': 'ask',
  };
  window.__calls = [];
  window.__presets = [
    { id: 'p1', bookmarkId: 'b1', name: 'Remote site', localPath: '/Users/example/other', remotePath: '/srv/other', excludes: ['*.log', 'tmp'] },
    { id: 'p2', bookmarkId: 'b2', name: 'Other bookmark', localPath: '/tmp/x', remotePath: '/srv/x', excludes: [] },
  ];
  window.__plans = [];
  let nextPlan = 0;
  let onSession = () => {};
  window.__emit = payload => onSession(payload);
  window.promeftp = new Proxy({}, { get(_, name) {
    if (name === 'onSession') return callback => { onSession = callback; };
    if (name === 'onCommand') return () => {};
    if (name.startsWith('on')) return () => {};
    return (...args) => {
      window.__calls.push({ name, args });
      if (name === 'profiles') return Promise.resolve([bookmark]);
      if (name === 'bookmark-order') return Promise.resolve({ folders: [], bookmarks: [] });
      if (name === 'context-menu') return Promise.resolve(window.__direction || 'upload');
      if (name === 'compare-presets') {
        const filter = args[0];
        const list = window.__presets.filter(preset => !filter?.bookmarkId || preset.bookmarkId === filter.bookmarkId);
        return Promise.resolve(structuredClone(list));
      }
      if (name === 'mutate-compare-preset') {
        const payload = args[0];
        if (payload.action === 'save') {
          const preset = { ...payload.preset };
          if (!preset.id) preset.id = 'new-' + (window.__presets.length + 1);
          const index = window.__presets.findIndex(item => item.id === preset.id);
          if (index < 0) window.__presets.push(preset);
          else window.__presets[index] = preset;
        } else if (payload.action === 'remove') {
          window.__presets = window.__presets.filter(preset => preset.id !== payload.id);
        }
        return Promise.resolve(structuredClone(window.__presets));
      }
      if (name === 'compare-start') {
        if (window.__fail) return Promise.reject(Error('Scan failed'));
        const [source, destination, requestId, options] = args;
        const excludes = options?.excludes || [];
        const excluded = pathName => excludes.some(pattern => pattern === '*.log' ? pathName.endsWith('.log') : pathName === pattern || pathName.startsWith(pattern + '/'));
        const entries = [
          { relativePath: 'keep.txt', source: { type: 'file', size: 4, modifiedAt: 1 }, destination: null, reason: 'source-only', operation: 'copy', selected: true },
          { relativePath: 'debug.log', source: { type: 'file', size: 5, modifiedAt: 1 }, destination: null, reason: 'source-only', operation: 'copy', selected: true },
          { relativePath: 'empty', source: { type: 'directory', size: 0, modifiedAt: 1, emptyDirectory: true }, destination: null, reason: 'source-only', operation: 'copy', selected: true },
        ].filter(entry => !excluded(entry.relativePath));
        nextPlan++;
        const plan = { id: 'plan-' + nextPlan, source: source.kind === 'local' ? 'Local ' + source.path : 'Remote ' + source.path, destination: destination.kind === 'remote' ? 'Box ' + destination.path : 'Local ' + destination.path, entries, excludes };
        window.__plans.push({ requestId, source, destination, options, plan });
        return Promise.resolve(plan);
      }
      if (name === 'compare-cancel') return Promise.resolve(true);
      if (name === 'compare-apply') return Promise.resolve([]);
      if (name === 'local-directory') return Promise.resolve('/Users/example/site');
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
    await page.waitForFunction(() => typeof start === 'function' && typeof showFolderCompare === 'function');
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

test('compare dialog saves, selects and deletes presets, rescans with excludes and keeps Queue selected explicit', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const until = async (condition, label) => {
      for (let i = 0; i < 200; i++) { if (condition()) return; await wait(10); }
      throw new Error('Timed out waiting for ' + label);
    };
    const id = start({ label: 'Box', host: 'box.example', username: 'alice', id: 'b1' }, 'sftp', {});
    window.__emit({ id, event: 'ready' });
    await wait(30);
    const session = sessions.get(id);
    session.remoteDirectory = '/srv/app';
    await showFolderCompare(session, { directory: '/Users/example/site' }, true);
    const dialog = document.getElementById('compare-dialog');
    const select = document.getElementById('compare-preset-select');
    const excludes = document.getElementById('compare-excludes');
    const localField = document.getElementById('compare-local-path');
    const remoteField = document.getElementById('compare-remote-path');
    const save = document.getElementById('compare-save-preset');
    const remove = document.getElementById('compare-delete-preset');
    const rescan = document.getElementById('compare-rescan');
    const count = name => window.__calls.filter(call => call.name === name).length;
    const before = {
      open: dialog.open,
      options: [...select.options].map(option => [option.value, option.textContent]),
      selected: select.value,
      local: localField.value,
      remote: remoteField.value,
      excludes: excludes.value,
      saveDisabled: save.disabled,
      deleteDisabled: remove.disabled,
      rows: [...document.querySelectorAll('#compare-rows .compare-row')].length,
      startOptions: window.__plans[0].options,
      applyCalls: count('compare-apply'),
    };
    // Typing excludes and re-scanning sends the patterns and updates the preview without queueing anything.
    excludes.value = 'node_modules\n*.log';
    rescan.click();
    await until(() => window.__plans.length === 2 && !dialog.classList.contains('scanning'), 're-scan');
    const afterRescan = {
      rows: [...document.querySelectorAll('#compare-rows .compare-row')].length,
      paths: [...document.querySelectorAll('#compare-rows .compare-entry-name span')].map(node => node.textContent),
      options: window.__plans[1].options,
      endpoints: { source: window.__plans[1].source, destination: window.__plans[1].destination },
      applyCalls: count('compare-apply'),
    };
    // Saving the preset uses askName prefilled with the local folder basename and saves the current paths and excludes.
    save.click();
    await until(() => document.getElementById('name-dialog').open, 'name dialog');
    const namePrompt = { title: document.getElementById('name-label').textContent, value: document.getElementById('entry-name').value };
    document.getElementById('entry-name').value = 'Deploy site';
    document.querySelector('#name-dialog form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await until(() => count('mutate-compare-preset') === 1, 'save preset');
    const afterSave = {
      options: [...select.options].map(option => [option.value, option.textContent]),
      selected: select.value,
      deleteDisabled: remove.disabled,
      saveCall: window.__calls.find(call => call.name === 'mutate-compare-preset').args[0],
    };
    // Selecting a saved preset fills localPath, remotePath and excludes and runs a fresh scan, still without queueing.
    select.value = 'p1';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await until(() => window.__plans.length === 3 && !dialog.classList.contains('scanning'), 'preset scan');
    const afterSelect = {
      local: localField.value,
      remote: remoteField.value,
      excludes: excludes.value,
      options: window.__plans[2].options,
      endpoints: { source: window.__plans[2].source, destination: window.__plans[2].destination },
      applyCalls: count('compare-apply'),
    };
    // Queue selected is still the only action that applies a plan, using the fresh scan from Re-scan.
    select.value = '';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    excludes.value = 'node_modules\n*.log';
    rescan.click();
    await until(() => window.__plans.length === 4 && !dialog.classList.contains('scanning'), 'second re-scan');
    document.getElementById('compare-apply').click();
    await until(() => count('compare-apply') === 1, 'apply');
    await wait(30);
    const afterApply = {
      applyArgs: window.__calls.find(call => call.name === 'compare-apply').args.slice(0, 3),
      planId: window.__plans[3].plan.id,
      dialogOpen: dialog.open,
    };
    // Reopen and delete the saved preset; the select returns to Custom and Delete is disabled.
    await showFolderCompare(session, { directory: '/Users/example/site' }, true);
    await until(() => dialog.open && !dialog.classList.contains('scanning') && select.options.length === 3, 'reopen');
    select.value = 'p1';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await until(() => window.__plans.length === 6 && !dialog.classList.contains('scanning'), 'reopen preset scan');
    remove.click();
    await until(() => select.value === '' && select.options.length === 2, 'delete preset');
    const afterDelete = {
      options: [...select.options].map(option => [option.value, option.textContent]),
      selected: select.value,
      deleteDisabled: remove.disabled,
      removeCall: window.__calls.filter(call => call.name === 'mutate-compare-preset').at(-1).args[0],
      presets: window.__presets.map(preset => preset.id),
    };
    document.getElementById('compare-dialog').close();
    return { before, afterRescan, namePrompt, afterSave, afterSelect, afterApply, afterDelete };
  });
  assert.equal(result.before.open, true);
  assert.deepEqual(result.before.options, [['', 'Custom'], ['p1', 'Remote site']]);
  assert.equal(result.before.selected, '');
  assert.equal(result.before.local, '/Users/example/site');
  assert.equal(result.before.remote, '/srv/app');
  assert.equal(result.before.excludes, '');
  assert.equal(result.before.saveDisabled, false);
  assert.equal(result.before.deleteDisabled, true);
  assert.equal(result.before.rows, 3);
  assert.deepEqual(result.before.startOptions, { excludes: [] });
  assert.equal(result.before.applyCalls, 0);
  assert.equal(result.afterRescan.rows, 2);
  assert.deepEqual(result.afterRescan.paths, ['keep.txt', 'empty']);
  assert.deepEqual(result.afterRescan.options, { excludes: ['node_modules', '*.log'] });
  assert.deepEqual(result.afterRescan.endpoints, {
    source: { kind: 'local', path: '/Users/example/site' },
    destination: { kind: 'remote', sessionId: result.afterRescan.endpoints.destination.sessionId, path: '/srv/app' },
  });
  assert.equal(result.afterRescan.applyCalls, 0);
  assert.deepEqual(result.namePrompt, { title: 'Save compare preset', value: 'site' });
  assert.deepEqual(result.afterSave.options, [['', 'Custom'], ['p1', 'Remote site'], ['new-3', 'Deploy site']]);
  assert.equal(result.afterSave.selected, 'new-3');
  assert.equal(result.afterSave.deleteDisabled, false);
  assert.deepEqual(result.afterSave.saveCall, {
    action: 'save',
    preset: { bookmarkId: 'b1', name: 'Deploy site', localPath: '/Users/example/site', remotePath: '/srv/app', excludes: ['node_modules', '*.log'] },
  });
  assert.equal(result.afterSelect.local, '/Users/example/other');
  assert.equal(result.afterSelect.remote, '/srv/other');
  assert.equal(result.afterSelect.excludes, '*.log\ntmp');
  assert.deepEqual(result.afterSelect.options, { presetId: 'p1', excludes: ['*.log', 'tmp'] });
  assert.deepEqual(result.afterSelect.endpoints, {
    source: { kind: 'local', path: '/Users/example/other' },
    destination: { kind: 'remote', sessionId: result.afterSelect.endpoints.destination.sessionId, path: '/srv/other' },
  });
  assert.equal(result.afterSelect.applyCalls, 0);
  assert.deepEqual(result.afterApply.applyArgs, ['plan-4', ['keep.txt', 'empty'], 'ask']);
  assert.deepEqual(result.afterApply, { applyArgs: ['plan-4', ['keep.txt', 'empty'], 'ask'], planId: 'plan-4', dialogOpen: false });
  assert.deepEqual(result.afterDelete.options, [['', 'Custom'], ['new-3', 'Deploy site']]);
  assert.equal(result.afterDelete.selected, '');
  assert.equal(result.afterDelete.deleteDisabled, true);
  assert.deepEqual(result.afterDelete.removeCall, { action: 'remove', id: 'p1' });
  assert.deepEqual(result.afterDelete.presets, ['p2', 'new-3']);
}));

test('edits, custom selection and failed rescans discard the previous compare plan', t => withPage(t, async page => {
  await page.evaluate(async () => {
    const id = start({ id: 'b1', host: 'box.example' }, 'sftp', {});
    const session = sessions.get(id);
    session.remoteDirectory = '/srv';
    await showFolderCompare(session, { directory: '/tmp' }, true);
  });
  const apply = page.locator('#compare-apply');
  for (const field of ['local-path', 'remote-path', 'excludes', 'preset-select']) {
    await page.waitForSelector('#compare-apply:enabled');
    await page.locator('#compare-' + field).evaluate(el => {
      if (el.tagName !== 'SELECT') el.value += 'x';
      el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input'));
    });
    assert.ok(await apply.isDisabled());
    await apply.evaluate(el => el.click());
    await page.locator('#compare-rescan').click();
  }
  await page.waitForSelector('#compare-apply:enabled');
  await page.evaluate(() => { window.__fail = true; });
  await page.locator('#compare-rescan').click();
  await page.waitForSelector('#compare-error:not([hidden])');
  assert.ok(await apply.isDisabled());
  await apply.evaluate(el => el.click());
  assert.equal(await page.evaluate(() => window.__calls.some(c => c.name === 'compare-apply')), false);
}));

test('peer compare ignores local presets and retains both remote endpoints', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    const id = start({ id: 'b1', host: 'box.example' }, 'sftp', {});
    const peer = start({ id: 'b2', host: 'other.example' }, 'sftp', {});
    sessions.get(id).remoteDirectory = '/srv';
    sessions.get(peer).remoteDirectory = '/other';
    window.__direction = 'remote:' + peer;
    await showFolderCompare(sessions.get(id), { directory: '/tmp' }, true);
    const select = document.getElementById('compare-preset-select');
    select.add(new Option('local', 'p1'));
    select.value = 'p1';
    select.dispatchEvent(new Event('change'));
    document.getElementById('compare-rescan').click();
    return [select.disabled, document.getElementById('compare-save-preset').disabled,
      window.__plans.map(p => [p.source.kind, p.destination.sessionId === peer])];
  });
  assert.deepEqual(result, [true, true, [['remote', true], ['remote', true]]]);
}));

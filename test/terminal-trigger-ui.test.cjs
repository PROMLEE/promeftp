// Terminal trigger editor/list UI: the "Run once per session" checkbox, the Once badge, and keeping a scoped trigger's
// scope when editing. Runs in headless Chromium (Playwright) against a stubbed window.promeftp bridge.
// When Playwright or its browser is not installed, these tests are skipped with that reason.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.join(__dirname, '..');
let chromium;
try { ({ chromium } = require('playwright')); } catch {}

function stubBridge() {
  const defaults = {
    'bookmark-folders': [], 'connection-history': [], workspaces: [], 'workspace-folders': [], 'transfer-list': [],
    'config-aliases': [], 'config-files': [], 'terminal-triggers': [], 'keyboard-shortcuts': {}, appearance: {},
    'preferences-data': {}, 'application-info': {}, 'local-shortcuts': [], 'global-auth-rules': [], 'sftp-favorites': [],
    'agent-info': {}, 'update-status': {} };
  const bookmark = { id: 'b1', label: 'Box', host: 'box.example', username: 'alice', port: null, group: '', configPath: '' };
  const scope = JSON.stringify(['ssh', 'box.example', '', 'alice', null, '']);
  window.__calls = [];
  window.__rules = [];
  let onSession = () => {};
  window.__emit = payload => onSession(payload);
  window.promeftp = new Proxy({}, { get(_, name) {
    if (name === 'onSession') return callback => { onSession = callback; };
    if (name.startsWith('on')) return () => {};
    return (...args) => {
      window.__calls.push({ name, args });
      if (name === 'profiles') return Promise.resolve([bookmark]);
      if (name === 'bookmark-order') return Promise.resolve({ folders: [], bookmarks: [] });
      if (name === 'terminal-triggers') {
        const context = args[0];
        const rules = window.__rules;
        if (context?.mode === 'ssh') {
          const input = context.input || {};
          const computed = JSON.stringify(['ssh', String(input.host || '').toLowerCase(), input.hostname || '', input.username || '', input.port ?? null, input.configPath || '']);
          return Promise.resolve(rules.filter(rule => !rule.scope || rule.scope === computed));
        }
        return Promise.resolve(rules.filter(rule => !rule.scope));
      }
      if (name === 'save-terminal-trigger') {
        const [triggerName, pattern, action, response, context, id, once] = args;
        const existing = window.__rules.find(rule => rule.id === id);
        if (existing) {
          Object.assign(existing, { name: triggerName, pattern, action, response });
          if (once) existing.once = true;
          else delete existing.once;
        } else {
          window.__rules.push({ id: 'new-' + (window.__rules.length + 1), name: triggerName, pattern, action, response,
            ...(once ? { once: true } : {}), ...(context?.mode === 'ssh' ? { scope } : {}) });
        }
        return Promise.resolve(null);
      }
      if (name === 'set-terminal-trigger-enabled' || name === 'remove-terminal-trigger') return Promise.resolve(null);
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
    await page.waitForFunction(() => typeof start === 'function' && typeof showTriggers === 'function');
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

async function openTriggers(page, rules) {
  await page.evaluate(async rules => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    window.__rules = rules;
    const id = start({ label: 'Box', host: 'box.example', username: 'alice', id: 'b1' }, 'ssh', {});
    window.__emit({ id, event: 'ready' });
    await wait(30);
    await showTriggers(sessions.get(id));
    await wait(20);
  }, rules);
}

test('the trigger editor once checkbox persists and the trigger list shows the Once badge', t => withPage(t, async page => {
  const scope = JSON.stringify(['ssh', 'box.example', '', 'alice', null, '']);
  await openTriggers(page, [
    { id: 'r1', name: 'Auto TMOUT', pattern: 'Last login:', action: 'send', response: 'TMOUT=0', once: true, scope },
    { id: 'r2', name: 'Notice', pattern: 'done', action: 'notify', response: '' },
  ]);
  const result = await page.evaluate(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const rows = [...document.querySelectorAll('#terminal-trigger-rules .snippet-row')];
    const badges = rows.map(row => row.querySelector('.trigger-once-badge')?.textContent ?? null);
    const hasCheckbox = Boolean(document.querySelector('#terminal-trigger-form input[type="checkbox"][name="once"]'));
    const checkboxLabel = document.querySelector('#terminal-trigger-form .checkbox-row')?.textContent.replace(/\s+/g, ' ').trim();
    rows[0].querySelector('button[aria-label="Edit trigger"]').click();
    await wait(20);
    const editChecked = document.getElementById('terminal-trigger-form').elements.once.checked;
    document.getElementById('cancel-trigger-editor').click();
    await wait(10);
    rows[1].querySelector('button[aria-label="Edit trigger"]').click();
    await wait(20);
    const beforeChecked = document.getElementById('terminal-trigger-form').elements.once.checked;
    document.getElementById('terminal-trigger-form').elements.once.checked = true;
    document.getElementById('terminal-trigger-form').requestSubmit();
    for (let i = 0; i < 50 && document.getElementById('terminal-trigger-editor').open; i++) await wait(10);
    await wait(20);
    const saveCall = window.__calls.filter(call => call.name === 'save-terminal-trigger').at(-1);
    const afterBadges = [...document.querySelectorAll('#terminal-trigger-rules .snippet-row')]
      .map(row => row.querySelector('.trigger-once-badge')?.textContent ?? null);
    return { badges, hasCheckbox, checkboxLabel, editChecked, beforeChecked, saveArgs: saveCall?.args,
      afterBadges, editorOpen: document.getElementById('terminal-trigger-editor').open };
  });
  assert.deepEqual(result.badges, ['Once', null]);
  assert.equal(result.hasCheckbox, true);
  assert.equal(result.checkboxLabel, 'Run once per session');
  assert.equal(result.editChecked, true);
  assert.equal(result.beforeChecked, false);
  assert.equal(result.saveArgs[0], 'Notice');
  assert.deepEqual(result.saveArgs[4], { mode: 'keep' });
  assert.equal(result.saveArgs[5], 'r2');
  assert.equal(result.saveArgs[6], true);
  assert.equal(result.editorOpen, false);
  assert.deepEqual(result.afterBadges, ['Once', 'Once']);
}));

test('editing a scoped trigger keeps its original scope even without an open session', t => withPage(t, async page => {
  const scope = JSON.stringify(['ssh', 'box.example', '', 'alice', null, '']);
  await openTriggers(page, [
    { id: 'r1', name: 'Auto TMOUT', pattern: 'Last login:', action: 'send', response: 'TMOUT=0', once: true, scope },
  ]);
  const result = await page.evaluate(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    document.querySelector('#terminal-trigger-rules button[aria-label="Edit trigger"]').click();
    await wait(20);
    document.getElementById('terminal-trigger-dialog').close();
    await wait(20);
    const form = document.getElementById('terminal-trigger-form');
    const scopeValue = form.elements.scope.value;
    form.elements.name.value = 'Renamed';
    form.requestSubmit();
    for (let i = 0; i < 50 && document.getElementById('terminal-trigger-editor').open; i++) await wait(10);
    await wait(20);
    const saveCall = window.__calls.filter(call => call.name === 'save-terminal-trigger').at(-1);
    return { scopeValue, saveArgs: saveCall?.args, hasSession: typeof triggerSession !== 'undefined' && Boolean(triggerSession) };
  });
  assert.equal(result.scopeValue, 'session');
  assert.equal(result.hasSession, false);
  assert.deepEqual(result.saveArgs[4], { mode: 'keep' });
  assert.equal(result.saveArgs[5], 'r1');
  assert.equal(result.saveArgs[6], true);
}));

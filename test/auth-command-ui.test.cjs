// Use Command… in the authentication prompt, and the Authenticator Commands list in Preferences. Runs in headless Chromium
// (Playwright) against a stubbed window.promeftp bridge, like workspace-group-link.test.cjs. Without Playwright these skip.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.join(__dirname, '..');
let chromium;
try { ({ chromium } = require('playwright')); } catch {}

// Records every bridge call. Replies are set per test in window.__replies; unknown calls resolve to null.
function stubBridge() {
  const defaults = { profiles: [], 'bookmark-folders': [], 'connection-history': [], snippets: [], workspaces: [], 'workspace-folders': [],
    'transfer-list': [], 'config-aliases': [], 'config-files': [], 'terminal-triggers': [], 'keyboard-shortcuts': {}, appearance: {},
    'preferences-data': {}, 'application-info': {}, 'global-auth-rules': [], 'saved-auth-replies': [], 'auth-command-list': [],
    'saved-auto-setting': true, 'keychain-preferences': { openssh: false, pam: true }, 'sftp-favorites': [], 'agent-info': {}, 'update-status': {} };
  window.__replies = {};
  window.__calls = [];
  let onSession = () => {};
  window.__emit = payload => onSession(payload);
  window.promeftp = new Proxy({}, { get(_, name) {
    if (name === 'onSession') return callback => { onSession = callback; };
    if (name.startsWith('on')) return () => {};
    return (...args) => {
      window.__calls.push({ name, args });
      if (name in window.__replies) {
        const reply = window.__replies[name];
        return Promise.resolve(typeof reply === 'function' ? reply(...args) : reply);
      }
      return Promise.resolve(name in defaults ? defaults[name] : null);
    };
  } });
}

async function withBrowser(t, page_name, run) {
  if (!chromium) return t.skip('Playwright is not installed');
  let browser;
  try { browser = await chromium.launch(); } catch (error) { return t.skip('Chromium is not available: ' + error.message.split('\n')[0]); }
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(stubBridge);
    await page.goto('file://' + path.join(root, page_name));
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

const withIndex = (t, run) => withBrowser(t, 'index.html', async page => {
  await page.waitForFunction(() => typeof start === 'function');
  await run(page);
});

// Opens a bookmark-style SSH tab and shows a rememberable one-time code question in it.
const SHOW_PROMPT = `(() => {
  const id = start({ label: 'Office' }, 'ssh', {});
  __emit({ id, event: 'prompt', value: { id: 'p1', prompt: 'Verification code: ', hint: '', canRemember: true, rememberChecked: false } });
  return id;
})()`;

test('an app prompt that can be remembered offers Use Command…', t => withIndex(t, async page => {
  const labels = await page.evaluate(() => {
    const id = start({ label: 'Office' }, 'ssh', {});
    __emit({ id, event: 'prompt', value: { id: 'p1', prompt: 'Verification code: ', hint: '', canRemember: true, rememberChecked: false } });
    return [...document.querySelectorAll('button')].map(button => button.textContent);
  });
  assert.ok(labels.includes('Use Command…'), `buttons: ${labels.join(', ')}`);
}));

test('a prompt that cannot be remembered, and an agent tab, do not offer Use Command…', t => withIndex(t, async page => {
  const result = await page.evaluate(() => {
    const plain = start({ label: 'Plain' }, 'ssh', {});
    __emit({ id: plain, event: 'prompt', value: { id: 'p1', prompt: 'Verification code: ', hint: '', canRemember: false, rememberChecked: false } });
    const agentTab = start({ label: 'Agent' }, 'ssh', {});
    sessions.get(agentTab).agent = true;
    __emit({ id: agentTab, event: 'prompt', value: { id: 'p2', prompt: 'Verification code: ', hint: '', canRemember: true, rememberChecked: false } });
    return {
      plain: [...sessions.get(plain).auth.querySelectorAll('button')].some(button => button.textContent === 'Use Command…'),
      agent: [...sessions.get(agentTab).auth.querySelectorAll('button')].some(button => button.textContent === 'Use Command…'),
    };
  });
  assert.deepEqual(result, { plain: false, agent: false });
}));

test('the dialog tests the command, shows the code preview, and saves once with the typed command', t => withIndex(t, async page => {
  await page.evaluate(() => {
    __replies['test-auth-command'] = () => ({ code: '123456' });
    __replies['save-auth-command'] = () => null;
  });
  const result = await page.evaluate(async showPrompt => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const id = eval(showPrompt);
    const session = sessions.get(id);
    [...session.auth.querySelectorAll('button')].find(button => button.textContent === 'Use Command…').click();
    const dialog = document.getElementById('command-dialog');
    const opened = dialog.open;
    const prefilled = document.getElementById('command-input').value;
    document.getElementById('test-command').click();
    await wait(20);
    const preview = document.getElementById('command-code-preview').textContent;
    const form = session.auth.querySelector('form');
    document.getElementById('save-command').click();
    await wait(20);
    return {
      opened, prefilled, preview, dialogOpen: dialog.open, formStillThere: Boolean(form.isConnected),
      tested: __calls.filter(call => call.name === 'test-auth-command').map(call => call.args),
      saved: __calls.filter(call => call.name === 'save-auth-command').map(call => call.args),
      waiting: session.prompts.has('p1'),
    };
  }, SHOW_PROMPT);
  assert.equal(result.opened, true);
  assert.equal(result.prefilled, 'otp code pam');
  assert.equal(result.preview, 'Code: 123 456');
  assert.deepEqual(result.tested, [['otp code pam']]);
  assert.deepEqual(result.saved, [[result.saved[0][0], 'p1', 'otp code pam']]);
  assert.equal(result.saved.length, 1);
  assert.equal(result.dialogOpen, false);
  assert.equal(result.formStillThere, false);
  assert.equal(result.waiting, false);
}));

test('a failed test shows the error in the dialog and leaves the question open', t => withIndex(t, async page => {
  await page.evaluate(() => {
    __replies['test-auth-command'] = () => { throw Error('Authenticator command failed.'); };
  });
  const result = await page.evaluate(async showPrompt => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const id = eval(showPrompt);
    [...sessions.get(id).auth.querySelectorAll('button')].find(button => button.textContent === 'Use Command…').click();
    document.getElementById('test-command').click();
    await wait(20);
    return { message: document.getElementById('command-message').textContent, open: document.getElementById('command-dialog').open };
  }, SHOW_PROMPT);
  assert.equal(result.message, 'Authenticator command failed.');
  assert.equal(result.open, true);
}));

test('Preferences lists host, question and command, and edits or removes a command without showing more', t => withBrowser(t, 'preferences.html', async page => {
  await page.waitForFunction(() => typeof refreshPamPreferences === 'function');
  const result = await page.evaluate(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    __replies['auth-command-list'] = [{ id: 'c1', host: 'Office · admin@example.com', prompt: 'Verification code: ', command: 'otp code pam' }];
    __replies['update-auth-command'] = () => null;
    __replies['remove-auth-command'] = () => null;
    await refreshPamPreferences();
    await wait(20);
    const list = document.getElementById('auth-command-list');
    const before = list.textContent;
    const rows = list.querySelectorAll('.auth-row').length;
    [...list.querySelectorAll('button')].find(button => button.textContent === 'Edit').click();
    const input = list.querySelector('input');
    input.value = 'otp code pam --account work';
    [...list.querySelectorAll('button')].find(button => button.textContent === 'Save').click();
    await wait(20);
    const updated = __calls.filter(call => call.name === 'update-auth-command').map(call => call.args);
    __replies['auth-command-list'] = [];
    [...document.getElementById('auth-command-list').querySelectorAll('button')].find(button => button.textContent === 'Remove')
      ?.click();
    await wait(20);
    return {
      before, rows, updated,
      removed: __calls.filter(call => call.name === 'remove-auth-command').map(call => call.args),
      empty: document.getElementById('auth-command-list').textContent.includes('No commands yet'),
    };
  });
  assert.match(result.before, /Office · admin@example\.com/);
  assert.match(result.before, /Verification code: /);
  assert.match(result.before, /otp code pam/);
  assert.equal(result.rows, 1);
  assert.deepEqual(result.updated, [['c1', 'otp code pam --account work']]);
  assert.deepEqual(result.removed, [['c1']]);
  assert.equal(result.empty, true);
}));

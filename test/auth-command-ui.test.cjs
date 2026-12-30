// OTP commands in the UI: the "Use OTP…" dialog in an authentication prompt, the OTP Commands list and editor in
// Preferences, the bookmark Options select, and the layout of the auth dialogs. Runs in headless Chromium (Playwright)
// against a stubbed window.promeftp bridge, like workspace-group-link.test.cjs. Without Playwright these skip.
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
    'preferences-data': {}, 'application-info': { fonts: [] }, 'global-auth-rules': [], 'saved-auth-replies': [],
    'otp-list': { entries: [], globalOtpId: '' },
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

async function withBrowser(t, pageName, run) {
  if (!chromium) return t.skip('Playwright is not installed');
  let browser;
  try { browser = await chromium.launch(); } catch (error) { return t.skip('Chromium is not available: ' + error.message.split('\n')[0]); }
  try {
    const page = await browser.newPage({ viewport: { width: 650, height: 560 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(stubBridge);
    await page.goto('file://' + path.join(root, pageName));
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

const withIndex = (t, run) => withBrowser(t, 'src/renderer/index.html', async page => {
  await page.waitForFunction(() => typeof start === 'function');
  await run(page);
});
const withPreferences = (t, run) => withBrowser(t, 'src/renderer/preferences.html', async page => {
  await page.waitForFunction(() => typeof refreshPamPreferences === 'function');
  await run(page);
});

const OTP_ENTRIES = [
  { id: 'o1', name: 'Office', command: 'otp code pam', prompt: 'Verification code: ', match: 'exact' },
  { id: 'o2', name: 'Lab', command: 'otp code lab --account work-long-name', prompt: '^OTP .*:$', match: 'regex' },
];

// Opens a bookmark-style SSH tab and shows a rememberable one-time code question in it. Returns the tab id.
const SHOW_PROMPT = `(() => {
  const id = start({ label: 'Office' }, 'ssh', {});
  __emit({ id, event: 'prompt', value: { id: 'p1', prompt: 'Verification code: ', hint: '', canRemember: true, rememberChecked: false } });
  return id;
})()`;

test('an app prompt that can be remembered offers Use OTP…', t => withIndex(t, async page => {
  const labels = await page.evaluate(() => {
    const id = start({ label: 'Office' }, 'ssh', {});
    __emit({ id, event: 'prompt', value: { id: 'p1', prompt: 'Verification code: ', hint: '', canRemember: true, rememberChecked: false } });
    return [...document.querySelectorAll('button')].map(button => button.textContent);
  });
  assert.ok(labels.includes('Use OTP…'), `buttons: ${labels.join(', ')}`);
  assert.ok(!labels.includes('Use Command…'), 'the old command button is gone');
}));

test('a prompt that cannot be remembered, and an agent tab, do not offer Use OTP…', t => withIndex(t, async page => {
  const result = await page.evaluate(() => {
    const plain = start({ label: 'Plain' }, 'ssh', {});
    __emit({ id: plain, event: 'prompt', value: { id: 'p1', prompt: 'Verification code: ', hint: '', canRemember: false, rememberChecked: false } });
    const agentTab = start({ label: 'Agent' }, 'ssh', {});
    sessions.get(agentTab).agent = true;
    __emit({ id: agentTab, event: 'prompt', value: { id: 'p2', prompt: 'Verification code: ', hint: '', canRemember: true, rememberChecked: false } });
    const has = id => [...sessions.get(id).auth.querySelectorAll('button')].some(button => button.textContent === 'Use OTP…');
    return { plain: has(plain), agent: has(agentTab) };
  });
  assert.deepEqual(result, { plain: false, agent: false });
}));

test('the Use OTP dialog lists the entries, tests the chosen one, and saves it to this prompt once', t => withIndex(t, async page => {
  await page.evaluate(entries => {
    __replies['otp-list'] = { entries, globalOtpId: 'o1' };
    __replies['test-otp-command'] = () => ({ code: '123456' });
    __replies['use-otp-for-prompt'] = () => null;
  }, OTP_ENTRIES);
  const result = await page.evaluate(async showPrompt => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const id = eval(showPrompt);
    const session = sessions.get(id);
    await refreshOtpState();
    [...session.auth.querySelectorAll('button')].find(button => button.textContent === 'Use OTP…').click();
    const dialog = document.getElementById('otp-use-dialog');
    const opened = dialog.open;
    const options = [...document.getElementById('otp-use-choice').options].map(option => option.value);
    const selected = document.getElementById('otp-use-choice').value;
    const creating = document.getElementById('otp-use-new').hidden;
    document.getElementById('otp-use-test').click();
    await wait(20);
    const code = document.getElementById('otp-use-code').textContent;
    document.getElementById('otp-use-form').requestSubmit();
    await wait(20);
    return {
      opened, options, selected, creatingHidden: creating, code,
      tested: __calls.filter(call => call.name === 'test-otp-command').map(call => call.args),
      used: __calls.filter(call => call.name === 'use-otp-for-prompt').map(call => call.args),
      dialogOpen: dialog.open, promptGone: !session.prompts.has('p1'),
    };
  }, SHOW_PROMPT);
  assert.equal(result.opened, true);
  assert.deepEqual(result.options, ['o1', 'o2', 'new']);
  assert.equal(result.selected, 'o1', 'the all-host entry is preselected');
  assert.equal(result.creatingHidden, true);
  assert.equal(result.code, 'Code: 123 456');
  assert.deepEqual(result.tested, [['otp code pam']]);
  assert.equal(result.used.length, 1);
  assert.equal(result.used[0][1], 'p1');
  assert.deepEqual(result.used[0][2], { entryId: 'o1' });
  assert.equal(result.dialogOpen, false);
  assert.equal(result.promptGone, true);
}));

test('choosing Create new sends the typed entry, prefilled with the exact question', t => withIndex(t, async page => {
  await page.evaluate(() => {
    __replies['otp-list'] = { entries: [], globalOtpId: '' };
    __replies['use-otp-for-prompt'] = () => null;
  });
  const result = await page.evaluate(async showPrompt => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const id = eval(showPrompt);
    await refreshOtpState();
    [...sessions.get(id).auth.querySelectorAll('button')].find(button => button.textContent === 'Use OTP…').click();
    const choice = document.getElementById('otp-use-choice');
    const preselected = choice.value;
    choice.value = 'new';
    choice.dispatchEvent(new Event('change'));
    const visible = !document.getElementById('otp-use-new').hidden;
    document.getElementById('otp-use-name').value = 'Work';
    document.getElementById('otp-use-command').value = 'otp code work';
    document.getElementById('otp-use-form').requestSubmit();
    await wait(20);
    return { preselected, visible, prefilledQuestion: document.getElementById('otp-use-prompt').value, used: __calls.filter(call => call.name === 'use-otp-for-prompt').map(call => call.args) };
  }, SHOW_PROMPT);
  assert.equal(result.preselected, 'new', 'no entries means Create new is the only choice');
  assert.equal(result.visible, true);
  assert.equal(result.prefilledQuestion, 'Verification code: ', 'the question is prefilled as the PAM asked it');
  assert.equal(result.used.length, 1);
  assert.equal(result.used[0][1], 'p1');
  assert.deepEqual(result.used[0][2], { create: { name: 'Work', command: 'otp code work', prompt: 'Verification code: ', match: 'exact' } });
}));

test('a failed test shows the reason in the dialog and leaves the question open', t => withIndex(t, async page => {
  await page.evaluate(() => {
    __replies['otp-list'] = { entries: [], globalOtpId: '' };
    __replies['test-otp-command'] = () => { throw Error('Authenticator command failed.'); };
  });
  const result = await page.evaluate(async showPrompt => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const id = eval(showPrompt);
    await refreshOtpState();
    [...sessions.get(id).auth.querySelectorAll('button')].find(button => button.textContent === 'Use OTP…').click();
    document.getElementById('otp-use-command').value = 'otp code pam';
    document.getElementById('otp-use-test').click();
    await wait(20);
    return { message: document.getElementById('otp-use-message').textContent, open: document.getElementById('otp-use-dialog').open, waiting: sessions.get(id).prompts.has('p1') };
  }, SHOW_PROMPT);
  assert.equal(result.message, 'Authenticator command failed.');
  assert.equal(result.open, true);
  assert.equal(result.waiting, true);
}));

test('the bookmark Options select lists the all-host entry, each entry, and Off, and keeps the saved choice', t => withIndex(t, async page => {
  await page.evaluate(entries => { __replies['otp-list'] = { entries, globalOtpId: 'o1' }; }, OTP_ENTRIES);
  const result = await page.evaluate(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    edit({ id: 'b1', label: 'Lab', host: 'lab.example.com', otp: 'o2' });
    await refreshOtpState();
    await wait(20);
    renderOtpSelect('o2');
    const select = editor.elements.namedItem('otp');
    return {
      labels: [...select.options].map(option => option.textContent),
      values: [...select.options].map(option => option.value),
      value: select.value,
      sent: connectionInput().otp,
    };
  });
  assert.deepEqual(result.values, ['', 'o1', 'o2', 'off']);
  assert.equal(result.labels[0], 'All-host OTP (Office)');
  assert.equal(result.labels[1], 'Office · All hosts');
  assert.equal(result.value, 'o2');
  assert.equal(result.sent, 'o2');
}));

test('Preferences lists each OTP command with its name, command, question and All hosts badge', t => withPreferences(t, async page => {
  const result = await page.evaluate(async entries => {
    __replies['otp-list'] = { entries, globalOtpId: 'o1' };
    await refreshPamPreferences();
    const list = document.getElementById('otp-list');
    return { text: list.textContent, rows: list.querySelectorAll('.auth-row').length, badges: list.querySelectorAll('.auth-badge').length };
  }, OTP_ENTRIES);
  assert.equal(result.rows, 2);
  assert.equal(result.badges, 1, 'only the all-host entry has the badge');
  assert.match(result.text, /All hosts/);
  assert.match(result.text, /otp code pam/);
  assert.match(result.text, /Exact match: Verification code:/);
  assert.match(result.text, /Regular expression: \^OTP \.\*:\$/);
}));

test('Preferences: the OTP editor tests the command, saves it, and the list refreshes with Saved', t => withPreferences(t, async page => {
  const result = await page.evaluate(async entries => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    __replies['otp-list'] = { entries, globalOtpId: '' };
    __replies['test-otp-command'] = () => ({ code: '654321' });
    __replies['save-otp-command'] = () => 'new-id';
    await refreshPamPreferences();
    openOtpEditor(null);
    const form = document.getElementById('otp-editor-form');
    form.elements.namedItem('name').value = 'Work';
    form.elements.namedItem('command').value = 'otp code work';
    form.elements.namedItem('prompt').value = 'Code: ';
    document.getElementById('otp-test').click();
    await wait(20);
    const code = document.getElementById('otp-test-code').textContent;
    form.requestSubmit();
    await wait(30);
    return {
      code,
      saved: __calls.filter(call => call.name === 'save-otp-command').map(call => call.args[0]),
      message: document.getElementById('otp-message').textContent,
      dialogOpen: document.getElementById('otp-editor-dialog').open,
    };
  }, OTP_ENTRIES);
  assert.equal(result.code, 'Code: 654 321');
  assert.deepEqual(result.saved.map(({ id, ...rest }) => rest), [{ name: 'Work', command: 'otp code work', prompt: 'Code: ', match: 'exact', useForAll: false }]);
  assert.equal(result.message, 'Saved');
  assert.equal(result.dialogOpen, false);
}));

test('Preferences: Delete removes the entry, and Undo restores it with the same id', t => withPreferences(t, async page => {
  const result = await page.evaluate(async entries => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    __replies['otp-list'] = { entries, globalOtpId: 'o1' };
    __replies['remove-otp-command'] = () => null;
    __replies['save-otp-command'] = () => 'o1';
    await refreshPamPreferences();
    const list = document.getElementById('otp-list');
    const firstRow = list.querySelector('.auth-row');
    firstRow.querySelector('.auth-row-actions .icon-button').click();
    [...firstRow.querySelectorAll('.auth-menu button')].find(button => button.textContent === 'Delete').click();
    await wait(20);
    __replies['otp-list'] = { entries: entries.slice(1), globalOtpId: '' };
    await refreshPamPreferences();
    const afterDelete = list.querySelectorAll('.auth-row').length;
    const undo = [...document.getElementById('auth-undo').querySelectorAll('button')].find(button => button.textContent === 'Undo');
    undo.click();
    await wait(30);
    return {
      removed: __calls.filter(call => call.name === 'remove-otp-command').map(call => call.args),
      afterDelete,
      restored: __calls.filter(call => call.name === 'save-otp-command').map(call => call.args[0]),
    };
  }, OTP_ENTRIES);
  assert.deepEqual(result.removed, [['o1']]);
  assert.equal(result.afterDelete, 1);
  assert.equal(result.restored[0].id, 'o1');
  assert.equal(result.restored[0].useForAll, true, 'an all-host entry comes back as all-host');
}));

test('Preferences: the ⋯ menu sets an entry for all hosts and stops using it', t => withPreferences(t, async page => {
  const result = await page.evaluate(async entries => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    __replies['otp-list'] = { entries, globalOtpId: '' };
    __replies['set-global-otp'] = () => null;
    await refreshPamPreferences();
    const row = document.querySelectorAll('#otp-list .auth-row')[1];
    row.querySelector('.auth-row-actions .icon-button').click();
    [...row.querySelectorAll('.auth-menu button')].find(button => button.textContent === 'Use for All Hosts').click();
    await wait(20);
    return __calls.filter(call => call.name === 'set-global-otp').map(call => call.args);
  }, OTP_ENTRIES);
  assert.deepEqual(result, [['o2']]);
}));

test('the auth dialogs fit their width and the ⋯ menu stays inside the window', t => withPreferences(t, async page => {
  await page.evaluate(entries => { __replies['otp-list'] = { entries, globalOtpId: '' }; }, OTP_ENTRIES);
  const result = await page.evaluate(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    await refreshPamPreferences();
    const overflow = id => { const d = document.getElementById(id); return d.scrollWidth <= d.clientWidth; };
    openOtpEditor(__replies['otp-list'].entries[1]);
    await wait(20);
    const otpFits = overflow('otp-editor-dialog');
    document.getElementById('otp-editor-dialog').close();
    openAuthEditor('global', { id: 'r2', prompt: '^OTP code.*:$', match: 'regex' });
    await wait(20);
    const ruleFits = overflow('auth-editor-dialog');
    document.getElementById('auth-editor-dialog').close();
    const row = document.querySelectorAll('#otp-list .auth-row')[1];
    row.querySelector('.auth-row-actions .icon-button').click();
    await wait(20);
    const menu = row.querySelector('.auth-menu:not([hidden])');
    const r = menu.getBoundingClientRect();
    const inside = r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
    return { otpFits, ruleFits, inside };
  });
  assert.equal(result.otpFits, true, 'OTP dialog does not scroll sideways');
  assert.equal(result.ruleFits, true, 'rule dialog does not scroll sideways');
  assert.equal(result.inside, true, 'the ⋯ menu is inside the window');
}));

test('Built-in TOTP editor masks the key, skips shell validation and clears the key on close', t => withPreferences(t, async page => {
  const result = await page.evaluate(async () => {
    __replies['save-otp-command'] = () => 'native';
    await refreshPamPreferences();
    openOtpEditor(null);
    const form = document.getElementById('otp-editor-form');
    const source = document.getElementById('otp-source');
    const seed = document.getElementById('otp-seed');
    source.value = 'totp';
    source.dispatchEvent(new Event('change'));
    form.elements.namedItem('name').value = 'Synthetic';
    form.elements.namedItem('prompt').value = 'Verification code:';
    seed.value = 'JBSWY3DPEHPK3PXP';
    form.requestSubmit();
    await new Promise(resolve => setTimeout(resolve, 60));
    const saved = __calls.find(call => call.name === 'save-otp-command')?.args[0];
    return [seed.type, seed.value, saved?.kind, saved?.command, saved?.seed?.length];
  });
  assert.deepEqual(result, ['password', '', 'totp', '', 16]);
}));

test('OTP conversion keeps the ID, question and global selection, with no new key required for oathtool', t => withPreferences(t, async page => {
  await page.evaluate(async () => {
    const entry = { id:'existing', name:'Example', prompt:'Verification code:', command:'', otherCommand:'oathtool --totp -b JBSWY3DPEHPK3PXP', convertible:true };
    __replies['otp-list'] = { entries:[entry], globalOtpId:entry.id };
    await refreshPamPreferences();
    openOtpEditor(entry);
  });
  await page.locator('#otp-source').selectOption('totp');
  assert.equal(await page.locator('#otp-current').isVisible(), false);
  await page.locator('#otp-editor-form button.primary').click();
  const item = await page.evaluate(() => __calls.find(c => c.name === 'save-otp-command').args[0]);
  assert.deepEqual([item.kind,item.id,item.prompt,item.useForAll,item.convert,item.seed],['totp','existing','Verification code:',true,true,'']);
}));

test('OpenSSH dialog opens immediately with blocked I/O and ignores late aliases after reopening', t => withIndex(t, async page => {
  await page.evaluate(() => {
    __replies['config-aliases'] = () => new Promise(resolve => { window.finishAliases = resolve; });
    document.getElementById('rail-config').click();
  });
  await page.waitForFunction(() => typeof finishAliases === 'function', null, {timeout:2000});
  await page.locator('#close-config').click({timeout:2000});
  await page.waitForTimeout(60);
  await page.evaluate(() => {
    __replies['config-aliases'] = ['new'];
    document.getElementById('rail-config').click();
    finishAliases(['stale']);
  });
  await page.locator('#aliases button').waitFor({timeout:2000});
  assert.equal(await page.locator('#aliases').textContent(), 'new');
}));

test('Mac helper conversion asks for a single Keychain item and current code without a seed', t => withPreferences(t, async page => {
  await page.evaluate(async () => {
    const entry = { id:'test', name:'CI', command:'otp code pam', macLabel:'pam', prompt:'OTP:' };
    __replies['otp-list']={entries:[entry],globalOtpId:entry.id};
    await refreshPamPreferences();
    openOtpEditor(entry);
  });
  await page.selectOption('#otp-source','totp');
  assert.ok(await page.isChecked('#otp-keychain'));
  assert.equal(await page.inputValue('#otp-account'),'pam');
  assert.equal(await page.isVisible('#otp-seed'),false);
  await page.fill('#otp-service','CI only');
  await page.fill('#otp-current','123456');
  await page.click('#otp-editor-form button.primary');
  const item=await page.evaluate(()=>__calls.find(c=>c.name==='save-otp-command').args[0]);
  assert.deepEqual(item.keychainImport,{service:'CI only',account:'pam',code:'123456'});
  assert.ok(item.useForAll && item.convert && !item.seed);
}));

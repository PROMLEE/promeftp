// The regex helper in Preferences: the OTP command editor and the All-Host rule editor. Runs in headless Chromium
// (Playwright) against a stubbed window.promeftp bridge. The live result and the save check call the app's own
// matcher (auth-rules.cjs) through exposed functions, so the screen shows what the connection will do. Without
// Playwright these skip.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { checkAuthPattern, patternFromSample } = require('../src/auth/auth-rules.cjs');

const root = path.join(__dirname, '..');
let chromium;
try { ({ chromium } = require('playwright')); } catch {}

const OTP_GUIDE_URL = 'https://www.promleeblog.com/blog/post/514-oathtool-totp-macos';

// Records every bridge call. Replies are set per test in window.__replies; unknown calls resolve to null.
function stubBridge() {
  const defaults = { profiles: [], 'bookmark-folders': [], 'connection-history': [], snippets: [], workspaces: [], 'workspace-folders': [],
    'transfer-list': [], 'config-aliases': [], 'config-files': [], 'terminal-triggers': [], 'keyboard-shortcuts': {}, appearance: {},
    'preferences-data': {}, 'application-info': { fonts: [] }, 'global-auth-rules': [], 'saved-auth-replies': [],
    'otp-list': { entries: [], globalOtpId: '' },
    'saved-auto-setting': true, 'keychain-preferences': { openssh: false, pam: true }, 'sftp-favorites': [], 'agent-info': {}, 'update-status': {} };
  window.__replies = {};
  window.__calls = [];
  window.__replies['check-auth-question'] = args => window.__checkAuthPattern(args);
  window.__replies['build-auth-pattern'] = sample => window.__buildAuthPattern(sample);
  window.promeftp = new Proxy({}, { get(_, name) {
    if (name === 'onSession') return () => {};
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

async function withPreferences(t, { colorScheme = 'light' } = {}, run) {
  if (!chromium) return t.skip('Playwright is not installed');
  let browser;
  try { browser = await chromium.launch(); } catch (error) { return t.skip('Chromium is not available: ' + error.message.split('\n')[0]); }
  try {
    const page = await browser.newPage({ viewport: { width: 650, height: 560 }, colorScheme });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.exposeFunction('__checkAuthPattern', args => checkAuthPattern(args));
    await page.exposeFunction('__buildAuthPattern', sample => patternFromSample(sample));
    await page.addInitScript(stubBridge);
    await page.goto('file://' + path.join(root, 'src/renderer/preferences.html'));
    await page.waitForFunction(() => typeof refreshPamPreferences === 'function');
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

const OTP_ENTRIES = [
  { id: 'o1', name: 'Office', command: 'otp code pam', prompt: 'Verification code: ', match: 'exact' },
];

const OTP_FIELD = '#otp-editor-dialog';
const RULE_FIELD = '#auth-editor-dialog';
const result = (page, dialog) => page.locator(`${dialog} .regex-result`);
// The live result is a reply from the matcher, so a check waits for the text to settle before it compares.
async function waitResult(page, dialog, text) {
  await page.waitForFunction(([selector, expected]) => document.querySelector(selector).textContent === expected,
    [`${dialog} .regex-result`, text], { timeout: 2000 }).catch(() => {});
  assert.equal(await result(page, dialog).textContent(), text);
}
// Waits for the matcher's invalid-pattern message in the dialog's live result.
const waitInvalid = (page, dialog) => page.waitForFunction(selector => /^Invalid regular expression: .+/.test(document.querySelector(selector).textContent),
  `${dialog} .regex-result`, { timeout: 2000 });
const sampleField = (page, dialog) => page.locator(`${dialog} .regex-sample input`);

async function openOtp(page) {
  await page.evaluate(async entries => {
    __replies['otp-list'] = { entries, globalOtpId: '' };
    await refreshPamPreferences();
    openOtpEditor(null);
  }, OTP_ENTRIES);
  await page.waitForFunction(() => document.getElementById('otp-editor-dialog').open);
}
async function openRule(page) {
  await page.evaluate(() => openAuthEditor('global'));
  await page.waitForFunction(() => document.getElementById('auth-editor-dialog').open);
}

test('the OTP setup guide link opens the guide through open-link', t => withPreferences(t, {}, async page => {
  await page.evaluate(() => showSettingsPage('authentication'));
  await page.click('#otp-guide-link');
  await page.waitForFunction(() => __calls.some(call => call.name === 'open-link'));
  const calls = await page.evaluate(() => __calls.filter(call => call.name === 'open-link').map(call => call.args));
  assert.deepEqual(calls, [[OTP_GUIDE_URL]]);
  const text = await page.textContent('#otp-guide-link');
  assert.equal(text, 'OTP setup guide');
}));

test('both editors have the regex helper under the question field', t => withPreferences(t, {}, async page => {
  await openOtp(page);
  const otp = await page.evaluate(() => ({
    helpers: document.querySelectorAll('#otp-editor-dialog .regex-helper').length,
    afterQuestion: document.querySelector('#otp-regex-slot').previousElementSibling.querySelector('input[name="prompt"]') !== null,
  }));
  await page.evaluate(() => document.getElementById('otp-editor-dialog').close());
  await openRule(page);
  const rule = await page.evaluate(() => ({
    helpers: document.querySelectorAll('#auth-editor-dialog .regex-helper').length,
    placeholder: document.querySelector('#auth-editor-dialog .regex-sample input').placeholder,
  }));
  assert.deepEqual(otp, { helpers: 1, afterQuestion: true });
  assert.equal(rule.helpers, 1);
  assert.equal(rule.placeholder, 'Paste the question the server shows, e.g. "Verification code: "');
}));

test('the live result follows the pattern, the matching mode and the sample', t => withPreferences(t, {}, async page => {
  await openOtp(page);
  const prompt = page.locator('#otp-editor-form input[name="prompt"]');
  await page.locator('#otp-editor-form select[name="match"]').selectOption('regex');
  await prompt.fill('^Verification\\s+code:\\s*$');
  await sampleField(page, OTP_FIELD).fill('Verification code: ');
  await waitResult(page, OTP_FIELD, '✓ Matches');
  assert.equal(await result(page, OTP_FIELD).getAttribute('data-state'), 'match');
  await sampleField(page, OTP_FIELD).fill('Enter code: ');
  await waitResult(page, OTP_FIELD, '✗ Does not match');
  await prompt.fill('^Enter code:\\s*$');
  await waitResult(page, OTP_FIELD, '✓ Matches');
  await page.locator('#otp-editor-form select[name="match"]').selectOption('exact');
  await waitResult(page, OTP_FIELD, '✗ Does not match');
  await page.locator('#otp-editor-form select[name="match"]').selectOption('regex');
  await prompt.fill('(unclosed');
  await waitInvalid(page, OTP_FIELD);
  assert.equal(await result(page, OTP_FIELD).getAttribute('data-state'), 'invalid');
}));

test('Make Pattern from Sample fills a regex, shows a match, and the saved OTP uses it', t => withPreferences(t, {}, async page => {
  await openOtp(page);
  await sampleField(page, OTP_FIELD).fill('(user@host) Verification code: ');
  await page.click('#otp-regex-slot .regex-make');
  const state = await page.evaluate(() => ({
    match: document.querySelector('#otp-editor-form select[name="match"]').value,
    prompt: document.querySelector('#otp-editor-form input[name="prompt"]').value,
  }));
  assert.deepEqual(state, { match: 'regex', prompt: '^Verification\\s+code:\\s*$' });
  await waitResult(page, OTP_FIELD, '✓ Matches');
  await page.fill('#otp-editor-form input[name="name"]', 'Work');
  await page.fill('#otp-editor-form input[name="command"]', 'otp code work');
  await page.evaluate(() => document.getElementById('otp-editor-form').requestSubmit());
  await page.waitForFunction(() => __calls.some(call => call.name === 'save-otp-command'));
  const saved = await page.evaluate(() => __calls.find(call => call.name === 'save-otp-command').args[0]);
  assert.equal(saved.match, 'regex');
  assert.equal(saved.prompt, '^Verification\\s+code:\\s*$');
}));

test('Make Pattern works in the All-Host rule editor too', t => withPreferences(t, {}, async page => {
  await openRule(page);
  await sampleField(page, RULE_FIELD).fill('OTP code [3/3]: ');
  await page.click('#auth-editor-form .regex-make');
  const state = await page.evaluate(() => ({
    match: document.querySelector('#auth-editor-form select').value,
    question: document.querySelector('#auth-editor-form input:not([type=password])').value,
  }));
  assert.deepEqual(state, { match: 'regex', question: '^OTP\\s+code\\s+\\[\\d+/\\d+\\]:\\s*$' });
  await waitResult(page, RULE_FIELD, '✓ Matches');
}));

test('each example inserts its pattern, sets Regular expression, and validates', t => withPreferences(t, {}, async page => {
  await openOtp(page);
  await page.click('#otp-regex-slot summary');
  const codes = await page.locator('#otp-regex-slot .regex-example code').allTextContents();
  assert.equal(codes.length, 4);
  await sampleField(page, OTP_FIELD).fill('Verification code [3/3]: ');
  for (const [index, code] of codes.entries()) {
    await page.locator('#otp-regex-slot .regex-example').nth(index).click();
    const state = await page.evaluate(() => ({
      match: document.querySelector('#otp-editor-form select[name="match"]').value,
      prompt: document.querySelector('#otp-editor-form input[name="prompt"]').value,
    }));
    assert.equal(state.match, 'regex');
    assert.equal(state.prompt, code);
    assert.notEqual(await result(page, OTP_FIELD).getAttribute('data-state'), 'invalid', code);
  }
  await waitResult(page, OTP_FIELD, '✓ Matches');
}));

test('an invalid pattern shows the error and does not hide the sample', t => withPreferences(t, {}, async page => {
  await openRule(page);
  await page.locator('#auth-editor-form select').selectOption('regex');
  await page.locator('#auth-editor-form input:not([type=password])').nth(0).fill('(?=x)a');
  await sampleField(page, RULE_FIELD).fill('a');
  await waitInvalid(page, RULE_FIELD);
  assert.equal(await sampleField(page, RULE_FIELD).inputValue(), 'a');
}));

test('both editors fit their width with the helper and the examples open', t => withPreferences(t, {}, async page => {
  await openOtp(page);
  await page.click('#otp-regex-slot summary');
  await sampleField(page, OTP_FIELD).fill('Enter OTP or code please: ');
  const otp = await page.evaluate(() => { const d = document.getElementById('otp-editor-dialog'); return d.scrollWidth <= d.clientWidth; });
  await page.evaluate(() => document.getElementById('otp-editor-dialog').close());
  await openRule(page);
  await page.click('#auth-editor-dialog .regex-examples summary');
  const rule = await page.evaluate(() => { const d = document.getElementById('auth-editor-dialog'); return d.scrollWidth <= d.clientWidth; });
  assert.equal(otp, true, 'OTP dialog does not scroll sideways');
  assert.equal(rule, true, 'rule dialog does not scroll sideways');
}));

test('the helper reads correctly in dark mode too', t => withPreferences(t, { colorScheme: 'dark' }, async page => {
  await openOtp(page);
  await sampleField(page, OTP_FIELD).fill('Verification code: ');
  await page.click('#otp-regex-slot .regex-make');
  await waitResult(page, OTP_FIELD, '✓ Matches');
  // The dark theme's --success token (#7fd19a). The color can still be transitioning when the text changes, so wait for it.
  const resultSelector = '#otp-regex-slot .regex-result';
  await page.waitForFunction(selector => getComputedStyle(document.querySelector(selector)).color === 'rgb(127, 209, 154)',
    resultSelector, { timeout: 2000 }).catch(() => {});
  const color = await page.evaluate(selector => getComputedStyle(document.querySelector(selector)).color, resultSelector);
  assert.equal(color, 'rgb(127, 209, 154)');
}));

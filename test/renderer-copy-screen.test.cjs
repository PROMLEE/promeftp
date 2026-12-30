// The terminal pane's Copy Screen button and its context-menu items copy the rows xterm shows.
// The renderer runs in a headless Chromium (Playwright) against a stubbed window.promeftp bridge.
// When Playwright or its browser is not installed, these tests are skipped with that reason.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.join(__dirname, '..');
let chromium;
try { ({ chromium } = require('playwright')); } catch {}

// Every bridge call resolves. write-clipboard calls are kept in window.__clipboard. The context menu picks the entry
// whose label is window.__menuPick, the way a click on it would.
function stubBridge() {
  const defaults = { profiles: [], 'bookmark-folders': [], 'connection-history': [], snippets: [], workspaces: [], 'transfer-list': [],
    'config-aliases': [], 'config-files': [], 'terminal-triggers': [], 'keyboard-shortcuts': {}, appearance: {}, 'preferences-data': {},
    'application-info': {}, 'local-shortcuts': [], 'global-auth-rules': [], 'sftp-favorites': [], 'agent-info': {}, 'update-status': {} };
  window.__clipboard = [];
  window.__menuLabels = [];
  window.__menuPick = null;
  window.promeftp = new Proxy({}, { get(_, name) {
    if (name === 'onSession') return () => {};
    if (name.startsWith('on')) return () => {};
    return (...args) => {
      if (name === 'write-clipboard') { window.__clipboard.push(args[0]); return Promise.resolve(); }
      if (name === 'context-menu') {
        window.__menuLabels = args[0].map(entry => entry && entry.label);
        const index = window.__menuLabels.indexOf(window.__menuPick);
        return Promise.resolve(index < 0 ? null : args[0][index].id);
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
    await page.waitForFunction(() => typeof start === 'function' && typeof reconnect === 'function');
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

// Opens one SSH terminal pane and returns its session id. The test writes into its xterm buffer.
const openTerminal = page => page.evaluate(() => {
  return start({ label: 'copy', host: 'copy' }, 'ssh', {});
});

const writeTerminal = (page, id, text) => page.evaluate(([id, text]) => new Promise(resolve => {
  sessions.get(id).terminal.write(text, resolve);
}), [id, text]);

const settle = page => page.evaluate(() => new Promise(resolve => setTimeout(resolve, 50)));

test('the pane toolbar has a Copy Screen button right after Find', t => withPage(t, async page => {
  const id = await openTerminal(page);
  const result = await page.evaluate(id => {
    const button = sessions.get(id).pane.querySelector('button[aria-label="Copy Screen"]');
    return {
      present: Boolean(button),
      after: button?.previousElementSibling?.getAttribute('aria-label'),
      icon: button?.querySelector('svg path')?.getAttribute('d') === icons.copy,
    };
  }, id);
  assert.deepEqual(result, { present: true, after: 'Find (⌘F)', icon: true });
}));

test('Copy Screen copies the visible rows, joins wrapped rows and shows a check for a moment', t => withPage(t, async page => {
  const id = await openTerminal(page);
  const cols = await page.evaluate(id => sessions.get(id).terminal.cols, id);
  const long = 'x'.repeat(cols + 10);
  await writeTerminal(page, id, `alpha\r\n${long}\r\nomega\r\n`);
  await page.evaluate(id => sessions.get(id).pane.querySelector('button[aria-label="Copy Screen"]').click(), id);
  await settle(page);
  const after = await page.evaluate(id => {
    const button = sessions.get(id).pane.querySelector('button[aria-label="Copy Screen"]');
    return { clipboard: window.__clipboard.slice(), checked: button.classList.contains('copied'), check: button.querySelector('svg path').getAttribute('d') === icons.check };
  }, id);
  assert.deepEqual(after.clipboard, ['alpha\n' + long + '\nomega']);
  assert.deepEqual({ checked: after.checked, check: after.check }, { checked: true, check: true });
  await new Promise(resolve => setTimeout(resolve, 1400));
  const restored = await page.evaluate(id => {
    const button = sessions.get(id).pane.querySelector('button[aria-label="Copy Screen"]');
    return { checked: button.classList.contains('copied'), copyIcon: button.querySelector('svg path').getAttribute('d') === icons.copy };
  }, id);
  assert.deepEqual(restored, { checked: false, copyIcon: true });
}));

test('Copy Screen after scrolling up copies the rows on screen, not the bottom of the output', t => withPage(t, async page => {
  const id = await openTerminal(page);
  const rows = await page.evaluate(id => sessions.get(id).terminal.rows, id);
  const lines = Array.from({ length: rows * 4 }, (_, index) => `row ${index}`).join('\r\n');
  await writeTerminal(page, id, lines + '\r\n');
  await page.evaluate(id => { sessions.get(id).terminal.scrollToLine(0); }, id);
  await settle(page);
  await page.evaluate(id => sessions.get(id).pane.querySelector('button[aria-label="Copy Screen"]').click(), id);
  await settle(page);
  const expected = Array.from({ length: rows }, (_, index) => `row ${index}`).join('\n');
  assert.deepEqual(await page.evaluate(() => window.__clipboard.slice()), [expected]);
}));

test('Copy Screen on an empty screen copies nothing and shows no check', t => withPage(t, async page => {
  const id = await openTerminal(page);
  await page.evaluate(id => sessions.get(id).pane.querySelector('button[aria-label="Copy Screen"]').click(), id);
  await settle(page);
  const state = await page.evaluate(id => ({
    clipboard: window.__clipboard.slice(),
    checked: sessions.get(id).pane.querySelector('button[aria-label="Copy Screen"]').classList.contains('copied'),
  }), id);
  assert.deepEqual(state, { clipboard: [], checked: false });
}));

test('the terminal menu lists Copy Screen and Copy All Output right after Copy', t => withPage(t, async page => {
  const id = await openTerminal(page);
  await writeTerminal(page, id, 'menu line\r\n');
  await page.evaluate(id => sessions.get(id).area.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })), id);
  await settle(page);
  const labels = await page.evaluate(() => window.__menuLabels.slice(0, 4));
  assert.deepEqual(labels, ['Copy', 'Copy Screen', 'Copy All Output', 'Paste']);
}));

test('the menu items copy the screen, and the whole output including scrollback', t => withPage(t, async page => {
  const id = await openTerminal(page);
  const rows = await page.evaluate(id => sessions.get(id).terminal.rows, id);
  const count = rows * 3;
  await writeTerminal(page, id, Array.from({ length: count }, (_, index) => `line ${index}`).join('\r\n') + '\r\n');
  const menu = async label => {
    await page.evaluate(label => { window.__menuPick = label; }, label);
    await page.evaluate(id => sessions.get(id).area.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })), id);
    await settle(page);
  };
  await menu('Copy Screen');
  await menu('Copy All Output');
  const clipboard = await page.evaluate(() => window.__clipboard.slice());
  const screenLines = clipboard[0].split('\n');
  // The cursor sits on the empty row below the last line, so the screen has rows - 1 text lines.
  assert.equal(screenLines.length, rows - 1, 'Copy Screen drops the empty cursor row');
  assert.equal(screenLines[0], `line ${count + 1 - rows}`, 'Copy Screen starts at the visible top');
  assert.equal(screenLines.at(-1), `line ${count - 1}`);
  const all = clipboard[1].split('\n');
  assert.equal(all[0], 'line 0', 'Copy All Output starts from the first line of the buffer');
  assert.equal(all.at(-1), `line ${count - 1}`);
  assert.equal(all.length, count);
}));

test('a menu copy shows the check on the pane button too', t => withPage(t, async page => {
  const id = await openTerminal(page);
  await writeTerminal(page, id, 'feedback\r\n');
  await page.evaluate(() => { window.__menuPick = 'Copy All Output'; });
  await page.evaluate(id => sessions.get(id).area.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })), id);
  await settle(page);
  const checked = await page.evaluate(id => sessions.get(id).pane.querySelector('button[aria-label="Copy Screen"]').classList.contains('copied'), id);
  assert.equal(checked, true);
}));

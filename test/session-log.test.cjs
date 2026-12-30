// The session log keeps the last 2 M characters of output in chunks, and the export says when the log was cut.
// The renderer runs in a headless Chromium (Playwright) against a stubbed window.promeftp bridge.
// When Playwright or its browser is not installed, these tests are skipped with that reason.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.join(__dirname, '..');
let chromium;
try { ({ chromium } = require('playwright')); } catch {}

function stubBridge() {
  const defaults = { profiles: [], 'bookmark-folders': [], 'connection-history': [], snippets: [], workspaces: [], 'transfer-list': [],
    'config-aliases': [], 'config-files': [], 'terminal-triggers': [], 'keyboard-shortcuts': {}, appearance: {}, 'preferences-data': {},
    'application-info': {}, 'local-shortcuts': [], 'global-auth-rules': [], 'sftp-favorites': [], 'agent-info': {}, 'update-status': {} };
  let onSession = () => {};
  window.__emit = payload => onSession(payload);
  window.__exported = undefined;
  window.promeftp = new Proxy({}, { get(_, name) {
    if (name === 'onSession') return callback => { onSession = callback; };
    if (name.startsWith('on')) return () => {};
    return (...args) => {
      if (name === 'export-log') window.__exported = args[1];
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
    await page.waitForFunction(() => typeof start === 'function' && typeof appendSessionLog === 'function');
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

// Connected SSH pane that has received `chunks` chunks of 1,000 characters (the last one 1,000 with END in it). The last chunk ends in END, so the newest output can be found.
const streamed = `(chunks) => {
  const id = start({ label: 'one', host: 'one' }, 'ssh', {});
  __emit({ id, event: 'ready' });
  for (let i = 0; i < chunks; i++) __emit({ id, event: 'data', value: String.fromCharCode(97 + (i % 26)).repeat(i === chunks - 1 ? 997 : 1000) + (i === chunks - 1 ? 'END' : '') });
  return sessions.get(id);
}`;

test('a log under the 2 M-character limit keeps all output and exports without a note', t => withPage(t, async page => {
  const result = await page.evaluate(async source => {
    const session = eval('(' + source + ')')(10);
    const pane = session.pane;
    const exportButton = [...pane.querySelectorAll('button')].find(item => item.getAttribute('aria-label') === 'Export session log');
    exportButton.click();
    await new Promise(resolve => setTimeout(resolve, 20));
    return { length: sessionLogText(session).length, cut: Boolean(session.log.cut), exported: __exported.length,
      status: session.status.textContent };
  }, streamed.toString());
  assert.equal(result.length, 10_000);
  assert.equal(result.cut, false);
  assert.equal(result.exported, 10_000);
  assert.doesNotMatch(result.status, /cut/);
}));

test('a log over the limit keeps only the last 2 M characters, and the export says it was cut', t => withPage(t, async page => {
  const result = await page.evaluate(async source => {
    const session = eval('(' + source + ')')(2_600);
    const exportButton = [...session.pane.querySelectorAll('button')].find(item => item.getAttribute('aria-label') === 'Export session log');
    exportButton.click();
    await new Promise(resolve => setTimeout(resolve, 20));
    const text = sessionLogText(session);
    return { length: text.length, tail: text.slice(-3), head: text.slice(0, 1), cut: Boolean(session.log.cut), exported: __exported.length,
      note: session.status.textContent, chunks: session.log.chunks.length };
  }, streamed.toString());
  assert.equal(result.length, 2_000_000);
  assert.equal(result.exported, 2_000_000);
  assert.equal(result.tail, 'END', 'the newest output is kept');
  assert.equal(result.cut, true);
  assert.equal(result.note, "Only the last part of this session's output was kept, so the export is cut.");
  assert.ok(result.chunks <= 2_000, 'the chunk array stays bounded');
}));

// An SFTP folder tree row shows its expand button only when a subfolder is known to exist.
// Rows whose listing has not arrived yet, or that have no subfolders, get a spacer so the names still line up.
// The renderer runs in a headless Chromium (Playwright) against a stubbed window.promeftp bridge.
// When Playwright or its browser is not installed, these tests are skipped with that reason.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.join(__dirname, '..');
let chromium;
try { ({ chromium } = require('playwright')); } catch {}

// The remote folders the stub serves. '/remote/late' waits until the test releases it.
// It runs in the page, so it cannot use helpers from this file.
function stubBridge() {
  const folder = name => ({ name, directory: true, size: undefined, modifiedAt: 0 });
  const file = name => ({ name, directory: false, size: 1, modifiedAt: 0 });
  const listings = {
    '/remote': [folder('alpha'), folder('empty'), folder('late'), file('file.txt')],
    '/remote/alpha': [folder('beta')],
    '/remote/alpha/beta': [],
    '/remote/empty': [],
  };
  const defaults = { profiles: [], 'bookmark-folders': [], 'connection-history': [], snippets: [], workspaces: [], 'transfer-list': [],
    'config-aliases': [], 'config-files': [], 'terminal-triggers': [], 'keyboard-shortcuts': {}, appearance: {}, 'preferences-data': {},
    'application-info': {}, 'local-shortcuts': [], 'global-auth-rules': [], 'sftp-favorites': [], 'agent-info': {}, 'update-status': {} };
  const waiting = new Map();
  let onSession = () => {};
  window.__emit = payload => onSession(payload);
  window.__release = (target, entries) => { const resolve = waiting.get(target); waiting.delete(target); resolve?.(entries); };
  window.promeftp = new Proxy({}, { get(_, name) {
    if (name === 'onSession') return callback => { onSession = callback; };
    if (name.startsWith('on')) return () => {};
    return (...args) => {
      if (name === 'local-list') return Promise.resolve({ directory: '/local', entries: [file('local.txt')] });
      if (name === 'sftp' && args[1] === 'list') {
        const target = args[2] === '.' ? '/remote' : args[2];
        const entries = target === '/remote/late'
          ? new Promise(resolve => waiting.set(target, resolve))
          : listings[target] ?? [];
        return Promise.resolve(entries).then(rows => ({ directory: target, entries: rows }));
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
    await page.waitForFunction(() => typeof start === 'function' && typeof createSplit === 'function');
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

test('a folder tree row shows an expand button only once a subfolder is known', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    const settle = () => new Promise(resolve => setTimeout(resolve, 60));
    const id = start({ label: 'one', host: 'one' }, 'sftp', {});
    __emit({ id, event: 'ready' });
    await settle();
    const pane = document.querySelector('.remote-file-panes .file-browser');
    const tree = pane.querySelector('.file-tree');
    if (tree.hidden) pane.querySelector('[aria-label="Toggle folder tree"], [title="Toggle folder tree"]').click();
    await settle();
    // For each rendered row: whether it has an expand button, a spacer, and the width of its first cell.
    const rows = () => Object.fromEntries([...pane.querySelectorAll('.file-tree-row')].map(row => {
      const button = row.querySelector(':scope > button[aria-expanded]');
      const spacer = row.querySelector(':scope > .file-tree-spacer');
      return [row.dataset.path, {
        button: Boolean(button),
        expanded: button?.getAttribute('aria-expanded') ?? null,
        spacer: Boolean(spacer),
        width: (button ?? spacer)?.getBoundingClientRect().width ?? null,
      }];
    }));
    // The current folder starts collapsed. Its subfolders are known from the listing that was already shown.
    const collapsed = rows();
    pane.querySelector('.file-tree-row[data-path="/remote"] > button[aria-expanded]').click();
    await settle();
    const before = rows();
    // The late folder's listing is still pending, so it must show no button yet.
    __release('/remote/late', [{ name: 'deep', directory: true, modifiedAt: 0 }]);
    await settle();
    const afterLate = rows();
    // Expand alpha, which has a subfolder. Its child beta has none, so beta shows only the spacer.
    pane.querySelector('.file-tree-row[data-path="/remote/alpha"] > button[aria-expanded]').click();
    await settle();
    const afterExpand = rows();
    return { collapsed, before, afterLate, afterExpand, tree: tree.hidden };
  });
  assert.equal(result.tree, false);
  // The root and the current folder have known subfolders, so they have an expand button.
  assert.equal(result.collapsed['/'].button, true);
  assert.equal(result.collapsed['/remote'].button, true);
  assert.equal(result.collapsed['/remote'].expanded, 'false');
  // alpha's listing has arrived and shows a subfolder, so it has an expand button while still collapsed.
  assert.equal(result.before['/remote/alpha'].button, true);
  assert.equal(result.before['/remote'].expanded, 'true');
  assert.equal(result.before['/remote/alpha'].expanded, 'false');
  // empty has no subfolders and late is still loading. Both show only the spacer, with no button.
  assert.equal(result.before['/remote/empty'].button, false);
  assert.equal(result.before['/remote/empty'].spacer, true);
  assert.equal(result.before['/remote/late'].button, false);
  assert.equal(result.before['/remote/late'].spacer, true);
  // Once late's listing shows a subfolder, it gets an expand button.
  assert.equal(result.afterLate['/remote/late'].button, true);
  assert.equal(result.afterLate['/remote/late'].spacer, false);
  // Expanding alpha reveals beta. beta has no subfolders, so it shows the spacer.
  assert.equal(result.afterExpand['/remote/alpha'].expanded, 'true');
  assert.equal(result.afterExpand['/remote/alpha/beta'].button, false);
  assert.equal(result.afterExpand['/remote/alpha/beta'].spacer, true);
  // A spacer keeps the same width as the expand button, so the names line up with rows that have one.
  assert.equal(result.before['/remote/empty'].width, result.before['/remote/alpha'].width);
  assert.equal(result.afterExpand['/remote/alpha/beta'].width, result.afterExpand['/remote/alpha'].width);
}));

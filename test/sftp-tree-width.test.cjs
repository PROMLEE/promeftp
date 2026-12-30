// Each SFTP file pane keeps its own folder tree width. Moving one pane's divider must not move the others.
// The renderer runs in a headless Chromium (Playwright) against a stubbed window.promeftp bridge.
// When Playwright or its browser is not installed, these tests are skipped with that reason.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.join(__dirname, '..');
let chromium;
try { ({ chromium } = require('playwright')); } catch {}

// A bridge where every call resolves. Sessions only change when the test emits an event.
function stubBridge() {
  const defaults = { profiles: [], 'bookmark-folders': [], 'connection-history': [], snippets: [], workspaces: [], 'transfer-list': [],
    'config-aliases': [], 'config-files': [], 'terminal-triggers': [], 'keyboard-shortcuts': {}, appearance: {}, 'preferences-data': {},
    'application-info': {}, 'local-shortcuts': [], 'global-auth-rules': [], 'sftp-favorites': [], 'agent-info': {}, 'update-status': {} };
  let onSession = () => {};
  window.__emit = payload => onSession(payload);
  window.promeftp = new Proxy({}, { get(_, name) {
    if (name === 'onSession') return callback => { onSession = callback; };
    if (name.startsWith('on')) return () => {};
    return (...args) => {
      if (name === 'local-list') return Promise.resolve({ directory: '/local', entries: [{ name: 'local.txt', size: 1, modifiedAt: 0 }] });
      if (name === 'sftp' && args[1] === 'list') return Promise.resolve({ directory: '/remote', entries: [{ name: 'remote.txt', size: 1, modifiedAt: 0 }] });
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

test('dragging one SFTP pane\'s folder tree divider changes only that pane', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
// The share each file pane's folder tree uses, keyed by pane title, read from the pane's own element.
  const paneShares = () => {
    return [...document.querySelectorAll('.file-browser')].map(element => ({
    title: element.querySelector('h3')?.textContent,
    share: element.style.getPropertyValue('--file-tree-ratio'),
    divider: element.querySelector('.file-tree-divider')?.getAttribute('aria-valuenow'),
  }));
  };
    const settle = () => new Promise(resolve => setTimeout(resolve, 50));
    const first = start({ label: 'one', host: 'one' }, 'sftp', {});
    __emit({ id: first, event: 'ready' });
    createSplit(sessions.get(first), 'row', { label: 'two', host: 'two' }, 'sftp');
    const second = [...sessions.keys()].find(id => id !== first);
    __emit({ id: second, event: 'ready' });
    await settle();
    const before = paneShares();
    // Press Right on the first remote pane's divider twice, the way a keyboard user widens its tree.
    const remotes = [...document.querySelectorAll('.file-browser')].filter(element => element.closest('.remote-file-panes'));
    const divider = remotes[0].querySelector('.file-tree-divider');
    divider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    divider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await settle();
    const after = paneShares();
    // A pane opened later starts from the share that was last set.
    const third = start({ label: 'three', host: 'three' }, 'sftp', {});
    __emit({ id: third, event: 'ready' });
    await settle();
    const newPane = [...document.querySelectorAll('.file-browser')].filter(element => element.closest('.remote-file-panes')).at(-1);
    return {
      before, after,
      saved: localStorage.getItem('sftp-tree-ratio'),
      rootShare: document.documentElement.style.getPropertyValue('--file-tree-ratio'),
      newPaneShare: newPane.style.getPropertyValue('--file-tree-ratio'),
      newPaneDivider: newPane.querySelector('.file-tree-divider').getAttribute('aria-valuenow'),
    };
  });
  // Before the drag, every pane uses the default share.
  assert.deepEqual(result.before.map(pane => pane.share), ['0.36', '0.36', '0.36']);
  // Only the dragged remote pane changed. The local pane and the other remote pane kept the default.
  const changedIndexes = result.after.flatMap((pane, index) => (pane.share === result.before[index].share ? [] : [index]));
  assert.equal(changedIndexes.length, 1);
  const moved = result.after[changedIndexes[0]];
  assert.notEqual(moved.share, '0.36');
  assert.equal(moved.divider, String(Math.round(Number(moved.share) * 100)));
  assert.deepEqual(result.after.filter((pane, index) => index !== changedIndexes[0]).map(pane => pane.share), ['0.36', '0.36']);
  // No global share on the document, so the other windows' panes are not moved through it either.
  assert.equal(result.rootShare, '');
  // The saved value is the default for panes opened later. A pane opened after the drag starts from it.
  assert.equal(result.saved, moved.share);
  assert.equal(result.newPaneShare, moved.share);
  assert.equal(result.newPaneDivider, String(Math.round(Number(moved.share) * 100)));
}));

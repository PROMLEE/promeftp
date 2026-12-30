// Force Reconnect restarts one SSH or SFTP pane in place, in any state, and asks only when the pane has work to lose.
// The renderer runs in a headless Chromium (Playwright) against a stubbed window.promeftp bridge that records its calls.
// When Playwright or its browser is not installed, these tests are skipped with that reason.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.join(__dirname, '..');
let chromium;
try { ({ chromium } = require('playwright')); } catch {}

// Every call resolves. window.__calls records disconnect, connect and remote-pane-focus; window.__command is the
// shortcut or menu command handler; window.__menuPick is the label the native context menu picks.
function stubBridge() {
  const defaults = { profiles: [], 'bookmark-folders': [], 'connection-history': [], snippets: [], workspaces: [], 'transfer-list': [],
    'config-aliases': [], 'config-files': [], 'terminal-triggers': [], 'keyboard-shortcuts': {}, appearance: {}, 'preferences-data': {},
    'application-info': {}, 'local-shortcuts': [], 'global-auth-rules': [], 'sftp-favorites': [], 'agent-info': {}, 'update-status': {} };
  let onSession = () => {};
  window.__calls = [];
  window.__emit = payload => onSession(payload);
  window.promeftp = new Proxy({}, { get(_, name) {
    if (name === 'onSession') return callback => { onSession = callback; };
    if (name === 'onCommand') return callback => { window.__command = callback; };
    if (name.startsWith('on')) return () => {};
    return (...args) => {
      if (['disconnect', 'connect', 'remote-pane-focus'].includes(name)) window.__calls.push({ name, args: args.slice(0, 1) });
      if (name === 'context-menu') {
        window.__menu = args[0];
        const pick = args[0].findIndex(item => item && item.label === window.__menuPick);
        return Promise.resolve(pick >= 0 ? args[0][pick].id : null);
      }
      if (name === 'local-list') return Promise.resolve({ directory: '/local', entries: [{ name: 'local.txt', size: 1, modifiedAt: 0 }] });
      if (name === 'sftp' && args[1] === 'list') return Promise.resolve({ directory: '/remote', entries: [{ name: 'remote.txt', size: 1, modifiedAt: 0 }] });
      return Promise.resolve(name in defaults ? defaults[name] : null);
    };
  } });
}

async function withPage(t, run, { colorScheme } = {}) {
  if (!chromium) return t.skip('Playwright is not installed');
  let browser;
  try { browser = await chromium.launch(); } catch (error) { return t.skip('Chromium is not available: ' + error.message.split('\n')[0]); }
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, colorScheme });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(stubBridge);
    await page.goto('file://' + path.join(root, 'src/renderer/index.html'));
    await page.waitForFunction(() => typeof start === 'function' && typeof forceReconnect === 'function');
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

// Two SSH panes side by side in one tab, both connected unless `states` says otherwise. Returns the ids in pane order.
const splitSsh = `(states = ['ready', 'ready']) => {
  const first = start({ label: 'one', host: 'one' }, 'ssh', {});
  if (states[0] === 'ready') __emit({ id: first, event: 'ready' });
  if (states[0] === 'closed') __emit({ id: first, event: 'closed' });
  createSplit(sessions.get(first), 'row', { label: 'two', host: 'two' }, 'ssh');
  const second = [...sessions.keys()].find(id => id !== first);
  if (states[1] === 'ready') __emit({ id: second, event: 'ready' });
  if (states[1] === 'closed') __emit({ id: second, event: 'closed' });
  return [first, second];
}`;

test('Force Reconnect on a connected SSH pane restarts only that pane, in the same position', t => withPage(t, async page => {
  const result = await page.evaluate(async splitSshSource => {
    const splitSsh = eval('(' + splitSshSource + ')');
    const [first, second] = splitSsh();
    const tab = sessions.get(first).tabRecord;
    const order = () => [...tab.root.querySelectorAll('.pane')].map(pane => pane.dataset.session);
    const before = order();
    const pending = forceReconnect(sessions.get(second));
    const confirm = document.querySelector('.force-reconnect-dialog');
    const message = confirm?.querySelector('p')?.textContent;
    confirm.querySelector('button.danger').click();
    await pending;
    await new Promise(resolve => setTimeout(resolve, 50));
    const after = order();
    const renewed = after[1];
    return {
      message, before, after, renewed,
      oldGone: !sessions.has(second), firstKept: sessions.has(first), renewedNew: renewed !== second,
      disconnected: __calls.filter(call => call.name === 'disconnect').map(call => call.args[0]),
      tabPanes: tab.root.querySelectorAll('.pane').length,
    };
  }, splitSsh.toString());
  assert.equal(result.message, 'Reconnect this connection? The running shell will end.');
  assert.equal(result.before.length, 2);
  assert.equal(result.after.length, 2);
  assert.equal(result.after[0], result.before[0], 'the other pane is untouched');
  assert.equal(result.renewedNew, true, 'the reconnected pane has a new session id');
  assert.equal(result.oldGone, true);
  assert.equal(result.firstKept, true);
  assert.deepEqual(result.disconnected, [result.before[1]]);
  assert.equal(result.tabPanes, 2);
}));

test('Force Reconnect on a connecting pane restarts it at once, without a confirmation', t => withPage(t, async page => {
  const result = await page.evaluate(async splitSshSource => {
    const splitSsh = eval('(' + splitSshSource + ')');
    const [first, second] = splitSsh(['ready', 'connecting']);
    await forceReconnect(sessions.get(second));
    return { dialog: Boolean(document.querySelector('.force-reconnect-dialog')), oldGone: !sessions.has(second),
      sessionCount: sessions.size, oldDisconnected: __calls.some(call => call.name === 'disconnect' && call.args[0] === second) };
  }, splitSsh.toString());
  assert.deepEqual(result, { dialog: false, oldGone: true, sessionCount: 2, oldDisconnected: true });
}));

test('Force Reconnect on a closed pane restarts it at once, and the status line Reconnect still works', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    const id = start({ label: 'one', host: 'one' }, 'ssh', {});
    __emit({ id, event: 'ready' });
    __emit({ id, event: 'closed' });
    await forceReconnect(sessions.get(id));
    const renewed = sessions.get(id) === undefined;
    return { dialog: Boolean(document.querySelector('.force-reconnect-dialog')), oldGone: renewed, sessions: sessions.size };
  });
  assert.deepEqual(result, { dialog: false, oldGone: true, sessions: 1 });
}));

test('Cancel on the confirmation keeps the connected SSH pane and sends nothing', t => withPage(t, async page => {
  const result = await page.evaluate(async splitSshSource => {
    const splitSsh = eval('(' + splitSshSource + ')');
    const [first] = splitSsh(['ready', 'ready']);
    const pending = forceReconnect(sessions.get(first));
    document.querySelector('.force-reconnect-dialog button:not(.danger)').click();
    await pending;
    return { dialog: Boolean(document.querySelector('.force-reconnect-dialog')), kept: sessions.has(first),
      disconnects: __calls.filter(call => call.name === 'disconnect').length };
  }, splitSsh.toString());
  assert.deepEqual(result, { dialog: false, kept: true, disconnects: 0 });
}));

test('an SFTP pane asks only when its transfers are running or queued, and says they will be interrupted', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    const id = start({ label: 'files', host: 'files' }, 'sftp', {});
    __emit({ id, event: 'ready' });
    const idle = forceReconnect(sessions.get(id));
    const idleDialog = Boolean(document.querySelector('.force-reconnect-dialog'));
    await idle;
    const second = [...sessions.keys()][0];
    __emit({ id: 'queue', event: 'transfer-jobs', value: [{ id: 'job-1', state: 'running', sessionId: second, operation: 'download' }] });
    const busy = forceReconnect(sessions.get(second));
    const dialog = document.querySelector('.force-reconnect-dialog');
    const text = dialog?.querySelector('p')?.textContent || '';
    dialog.querySelector('button.danger').click();
    await busy;
    return { idleDialog, text, replaced: !sessions.has(second) };
  });
  assert.equal(result.idleDialog, false);
  assert.match(result.text, /Running and queued transfers will be interrupted/);
  assert.equal(result.replaced, true);
}));

test('the shortcut acts on the focused pane, and the File menu item is enabled only for a remote pane', t => withPage(t, async page => {
  const result = await page.evaluate(async splitSshSource => {
    const splitSsh = eval('(' + splitSshSource + ')');
    const [first, second] = splitSsh(['connecting', 'connecting']);
    const local = start({ label: 'local' }, 'local', {});
    const focusCalls = () => __calls.filter(call => call.name === 'remote-pane-focus').map(call => call.args[0]);
    activate(local);
    const onLocal = focusCalls().at(-1);
    activate(second);
    const onRemote = focusCalls().at(-1);
    const before = second;
    window.__command('force-reconnect');
    await new Promise(resolve => setTimeout(resolve, 50));
    return { onLocal, onRemote, replaced: !sessions.has(before), firstKept: sessions.has(first) };
  }, splitSsh.toString());
  assert.deepEqual(result, { onLocal: false, onRemote: true, replaced: true, firstKept: true });
}));

test('the pane context menu offers Force Reconnect on SSH panes with its shortcut, and not on local panes', t => withPage(t, async page => {
  const result = await page.evaluate(() => {
    const ssh = start({ label: 'one', host: 'one' }, 'ssh', {});
    __emit({ id: ssh, event: 'ready' });
    sessions.get(ssh).area.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    const sshItem = (window.__menu || []).find(item => item && item.label === 'Force Reconnect');
    const local = start({ label: 'local' }, 'local', {});
    sessions.get(local).area.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    const localItem = (window.__menu || []).find(item => item && item.label === 'Force Reconnect');
    return { sshItem: sshItem && { enabled: sshItem.enabled, shortcutId: sshItem.shortcutId }, localItem: localItem || null };
  });
  assert.deepEqual(result, { sshItem: { enabled: true, shortcutId: 'force-reconnect' }, localItem: null });
}));

test('the SFTP remote pane menu leads with Force Reconnect and the local pane menu does not', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    const id = start({ label: 'files', host: 'files' }, 'sftp', {});
    __emit({ id, event: 'ready' });
    await new Promise(resolve => setTimeout(resolve, 20));
    const headings = [...sessions.get(id).pane.querySelectorAll('.file-heading')];
    const remote = headings.find(heading => !heading.closest('.local-file-panes'));
    const local = headings.find(heading => heading.closest('.local-file-panes'));
    const labelsOf = heading => { heading.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); return (window.__menu || []).slice(0, 2).map(item => item?.label ?? item); };
    return { remote: labelsOf(remote), local: local ? labelsOf(local) : null };
  });
  assert.equal(result.remote[0], 'Force Reconnect');
  assert.notEqual(result.local?.[0], 'Force Reconnect');
}));

test('a blocking dialog keeps Force Reconnect and Close Tab from acting on the pane behind it', t => withPage(t, async page => {
  const result = await page.evaluate(async splitSshSource => {
    const splitSsh = eval('(' + splitSshSource + ')');
    const [, second] = splitSsh(['ready', 'ready']);
    activate(second);
    const blocker = document.createElement('dialog');
    blocker.dataset.blocking = '';
    document.body.append(blocker);
    blocker.showModal();
    window.__command('force-reconnect');
    window.__command('close-tab');
    await new Promise(resolve => setTimeout(resolve, 50));
    const out = { kept: sessions.has(second), confirm: Boolean(document.querySelector('.force-reconnect-dialog')),
      disconnects: __calls.filter(call => call.name === 'disconnect').length };
    blocker.close();
    blocker.remove();
    return out;
  }, splitSsh.toString());
  assert.deepEqual(result, { kept: true, confirm: false, disconnects: 0 });
}));

test('reconnect does nothing for a session that has already closed, so no connection starts in a detached pane', t => withPage(t, async page => {
  const result = await page.evaluate(() => {
    const id = start({ label: 'one', host: 'one' }, 'ssh', {});
    __emit({ id, event: 'ready' });
    const session = sessions.get(id);
    closeSession(session);
    const connectsBefore = __calls.filter(call => call.name === 'connect').length;
    reconnect(session, { force: true });
    return { sessions: sessions.size, newConnects: __calls.filter(call => call.name === 'connect').length - connectsBefore };
  });
  assert.deepEqual(result, { sessions: 0, newConnects: 0 });
}));

test('Cancel at an SFTP auth prompt leaves a Reconnect control in the status line, and it reconnects the pane', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    const id = start({ label: 'files', host: 'files' }, 'sftp', {});
    __emit({ id, event: 'prompt', value: { id: 'p1', prompt: 'Password', hint: 'password' } });
    const session = sessions.get(id);
    [...session.auth.querySelectorAll('button')].find(item => item.textContent === 'Cancel').click();
    await new Promise(resolve => setTimeout(resolve, 50));
    const control = [...session.status.querySelectorAll('button')].find(item => item.textContent === 'Reconnect');
    const shown = { closed: session.closed, control: Boolean(control), visible: !session.status.hidden };
    control.click();
    await new Promise(resolve => setTimeout(resolve, 20));
    return { ...shown, replaced: !sessions.has(id), sessions: sessions.size };
  });
  assert.deepEqual(result, { closed: true, control: true, visible: true, replaced: true, sessions: 1 });
}));

test('closing or reconnecting an SFTP pane disconnects its path bar observer', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const watch = session => {
      const observer = session.remoteSide?.crumbObserver;
      const out = { observed: Boolean(observer), disconnects: 0 };
      if (observer) {
        const original = observer.disconnect.bind(observer);
        observer.disconnect = () => { out.disconnects += 1; original(); };
      }
      return out;
    };
    const first = start({ label: 'files', host: 'files' }, 'sftp', {});
    __emit({ id: first, event: 'ready' });
    await wait(50);
    const closing = watch(sessions.get(first));
    closeSession(sessions.get(first));
    const second = start({ label: 'files', host: 'files' }, 'sftp', {});
    __emit({ id: second, event: 'ready' });
    await wait(50);
    const reconnecting = watch(sessions.get(second));
    await reconnect(sessions.get(second), { force: true });
    return { closing, reconnecting };
  });
  assert.deepEqual(result, { closing: { observed: true, disconnects: 1 }, reconnecting: { observed: true, disconnects: 1 } });
}));

test('a favorites popover that is replaced or dismissed releases its document listener', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const id = start({ label: 'files', host: 'files' }, 'sftp', {});
    __emit({ id, event: 'ready' });
    await wait(50);
    const session = sessions.get(id);
    const live = new Set();
    const addListener = document.addEventListener.bind(document);
    const removeListener = document.removeEventListener.bind(document);
    document.addEventListener = (type, listener, options) => { if (type === 'pointerdown') live.add(listener); return addListener(type, listener, options); };
    document.removeEventListener = (type, listener, options) => { if (type === 'pointerdown') live.delete(listener); return removeListener(type, listener, options); };
    try {
      const favorites = () => [...session.pane.querySelectorAll('[aria-label="Favorite folders"]')].find(item => !item.closest('.local-file-panes'));
      const popovers = () => session.pane.querySelectorAll('.favorite-popover').length;
      favorites().click();
      await wait(10);
      favorites().click();
      await wait(10);
      const out = { open: popovers(), listeners: live.size };
      document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      await wait(10);
      out.afterDismiss = { open: popovers(), listeners: live.size };
      return out;
    } finally {
      document.addEventListener = addListener;
      document.removeEventListener = removeListener;
    }
  });
  assert.deepEqual(result, { open: 1, listeners: 1, afterDismiss: { open: 0, listeners: 0 } });
}));

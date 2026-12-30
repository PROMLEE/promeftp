// Pause and Stop buttons in the transfer panel must keep working while progress updates arrive for a running transfer.
// Progress events rebuild the queue every ~120 ms; a press that spans a rebuild must still reach its handler.
// The renderer runs in a headless Chromium (Playwright) against a recording bridge.
// When Playwright or its browser is not installed, these tests are skipped with that reason.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.join(__dirname, '..');
let chromium;
try { ({ chromium } = require('playwright')); } catch {}

// Records every bridge call in window.__calls; the transfer calls resolve with the queue so the page stays consistent.
function recordingBridge() {
  const defaults = { profiles: [], 'bookmark-folders': [], 'connection-history': [], snippets: [], workspaces: [], 'transfer-list': [],
    'config-aliases': [], 'config-files': [], 'terminal-triggers': [], 'keyboard-shortcuts': {}, appearance: {}, 'preferences-data': {},
    'application-info': {}, 'local-shortcuts': [], 'global-auth-rules': [], 'sftp-favorites': [], 'agent-info': {}, 'update-status': {} };
  window.__calls = [];
  // One running single-file upload, one running batch member and one queued batch member. `bytes` is the progress tick.
  window.queueSnapshot = function queueSnapshot(bytes) {
    const progress = { bytes, total: 10_000_000, speed: 1_000_000 };
    return [
      { id: 'job-run', label: 'big.bin', state: 'running', operation: 'upload', sourceName: 'Local', targetName: 'server', localPath: '/l/big.bin', remotePath: '/r/big.bin', progress },
      { id: 'batch-a', batchId: 'batch-1', batchLabel: 'Folder sync', label: 'a.txt', state: 'running', operation: 'upload', sourceName: 'Local', targetName: 'server', localPath: '/l/a.txt', remotePath: '/r/a.txt', progress: { ...progress, total: 5_000_000 } },
      { id: 'batch-b', batchId: 'batch-1', batchLabel: 'Folder sync', label: 'b.txt', state: 'queued', operation: 'upload', sourceName: 'Local', targetName: 'server', localPath: '/l/b.txt', remotePath: '/r/b.txt' },
    ];
  };

  window.promeftp = new Proxy({}, { get(_, name) {
    if (name === 'onSession') return () => {};
    if (name.startsWith('on')) return () => {};
    return (...args) => {
      window.__calls.push([name, ...args]);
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
    await page.addInitScript(recordingBridge);
    await page.goto('file://' + path.join(root, 'src/renderer/index.html'));
    // renderer.js declares its state with let, which is unreadable until the script has run to that line.
    await page.waitForFunction(() => { try { return typeof transferCollapseTimer === 'number'; } catch { return false; } });
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

// Presses the control with the mouse, and runs a progress tick between the press and the release, as a running transfer does.
async function pressAcrossProgressTick(page, selector, ticks) {
  const box = await page.locator(selector).boundingBox();
  assert.ok(box, `${selector} is on the page`);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let index = 0; index < ticks; index++) {
    await page.mouse.down();
    await page.evaluate(bytes => renderTransferQueue(queueSnapshot(bytes)), (index + 1) * 100_000);
    await page.mouse.up();
  }
}

const callsFor = (page, name) => page.evaluate(name => window.__calls.filter(call => call[0] === name), name);

test('Pause on a running transfer reaches the bridge even when progress rebuilds the queue during the press', t => withPage(t, async page => {
  await page.evaluate(() => { showTransferDrawer(); renderTransferQueue(queueSnapshot(0)); });
  await pressAcrossProgressTick(page, '[data-transfer-focus="job:job-run:pause"]', 5);
  const calls = await callsFor(page, 'transfer-control');
  assert.equal(calls.filter(call => call[1] === 'job-run' && call[2] === 'pause').length, 5, JSON.stringify(calls));
  // The rebuilds held during the presses are drawn after the last release: the bar shows the newest progress.
  await page.waitForFunction(() => transferDeferredJobs === null);
  const shown = await page.evaluate(() => document.querySelector('[data-transfer-focus="job:job-run:pause"]').closest('.transfer-row').querySelector('progress').value);
  assert.equal(shown, 500_000);
}));

test('Pause on a running batch reaches the bridge even when progress rebuilds the queue during the press', t => withPage(t, async page => {
  await page.evaluate(() => { showTransferDrawer(); renderTransferQueue(queueSnapshot(0)); });
  await pressAcrossProgressTick(page, '[data-transfer-focus="batch:batch-1:pause"]', 5);
  const calls = await callsFor(page, 'transfer-batch-control');
  assert.equal(calls.filter(call => call[1] === 'batch-1' && call[2] === 'pause').length, 5, JSON.stringify(calls));
}));

test('Stop on a running batch reaches the bridge even when progress rebuilds the queue during the press', t => withPage(t, async page => {
  await page.evaluate(() => { showTransferDrawer(); renderTransferQueue(queueSnapshot(0)); });
  await pressAcrossProgressTick(page, '[data-transfer-focus="batch:batch-1:cancel"]', 5);
  const calls = await callsFor(page, 'transfer-batch-control');
  assert.equal(calls.filter(call => call[1] === 'batch-1' && call[2] === 'cancel').length, 5, JSON.stringify(calls));
}));

test('Stop on a running transfer reaches the bridge even when progress rebuilds the queue during the press', t => withPage(t, async page => {
  await page.evaluate(() => { showTransferDrawer(); renderTransferQueue(queueSnapshot(0)); });
  await pressAcrossProgressTick(page, '[data-transfer-focus="job:job-run:cancel"]', 5);
  const calls = await callsFor(page, 'transfer-control');
  assert.equal(calls.filter(call => call[1] === 'job-run' && call[2] === 'cancel').length, 5, JSON.stringify(calls));
}));

// Counts replaceChildren calls on the queue list and on batch child lists while `run` executes.
const countQueueRebuilds = `(run) => {
  const list = byId('transfer-list');
  let rebuilds = 0;
  const original = Element.prototype.replaceChildren;
  Element.prototype.replaceChildren = function (...nodes) {
    if (this === list || this.classList.contains('transfer-children')) rebuilds += 1;
    return original.apply(this, nodes);
  };
  try { run(); } finally { Element.prototype.replaceChildren = original; }
  return rebuilds;
}`;

test('a progress tick that only moves the numbers keeps every row element in place', t => withPage(t, async page => {
  const result = await page.evaluate(countQueueRebuildsSource => {
    const countQueueRebuilds = eval('(' + countQueueRebuildsSource + ')');
    showTransferDrawer();
    renderTransferQueue(queueSnapshot(0));
    const rowsBefore = [...byId('transfer-list').querySelectorAll('.transfer-row:not(.transfer-batch-row)')];
    const rebuilds = countQueueRebuilds(() => renderTransferQueue(queueSnapshot(100_000)));
    const rowsAfter = [...byId('transfer-list').querySelectorAll('.transfer-row:not(.transfer-batch-row)')];
    return {
      rebuilds,
      sameRows: rowsBefore.length === rowsAfter.length && rowsBefore.every((row, index) => row === rowsAfter[index]),
      shown: byId('transfer-list').querySelector('[data-transfer-focus="job:job-run:pause"]').closest('.transfer-row').querySelector('progress').value,
    };
  }, countQueueRebuilds);
  assert.deepEqual(result, { rebuilds: 0, sameRows: true, shown: 100_000 });
}));

test('a queue change that removes a batch member re-attaches only the batch children', t => withPage(t, async page => {
  const result = await page.evaluate(countQueueRebuildsSource => {
    const countQueueRebuilds = eval('(' + countQueueRebuildsSource + ')');
    showTransferDrawer();
    renderTransferQueue(queueSnapshot(0));
    const withoutB = queueSnapshot(0).filter(job => job.id !== 'batch-b');
    const rebuilds = countQueueRebuilds(() => renderTransferQueue(withoutB));
    const batchRows = byId('transfer-list').querySelectorAll('.transfer-batch .transfer-children > .transfer-row').length;
    return { rebuilds, batchRows, topRows: byId('transfer-list').querySelectorAll(':scope > .transfer-row').length };
  }, countQueueRebuilds);
  assert.deepEqual(result, { rebuilds: 1, batchRows: 1, topRows: 1 });
}));

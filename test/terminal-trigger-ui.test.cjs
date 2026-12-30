// Terminal trigger editor/list UI: the "Run once per session" checkbox, the Once badge, and keeping a scoped trigger's
// scope when editing. Runs in headless Chromium (Playwright) against a stubbed window.promeftp bridge.
// When Playwright or its browser is not installed, these tests are skipped with that reason.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.join(__dirname, '..');
const { previewTrigger } = require('../src/ssh/terminal-triggers.cjs');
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
        const [triggerName, pattern, action, response, context, id, once, lineByLine] = args;
        const existing = window.__rules.find(rule => rule.id === id);
        if (existing) {
          Object.assign(existing, { name: triggerName, pattern, action, response });
          if (once) existing.once = true;
          else delete existing.once;
          if (action === 'send' && lineByLine) existing.lineByLine = true;
          else delete existing.lineByLine;
        } else {
          window.__rules.push({ id: 'new-' + (window.__rules.length + 1), name: triggerName, pattern, action, response,
            ...(once ? { once: true } : {}), ...(action === 'send' && lineByLine ? { lineByLine: true } : {}),
            ...(context?.mode === 'ssh' ? { scope } : {}) });
        }
        return Promise.resolve(null);
      }
      if (name === 'set-terminal-trigger-enabled' || name === 'remove-terminal-trigger') return Promise.resolve(null);
      if (name === 'preview-terminal-trigger') {
        window.__previewInput = args[0];
        return Promise.resolve(window.__previewResult ?? { ok: false, error: 'No preview stub result' });
      }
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
    await page.goto('file://' + path.join(root, 'src/renderer/index.html'));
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

test('the Once badge keeps a compact size for short and long trigger titles', t => withPage(t, async page => {
  await openTriggers(page, [
    { id: 'short', name: 'a', pattern: 'x', action: 'notify', response: '', once: true },
    { id: 'long', name: 'Very long trigger name '.repeat(6), pattern: 'y', action: 'notify', response: '', once: true },
  ]);
  const result = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('#terminal-trigger-rules .snippet-row')];
    const measure = row => {
      const badge = row.querySelector('.trigger-once-badge');
      const rect = badge.getBoundingClientRect();
      const rowRect = row.getBoundingClientRect();
      const style = getComputedStyle(badge);
      const range = document.createRange();
      range.selectNodeContents(badge);
      const textRects = [...range.getClientRects()].map(r => ({ width: r.width, height: r.height }));
      return {
        text: badge.textContent, width: rect.width, height: rect.height,
        left: rect.left, right: rect.right, rowLeft: rowRect.left, rowRight: rowRect.right,
        whiteSpace: style.whiteSpace, lineHeight: parseFloat(style.lineHeight),
        fontSize: parseFloat(style.fontSize), textRects,
      };
    };
    return { rows: rows.length, badges: rows.map(measure) };
  });
  assert.equal(result.rows, 2);
  const [short, long] = result.badges;
  assert.equal(short.text, 'Once');
  assert.equal(long.text, 'Once');
  assert.ok(short.width < 80, `short-title badge too wide: ${short.width}`);
  assert.ok(long.width < 80, `long-title badge too wide: ${long.width}`);
  assert.ok(Math.abs(short.width - long.width) <= 2, `badge widths differ: ${short.width} vs ${long.width}`);
  assert.ok(Math.abs(short.height - long.height) <= 2, `badge heights differ: ${short.height} vs ${long.height}`);
  for (const [label, badge] of [['short', short], ['long', long]]) {
    assert.ok(badge.height >= 16 && badge.height <= 28, `${label}-title badge height out of range: ${badge.height}`);
    assert.equal(badge.whiteSpace, 'nowrap');
    assert.equal(badge.textRects.length, 1, `${label}-title badge text wrapped: ${JSON.stringify(badge.textRects)}`);
    assert.ok(badge.textRects[0].height <= badge.lineHeight * 1.5, `${label}-title badge text is not single-line`);
    assert.ok(badge.left >= badge.rowLeft - 1, `${label}-title badge overflows row on the left`);
    assert.ok(badge.right <= badge.rowRight + 1, `${label}-title badge overflows row on the right`);
  }
}));

test('the line-by-line checkbox is send-only, persists and the trigger list shows the line-by-line badge', t => withPage(t, async page => {
  const scope = JSON.stringify(['ssh', 'box.example', '', 'alice', null, '']);
  await openTriggers(page, [
    { id: 'r1', name: 'Multi', pattern: 'ready', action: 'send', response: 'echo 1\necho 2', lineByLine: true, scope },
    { id: 'r2', name: 'Notice', pattern: 'done', action: 'notify', response: '' },
  ]);
  const result = await page.evaluate(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const form = document.getElementById('terminal-trigger-form');
    const rows = () => [...document.querySelectorAll('#terminal-trigger-rules .snippet-row')];
    const badges = () => rows().map(row => row.querySelector('.trigger-line-badge')?.textContent ?? null);
    const initialBadges = badges();
    const hasCheckbox = Boolean(form.querySelector('input[type="checkbox"][name="lineByLine"]'));
    const label = form.querySelector('.trigger-send-only')?.textContent.replace(/\s+/g, ' ').trim();
    rows()[0].querySelector('button[aria-label="Edit trigger"]').click();
    await wait(20);
    const editChecked = form.elements.lineByLine.checked;
    const sendVisible = !form.querySelector('.trigger-send-only').hidden;
    form.elements.action.value = 'notify';
    form.elements.action.dispatchEvent(new Event('change', { bubbles: true }));
    const notifyHidden = form.querySelector('.trigger-send-only').hidden;
    const notifyCleared = form.elements.lineByLine.checked;
    form.elements.action.value = 'send';
    form.elements.action.dispatchEvent(new Event('change', { bubbles: true }));
    const sendShownAgain = !form.querySelector('.trigger-send-only').hidden;
    form.elements.lineByLine.checked = true;
    form.requestSubmit();
    for (let i = 0; i < 50 && document.getElementById('terminal-trigger-editor').open; i++) await wait(10);
    await wait(20);
    const editSaveArgs = window.__calls.filter(call => call.name === 'save-terminal-trigger').at(-1)?.args;

    document.getElementById('new-terminal-trigger').click();
    await wait(20);
    const newDefault = form.elements.lineByLine.checked;
    const newHidden = form.querySelector('.trigger-send-only').hidden;
    form.elements.name.value = 'New send';
    form.elements.pattern.value = 'build';
    form.elements.action.value = 'send';
    form.elements.action.dispatchEvent(new Event('change', { bubbles: true }));
    form.elements.response.value = 'echo hi';
    form.elements.lineByLine.checked = true;
    form.requestSubmit();
    for (let i = 0; i < 50 && document.getElementById('terminal-trigger-editor').open; i++) await wait(10);
    await wait(20);
    const newSaveArgs = window.__calls.filter(call => call.name === 'save-terminal-trigger').at(-1)?.args;

    rows()[1].querySelector('button[aria-label="Edit trigger"]').click();
    await wait(20);
    const notifyChecked = form.elements.lineByLine.checked;
    form.requestSubmit();
    for (let i = 0; i < 50 && document.getElementById('terminal-trigger-editor').open; i++) await wait(10);
    await wait(20);
    const notifySaveArgs = window.__calls.filter(call => call.name === 'save-terminal-trigger').at(-1)?.args;
    return { initialBadges, hasCheckbox, label, editChecked, sendVisible, notifyHidden, notifyCleared, sendShownAgain,
      editSaveArgs, newDefault, newHidden, newSaveArgs, notifyChecked, notifySaveArgs, finalBadges: badges() };
  });
  assert.deepEqual(result.initialBadges, ['Line by line', null]);
  assert.equal(result.hasCheckbox, true);
  assert.equal(result.label, 'Send line by line');
  assert.equal(result.editChecked, true);
  assert.equal(result.sendVisible, true);
  assert.equal(result.notifyHidden, true);
  assert.equal(result.notifyCleared, false);
  assert.equal(result.sendShownAgain, true);
  assert.equal(result.editSaveArgs[0], 'Multi');
  assert.equal(result.editSaveArgs[2], 'send');
  assert.equal(result.editSaveArgs[5], 'r1');
  assert.equal(result.editSaveArgs[7], true);
  assert.equal(result.newDefault, false);
  assert.equal(result.newHidden, true);
  assert.equal(result.newSaveArgs[0], 'New send');
  assert.equal(result.newSaveArgs[2], 'send');
  assert.equal(result.newSaveArgs[7], true);
  assert.equal(result.notifyChecked, false);
  assert.equal(result.notifySaveArgs[2], 'notify');
  assert.equal(result.notifySaveArgs[7], false);
  assert.deepEqual(result.finalBadges, ['Line by line', null, 'Line by line']);
}));

test('the line-by-line badge keeps a compact size for short and long trigger titles', t => withPage(t, async page => {
  await openTriggers(page, [
    { id: 'short', name: 'a', pattern: 'x', action: 'send', response: 'echo 1', lineByLine: true, once: true },
    { id: 'long', name: 'Very long trigger name '.repeat(6), pattern: 'y', action: 'send', response: 'echo 1', lineByLine: true, once: true },
  ]);
  const result = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('#terminal-trigger-rules .snippet-row')];
    const measure = row => {
      const badge = row.querySelector('.trigger-line-badge');
      const rect = badge.getBoundingClientRect();
      const rowRect = row.getBoundingClientRect();
      const style = getComputedStyle(badge);
      const range = document.createRange();
      range.selectNodeContents(badge);
      const textRects = [...range.getClientRects()].map(r => ({ width: r.width, height: r.height }));
      return {
        text: badge.textContent, width: rect.width, height: rect.height,
        left: rect.left, right: rect.right, rowLeft: rowRect.left, rowRight: rowRect.right,
        whiteSpace: style.whiteSpace, lineHeight: parseFloat(style.lineHeight),
        fontSize: parseFloat(style.fontSize), textRects,
      };
    };
    return { rows: rows.length, badges: rows.map(measure) };
  });
  assert.equal(result.rows, 2);
  const [short, long] = result.badges;
  assert.equal(short.text, 'Line by line');
  assert.equal(long.text, 'Line by line');
  assert.ok(short.width < 110, `short-title badge too wide: ${short.width}`);
  assert.ok(long.width < 110, `long-title badge too wide: ${long.width}`);
  assert.ok(Math.abs(short.width - long.width) <= 2, `badge widths differ: ${short.width} vs ${long.width}`);
  assert.ok(Math.abs(short.height - long.height) <= 2, `badge heights differ: ${short.height} vs ${long.height}`);
  for (const [label, badge] of [['short', short], ['long', long]]) {
    assert.ok(badge.height >= 16 && badge.height <= 28, `${label}-title badge height out of range: ${badge.height}`);
    assert.equal(badge.whiteSpace, 'nowrap');
    assert.equal(badge.textRects.length, 1, `${label}-title badge text wrapped: ${JSON.stringify(badge.textRects)}`);
    assert.ok(badge.textRects[0].height <= badge.lineHeight * 1.5, `${label}-title badge text is not single-line`);
    assert.ok(badge.left >= badge.rowLeft - 1, `${label}-title badge overflows row on the left`);
    assert.ok(badge.right <= badge.rowRight + 1, `${label}-title badge overflows row on the right`);
  }
}));

test('the trigger editor preview runs a dry-run and shows matches, once skips and exact send payload', t => withPage(t, async page => {
  await openTriggers(page, [
    { id: 'r1', name: 'Auto TMOUT', pattern: 'Last login:', action: 'send', response: 'TMOUT=0', once: true },
  ]);
  const sample = 'welcome 😀\n---\nLast login: ok\n---\nLast login: again\n';
  const expected = previewTrigger({ pattern: 'Last login:', action: 'send', response: 'TMOUT=0', once: true, lineByLine: false },
    sample.split(/\r?\n---\r?\n/));
  const result = await page.evaluate(async ({ sample, expected }) => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    window.__previewResult = expected;
    document.querySelector('#terminal-trigger-rules button[aria-label="Edit trigger"]').click();
    await wait(20);
    const panel = document.querySelector('#terminal-trigger-editor details.trigger-preview-panel');
    const summary = panel.querySelector('summary');
    const sampleField = document.getElementById('trigger-preview-sample');
    const chunkBox = document.getElementById('trigger-preview-chunks');
    const run = document.getElementById('run-trigger-preview');
    panel.open = true;
    sampleField.value = sample;
    chunkBox.checked = true;
    const hiddenBefore = document.getElementById('trigger-preview-result').hidden;
    const inputCallsBefore = window.__calls.filter(call => call.name === 'input').length;
    run.click();
    await wait(30);
    const box = document.getElementById('trigger-preview-result');
    const afterEdit = { text: box.textContent, hidden: box.hidden, isError: box.classList.contains('is-error') };
    document.getElementById('cancel-trigger-editor').click();
    await wait(10);
    window.__previewResult = { ok: false, error: 'invalid regex: missing )' };
    document.querySelector('#terminal-trigger-rules button[aria-label="Edit trigger"]').click();
    await wait(20);
    const clearedOnOpen = { text: box.textContent, hidden: box.hidden };
    document.getElementById('run-trigger-preview').click();
    await wait(30);
    const errorRender = { text: box.textContent, isError: box.classList.contains('is-error'), color: getComputedStyle(box).color };
    return {
      summaryText: summary.textContent.trim(), placeholder: sampleField.getAttribute('placeholder'),
      runText: run.textContent.trim(), hiddenBefore, inputCallsBefore, previewInput: window.__previewInput,
      afterEdit, clearedOnOpen, errorRender,
      inputCallsAfter: window.__calls.filter(call => call.name === 'input').length,
    };
  }, { sample, expected });
  assert.equal(result.summaryText, 'Preview with sample output');
  assert.equal(result.placeholder, 'Paste sample terminal output…');
  assert.equal(result.runText, 'Run preview');
  assert.equal(result.hiddenBefore, true);
  assert.equal(result.inputCallsBefore, 0);
  assert.equal(result.previewInput.pattern, 'Last login:');
  assert.equal(result.previewInput.action, 'send');
  assert.equal(result.previewInput.response, 'TMOUT=0');
  assert.equal(result.previewInput.once, true);
  assert.equal(result.previewInput.lineByLine, false);
  assert.equal(result.previewInput.sample, sample);
  assert.equal(result.previewInput.splitChunks, true);
  assert.equal(result.afterEdit.hidden, false);
  assert.equal(result.afterEdit.isError, false);
  assert.match(result.afterEdit.text, /Matched 2 times/);
  assert.match(result.afterEdit.text, /Would fire 1 time/);
  assert.match(result.afterEdit.text, /1 skipped \(once\)/);
  assert.ok(result.afterEdit.text.includes('Last login: ok'));
  assert.ok(result.afterEdit.text.includes('Last login: again'));
  assert.ok(result.afterEdit.text.includes('Single write: "TMOUT=0\\r"'));
  assert.equal(result.clearedOnOpen.text, '');
  assert.equal(result.clearedOnOpen.hidden, true);
  assert.ok(result.errorRender.text.includes('invalid regex: missing )'));
  assert.equal(result.errorRender.isError, true);
  assert.notEqual(result.errorRender.color, 'rgb(37, 38, 38)');
  assert.equal(result.inputCallsAfter, 0, 'preview never sends terminal input');
}));

test('the trigger preview shows line-by-line writes and notify sends no text', t => withPage(t, async page => {
  await openTriggers(page, [
    { id: 'r1', name: 'Multi', pattern: 'ready', action: 'send', response: 'echo 1\necho 2', lineByLine: true },
    { id: 'r2', name: 'Notice', pattern: 'done', action: 'notify', response: '' },
  ]);
  const sendExpected = previewTrigger({ pattern: 'ready', action: 'send', response: 'echo 1\necho 2', lineByLine: true }, 'ready\n');
  const notifyExpected = previewTrigger({ pattern: 'done', action: 'notify', response: '' }, 'done\n');
  const result = await page.evaluate(async ({ sendExpected, notifyExpected }) => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const rows = () => [...document.querySelectorAll('#terminal-trigger-rules .snippet-row')];
    const box = document.getElementById('trigger-preview-result');
    const runWith = async (rowIndex, expected) => {
      window.__previewResult = expected;
      rows()[rowIndex].querySelector('button[aria-label="Edit trigger"]').click();
      await wait(20);
      document.querySelector('#terminal-trigger-editor details.trigger-preview-panel').open = true;
      document.getElementById('trigger-preview-sample').value = 'ready\ndone\n';
      document.getElementById('run-trigger-preview').click();
      await wait(30);
      const text = box.textContent;
      document.getElementById('cancel-trigger-editor').click();
      await wait(10);
      return text;
    };
    const sendText = await runWith(0, sendExpected);
    const notifyText = await runWith(1, notifyExpected);
    return { sendText, notifyText, lineByLineCalls: window.__calls.filter(call => call.name === 'preview-terminal-trigger').length };
  }, { sendExpected, notifyExpected });
  assert.ok(result.sendText.includes('2 lines (150 ms apart): 1. "echo 1\\r" 2. "echo 2\\r"'), result.sendText);
  assert.ok(result.notifyText.includes('No text will be sent.'), result.notifyText);
  assert.equal(result.lineByLineCalls, 2);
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

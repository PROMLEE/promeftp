// Unified workspace and tab colors: canvas color normalization, main-process color clearing, and live bidirectional
// sync between saved workspaces, tab-bar workspace groups, tab accents and in-tab header tints.
// The renderer tests run in headless Chromium (Playwright) against a stubbed window.promeftp bridge.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const rules = require('../src/main/state-rules.cjs');

const root = path.join(__dirname, '..');
let chromium;
try { ({ chromium } = require('playwright')); } catch {}

// Pure main-process rules first: these run even without Playwright.
test('workspacePaneColor accepts preset names case-insensitively and #rrggbb, dropping malformed values', () => {
  assert.equal(rules.workspacePaneColor(' Blue '), '#559cf2');
  assert.equal(rules.workspacePaneColor('TEAL'), '#32a995');
  assert.equal(rules.workspacePaneColor('#A1B2C3'), '#a1b2c3');
  assert.equal(rules.workspacePaneColor(' #ff0000 '), '#ff0000');
  for (const value of ['', '   ', '#fff', '#12345g', 'not-a-color', 'grape', 12, null, undefined]) {
    assert.equal(rules.workspacePaneColor(value), '', String(value));
  }
});

test('mergeWorkspaceUpdate clears a stale saved workspace color when the captured layout has none', () => {
  const existing = { id: 'w1', name: 'Work', color: '#ff0000', autoUpdate: true, folder: 'Prod', panes: [{ tree: 0, name: 'Old' }] };
  const tabs = [{ mode: 'local', input: { label: 'Local Shell' }, group: '', local: '', remote: '' }];
  const panes = [{ name: 'Work', group: 'Work', groupColor: '', color: '', tree: 0, focus: 0 }];
  const cleared = rules.mergeWorkspaceUpdate(existing, { tabs, panes, active: 0, pinned: null, ratio: 0.5 });
  assert.equal(Object.hasOwn(cleared, 'color'), false);
  assert.equal(cleared.id, 'w1');
  assert.equal(cleared.name, 'Work');
  assert.equal(cleared.autoUpdate, true);
  assert.equal(cleared.folder, 'Prod');
  assert.deepEqual(cleared.panes, panes);
  const recolored = rules.mergeWorkspaceUpdate(existing, { tabs, panes, color: '#00ff00', active: 0, pinned: null, ratio: 0.5 });
  assert.equal(recolored.color, '#00ff00');
  const withoutPanes = rules.mergeWorkspaceUpdate({ ...existing, panes }, { tabs, active: 0, pinned: null, ratio: 0.5 });
  assert.equal(Object.hasOwn(withoutPanes, 'panes'), false);
  assert.equal(Object.hasOwn(withoutPanes, 'color'), false);
});

test('main.cjs sanitizes pane colors and merges update-workspace and autosave-workspace through mergeWorkspaceUpdate', () => {
  const main = fs.readFileSync(path.join(root, 'src/main/main.cjs'), 'utf8');
  assert.match(main, /groupColor: stateRules\.workspacePaneColor\(item\.groupColor\), color: stateRules\.workspacePaneColor\(item\.color\)/);
  assert.ok((main.match(/stateRules\.mergeWorkspaceUpdate\(/g) || []).length >= 2);
});

test('main.cjs preserves colorOverride on panes and clears pane groupColor with set-workspace-color', () => {
  const main = fs.readFileSync(path.join(root, 'src/main/main.cjs'), 'utf8');
  assert.match(main, /if \(item\.colorOverride === true && entry\.color\) entry\.colorOverride = true;/);
  assert.match(main, /if \(color\) saved\.color = color;\s*\n\s*else \{\s*\n\s*delete saved\.color;\s*\n\s*for \(const pane of saved\.panes \|\| \[\]\) delete pane\.groupColor;/);
});

test('style.css gives unified workspace and tab colors restrained tints and a clear active tab in both themes', () => {
  const styles = fs.readFileSync(path.join(root, 'src/renderer/style.css'), 'utf8');
  // Sidebar saved workspace rows keep the crisp 3px bar with a soft 4% tint (9% on hover).
  assert.match(styles, /\.workspace-sidebar-row\[data-color\], \.workspace-manager-row\[data-color\] \{\s*\n\s*box-shadow: inset 3px 0 0 var\(--workspace-color\);\s*\n\s*background: color-mix\(in srgb, var\(--workspace-color\) 4%, transparent\);/);
  assert.match(styles, /\.workspace-sidebar-row\[data-color\]:hover:not\(\.order-drop-target\), \.workspace-manager-row\[data-color\]:hover \{ background: color-mix\(in srgb, var\(--workspace-color\) 9%, var\(--hover\)\); \}/);
  // Named groups keep the colored label and 5px dot, with a softer border and 4% background.
  assert.match(styles, /\.tab-group\.named \{[^}]*border: 1px solid color-mix\(in srgb, var\(--group-color, var\(--accent\)\) 24%, var\(--line\)\);[^}]*background: color-mix\(in srgb, var\(--group-color, var\(--accent\)\) 4%, var\(--chrome\)\);/);
  assert.match(styles, /\.tab-group-label::before \{ content: ''; width: 5px; height: 5px; border-radius: 50%; background: currentColor; \}/);
  // Inactive tabs keep a subtle 2px bottom bar and 3% tint; manual overrides get a clearer 3px bar.
  assert.match(styles, /\.tab \{\s*\n\s*min-width: 0; border-radius: var\(--radius-sm\); color: var\(--muted\);\s*\n\s*background: color-mix\(in srgb, var\(--tab-color, transparent\) 3%, transparent\);\s*\n\s*box-shadow: inset 0 -2px var\(--tab-color, transparent\); cursor: grab;/);
  assert.match(styles, /\.tab\[data-color-override="true"\]:not\(\.active\) \{ box-shadow: inset 0 -3px var\(--tab-color, transparent\); \}/);
  // Active tabs use selection + 10% color, bold type and a theme-aware accent/ink ring in light and dark themes.
  assert.match(styles, /\.tab-group\.named \.tab\.active \{ background: color-mix\(in srgb, var\(--tab-color, var\(--group-color, var\(--accent\)\)\) 10%, var\(--selection\)\); \}/);
  assert.match(styles, /\.tab\.active \{\s*\n\s*background: color-mix\(in srgb, var\(--tab-color, var\(--accent\)\) 10%, var\(--selection\)\); color: var\(--ink\); font-weight: 600;\s*\n\s*box-shadow: inset 0 -2px var\(--tab-color, var\(--accent\)\), 0 0 0 1px color-mix\(in srgb, var\(--accent\) 65%, var\(--ink\)\);/);
  assert.match(styles, /@media \(prefers-color-scheme: dark\) \{\s*\n\s*\.tab\.active \{\s*\n\s*background: color-mix\(in srgb, var\(--tab-color, var\(--accent\)\) 10%, var\(--selection\)\);\s*\n\s*box-shadow: inset 0 -2px var\(--tab-color, var\(--accent\)\), 0 0 0 1px color-mix\(in srgb, var\(--accent\) 75%, var\(--ink\)\);\s*\n\s*\}\s*\n\}/);
  // In-tab headers are a subtle 9% light / 10% dark echo with a 1.5px bottom accent.
  assert.match(styles, /\.session-tools \{[^}]*background: color-mix\(in srgb, var\(--pane-tint, transparent\) 9%, var\(--terminal\)\);\s*\n\s*box-shadow: inset 0 -1\.5px 0 color-mix\(in srgb, var\(--pane-tint, transparent\) 55%, transparent\);/);
  assert.match(styles, /@media \(prefers-color-scheme: dark\) \{\s*\n\s*\.session-tools \{ background: color-mix\(in srgb, var\(--pane-tint, transparent\) 10%, var\(--terminal\)\); \}\s*\n\}/);
  assert.match(styles, /\.file-heading \{[^}]*background: color-mix\(in srgb, var\(--pane-tint, transparent\) 9%, var\(--paper\)\);\s*\n\s*box-shadow: inset 0 -1\.5px 0 color-mix\(in srgb, var\(--pane-tint, transparent\) 55%, transparent\);/);
  assert.match(styles, /@media \(prefers-color-scheme: dark\) \{\s*\n\s*\.file-heading \{ background: color-mix\(in srgb, var\(--pane-tint, transparent\) 10%, var\(--paper\)\); \}\s*\n\}/);
});

function stubBridge() {
  const defaults = { profiles: [], 'bookmark-folders': [], 'connection-history': [], snippets: [], workspaces: [], 'workspace-folders': [],
    'transfer-list': [], 'config-aliases': [], 'config-files': [], 'terminal-triggers': [], 'keyboard-shortcuts': {}, appearance: {},
    'preferences-data': {}, 'application-info': {}, 'global-auth-rules': [], 'sftp-favorites': [], 'agent-info': {}, 'update-status': {} };
  window.__calls = [];
  window.__menus = [];
  window.__pick = null;
  window.__replies = {};
  window.__workspaceList = [];
  let onSession = () => {};
  window.__emit = payload => onSession(payload);
  window.promeftp = new Proxy({}, { get(_, name) {
    if (name === 'onSession') return callback => { onSession = callback; };
    if (name === 'onRestoreTabs') return callback => { window.__restore = callback; };
    if (name.startsWith('on')) return () => {};
    return (...args) => {
      window.__calls.push({ name, args });
      if (name === 'context-menu') {
        window.__menus.push(args[0]);
        const label = window.__pick;
        window.__pick = null;
        const item = label && args[0].find(entry => entry && entry.label === label);
        return Promise.resolve(item ? item.id : null);
      }
      if (name === 'workspaces') return Promise.resolve(window.__workspaceList || []);
      if (window.__replies && Object.hasOwn(window.__replies, name)) {
        const reply = window.__replies[name];
        return Promise.resolve(typeof reply === 'function' ? reply(...args) : reply);
      }
      if (name === 'set-workspace-color') {
        if (window.__failColor) return Promise.reject(Error('save failed'));
        const saved = (window.__workspaceList || []).find(item => item.id === args[0]);
        if (saved) {
          if (args[1]) saved.color = args[1];
          else {
            delete saved.color;
            for (const pane of saved.panes || []) delete pane.groupColor;
          }
        }
        return Promise.resolve(true);
      }
      if (name === 'open-tabs-window') return Promise.resolve(true);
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
    await page.waitForFunction(() => typeof restoreWorkspace === 'function' && typeof applyWorkspaceGroupColor === 'function');
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

const savedWorkspace = (overrides = {}) => ({
  id: 'w1', name: 'Work', ratio: 0.5, active: 0, color: '#ef626b',
  tabs: [{ mode: 'local', input: { label: 'Local Shell' }, group: '' }, { mode: 'local', input: { label: 'Local Shell' }, group: '' }],
  panes: [
    { name: 'One', group: '', groupColor: '', color: '', tree: 0, focus: 0 },
    { name: 'Two', group: '', groupColor: '', color: '', tree: 1, focus: 1 },
  ],
  ...overrides,
});

test('validColor trims and canonicalizes presets and hex, and the swatch dialog highlights the same color for every spelling', t => withPage(t, async page => {
  const values = await page.evaluate(() => ({
    preset: validColor(' RED '), presetLowerCase: validColor('red'), hexLower: validColor('#ef626b'), hexUpper: validColor('#EF626B'),
    hexTrim: validColor(' #AaBbCc '), invalid: validColor('not-a-color'), empty: validColor(''), notString: validColor(12),
  }));
  assert.deepEqual(values, {
    preset: '#ef626b', presetLowerCase: '#ef626b', hexLower: '#ef626b', hexUpper: '#ef626b',
    hexTrim: '#aabbcc', invalid: '', empty: '', notString: '',
  });
  for (const current of ['#EF626B', 'red', 'RED', '#ef626b']) {
    await page.evaluate(value => {
      window.__picked = 'pending';
      pickSwatchColor(value, { title: 'Color', allowDefault: true }).then(picked => { window.__picked = picked; });
    }, current);
    await page.waitForSelector('.swatch-color-dialog[open]');
    const pressed = await page.evaluate(() => [...document.querySelectorAll('.swatch-color-dialog[open] .swatch-option[aria-pressed="true"]')]
      .map(swatch => swatch.getAttribute('aria-label')));
    assert.deepEqual(pressed, ['Red'], current);
    await page.evaluate(() => document.querySelector('.swatch-color-dialog[open] .swatch-option-default').click());
    await page.waitForFunction(() => window.__picked !== 'pending' && !document.querySelector('.swatch-color-dialog'));
    assert.equal(await page.evaluate(() => window.__picked), '');
  }
}));

test('recoloring or clearing a saved workspace recolors linked open groups and tabs live', t => withPage(t, async page => {
  const result = await page.evaluate(async workspace => {
    window.__workspaceList = [workspace];
    await renderWorkspaces(byId('sidebar-workspace-list'));
    restoreWorkspace(window.__workspaceList[0]);
    const snapshot = () => ({
      groupColors: tabRecords.map(tab => tab.groupColor),
      manualColors: tabRecords.map(tab => tab.color),
      tabColors: tabRecords.map(tab => tab.element.style.getPropertyValue('--tab-color')),
      paneTints: tabRecords.map(tab => tab.root.style.getPropertyValue('--pane-tint')),
      groupColor: document.querySelector('.tab-group.named')?.style.getPropertyValue('--group-color'),
      rowColor: document.querySelector('#sidebar-workspace-list .workspace-sidebar-row')?.dataset.color || '',
      captureColor: captureWorkspace(new Set(tabRecords.map(tab => tab.element))).layout.color ?? null,
    });
    const initial = snapshot();
    tabRecords[0].color = '#123456';
    syncTabColor(tabRecords[0]);
    const manual = snapshot();
    await setWorkspaceColor(window.__workspaceList[0], '#00ff00');
    const recolored = snapshot();
    await setWorkspaceColor(window.__workspaceList[0], '');
    const cleared = snapshot();
    return { initial, manual, recolored, cleared };
  }, savedWorkspace());
  assert.deepEqual(result.initial, {
    groupColors: ['#ef626b', '#ef626b'], manualColors: ['', ''], tabColors: ['#ef626b', '#ef626b'],
    paneTints: ['#ef626b', '#ef626b'], groupColor: '#ef626b', rowColor: '#ef626b', captureColor: '#ef626b',
  });
  assert.deepEqual(result.manual, {
    groupColors: ['#ef626b', '#ef626b'], manualColors: ['#123456', ''], tabColors: ['#123456', '#ef626b'],
    paneTints: ['#123456', '#ef626b'], groupColor: '#ef626b', rowColor: '#ef626b', captureColor: '#ef626b',
  });
  assert.deepEqual(result.recolored, {
    groupColors: ['#00ff00', '#00ff00'], manualColors: ['', ''], tabColors: ['#00ff00', '#00ff00'],
    paneTints: ['#00ff00', '#00ff00'], groupColor: '#00ff00', rowColor: '#00ff00', captureColor: '#00ff00',
  });
  assert.deepEqual(result.cleared, {
    groupColors: ['', ''], manualColors: ['', ''], tabColors: ['', ''],
    paneTints: ['', ''], groupColor: 'var(--accent)', rowColor: '', captureColor: null,
  });
}));

test('Workspace Color from the tab strip group updates the linked saved workspace and unifies its tabs', t => withPage(t, async page => {
  const result = await page.evaluate(async workspace => {
    window.__workspaceList = [workspace];
    await renderWorkspaces(byId('sidebar-workspace-list'));
    restoreWorkspace(window.__workspaceList[0]);
    tabRecords[0].color = '#123456';
    syncTabColor(tabRecords[0]);
    window.__pick = 'Workspace Color…';
    document.querySelector('.tab-group-label').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 100 && !document.querySelector('.swatch-color-dialog[open]'); i++) await new Promise(resolve => setTimeout(resolve, 5));
    const dialog = document.querySelector('.swatch-color-dialog[open]');
    const pressed = [...dialog.querySelectorAll('.swatch-option[aria-pressed="true"]')].map(swatch => swatch.getAttribute('aria-label'));
    [...dialog.querySelectorAll('.swatch-option')].find(swatch => swatch.getAttribute('aria-label') === 'Blue').click();
    for (let i = 0; i < 100 && !window.__calls.some(call => call.name === 'set-workspace-color'); i++) await new Promise(resolve => setTimeout(resolve, 5));
    await new Promise(resolve => setTimeout(resolve, 20));
    return {
      pressed,
      calls: window.__calls.filter(call => call.name === 'set-workspace-color').map(call => call.args),
      savedColor: window.__workspaceList[0].color,
      groupColors: tabRecords.map(tab => tab.groupColor),
      manualColors: tabRecords.map(tab => tab.color),
      tabColors: tabRecords.map(tab => tab.element.style.getPropertyValue('--tab-color')),
      paneTints: tabRecords.map(tab => tab.root.style.getPropertyValue('--pane-tint')),
      groupColor: document.querySelector('.tab-group.named').style.getPropertyValue('--group-color'),
      rowColor: document.querySelector('#sidebar-workspace-list .workspace-sidebar-row')?.dataset.color || '',
    };
  }, savedWorkspace({ color: '#ef626b' }));
  assert.deepEqual(result.pressed, ['Red']);
  assert.deepEqual(result.calls, [['w1', '#559cf2']]);
  assert.equal(result.savedColor, '#559cf2');
  assert.deepEqual(result.groupColors, ['blue', 'blue']);
  assert.deepEqual(result.manualColors, ['', '']);
  assert.deepEqual(result.tabColors, ['#559cf2', '#559cf2']);
  assert.deepEqual(result.paneTints, ['#559cf2', '#559cf2']);
  assert.equal(result.groupColor, '#559cf2');
  assert.equal(result.rowColor, '#559cf2');
}));

test('manual Tab Color overrides a workspace color, Default reverts to it, and a workspace recolor re-unifies', t => withPage(t, async page => {
  const result = await page.evaluate(async workspace => {
    window.__workspaceList = [workspace];
    await renderWorkspaces(byId('sidebar-workspace-list'));
    restoreWorkspace(window.__workspaceList[0]);
    const snapshot = () => ({
      color: tabRecords[0].color,
      tab: tabRecords[0].element.style.getPropertyValue('--tab-color'),
      pane: tabRecords[0].root.style.getPropertyValue('--pane-tint'),
    });
    const pickTabColor = async label => {
      window.__pick = 'Tab Color…';
      tabRecords[0].element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      for (let i = 0; i < 100 && !document.querySelector('.swatch-color-dialog[open]'); i++) await new Promise(resolve => setTimeout(resolve, 5));
      const dialog = document.querySelector('.swatch-color-dialog[open]');
      const pressed = [...dialog.querySelectorAll('.swatch-option[aria-pressed="true"]')].map(swatch => swatch.getAttribute('aria-label'));
      [...dialog.querySelectorAll('.swatch-option')].find(swatch => swatch.getAttribute('aria-label') === label).click();
      for (let i = 0; i < 100 && document.querySelector('.swatch-color-dialog'); i++) await new Promise(resolve => setTimeout(resolve, 5));
      await new Promise(resolve => setTimeout(resolve, 5));
      return pressed;
    };
    const inherited = snapshot();
    const firstPressed = await pickTabColor('Blue');
    const overridden = {
      ...snapshot(),
      siblingTab: tabRecords[1].element.style.getPropertyValue('--tab-color'),
      siblingPane: tabRecords[1].root.style.getPropertyValue('--pane-tint'),
      groupColor: document.querySelector('.tab-group.named').style.getPropertyValue('--group-color'),
    };
    const secondPressed = await pickTabColor('Default');
    const reverted = snapshot();
    await pickTabColor('Blue');
    await setWorkspaceColor(window.__workspaceList[0], '#00ff00');
    const reunified = {
      colors: tabRecords.map(tab => tab.color),
      groupColors: tabRecords.map(tab => tab.groupColor),
      tabs: tabRecords.map(tab => tab.element.style.getPropertyValue('--tab-color')),
      panes: tabRecords.map(tab => tab.root.style.getPropertyValue('--pane-tint')),
    };
    return { inherited, firstPressed, overridden, secondPressed, reverted, reunified };
  }, savedWorkspace({ color: '#ef626b' }));
  assert.deepEqual(result.inherited, { color: '', tab: '#ef626b', pane: '#ef626b' });
  assert.deepEqual(result.firstPressed, ['Red']);
  assert.deepEqual(result.overridden, {
    color: 'blue', tab: '#559cf2', pane: '#559cf2', siblingTab: '#ef626b', siblingPane: '#ef626b', groupColor: '#ef626b',
  });
  assert.deepEqual(result.secondPressed, ['Blue']);
  assert.deepEqual(result.reverted, { color: '', tab: '#ef626b', pane: '#ef626b' });
  assert.deepEqual(result.reunified, {
    colors: ['', ''], groupColors: ['#00ff00', '#00ff00'],
    tabs: ['#00ff00', '#00ff00'], panes: ['#00ff00', '#00ff00'],
  });
}));

test('tabs added under a workspace filter or moved with Set Workspace inherit the workspace color', t => withPage(t, async page => {
  const result = await page.evaluate(async workspace => {
    window.__workspaceList = [workspace];
    await renderWorkspaces(byId('sidebar-workspace-list'));
    restoreWorkspace(window.__workspaceList[0]);
    selectedTabGroup = 'Work';
    const addedId = start({ label: 'Added' }, 'local', {});
    await new Promise(resolve => setTimeout(resolve, 5));
    const added = sessions.get(addedId).tabRecord;
    const filtered = {
      group: added.group, groupColor: added.groupColor, color: added.color,
      tab: added.element.style.getPropertyValue('--tab-color'), pane: added.root.style.getPropertyValue('--pane-tint'),
    };
    selectedTabGroup = '*';
    const soloId = start({ label: 'Solo' }, 'local', {});
    await new Promise(resolve => setTimeout(resolve, 5));
    const solo = sessions.get(soloId).tabRecord;
    solo.color = '#123456';
    syncTabColor(solo);
    const before = solo.element.style.getPropertyValue('--tab-color');
    window.__pick = 'Set Workspace…';
    askName = async () => 'Work';
    solo.element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 100 && solo.group !== 'Work'; i++) await new Promise(resolve => setTimeout(resolve, 5));
    const moved = {
      group: solo.group, groupColor: solo.groupColor, color: solo.color,
      tab: solo.element.style.getPropertyValue('--tab-color'), pane: solo.root.style.getPropertyValue('--pane-tint'),
    };
    return { filtered, before, moved };
  }, savedWorkspace());
  assert.deepEqual(result.filtered, { group: 'Work', groupColor: '#ef626b', color: '', tab: '#ef626b', pane: '#ef626b' });
  assert.equal(result.before, '#123456');
  assert.deepEqual(result.moved, { group: 'Work', groupColor: '#ef626b', color: '', tab: '#ef626b', pane: '#ef626b' });
}));

test('dragging a tab into a group inherits its color; dropping two ungrouped tabs together keeps an initial color', t => withPage(t, async page => {
  const result = await page.evaluate(async workspace => {
    window.__workspaceList = [workspace];
    await renderWorkspaces(byId('sidebar-workspace-list'));
    restoreWorkspace(window.__workspaceList[0]);
    const workRecords = [...tabRecords];
    const dropOn = (sourceRecord, targetRecord, edge) => {
      const rect = targetRecord.element.getBoundingClientRect();
      const x = edge === 'left' ? rect.left + rect.width * 0.1 : rect.left + rect.width * 0.5;
      draggedTab = { tab: sourceRecord };
      targetRecord.element.dispatchEvent(new MouseEvent('drop', {
        bubbles: true, cancelable: true, clientX: x, clientY: rect.top + rect.height * 0.5,
      }));
    };
    const joinId = start({ label: 'Join' }, 'local', {});
    await new Promise(resolve => setTimeout(resolve, 5));
    const join = sessions.get(joinId).tabRecord;
    join.color = '#123456';
    syncTabColor(join);
    dropOn(join, workRecords[0], 'middle');
    const joined = {
      group: join.group, groupColor: join.groupColor, color: join.color,
      tab: join.element.style.getPropertyValue('--tab-color'), pane: join.root.style.getPropertyValue('--pane-tint'),
    };
    const edgeId = start({ label: 'Edge' }, 'local', {});
    await new Promise(resolve => setTimeout(resolve, 5));
    const edge = sessions.get(edgeId).tabRecord;
    edge.color = '#123456';
    syncTabColor(edge);
    dropOn(edge, workRecords[1], 'left');
    const edged = {
      group: edge.group, groupColor: edge.groupColor, color: edge.color,
      tab: edge.element.style.getPropertyValue('--tab-color'), pane: edge.root.style.getPropertyValue('--pane-tint'),
    };
    // Two ungrouped tabs: dropping one onto the other creates a new colored workspace from the target/source color.
    const targetId = start({ label: 'Target' }, 'local', {});
    const sourceId = start({ label: 'Source' }, 'local', {});
    await new Promise(resolve => setTimeout(resolve, 5));
    const target = sessions.get(targetId).tabRecord;
    const source = sessions.get(sourceId).tabRecord;
    target.color = 'red';
    source.color = 'blue';
    syncTabColor(target);
    syncTabColor(source);
    dropOn(source, target, 'middle');
    const created = {
      target: { group: target.group, groupColor: target.groupColor, color: target.color, tab: target.element.style.getPropertyValue('--tab-color'), pane: target.root.style.getPropertyValue('--pane-tint') },
      source: { group: source.group, groupColor: source.groupColor, color: source.color, tab: source.element.style.getPropertyValue('--tab-color'), pane: source.root.style.getPropertyValue('--pane-tint') },
    };
    return { joined, edged, created };
  }, savedWorkspace());
  const expected = { group: 'Work', groupColor: '#ef626b', color: '', tab: '#ef626b', pane: '#ef626b' };
  assert.deepEqual(result.joined, expected);
  assert.deepEqual(result.edged, expected);
  assert.equal(result.created.target.group, 'Target');
  assert.deepEqual(result.created.target, { group: 'Target', groupColor: '#ef626b', color: '', tab: '#ef626b', pane: '#ef626b' });
  assert.deepEqual(result.created.source, { group: 'Target', groupColor: '#ef626b', color: '', tab: '#ef626b', pane: '#ef626b' });
}));

test('restoring a workspace inherits its color and keeps only differing manual tab colors', t => withPage(t, async page => {
  const result = await page.evaluate(() => {
    restoreWorkspace({
      id: 'w1', name: 'Work', color: '#ef626b', active: 0,
      tabs: [0, 1, 2].map(() => ({ mode: 'local', input: { label: 'Local Shell' } })),
      panes: [
        { name: 'Inherit', group: 'Old', groupColor: '', color: '', tree: 0, focus: 0 },
        { name: 'Same', group: 'Old', groupColor: '#00ff00', color: 'red', tree: 1, focus: 1 },
        { name: 'Manual', group: 'Old', groupColor: '', color: '#123456', colorOverride: true, tree: 2, focus: 2 },
      ],
    });
    return tabRecords.map(tab => ({
      group: tab.group, groupColor: tab.groupColor, color: tab.color,
      tab: tab.element.style.getPropertyValue('--tab-color'), pane: tab.root.style.getPropertyValue('--pane-tint'),
    }));
  });
  assert.deepEqual(result, [
    { group: 'Work', groupColor: '#ef626b', color: '', tab: '#ef626b', pane: '#ef626b' },
    { group: 'Work', groupColor: '#ef626b', color: '', tab: '#ef626b', pane: '#ef626b' },
    { group: 'Work', groupColor: '#ef626b', color: '#123456', tab: '#123456', pane: '#123456' },
  ]);
}));

test('moving a workspace to a new window (keepGroups) fills its workspace color when panes had none', t => withPage(t, async page => {
  const result = await page.evaluate(() => {
    restoreWorkspace({
      name: 'Moved', color: '#00ff00', active: 0,
      tabs: [{ mode: 'local', input: { label: 'Local Shell' } }],
      panes: [{ name: 'One', group: 'Team', groupColor: '', color: '', tree: 0, focus: 0 }],
    }, { keepGroups: true });
    const tab = tabRecords[0];
    return {
      group: tab.group, groupColor: tab.groupColor, color: tab.color,
      tab: tab.element.style.getPropertyValue('--tab-color'), pane: tab.root.style.getPropertyValue('--pane-tint'),
    };
  });
  assert.deepEqual(result, { group: 'Team', groupColor: '#00ff00', color: '', tab: '#00ff00', pane: '#00ff00' });
}));

test('a saved workspace recolor from another window reaches linked open groups and tabs', t => withPage(t, async page => {
  const result = await page.evaluate(async workspace => {
    window.__workspaceList = [workspace];
    await renderWorkspaces(byId('sidebar-workspace-list'));
    restoreWorkspace(window.__workspaceList[0]);
    tabRecords[0].color = '#123456';
    syncTabColor(tabRecords[0]);
    window.__workspaceList[0].color = '#00ff00';
    __emit({ id: '*', event: 'state-changed', value: ['workspaces'] });
    for (let i = 0; i < 100 && tabRecords[0].groupColor !== '#00ff00'; i++) await new Promise(resolve => setTimeout(resolve, 5));
    return {
      groupColors: tabRecords.map(tab => tab.groupColor),
      colors: tabRecords.map(tab => tab.color),
      tabs: tabRecords.map(tab => tab.element.style.getPropertyValue('--tab-color')),
      panes: tabRecords.map(tab => tab.root.style.getPropertyValue('--pane-tint')),
      groupColor: document.querySelector('.tab-group.named').style.getPropertyValue('--group-color'),
    };
  }, savedWorkspace());
  assert.deepEqual(result, {
    groupColors: ['#00ff00', '#00ff00'], colors: ['', ''],
    tabs: ['#00ff00', '#00ff00'], panes: ['#00ff00', '#00ff00'], groupColor: '#00ff00',
  });
}));

test('Remove Tabs from Workspace untints the tabs and drops the saved workspace link', t => withPage(t, async page => {
  const result = await page.evaluate(async workspace => {
    window.__workspaceList = [workspace];
    await renderWorkspaces(byId('sidebar-workspace-list'));
    restoreWorkspace(window.__workspaceList[0]);
    window.__pick = 'Remove Tabs from Workspace';
    document.querySelector('.tab-group-label').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 100 && tabRecords[0].group; i++) await new Promise(resolve => setTimeout(resolve, 5));
    return {
      linked: groupWorkspaceIds.has('Work'),
      groups: tabRecords.map(tab => tab.group),
      groupColors: tabRecords.map(tab => tab.groupColor),
      tabs: tabRecords.map(tab => tab.element.style.getPropertyValue('--tab-color')),
      panes: tabRecords.map(tab => tab.root.style.getPropertyValue('--pane-tint')),
    };
  }, savedWorkspace());
  assert.deepEqual(result, { linked: false, groups: ['', ''], groupColors: ['', ''], tabs: ['', ''], panes: ['', ''] });
}));

test('legacy saved workspaces show and restore their pane groupColor, and clearing to Default removes it permanently', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    const legacy = { id: 'legacy1', name: 'Legacy', ratio: 0.5, active: 0,
      tabs: [{ mode: 'local', input: { label: 'Local Shell' } }, { mode: 'local', input: { label: 'Local Shell' } }],
      panes: [
        { name: 'One', group: '', groupColor: 'blue', color: '#123456', tree: 0, focus: 0 },
        { name: 'Two', group: '', groupColor: '', color: '', tree: 1, focus: 1 },
      ] };
    window.__workspaceList = [legacy];
    await renderWorkspaces(byId('sidebar-workspace-list'));
    const row = document.querySelector('#sidebar-workspace-list .workspace-sidebar-row');
    const rowBefore = { color: row?.dataset.color || '', bar: row?.style.getPropertyValue('--workspace-color') || '' };
    restoreWorkspace(legacy);
    const opened = {
      groupColors: tabRecords.map(tab => tab.groupColor),
      colors: tabRecords.map(tab => tab.color),
      tabs: tabRecords.map(tab => tab.element.style.getPropertyValue('--tab-color')),
      panes: tabRecords.map(tab => tab.root.style.getPropertyValue('--pane-tint')),
      groupColor: document.querySelector('.tab-group.named')?.style.getPropertyValue('--group-color'),
      saveColor: savedWorkspaceColor(legacy),
    };
    await setWorkspaceColor(legacy, '');
    await new Promise(resolve => setTimeout(resolve, 20));
    const cleared = {
      rowColor: document.querySelector('#sidebar-workspace-list .workspace-sidebar-row')?.dataset.color || '',
      groupColors: tabRecords.map(tab => tab.groupColor),
      colors: tabRecords.map(tab => tab.color),
      tabs: tabRecords.map(tab => tab.element.style.getPropertyValue('--tab-color')),
      panes: tabRecords.map(tab => tab.root.style.getPropertyValue('--pane-tint')),
      groupColor: document.querySelector('.tab-group.named')?.style.getPropertyValue('--group-color'),
      savedHasColor: Object.hasOwn(window.__workspaceList[0], 'color'),
      paneGroupColors: (window.__workspaceList[0].panes || []).map(pane => pane.groupColor || ''),
      cacheColor: savedWorkspaceColor(savedWorkspaceList.find(item => item.id === 'legacy1')),
    };
    return { rowBefore, opened, cleared };
  });
  assert.deepEqual(result.rowBefore, { color: '#559cf2', bar: '#559cf2' });
  assert.deepEqual(result.opened, {
    groupColors: ['#559cf2', '#559cf2'], colors: ['', ''], tabs: ['#559cf2', '#559cf2'],
    panes: ['#559cf2', '#559cf2'], groupColor: '#559cf2', saveColor: '#559cf2',
  });
  assert.deepEqual(result.cleared, {
    rowColor: '', groupColors: ['', ''], colors: ['', ''], tabs: ['', ''],
    panes: ['', ''], groupColor: 'var(--accent)', savedHasColor: false, paneGroupColors: ['', ''], cacheColor: '',
  });
}));

test('legacy pane colors without colorOverride inherit the workspace color; explicit overrides survive only when different', t => withPage(t, async page => {
  const result = await page.evaluate(() => {
    restoreWorkspace({ id: 'w1', name: 'Work', color: '#ef626b', active: 0,
      tabs: [0, 1, 2, 3].map(() => ({ mode: 'local', input: { label: 'Local Shell' } })),
      panes: [
        { name: 'Legacy no flag', group: 'Old', groupColor: '', color: 'blue', tree: 0, focus: 0 },
        { name: 'Explicit manual', group: 'Old', groupColor: '', color: '#123456', colorOverride: true, tree: 1, focus: 1 },
        { name: 'Explicit same', group: 'Old', groupColor: '', color: 'red', colorOverride: true, tree: 2, focus: 2 },
        { name: 'Explicit other', group: 'Old', groupColor: '', color: '#654321', colorOverride: true, tree: 3, focus: 3 },
      ] });
    const colored = tabRecords.map(tab => ({ color: tab.color, groupColor: tab.groupColor,
      tab: tab.element.style.getPropertyValue('--tab-color'), pane: tab.root.style.getPropertyValue('--pane-tint') }));
    restoreWorkspace({ id: 'w2', name: 'Plain', color: '', active: 0,
      tabs: [0, 1].map(() => ({ mode: 'local', input: { label: 'Local Shell' } })),
      panes: [
        { name: 'Legacy', group: 'Old', groupColor: '', color: 'blue', tree: 0, focus: 0 },
        { name: 'Explicit', group: 'Old', groupColor: '', color: '#123456', colorOverride: true, tree: 1, focus: 1 },
      ] });
    const uncolored = tabRecords.slice(-2).map(tab => ({ color: tab.color, groupColor: tab.groupColor,
      tab: tab.element.style.getPropertyValue('--tab-color'), pane: tab.root.style.getPropertyValue('--pane-tint') }));
    return { colored, uncolored, clearedBlocksFallback: savedWorkspaceColor({ id: 'x', name: 'X', color: '', panes: [{ groupColor: 'blue' }] }) };
  });
  assert.deepEqual(result.colored, [
    { color: '', groupColor: '#ef626b', tab: '#ef626b', pane: '#ef626b' },
    { color: '#123456', groupColor: '#ef626b', tab: '#123456', pane: '#123456' },
    { color: '', groupColor: '#ef626b', tab: '#ef626b', pane: '#ef626b' },
    { color: '#654321', groupColor: '#ef626b', tab: '#654321', pane: '#654321' },
  ]);
  assert.deepEqual(result.uncolored, [
    { color: '', groupColor: '', tab: '', pane: '' },
    { color: '#123456', groupColor: '', tab: '#123456', pane: '#123456' },
  ]);
  assert.equal(result.clearedBlocksFallback, '');
}));

test('captureWorkspace records colorOverride only for manual tab colors', t => withPage(t, async page => {
  const result = await page.evaluate(() => {
    restoreWorkspace({ id: 'w1', name: 'Work', color: '#ef626b', active: 0,
      tabs: [0, 1].map(() => ({ mode: 'local', input: { label: 'Local Shell' } })),
      panes: [{ name: 'A', group: '', tree: 0, focus: 0 }, { name: 'B', group: '', tree: 1, focus: 1 }] });
    tabRecords[0].color = 'blue';
    syncTabColor(tabRecords[0]);
    const captured = captureWorkspace(new Set(tabRecords.map(tab => tab.element)));
    return captured.layout.panes.map(pane => ({ color: pane.color, groupColor: pane.groupColor,
      override: pane.colorOverride === true, hasOverride: Object.hasOwn(pane, 'colorOverride') }));
  });
  assert.deepEqual(result, [
    { color: 'blue', groupColor: '#ef626b', override: true, hasOverride: true },
    { color: '', groupColor: '#ef626b', override: false, hasOverride: false },
  ]);
}));

test('Set Workspace hydrates saved workspaces and inherits the saved color without visiting the Workspaces sidebar', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    window.__workspaceList = [{ id: 'hydrate1', name: 'Hydrated', ratio: 0.5, active: 0, color: '#00ff00',
      tabs: [{ mode: 'local', input: { label: 'Local Shell' } }],
      panes: [{ name: 'Hydrated', group: '', groupColor: '', color: '', tree: 0, focus: 0 }] }];
    const id = start({ label: 'Solo' }, 'local', {});
    await wait(5);
    const tab = sessions.get(id).tabRecord;
    askName = async () => 'Hydrated';
    window.__pick = 'Set Workspace…';
    tab.element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 100 && tab.group !== 'Hydrated'; i++) await wait(5);
    await wait(20);
    return {
      group: tab.group, groupColor: tab.groupColor, color: tab.color,
      tab: tab.element.style.getPropertyValue('--tab-color'), pane: tab.root.style.getPropertyValue('--pane-tint'),
      workspaceCalls: window.__calls.filter(call => call.name === 'workspaces').length,
    };
  });
  assert.deepEqual(result, { group: 'Hydrated', groupColor: '#00ff00', color: '', tab: '#00ff00', pane: '#00ff00', workspaceCalls: 1 });
}));

test('setting the same workspace color from the sidebar clears per-tab overrides', t => withPage(t, async page => {
  const result = await page.evaluate(async workspace => {
    window.__workspaceList = [workspace];
    await renderWorkspaces(byId('sidebar-workspace-list'));
    restoreWorkspace(window.__workspaceList[0]);
    tabRecords[0].color = '#123456';
    syncTabColor(tabRecords[0]);
    await setWorkspaceColor(window.__workspaceList[0], '#ef626b');
    await new Promise(resolve => setTimeout(resolve, 20));
    return {
      colors: tabRecords.map(tab => tab.color),
      groupColors: tabRecords.map(tab => tab.groupColor),
      tabs: tabRecords.map(tab => tab.element.style.getPropertyValue('--tab-color')),
      calls: window.__calls.filter(call => call.name === 'set-workspace-color').map(call => call.args),
    };
  }, savedWorkspace());
  assert.deepEqual(result.colors, ['', '']);
  assert.deepEqual(result.groupColors, ['#ef626b', '#ef626b']);
  assert.deepEqual(result.tabs, ['#ef626b', '#ef626b']);
  assert.deepEqual(result.calls, [['w1', '#ef626b']]);
}));

test('Workspace Manager save groups, links and colors chosen open tabs, and same-name save updates them', t => withPage(t, async page => {
  const result = await page.evaluate(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    window.__workspaceList = [];
    window.__replies['save-workspace'] = (name, tabs, layout) => {
      const saved = { id: 'wm1', name, tabs, ...layout };
      window.__workspaceList = [saved];
      return saved;
    };
    window.__replies['update-workspace'] = (id, tabs, layout) => {
      const saved = { id, name: 'Manager Saved', tabs, ...layout };
      window.__workspaceList = [saved];
      return saved;
    };
    for (const label of ['One', 'Two']) {
      const id = start({ label }, 'local', {});
      await wait(5);
      const record = sessions.get(id).tabRecord;
      record.group = 'Colored';
      record.groupColor = '#00ff00';
      syncTabColor(record);
    }
    renderTabs();
    const form = document.getElementById('workspace-form');
    const submit = async name => {
      form.elements.name.value = name;
      for (const input of form.querySelectorAll('input[name="tab"]')) input.checked = true;
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      for (let i = 0; i < 100 && !document.getElementById('workspace-message').textContent; i++) await wait(5);
      await wait(20);
    };
    await openWorkspaceManager();
    await submit('Manager Saved');
    const saved = {
      message: document.getElementById('workspace-message').textContent,
      linked: groupWorkspaceIds.get('Manager Saved') || '',
      groups: tabRecords.map(tab => tab.group),
      groupColors: tabRecords.map(tab => tab.groupColor),
      colors: tabRecords.map(tab => tab.color),
      tabs: tabRecords.map(tab => tab.element.style.getPropertyValue('--tab-color')),
      panes: tabRecords.map(tab => tab.root.style.getPropertyValue('--pane-tint')),
      groupColorBar: document.querySelector('.tab-group.named')?.style.getPropertyValue('--group-color'),
      rowColor: document.querySelector('#sidebar-workspace-list .workspace-sidebar-row')?.dataset.color || '',
      formName: form.elements.name.value,
      saveCalls: window.__calls.filter(call => call.name === 'save-workspace').length,
    };
    tabRecords[0].color = '#123456';
    syncTabColor(tabRecords[0]);
    await openWorkspaceManager();
    await submit('Manager Saved');
    const updated = {
      message: document.getElementById('workspace-message').textContent,
      linked: groupWorkspaceIds.get('Manager Saved') || '',
      groups: tabRecords.map(tab => tab.group),
      groupColors: tabRecords.map(tab => tab.groupColor),
      colors: tabRecords.map(tab => tab.color),
      tabs: tabRecords.map(tab => tab.element.style.getPropertyValue('--tab-color')),
      panes: tabRecords.map(tab => tab.root.style.getPropertyValue('--pane-tint')),
      updateCalls: window.__calls.filter(call => call.name === 'update-workspace').length,
    };
    return { saved, updated };
  });
  assert.deepEqual(result.saved, {
    message: 'Layout saved', linked: 'wm1', groups: ['Manager Saved', 'Manager Saved'],
    groupColors: ['#00ff00', '#00ff00'], colors: ['', ''], tabs: ['#00ff00', '#00ff00'],
    panes: ['#00ff00', '#00ff00'], groupColorBar: '#00ff00', rowColor: '#00ff00', formName: '', saveCalls: 1,
  });
  assert.deepEqual(result.updated, {
    message: 'Workspace updated', linked: 'wm1', groups: ['Manager Saved', 'Manager Saved'],
    groupColors: ['#00ff00', '#00ff00'], colors: ['', ''], tabs: ['#00ff00', '#00ff00'],
    panes: ['#00ff00', '#00ff00'], updateCalls: 1,
  });
}));

test('saved workspace edits isolate overrides and failed clears restore them before showing errors', t => withPage(t, async page => {
  const result = await page.evaluate(async workspaces => {
    window.__workspaceList = workspaces;
    await renderWorkspaces(byId('sidebar-workspace-list'));
    for (const workspace of workspaces) restoreWorkspace(workspace);
    const [first, other] = workspaces.map(w => tabRecords.find(tab => groupWorkspaceIds.get(tab.group) === w.id));
    first.color = '#123456';
    other.color = '#654321';
    await setWorkspaceColor(workspaces[0], '#abcdef');
    const snapshot = () => [savedWorkspaceList.find(w => w.id === 'w1').color, first.groupColor, first.color, other.color];
    const success = snapshot();
    first.color = '#112233';
    window.__failColor = true;
    let failure;
    showError = () => { failure = snapshot(); };
    await setWorkspaceColor(workspaces[0], '');
    return { success, failure };
  }, [savedWorkspace(), savedWorkspace({ id: 'w2', name: 'Other' })]);
  assert.deepEqual(result.success, ['#abcdef', '#abcdef', '', '#654321']);
  assert.deepEqual(result.failure, ['#abcdef', '#abcdef', '#112233', '#654321']);
}));

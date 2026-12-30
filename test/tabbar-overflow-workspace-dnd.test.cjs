// Tab bar overflow navigation (pinned Home and workspace filter, scrollable tab strip with scroll buttons, wheel scrolling
// and scroll preservation) and workspace drag-reordering in the tab bar.
// Pure logic and source-shape checks always run. The renderer UI tests run in headless Chromium (Playwright) against a
// stubbed window.promeftp bridge and are skipped when Playwright or its browser is not installed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const renderer = fs.readFileSync(path.join(root, 'src/renderer/renderer.js'), 'utf8');
const styles = fs.readFileSync(path.join(root, 'src/renderer/style.css'), 'utf8');
const localization = fs.readFileSync(path.join(root, 'src/renderer/localization.js'), 'utf8');
let chromium;
try { ({ chromium } = require('playwright')); } catch {}

// ---- Unit/logic tests: run even when Playwright is not installed ----

// Loads one function from renderer.js into a sandbox with the globals it needs, so pure strip logic can be exercised in
// Node without a DOM.
function loadFunction(name, nextMarker, globals) {
  const start = renderer.indexOf('function ' + name + '(');
  const end = renderer.indexOf('\n' + nextMarker, start);
  assert.ok(start >= 0 && end > start, `could not find ${name} in renderer.js`);
  const context = vm.createContext(globals);
  vm.runInContext(renderer.slice(start, end) + `\nthis.${name} = ${name};`, context);
  return context;
}

function scrollHarness() {
  const context = loadFunction('updateTabScrollButtons', 'function scrollTabStrip(', {
    tabStripViewport: { scrollWidth: 400, clientWidth: 400, scrollLeft: 0, dataset: {} },
    tabScrollLeft: { hidden: false, disabled: false },
    tabScrollRight: { hidden: false, disabled: false },
  });
  return { update: context.updateTabScrollButtons, viewport: context.tabStripViewport, left: context.tabScrollLeft, right: context.tabScrollRight };
}

test('tab overflow state hides buttons when tabs fit and disables the edge that cannot scroll further', () => {
  const { update, viewport, left, right } = scrollHarness();
  // Tabs fit: both buttons hidden, both disabled, no edge masks.
  viewport.scrollWidth = 400; viewport.clientWidth = 400; viewport.scrollLeft = 0;
  update();
  assert.deepEqual([left.hidden, right.hidden, left.disabled, right.disabled], [true, true, true, true]);
  assert.deepEqual([viewport.dataset.overflowLeft, viewport.dataset.overflowRight], ['false', 'false']);

  // Overflowing at the start: buttons shown, left disabled, right enabled, only the right edge masked.
  viewport.scrollWidth = 1000; viewport.clientWidth = 400; viewport.scrollLeft = 0;
  update();
  assert.deepEqual([left.hidden, right.hidden, left.disabled, right.disabled], [false, false, true, false]);
  assert.deepEqual([viewport.dataset.overflowLeft, viewport.dataset.overflowRight], ['false', 'true']);

  // Middle: both directions enabled and both edges masked.
  viewport.scrollLeft = 250;
  update();
  assert.deepEqual([left.hidden, right.hidden, left.disabled, right.disabled], [false, false, false, false]);
  assert.deepEqual([viewport.dataset.overflowLeft, viewport.dataset.overflowRight], ['true', 'true']);

  // At the end (maxScroll = 600, with fractional widths rounded): right disabled, left enabled, left edge masked.
  viewport.scrollWidth = 1000.4; viewport.clientWidth = 400.6; viewport.scrollLeft = 600;
  update();
  assert.deepEqual([left.hidden, right.hidden, left.disabled, right.disabled], [false, false, false, true]);
  assert.deepEqual([viewport.dataset.overflowLeft, viewport.dataset.overflowRight], ['true', 'false']);

  // Fractional overflow above 0.5px still counts as overflow; 0.5px or less does not.
  viewport.scrollWidth = 400.6; viewport.clientWidth = 400; viewport.scrollLeft = 0;
  update();
  assert.deepEqual([left.hidden, right.hidden], [false, false]);
  viewport.scrollWidth = 400.4;
  update();
  assert.deepEqual([left.hidden, right.hidden], [true, true]);
});

function reorderHarness(spec) {
  const records = spec.map(([label, group]) => ({ label, group }));
  const context = loadFunction('reorderWorkspaceGroup', 'function renderTabs()', {
    tabRecords: records,
    renderCount: 0,
    stopCount: 0,
    renderTabs() { context.renderCount++; },
    syncTabStops() { context.stopCount++; },
  });
  return {
    reorder: context.reorderWorkspaceGroup,
    records: context.tabRecords,
    counts: () => ({ render: context.renderCount, stops: context.stopCount }),
    labels: () => context.tabRecords.map(tab => tab.label),
    groups: () => context.tabRecords.map(tab => tab.group),
  };
}

const GROUPED_TABS = [['a1', 'Alpha'], ['a2', 'Alpha'], ['b1', 'Beta'], ['u1', ''], ['u2', ''], ['c1', 'Gamma']];

test('reorderWorkspaceGroup moves all tabs of a workspace contiguously and preserves internal tab order', () => {
  const harness = reorderHarness(GROUPED_TABS);
  assert.equal(harness.reorder('Alpha', 'Beta', 'after'), true);
  assert.deepEqual(harness.labels(), ['b1', 'a1', 'a2', 'u1', 'u2', 'c1']);
  assert.deepEqual(harness.groups(), ['Beta', 'Alpha', 'Alpha', '', '', 'Gamma']);
  assert.deepEqual(harness.counts(), { render: 1, stops: 1 });

  const before = reorderHarness(GROUPED_TABS);
  assert.equal(before.reorder('Alpha', 'Gamma', 'before'), true);
  // Alpha moves past the ungrouped block to sit just before Gamma, still contiguous with its original tab order.
  assert.deepEqual(before.labels(), ['b1', 'u1', 'u2', 'a1', 'a2', 'c1']);
  assert.deepEqual(before.groups(), ['Beta', '', '', 'Alpha', 'Alpha', 'Gamma']);
});

test('reorderWorkspaceGroup treats the ungrouped block as a target and handles start/end and missing groups', () => {
  const ungroupedTarget = reorderHarness(GROUPED_TABS);
  assert.equal(ungroupedTarget.reorder('Gamma', '', 'before'), true);
  assert.deepEqual(ungroupedTarget.labels(), ['a1', 'a2', 'b1', 'c1', 'u1', 'u2']);
  assert.deepEqual(ungroupedTarget.groups(), ['Alpha', 'Alpha', 'Beta', 'Gamma', '', '']);

  const afterUngrouped = reorderHarness(GROUPED_TABS);
  assert.equal(afterUngrouped.reorder('Alpha', '', 'after'), true);
  assert.deepEqual(afterUngrouped.labels(), ['b1', 'u1', 'u2', 'a1', 'a2', 'c1']);

  const toEnd = reorderHarness(GROUPED_TABS);
  assert.equal(toEnd.reorder('Alpha', null, 'end'), true);
  assert.deepEqual(toEnd.labels(), ['b1', 'u1', 'u2', 'c1', 'a1', 'a2']);

  const toStart = reorderHarness(GROUPED_TABS);
  assert.equal(toStart.reorder('Gamma', null, 'start'), true);
  assert.deepEqual(toStart.labels(), ['c1', 'a1', 'a2', 'b1', 'u1', 'u2']);

  const same = reorderHarness(GROUPED_TABS);
  assert.equal(same.reorder('Alpha', 'Alpha', 'before'), false);
  assert.deepEqual(same.labels(), GROUPED_TABS.map(([label]) => label));
  const missingSource = reorderHarness(GROUPED_TABS);
  assert.equal(missingSource.reorder('Missing', 'Beta', 'before'), false);
  const missingTarget = reorderHarness(GROUPED_TABS);
  assert.equal(missingTarget.reorder('Alpha', 'Missing', 'before'), false);
  assert.deepEqual(missingTarget.labels(), GROUPED_TABS.map(([label]) => label));
  assert.deepEqual(missingTarget.counts(), { render: 0, stops: 0 });
  assert.deepEqual(same.counts(), { render: 0, stops: 0 });
});

test('the tab bar DOM order pins Home and the filter around a scrollable viewport and keeps scroll buttons out of the tablist', () => {
  assert.match(renderer, /tabs\.append\(homeTab, tabScrollLeft, tabStripViewport, tabScrollRight, groupFilter, closeEndedAgentTabsButton, sessionSwitcherButton\);/);
  assert.match(renderer, /const sessionSwitcherButton = iconButton\('search', 'Switch Session…', \(\) => showSessionSwitcher\(\)\);/);
  assert.match(renderer, /tabStripViewport\.className = 'tab-strip-viewport';/);
  assert.match(renderer, /tabStripViewport\.append\(tabGroups\);/);
  assert.match(renderer, /const tabScrollLeft = iconButton\('left', 'Scroll tabs left', \(\) => scrollTabStrip\(-1\)\);/);
  assert.match(renderer, /const tabScrollRight = iconButton\('right', 'Scroll tabs right', \(\) => scrollTabStrip\(1\)\);/);
  assert.match(renderer, /tabScrollLeft\.classList\.add\('tab-scroll-button', 'tab-scroll-left'\);\s*\n\s*tabScrollLeft\.hidden = true;/);
  assert.match(renderer, /tabScrollRight\.classList\.add\('tab-scroll-button', 'tab-scroll-right'\);\s*\n\s*tabScrollRight\.hidden = true;/);
  // Neither scroll button carries role=tab or lives inside .tab-groups.
  assert.ok(!/tabScroll(?:Left|Right)[^;]*role[^;]*tab/.test(renderer));
  assert.ok(!/tabGroups\.append\([^)]*tabScroll/.test(renderer));
});

test('the strip has wheel scrolling, hold-to-scroll buttons, drag auto-scroll and resize/scroll observers', () => {
  assert.match(renderer, /tabStripViewport\.addEventListener\('wheel',[\s\S]*?\{ passive: false \}\);/);
  assert.match(renderer, /event\.preventDefault\(\);\s*\n\s*tabStripViewport\.scrollLeft \+= event\.deltaY;/);
  assert.match(renderer, /function bindTabScrollHold\(button, direction\) \{[\s\S]*?setTimeout\([\s\S]*?setInterval\(tick, 140\);[\s\S]*?\}, 280\);/);
  assert.match(renderer, /direction \* 120/);
  assert.match(renderer, /tabStripViewport\.scrollLeft \+= direction \* 18;/);
  assert.match(renderer, /setInterval\([\s\S]*?\}, 30\);/);
  assert.match(renderer, /tabStripViewport\.addEventListener\('scroll', updateTabScrollButtons, \{ passive: true \}\);/);
  assert.match(renderer, /window\.addEventListener\('resize', updateTabScrollButtons\);/);
  assert.match(renderer, /new ResizeObserver\(updateTabScrollButtons\);\s*\n\s*tabStripObserver\.observe\(tabStripViewport\);\s*\n\s*tabStripObserver\.observe\(tabGroups\);/);
  assert.match(renderer, /function scrollTabStrip\(direction\) \{[\s\S]*?const step = Math\.max\(180, Math\.round\(tabStripViewport\.clientWidth \* 0\.65\)\);/);
  assert.match(renderer, /prefers-reduced-motion: reduce/);
  assert.match(renderer, /tabStripViewport\.scrollBy\(\{ left: direction \* step, behavior: reduced \? 'auto' : 'smooth' \}\)/);
});

test('renderTabs, activate and keyboard navigation preserve scroll and keep off-screen tabs visible', () => {
  assert.match(renderer, /const prevScrollLeft = tabStripViewport\.scrollLeft;\s*\n\s*tabGroups\.replaceChildren\(\);/);
  assert.match(renderer, /tabStripViewport\.scrollLeft = prevScrollLeft;\s*\n\s*updateTabScrollButtons\(\);\s*\n\s*if \(typeof requestAnimationFrame === 'function'\) requestAnimationFrame\(updateTabScrollButtons\);/);
  assert.match(renderer, /function scrollElementIntoTabViewport\(el\) \{\s*\n\s*if \(!el\) \{\s*\n\s*updateTabScrollButtons\(\);\s*\n\s*return;\s*\n\s*\}\s*\n\s*const elRect = el\.getBoundingClientRect\(\);\s*\n\s*const vpRect = tabStripViewport\.getBoundingClientRect\(\);\s*\n\s*if \(elRect\.left < vpRect\.left \+ 8\) tabStripViewport\.scrollLeft -= \(vpRect\.left \+ 8 - elRect\.left\);\s*\n\s*else if \(elRect\.right > vpRect\.right - 8\) tabStripViewport\.scrollLeft \+= \(elRect\.right - \(vpRect\.right - 8\)\);\s*\n\s*updateTabScrollButtons\(\);/);
  assert.match(renderer, /scrollElementIntoTabViewport\(selectedTab\?\.element\);\s*\n\s*updateTabScrollButtons\(\);/);
  assert.match(renderer, /requestAnimationFrame\(\(\) => \{\s*\n\s*updateTabScrollButtons\(\);/);
  assert.match(renderer, /next\.focus\(\);\s*\n\s*scrollElementIntoTabViewport\(next\);\s*\n\s*updateTabScrollButtons\(\);/);
  assert.ok(!/selectedTab\?\.element\.scrollIntoView/.test(renderer));
  assert.ok(!/next\.scrollIntoView/.test(renderer));
  assert.match(renderer, /function resizeSidebar\(value\) \{[\s\S]*?updateTabScrollButtons\(\);[\s\S]*?\n\}/);
  assert.match(renderer, /byId\('toggle-sidebar'\)\.addEventListener\('click', event => \{[\s\S]*?updateTabScrollButtons\(\);[\s\S]*?\n\}\);/);
});

test('workspace labels are drag handles, groups accept before/after drops and clearLayoutDrag resets drag state', () => {
  assert.match(renderer, /title\.draggable = true;\s*\n\s*title\.dataset\.groupName = name;/);
  assert.match(renderer, /title\.addEventListener\('dragstart', event => \{[\s\S]*?clearLayoutDrag\(\);\s*\n\s*draggedWorkspaceGroup = name;[\s\S]*?setData\('text\/plain', 'PromeFTP workspace-group'\);[\s\S]*?group\.classList\.add\('dragging'\);/);
  assert.match(renderer, /title\.addEventListener\('dragend', \(\) => clearLayoutDrag\(\)\);/);
  assert.match(renderer, /group\.dataset\.groupName = name;/);
  assert.match(renderer, /bindLayoutDrop\(group, event => \{\s*\n\s*if \(!draggedWorkspaceGroup && draggedTab\?\.tab && draggedTab\.tab\.group !== name\) \{/);
  assert.match(renderer, /assignTabToWorkspace\(source, name\);/);
  assert.match(renderer, /if \(!draggedWorkspaceGroup \|\| draggedWorkspaceGroup === name\) return undefined;/);
  assert.match(renderer, /const place = event\.clientX < rect\.left \+ rect\.width \/ 2 \? 'before' : 'after';/);
  assert.match(renderer, /apply: \(\) => reorderWorkspaceGroup\(draggedWorkspaceGroup, name, place\)/);
  assert.match(renderer, /bindLayoutDrop\(tabs, event => \{\s*\n\s*if \(draggedWorkspaceGroup\) \{/);
  assert.match(renderer, /const groups = \[\.\.\.tabGroups\.querySelectorAll\('\.tab-group'\)\]\.filter\(group => group\.dataset\.groupName !== draggedWorkspaceGroup\);/);
  assert.match(renderer, /const next = groups\.find\(group => \{\s*\n\s*const rect = group\.getBoundingClientRect\(\);\s*\n\s*return rect\.left \+ rect\.width \/ 2 > event\.clientX;\s*\n\s*\}\);/);
  assert.match(renderer, /apply: \(\) => reorderWorkspaceGroup\(draggedWorkspaceGroup, target, 'before'\)/);
  assert.match(renderer, /apply: \(\) => reorderWorkspaceGroup\(draggedWorkspaceGroup, null, 'end'\)/);
  assert.match(renderer, /function clearLayoutDrag\(\) \{[\s\S]*?draggedWorkspaceGroup = '';[\s\S]*?stopTabDragScroll\(\);[\s\S]*?querySelectorAll\('\.tab-group\.dragging'\)/);
  // Existing label context menu and title stay intact alongside the new drag attributes.
  assert.match(renderer, /title\.title = linked \? name \+ ' · ' \+ t\('Linked to a saved workspace'\) : name;/);
  assert.match(renderer, /title\.addEventListener\('contextmenu', event => \{/);
});

test('localization has the scroll button labels in all four languages without duplicates', () => {
  assert.ok(localization.includes('Scroll tabs left|왼쪽으로 탭 스크롤|タブを左にスクロール|向左滚动标签页'));
  assert.ok(localization.includes('Scroll tabs right|오른쪽으로 탭 스크롤|タブを右にスクロール|向右滚动标签页'));
  assert.equal((localization.match(/^Scroll tabs left\|/gm) || []).length, 1);
  assert.equal((localization.match(/^Scroll tabs right\|/gm) || []).length, 1);
  assert.match(renderer, /refreshLocalizedViews\(\) \{[\s\S]*?\[tabScrollLeft, 'Scroll tabs left'\], \[tabScrollRight, 'Scroll tabs right'\][\s\S]*?control\.title = t\(key\);[\s\S]*?control\.dataset\.tooltip = t\(key\);[\s\S]*?control\.setAttribute\('aria-label', t\(key\)\);/);
});

test('CSS styles the pinned strip, masks, scroll buttons, drag cursor and drop bars', () => {
  const tabsStart = styles.indexOf('\n#tabs {') + 1;
  assert.ok(tabsStart > 0, '#tabs rule exists');
  const tabsRule = styles.slice(tabsStart, styles.indexOf('}', tabsStart));
  assert.match(tabsRule, /overflow: hidden;/);
  assert.ok(!/app-region:\s*drag/.test(tabsRule));
  assert.match(styles, /\.tab-strip-viewport \{[^}]*flex: 1 1 0; min-width: 0; height: 100%;[^}]*overflow-x: auto; overflow-y: hidden; scrollbar-width: none;/);
  assert.match(styles, /\.tab-strip-viewport::-webkit-scrollbar \{ display: none; \}/);
  assert.match(styles, /\.tab-strip-viewport\[data-overflow-left="true"\]\[data-overflow-right="false"\] \{[^}]*mask-image: linear-gradient\(to right, transparent, #000 14px, #000\);/);
  assert.match(styles, /\.tab-strip-viewport\[data-overflow-left="false"\]\[data-overflow-right="true"\] \{[^}]*mask-image: linear-gradient\(to left, transparent, #000 14px, #000\);/);
  assert.match(styles, /\.tab-strip-viewport\[data-overflow-left="true"\]\[data-overflow-right="true"\] \{[^}]*mask-image: linear-gradient\(to right, transparent, #000 14px, #000 calc\(100% - 14px\), transparent\);/);
  assert.match(styles, /\.tab-scroll-button \{[^}]*width: 26px; height: 26px; flex: none; border-radius: 6px;[^}]*background: var\(--field\); border: 1px solid var\(--line\); color: var\(--ink\);/);
  assert.match(styles, /\.tab-scroll-button:hover:not\(:disabled\) \{[^}]*background: var\(--hover\); border-color: color-mix\(in srgb, var\(--accent\) 45%, var\(--line\)\);/);
  assert.match(styles, /\.tab-scroll-button\[hidden\] \{ display: none; \}/);
  assert.match(styles, /\.tab-scroll-button:disabled \{[^}]*opacity: 0\.42; background: transparent; border-color: color-mix\(in srgb, var\(--line\) 65%, transparent\); cursor: default;/);
  assert.match(styles, /\.tab-scroll-button svg \{ width: 14px; height: 14px; \}/);
  assert.match(styles, /@media \(max-width: 799px\) \{\s*\n\s*\.tab-group-filter \{ max-width: 100px; \}\s*\n\}/);
  const filterStart = styles.indexOf('\n.tab-group-filter {') + 1;
  const filterRule = styles.slice(filterStart, styles.indexOf('}', filterStart));
  assert.match(filterRule, /flex: none; max-width: 140px;/);
  assert.ok(!/margin-left:\s*auto/.test(filterRule));
  // Only the scroll button keeps the strip from pinning the filter; no app-region drag inside #tabs.
  const beforeFilter = styles.slice(styles.indexOf('\n#tabs {'), styles.indexOf('\n.tab-group-filter {'));
  assert.ok(!/app-region/.test(beforeFilter));
  assert.match(styles, /\.tab-group-label \{[^}]*cursor: grab; user-select: none;/);
  assert.match(styles, /\.tab-group-label:active \{ cursor: grabbing; \}/);
  assert.match(styles, /\.tab-group\.dragging \{ opacity: 0\.45; \}/);
  assert.match(styles, /\.tab-group\[data-layout-drop="left"\]::before, \.tab-group\[data-layout-drop="right"\]::before \{[^}]*width: 3px;[^}]*background: var\(--accent\);/);
});

// ---- Playwright UI tests: skipped when Playwright or Chromium is unavailable ----

function stubBridge() {
  const defaults = { profiles: [], 'bookmark-folders': [], 'connection-history': [], snippets: [], workspaces: [], 'workspace-folders': [],
    'transfer-list': [], 'config-aliases': [], 'config-files': [], 'terminal-triggers': [], 'keyboard-shortcuts': {}, appearance: {},
    'preferences-data': {}, 'application-info': {}, 'global-auth-rules': [], 'sftp-favorites': [], 'agent-info': {}, 'update-status': {} };
  window.__calls = [];
  window.__menus = [];
  window.__pick = null;
  window.promeftp = new Proxy({}, { get(_, name) {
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
    await page.waitForFunction(() => typeof restoreWorkspace === 'function');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

// Restores one workspace per group, in order. A group without a name becomes the ungrouped standalone-tabs block.
const openLayout = (page, groups) => page.evaluate(groups => {
  for (const group of groups) {
    const before = tabRecords.length;
    restoreWorkspace({ id: group.id || '', name: group.name || 'Scratch', color: group.color || '',
      tabs: group.labels.map(label => ({ mode: 'local', input: { label } })),
      panes: group.labels.map((_, index) => ({ tree: index, focus: index })), active: 0 });
    if (!group.name) {
      for (const tab of tabRecords.slice(before)) { tab.group = ''; tab.groupColor = ''; }
      renderTabs();
    }
  }
  syncTabStops();
}, groups);

const settle = page => page.evaluate(() => new Promise(resolve => setTimeout(resolve, 50)));

// Starts dragging a workspace label and drops it on a target workspace group at its left (before) or right (after) half.
// When targetName is null, drops in the empty strip past the last group. Dispatches on a child tab when childTarget is set.
function dragWorkspaceGroup(page, { source, target = null, side = 'after', viaChildTab = false, stripSide = 'end' }) {
  return page.evaluate(({ source, target, side, viaChildTab, stripSide }) => {
    const sourceLabel = document.querySelector(`.tab-group-label[data-group-name="${source}"]`);
    const dataTransfer = new DataTransfer();
    sourceLabel.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer }));
    const started = {
      dragged: draggedWorkspaceGroup,
      dragging: document.querySelector('.tab-group-label[data-group-name="' + source + '"]')?.closest('.tab-group')?.classList.contains('dragging') === true,
      payload: dataTransfer.getData('text/plain'),
    };
    const position = () => {
      if (target === null) {
        const groups = [...tabGroups.querySelectorAll('.tab-group')];
        const first = groups[0].getBoundingClientRect();
        const last = groups.at(-1).getBoundingClientRect();
        const clientX = stripSide === 'start' ? first.left - 12 : last.right + 12;
        return { element: tabGroups, clientX, clientY: first.top + first.height / 2 };
      }
      const group = document.querySelector(`.tab-group[data-group-name="${target}"]`);
      const rect = group.getBoundingClientRect();
      const element = viaChildTab ? group.querySelector('.tab') : group;
      return { element, group, clientX: side === 'before' ? rect.left + 2 : rect.right - 2, clientY: rect.top + rect.height / 2 };
    };
    const { element, group, clientX, clientY } = position();
    const over = new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer, clientX, clientY });
    element.dispatchEvent(over);
    const marker = document.querySelector('[data-layout-drop]')?.dataset.layoutDrop || '';
    const drop = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer, clientX, clientY });
    element.dispatchEvent(drop);
    sourceLabel.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer }));
    return {
      started,
      overPrevented: over.defaultPrevented,
      marker,
      dropPrevented: drop.defaultPrevented,
      cleared: !document.querySelector('.tab-group.dragging') && !document.querySelector('[data-layout-drop]') && draggedWorkspaceGroup === '',
    };
  }, { source, target, side, viaChildTab, stripSide });
}

const snapshotTabs = page => page.evaluate(() => ({
  labels: tabRecords.map(tab => tab.label),
  groups: tabRecords.map(tab => tab.group),
  groupOrder: [...tabGroups.querySelectorAll('.tab-group')].map(group => group.dataset.groupName),
  linked: [...tabGroups.querySelectorAll('.tab-group.linked .tab-group-label')].map(label => label.dataset.groupName),
  groupColors: [...tabGroups.querySelectorAll('.tab-group')].map(group => group.style.getPropertyValue('--group-color')),
  tabColors: tabRecords.map(tab => tab.element.style.getPropertyValue('--tab-color')),
  paneTints: tabRecords.map(tab => tab.root.style.getPropertyValue('--pane-tint')),
  internalOrder: Object.fromEntries([...new Set(tabRecords.map(tab => tab.group))].map(group =>
    [group, tabRecords.filter(tab => tab.group === group).map(tab => tab.label)])),
}));

test('UI: overflow buttons appear and navigate, Home and the workspace filter stay pinned, and vertical wheel scrolls horizontally', t => withPage(t, async page => {
  await openLayout(page, [{ name: 'Few', labels: ['Short 1', 'Short 2'] }]);
  await settle(page);
  const fitted = await page.evaluate(() => ({
    overflow: tabStripViewport.scrollWidth > tabStripViewport.clientWidth + 1,
    leftHidden: tabScrollLeft.hidden, rightHidden: tabScrollRight.hidden,
    leftDisabled: tabScrollLeft.disabled, rightDisabled: tabScrollRight.disabled,
    overflowLeft: tabStripViewport.dataset.overflowLeft, overflowRight: tabStripViewport.dataset.overflowRight,
  }));
  assert.equal(fitted.overflow, false);
  assert.deepEqual(fitted, { overflow: false, leftHidden: true, rightHidden: true, leftDisabled: true, rightDisabled: true, overflowLeft: 'false', overflowRight: 'false' });

  await openLayout(page, [{ name: 'Many', labels: Array.from({ length: 24 }, (_, index) => `Long Workspace Tab ${index + 1} label`) }]);
  await settle(page);
  const overflowing = await page.evaluate(() => ({
    overflow: tabStripViewport.scrollWidth > tabStripViewport.clientWidth + 1,
    leftHidden: tabScrollLeft.hidden, rightHidden: tabScrollRight.hidden,
    leftDisabled: tabScrollLeft.disabled, rightDisabled: tabScrollRight.disabled,
    overflowLeft: tabStripViewport.dataset.overflowLeft, overflowRight: tabStripViewport.dataset.overflowRight,
    children: [...document.getElementById('tabs').children].map(element => element === homeTab ? 'home'
      : element === tabScrollLeft ? 'scroll-left' : element === tabStripViewport ? 'viewport'
      : element === tabScrollRight ? 'scroll-right' : element === groupFilter ? 'filter'
      : element === closeEndedAgentTabsButton ? 'close-ended-agents' : element === sessionSwitcherButton ? 'switcher' : element.className),
    tabsInStrip: tabGroups.querySelectorAll('[role=tab]').length,
    tabsInViewport: tabStripViewport.querySelectorAll('[role=tab]').length,
    allTabs: document.getElementById('tabs').querySelectorAll('[role=tab]').length,
    scrollButtonsLeakRoles: document.querySelectorAll('.tab-scroll-button[role=tab], #tabs > .tab-groups [role=tab]').length,
  }));
  assert.equal(overflowing.overflow, true);
  assert.deepEqual(overflowing.children, ['home', 'scroll-left', 'viewport', 'scroll-right', 'filter', 'close-ended-agents', 'switcher']);
  assert.equal(overflowing.tabsInStrip, overflowing.allTabs);
  assert.equal(overflowing.tabsInViewport, overflowing.allTabs);
  assert.equal(overflowing.scrollButtonsLeakRoles, 0);
  assert.deepEqual([overflowing.leftHidden, overflowing.rightHidden, overflowing.leftDisabled, overflowing.rightDisabled], [false, false, true, false]);
  assert.deepEqual([overflowing.overflowLeft, overflowing.overflowRight], ['false', 'true']);

  const pinned = await page.evaluate(() => {
    const box = element => { const rect = element.getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }; };
    return { tabs: box(document.getElementById('tabs')), home: box(homeTab), viewport: box(tabStripViewport), filter: box(groupFilter),
      switcher: box(sessionSwitcherButton), overflowX: getComputedStyle(document.getElementById('tabs')).overflowX };
  });
  assert.equal(pinned.overflowX, 'hidden');
  assert.ok(pinned.home.right <= pinned.viewport.left + 1 && pinned.home.left >= pinned.tabs.left - 1, 'Home stays pinned on the left');
  assert.ok(pinned.filter.left >= pinned.viewport.right - 1 && pinned.filter.right <= pinned.tabs.right + 1, 'Filter stays pinned on the right');
  assert.ok(pinned.switcher.left >= pinned.filter.right - 1 && pinned.switcher.right <= pinned.tabs.right + 1, 'Switcher stays pinned beside the filter');

  await page.evaluate(() => tabScrollRight.click());
  await page.waitForFunction(() => tabStripViewport.scrollLeft > 0);
  const afterRight = await page.evaluate(() => ({ scrollLeft: tabStripViewport.scrollLeft, leftDisabled: tabScrollLeft.disabled, rightDisabled: tabScrollRight.disabled,
    overflowLeft: tabStripViewport.dataset.overflowLeft, overflowRight: tabStripViewport.dataset.overflowRight }));
  assert.ok(afterRight.scrollLeft > 0);
  assert.equal(afterRight.leftDisabled, false);
  assert.equal(afterRight.overflowLeft, 'true');

  await page.evaluate(() => tabScrollRight.click());
  await page.evaluate(() => { tabStripViewport.scrollLeft = tabStripViewport.scrollWidth; updateTabScrollButtons(); });
  const atEnd = await page.evaluate(() => ({ leftDisabled: tabScrollLeft.disabled, rightDisabled: tabScrollRight.disabled,
    overflowLeft: tabStripViewport.dataset.overflowLeft, overflowRight: tabStripViewport.dataset.overflowRight }));
  assert.deepEqual(atEnd, { leftDisabled: false, rightDisabled: true, overflowLeft: 'true', overflowRight: 'false' });

  await page.evaluate(() => tabScrollLeft.click());
  await page.waitForFunction(() => tabStripViewport.scrollLeft < tabStripViewport.scrollWidth - tabStripViewport.clientWidth);

  const wheel = await page.evaluate(() => {
    tabStripViewport.scrollLeft = 0;
    updateTabScrollButtons();
    const event = new WheelEvent('wheel', { deltaY: 130, deltaX: 0, bubbles: true, cancelable: true });
    tabStripViewport.dispatchEvent(event);
    const horizontal = new WheelEvent('wheel', { deltaY: 20, deltaX: 200, bubbles: true, cancelable: true });
    tabStripViewport.dispatchEvent(horizontal);
    const ctrl = new WheelEvent('wheel', { deltaY: 130, deltaX: 0, ctrlKey: true, bubbles: true, cancelable: true });
    tabStripViewport.dispatchEvent(ctrl);
    return { prevented: event.defaultPrevented, after: tabStripViewport.scrollLeft, horizontalPrevented: horizontal.defaultPrevented, ctrlPrevented: ctrl.defaultPrevented };
  });
  assert.equal(wheel.prevented, true);
  assert.ok(wheel.after >= 120, `vertical wheel should move the strip horizontally, got ${wheel.after}`);
  assert.equal(wheel.horizontalPrevented, false);
  assert.equal(wheel.ctrlPrevented, false);
}));

test('UI: renderTabs keeps scroll position and activation or keyboard navigation scrolls an off-screen tab into view', t => withPage(t, async page => {
  await openLayout(page, [{ name: 'Many', labels: Array.from({ length: 24 }, (_, index) => `Long Workspace Tab ${index + 1} label`) }]);
  await settle(page);

  const preserved = await page.evaluate(() => {
    tabStripViewport.scrollLeft = 140;
    renderTabs();
    return tabStripViewport.scrollLeft;
  });
  assert.ok(Math.abs(preserved - 140) <= 2, `renderTabs should keep scrollLeft near 140, got ${preserved}`);

  const activated = await page.evaluate(() => {
    tabStripViewport.scrollLeft = 0;
    updateTabScrollButtons();
    const last = tabRecords.at(-1);
    activate(last.focus, false);
    const rect = last.element.getBoundingClientRect();
    const viewport = tabStripViewport.getBoundingClientRect();
    return { scrollLeft: tabStripViewport.scrollLeft, visible: rect.left >= viewport.left - 2 && rect.right <= viewport.right + 2,
      active: last.element.classList.contains('active') };
  });
  assert.equal(activated.active, true);
  assert.ok(activated.scrollLeft > 0, 'activating an off-screen tab scrolls the strip');
  assert.equal(activated.visible, true);

  const keyboard = await page.evaluate(() => {
    tabStripViewport.scrollLeft = 0;
    updateTabScrollButtons();
    const tabs = [...document.querySelectorAll('#tabs [role=tab]')];
    tabs[0].focus();
    tabs[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    const afterRight = { index: tabs.indexOf(document.activeElement), scrollLeft: tabStripViewport.scrollLeft };
    tabs[0].focus();
    tabStripViewport.scrollLeft = 0;
    updateTabScrollButtons();
    tabs[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
    const afterEnd = { index: tabs.indexOf(document.activeElement), scrollLeft: tabStripViewport.scrollLeft,
      visible: document.activeElement.getBoundingClientRect().right <= tabStripViewport.getBoundingClientRect().right + 2 };
    tabs[tabs.length - 1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    const wrapped = tabs.indexOf(document.activeElement);
    tabs[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
    const wrappedBack = tabs.indexOf(document.activeElement);
    return { afterRight, afterEnd, wrapped, wrappedBack, stops: tabs.map(tab => tab.tabIndex).filter(index => index === 0).length };
  });
  assert.equal(keyboard.afterRight.index, 1);
  assert.equal(keyboard.afterEnd.index, 23);
  assert.ok(keyboard.afterEnd.scrollLeft > 0 && keyboard.afterEnd.visible);
  assert.equal(keyboard.wrapped, 0);
  assert.equal(keyboard.wrappedBack, 23);
  assert.equal(keyboard.stops, 1);
}));

test('UI: dragging a workspace label reorders whole workspaces before/after, past ungrouped tabs, and keeps links, colors and context menu', t => withPage(t, async page => {
  await openLayout(page, [
    { id: 'wa', name: 'Alpha', color: '#ff0000', labels: ['A1', 'A2'] },
    { labels: ['Solo'] },
    { id: 'wb', name: 'Beta', color: '#00ff00', labels: ['B1'] },
    { id: 'wc', name: 'Gamma', color: '#0000ff', labels: ['G1'] },
  ]);
  await settle(page);
  const initial = await snapshotTabs(page);
  assert.deepEqual(initial.labels, ['A1', 'A2', 'Solo', 'B1', 'G1']);
  assert.deepEqual(initial.groups, ['Alpha', 'Alpha', '', 'Beta', 'Gamma']);
  assert.equal(await page.evaluate(() => document.querySelector('.tab-group-label[data-group-name="Alpha"]').draggable), true);
  assert.equal(await page.evaluate(() => document.querySelector('.tab-group[data-group-name=""]')?.dataset.groupName), '');

  // Drop Alpha on the left half of Beta (before Beta), past the ungrouped block.
  const before = await dragWorkspaceGroup(page, { source: 'Alpha', target: 'Beta', side: 'before' });
  assert.deepEqual(before.started, { dragged: 'Alpha', dragging: true, payload: 'PromeFTP workspace-group' });
  assert.equal(before.overPrevented, true);
  assert.equal(before.marker, 'left');
  assert.equal(before.dropPrevented, true);
  assert.equal(before.cleared, true);
  let after = await snapshotTabs(page);
  assert.deepEqual(after.labels, ['Solo', 'A1', 'A2', 'B1', 'G1']);
  assert.deepEqual(after.groups, ['', 'Alpha', 'Alpha', 'Beta', 'Gamma']);
  assert.deepEqual(after.internalOrder, { '': ['Solo'], Alpha: ['A1', 'A2'], Beta: ['B1'], Gamma: ['G1'] });
  assert.deepEqual(after.linked, ['Alpha', 'Beta', 'Gamma']);
  assert.equal(await page.evaluate(() => groupWorkspaceIds.get('Alpha')), 'wa');
  assert.equal(await page.evaluate(() => groupWorkspaceIds.get('Beta')), 'wb');
  assert.equal(after.groupColors[1], '#ff0000');
  assert.deepEqual(after.tabColors.slice(1, 3), ['#ff0000', '#ff0000']);
  assert.deepEqual(after.paneTints.slice(1, 3), ['#ff0000', '#ff0000']);

  // Drop Gamma on the right half of Alpha, dispatching on a child tab to prove the drop bubbles from .tab to .tab-group.
  const viaChild = await dragWorkspaceGroup(page, { source: 'Gamma', target: 'Alpha', side: 'after', viaChildTab: true });
  assert.equal(viaChild.overPrevented, true);
  assert.equal(viaChild.marker, 'right');
  assert.equal(viaChild.dropPrevented, true);
  assert.equal(viaChild.cleared, true);
  after = await snapshotTabs(page);
  assert.deepEqual(after.labels, ['Solo', 'A1', 'A2', 'G1', 'B1']);
  assert.deepEqual(after.groups, ['', 'Alpha', 'Alpha', 'Gamma', 'Beta']);
  assert.deepEqual(after.internalOrder, { '': ['Solo'], Alpha: ['A1', 'A2'], Gamma: ['G1'], Beta: ['B1'] });

  // Drop Alpha past the last group in the empty strip: it goes to the end.
  const stripEnd = await dragWorkspaceGroup(page, { source: 'Alpha', target: null, stripSide: 'end' });
  assert.equal(stripEnd.overPrevented, true);
  assert.equal(stripEnd.marker, 'right');
  assert.equal(stripEnd.dropPrevented, true);
  after = await snapshotTabs(page);
  assert.deepEqual(after.labels, ['Solo', 'G1', 'B1', 'A1', 'A2']);
  assert.deepEqual(after.groups, ['', 'Gamma', 'Beta', 'Alpha', 'Alpha']);

  // Drop Gamma before the first group in the empty strip: it goes to the start.
  const stripStart = await dragWorkspaceGroup(page, { source: 'Gamma', target: null, stripSide: 'start' });
  assert.equal(stripStart.overPrevented, true);
  assert.equal(stripStart.marker, 'left');
  after = await snapshotTabs(page);
  assert.deepEqual(after.labels, ['G1', 'Solo', 'B1', 'A1', 'A2']);
  assert.deepEqual(after.groups, ['Gamma', '', 'Beta', 'Alpha', 'Alpha']);

  // Colors and workspace links survive all reorders; the label context menu still opens.
  assert.equal(after.groupColors[0], '#0000ff');
  assert.equal(after.groupColors[2], '#00ff00');
  assert.equal(after.groupColors[3], '#ff0000');
  assert.deepEqual(after.tabColors, ['#0000ff', '', '#00ff00', '#ff0000', '#ff0000']);
  assert.deepEqual(after.paneTints, ['#0000ff', '', '#00ff00', '#ff0000', '#ff0000']);
  const menu = await page.evaluate(() => {
    const label = document.querySelector('.tab-group-label[data-group-name="Alpha"]');
    const title = label.dataset.tooltip || label.title;
    label.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    return { title, labels: window.__menus.at(-1).map(entry => entry ? entry.label : null) };
  });
  assert.match(menu.title, /Alpha/);
  assert.ok(menu.labels.includes('Update Saved Workspace…'));
  assert.ok(menu.labels.includes('Rename Workspace…'));
  assert.ok(menu.labels.includes('Remove Tabs from Workspace'));
}));

test('UI: dragging a tab still reorders and groups tabs alongside workspace drag handles', t => withPage(t, async page => {
  await openLayout(page, [
    { name: 'Alpha', labels: ['A1', 'A2'] },
    { name: 'Beta', labels: ['B1'] },
  ]);
  await settle(page);
  const result = await page.evaluate(() => {
    const dragTab = (sourceIndex, targetIndex, edge, point = null) => {
      const source = tabRecords[sourceIndex].element;
      const target = tabRecords[targetIndex].element;
      const dataTransfer = new DataTransfer();
      source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer }));
      const rect = target.getBoundingClientRect();
      const clientX = point === 'center' ? rect.left + rect.width / 2 : edge === 'left' ? rect.left + 2 : rect.right - 2;
      const clientY = rect.top + rect.height / 2;
      target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer, clientX, clientY }));
      const marker = target.dataset.layoutDrop;
      target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer, clientX, clientY }));
      source.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer }));
      return { marker, dragged: draggedTab === undefined };
    };
    const labels = () => tabRecords.map(tab => tab.label);
    const groups = () => tabRecords.map(tab => tab.group);
    // Move A1 before B1 and into B1's workspace (Beta).
    const movedBefore = dragTab(0, 2, 'left');
    const afterMove = { labels: labels(), groups: groups() };
    // Dropping A2 on the center of B1 puts it in B1's workspace.
    const grouped = dragTab(0, 2, null, 'center');
    const afterGroup = { labels: labels(), groups: groups(), rendered: [...document.querySelectorAll('.tab-group')].map(group => group.dataset.groupName) };
    return { movedBefore, afterMove, grouped, afterGroup };
  });
  assert.equal(result.movedBefore.marker, 'left');
  assert.equal(result.movedBefore.dragged, true);
  assert.deepEqual(result.afterMove, { labels: ['A2', 'A1', 'B1'], groups: ['Alpha', 'Beta', 'Beta'] });
  assert.equal(result.grouped.marker, 'group');
  assert.deepEqual(result.afterGroup, { labels: ['A2', 'A1', 'B1'], groups: ['Beta', 'Beta', 'Beta'], rendered: ['Beta'] });
}));

test('UI: sidebar toggle and resize refresh scroll buttons, and tab activation scrolls only the viewport', t => withPage(t, async page => {
  await openLayout(page, [{ name: 'Many', labels: Array.from({ length: 24 }, (_, index) => `Long Workspace Tab ${index + 1} label`) }]);
  await settle(page);
  const result = await page.evaluate(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const tabsElement = document.getElementById('tabs');
    tabStripViewport.scrollLeft = 0;
    updateTabScrollButtons();
    const last = tabRecords.at(-1);
    activate(last.focus, false);
    const activated = {
      viewportScroll: tabStripViewport.scrollLeft,
      tabsScrollLeft: tabsElement.scrollLeft,
      tabsScrollTop: tabsElement.scrollTop,
      pageScroll: document.scrollingElement.scrollTop,
    };
    tabStripViewport.scrollLeft = 0;
    updateTabScrollButtons();
    const state = () => ({
      overflow: tabStripViewport.scrollWidth - tabStripViewport.clientWidth > 0.5,
      leftHidden: tabScrollLeft.hidden,
      rightHidden: tabScrollRight.hidden,
      overflowLeft: tabStripViewport.dataset.overflowLeft,
      overflowRight: tabStripViewport.dataset.overflowRight,
    });
    document.getElementById('toggle-sidebar').click();
    await wait(50);
    const hidden = { sidebarHidden: document.body.classList.contains('sidebar-hidden'), ...state() };
    document.getElementById('toggle-sidebar').click();
    await wait(50);
    const shown = { sidebarHidden: document.body.classList.contains('sidebar-hidden'), ...state() };
    resizeSidebar(300);
    await wait(50);
    const resized = state();
    return { activated, hidden, shown, resized };
  });
  assert.ok(result.activated.viewportScroll > 0);
  assert.deepEqual({ tabsScrollLeft: result.activated.tabsScrollLeft, tabsScrollTop: result.activated.tabsScrollTop, pageScroll: result.activated.pageScroll }, { tabsScrollLeft: 0, tabsScrollTop: 0, pageScroll: 0 });
  for (const snapshot of [result.hidden, result.shown, result.resized]) {
    assert.equal(snapshot.leftHidden, !snapshot.overflow);
    assert.equal(snapshot.rightHidden, !snapshot.overflow);
    assert.equal(snapshot.overflowLeft, 'false');
    assert.equal(snapshot.overflowRight, snapshot.overflow ? 'true' : 'false');
  }
  assert.equal(result.hidden.sidebarHidden, true);
  assert.equal(result.shown.sidebarHidden, false);
}));

test('UI: dropping a tab on a workspace label joins the workspace and inherits its color', t => withPage(t, async page => {
  await openLayout(page, [
    { id: 'wa', name: 'Alpha', color: '#ff0000', labels: ['A1', 'A2'] },
    { id: 'wb', name: 'Beta', color: '#00ff00', labels: ['B1'] },
    { labels: ['Solo'] },
  ]);
  await settle(page);
  const result = await page.evaluate(() => {
    const source = tabRecords.find(tab => tab.label === 'Solo');
    const label = document.querySelector('.tab-group-label[data-group-name="Alpha"]');
    const dataTransfer = new DataTransfer();
    source.element.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer }));
    const rect = label.getBoundingClientRect();
    const clientX = rect.left + rect.width / 2;
    const clientY = rect.top + rect.height / 2;
    label.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer, clientX, clientY }));
    const marker = label.closest('.tab-group').dataset.layoutDrop;
    const drop = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer, clientX, clientY });
    label.dispatchEvent(drop);
    source.element.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer }));
    return {
      marker, dropPrevented: drop.defaultPrevented,
      cleared: !document.querySelector('[data-layout-drop]') && draggedTab === undefined,
      labels: tabRecords.map(tab => tab.label),
      groups: tabRecords.map(tab => tab.group),
      solo: { group: source.group, groupColor: source.groupColor, color: source.color,
        tab: source.element.style.getPropertyValue('--tab-color'), pane: source.root.style.getPropertyValue('--pane-tint') },
      internalOrder: Object.fromEntries([...new Set(tabRecords.map(tab => tab.group))].map(group =>
        [group, tabRecords.filter(tab => tab.group === group).map(tab => tab.label)])),
    };
  });
  assert.equal(result.marker, 'group');
  assert.equal(result.dropPrevented, true);
  assert.equal(result.cleared, true);
  assert.deepEqual(result.labels, ['A1', 'A2', 'Solo', 'B1']);
  assert.deepEqual(result.groups, ['Alpha', 'Alpha', 'Alpha', 'Beta']);
  assert.deepEqual(result.internalOrder, { Alpha: ['A1', 'A2', 'Solo'], Beta: ['B1'] });
  assert.deepEqual(result.solo, { group: 'Alpha', groupColor: '#ff0000', color: '', tab: '#ff0000', pane: '#ff0000' });
}));

test('UI: dropping a workspace in a mid-strip gap snaps to the nearest workspace group', t => withPage(t, async page => {
  await openLayout(page, [
    { id: 'wa', name: 'Alpha', color: '#ff0000', labels: ['A1'] },
    { id: 'wb', name: 'Beta', color: '#00ff00', labels: ['B1'] },
    { id: 'wc', name: 'Gamma', color: '#0000ff', labels: ['G1'] },
  ]);
  await settle(page);
  const result = await page.evaluate(() => {
    const sourceLabel = document.querySelector('.tab-group-label[data-group-name="Gamma"]');
    const alpha = document.querySelector('.tab-group[data-group-name="Alpha"]').getBoundingClientRect();
    const beta = document.querySelector('.tab-group[data-group-name="Beta"]').getBoundingClientRect();
    const clientX = (alpha.right + beta.left) / 2;
    const clientY = alpha.top + alpha.height / 2;
    const dataTransfer = new DataTransfer();
    sourceLabel.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer }));
    tabGroups.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer, clientX, clientY }));
    const marker = document.getElementById('tabs').dataset.layoutDrop || '';
    const drop = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer, clientX, clientY });
    tabGroups.dispatchEvent(drop);
    sourceLabel.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer }));
    return {
      marker, dropPrevented: drop.defaultPrevented,
      groupOrder: [...tabGroups.querySelectorAll('.tab-group')].map(group => group.dataset.groupName),
      cleared: !document.querySelector('[data-layout-drop]') && draggedWorkspaceGroup === '',
    };
  });
  assert.equal(result.marker, 'left');
  assert.equal(result.dropPrevented, true);
  assert.deepEqual(result.groupOrder, ['Alpha', 'Gamma', 'Beta']);
  assert.equal(result.cleared, true);
}));

test('UI: scroll buttons update their tooltip and aria-label when the language changes', t => withPage(t, async page => {
  const labels = await page.evaluate(async () => {
    applyPreferences({ locale: 'ko' });
    await new Promise(resolve => setTimeout(resolve, 20));
    const ko = { leftAria: tabScrollLeft.getAttribute('aria-label'), leftTooltip: tabScrollLeft.dataset.tooltip,
      rightAria: tabScrollRight.getAttribute('aria-label'), rightTooltip: tabScrollRight.dataset.tooltip };
    applyPreferences({ locale: 'en' });
    await new Promise(resolve => setTimeout(resolve, 20));
    const en = { leftAria: tabScrollLeft.getAttribute('aria-label'), leftTooltip: tabScrollLeft.dataset.tooltip,
      rightAria: tabScrollRight.getAttribute('aria-label'), rightTooltip: tabScrollRight.dataset.tooltip };
    return { ko, en };
  });
  assert.deepEqual(labels.ko, { leftAria: '왼쪽으로 탭 스크롤', leftTooltip: '왼쪽으로 탭 스크롤',
    rightAria: '오른쪽으로 탭 스크롤', rightTooltip: '오른쪽으로 탭 스크롤' });
  assert.deepEqual(labels.en, { leftAria: 'Scroll tabs left', leftTooltip: 'Scroll tabs left',
    rightAria: 'Scroll tabs right', rightTooltip: 'Scroll tabs right' });
}));

test('widening just past the button-free fit threshold hides both arrows', t => withPage(t, async page => {
  await openLayout(page, [{ name: 'Many', labels: Array.from({ length: 10 }, (_, i) => 'Long Workspace Tab ' + i) }]);
  await settle(page);
  const width = await page.evaluate(() => {
    if (tabScrollLeft.hidden || tabScrollRight.hidden) return 0;
    const gap = parseFloat(getComputedStyle(tabStripViewport.parentElement).columnGap);
    return innerWidth + tabStripViewport.scrollWidth - tabStripViewport.clientWidth
      - tabScrollLeft.offsetWidth - tabScrollRight.offsetWidth - 2 * gap + 3;
  });
  assert.ok(width > 0);
  await page.setViewportSize({ width, height: 800 });
  await settle(page);
  assert.deepEqual(await page.evaluate(() => [tabScrollLeft.hidden, tabScrollRight.hidden]), [true, true]);
}));

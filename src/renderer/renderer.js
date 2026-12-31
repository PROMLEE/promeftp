const api = window.promeftp;
const isWindows = api.windows === true;
const byId = id => document.getElementById(id);
const editor = byId('editor');
const message = byId('message');
const workspace = byId('workspace');
const tabs = byId('tabs');
const sessions = new Map();
// The result of an Option-drag to Finder, from the main process. A remote result goes to its session's status line.
api.onDragOutResult(result => sessions.get(result.sessionId)?.reportDragOut?.(result));
api.onDragOutProgress(progress => sessions.get(progress.sessionId)?.reportDragOut?.({ progress }));
let active;
let sessionActivationSeq = 0;
const tabRecords = [];
let terminalPreferences = { ...defaultTerminal };
try { Object.assign(terminalPreferences, JSON.parse(localStorage.getItem('terminal-preferences'))); } catch {}
let draggedTab;
let draggedWorkspaceGroup = '';
let tabDragScrollTimer = 0;
let selected;
let profiles = [];
let configAliases = [];
// HostName, User and Port per alias name, filled after the names are listed (see loadAliasDetails).
let configAliasDetails = new Map();
let aliasRequest = 0;

function syncTerminalTransparency() {
  const session = sessions.get(active);
  document.body.classList.toggle('terminal-transparent', Number(terminalPreferences.opacity ?? 100) < 100 && Boolean(session && session.mode !== 'sftp'));
}

for (const control of document.querySelectorAll('[data-icon]')) {
  control.classList.add('icon-button');
  control.append(icon(control.dataset.icon));
}
const passwordInput = editor.elements.namedItem('password');
byId('password-control').append(passwordField(passwordInput, 'Show password', 'Hide password'));
const rememberPasswordInput = editor.elements.namedItem('rememberPassword');
try { rememberPasswordInput.checked = localStorage.getItem('remember-ssh-password') !== 'false'; } catch { rememberPasswordInput.checked = true; }
rememberPasswordInput.addEventListener('change', () => {
  try { localStorage.setItem('remember-ssh-password', String(rememberPasswordInput.checked)); } catch {}
  refreshSavedPassword();
});
passwordInput.addEventListener('input', () => {
  refreshSavedPassword();
});

const collapsedFolders = new Set();
let bookmarkFolders = [];
// The dragged order of folders and bookmarks, kept in the app state so it survives a restart and reaches every window.
let bookmarkOrder = { folders: [], bookmarks: [] };
let draggedBookmark;
let draggedFolder;
let draggedOrder;
// Items named in `order` come first, in that order; the rest keep their given order after them.
function sortByOrder(items, order, getId) {
  const positions = new Map(order.map((id, index) => [id, index]));
  const rank = item => positions.get(getId(item)) ?? order.length;
  return items.map((item, index) => ({ item, index, position: rank(item) }))
    .sort((a, b) => a.position - b.position || a.index - b.index).map(entry => entry.item);
}
function orderedItems(items, key, getId) {
  let order = [];
  try { order = JSON.parse(localStorage.getItem('list-order:' + key)) || []; } catch {}
  return sortByOrder(items, Array.isArray(order) ? order : [], getId);
}
// Where a dragged bookmark or folder lands next to `element`: before it over the upper half, after it over the lower half.
function dropSide(event, element) {
  const rect = element.getBoundingClientRect();
  return event.clientY > rect.top + rect.height / 2 ? 'after' : 'before';
}
function clearDropMarkers() {
  for (const element of document.querySelectorAll('.drop-before, .drop-after, .bookmark-drop, .root-drop')) element.classList.remove('drop-before', 'drop-after', 'bookmark-drop', 'root-drop');
}
function showDropMarker(element, side) {
  if (element.classList.contains('drop-' + side)) return;
  clearDropMarkers();
  element.classList.add('drop-' + side);
}
// `ids` with `id` taken out and put back before or after `targetId`, or at the end when there is no target.
function reorderIds(ids, id, targetId, side) {
  const list = ids.filter(item => item !== id);
  const target = targetId === undefined ? -1 : list.indexOf(targetId);
  list.splice(target < 0 ? list.length : target + (side === 'after' ? 1 : 0), 0, id);
  return list;
}
const orderedFolderNames = () => sortByOrder(bookmarkFolders, bookmarkOrder.folders, name => name);
const orderedBookmarkIds = () => sortByOrder(profiles, bookmarkOrder.bookmarks, entry => entry.id).map(entry => entry.id);
// Bookmarks in the order the sidebar shows them: folders in their saved order, then top-level bookmarks.
function orderedBookmarks() {
  const ordered = sortByOrder(profiles, bookmarkOrder.bookmarks, entry => entry.id);
  const folderNames = sortByOrder([...new Set([...bookmarkFolders, ...profiles.map(entry => entry.group).filter(Boolean)])], bookmarkOrder.folders, name => name);
  const groups = new Map(folderNames.map(name => [name, []]));
  const root = [];
  for (const entry of ordered) {
    if (!entry.group) { root.push(entry); continue; }
    if (!groups.has(entry.group)) groups.set(entry.group, []);
    groups.get(entry.group).push(entry);
  }
  return [...[...groups.values()].flat(), ...root];
}
// "Folder / Label (user@host)" for bookmark pickers and scope labels.
function bookmarkOptionLabel(entry) {
  const label = entry.label || entry.host || '';
  const host = entry.host || '';
  const hostSummary = entry.username ? `${entry.username}@${host}` : host;
  return entry.group ? `${entry.group} / ${label} (${hostSummary})` : `${label} (${hostSummary})`;
}
async function saveBookmarkOrder(change) {
  bookmarkOrder = { ...bookmarkOrder, ...change };
  renderHosts();
  await api['set-bookmark-order'](change);
}
// Puts a dragged bookmark into `folder` ('' for the top level), before or after `targetId` or last when there is none.
async function placeBookmark(entry, folder, targetId, side) {
  try {
    const bookmarks = reorderIds(orderedBookmarkIds(), entry.id, targetId, side);
    if ((entry.group || '') === folder) return await saveBookmarkOrder({ bookmarks });
    bookmarkOrder = { ...bookmarkOrder, bookmarks };
    await api['set-bookmark-order']({ bookmarks });
    await moveBookmark(entry, folder);
  } catch (error) {
    showError(error);
    await refresh().catch(() => {});
  }
}
async function placeFolder(name, targetName, side) {
  try { await saveBookmarkOrder({ folders: reorderIds(orderedFolderNames(), name, targetName, side) }); }
  catch (error) {
    showError(error);
    await refresh().catch(() => {});
  }
}
function bindOrderedRow(row, key, id, getItems, rerender, group = '') {
  row.draggable = true;
  row.dataset.orderKey = key;
  row.dataset.orderId = id;
  row.dataset.orderGroup = group;
  row.addEventListener('dragstart', event => {
    draggedOrder = { key, id, group };
    event.dataTransfer.setData('text/promeftp-order', key);
  });
  row.addEventListener('dragover', event => {
    if (!draggedOrder || draggedOrder.key !== key || draggedOrder.id === id || draggedOrder.group !== group) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    row.classList.add('order-drop-target');
  });
  row.addEventListener('dragleave', event => {
    if (!(event.relatedTarget instanceof Node) || !row.contains(event.relatedTarget)) row.classList.remove('order-drop-target');
  });
  row.addEventListener('drop', event => {
    if (!draggedOrder || draggedOrder.key !== key || draggedOrder.id === id || draggedOrder.group !== group) return;
    event.preventDefault();
    event.stopPropagation();
    row.classList.remove('order-drop-target');
    const ids = orderedItems(getItems(), key, getId => getId.id).map(item => item.id);
    const from = ids.indexOf(draggedOrder.id);
    const to = ids.indexOf(id);
    if (from < 0 || to < 0) return;
    const [moving] = ids.splice(from, 1);
    const target = ids.indexOf(id);
    const after = event.clientY > row.getBoundingClientRect().top + row.getBoundingClientRect().height / 2;
    ids.splice(target + Number(after), 0, moving);
    try { localStorage.setItem('list-order:' + key, JSON.stringify(ids)); } catch {}
    draggedOrder = undefined;
    rerender();
  });
  row.addEventListener('dragend', () => { draggedOrder = undefined; row.classList.remove('order-drop-target'); });
}

async function moveBookmark(entry, folder) {
  await api['move-bookmark'](entry.id, folder);
  if (selected === entry.id) editor.elements.group.value = folder;
  collapsedFolders.delete(folder);
  await refresh();
}

const bookmarkAgentGrantNotice = entry => entry.agentGrantSkipped
  ? t('Bookmark saved. Automatic agent access could not be granted for %s client(s).').replace('%s', String(entry.agentGrantSkipped))
  : '';

async function duplicateBookmark(entry) {
  const baseName = entry.label || entry.host || 'Bookmark';
  const name = await askName(baseName + ' copy', 'Duplicate bookmark');
  if (name === undefined) return;
  try {
    const saved = await api['save-profile']({ ...entry, id: undefined, label: name.trim() || baseName + ' copy' });
    await refresh();
    if (saved.agentGrantSkipped) showError(Error(bookmarkAgentGrantNotice(saved)));
  } catch (error) { showError(error); }
}

function bookmarkRow(entry) {
  const row = document.createElement('div');
  row.className = 'bookmark-row';
  const open = button(entry.label, () => edit(entry, 'ssh', splitDraft));
  open.className = 'host' + (entry.id === selected ? ' active' : '');
  open.title = entry.username ? entry.username + '@' + entry.host : entry.host;
  const menu = () => chooseMenu([
    ['Edit Bookmark…', () => edit(entry, 'ssh', splitDraft)],
    ['Duplicate Bookmark…', () => duplicateBookmark(entry)],
    ['Open SSH Tab', () => start(entry, 'ssh')],
    ['Open SFTP Tab', () => start(entry, 'sftp')],
    null,
    [t('Copy Bookmark Name'), () => api['write-clipboard'](entry.label || entry.host || '')],
    null,
    ['Delete Bookmark', async () => {
      await api['remove-profile'](entry.id);
      if (selected === entry.id) {
        selected = undefined;
        if (!editor.hidden) edit(undefined, 'ssh', splitDraft);
      }
      await refresh();
    }],
  ]).catch(showError);
  open.addEventListener('dblclick', event => { event.preventDefault(); start(entry, 'ssh'); });
  row.append(open);
  row.addEventListener('contextmenu', event => { event.preventDefault(); menu(); });
  row.draggable = true;
  row.addEventListener('dragstart', event => {
    draggedBookmark = entry;
    event.dataTransfer.setData('text/plain', 'PromeFTP bookmark');
    event.dataTransfer.effectAllowed = 'copyMove';
  });
  row.addEventListener('dragend', () => { clearLayoutDrag(); clearDropMarkers(); });
  // Dropping a bookmark on another one puts it just above or below it, moving it into that folder when it came from elsewhere.
  row.addEventListener('dragover', event => {
    if (!draggedBookmark || draggedBookmark.id === entry.id) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    showDropMarker(row, dropSide(event, row));
  });
  row.addEventListener('drop', event => {
    if (!draggedBookmark || draggedBookmark.id === entry.id) return;
    event.preventDefault();
    event.stopPropagation();
    const moving = draggedBookmark;
    const side = dropSide(event, row);
    clearLayoutDrag();
    clearDropMarkers();
    placeBookmark(moving, entry.group || '', entry.id, side);
  });
  return row;
}

async function editBookmarkFolder(previous) {
  const name = await askName(previous || '', previous ? 'Rename folder' : 'New bookmark folder');
  if (name === undefined) return;
  try {
    await api['save-bookmark-folder'](name, previous);
    if (previous && editor.elements.group.value === previous) editor.elements.group.value = name.trim();
    if (collapsedFolders.delete(previous)) collapsedFolders.add(name.trim());
    await refresh();
  } catch (error) { showError(error); }
}
function bookmarkFolder(name, entries, searching) {
  const folder = document.createElement('section');
  folder.className = 'bookmark-folder';
  const header = document.createElement('div');
  header.className = 'bookmark-folder-heading';
  const children = document.createElement('div');
  children.className = 'bookmark-folder-items';
  children.hidden = !searching && collapsedFolders.has(name);
  const toggle = button(t(''), () => {
    children.hidden = !children.hidden;
    if (children.hidden) collapsedFolders.add(name);
    else collapsedFolders.delete(name);
    toggle.setAttribute('aria-expanded', String(!children.hidden));
  });
  // A bookmark held over a collapsed folder opens it after a short pause, so it can be dropped among its bookmarks.
  let expandTimer;
  const cancelExpand = () => { clearTimeout(expandTimer); expandTimer = undefined; };
  const title = document.createElement('span');
  title.textContent = name;
  toggle.append(icon('chevron'), icon('folder'), title);
  toggle.title = name;
  toggle.setAttribute('aria-expanded', String(!children.hidden));
  const menu = () => chooseMenu([
    ['Rename Folder…', () => editBookmarkFolder(name)],
    ['Remove Folder', async () => {
      await api['remove-bookmark-folder'](name);
      if (editor.elements.group.value === name) editor.elements.group.value = '';
      collapsedFolders.delete(name);
      await refresh();
    }],
  ]).catch(showError);
  header.append(toggle);
  header.addEventListener('contextmenu', event => { event.preventDefault(); menu(); });
  // The heading drags the whole folder. Over another folder's heading it lands above or below that folder; over an open
  // folder's bookmarks it lands below the folder.
  header.draggable = true;
  header.addEventListener('dragstart', event => {
    draggedFolder = name;
    event.dataTransfer.setData('text/promeftp-folder', name);
    event.dataTransfer.effectAllowed = 'move';
  });
  header.addEventListener('dragend', () => { draggedFolder = undefined; clearDropMarkers(); });
  const folderSide = event => header.contains(event.target) ? dropSide(event, header) : 'after';
  children.append(...sortByOrder(entries, bookmarkOrder.bookmarks, entry => entry.id).map(bookmarkRow));
  folder.append(header, children);
  folder.addEventListener('dragover', event => {
    if (draggedFolder) {
      if (draggedFolder === name) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      showDropMarker(folder, folderSide(event));
      return;
    }
    if (!draggedBookmark || draggedBookmark.group === name) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (!folder.classList.contains('bookmark-drop')) {
      clearDropMarkers();
      folder.classList.add('bookmark-drop');
    }
    if (children.hidden && expandTimer === undefined) {
      expandTimer = setTimeout(() => {
        expandTimer = undefined;
        if (draggedBookmark && children.hidden) toggle.click();
      }, 600);
    }
  });
  folder.addEventListener('dragleave', event => {
    if (!(event.relatedTarget instanceof Node) || !folder.contains(event.relatedTarget)) {
      cancelExpand();
      folder.classList.remove('bookmark-drop', 'drop-before', 'drop-after');
    }
  });
  folder.addEventListener('drop', event => {
    if (draggedFolder) {
      if (draggedFolder === name) return;
      event.preventDefault();
      const moving = draggedFolder;
      const side = folderSide(event);
      draggedFolder = undefined;
      clearDropMarkers();
      placeFolder(moving, name, side);
      return;
    }
    if (!draggedBookmark || draggedBookmark.group === name) return;
    event.preventDefault();
    const entry = draggedBookmark;
    cancelExpand();
    clearLayoutDrag();
    clearDropMarkers();
    placeBookmark(entry, name);
  });
  return folder;
}

function renderHosts() {
  const query = byId('search').value.trim().toLowerCase();
  const list = byId('hosts');
  const groups = new Map(bookmarkFolders.map(folder => [folder, []]));
  const root = [];
  for (const entry of profiles) {
    if (![entry.label, entry.host, entry.group].some(value => value?.toLowerCase().includes(query))) continue;
    if (!entry.group) root.push(entry);
    else {
      if (!groups.has(entry.group)) groups.set(entry.group, []);
      groups.get(entry.group).push(entry);
    }
  }
  // Order the folders before building them: the order is keyed by folder name.
  list.replaceChildren(...sortByOrder([...groups], bookmarkOrder.folders, group => group[0])
    .filter(([name, entries]) => !query || entries.length || name.toLowerCase().includes(query))
    .map(([name, entries]) => bookmarkFolder(name, entries, Boolean(query))), ...sortByOrder(root, bookmarkOrder.bookmarks, entry => entry.id).map(bookmarkRow));
  byId('host-empty').hidden = list.childElementCount > 0;
  byId('host-empty').textContent = query ? 'No matching bookmarks' : 'No bookmarks';
}

// A bookmark taken out of a folder and dropped on the list outside any bookmark or folder goes to the top level, last.
// The list outlines itself while that drop is possible, so it is clear where the bookmark will land.
const isListGap = event => !event.target.closest('.bookmark-row, .bookmark-folder');
byId('hosts').addEventListener('dragover', event => {
  if (!draggedBookmark?.group || !isListGap(event)) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  byId('hosts').classList.add('root-drop');
});
byId('hosts').addEventListener('dragleave', event => {
  if (!(event.relatedTarget instanceof Node) || !byId('hosts').contains(event.relatedTarget)) byId('hosts').classList.remove('root-drop');
});
byId('hosts').addEventListener('drop', event => {
  if (!draggedBookmark?.group || !isListGap(event)) return;
  event.preventDefault();
  const entry = draggedBookmark;
  byId('hosts').classList.remove('root-drop');
  clearLayoutDrag();
  clearDropMarkers();
  placeBookmark(entry, '');
});

// The File menu's Force Reconnect item is enabled only while a remote (SSH or SFTP) pane is focused.
function reportRemotePaneFocus() {
  const session = sessions.get(active);
  api['remote-pane-focus'](Boolean(session && !session.agent && ['ssh', 'sftp'].includes(session.mode))).catch(() => {});
}
function activate(id, focus = true) {
  active = id;
  homeTab.classList.toggle('active', !id);
  editor.hidden = Boolean(id);
  const session = sessions.get(id);
  const selectedTab = session?.tabRecord;
  if (selectedTab) selectedTab.focus = id;
  if (session) {
    session.lastActiveSeq = ++sessionActivationSeq;
    if (selectedTab) selectedTab.lastActiveSeq = ++sessionActivationSeq;
  }
  for (const tab of tabRecords) {
    const inFilter = selectedTabGroup === '*' || (selectedTabGroup === '_' ? !tab.group : tab.group === selectedTabGroup);
    tab.root.hidden = tab !== selectedTab || !inFilter;
    tab.element.classList.toggle('active', tab === selectedTab);
    tab.element.firstElementChild.setAttribute('aria-selected', String(tab === selectedTab));
  }
  syncTabStops();
  for (const pane of sessions.values()) pane.pane.classList.toggle('focused', pane === session);
  if (session && !session.area.hidden) {
    session.fit.fit();
    requestAgentShell(session);
    if (focus) (session.auth.querySelector('input') || session.terminal).focus();
  }
  session?.fileLayout?.refreshLocalControls?.();
  session?.fileLayout?.refreshDivider?.();
  syncTerminalTransparency();
  scrollElementIntoTabViewport(selectedTab?.element);
  updateTabScrollButtons();
  reportRemotePaneFocus();
  requestAnimationFrame(() => {
    updateTabScrollButtons();
    for (const pane of sessions.values()) {
      if (pane.tabRecord !== selectedTab || !pane.pane.getClientRects().length) continue;
      if (pane.terminal && !pane.area.hidden) {
        const rect = pane.area.getBoundingClientRect();
        if (rect.width < 20 || rect.height < 20) continue;
        pane.fit.fit();
        if (pane.terminal.rows > 0) pane.terminal.refresh(0, pane.terminal.rows - 1);
      }
      pane.fileLayout?.refreshLocalControls?.();
      pane.fileLayout?.refreshDivider?.();
    }
  });
}
function edit(entry, intent = 'ssh', draft) {
  splitDraft = draft;
  renderOtpSelect(entry?.otp || '');
  refreshOtpState().then(() => renderOtpSelect(entry?.otp || '')).catch(() => {});
  byId('cancel-split-connect').hidden = !draft;
  editor.querySelector('[value=ssh]').hidden = draft?.session.mode === 'sftp';
  editor.querySelector('[value=sftp]').hidden = Boolean(draft && draft.session.mode !== 'sftp');
  editor.reset();
  passwordInput.value = '';
  try { rememberPasswordInput.checked = localStorage.getItem('remember-ssh-password') !== 'false'; } catch { rememberPasswordInput.checked = true; }
  byId('auth-rules').replaceChildren();
  byId('advanced').open = false;
  selected = entry?.id;
  byId('update-bookmark').disabled = !selected;
  delete editor.elements.namedItem('keyPath').dataset.configValue;
  for (const key of ['label', 'host', 'hostname', 'port', 'username', 'keyPath', 'group', 'configPath']) {
    if (entry) editor.elements.namedItem(key).value = entry[key] ?? '';
  }
  editor.elements.namedItem('pam').checked = Boolean(entry?.pam);
  byId('editor-title').textContent = t(draft ? (draft.session.mode === 'sftp' ? 'Split SFTP' : draft.axis === 'row' ? 'Split Right' : 'Split Down')
    : intent === 'sftp' ? 'SFTP' : 'Connect');
  editor.dataset.intent = intent;
  editor.querySelector('[value=ssh]').classList.toggle('primary', intent === 'ssh');
  editor.querySelector('[value=sftp]').classList.toggle('primary', intent === 'sftp');
  byId('effective').hidden = true;
  byId('close-effective').hidden = true;
  usesAlias = entry?.usesAlias === true;
  refreshAliasEndpoint(entry?.id && entry.usesAlias === undefined);
  refreshDestinationPreview();
  refreshSavedPassword();
  message.textContent = '';
  activate();
  renderHosts();
}
// Earlier versions kept the bookmark order in each window's localStorage only. It is carried into the app state once.
// The old folder order is dropped: it was saved but never shown, so the folders stay in the order the user sees.
async function adoptLegacyBookmarkOrder() {
  let bookmarks;
  try {
    bookmarks = JSON.parse(localStorage.getItem('list-order:bookmarks'));
    localStorage.removeItem('list-order:bookmarks');
    localStorage.removeItem('list-order:bookmark-folders');
  } catch { return; }
  if (!Array.isArray(bookmarks) || !bookmarks.length || bookmarkOrder.bookmarks.length) return;
  await api['set-bookmark-order']({ bookmarks });
  bookmarkOrder = await api['bookmark-order']() || bookmarkOrder;
}
async function refresh() {
  let order;
  [profiles, bookmarkFolders, order] = await Promise.all([api.profiles(), api['bookmark-folders'](), api['bookmark-order']()]);
  bookmarkOrder = { folders: order?.folders || [], bookmarks: order?.bookmarks || [] };
  bookmarkFolders.sort((a, b) => a.localeCompare(b));
  await adoptLegacyBookmarkOrder().catch(() => {});
  byId('bookmark-folder-names').replaceChildren(...orderedFolderNames().map(name => new Option(name, name)));
  renderHosts();
}
function showError(error) {
  message.textContent = error.message;
  message.className = 'error';
}
const homeTab = iconButton('network', 'Hosts', () => activate());
homeTab.classList.add('home-tab');
const tabScrollLeft = iconButton('left', 'Scroll tabs left', () => scrollTabStrip(-1));
tabScrollLeft.classList.add('tab-scroll-button', 'tab-scroll-left');
tabScrollLeft.hidden = true;
const tabStripViewport = document.createElement('div');
tabStripViewport.className = 'tab-strip-viewport';
const tabGroups = document.createElement('div');
tabGroups.className = 'tab-groups';
tabGroups.setAttribute('role', 'tablist');
tabGroups.setAttribute('aria-label', t('Sessions'));
tabStripViewport.append(tabGroups);
const tabScrollRight = iconButton('right', 'Scroll tabs right', () => scrollTabStrip(1));
tabScrollRight.classList.add('tab-scroll-button', 'tab-scroll-right');
tabScrollRight.hidden = true;
const groupFilter = document.createElement('select');
groupFilter.className = 'tab-group-filter';
groupFilter.setAttribute('aria-label', t('Show workspace'));
const sessionSwitcherButton = iconButton('search', 'Switch Session…', () => showSessionSwitcher());
sessionSwitcherButton.classList.add('session-switcher-button');
const closeEndedAgentTabsButton = iconButton('trash', 'Close disconnected agent tabs', () => {
  const hadFocus = document.activeElement === closeEndedAgentTabsButton;
  closeTabs(endedAgentTabs());
  if (hadFocus && [document.body, closeEndedAgentTabsButton].includes(document.activeElement)) {
    (sessions.get(active)?.tabRecord.element.querySelector('[role=tab]') || homeTab).focus();
  }
});
closeEndedAgentTabsButton.classList.add('close-ended-agent-tabs-button');
closeEndedAgentTabsButton.hidden = true;
tabs.append(homeTab, tabScrollLeft, tabStripViewport, tabScrollRight, groupFilter, closeEndedAgentTabsButton, sessionSwitcherButton);
let selectedTabGroup = localStorage.getItem('tab-group-filter') || '*';
// A tab group linked to a saved workspace, by group name. Opening a workspace links its group, and saving a group links it too.
// The link lasts while the group has tabs, so it is dropped once the group is empty.
const groupWorkspaceIds = new Map();
// The saved workspaces last loaded from the main process (or opened), so linked open tab groups can resolve their color synchronously.
let savedWorkspaceList = [];
let savedWorkspacesLoaded = false;
async function ensureSavedWorkspacesLoaded() {
  if (savedWorkspacesLoaded) return;
  try {
    const all = await api.workspaces();
    if (savedWorkspacesLoaded) return;
    const loaded = Array.isArray(all) ? all.map(item => ({ ...item })) : [];
    for (const cached of savedWorkspaceList) if (!loaded.some(item => item.id === cached.id)) loaded.push(cached);
    savedWorkspaceList = loaded;
    savedWorkspacesLoaded = true;
  } catch {}
}
function cacheSavedWorkspace(saved) {
  if (!saved?.id) return;
  const index = savedWorkspaceList.findIndex(item => item.id === saved.id);
  if (index < 0) savedWorkspaceList.push({ ...saved });
  else savedWorkspaceList[index] = { ...savedWorkspaceList[index], ...saved };
  // A saved object without a color means the workspace has no color; do not keep an older cached color.
  if (!Object.hasOwn(saved, 'color')) delete savedWorkspaceList[index < 0 ? savedWorkspaceList.length - 1 : index].color;
}
// A saved workspace's color is its top-level color. Workspaces saved before colors existed keep their color on the pane
// entries instead, so fall back to the first pane groupColor unless the workspace explicitly has no color.
function savedWorkspaceColor(saved) {
  if (!saved) return '';
  const top = validColor(saved.color || '');
  if (top) return top;
  if (saved.color === '') return '';
  for (const pane of saved.panes || []) {
    const color = validColor(pane?.groupColor || '');
    if (color) return color;
  }
  return '';
}
groupFilter.addEventListener('change', () => {
  selectedTabGroup = groupFilter.value;
  localStorage.setItem('tab-group-filter', selectedTabGroup);
  renderTabs();
  const visible = tabRecords.filter(tab => selectedTabGroup === '*' || (selectedTabGroup === '_' ? !tab.group : tab.group === selectedTabGroup));
  if (visible.length && !visible.includes(sessions.get(active)?.tabRecord)) activate(visible[0].focus, false);
});
function includeTabInSelectedGroup(tab) {
  if (selectedTabGroup === '*' || selectedTabGroup === '_') return;
  assignTabToWorkspace(tab, selectedTabGroup);
}

function updateTabScrollButtons() {
  const rawOverflow = tabStripViewport.scrollWidth - tabStripViewport.clientWidth;
  const maxScroll = Math.max(0, Math.round(rawOverflow));
  const gap = tabScrollLeft.offsetWidth ? parseFloat(getComputedStyle(tabStripViewport.parentElement).columnGap) || 0 : 0;
  const reclaimed = (tabScrollLeft.offsetWidth || 0) + (tabScrollRight.offsetWidth || 0) + 2 * gap;
  const hasOverflow = rawOverflow > reclaimed + 0.5;
  const atStart = tabStripViewport.scrollLeft <= 1;
  const atEnd = tabStripViewport.scrollLeft >= maxScroll - 1;
  tabScrollLeft.hidden = !hasOverflow;
  tabScrollRight.hidden = !hasOverflow;
  tabScrollLeft.disabled = !hasOverflow || atStart;
  tabScrollRight.disabled = !hasOverflow || atEnd;
  tabStripViewport.dataset.overflowLeft = hasOverflow && !atStart ? 'true' : 'false';
  tabStripViewport.dataset.overflowRight = hasOverflow && !atEnd ? 'true' : 'false';
}
// Scrolls only the tab strip viewport so an activated or focused tab stays visible; never scrolls #tabs or the page.
function scrollElementIntoTabViewport(el) {
  if (!el) {
    updateTabScrollButtons();
    return;
  }
  const elRect = el.getBoundingClientRect();
  const vpRect = tabStripViewport.getBoundingClientRect();
  if (elRect.left < vpRect.left + 8) tabStripViewport.scrollLeft -= (vpRect.left + 8 - elRect.left);
  else if (elRect.right > vpRect.right - 8) tabStripViewport.scrollLeft += (elRect.right - (vpRect.right - 8));
  updateTabScrollButtons();
}
function scrollTabStrip(direction) {
  const step = Math.max(180, Math.round(tabStripViewport.clientWidth * 0.65));
  const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (typeof tabStripViewport.scrollBy === 'function') tabStripViewport.scrollBy({ left: direction * step, behavior: reduced ? 'auto' : 'smooth' });
  else tabStripViewport.scrollLeft += direction * step;
  updateTabScrollButtons();
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(updateTabScrollButtons);
}
function bindTabScrollHold(button, direction) {
  let holdTimer = 0;
  let holdInterval = 0;
  const stop = () => { clearTimeout(holdTimer); clearInterval(holdInterval); holdTimer = 0; holdInterval = 0; };
  button.addEventListener('pointerdown', event => {
    button._tabHoldRepeat = false;
    if (event.button !== 0 || button.disabled) return;
    stop();
    holdTimer = setTimeout(() => {
      holdTimer = 0;
      if (button.disabled) return;
      button._tabHoldRepeat = true;
      const tick = () => {
        if (button.disabled) { stop(); return; }
        const before = tabStripViewport.scrollLeft;
        tabStripViewport.scrollLeft += direction * 120;
        updateTabScrollButtons();
        if (tabStripViewport.scrollLeft === before) stop();
      };
      tick();
      holdInterval = setInterval(tick, 140);
    }, 280);
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) button.addEventListener(type, stop);
}
function stopTabDragScroll() {
  clearInterval(tabDragScrollTimer);
  tabDragScrollTimer = 0;
}
function startTabDragScroll(button, direction) {
  if (!(draggedTab || draggedWorkspaceGroup || draggedBookmark) || button.disabled) return;
  stopTabDragScroll();
  tabDragScrollTimer = setInterval(() => {
    if (button.disabled || !(draggedTab || draggedWorkspaceGroup || draggedBookmark)) { stopTabDragScroll(); return; }
    const before = tabStripViewport.scrollLeft;
    tabStripViewport.scrollLeft += direction * 18;
    updateTabScrollButtons();
    if (tabStripViewport.scrollLeft === before) stopTabDragScroll();
  }, 30);
}
tabs.addEventListener('click', event => {
  const control = event.target.closest?.('.tab-scroll-button');
  if (!control?._tabHoldRepeat) return;
  control._tabHoldRepeat = false;
  event.preventDefault();
  event.stopPropagation();
}, true);
for (const [control, direction] of [[tabScrollLeft, -1], [tabScrollRight, 1]]) {
  bindTabScrollHold(control, direction);
  control.addEventListener('dragover', event => {
    if (control.disabled || !(draggedTab || draggedWorkspaceGroup || draggedBookmark)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    startTabDragScroll(control, direction);
  });
  control.addEventListener('dragleave', event => {
    if (event.relatedTarget instanceof Node && control.contains(event.relatedTarget)) return;
    stopTabDragScroll();
  });
  control.addEventListener('drop', event => {
    stopTabDragScroll();
    if (!(draggedTab || draggedWorkspaceGroup || draggedBookmark)) return;
    event.preventDefault();
    event.stopPropagation();
  });
}
tabStripViewport.addEventListener('wheel', event => {
  if (tabStripViewport.scrollWidth <= tabStripViewport.clientWidth + 1 || event.ctrlKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
  event.preventDefault();
  tabStripViewport.scrollLeft += event.deltaY;
  updateTabScrollButtons();
}, { passive: false });
tabStripViewport.addEventListener('scroll', updateTabScrollButtons, { passive: true });
window.addEventListener('resize', updateTabScrollButtons);
if (typeof ResizeObserver === 'function') {
  const tabStripObserver = new ResizeObserver(updateTabScrollButtons);
  tabStripObserver.observe(tabStripViewport);
  tabStripObserver.observe(tabGroups);
}

function reorderWorkspaceGroup(sourceGroupName, targetGroupName, place) {
  const ordered = new Map();
  for (const tab of tabRecords) {
    const key = tab.group || '';
    if (!ordered.has(key)) ordered.set(key, []);
    ordered.get(key).push(tab);
  }
  const entries = [...ordered];
  const sourceIndex = entries.findIndex(([key]) => key === sourceGroupName);
  if (sourceIndex < 0) return false;
  if (targetGroupName === sourceGroupName) return false;
  const [sourceEntry] = entries.splice(sourceIndex, 1);
  let insertIndex;
  if (targetGroupName === null) {
    insertIndex = place === 'start' ? 0 : entries.length;
  } else {
    const targetIndex = entries.findIndex(([key]) => key === targetGroupName);
    if (targetIndex < 0) return false;
    insertIndex = place === 'before' ? targetIndex : targetIndex + 1;
  }
  entries.splice(insertIndex, 0, sourceEntry);
  const next = entries.flatMap(([, tabs]) => tabs);
  tabRecords.splice(0, tabRecords.length, ...next);
  renderTabs();
  syncTabStops();
  return true;
}

function openTabGroups() {
  const groups = new Map();
  for (const tab of tabRecords) {
    const name = tab.group;
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(tab);
  }
  return groups;
}
function renderTabs() {
  updateCloseEndedAgentTabsButton();
  for (const tab of tabRecords) syncTabColor(tab);
  const groups = openTabGroups();
  for (const name of [...groupWorkspaceIds.keys()]) if (!groups.has(name)) groupWorkspaceIds.delete(name);
  const names = [...new Set(tabRecords.map(tab => tab.group).filter(Boolean))];
  renderOpenWorkspaceRows(groups);
  const options = [new Option(t('All Workspaces'), '*'), new Option(t('No Workspace'), '_'), ...names.map(name => new Option(name, name))];
  groupFilter.replaceChildren(...options);
  if (![...groupFilter.options].some(option => option.value === selectedTabGroup)) selectedTabGroup = '*';
  groupFilter.value = selectedTabGroup;
  const prevScrollLeft = tabStripViewport.scrollLeft;
  tabGroups.replaceChildren();
  for (const [name, entries] of groups) {
    if (selectedTabGroup !== '*' && (selectedTabGroup === '_' ? Boolean(name) : name !== selectedTabGroup)) continue;
    const group = document.createElement('div');
    const linked = groupWorkspaceIds.has(name);
    group.className = 'tab-group' + (name ? ' named' : '') + (linked ? ' linked' : '');
    group.dataset.groupName = name;
    if (name) {
      group.setAttribute('role', 'presentation');
      const title = document.createElement('span');
      title.className = 'tab-group-label';
      title.textContent = name;
      title.title = linked ? name + ' · ' + t('Linked to a saved workspace') : name;
      title.draggable = true;
      title.dataset.groupName = name;
      title.addEventListener('dragstart', event => {
        event.stopPropagation();
        clearLayoutDrag();
        draggedWorkspaceGroup = name;
        event.dataTransfer.setData('text/plain', 'PromeFTP workspace-group');
        event.dataTransfer.effectAllowed = 'move';
        group.classList.add('dragging');
      });
      title.addEventListener('dragend', () => clearLayoutDrag());
      const groupColor = resolveGroupColor(name);
      group.style.setProperty('--group-color', groupColor || 'var(--accent)');
      title.addEventListener('contextmenu', event => {
        event.preventDefault();
        chooseMenu([
          [linked ? t('Update Saved Workspace…') : t('Save Workspace…'), () => saveGroupWorkspace(name, entries).catch(showError),
            entries.some(tab => !tab.agent)],
          null,
          [t('Rename Workspace…'), async () => {
            const next = await askName(name, t('Rename Workspace'));
            if (next === undefined || !next.trim()) return;
            const linkedId = groupWorkspaceIds.get(name);
            groupWorkspaceIds.delete(name);
            if (linkedId && !groupWorkspaceIds.has(next.trim())) groupWorkspaceIds.set(next.trim(), linkedId);
            for (const tab of entries) tab.group = next.trim();
            if (selectedTabGroup === name) selectedTabGroup = next.trim();
            renderTabs();
            activate(active, false);
          }],
          [t('Workspace Color…'), tabColorAction(resolveGroupColor(name), t('Workspace Color'), color => {
            applyWorkspaceGroupColor(name, color, { syncSaved: true, resetTabOverrides: true });
          })],
          [t('Remove Tabs from Workspace'), () => {
            for (const tab of entries) assignTabToWorkspace(tab, '');
            groupWorkspaceIds.delete(name);
            if (selectedTabGroup === name) selectedTabGroup = '_';
            renderTabs();
            activate(active, false);
          }],
          null,
          [t('Move Workspace to New Window'), () => moveWorkspaceToNewWindow(name).catch(showError), entries.some(tab => !tab.agent)],
          [t('Close Workspace'), () => requestCloseWorkspace(name).catch(showError)],
        ]);
      });
      group.append(title);
    }
    for (const tab of entries) group.append(tab.element);
    bindLayoutDrop(group, event => {
      if (!draggedWorkspaceGroup && draggedTab?.tab && draggedTab.tab.group !== name) {
        return {
          zone: 'group', effect: 'move', apply: () => {
            const source = draggedTab.tab;
            assignTabToWorkspace(source, name);
            const index = tabRecords.indexOf(source);
            if (index >= 0) tabRecords.splice(index, 1);
            let insertAt = tabRecords.length;
            for (let i = tabRecords.length - 1; i >= 0; i--) {
              if ((tabRecords[i].group || '') === name) { insertAt = i + 1; break; }
            }
            tabRecords.splice(insertAt, 0, source);
            renderTabs();
            syncTabStops();
          },
        };
      }
      if (!draggedWorkspaceGroup || draggedWorkspaceGroup === name) return undefined;
      const rect = group.getBoundingClientRect();
      const place = event.clientX < rect.left + rect.width / 2 ? 'before' : 'after';
      return { zone: place === 'before' ? 'left' : 'right', effect: 'move', apply: () => reorderWorkspaceGroup(draggedWorkspaceGroup, name, place) };
    });
    tabGroups.append(group);
  }
  tabStripViewport.scrollLeft = prevScrollLeft;
  updateTabScrollButtons();
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(updateTabScrollButtons);
  const currentTab = sessions.get(active)?.tabRecord;
    const visibleTabs = tabRecords.filter(tab => selectedTabGroup === '*' || (selectedTabGroup === '_' ? !tab.group : tab.group === selectedTabGroup));
  if (currentTab && !visibleTabs.includes(currentTab)) activate(visibleTabs[0]?.focus, false);
  syncTabStops();
}
// The tab strip is a tablist with roving focus (review R-10): one tab, the selected one or the first when none is selected,
// is in the tab order. Left, Right, Home and End move focus between the tabs that are shown, and wrap at the ends.
function stripTabs() {
  return [...tabGroups.querySelectorAll('[role=tab]')];
}
function syncTabStops(focused) {
  const buttons = stripTabs();
  const stop = buttons.includes(focused) ? focused : buttons.find(button => button.getAttribute('aria-selected') === 'true') || buttons[0];
  for (const button of buttons) button.tabIndex = button === stop ? 0 : -1;
}
tabGroups.addEventListener('keydown', event => {
  const buttons = stripTabs();
  const index = buttons.indexOf(event.target);
  if (index < 0) return;
  const moves = { ArrowRight: (index + 1) % buttons.length, ArrowLeft: (index - 1 + buttons.length) % buttons.length, Home: 0, End: buttons.length - 1 };
  if (!Object.hasOwn(moves, event.key)) return;
  event.preventDefault();
  const next = buttons[moves[event.key]];
  syncTabStops(next);
  next.focus();
  scrollElementIntoTabViewport(next);
  updateTabScrollButtons();
});
function keyboardChoices(dialog, search, list, selector = 'button') {
  dialog.addEventListener('keydown', event => {
    if (event.target !== search && (!list.contains(event.target) || !event.target.matches(selector))) return;
    const choices = [...list.querySelectorAll(selector)].filter(item => !item.disabled && !item.closest('[hidden]'));
    if (!choices.length) return;
    const index = choices.indexOf(document.activeElement);
    const first = search.value.trim() ? Math.max(0, choices.findIndex(item => !item.dataset.keyboardSecondary)) : 0;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      const next = index < 0 ? (direction > 0 ? first : choices.length - 1)
        : (index + direction + choices.length) % choices.length;
      choices[next].focus();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choices[index < 0 ? first : index].click();
    }
  });
}

// ---- Open tab and split pane quick switcher (⌘⇧O) ----
const sessionSwitcherDialog = byId('session-switcher-dialog');
const sessionSwitcherSearch = byId('session-switcher-search');
const sessionSwitcherList = byId('session-switcher-list');
const sessionSwitcherEmpty = byId('session-switcher-empty');
let sessionSwitcherSelected;
// Every open session, in tab order and then pane order, read from tabRecords so tabs hidden by the workspace filter
// are still found. Entries carry the display title, workspace, host, SFTP paths, mode and MRU sequence.
function sessionSwitcherEntries() {
  const entries = [];
  for (const record of tabRecords) {
    const seen = new Set();
    for (const root of [record.root, record.fileLayout?.remotesRoot]) {
      if (!root) continue;
      for (const element of root.querySelectorAll('.pane[data-session]')) {
        if (seen.has(element)) continue;
        seen.add(element);
        const sessionId = element.dataset.session;
        const session = sessions.get(sessionId);
        if (!session) continue;
        const input = session.input || {};
        const title = record.name || input.label || input.host || record.label || session.mode.toUpperCase();
        const host = session.mode === 'local' ? '' : (input.host || '');
        const login = host && input.username ? input.username + '@' + host : host;
        let path = '';
        if (session.mode === 'sftp') {
          const local = session.fileLayout?.directory ?? session.localDirectory;
          path = [session.remoteDirectory, local].filter(Boolean).join(' · ');
        }
        entries.push({
          sessionId, session, tabRecord: record, title, group: record.group || '', host: login, path,
          mode: session.mode, lastActiveSeq: session.lastActiveSeq || record.lastActiveSeq || 0, order: entries.length,
        });
      }
    }
  }
  const counts = new Map();
  for (const entry of entries) {
    const key = entry.title.toLowerCase();
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const ordinals = new Map();
  for (const entry of entries) {
    const key = entry.title.toLowerCase();
    const index = (ordinals.get(key) || 0) + 1;
    ordinals.set(key, index);
    entry.ordinal = counts.get(key) > 1 ? index : 0;
    entry.searchText = [entry.title, entry.group, entry.host, entry.path, entry.mode, entry.ordinal ? '#' + entry.ordinal : '']
      .filter(Boolean).join(' ').toLowerCase();
  }
  return entries;
}
// "Local Shell #2" for duplicate titles, otherwise the tab or bookmark name. Shared by the switcher and snippet hints.
function sessionDisplayLabel(session) {
  if (!session) return '';
  const entry = sessionSwitcherEntries().find(item => item.sessionId === session.id);
  if (entry) return entry.ordinal ? entry.title + ' #' + entry.ordinal : entry.title;
  return session.tabRecord?.name || session.tabRecord?.label || session.input?.label || session.input?.host || session.mode?.toUpperCase() || '';
}
function sessionSwitcherScore(entry, query) {
  if (!query) return 0;
  const title = entry.title.toLowerCase();
  if (title === query) return 6;
  if (title.startsWith(query)) return 5;
  if (title.split(/[\s._/-]+/).some(word => word.startsWith(query))) return 4;
  if (title.includes(query)) return 3;
  return entry.searchText.includes(query) ? 2 : -1;
}
function highlightSessionSwitcherRow(row) {
  sessionSwitcherSelected = row;
  if (row) sessionSwitcherSearch.setAttribute('aria-activedescendant', row.id);
  else sessionSwitcherSearch.removeAttribute('aria-activedescendant');
  for (const item of sessionSwitcherList.children) {
    const current = item === row;
    item.classList.toggle('selected', current);
    item.setAttribute('aria-selected', String(current));
  }
  row?.scrollIntoView({ block: 'nearest' });
}
function sessionSwitcherRow(entry) {
  const row = button('', () => chooseSessionSwitcher(entry));
  row.id = 'session-switcher-option-' + entry.sessionId;
  row.className = 'session-switcher-item';
  row.dataset.sessionId = entry.sessionId;
  row.dataset.mode = entry.mode;
  row.setAttribute('role', 'option');
  row.setAttribute('aria-selected', 'false');
  const main = document.createElement('span');
  main.className = 'session-switcher-main';
  const heading = document.createElement('span');
  heading.className = 'session-switcher-heading';
  const title = document.createElement('strong');
  title.className = 'session-switcher-title';
  title.textContent = entry.title;
  heading.append(title);
  if (entry.ordinal) {
    const ordinal = document.createElement('span');
    ordinal.className = 'session-switcher-ordinal';
    ordinal.textContent = '#' + entry.ordinal;
    heading.append(ordinal);
  }
  if (entry.group) {
    const group = document.createElement('span');
    group.className = 'session-switcher-group';
    group.textContent = entry.group;
    heading.append(group);
  }
  main.append(heading);
  const detail = [entry.host, entry.path].filter(Boolean).join(' · ');
  if (detail) {
    const subtitle = document.createElement('span');
    subtitle.className = 'session-switcher-subtitle';
    subtitle.textContent = detail;
    main.append(subtitle);
  }
  const mode = document.createElement('span');
  mode.className = 'session-switcher-mode';
  mode.textContent = entry.mode === 'local' ? 'LOCAL' : entry.mode.toUpperCase();
  row.append(main, mode);
  return row;
}
function renderSessionSwitcher(query = '') {
  const needle = String(query || '').trim().toLowerCase();
  const ranked = sessionSwitcherEntries()
    .map(entry => ({ entry, score: sessionSwitcherScore(entry, needle) }))
    .filter(item => item.score >= 0)
    .sort((a, b) => b.score - a.score || b.entry.lastActiveSeq - a.entry.lastActiveSeq || a.entry.order - b.entry.order);
  sessionSwitcherList.replaceChildren(...ranked.map(({ entry }) => sessionSwitcherRow(entry)));
  sessionSwitcherEmpty.hidden = ranked.length > 0;
  highlightSessionSwitcherRow(sessionSwitcherList.firstElementChild);
}
function chooseSessionSwitcher(entry) {
  const target = sessions.get(entry.sessionId);
  if (!target || !tabRecords.includes(entry.tabRecord)) { renderSessionSwitcher(sessionSwitcherSearch.value); return; }
  if (sessionSwitcherDialog.open) sessionSwitcherDialog.close();
  if (selectedTabGroup !== '*' && !inTabGroupFilter(entry.tabRecord)) {
    selectedTabGroup = '*';
    localStorage.setItem('tab-group-filter', selectedTabGroup);
    renderTabs();
  }
  activate(entry.sessionId, true);
  if (target.mode === 'sftp') {
    const focusTarget = target.pane.querySelector('.file-tools button, .file-name, button, [tabindex]');
    (focusTarget || target.pane).focus?.();
  }
}
function showSessionSwitcher() {
  if (sessionSwitcherDialog.open) {
    sessionSwitcherSearch.focus();
    sessionSwitcherSearch.select();
    return;
  }
  sessionSwitcherSearch.value = '';
  renderSessionSwitcher('');
  sessionSwitcherDialog.showModal();
  sessionSwitcherSearch.focus();
}
byId('close-session-switcher').addEventListener('click', () => sessionSwitcherDialog.close());
sessionSwitcherSearch.addEventListener('input', () => renderSessionSwitcher(sessionSwitcherSearch.value));
sessionSwitcherSearch.addEventListener('keydown', event => {
  if (event.isComposing) return;
  const rows = [...sessionSwitcherList.children];
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    if (!rows.length) return;
    const index = rows.indexOf(sessionSwitcherSelected);
    const step = event.key === 'ArrowDown' ? 1 : -1;
    highlightSessionSwitcherRow(rows[index < 0 ? (step > 0 ? 0 : rows.length - 1) : (index + step + rows.length) % rows.length]);
  } else if (event.key === 'Enter') {
    event.preventDefault();
    const row = sessionSwitcherSelected || rows[0];
    const entry = row && sessionSwitcherEntries().find(item => item.sessionId === row.dataset.sessionId);
    if (entry) chooseSessionSwitcher(entry);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    sessionSwitcherDialog.close();
  }
});
sessionSwitcherList.addEventListener('keydown', event => {
  if (event.key === 'Escape') { event.preventDefault(); sessionSwitcherDialog.close(); }
});
sessionSwitcherDialog.addEventListener('close', () => { if (!sessionSwitcherDialog.open) highlightSessionSwitcherRow(null); });

const configDialog = byId('config-dialog');
const configSearch = byId('alias-search');
const configFiles = byId('config-files');
const configField = editor.elements.namedItem('configPath');
const configMessage = byId('config-message');
keyboardChoices(configDialog, configSearch, byId('aliases'));
async function renderConfigFiles(ticket = configRequest) {
  const registered = await api['config-files']();
  if (ticket !== configRequest) return;
  const activeFile = configField.value;
  const files = new Set(registered);
  if (activeFile) files.add(activeFile);
  configFiles.replaceChildren(new Option('~/.ssh/config', ''), ...[...files].map(file => new Option(file, file)));
  configFiles.value = activeFile;
  configFiles.title = activeFile || '~/.ssh/config';
  byId('remove-config-file').disabled = !registered.includes(activeFile);
}
let configRequest = 0;
async function refreshConfigDialog() {
  const ticket = ++configRequest;
  ++aliasRequest;
  configAliases = [];
  renderAliases();
  configMessage.textContent = t('Loading SSH config…');
  let timer;
  try {
    await Promise.race([
      (async () => {
        await renderConfigFiles(ticket);
        if (ticket === configRequest) await refreshAliases();
      })(),
      new Promise((_, reject) => { timer = setTimeout(() => reject(Error(t('SSH config timed out. Check Include paths and retry.'))), 10000); }),
    ]);
    if (ticket === configRequest) configMessage.textContent = '';
  } catch (error) {
    if (ticket !== configRequest) return;
    ++configRequest;
    ++aliasRequest;
    configAliases = [];
    renderAliases();
    configMessage.textContent = error.message;
  } finally { clearTimeout(timer); }
}
configDialog.addEventListener('close', () => { ++configRequest; ++aliasRequest; });
function useConfig(file) {
  configField.value = file;
  refreshAliasEndpoint();
  return refreshConfigDialog();
}
byId('rail-config').addEventListener('click', async () => {
  configSearch.value = '';
  if (!configDialog.open) configDialog.showModal();
  configSearch.focus();
  await refreshConfigDialog();
});
byId('close-config').addEventListener('click', () => configDialog.close());
configSearch.addEventListener('input', renderAliases);
configFiles.addEventListener('change', () => useConfig(configFiles.value));
byId('add-config-file').addEventListener('click', async () => {
  try {
    const file = await api['choose-config']();
    if (!file) return;
    await api['register-config'](file);
    await useConfig(file);
  } catch (error) { configMessage.textContent = error.message; }
});
const sshConfigEditor = byId('ssh-config-editor');
const sshConfigSections = byId('ssh-config-sections');
let sshConfigDocument;
let sshConfigFile;
let sshConfigTargetHost = '';
let sshConfigSuggestedKex = '';
let sshConfigOriginalContent = '';
function parseSshConfig(contents) {
  const document = { global: [], sections: [] };
  let current;
  for (const line of contents.split(/\r?\n/)) {
    const header = /^(\s*)(Host|Match)(?:\s+|=)(.*)$/i.exec(line);
    if (header) {
      current = { type: header[2].toLowerCase(), indent: header[1], value: header[3], lines: [] };
      document.sections.push(current);
    } else (current ? current.lines : document.global).push(line);
  }
  return document;
}
function serializeSshConfig(document) {
  const sections = document.sections.map(section =>
    [section.indent + (section.type === 'host' ? 'Host' : 'Match') + ' ' + section.value, ...section.lines].join('\n'));
  const global = document.global.join('\n');
  return global + (sections.length ? (global && !global.endsWith('\n') ? '\n' : '') + sections.join('\n') : '');
}
function configDirective(line) {
  return /^(\s*)([A-Za-z][\w-]*)(?:\s+|=)(.*)$/.exec(line);
}
function addSshDirective(section, name, value) {
  const existing = section.lines.findIndex(line => configDirective(line)?.[2].toLowerCase() === name.toLowerCase());
  if (existing >= 0) {
    const parsed = configDirective(section.lines[existing]);
    const current = parsed[3].trim();
    if (/^[\^\-]/.test(current)) throw Error(t('This KEX list uses an advanced operator; edit it manually in the directive field.'));
    const additive = current.startsWith('+');
    const values = (additive ? current.slice(1) : current).split(/[\s,]+/).filter(Boolean);
    const algorithm = value.replace(/^\+/, '');
    if (!values.includes(algorithm)) values.push(algorithm);
    section.lines[existing] = parsed[1] + parsed[2] + ' ' + (additive ? '+' : '') + values.join(',');
  } else section.lines.push('\t' + name + ' ' + value);
}
function renderConfigDirectives(section, container) {
  if (section.type === 'match') {
    const raw = document.createElement('pre');
    raw.className = 'ssh-config-raw';
    raw.textContent = section.lines.join('\n');
    container.append(raw);
    return;
  }
  const rows = document.createElement('div');
  rows.className = 'ssh-config-directives';
  section.lines.forEach((line, index) => {
    const parsed = configDirective(line);
    if (!parsed || line.trimStart().startsWith('#')) return;
    const row = document.createElement('div');
    row.className = 'ssh-config-directive';
    const key = document.createElement('input');
    key.value = parsed[2]; key.dataset.directive = ''; key.setAttribute('aria-label', t('SSH config directive'));
    const value = document.createElement('input');
    value.value = parsed[3]; value.setAttribute('aria-label', parsed[2] + ' value');
    const remove = iconButton('trash', 'Remove directive', () => {
      section.lines[index] = '';
      row.remove();
    });
    const update = () => {
      if (!/^[A-Za-z][\w-]*$/.test(key.value.trim()) || ['host', 'match'].includes(key.value.trim().toLowerCase()) ||
          !value.value.trim() || /[\r\n\0]/.test(value.value)) return;
      section.lines[index] = parsed[1] + key.value.trim() + ' ' + value.value;
    };
    key.addEventListener('change', update);
    value.addEventListener('input', update);
    row.append(key, value, remove);
    rows.append(row);
  });
  container.append(rows);
}
function renderSshConfigEditor() {
  sshConfigSections.replaceChildren();
  const global = document.createElement('section');
  global.className = 'ssh-config-section';
  const globalTitle = document.createElement('h3'); globalTitle.textContent = t('Global options');
  global.append(globalTitle);
  renderConfigDirectives({ type: 'global', lines: sshConfigDocument.global }, global);
  const globalAdd = button(t('Add directive'), () => {
    sshConfigDocument.global.push('\tNewOption value');
    renderSshConfigEditor();
    const fields = sshConfigSections.querySelectorAll('.ssh-config-directive input[data-directive]');
    fields[fields.length - 1]?.focus(); fields[fields.length - 1]?.select();
  });
  global.classList.toggle('empty', !sshConfigDocument.global.some(configDirective));
  global.append(globalAdd);
  sshConfigSections.append(global);
  for (const section of sshConfigDocument.sections) {
    const group = document.createElement('section'); group.className = 'ssh-config-section';
    if (section.type === 'match') {
      const title = document.createElement('h3'); title.textContent = t('Match section · preserved') + ' · ' + section.value;
      group.append(title);
      renderConfigDirectives(section, group);
      sshConfigSections.append(group);
      continue;
    }
    const header = document.createElement('div'); header.className = 'ssh-config-section-header';
    const patterns = document.createElement('input'); patterns.value = section.value;
    patterns.setAttribute('aria-label', t('Host patterns'));
    patterns.addEventListener('input', () => { section.value = patterns.value.replace(/[\r\n\0]/g, ''); });
    const removeHost = iconButton('trash', t('Remove Host section'), () => {
      sshConfigDocument.sections.splice(sshConfigDocument.sections.indexOf(section), 1);
      renderSshConfigEditor();
    });
    header.append(patterns, removeHost); group.append(header);
    renderConfigDirectives(section, group);
    const tools = document.createElement('div'); tools.className = 'ssh-config-section-tools';
    tools.append(button(t('Add directive'), () => {
      section.lines.push('\tNewOption value');
      renderSshConfigEditor();
      const fields = sshConfigSections.querySelectorAll('.ssh-config-section input[data-directive]');
      fields[fields.length - 1]?.focus();
    }));
    if (sshConfigTargetHost && section.value.split(/\s+/).includes(sshConfigTargetHost)) {
      const algorithm = sshConfigSuggestedKex || 'diffie-hellman-group14-sha1';
      tools.append(button(t('Add KEX compatibility') + ' · ' + algorithm, () => {
        try {
          if (sshConfigDocument.global.some(line => configDirective(line)?.[2].toLowerCase() === 'kexalgorithms')) {
            throw Error(t('A global KexAlgorithms setting takes precedence. Edit that directive to change it for every host.'));
          }
          addSshDirective(section, 'KexAlgorithms', '+' + algorithm);
          renderSshConfigEditor();
          byId('ssh-config-editor-message').textContent = t('Added for this Host section. Save to apply.');
        } catch (error) { byId('ssh-config-editor-message').textContent = error.message; }
      }));
    }
    group.append(tools);
    sshConfigSections.append(group);
  }
}
async function openSshConfigEditor(file = configFiles.value, targetHost = '', suggestedKex = '') {
  const registered = await api['config-files']();
  if (file && !registered.includes(file)) await api['register-config'](file);
  const result = await api['edit-config-file'](file);
  sshConfigFile = result.path;
  sshConfigOriginalContent = result.content;
  sshConfigTargetHost = targetHost;
  sshConfigSuggestedKex = suggestedKex;
  byId('ssh-config-editor-title').textContent = t('SSH config');
  sshConfigDocument = parseSshConfig(result.content);
  if (targetHost) {
    let targetSection = sshConfigDocument.sections.find(section => section.type === 'host' && section.value.trim() === targetHost);
    if (targetSection) sshConfigDocument.sections.splice(sshConfigDocument.sections.indexOf(targetSection), 1);
    else targetSection = { type: 'host', indent: '', value: targetHost, lines: [] };
    sshConfigDocument.sections.unshift(targetSection);
  }
  byId('ssh-config-editor-path').textContent = sshConfigFile;
  byId('ssh-config-editor-message').textContent = '';
  renderSshConfigEditor();
  sshConfigEditor.showModal();
}
byId('edit-config-file').addEventListener('click', () => openSshConfigEditor().catch(error => {
  configMessage.textContent = error.message;
}));
byId('close-ssh-config-editor').addEventListener('click', () => sshConfigEditor.close());
byId('cancel-ssh-config').addEventListener('click', () => sshConfigEditor.close());
byId('add-ssh-host').addEventListener('click', () => {
  sshConfigDocument.sections.push({ type: 'host', indent: '', value: 'new-host', lines: [] });
  renderSshConfigEditor();
  const fields = sshConfigSections.querySelectorAll('.ssh-config-section-header input');
  fields[fields.length - 1]?.focus(); fields[fields.length - 1]?.select();
});
byId('save-ssh-config').addEventListener('click', async () => {
  try {
    const content = serializeSshConfig(sshConfigDocument);
    const directives = [...sshConfigDocument.global, ...sshConfigDocument.sections.flatMap(section => section.lines)];
    const incomplete = directives.some(line => {
      const directive = configDirective(line);
      return directive && (['host', 'match'].includes(directive[2].toLowerCase()) || !directive[3].trim());
    });
    if (/\bNewOption(?:\s+value)?\s*$/m.test(content) || incomplete || sshConfigDocument.sections.some(section =>
        section.type === 'host' && (!section.value.trim() || /^new-host$/i.test(section.value.trim())))) {
      throw Error(t('Finish the new directive or Host entry before saving.'));
    }
    await api['save-config-file'](sshConfigFile, content, sshConfigOriginalContent);
    sshConfigOriginalContent = content;
    await refreshConfigDialog();
  byId('ssh-config-editor-message').textContent = t('Saved. OpenSSH will use these settings on the next connection.');
  } catch (error) { byId('ssh-config-editor-message').textContent = error.message; }
});
byId('remove-config-file').addEventListener('click', async () => {
  try {
    await api['unregister-config'](configFiles.value);
    await useConfig('');
  } catch (error) { configMessage.textContent = error.message; }
});
const bookmarksTab = byId('sidebar-bookmarks');
const historyTab = byId('sidebar-history');
const workspacesTab = byId('sidebar-workspaces');
const historyMessage = byId('history-message');
const historySearch = byId('history-search');
const historyPanel = byId('history-panel');
const sidebarWorkspacePanel = byId('sidebar-workspace-panel');
let historyEntries = [];
function renderConnectionHistory() {
  const query = historySearch.value.trim().toLowerCase();
  const list = byId('history-list');
  list.replaceChildren();
  for (const entry of historyEntries) {
    const { input, mode } = entry;
    if (![input.label, input.host, input.hostname, input.username, mode].some(value => value?.toLowerCase().includes(query))) continue;
    const row = document.createElement('div');
    row.className = 'bookmark-row history-row';
    const open = button(input.label || input.host, () => start(input, mode));
    open.className = 'host';
    open.title = input.host;
    const detail = document.createElement('small');
    detail.textContent = mode.toUpperCase() + ' · ' + new Date(entry.connectedAt).toLocaleString();
    open.append(detail);
    const menu = () => chooseMenu([
      ['Edit & Bookmark…', async () => {
        const saved = await api['save-profile'](input);
        await refresh();
        edit(saved, mode);
        if (saved.agentGrantSkipped) showError(Error(bookmarkAgentGrantNotice(saved)));
      }],
      ['Open Connection', () => start(input, mode)],
      null,
      ['Add to Bookmarks', async () => {
        const saved = await api['save-profile'](input);
        await refresh();
        historyMessage.textContent = bookmarkAgentGrantNotice(saved);
      }],
      ['Remove from History', async () => {
        await api['remove-history-item'](entry.id);
        await refreshHistory();
      }],
    ]).catch(error => { historyMessage.textContent = error.message; });
    row.append(open);
    row.addEventListener('contextmenu', event => { event.preventDefault(); menu(); });
    list.append(row);
  }
  if (!list.childElementCount) {
    const empty = document.createElement('p');
    empty.className = 'empty-hosts';
    empty.textContent = query ? 'No matching connections' : 'No connections yet';
    list.append(empty);
  }
}
async function refreshHistory() {
  historyMessage.textContent = '';
  try {
    historyEntries = await api['connection-history']();
    renderConnectionHistory();
  } catch (error) { historyMessage.textContent = error.message; }
}
function selectSidebarTab(view, persist = true) {
  if (!['bookmarks', 'history', 'workspaces'].includes(view)) view = 'bookmarks';
  byId('bookmark-panel').hidden = view !== 'bookmarks';
  historyPanel.hidden = view !== 'history';
  sidebarWorkspacePanel.hidden = view !== 'workspaces';
  for (const [name, tab] of [['bookmarks', bookmarksTab], ['history', historyTab], ['workspaces', workspacesTab]]) {
    tab.setAttribute('aria-selected', String(view === name));
    tab.tabIndex = view === name ? 0 : -1;
  }
  if (view === 'history') refreshHistory();
  if (view === 'workspaces') refreshSidebarWorkspaces();
  if (persist) try { localStorage.setItem('sidebar-tab', view); } catch {}
}
bookmarksTab.addEventListener('click', () => selectSidebarTab('bookmarks'));
historyTab.addEventListener('click', () => selectSidebarTab('history'));
workspacesTab.addEventListener('click', () => selectSidebarTab('workspaces'));
bookmarksTab.parentElement.addEventListener('keydown', event => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const options = [bookmarksTab, historyTab, workspacesTab];
  const current = options.indexOf(event.target);
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
    : (current + (event.key === 'ArrowRight' ? 1 : options.length - 1)) % options.length;
  selectSidebarTab(['bookmarks', 'history', 'workspaces'][next]);
  options[next].focus();
});
try { selectSidebarTab(localStorage.getItem('sidebar-tab') || 'bookmarks', false); }
catch { selectSidebarTab('bookmarks', false); }
historySearch.addEventListener('input', renderConnectionHistory);
byId('add-bookmark-folder').addEventListener('click', () => editBookmarkFolder());

byId('add-rule').addEventListener('click', () => {
  const rules = byId('auth-rules');
  if (rules.querySelectorAll('.auth-rule').length >= 5) return;
  if (!rules.children.length) {
    const info = document.createElement('p');
    info.textContent = t('One reply per match. This connection only.');
    rules.append(info);
  }
  const row = document.createElement('div');
  row.className = 'auth-rule';
  const prompt = document.createElement('input');
  prompt.placeholder = t('Exact prompt');
  prompt.setAttribute('aria-label', t('Exact prompt'));
  const answer = document.createElement('input');
  answer.type = 'password';
  answer.autocomplete = 'off';
  answer.placeholder = t('Reply');
  answer.setAttribute('aria-label', t('Automatic reply'));
  row.append(prompt, passwordField(answer), iconButton('trash', t('Remove rule'), () => {
    row.remove();
    if (!rules.querySelector('.auth-rule')) rules.replaceChildren();
  }));
  rules.append(row);
  prompt.focus();
});
byId('search').addEventListener('input', renderHosts);
const sidebarResize = byId('sidebar-resize');
function resizeSidebar(value) {
  const width = Math.max(164, Math.min(360, Math.round(value)));
  document.body.style.setProperty('--sidebar-width', width + 'px');
  sidebarResize.setAttribute('aria-valuenow', width);
  updateTabScrollButtons();
  return width;
}
let sidebarWidth = resizeSidebar(Number(localStorage.getItem('sidebar-width')) || 184);
function rememberSidebarWidth() {
  localStorage.setItem('sidebar-width', String(sidebarWidth));
}
sidebarResize.addEventListener('pointerdown', event => sidebarResize.setPointerCapture(event.pointerId));
sidebarResize.addEventListener('pointermove', event => {
  if (sidebarResize.hasPointerCapture(event.pointerId)) sidebarWidth = resizeSidebar(event.clientX);
});
sidebarResize.addEventListener('lostpointercapture', rememberSidebarWidth);
sidebarResize.addEventListener('keydown', event => {
  if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
  event.preventDefault();
  sidebarWidth = resizeSidebar(sidebarWidth + (event.key === 'ArrowRight' ? 12 : -12));
  rememberSidebarWidth();
});
byId('toggle-sidebar').addEventListener('click', event => {
  const collapsed = document.body.classList.toggle('sidebar-hidden');
  event.currentTarget.setAttribute('aria-expanded', String(!collapsed));
  updateTabScrollButtons();
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(updateTabScrollButtons);
});
byId('rail-local').addEventListener('click', () => start({ label: 'Local Shell' }, 'local'));
byId('rail-sftp').addEventListener('click', () => edit(undefined, 'sftp'));
byId('reload-aliases').addEventListener('click', refreshConfigDialog);
editor.elements.namedItem('configPath').addEventListener('change', () => refreshAliases().catch(showError));
function renderAliases() {
  const query = byId('alias-search').value;
  const list = byId('aliases');
  const configPath = editor.elements.namedItem('configPath').value;
  list.replaceChildren();
  for (const alias of configAliases) {
    const details = configAliasDetails.get(alias);
    if (!aliasMatchesSearch(query, alias, details)) continue;
    const item = button(alias, () => {
      configDialog.addEventListener('close', () => {
        destinationField.focus();
        destinationField.setSelectionRange(alias.length, alias.length);
      }, { once: true });
      configDialog.close();
      edit({ label: alias, host: alias, configPath, usesAlias: true }, editor.dataset.intent === 'sftp' ? 'sftp' : 'ssh', splitDraft);
    });
    item.className = 'host alias';
    if (details?.hostname && details.hostname.toLowerCase() !== alias.toLowerCase()) {
      const hostname = document.createElement('small');
      hostname.textContent = details.hostname;
      item.append(hostname);
      item.title = details.hostname;
    }
    list.append(item);
  }
}
async function refreshAliases() {
  const request = ++aliasRequest;
  const file = editor.elements.namedItem('configPath').value;
  const names = await api['config-aliases'](file);
  if (request !== aliasRequest) return;
  configAliases = names;
  configAliasDetails = new Map();
  renderAliases();
  loadAliasDetails(file, names, request);
}
// The names are already listed. ssh -G resolves the details in the background (main process, eight at a time), and
// the list is filtered again when they arrive. The dialog does not wait for this.
function loadAliasDetails(file, names, request) {
  if (!names.length) return;
  api['config-aliases'](file, names).then(details => {
    if (request !== aliasRequest) return;
    configAliasDetails = new Map(details.map(item => [item.name, item]));
    renderAliases();
  }, () => {});
}
byId('choose-config').addEventListener('click', async () => {
  try {
    const file = await api['choose-config']();
    if (file) {
      await api['register-config'](file);
      await useConfig(file);
    }
  } catch (error) { showError(error); }
});
byId('new-host').addEventListener('click', () => {
  edit(undefined, 'ssh', splitDraft);
  editor.elements.namedItem('host').focus();
});
byId('choose-key').addEventListener('click', async () => {
  try {
    const file = await api['choose-key']();
    if (file) {
      const key = editor.elements.namedItem('keyPath');
      key.value = file;
      delete key.dataset.configValue;
      refreshAliasEndpoint();
    }
  } catch (error) { showError(error); }
});
const destinationField = editor.elements.namedItem('host');
const loginField = editor.elements.namedItem('username');
const splitDestinationButton = byId('split-destination');
let usesAlias = false;
let endpointRequest = 0;

function connectionInput() {
  const input = Object.fromEntries(new FormData(editor));
  delete input.password;
  delete input.rememberPassword;
  const keyField = editor.elements.namedItem('keyPath');
  if (usesAlias && keyField.dataset.configValue && keyField.value === keyField.dataset.configValue) delete input.keyPath;
  input.port = input.port ? Number(input.port) : null;
  input.pam = editor.elements.namedItem('pam').checked;
  input.usesAlias = usesAlias;
  input.id = selected;
  return input;
}

let passwordStateRequest = 0;
async function refreshSavedPassword() {
  const request = ++passwordStateRequest;
  try {
    const saved = await api['ssh-password-saved'](connectionInput());
    if (request !== passwordStateRequest) return;
    if (!passwordInput.value && saved) {
      passwordInput.value = saved;
      rememberPasswordInput.checked = true;
    }
  } catch { /* An incomplete connection form cannot have a saved password. */ }
}
byId('close-effective').addEventListener('click', () => {
  byId('effective').hidden = true;
  byId('close-effective').hidden = true;
});

async function refreshAliasEndpoint(checkLegacy = false) {
  const request = ++endpointRequest;
  const panel = byId('alias-endpoint');
  const hostname = byId('alias-hostname');
  const key = editor.elements.namedItem('keyPath');
  if (usesAlias && key.dataset.configValue && key.value === key.dataset.configValue) {
    key.value = '';
    delete key.dataset.configValue;
  }
  panel.hidden = !usesAlias;
  hostname.disabled = !usesAlias;
  const port = editor.elements.namedItem('port');
  hostname.placeholder = 'Resolving config…';
  loginField.placeholder = 'Default';
  port.placeholder = 'Port';
  for (const field of [loginField, port]) field.title = usesAlias ? 'Leave blank to use SSH config' : '';
  byId('alias-field-label').hidden = !usesAlias;
  const label = usesAlias ? 'SSH alias' : 'Hostname or IP';
  destinationField.placeholder = label;
  destinationField.setAttribute('aria-label', label);
  if (!usesAlias && !checkLegacy) return;
  const input = connectionInput();
  try {
    if (!usesAlias) {
      const aliases = await api['config-aliases'](input.configPath);
      if (request !== endpointRequest || !aliases.includes(input.host)) return;
      usesAlias = true;
      refreshSavedPassword();
      return refreshAliasEndpoint();
    }
    const config = await api['effective-config']({ ...input, hostname: '', username: '', port: null });
    if (request !== endpointRequest) return;
    const value = name => new RegExp('^' + name + ' (.+)$', 'm').exec(config)?.[1]?.trim();
    const resolvedHostname = value('hostname');
    const resolvedUser = value('user');
    const resolvedPort = value('port');
    const resolvedKeyName = value('identityfile');
    const resolvedKey = resolvedKeyName ? await api['inspect-identity-file'](resolvedKeyName) : null;
    if (request !== endpointRequest) return;
    const currentKey = key.value ? await api['inspect-identity-file'](key.value) : null;
    if (request !== endpointRequest) return;
    if (currentKey && !currentKey.available && resolvedKey?.path === currentKey.path) {
      key.value = '';
      delete key.dataset.configValue;
    }
    if (!hostname.value && resolvedHostname && resolvedHostname !== 'none') hostname.value = resolvedHostname;
    hostname.placeholder = resolvedHostname || 'From SSH config';
    if (!loginField.value && resolvedUser && resolvedUser !== 'none') loginField.value = resolvedUser;
    if (!port.value && resolvedPort && resolvedPort !== 'none') port.value = resolvedPort;
    if (!key.value && resolvedKey?.available) {
      key.value = resolvedKey.path;
      key.dataset.configValue = resolvedKey.path;
    } else if (resolvedKey?.available && key.value === resolvedKey.path) {
      key.dataset.configValue = resolvedKey.path;
    }
    loginField.placeholder = 'Default';
    port.placeholder = 'Port';
    refreshSavedPassword();
  } catch {
    if (request === endpointRequest) hostname.placeholder = 'Config unavailable';
  }
}

byId('resolve-alias').addEventListener('click', async () => {
  if (!usesAlias) return;
  const button = byId('resolve-alias');
  button.disabled = true;
  try {
    const config = await api['effective-config']({ ...connectionInput(), hostname: '', username: '', port: null });
    const values = Object.fromEntries(config.split('\n').map(line => {
      const separator = line.indexOf(' ');
      return separator < 0 ? [line, ''] : [line.slice(0, separator), line.slice(separator + 1).trim()];
    }));
    const resolvedHost = byId('alias-hostname').value.trim() || values.hostname;
    if (!resolvedHost || resolvedHost === 'none') throw new Error('No hostname is configured for this alias.');
    destinationField.value = resolvedHost;
    byId('alias-hostname').value = '';
    if (!loginField.value && values.user && values.user !== 'none') loginField.value = values.user;
    const port = editor.elements.namedItem('port');
    if (!port.value && values.port && values.port !== 'none') port.value = values.port;
    const key = editor.elements.namedItem('keyPath');
    const firstIdentity = /^identityfile (.+)$/m.exec(config)?.[1]?.trim();
    if (!key.value && firstIdentity && firstIdentity !== 'none') {
      const resolvedKey = await api['inspect-identity-file'](firstIdentity);
      if (resolvedKey?.available) key.value = resolvedKey.path;
    }
    delete key.dataset.configValue;
    usesAlias = false;
    refreshAliasEndpoint();
    refreshDestinationPreview();
    refreshSavedPassword();
  } catch (error) {
    showError(error);
  } finally {
    button.disabled = false;
  }
});

function refreshDestinationPreview() {
  const address = destinationField.value.trim();
  const separator = address.lastIndexOf('@');
  const host = address.slice(separator + 1);
  const username = address.slice(0, separator);
  const valid = separator > 0 && host && !address.startsWith('-') && !host.startsWith('-') && !/[\s/]/.test(address);
  byId('destination-preview').hidden = !valid;
  if (!valid) return;
  byId('destination-host').textContent = host;
  byId('destination-user').textContent = username;
  const existingUser = loginField.value.trim();
  const conflict = Boolean(existingUser && existingUser !== username);
  splitDestinationButton.disabled = conflict;
  byId('destination-conflict').hidden = !conflict;
  return { host, username, conflict };
}
destinationField.addEventListener('input', () => {
  if (usesAlias) {
    byId('alias-hostname').value = '';
    const key = editor.elements.namedItem('keyPath');
    if (key.dataset.configValue && key.value === key.dataset.configValue) key.value = '';
    delete key.dataset.configValue;
  }
  usesAlias = false;
  refreshAliasEndpoint();
  refreshDestinationPreview();
  refreshSavedPassword();
});
editor.addEventListener('change', event => {
  if (event.target.name === 'configPath') refreshAliasEndpoint();
  if (['configPath', 'port', 'username', 'hostname', 'keyPath'].includes(event.target.name)) refreshSavedPassword();
});
loginField.addEventListener('input', refreshDestinationPreview);
splitDestinationButton.addEventListener('click', () => {
  const destination = refreshDestinationPreview();
  if (!destination || destination.conflict) return;
  destinationField.value = destination.host;
  loginField.value = destination.username;
  usesAlias = false;
  refreshAliasEndpoint();
  byId('effective').hidden = true;
  byId('close-effective').hidden = true;
  refreshDestinationPreview();
  loginField.focus();
});
editor.addEventListener('submit', async event => {
  event.preventDefault();
  const input = connectionInput();
  const password = passwordInput.value;
  const rememberPassword = rememberPasswordInput.checked;
  try {
    if (['update-bookmark', 'save-bookmark-copy'].includes(event.submitter?.value)) {
      if (event.submitter.value === 'save-bookmark-copy') input.id = undefined;
      else if (!selected) throw Error('Select a bookmark to update, or use Save as New Bookmark.');
      const entry = await api['save-profile'](input);
      await refresh();
      selected = entry.id;
      byId('update-bookmark').disabled = false;
      renderHosts();
      const notice = bookmarkAgentGrantNotice(entry);
      message.className = notice ? 'error' : '';
      message.textContent = notice || (event.submitter.value === 'save-bookmark-copy' ? t('New bookmark created') : t('Bookmark changes saved'));
    } else if (event.submitter?.value === 'effective') {
      const output = byId('effective');
      output.textContent = await api['effective-config'](input);
      output.hidden = false;
      byId('close-effective').hidden = false;
    } else {
      const rules = [...byId('auth-rules').querySelectorAll('.auth-rule')].map(row => {
        const [prompt, answer] = row.querySelectorAll('input');
        return { prompt: prompt.value, answer: answer.value };
      });
      if (rules.length) input.pam = true;
      if (splitDraft) {
        const { session, axis } = splitDraft;
        if (!sessions.has(session.id)) throw Error('The split target is no longer open.');
        createSplit(session, axis, input, session.mode === 'sftp' ? 'sftp' : 'ssh', rules, undefined, { password, rememberPassword, fromEditor: true });
        editor.querySelector('[value=ssh]').hidden = false;
        splitDraft = undefined;
        byId('cancel-split-connect').hidden = true;
        editor.querySelector('[value=sftp]').hidden = false;
        byId('editor-title').textContent = t('Connect');
      } else start(input, event.submitter?.value === 'sftp' ? 'sftp' : 'ssh', { rules, password, rememberPassword, fromEditor: true });
      byId('auth-rules').replaceChildren();
    }
  } catch (error) { showError(error); }
});

// The line shown for a failed backup. Known causes have their own sentence; anything else shows the first stderr line.
function backupProblemText(item) {
  switch (item.error) {
    case 'PERMISSION': return t('You don\'t have permission to write in this folder.');
    case 'NO_SPACE': return t('The server is out of disk space.');
    case 'BACKUP_NAME_TAKEN': return t('Too many backups with this name were made in the same second.');
    case 'LINK': return t('Links can\'t be backed up. Back up the original instead.');
    case 'TIMEOUT': return t('Backup took too long and was stopped. Check the folder before retrying.');
    default: return t('Backup failed') + ': ' + (item.detail || item.error);
  }
}
function status(session, value, failed = false) {
  session.status.textContent = t(value);
  session.status.hidden = value === 'Connected' && !failed;
  session.status.classList.toggle('error', failed);
}
// Count sentences are whole translated templates, so each language can place the number and choose its own plural wording.
function queuedTransfersText(count) {
  return t(count === 1 ? '{count} transfer job queued.' : '{count} transfer jobs queued.').replace('{count}', count);
}
// The session log keeps the last sessionLogLimit characters of output as chunks, with a running length, so an append never re-slices
// the whole log. The text is joined only when the log is exported.
const sessionLogLimit = 2_000_000;
function appendSessionLog(session, value) {
  const log = session.log ??= { chunks: [], length: 0, cut: false };
  log.chunks.push(value);
  log.length += value.length;
  while (log.length > sessionLogLimit) {
    const excess = log.length - sessionLogLimit;
    const head = log.chunks[0];
    log.cut = true;
    if (head.length <= excess) { log.chunks.shift(); log.length -= head.length; }
    else { log.chunks[0] = head.slice(excess); log.length -= excess; }
  }
}
function sessionLogText(session) {
  return session.log ? session.log.chunks.join('') : '';
}
// Removes a favorites popover and the document listener that dismisses it. Every path that removes one goes through here.
function removeFavoritePopover(popover) {
  popover?.removeDismiss?.();
  popover?.remove();
}
// A closed or reconnecting SFTP session lets go of its remote panel: the path bar observer and any open favorites popover.
function releaseRemoteSide(session) {
  session.remoteSide?.crumbObserver?.disconnect();
  removeFavoritePopover(session.remoteSide?.element.querySelector('.favorite-popover'));
}
function sshConfigHostForSession(session) {
  const input = session.input || {};
  return input.usesAlias ? input.host : String(input.hostname || input.host || '').split('@').at(-1);
}
function showReconnect(session) {
  session.status.replaceChildren(document.createTextNode(t('Disconnected') + ' '));
  if (session.kexNotice) {
    const configure = button(t('Configure SSH…'), () => openSshConfigEditor(session.input.configPath || '', sshConfigHostForSession(session), session.kexSuggestion || ''));
    configure.className = 'inline-action';
    session.status.append(configure, document.createTextNode(' '));
  }
  const retry = button(t('Reconnect'), () => reconnect(session));
  retry.className = 'inline-action';
  session.status.append(retry);
  session.status.hidden = false;
}
// Starts a new session in the pane's place. A closed session reconnects from its status line. A forced reconnect
// (any other state) first ends the old connection: the main process closes it and bounds the close, so the new one always starts.
function reconnect(session, { force = false } = {}) {
  if (!session.input || (!session.closed && !force)) return;
  // The session may have closed while a confirmation was open. Its pane is then detached, and a new connection would be unreachable.
  if (!sessions.has(session.id) || !session.pane.isConnected) return;
  const { pane, tabRecord, mode, input, fileLayout, localDirectory, remoteDirectory } = session;
  session.activeSnippetRun?.cancel?.();
  api.disconnect(session.id).catch(() => {});
  // An OTP dialog opened from this pane's prompt would answer a session that no longer exists.
  if (otpUseTarget?.session === session) byId('otp-use-dialog').close();
  session.fileLayout?.connections.delete(session);
  session.observer?.disconnect();
  releaseRemoteSide(session);
  session.terminal?.dispose();
  sessions.delete(session.id);
  refreshTransferBanner();
  // The new session gets a fresh pane in the same place. The old pane still carries listeners bound to the
  // closed session (focus, pointer and drop handlers), and those would activate or move a session that no longer exists.
  const fresh = document.createElement('section');
  pane.replaceWith(fresh);
  // A shared file layout lives in the tab and survives. A layout of its own lived inside the old pane, so it is rebuilt.
  const sharedLayout = fileLayout && fileLayout === tabRecord.fileLayout ? fileLayout : undefined;
  const local = sharedLayout ? localDirectory : fileLayout?.directory ?? localDirectory;
  if (tabRecord.focus === session.id) tabRecord.focus = undefined;
  return start(input, mode, { tabRecord, pane: fresh, fileLayout: sharedLayout, local, remote: remoteDirectory });
}
// Transfer states that a reconnect of the pane's connection interrupts.
const activeTransferStates = ['queued', 'running', 'paused', 'waiting-conflict'];
// Force Reconnect for one SSH or SFTP pane, in any state. It asks first only when the pane would lose work: a connected
// SSH shell, or an SFTP pane with transfers bound to it. Connecting, waiting for a reply, failed and closed panes restart at once.
async function forceReconnect(session) {
  if (!session || session.agent || !session.input || !['ssh', 'sftp'].includes(session.mode)) return;
  // One confirmation at a time, however many times the shortcut or menu is used while it is open.
  if (document.querySelector('.force-reconnect-dialog[open]')) return;
  const busy = session.mode === 'ssh' ? session.ready && !session.closed : sessionHasActiveTransfer(session.id);
  if (busy && !(await confirmForceReconnect(session.mode))) return;
  reconnect(session, { force: true });
}
// True when a transfer in an interruptible state is bound to this session, as its source or its target.
function sessionHasActiveTransfer(sessionId) {
  return transferJobs.some(job => [job.sessionId, job.targetSessionId].includes(sessionId) && activeTransferStates.includes(job.state));
}
// Resolves to true when the user chooses Reconnect. Cancel and Escape resolve to false.
function confirmForceReconnect(mode) {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'close-workspace-dialog force-reconnect-dialog';
    dialog.dataset.blocking = '';
    const form = document.createElement('form');
    form.method = 'dialog';
    const title = document.createElement('h3');
    title.textContent = t('Force Reconnect');
    const body = document.createElement('p');
    body.className = 'close-workspace-body';
    body.textContent = mode === 'ssh'
      ? t('Reconnect this connection? The running shell will end.')
      : t('Reconnect this SFTP connection? Running and queued transfers will be interrupted and stay in the queue to retry.');
    const actions = document.createElement('div');
    actions.className = 'close-workspace-actions';
    let confirmed = false;
    const reconnectButton = button(t('Reconnect'), () => { confirmed = true; dialog.close(); });
    reconnectButton.classList.add('danger');
    actions.append(button(t('Cancel'), () => dialog.close()), reconnectButton);
    form.append(title, body, actions);
    dialog.append(form);
    dialog.addEventListener('close', () => { dialog.remove(); resolve(confirmed); }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
  });
}
const tabColors = { red: '#ef626b', orange: '#e68c45', yellow: '#d5a631', green: '#55ab73', blue: '#559cf2', purple: '#a582e5', pink: '#e879a8', cyan: '#48b9c7', indigo: '#7777e8', teal: '#32a995', lime: '#98b94d', brown: '#b17a57' };
function validColor(value) {
  if (typeof value !== 'string') return '';
  const text = value.trim();
  if (/^#[\da-f]{6}$/i.test(text)) return text.toLowerCase();
  return tabColors[text.toLowerCase()] || '';
}
// Favorite colors: the neutral family first (the default look), then the tab colors. The neutral values differ by theme in style.css.
const favoriteColorNames = ['charcoal', 'graphite', 'gray', 'silver', 'pearl'];
const defaultFavoriteColor = 'gray';
const isCustomFavoriteColor = key => /^#[\da-f]{6}$/i.test(key);
function favoriteColorValue(key) {
  if (isCustomFavoriteColor(key)) return key;
  if (Object.hasOwn(tabColors, key)) return tabColors[key];
  return `var(--favorite-${favoriteColorNames.includes(key) ? key : defaultFavoriteColor})`;
}
// The one color dialog. Swatches: Default (allowDefault, an empty circle), the neutral favorite colors (neutrals), the 12
// tab presets, then a custom swatch with the native color input. Resolves to the chosen key: '' for Default, a neutral or
// preset name, or a '#rrggbb' value. Resolves to undefined when the dialog is cancelled.
function pickSwatchColor(current, { title, neutrals = false, allowDefault = false } = {}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'swatch-color-dialog';
  dialog.dataset.blocking = '';
  const form = document.createElement('form');
  form.method = 'dialog';
  const heading = document.createElement('h3');
  heading.textContent = title;
  // A preset name or hex equal to a preset is shown as that preset, compared by canonical color value.
  const currentText = typeof current === 'string' ? current.trim() : '';
  const currentColor = validColor(currentText);
  const presetOfHex = currentColor && Object.keys(tabColors).find(key => validColor(key) === currentColor);
  const selected = presetOfHex || (Object.hasOwn(tabColors, currentText.toLowerCase()) ? currentText.toLowerCase() : currentText);
  const keys = [...(allowDefault ? [''] : []), ...(neutrals ? favoriteColorNames : []), ...Object.keys(tabColors)];
  const grid = document.createElement('div');
  grid.className = 'swatch-grid';
  // Two rows, whatever the number of swatches.
  grid.style.gridTemplateColumns = `repeat(${Math.ceil((keys.length + 1) / 2)}, 28px)`;
  let picked;
  for (const key of keys) {
    const swatch = document.createElement('button');
    swatch.type = 'button';
    swatch.className = 'swatch-option';
    if (key === '') {
      swatch.classList.add('swatch-option-default');
      swatch.setAttribute('aria-label', t('Default'));
    } else {
      swatch.style.setProperty('--swatch', favoriteColorValue(key));
      swatch.setAttribute('aria-label', t(key[0].toUpperCase() + key.slice(1)));
    }
    const pressed = key === ''
      ? !selected
      : validColor(key)
        ? validColor(key) === currentColor
        : key === selected;
    swatch.setAttribute('aria-pressed', String(pressed));
    swatch.addEventListener('click', () => { picked = key; dialog.close(); });
    grid.append(swatch);
  }
  // Last swatch: any color. The native color input sits over the swatch; its change event picks the hex value.
  const custom = document.createElement('label');
  custom.className = 'swatch-option swatch-option-custom';
  custom.title = t('Custom Color');
  custom.setAttribute('aria-label', t('Custom Color'));
  custom.setAttribute('aria-pressed', String(isCustomFavoriteColor(selected)));
  if (isCustomFavoriteColor(selected)) custom.style.setProperty('--swatch', selected);
  const input = document.createElement('input');
  input.type = 'color';
  input.value = isCustomFavoriteColor(selected) ? selected : '#808080';
  input.addEventListener('change', () => { picked = input.value.toLowerCase(); dialog.close(); });
  custom.append(input);
  grid.append(custom);
  const actions = document.createElement('div');
  actions.className = 'swatch-color-actions';
  actions.append(button(t('Cancel'), () => dialog.close()));
  form.append(heading, grid, actions);
  dialog.append(form);
  return new Promise(resolve => {
    dialog.addEventListener('close', () => { resolve(picked); dialog.remove(); }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
  });
}
// The action of a tab or workspace color item: the shared dialog with Default, then apply with the chosen key.
function tabColorAction(current, title, apply) {
  return async () => {
    const color = await pickSwatchColor(current, { title, allowDefault: true });
    if (color !== undefined) apply(color);
  };
}
// The canonical color of an open workspace group. A linked saved workspace is authoritative, even when its color is
// empty (Default), so clearing a saved workspace color clears its open tabs too. Otherwise the member tabs' group color
// or a saved workspace with the same name supplies it.
function resolveGroupColor(groupName) {
  if (!groupName) return '';
  if (groupWorkspaceIds.has(groupName)) {
    const saved = savedWorkspaceList.find(item => item.id === groupWorkspaceIds.get(groupName));
    if (saved) return savedWorkspaceColor(saved);
  }
  const member = tabRecords.find(tab => tab.group === groupName && validColor(tab.groupColor));
  if (member) return validColor(member.groupColor);
  const named = savedWorkspaceList.find(saved => saved.name === groupName && savedWorkspaceColor(saved));
  if (named) return savedWorkspaceColor(named);
  return '';
}
// A tab's effective color: its own manual override, else the workspace group color, else none.
function effectiveTabColor(record) {
  const manual = validColor(record.color);
  if (manual) return manual;
  if (record.group) return resolveGroupColor(record.group) || validColor(record.groupColor);
  return '';
}
// Puts the effective color on both the tab strip accent and the in-tab header tint, or removes both when untinted.
function syncTabColor(record) {
  if (!record) return;
  const effective = effectiveTabColor(record);
  if (effective) {
    record.element?.style.setProperty('--tab-color', effective);
    record.root?.style.setProperty('--pane-tint', effective);
  } else {
    record.element?.style.removeProperty('--tab-color');
    record.root?.style.removeProperty('--pane-tint');
  }
  // A manual per-tab color shows a clearer bottom accent than the inherited workspace color.
  if (validColor(record.color)) record.element?.setAttribute('data-color-override', 'true');
  else record.element?.removeAttribute('data-color-override');
}
// Gives a tab a parent workspace (or removes it when groupName is empty). Joining a workspace clears any manual tab
// color so the tab inherits the workspace color; leaving keeps a manual tab color if there was one.
function assignTabToWorkspace(record, groupName, explicitGroupColor) {
  const name = typeof groupName === 'string' ? groupName.trim() : '';
  if (name) {
    const resolved = explicitGroupColor !== undefined ? validColor(explicitGroupColor) : resolveGroupColor(name);
    record.group = name;
    record.groupColor = resolved;
    record.color = '';
  } else {
    record.group = '';
    record.groupColor = '';
  }
  syncTabColor(record);
}
// Keeps the cached saved workspace and any rendered saved workspace row in step with a color change at once.
function updateSavedWorkspaceColor(id, color, fallbackName = '') {
  if (!id) return;
  let saved = savedWorkspaceList.find(item => item.id === id);
  if (!saved) {
    saved = { id, name: fallbackName };
    savedWorkspaceList.push(saved);
  }
  if (color) saved.color = color;
  else {
    delete saved.color;
    for (const pane of saved.panes || []) delete pane.groupColor;
  }
  for (const row of document.querySelectorAll('[data-workspace-id]')) {
    if (row.dataset.workspaceId !== id) continue;
    if (color) {
      row.dataset.color = color;
      row.style.setProperty('--workspace-color', color);
    } else {
      delete row.dataset.color;
      row.style.removeProperty('--workspace-color');
    }
  }
}
// Saved workspace recolors (from this window or another) flow into every linked open group's members. A changed workspace
// color re-unifies its tabs, dropping any per-tab manual override.
function syncLinkedWorkspaceColors({ workspaceId: targetId, forceResetOverrides = false } = {}) {
  let dirty = false;
  for (const [groupName, workspaceId] of [...groupWorkspaceIds]) {
    if (targetId && workspaceId !== targetId) continue;
    const saved = savedWorkspaceList.find(item => item.id === workspaceId);
    if (!saved) continue;
    const nextColor = savedWorkspaceColor(saved);
    const members = tabRecords.filter(tab => tab.group === groupName);
    if (!members.length) continue;
    if (!members.some(tab => validColor(tab.groupColor) !== nextColor || (forceResetOverrides && Boolean(tab.color)))) continue;
    for (const tab of members) {
      tab.groupColor = nextColor;
      tab.color = '';
      syncTabColor(tab);
    }
    dirty = true;
  }
  if (dirty) renderTabs();
}
// Sets one open workspace group's color, unifies its member tabs, and optionally persists it to the linked saved workspace.
function applyWorkspaceGroupColor(groupName, rawColor, { syncSaved = true, resetTabOverrides = true } = {}) {
  const name = typeof groupName === 'string' ? groupName.trim() : '';
  if (!name) return;
  const normalized = validColor(rawColor);
  const text = typeof rawColor === 'string' ? rawColor.trim() : '';
  const memberColor = normalized ? (Object.hasOwn(tabColors, text.toLowerCase()) ? text.toLowerCase() : normalized) : '';
  // Update the linked saved workspace cache first, so resolving the group color while syncing tabs sees the new color.
  const savedId = syncSaved && groupWorkspaceIds.has(name) ? groupWorkspaceIds.get(name) : null;
  if (savedId) updateSavedWorkspaceColor(savedId, normalized, name);
  for (const tab of tabRecords) {
    if (tab.group !== name) continue;
    tab.groupColor = memberColor;
    if (resetTabOverrides) tab.color = '';
    syncTabColor(tab);
  }
  renderTabs();
  if (savedId) {
    Promise.resolve(api['set-workspace-color'](savedId, normalized))
      .then(() => refreshWorkspaceLists())
      .catch(showError);
  }
}
// Favorite folder colors: the neutral family, the presets and a custom color. Cancel resolves to undefined.
function pickFavoriteColor(current) {
  return pickSwatchColor(current || defaultFavoriteColor, { title: t('Favorite Color'), neutrals: true });
}

// An entry may name a catalog shortcut id as its fifth item. The main process shows that shortcut's current key
// (including a key the user recorded in Settings) beside the label.
async function chooseMenu(entries) {
  const key = await api['context-menu'](entries.map((entry, id) => entry && {
    id, label: entry[0], enabled: entry[2], checked: entry[3], ...(entry[4] && { shortcutId: entry[4] }),
  }));
  if (key !== null) await entries[key]?.[1]();
}

const tooltip = document.createElement('div');
tooltip.className = 'app-tooltip';
tooltip.hidden = true;
document.body.append(tooltip);
let tooltipTimer;
let tooltipTarget;
function normalizeTooltip(target) {
  if (!(target instanceof Element) || !target.hasAttribute('title')) return;
  const value = target.getAttribute('title');
  if (value) { target.dataset.tooltip = value; if (!target.hasAttribute('aria-description')) target.setAttribute('aria-description', value); }
  target.removeAttribute('title');
}
document.querySelectorAll('[title]').forEach(normalizeTooltip);
new MutationObserver(records => records.forEach(record => {
  if (record.type === 'attributes') normalizeTooltip(record.target);
  else record.addedNodes.forEach(node => {
    if (node instanceof Element) {
      normalizeTooltip(node);
      node.querySelectorAll?.('[title]').forEach(normalizeTooltip);
    }
  });
})).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['title'] });
function hideTooltip() { clearTimeout(tooltipTimer); tooltip.hidden = true; tooltipTarget = undefined; }
function queueTooltip(target) {
  const message = target?.dataset.tooltip;
  if (!message) return hideTooltip();
  clearTimeout(tooltipTimer);
  tooltipTarget = target;
  tooltipTimer = setTimeout(() => {
    if (!tooltipTarget?.isConnected || tooltipTarget.dataset.tooltip !== message) return hideTooltip();
    tooltip.textContent = message;
    tooltip.hidden = false;
    const bounds = tooltipTarget.getBoundingClientRect();
    const tip = tooltip.getBoundingClientRect();
    tooltip.style.left = Math.max(8, Math.min(innerWidth - tip.width - 8, bounds.left + bounds.width / 2 - tip.width / 2)) + 'px';
    const below = innerHeight - bounds.bottom;
    const above = bounds.top;
    const top = below >= tip.height + 14 || below >= above
      ? bounds.bottom + 6 : bounds.top - tip.height - 6;
    tooltip.style.top = Math.max(8, Math.min(innerHeight - tip.height - 8, top)) + 'px';
  }, 180);
}
document.addEventListener('pointerover', event => {
  const target = event.target.closest?.('[data-tooltip]');
  if (target && !target.contains(event.relatedTarget)) queueTooltip(target);
});
document.addEventListener('pointerout', event => {
  if (tooltipTarget?.contains(event.target) && !tooltipTarget.contains(event.relatedTarget)) hideTooltip();
});
document.addEventListener('focusin', event => queueTooltip(event.target.closest?.('[data-tooltip]')));
document.addEventListener('focusout', hideTooltip);
document.addEventListener('scroll', hideTooltip, true);

function dragStart(event, source) {
  event.stopPropagation();
  draggedTab = source;
  event.dataTransfer.setData('text/plain', 'PromeFTP layout');
  event.dataTransfer.effectAllowed = 'move';
}
function clearLayoutDrag() {
  draggedTab = undefined;
  draggedBookmark = undefined;
  draggedWorkspaceGroup = '';
  stopTabDragScroll();
  for (const element of document.querySelectorAll('[data-layout-drop]')) delete element.dataset.layoutDrop;
  for (const element of document.querySelectorAll('[data-layout-operation]')) delete element.dataset.layoutOperation;
  for (const element of document.querySelectorAll('.tab-group.dragging')) element.classList.remove('dragging');
}
function paneKind(node) {
  const panes = [node, ...node.querySelectorAll('.pane')].filter(item => item.matches('.pane'));
  if (!panes.length) return '';
  const kinds = new Set(panes.map(item => item.matches('.files-pane') ? 'sftp' : 'terminal'));
  return kinds.size === 1 ? [...kinds][0] : '';
}
function canMoveInto(target) {
  if (!draggedTab || !target) return false;
  const sourceRecord = draggedTab.tabRecord || draggedTab.tab;
  // Agent tabs mirror one agent session. Nothing moves into them or out of them.
  if (target.agent || draggedTab.agent || sourceRecord?.agent) return false;
  const source = draggedTab.pane || (sourceRecord.fileLayout
    ? sourceRecord.fileLayout.remotesRoot.firstElementChild : sourceRecord.root.firstElementChild);
  const kind = source && paneKind(source);
  const targetKind = target.mode === 'sftp' ? 'sftp' : 'terminal';
  if (!source || source.contains(target.pane) || kind !== targetKind) return false;
  if (kind === 'sftp' && sourceRecord !== target.tabRecord) return false;
  const count = node => node.matches('.pane') ? 1 : node.querySelectorAll('.pane').length;
  const added = sourceRecord === target.tabRecord ? 0 : count(source);
  return count(target.tabRecord.root) + added <= 20;
}
function attachSplit(target, source, edge) {
  const marker = document.createComment('split');
  target.pane.before(marker);
  const reverse = edge === 'left' || edge === 'top';
  const axis = edge === 'top' || edge === 'bottom' ? 'column' : 'row';
  marker.replaceWith(makeSplit(reverse ? source : target.pane, reverse ? target.pane : source, axis));
}
function removeTabRecord(tab) {
  tabRecords.splice(tabRecords.indexOf(tab), 1);
  tab.root.remove();
}
function detachPane(session) {
  const { pane, tabRecord } = session;
  const parent = pane.parentElement;
  if (!parent.axis) {
    pane.remove();
    removeTabRecord(tabRecord);
    return;
  }
  const sibling = parent.firstElementChild === pane ? parent.lastElementChild : parent.firstElementChild;
  parent.replaceWith(sibling);
  pane.remove();
  if (tabRecord.focus === session.id) tabRecord.focus = sibling.dataset.session || sibling.querySelector('.pane').dataset.session;
}
function moveLayout(target, edge) {
  if (!canMoveInto(target)) return;
  const source = draggedTab;
  clearLayoutDrag();
  let node;
  let focus;
  if (source.pane) {
    node = source.pane;
    focus = source.id;
    detachPane(source);
    source.tabRecord = target.tabRecord;
  } else {
    const record = source.tab;
    node = record.root.firstElementChild;
    focus = record.focus;
    for (const session of sessions.values()) if (session.tabRecord === record) session.tabRecord = target.tabRecord;
    removeTabRecord(record);
  }
  attachSplit(target, node, edge);
  renderTabs();
  activate(focus);
}
function bindLayoutDrop(element, resolveDrop) {
  element.addEventListener('dragover', event => {
    const drop = resolveDrop(event);
    if (!drop) {
      delete element.dataset.layoutDrop;
      delete element.dataset.layoutOperation;
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = drop.effect || 'move';
    for (const previous of document.querySelectorAll('[data-layout-drop]')) {
      if (previous !== element) delete previous.dataset.layoutDrop;
    }
    element.dataset.layoutDrop = drop.zone;
    if (drop.operation) element.dataset.layoutOperation = drop.operation;
    else delete element.dataset.layoutOperation;
  });
  element.addEventListener('dragleave', event => {
    if (!(event.relatedTarget instanceof Node) || !element.contains(event.relatedTarget)) {
      delete element.dataset.layoutDrop;
      delete element.dataset.layoutOperation;
    }
  });
  element.addEventListener('drop', event => {
    const drop = resolveDrop(event);
    delete element.dataset.layoutDrop;
    delete element.dataset.layoutOperation;
    if (!drop) return;
    event.preventDefault();
    event.stopPropagation();
    drop.apply();
    clearLayoutDrag();
  });
}
function bookmarkSplitDrop(session, edge) {
  if (!draggedBookmark || !session || session.agent || (session.mode === 'sftp' && !session.tabRecord.fileLayout) ||
      session.tabRecord.root.querySelectorAll('.pane').length >= 20) return;
  const bookmark = draggedBookmark;
  return { zone: edge, effect: 'copy', apply: () => {
    const axis = edge === 'top' || edge === 'bottom' ? 'column' : 'row';
    createSplit(session, axis, bookmark, session.mode === 'sftp' ? 'sftp' : 'ssh', undefined, edge);
  } };
}
function paneDrop(session, event) {
  if (session.agent) return;
  if (!draggedBookmark && !canMoveInto(session)) return;
  const rect = session.pane.getBoundingClientRect();
  const x = (event.clientX - rect.left) / rect.width;
  const y = (event.clientY - rect.top) / rect.height;
  const edge = [['left', x], ['right', 1 - x], ['top', y], ['bottom', 1 - y]].sort((a, b) => a[1] - b[1])[0][0];
  if (draggedBookmark) return bookmarkSplitDrop(session, edge);
  return { zone: edge, operation: 'move', apply: () => moveLayout(session, edge) };
}

function makeTab(input, mode, options) {
  const element = document.createElement('div');
  element.className = 'tab';
  element.draggable = true;
  element.setAttribute('role', 'presentation');
  const record = {
    element, mode, name: options.name || '',
    label: input.label || input.host, group: options.group || '', groupColor: options.groupColor || '', color: options.color || '',
    agent: Boolean(options.agent),
  };
  // An agent tab already says AGENT in its label, so it has no mode suffix.
  const modeSuffix = record.agent ? '' : ' · ' + mode.toUpperCase();
  const select = button(t(''), () => activate(record.focus));
  select.setAttribute('role', 'tab');
  const caption = document.createElement('span');
  caption.className = 'tab-caption';
  const captionText = document.createElement('span');
  captionText.className = 'tab-caption-text';
  caption.append(captionText);
  const modeIcon = icon(mode === 'sftp' ? 'folder' : 'terminal');
  modeIcon.setAttribute('aria-hidden', 'true');
  select.setAttribute('aria-label', (record.label || mode.toUpperCase()) + modeSuffix);
  select.append(modeIcon, caption);
  function updateCaption() {
    captionText.textContent = record.name || record.label;
    // The hidden bold echo reserves the active tab's 600-weight width, so activating a tab never shifts the strip.
    caption.dataset.caption = captionText.textContent;
    select.title = captionText.textContent + modeSuffix;
    syncTabColor(record);
  }
  async function duplicateTab() {
    const saved = tabWorkspace(record);
    if (saved) restoreWorkspace(saved, { keepGroups: true });
  }
  updateCaption();
  const menu = () => chooseMenu([
    [t('Rename Tab…'), async () => {
      const name = await askName(record.name || record.label, t('Tab name (blank to reset)'), true);
      if (name !== undefined) { record.name = name.trim().slice(0, 80); updateCaption(); select.blur(); }
    }],
    ...(record.agent ? [] : [[t('Duplicate Tab'), () => duplicateTab().catch(showError)]]),
    [t('Tab Color…'), tabColorAction(effectiveTabColor(record), t('Tab Color'), color => {
      record.color = color;
      syncTabColor(record);
      renderTabs();
    })],
    null,
    [t('Close Tab'), () => requestCloseTab(record).catch(showError)],
    ...tabStripMenu(record),
    null,
    [t('Move to New Window'), () => moveTabToNewWindow(record).catch(showError), !record.agent],
    null,
    [t('Set Workspace…'), async () => {
      const group = await askName(record.group, t('Tab workspace (blank to remove from workspace)'), true);
      if (group !== undefined) {
        await ensureSavedWorkspacesLoaded();
        assignTabToWorkspace(record, group.trim().slice(0, 40));
        renderTabs();
      }
    }],
    ...(record.group ? [[t('Workspace Color…'), (() => {
      const groupName = record.group;
      return tabColorAction(resolveGroupColor(groupName), t('Workspace Color'), color => {
        applyWorkspaceGroupColor(groupName, color, { syncSaved: true, resetTabOverrides: true });
      });
    })()]] : []),
  ]).catch(showError);
  element.addEventListener('contextmenu', event => { event.preventDefault(); menu(); });
  const closeButton = iconButton('close', 'Close tab', () => requestCloseTab(record).catch(showError));
  closeButton.classList.add('tab-close');
  element.append(select, closeButton);
  element.addEventListener('dragstart', event => dragStart(event, { tab: record }));
  element.addEventListener('dragend', clearLayoutDrag);
  bindLayoutDrop(element, event => {
    const source = draggedTab?.tab;
    const target = sessions.get(record.focus);
    const bounds = element.getBoundingClientRect();
    const x = (event.clientX - bounds.left) / bounds.width;
    const y = (event.clientY - bounds.top) / bounds.height;
    if (draggedBookmark) return bookmarkSplitDrop(target, y < 0.3 ? 'top' : y > 0.7 ? 'bottom' : x < 0.3 ? 'left' : 'right');
    if (!draggedTab || source === record) return;
    if (source && (x < 0.22 || x > 0.78)) {
      return { zone: x < 0.22 ? 'left' : 'right', apply: () => {
        assignTabToWorkspace(source, record.group);
        tabRecords.splice(tabRecords.indexOf(source), 1);
        tabRecords.splice(tabRecords.indexOf(record) + Number(x > 0.78), 0, source);
        renderTabs();
      } };
    }
    if (canMoveInto(target) && (!source || y < 0.3 || y > 0.7)) {
      const edge = y < 0.3 ? 'top' : y > 0.7 ? 'bottom' : 'right';
      return { zone: edge, operation: 'move', apply: () => moveLayout(target, edge) };
    }
    if (source) return { zone: 'group', apply: () => {
      if (record.group) {
        assignTabToWorkspace(source, record.group);
      } else {
        const names = new Set(tabRecords.map(tab => tab.group));
        const base = (record.name || record.label || 'Tabs').slice(0, 34);
        let group = base;
        for (let i = 2; names.has(group); i++) group = base + ' ' + i;
        const initialColor = validColor(record.color) || validColor(source.color) || '';
        assignTabToWorkspace(record, group, initialColor);
        assignTabToWorkspace(source, group, initialColor);
      }
      renderTabs();
    } };
  });
  record.root = document.createElement('div');
  record.root.className = 'tab-content';
  updateCaption();
  workspace.append(record.root);
  tabRecords.push(record);
  return record;
}

function closeSession(session) {
  session.activeSnippetRun?.cancel?.();
  api.disconnect(session.id).catch(() => {});
  sessions.delete(session.id);
  refreshTransferBanner();
  session.fileLayout?.connections.delete(session);
  session.fileLayout?.refreshLocalControls?.();
  session.observer?.disconnect();
  releaseRemoteSide(session);
  session.terminal?.dispose();
  session.pane.remove();
}

function closeTab(record) {
  const wasActive = sessions.get(active)?.tabRecord === record;
  // The tab that takes over is a neighbour in the strip the user sees. A group filter can hide the last tab overall.
  const strip = visibleTabStrip();
  const index = strip.indexOf(record);
  const neighbour = index < 0 ? strip[0] : strip[index + 1] ?? strip[index - 1];
  for (const session of sessions.values()) if (session.tabRecord === record) closeSession(session);
  tabRecords.splice(tabRecords.indexOf(record), 1);
  record.root.remove();
  renderTabs();
  if (wasActive) activate((neighbour ?? tabRecords.find(tab => inTabGroupFilter(tab)))?.focus);
}
function inTabGroupFilter(tab) {
  return selectedTabGroup === '*' || (selectedTabGroup === '_' ? !tab.group : tab.group === selectedTabGroup);
}
function closeTabs(records) {
  for (const record of records) closeTab(record);
}
function endedAgentTabs() {
  return [...sessions.values()].filter(session => session.agent && session.closed).map(session => session.tabRecord);
}
function updateCloseEndedAgentTabsButton() {
  closeEndedAgentTabsButton.hidden = endedAgentTabs().length === 0;
}
// The open tabs of a workspace (a tab group), in tab order.
function workspaceTabs(name) {
  return tabRecords.filter(tab => tab.group === name);
}
// A window that auto-updates a workspace lets go of it before that workspace's tabs leave the window. Otherwise the
// next auto-save would drop them from the saved workspace.
function releaseAutoUpdateFor(name) {
  if (autoUpdateTarget && groupWorkspaceIds.get(name) === autoUpdateTarget.id) unbindAutoUpdate();
}
// Closes every tab of a workspace.
function closeWorkspace(name) {
  releaseAutoUpdateFor(name);
  closeTabs(workspaceTabs(name));
}
// The workspace menu's Close Workspace. A workspace with a live session asks first, because closing it disconnects that session.
async function requestCloseWorkspace(name) {
  const live = [...sessions.values()].some(session => !session.closed && workspaceTabs(name).includes(session.tabRecord));
  if (live && !(await confirmDanger(t('Close Workspace'), name + ' · ' + t('Closing this workspace disconnects its live sessions.'),
    t('Close Entire Workspace')))) return;
  closeWorkspace(name);
}
// A confirmation in the close-workspace dialog style. Resolves to true when the danger button is chosen; Cancel and Escape resolve to false.
function confirmDanger(title, body, label) {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'close-workspace-dialog';
    dialog.dataset.blocking = '';
    const form = document.createElement('form');
    form.method = 'dialog';
    const heading = document.createElement('h3');
    heading.textContent = title;
    const text = document.createElement('p');
    text.className = 'close-workspace-body';
    text.textContent = body;
    const actions = document.createElement('div');
    actions.className = 'close-workspace-actions';
    let confirmed = false;
    const danger = button(label, () => { confirmed = true; dialog.close(); });
    danger.classList.add('danger');
    actions.append(button(t('Cancel'), () => dialog.close()), danger);
    form.append(heading, text, actions);
    dialog.append(form);
    dialog.addEventListener('close', () => { dialog.remove(); resolve(confirmed); }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
  });
}
// Closing a tab from its close control or menu. A tab in a workspace with other open tabs asks first: this tab only,
// the whole workspace, or cancel. A tab that is alone in its workspace closes without asking.
// A tab whose session has a transfer in progress or queued asks before it closes, as Force Reconnect does.
async function requestCloseTab(record) {
  const name = record.group;
  const choice = !name || workspaceTabs(name).length < 2 ? 'tab' : await askCloseWorkspaceTab(name);
  if (!choice) return;
  const closing = choice === 'workspace' ? workspaceTabs(name) : [record];
  const busy = closing.some(tab => [...sessions.values()].some(session => session.tabRecord === tab && sessionHasActiveTransfer(session.id)));
  if (busy && !(await confirmDanger(t('Close Tab'), t('Closing this tab interrupts its running and queued transfers.'), t('Close Tab')))) return;
  if (choice === 'workspace') closeWorkspace(name);
  else closeTab(record);
}
// Resolves to 'tab', 'workspace', or null when cancelled.
function askCloseWorkspaceTab(name) {
  return new Promise(resolve => {
    let choice = null;
    const dialog = document.createElement('dialog');
    dialog.className = 'close-workspace-dialog';
    dialog.dataset.blocking = '';
    const form = document.createElement('form');
    form.method = 'dialog';
    const title = document.createElement('h3');
    title.textContent = t('Close Tab in Workspace?');
    const body = document.createElement('p');
    body.className = 'close-workspace-body';
    body.textContent = name + ' · ' + t('Closing the entire workspace closes all of its tabs.');
    const nodes = [title, body];
    // Auto-update follows the open tabs, so closing only this tab also removes it from the saved workspace.
    const linkedId = groupWorkspaceIds.get(name);
    if (linkedId && autoUpdateTarget?.id === linkedId) {
      const note = document.createElement('p');
      note.className = 'close-workspace-body';
      note.textContent = t('Auto-update is on, so the saved workspace also loses this tab.');
      nodes.push(note);
    }
    const actions = document.createElement('div');
    actions.className = 'close-workspace-actions';
    const choose = value => () => { choice = value; dialog.close(); };
    const cancel = button(t('Cancel'), choose(null));
    const thisTab = button(t('Close This Tab'), choose('tab'));
    const entire = button(t('Close Entire Workspace'), choose('workspace'));
    entire.classList.add('danger');
    actions.append(cancel, thisTab, entire);
    form.append(...nodes, actions);
    dialog.append(form);
    dialog.addEventListener('close', () => { dialog.remove(); resolve(choice); }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
  });
}
// The tabs shown in the strip, in the order they appear there (a group filter hides the rest).
function visibleTabStrip() {
  return [...tabGroups.querySelectorAll('.tab')].map(element => tabRecords.find(tab => tab.element === element)).filter(Boolean);
}
// A tab as a one-tab workspace: its panes and their connections, for restoreWorkspace or a new window. Null when empty.
function tabWorkspace(record) {
  const root = record.fileLayout?.remotesRoot || record.root;
  const entries = [];
  let focus = null;
  function encode(node) {
    if (node.axis) return { axis: node.axis, ratio: node.ratio, first: encode(node.firstElementChild), second: encode(node.lastElementChild) };
    const session = sessions.get(node.dataset.session);
    if (!session) throw Error('A pane in this tab has closed.');
    const index = entries.length;
    entries.push({ mode: session.mode, input: session.input, local: session.fileLayout?.local?.directory ?? session.localDirectory,
      remote: session.remoteDirectory });
    if (session.id === record.focus) focus = index;
    return index;
  }
  const firstPane = root.firstElementChild;
  if (!firstPane) return null;
  const tree = encode(firstPane);
  return { tabs: entries, panes: [{ name: record.name, group: record.group, groupColor: record.groupColor, color: record.color,
    tree, focus, localRatio: record.fileLayout?.localRatio, localSplit: record.fileLayout?.localSplitState?.() }], active: focus };
}
// The bulk close entries of a tab's right-click menu.
function tabStripMenu(record) {
  const strip = visibleTabStrip();
  const index = strip.indexOf(record);
  return [
    [t('Close Other Tabs'), () => closeTabs(strip.filter(tab => tab !== record)), strip.length > 1],
    [t('Close Tabs to the Right'), () => closeTabs(strip.slice(index + 1)), index >= 0 && index < strip.length - 1],
    [t('Close Tabs to the Left'), () => closeTabs(strip.slice(0, Math.max(index, 0))), index > 0],
    [t('Close All Tabs'), () => closeTabs(strip), strip.length > 0],
  ];
}
// Opens the tab in a new window, which reconnects it from the saved settings, then closes it here.
// The old connection cannot move: its terminal and shell belong to this window's renderer.
async function moveTabToNewWindow(record) {
  const saved = tabWorkspace(record);
  if (!saved) return;
  await api['open-tabs-window'](saved.tabs, saved);
  if (tabRecords.includes(record)) closeTab(record);
}
// Moves a workspace's non-agent tabs to a new window together, keeping their panes and workspace name. Agent tabs stay here.
// The auto-update is released first, so the tabs leaving this window do not get saved away from the workspace.
async function moveWorkspaceToNewWindow(name) {
  const members = workspaceTabs(name).filter(tab => !tab.agent);
  if (!members.length) return;
  const { entries, layout } = captureWorkspace(new Set(members.map(tab => tab.element)));
  releaseAutoUpdateFor(name);
  await api['open-tabs-window'](entries, layout);
  closeTabs(members.filter(tab => tabRecords.includes(tab)));
}

// Keep in sync with MAX_LOCAL_PANES in state-rules.cjs
const MAX_LOCAL_PANES = 6;
function makeSplit(first, second, axis, initial = 0.5) {
  const node = document.createElement('div');
  node.className = 'split-node ' + axis;
  const divider = document.createElement('button');
  divider.type = 'button';
  divider.className = 'split-divider';
  divider.setAttribute('role', 'separator');
  divider.setAttribute('aria-label', t('Resize panes'));
  divider.setAttribute('aria-orientation', axis === 'row' ? 'vertical' : 'horizontal');
  divider.setAttribute('aria-valuemin', '10');
  divider.setAttribute('aria-valuemax', '90');
  function resize(value) {
    node.ratio = Math.max(0.1, Math.min(0.9, value));
    node.style.setProperty('--first', node.ratio * 100 + '%');
    divider.setAttribute('aria-valuenow', String(Math.round(node.ratio * 100)));
  }
  divider.addEventListener('pointerdown', event => divider.setPointerCapture(event.pointerId));
  divider.addEventListener('pointermove', event => {
    if (!divider.hasPointerCapture(event.pointerId)) return;
    const rect = node.getBoundingClientRect();
    resize(axis === 'row' ? (event.clientX - rect.left) / rect.width : (event.clientY - rect.top) / rect.height);
  });
  divider.addEventListener('keydown', event => {
    const keys = axis === 'row' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
    const index = keys.indexOf(event.key);
    if (index < 0) return;
    event.preventDefault();
    resize(node.ratio + (index ? 0.025 : -0.025));
  });
  node.axis = axis;
  node.append(first, divider, second);
  resize(initial);
  return node;
}

function createSplit(session, axis, input, mode, rules, edge = axis === 'row' ? 'right' : 'bottom', credentials = {}) {
  if (!sessions.has(session.id) || session.tabRecord.root.querySelectorAll('.pane').length >= 20) return;
  const id = start(input, mode, { tabRecord: session.tabRecord, deferActivation: true, rules, ...credentials });
  attachSplit(session, sessions.get(id).pane, edge);
  activate(id);
}

let splitDraft;
const splitDialog = byId('split-host-dialog');
keyboardChoices(splitDialog, byId('split-host-search'), byId('split-host-list'));
byId('close-split-host').addEventListener('click', () => splitDialog.close());
byId('cancel-split-connect').addEventListener('click', () => {
  const target = splitDraft?.session;
  edit();
  if (target && sessions.has(target.id)) activate(target.id);
});
async function splitSession(session, axis) {
  if (session.agent || !sessions.has(session.id) || session.tabRecord.root.querySelectorAll('.pane').length >= 20 || splitDialog.open) return;
  const list = byId('split-host-list');
  const search = byId('split-host-search');
  const configPath = session.input.configPath || '';
  const aliases = await api['config-aliases'](configPath).catch(() => []);
  if (!sessions.has(session.id) || splitDialog.open) return;
  const mode = session.mode === 'sftp' ? 'sftp' : 'ssh';
  function newConnection() {
    if (splitDialog.open) splitDialog.close();
    edit(configPath ? { configPath } : undefined, mode, { session, axis });
    destinationField.focus();
  }
  if (!profiles.length && !aliases.length) { newConnection(); return; }
  const addConnection = button(t('New Connection…'), newConnection);
  addConnection.className = 'new-split-connection';
  addConnection.dataset.keyboardSecondary = 'true';
  list.replaceChildren(addConnection);
  for (const profile of profiles) {
    const item = button(profile.label, () => { splitDialog.close(); createSplit(session, axis, profile, mode); });
    item.title = profile.hostname || profile.host;
    item.dataset.search = [profile.label, profile.host, profile.hostname, profile.username, profile.group].filter(Boolean).join(' ');
    list.append(item);
  }
  const aliasItems = new Map();
  const splitAliasDetails = new Map();
  for (const alias of aliases) {
    const item = button(alias, () => {
      splitDialog.close();
      createSplit(session, axis, { host: alias, configPath, usesAlias: true }, mode);
    });
    item.title = 'OpenSSH alias';
    item.dataset.search = alias;
    item.dataset.alias = alias;
    aliasItems.set(alias, item);
    list.append(item);
  }
  if (session.mode === 'local') list.append(button(t('Local Shell'), () => {
    splitDialog.close();
    createSplit(session, axis, session.input, 'local');
  }));
  const empty = document.createElement('p');
  empty.textContent = t('No matching hosts');
  empty.hidden = true;
  list.append(empty);
  search.value = '';
  search.oninput = () => {
    const query = search.value.trim().toLowerCase();
    const choices = [...list.querySelectorAll('[data-search]')];
    for (const item of choices) {
      item.hidden = item.dataset.alias !== undefined
        ? !aliasMatchesSearch(query, item.dataset.alias, splitAliasDetails.get(item.dataset.alias))
        : !item.dataset.search.toLowerCase().includes(query);
    }
    empty.hidden = choices.some(item => !item.hidden);
  };
  splitDialog.showModal();
  search.focus();
  // Details fill in after the dialog is shown. Items from an earlier dialog are no longer connected and are skipped.
  if (aliases.length) {
    api['config-aliases'](configPath, aliases).then(details => {
      let updated = false;
      for (const detail of details) {
        const item = aliasItems.get(detail.name);
        if (!item?.isConnected) continue;
        splitAliasDetails.set(detail.name, detail);
        if (detail.hostname && detail.hostname.toLowerCase() !== detail.name.toLowerCase()) {
          item.title = detail.hostname;
          // The tooltip script sets aria-description only once, from the first title, so it is updated here too.
          item.setAttribute('aria-description', detail.hostname);
        }
        updated = true;
      }
      if (updated && search.value.trim()) search.oninput();
    }, () => {});
  }
}
function bookmarkTabDrop() {
  const bookmark = draggedBookmark;
  if (!bookmark) return;
  return { zone: 'new-tab', effect: 'copy', apply: () => start(bookmark, 'ssh') };
}
bindLayoutDrop(workspace, event => editor.contains(event.target) ? bookmarkTabDrop() : undefined);
bindLayoutDrop(tabs, event => {
  if (draggedWorkspaceGroup) {
    if (event.target.closest('.tab-group')) return undefined;
    const groups = [...tabGroups.querySelectorAll('.tab-group')].filter(group => group.dataset.groupName !== draggedWorkspaceGroup);
    if (!groups.length) return undefined;
    const next = groups.find(group => {
      const rect = group.getBoundingClientRect();
      return rect.left + rect.width / 2 > event.clientX;
    });
    if (next) {
      const target = next.dataset.groupName;
      return { zone: 'left', effect: 'move', apply: () => reorderWorkspaceGroup(draggedWorkspaceGroup, target, 'before') };
    }
    return { zone: 'right', effect: 'move', apply: () => reorderWorkspaceGroup(draggedWorkspaceGroup, null, 'end') };
  }
  if (draggedBookmark && !event.target.closest('.tab')) return bookmarkTabDrop();
  const source = draggedTab;
  if (!source?.pane || source.mode === 'sftp' || event.target.closest('.tab') || !source.pane.parentElement?.axis) return;
  return { zone: 'group', apply: () => {
    detachPane(source);
    source.tabRecord = makeTab(source.input, source.mode, {});
    source.tabRecord.focus = source.id;
    source.tabRecord.root.append(source.pane);
    renderTabs();
    activate(source.id);
  } };
});

function closePane(session) {
  const parent = session.pane.parentElement;
  if (!parent?.axis) { closeTab(session.tabRecord); return; }
  detachPane(session);
  closeSession(session);
  if (active === session.id) activate(session.tabRecord.focus);
}

function start(input, mode, options = {}) {
  const id = options.id || crypto.randomUUID();
  const label = options.agent ? input.label : (input.label || input.host) + ' · ' + mode.toUpperCase();
  const tabRecord = options.tabRecord || makeTab(input, mode, options);
  if (!options.tabRecord) includeTabInSelectedGroup(tabRecord);
  const pane = options.pane || document.createElement('section');
  pane.className = 'pane ' + (mode === 'sftp' ? 'files-pane' : 'terminal-pane');
  const line = document.createElement('p');
  line.className = 'status';
  line.setAttribute('role', 'status');
  pane.append(line);
  pane.dataset.session = id;
  let fileLayout;
  if (options.pane) {
    fileLayout = options.fileLayout;
  } else if (mode === 'sftp' && !options.standaloneFiles) {
    tabRecord.fileLayout ??= makeFileLayout(tabRecord.root, options.local, tabRecord.localRatio);
    fileLayout = tabRecord.fileLayout;
    fileLayout.remotesRoot.append(pane);
  } else tabRecord.root.append(pane);
  const session = {
    id, tabRecord, pane, status: line, ready: false, input, mode, fileLayout,
    localDirectory: options.local, remoteDirectory: options.remote, autoReplies: [],
    agent: options.agent ? { client: options.agent, mode: options.agentMode, ready: false } : undefined,
  };
  const auth = document.createElement('div');
  auth.className = 'auth-requests';
  pane.append(auth);
  session.auth = auth;
  session.prompts = new Map();
  sessions.set(id, session);
  bindLayoutDrop(pane, event => paneDrop(session, event));
  tabRecord.focus ??= id;
  if (!options.tabRecord) renderTabs();
  status(session, mode === 'local' ? 'Starting…' : 'Connecting…');
  setupTerminal(session, label);
  if (mode === 'sftp') setupFiles(session);
  // An agent tab takes focus only when no dialog is open, so it never pulls focus away from a dialog the user is in.
  if (!options.deferActivation) activate(id, !options.agent || !document.querySelector('dialog[open]'));
  // An agent tab shows a session the agent already opened. There is nothing to connect.
  if (options.agent) {
    session.status.hidden = true;
    return id;
  }
  api.connect(id, input, mode, { cols: session.terminal?.cols, rows: session.terminal?.rows }, options.rules || [],
    options.password || '', options.rememberPassword === true).then(() => {
    if (!sessions.has(id)) return api.disconnect(id);
  }).catch(error => {
    // Show the connection error itself; fall back to a generic line when it carries no message.
    status(session, error?.message || 'Connection failed', true);
  });
  return id;
}
// Another window saved bookmarks, workspaces or connection history: reload the lists this window shows.
function applySharedStateChange(keys) {
  if (!Array.isArray(keys)) return;
  if (keys.includes('snippets')) refreshSnippets().catch(showError);
  if (keys.includes('terminalTriggers')) refreshTriggerRules().catch(showError);
  if (keys.includes('otpCommands') || keys.includes('globalOtpId')) refreshOtpState().catch(showError);
  if (['profiles', 'bookmarkFolders', 'bookmarkOrder'].some(key => keys.includes(key))) refresh().catch(showError);
  if (keys.includes('connectionHistory') && !historyPanel.hidden) refreshHistory();
  if (keys.includes('workspaces') || keys.includes('workspaceFolders')) {
    refreshSidebarWorkspaces().then(() => syncLinkedWorkspaceColors()).catch(() => {});
    if (workspaceDialog.open) renderWorkspaces().then(() => syncLinkedWorkspaceColors()).catch(() => {});
  }
}
api.onSession(({ id, event, value }) => {
  if (event === 'state-changed' && id === '*') { applySharedStateChange(value); return; }
  if (event === 'history-changed' && !historyPanel.hidden) refreshHistory();
  const session = sessions.get(id);
  if (event === 'transfer-jobs') { renderTransferQueue(value); return; }
  if (event === 'transfer-history-changed') { if (transferView === 'history') refreshTransferHistory(); return; }
  if (event === 'compare-progress' && value.requestId === activeCompareRequest) { byId('compare-progress-count').textContent = `${value.count} ${t('items scanned')}`; return; }
  if (event === 'transfer-conflict-dismissed') { dismissTransferConflict(value); return; }
  if (event === 'transfer-conflict') {
    presentTransferConflict(value); return;
  }
  if (event === 'sftp-favorites') session?.applyFavorites?.(value.scope, value.items);
  if (event === 'agent-open') { startAgentView(id, value); return; }
  if (!session) return;
  if (session.agent && event.startsWith('agent-')) { showAgentEvent(session, event, value); return; }
  if (event === 'prompt') {
    const form = document.createElement('form');
    const label = document.createElement('label');
    label.textContent = value.prompt || 'Authentication';
    if (value.repeated) {
      const retry = document.createElement('small');
      retry.textContent = t('Already sent automatically. Check the answer and retry.');
      label.append(retry);
    }
    const field = document.createElement('input');
    field.type = value.hint === 'confirm' ? 'text' : 'password';
    field.autocomplete = 'off';
    field.value = value.savedAnswer ?? '';
    field.id = 'auth-' + value.id;
    label.htmlFor = field.id;
    const controls = document.createElement('div');
    controls.className = 'auth-controls';
    const remember = document.createElement('input');
    remember.type = 'checkbox';
    remember.checked = value.rememberChecked;
    if (value.canRemember) {
      const save = document.createElement('label');
      save.className = 'check remember-answer';
      save.title = 'Save reusable answers on this Mac. Leave off for one-time codes.';
      save.append(remember, 'Save answer');
      controls.append(save);
    }
    if (value.canRemember && !session.agent) {
      controls.append(button(t('Use OTP…'), () => openOtpDialog(id, session, value, form)));
    }
    const actions = document.createElement('div');
    actions.className = 'auth-actions';
    const submit = document.createElement('button');
    submit.textContent = t('Reply');
    actions.append(submit, button(t('Cancel'), () => api.disconnect(id).then(() => {
      session.closed = true;
      session.auth.replaceChildren();
      session.prompts.clear();
      // Reconnect stays available here, so an SFTP tab can reconnect without the Force Reconnect shortcut.
      showReconnect(session);
    }).catch(error => status(session, error.message, true))));
    controls.append(actions);
    form.append(label, value.hint === 'confirm' ? field : passwordField(field), controls);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const answer = field.value;
      field.value = '';
      form.remove();
      session.prompts.delete(value.id);
      try {
        await api['auth-answer'](id, value.id, answer, value.canRemember ? remember.checked : undefined);
      }
      catch (error) { status(session, error.message, true); }
    });
    session.prompts.set(value.id, form);
    session.auth.append(form);
    if (active === id) field.focus();
  }
  if (event === 'prompt-clear') {
    session.prompts.get(value)?.remove();
    session.prompts.delete(value);
  }
  if (event === 'auth-info') status(session, value);
  if (event === 'host-key-changed') {
    session.status.replaceChildren(document.createTextNode(t('Host key changed') + '. ' + t('Accepted because Don’t ask again is on.') + ' '
      + t('Previous fingerprint') + ' ' + value.previous + ' → ' + t('New fingerprint') + ' ' + value.current));
    session.status.hidden = false;
    session.status.classList.remove('error');
    session.status.classList.add('warning');
  }
  if (event === 'auth-storage-error' || event === 'history-error') status(session, value, true);
  if (event === 'auto-answer') {
    session.autoReplies.unshift({ ...value, time: Date.now() });
    if (session.autoReplies.length > 50) session.autoReplies.pop();
    session.authActivityButton.hidden = false;
    session.authActivityButton.title = t('Authentication activity') + ' · ' + session.autoReplies.length;
    if (authActivityDialog.open && activitySession === session) renderAuthActivity(session);
    status(session, 'Replied automatically');
  }
  if (event === 'terminal-trigger') {
    const matches = session.triggerMatches ??= [];
    matches.unshift({ ...value, time: Date.now() });
    if (matches.length > 50) matches.pop();
    if (triggerDialog.open && triggerSession === session) renderTriggerActivity();
    if (value.action === 'ask') promptForTrigger(session, value);
  }
  if (event === 'data') {
    session.terminal?.write(value);
    if (session.ready && session.mode !== 'sftp') appendSessionLog(session, value);
    if (!session.kexNotice && session.mode !== 'local') {
      session.kexTail = ((session.kexTail || '') + value).slice(-4096);
      const visible = session.kexTail.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/\r/g, '');
      const match = /no matching key exchange method found[\s\S]{0,800}?Their offer:\s*([^\r\n]+)/i.exec(visible);
      if (match) {
        session.kexNotice = true;
        const offered = match[1].split(/[\s,]+/).filter(Boolean);
        const suggested = ['diffie-hellman-group14-sha1', 'diffie-hellman-group-exchange-sha1', 'diffie-hellman-group1-sha1']
          .find(algorithm => offered.includes(algorithm));
        session.kexSuggestion = suggested || '';
        session.status.replaceChildren(document.createTextNode(t('Legacy key exchange offered') + ' '));
        const configure = button(t('Configure SSH…'), () => openSshConfigEditor(session.input.configPath || '', sshConfigHostForSession(session), session.kexSuggestion));
        configure.className = 'inline-action';
        session.status.append(configure);
        session.status.hidden = false;
      }
    }
  }
  if (event === 'ready') {
    session.ready = true;
    refreshTransferBanner();
    status(session, 'Connected');
    if (session.mode === 'sftp') {
      session.area.hidden = true;
      session.listing.hidden = false;
      session.toolbar.hidden = false;
      session.refreshFileControls?.();
    } else api.resize(id, session.terminal.cols, session.terminal.rows).catch(() => {});
    session.load?.(session.remoteDirectory || '.', true);
  }
  if (event === 'error') { session.activeSnippetRun?.cancel?.(); status(session, value, true); }
  if (event === 'closed') {
    session.closed = true;
    session.activeSnippetRun?.cancel?.();
    session.auth.replaceChildren();
    session.prompts.clear();
    session.ready = false;
    refreshTransferBanner();
    if (session.mode === 'ssh' || session.mode === 'sftp') showReconnect(session);
    else status(session, 'Disconnected');
    session.refreshFileControls?.();
  }
});

// A terminal tab for an agent session (SSH or SFTP). Its id is the main process view id. The tab opens selected and takes focus.
function startAgentView(id, value) {
  if (sessions.has(id)) return;
  const name = agentText(value?.label) || 'SSH';
  const mode = value?.mode === 'sftp' ? 'sftp' : 'ssh';
  start({ label: name + ' · AGENT' + (mode === 'sftp' ? ' · SFTP' : ''), host: name }, 'ssh',
    { id, agent: agentText(value?.client) || t('Agent'), agentMode: mode });
  const session = sessions.get(id);
  // What the agent may do, written first so the tab says what the session is for before any status line.
  session?.terminal.write(agentNote(t('Client') + ': ' + (agentText(value?.client) || t('Agent')) + ' · ' + t('Bookmark') + ': ' +
    agentText(value?.label) + ' (' + (agentText(value?.user) ? agentText(value.user) + '@' : '') + agentText(value?.host) + ') · ' +
    t('Mode') + ': ' + mode.toUpperCase()) + agentNote(t('Access') + ': ' + agentAccessText(value?.access)));
}
// A line in an agent tab, dimmed and prefixed so it reads apart from the user's shell output.
const agentNote = text => '\r\n\x1b[2m[agent] ' + text + '\x1b[0m\r\n';
function agentAccessText(access = {}) {
  const parts = [];
  if (access.sftp) parts.push(t('SFTP browsing') + (agentText(access.root) ? ' ' + agentText(access.root) : '') + (access.download ? ' · ' + t('downloads') : ''));
  if (access.task) parts.push(t('SSH task') + ' ' + agentText(access.task));
  if (access.commandApproval) parts.push(t('SSH commands') + ' · ' + (access.commandAutoApprove ? t('auto-approved') : t('approval')));
  if (access.savedAuth) parts.push(t('saved authentication'));
  if (access.pam) parts.push(access.pam + ' ' + t('PAM rules'));
  if (access.triggers) parts.push(access.triggers + ' ' + t('triggers'));
  return parts.join(' · ') || t('No access');
}
// The user's own shell on an SSH agent tab opens once the session is ready and the tab is on screen, one time only.
// SFTP sessions have no shell.
function requestAgentShell(session) {
  if (!session.agent || session.agent.mode !== 'ssh' || !session.agent.ready || session.shellRequested || session.closed ||
      session.area.hidden || !(session.terminal.cols > 0)) return;
  session.shellRequested = true;
  api.resize(session.id, session.terminal.cols, session.terminal.rows).catch(() => {});
}
// Text from the agent or the server is shown as plain text: no control characters.
const agentText = value => String(value ?? '').replace(/[\p{C}]/gu, '');
const agentOutputText = value => String(value ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '').replace(/\r?\n/g, '\r\n');
function agentEndText(reason) {
  return ({
    REMOTE_CLOSED: t('The server closed the connection'), IDLE_TIMEOUT: t('Idle for 10 minutes'), TIMEOUT: t('A request took too long'),
    CLIENT_CLOSED: t('The agent closed the session'), PERMISSION_CHANGED: t('Agent permissions changed'),
    SERVICE_DISABLED: t('Agent access turned off'), SERVICE_ERROR: t('Agent service stopped'),
    USER_CLOSED: t('You closed this tab'), AUTH_TIMEOUT: t('Authentication was not finished in time'),
    USER_CANCELLED: t('Authentication was cancelled'),
  })[reason] || agentText(reason);
}
function showAgentEvent(session, event, value) {
  const terminal = session.terminal;
  const client = session.agent.client;
  if (event === 'agent-approval') terminal.write('\r\n\x1b[33m[agent] ' + t('waiting for approval') + ': ' + agentText(value.command) + '\x1b[0m\r\n');
  if (event === 'agent-command') terminal.write('\r\n\x1b[1;35m[agent ' + agentText(client) + '] $ ' + agentText(value.command) + '\x1b[0m\r\n');
  if (event === 'agent-output') {
    const text = agentOutputText(value.text);
    terminal.write(value.stream === 'stderr' ? '\x1b[31m' + text + '\x1b[0m' : text);
  }
  if (event === 'agent-result') {
    terminal.write('\r\n\x1b[2m[agent] exit ' + (value.exitCode ?? '-') + (value.signal ? ' signal ' + agentText(value.signal) : '') +
      (value.truncated ? ' truncated' : '') + '\x1b[0m\r\n');
  }
  if (event === 'agent-failed') {
    const text = value.code === 'USER_DENIED' ? t('denied by user') : value.code === 'TIMEOUT' ? t('timed out') : agentText(value.code);
    terminal.write('\x1b[31m[agent] ' + text + '\x1b[0m\r\n');
  }
  if (event === 'agent-shell-closed') {
    session.shellEnded = true;
    status(session, t('Shell closed. The agent session stays open.'));
  }
  if (event === 'agent-status') {
    if (value?.status === 'ready') {
      session.agent.ready = true;
      terminal.write(agentNote(t('Connected') + (agentText(value.endpoint) ? ': ' + agentText(value.endpoint) : '')));
      requestAgentShell(session);
    } else if (value?.status === 'waiting_for_user') {
      terminal.write(agentNote(t('Waiting for an authentication answer. Answer it in Preferences → Authentication requests.') +
        (agentText(value.prompt).trim() ? ' ' + agentText(value.prompt).trim() : '')));
    } else if (value?.status === 'connecting') {
      terminal.write(agentNote(t('connecting…')));
    }
  }
  if (event === 'agent-auth') {
    terminal.write(agentNote(t('Signed in with a saved') + ' ' + (value?.how === 'saved-password' ? t('password') : t('PAM answer'))));
  }
  if (event === 'agent-hostkey') {
    terminal.write(agentNote(t('Host key') + ' ' + agentText(value?.fingerprint) + ' (' + agentText(value?.host) + ') ' +
      (value?.trust === 'automatic' ? t('trusted automatically') : t('trusted by you'))));
  }
  if (event === 'agent-sftp') {
    const operation = agentText(value?.operation).replace(/^sftp\./, '');
    const result = value?.ok
      ? [Number.isInteger(value.count) ? value.count + ' ' + t('items') + (value.truncated ? '+' : '') : '',
         Number.isInteger(value.bytes) ? value.bytes + ' B' : ''].filter(Boolean).join(' · ')
      : t('failed') + ': ' + agentText(value?.code);
    terminal.write(agentNote('SFTP ' + operation + ' ' + agentText(value?.path) + (result ? ' · ' + result : '')));
  }
  if (event === 'agent-closed') {
    session.closed = true;
    session.ready = false;
    updateCloseEndedAgentTabsButton();
    const text = t('Agent session ended') + ': ' + agentEndText(value?.reason);
    terminal.write('\r\n\x1b[2m[agent] ' + text + '\x1b[0m\r\n');
    status(session, text, true);
  }
}

function terminalOptions() {
  const { font, size, scrollback, optionMeta } = terminalPreferences;
  return {
    fontFamily: terminalFont(font),
    fontSize: size, scrollback: terminalPreferences.unlimited ? Infinity : scrollback, macOptionIsMeta: optionMeta,
  };
}
function openPreferences(page = 'general') {
  return api['open-preferences'](page, terminalPreferences).catch(showError);
}
byId('terminal-preferences').addEventListener('click', () => openPreferences());
byId('rail-pam').addEventListener('click', () => openPreferences('authentication'));
// The tab group filter and the transfer summary are built with t() when they are drawn, so a language change draws them again
// (review R-16). Pane toolbars keep the language they were made in until their pane is made again.
function refreshLocalizedViews() {
  for (const [control, key] of [[homeTab, 'Hosts'], [tabScrollLeft, 'Scroll tabs left'], [tabScrollRight, 'Scroll tabs right'],
    [sessionSwitcherButton, 'Switch Session…'], [closeEndedAgentTabsButton, 'Close disconnected agent tabs']]) {
    control.title = t(key);
    control.dataset.tooltip = t(key);
    control.setAttribute('aria-label', t(key));
  }
  renderTabs();
  renderTransferQueue(transferJobs);
}
function applyPreferences(settings) {
  const languageChanged = document.documentElement.lang !== supportedLocale(settings.locale);
  setLocale(settings.locale);
  if (languageChanged) refreshLocalizedViews();
  if (!settings.terminal) return;
  terminalPreferences = settings.terminal;
  syncTerminalTransparency();
  localStorage.setItem('terminal-preferences', JSON.stringify(terminalPreferences));
  for (const session of sessions.values()) {
    if (!session.terminal) continue;
    session.terminal.options = terminalOptions();
    session.terminal.options.theme = terminalTheme(session.pane);
    if (session.pane.getClientRects().length && !session.area.hidden) session.fit.fit();
  }
}
api.onPreferences(applyPreferences);
api['preferences-data']().then(applyPreferences).catch(showError);

const authActivityDialog = byId('auth-activity-dialog');
let activitySession;
function renderAuthActivity(session) {
  const list = byId('auth-activity-list');
  list.replaceChildren(...session.autoReplies.map(event => {
    const item = document.createElement('li');
    const detail = document.createElement('small');
    detail.textContent = new Date(event.time).toLocaleTimeString() + ' · ' + event.source;
    const question = document.createElement('div');
    question.textContent = event.question;
    item.append(detail, question);
    return item;
  }));
}
byId('close-auth-activity').addEventListener('click', () => authActivityDialog.close());
authActivityDialog.addEventListener('close', () => { activitySession = undefined; });
function authActivityButton(session) {
  const control = iconButton('history', 'Authentication activity', () => {
    activitySession = session;
    renderAuthActivity(session);
    if (!authActivityDialog.open) authActivityDialog.showModal();
  });
  control.hidden = true;
  session.authActivityButton = control;
  return control;
}

// OTP commands for one-time code questions. Bookmarks pick an entry in their Options (otp field). Commands are text; a code
// shows here only in the dialog, to compare with the phone app.
let otpState = { entries: [], globalOtpId: '' };
async function refreshOtpState() {
  otpState = await api['otp-list']();
  return otpState;
}
function otpChoiceLabel(entry) {
  return entry.name + (entry.id === otpState.globalOtpId ? ' · ' + t('All hosts') : '');
}
// Fills the bookmark editor's OTP select: the global choice, each entry, then Off. A value that no longer exists shows
// as the global choice, as it does when the bookmark is connected.
function renderOtpSelect(value = '') {
  const select = editor.elements.namedItem('otp');
  const global = otpState.entries.find(entry => entry.id === otpState.globalOtpId);
  select.replaceChildren(
    new Option(global ? t('All-host OTP') + ' (' + global.name + ')' : t('All-host OTP (none)'), ''),
    ...otpState.entries.map(entry => new Option(otpChoiceLabel(entry), entry.id)),
    new Option(t('Off'), 'off'),
  );
  select.value = otpState.entries.some(entry => entry.id === value) || value === 'off' ? value : '';
}
function openOtpDialog(id, session, value, form) {
  const dialog = byId('otp-use-dialog');
  const choice = byId('otp-use-choice');
  const entries = otpState.entries;
  choice.replaceChildren(...entries.map(entry => new Option(entry.name, entry.id)), new Option(t('Create new OTP command…'), 'new'));
  choice.value = entries.some(entry => entry.id === otpState.globalOtpId) ? otpState.globalOtpId : entries.length ? entries[0].id : 'new';
  const question = (value.prompt || '').replace(/^\([^\r\n)]{1,512}\) /, '');
  byId('otp-use-prompt').value = question;
  byId('otp-use-name').value = '';
  byId('otp-use-command').value = '';
  byId('otp-use-match').value = 'exact';
  byId('otp-use-question').textContent = value.prompt || '';
  otpUseTarget = { id, session, promptId: value.id, form };
  updateOtpUseForm();
  byId('otp-use-code').textContent = '';
  byId('otp-use-message').textContent = '';
  if (!dialog.open) dialog.showModal();
  choice.focus();
}
let otpUseTarget;
let otpUseBusy = false;
function selectedOtpChoice() {
  const value = byId('otp-use-choice').value;
  return value === 'new' ? undefined : otpState.entries.find(entry => entry.id === value);
}
function updateOtpUseForm() {
  const creating = byId('otp-use-choice').value === 'new';
  byId('otp-use-new').hidden = !creating;
  byId('otp-use-code').textContent = '';
}
byId('otp-use-choice').addEventListener('change', updateOtpUseForm);
byId('otp-use-test').addEventListener('click', async () => {
  const chosen = selectedOtpChoice();
  const command = chosen?.kind === 'totp' ? { kind: 'totp', id: chosen.id } : chosen ? chosen.command : byId('otp-use-command').value;
  byId('otp-use-code').textContent = '';
  byId('otp-use-message').textContent = '';
  try {
    const { code } = await api['test-otp-command'](command);
    byId('otp-use-code').textContent = t('Code') + ': ' + spacedCode(code);
  } catch (error) { byId('otp-use-message').textContent = error.message; }
});
function spacedCode(code) {
  const half = Math.ceil(code.length / 2);
  return code.slice(0, half) + ' ' + code.slice(half);
}
byId('otp-use-form').addEventListener('submit', async event => {
  event.preventDefault();
  const target = otpUseTarget;
  if (!target || otpUseBusy) return;
  const chosen = selectedOtpChoice();
  const choice = chosen ? { entryId: chosen.id } : {
    create: {
      name: byId('otp-use-name').value, command: byId('otp-use-command').value,
      prompt: byId('otp-use-prompt').value, match: byId('otp-use-match').value,
    },
  };
  otpUseBusy = true;
  byId('otp-use-save').disabled = true;
  byId('otp-use-message').textContent = '';
  try {
    await api['use-otp-for-prompt'](target.id, target.promptId, choice);
    target.form.remove();
    target.session.prompts.delete(target.promptId);
    otpUseTarget = undefined;
    byId('otp-use-dialog').close();
    refreshOtpState().catch(() => {});
  } catch (error) { byId('otp-use-message').textContent = error.message; }
  finally {
    otpUseBusy = false;
    byId('otp-use-save').disabled = false;
  }
});
byId('cancel-otp-use').addEventListener('click', () => byId('otp-use-dialog').close());
byId('close-otp-use').addEventListener('click', () => byId('otp-use-dialog').close());
byId('otp-use-dialog').addEventListener('close', () => { otpUseTarget = undefined; });
refreshOtpState().catch(() => {});

const darkAppearance = matchMedia('(prefers-color-scheme: dark)');
function terminalTheme(pane) {
  const dark = darkAppearance.matches;
  const background = getComputedStyle(pane).getPropertyValue('--terminal').trim();
  const rgb = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(background);
  const opacity = Math.max(55, Math.min(100, terminalPreferences.opacity ?? 100)) / 100;
  const terminalBackground = opacity === 1 || !rgb ? background
    : `rgba(${parseInt(rgb[1], 16)}, ${parseInt(rgb[2], 16)}, ${parseInt(rgb[3], 16)}, ${opacity})`;
  return {
    background: terminalBackground,
    foreground: dark ? '#e8e8e8' : '#25272b', cursor: dark ? '#d9d9d9' : '#25272b',
    selectionBackground: dark ? '#526780' : '#b9d7fa',
    scrollbarSliderBackground: '#64697499', scrollbarSliderHoverBackground: '#858b98cc',
    ...(dark ? {
      black: '#202227', red: '#ff777e', green: '#a4ce8f', yellow: '#e4ca85', blue: '#88aff2',
      magenta: '#cda5e9', cyan: '#8dc8cf', white: '#e5e5e8',
      brightBlack: '#6b6e78', brightRed: '#ff949a', brightGreen: '#b6dfa4', brightYellow: '#f2d991',
      brightBlue: '#a2c3ff', brightMagenta: '#e2b8ff', brightCyan: '#a6e1e6', brightWhite: '#ffffff',
    } : {
      black: '#25272b', red: '#ad2b3f', green: '#386c31', yellow: '#84600a', blue: '#245c9b',
      magenta: '#814793', cyan: '#28737b', white: '#595d66',
      brightBlack: '#656b74', brightRed: '#bd3048', brightGreen: '#3b7438', brightYellow: '#886313',
      brightBlue: '#245c9b', brightMagenta: '#864a99', brightCyan: '#266f77', brightWhite: '#32363e',
    }),
  };
}
darkAppearance.addEventListener('change', () => {
  for (const session of sessions.values()) {
    if (session.terminal) session.terminal.options.theme = terminalTheme(session.pane);
  }
});

// Copies terminal text. The Copy Screen button shows a check for a moment, so the menu copy gets the same feedback.
// Empty text copies nothing.
const copyCheckTimers = new WeakMap();
function copyTerminalText(session, text, button) {
  if (!text) return Promise.resolve();
  return api['write-clipboard'](text).then(() => {
    clearTimeout(copyCheckTimers.get(button));
    button.replaceChildren(icon('check'));
    button.classList.add('copied');
    copyCheckTimers.set(button, setTimeout(() => {
      button.replaceChildren(icon('copy'));
      button.classList.remove('copied');
    }, 1200));
  }).catch(error => status(session, error.message, true));
}

function setupTerminal(session, label) {
  const { id, pane, mode } = session;
  const openLink = (event, uri) => {
    if ((isWindows ? event.ctrlKey : event.metaKey)) api['open-link'](uri).catch(error => status(session, error.message, true));
  };
  const terminal = new Terminal({
    ...terminalOptions(), allowTransparency: true, allowProposedApi: true, cursorBlink: true, cursorStyle: 'block', lineHeight: 1.18,
    overviewRuler: { width: 5 },
    linkHandler: { activate: openLink },
    theme: terminalTheme(pane),
  });
  const fit = new FitAddon.FitAddon();
  const search = new SearchAddon.SearchAddon();
  terminal.loadAddon(fit);
  terminal.loadAddon(search);
  terminal.loadAddon(new WebLinksAddon.WebLinksAddon(openLink));
  terminal.loadAddon(new Unicode11Addon.Unicode11Addon());
  terminal.unicode.activeVersion = '11';
  const area = document.createElement('div');
  area.className = 'terminal-area';
  const markers = [];
  terminal.parser.registerOscHandler(133, data => {
    if (data.split(';')[0] !== 'A' || terminal.buffer.active.type !== 'normal') return false;
    const marker = terminal.registerMarker();
    if (marker) {
      markers.push(marker);
      if (markers.length > 2000) markers.shift().dispose();
    }
    return true;
  });
  function jump(direction) {
    const line = terminal.buffer.active.viewportY;
    const candidates = markers.filter(marker => !marker.isDisposed);
    const marker = direction < 0 ? candidates.findLast(marker => marker.line < line)
      : candidates.find(marker => marker.line > line);
    if (marker) terminal.scrollToLine(marker.line);
    else if (direction > 0) terminal.scrollToBottom();
  }
  const copyScreenButton = iconButton('copy', 'Copy Screen', () => copyTerminalText(session, visibleScreenText(terminal.buffer.active, terminal.rows), copyScreenButton));
  const find = document.createElement('form');
  find.className = 'terminal-find';
  find.hidden = true;
  const field = document.createElement('input');
  field.type = 'search';
  field.placeholder = 'Find in terminal';
  field.setAttribute('aria-label', t('Find in terminal'));
  function searchFor(previous, incremental = false) {
    if (!field.value) search.clearDecorations();
    else search[previous ? 'findPrevious' : 'findNext'](field.value, {
      incremental, decorations: {
        matchBackground: '#795d28', matchBorder: '#a88434', matchOverviewRuler: '#a88434',
        activeMatchBackground: '#b48126', activeMatchBorder: '#ffcb72', activeMatchColorOverviewRuler: '#ffcb72',
      },
    });
  }
  function hideSearch() {
    find.hidden = true;
    search.clearDecorations();
    terminal.clearSelection();
    terminal.focus();
  }
  function showSearch() {
    if (area.hidden) return;
    find.hidden = false;
    field.focus();
    field.select();
  }
  field.addEventListener('input', () => searchFor(false, true));
  find.addEventListener('submit', event => { event.preventDefault(); searchFor(false); });
  field.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); hideSearch(); }
    if (event.key === 'Enter' && event.shiftKey) { event.preventDefault(); searchFor(true); }
  });
  find.append(field, iconButton('up', 'Previous match', () => searchFor(true)),
    iconButton('chevronDown', 'Next match', () => searchFor(false)), iconButton('close', 'Close find', hideSearch));
  if (mode !== 'sftp') {
    const tools = document.createElement('div');
    tools.className = 'session-tools';
    const grip = iconButton('grip', 'Drag pane', () => {});
    grip.draggable = true;
    grip.addEventListener('dragstart', event => dragStart(event, session));
    grip.addEventListener('dragend', clearLayoutDrag);
    const leading = document.createElement('div');
    leading.className = 'session-tools-leading';
    leading.append(grip, authActivityButton(session));
    const name = document.createElement('span');
    name.className = 'terminal-session-name';
    name.textContent = session.input.label || session.input.host;
    name.title = name.textContent;
    const badge = document.createElement('span');
    badge.className = 'agent-badge';
    badge.hidden = !session.agent;
    badge.textContent = session.agent ? t('Agent') + ': ' + session.agent.client : '';
    const actions = document.createElement('div');
    actions.className = 'session-tools-actions';
    if (!session.agent) actions.append(iconButton('splitRight', 'Split right (⌘D)', () => splitSession(session, 'row')),
      iconButton('splitDown', 'Split down (⌘⇧D)', () => splitSession(session, 'column')));
    actions.append(iconButton('search', 'Find (⌘F)', showSearch), copyScreenButton,
      iconButton('code', 'Snippets (⌘P)', () => showSnippets(session)), iconButton('trigger', 'Terminal Triggers', () => showTriggers(session)),
    iconButton('download', 'Export session log', async () => {
      // Only the last 2 MB of output is kept, so a longer log exports from partway in. Say so before it is saved.
      if (session.log?.cut) status(session, 'Only the last part of this session\'s output was kept, so the export is cut.');
      try { await api['export-log'](label, sessionLogText(session)); }
      catch (error) { status(session, error.message, true); }
    }));
    actions.append(iconButton('close', 'Close pane', () => closePane(session)));
    const runSlot = document.createElement('span');
    runSlot.className = 'snippet-run-slot';
    leading.append(badge, runSlot);
    session.snippetRunSlot = runSlot;
    tools.append(leading, name, actions);
    pane.append(tools);
    pane.append(find);
  }
  pane.append(area);
  const surface = document.createElement('div');
  surface.className = 'terminal-surface';
  area.append(surface);
  terminal.open(surface);
  if (mode !== 'sftp') {
    function selectPane() {
      if (sessions.get(id) !== session) return;
      session.lastActiveSeq = ++sessionActivationSeq;
      if (active !== id) activate(id, false);
    }
    pane.addEventListener('focusin', selectPane);
    area.addEventListener('contextmenu', event => {
      event.preventDefault();
      selectPane();
      const selectedText = terminal.getSelection();
      chooseMenu([
        [t('Copy'), () => api['write-clipboard'](terminal.getSelection()), terminal.hasSelection()],
        [t('Copy Screen'), () => copyTerminalText(session, visibleScreenText(terminal.buffer.active, terminal.rows), copyScreenButton), true],
        [t('Copy All Output'), () => copyTerminalText(session, allOutputText(terminal.buffer.active), copyScreenButton), true],
        [t('Paste'), async () => terminal.paste(await api['read-clipboard']()), !session.closed],
        [t('Select All'), () => terminal.selectAll()],
        [selectedText.trim() ? t('Create Trigger from Selection…') : t('Terminal Triggers…'), () => showTriggers(session, selectedText)],
        null,
        [t('Find…'), showSearch, true, undefined, 'find'],
        [t('Clear Buffer'), () => { search.clearDecorations(); terminal.clear(); terminal.focus(); }, true, undefined, 'clear'],
        [t('Clear Scrollback'), () => { search.clearDecorations(); terminal.write('\x1b[3J'); terminal.focus(); }],
        null,
        ...(session.agent ? [] : [[t('Split Right'), () => splitSession(session, 'row'), true, undefined, 'split'], [t('Split Down'), () => splitSession(session, 'column'), true, undefined, 'split-down']]),
        ...(session.mode === 'ssh' && !session.agent ? [null, [t('Force Reconnect'), () => forceReconnect(session), true, undefined, 'force-reconnect']] : []),
        [t('Close Pane'), () => closePane(session)],
      ]).catch(error => status(session, error.message, true));
    });
  }

  terminal.attachCustomKeyEventHandler(event => {
    if (event.type !== 'keydown' || !(isWindows ? event.ctrlKey : event.metaKey)) return true;
    // A Latin character wins, so Dvorak, Colemak and AZERTY keep their own letters.
    // Non-Latin input sources (Korean, Japanese, Russian) fall back to the physical key.
    const typed = /^[\x21-\x7e]$/.test(event.key) ? event.key.toLowerCase() : '';
    const physical = event.code?.startsWith('Key') ? event.code.slice(3).toLowerCase() : '';
    const letter = ['c', 'v'].includes(typed || physical) ? (typed || physical) : '';
    const key = event.key.toLowerCase();
    if (isWindows && letter === 'c' && !terminal.hasSelection()) return true;
    if (!letter && !(event.altKey && ['arrowup', 'arrowdown'].includes(key))) return true;
    event.preventDefault();
    event.stopPropagation();
    if (letter === 'c' && terminal.hasSelection()) api['write-clipboard'](terminal.getSelection()).catch(() => {});
    if (letter === 'v') api['read-clipboard']().then(text => terminal.paste(text)).catch(() => {});
    if (key === 'arrowup' || key === 'arrowdown') jump(key === 'arrowup' ? -1 : 1);
    return false;
  });
  terminal.onData(data => {
    if (!session.closed && !session.shellEnded && (mode !== 'sftp' || !session.ready)) api.input(id, data).catch(error => status(session, error.message, true));
  });
  terminal.onResize(({ cols, rows }) => {
    if (!session.closed) api.resize(id, cols, rows).catch(error => status(session, error.message, true));
  });
  const observer = new ResizeObserver(() => { if (pane.getClientRects().length && !area.hidden) fit.fit(); });
  observer.observe(surface);
  Object.assign(session, { terminal, fit, observer, area, showSearch, search });
}

const nameDialog = byId('name-dialog');
byId('cancel-name').addEventListener('click', () => nameDialog.close());
nameDialog.querySelector('form').addEventListener('submit', event => {
  event.preventDefault();
  nameDialog.close('ok');
});
function askName(initial, title = 'Name', allowEmpty = false) {
  byId('name-label').textContent = title;
  const field = byId('entry-name');
  field.required = !allowEmpty;
  field.value = initial;
  nameDialog.returnValue = '';
  return new Promise(resolve => {
    nameDialog.addEventListener('close', () => resolve(nameDialog.returnValue === 'ok' ? field.value : undefined), { once: true });
    nameDialog.showModal();
    field.select();
  });
}
// The shared Copy/Move/Duplicate dialog. Resolves to the value onConfirm returns, or null on Cancel/Escape.
// Errors thrown by onConfirm, such as a duplicate favorite path, stay in the dialog so the user can fix the input.
function openCopyTargetDialog(config = {}) {
  const dialog = byId('copy-target-dialog');
  const form = byId('copy-target-form');
  const title = byId('copy-target-title');
  const hint = byId('copy-target-hint');
  const scopeField = byId('copy-target-scope-field');
  const scopeSelect = byId('copy-target-select');
  const nameField = byId('copy-target-name-field');
  const nameInput = byId('copy-target-name');
  const pathField = byId('copy-target-path-field');
  const pathInput = byId('copy-target-path');
  const error = byId('copy-target-error');
  const submit = byId('copy-target-submit');
  const cancel = byId('copy-target-cancel');
  return new Promise(resolve => {
    let settled = false;
    let busy = false;
    const targets = Array.isArray(config.targets) ? config.targets : [];
    title.textContent = config.title || '';
    hint.textContent = config.hint || '';
    hint.hidden = !config.hint;
    scopeField.hidden = targets.length === 0;
    scopeSelect.replaceChildren(...targets.map(option => new Option(option.label, option.value)));
    if (config.targetValue !== undefined) scopeSelect.value = config.targetValue;
    nameField.hidden = !config.showName;
    nameInput.value = config.nameValue ?? '';
    pathField.hidden = !config.showPath;
    pathInput.value = config.pathValue ?? '';
    error.textContent = '';
    submit.textContent = config.confirmLabel || t('Copy');
    submit.disabled = false;
    const cleanup = () => {
      cancel.removeEventListener('click', onCancel);
      form.removeEventListener('submit', onSubmit);
      dialog.removeEventListener('close', onClose);
    };
    const finish = value => {
      if (settled) return;
      settled = true;
      cleanup();
      if (dialog.open) dialog.close();
      if (byId('snippets-dialog')?.open) requestAnimationFrame(() => byId('snippet-search')?.focus());
      resolve(value);
    };
    const onCancel = () => finish(null);
    const onClose = () => finish(null);
    const onSubmit = async event => {
      event.preventDefault();
      if (busy || settled) return;
      error.textContent = '';
      const values = { target: scopeSelect.value, name: nameInput.value, path: pathInput.value };
      if (!scopeField.hidden && !values.target) { error.textContent = t('Choose a valid target.'); return; }
      if (!nameField.hidden && config.nameRequired !== false && !values.name.trim()) { error.textContent = t('Enter a name.'); return; }
      if (!pathField.hidden && (values.path.trim() === '' || !values.path.trim().startsWith('/'))) {
        error.textContent = t('Favorite path must be absolute.'); return;
      }
      busy = true;
      submit.disabled = true;
      try {
        const result = await config.onConfirm?.(values);
        finish(result === undefined ? true : result);
      } catch (failure) {
        error.textContent = failure?.message || String(failure);
      } finally {
        busy = false;
        if (dialog.open) submit.disabled = false;
      }
    };
    cancel.addEventListener('click', onCancel);
    form.addEventListener('submit', onSubmit);
    dialog.addEventListener('close', onClose);
    if (!dialog.open) dialog.showModal();
    if (!nameField.hidden) { nameInput.focus(); nameInput.select(); }
    else if (!pathField.hidden) { pathInput.focus(); pathInput.select(); }
    else scopeSelect.focus();
  });
}
// Pick one entry from a native context menu. Each entry is [label, value, enabled] or null. Resolves to the value or null.
async function pickMenu(entries) {
  let picked = null;
  await chooseMenu(entries.map(entry => entry && [entry[0], () => { picked = entry[1]; }, entry[2]]));
  return picked;
}
const fileExtensions = {
  image: 'png jpg jpeg gif webp heic heif bmp svg ico avif tif tiff raw',
  archive: 'zip tar gz bz2 xz tgz rar 7z zst dmg',
  audio: 'mp3 m4a wav aac ogg flac aiff opus',
  video: 'mp4 mov mkv webm avi m4v mpeg',
  document: 'pdf txt md rtf doc docx odt pages ppt pptx key log',
  sheet: 'csv tsv xls xlsx ods numbers',
  code: 'js jsx ts tsx py rb go rs c cpp h swift java kt sh zsh bash html css scss json yaml yml xml toml ini conf sql',
};
const fileIconByExtension = new Map(Object.entries(fileExtensions).flatMap(([type, values]) =>
  values.split(' ').map(extension => [extension, type])));
const fileNameOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
function fileIcon(entry) {
  if (entry.directory) return 'folder';
  if (entry.link) return 'link';
  const dot = entry.name.lastIndexOf('.');
  return dot > 0 ? fileIconByExtension.get(entry.name.slice(dot + 1).toLowerCase()) || 'file' : 'file';
}
const fileColumnVisibility = { size: true, modifiedAt: true, type: true };
try { Object.assign(fileColumnVisibility, JSON.parse(localStorage.getItem('sftp-columns'))); } catch {}
// The file list's sort (column and direction), kept apart for local and remote panes and saved on this device,
// so it survives a restart. Stored as { local: { key, descending }, remote: { key, descending } }.
const fileSortStorageKey = 'sftp-sort';
const fileSortKeys = new Set(['name', 'size', 'modifiedAt', 'type']);
function savedFileSorts() {
  try {
    const value = JSON.parse(localStorage.getItem(fileSortStorageKey));
    return value && typeof value === 'object' ? value : {};
  } catch { return {}; }
}
// Anything unknown, such as a damaged value, falls back to the default: name, ascending.
function savedFileSort(kind) {
  const saved = savedFileSorts()[kind];
  if (!fileSortKeys.has(saved?.key)) return { sortKey: 'name', sortDescending: false };
  return { sortKey: saved.key, sortDescending: saved.descending === true };
}
function saveFileSort(side) {
  const all = savedFileSorts();
  all[toolbarKind(side)] = { key: side.sortKey, descending: side.sortDescending === true };
  try { localStorage.setItem(fileSortStorageKey, JSON.stringify(all)); } catch {}
}
function fileType(entry) {
  if (entry.directory) return t('Folder');
  if (entry.link) return t('Link');
  // A backup copy shows the type of its original name, so "app.conf.20261118-170909" is CONF.
  const { extension, backup } = nameTypeOf(entry.name);
  return extension || (backup ? t('Backup') : t('File'));
}
function formatFileSize(size) {
  if (!Number.isFinite(size) || size < 0) return '—';
  if (size < 1024) return size + ' B';
  const units = ['KB', 'MB', 'GB', 'TB'];
  let amount = size / 1024, unit = 0;
  while (amount >= 1024 && unit < units.length - 1) { amount /= 1024; unit++; }
  return amount.toFixed(amount < 10 ? 1 : 0) + ' ' + units[unit];
}

function makeFileLayout(root, directory, ratio) {
  const container = document.createElement('div');
  container.className = 'listing file-panels';
  const remotesRoot = document.createElement('div');
  remotesRoot.className = 'remote-file-panes';
  // One local pane, or a tree of split local panes. It sits where the single local pane always sat.
  const localRoot = document.createElement('div');
  localRoot.className = 'local-file-panes';
  const layout = {
    container, localRoot, remotesRoot, localDirectory: directory, connections: new Set(), locals: [], activeLocal: undefined,
    get local() { return layout.locals[0]; },
    // The folder the active local pane shows. Transfers and the path bar in the file tools use it.
    get directory() { return (layout.activeLocal ?? layout.locals[0])?.directory ?? layout.localDirectory; },
  };
  // Serialized with a workspace: the split tree (directions, ratios, folders) and which pane was focused.
  layout.localSplitState = () => {
    if (layout.locals.length < 2) return undefined;
    const order = [];
    const save = element => {
      if (element.classList.contains('split-node')) {
        const [first, , second] = element.children;
        return { axis: element.axis, ratio: element.ratio, first: save(first), second: save(second) };
      }
      const side = layout.locals.find(pane => pane.element === element);
      order.push(side);
      return { directory: side?.directory || '' };
    };
    const tree = save(localRoot.firstElementChild);
    return { tree, focus: Math.max(0, order.indexOf(layout.activeLocal ?? layout.locals[0])) };
  };
  const divider = document.createElement('button');
  divider.type = 'button';
  divider.className = 'split-divider local-file-divider';
  divider.setAttribute('role', 'separator');
  divider.setAttribute('aria-label', t('Resize local file pane'));
  divider.setAttribute('aria-orientation', 'vertical');
  divider.setAttribute('aria-valuemin', '20');
  divider.setAttribute('aria-valuemax', '75');
  function resize(value) {
    layout.localRatio = Math.max(0.2, Math.min(0.75, value));
    container.style.setProperty('--local-width', (layout.localRatio * 100) + '%');
    divider.setAttribute('aria-valuenow', Math.round(layout.localRatio * 100));
  }
  divider.addEventListener('pointerdown', event => divider.setPointerCapture(event.pointerId));
  divider.addEventListener('pointermove', event => {
    if (!divider.hasPointerCapture(event.pointerId)) return;
    const rect = container.getBoundingClientRect();
    resize((event.clientX - rect.left) / rect.width);
  });
  divider.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    resize((layout.localRatio ?? (remotesRoot.querySelector('.split-node') ? 0.4 : 0.5)) +
      (event.key === 'ArrowRight' ? 0.025 : -0.025));
  });
  if (Number.isFinite(ratio)) resize(ratio);
  else divider.setAttribute('aria-valuenow', '50');
  layout.refreshDivider = () => {
    if (layout.localRatio === undefined) divider.setAttribute('aria-valuenow', remotesRoot.querySelector('.split-node') ? '40' : '50');
  };
  container.append(localRoot, divider, remotesRoot);
  root.append(container);
  return layout;
}

// The folder tree's width share. Each file pane keeps its own share, so dragging one pane's divider leaves the
// other panes alone. The saved share (localStorage) is only the default for panes opened after it was set.
const fileTreeRatioKey = 'sftp-tree-ratio';
let fileTreeRatio = (() => {
  try {
    const saved = localStorage.getItem(fileTreeRatioKey);
    return saved === null ? fileTreeRatioDefault : clampTreeRatio(saved);
  } catch { return fileTreeRatioDefault; }
})();
// pane is a file pane's entry (its root element and its divider). The share is set on that element only, and
// the folder tree inherits it through --file-tree-ratio.
function applyFileTreeRatio(pane, value) {
  pane.treeRatio = clampTreeRatio(value);
  pane.element.style.setProperty('--file-tree-ratio', String(pane.treeRatio));
  pane.treeDivider.setAttribute('aria-valuenow', String(Math.round(pane.treeRatio * 100)));
}
// Remembers the pane's share as the default for panes opened later. Panes already open keep their own share.
function rememberFileTreeRatio(pane) {
  fileTreeRatio = pane.treeRatio;
  try { localStorage.setItem(fileTreeRatioKey, String(fileTreeRatio)); } catch {}
}

// The width of the size, modified and type columns. Dragging a column's left edge in the file list header sets it.
// It is one setting for every file list, saved on this device, and set on the root element so each pane follows it.
// The name column takes whatever width is left.
const fileColumnWidthStorageKey = 'sftp-column-widths';
const fileColumnVariables = { size: '--file-size-width', modifiedAt: '--file-modified-width', type: '--file-type-width' };
let fileColumnWidths = (() => {
  try { return normalizeColumnWidths(JSON.parse(localStorage.getItem(fileColumnWidthStorageKey))); } catch { return normalizeColumnWidths(null); }
})();
function setFileColumnWidth(key, value) {
  fileColumnWidths[key] = clampColumnWidth(key, value);
  document.documentElement.style.setProperty(fileColumnVariables[key], fileColumnWidths[key] + 'px');
}
function saveFileColumnWidths() {
  try { localStorage.setItem(fileColumnWidthStorageKey, JSON.stringify(fileColumnWidths)); } catch {}
}
for (const key of Object.keys(fileColumnVariables)) setFileColumnWidth(key, fileColumnWidths[key]);
// A grip on the left edge of a size, modified or type header. Dragging it left widens that column, and dragging it
// right narrows it. Double-clicking restores the default. The click that ends a drag is stopped, so it does not sort.
function columnResizeGrip(key) {
  const grip = document.createElement('span');
  grip.className = 'file-col-grip';
  grip.setAttribute('aria-hidden', 'true');
  let startX = 0;
  let startWidth = 0;
  grip.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    event.preventDefault();
    startX = event.clientX;
    startWidth = fileColumnWidths[key];
    grip.setPointerCapture(event.pointerId);
    grip.classList.add('dragging');
  });
  grip.addEventListener('pointermove', event => {
    if (!grip.hasPointerCapture(event.pointerId)) return;
    setFileColumnWidth(key, startWidth + (startX - event.clientX));
  });
  const endDrag = event => {
    if (!grip.hasPointerCapture(event.pointerId)) return;
    grip.releasePointerCapture(event.pointerId);
    grip.classList.remove('dragging');
    saveFileColumnWidths();
  };
  grip.addEventListener('pointerup', endDrag);
  grip.addEventListener('pointercancel', endDrag);
  grip.addEventListener('dblclick', () => { setFileColumnWidth(key, fileColumnWidthDefaults[key]); saveFileColumnWidths(); });
  grip.addEventListener('click', event => event.stopPropagation());
  return grip;
}

// The file pane toolbars: which buttons show and in what order. One layout per pane kind (local, remote),
// shared by every pane. It lives in localStorage, so other windows pick a change up from the storage event.
const toolbarStorageKey = 'sftp-toolbar';
const fileToolbarSides = new Set();
const toolbarToggles = new Set(['filter', 'tree', 'hidden-files']);
function toolbarKind(side) { return side.side === 'local' ? 'local' : 'remote'; }
function savedToolbarLayouts() {
  try {
    const value = JSON.parse(localStorage.getItem(toolbarStorageKey));
    return value && typeof value === 'object' ? value : {};
  } catch { return {}; }
}
function toolbarLayout(kind) { return normalizeToolbarLayout(kind, savedToolbarLayouts()[kind]); }
// layout undefined restores the defaults for that kind.
function saveToolbarLayout(kind, layout) {
  const all = savedToolbarLayouts();
  if (layout) all[kind] = { order: layout.order, hidden: layout.hidden };
  else delete all[kind];
  try { localStorage.setItem(toolbarStorageKey, JSON.stringify(all)); } catch {}
  applyAllToolbars();
  if (toolbarDialog.open) renderToolbarDialog();
}
// Puts each button of a pane in the saved order and hides the ones the user hid. A hidden button stays in
// the DOM (display: none) so its state and handlers keep working, and the More menu clicks it.
function applyToolbar(side) {
  fileToolbarSides.add(side);
  const kind = toolbarKind(side);
  const layout = toolbarLayout(kind);
  const hidden = new Set(layout.hidden);
  for (const id of layout.order) {
    const control = side.toolbarControls.get(id);
    const group = toolbarItem(kind, id)?.group;
    const container = group === 'tools' ? side.tools : group === 'address' ? side.address : side.leading;
    if (!control || !container) continue;
    container.insertBefore(control, group === 'tools' && side.moreButton?.parentNode === container ? side.moreButton : null);
    control.classList.toggle('toolbar-user-hidden', hidden.has(id));
  }
}
function applyAllToolbars() {
  for (const side of fileToolbarSides) {
    if (side.element.isConnected) applyToolbar(side);
    else fileToolbarSides.delete(side);
  }
}
addEventListener('storage', event => { if (event.key === toolbarStorageKey || event.key === null) applyAllToolbars(); });
function toolbarControlEnabled(control) {
  return !control.disabled && !control.inert && !control.closest('[inert]');
}
// The More (…) button: the hidden buttons of this pane, then Customize.
function showToolbarMore(side) {
  applyToolbar(side);
  const kind = toolbarKind(side);
  const entries = toolbarLayout(kind).hidden.filter(id => side.toolbarControls.has(id)).map(id => {
    const control = side.toolbarControls.get(id);
    const toggle = toolbarToggles.has(id);
    return [toggle ? t(toolbarItem(kind, id).label) : control.getAttribute('aria-label') || control.title,
      () => control.click(), toolbarControlEnabled(control), toggle ? control.getAttribute('aria-pressed') === 'true' : undefined];
  });
  if (entries.length) entries.push(null);
  entries.push([t('Customize Toolbar…'), () => openToolbarDialog(kind), true]);
  return chooseMenu(entries);
}
// Right-clicking a toolbar: a checkmark per button to show or hide it.
function showToolbarChoices(side, leading = []) {
  const kind = toolbarKind(side);
  const layout = toolbarLayout(kind);
  return chooseMenu([
    ...leading,
    ...layout.order.filter(id => side.toolbarControls.has(id)).map(id => {
      const shown = !layout.hidden.includes(id);
      return [t(toolbarItem(kind, id).label), () => saveToolbarLayout(kind, setToolbarItemHidden(toolbarLayout(kind), id, shown)), true, shown];
    }),
    null,
    [t('Customize Toolbar…'), () => openToolbarDialog(kind), true],
    [t('Restore Default Toolbar'), () => saveToolbarLayout(kind, undefined), true],
  ]);
}
const toolbarDialog = byId('toolbar-dialog');
let toolbarDialogKind = 'remote';
function openToolbarDialog(kind) {
  toolbarDialogKind = kind;
  renderToolbarDialog();
  if (!toolbarDialog.open) toolbarDialog.showModal();
}
function renderToolbarDialog() {
  const kind = toolbarDialogKind;
  byId('toolbar-dialog-title').textContent = t(kind === 'local' ? 'Local Pane Buttons' : 'Remote Pane Buttons');
  const layout = toolbarLayout(kind);
  const list = byId('toolbar-items');
  const focused = document.activeElement?.closest?.('[data-toolbar-row]');
  const focusRow = focused?.dataset.toolbarRow;
  const focusPart = document.activeElement?.dataset?.toolbarPart;
  const groupNames = kind === 'local' ? { tools: 'Title bar', address: 'Path bar' }
    : { leading: 'Left of the name', tools: 'Right of the name', address: 'Path bar' };
  list.replaceChildren();
  for (const [group, name] of Object.entries(groupNames)) {
    const ids = layout.order.filter(id => toolbarItem(kind, id).group === group);
    const heading = document.createElement('h3');
    heading.textContent = t(name);
    list.append(heading);
    ids.forEach((id, index) => {
      const row = document.createElement('div');
      row.className = 'toolbar-item-row';
      row.dataset.toolbarRow = id;
      const label = document.createElement('label');
      label.className = 'settings-check';
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.checked = !layout.hidden.includes(id);
      check.dataset.toolbarPart = 'check';
      check.addEventListener('change', () => saveToolbarLayout(kind, setToolbarItemHidden(toolbarLayout(kind), id, !check.checked)));
      const text = document.createElement('span');
      text.textContent = t(toolbarItem(kind, id).label);
      label.append(check, text);
      const move = direction => saveToolbarLayout(kind, { ...toolbarLayout(kind), order: moveToolbarItem(kind, toolbarLayout(kind).order, id, direction) });
      const up = iconButton('up', 'Move Up', () => move(-1));
      up.dataset.toolbarPart = 'up';
      up.disabled = index === 0;
      const down = iconButton('down', 'Move Down', () => move(1));
      down.dataset.toolbarPart = 'down';
      down.disabled = index === ids.length - 1;
      row.append(label, up, down);
      list.append(row);
    });
  }
  // Moving a row re-renders the list: keep the keyboard on the same control of the same row.
  if (focusRow) {
    const row = list.querySelector(`[data-toolbar-row="${CSS.escape(focusRow)}"]`);
    const target = row?.querySelector(`[data-toolbar-part="${focusPart}"]:not(:disabled)`) || row?.querySelector('[data-toolbar-part]:not(:disabled)');
    target?.focus();
  }
}
byId('reset-toolbar').addEventListener('click', () => saveToolbarLayout(toolbarDialogKind, undefined));
byId('done-toolbar').addEventListener('click', () => toolbarDialog.close());
byId('close-toolbar-dialog').addEventListener('click', () => toolbarDialog.close());

function setupFiles(session) {
  const layout = session.fileLayout ??= makeFileLayout(session.pane, session.localDirectory);
  const first = !layout.local;
  const listing = layout.container;
  session.listing = listing;
  layout.connections.add(session);
  // Every local pane is a side with side.side === 'local'. Remote panes are the others.
  const isLocal = side => side?.side === 'local';
  const activeLocal = () => layout.activeLocal ?? layout.locals[0];
  const activeRemote = () => {
    const current = sessions.get(active);
    return layout.connections.has(current) ? current : layout.connections.values().next().value;
  };
  function localError(error) {
    const current = activeRemote();
    if (current) status(current, error.message, true);
  }
  function updateFileColumns(side) {
    for (const column of ['size', 'modifiedAt', 'type']) {
      side.element.dataset['show' + column[0].toUpperCase() + column.slice(1)] = String(fileColumnVisibility[column] !== false);
    }
  }
  function chooseFileColumns(side) {
    chooseMenu(['size', 'modifiedAt', 'type'].map(column => [
      t(column === 'modifiedAt' ? 'Modified' : column[0].toUpperCase() + column.slice(1)),
      () => {
        fileColumnVisibility[column] = fileColumnVisibility[column] === false;
        try { localStorage.setItem('sftp-columns', JSON.stringify(fileColumnVisibility)); } catch {}
        for (const panel of document.querySelectorAll('.file-panel')) if (panel._fileSide) updateFileColumns(panel._fileSide);
      }, true, fileColumnVisibility[column] !== false,
    ])).catch(error => status(session, error.message, true));
  }

  function panel(title, side) {
    const element = document.createElement('section');
    element.className = 'file-panel file-browser';
    element.style.setProperty('--file-tree-ratio', String(fileTreeRatio));
    const heading = document.createElement('h3');
    heading.textContent = title;
    const address = document.createElement('form');
    address.className = 'file-address';
    const location = document.createElement('input');
    location.setAttribute('aria-label', title + ' path');
    location.title = 'Type a path and press Return';
    location.hidden = true;
    const breadcrumbs = document.createElement('nav');
    breadcrumbs.className = 'file-breadcrumbs';
    breadcrumbs.setAttribute('aria-label', title + ' folders');
    const pathBar = document.createElement('div');
    pathBar.className = 'file-path';
    const pathSpace = button(t(''), () => {
      location.value = currentDirectory(entry) || '';
      pathBar.hidden = true;
      location.hidden = false;
      location.focus();
      location.select();
    });
    pathSpace.className = 'file-path-space';
    pathSpace.setAttribute('aria-label', t('Edit folder path'));
    pathBar.append(breadcrumbs, pathSpace);
    const favoriteToggle = iconButton('star', 'Add path to favorites', () => toggleFavorite(entry));
    favoriteToggle.setAttribute('aria-pressed', 'false');
    favoriteToggle.disabled = true;
    const favorites = iconButton('bookmark', 'Favorite folders', () => showFavorites(entry));
    favorites.addEventListener('contextmenu', event => { event.preventDefault(); manageFavorites(entry); });
    favorites.disabled = true;
    const history = iconButton('history', 'Recent folders', () => showHistory(entry));
    history.disabled = true;
    // Back and forward move through the folders this pane visited. The mouse side buttons do the same.
    const back = iconButton('arrowLeft', 'Back', () => movePathHistory(entry, -1));
    const forward = iconButton('arrowRight', 'Forward', () => movePathHistory(entry, 1));
    back.disabled = true;
    forward.disabled = true;
    address.append(location, pathBar, back, forward, favoriteToggle, favorites, history);
    // The name filter for the folder on screen (⌘F). It hides rows only; the folder is not listed again.
    const filterBar = document.createElement('form');
    filterBar.className = 'file-filter';
    filterBar.hidden = true;
    const filterField = document.createElement('input');
    filterField.type = 'search';
    filterField.placeholder = t('Filter by name');
    filterField.title = t('Words, or a pattern such as *.log');
    filterField.setAttribute('aria-label', t('Filter by name'));
    filterField.spellcheck = false;
    const filterCount = document.createElement('span');
    filterCount.className = 'file-filter-count';
    filterCount.setAttribute('role', 'status');
    const filterClose = iconButton('close', 'Close filter', () => closeFilter(entry));
    filterBar.append(icon('search'), filterField, filterCount, filterClose);
    const filterButton = iconButton('search', 'Filter by name', () => toggleFilter(entry));
    filterButton.setAttribute('aria-pressed', 'false');
    const sortBar = document.createElement('div');
    sortBar.className = 'file-sort';
    const sortName = button(t('Name'), () => setSort(entry, 'name'));
    sortName.dataset.column = 'name';
    const sortSize = button(t('Size'), () => setSort(entry, 'size'));
    sortSize.dataset.column = 'size';
    const sortModified = button(t('Modified'), () => setSort(entry, 'modifiedAt'));
    sortModified.dataset.column = 'modifiedAt';
    const sortType = button(t('Type'), () => setSort(entry, 'type'));
    sortType.dataset.column = 'type';
    sortBar.addEventListener('contextmenu', event => { event.preventDefault(); chooseFileColumns(entry); });
    // The grips sit inside the header buttons, so each one is the left edge of its column.
    sortSize.append(columnResizeGrip('size'));
    sortModified.append(columnResizeGrip('modifiedAt'));
    sortType.append(columnResizeGrip('type'));
    sortBar.append(sortName, sortSize, sortModified, sortType);
    const tools = document.createElement('div');
    tools.className = 'file-tools';
    tools.append(filterButton);
    const body = document.createElement('div');
    body.className = 'file-browser-body';
    const tree = document.createElement('div');
    tree.className = 'file-tree';
    tree.setAttribute('aria-label', title + ' folder tree');
    tree.hidden = true;
    // Drag the divider, or use the arrow keys, to set the folder tree's width. The width is shared by every file pane.
    const treeDivider = document.createElement('button');
    treeDivider.type = 'button';
    treeDivider.className = 'file-tree-divider';
    treeDivider.setAttribute('role', 'separator');
    treeDivider.setAttribute('aria-orientation', 'vertical');
    treeDivider.setAttribute('aria-label', t('Resize folder tree'));
    treeDivider.setAttribute('aria-valuemin', String(Math.round(fileTreeRatioRange[0] * 100)));
    treeDivider.setAttribute('aria-valuemax', String(Math.round(fileTreeRatioRange[1] * 100)));
    treeDivider.setAttribute('aria-valuenow', String(Math.round(fileTreeRatio * 100)));
    treeDivider.addEventListener('pointerdown', event => { if (event.button === 0) treeDivider.setPointerCapture(event.pointerId); });
    treeDivider.addEventListener('pointermove', event => {
      if (!treeDivider.hasPointerCapture(event.pointerId)) return;
      const rect = body.getBoundingClientRect();
      if (rect.width) applyFileTreeRatio(entry, (event.clientX - rect.left) / rect.width);
    });
    const endTreeDrag = event => {
      if (treeDivider.hasPointerCapture(event.pointerId)) treeDivider.releasePointerCapture(event.pointerId);
      rememberFileTreeRatio(entry);
    };
    treeDivider.addEventListener('pointerup', endTreeDrag);
    treeDivider.addEventListener('pointercancel', endTreeDrag);
    treeDivider.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      applyFileTreeRatio(entry, entry.treeRatio + (event.key === 'ArrowRight' ? 0.025 : -0.025));
      rememberFileTreeRatio(entry);
    });
    const items = document.createElement('div');
    items.className = 'file-items';
    items.setAttribute('aria-label', title + ' files');
    // The filter, the column headers and the rows form one column to the right of the folder tree. The headers
    // move over with the rows when the tree opens.
    const column = document.createElement('div');
    column.className = 'file-main';
    column.append(filterBar, sortBar, items);
    const header = document.createElement('div');
    header.className = 'file-heading';
    header.append(heading, tools);
    body.append(tree, treeDivider, column);
    element.append(header, address, body);
    // Local panes are placed by the caller, inside .local-file-panes (one, or two when split).
    if (side !== 'local') (session.tabRecord.fileLayout ? session.pane : layout.remotesRoot).append(element);
    const entry = {
      side, element, address, location, pathBar, pathSpace, breadcrumbs, back, forward, favoriteToggle, favorites, history, tools, items, body, tree,
      treeDivider, treeRatio: fileTreeRatio,
      folders: new Map(), expanded: new Set(['/']), entries: [], selected: new Set(), ...savedFileSort(side === 'local' ? 'local' : 'remote'),
      sortName, sortSize, sortModified, sortType, pathHistory: [], pathHistoryIndex: -1, pendingPathIndex: undefined, localRequest: 0,
      filterBar, filterField, filterCount, filterButton, filterText: '',
      toolbarControls: new Map([['filter', filterButton], ['back', back], ['forward', forward], ['favorite', favoriteToggle], ['favorites', favorites], ['recent', history]]),
    };
    filterBar.addEventListener('submit', event => event.preventDefault());
    filterField.addEventListener('input', () => applyFilter(entry));
    filterField.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (filterField.value) { filterField.value = ''; applyFilter(entry); }
        else closeFilter(entry);
      } else if (event.key === 'ArrowDown' || event.key === 'Enter') {
        const first = items.querySelector('.file-row:not(.file-parent) .file-name');
        if (first) { event.preventDefault(); first.focus(); }
      }
    });
    element._fileSide = entry;
    items.addEventListener('click', event => {
      if (event.target.closest('.file-name') || !entry.selected.size) return;
      entry.selected.clear();
      entry.selectionAnchor = undefined;
      for (const item of items.querySelectorAll('.file-name[aria-pressed]')) {
        item.setAttribute('aria-pressed', 'false');
        item.parentElement.classList.remove('selected');
      }
      updateControls();
    });
    element.addEventListener('mousedown', event => {
      if ((event.button !== 3 && event.button !== 4) || !mouseHistoryButtonsOn()) return;
      event.preventDefault();
      event.stopPropagation();
      movePathHistory(entry, event.button === 3 ? -1 : 1);
    }, true);
    updateFileColumns(entry);
    return entry;
  }
  if (first) {
    const side = panel('Local', 'local');
    side.directory = layout.localDirectory;
    layout.locals.push(side);
    layout.localRoot.append(side.element);
  }
  const local = layout.locals[0];
  const remote = panel('Remote', 'remote');
  // The remote panel belongs to this session alone, so closing or reconnecting the session can release its observer.
  session.remoteSide = remote;
  const remoteHeading = remote.element.querySelector('h3');
  remoteHeading.classList.add('terminal-session-name');
  remoteHeading.textContent = session.input.label || session.input.host;
  remoteHeading.title = session.input.hostname || session.input.host;
  remote.element.querySelector('.file-heading').classList.add('session-tools', 'sftp-session-tools');
  for (const event of ['pointerdown', 'focusin']) session.pane.addEventListener(event, () => {
    if (active !== session.id && sessions.get(session.id) === session && !session.tabRecord.root.hidden) activate(session.id, false);
  });
  remote.breadcrumbs.textContent = t('Waiting for connection');
  remote.element.insertBefore(session.area, remote.body);
  remote.items.hidden = true;
  session.toolbar = remote.tools;
  const activity = authActivityButton(session);
  activity.dataset.connectionAction = 'true';
  const leading = document.createElement('div');
  leading.className = 'session-tools-leading';
  const dragPane = iconButton('grip', 'Drag remote pane to rearrange', () => {});
  dragPane.draggable = true;
  dragPane.addEventListener('dragstart', event => dragStart(event, session));
  dragPane.addEventListener('dragend', clearLayoutDrag);
  const transfers = iconButton('transfer', 'Transfers', toggleTransferDrawer);
  transfers.classList.add('transfer-toolbar-button');
  const compare = iconButton('compare', 'Compare folders', () => showFolderCompare(session, layout, remote));
  leading.append(dragPane, activity, transfers, compare);
  remote.element.querySelector('.file-heading').prepend(leading);
  remote.leading = leading;
  remote.toolbarControls.set('transfers', transfers).set('compare', compare);
  let busy = false;
  let localRequest = 0;
  const favoritesCache = new Map();
  let hiddenFiles = true;
  try { hiddenFiles = localStorage.getItem('sftp-show-hidden') !== 'false'; } catch {}

  function folderRoot(side, directory) {
    return isWindows && isLocal(side) ? directory.match(/^(?:[A-Za-z]:\/|\/\/[^/]+\/[^/]+\/?)/)?.[0] || '/' : '/';
  }
  function itemPath(side, name) {
    const directory = isLocal(side) ? side.directory : session.remoteDirectory;
    return directory.replace(/\/$/, '') + '/' + name;
  }

  function currentDirectory(side) {
    return isLocal(side) ? side.directory : session.remoteDirectory;
  }
  const { host, hostname, port, username, configPath } = session.input;
  const historyKey = side => 'sftp-folders:' + (isLocal(side) ? 'local' :
    JSON.stringify([configPath || '', host, hostname || '', port ?? null, username || '']));
  function recentFolders(side) {
    try {
      const paths = JSON.parse(localStorage.getItem(historyKey(side)));
      return Array.isArray(paths) ? paths.filter(path => typeof path === 'string' && (path.startsWith('/') || (isWindows && isLocal(side) && /^[A-Za-z]:\//.test(path)))).slice(0, 20)
        .sort((a, b) => fileNameOrder.compare(a.split('/').filter(Boolean).at(-1) || '/', b.split('/').filter(Boolean).at(-1) || '/')
          || fileNameOrder.compare(a, b)) : [];
    } catch { return []; }
  }
  function favoriteFolders(side) { return favoritesCache.get(side) || []; }
  async function refreshFavorites(side) {
    let legacy = [];
    const key = historyKey(side).replace('sftp-folders:', 'sftp-favorites:');
    try { legacy = JSON.parse(localStorage.getItem(key)) || []; } catch {}
    const scope = isLocal(side) ? 'local' : session.input;
    const values = await api['sftp-favorites'](scope, legacy);
    favoritesCache.set(side, values);
    refreshFavoriteMarks(side);
    if (legacy.length) { try { localStorage.removeItem(key); } catch {} }
    syncFavoriteControl(side);
  }
  function syncFavoriteControl(side) {
    const current = currentDirectory(side);
    side.favoriteToggle.disabled = !current;
    side.favorites.disabled = !current;
    const saved = Boolean(current && favoriteFolders(side).some(item => item.path === current));
    side.favoriteToggle.setAttribute('aria-pressed', String(saved));
    const hint = saved ? 'Remove path from favorites' : 'Add path to favorites';
    side.favoriteToggle.title = t(hint);
    side.favoriteToggle.setAttribute('aria-label', t(hint));
  }
  // A favorite folder is marked wherever its exact path shows up: in the file list and in the folder tree.
  function markFavorite(side, element) {
    const item = favoriteFolders(side).find(value => value.path === element.dataset.path);
    element.classList.toggle('favorite-folder', Boolean(item));
    if (item) element.style.setProperty('--favorite-color', favoriteColorValue(item.color));
    else element.style.removeProperty('--favorite-color');
  }
  function refreshFavoriteMarks(side) {
    for (const element of [...side.items.querySelectorAll('[data-path]'), ...side.tree.querySelectorAll('[data-path]')]) markFavorite(side, element);
  }
  async function mutateFavorite(side, change) {
    const result = await api['mutate-sftp-favorite'](isLocal(side) ? 'local' : session.input, change);
    favoritesCache.set(side, result); syncFavoriteControl(side); refreshFavoriteMarks(side); return result;
  }
  function toggleFavorite(side) {
    const current = currentDirectory(side);
    if (!current) return;
    const saved = favoriteFolders(side);
    const exists = saved.find(item => item.path === current);
    mutateFavorite(side, exists ? { action: 'remove', id: exists.id } : { action: 'add', path: current, displayName: current.split('/').filter(Boolean).at(-1) || '/' })
      .catch(() => status(session, t('Could not save folder favorite.'), true));
  }
  function favoriteSource(side) {
    return isLocal(side) ? { mode: 'local' } : { mode: 'sftp', input: session.input };
  }
  function favoriteTargetOptions() {
    return [
      { value: 'local', label: t('Local shell') },
      ...orderedBookmarks().map(entry => ({ value: 'bookmark:' + entry.id, label: bookmarkOptionLabel(entry) })),
    ];
  }
  function favoriteTargetFromValue(value) {
    if (value === 'local') return { mode: 'local' };
    if (value.startsWith('bookmark:')) return { mode: 'bookmark', bookmarkId: value.slice('bookmark:'.length) };
    return { mode: 'same' };
  }
  function favoriteConnectionKey(input) {
    const value = input || {};
    const host = String(value.host || '').trim();
    const hostname = value.usesAlias === true ? String(value.hostname || '').trim() : '';
    return JSON.stringify([host, hostname, value.port ?? null, String(value.username || '').trim(), String(value.configPath || '').trim()]);
  }
  function defaultFavoriteTarget(side) {
    const targets = favoriteTargetOptions();
    const bookmarks = targets.filter(option => option.value.startsWith('bookmark:'));
    if (isLocal(side)) return bookmarks[0]?.value || targets.find(option => option.value === 'local')?.value || targets[0]?.value;
    const sourceKey = favoriteConnectionKey(session.input);
    const otherBookmark = bookmarks.find(option => {
      const id = option.value.slice('bookmark:'.length);
      const entry = profiles.find(profile => profile.id === id) || orderedBookmarks().find(profile => profile.id === id);
      return Boolean(entry) && favoriteConnectionKey(entry) !== sourceKey;
    });
    if (otherBookmark) return otherBookmark.value;
    return targets.find(option => option.value === 'local')?.value || bookmarks[0]?.value || targets[0]?.value;
  }
  async function applyFavoriteCopyResult(side, result) {
    if (Array.isArray(result?.favorites)) {
      favoritesCache.set(side, result.favorites);
      syncFavoriteControl(side);
      refreshFavoriteMarks(side);
    } else {
      await refreshFavorites(side);
    }
  }
  function favoriteCopySummary(result) {
    const text = t('Copied {copied} favorites ({skipped} skipped).')
      .replace('{copied}', String(result?.copied ?? 0)).replace('{skipped}', String(result?.skipped ?? 0));
    return result?.limitReached ? text + ' ' + t('The target favorite limit was reached.') : text;
  }
  async function duplicateFavoriteDialog(side, item) {
    return openCopyTargetDialog({
      title: t('Duplicate Favorite'),
      hint: t('Choose a name and a different path in this bookmark.'),
      showName: true, nameValue: `${item.displayName} copy`, nameRequired: false,
      showPath: true, pathValue: item.path, confirmLabel: t('Duplicate'),
      onConfirm: async values => {
        const result = await api['copy-sftp-favorite']({
          action: 'duplicate', source: favoriteSource(side), id: item.id,
          displayName: values.name.trim() || undefined, path: values.path.trim(),
        });
        await applyFavoriteCopyResult(side, result);
        status(session, t('Favorite duplicated.'));
        return result;
      },
    });
  }
  async function copyFavoriteDialog(side, item, move) {
    return openCopyTargetDialog({
      title: move ? t('Move Favorite to Bookmark') : t('Copy Favorite to Bookmark'),
      hint: move ? t('Choose the bookmark or local shell to move the favorite to.')
        : t('Choose the bookmark or local shell to copy the favorite to.'),
      targets: favoriteTargetOptions(), targetValue: defaultFavoriteTarget(side),
      showName: true, nameValue: item.displayName, nameRequired: false,
      showPath: false, confirmLabel: move ? t('Move') : t('Copy'),
      onConfirm: async values => {
        const result = await api['copy-sftp-favorite']({
          action: move ? 'move' : 'copy', source: favoriteSource(side), target: favoriteTargetFromValue(values.target),
          id: item.id, displayName: values.name.trim() || undefined,
        });
        await applyFavoriteCopyResult(side, result);
        status(session, move ? t('Favorite moved.') : t('Favorite copied.'));
        return result;
      },
    });
  }
  async function copyAllFavoritesDialog(side) {
    return openCopyTargetDialog({
      title: t('Copy All Favorites to Bookmark'),
      hint: t('Choose where to copy every favorite. Paths already saved in the target are skipped.'),
      targets: favoriteTargetOptions(), targetValue: defaultFavoriteTarget(side),
      showName: false, showPath: false, confirmLabel: t('Copy All'),
      onConfirm: async values => {
        const result = await api['copy-sftp-favorite']({
          action: 'copy-all', source: favoriteSource(side), target: favoriteTargetFromValue(values.target),
        });
        await applyFavoriteCopyResult(side, result);
        status(session, favoriteCopySummary(result));
        return result;
      },
    });
  }
  async function favoriteRowAction(side, item, index, action, render) {
    if (action === 'rename') {
      const value = await askName(item.displayName, 'Rename Favorite');
      if (value === undefined) return;
      await mutateFavorite(side, { action: 'rename', id: item.id, displayName: value }); render?.(); return;
    } else if (action === 'edit') {
      const value = await askName(item.path, 'Edit Favorite Path');
      if (value === undefined) return;
      await mutateFavorite(side, { action: 'edit-path', id: item.id, path: value }); render?.(); return;
    } else if (action === 'color') {
      const value = await pickFavoriteColor(item.color);
      if (value === undefined) return;
      await mutateFavorite(side, { action: 'color', id: item.id, color: value }); render?.(); return;
    } else if (action === 'duplicate') {
      const result = await duplicateFavoriteDialog(side, item);
      if (result) render?.(); return;
    } else if (action === 'copy') {
      const result = await copyFavoriteDialog(side, item, false);
      if (result) render?.(); return;
    } else if (action === 'move') {
      const result = await copyFavoriteDialog(side, item, true);
      if (result) render?.(); return;
    } else if (action === 'remove') {
      await mutateFavorite(side, { action, id: item.id }); render?.(); return;
    } else if (action === 'up' || action === 'down') {
      const values = [...favoriteFolders(side)];
      const target = index + (action === 'up' ? -1 : 1);
      [values[index], values[target]] = [values[target], values[index]];
      await mutateFavorite(side, { action: 'reorder', ids: values.map(value => value.id) }); render?.(); return;
    }
  }
  function showFavorites(side) {
    removeFavoritePopover(side.element.querySelector('.favorite-popover'));
    const popover = document.createElement('div'); popover.className = 'favorite-popover';
    const heading = document.createElement('strong'); heading.textContent = t('Favorite folders'); popover.append(heading);
    let dragging = -1;
    let popoverStatus = '';
    const render = () => {
      popover.querySelectorAll('.favorite-popover-row, .favorite-empty, .favorite-copy-all, .favorite-popover-status').forEach(row => row.remove());
      favoriteFolders(side).forEach((item, index) => {
        // The name on the left, the full path on the right. The path wraps instead of being cut off.
        const row = document.createElement('button'); row.type = 'button'; row.className = 'favorite-popover-row'; row.draggable = true; row.title = item.path;
        const name = document.createElement('span'); name.textContent = item.displayName;
        const location = document.createElement('small'); location.className = 'favorite-path'; location.textContent = item.path;
        const glyph = icon('folder'); glyph.style.color = favoriteColorValue(item.color);
        row.append(glyph, name, location);
        row.addEventListener('click', () => { navigate(side, item.path); removeFavoritePopover(popover); });
        row.addEventListener('contextmenu', async event => {
          event.preventDefault(); event.stopPropagation();
          try {
            const action = await pickMenu([
              [t('Rename'), 'rename'], [t('Edit Path'), 'edit'], [t('Change Color…'), 'color'], null,
              [t('Duplicate Favorite…'), 'duplicate'], [t('Copy to Bookmark…'), 'copy'], [t('Move to Bookmark…'), 'move'], null,
              [t('Move Up'), 'up', index > 0], [t('Move Down'), 'down', index < favoriteFolders(side).length - 1],
              null, [t('Remove from Favorites'), 'remove'],
            ]);
            if (!action) return;
            await favoriteRowAction(side, item, index, action, () => { popoverStatus = ''; render(); });
          } catch (error) { status(session, error.message, true); }
        });
        row.addEventListener('dragstart', event => { dragging = index; event.dataTransfer.effectAllowed = 'move'; });
        row.addEventListener('dragover', event => { event.preventDefault(); });
        row.addEventListener('drop', async event => {
          event.preventDefault(); if (dragging < 0 || dragging === index) return;
          const values = [...favoriteFolders(side)]; const [moved] = values.splice(dragging, 1); values.splice(index, 0, moved); dragging = -1;
          try { await mutateFavorite(side, { action: 'reorder', ids: values.map(value => value.id) }); render(); }
          catch (error) { status(session, error.message, true); }
        });
        popover.append(row);
      });
      if (!favoriteFolders(side).length) { const empty = document.createElement('small'); empty.className = 'favorite-empty'; empty.textContent = t('No favorite folders'); popover.append(empty); }
      if (favoriteFolders(side).length) {
        const copyAll = button(t('Copy All Favorites to Bookmark…'), () => {
          copyAllFavoritesDialog(side).then(result => {
            if (!result) return;
            popoverStatus = favoriteCopySummary(result);
            render();
          }).catch(error => status(session, error.message, true));
        });
        copyAll.className = 'favorite-copy-all';
        popover.append(copyAll);
      }
      if (popoverStatus) {
        const note = document.createElement('small'); note.className = 'favorite-popover-status'; note.textContent = popoverStatus;
        popover.append(note);
      }
    };
    render(); side.element.append(popover);
    // The Favorites button can be hidden in the More menu; the popover then opens under the More button.
    const anchor = (side.favorites.offsetParent ? side.favorites : side.moreButton ?? side.favorites).getBoundingClientRect();
    popover.style.position = 'fixed'; popover.style.top = `${Math.min(anchor.bottom + 4, window.innerHeight - 300)}px`;
    popover.style.left = `${Math.max(8, Math.min(anchor.left, window.innerWidth - popover.offsetWidth - 8))}px`; popover.style.right = 'auto';
    const dismiss = event => {
      if (byId('copy-target-dialog')?.open) return;
      if (!popover.contains(event.target) && !side.favorites.contains(event.target)) removeFavoritePopover(popover);
    };
    popover.removeDismiss = () => document.removeEventListener('pointerdown', dismiss, true);
    setTimeout(() => { if (popover.isConnected) document.addEventListener('pointerdown', dismiss, true); }, 0);
  }
  async function manageFavorites(side) {
    try { await refreshFavorites(side); } catch (error) { status(session, error.message, true); return; }
    const items = favoriteFolders(side);
    if (!items.length) return showFavorites(side);
    const chosen = await pickMenu([
      ...items.map((item, index) => [`${item.displayName} — ${item.path}`, { item, index }]),
      null,
      [t('Copy All Favorites to Bookmark…'), { copyAll: true }],
    ]);
    if (!chosen) return;
    try {
      if (chosen.copyAll) { await copyAllFavoritesDialog(side); return; }
      const { item, index } = chosen;
      const action = await pickMenu([
        [t('Rename'), 'rename'], [t('Edit Path'), 'edit'], [t('Change Color…'), 'color'], null,
        [t('Duplicate Favorite…'), 'duplicate'], [t('Copy to Bookmark…'), 'copy'], [t('Move to Bookmark…'), 'move'], null,
        [t('Move Up'), 'up', index > 0], [t('Move Down'), 'down', index < items.length - 1],
        null, [t('Remove from Favorites'), 'remove'],
      ]);
      if (!action) return;
      await favoriteRowAction(side, item, index, action);
    } catch (error) { status(session, error.message, true); }
  }
  function showHistory(side) {
    chooseMenu(recentFolders(side).map(path => [
      path, () => navigate(side, path), true, path === currentDirectory(side),
    ])).catch(error => status(session, error.message, true));
  }
  function movePathHistory(side, direction) {
    const index = side.pathHistoryIndex + direction;
    if (index < 0 || index >= side.pathHistory.length) return;
    const target = side.pathHistory[index];
    side.pendingPathIndex = index;
    const task = isLocal(side) ? loadLocal(side, target) : run(() => loadRemote(target));
    Promise.resolve(task).catch(error => status(session, error.message, true)).finally(() => {
      if (side.pendingPathIndex === index) side.pendingPathIndex = undefined;
    });
  }
  function setFileButtonIcon(control, name) {
    const label = document.createElement('span');
    label.textContent = control.textContent;
    control.classList.add('file-label-button');
    control.replaceChildren(icon(name), label);
  }
  // The path bar: every folder of the current path, as crumbs. When the path is too wide for the bar, the folders
  // in the middle go behind an ellipsis, and the folders nearest the current one stay in view.
  function fitCrumbs(side) {
    const directory = side.crumbDirectory;
    const root = folderRoot(side, directory);
    const crumbs = [[root, root]];
    let path = root.replace(/\/$/, '');
    for (const part of directory.slice(root.length).split('/').filter(Boolean)) { path += '/' + part; crumbs.push([part, path]); }
    const nav = side.breadcrumbs;
    side.crumbWidth = side.pathBar.clientWidth;
    for (let trailing = crumbs.length; trailing >= 1; trailing--) {
      drawCrumbs(side, directory, breadcrumbSplit(crumbs, trailing));
      // A hidden bar cannot measure, so it shows the whole path and scrolls it.
      if (!nav.clientWidth || nav.scrollWidth <= nav.clientWidth) break;
    }
    nav.scrollLeft = nav.scrollWidth;
  }
  function drawCrumbs(side, directory, { hidden, shown }) {
    const nav = side.breadcrumbs;
    nav.replaceChildren();
    for (const item of shown) {
      let crumb;
      if (!item) {
        crumb = button('…', () => chooseMenu(hidden.map(([label, target]) => [label, () => navigate(side, target)]))
          .catch(error => status(session, error.message, true)));
        crumb.title = t('Show hidden folders');
        crumb.setAttribute('aria-label', t('Show hidden folders'));
      } else {
        const [part, target] = item;
        crumb = button(part, () => navigate(side, target));
        if (part === '/') crumb.classList.add('root-crumb');
        else setFileButtonIcon(crumb, 'folder');
        crumb.title = target;
        if (target === directory) crumb.setAttribute('aria-current', 'location');
      }
      if (nav.childElementCount) {
        const separator = document.createElement('span');
        separator.className = 'file-breadcrumb-separator';
        separator.setAttribute('aria-hidden', 'true');
        separator.textContent = '›';
        nav.append(separator);
      }
      nav.append(crumb);
    }
  }
  function showPath(side, directory) {
    if (!favoritesCache.has(side)) refreshFavorites(side).catch(() => {});
    if (side.pendingPathIndex !== undefined && side.pathHistory[side.pendingPathIndex] === directory) {
      side.pathHistoryIndex = side.pendingPathIndex;
      side.pendingPathIndex = undefined;
    } else if (side.pathHistory[side.pathHistoryIndex] !== directory) {
      side.pathHistory.splice(side.pathHistoryIndex + 1);
      side.pathHistory.push(directory);
      side.pathHistoryIndex = side.pathHistory.length - 1;
      side.pendingPathIndex = undefined;
    }
    side.location.value = directory;
    side.location.hidden = true;
    syncFavoriteControl(side);
    side.pathBar.hidden = false;
    side.crumbDirectory = directory;
    fitCrumbs(side);
    // The path bar's width changes with the pane and the folder tree. The crumbs refit when it does.
    side.crumbObserver ??= new ResizeObserver(() => {
      if (side.crumbDirectory && side.pathBar.clientWidth !== side.crumbWidth) fitCrumbs(side);
    });
    side.crumbObserver.observe(side.pathBar);
    try {
      localStorage.setItem(historyKey(side), JSON.stringify([
        directory, ...recentFolders(side).filter(path => path !== directory),
      ].slice(0, 20)));
    } catch {}
    side.history.disabled = !recentFolders(side).length;
    side.back.disabled = side.pathHistoryIndex <= 0;
    side.forward.disabled = side.pathHistoryIndex >= side.pathHistory.length - 1;
  }
  async function loadLocal(side, target) {
    const request = ++side.localRequest;
    const result = await api['local-list'](target);
    if (request !== side.localRequest) return;
    side.directory = result.directory;
    showPath(side, result.directory);
    render(side, hiddenFiles ? result.entries : result.entries.filter(entry => !entry.name.startsWith('.')));
  }

  // restoredRemote is the folder a workspace or connection opened with, kept as saved while the user has not moved away from it.
  // The server may report that folder under another name (a trailing slash, a symlink), and such a report is not a change.
  async function loadRemote(target, { restored = false } = {}) {
    const same = target === session.remoteDirectory;
    const result = await api.sftp(session.id, 'list', target);
    if (restored) session.restoredRemote = session.restoredRemote ?? (target.startsWith('/') ? target : undefined);
    else if (!same) session.restoredRemote = undefined;
    session.remoteDirectory = result.directory;
    showPath(remote, result.directory);
    render(remote, result.entries);
    remote.items.hidden = false;
  }

  function syncTree(side) {
    if (side.tree.hidden || !currentDirectory(side)) return;
    const directory = currentDirectory(side);
    // Scroll to the current folder only when the pane has moved to it. A re-render of the same folder keeps the scroll.
    if (side.treeCurrent !== directory) {
      side.treeCurrent = directory;
      if (!side.treeReveal) side.treeReveal = 'scroll';
    }
    const branches = new Map();
    let parent = folderRoot(side, directory);
    for (const part of directory.slice(parent.length).split('/').filter(Boolean)) {
      const child = parent.replace(/\/$/, '') + '/' + part;
      branches.set(parent, { name: part, path: child });
      side.expanded.add(parent);
      parent = child;
    }
    side.folders.set(directory, {
      children: (side.allEntries ?? side.entries).filter(entry => entry.directory && !entry.link).map(entry => ({
        name: entry.name, path: itemPath(side, entry.name),
      })),
    });
    renderTree(side, branches);
  }
  function renderTree(side, branches) {
    if (side.tree.hidden) return;
    const scroll = side.tree.scrollTop;
    const list = document.createElement('ul');
    function branch(folder, ancestors) {
      const item = document.createElement('li');
      const { path, name } = folder;
      const expanded = side.expanded.has(path);
      const row = document.createElement('div');
      row.className = 'file-tree-row';
      // The translated sentence holds {name}, so each language sets the word order.
      const label = (expanded ? t('Collapse {name}') : t('Expand {name}')).replace('{name}', () => name);
      const cached = side.folders.get(path);
      const lineage = branches.get(path);
      const folders = [...(cached?.children ?? [])];
      if (lineage && !folders.some(folder => folder.path === lineage.path)) folders.push(lineage);
      folders.sort((a, b) => fileNameOrder.compare(a.name, b.name));
      // The expand button shows only when a subfolder is known to exist. Until the listing arrives, or when it has none,
      // a spacer keeps the names aligned with the rows that do have a button.
      const hasChildren = folders.some(child => !ancestors.has(child.path));
      let control;
      if (hasChildren) {
        control = iconButton('chevron', label, () => {
          if (!side.expanded.delete(path)) side.expanded.add(path);
          renderTree(side, branches);
        });
        control.setAttribute('aria-expanded', String(expanded));
      } else {
        control = document.createElement('span');
        control.className = 'file-tree-spacer';
        control.setAttribute('aria-hidden', 'true');
      }
      const open = button(name, () => navigate(side, path));
      setFileButtonIcon(open, 'folder');
      open.title = path;
      if (path === currentDirectory(side)) open.setAttribute('aria-current', 'location');
      row.append(control, open);
      row.dataset.path = path;
      markFavorite(side, row);
      row.addEventListener('contextmenu', event => {
        event.preventDefault();
        chooseMenu([
          [t('Open Folder'), () => navigate(side, path)],
          [t('Refresh Folder'), () => refreshFolder(side, path)],
        ]).catch(error => status(session, error.message, true));
      });
      item.append(row);
      // Every folder is listed once, expanded or not, so its expand button can appear as soon as a subfolder is found.
      if (!cached) {
        const request = {};
        side.folders.set(path, request);
        const loading = isLocal(side) ? api['local-list'](path) : api.sftp(session.id, 'list', path);
        loading.then(result => {
          if (side.folders.get(path) !== request) return;
          request.children = result.entries.filter(entry => entry.directory && !entry.link &&
            (!isLocal(side) || hiddenFiles || !entry.name.startsWith('.'))).map(entry => ({
              name: entry.name, path: (path === '/' ? '' : path) + '/' + entry.name,
            }));
          renderTree(side, side.treeBranches);
        }).catch(() => {
          if (side.folders.get(path) !== request) return;
          request.failed = true;
          renderTree(side, side.treeBranches);
        });
      }
      if (!expanded) return item;
      const children = document.createElement('ul');
      for (const child of folders) {
        if (!ancestors.has(child.path)) children.append(branch(child, new Set([...ancestors, path])));
      }
      if (cached?.failed) {
        const error = document.createElement('li');
        error.textContent = t('Folder unavailable');
        children.append(error);
      }
      item.append(children);
      return item;
    }
    side.treeBranches = branches;
    const root = folderRoot(side, currentDirectory(side));
    list.append(branch({ path: root, name: root }, new Set()));
    // The header holds the locate button and must survive each redraw of the rows.
    side.tree.replaceChildren(...(side.treeHeader ? [side.treeHeader] : []), list);
    side.tree.scrollTop = scroll;
    // The folders above the current one may still be loading. Their rows move the current row, so reveal it
    // only once they have all arrived.
    const loading = [...branches.keys()].some(path => {
      const request = side.folders.get(path);
      return request && !request.children && !request.failed;
    });
    if (side.treeReveal && !loading) {
      const mode = side.treeReveal;
      side.treeReveal = undefined;
      const current = side.tree.querySelector('.file-tree-row [aria-current="location"]');
      if (current) {
        current.scrollIntoView({ block: 'nearest' });
        if (mode === 'focus') current.focus({ preventScroll: true });
      }
    }
  }

  function selectedRows(side) {
    return side.entries.filter(entry => side.selected.has(entry.name) && !entry.link);
  }
  // Repaints the selected rows from side.selected, then the toolbar controls that depend on it.
  function paintSelection(side) {
    for (const item of side.items.querySelectorAll('.file-name[aria-pressed]')) {
      const selected = side.selected.has(item.dataset.name);
      item.setAttribute('aria-pressed', String(selected));
      item.parentElement.classList.toggle('selected', selected);
    }
    updateControls();
  }
  function updateControls() {
    const canTransfer = session.ready && !busy && !layout.transferring && layout.directory && session.remoteDirectory;
    session.canUpload = Boolean(canTransfer);
    receive.disabled = !canTransfer || !selectedRows(remote).length;
    remote.address.inert = remote.items.inert = !session.ready || busy;
    for (const control of remote.tools.children) {
      if (!control.dataset.connectionAction) control.inert = !session.ready || busy;
    }
    layout.refreshLocalControls?.();
  }

  async function run(task) {
    if (busy || !session.ready) return;
    busy = true;
    updateControls();
    try {
      await task();
      if (session.ready) status(session, 'Connected');
    } catch (error) { status(session, error.message, true); }
    finally { busy = false; updateControls(); }
  }

  async function transfer(receiving, entries, remoteSource, localSide = activeLocal()) {
    if (!entries.length || !session.remoteDirectory || !session.ready) return;
    const localTarget = localSide.directory;
    const remoteTarget = session.remoteDirectory;
    // One request, one decision group: "apply to the remaining" answers only the conflicts of this request.
    const decisionGroup = crypto.randomUUID();
    byId('transfer-message').hidden = true;
    let queued = 0;
    try {
      for (const [index, entry] of entries.entries()) {
        const localPath = localTarget.replace(/\/$/, '') + '/' + entry.name;
        const remotePath = remoteTarget.replace(/\/$/, '') + '/' + entry.name;
        const job = remoteSource
          ? { operation: 'remote-copy', sessionId: remoteSource.id, sourcePath: remoteSource.directory.replace(/\/$/, '') + '/' + entry.name, targetSessionId: session.id, targetDirectory: remoteTarget, label: entry.name }
          : receiving
            ? { operation: 'download', sessionId: session.id, remotePath, localPath, label: entry.name }
            : { operation: 'upload', sessionId: session.id, localPath, remotePath, label: entry.name };
        // The total and this job's place let the first conflict know how many jobs follow, before they are queued.
        await api['transfer-enqueue']({ ...job, decisionGroup, decisionTotal: entries.length, decisionIndex: index });
        queued += 1;
      }
    } catch (error) {
      // The first failure stops the batch. Jobs queued before it stay in the queue, and the message says how many they are.
      const count = t('{queued} of {total} items were queued before the error.').replace('{queued}', queued).replace('{total}', entries.length);
      showTransferError({ message: error.message + ' ' + count });
      showTransferDrawer();
      return;
    }
    status(session, queuedTransfersText(entries.length));
    showTransferDrawer();
  }

  // Drags the files to Finder. Local files are dragged where they are. Remote files are first downloaded to a staging
  // folder by the main process, which then starts the native drag with those copies. Releasing the mouse before the
  // drag starts cancels the download. The main process reports progress while it stages.
  function startFinderDrag(side, entries) {
    if (!isLocal(side) && (busy || !session.ready || !session.remoteDirectory)) return;
    const directory = currentDirectory(side).replace(/\/$/, '');
    document.addEventListener('pointerup', () => api.dragOutCancel(), { capture: true, once: true });
    if (isLocal(side)) {
      api.dragOut({ local: entries.map(entry => directory + '/' + entry.name) });
      return;
    }
    status(session, t('Preparing for Finder.'));
    api.dragOut({ sessionId: session.id, entries: entries.map(entry => ({ name: entry.name, remotePath: directory + '/' + entry.name })) });
  }
  // A button in the pane's tools that drags the selected files to Finder with no modifier key. Rows keep their
  // in-app drag, which moves files between panes.
  function addFinderHandle(side) {
    const handle = iconButton('finder', 'Drag selected files to Finder', () => status(session, t('Drag this button to Finder.')));
    handle.draggable = true;
    handle.classList.add('finder-drag-handle');
    handle.addEventListener('dragstart', event => {
      event.preventDefault();
      const entries = selectedRows(side);
      if (!entries.length) { status(session, t('Select files to drag to Finder.'), true); return; }
      startFinderDrag(side, entries);
    });
    side.tools.append(handle);
  }
  // Files dropped from Finder go up as upload jobs into the remote folder on screen. Their paths come from the preload.
  async function uploadFinderFiles(paths) {
    if (!paths.length || !session.remoteDirectory || !session.ready) return;
    const remoteTarget = session.remoteDirectory.replace(/\/$/, '');
    const decisionGroup = crypto.randomUUID();
    for (const [index, localPath] of paths.entries()) {
      const name = (isWindows ? localPath.replaceAll('\\', '/') : localPath).split('/').pop();
      await api['transfer-enqueue']({
        operation: 'upload', sessionId: session.id, localPath, remotePath: remoteTarget + '/' + name, label: name,
        decisionGroup, decisionTotal: paths.length, decisionIndex: index,
      });
    }
    status(session, queuedTransfersText(paths.length));
    showTransferDrawer();
  }

  function navigate(side, target) {
    if (isLocal(side)) loadLocal(side, target).catch(localError);
    else run(() => loadRemote(target));
  }

  async function refreshFolder(side, directory) {
    const prefix = directory.replace(/\/$/, '') + '/';
    for (const key of side.folders.keys()) if (key === directory || key.startsWith(prefix)) side.folders.delete(key);
    if (currentDirectory(side) === directory) {
      if (isLocal(side)) await loadLocal(side, directory);
      // Not through run(): a refresh must not be dropped while another remote action holds the busy flag.
      else if (session.ready) {
        try { await loadRemote(directory); } catch (error) { status(session, error.message, true); }
      }
    }
    if (!side.tree.hidden) syncTree(side);
  }

  // Backs up the named items of the current remote folder. Runs one backup at a time per session.
  async function backupItems(names) {
    if (!session.ready || session.backupRunning || !names.length) return;
    session.backupRunning = true;
    const directory = session.remoteDirectory;
    status(session, t('Backing up…'));
    try {
      const { results } = await api.sftp(session.id, 'backup', directory, names);
      const done = results.filter(item => item.backup && !item.queued);
      const failed = results.filter(item => item.error);
      const queued = results.some(item => item.queued);
      await refreshFolder(remote, directory);
      selectNames(remote, done.map(item => item.backup));
      const summary = !done.length ? '' : failed.length === 0 && done.length === 1 ? `${t('Backed up as')} ${done[0].backup}`
        : failed.length === 0 ? `${done.length} ${t('items backed up')}` : `${done.length} / ${results.length} ${t('items backed up')}`;
      const notes = queued ? [t('This server doesn\'t allow shell commands. Copying through PromeFTP instead.')] : [];
      if (queued) showTransferDrawer();
      status(session, [summary, ...notes, ...failed.map(item => `${item.name}: ${backupProblemText(item)}`)].filter(Boolean).join(' · '),
        failed.length > 0);
    } catch (error) {
      status(session, error.message, true);
    } finally { session.backupRunning = false; }
  }
  function selectNames(side, names) {
    side.selected.clear();
    for (const name of names) if (side.entries.some(entry => entry.name === name)) side.selected.add(name);
    side.selectionAnchor = undefined;
    let revealed = false;
    for (const item of side.items.querySelectorAll('.file-name[aria-pressed]')) {
      const selected = side.selected.has(item.dataset.name);
      item.setAttribute('aria-pressed', String(selected));
      item.parentElement.classList.toggle('selected', selected);
      if (selected && !revealed) { item.scrollIntoView({ block: 'nearest' }); revealed = true; }
    }
    updateControls();
  }

  function setSort(side, key) {
    if (side.sortKey === key) side.sortDescending = !side.sortDescending;
    else { side.sortKey = key; side.sortDescending = key === 'modifiedAt'; }
    saveFileSort(side);
    render(side, side.allEntries ?? side.entries);
  }

  // The More button and the right-click menu of a pane's toolbar, then the saved layout.
  function finishToolbar(side) {
    side.moreButton = iconButton('more', 'More actions', () => showToolbarMore(side).catch(error => status(session, error.message, true)));
    // Usable while connecting, so the toolbar can be changed at any time; the menu disables what cannot run yet.
    side.moreButton.dataset.connectionAction = 'true';
    side.tools.insertBefore(side.moreButton, side.closeControl ?? null);
    // A remote pane's menu leads with Force Reconnect; the local pane has no connection to restart.
    const leading = isLocal(side) ? [] : [[t('Force Reconnect'), () => forceReconnect(session), true, undefined, 'force-reconnect'], null];
    side.element.querySelector('.file-heading').addEventListener('contextmenu', event => {
      event.preventDefault();
      showToolbarChoices(side, leading).catch(error => status(session, error.message, true));
    });
    applyToolbar(side);
  }
  function openFilter(side) {
    side.filterBar.hidden = false;
    side.filterButton.setAttribute('aria-pressed', 'true');
    side.filterField.focus();
    side.filterField.select();
  }
  function closeFilter(side) {
    side.filterBar.hidden = true;
    side.filterButton.setAttribute('aria-pressed', 'false');
    if (side.filterField.value || side.filterText) { side.filterField.value = ''; applyFilter(side); }
    (side.items.querySelector('.file-row.selected .file-name') || side.items.querySelector('.file-row:not(.file-parent) .file-name') || side.pathSpace).focus();
  }
  function toggleFilter(side) {
    if (side.filterBar.hidden) openFilter(side);
    else closeFilter(side);
  }
  // Re-renders the folder with the current filter and keeps the selected items that still show.
  function applyFilter(side) {
    side.filterText = side.filterField.value;
    if (!side.allEntries) return;
    const keep = [...side.selected];
    render(side, side.allEntries);
    if (keep.length) selectNames(side, keep);
  }

  function render(side, entries) {
    side.selected.clear();
    side.selectionAnchor = undefined;
    side.allEntries = entries.sort((a, b) => {
      const folderOrder = Number(Boolean(b.directory)) - Number(Boolean(a.directory));
      if (folderOrder) return folderOrder;
      const value = side.sortKey === 'modifiedAt' ? ((a.modifiedAt ?? 0) - (b.modifiedAt ?? 0))
        : side.sortKey === 'size' ? ((a.size ?? -1) - (b.size ?? -1))
        : side.sortKey === 'type' ? (fileNameOrder.compare(fileType(a), fileType(b)) || fileNameOrder.compare(a.name, b.name))
        : (fileNameOrder.compare(a.name, b.name) || a.name.localeCompare(b.name));
      return side.sortDescending ? -value : value;
    });
    const filtering = Boolean(side.filterText?.trim());
    const matches = fileFilterMatcher(side.filterText || '');
    side.entries = filtering ? side.allEntries.filter(entry => matches(entry.name)) : side.allEntries;
    side.filterCount.textContent = filtering ? `${side.entries.length} / ${side.allEntries.length}` : '';
    side.element.classList.toggle('filtering', filtering);
    side.sortName.setAttribute('aria-sort', side.sortKey === 'name' ? (side.sortDescending ? 'descending' : 'ascending') : 'none');
    side.sortSize.setAttribute('aria-sort', side.sortKey === 'size' ? (side.sortDescending ? 'descending' : 'ascending') : 'none');
    side.sortModified.setAttribute('aria-sort', side.sortKey === 'modifiedAt' ? (side.sortDescending ? 'descending' : 'ascending') : 'none');
    side.sortType.setAttribute('aria-sort', side.sortKey === 'type' ? (side.sortDescending ? 'descending' : 'ascending') : 'none');
    side.items.replaceChildren();
    const directory = currentDirectory(side);
    const root = folderRoot(side, directory);
    if (directory !== root) {
      const row = document.createElement('div');
      row.className = 'file-row file-parent';
      // Opens like the other folders: double-click or Enter. A single click only focuses the row.
      const up = () => navigate(side, directory.slice(0, Math.max(root.length, directory.lastIndexOf('/'))));
      const parent = button(t('..'), () => {});
      parent.className = 'file-name';
      parent.title = 'Parent folder · Double-click to open';
      parent.setAttribute('aria-label', t('Parent folder (..)'));
      parent.addEventListener('dblclick', event => { if (!event.shiftKey && !(isWindows ? event.ctrlKey : event.metaKey)) up(); });
      parent.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); up(); } });
      setFileButtonIcon(parent, 'folder');
      row.append(parent);
      for (const [column, value] of [['size', '—'], ['modifiedAt', '—'], ['type', t('Folder')]]) {
        const cell = document.createElement('span');
        cell.className = column === 'size' ? 'file-size' : column === 'modifiedAt' ? 'file-modified' : 'file-type';
        cell.textContent = value;
        row.append(cell);
      }
      side.items.append(row);
    }
    if (!entries.length) {
      const empty = document.createElement('p');
      empty.className = 'file-empty';
      empty.textContent = t('Empty folder');
      side.items.append(empty);
    } else if (!side.entries.length) {
      const empty = document.createElement('p');
      empty.className = 'file-empty';
      empty.textContent = t('No items match the filter');
      side.items.append(empty);
    }
    for (const entry of side.entries) {
      const row = document.createElement('div');
      row.className = 'file-row';
      if (entry.directory && !entry.link) { row.dataset.path = itemPath(side, entry.name); markFavorite(side, row); }
      const name = button(entry.name, event => {
        if (entry.link) {
          if (!event.shiftKey && !(isWindows ? event.ctrlKey : event.metaKey)) navigate(side, itemPath(side, entry.name));
          return;
        }
        const index = side.entries.indexOf(entry);
        if (!(isWindows ? event.ctrlKey : event.metaKey)) side.selected.clear();
        if (event.shiftKey && side.selectionAnchor !== undefined) {
          const first = Math.min(side.selectionAnchor, index);
          const last = Math.max(side.selectionAnchor, index);
          for (const item of side.entries.slice(first, last + 1)) if (!item.link) side.selected.add(item.name);
        } else {
          if ((isWindows ? event.ctrlKey : event.metaKey) && side.selected.has(entry.name)) side.selected.delete(entry.name);
          else side.selected.add(entry.name);
          side.selectionAnchor = index;
        }
        paintSelection(side);
      });
      name.className = 'file-name';
      name.title = entry.directory ? entry.name + ' · Double-click to open' : entry.name;
      name.dataset.name = entry.name;
      if (!entry.link) name.setAttribute('aria-pressed', 'false');
      const type = fileIcon(entry);
      name.dataset.fileIcon = type;
      setFileButtonIcon(name, type);
      row.append(name);
      const size = document.createElement('span');
      size.className = 'file-size';
      size.textContent = entry.directory ? '—' : formatFileSize(entry.size);
      row.append(size);
      const modified = document.createElement('time');
      modified.className = 'file-modified';
      if (Number.isFinite(entry.modifiedAt) && entry.modifiedAt > 0) {
        modified.dateTime = new Date(entry.modifiedAt).toISOString();
        modified.textContent = new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' }).format(entry.modifiedAt);
        modified.title = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeStyle: 'medium' }).format(entry.modifiedAt);
      } else modified.textContent = '—';
      row.append(modified);
      const typeLabel = document.createElement('span');
      typeLabel.className = 'file-type';
      typeLabel.textContent = fileType(entry);
      typeLabel.title = typeLabel.textContent;
      row.append(typeLabel);
      if (entry.directory) {
        name.addEventListener('dblclick', event => {
          if (!event.shiftKey && !(isWindows ? event.ctrlKey : event.metaKey)) navigate(side, itemPath(side, entry.name));
        });
        name.addEventListener('keydown', event => {
          if (event.key === 'Enter') { event.preventDefault(); navigate(side, itemPath(side, entry.name)); }
        });
      }
      const target = itemPath(side, entry.name);
      const reload = () => isLocal(side) ? loadLocal(side, currentDirectory(side)) : loadRemote(currentDirectory(side));
      const rename = async () => {
        const next = await askName(entry.name, t('Rename…'));
        if (next === undefined || next === entry.name || !next.trim()) return;
        if (isLocal(side)) await api['local-action']('rename', currentDirectory(side), entry.name, next.trim());
        else await api.sftp(session.id, 'rename', target, next.trim());
        await reload();
      };
      const remove = async () => {
        if (isLocal(side)) await api['local-action']('trash', currentDirectory(side), entry.name);
        else await api.sftp(session.id, 'delete', target);
        await reload();
      };
      // The items a menu command or Cmd+Backspace acts on: the whole selection when this item is part of it, otherwise this item alone.
      const targetsOf = () => side.selected.has(entry.name) ? selectedRows(side) : [entry];
      // One item keeps the single-item path; several go in one call, so the confirmation is asked once.
      const removeItems = async items => {
        if (items.length === 1) return remove();
        if (isLocal(side)) await api['local-action']('trash', currentDirectory(side), items.map(item => item.name));
        else await api.sftp(session.id, 'delete-many', currentDirectory(side), items.map(item => item.name));
        await reload();
      };
      // Keyboard equivalents of the context menu's Rename and Delete (Delete moves local items to Trash; remote deletes still confirm in main).
      name.addEventListener('keydown', event => {
        if (event.key === 'F2') { event.preventDefault(); rename().catch(error => status(session, error.message, true)); }
        else if ((isWindows ? event.ctrlKey : event.metaKey) && (event.key === 'Backspace' || event.key === 'Delete')) {
          event.preventDefault();
          removeItems(targetsOf()).catch(error => status(session, error.message, true));
        }
      });
      row.addEventListener('contextmenu', event => {
        event.preventDefault();
        // As in Finder: right-clicking an item outside the selection selects only that item. Inside it, the whole selection is the target.
        if (!entry.link && !side.selected.has(entry.name)) {
          side.selected.clear();
          side.selected.add(entry.name);
          side.selectionAnchor = side.entries.indexOf(entry);
          paintSelection(side);
        }
        const items = targetsOf();
        const many = items.length > 1;
        const names = items.map(item => item.name);
        const paths = items.map(item => itemPath(side, item.name));
        const files = items.filter(item => !item.directory);
        const eachItem = async (list, action) => { for (const item of list) await action(item); };
        const properties = async () => {
          if (isLocal(side)) await api['local-action']('info', currentDirectory(side), entry.name);
          else await api.sftp(session.id, 'info', target);
        };
        const backupLabel = many ? t('Backup') + ' (' + names.length + ')' : t('Backup');
        // Single-item commands (open folder, rename, info, reveal, remote edit) are disabled while several items are selected.
        const entries = isLocal(side) ? [
          ...(entry.directory && !many ? [[t('Open Folder'), () => navigate(side, target)]] : [
            [t('Open'), () => eachItem(files, item => api['local-action']('open', currentDirectory(side), item.name)), files.length > 0],
            [t('Edit'), () => eachItem(files, item => api['local-action']('edit', currentDirectory(side), item.name)), files.length > 0],
          ]),
          [t('Reveal in Finder'), () => api['local-action']('reveal', currentDirectory(side), entry.name), !many],
          [t('Copy'), () => api['local-action']('copy', currentDirectory(side), many ? names : entry.name)],
          [t('Copy Path'), () => api['write-clipboard'](paths.join('\n'))],
          [t('Rename…'), rename, !many],
          [t('Move to Trash'), () => removeItems(items)],
          [t('Get Info'), properties, !many],
          null,
          [t('Refresh Folder'), () => refreshFolder(side, currentDirectory(side))],
        ] : [
          ...(entry.directory && !many ? [[t('Open Folder'), () => navigate(side, target)]] : entry.link ? [] : [
            // Several items download through the transfer queue, as the toolbar's Download button does.
            [t('Download'), () => many ? transfer(true, items) : api.sftp(session.id, 'download', target)],
            [t('Edit…'), () => api.sftp(session.id, 'edit', target), !many],
          ]),
          // A selected item backs up the whole selection. Links are never backed up.
          ...(entry.link ? [] : [[backupLabel, () => backupItems(names), !session.backupRunning]]),
          [t('Copy Path'), () => api['write-clipboard'](paths.join('\n'))],
          [t('Rename…'), rename, !many],
          [t('Delete'), () => removeItems(items)],
          [t('Get Info'), properties, !many],
          null,
          [t('Refresh Folder'), () => refreshFolder(side, currentDirectory(side))],
        ];
        chooseMenu(entries).catch(error => status(session, error.message, true));
      });
      if (!entry.link) {
        row.draggable = true;
        row.addEventListener('dragstart', event => {
          if (layout.transferring || (side === remote && (busy || !session.ready))) { event.preventDefault(); return; }
          const dragged = side.selected.has(entry.name) ? selectedRows(side) : [entry];
          // Option-drag takes the files out to Finder instead of into a pane.
          if (event.altKey) { event.preventDefault(); startFinderDrag(side, dragged); return; }
          layout.drag = { side, session, directory: currentDirectory(side), entries: dragged };
          event.dataTransfer.setData('text/plain', 'PromeFTP');
          event.dataTransfer.effectAllowed = 'copy';
        });
        row.addEventListener('dragend', () => {
          layout.drag = undefined;
          for (const target of listing.querySelectorAll('.drop-target')) target.classList.remove('drop-target');
        });
      }
      side.items.append(row);
    }
    syncTree(side);
    updateControls();
  }

  const wireSide = side => {
    if (isLocal(side)) for (const type of ['pointerdown', 'focusin']) side.element.addEventListener(type, () => setActiveLocal(side));
    side.location.addEventListener('focus', () => side.location.select());
    side.location.addEventListener('blur', () => {
      side.location.hidden = true;
      side.pathBar.hidden = false;
    });
    side.location.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      side.location.hidden = true;
      side.pathBar.hidden = false;
      side.pathSpace.focus();
    });
    side.address.addEventListener('submit', event => {
      event.preventDefault();
      side.location.hidden = true;
      side.pathBar.hidden = false;
      navigate(side, side.location.value);
    });
    const tree = iconButton('tree', 'Toggle folder tree', () => {
      side.tree.hidden = !side.tree.hidden;
      tree.setAttribute('aria-pressed', String(!side.tree.hidden));
      // Opening the tree scrolls to the current folder, even when the pane has not moved since it was closed.
      if (!side.tree.hidden) { side.treeCurrent = undefined; syncTree(side); }
    });
    tree.setAttribute('aria-pressed', 'false');
    // Opens the tree if it is closed, then brings the current folder into view and moves keyboard focus to it.
    const locate = iconButton('locate', 'Show current folder in tree', () => {
      if (!currentDirectory(side)) return;
      side.tree.hidden = false;
      tree.setAttribute('aria-pressed', 'true');
      side.treeCurrent = undefined;
      side.treeReveal = 'focus';
      syncTree(side);
    });
    // The locate button lives inside the folder tree panel, above the rows, so it stays with the tree it works on.
    const treeHeader = document.createElement('div');
    treeHeader.className = 'file-tree-header';
    treeHeader.append(locate);
    side.treeHeader = treeHeader;
    side.tree.prepend(treeHeader);
    const refresh = iconButton('refresh', 'Refresh', () => {
      side.folders.clear();
      navigate(side, currentDirectory(side));
    });
    side.tools.append(tree, refresh);
    side.toolbarControls.set('tree', tree).set('refresh', refresh);
    const canDrop = () => {
      const source = layout.drag;
      if (!source || source.side === side || layout.transferring) return false;
      // Local panes never exchange files by dragging: both sides are on this Mac (D6).
      if (isLocal(source.side) && isLocal(side)) return false;
      if (!isLocal(source.side) && (!source.session.ready || !layout.connections.has(source.session))) return false;
      return isLocal(side) ? Boolean(side.directory) : session.ready && Boolean(session.remoteDirectory) && !busy;
    };
    side.element.addEventListener('dragover', event => {
      if (!canDrop()) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      side.element.classList.add('drop-target');
    });
    side.element.addEventListener('dragleave', event => {
      if (!(event.relatedTarget instanceof Node) || !side.element.contains(event.relatedTarget)) side.element.classList.remove('drop-target');
    });
    side.element.addEventListener('drop', event => {
      if (!canDrop()) return;
      event.preventDefault();
      side.element.classList.remove('drop-target');
      const { side: sourceSide, session: source, entries, directory } = layout.drag;
      layout.drag = undefined;
      if (isLocal(side)) source.transferFiles(true, entries, undefined, side);
      else if (isLocal(sourceSide)) transfer(false, entries, undefined, sourceSide);
      else transfer(false, entries, { id: source.id, directory });
    });
    // A drag from Finder (no layout drag in progress) uploads into this remote pane's folder.
    const fromFinder = event => !layout.drag && Array.from(event.dataTransfer?.types || []).includes('Files');
    const canUploadFiles = () => !isLocal(side) && !layout.transferring && session.ready && Boolean(session.remoteDirectory) && !busy;
    side.element.addEventListener('dragover', event => {
      if (!fromFinder(event) || !canUploadFiles()) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      side.element.classList.add('drop-target');
    });
    side.element.addEventListener('drop', event => {
      if (!fromFinder(event) || !canUploadFiles()) return;
      event.preventDefault();
      side.element.classList.remove('drop-target');
      const paths = api.takeDroppedPaths();
      if (!paths.length) { status(session, t('Could not read the dropped files. Drop them from Finder again.'), true); return; }
      uploadFinderFiles(paths).catch(error => status(session, error.message, true));
    });
  };
  for (const side of first ? [...layout.locals, remote] : [remote]) wireSide(side);
  const receive = iconButton('left', 'Download selection', () => transfer(true, selectedRows(remote)));
  receive.classList.add('transfer-button');
  // The hidden-files state is app-wide, so every local pane's toggle shows the same state.
  const hiddenButtons = [];
  function syncHiddenButtons() {
    const hint = hiddenFiles ? 'Hide hidden files' : 'Show hidden files';
    for (const control of hiddenButtons) {
      control.title = t(hint);
      control.setAttribute('aria-label', t(hint));
      control.setAttribute('aria-pressed', String(hiddenFiles));
    }
  }
  // The Local line's shortcuts to the folders every Mac has. A wide pane shows one button per folder; a narrow pane
  // shows one menu button instead (the container query in style.css). Folders that do not exist are left out.
  const localPlaces = {
    home: ['Home', 'home'], desktop: ['Desktop', 'desktop'], documents: ['Documents', 'document'], downloads: ['Downloads', 'download'],
  };
  let localPlacesCache;
  function addLocalShortcuts(side) {
    localPlacesCache ??= api['local-shortcuts']().then(found => found || []).catch(() => []);
    const group = document.createElement('div');
    group.className = 'local-shortcuts';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', t('Folder shortcuts'));
    const row = document.createElement('div');
    row.className = 'local-shortcut-row';
    let places = [];
    const menu = iconButton('places', 'Folder shortcuts', () => {
      chooseMenu(places.map(place => [t(localPlaces[place.key][0]), () => navigate(side, place.directory)]))
        .catch(error => status(session, error.message, true));
    });
    menu.classList.add('local-shortcut-menu');
    group.append(row, menu);
    const heading = side.element.querySelector('.file-heading');
    heading.classList.add('has-local-shortcuts');
    heading.insertBefore(group, side.tools);
    localPlacesCache.then(found => {
      places = found;
      if (!found.length) { group.remove(); return; }
      for (const place of found) {
        const [label, name] = localPlaces[place.key];
        row.append(iconButton(name, label, () => navigate(side, place.directory)));
      }
    });
  }
  // The tools every local pane has. Upload sends that pane's own selection.
  function addLocalTools(side) {
    const send = iconButton('right', 'Upload to selected remote', () => activeRemote()?.transferFiles(false, selectedRows(side), undefined, side));
    send.classList.add('transfer-button');
    side.send = send;
    const hidden = iconButton('eye', hiddenFiles ? 'Hide hidden files' : 'Show hidden files', () => {
      hiddenFiles = !hiddenFiles;
      try { localStorage.setItem('sftp-show-hidden', String(hiddenFiles)); } catch {}
      syncHiddenButtons();
      for (const pane of layout.locals) { pane.folders.clear(); navigate(pane, pane.directory); }
    });
    hiddenButtons.push(hidden);
    const chooseLocal = iconButton('folder', 'Choose local folder', async () => {
      try {
        const chosen = await api['local-directory'](side.directory);
        if (chosen) await loadLocal(side, chosen);
      } catch (error) { localError(error); }
    });
    side.address.append(chooseLocal);
    const newLocalFolder = iconButton('folderPlus', 'New local folder', async () => {
      const name = await askName('');
      if (name === undefined) return;
      try {
        await api['local-mkdir'](side.directory, name);
        await loadLocal(side, side.directory);
      } catch (error) { localError(error); }
    });
    side.split = iconButton('splitRight', 'Split local pane right', () => splitLocal(side, 'row'));
    side.splitDown = iconButton('splitDown', 'Split local pane down', () => splitLocal(side, 'column'));
    side.tools.append(hidden, newLocalFolder, send, side.split, side.splitDown);
    addLocalShortcuts(side);
    addFinderHandle(side);
    side.toolbarControls.set('hidden-files', hidden).set('new-folder', newLocalFolder).set('upload', send)
      .set('split-right', side.split).set('split-down', side.splitDown).set('choose-folder', chooseLocal);
    finishToolbar(side);
    // Right-clicking the empty part of a local pane offers the split directions.
    side.items.addEventListener('contextmenu', event => {
      if (event.target.closest('.file-row')) return;
      event.preventDefault();
      const full = layout.locals.length >= MAX_LOCAL_PANES;
      chooseMenu([
        [t('Split Right'), () => splitLocal(side, 'row'), !full],
        [t('Split Down'), () => splitLocal(side, 'column'), !full],
      ]).catch(error => status(session, error.message, true));
    });
    syncHiddenButtons();
  }
  function refreshLocalTools() {
    const current = activeRemote();
    for (const side of layout.locals) {
      if (!side.send) continue;
      side.send.disabled = !current?.canUpload || !selectedRows(side).length;
      side.address.inert = side.items.inert = layout.transferring;
      side.split.disabled = side.splitDown.disabled = layout.locals.length >= MAX_LOCAL_PANES;
    }
  }
  function setActiveLocal(side) {
    layout.activeLocal = side;
    for (const pane of layout.locals) pane.element.classList.toggle('active-local', pane === side);
  }
  // Splits a local pane in place: side by side (row) or stacked (column), up to MAX_LOCAL_PANES panes.
  // The new pane starts in the source folder, or in target when a workspace restores its folder.
  function splitLocal(source = activeLocal(), axis = 'row', ratio = 0.5, target, focusNew = true) {
    if (!source || layout.locals.length >= MAX_LOCAL_PANES) return undefined;
    const side = panel('Local', 'local');
    side.directory = source.directory;
    layout.locals.push(side);
    wireSide(side);
    addLocalTools(side);
    side.tools.append(iconButton('close', 'Close local pane', () => closeLocal(side)));
    const parent = source.element.parentNode;
    const next = source.element.nextSibling;
    parent.insertBefore(makeSplit(source.element, side.element, axis, ratio), next);
    setActiveLocal(side);
    refreshLocalTools();
    loadLocal(side, target ?? source.directory).catch(error => {
      localError(error);
      return loadLocal(side).catch(localError);
    }).then(() => {
      if (focusNew) (side.items.querySelector('.file-name') || side.pathSpace).focus();
    });
    return side;
  }
  // Closes a split-off local pane. Its neighbour takes the space; the first pane is never closed.
  function closeLocal(side) {
    const index = layout.locals.indexOf(side);
    if (index < 1) return;
    const node = side.element.parentNode;
    const sibling = [...node.children].find(child => child !== side.element && !child.classList.contains('split-divider'));
    node.replaceWith(sibling);
    layout.locals.splice(index, 1);
    const next = layout.locals.find(pane => sibling === pane.element || sibling.contains(pane.element)) ?? layout.locals[0];
    if (layout.activeLocal === side || !layout.locals.includes(layout.activeLocal)) setActiveLocal(next);
    refreshLocalTools();
    updateControls();
    (layout.activeLocal ?? next).pathSpace.focus();
  }
  // Rebuilds a saved split tree on top of the first local pane, then focuses the saved pane.
  function restoreLocalSplit(saved) {
    const firstFolder = node => node.directory !== undefined ? node.directory : firstFolder(node.first);
    const build = (node, side) => {
      if (!side || node.directory !== undefined) return;
      const added = splitLocal(side, node.axis, node.ratio ?? 0.5, firstFolder(node.second) || undefined, false);
      build(node.first, side);
      build(node.second, added);
    };
    build(saved.tree, layout.locals[0]);
    const order = [...layout.localRoot.querySelectorAll('.file-panel')];
    const focused = layout.locals.find(pane => pane.element === order[saved.focus]);
    setActiveLocal(focused ?? layout.locals[0]);
  }
  if (first) {
    for (const side of layout.locals) addLocalTools(side);
    layout.refreshLocalControls = refreshLocalTools;
  }
  session.reportDragOut = result => {
    if (result.error) status(session, result.error, true);
    else if (result.cancelled) status(session, t('Drag to Finder cancelled.'));
    else if (result.progress) {
      const { done, count, bytes, total } = result.progress;
      const percent = total ? ' · ' + Math.floor(100 * bytes / total) + '%' : '';
      status(session, `${t('Preparing for Finder.')} ${done + 1}/${count}${percent}`);
    } else if (result.ok) status(session, t('Ready to drag to Finder.'));
  };
  session.applyFavorites = (scope, items) => {
    if (scope === 'local') for (const pane of layout.locals) { favoritesCache.set(pane, items || []); syncFavoriteControl(pane); refreshFavoriteMarks(pane); }
    else { favoritesCache.set(remote, items || []); syncFavoriteControl(remote); refreshFavoriteMarks(remote); }
  };
  const newRemoteFolder = iconButton('plus', 'New remote folder', async () => {
    const name = await askName('');
    if (name === undefined) return;
    await run(async () => {
      await api.sftp(session.id, 'mkdir', session.remoteDirectory, name);
      await loadRemote(session.remoteDirectory);
    });
  });
  remote.tools.append(newRemoteFolder, receive);
  addFinderHandle(remote);
  remote.toolbarControls.set('new-folder', newRemoteFolder).set('download', receive);
  if (session.tabRecord.fileLayout) {
    const splitRight = iconButton('splitRight', 'Split SFTP right', () => splitSession(session, 'row'));
    const splitDown = iconButton('splitDown', 'Split SFTP down', () => splitSession(session, 'column'));
    const close = iconButton('close', 'Close remote panel', () => closePane(session));
    for (const control of [splitRight, splitDown, close]) control.dataset.connectionAction = 'true';
    remote.tools.append(splitRight, splitDown, close);
    remote.toolbarControls.set('split-right', splitRight).set('split-down', splitDown);
    remote.closeControl = close;
  }
  finishToolbar(remote);
  session.showFileFilter = () => {
    const focused = [remote, ...layout.locals].find(side => side.element.contains(document.activeElement));
    openFilter(focused || (session.ready ? remote : activeLocal()));
  };
  session.load = (target, restored = false) => run(() => loadRemote(target, { restored }));
  session.refreshRemote = () => session.remoteDirectory && refreshFolder(remote, session.remoteDirectory);
  session.refreshLocal = () => Promise.all(layout.locals.filter(side => side.directory).map(side => refreshFolder(side, side.directory)));
  session.transferFiles = transfer;
  session.refreshFileControls = updateControls;
  updateControls();
  if (first) {
    // A workspace saved with split local panes reopens with the same splits, folders and focused pane.
    const saved = session.tabRecord.localSplit;
    delete session.tabRecord.localSplit;
    let firstLeaf = saved?.tree;
    while (firstLeaf && firstLeaf.directory === undefined) firstLeaf = firstLeaf.first;
    const start = firstLeaf?.directory || local.directory;
    loadLocal(local, start).catch(error => {
      if (start) loadLocal(local).catch(localError);
      else localError(error);
    });
    if (saved) restoreLocalSplit(saved);
  }
}

let transferJobs = [];
let activeCompareRequest = null;
const transferConflictQueue = [];
function dismissTransferConflict(id) {
  const queued = transferConflictQueue.findIndex(item => item.id === id);
  if (queued !== -1) transferConflictQueue.splice(queued, 1);
  const dialog = byId('transfer-conflict-dialog');
  if (dialog.dataset.requestId !== id) return;
  delete dialog.dataset.requestId;
  dialog.close();
  const next = transferConflictQueue.shift();
  if (next) presentTransferConflict(next);
}
// One line per file: size, modification time, and "Newer" on the more recent side (compared in whole seconds).
function conflictFileLine(file, newer) {
  if (!file) return '';
  const date = Number.isFinite(file.modifiedAt) && file.modifiedAt > 0
    ? new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' }).format(file.modifiedAt) : '—';
  return [formatFileSize(file.size), date, newer ? t('Newer') : ''].filter(Boolean).join(' · ');
}
function presentTransferConflict(value) {
  const dialog = byId('transfer-conflict-dialog');
  if (dialog.open) { transferConflictQueue.push(value); return; }
  dialog.dataset.requestId = value.id;
  byId('transfer-conflict-title').textContent = t(value.message);
  byId('transfer-conflict-detail').textContent = value.detail;
  const incomingSeconds = Math.floor((value.source?.modifiedAt ?? NaN) / 1000);
  const existingSeconds = Math.floor((value.destination?.modifiedAt ?? NaN) / 1000);
  byId('transfer-conflict-incoming').textContent = conflictFileLine(value.source, incomingSeconds > existingSeconds);
  byId('transfer-conflict-existing').textContent = conflictFileLine(value.destination, existingSeconds > incomingSeconds);
  // Every conflict starts with both options off.
  const remaining = value.remaining || 0;
  const all = byId('transfer-conflict-all'), remember = byId('transfer-conflict-remember');
  const note = byId('transfer-conflict-remember-note');
  byId('transfer-conflict-all-row').hidden = remaining < 1;
  byId('transfer-conflict-all-label').textContent = t('Apply to the rest of this transfer');
  all.checked = false;
  remember.checked = false;
  note.hidden = true;
  remember.onchange = () => { note.hidden = !remember.checked; };
  const answer = async (choice, { ignoreOptions = false } = {}) => {
    const applyToGroup = !ignoreOptions && all.checked && remaining > 0;
    const rememberChoice = !ignoreOptions && remember.checked;
    try {
      await api['transfer-resolve-conflict'](value.id, { choice, applyToGroup, remember: rememberChoice });
      dismissTransferConflict(value.id);
    } catch (error) { showTransferError(error); }
  };
  // Escape skips this file only, whatever the options say.
  dialog.oncancel = event => { event.preventDefault(); void answer('skip', { ignoreOptions: true }); };
  for (const control of dialog.querySelectorAll('[data-conflict-choice]')) {
    control.onclick = () => answer(control.dataset.conflictChoice);
  }
  dialog.show();
}
function showTransferError(error) {
  const message = byId('transfer-message');
  message.textContent = error.message;
  message.hidden = false;
}
async function runTransferControl(method, id, action) {
  byId('transfer-message').hidden = true;
  try { await api[method](id, action); }
  catch (error) { showTransferError(error); }
}
const transferDrawer = byId('transfer-drawer');
// A press on a transfer control has to end on the element it started on. Progress rebuilds the list about every
// 120 ms, and a rebuild between the press and the release dropped the click. While a press is in progress the rebuild
// waits, and the newest list is drawn once the click has been delivered.
let transferPressActive = false;
let transferDeferredJobs = null;
function endTransferPress() {
  if (!transferPressActive) return;
  transferPressActive = false;
  setTimeout(() => {
    if (transferPressActive || !transferDeferredJobs) return;
    const jobs = transferDeferredJobs;
    transferDeferredJobs = null;
    renderTransferQueue(jobs);
  }, 0);
}
transferDrawer.addEventListener('pointerdown', () => { transferPressActive = true; });
for (const type of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(type, endTransferPress);
async function showFolderCompare(session, layout, remote) {
  try {
    const remotePeers = [...sessions.values()].filter(item => item.id !== session.id && item.mode === 'sftp' && item.remoteDirectory);
    const choices = [{ id: 'upload', label: t('Local to Remote') }, { id: 'download', label: t('Remote to Local') }, ...remotePeers.map(peer => ({ id: `remote:${peer.id}`, label: `${t('Compare with')} ${peer.input.label || peer.input.host}` }))];
    const direction = await api['context-menu'](choices);
    if (!direction) return;
    const dialog = byId('compare-dialog'), rows = byId('compare-rows');
    if (dialog.open || activeCompareRequest) return;
    const remoteEndpoint = pathValue => ({ kind: 'remote', sessionId: session.id, path: pathValue });
    let mode = 'upload';
    let peer = null;
    let localRoot;
    if (direction === 'upload' || direction === 'download') {
      mode = direction;
      localRoot = layout.directory || await api['local-directory']();
      if (!localRoot) return;
    } else {
      mode = 'peer';
      peer = sessions.get(String(direction).slice(7));
      if (!peer?.remoteDirectory) throw Error(t('Reconnect the SFTP session before comparing.'));
      localRoot = layout.directory || '';
    }
    const remoteRoot = session.remoteDirectory;
    const peerRoot = peer?.remoteDirectory;
    const bookmarkId = mode === 'peer' ? '' : session.input?.id || session.bookmarkId || '';
    const select = byId('compare-preset-select'), excludesField = byId('compare-excludes');
    const localField = byId('compare-local-path'), remoteField = byId('compare-remote-path');
    const saveButton = byId('compare-save-preset'), deleteButton = byId('compare-delete-preset'), rescanButton = byId('compare-rescan');
    localField.value = localRoot;
    remoteField.value = remoteRoot;
    excludesField.value = '';
    let presets = [];
    let selectedPresetId = '';
    select.disabled = mode === 'peer';
    let currentPlan = null;
    let revision = 0;
    const invalidatePlan = () => {
      revision++;
      currentPlan = null;
      rows.replaceChildren();
      const all = byId('compare-select-all');
      all.checked = all.indeterminate = false;
      all.disabled = true;
      all.onchange = null;
      byId('compare-apply').disabled = true;
      byId('compare-apply').onclick = null;
      byId('compare-summary').replaceChildren();
      delete byId('compare-summary').dataset.selection;
    };
    invalidatePlan();
    for (const field of [localField, remoteField, excludesField]) field.oninput = invalidatePlan;
    const parseExcludes = () => excludesField.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const buildEndpoints = () => {
      const localPath = localField.value.trim() || localRoot;
      const remotePath = remoteField.value.trim() || remoteRoot;
      if (mode === 'peer') return { source: remoteEndpoint(remotePath), destination: { kind: 'remote', sessionId: peer.id, path: peerRoot } };
      if (mode === 'download') return { source: remoteEndpoint(remotePath), destination: { kind: 'local', path: localPath } };
      return { source: { kind: 'local', path: localPath }, destination: remoteEndpoint(remotePath) };
    };
    const abortRequest = requestId => api['compare-cancel'](requestId).catch(error => status(session, error.message, true));
    const showCompareError = error => {
      if (dialog.open) { byId('compare-error').textContent = error.message; byId('compare-error').hidden = false; }
      else status(session, error.message, true);
    };
    const renderPresetOptions = () => {
      select.replaceChildren(new Option(t('Custom'), ''), ...presets.map(preset => new Option(preset.name, preset.id)));
      selectedPresetId = presets.some(preset => preset.id === selectedPresetId) ? selectedPresetId : '';
      select.value = selectedPresetId;
      deleteButton.disabled = !selectedPresetId;
      saveButton.disabled = !bookmarkId;
    };
    const setPresets = list => { presets = (Array.isArray(list) ? list : []).filter(preset => !bookmarkId || preset.bookmarkId === bookmarkId); };
    const loadPresets = async () => {
      try { setPresets(bookmarkId ? await api['compare-presets']({ bookmarkId }) : []); }
      catch { presets = []; }
      renderPresetOptions();
    };
    const renderPlan = plan => {
      rows.replaceChildren();
      byId('compare-error').hidden = true;
      const all = byId('compare-select-all');
      const detailsToggle = byId('compare-details');
      detailsToggle.textContent = t('Show details'); detailsToggle.setAttribute('aria-pressed', 'false');
      detailsToggle.onclick = () => {
        const open = detailsToggle.getAttribute('aria-pressed') !== 'true';
        rows.querySelectorAll('details').forEach(detail => { detail.open = open; });
        detailsToggle.setAttribute('aria-pressed', String(open));
        detailsToggle.textContent = t(open ? 'Hide details' : 'Show details');
      };
      const summary = byId('compare-summary');
      const actionable = plan.entries.filter(row => row.operation && row.operation !== 'conflict' && (row.source?.type === 'file' || row.source?.emptyDirectory));
      const selectedCount = actionable.filter(row => row.selected).length;
      const apply = byId('compare-apply');
      apply.disabled = selectedCount === 0;
      summary.textContent = `${plan.source} → ${plan.destination} · ${selectedCount} / ${actionable.length} ${t('items selected')}. ${t('Destination-only items are preserved.')}`;
      const updateCount = () => {
        if (currentPlan !== plan) return;
        const count = rows.querySelectorAll('input[type=checkbox]:checked').length;
        apply.disabled = count === 0;
        all.checked = count > 0 && count === actionable.length;
        all.indeterminate = count > 0 && count < actionable.length;
        all.disabled = actionable.length === 0;
        summary.dataset.selection = `${count} / ${actionable.length}`;
        summary.querySelector('.compare-selected-count')?.replaceChildren(document.createTextNode(`${count} / ${actionable.length} ${t('items selected')}`));
      };
      const instructions = document.createElement('span'); instructions.className = 'compare-selected-count'; instructions.textContent = `${selectedCount} / ${actionable.length} ${t('items selected')}`;
      summary.replaceChildren(document.createTextNode(`${plan.source} → ${plan.destination} · `), instructions, document.createElement('br'), document.createTextNode(t('Destination-only items are preserved.')));
      if (!plan.entries.some(entry => entry.reason !== 'probably-equal')) {
        const empty = document.createElement('p'); empty.textContent = t('Folders are probably equal.'); rows.append(empty);
      }
      for (const entry of plan.entries) {
        const row = document.createElement('div'); row.className = 'compare-row';
        const selectable = entry.source?.type === 'file' || entry.source?.emptyDirectory;
        const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.checked = Boolean(entry.selected && selectable); checkbox.disabled = !entry.operation || entry.operation === 'conflict' || !selectable; checkbox.dataset.path = entry.relativePath; checkbox.id = `compare-item-${rows.childElementCount}`;
        const name = document.createElement('label'); name.htmlFor = checkbox.id; name.className = 'compare-entry-name'; name.title = entry.relativePath;
        if (entry.source?.type === 'directory') name.append(icon('folder'));
        const filename = document.createElement('span'); filename.textContent = entry.relativePath; name.append(filename);
        const status = document.createElement('span'); status.textContent = t(entry.reason);
        const sizes = document.createElement('small'); sizes.className = 'compare-metadata';
        const sourceInfo = entry.source ? `${t('Source')}: ${entry.source.type === 'directory' ? t('Folder') : formatFileSize(entry.source.size)} · ${entry.source.modifiedAt ? new Date(entry.source.modifiedAt).toLocaleString() : '—'}` : `${t('Source')}: —`;
        const destinationInfo = entry.destination ? `${t('Destination')}: ${entry.destination.type === 'directory' ? t('Folder') : formatFileSize(entry.destination.size)} · ${entry.destination.modifiedAt ? new Date(entry.destination.modifiedAt).toLocaleString() : '—'}` : `${t('Destination')}: —`;
        for (const info of [sourceInfo, destinationInfo]) {
          const line = document.createElement('span');
          line.textContent = info;
          sizes.append(line);
        }
        const detail = document.createElement('details');
        const heading = document.createElement('summary');
        heading.textContent = t('Details');
        detail.append(heading, sizes);
        row.append(checkbox, name, status, detail); rows.append(row);
        checkbox.addEventListener('change', updateCount);
      }
      all.onchange = () => { rows.querySelectorAll('input[type=checkbox]:not(:disabled)').forEach(input => { input.checked = all.checked; }); updateCount(); };
      updateCount();
      apply.onclick = async () => {
        if (currentPlan !== plan) return;
        const selected = [...rows.querySelectorAll('input:checked')].map(input => input.dataset.path);
        if (!selected.length) { dialog.close(); return; }
        apply.disabled = true;
        byId('compare-error').hidden = true;
        const applyRequest = crypto.randomUUID(); activeCompareRequest = applyRequest;
        dialog.classList.add('scanning'); byId('compare-progress-count').textContent = t('Checking for changes');
        const cancelApply = () => api['compare-cancel'](applyRequest).catch(error => status(session, error.message, true));
        byId('compare-cancel').onclick = () => { dialog.close(); void cancelApply(); };
        dialog.onclose = () => { if (activeCompareRequest === applyRequest) void cancelApply(); };
        try {
          const jobs = await api['compare-apply'](plan.id, selected, byId('compare-conflict-policy').value, applyRequest);
          dialog.close();
          if (jobs.length) {
            showTransferDrawer();
            renderTransferQueue(await api['transfer-list']());
            status(session, queuedTransfersText(jobs.length));
          }
        } catch (error) {
          if (dialog.open) { byId('compare-error').textContent = error.message; byId('compare-error').hidden = false; }
        } finally {
          activeCompareRequest = null; dialog.onclose = null; dialog.classList.remove('scanning'); updateCount();
        }
      };
    };
    const runCompare = async ({ initial = false } = {}) => {
      if (!dialog.open) return;
      invalidatePlan();
      const scanRevision = revision;
      const requestId = crypto.randomUUID();
      activeCompareRequest = requestId;
      dialog.classList.add('scanning');
      byId('compare-progress-count').textContent = t('Comparing folders');
      byId('compare-cancel').onclick = () => { dialog.close(); void abortRequest(requestId); };
      dialog.onclose = () => { if (activeCompareRequest === requestId) void abortRequest(requestId); };
      let nextPlan;
      try {
        const { source, destination } = buildEndpoints();
        const options = { excludes: parseExcludes() };
        if (selectedPresetId) options.presetId = selectedPresetId;
        nextPlan = await api['compare-start'](source, destination, requestId, options);
      } catch (error) {
        if (scanRevision !== revision || activeCompareRequest !== requestId) return;
        if (initial) {
          if (!dialog.open) return;
          dialog.close();
          throw error;
        }
        showCompareError(error);
        return;
      } finally {
        if (activeCompareRequest === requestId) {
          activeCompareRequest = null;
          dialog.classList.remove('scanning');
          dialog.onclose = null;
        }
      }
      if (!dialog.open || scanRevision !== revision) return;
      currentPlan = nextPlan;
      renderPlan(currentPlan);
    };
    select.onchange = async () => {
      if (mode === 'peer') return;
      invalidatePlan();
      const value = select.value;
      selectedPresetId = presets.some(preset => preset.id === value) ? value : '';
      deleteButton.disabled = !selectedPresetId;
      if (!selectedPresetId) return;
      const preset = presets.find(item => item.id === selectedPresetId);
      localField.value = preset.localPath || '';
      remoteField.value = preset.remotePath || '';
      excludesField.value = (preset.excludes || []).join('\n');
      byId('compare-error').hidden = true;
      await runCompare();
    };
    rescanButton.onclick = () => { runCompare().catch(showCompareError); };
    saveButton.onclick = async () => {
      try {
        if (!bookmarkId) throw Error(t('Choose a bookmark to save a compare preset.'));
        if (!localField.value.trim()) {
          const fallback = layout.directory || await api['local-directory']();
          if (fallback) localField.value = fallback;
        }
        const selected = presets.find(preset => preset.id === selectedPresetId);
        const localPath = localField.value.trim();
        const remotePath = remoteField.value.trim();
        const folderName = localPath.split(/[\\/]/).filter(Boolean).at(-1) || remotePath.split('/').filter(Boolean).at(-1) || t('Compare preset');
        const name = await askName(selected?.name || folderName, t('Save compare preset'));
        if (name === undefined) return;
        const preset = { ...(selected ? { id: selected.id } : {}), bookmarkId, name: name.trim(), localPath, remotePath, excludes: parseExcludes() };
        const list = await api['mutate-compare-preset']({ action: 'save', preset });
        setPresets(list);
        const saved = presets.find(item => item.id === selected?.id) || [...presets].reverse().find(item => item.bookmarkId === bookmarkId && item.name === preset.name);
        selectedPresetId = saved?.id || '';
        renderPresetOptions();
        byId('compare-error').hidden = true;
      } catch (error) { showCompareError(error); }
    };
    deleteButton.onclick = async () => {
      try {
        if (!selectedPresetId) return;
        const id = selectedPresetId;
        const list = await api['mutate-compare-preset']({ action: 'remove', id });
        setPresets(Array.isArray(list) ? list : presets.filter(item => item.id !== id));
        selectedPresetId = '';
        renderPresetOptions();
        byId('compare-error').hidden = true;
      } catch (error) { showCompareError(error); }
    };
    api['transfer-conflict-policy']().then(policy => { byId('compare-conflict-policy').value = policy; }).catch(() => {});
    dialog.classList.add('scanning');
    byId('compare-progress-count').textContent = t('Comparing folders');
    dialog.show();
    await loadPresets();
    await runCompare({ initial: true });
  } catch (error) { status(session, error.message, true); }
}
// The drawer lists only queued, running, paused, failed and interrupted work.
// Finished transfers leave the queue and are kept in the History tab.
const transferActiveStates = ['queued', 'running', 'paused', 'waiting-auth', 'waiting-conflict'];
const transferStateIcons = { queued: 'history', running: 'refresh', paused: 'pause', 'waiting-auth': 'alert', 'waiting-conflict': 'alert', failed: 'alert', interrupted: 'alert', completed: 'check', skipped: 'check', cancelled: 'close' };
const transferTracker = new Map(); // job id -> { batchId, state: 'active' | 'failed' | 'interrupted' | 'done' }
const expandedTransfers = new Set();
let transferOpen = false;
let transferView = 'active';
let transferCollapseTimer = 0;
// The startup banner lists only transfers that were unfinished when PromeFTP launched.
// undefined: not decided yet; null: finished or dismissed for this run; Set: ids still waiting for retry or removal.
let transferStartupIds;
let transferHistoryTimer = 0;
const transferIsActive = job => transferActiveStates.includes(job.state);
// Returns how many jobs failed since the last snapshot, so the user hears about them with the drawer closed.
function trackTransfers(jobs) {
  let newlyFailed = 0;
  const present = new Set(jobs.map(job => job.id));
  for (const [id, entry] of transferTracker) {
    if (present.has(id)) continue;
    // A job that leaves the queue while active has finished (or was cancelled).
    if (entry.state === 'active') {
      entry.state = 'done';
      scheduleTransferRefresh(entry);
    } else transferTracker.delete(id);
  }
  for (const job of jobs) {
    const state = transferIsActive(job) ? 'active' : job.state === 'failed' ? 'failed' : 'interrupted';
    if (state === 'failed' && transferTracker.get(job.id)?.state === 'active') newlyFailed += 1;
    transferTracker.set(job.id, { batchId: job.batchId || '', state, operation: job.operation, sessionId: job.sessionId, targetSessionId: job.targetSessionId });
  }
  return newlyFailed;
}
// A finished job changed its destination folder: reload that pane once the burst of finishing jobs settles.
const pendingTransferRefresh = new Set();
let transferRefreshTimer = 0;
function scheduleTransferRefresh(entry) {
  const remoteTargets = { upload: entry.sessionId, 'mkdir-remote': entry.sessionId, 'remote-duplicate': entry.sessionId, 'remote-copy': entry.targetSessionId };
  if (remoteTargets[entry.operation]) pendingTransferRefresh.add(`remote:${remoteTargets[entry.operation]}`);
  // A local job without a session id (mkdir-local from main.cjs) refreshes every open local pane.
  else if (entry.operation === 'download' || entry.operation === 'mkdir-local') pendingTransferRefresh.add(`local:${entry.sessionId || '*'}`);
  else return;
  clearTimeout(transferRefreshTimer);
  transferRefreshTimer = setTimeout(() => {
    const keys = [...pendingTransferRefresh];
    pendingTransferRefresh.clear();
    const refreshedLayouts = new Set();
    for (const key of keys) {
      const [kind, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
      if (kind === 'remote') {
        Promise.resolve(sessions.get(id)?.refreshRemote?.()).catch(() => {});
        continue;
      }
      for (const target of id === '*' ? [...sessions.values()] : [sessions.get(id)]) {
        // Sessions that share a file layout show the same local folders, so each layout is refreshed once.
        const layout = target?.fileLayout || target;
        if (!target || refreshedLayouts.has(layout)) continue;
        refreshedLayouts.add(layout);
        Promise.resolve(target.refreshLocal?.()).catch(() => {});
      }
    }
  }, 300);
}
// When the last active transfer ends, report the result and close the drawer if nothing failed.
function finishTransferRun() {
  const entries = [...transferTracker.values()];
  if (entries.some(entry => entry.state === 'active')) return;
  const finished = entries.filter(entry => entry.state === 'done').length;
  if (!finished) return;
  const failed = entries.filter(entry => entry.state === 'failed').length;
  for (const [id, entry] of transferTracker) if (entry.state === 'done') transferTracker.delete(id);
  const session = sessions.get(active);
  if (session) status(session, `${finished} ${t('transfers finished')}${failed ? ` · ${failed} ${t('Failed')}` : ''}`, failed > 0);
  if (!failed && transferOpen) transferCollapseTimer = setTimeout(hideTransferDrawer, 4000);
}
function showTransferDrawer() {
  clearTimeout(transferCollapseTimer);
  transferOpen = true;
  renderTransferQueue(transferJobs);
  if (transferView === 'history') refreshTransferHistory(0);
}
function hideTransferDrawer() {
  clearTimeout(transferCollapseTimer);
  transferOpen = false;
  renderTransferQueue(transferJobs);
}
function toggleTransferDrawer() {
  if (transferOpen) hideTransferDrawer();
  else showTransferDrawer();
}
function transferRoute(job) {
  if (job.operation.startsWith('mkdir-')) return t('Create folder');
  return `${job.sourceName || (job.operation === 'upload' ? t('Local') : t('Remote'))} → ${job.targetName || (job.operation === 'download' ? t('Local') : t('Remote'))}`;
}
// Running transfers show a spinning icon. It is turned here, not with a CSS animation: every progress update
// rebuilds the queue, and moving an element back into the page restarts its CSS animation at 0°, so the icon
// only ever wobbled. The angle comes from the clock, so a rebuilt icon continues where the last one was.
const transferSpinQuery = matchMedia('(prefers-reduced-motion: reduce)');
let transferSpinFrame = 0;
function spinTransferIcons() {
  cancelAnimationFrame(transferSpinFrame);
  transferSpinFrame = 0;
  const spinners = document.querySelectorAll('.transfer-status.state-running svg');
  if (!spinners.length) return;
  const angle = transferSpinQuery.matches ? 0 : (performance.now() % 1200) / 1200 * 360;
  for (const svg of spinners) svg.style.transform = `rotate(${angle}deg)`;
  if (!transferSpinQuery.matches) transferSpinFrame = requestAnimationFrame(spinTransferIcons);
}
function transferStatusIcon(state) {
  const mark = document.createElement('span');
  mark.className = `transfer-status state-${state}`;
  mark.title = t(state);
  mark.setAttribute('role', 'img');
  mark.setAttribute('aria-label', t(state));
  mark.append(icon(transferStateIcons[state] || 'history'));
  return mark;
}
function transferSpeedText(progress) {
  if (!progress?.speed) return '—';
  const remaining = Math.max(0, Math.ceil((progress.total - (progress.bytes || 0)) / progress.speed));
  return `${formatFileSize(progress.speed)}/s · ${remaining}s`;
}
function transferRow(job) {
  const row = document.createElement('article');
  row.className = 'transfer-row';
  row.dataset.state = job.state;
  const main = document.createElement('div');
  main.className = 'transfer-main';
  main.tabIndex = 0;
  const name = document.createElement('strong');
  name.textContent = job.label || job.id;
  name.title = name.textContent;
  const route = document.createElement('small');
  route.textContent = job.state === 'failed' && job.error ? job.error : [transferRoute(job), job.note].filter(Boolean).join(' · ');
  route.classList.toggle('transfer-error', job.state === 'failed');
  main.append(name, route);
  const progressCell = document.createElement('div');
  progressCell.className = 'transfer-progress';
  const metrics = document.createElement('div');
  metrics.className = 'transfer-metrics';
  if (job.progress?.total) {
    const progress = document.createElement('progress');
    progress.max = job.progress.total;
    progress.value = Math.min(job.progress.bytes || 0, job.progress.total);
    progress.setAttribute('aria-label', t('Transfer progress'));
    progressCell.append(progress);
    metrics.textContent = transferSpeedText(job.progress);
  }
  const actions = document.createElement('div');
  actions.className = 'transfer-actions';
  const action = (iconName, hint, control) => {
    const element = iconButton(iconName, hint, () => runTransferControl('transfer-control', job.id, control));
    element.dataset.transferFocus = `job:${job.id}:${control}`;
    return element;
  };
  if (['queued', 'running'].includes(job.state)) actions.append(action('pause', 'Pause transfer', 'pause'));
  if (job.state === 'paused') actions.append(action('play', 'Resume transfer', 'resume'));
  if (['queued', 'running', 'paused', 'waiting-conflict'].includes(job.state)) actions.append(action('close', 'Cancel transfer', 'cancel'));
  if (['failed', 'interrupted'].includes(job.state)) actions.append(action('refresh', 'Retry', 'retry'), action('close', 'Remove from list', 'clear'));
  const detail = document.createElement('div');
  detail.className = 'transfer-detail';
  const expanded = expandedTransfers.has(String(job.id));
  detail.hidden = !expanded;
  main.setAttribute('aria-expanded', String(expanded));
  for (const line of transferDetailLines(job)) {
    const text = document.createElement('div');
    text.textContent = line;
    detail.append(text);
  }
  const toggle = () => {
    const open = detail.hidden;
    detail.hidden = !open;
    main.setAttribute('aria-expanded', String(open));
    if (open) expandedTransfers.add(String(job.id)); else expandedTransfers.delete(String(job.id));
  };
  main.addEventListener('click', toggle);
  main.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggle(); } });
  row.append(transferStatusIcon(job.state), main, progressCell, metrics, actions, detail);
  return row;
}
function transferBatchRow(batchId, items) {
  const members = [...transferTracker.values()].filter(entry => entry.batchId === String(batchId));
  const total = Math.max(members.length, items.length);
  const done = members.filter(entry => entry.state === 'done').length;
  const failedCount = items.filter(job => job.state === 'failed').length;
  const activeCount = items.filter(transferIsActive).length;
  const state = failedCount ? 'failed' : activeCount ? (items.find(transferIsActive)?.state || 'queued') : 'interrupted';
  const row = document.createElement('summary');
  row.className = 'transfer-row transfer-batch-row';
  row.dataset.state = state;
  row.dataset.transferFocus = `batch:${batchId}`;
  const main = document.createElement('div');
  main.className = 'transfer-main';
  const title = document.createElement('strong');
  title.textContent = items[0].batchLabel || t('Folder comparison batch');
  title.title = title.textContent;
  const count = document.createElement('small');
  count.textContent = [`${done} / ${total} ${t('completed')}`, failedCount && `${failedCount} ${t('Failed')}`].filter(Boolean).join(' · ');
  main.append(title, count);
  const progressCell = document.createElement('div');
  progressCell.className = 'transfer-progress';
  const progress = document.createElement('progress');
  progress.max = total || 1;
  progress.value = done;
  progress.setAttribute('aria-label', t('Transfer progress'));
  progressCell.append(progress);
  const metrics = document.createElement('div');
  metrics.className = 'transfer-metrics';
  metrics.textContent = `${done} / ${total}`;
  const actions = document.createElement('div');
  actions.className = 'transfer-actions';
  const batchAction = (iconName, hint, control) => {
    const element = iconButton(iconName, hint, () => runTransferControl('transfer-batch-control', String(batchId), control));
    element.dataset.transferFocus = `batch:${batchId}:${control}`;
    element.addEventListener('click', event => event.stopPropagation());
    return element;
  };
  if (items.some(job => ['queued', 'running'].includes(job.state))) actions.append(batchAction('pause', 'Pause batch', 'pause'));
  if (items.some(job => job.state === 'paused')) actions.append(batchAction('play', 'Resume batch', 'resume'));
  if (items.some(job => ['queued', 'running', 'paused', 'waiting-conflict'].includes(job.state))) actions.append(batchAction('close', 'Cancel batch', 'cancel'));
  if (failedCount) actions.append(batchAction('refresh', 'Retry failed', 'retry'));
  row.append(transferStatusIcon(state), main, progressCell, metrics, actions);
  return row;
}
// Transfer rows are kept per job id. A kept row is patched in place while its structure (state, progress bar, error) is unchanged.
const transferRowCache = new Map();
// Batch containers are kept per batch id, so a queue update moves or patches them instead of building them again.
const transferBatchCache = new Map();
function transferDetailLines(job) {
  return [job.localPath, job.remotePath || job.sourcePath, job.progress?.total && `${formatFileSize(job.progress.bytes || 0)} / ${formatFileSize(job.progress.total)}`, job.error].filter(Boolean);
}
function transferRowStructure(job) {
  return [job.state, job.progress?.total ? 'progress' : '', job.state === 'failed' && job.error ? 'error' : ''].join('|');
}
function updateTransferRow(row, job) {
  const name = row.querySelector('.transfer-main strong');
  name.textContent = job.label || job.id;
  name.title = name.textContent;
  const route = row.querySelector('.transfer-main small');
  route.textContent = job.state === 'failed' && job.error ? job.error : [transferRoute(job), job.note].filter(Boolean).join(' · ');
  route.classList.toggle('transfer-error', job.state === 'failed');
  if (job.progress?.total) {
    const progress = row.querySelector('.transfer-progress progress');
    progress.max = job.progress.total;
    progress.value = Math.min(job.progress.bytes || 0, job.progress.total);
    row.querySelector('.transfer-metrics').textContent = transferSpeedText(job.progress);
  }
  row.querySelector('.transfer-detail').replaceChildren(...transferDetailLines(job).map(line => {
    const text = document.createElement('div');
    text.textContent = line;
    return text;
  }));
}
// What updateTransferRow writes. A row whose values have not changed is left alone.
function transferRowValues(job) {
  return JSON.stringify([job.label || job.id, job.state === 'failed' && job.error ? job.error : transferRoute(job), job.progress?.total,
    job.progress?.bytes, transferSpeedText(job.progress), transferDetailLines(job)]);
}
function transferRowFor(job) {
  const key = String(job.id);
  const structure = transferRowStructure(job);
  const values = transferRowValues(job);
  const cached = transferRowCache.get(key);
  if (cached?.structure === structure) {
    if (cached.values !== values) updateTransferRow(cached.element, job);
    cached.values = values;
    return cached.element;
  }
  const element = transferRow(job);
  transferRowCache.set(key, { structure, element, values });
  return element;
}
// The same element lists the same nodes in the same order, so there is nothing to re-attach.
function sameChildren(parent, nodes) {
  return parent.children.length === nodes.length && nodes.every((node, index) => parent.children[index] === node);
}
// A batch's container is reused. Its summary is rebuilt, and its child rows are re-attached only when their order changes.
function transferBatchContainer(key, items, openBatches) {
  const id = String(key);
  let container = transferBatchCache.get(id);
  if (!container) {
    container = document.createElement('details');
    container.className = 'transfer-batch';
    container.dataset.batchId = id;
    const children = document.createElement('div');
    children.className = 'transfer-children';
    container.append(document.createElement('summary'), children);
    transferBatchCache.set(id, container);
  }
  container.open = openBatches.has(id) || items.some(transferIsActive);
  container.firstElementChild.replaceWith(transferBatchRow(key, items));
  const children = container.querySelector(':scope > .transfer-children');
  const rows = items.map(transferRowFor);
  if (!sameChildren(children, rows)) children.replaceChildren(...rows);
  return container;
}
function renderTransferQueue(jobs) {
  if (transferPressActive) {
    if (Array.isArray(jobs)) transferDeferredJobs = jobs;
    return;
  }
  let newlyFailed = 0;
  if (Array.isArray(jobs)) {
    transferJobs = jobs;
    newlyFailed = trackTransfers(jobs);
  }
  const list = byId('transfer-list');
  if (!list) return;
  const scrollTop = transferDrawer.scrollTop;
  const focusedControl = document.activeElement?.matches?.('[data-transfer-focus]') ? document.activeElement : document.activeElement?.closest?.('[data-transfer-focus]');
  const focusKey = focusedControl?.dataset.transferFocus || '';
  const openBatches = new Set([...list.querySelectorAll('.transfer-batch[open]')].map(node => node.dataset.batchId));
  const groups = new Map();
  for (const job of transferJobs) {
    const key = job.batchId || job.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(job);
  }
  const liveIds = new Set(transferJobs.map(job => String(job.id)));
  for (const key of transferRowCache.keys()) if (!liveIds.has(key)) transferRowCache.delete(key);
  const groupIds = new Set([...groups.keys()].map(String));
  for (const key of transferBatchCache.keys()) if (!groupIds.has(key)) transferBatchCache.delete(key);
  const nodes = [...groups].map(([key, items]) => items[0].batchId ? transferBatchContainer(key, items, openBatches) : transferRowFor(items[0]));
  if (!sameChildren(list, nodes)) list.replaceChildren(...nodes);
  spinTransferIcons();
  const activeCount = transferJobs.filter(transferIsActive).length;
  const failedCount = transferJobs.filter(job => job.state === 'failed').length;
  const interruptedCount = transferJobs.filter(job => job.state === 'interrupted').length;
  byId('transfer-summary').textContent = [`${activeCount} ${t('Active')}`, failedCount && `${failedCount} ${t('Failed')}`,
    interruptedCount && `${interruptedCount} ${t('interrupted')}`].filter(Boolean).join(' · ');
  refreshTransferBanner();
  byId('transfer-clear-failed').hidden = !failedCount;
  // The toolbar badge counts unfinished work; a red badge means something needs the user's attention.
  const attentionCount = transferJobs.filter(job => ['failed', 'interrupted'].includes(job.state)).length;
  for (const button of document.querySelectorAll('.transfer-toolbar-button')) {
    button.dataset.count = activeCount + attentionCount ? String(activeCount + attentionCount) : '';
    button.classList.toggle('has-failed', attentionCount > 0);
  }
  if (newlyFailed) {
    const session = sessions.get(active);
    if (session) status(session, `${newlyFailed} ${t('Failed')}`, true);
  }
  if (focusKey) [...list.querySelectorAll('[data-transfer-focus]')].find(node => node.dataset.transferFocus === focusKey)?.focus({ preventScroll: true });
  transferDrawer.scrollTop = scrollTop;
  transferDrawer.hidden = !transferOpen;
  applyTransferDrawerHeight();
  if (Array.isArray(jobs)) finishTransferRun();
}
function setTransferView(view) {
  transferView = view;
  byId('transfer-tab-live').setAttribute('aria-selected', String(view === 'active'));
  byId('transfer-tab-history').setAttribute('aria-selected', String(view === 'history'));
  byId('transfer-list').hidden = view !== 'active';
  byId('transfer-history').hidden = view !== 'history';
  if (view === 'history') loadTransferHistory().catch(showError);
}
// Reasons the main process gives when a history row cannot be sent again; each has a translated line here.
const transferResendMessages = {
  'no-connection': 'Open the SFTP connection for this transfer, then resend.',
  'local-missing': 'The local file no longer exists.',
  'remote-missing': 'The remote file no longer exists.',
  unsupported: 'This transfer cannot be sent again from history.',
  missing: 'This transfer is no longer in the history.',
};
// Queues the file again with its current contents. On success the drawer opens on the tab the user is on.
// The History tab stays selected; the new row appears there when the transfer is logged (transfer-history-changed).
async function resendTransfer(id) {
  byId('transfer-message').hidden = true;
  try {
    const result = await api['transfer-resend'](id);
    if (result.status === 'blocked') {
      const message = byId('transfer-message');
      message.textContent = t(transferResendMessages[result.reason] || transferResendMessages.unsupported);
      message.hidden = false;
      return;
    }
    showTransferDrawer();
  } catch (error) { showTransferError(error); }
}
let transferHistoryRequest = 0;
async function loadTransferHistory() {
  const request = ++transferHistoryRequest;
  const query = byId('transfer-history-search').value;
  const rows = await api['transfer-history'](query, 300);
  // A slower earlier reload must not replace the rows of a newer one.
  if (request !== transferHistoryRequest) return;
  const list = byId('transfer-history-list');
  const scrollTop = transferDrawer.scrollTop;
  list.replaceChildren(...rows.map(entry => {
    const row = document.createElement('article');
    row.className = 'transfer-history-row';
    row.dataset.state = entry.state;
    const main = document.createElement('div');
    main.className = 'transfer-main';
    const name = document.createElement('strong');
    name.textContent = entry.label || entry.id;
    name.title = name.textContent;
    const route = document.createElement('small');
    route.textContent = entry.error || transferRoute(entry);
    route.classList.toggle('transfer-error', entry.state === 'failed');
    main.append(name, route);
    const meta = document.createElement('div');
    meta.className = 'transfer-metrics';
    meta.textContent = `${t(entry.state)} · ${new Date(entry.finishedAt || entry.createdAt).toLocaleString()}`;
    const actions = document.createElement('div');
    actions.className = 'transfer-actions';
    if (entry.resendable) actions.append(iconButton('refresh', 'Send latest version again', () => resendTransfer(entry.id)));
    row.append(transferStatusIcon(entry.state), main, meta, actions);
    return row;
  }));
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'transfer-empty';
    empty.textContent = t(query.trim() ? 'No matching transfers.' : 'No transfers yet.');
    list.append(empty);
  }
  transferDrawer.scrollTop = scrollTop;
}
// Reloads the history list soon after a change, so a finished transfer appears without reopening the tab.
function refreshTransferHistory(delay = 150) {
  clearTimeout(transferHistoryTimer);
  transferHistoryTimer = setTimeout(() => loadTransferHistory().catch(showError), delay);
}
// Recomputed when the queue or the SFTP connection changes, so the retry button appears once SFTP is connected.
function refreshTransferBanner() {
  const banner = byId('transfer-banner');
  // While the drawer is open it lists these transfers with their own retry and remove buttons, so the banner steps aside.
  if (!transferStartupIds || transferOpen) { banner.hidden = true; return; }
  const remaining = transferJobs.filter(job => transferStartupIds.has(job.id) && ['interrupted', 'failed'].includes(job.state)).length;
  // Once every startup transfer has been retried or removed, the banner never returns during this run.
  if (!remaining) { transferStartupIds = null; banner.hidden = true; return; }
  const sftpReady = [...sessions.values()].some(item => item.mode === 'sftp' && item.ready);
  byId('transfer-banner-text').textContent = `${t('Unfinished transfers')}: ${remaining}` + (sftpReady ? '' : ` · ${t('Reconnect SFTP, then retry.')}`);
  byId('transfer-banner-retry').hidden = !sftpReady;
  banner.hidden = false;
}
function showTransferBanner(jobs) {
  if (transferStartupIds !== undefined) return;
  const ids = jobs.filter(job => ['interrupted', 'failed'].includes(job.state)).map(job => job.id);
  transferStartupIds = ids.length ? new Set(ids) : null;
  refreshTransferBanner();
}
byId('transfer-banner-retry').addEventListener('click', async () => {
  byId('transfer-banner').hidden = true;
  try {
    for (const job of transferJobs.filter(item => ['interrupted', 'failed'].includes(item.state))) await api['transfer-control'](job.id, 'retry');
  } catch (error) { showTransferError(error); }
  showTransferDrawer();
});
byId('transfer-banner-dismiss').addEventListener('click', () => { transferStartupIds = null; byId('transfer-banner').hidden = true; });
byId('transfer-clear-failed').addEventListener('click', async () => {
  for (const job of transferJobs.filter(item => item.state === 'failed')) await runTransferControl('transfer-control', job.id, 'clear');
});
byId('transfer-tab-live').addEventListener('click', () => setTransferView('active'));
byId('transfer-tab-history').addEventListener('click', () => setTransferView('history'));
byId('transfer-history-search').addEventListener('input', () => refreshTransferHistory());
// The queue must be rendered first: the banner counts from the rendered list.
api['transfer-list']().then(jobs => { renderTransferQueue(jobs); showTransferBanner(jobs); }).catch(() => {});
byId('transfer-toggle').addEventListener('click', hideTransferDrawer);
// The transfer panel's height. By default it fits its rows, up to 38% of the workspace. Dragging its top edge, or
// using the arrow keys, sets a height that is saved on this device. A chosen height stays between the minimum and
// 80% of the workspace, and the panel scrolls inside it.
const transferDrawerHeightKey = 'transfer-drawer-height';
const transferDrawerMinHeight = 120;
const transferDrawerResize = byId('transfer-drawer-resize');
let transferDrawerCustomHeight = (() => {
  try { return Number(localStorage.getItem(transferDrawerHeightKey)) || 0; } catch { return 0; }
})();
function transferDrawerMaxHeight() {
  return Math.max(transferDrawerMinHeight, Math.round(workspace.clientHeight * 0.8));
}
function clampTransferDrawerHeight(value) {
  return Math.max(transferDrawerMinHeight, Math.min(transferDrawerMaxHeight(), Math.round(value)));
}
// Applies the current height to the panel, its divider, and the workspace (which lifts the file panes above it).
function applyTransferDrawerHeight() {
  const shown = !transferDrawer.hidden;
  let height = 0;
  if (shown && transferDrawerCustomHeight) {
    height = clampTransferDrawerHeight(transferDrawerCustomHeight);
    transferDrawer.style.height = `${height}px`;
    transferDrawer.style.maxHeight = `${transferDrawerMaxHeight()}px`;
  } else {
    transferDrawer.style.height = '';
    transferDrawer.style.maxHeight = '';
    if (shown) height = Math.min(transferDrawer.scrollHeight || 220, Math.round(workspace.clientHeight * 0.38));
  }
  workspace.style.setProperty('--transfer-drawer-height', `${height}px`);
  transferDrawerResize.hidden = !shown;
  transferDrawerResize.setAttribute('aria-valuemin', String(transferDrawerMinHeight));
  transferDrawerResize.setAttribute('aria-valuemax', String(transferDrawerMaxHeight()));
  transferDrawerResize.setAttribute('aria-valuenow', String(height));
}
function rememberTransferDrawerHeight() {
  try { localStorage.setItem(transferDrawerHeightKey, String(transferDrawerCustomHeight)); } catch {}
}
transferDrawerResize.addEventListener('pointerdown', event => {
  if (event.button === 0) transferDrawerResize.setPointerCapture(event.pointerId);
});
transferDrawerResize.addEventListener('pointermove', event => {
  if (!transferDrawerResize.hasPointerCapture(event.pointerId)) return;
  transferDrawerCustomHeight = clampTransferDrawerHeight(workspace.getBoundingClientRect().bottom - event.clientY);
  applyTransferDrawerHeight();
});
transferDrawerResize.addEventListener('lostpointercapture', rememberTransferDrawerHeight);
transferDrawerResize.addEventListener('keydown', event => {
  if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
  event.preventDefault();
  transferDrawerCustomHeight = clampTransferDrawerHeight(transferDrawer.getBoundingClientRect().height + (event.key === 'ArrowUp' ? 24 : -24));
  applyTransferDrawerHeight();
  rememberTransferDrawerHeight();
});
// The limits depend on the window size, so the panel is fitted again when the window changes.
window.addEventListener('resize', () => { if (!transferDrawer.hidden) applyTransferDrawerHeight(); });
const workspaceDialog = byId('workspaces-dialog');
const workspaceForm = byId('workspace-form');
const workspaceMessage = byId('workspace-message');
// A tab group name for tabs opened now: the base name, or the base with a number when an open group already has it.
function newTabGroupName(base) {
  const names = new Set(tabRecords.map(tab => tab.group));
  const stem = base.trim().slice(0, 34);
  let name = stem;
  for (let i = 2; names.has(name); i++) name = `${stem} ${i}`;
  return name;
}
// Opening a saved workspace puts all of its tabs into one tab group named after the workspace, so the tabs open together.
// That group stays linked to the workspace. Duplicate Tab passes keepGroups to keep the source tab's group and its link.
function restoreWorkspace(saved, { keepGroups = false } = {}) {
  if (saved.id) cacheSavedWorkspace(saved);
  const group = keepGroups ? '' : newTabGroupName(saved.name);
  const alreadyOpen = new Set(tabRecords);
  const wsColor = savedWorkspaceColor(saved);
  let layout = saved.panes;
  if (!layout) {
    layout = saved.tabs.map(({ group }, tree) => ({ group, tree }));
    if (Number.isInteger(saved.pinned) && Number.isInteger(saved.active) && saved.pinned !== saved.active) {
      layout[saved.active].tree = { axis: 'row', ratio: saved.ratio, first: saved.pinned, second: saved.active };
      layout.splice(saved.pinned, 1);
    }
  }
  const ids = [];
  for (const entry of layout) {
    let first = entry.tree;
    while (typeof first !== 'number') first = first.first;
    const tab = saved.tabs[first];
    // A saved workspace's color applies to its open tabs. Older workspaces without a color open as before.
    // A manual tab color survives only when it differs from the workspace color; otherwise the tab inherits it.
    const entryGroupColor = validColor(entry.groupColor || '');
    const groupColor = keepGroups ? (entryGroupColor || wsColor) : (wsColor || entryGroupColor);
    const rawEntryColor = typeof entry.color === 'string' ? entry.color.trim() : '';
    const entryColorValid = validColor(rawEntryColor);
    // Only an explicit manual override (colorOverride) survives, and only when it differs from the workspace color.
    // Legacy pre-1.1.33 panes inherit the workspace color so all tabs unify instead of keeping stale tints.
    const manualColor = entryColorValid && (keepGroups
      ? true
      : entry.colorOverride === true && entryColorValid !== groupColor)
      ? rawEntryColor : '';
    const record = makeTab(tab.input, tab.mode, keepGroups
      ? { ...entry, groupColor, color: manualColor }
      : { ...entry, group, groupColor, color: manualColor });
    record.localRatio = entry.localRatio;
    record.localSplit = entry.localSplit;
    function onlySftp(tree) {
      return typeof tree === 'number' ? saved.tabs[tree].mode === 'sftp' : onlySftp(tree.first) && onlySftp(tree.second);
    }
    const sharedFiles = onlySftp(entry.tree);
    function decode(tree) {
      if (typeof tree !== 'number') return makeSplit(decode(tree.first), decode(tree.second), tree.axis, tree.ratio);
      const leaf = saved.tabs[tree];
      const id = start(leaf.input, leaf.mode, { ...leaf, tabRecord: record, deferActivation: true, standaloneFiles: !sharedFiles });
      ids[tree] = id;
      return sessions.get(id).pane;
    }
    const content = decode(entry.tree);
    (record.fileLayout?.remotesRoot || record.root).replaceChildren(content);
    record.focus = ids[entry.focus] || record.focus;
  }
  if (saved.id && !keepGroups && layout.length) {
    groupWorkspaceIds.set(group, saved.id);
    syncLinkedWorkspaceColors();
  }
  renderTabs();
  activate(ids[saved.active] || ids.filter(Boolean).at(-1));
  // A workspace opened from the list (it has an id) sets this window's auto-update target. Duplicate Tab has none.
  if (saved.id) bindAutoUpdate(saved, alreadyOpen);
}

// Auto-update: a window that opens a workspace with auto-update on keeps that workspace in step with its own tabs.
// Tabs already open when the workspace was opened are never saved into it. A save waits while a tab is still connecting,
// and for a few seconds after that, so a folder the connection reports does not replace the saved one. A change must
// hold for one more tick before it is saved, which keeps a burst of edits to one save.
const autoUpdateInterval = 1000;
const autoUpdateSettleMs = 5000;
let autoUpdateTarget = null; // { id, excluded: Set of tab records this window does not save }
let autoUpdateTimer = null;
let autoUpdateSaved = null; // signature of the state last saved, or taken as the baseline when the window bound
let autoUpdateStructure = null; // the same state without folder paths, as of the last save or baseline
let autoUpdateCandidate = null; // a changed signature waiting for one more tick
let autoUpdateSettleAt = 0;
let autoUpdateBusy = false;
let autoUpdateAttempt = 0;
// Opening a workspace binds this window to it only when the workspace has auto-update on. Any other workspace unbinds,
// so tabs from two workspaces never end up in one saved workspace.
async function bindAutoUpdate(saved, excluded) {
  const attempt = ++autoUpdateAttempt;
  // Opening the workspace this window already keeps up to date again keeps the binding. The new copy's tabs then count as
  // tabs added to this window, so they are saved too instead of silently dropping out of the workspace.
  if (saved.autoUpdate && autoUpdateTarget?.id === saved.id) return;
  unbindAutoUpdate();
  if (!saved.autoUpdate) return;
  let claimed = false;
  try { claimed = await api['claim-workspace-auto-update'](saved.id); } catch { claimed = false; }
  if (attempt !== autoUpdateAttempt) {
    if (claimed) api['release-workspace-auto-update'](saved.id).catch(() => {});
    return;
  }
  if (!claimed) {
    showError(new Error(t('Another window is already auto-updating this workspace.')));
    return;
  }
  // The baseline is the window as it stands when it binds, before its connections report anything. Changes made after
  // that are the user's, and they are saved. Only folder paths that a connection reports while it settles are not.
  autoUpdateTarget = { id: saved.id, excluded };
  const baseline = autoUpdateState(autoUpdateTarget);
  autoUpdateSaved = baseline?.signature ?? null;
  autoUpdateStructure = baseline?.structure ?? null;
  autoUpdateCandidate = null;
  autoUpdateSettleAt = Date.now() + autoUpdateSettleMs;
  autoUpdateTimer = setInterval(autoUpdateTick, autoUpdateInterval);
}
function unbindAutoUpdate() {
  clearInterval(autoUpdateTimer);
  autoUpdateTimer = null;
  if (autoUpdateTarget) api['release-workspace-auto-update'](autoUpdateTarget.id).catch(() => {});
  autoUpdateTarget = null;
  autoUpdateSaved = null;
  autoUpdateStructure = null;
  autoUpdateCandidate = null;
}
// The window's non-agent tabs that this window saves, in the shape a saved workspace stores. `structure` is the same
// state without folder paths (the connection's paths, and the local folders of a split), so a settling connection can be
// told apart from a change the user made.
function autoUpdateState(target) {
  const records = tabRecords.filter(tab => !tab.agent && !target.excluded.has(tab));
  if (!records.length) return null;
  const { entries, layout } = captureWorkspace(new Set(records.map(tab => tab.element)));
  return {
    records,
    entries,
    layout,
    signature: JSON.stringify({ entries, layout }),
    structure: JSON.stringify({
      entries: entries.map(({ local, remote, ...rest }) => rest),
      layout: { ...layout, panes: layout.panes?.map(({ localSplit, ...rest }) => rest) },
    }),
  };
}
function autoUpdateTick() {
  const target = autoUpdateTarget;
  if (!target || autoUpdateBusy) return;
  const state = autoUpdateState(target);
  if (!state) return;
  const connecting = [...sessions.values()].some(session => !session.agent && !session.ready && !session.closed && state.records.includes(session.tabRecord));
  if (connecting) {
    autoUpdateSettleAt = Date.now() + autoUpdateSettleMs;
    autoUpdateCandidate = null;
    return;
  }
  if (autoUpdateSaved === null) {
    autoUpdateSaved = state.signature;
    autoUpdateStructure = state.structure;
    autoUpdateCandidate = null;
    return;
  }
  if (state.signature === autoUpdateSaved) {
    autoUpdateCandidate = null;
    return;
  }
  // While a connection settles, a folder it reports is not the user's change: take it as the new baseline. Any other
  // change, such as a tab added right after turning auto-update on, is saved like the rest.
  if (Date.now() < autoUpdateSettleAt && state.structure === autoUpdateStructure) {
    autoUpdateSaved = state.signature;
    autoUpdateCandidate = null;
    return;
  }
  if (state.signature !== autoUpdateCandidate) {
    autoUpdateCandidate = state.signature;
    return;
  }
  autoUpdateBusy = true;
  api['autosave-workspace'](target.id, state.entries, state.layout).then(updated => {
    if (autoUpdateTarget !== target) return;
    // null means the workspace was removed, or this window no longer holds its auto-update.
    if (!updated) unbindAutoUpdate();
    else {
      if (updated.id && updated.name) cacheSavedWorkspace(updated);
      refreshSidebarWorkspaces().then(() => syncLinkedWorkspaceColors()).catch(() => {});
    }
  }).catch(error => {
    if (autoUpdateTarget === target) showError(error);
  }).finally(() => {
    autoUpdateBusy = false;
    if (autoUpdateTarget === target) {
      autoUpdateSaved = state.signature;
      autoUpdateStructure = state.structure;
      autoUpdateCandidate = null;
    }
  });
}
async function setWorkspaceColor(saved, color) {
  const normalized = validColor(color);
  const cached = savedWorkspaceList.find(item => item.id === saved.id);
  const previous = structuredClone(cached || saved);
  const members = tabRecords.filter(tab => groupWorkspaceIds.get(tab.group) === saved.id)
    .map(tab => ({ tab, groupColor: tab.groupColor, color: tab.color }));
  updateSavedWorkspaceColor(saved.id, normalized, saved.name);
  syncLinkedWorkspaceColors({ workspaceId: saved.id, forceResetOverrides: true });
  try {
    await api['set-workspace-color'](saved.id, normalized);
  } catch (error) {
    updateSavedWorkspaceColor(saved.id, savedWorkspaceColor(previous), saved.name);
    const index = savedWorkspaceList.findIndex(item => item.id === saved.id);
    if (index >= 0) savedWorkspaceList.splice(index, 1, ...(cached ? [previous] : []));
    for (const { tab, groupColor, color } of members) {
      tab.groupColor = groupColor;
      tab.color = color;
      syncTabColor(tab);
    }
    renderTabs();
    showError(error);
    return;
  }
  await refreshWorkspaceLists().catch(showError);
}
async function setWorkspaceAutoUpdate(saved, enabled) {
  try {
    await api['set-workspace-auto-update'](saved.id, enabled);
    if (!enabled && autoUpdateTarget?.id === saved.id) unbindAutoUpdate();
    await refreshWorkspaceLists();
  } catch (error) { showError(error); }
}

let workspaceTabChoices = [];
function renderWorkspaceTabChoices() {
  const list = byId('workspace-tabs');
  list.replaceChildren();
  workspaceTabChoices = tabRecords.filter(tab => !tab.agent);
  const groups = new Map();
  for (const [index, tab] of workspaceTabChoices.entries()) {
    const name = tab.group || '';
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push({ index, tab });
  }
  for (const [groupName, entries] of groups) {
    const container = document.createElement(groupName ? 'fieldset' : 'div');
    container.className = groupName ? 'workspace-group-choice' : 'workspace-ungrouped-choice';
    if (groupName) {
      const legend = document.createElement('legend');
      const groupCheck = document.createElement('input');
      groupCheck.type = 'checkbox';
      groupCheck.name = 'tab-group';
      groupCheck.value = encodeURIComponent(groupName);
      const label = document.createElement('label');
      label.className = 'check';
      label.append(groupCheck, t('Entire workspace') + ': ' + groupName);
      legend.append(label);
      container.append(legend);
    }
    for (const { index, tab } of entries) {
      const label = document.createElement('label');
      label.className = 'check';
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.name = 'tab';
      check.value = String(index);
      check.checked = sessions.get(active)?.tabRecord === tab;
      label.append(check, (tab.name || tab.label) + ' · ' + tab.mode.toUpperCase());
      container.append(label);
    }
    list.append(container);
  }
  if (!list.childElementCount) list.textContent = t('No tabs open');
  byId('save-workspace-layout').disabled = !workspaceTabChoices.length;
}

// Workspace folders work like bookmark folders: a folder holds saved workspaces, and the top level holds the rest.
// A folder is listed even when it is empty. Its collapse state has its own key, so it never shares one with a bookmark folder.
const workspaceFolderKey = name => 'workspace-folder:' + name;
async function refreshWorkspaceLists() {
  await renderWorkspaces();
  await refreshSidebarWorkspaces();
}
async function renderWorkspaces(list = byId('workspace-list')) {
  const sidebar = list.id === 'sidebar-workspace-list';
  const query = sidebar ? byId('workspace-search').value.trim().toLowerCase() : '';
  const [allWorkspaces, folderNames] = await Promise.all([api.workspaces(), api['workspace-folders']()]);
  savedWorkspaceList = Array.isArray(allWorkspaces) ? allWorkspaces.map(item => ({ ...item })) : [];
  savedWorkspacesLoaded = true;
  const savedWorkspaces = orderedItems(allWorkspaces, 'workspaces', item => item.id);
  const filtered = savedWorkspaces.filter(saved => !query || saved.name.toLowerCase().includes(query));
  const groups = new Map(folderNames.map(name => [name, []]));
  const root = [];
  for (const saved of filtered) {
    if (!saved.folder) root.push(saved);
    else {
      if (!groups.has(saved.folder)) groups.set(saved.folder, []);
      groups.get(saved.folder).push(saved);
    }
  }
  const nodes = [...groups]
    .filter(([name, entries]) => !query || entries.length || name.toLowerCase().includes(query))
    .map(([name, entries]) => workspaceFolderSection(name, entries, list, Boolean(query), savedWorkspaces, folderNames));
  nodes.push(...root.map(saved => workspaceRow(saved, list, savedWorkspaces, folderNames)));
  if (!nodes.length) {
    const empty = document.createElement('p');
    empty.className = sidebar ? 'empty-hosts' : 'file-empty';
    empty.textContent = query ? t('No matching workspaces') : t('No saved workspaces');
    nodes.push(empty);
  }
  list.replaceChildren(...nodes);
  if (sidebar) renderOpenWorkspaceRows();
}
// "Set Workspace" groups live tabs without persisting or syncing the layout.
function renderOpenWorkspaceRows(groups = openTabGroups()) {
  const list = byId('sidebar-workspace-list');
  const query = byId('workspace-search').value.trim().toLowerCase();
  const rows = [];
  for (const [name, entries] of groups) {
    if (!name || groupWorkspaceIds.has(name) || !name.toLowerCase().includes(query)) continue;
    const row = document.createElement('div');
    row.className = 'bookmark-row workspace-sidebar-row open-workspace-row';
    const title = button(name, () => {
      const tabRecord = workspaceTabs(name)[0];
      if (tabRecord) chooseSessionSwitcher({ tabRecord, sessionId: tabRecord.focus });
    });
    title.className = 'host';
    const detail = document.createElement('small');
    detail.textContent = t('Open · Not saved');
    title.append(detail);
    row.append(title);
    if (entries.some(tab => !tab.agent)) {
      const save = button(t('Save'), () => saveGroupWorkspace(name, workspaceTabs(name)).catch(showError));
      save.title = t('Save Workspace');
      row.append(save);
    }
    rows.push(row);
  }
  for (const old of list.querySelectorAll('.open-workspace-row')) old.remove();
  list.prepend(...rows);
  const empty = list.querySelector('.empty-hosts');
  if (empty) empty.hidden = rows.length > 0;
}
function workspaceRow(saved, list, savedWorkspaces, folderNames) {
  const sidebar = list.id === 'sidebar-workspace-list';
  const row = document.createElement('div');
  row.className = sidebar ? 'bookmark-row workspace-sidebar-row' : 'snippet-row workspace-manager-row';
  row.dataset.workspaceId = saved.id || '';
  const rowColor = savedWorkspaceColor(saved);
  if (rowColor) {
    row.dataset.color = rowColor;
    row.style.setProperty('--workspace-color', rowColor);
  }
  const count = saved.panes?.length ?? saved.tabs.length;
  const title = button(saved.name, () => {
    if (!sidebar) workspaceDialog.close();
    restoreWorkspace(saved);
  });
  title.className = 'host';
  const detail = document.createElement('small');
  detail.textContent = count + (count === 1 ? ' tab' : ' tabs') + (saved.autoUpdate ? ' · ' + t('Auto-update on') : '');
  title.append(detail);
  row.append(title);
  const menu = () => chooseMenu([
    [t('Open Workspace'), () => {
      if (!sidebar) workspaceDialog.close();
      restoreWorkspace(saved);
    }],
    [t('Update with Open Tabs…'), async () => {
      const chosen = await pickUpdateTabs(saved);
      if (chosen && await updateWorkspace(saved, chosen, { confirmed: true }) && !sidebar) workspaceMessage.textContent = t('Workspace updated');
    }, tabRecords.some(tab => !tab.agent)],
    [saved.autoUpdate ? t('Turn Off Auto-Update') : t('Turn On Auto-Update'), () => setWorkspaceAutoUpdate(saved, !saved.autoUpdate)],
    // A saved workspace stores #rrggbb only, so a preset name is saved as its hex; Default saves '' (no color).
    [t('Workspace Color…'), tabColorAction(saved.color || '', t('Workspace Color'), color => setWorkspaceColor(saved, validColor(color)))],
    [t('Rename Workspace…'), async () => {
      const name = await askName(saved.name, 'Rename workspace');
      if (name === undefined) return;
      await api['rename-workspace'](saved.id, name);
      await refreshWorkspaceLists();
    }],
    null,
    [t('Move to Top Level'), () => moveWorkspace(saved.id, ''), Boolean(saved.folder)],
    ...folderNames.map(folder => ['Move to ' + folder, () => moveWorkspace(saved.id, folder), folder !== saved.folder]),
    null,
    [t('Delete Workspace'), async () => {
      if (!await api['confirm-remove-workspace'](saved.id)) return;
      await refreshWorkspaceLists();
    }],
  ]).catch(error => { sidebar ? showError(error) : workspaceMessage.textContent = error.message; });
  row.addEventListener('contextmenu', event => { event.preventDefault(); menu(); });
  bindOrderedRow(row, 'workspaces', saved.id, () => savedWorkspaces, () => renderWorkspaces(list), saved.folder || '');
  return row;
}
function workspaceFolderSection(name, entries, list, searching, savedWorkspaces, folderNames) {
  const key = workspaceFolderKey(name);
  const folder = document.createElement('section');
  folder.className = 'bookmark-folder workspace-folder';
  const header = document.createElement('div');
  header.className = 'bookmark-folder-heading';
  const children = document.createElement('div');
  children.className = 'bookmark-folder-items';
  children.hidden = !searching && collapsedFolders.has(key);
  const toggle = button(t(''), () => {
    children.hidden = !children.hidden;
    if (children.hidden) collapsedFolders.add(key);
    else collapsedFolders.delete(key);
    toggle.setAttribute('aria-expanded', String(!children.hidden));
  });
  const title = document.createElement('span');
  title.textContent = name;
  toggle.append(icon('chevron'), icon('folder'), title);
  toggle.title = name;
  toggle.setAttribute('aria-expanded', String(!children.hidden));
  const menu = () => chooseMenu([
    [t('Rename Folder…'), () => editWorkspaceFolder(name)],
    [t('Remove Folder'), async () => {
      await api['remove-workspace-folder'](name);
      collapsedFolders.delete(key);
      await refreshWorkspaceLists();
    }],
  ]).catch(showError);
  header.append(toggle);
  header.addEventListener('contextmenu', event => { event.preventDefault(); menu(); });
  // A workspace dragged onto the folder, or onto its open contents, moves into it. Rows of this folder keep their own drop.
  folder.addEventListener('dragover', event => {
    if (draggedOrder?.key !== 'workspaces' || draggedOrder.group === name) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    header.classList.add('order-drop-target');
  });
  folder.addEventListener('dragleave', event => {
    if (!(event.relatedTarget instanceof Node) || !folder.contains(event.relatedTarget)) header.classList.remove('order-drop-target');
  });
  folder.addEventListener('drop', event => {
    if (draggedOrder?.key !== 'workspaces' || draggedOrder.group === name) return;
    event.preventDefault();
    const id = draggedOrder.id;
    draggedOrder = undefined;
    header.classList.remove('order-drop-target');
    moveWorkspace(id, name);
  });
  children.append(...entries.map(saved => workspaceRow(saved, list, savedWorkspaces, folderNames)));
  folder.append(header, children);
  return folder;
}
// Moves a saved workspace into `folder`, or to the top level when `folder` is ''. A folder that receives it opens.
async function moveWorkspace(id, folder) {
  try {
    await api['move-workspace'](id, folder);
    if (folder) collapsedFolders.delete(workspaceFolderKey(folder));
    await refreshWorkspaceLists();
  } catch (error) { showError(error); }
}
async function editWorkspaceFolder(previous) {
  const name = await askName(previous || '', previous ? t('Rename folder') : t('New workspace folder'));
  if (name === undefined) return;
  try {
    await api['save-workspace-folder'](name, previous);
    if (previous && collapsedFolders.delete(workspaceFolderKey(previous))) collapsedFolders.add(workspaceFolderKey(name.trim()));
    await refreshWorkspaceLists();
  } catch (error) { showError(error); }
}
// Dropping a workspace on the list outside any folder puts it at the top level.
for (const list of [byId('workspace-list'), byId('sidebar-workspace-list')]) {
  list.addEventListener('dragover', event => {
    if (event.target instanceof Element && event.target.closest('.bookmark-folder')) return;
    if (draggedOrder?.key !== 'workspaces' || !draggedOrder.group) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  });
  list.addEventListener('drop', event => {
    if (event.target instanceof Element && event.target.closest('.bookmark-folder')) return;
    if (draggedOrder?.key !== 'workspaces' || !draggedOrder.group) return;
    event.preventDefault();
    const id = draggedOrder.id;
    draggedOrder = undefined;
    moveWorkspace(id, '');
  });
}
byId('sidebar-add-workspace-folder').addEventListener('click', () => editWorkspaceFolder());
byId('add-workspace-folder').addEventListener('click', () => editWorkspaceFolder());
async function refreshSidebarWorkspaces() {
  await renderWorkspaces(byId('sidebar-workspace-list'));
}
byId('workspace-search').addEventListener('input', refreshSidebarWorkspaces);
async function openWorkspaceManager() {
  try {
    await renderWorkspaces();
    renderWorkspaceTabChoices();
    workspaceMessage.textContent = '';
    if (!workspaceDialog.open) workspaceDialog.showModal();
  } catch (error) { showError(error); }
}
byId('rail-workspaces').addEventListener('click', openWorkspaceManager);
byId('save-workspace-shortcut').addEventListener('click', openWorkspaceManager);
byId('close-workspaces').addEventListener('click', () => workspaceDialog.close());
const guideDialog = byId('guide-dialog');
const guideTopics = [
  ['Connect', 'Use + or ⌘N to enter a host. Choose SSH for a terminal or SFTP for file transfer. Select an OpenSSH alias to inherit its hostname, user, port, and identity.'],
  ['OpenSSH config', 'Use Edit directives to manage global options and Host sections in the app. Match sections are preserved. If a server offers a legacy key exchange, use Configure SSH and add the suggested KEX to that host only.'],
  ['SFTP files', 'Local files are on the left and remote files are on the right. Drag files between panels to transfer. Use the grip in a remote panel toolbar to move that panel within the same tab. Shift selects a range; ⌘ toggles individual items. Right-click files for actions. Remote-to-remote copies work between remote panels in the same tab.'],
  ['File navigation', 'Use the star to save the current folder and the bookmark button to open saved paths. Local favorites are shared across local panels; remote favorites are saved per server account (host, port and user) on this Mac and shared by every bookmark, window and workspace that connects to it. Use the clock for recent paths. Mouse Back and Forward navigate visited paths. Right-click any file or folder and choose Copy Path to copy its full path.'],
  ['Transfer queue and folder compare', 'Open Compare folders from a remote pane to compare the current folders. Select files and queue them for transfer. The Transfers drawer shows progress with pause, cancel, and retry controls. Reconnect this SFTP session before retrying interrupted work.'],
  ['Tabs and splits', 'Drag tabs to reorder, put them in a workspace, or drop a terminal on an edge to split. Right-click a tab to rename it, set its tab color, duplicate it, put it in a workspace, or close it. Right-click a workspace name to rename it or set its separate workspace color. ⌘D splits right; ⌘⇧D splits down.'],
  ['Workspaces', 'Save selected open tabs or entire open workspaces, including split layout and SFTP paths. Opening a workspace adds its tabs as one open workspace named after it, and keeps current sessions open. That open workspace stays linked to the saved one: right-click it to update the saved workspace with its tabs, or to save an unsaved open workspace as a new one. Organize saved workspaces into folders: right-click a folder to rename or remove it, drag a workspace onto a folder, or right-click a workspace and choose Move to. To update a saved workspace, right-click it and choose Update with Open Tabs, or save the selected tabs under its existing name. Restored connections authenticate again. Right-click a saved workspace to rename or delete it.'],
  ['Workspace auto-update', 'Turn on Auto-Update from a saved workspace\'s right-click menu. A window that opens an auto-update workspace saves its tabs to it after a short pause: tabs you add, close or move, and folder changes. Tabs that were already open are not saved into it. Saving waits while a tab is still connecting, and only one window can auto-update a workspace at a time.'],
  ['PAM authentication', 'Keyboard-interactive questions appear in the session. Save reusable answers after a successful login, or create global exact-match and regular-expression rules in Preferences → Authentication. Saved values are plain text in the local profile file. Turn off automatic sending if you want to review answers first.'],
  ['Terminal triggers', 'Select recent terminal output and right-click to create a trigger. Choose notify, ask for input in the matching pane, or send a saved response when new output matches. Saved responses can contain multiple lines; each line is sent with Return. Enable or disable rules in the manager beside Snippets.'],
  ['Snippets and search', '⌘P opens snippets; choose one to paste it into the focused terminal. ⌘F searches terminal output. Return moves to the next match and Shift+Return moves to the previous match.'],
  ['Preferences and shortcuts', 'Open Preferences with ⌘,. Choose installed terminal fonts, theme, transparency, and scrollback behavior. ⌘+ and ⌘− adjust terminal text; ⌘0 resets its size. Preferences → Shortcuts lists available key bindings.'],
];
// Split only at sentence ends followed by a capital, CJK/Hangul letter or ⌘, so abbreviations like "e.g. lower" stay intact.
const guideSentenceBreak = /(?<=[.!?。！？])\s+(?=[^\s\p{Ll}])/u;
let guideSections = [];
let guideEmpty;
function buildGuide() {
  guideSections = guideTopics.map(([heading, copy]) => {
    const section = document.createElement('section');
    section.className = 'guide-section';
    const title = document.createElement('h3');
    title.textContent = t(heading);
    const body = document.createElement('p');
    const sentences = t(copy).split(guideSentenceBreak);
    body.replaceChildren(...sentences.flatMap((sentence, index) =>
      index < sentences.length - 1 ? [document.createTextNode(sentence), document.createElement('br')] : [document.createTextNode(sentence)]));
    section.append(title, body);
    section.dataset.search = (title.textContent + ' ' + body.textContent).toLocaleLowerCase();
    return section;
  });
  guideEmpty = document.createElement('p');
  guideEmpty.className = 'empty-hosts';
  guideEmpty.setAttribute('role', 'status');
  guideEmpty.textContent = t('No guide results');
  byId('guide-sections').replaceChildren(...guideSections, guideEmpty);
}
// Search only toggles visibility; the sections are built once per open.
function filterGuide() {
  const query = byId('guide-search').value.trim().toLocaleLowerCase();
  for (const section of guideSections) section.hidden = Boolean(query) && !section.dataset.search.includes(query);
  guideEmpty.hidden = guideSections.some(section => !section.hidden);
}
byId('rail-guide').addEventListener('click', () => {
  byId('guide-search').value = '';
  buildGuide();
  filterGuide();
  if (!guideDialog.open) guideDialog.showModal();
  byId('guide-search').focus();
});
byId('guide-search').addEventListener('input', filterGuide);
byId('close-guide').addEventListener('click', () => guideDialog.close());
// Serializes the chosen tab elements (in tab-strip order) with their split trees, folders and focused panes.
function captureWorkspace(chosen) {
  const entries = [];
  const indices = new Map();
  let activeIndex = null;
  function encode(node) {
    if (node.axis) return {
      axis: node.axis, ratio: node.ratio,
      first: encode(node.firstElementChild), second: encode(node.lastElementChild),
    };
    const session = sessions.get(node.dataset.session);
    const { mode, input, localDirectory, remoteDirectory } = session;
    const index = entries.length;
    indices.set(session.id, index);
    entries.push({ mode, input, local: session.fileLayout?.local?.directory ?? localDirectory, remote: session.restoredRemote ?? remoteDirectory });
    if (session.id === active) activeIndex = index;
    return index;
  }
  const visibleTabs = new Map(tabRecords.map(tab => [tab.element, tab]));
  const panes = [...tabGroups.querySelectorAll('.tab')].filter(element => chosen.has(element)).map(element => {
    const { name, group, color, root, focus, fileLayout, groupColor } = visibleTabs.get(element);
    const tree = encode((fileLayout?.remotesRoot || root).firstElementChild);
    // The saved workspace color is resolved through its linked workspace/group first, so a cleared workspace color is
    // captured as empty and clears the saved color instead of preserving an old one.
    const resolvedGroupColor = resolveGroupColor(group) || validColor(groupColor);
    const manualColor = validColor(color) ? color : '';
    return { name, group, groupColor: resolvedGroupColor, color: manualColor, ...(manualColor ? { colorOverride: true } : {}), tree, focus: indices.get(focus), localRatio: fileLayout?.localRatio, localSplit: fileLayout?.localSplitState?.() };
  });
  // The workspace's color is the first chosen tab's group color that has one. Saving or updating keeps it with the workspace.
  const color = panes.map(pane => validColor(pane.groupColor)).find(Boolean) || '';
  return { entries, layout: { active: activeIndex, panes, ...(color && { color }) } };
}
// Overwrites a saved workspace with the chosen open tabs. Callers that already confirmed pass { confirmed: true }.
// Otherwise the main process asks first.
async function updateWorkspace(saved, chosen, options = {}) {
  if (!chosen.size) throw Error(t('No tabs open'));
  const { entries, layout } = captureWorkspace(chosen);
  const updated = await api['update-workspace'](saved.id, entries, layout, options);
  if (!updated) return false;
  if (updated.id && updated.name) cacheSavedWorkspace(updated);
  await renderWorkspaces();
  await refreshSidebarWorkspaces();
  return updated;
}
// Groups, links and colors the open tabs chosen in the Workspace Manager as a saved workspace.
function linkSavedWorkspaceToChosenTabs(saved, chosen) {
  if (!saved?.id || !saved?.name) return;
  cacheSavedWorkspace(saved);
  const wsColor = savedWorkspaceColor(saved);
  groupWorkspaceIds.set(saved.name, saved.id);
  for (const tab of tabRecords) {
    if (!chosen.has(tab.element)) continue;
    assignTabToWorkspace(tab, saved.name, wsColor);
  }
  renderTabs();
}
// The remote folders that a tab's SFTP panes show, joined for display. Empty for terminal-only tabs.
function tabFolder(tab) {
  const folders = new Set();
  for (const pane of (tab.fileLayout?.remotesRoot || tab.root).querySelectorAll('[data-session]')) {
    const folder = sessions.get(pane.dataset.session)?.remoteDirectory;
    if (folder) folders.add(folder);
  }
  return [...folders].join(' · ');
}
// Lets the user choose which open tabs a saved workspace keeps. Every open tab starts selected, and at least one must stay selected.
// Resolves to the chosen tab elements, or null when the dialog is cancelled.
function pickUpdateTabs(saved) {
  const tabs = tabRecords.filter(tab => !tab.agent);
  const selected = new Set(tabs);
  return new Promise(resolve => {
    let chosen = null;
    const dialog = document.createElement('dialog');
    dialog.className = 'workspace-update-dialog';
    dialog.dataset.blocking = '';
    dialog.setAttribute('aria-labelledby', 'workspace-update-title');
    const form = document.createElement('form');
    form.method = 'dialog';
    const title = document.createElement('h3');
    title.id = 'workspace-update-title';
    title.textContent = t('Update Workspace');
    const target = document.createElement('p');
    target.className = 'workspace-update-name';
    target.textContent = saved.name;
    const list = document.createElement('div');
    list.className = 'workspace-update-list';
    const status = document.createElement('p');
    status.className = 'workspace-update-status';
    status.setAttribute('role', 'status');
    const apply = button(t('Update'), () => { chosen = new Set([...selected].map(tab => tab.element)); dialog.close(); });
    apply.className = 'primary';
    const checks = [];
    const groupBoxes = [];
    function makeCheck(text, detail = '') {
      const row = document.createElement('label');
      row.className = 'check';
      const input = document.createElement('input');
      input.type = 'checkbox';
      const body = document.createElement('span');
      body.className = 'workspace-update-text';
      body.append(text);
      if (detail) {
        const path = document.createElement('small');
        path.className = 'workspace-update-path';
        path.textContent = detail;
        body.append(path);
      }
      row.append(input, body);
      return { row, input };
    }
    function refresh() {
      for (const { tab, input } of checks) input.checked = selected.has(tab);
      for (const { input, members } of groupBoxes) {
        const picked = members.filter(tab => selected.has(tab)).length;
        input.checked = picked === members.length;
        input.indeterminate = picked > 0 && picked < members.length;
      }
      status.textContent = t('Selected tabs') + ': ' + selected.size + ' / ' + tabs.length;
      apply.disabled = !selected.size;
    }
    const groups = new Map();
    for (const tab of tabs) {
      const key = tab.group || '';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(tab);
    }
    for (const [groupName, members] of groups) {
      const container = document.createElement('div');
      container.className = groupName ? 'workspace-update-group' : 'workspace-update-ungrouped';
      if (groupName) {
        const { row, input } = makeCheck(t('Entire group') + ': ' + groupName);
        input.addEventListener('change', () => {
          for (const tab of members) {
            if (input.checked) selected.add(tab);
            else selected.delete(tab);
          }
          refresh();
        });
        groupBoxes.push({ input, members });
        container.append(row);
      }
      for (const tab of members) {
        const { row, input } = makeCheck((tab.name || tab.label) + ' · ' + tab.mode.toUpperCase(), tabFolder(tab));
        input.addEventListener('change', () => {
          if (input.checked) selected.add(tab);
          else selected.delete(tab);
          refresh();
        });
        checks.push({ tab, input });
        container.append(row);
      }
      list.append(container);
    }
    if (!tabs.length) list.textContent = t('No tabs open');
    const actions = document.createElement('div');
    actions.className = 'workspace-update-actions';
    actions.append(button(t('Cancel'), () => dialog.close()), apply);
    form.append(title, target, list, status, actions);
    dialog.append(form);
    dialog.addEventListener('close', () => { dialog.remove(); resolve(chosen); }, { once: true });
    document.body.append(dialog);
    refresh();
    dialog.showModal();
  });
}
// A tab group and a saved workspace are the same thing to the user. From a group, save its non-agent tabs as a new workspace,
// or update the workspace the group is linked to. A linked workspace that no longer exists is saved again as a new one.
async function saveGroupWorkspace(name, entries) {
  const chosen = new Set(entries.filter(tab => !tab.agent).map(tab => tab.element));
  if (!chosen.size) throw Error(t('No tabs open'));
  const linkedId = groupWorkspaceIds.get(name);
  const linked = linkedId ? (await api.workspaces()).find(item => item.id === linkedId) : null;
  if (linked) {
    await updateWorkspace(linked, chosen);
    return;
  }
  groupWorkspaceIds.delete(name);
  const title = await askName(name, t('Save Workspace'));
  if (title === undefined || !title.trim()) return;
  const { entries: tabEntries, layout } = captureWorkspace(chosen);
  const saved = await api['save-workspace'](title.trim(), tabEntries, layout);
  cacheSavedWorkspace(saved);
  groupWorkspaceIds.set(name, saved.id);
  renderTabs();
  await refreshWorkspaceLists();
}
workspaceForm.addEventListener('submit', async event => {
  event.preventDefault();
  const data = new FormData(workspaceForm);
  const name = data.get('name');
  const chosen = new Set(data.getAll('tab').map(index => workspaceTabChoices[Number(index)]?.element));
  for (const value of data.getAll('tab-group')) {
    const group = decodeURIComponent(value);
    for (const tab of workspaceTabChoices) if (tab.group === group) chosen.add(tab.element);
  }
  if (!chosen.size) {
    workspaceMessage.textContent = t('Select at least one tab.');
    return;
  }
  const controls = [...workspaceForm.querySelectorAll('button')];
  for (const control of controls) control.disabled = true;
  try {
    // Saving under an existing name updates that workspace with the selected tabs instead of failing.
    const key = String(name || '').trim().toLowerCase();
    const existing = key && (await api.workspaces()).find(item => item.name.toLowerCase() === key);
    if (existing) {
      const updated = await updateWorkspace(existing, chosen);
      if (updated) {
        linkSavedWorkspaceToChosenTabs(updated, chosen);
        await refreshWorkspaceLists();
        workspaceForm.elements.name.value = '';
        workspaceMessage.textContent = t('Workspace updated');
      }
      return;
    }
    const { entries, layout } = captureWorkspace(chosen);
    const saved = await api['save-workspace'](name, entries, layout);
    linkSavedWorkspaceToChosenTabs(saved, chosen);
    workspaceForm.elements.name.value = '';
    await refreshWorkspaceLists();
    workspaceMessage.textContent = t('Layout saved');
  } catch (error) { workspaceMessage.textContent = error.message; }
  finally { for (const control of controls) control.disabled = false; }
});

const triggerDialog = byId('terminal-trigger-dialog');
const triggerEditor = byId('terminal-trigger-editor');
const triggerForm = byId('terminal-trigger-form');
const triggerMessage = byId('terminal-trigger-message');
const triggerEditorMessage = byId('trigger-editor-message');
let triggerSession;
let editingTrigger;
let editingTriggerScope;

function terminalContext(session) {
  return session && { mode: session.mode, input: session.input };
}
function editTrigger(rule) {
  editingTrigger = rule?.id;
  editingTriggerScope = rule?.scope;
  byId('terminal-trigger-editor-title').textContent = rule ? t('Edit Trigger') : t('Add Trigger');
  triggerForm.elements.name.value = rule?.name || '';
  triggerForm.elements.pattern.value = rule?.pattern || '';
  triggerForm.elements.action.value = rule?.action || 'notify';
  triggerForm.elements.response.value = rule?.response || '';
  triggerForm.elements.scope.value = rule ? (!rule.scope ? 'global' : 'session') : (triggerSession ? 'session' : 'global');
  triggerForm.elements.once.checked = Boolean(rule?.once);
  triggerForm.elements.lineByLine.checked = Boolean(rule?.lineByLine);
  triggerEditorMessage.textContent = '';
  clearTriggerPreview();
  updateTriggerActionFields();
}
const TRIGGER_LINE_SEND_DELAY_MS = 150;
function clearTriggerPreview() {
  const result = byId('trigger-preview-result');
  if (!result) return;
  result.hidden = true;
  result.classList.remove('is-error');
  result.replaceChildren();
}
function escapePreviewText(value) {
  return String(value || '').replace(/\\/g, '\\\\').replace(/\r/g, '\\r').replace(/\n/g, '\\n').replace(/"/g, '\\"');
}
function previewLine(text, className) {
  const element = document.createElement('div');
  if (className) element.className = className;
  element.textContent = text;
  return element;
}
function renderTriggerPreview(resultBox, res, action) {
  resultBox.replaceChildren();
  resultBox.hidden = false;
  resultBox.classList.toggle('is-error', !res?.ok);
  if (!res?.ok) {
    resultBox.textContent = res?.error || t('Preview failed.');
    return;
  }
  const summary = previewLine(t('Matched {count} times · Would fire {fire} times')
    .replace('{count}', String(res.matchCount))
    .replace('{fire}', String(res.fireCount)), 'trigger-preview-summary');
  if (res.skippedOnceCount > 0) {
    summary.append(' · ' + t('{count} skipped (once)').replace('{count}', String(res.skippedOnceCount)));
  }
  resultBox.append(summary);
  for (const event of res.events || []) {
    if (!event.matched || !event.line) continue;
    const row = document.createElement('div');
    row.className = 'trigger-preview-matched';
    const label = document.createElement('span');
    label.className = 'trigger-preview-label';
    label.textContent = t('Matched line:');
    const code = document.createElement('code');
    code.textContent = event.line;
    row.append(label, ' ', code);
    resultBox.append(row);
  }
  if (action === 'send' && res.payloadPreview) {
    const preview = res.payloadPreview;
    if (preview.mode === 'lines') {
      const writes = (preview.writes || []).map((write, index) => `${index + 1}. "${escapePreviewText(write)}"`).join(' ');
      resultBox.append(previewLine(t('{count} lines ({delay} ms apart): {lines}')
        .replace('{count}', String((preview.writes || []).length))
        .replace('{delay}', String(TRIGGER_LINE_SEND_DELAY_MS))
        .replace('{lines}', writes), 'trigger-preview-payload'));
    } else {
      resultBox.append(previewLine(t('Single write: {payload}')
        .replace('{payload}', `"${escapePreviewText(preview.payload)}"`), 'trigger-preview-payload'));
    }
  } else {
    resultBox.append(previewLine(t('No text will be sent.'), 'trigger-preview-payload'));
  }
}
function updateTriggerActionFields() {
  const action = triggerForm.elements.action.value;
  const response = triggerForm.elements.response;
  byId('trigger-response-field').hidden = action !== 'send';
  response.required = action === 'send';
  const lineByLineField = triggerForm.querySelector('.trigger-send-only');
  if (lineByLineField) lineByLineField.hidden = action !== 'send';
  if (action !== 'send') triggerForm.elements.lineByLine.checked = false;
}
triggerForm.elements.action.addEventListener('change', updateTriggerActionFields);
function promptForTrigger(session, value) {
  session.pendingTriggerPrompts ??= new Set();
  if (session.pendingTriggerPrompts.has(value.id)) return;
  session.pendingTriggerPrompts.add(value.id);
  const form = document.createElement('form');
  form.className = 'trigger-prompt';
  const title = document.createElement('strong');
  title.textContent = value.name;
  if (value.line) {
    title.append(document.createElement('br'));
    const matched = document.createElement('small');
    matched.textContent = value.line;
    title.append(matched);
  }
  const field = document.createElement('input');
  field.type = 'text';
  field.maxLength = 1023;
  field.autocomplete = 'off';
  field.setAttribute('aria-label', t('Trigger response'));
  field.placeholder = 'Type a response';
  field.required = true;
  const send = button(t('Send'), () => {});
  send.type = 'submit';
  const cancel = button(t('Cancel'), () => {
    session.pendingTriggerPrompts.delete(value.id);
    form.remove();
  });
  const actions = document.createElement('div');
  actions.className = 'trigger-prompt-actions';
  actions.append(send, cancel);
  form.append(title, field, actions);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const response = field.value;
    if (!response || /[\r\n\0]/.test(response) || new TextEncoder().encode(response).length > 1023) return;
    session.pendingTriggerPrompts.delete(value.id);
    form.remove();
    try {
      await api.input(session.id, response + '\r');
    } catch (error) { status(session, error.message, true); }
  });
  session.auth.append(form);
  if (active === session.id) field.focus();
}
function renderTriggerActivity() {
  byId('terminal-trigger-activity').replaceChildren(...(triggerSession?.triggerMatches || []).map(({ name, time, action, line }) => {
    const item = document.createElement('li');
    const result = action === 'sent' ? t('Response sent') : action === 'ask' ? t('Input requested') : t('Matched');
    item.textContent = new Date(time).toLocaleTimeString() + ' · ' + name + ' · ' + result;
    if (line) {
      const matched = document.createElement('small');
      matched.textContent = line;
      item.append(document.createElement('br'), matched);
    }
    return item;
  }));
}
async function refreshTriggerRules() {
  const context = terminalContext(triggerSession);
  const rules = await api['terminal-triggers'](context);
  if (!rules.length) {
    const empty = document.createElement('p');
    empty.className = 'trigger-empty';
    empty.textContent = 'No triggers yet.';
    byId('terminal-trigger-rules').replaceChildren(empty);
    return;
  }
  const rows = rules.map(rule => {
    const row = document.createElement('div');
    row.className = 'snippet-row';
    const details = document.createElement('div');
    details.className = 'trigger-rule-details';
    const name = document.createElement('strong');
    const enabled = rule.enabled !== false;
    name.textContent = rule.name;
    const heading = document.createElement('div');
    heading.className = 'trigger-rule-heading';
    heading.append(name);
    if (rule.once) {
      const badge = document.createElement('span');
      badge.className = 'trigger-once-badge';
      badge.textContent = t('Once');
      heading.append(badge);
    }
    if (rule.action === 'send' && rule.lineByLine) {
      const badge = document.createElement('span');
      badge.className = 'trigger-line-badge';
      badge.textContent = t('Line by line');
      heading.append(badge);
    }
    const summary = document.createElement('small');
    summary.textContent = rule.pattern + ' · ' + (rule.action === 'ask' ? 'Ask for input' : rule.action === 'send' ? 'Auto-send response' : 'Notify') + ' · ' + (rule.scope ? 'This connection' : 'All sessions');
    details.append(heading, summary);
    const toggle = button(t(enabled ? 'On' : 'Off'), async () => {
      toggle.disabled = true;
      try {
        await api['set-terminal-trigger-enabled'](rule.id, !enabled);
        await refreshTriggerRules();
        triggerMessage.textContent = t(enabled ? 'Trigger disabled' : 'Trigger enabled');
      } catch (error) { triggerMessage.textContent = error.message; }
      finally { toggle.disabled = false; }
    });
    toggle.className = 'trigger-toggle' + (enabled ? ' is-enabled' : '');
    toggle.title = t(enabled ? 'Disable trigger' : 'Enable trigger');
    toggle.setAttribute('aria-pressed', String(enabled));
    row.append(details, toggle, iconButton('edit', 'Edit trigger', () => {
      editTrigger(rule);
      triggerEditor.showModal();
      triggerForm.elements.name.focus();
    }), iconButton('trash', 'Remove trigger', async () => {
      try {
        await api['remove-terminal-trigger'](rule.id);
        if (editingTrigger === rule.id) editTrigger();
        await refreshTriggerRules();
      } catch (error) { triggerMessage.textContent = error.message; }
    }));
    return row;
  });
  byId('terminal-trigger-rules').replaceChildren(...rows);
}
async function showTriggers(session, selection) {
  triggerSession = session;
  renderTriggerActivity();
  await refreshTriggerRules();
  if (!triggerDialog.open) triggerDialog.showModal();
  if (selection?.trim()) openTriggerEditor(undefined, selection);
}
function openTriggerEditor(rule, selection) {
  editTrigger(rule);
  if (selection?.trim()) {
    const pattern = selection.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\r?\n/g, '\\n');
    triggerForm.elements.name.value = selection.trim().split(/\r?\n/)[0].slice(0, 80);
    if (pattern.length <= 512) triggerForm.elements.pattern.value = pattern;
    else triggerEditorMessage.textContent = t('Select a shorter excerpt or enter a pattern.');
  }
  if (!triggerEditor.open) triggerEditor.showModal();
  triggerForm.elements.name.focus();
}
byId('close-trigger-dialog').addEventListener('click', () => triggerDialog.close());
byId('new-terminal-trigger').addEventListener('click', () => {
  openTriggerEditor();
});
byId('close-trigger-editor').addEventListener('click', () => triggerEditor.close());
byId('cancel-trigger-editor').addEventListener('click', () => triggerEditor.close());
byId('run-trigger-preview').addEventListener('click', async () => {
  const resultBox = byId('trigger-preview-result');
  const runButton = byId('run-trigger-preview');
  runButton.disabled = true;
  resultBox.hidden = false;
  resultBox.classList.remove('is-error');
  resultBox.textContent = t('Checking preview…');
  const action = triggerForm.elements.action.value;
  const lineByLine = Boolean(triggerForm.elements.lineByLine.checked);
  try {
    const res = await api['preview-terminal-trigger']({
      pattern: triggerForm.elements.pattern.value,
      action,
      response: triggerForm.elements.response.value,
      once: Boolean(triggerForm.elements.once.checked),
      lineByLine,
      sample: byId('trigger-preview-sample').value,
      splitChunks: Boolean(byId('trigger-preview-chunks').checked),
    });
    renderTriggerPreview(resultBox, res, action);
  } catch (error) {
    resultBox.replaceChildren();
    resultBox.classList.add('is-error');
    resultBox.textContent = error.message || t('Preview failed.');
  } finally { runButton.disabled = false; }
});
triggerDialog.addEventListener('close', () => { triggerSession = undefined; });
triggerForm.addEventListener('submit', async event => {
  event.preventDefault();
  const submit = event.submitter;
  if (submit) submit.disabled = true;
  const { name, pattern, action, response, scope } = Object.fromEntries(new FormData(triggerForm));
  const once = Boolean(triggerForm.elements.once.checked);
  const lineByLine = Boolean(triggerForm.elements.lineByLine.checked);
  const context = editingTrigger && scope === (editingTriggerScope ? 'session' : 'global')
    ? { mode: 'keep' }
    : scope === 'session' ? terminalContext(triggerSession) : undefined;
  try {
    await api['save-terminal-trigger'](name, pattern, action, response, context, editingTrigger, once, lineByLine);
    await refreshTriggerRules();
    triggerEditor.close();
  } catch (error) { triggerEditorMessage.textContent = error.message; }
  finally { if (submit) submit.disabled = false; }
});

const snippetDialog = byId('snippets-dialog');
const snippetEditor = byId('snippet-editor-dialog');
const snippetForm = byId('snippet-form');
const snippetSearch = byId('snippet-search');
const snippetFilterSelect = byId('snippet-filter');
const snippetList = byId('snippet-list');
const snippetStatus = byId('snippet-status');
let snippetSession;
let snippetFilter = 'all';
let editingSnippet;
let editingSnippetOriginalScope;
let snippetActive;
// The context a terminal or SFTP session uses for snippet calls. SFTP tabs browse the same bookmark scope as SSH tabs.
function snippetContextFor(session) {
  if (!session) return undefined;
  if (session.mode === 'local') return { mode: 'local' };
  if (session.mode === 'ssh' || session.mode === 'sftp') return { mode: 'ssh', input: session.input };
  return undefined;
}
// Mirrors stateRules.snippetScope for a saved bookmark so an all-snippets list can label each scope.
function snippetScopeForProfile(entry) {
  if (!entry) return '';
  const host = String(entry.host || '').toLowerCase();
  const hostname = entry.usesAlias === true ? entry.hostname || '' : '';
  return JSON.stringify(['ssh', host, hostname, entry.username || '', entry.port ?? null, entry.configPath || '']);
}
function snippetQueryContext() {
  if (snippetFilter === 'all') return { mode: 'all' };
  if (snippetFilter === 'local') return { mode: 'local' };
  if (snippetFilter.startsWith('bookmark:')) return { mode: 'bookmark', bookmarkId: snippetFilter.slice('bookmark:'.length) };
  return snippetContextFor(snippetSession) ?? { mode: 'all' };
}
function snippetEditorScopeContext() {
  if (snippetFilter.startsWith('bookmark:')) return { mode: 'bookmark', bookmarkId: snippetFilter.slice('bookmark:'.length) };
  if (snippetFilter === 'local') return { mode: 'local' };
  if (snippetSession) return snippetContextFor(snippetSession);
  return undefined;
}
function renderSnippetFilterOptions() {
  const options = [];
  if (snippetSession) options.push(new Option(t('Current connection'), 'current'));
  options.push(new Option(t('All snippets'), 'all'));
  options.push(new Option(t('Local shell'), 'local'));
  for (const entry of orderedBookmarks()) options.push(new Option(bookmarkOptionLabel(entry), 'bookmark:' + entry.id));
  const fallback = snippetSession ? 'current' : 'all';
  const nextValue = options.some(option => option.value === snippetFilter) ? snippetFilter : fallback;
  snippetFilterSelect.replaceChildren(...options);
  snippetFilter = nextValue;
  snippetFilterSelect.value = nextValue;
}
function canPasteSnippet() {
  return Boolean(snippetSession && snippetSession.mode !== 'sftp' && snippetSession.ready && !snippetSession.closed && sessions.has(snippetSession.id));
}
// Concise action summary for a snippet and its target terminal: the target label and, for Send line by line, the
// non-empty line count that will be typed one line at a time.
function snippetRunSummary(snippet, targetSession) {
  if (!snippet || !targetSession) return '';
  const label = typeof sessionDisplayLabel === 'function' ? sessionDisplayLabel(targetSession) : '';
  const target = label || targetSession.input?.label || targetSession.input?.host || t('Terminal');
  if (snippet.lineByLine) {
    const lines = splitSendLines(snippet.command).length;
    return t('Run') + ' · ' + target + ' · ' + lines + ' ' + t(lines === 1 ? 'line' : 'lines');
  }
  return t('Paste into {target}').replace('{target}', target);
}
function updateSnippetHint() {
  const hint = byId('snippet-hint');
  if (canPasteSnippet()) {
    const selected = snippetActive?.isConnected ? snippetActive.snippet : undefined;
    const summary = selected ? snippetRunSummary(selected, snippetSession) : '';
    hint.textContent = summary || t('Paste into {target}').replace('{target}', sessionDisplayLabel(snippetSession) || snippetSession.input?.label || snippetSession.input?.host || '');
  } else if (snippetSession) {
    hint.textContent = t('Connection snippets are shown here. Copy, edit, or remove them from this list. Open an SSH terminal to paste directly.');
  } else {
    hint.textContent = t('Open a connection to use connection snippets.');
  }
}
function snippetScopeLabel(snippet) {
  if (!snippet.scope) return t('Global');
  if (snippet.scope === 'local') return t('Local');
  const match = profiles.find(entry => snippetScopeForProfile(entry) === snippet.scope);
  if (match) return match.label || match.host || t('Connection');
  if (snippetSession && snippetFilter === 'current') {
    return snippetSession.input?.label || snippetSession.input?.host || t('Connection');
  }
  if (snippetFilter.startsWith('bookmark:') && profiles.some(entry => 'bookmark:' + entry.id === snippetFilter)) {
    const entry = profiles.find(item => 'bookmark:' + item.id === snippetFilter);
    return entry?.label || entry?.host || t('Connection');
  }
  if (snippetFilter === 'local') return t('Local');
  return t('Connection');
}
// Higher scores come first: name prefix, then a word start in the name, then anywhere in the name, then the command.
function snippetScore(snippet, query) {
  if (!query) return 0;
  const name = snippet.name.toLowerCase();
  if (name.startsWith(query)) return 4;
  if (name.split(/[\s._/-]+/).some(word => word.startsWith(query))) return 3;
  if (name.includes(query)) return 2;
  return snippet.command.toLowerCase().includes(query) ? 1 : -1;
}
function setSnippetStatus(text) {
  snippetStatus.textContent = text || '';
  snippetStatus.hidden = !text;
}
// Announce the highlighted snippet while keeping focus in the search field.
function highlightSnippet(row) {
  snippetActive = row;
  for (const item of snippetList.children) {
    const current = item === row;
    item.classList.toggle('selected', current);
    if (current) item.setAttribute('aria-current', 'true');
    else item.removeAttribute('aria-current');
  }
  byId('snippet-selection').textContent = row?.snippet.name || '';
  row?.scrollIntoView({ block: 'nearest' });
  updateSnippetHint();
}
function filterSnippets() {
  setSnippetStatus('');
  const query = snippetSearch.value.trim().toLowerCase();
  const rows = [...snippetList.children];
  const ranked = rows
    .map(row => ({ row, score: snippetScore(row.snippet, query), used: row.snippet.lastUsedAt || 0 }))
    .filter(entry => entry.score >= 0)
    .sort((a, b) => b.score - a.score || b.used - a.used || a.row.snippet.name.localeCompare(b.row.snippet.name));
  for (const row of rows) row.hidden = true;
  for (const { row } of ranked) { row.hidden = false; snippetList.append(row); }
  for (const row of rows.filter(item => item.hidden)) snippetList.append(row);
  const empty = byId('snippet-empty');
  empty.hidden = ranked.length > 0;
  empty.textContent = rows.length ? t('No matching snippets.') : t('No snippets yet. Click Add to create one.');
  highlightSnippet(query && ranked[0] ? ranked[0].row : undefined);
}
snippetSearch.addEventListener('input', filterSnippets);
snippetFilterSelect.addEventListener('change', () => {
  snippetFilter = snippetFilterSelect.value;
  syncSnippetScopeOptions();
  refreshSnippets().catch(showError);
});
function syncSnippetScopeOptions(snippet) {
  const options = snippetForm.elements.scope.options;
  if (!options[1]) return;
  const canTarget = Boolean(snippetEditorScopeContext());
  options[1].disabled = !(canTarget || snippet?.scope);
  options[1].textContent = t('This connection');
}
function setSnippetEditor(snippet) {
  editingSnippet = snippet?.id;
  editingSnippetOriginalScope = snippet ? (snippet.scope ? 'session' : 'global') : undefined;
  snippetForm.elements.name.value = snippet?.name || '';
  snippetForm.elements.command.value = snippet?.command || '';
  syncSnippetScopeOptions(snippet);
  snippetForm.elements.scope.value = snippet ? editingSnippetOriginalScope : (snippetEditorScopeContext() ? 'session' : 'global');
  snippetForm.elements.lineByLine.checked = Boolean(snippet?.lineByLine);
  byId('save-snippet').textContent = t(snippet ? 'Save Changes' : 'Save');
  byId('snippet-error').textContent = '';
}
function openSnippetEditor(snippet) {
  setSnippetEditor(snippet);
  if (!snippetEditor.open) snippetEditor.showModal();
  snippetForm.elements.name.focus();
}
// Mirrors splitSendLines in terminal-triggers.cjs: non-blank lines, one per write.
const LINE_SEND_DELAY_MS = 150;
function splitSendLines(text) {
  return String(text || '').replace(/\r\n?/g, '\n').split('\n').filter(line => line.trim() !== '');
}
// The small progress pill inside a terminal pane's session tools while a lineByLine snippet is running.
function renderSnippetRunIndicator(session, state) {
  const slot = session.snippetRunSlot;
  if (!slot) return;
  if (!state.pill || !state.pill.isConnected) {
    const doc = slot.ownerDocument;
    if (!doc) return;
    const pill = doc.createElement('div');
    pill.className = 'snippet-run-pill';
    pill.setAttribute('role', 'status');
    pill.setAttribute('aria-live', 'polite');
    const text = doc.createElement('span');
    text.className = 'snippet-run-progress';
    const stop = doc.createElement('button');
    stop.type = 'button';
    stop.className = 'snippet-run-stop';
    const stopLabel = typeof t === 'function' ? t('Stop') : 'Stop';
    stop.textContent = stopLabel;
    stop.title = stopLabel;
    stop.setAttribute('aria-label', stopLabel);
    stop.addEventListener('click', () => state.cancel?.());
    pill.append(text, stop);
    slot.replaceChildren(pill);
    state.pill = pill;
    state.pillText = text;
  }
  const sending = typeof t === 'function' ? t('Sending') : 'Sending';
  state.pillText.textContent = sending + ' ' + state.current + '/' + state.total + '…';
  state.pill.dataset.current = String(state.current);
  state.pill.dataset.total = String(state.total);
}
function removeSnippetRunIndicator(state) {
  if (!state) return;
  state.pill?.remove();
  state.pill = null;
  state.pillText = null;
}
// Types a multiline snippet one line at a time through api.input so no bracketed paste wraps the whole command.
// Runs serialize per session. A run can be cancelled from its in-pane Stop button; cancellation settles the pending
// delay at once, removes the pill and invalidates any runs queued behind it.
function sendSnippetLines(session, text, delayMs = LINE_SEND_DELAY_MS) {
  const lines = splitSendLines(text);
  if (!lines.length) return;
  const generation = session.snippetRunGeneration || 0;
  const alive = () => sessions.get(session.id) === session && session.mode !== 'sftp' && session.ready && !session.closed;
  const run = async () => {
    if (!alive() || (session.snippetRunGeneration || 0) !== generation) return;
    const total = lines.length;
    const state = {
      aborted: false, timer: null, wake: null, cancel: null, pill: null, pillText: null,
      remaining: total, total, current: 1, generation,
    };
    state.cancel = () => {
      if (state.aborted) return;
      state.aborted = true;
      session.snippetRunGeneration = (session.snippetRunGeneration || 0) + 1;
      if (state.timer) { clearTimeout(state.timer); state.timer = null; }
      state.wake?.();
      state.wake = null;
      if (session.activeSnippetRun === state) session.activeSnippetRun = null;
      removeSnippetRunIndicator(state);
    };
    session.activeSnippetRun = state;
    const wait = ms => new Promise(resolve => {
      if (state.aborted) { resolve(); return; }
      state.wake = resolve;
      state.timer = setTimeout(() => { state.timer = null; state.wake = null; resolve(); }, ms);
    });
    try {
      if (total >= 2) renderSnippetRunIndicator(session, state);
      for (const [index, line] of lines.entries()) {
        if (state.aborted) return;
        if (index) await wait(delayMs);
        if (state.aborted || !alive()) return;
        state.current = index + 1;
        state.remaining = total - index;
        if (total >= 2) renderSnippetRunIndicator(session, state);
        await api.input(session.id, line + '\r');
        state.remaining = total - index - 1;
      }
    } finally {
      if (session.activeSnippetRun === state) session.activeSnippetRun = null;
      removeSnippetRunIndicator(state);
    }
  };
  session.snippetRun = (session.snippetRun || Promise.resolve()).then(run)
    .catch(error => status(session, error.message, true));
  session.terminal.focus();
  return session.snippetRun;
}
// Pastes into the connection when one is ready; otherwise the snippet can only be edited.
function runSnippet(snippet) {
  const target = snippetSession;
  if (!canPasteSnippet()) {
    if (!target || target.mode !== 'sftp') openSnippetEditor(snippet);
    return;
  }
  api['use-snippet'](snippet.id).catch(() => {});
  snippetDialog.close();
  if (snippet.lineByLine) {
    sendSnippetLines(target, snippet.command);
    return;
  }
  target.terminal.paste(snippet.command);
  target.terminal.focus();
}
function snippetTargetOptions() {
  return [
    { value: 'global', label: t('All sessions') },
    { value: 'local', label: t('Local shell') },
    ...orderedBookmarks().map(entry => ({ value: 'bookmark:' + entry.id, label: bookmarkOptionLabel(entry) })),
  ];
}
function snippetTargetFromValue(value) {
  if (value === 'global') return { mode: 'global' };
  if (value === 'local') return { mode: 'local' };
  if (value.startsWith('bookmark:')) return { mode: 'bookmark', bookmarkId: value.slice('bookmark:'.length) };
  return { mode: 'same' };
}
// The default target for Copy/Move: the first saved bookmark with a different connection scope, else Local shell
// (unless the snippet is already local), else All sessions.
function defaultSnippetTarget(snippet) {
  const scope = snippet.scope || '';
  for (const option of snippetTargetOptions()) {
    if (!option.value.startsWith('bookmark:')) continue;
    const id = option.value.slice('bookmark:'.length);
    const entry = profiles.find(profile => profile.id === id) || orderedBookmarks().find(profile => profile.id === id);
    if (entry && snippetScopeForProfile(entry) !== scope) return option.value;
  }
  return scope !== 'local' ? 'local' : 'global';
}
async function duplicateSnippet(snippet) {
  return openCopyTargetDialog({
    title: t('Duplicate Snippet'),
    hint: t('A copy keeps the same command and scope.'),
    showName: true, nameValue: snippet.name + ' copy', confirmLabel: t('Duplicate'),
    onConfirm: async values => {
      const created = await api['copy-snippet'](snippet.id, { mode: 'same' }, { name: values.name });
      await refreshSnippets();
      setSnippetStatus(t('Snippet duplicated.'));
      return created;
    },
  });
}
async function copySnippetToTarget(snippet, move) {
  if (!profiles.length) await refresh().catch(() => {});
  const targets = snippetTargetOptions();
  return openCopyTargetDialog({
    title: move ? t('Move Snippet') : t('Copy Snippet'),
    hint: move ? t('Choose where to move the snippet. Its scope changes to the selected target.')
      : t('Choose where to save the copied snippet.'),
    targets,
    targetValue: defaultSnippetTarget(snippet),
    showName: true, nameValue: snippet.name, confirmLabel: move ? t('Move') : t('Copy'),
    onConfirm: async values => {
      const result = await api['copy-snippet'](snippet.id, snippetTargetFromValue(values.target), { name: values.name, move });
      await refreshSnippets();
      const targetLabel = targets.find(option => option.value === values.target)?.label || '';
      setSnippetStatus((move ? t('Snippet moved to') : t('Snippet copied to')) + ' ' + targetLabel);
      return result;
    },
  });
}
async function copySnippetCommand(snippet) {
  try {
    const result = navigator.clipboard?.writeText?.(snippet.command);
    if (result && typeof result.then === 'function') await result;
    else if (result === undefined) await Promise.resolve(api['write-clipboard']?.(snippet.command));
  } catch {
    await Promise.resolve(api['write-clipboard']?.(snippet.command)).catch(() => {});
  }
  setSnippetStatus(t('Command copied.'));
}
async function removeSnippet(snippet) {
  try {
    await api['remove-snippet'](snippet.id);
    await refreshSnippets();
  } catch (error) { showError(error); }
}
function openSnippetMenu(snippet) {
  const entries = [
    ...(canPasteSnippet() ? [[t(snippet.lineByLine ? 'Run' : 'Paste'), () => runSnippet(snippet)]] : []),
    [t('Copy Command'), () => copySnippetCommand(snippet)],
    [t('Edit Snippet…'), () => openSnippetEditor(snippet)],
    [t('Duplicate Snippet…'), () => duplicateSnippet(snippet)],
    [t('Copy to Bookmark…'), () => copySnippetToTarget(snippet, false)],
    [t('Move to Bookmark…'), () => copySnippetToTarget(snippet, true)],
    null,
    [t('Remove Snippet'), () => removeSnippet(snippet)],
  ];
  chooseMenu(entries).catch(error => showError(error));
}
async function refreshSnippets() {
  const snippets = await api.snippets(snippetQueryContext());
  snippetList.replaceChildren(...snippets.map(snippet => {
    const row = document.createElement('div');
    row.className = 'snippet-row';
    row.id = 'snippet-option-' + snippet.id;
    row.setAttribute('role', 'listitem');
    row.snippet = snippet;
    const text = document.createElement('span');
    text.className = 'snippet-text';
    const title = document.createElement('strong');
    title.textContent = snippet.name;
    const scopeLabel = snippetScopeLabel(snippet);
    title.title = scopeLabel;
    const badges = document.createElement('div');
    badges.className = 'snippet-badges';
    const badge = document.createElement('span');
    badge.className = 'snippet-scope-badge';
    badge.textContent = scopeLabel;
    badges.append(badge);
    if (snippet.lineByLine) {
      const lineBadge = document.createElement('span');
      lineBadge.className = 'snippet-line-badge';
      lineBadge.textContent = t('Line by line');
      badges.append(lineBadge);
    }
    const preview = document.createElement('small');
    preview.textContent = snippet.command.split('\n')[0];
    text.append(title, badges, preview);
    row.append(text);
    if (canPasteSnippet()) {
      const target = sessionDisplayLabel(snippetSession) || snippetSession.input?.label || snippetSession.input?.host || snippetSession.id;
      const paste = button(snippet.lineByLine ? t('Run') : t('Paste'), () => runSnippet(snippet));
      paste.className = 'paste-snippet snippet-action-btn';
      const description = snippet.lineByLine ? t('Run') + ' · ' + target : t('Paste into terminal');
      paste.title = description;
      paste.setAttribute('aria-label', description);
      row.append(paste);
    }
    const copyTo = button(t('Copy to…'), () => copySnippetToTarget(snippet, false).catch(showError));
    copyTo.className = 'snippet-copy snippet-action-btn';
    copyTo.title = t('Copy to Bookmark…');
    row.append(copyTo,
      iconButton('edit', 'Edit snippet', () => openSnippetEditor(snippet)),
      iconButton('more', 'More actions', () => openSnippetMenu(snippet)));
    row.addEventListener('click', event => { if (!event.target.closest('button')) highlightSnippet(row); });
    row.addEventListener('contextmenu', event => { event.preventDefault(); openSnippetMenu(snippet); });
    return row;
  }));
  filterSnippets();
  updateSnippetHint();
}
async function showSnippets(session) {
  snippetSession = session && ['local', 'ssh', 'sftp'].includes(session.mode) ? session : undefined;
  snippetFilter = snippetSession ? 'current' : 'all';
  setSnippetStatus('');
  if (!profiles.length) await refresh().catch(() => {});
  renderSnippetFilterOptions();
  syncSnippetScopeOptions();
  snippetSearch.value = '';
  try {
    await refreshSnippets();
    if (!snippetDialog.open) snippetDialog.showModal();
    snippetSearch.focus();
  } catch (error) { showError(error); }
}
// Snippets opens as a modal on top of any open dialog, so an unsaved editor is never closed.
// Prompts that wait for a decision (name, conflict, compare, color) keep the shortcut out.
function openSnippetsFromShortcut(session) {
  if (document.querySelector('dialog[open][data-blocking]')) return;
  showSnippets(session);
}
snippetSearch.addEventListener('keydown', event => {
  const rows = [...snippetList.children].filter(row => !row.hidden);
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    if (!rows.length) return;
    const index = rows.indexOf(snippetActive);
    const step = event.key === 'ArrowDown' ? 1 : -1;
    highlightSnippet(rows[index < 0 ? (step > 0 ? 0 : rows.length - 1) : (index + step + rows.length) % rows.length]);
  } else if (event.key === 'Enter' && (isWindows ? event.ctrlKey : event.metaKey) && snippetActive && !event.isComposing) {
    event.preventDefault();
    openSnippetEditor(snippetActive.snippet);
  } else if (event.key === 'Enter' && !event.isComposing) {
    // Enter while an input method is still composing text must not paste.
    event.preventDefault();
    if (snippetActive) runSnippet(snippetActive.snippet);
  }
});
byId('rail-snippets').addEventListener('click', () => showSnippets(sessions.get(active)));
byId('close-snippets').addEventListener('click', () => snippetDialog.close());
byId('add-snippet').addEventListener('click', () => openSnippetEditor());
byId('cancel-snippet-edit').addEventListener('click', () => snippetEditor.close());
snippetEditor.addEventListener('close', () => {
  setSnippetEditor();
  if (snippetDialog.open) requestAnimationFrame(() => snippetSearch.focus());
});
snippetForm.addEventListener('submit', async event => {
  event.preventDefault();
  const { name, command, scope } = Object.fromEntries(new FormData(snippetForm));
  const lineByLine = Boolean(snippetForm.elements.lineByLine.checked);
  let context;
  if (editingSnippet && scope === editingSnippetOriginalScope) context = { mode: 'keep' };
  else if (scope === 'session') context = snippetEditorScopeContext();
  try {
    await api['save-snippet'](name, command, context, editingSnippet, lineByLine);
    snippetEditor.close();
    await refreshSnippets();
  } catch (error) { byId('snippet-error').textContent = error.message; }
});
refresh().catch(showError);
activate();

// The mouse back and forward buttons move through a file pane's folders. Settings can turn this off.
function mouseHistoryButtonsOn() {
  try { return localStorage.getItem('file-mouse-history') !== 'off'; } catch { return true; }
}
// A tab moved from another window arrives here as a one-tab workspace. It keeps its own name, group and color, like
// Duplicate Tab does: the payload has no workspace name, so opening it as a saved workspace would fail.
api.onRestoreTabs(saved => {
  try { restoreWorkspace(saved, { keepGroups: true }); } catch (error) { showError(error); }
});
api.onCommand(command => {
  const session = sessions.get(active);
  if (command === 'new-host') { byId('new-host').click(); return; }
  if (command === 'local') { byId('rail-local').click(); return; }
  if (command === 'snippets' || command === 'snippets-alt') { openSnippetsFromShortcut(session); return; }
  if (command === 'triggers') { showTriggers(session); return; }
  if (command === 'open-config') { byId('rail-config').click(); return; }
  if (command === 'preferences') { openPreferences(); return; }
  // A blocking dialog (a confirmation, the snippets list) keeps these two shortcuts from acting on the pane behind it.
  const blockedDialog = document.querySelector('dialog[open][data-blocking]');
  const blocked = Boolean(blockedDialog);
  if (command === 'open-switcher') { if (!blockedDialog || blockedDialog === sessionSwitcherDialog) showSessionSwitcher(); return; }
  if (command === 'close-tab') { if (session && !blocked) requestCloseTab(session.tabRecord).catch(showError); return; }
  if (command === 'force-reconnect') { if (session && !blocked) forceReconnect(session).catch(showError); return; }
  if (session?.mode === 'sftp' && command === 'find') { session.showFileFilter?.(); return; }
  if (!session || session.mode === 'sftp') return;
  if (command === 'find') session.showSearch();
  if (command === 'clear' || command === 'clear-alt') session.terminal.clear();
  if (command === 'split' || command === 'split-down') splitSession(session, command === 'split' ? 'row' : 'column');
  if (command.startsWith('zoom-')) {
    const size = session.terminal.options.fontSize;
    session.terminal.options.fontSize = command === 'zoom-reset' ? terminalPreferences.size
      : Math.max(9, Math.min(30, size + (command === 'zoom-in' ? 1 : -1)));
    session.fit.fit();
  }
});

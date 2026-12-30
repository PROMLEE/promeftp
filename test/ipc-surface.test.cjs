// Keeps the three IPC lists in step: handlers registered in main.cjs, names exposed by preload.cjs,
// and the preferences window allow-list. Reads the source text, so Electron is not needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const main = fs.readFileSync(path.join(root, 'src/main/main.cjs'), 'utf8');
const preload = fs.readFileSync(path.join(root, 'src/main/preload.cjs'), 'utf8');

function quotedNames(text) {
  return [...text.matchAll(/'([a-z][a-z0-9-]*)'/g)].map(match => match[1]);
}

// Returns the text of an array literal that starts with `marker` (the marker ends with its "[") up to the closing "]".
function arrayBody(source, marker) {
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `could not find ${marker}`);
  const open = start + marker.length - 1;
  return source.slice(open, source.indexOf(']', open));
}

const handled = [...main.matchAll(/^handle\('([a-z][a-z0-9-]*)'/gm)].map(match => match[1]);
const handledSet = new Set(handled);
const exposed = quotedNames(arrayBody(preload, 'const methods = ['));
const exposedSet = new Set(exposed);
const preferencesSet = new Set(quotedNames(arrayBody(main, 'const preferencesMethods = new Set([')));

test('every handler name is registered once', () => {
  const duplicates = handled.filter((name, index) => handled.indexOf(name) !== index);
  assert.deepEqual(duplicates, []);
});

test('preload exposes exactly the names main.cjs handles', () => {
  const onlyPreload = [...exposedSet].filter(name => !handledSet.has(name));
  const onlyMain = [...handledSet].filter(name => !exposedSet.has(name));
  assert.deepEqual(onlyPreload, [], 'exposed by preload but not handled in main.cjs');
  assert.deepEqual(onlyMain, [], 'handled in main.cjs but not exposed by preload');
});

test('preload method list has no duplicates', () => {
  const duplicates = exposed.filter((name, index) => exposed.indexOf(name) !== index);
  assert.deepEqual(duplicates, []);
});

test('preferences allow-list only names handled methods', () => {
  const unknown = [...preferencesSet].filter(name => !handledSet.has(name));
  assert.deepEqual(unknown, []);
});

// 102 = 107 before the cleanup minus the five unused channels (show-about, set-appearance, save-sftp-favorites,
// forget-ssh-password, copy-remote), then 104 with the two transfer conflict-policy channels, then 105 with update-workspace, then 107 with bookmark-order and set-bookmark-order,
// then 111 with the workspace folder channels (workspace-folders, save-workspace-folder, remove-workspace-folder, move-workspace),
// then 115 with the workspace auto-update channels (set-workspace-auto-update, claim/release-workspace-auto-update, autosave-workspace),
// then 116 with set-workspace-color.
// then 117 with open-tabs-window (move a tab to a new window).
// then 118 with local-shortcuts (the Local line folder shortcuts).
// then 119 with transfer-resend (send a history row's file again).
// then 125 with the OTP command channels (otp-list, save-otp-command, remove-otp-command, set-global-otp, test-otp-command, use-otp-for-prompt).
// then 127 with the regex helper channels (check-auth-question, build-auth-pattern).
// then 128 with remote-pane-focus (enables the File > Force Reconnect item while a remote pane is focused).
// then 130 with copy-snippet and copy-sftp-favorite (duplicate/copy/move snippets and SFTP path favorites).
// then 131 with preview-terminal-trigger (read-only Trigger Editor dry-run preview).
// then 133 with compare-presets and mutate-compare-preset (saved folder-compare presets).
// then 134 with agent-folder-grant (automatic access for new bookmarks).
// then 135 with cloud-sync (preferences only).
// then 136 with settings-backup (preferences only).
// Update this only when a channel is added or removed on purpose.
test('the surface sizes match the current app (136 handlers)', () => {
  assert.equal(handledSet.size, 136);
  assert.equal(exposedSet.size, 136);
});

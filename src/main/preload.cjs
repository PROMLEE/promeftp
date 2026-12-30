const { contextBridge, ipcRenderer, webUtils } = require('electron');
const methods = [
  'cloud-sync', 'settings-backup',
  'open-sponsors', 'open-project-license', 'open-license-notices', 'shortcut-set', 'shortcut-reset', 'shortcut-capture', 'shortcut-diagnostics', 'agent-info', 'agent-diagnostic', 'agent-enable', 'agent-register', 'agent-revoke', 'agent-save-token', 'agent-clear-token', 'agent-grant', 'agent-grant-bulk', 'agent-folder-grant',
  'agent-answer', 'agent-history', 'agent-retention', 'agent-export', 'agent-skill',
  'read-clipboard', 'write-clipboard', 'open-link', 'local-directory', 'local-list', 'local-mkdir', 'local-action', 'local-shortcuts', 'config-aliases', 'effective-config', 'inspect-identity-file', 'choose-config', 'config-files', 'register-config', 'unregister-config', 'edit-config-file', 'save-config-file', 'connection-history', 'remove-history-item', 'snippets', 'copy-snippet', 'application-info', 'check-for-updates', 'set-automatic-updates', 'appearance', 'open-preferences', 'close-preferences', 'update-status', 'open-config-from-preferences', 'preferences-data', 'save-preferences', 'keyboard-shortcuts', 'save-snippet', 'use-snippet', 'remove-snippet', 'terminal-triggers', 'save-terminal-trigger', 'set-terminal-trigger-enabled', 'remove-terminal-trigger', 'preview-terminal-trigger', 'keychain-preferences', 'set-keychain-preferences', 'export-log', 'workspaces', 'rename-workspace', 'save-workspace', 'update-workspace', 'confirm-remove-workspace', 'workspace-folders', 'save-workspace-folder', 'remove-workspace-folder', 'move-workspace', 'set-workspace-auto-update', 'set-workspace-color', 'claim-workspace-auto-update', 'release-workspace-auto-update', 'autosave-workspace',
  'sftp-favorites', 'mutate-sftp-favorite', 'copy-sftp-favorite', 'transfer-list', 'transfer-history', 'transfer-enqueue', 'transfer-control', 'transfer-resend', 'transfer-batch-control', 'transfer-resolve-conflict', 'transfer-conflict-policy', 'set-transfer-conflict-policy', 'compare-start', 'compare-cancel', 'compare-apply', 'compare-presets', 'mutate-compare-preset', 'profiles', 'bookmark-folders', 'save-bookmark-folder', 'remove-bookmark-folder', 'bookmark-order', 'set-bookmark-order', 'move-bookmark', 'save-profile', 'remove-profile', 'choose-key', 'ssh-password-saved', 'connect', 'auth-answer', 'saved-auth-replies', 'reveal-auth-answer', 'move-auth-reply-to-global', 'saved-auto-setting', 'set-saved-auto-setting', 'global-auth-rules', 'save-global-auth-rule', 'remove-global-auth-rule', 'update-auth-reply', 'remove-auth-reply', 'otp-list', 'save-otp-command', 'remove-otp-command', 'set-global-otp', 'test-otp-command', 'check-auth-question', 'build-auth-pattern', 'use-otp-for-prompt', 'disconnect', 'remote-pane-focus', 'input', 'resize', 'sftp', 'context-menu', 'open-tabs-window',
];
// Files dropped from Finder have no path in the page. The capture listener reads each path here, before the page's
// own drop handlers run, and the page takes them with takeDroppedPaths().
let droppedPaths = [];
document.addEventListener('drop', event => {
  droppedPaths = [...(event.dataTransfer?.files || [])].map(file => {
    try { return webUtils.getPathForFile(file); } catch { return ''; }
  }).filter(Boolean);
}, true);
contextBridge.exposeInMainWorld('promeftp', {
  windows: process.platform === 'win32',
  takeDroppedPaths: () => droppedPaths.splice(0),
  dragOut: payload => ipcRenderer.send('drag-out', payload),
  onDragOutResult: callback => ipcRenderer.on('drag-out-result', (_event, result) => callback(result)),
  dragOutCancel: () => ipcRenderer.send('drag-out-cancel'),
  onDragOutProgress: callback => ipcRenderer.on('drag-out-progress', (_event, progress) => callback(progress)),
  ...Object.fromEntries(methods.map(name => [name, (...args) => ipcRenderer.invoke(name, ...args)])),
  onPreferences: callback => ipcRenderer.on('preferences-changed', (_event, settings) => callback(settings)),
  onCommand: callback => ipcRenderer.on('command', (_event, command) => callback(command)),
  onRestoreTabs: callback => ipcRenderer.on('restore-tabs', (_event, saved) => callback(saved)),
  onSession: callback => ipcRenderer.on('session', (_event, payload) => callback(payload)),
});

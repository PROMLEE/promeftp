if (process.platform === 'darwin') {
  require('node:fs').chmodSync('node_modules/node-pty/prebuilds/darwin-' + process.arch + '/spawn-helper', 0o755);
}

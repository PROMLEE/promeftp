// Force Reconnect: the main process ends a stuck ssh or sftp child within about a second, and the menu and shortcut
// wiring exists in the source. Electron is not needed; the process test uses a real Node child that ignores SIGTERM.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { endProcess } = require('../src/ssh/openssh.cjs');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');

// A child that ignores every signal except SIGKILL, the way a stuck ssh may ignore the normal one.
function stubbornChild() {
  const signals = [];
  const child = { exitCode: null, signalCode: null, signals, kill(signal = 'SIGTERM') {
    signals.push(signal);
    if (signal === 'SIGKILL') { child.signalCode = 'SIGKILL'; }
  } };
  return child;
}

test('a child that ignores the normal signal gets SIGKILL after the grace period', async () => {
  const child = stubbornChild();
  const started = Date.now();
  endProcess(child, () => child.signalCode === null, 200);
  assert.deepEqual(child.signals, ['SIGTERM']);
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.deepEqual(child.signals, ['SIGTERM', 'SIGKILL']);
  assert.ok(Date.now() - started < 1000);
});

test('a child that exits on the normal signal is never sent SIGKILL', async () => {
  const child = stubbornChild();
  child.kill = (signal = 'SIGTERM') => { child.signals.push(signal); child.signalCode = signal; };
  endProcess(child, () => child.signalCode === null, 50);
  await new Promise(resolve => setTimeout(resolve, 120));
  assert.deepEqual(child.signals, ['SIGTERM']);
});

test('a real process that ignores SIGTERM is killed within about one second', async () => {
  const child = spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);"], { stdio: 'ignore' });
  const exited = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
  await new Promise(resolve => setTimeout(resolve, 150));
  const started = Date.now();
  endProcess(child, () => child.exitCode === null && child.signalCode === null);
  const { signal } = await exited;
  assert.equal(signal, 'SIGKILL');
  assert.ok(Date.now() - started < 1500, `took ${Date.now() - started} ms`);
});

test('the ssh and sftp children are ended through endProcess on close', () => {
  const openssh = read('src/ssh/openssh.cjs');
  assert.match(openssh, /if \(terminal\) endProcess\(terminal, \(\) => !terminalExited\);/);
  assert.match(openssh, /if \(subsystemChild\) endProcess\(subsystemChild, \(\) => childRunning\(subsystemChild\)\);/);
});

test('File > Force Reconnect uses Cmd+Shift+R, which no other shortcut uses', () => {
  const main = read('src/main/main.cjs');
  const entries = [...main.matchAll(/accel: '([^']*)'/g)].map(match => match[1]).filter(Boolean);
  assert.equal(entries.filter(accel => accel === 'CmdOrCtrl+Shift+R').length, 1);
  assert.match(main, /\{ id: 'force-reconnect', label: 'Force Reconnect', accel: 'CmdOrCtrl\+Shift\+R', scope: 'app', menu: 'File' \}/);
});

test('the renderer offers Force Reconnect on SSH and SFTP panes only, never on agent or local panes', () => {
  const renderer = read('src/renderer/renderer.js');
  assert.match(renderer, /\.\.\.\(session\.mode === 'ssh' && !session\.agent \? \[null, \[t\('Force Reconnect'\)/);
  assert.match(renderer, /const leading = isLocal\(side\) \? \[\] : \[\[t\('Force Reconnect'\)/);
  assert.match(renderer, /if \(command === 'force-reconnect'\)/);
});

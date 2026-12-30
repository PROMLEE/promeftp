// R14: sftpCall rejects promptly when its AbortSignal fires, even if the server never answers. The function is taken
// from main.cjs source text and run with a fake SFTP channel, because main.cjs needs Electron to load.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const main = fs.readFileSync(path.join(__dirname, '..', 'src/main/main.cjs'), 'utf8');
const source = main.slice(main.indexOf('function sftpCall(channel, method, ...args) {'), main.indexOf('\nfunction validName('));
const sftpCall = new Function('sftpRequestTimeout', `${source}\nreturn sftpCall;`)(60_000);

test('an aborted signal rejects a call the server never answers', async () => {
  const channel = { lstat: () => {} };
  const controller = new AbortController();
  const pending = sftpCall(channel, 'lstat', '/remote/file', controller.signal);
  setTimeout(() => controller.abort(), 10);
  const started = Date.now();
  await assert.rejects(pending, { message: 'Transfer cancelled.' });
  assert.ok(Date.now() - started < 1000, 'rejects right after the abort');
});

test('a signal that is already aborted rejects without calling the server', async () => {
  let called = false;
  const channel = { lstat: () => { called = true; } };
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(sftpCall(channel, 'lstat', '/remote', controller.signal), { message: 'Transfer cancelled.' });
  assert.equal(called, false);
});

test('without a signal a server answer still resolves and an error still rejects', async () => {
  const value = await sftpCall({ lstat: (p, cb) => cb(null, { size: 3 }) }, 'lstat', '/remote');
  assert.deepEqual(value, { size: 3 });
  await assert.rejects(sftpCall({ lstat: (p, cb) => cb(Object.assign(Error('No such file'), { code: 2 })) }, 'lstat', '/remote'), { code: 2 });
});

test('the signal is not sent to the server as an argument', async () => {
  let received;
  const controller = new AbortController();
  const value = await sftpCall({ open: (p, flags, cb) => { received = [p, flags]; cb(null, 'handle'); } }, 'open', '/remote', 'wx', controller.signal);
  assert.equal(value, 'handle');
  assert.deepEqual(received, ['/remote', 'wx']);
});

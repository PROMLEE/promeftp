const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { Server, utils } = require('ssh2');
const { settings, start } = require('../src/ssh/windows-ssh.cjs');
const { validLeaf } = require('../src/platform/windows-path.cjs');
const { parseHostKeyPrompt } = require('../src/ssh/openssh.cjs');
const { selectOtpEntry } = require('../src/auth/auth-command.cjs');

test('Windows file names cannot escape staging or open a device or alternate data stream', () => {
  for (const name of ['..', '..\\x', 'a/b', 'a:b', 'a.', 'a ', 'NUL.txt', 'COM1', 'LPT2.log', 'con', 'AUX']) assert.equal(validLeaf(name), false, name);
  assert.ok(validLeaf('폴더 1.txt'));
});
test('Windows direct mode never bypasses a proxy route', () => {
  for (const key of ['proxyjump', 'proxycommand', 'hostkeyalias', 'remotecommand'])
    assert.throws(() => settings('hostname host\nuser u\nport 22\n' + key + ' value'), /unsupported/);
});

const hostKey = utils.generateKeyPairSync('ed25519').private;
for (const mode of ['exec', 'sftp', 'ssh', 'reject']) test('Windows backend loopback SSH ' + mode, { timeout: 10000 }, async t => {
  let authenticated = 0, prompts = [];
  const server = new Server({ hostKeys: [hostKey] }, client => {
    client.on('error', () => {});
    client.on('authentication', ctx => {
      if (ctx.method !== 'keyboard-interactive') return ctx.reject(['keyboard-interactive']);
      ctx.prompt([{ prompt: 'Password:', echo: false }, { prompt: 'OTP:', echo: false }], answers => {
        if (answers.join(',') !== 'fixture,123456') return ctx.reject();
        authenticated++;
        ctx.accept();
      });
    });
    client.on('session', accept => {
      const session = accept();
      session.on('pty', yes => yes());
      session.on('shell', yes => { const ch = yes(); ch.on('data', data => ch.write(data)); });
      session.on('exec', yes => { const ch = yes(); ch.write('ok'); ch.exit(0); ch.end(); });
      session.on('sftp', yes => {
        const sftp = yes();
        sftp.on('REALPATH', id => sftp.name(id, [{ filename: '/home/test', longname: 'test', attrs: {} }]));
      });
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let connection;
  t.after(() => { connection?.close(); server.close(); });
  const config = { windowsResolved: 'hostname 127.0.0.1\nuser tester\nport ' + server.address().port + '\n' };
  if (mode === 'ssh' || mode === 'sftp') {
    const { windowsWorkspace } = require('../src/main/state-rules.cjs');
    const { effectiveOutput } = require('../src/ssh/openssh.cjs');
    const input = { host:'workspace.invalid', usesAlias:true, username:'tester', port:server.address().port, configPath:'none' };
    const bookmark = { ...input, hostname:'127.0.0.1', id:'local' };
    const saved = { tabs:[{mode,input}] };
    assert.equal(settings(await effectiveOutput(input)).host, input.host);
    const restored = windowsWorkspace(saved,[bookmark]).tabs[0].input;
    config.windowsResolved = await effectiveOutput(restored);
    assert.equal(settings(config.windowsResolved).host, bookmark.hostname);
  }
  const otp = selectOtpEntry({ entries: [{ id: 'global', prompt: 'OTP:' }], globalId: 'global', value: '' });
  let resolve, reject, echoed;
  const ready = new Promise((res, rej) => { resolve = res; reject = rej; });
  const output = new Promise(res => { echoed = res; });
  connection = await start(config, mode, {}, (event, value) => {
    if (event === 'prompt') {
      prompts.push(value.hostKey ? 'key' : value.prompt);
      const answer = value.hostKey ? (mode === 'reject' ? 'no' : parseHostKeyPrompt(value.prompt)?.accept)
        : value.prompt === otp.prompt ? '123456' : '';
      connection.answer(value.id, answer);
    }
    if (event === 'data') echoed(value);
    if (event === 'ready') resolve();
    if (event === 'error') reject(Error(value));
  }, [], 'ask', false, 'fixture', () => {}, true);
  if (mode === 'reject') {
    await assert.rejects(ready);
    assert.equal(authenticated, 0);
    return;
  }
  await ready;
  assert.deepEqual(prompts, ['key', 'OTP:']);
  if (mode === 'sftp') {
    assert.equal(await new Promise((res, rej) => connection.channel.realpath('.', (err, dir) => err ? rej(err) : res(dir))), '/home/test');
  }
  if (mode === 'ssh') {
    connection.input('hello');
    assert.equal(await output, 'hello');
  } else {
    const command = connection.exec('fixture');
    let result = '';
    command.stdout.on('data', data => { result += data; });
    assert.equal((await once(command, 'close'))[0], 0);
    assert.equal(result, 'ok');
  }
  assert.equal(authenticated, 1);
});

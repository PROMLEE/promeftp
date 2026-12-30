// Windows OpenSSH lacks the Unix ControlMaster used by the macOS backend.
// One authenticated client owns the shell, exec and SFTP channels for this tab.
const { Client, utils } = require('ssh2');
const { randomUUID, createHash } = require('node:crypto');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { validateRules } = require('../auth/askpass.cjs');

function settings(output) {
  const values = new Map();
  for (const line of output.split(/\r?\n/)) {
    const i = line.indexOf(' ');
    if (i > 0 && !values.has(line.slice(0, i))) values.set(line.slice(0, i), line.slice(i + 1).trim());
  }
  for (const key of ['proxyjump', 'proxycommand', 'hostkeyalias', 'remotecommand']) {
    if (values.has(key) && values.get(key) !== 'none') throw Error(key + ' is unsupported on Windows. Use a direct SSH bookmark.');
  }
  const host = values.get('hostname'), username = values.get('user'), port = Number(values.get('port'));
  if (!host || /[\s'\\/]/.test(host) || !username || !Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid SSH destination.');
  return { host, username, port, values };
}

function execChannel(client, command, signal) {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  let stream, done = false;
  function finish(code, reason, error) {
    if (done) return;
    done = true;
    signal?.removeEventListener('abort', child.kill);
    child.stdout.end();
    child.stderr.end();
    if (error) child.emit('error', error);
    child.emit('close', code ?? null, reason ?? null);
  }
  child.kill = () => { stream?.close(); finish(null, 'SIGTERM'); };
  if (signal?.aborted) { setImmediate(child.kill); return child; }
  signal?.addEventListener('abort', child.kill, { once: true });
  client.exec(command, (error, channel) => {
    if (done) return channel?.close();
    if (error) return finish(null, null, error);
    stream = channel;
    channel.pipe(child.stdout);
    channel.stderr.pipe(child.stderr);
    channel.on('error', err => finish(null, null, err));
    channel.on('close', (code, reason) => finish(code, reason));
    channel.end();
  });
  return child;
}

function shellChannel(client, size, data, exit, ready = () => {}) {
  let stream, closed = false, queued = [];
  let cols = size.cols || 80, rows = size.rows || 24;
  function end(code) {
    if (closed) return;
    closed = true;
    exit(code);
  }
  client.shell({ term: 'xterm-256color', cols, rows }, (error, channel) => {
    if (closed) return channel?.close();
    if (error) return end(1);
    stream = channel;
    stream.setEncoding('utf8');
    stream.on('data', data);
    stream.on('error', () => end(1));
    stream.on('close', end);
    stream.setWindow(rows, cols, 0, 0);
    for (const text of queued) stream.write(text);
    queued = [];
    ready();
  });
  return {
    input(text) { if (!closed) stream ? stream.write(text) : queued.push(text); },
    resize(c, r) { if (!closed && c > 0 && r > 0) { cols = c; rows = r; stream?.setWindow(r, c, 0, 0); } },
    close() { closed = true; stream?.close(); },
  };
}

async function start(config, mode, size, notify, responses, strict, useKeychain, password, used, agent) {
  const ssh = require('./openssh.cjs');
  const output = config.windowsResolved || await ssh.effectiveOutput(config);
  const { host, port, username, values } = settings(output);
  const rules = validateRules(responses);
  const client = new Client();
  const pending = new Map();
  let channel, terminal, stopped = false, sent = false;
  const address = port === 22 ? host : '[' + host + ']:' + port;
  function close() {
    if (stopped) return;
    stopped = true;
    for (const [id, resolve] of pending) { resolve(null); notify('prompt-clear', id); }
    pending.clear();
    terminal?.close();
    client.destroy();
  }
  function finish(error) {
    if (stopped) return;
    if (error) {
      const message = error.level === 'client-authentication' ? 'Permission denied (authentication failed).' : error.message;
      notify('data', message + '\r\n');
      notify('error', message);
    }
    close();
    notify('closed');
  }
  async function ask(prompt, hostKey = false, canRemember = !hostKey) {
    if (stopped) return null;
    prompt = prompt.trim();
    const login = canRemember && /^(?:.*['’]s )?password:$/i.test(prompt);
    if (login && password && !sent) { sent = true; used?.(); return password; }
    if (canRemember && rules.has(prompt)) {
      const answer = rules.get(prompt);
      rules.delete(prompt);
      notify('auto-answer', { question: prompt, source: 'Connection rule' });
      return answer;
    }
    const id = randomUUID();
    return new Promise(resolve => {
      pending.set(id, resolve);
      notify('prompt', { id, prompt, hint: '', hostKey, targetProcess: true, canRemember, repeatedConnectionPassword: login && sent });
    });
  }
  async function verify(key) {
    const fingerprint = 'SHA256:' + createHash('sha256').update(key).digest('base64').replace(/=+$/, '');
    const type = utils.parseKey(key).type.replace(/^ssh-/, '').toUpperCase();
    if (!agent) {
      const files = ssh.knownHostFilesFrom(output);
      const entries = (await Promise.all([...files.userKnownHostsFiles, ...files.globalKnownHostsFiles]
        .filter(file => file !== 'none').map(file => ssh.knownHostKeyEntries(file, address)))).flat();
      if (entries.some(e => e.fingerprint === fingerprint && e.revoked)) return false;
      if (entries.some(e => e.fingerprint === fingerprint)) return true;
      if (values.get('stricthostkeychecking') === 'true' || values.get('stricthostkeychecking') === 'yes') return false;
    }
    const answer = await ask("The authenticity of host '" + address + "' can't be established.\n" +
      type + ' key fingerprint is ' + fingerprint + '.\nAre you sure you want to continue connecting (yes/no/[fingerprint])?', true);
    return answer === fingerprint || answer === 'yes';
  }
  async function interactive(name, instruction, lang, prompts, done) {
    if (instruction) notify('auth-info', instruction);
    const answers = [];
    for (const question of prompts) {
      const answer = await ask(question.prompt);
      if (answer === null) return finish();
      answers.push(answer);
    }
    if (!stopped) done(answers);
  }
  const identities = config.keyPath ? [config.keyPath] : output.split(/\r?\n/).filter(line => line.startsWith('identityfile ')).map(line => line.slice(13).trim());
  const methods = ['none', ...identities.filter(file => file !== 'none').map(file => ({ file })),
    'keyboard-interactive', 'password', 'keyboard-interactive', 'password'];
  async function authenticate(allowed, next) {
    while (methods.length && !stopped) {
      const method = methods.shift();
      const type = method.file ? 'publickey' : method;
      if (allowed && !allowed.includes(type)) continue;
      const option = { publickey: 'pubkeyauthentication', password: 'passwordauthentication', 'keyboard-interactive': 'kbdinteractiveauthentication' }[type];
      if (values.get(option) === 'no') continue;
      if (method.file) {
        const file = method.file.replace(/^~[\\/]/, os.homedir() + path.sep);
        if (!path.isAbsolute(file) || /^[/\\]{2}/.test(file)) continue;
        const bytes = await fs.readFile(file).catch(error => { if (error.code !== 'ENOENT' || config.keyPath) throw error; });
        if (!bytes) continue;
        let key = utils.parseKey(bytes);
        if (key instanceof Error && /encrypt|passphrase/i.test(key.message)) {
          const pass = await ask('Enter passphrase for key ' + file + ':', false, false);
          if (pass === null) return finish();
          key = utils.parseKey(bytes, pass);
        }
        if (key instanceof Error || !key.isPrivateKey()) throw Error('Cannot read the selected private key.');
        return next({ type, username, key });
      }
      if (type === 'keyboard-interactive') return next({ type, username, prompt: (...args) => { interactive(...args).catch(finish); } });
      if (type === 'password') {
        const answer = await ask(username + '@' + host + "'s password:");
        if (answer === null) return finish();
        return next({ type, username, password: answer });
      }
      return next({ type, username });
    }
    if (!stopped) next(false);
  }
  const ready = () => { if (!stopped) notify('ready'); };
  client.on('error', finish).on('close', () => finish()).on('banner', text => notify('auth-info', text));
  client.once('ready', () => {
    if (stopped) return;
    if (mode === 'sftp') client.sftp((err, sftp) => {
      if (err) return finish(err);
      channel = sftp;
      sftp.on('error', finish).once('close', () => finish());
      ready();
    });
    else if (mode === 'ssh') terminal = shellChannel(client, size, text => notify('data', text),
      code => finish(code ? Error('SSH shell closed (' + code + ')') : null), ready);
    else ready();
  });
  client.connect({ host, port, username, readyTimeout: 180000, keepaliveInterval: 15000,
    hostVerifier(key, done) { verify(key).then(done, finish); },
    authHandler(allowed, partial, next) { authenticate(allowed, next).catch(finish); },
  });
  return {
    close,
    answer(id, value) {
      const resolve = pending.get(id);
      if (!resolve) return false;
      pending.delete(id);
      resolve(typeof value === 'string' && !/[\r\n\0]/.test(value) && Buffer.byteLength(value) <= 1023 ? value : null);
      return true;
    },
    get channel() { return channel; },
    input(text) { terminal?.input(text); },
    resize(cols, rows) { terminal?.resize(cols, rows); },
    exec(command, signal) { return execChannel(client, command, signal); },
    shell(dimensions, data, exit) { return shellChannel(client, dimensions, data, exit); },
  };
}
module.exports = { start, settings };

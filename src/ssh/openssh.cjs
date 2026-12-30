const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const pty = require('node-pty');
const askpass = require('../auth/askpass.cjs');
const { SFTP } = require('ssh2/lib/protocol/SFTP.js');

const windows = process.platform === 'win32';
const system = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const ssh = windows ? path.join(system, 'OpenSSH', 'ssh.exe') : '/usr/bin/ssh';
// OpenSSH splits option values on spaces unless each path is double-quoted.
const sshQuote = value => '"' + value.replace(/["\\]/g, '\\$&') + '"';

// Parses OpenSSH's host-key confirmation. Shared by the app prompt and the agent pinning check.
// Returns { host, fingerprint, accept, keyType } or null when the text is not a host-key question.
// keyType is the upper-case key type in the question, such as ED25519, or '' when the question does not name one.
function parseHostKeyPrompt(prompt) {
  const fingerprint = /^(?:[\w-]+ )?key fingerprint is:? (SHA256:[A-Za-z0-9+/]+={0,2}|MD5:(?:[a-f0-9]{2}:){15}[a-f0-9]{2})\.?$/mi.exec(prompt)?.[1];
  const raw = /^The authenticity of host '(.+)' can't be established\.$/m.exec(prompt)?.[1];
  if (!raw) return null;
  const host = raw.replace(/ \([^()]+\)$/, '').toLowerCase();
  const accept = fingerprint && prompt.endsWith('(yes/no/[fingerprint])?') ? fingerprint : 'yes';
  const keyType = /^([\w-]+) key fingerprint is/mi.exec(prompt)?.[1]?.toUpperCase() ?? '';
  return { host, fingerprint, accept, keyType };
}
// known_hosts lines name hosts as "host", "host,ip" or "[host]:port". Entries are compared as written, case-insensitively.
function knownHostEntries(line) {
  return line.split(' ')[0].split(',').map(entry => entry.toLowerCase());
}
// ssh-keygen understands hashed entries (HashKnownHosts yes) and [host]:port forms, so it is the matcher.
const sshKeygen = windows ? path.join(system, 'OpenSSH', 'ssh-keygen.exe') : '/usr/bin/ssh-keygen';
const execute = promisify(execFile);
// ssh-keygen -l -F prints "# Host ... found: line N" comments and one line per matching key. Two layouts occur:
// "host TYPE SHA256:..." (-F) and "256 SHA256:... host (TYPE)" (-f). Both give the fingerprint and the upper-case type.
// A comment ends with REVOKED for an @revoked line or CA for an @cert-authority line. A CA key is not a host key, so it
// is dropped. A REVOKED key is returned with revoked: true, and it must never be trusted.
function parseKeygenEntries(stdout) {
  const found = [];
  let marker = '';
  for (const line of String(stdout).split('\n')) {
    if (line.startsWith('#')) { marker = /\bline \d+ (REVOKED|CA)\s*$/.exec(line)?.[1] ?? ''; continue; }
    const fingerprint = /SHA256:[A-Za-z0-9+/]+={0,2}/.exec(line)?.[0];
    const current = marker;
    marker = '';
    if (!fingerprint || current === 'CA') continue;
    const parenthesized = /\(([A-Za-z0-9-]+)\)\s*$/.exec(line)?.[1];
    const beforeFingerprint = line.slice(0, line.indexOf(fingerprint)).trim().split(/\s+/).at(-1);
    const bare = /^[A-Za-z][A-Za-z0-9-]*$/.test(beforeFingerprint) ? beforeFingerprint : '';
    const type = (parenthesized || bare).toUpperCase();
    const existing = found.find(entry => entry.fingerprint === fingerprint);
    if (existing) { if (current === 'REVOKED') existing.revoked = true; }
    else found.push({ fingerprint, type, ...(current === 'REVOKED' && { revoked: true }) });
  }
  return found;
}
function parseKeygenFingerprints(stdout) {
  return parseKeygenEntries(stdout).map(entry => entry.fingerprint);
}
// The keys a known_hosts file holds for a host, with their types. A missing file or host gives [].
// Only a missing file, or ssh-keygen's exit 1 with nothing on stderr, means "no entry". Any other failure, such as an
// unreadable file or a directory, throws, so the caller can tell a read failure from an empty file.
async function knownHostKeyEntries(file, host) {
  const info = await fs.stat(file).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  if (!info) return [];
  if (!info.isFile()) throw Error('known_hosts is not a regular file.');
  try {
    const { stdout } = await execute(sshKeygen, ['-l', '-F', host, '-f', file], { windowsHide: true });
    return parseKeygenEntries(stdout);
  } catch (error) {
    if (error.code === 1 && !String(error.stderr ?? '').trim()) return [];
    throw error;
  }
}
// The fingerprints a file trusts for a host. Revoked keys are left out, so they never count as trusted.
async function knownHostFingerprints(file, host) {
  return (await knownHostKeyEntries(file, host)).filter(entry => !entry.revoked).map(entry => entry.fingerprint);
}
// The known_hosts files OpenSSH reads for a connection, from ssh -G output (its effective settings, in order).
// Each keyword line lists its files separated by spaces. Without such a line the OpenSSH defaults are used.
const defaultUserKnownHostsFiles = ['~/.ssh/known_hosts', '~/.ssh/known_hosts2'];
const defaultGlobalKnownHostsFiles = windows ? [path.join(process.env.ProgramData || 'C:/ProgramData', 'ssh/ssh_known_hosts')] : ['/etc/ssh/ssh_known_hosts', '/etc/ssh/ssh_known_hosts2'];
// ssh -G joins a keyword's files with bare spaces. Each file it names starts with "/" or "~", so a token with neither
// continues the file before it, which keeps a path with a space whole.
function splitKnownHostsValue(text) {
  const files = [];
  for (const token of String(text).trim().split(/\s+/).filter(Boolean)) {
    if (!files.length || token.startsWith('/') || token.startsWith('~') || (windows && path.isAbsolute(token))) files.push(token);
    else files[files.length - 1] += ' ' + token;
  }
  return files;
}
function knownHostFilesFrom(stdout) {
  const lines = String(stdout).split('\n');
  const values = keyword => {
    const line = lines.find(text => text.startsWith(keyword + ' '));
    return line ? splitKnownHostsValue(line.slice(keyword.length + 1)) : [];
  };
  const expand = file => file === '~' ? os.homedir() : file.startsWith('~/') ? path.join(os.homedir(), file.slice(2)) : file;
  const user = values('userknownhostsfile');
  const system = values('globalknownhostsfile');
  return {
    userKnownHostsFiles: [...new Set((user.length ? user : defaultUserKnownHostsFiles).map(expand))],
    globalKnownHostsFiles: [...new Set((system.length ? system : defaultGlobalKnownHostsFiles).map(expand))],
  };
}
// The options that keep an agent connection to its own settings. The first known_hosts file is the connection's own
// empty file, the only one OpenSSH writes to. The user's files follow it read-only, so OpenSSH trusts and refuses keys
// the same way it does for the user. The system-wide files come from ssh -G, or are disabled when none are given.
// Prompt answers are still PromeFTP's, and FingerprintHash keeps prompt fingerprints in the SHA256 form PromeFTP reads.
// Auto-reply rules (PAM prompts) need keyboard-interactive, and password stays in the list so password-only servers still
// work. Without rules OpenSSH keeps its own order. The option overrides ~/.ssh/config for this connection only.
function preferredAuthOptions(hasRules) {
  return hasRules ? ['-o', 'PreferredAuthentications=publickey,keyboard-interactive,password'] : [];
}

function agentRestrictedOptions(config) {
  if (!config.knownHosts) throw Error('Agent connections need their own known_hosts file.');
  const userFiles = [...new Set([config.knownHosts, ...(config.userKnownHostsFiles ?? [])])];
  const systemValue = config.globalKnownHostsFiles?.length ? config.globalKnownHostsFiles.map(sshQuote).join(' ') : '/dev/null';
  return [...(config.configPath ? ['-F', config.configPath] : []), '-o', 'ForwardAgent=no', '-o', 'ForwardX11=no',
    '-o', 'IdentitiesOnly=yes', '-o', 'IdentityAgent=none', '-o', 'VerifyHostKeyDNS=no', '-o', 'UpdateHostKeys=no',
    '-o', 'FingerprintHash=sha256',
    '-o', 'UserKnownHostsFile=' + userFiles.map(sshQuote).join(' '), '-o', 'GlobalKnownHostsFile=' + systemValue];
}

function configArgs(config, includeConfigPath = true) {
  const args = [];
  if (includeConfigPath && config.configPath) args.push('-F', config.configPath);
  if (config.hostname) args.push('-o', 'HostName=' + config.hostname.replaceAll('%', '%%'));
  if (config.username) args.push('-l', config.username);
  if (config.port) args.push('-p', String(config.port));
  if (config.keyPath) args.push('-i', config.keyPath);
  if (config.pam) args.push('-o', 'KbdInteractiveAuthentication=yes');
  return args;
}

async function aliases(configPath) {
  const sshDirectory = path.join(os.homedir(), '.ssh');
  const seen = new Set();
  const names = new Set();
  const patterns = /"([^"]*)"|([^\s"]+)/g;
  async function read(file, depth) {
    if (depth > 16 || seen.size >= 200 || seen.has(file)) return;
    seen.add(file);
    let content;
    try {
      const info = await fs.stat(file);
      if (!info.isFile()) return;
      if (info.size > 2_000_000) throw Error('SSH config file is too large to edit in PromeFTP.');
      content = await fs.readFile(file, 'utf8');
    } catch (error) { if (error.code === 'ENOENT') return; throw error; }
    for (const line of content.split(/\r?\n/)) {
      const directive = /^\s*(Host|Include)\s*(?:=\s*|\s+)(.*)$/i.exec(line);
      if (!directive) continue;
      for (const token of directive[2].matchAll(patterns)) {
        const value = token[1] ?? token[2];
        if (value.startsWith('#')) break;
        if (directive[1].toLowerCase() === 'host') {
          if (value && !/[?*!\s]/.test(value)) names.add(value);
        } else {
          const absolute = value.startsWith('~/') ? path.join(os.homedir(), value.slice(2))
            : path.resolve(sshDirectory, value);
          if (!/[*?\[{}]/.test(absolute)) {
            await read(absolute, depth + 1);
            continue;
          }
          for await (const match of fs.glob(windows ? absolute.replaceAll('\\', '/') : absolute)) {
            if (seen.size >= 200) break;
            await read(match, depth + 1);
          }
        }
      }
    }
  }
  await read(configPath || path.join(sshDirectory, 'config'), 0);
  return [...names].sort((a, b) => a.localeCompare(b));
}

async function effectiveOutput(config) {
  const { stdout } = await execute(ssh, [...configArgs(config), '-G', '--', config.host], {
    timeout: 10000, maxBuffer: 256 * 1024, windowsHide: true,
  });
  return windows ? stdout.replace(/\r\n/g, '\n') : stdout;
}

function authEndpoint(stdout) {
  const safe = /^(hostname|user|port|proxyjump|proxycommand|kbdinteractiveauthentication|preferredauthentications|identityfile|identityagent|controlmaster|controlpath|kexalgorithms|stricthostkeychecking|userknownhostsfile) /;
  return stdout.split('\n').filter(line => safe.test(line)).join('\n');
}

async function effective(config) {
  return authEndpoint(await effectiveOutput(config));
}

// The HostName and User that ssh -G prints. Each key is printed once; a missing key is an empty string.
function parseAliasDetails(stdout) {
  const values = {};
  for (const line of String(stdout).split('\n')) {
    const match = /^(hostname|user) (.+)$/.exec(line.trim());
    if (match && !Object.hasOwn(values, match[1])) values[match[1]] = match[2];
  }
  return { hostname: values.hostname ?? '', user: values.user ?? '' };
}

// Resolves each alias with ssh -G for the alias search, eight at a time. Only plain alias names are run (no wildcards,
// negations, whitespace or leading dash). An alias that fails to resolve keeps its name and gets empty details.
const aliasDetailConcurrency = 8;
const aliasDetailLimit = 2000;
async function aliasDetails(configPath, names) {
  const plain = names
    .filter(name => typeof name === 'string' && name && !name.startsWith('-') && !/[\s?*!]/.test(name))
    .slice(0, aliasDetailLimit);
  const results = new Array(plain.length);
  let next = 0;
  async function worker() {
    while (next < plain.length) {
      const index = next++;
      const details = await effectiveOutput({ configPath, host: plain[index] }).then(parseAliasDetails, () => parseAliasDetails(''));
      results[index] = { name: plain[index], ...details };
    }
  }
  await Promise.all(Array.from({ length: Math.min(aliasDetailConcurrency, plain.length) }, worker));
  return results;
}

async function inspectIdentityFile(value) {
  const file = String(value || '').trim();
  if (!file || file === 'none') return null;
  const expanded = file === '~' ? os.homedir()
    : file.startsWith('~/') ? path.join(os.homedir(), file.slice(2)) : file;
  const resolved = path.isAbsolute(expanded) ? expanded : path.resolve(os.homedir(), expanded);
  for (const candidate of [resolved, resolved + '.pub']) {
    try { if ((await fs.stat(candidate)).isFile()) return { path: resolved, available: true }; }
    catch {}
  }
  return { path: resolved, available: false };
}

// Ends a child process. The normal signal goes first; a process still running after graceMs gets SIGKILL, because a
// server that never answers can leave ssh where the normal signal does nothing. isRunning says whether it has exited.
function endProcess(child, isRunning, graceMs = 1000) {
  try { child.kill(); } catch {}
  const timer = setTimeout(() => {
    if (isRunning()) try { child.kill('SIGKILL'); } catch {}
  }, graceMs);
  timer.unref();
}
const childRunning = child => child.exitCode === null && child.signalCode === null;

function subsystem(socket, onError) {
  const child = spawn(ssh, [
    '-F', '/dev/null', '-S', socket, '-o', 'ProxyCommand=false',
    '-o', 'BatchMode=yes', '-T', '-s', '--', 'localhost', 'sftp',
  ], { stdio: ['pipe', 'pipe', 'pipe'] });
  // ssh2's SFTP packet engine runs over an already authenticated byte stream.
  const channel = new SFTP({ _protocol: {
    channelData: (_id, bytes) => child.stdin.write(bytes),
    channelClose: () => child.kill(),
  } }, { type: 'session', outgoing: { id: 0, state: 'open', window: Infinity, packetSize: 262144 } });
  child.stdout.on('data', bytes => {
    try { channel.push(bytes); } catch (error) { onError(error.message); child.kill(); }
  });
  child.stderr.on('data', bytes => onError(bytes.toString().trim()));
  child.on('error', error => onError(error.message));
  child.stdin.on('error', error => {
    if (error.code !== 'EPIPE') onError(error.message);
    child.kill();
  });
  channel.on('error', error => { onError(error.message); child.kill(); });
  child.once('close', code => {
    channel.outgoing.state = 'closed';
    channel.push(null);
    if (code) onError('SFTP subsystem exited (' + code + ')');
    channel.emit('close');
  });
  channel._init();
  // close() ends this process too, so a stuck SFTP subsystem cannot outlive its pane.
  channel.child = child;
  return channel;
}

async function start(config, mode, size, notify, responseRules, strictHostKey = '', useKeychain = false, password = '', onPasswordUsed, agent = false) {
  if (windows) return require('./windows-ssh.cjs').start(config, mode, size, notify, responseRules, strictHostKey, useKeychain, password, onPasswordUsed, agent);
  // Keep the Unix socket path short and private.
  const directory = await fs.mkdtemp('/tmp/promeftp-');
  const socket = path.join(directory, 'mux');
  const masterOptions = [
    '-S', socket, '-o', 'ControlMaster=yes', '-o', 'ControlPersist=no',
    '-o', 'ForkAfterAuthentication=no', '-o', 'ClearAllForwardings=yes',
  ];
  let terminal;
  let auth;
  let timer;
  let channel;
  let stopped = false;
  let isReady = false;
  let checking = false;
  let socketFound = false;
  let terminalExited = false;
  const shells = new Set();

  function close() {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    for (const shell of shells) { try { shell.kill(); } catch {} }
    shells.clear();
    const subsystemChild = channel?.child;
    channel?.destroy();
    auth?.close();
    if (terminal) endProcess(terminal, () => !terminalExited);
    if (subsystemChild) endProcess(subsystemChild, () => childRunning(subsystemChild));
    fs.rm(directory, { recursive: true, force: true }).catch(() => {});
  }
  function ready() {
    if (stopped || isReady) return;
    isReady = true;
    auth?.clear();
    notify('ready');
  }
  function failed(message) {
    if (!stopped && message) notify('error', message);
  }
  function exited(code) {
    if (stopped) return;
    if (code) failed('OpenSSH exited (' + code + '). See terminal output.');
    close();
    notify('closed');
  }
  async function check() {
    if (checking || stopped || socketFound) return;
    checking = true;
    try {
      const info = await fs.stat(socket);
      if (stopped || !info.isSocket()) return;
      socketFound = true;
      clearInterval(timer);
      if (mode !== 'sftp') ready();
      else {
        channel = subsystem(socket, failed);
        channel.once('ready', ready);
        channel.once('close', () => exited());
      }
    } catch (error) {
      if (error.code !== 'ENOENT') { failed(error.message); exited(); }
    } finally { checking = false; }
  }
  try {
    const rules = askpass.validateRules(responseRules);
    const authOptions = process.platform === 'darwin' && !useKeychain ? ['-o', 'UseKeychain=no'] : [];
    auth = await askpass.open(directory, rules, () => terminal?.pid, notify, password, onPasswordUsed);
    if (rules.size || strictHostKey) authOptions.push(
      '-o', 'StrictHostKeyChecking=' + (strictHostKey || 'ask'), '-o', 'NoHostAuthenticationForLocalhost=no',
    );
    authOptions.push(...preferredAuthOptions(rules.size > 0));
    // SFTP keepalives: a network that drops without a reset (sleep, Wi-Fi change) would otherwise leave the master
    // silent, so SFTP requests wait forever. Failing the master here closes the session and offers Reconnect.
    const modeOptions = mode === 'ssh' ? ['-tt'] :
      ['-N', '-o', 'RemoteCommand=none', '-o', 'PermitLocalCommand=no',
        ...(mode === 'sftp' ? ['-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3'] : [])];
    // Each agent connection gets its own empty known_hosts in the connection directory, removed on close.
    const restricted = agent ? agentRestrictedOptions({ ...config, knownHosts: path.join(directory, 'known_hosts') }) : [];
    terminal = pty.spawn(ssh, [...restricted, ...masterOptions, ...modeOptions, ...authOptions, ...configArgs(config, !agent), '--', config.host], {
      name: 'xterm-256color', cols: size.cols || 80, rows: size.rows || 24,
      cwd: os.homedir(), env: { ...process.env, ...auth?.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' },
    });
    // Once the remote shell sends bytes, the ControlMaster socket usually exists already. Probe immediately so a fast
    // login banner and first prompt are not held behind the 100ms poll interval.
    terminal.onData(data => {
      if (!isReady && !socketFound) check();
      notify('data', data);
    });
    terminal.onExit(({ exitCode }) => {
      terminalExited = true;
      exited(exitCode);
    });
    timer = setInterval(check, 100);
  } catch (error) {
    close();
    throw error;
  }

  return {
    close,
    answer(id, value) { return auth?.reply(id, value); },
    get channel() { return channel; },
    // The SFTP connection also runs commands (for backups) on the same ControlMaster socket. Agent exec sessions keep it.
    ...(((agent && mode === 'exec') || mode === 'sftp') && { exec(command, signal) {
      if (stopped || !isReady) throw Error('SSH session is unavailable.');
      return spawn(ssh, ['-F', '/dev/null', '-S', socket, '-o', 'ProxyCommand=/usr/bin/false',
        '-o', 'BatchMode=yes', '-T', '--', 'localhost', command], { signal, stdio: ['ignore', 'pipe', 'pipe'] });
    } }),
    // Agent sessions can also open an interactive user shell on the same socket (no re-authentication, no askpass).
    ...((agent && mode === 'exec') && { shell(shellSize, onData, onExit) {
      if (stopped || !isReady) throw Error('SSH session is unavailable.');
      const shell = pty.spawn(ssh, ['-F', '/dev/null', '-S', socket, '-o', 'ProxyCommand=/usr/bin/false',
        '-o', 'BatchMode=yes', '-tt', '--', 'localhost'], {
        name: 'xterm-256color', cols: shellSize?.cols || 80, rows: shellSize?.rows || 24,
        cwd: os.homedir(), env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' },
      });
      shells.add(shell);
      let ended = false;
      shell.onData(data => { if (!ended) onData(data); });
      shell.onExit(({ exitCode }) => {
        shells.delete(shell);
        if (ended) return;
        ended = true;
        onExit(exitCode);
      });
      return {
        input(data) { if (!ended) shell.write(data); },
        resize(cols, rows) { if (!ended && cols > 0 && rows > 0) shell.resize(cols, rows); },
        close() { if (!ended) { ended = true; shells.delete(shell); try { shell.kill(); } catch {} } },
      };
    } }),
    input(data) { if (!stopped) terminal.write(data); },
    resize(cols, rows) { if (!stopped && cols > 0 && rows > 0) terminal.resize(cols, rows); },
  };
}

function startLocal(size, notify) {
  const user = os.userInfo();
  const shell = windows ? path.join(system, 'WindowsPowerShell/v1.0/powershell.exe') : user.shell || '/bin/zsh';
  const terminal = pty.spawn(shell, windows ? ['-NoLogo'] : ['-l'], {
    name: 'xterm-256color', cols: size.cols || 80, rows: size.rows || 24,
    cwd: user.homedir,
    env: { ...process.env, SHELL: shell, TERM: 'xterm-256color', COLORTERM: 'truecolor' },
  });
  let closed = false;
  terminal.onData(data => { if (!closed) notify('data', data); });
  terminal.onExit(({ exitCode }) => {
    if (closed) return;
    closed = true;
    if (exitCode) notify('error', 'Shell exited (' + exitCode + ').');
    notify('closed');
  });
  setImmediate(() => { if (!closed) notify('ready'); });
  return {
    close() { if (!closed) { closed = true; terminal.kill(); } },
    input(data) { if (!closed) terminal.write(data); },
    resize(cols, rows) { if (!closed && cols > 0 && rows > 0) terminal.resize(cols, rows); },
  };
}

module.exports = { preferredAuthOptions, aliases, aliasDetails, parseAliasDetails, effective, effectiveOutput, authEndpoint, inspectIdentityFile, start, startLocal,
  parseHostKeyPrompt, parseKeygenEntries, parseKeygenFingerprints, knownHostKeyEntries, knownHostFingerprints, knownHostFilesFrom,
  agentRestrictedOptions, endProcess };

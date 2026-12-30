// Characterization tests for the pure parsers in openssh.cjs. Functions that start ssh, ssh-keygen or a PTY are not called here.
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseHostKeyPrompt, authEndpoint, parseKeygenFingerprints, parseKeygenEntries, knownHostFingerprints, agentRestrictedOptions,
  knownHostFilesFrom, knownHostKeyEntries } = require('../src/ssh/openssh.cjs');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fsp = require('node:fs/promises');
const os = require('node:os');
const pathModule = require('node:path');
const execFileAsync = promisify(execFile);

const question = "Are you sure you want to continue connecting (yes/no/[fingerprint])?";

test('a host key question with a fingerprint is accepted by fingerprint', () => {
  const prompt = `The authenticity of host 'example.invalid (203.0.113.5)' can't be established.\nED25519 key fingerprint is SHA256:abcDEF+/09=.\n${question}`;
  assert.deepEqual(parseHostKeyPrompt(prompt), { host: 'example.invalid', fingerprint: 'SHA256:abcDEF+/09=', accept: 'SHA256:abcDEF+/09=', keyType: 'ED25519' });
});

test('the host name is lowercased and the address in parentheses is removed', () => {
  const prompt = "The authenticity of host 'Example.INVALID (203.0.113.5)' can't be established.";
  assert.equal(parseHostKeyPrompt(prompt).host, 'example.invalid');
});

test('without the fingerprint question the answer is yes', () => {
  const prompt = "The authenticity of host 'example.invalid' can't be established.\nECDSA key fingerprint is SHA256:xyz.";
  assert.deepEqual(parseHostKeyPrompt(prompt), { host: 'example.invalid', fingerprint: 'SHA256:xyz', accept: 'yes', keyType: 'ECDSA' });
});

test('an MD5 fingerprint is recognised', () => {
  const md5 = Array.from({ length: 16 }, () => 'ab').join(':');
  const prompt = `The authenticity of host 'example.invalid' can't be established.\nRSA key fingerprint is MD5:${md5}.\n${question}`;
  assert.equal(parseHostKeyPrompt(prompt).fingerprint, `MD5:${md5}`);
});

test('text that is not a host key question returns null', () => {
  assert.equal(parseHostKeyPrompt('user@example.invalid password:'), null);
  assert.equal(parseHostKeyPrompt(''), null);
});

test('authEndpoint keeps only the connection settings that are safe to show', () => {
  const stdout = [
    'hostname example.invalid',
    'user alice',
    'port 2222',
    'proxyjump bastion.invalid',
    'identityfile ~/.ssh/id_ed25519',
    'localforward 8080 localhost:80',
    'sendenv LANG',
    'remoteforward 9000 localhost:9000',
  ].join('\n');
  assert.equal(authEndpoint(stdout), [
    'hostname example.invalid',
    'user alice',
    'port 2222',
    'proxyjump bastion.invalid',
    'identityfile ~/.ssh/id_ed25519',
  ].join('\n'));
});

test('authEndpoint needs the key followed by a space, so similar keys are dropped', () => {
  assert.equal(authEndpoint('hostnames example.invalid\nuser\nport'), '');
  assert.equal(authEndpoint(''), '');
});

// Output of `ssh-keygen -l -F host -f file` as OpenSSH 10 prints it for a plain and a hashed entry.
test('parseKeygenFingerprints reads the SHA256 fingerprint from a real ssh-keygen answer', () => {
  const plain = '# Host example.invalid found: line 1 \nexample.invalid ED25519 SHA256:2x4rVmPgLrZC3BCyj4QvzB6Q+6EznY3lUyA/oa5tnZg\n';
  assert.deepEqual(parseKeygenFingerprints(plain), ['SHA256:2x4rVmPgLrZC3BCyj4QvzB6Q+6EznY3lUyA/oa5tnZg']);
});

test('parseKeygenFingerprints skips comment lines and keeps each fingerprint once', () => {
  const output = '# Host example.invalid found: line 3\n256 SHA256:abc example.invalid (ED25519)\n256 SHA256:abc example.invalid (ED25519)\n';
  assert.deepEqual(parseKeygenFingerprints(output), ['SHA256:abc']);
});

test('parseKeygenFingerprints reads a hashed host line too', () => {
  assert.deepEqual(parseKeygenFingerprints('256 SHA256:hashed1 |1|abc=|def= (ED25519)\n'), ['SHA256:hashed1']);
});

test('parseKeygenFingerprints gives an empty list for empty output or a comment only', () => {
  assert.deepEqual(parseKeygenFingerprints(''), []);
  assert.deepEqual(parseKeygenFingerprints('# Host example.invalid found: line 3\n'), []);
});

test('knownHostFingerprints returns an empty list for a file that does not exist', async () => {
  assert.deepEqual(await knownHostFingerprints('/var/empty-promeftp-test/known_hosts', 'example.invalid'), []);
});

test('agentRestrictedOptions names only the agent known_hosts file, never ~/.ssh/known_hosts', () => {
  const args = agentRestrictedOptions({ configPath: '', knownHosts: '/x/k' });
  assert.ok(args.includes('UserKnownHostsFile="/x/k"'));
  assert.equal(args.join(' ').includes('~/.ssh/known_hosts'), false);
  assert.ok(args.includes('IdentityAgent=none'));
  assert.ok(args.includes('IdentitiesOnly=yes'));
  assert.equal(args.includes('-F'), false);
});

test('agentRestrictedOptions adds the config file first and escapes quotes in the path', () => {
  const args = agentRestrictedOptions({ configPath: '/dev/null', knownHosts: '/x/"k' });
  assert.deepEqual(args.slice(0, 2), ['-F', '/dev/null']);
  assert.ok(args.includes('UserKnownHostsFile="/x/\\"k"'));
});

test('agentRestrictedOptions refuses to run without the agent known_hosts file', () => {
  assert.throws(() => agentRestrictedOptions({ configPath: '' }), /own known_hosts file/);
});

test('agentRestrictedOptions puts the connection file first, then the user files, each quoted, and sets FingerprintHash sha256', () => {
  const args = agentRestrictedOptions({ configPath: '', knownHosts: '/tmp/agent/known_hosts',
    userKnownHostsFiles: ['/Users/a/.ssh/known_hosts', '/Users/a/My Keys/kh', '/tmp/agent/known_hosts'],
    globalKnownHostsFiles: ['/etc/ssh/ssh_known_hosts'] });
  assert.ok(args.includes('UserKnownHostsFile="/tmp/agent/known_hosts" "/Users/a/.ssh/known_hosts" "/Users/a/My Keys/kh"'));
  assert.equal(args.filter(arg => arg.startsWith('UserKnownHostsFile=')).length, 1);
  assert.ok(args.includes('GlobalKnownHostsFile="/etc/ssh/ssh_known_hosts"'));
  assert.ok(args.includes('FingerprintHash=sha256'));
});

test('knownHostFilesFrom reads the user and system files from ssh -G and keeps a path with a space whole', () => {
  const files = knownHostFilesFrom('hostname example.invalid\nuserknownhostsfile /Users/a/.ssh/known_hosts /Users/a/My Keys/kh /Users/a/.ssh/kh2\n' +
    'globalknownhostsfile /etc/ssh/ssh_known_hosts /etc/ssh/ssh_known_hosts2\n');
  assert.deepEqual(files, { userKnownHostsFiles: ['/Users/a/.ssh/known_hosts', '/Users/a/My Keys/kh', '/Users/a/.ssh/kh2'],
    globalKnownHostsFiles: ['/etc/ssh/ssh_known_hosts', '/etc/ssh/ssh_known_hosts2'] });
});

test('knownHostFilesFrom expands ~ and falls back to ~/.ssh/known_hosts and known_hosts2 when ssh -G gives no line', () => {
  const home = os.homedir();
  assert.deepEqual(knownHostFilesFrom('userknownhostsfile ~/.ssh/kh\n').userKnownHostsFiles, [pathModule.join(home, '.ssh/kh')]);
  assert.deepEqual(knownHostFilesFrom('').userKnownHostsFiles,
    [pathModule.join(home, '.ssh/known_hosts'), pathModule.join(home, '.ssh/known_hosts2')]);
  assert.deepEqual(knownHostFilesFrom('').globalKnownHostsFiles, ['/etc/ssh/ssh_known_hosts', '/etc/ssh/ssh_known_hosts2']);
});

test('parseKeygenEntries drops a CA line, flags a REVOKED line, and keeps a key that is both revoked and listed once', () => {
  const output = '# Host a.invalid found: line 1 \na.invalid ED25519 SHA256:good\n' +
    '# Host a.invalid found: line 2 REVOKED\na.invalid ECDSA SHA256:bad\n' +
    '# Host a.invalid found: line 3 CA\na.invalid RSA SHA256:authority\n' +
    '# Host a.invalid found: line 4 \na.invalid ECDSA SHA256:bad\n';
  assert.deepEqual(parseKeygenEntries(output), [
    { fingerprint: 'SHA256:good', type: 'ED25519' },
    { fingerprint: 'SHA256:bad', type: 'ECDSA', revoked: true },
  ]);
  assert.deepEqual(parseKeygenEntries('# Host a.invalid found: line 3 CA\na.invalid RSA SHA256:authority\n'), []);
});

test('a real known_hosts file: a revoked key is flagged, a CA key is dropped, and only trusted keys are fingerprints', async () => {
  const dir = await fsp.mkdtemp(pathModule.join(os.tmpdir(), 'promeftp-kh-markers-'));
  try {
    const publicKey = async name => {
      await execFileAsync('/usr/bin/ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', pathModule.join(dir, name)]);
      return (await fsp.readFile(pathModule.join(dir, name + '.pub'), 'utf8')).trim().split(' ').slice(0, 2).join(' ');
    };
    const good = await publicKey('good');
    const revoked = await publicKey('revoked');
    const authority = await publicKey('authority');
    const file = pathModule.join(dir, 'known_hosts');
    await fsp.writeFile(file, `example.invalid ${good}\n@revoked example.invalid ${revoked}\n@cert-authority *.invalid ${authority}\n`);
    const entries = await knownHostKeyEntries(file, 'example.invalid');
    assert.equal(entries.length, 2);
    assert.equal(entries.filter(entry => entry.revoked).length, 1);
    const trusted = entries.find(entry => !entry.revoked);
    assert.equal(trusted.type, 'ED25519');
    assert.deepEqual(await knownHostFingerprints(file, 'example.invalid'), [trusted.fingerprint]);
    assert.deepEqual(await knownHostKeyEntries(file, 'www.invalid'), []);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('parseHostKeyPrompt gives the key type in upper case, or an empty string when the question names none', () => {
  const rsa = `The authenticity of host 'example.invalid' can't be established.\nrsa key fingerprint is SHA256:r1.\n${question}`;
  assert.equal(parseHostKeyPrompt(rsa).keyType, 'RSA');
  const ecdsa = `The authenticity of host 'example.invalid' can't be established.\nECDSA key fingerprint is SHA256:e1.\n${question}`;
  assert.equal(parseHostKeyPrompt(ecdsa).keyType, 'ECDSA');
  const none = "The authenticity of host 'example.invalid' can't be established.";
  assert.equal(parseHostKeyPrompt(none).keyType, '');
});

test('parseKeygenEntries reads type and fingerprint from the parenthesized layout', () => {
  assert.deepEqual(parseKeygenEntries('256 SHA256:abc example.invalid (ED25519)\n# Host x found: line 3'),
    [{ fingerprint: 'SHA256:abc', type: 'ED25519' }]);
  assert.deepEqual(parseKeygenEntries(''), []);
});

test('parseKeygenEntries reads the type from the layout ssh-keygen -F prints on this Mac', () => {
  const output = '# Host example.invalid found: line 1 \nexample.invalid ED25519 SHA256:2x4rVmPgLrZC3BCyj4QvzB6Q+6EznY3lUyA/oa5tnZg\n';
  assert.deepEqual(parseKeygenEntries(output),
    [{ fingerprint: 'SHA256:2x4rVmPgLrZC3BCyj4QvzB6Q+6EznY3lUyA/oa5tnZg', type: 'ED25519' }]);
});

test('the agent options also turn off the system-wide known_hosts file', () => {
  const args = agentRestrictedOptions({ configPath: '', knownHosts: '/x/k' });
  assert.ok(args.includes('GlobalKnownHostsFile=/dev/null'));
  assert.equal(args.join(' ').includes('.ssh'), false);
});

test('knownHostKeyEntries: a missing file has no entries, but a directory is a read failure', async () => {
  const { knownHostKeyEntries } = require('../src/ssh/openssh.cjs');
  assert.deepEqual(await knownHostKeyEntries('/var/empty-promeftp-test/known_hosts', 'example.invalid'), []);
  const dir = await require('node:fs/promises').mkdtemp(require('node:path').join(require('node:os').tmpdir(), 'promeftp-kh-'));
  try {
    await assert.rejects(knownHostKeyEntries(dir, 'example.invalid'), /not a regular file/);
  } finally {
    await require('node:fs/promises').rm(dir, { recursive: true, force: true });
  }
});

// shell() starts a PTY on the agent ControlMaster socket, so it is checked from the source text instead of running ssh.
const sshSource = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src/ssh/openssh.cjs'), 'utf8');
const shellBlock = sshSource.slice(sshSource.indexOf('shell(shellSize, onData, onExit)'), sshSource.indexOf('input(data) { if (!stopped) terminal.write(data); }'));

test('shell is exposed only on agent exec connections', () => {
  assert.match(sshSource, /\(\(agent && mode === 'exec'\) && \{ shell\(shellSize, onData, onExit\)/);
  assert.equal((sshSource.match(/shell\(shellSize, onData, onExit\)/g) || []).length, 1);
});

test('shell reuses the existing socket as an interactive session without authentication', () => {
  assert.ok(shellBlock.length > 100);
  for (const option of ["'-tt'", "'BatchMode=yes'", "'ProxyCommand=/usr/bin/false'", "'-S', socket"]) assert.ok(shellBlock.includes(option), option);
  assert.match(shellBlock, /stopped \|\| !isReady\) throw Error\('SSH session is unavailable\.'\)/);
  // No askpass environment, so a password or OTP prompt can never be answered from here.
  assert.equal(/auth\??\.env|SSH_ASKPASS|askpass/i.test(shellBlock), false);
});

test('closing the master kills every open user shell', () => {
  const closeBlock = sshSource.slice(sshSource.indexOf('function close() {'), sshSource.indexOf('function ready() {'));
  assert.match(closeBlock, /for \(const shell of shells\)[\s\S]*shell\.kill\(\)/);
});

// Auto-reply rules must not drop plain password auth (review R08).
test('R08: auto-reply rules keep password in PreferredAuthentications; no rules add no option', () => {
  const { preferredAuthOptions } = require('../src/ssh/openssh.cjs');
  assert.deepEqual(preferredAuthOptions(true), ['-o', 'PreferredAuthentications=publickey,keyboard-interactive,password']);
  assert.deepEqual(preferredAuthOptions(false), []);
});

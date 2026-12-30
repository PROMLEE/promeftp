// Authentication commands for one-time code prompts: output rules, the reuse guard with a fake clock, the command
// text rules, and the runner (run against /bin/sh with harmless commands). No SSH, no Electron.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { validCommand, validName, validEntry, codeFrom, selectOtpEntry, otpMatches, fetchCode, runLoginShell, REUSE_MS, POLL_MS, MAX_WAIT_MS } = require('../src/auth/auth-command.cjs');

// A fake clock: sleep() advances it, so the wait logic runs without real time.
function clock(start = 0) {
  let current = start;
  return { now: () => current, sleep: async ms => { current += ms; } };
}

function scripted(outputs) {
  const calls = [];
  const run = async command => {
    calls.push(command);
    const next = outputs[Math.min(calls.length - 1, outputs.length - 1)];
    if (next instanceof Error) throw next;
    return next;
  };
  return { run, calls };
}

test('the last non-empty line of output is the code; earlier banner lines are ignored', () => {
  assert.equal(codeFrom('123456\n'), '123456');
  assert.equal(codeFrom('Welcome to zsh, last login 10:00\nWarning: rc file\n\n  287082  \r\n'), '287082');
  assert.equal(codeFrom('banner 123\n\n654321'), '654321');
  assert.equal(codeFrom('1234'), '1234');
  assert.equal(codeFrom('1234567890'), '1234567890');
});

test('output whose last line is not a 4 to 10 digit code is not used', () => {
  for (const bad of ['', '\n\n', '123456\nnot a code', '123', '12345678901', 'Code: 123456', '123 456', '123456 extra', undefined]) {
    assert.equal(codeFrom(bad), null, `accepted ${JSON.stringify(bad)}`);
  }
});

test('a valid code answers at once and runs the command once', async () => {
  const { run, calls } = scripted(['287082\n']);
  const result = await fetchCode({ run, command: 'otp code pam', ...clock(59_000) });
  assert.deepEqual(result, { ok: true, code: '287082' });
  assert.deepEqual(calls, ['otp code pam']);
});

test('a failed run, a timeout, bad output or a missing code gives no answer', async () => {
  for (const outputs of [[new Error('failed')], ['not a code\n'], ['']]) {
    const { run, calls } = scripted(outputs);
    const result = await fetchCode({ run, command: 'otp code pam', ...clock() });
    assert.deepEqual(result, { ok: false, reason: 'failed' });
    assert.equal(calls.length, 1, 'a failed command is not retried');
  }
});

test('the same code as the last one used waits for a new code', async () => {
  const waits = [];
  const { run, calls } = scripted(['111111\n', '111111\n', '222222\n']);
  const fake = clock(30_000);
  const result = await fetchCode({
    run, command: 'otp code pam', lastCode: '111111', lastCodeAt: 20_000,
    now: fake.now, sleep: async ms => { waits.push(ms); await fake.sleep(ms); }, onWait: () => waits.push('wait'),
  });
  assert.deepEqual(result, { ok: true, code: '222222' });
  assert.equal(calls.length, 3);
  assert.deepEqual(waits, ['wait', POLL_MS, 'wait', POLL_MS]);
});

test('an unchanged code gives up within the wait limit instead of answering again', async () => {
  const fake = clock(0);
  const { run, calls } = scripted(['333333\n']);
  const result = await fetchCode({ run, command: 'otp code pam', lastCode: '333333', lastCodeAt: 0, now: fake.now, sleep: fake.sleep });
  assert.deepEqual(result, { ok: false, reason: 'unchanged' });
  assert.ok(fake.now() <= MAX_WAIT_MS, `waited ${fake.now()} ms`);
  assert.ok(calls.length >= 2 && calls.length <= Math.floor(MAX_WAIT_MS / POLL_MS) + 1, `ran ${calls.length} times`);
});

test('the same code is accepted again after the reuse window', async () => {
  const { run } = scripted(['444444\n']);
  const result = await fetchCode({ run, command: 'otp code pam', lastCode: '444444', lastCodeAt: 0, ...clock(REUSE_MS) });
  assert.deepEqual(result, { ok: true, code: '444444' });
});

test('command text is one trimmed line of at most 500 characters', () => {
  assert.equal(validCommand('  otp code pam  '), 'otp code pam');
  for (const bad of ['', '   ', 'otp\ncode', 'otp\0', 'x'.repeat(501), undefined, 42]) {
    assert.throws(() => validCommand(bad), /single-line command/, `accepted ${JSON.stringify(bad)}`);
  }
});

test('the runner starts an interactive login shell (-ilc) with the command as one argument', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'promeftp-shell-'));
  const script = path.join(dir, 'shell');
  fs.writeFileSync(script, '#!/bin/sh\nprintf "%s|%s|%s\\n" "$1" "$2" "$3"\n', { mode: 0o755 });
  try {
    assert.equal(await runLoginShell('otp code pam', { shell: script }), '-ilc|otp code pam|\n');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the runner returns stdout from a login shell and rejects failures', async () => {
  assert.equal(await runLoginShell("printf '123456\\n'", { shell: '/bin/sh' }), '123456\n');
  await assert.rejects(runLoginShell('exit 3', { shell: '/bin/sh' }), /failed/);
  await assert.rejects(runLoginShell('sleep 5', { shell: '/bin/sh', timeout: 200 }), /failed/);
  await assert.rejects(runLoginShell('head -c 10000 /dev/zero', { shell: '/bin/sh' }), /failed/);
  await assert.rejects(runLoginShell('echo 1', { shell: '/nonexistent/shell' }), /failed/);
});

test('the runner closes stdin so a command that reads input does not hang', async () => {
  // `cat` reads stdin until EOF; with stdin closed it prints nothing and exits 0.
  assert.equal(await runLoginShell('cat', { shell: '/bin/sh', timeout: 2000 }), '');
});

const entries = [
  { id: 'a', name: 'Office', command: 'otp code pam', prompt: 'Verification code: ', match: 'exact' },
  { id: 'b', name: 'Lab', command: 'otp code lab', prompt: '^OTP .*:$', match: 'regex' },
];

test('a bookmark uses its own entry, the global one for empty or missing ids, and none for off', () => {
  assert.equal(selectOtpEntry({ entries, globalId: 'a', value: 'b' }).id, 'b');
  assert.equal(selectOtpEntry({ entries, globalId: 'a', value: '' }).id, 'a');
  assert.equal(selectOtpEntry({ entries, globalId: 'a', value: 'gone' }).id, 'a', 'missing id behaves like empty');
  assert.equal(selectOtpEntry({ entries, globalId: '', value: '' }), null);
  assert.equal(selectOtpEntry({ entries, globalId: 'a', value: 'off' }), null);
  assert.equal(selectOtpEntry({ entries: [], globalId: 'a' }), null);
});

test('exact entries match the raw or normalized question, regex entries match the normalized question', () => {
  assert.equal(otpMatches(entries[0], '(user@host) Verification code: '), true);
  assert.equal(otpMatches(entries[0], 'Verification code: '), true);
  assert.equal(otpMatches(entries[0], 'Verification code'), false);
  assert.equal(otpMatches(entries[1], 'OTP token:'), true);
  assert.equal(otpMatches(entries[1], '(me@host) OTP token:'), true);
  assert.equal(otpMatches(entries[1], 'Password:'), false);
});

test('an entry is checked like a rule: name, command, question and pattern validity, unique names', () => {
  assert.deepEqual(validEntry({ name: ' Office ', command: ' otp code pam ', prompt: ' Verification code: ', match: 'exact' }, { entries, id: 'a' }),
    { name: 'Office', command: 'otp code pam', prompt: 'Verification code:', match: 'exact' });
  assert.equal(validEntry({ name: 'Office', command: 'otp x', prompt: 'p' }, { entries, id: 'a' }).name, 'Office');
  assert.throws(() => validEntry({ name: 'office', command: 'otp x', prompt: 'p' }, { entries }), /already used/);
  assert.throws(() => validEntry({ name: '', command: 'otp x', prompt: 'p' }, { entries }), /1 to 40/);
  assert.throws(() => validName('x'.repeat(41)), /1 to 40/);
  assert.throws(() => validEntry({ name: 'N', command: 'otp x', prompt: '(' , match: 'regex' }, { entries }), /regular expression/);
  assert.throws(() => validEntry({ name: 'N', command: 'otp x', prompt: 'a\nb' }, { entries }), /question/);
  assert.throws(() => validEntry({ name: 'N', command: '', prompt: 'p' }, { entries }), /command/);
});

test('the reuse guard uses a new entry code only after the period changes', async () => {
  // Covered by the fetchCode tests above; this checks the same behavior for a second entry with its own state.
  const fake = clock(1000);
  const first = await fetchCode({ run: async () => '555555\n', command: entries[0].command, lastCode: '555555', lastCodeAt: 0, now: fake.now, sleep: fake.sleep });
  assert.equal(first.reason, 'unchanged');
  const second = await fetchCode({ run: async () => '555555\n', command: entries[1].command, now: fake.now, sleep: fake.sleep });
  assert.deepEqual(second, { ok: true, code: '555555' });
});

// OTP entries are saved trimmed, so an exact entry must match a question that ends with a space.
test('an exact OTP entry matches a question with trailing spaces and with the prefix', () => {
  const { otpMatches } = require('../src/auth/auth-command.cjs');
  const entry = { id: 'o', prompt: 'Verification code:', match: 'exact' };
  assert.equal(otpMatches(entry, 'Verification code: '), true);
  assert.equal(otpMatches(entry, '(user@host) Verification code: '), true);
  assert.equal(otpMatches(entry, 'Verification code:'), true);
  assert.equal(otpMatches(entry, 'Enter verification code: '), false);
});

// A timed-out OTP command takes its child processes with it (review R09). The command starts a `sleep` that writes its
// pid to a file; after the timeout that sleep must be gone too, not only the shell.
test('R09: a timed-out OTP command kills its child processes as well as the shell', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'promeftp-otp-'));
  const pidFile = path.join(dir, 'pid');
  try {
    await assert.rejects(runLoginShell(`sleep 30 & echo $! > '${pidFile}'; wait`, { shell: '/bin/sh', timeout: 400 }), /failed/);
    const pid = Number(fs.readFileSync(pidFile, 'utf8').trim());
    assert.ok(pid > 0);
    let alive = true;
    for (let i = 0; i < 40 && alive; i++) {
      await new Promise(resolve => setTimeout(resolve, 50));
      try { process.kill(pid, 0); } catch { alive = false; }
    }
    assert.equal(alive, false, `child sleep ${pid} is still running after the timeout`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

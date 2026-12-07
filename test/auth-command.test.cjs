// Authentication commands for one-time code prompts: output rules, the reuse guard with a fake clock, the command
// text rules, and the runner (run against /bin/sh with harmless commands). No SSH, no Electron.
const test = require('node:test');
const assert = require('node:assert/strict');
const { validCommand, codeFrom, fetchCode, runLoginShell, REUSE_MS, POLL_MS, MAX_WAIT_MS } = require('../auth-command.cjs');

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

test('the first line of output is the code', () => {
  assert.equal(codeFrom('123456\n'), '123456');
  assert.equal(codeFrom('  12345678  \r\nignored'), '12345678');
  assert.equal(codeFrom('1234'), '1234');
  assert.equal(codeFrom('1234567890'), '1234567890');
});

test('output that is not a 4 to 10 digit code is not used', () => {
  for (const bad of ['', '\n123456', '123', '12345678901', 'Code: 123456', '123 456', '12a456', '123456 extra', undefined]) {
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

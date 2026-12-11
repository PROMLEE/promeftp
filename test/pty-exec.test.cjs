// The shell-path runner for agent commands. The parser and cleaner are pure. The runner is tested with a scripted fake
// pty, and once with a real local /bin/sh through node-pty (no ssh, no network, no user files).
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const { createOutputParser, createCleaner, payloadFor, createPtyRunner, SETUP, OUTPUT_LIMIT } = require('../pty-exec.cjs');

const ID = 'a1b2';
const B = `\n__PFTP_B_${ID}__\n`;
const E = code => `\n__PFTP_E_${ID}__:${code}\n`;

// Feeds the parser chunks and collects what it releases and the exit code.
function parse(id, chunks) {
  const parser = createOutputParser(id);
  let text = '';
  let exitCode = null;
  for (const chunk of chunks) {
    const out = parser.push(chunk);
    text += out.text;
    if (out.exitCode !== null) exitCode = out.exitCode;
  }
  return { text, exitCode };
}

test('parser: output is the text between the markers, and the printf newline before the end marker is dropped', () => {
  assert.deepEqual(parse(ID, [B, 'hello\n', E(0)]), { text: 'hello\n', exitCode: 0 });
  // Output without a final newline: the end printf's newline ends the line and is not part of the output.
  assert.deepEqual(parse(ID, [B, 'hello', E(0)]), { text: 'hello', exitCode: 0 });
  // No output at all.
  assert.deepEqual(parse(ID, [B, E(0)]), { text: '', exitCode: 0 });
  // Output with a blank line at the end keeps it.
  assert.deepEqual(parse(ID, [B, 'a\n\n', E(0)]), { text: 'a\n\n', exitCode: 0 });
});

test('parser: the exit code comes from the end marker', () => {
  assert.equal(parse(ID, [B, 'x\n', E(127)]).exitCode, 127);
  assert.equal(parse(ID, [B, 'x\n', E(0)]).exitCode, 0);
});

test('parser: text before the begin marker, such as the echoed command and a prompt, is never output', () => {
  const echo = `printf '\\n%s\\n' '__PFTP_B_${ID}__'; {\nls\n}; printf '\\n%s:%s\\n' '__PFTP_E_${ID}__' "$?"\n`;
  const chunks = [echo, 'user@host $ ', B, 'file.txt\n', E(0), 'user@host $ '];
  assert.deepEqual(parse(ID, chunks), { text: 'file.txt\n', exitCode: 0 });
});

test('parser: a marker split across chunks is found, and text is not released before its end', () => {
  const parser = createOutputParser(ID);
  const pieces = ['\n__PFTP_B_', 'a1b2__', '\n', 'par', 'tial\n', '\n__PFTP_E_a1b2', '__:', '3', '\n'];
  let text = '';
  let exitCode = null;
  for (const piece of pieces) {
    const out = parser.push(piece);
    text += out.text;
    if (out.exitCode !== null) exitCode = out.exitCode;
  }
  assert.equal(text, 'partial\n');
  assert.equal(exitCode, 3);
});

test('parser: a marker-like line with another nonce is output text and does not end the command', () => {
  const fake = '\n__PFTP_E_zzzz__:0\nstill running\n';
  assert.deepEqual(parse(ID, [B, fake, E(5)]), { text: fake, exitCode: 5 });
  assert.deepEqual(parse(ID, [B, 'x__PFTP_E_a1b2__:0\n', E(0)]), { text: 'x__PFTP_E_a1b2__:0\n', exitCode: 0 });
});

test('parser: nothing after the end marker is read', () => {
  const parser = createOutputParser(ID);
  parser.push(B);
  assert.equal(parser.push(`ok\n${E(0)}`).exitCode, 0);
  assert.deepEqual(parser.push('more\n'), { text: '', exitCode: null });
});

test('cleaner: ANSI sequences, CR and control characters are removed, tab and newline are kept', () => {
  const clean = createCleaner();
  assert.equal(clean('\x1b[31mred\x1b[0m\r\nok\x07\tend\n'), 'red\nok\tend\n');
  assert.equal(clean('\x1b]0;title\x07plain'), 'plain');
});

test('cleaner: an escape sequence split across two chunks is joined and removed', () => {
  const clean = createCleaner();
  assert.equal(clean('a\x1b[3') + clean('1mb'), 'ab');
  assert.equal(clean('x\x1b') + clean('[0my'), 'xy');
});

test('payloadFor: a fixed begin line, a group around the command, and an end line that prints the exit status', () => {
  const line = payloadFor('nonce1', 'echo hi');
  assert.equal(line, "printf '\\n%s\\n' '__PFTP_B_nonce1__'; {\necho hi\n}; printf '\\n%s:%s\\n' '__PFTP_E_nonce1__' \"$?\"\n");
  assert.equal(SETUP.includes('stty -echo'), true);
});

// A scripted fake shell. The setup line is answered at once. Other payloads get the reply `respond` returns, or none when
// it returns null, so a test can hold a command open and answer it by hand.
function fakePty({ respond = () => ({ body: 'ok\n', code: 0 }) } = {}) {
  const shells = [];
  const open = (onData, onExit) => {
    const shell = { writes: [], closed: 0, emit: onData, exit: onExit,
      input(data) {
        this.writes.push(data);
        const found = /__PFTP_B_([0-9a-f]+)__/.exec(data);
        if (!found || data === '\x03') return;
        const reply = data.includes('stty -echo') ? { body: '', code: 0 } : respond(found[1], data, shell);
        if (reply === null) return;
        setImmediate(() => onData(`\n__PFTP_B_${found[1]}__\n${reply.body}\n__PFTP_E_${found[1]}__:${reply.code}\n`));
      },
      close() { this.closed += 1; },
    };
    shells.push(shell);
    return shell;
  };
  return { open, shells };
}
const counter = () => { let n = 0; return () => `a${(n += 1).toString(16)}`; };
const runnerWith = (fake, options = {}) => createPtyRunner({ open: fake.open, settleMs: 1, settleMaxMs: 5,
  interruptMs: 20, setupTimeoutMs: 50, nonce: counter(), ...options });
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
// Waits until check() is true, so tests do not depend on fixed delays.
async function until(check, ms = 2000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw Error('timed out');
    await wait(2);
  }
}
const nonceOf = line => /__PFTP_B_([0-9a-f]+)__/.exec(line)[1];

test('runner: the setup line is sent once per shell, before the first command, and the shell is reused', async () => {
  const fake = fakePty();
  const runner = runnerWith(fake);
  assert.equal((await runner.run('pwd')).text, 'ok\n');
  assert.equal((await runner.run('pwd')).text, 'ok\n');
  assert.equal(fake.shells.length, 1);
  const writes = fake.shells[0].writes;
  assert.equal(writes.length, 3);
  assert.match(writes[0], /stty -echo/);
  assert.equal(writes.filter(line => line.includes('stty -echo')).length, 1);
});

test('runner: commands are serialized, so the second is written only after the first has ended', async () => {
  const fake = fakePty({ respond: () => null });
  const runner = runnerWith(fake);
  const first = runner.run('sleep 1');
  const second = runner.run('echo two');
  await until(() => fake.shells[0]?.writes.length >= 2);
  await wait(10);
  const shell = fake.shells[0];
  assert.equal(shell.writes.length, 2);
  assert.match(shell.writes[1], /sleep 1/);
  const firstNonce = nonceOf(shell.writes[1]);
  shell.emit(`\n__PFTP_B_${firstNonce}__\n\n__PFTP_E_${firstNonce}__:0\n`);
  assert.equal((await first).text, '');
  await until(() => shell.writes.length >= 3);
  assert.match(shell.writes[2], /echo two/);
  const secondNonce = nonceOf(shell.writes[2]);
  shell.emit(`\n__PFTP_B_${secondNonce}__\ntwo\n\n__PFTP_E_${secondNonce}__:0\n`);
  assert.deepEqual(await second, { text: 'two\n', exitCode: 0, signal: null, truncated: false });
});

test('runner: a command that exits non-zero keeps its output and exit code', async () => {
  const result = await runnerWith(fakePty({ respond: () => ({ body: "nope\n", code: 2 }) })).run('false');
  assert.deepEqual(result, { text: 'nope\n', exitCode: 2, signal: null, truncated: false });
});

test('runner: onText receives the output as it is released, and the same text is in the result', async () => {
  const seen = [];
  const result = await runnerWith(fakePty({ respond: () => ({ body: "one\ntwo\n", code: 0 }) }))
    .run('x', { onText: text => seen.push(text) });
  assert.equal(seen.join(''), 'one\ntwo\n');
  assert.equal(result.text, 'one\ntwo\n');
});

test('runner: Ctrl-C cancels a running command, and the shell is kept when the end marker comes in time', async () => {
  const fake = fakePty({ respond: () => null });
  const runner = runnerWith(fake);
  const controller = new AbortController();
  const running = runner.run('sleep 100', { signal: controller.signal });
  await until(() => fake.shells[0]?.writes.length >= 2);
  const shell = fake.shells[0];
  controller.abort();
  assert.equal(shell.writes.at(-1), '\x03');
  const nonce = nonceOf(shell.writes[1]);
  shell.emit(`\n__PFTP_B_${nonce}__\npartial\n\n__PFTP_E_${nonce}__:130\n`);
  const result = await running;
  assert.deepEqual(result, { text: 'partial\n', exitCode: 130, signal: 'SIGINT', truncated: false });
  assert.equal(shell.closed, 0);
});

test('runner: when the end marker does not come after Ctrl-C, the shell is killed and the next command opens a new shell', async () => {
  let stuck = true;
  const fake = fakePty({ respond: () => (stuck ? null : { body: 'fresh\n', code: 0 }) });
  const runner = runnerWith(fake);
  const controller = new AbortController();
  const running = runner.run('stuck', { signal: controller.signal });
  await until(() => fake.shells[0]?.writes.length >= 2);
  controller.abort();
  const result = await running;
  assert.deepEqual(result, { text: '', exitCode: null, signal: 'SIGINT', truncated: false });
  assert.equal(fake.shells[0].closed, 1);
  stuck = false;
  assert.equal((await runner.run('ls')).text, 'fresh\n');
  assert.equal(fake.shells.length, 2);
  assert.equal(fake.shells[1].writes.filter(line => line.includes('stty -echo')).length, 1);
});

test('runner: a command aborted before it starts is never sent to the shell', async () => {
  const fake = fakePty();
  const controller = new AbortController();
  controller.abort();
  const result = await runnerWith(fake).run('rm -rf nothing', { signal: controller.signal });
  assert.equal(result.signal, 'SIGINT');
  assert.equal(fake.shells.length, 0);
});

test('runner: when the shell exits, the pending command ends, and the next command opens a new shell with setup', async () => {
  const fake = fakePty({ respond: () => null });
  const runner = runnerWith(fake);
  const running = runner.run('exit');
  await until(() => fake.shells[0]?.writes.length >= 2);
  fake.shells[0].exit(0);
  assert.deepEqual(await running, { text: '', exitCode: null, signal: null, truncated: false });
  const after = fakePty();
  const runner2 = runnerWith(after);
  await runner2.run('a');
  assert.equal(after.shells.length, 1);
  // The same runner after its shell exited opens a new shell.
  const again = fakePty();
  const runner3 = runnerWith(again);
  await runner3.run('first');
  again.shells[0].exit(1);
  await runner3.run('second');
  assert.equal(again.shells.length, 2);
  assert.equal(again.shells[1].writes.filter(line => line.includes('stty -echo')).length, 1);
});

test('runner: output with a marker of another nonce does not end the command', async () => {
  const fake = fakePty({ respond: () => ({ body: "__PFTP_E_other__:0\nmore\n", code: 4 }) });
  assert.deepEqual(await runnerWith(fake).run('x'), { text: '__PFTP_E_other__:0\nmore\n', exitCode: 4, signal: null, truncated: false });
});

test('runner: output over the limit is cut, reported as truncated, and the command is interrupted', async () => {
  const fake = fakePty({ respond: () => null });
  const runner = runnerWith(fake, { limit: 10 });
  const seen = [];
  const running = runner.run('yes', { onText: text => seen.push(text) });
  await until(() => fake.shells[0]?.writes.length >= 2);
  const shell = fake.shells[0];
  const nonce = nonceOf(shell.writes[1]);
  shell.emit(`\n__PFTP_B_${nonce}__\n${'y\n'.repeat(20)}\n__PFTP_E_${nonce}__:0\n`);
  const result = await running;
  assert.equal(result.truncated, true);
  assert.equal(result.signal, 'SIGINT');
  assert.equal(result.text, 'y\n'.repeat(5));
  assert.equal(seen.join(''), result.text);
  assert.equal(shell.writes.includes('\x03'), true);
});

test('runner, real pty: a local /bin/sh runs commands through the markers, keeps cd, and reports exit codes', async t => {
  let pty;
  try { pty = require('node-pty'); pty.spawn('/bin/sh', ['-c', 'exit 0'], { cols: 80, rows: 24 }).kill(); }
  catch (error) { t.skip(`node-pty cannot spawn here: ${error.message}`); return; }
  const open = (onData, onExit) => {
    const proc = pty.spawn('/bin/sh', [], { name: 'xterm-256color', cols: 240, rows: 50, cwd: os.tmpdir(),
      env: { PATH: process.env.PATH || '/usr/bin:/bin', HOME: os.homedir(), TERM: 'xterm-256color' } });
    proc.onData(onData);
    proc.onExit(({ exitCode }) => onExit(exitCode));
    return { input: data => proc.write(data), close: () => { try { proc.kill(); } catch {} } };
  };
  const runner = createPtyRunner({ open, settleMs: 100, settleMaxMs: 2000, interruptMs: 1000, setupTimeoutMs: 5000 });
  try {
    assert.deepEqual(await runner.run('echo hello'), { text: 'hello\n', exitCode: 0, signal: null, truncated: false });
    assert.equal((await runner.run('cd /tmp && pwd')).text.trim().endsWith('tmp'), true);
    assert.equal((await runner.run('pwd')).text.trim().endsWith('tmp'), true);
    assert.equal((await runner.run('false')).exitCode, 1);
    assert.equal((await runner.run('printf "a\\n\\nb"')).text, 'a\n\nb');
    assert.equal((await runner.run('echo one\necho two')).text, 'one\ntwo\n');
    assert.equal((await runner.run('echo $((1+1)); true')).text, '2\n');
    assert.equal((await runner.run('ls /nonexistent-pftp-path 2>&1; true')).exitCode, 0);
  } finally {
    runner.close();
  }
});

// Answers one-time code prompts with a command the user saved for a bookmark (for example `otp code pam`).
// The command is not a secret: it is stored as text. The runner and the clock are injected so the decision logic can be
// tested without a shell. Electron is not needed.
const { spawn } = require('node:child_process');

const DEFAULT_COMMAND = 'otp code pam';
const TIMEOUT_MS = 10_000;
const MAX_OUTPUT_BYTES = 4096;
// A code that was answered this recently is not answered again; the command is run again until it changes.
const REUSE_MS = 60_000;
const POLL_MS = 2_000;
const MAX_WAIT_MS = 35_000;
const CODE = /^\d{4,10}$/;

// One line, no control characters, at most 500 characters.
function validCommand(text) {
  const command = typeof text === 'string' ? text.trim() : '';
  if (!command || command.length > 500 || /[\r\n\0]/.test(command)) throw Error('Enter a single-line command.');
  return command;
}

// The first line of the output must be the code. Anything else is not used.
function codeFrom(output) {
  const line = String(output ?? '').split(/\r?\n/, 1)[0].trim();
  return CODE.test(line) ? line : null;
}

// Runs the command and returns a code that is not the one just used. Results:
//   { ok: true, code }
//   { ok: false, reason: 'failed' }     the command failed, timed out, or printed no code
//   { ok: false, reason: 'unchanged' }  the same code came back until the wait limit
// `run(command)` resolves to the command's stdout or rejects. `onWait` runs before each new try.
async function fetchCode({ run, command, lastCode, lastCodeAt, now = Date.now,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), onWait = () => {} }) {
  const deadline = now() + MAX_WAIT_MS;
  for (;;) {
    let output;
    try { output = await run(command); }
    catch { return { ok: false, reason: 'failed' }; }
    const code = codeFrom(output);
    if (!code) return { ok: false, reason: 'failed' };
    const reused = code === lastCode && lastCodeAt !== undefined && now() - lastCodeAt < REUSE_MS;
    if (!reused) return { ok: true, code };
    if (now() + POLL_MS > deadline) return { ok: false, reason: 'unchanged' };
    onWait();
    await sleep(POLL_MS);
  }
}

// Runs the command in the user's login shell, so PATH matches a terminal (Homebrew and similar). Stdin is closed, stderr is
// dropped, stdout is capped, and the process is killed after the timeout. Resolves stdout only.
function runLoginShell(command, { shell = process.env.SHELL || '/bin/zsh', env = process.env, timeout = TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    let output = '';
    let finished = false;
    const child = spawn(shell, ['-lc', command], { env, stdio: ['ignore', 'pipe', 'ignore'] });
    const fail = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      child.kill('SIGKILL');
      reject(Error('failed'));
    };
    const timer = setTimeout(fail, timeout);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      output += chunk;
      if (Buffer.byteLength(output) > MAX_OUTPUT_BYTES) fail();
    });
    child.on('error', fail);
    child.on('close', status => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (status === 0) resolve(output);
      else reject(Error('failed'));
    });
  });
}

module.exports = { DEFAULT_COMMAND, REUSE_MS, POLL_MS, MAX_WAIT_MS, validCommand, codeFrom, fetchCode, runLoginShell };

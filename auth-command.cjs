// OTP commands: a saved shell command prints the current one-time code (for example `otp code pam`). Entries are
// chosen per bookmark (or the global one). The command is not a secret; it is stored as text. The runner and the clock
// are injected so the decision logic can be tested without a shell. Electron is not needed.
const { spawn } = require('node:child_process');
const { normalizedAuthQuestion, globalPattern, matchesGlobalPattern } = require('./auth-rules.cjs');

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

function validName(text) {
  const name = typeof text === 'string' ? text.trim() : '';
  if (!name || name.length > 40 || /[\r\n\0]/.test(name)) throw Error('Enter a name of 1 to 40 characters.');
  return name;
}

// Checks one OTP entry the way All-Host rules are checked: the question is an exact text or an RE2 pattern.
// `entries` are the other entries; `id` is the entry being saved (so it may keep its own name).
function validEntry(input, { entries = [], id = '' } = {}) {
  const name = validName(input?.name);
  const command = validCommand(input?.command);
  const prompt = typeof input?.prompt === 'string' ? input.prompt.trim() : '';
  const match = input?.match === 'regex' ? 'regex' : 'exact';
  if (!prompt || prompt.length > 1000 || /[\r\n\0]/.test(prompt)) throw Error('Enter a question or pattern.');
  if (match === 'regex') {
    try { globalPattern(prompt); }
    catch { throw Error('Invalid or unsupported regular expression.'); }
  }
  if (entries.some(entry => entry.id !== id && entry.name.toLowerCase() === name.toLowerCase())) {
    throw Error('That name is already used by another OTP command.');
  }
  return { name, command, prompt, match };
}

// The last non-empty line of stdout must be the code. Earlier lines (shell banners from rc files) are ignored.
function codeFrom(output) {
  const lines = String(output ?? '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const last = lines.at(-1) ?? '';
  return CODE.test(last) ? last : null;
}

// The entry a bookmark uses. value: the bookmark's otp field ('' global, an entry id, or 'off').
// An id that no longer exists behaves like ''.
function selectOtpEntry({ entries = [], globalId = '', value = '' }) {
  if (value === 'off') return null;
  const chosen = value ? entries.find(entry => entry.id === value) : undefined;
  if (chosen) return chosen;
  return globalId ? entries.find(entry => entry.id === globalId) || null : null;
}

// True when the entry applies to this question. Exact text is compared with the raw and the normalized question.
function otpMatches(entry, prompt, matches = matchesGlobalPattern) {
  const question = normalizedAuthQuestion(prompt);
  if (entry.match === 'regex') return matches(entry, question);
  // Saved prompts are trimmed, so the trailing spaces of the question are ignored after the exact compares fail.
  return entry.prompt === prompt || entry.prompt === question
    || entry.prompt === question.trimEnd() || entry.prompt === prompt.trimEnd();
}

// Runs the command with fetchCode's rules. Results:
//   { ok: true, code }
//   { ok: false, reason: 'failed' }     the command failed, timed out, or its last line is not a code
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

// Runs the command in an interactive login shell (-ilc), so functions, aliases and PATH from .zshrc work as they do in
// Terminal. Stdin is ignored, stderr is dropped, stdout is capped, and the process is killed after the timeout.
// Resolves stdout only.
function runLoginShell(command, { shell = process.env.SHELL || '/bin/zsh', env = process.env, timeout = TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    let output = '';
    let finished = false;
    const child = spawn(shell, ['-ilc', command], { env, stdio: ['ignore', 'pipe', 'ignore'] });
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

module.exports = {
  REUSE_MS, POLL_MS, MAX_WAIT_MS, validCommand, validName, validEntry, codeFrom, selectOtpEntry, otpMatches, fetchCode, runLoginShell,
};

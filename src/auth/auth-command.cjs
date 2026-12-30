// OTP commands: a saved shell command prints the current one-time code (for example `otp code pam`). Entries are
// chosen per bookmark (or the global one). The command is not a secret; it is stored as text. The runner and the clock
// are injected so the decision logic can be tested without a shell. Electron is not needed.
const { spawn, execFileSync } = require('node:child_process');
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
function validEntry(input, { entries = [], id = '', builtin = false } = {}) {
  const name = validName(input?.name);
  const command = builtin ? '' : validCommand(input?.command);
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
  const deadline = now() + (run.builtinTotp ? 65000 : MAX_WAIT_MS);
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

// The pids under `pid` (children, grandchildren, ...), read from ps. Empty when ps is unavailable.
function descendantPids(pid) {
  let table = '';
  try { table = execFileSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8', timeout: 1000 }); }
  catch { return []; }
  const children = new Map();
  for (const line of table.split('\n')) {
    const [child, parent] = line.trim().split(/\s+/).map(Number);
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(child);
  }
  const found = [];
  const queue = [pid];
  while (queue.length) {
    for (const child of children.get(queue.shift()) || []) { found.push(child); queue.push(child); }
  }
  return found;
}

// Runs the command in an interactive login shell (-ilc), so functions, aliases and PATH from .zshrc work as they do in
// Terminal. Stdin is ignored, stderr is dropped, stdout is capped, and the process group is killed after the timeout.
// Resolves stdout only.
function runLoginShell(command, { shell = process.env.SHELL || '/bin/zsh', env = process.env, timeout = TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    let output = '';
    let finished = false;
    // detached: the shell leads its own process group, so a helper it started (op, oathtool) can be killed with it.
    const windows = process.platform === 'win32';
    const system = require('node:path').join(process.env.SystemRoot || 'C:\\Windows', 'System32');
    const child = windows
      ? spawn(system + '/WindowsPowerShell/v1.0/powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command],
        { env, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
      : spawn(shell, ['-ilc', command], { env, stdio: ['ignore', 'pipe', 'ignore'], detached: true });
    // Job control in the login shell puts its jobs in their own groups, so the group alone can miss a helper. The
    // processes under the shell are listed first (while the shell still holds them) and killed too.
    const killGroup = () => {
      if (!child.pid) return;
      if (windows) {
        if (child.exitCode === null) {
          try { execFileSync(system + '/taskkill.exe', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 2000 }); }
          catch { child.kill(); }
        }
        return;
      }
      const descendants = descendantPids(child.pid);
      try { process.kill(-child.pid, 'SIGKILL'); }
      catch { try { child.kill('SIGKILL'); } catch { /* already gone */ } }
      for (const pid of descendants) { try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ } }
    };
    const fail = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      killGroup();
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

// Answers for many prompts at once. Each OTP entry has one state object (kept in memory only):
//   mode: 'unknown' | 'allowed' | 'rejected'. 'unknown' and 'allowed' answer with the current code at once, even when
//     another connection already used it. 'rejected' (the server refused a reused code) answers each prompt with a code
//     no connection used within USED_MS, one prompt at a time.
//   used: recent codes PromeFTP answered for this entry, with the time they were answered.
//   line: prompts in order. Each one runs only when the ones before it are done, so no two read the same code.
const USED_MS = 90_000;

function createOtpState() {
  return { mode: 'unknown', used: [], line: [], running: false };
}

function recentlyUsed(state, code, at) {
  return state.used.some(item => item.code === code && at - item.at < USED_MS);
}

function markUsed(state, code, at) {
  state.used = state.used.filter(item => at - item.at < USED_MS);
  state.used.push({ code, at });
}

// Runs the queue of one entry. Each ticket starts after the one before it has finished.
async function drain(state) {
  if (state.running) return;
  state.running = true;
  try {
    while (state.line.length) {
      await state.line[0].start();
      state.line.shift();
    }
  } finally {
    state.running = false;
  }
}

// One prompt's fetch and answer for an entry. Results:
//   { ok: true, code, reused }        reused: another answer already used this code recently
//   { ok: false, reason: 'failed' }   the command failed, timed out, or its last line is not a code
//   { ok: false, reason: 'unchanged' } in 'rejected' mode, no fresh code came within the wait limit
//   { ok: false, reason: 'cancelled' } the prompt closed or was answered elsewhere
//   { ok: false, reason: 'not-answered' } the connection did not take the code
// `deliver(code, reused)` sends the code to the connection and returns true when it was taken.
// `onQueued(ahead)` runs when the prompt joins behind others in 'rejected' mode; `onWait()` before each new try.
function answerOtp(state, { run, command, cancelled = () => false, deliver, onQueued = () => {}, onWait = () => {},
  now = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  return new Promise((resolve, reject) => {
    const ticket = {
      start: async () => {
        try { resolve(await fetchAndDeliver(state, { run, command, cancelled, deliver, onWait, now, sleep })); }
        catch (error) { reject(error); }
      },
    };
    const ahead = state.line.length;
    state.line.push(ticket);
    if (ahead > 0 && state.mode === 'rejected') onQueued(ahead);
    drain(state);
  });
}

async function fetchAndDeliver(state, { run, command, cancelled, deliver, onWait, now, sleep }) {
  const fresh = state.mode === 'rejected';
  const deadline = now() + (run.builtinTotp ? 65000 : MAX_WAIT_MS);
  for (;;) {
    if (cancelled()) return { ok: false, reason: 'cancelled' };
    let output;
    try { output = await run(command); }
    catch { return { ok: false, reason: 'failed' }; }
    if (cancelled()) return { ok: false, reason: 'cancelled' };
    const code = codeFrom(output);
    if (!code) return { ok: false, reason: 'failed' };
    const at = now();
    const reused = recentlyUsed(state, code, at);
    if (!fresh || !reused) {
      if (!(await deliver(code, reused))) return { ok: false, reason: 'not-answered' };
      markUsed(state, code, now());
      return { ok: true, code, reused };
    }
    if (now() + POLL_MS > deadline) return { ok: false, reason: 'unchanged' };
    onWait();
    await sleep(POLL_MS);
  }
}

// The server refused a code PromeFTP had answered with a reused code, and asked the same question on this connection.
// In that case the entry switches to 'rejected' and the question is answered once more (`retried` tracks the connection).
// Returns true when the question should be answered again with a fresh code.
function retryRejectedReuse(state, previous, retried) {
  if (!previous?.reused || retried) return false;
  state.mode = 'rejected';
  return true;
}

// A connection that answered with a reused code reached the connected state: the server accepts reuse.
function learnAllowed(state, reused) {
  if (reused && state.mode === 'unknown') state.mode = 'allowed';
}

// The OTP answers on this connection that used a reused code: [question, { entryId, reused }] pairs.
function reusedAnswers(record) {
  return [...record.otpAnswers].filter(([, previous]) => previous.reused);
}

// The server may restart the whole PAM sequence after a refused code: password, choices, then OTP again. When a
// question that was already answered on this connection comes back before ready, and the connection answered OTP with a
// reused code, the server refused that code. The entry becomes 'rejected' and the connection's answered set is cleared
// once, so the normal order answers the sequence again with a fresh code. Returns true when the restart applied.
// `stateFor(entryId)` returns the entry's state.
function restartAfterRefusal(record, question, stateFor) {
  if (record.ready || record.otpRestarted || !record.autoAnswered.has(question)) return false;
  const reused = reusedAnswers(record);
  if (!reused.length) return false;
  for (const [, previous] of reused) stateFor(previous.entryId).mode = 'rejected';
  record.otpRestarted = true;
  record.autoAnswered.clear();
  return true;
}

// A connection that answered with a reused code closed or failed before it was ready: the server refused the code, so
// the entries it used become 'rejected' and later prompts and reconnects use fresh codes.
function refusedBeforeReady(record, stateFor) {
  if (record.ready) return;
  for (const [, previous] of reusedAnswers(record)) stateFor(previous.entryId).mode = 'rejected';
}

// Answers one OTP question on one connection. `record` is this connection's record: `prompts` (Map of open prompt ids),
// `autoAnswered` (Set of questions answered automatically), `otpAnswers` (Map: question -> { entryId, reused }) and
// `otpRetried` (Set of questions already answered again). Returns the answerOtp result, or { ok: false, reason: 'repeated' }
// when the question was answered and the reuse retry does not apply.
async function answerQuestion({ state, record, question, promptId, entryId, connection, command, isCurrent = () => true,
  run = runLoginShell, now, sleep, onQueued, onWait, onAnswered = () => {} }) {
  const previous = record.otpAnswers.get(question);
  const repeated = record.autoAnswered.has(question);
  const retry = repeated && previous?.entryId === entryId && retryRejectedReuse(state, previous, record.otpRetried.has(question));
  if (repeated && !retry) return { ok: false, reason: 'repeated' };
  if (retry) record.otpRetried.add(question);
  return answerOtp(state, {
    run, command, now, sleep, onQueued, onWait,
    cancelled: () => !isCurrent() || !record.prompts.has(promptId) || (!retry && record.autoAnswered.has(question)),
    deliver: (code, reused) => {
      if (!connection.answer(promptId, code)) return false;
      record.otpAnswers.set(question, { entryId, reused });
      record.autoAnswered.add(question);
      record.prompts.delete(promptId);
      onAnswered(code, reused);
      return true;
    },
  });
}

// The agent side of the OTP path, for agent-transport.cjs (its `otp` option). It uses the same entry choice, the same
// per-entry state (`stateFor`) and the same answerQuestion as the app's answerWithOtp, so app tabs and agent sessions
// share codes, the reuse learning and the 'rejected' ordering. Its answer is a boolean; the code only goes to the
// connection. `entries()` and `globalId()` are read on each call, so the current settings are used.
function agentOtpAdapter({ runner, entries = () => [], globalId = () => '', stateFor, matches = matchesGlobalPattern,
  run = runLoginShell, now, sleep }) {
  return {
    answer({ profile, prompt, promptId, record, connection, isCurrent, onAnswered }) {
      const entry = selectOtpEntry({ entries: entries(), globalId: globalId(), value: profile?.otp ?? '' });
      if ((entry?.kind === 'totp' ? !runner : !entry?.command) || !otpMatches(entry, prompt, matches)) return Promise.resolve(false);
      return answerQuestion({ state: stateFor(entry.id), record, question: normalizedAuthQuestion(prompt), promptId,
        entryId: entry.id, connection, command: entry.command, isCurrent, onAnswered, run: runner ? runner(entry) : run, now, sleep })
        .then(result => result.ok === true);
    },
    restart: (record, question) => restartAfterRefusal(record, question, stateFor),
    learn(record) {
      for (const previous of record.otpAnswers.values()) learnAllowed(stateFor(previous.entryId), previous.reused);
    },
    refused: record => refusedBeforeReady(record, stateFor),
  };
}

module.exports = {
  REUSE_MS, POLL_MS, MAX_WAIT_MS, USED_MS, validCommand, validName, validEntry, codeFrom, selectOtpEntry, otpMatches, fetchCode, runLoginShell,
  createOtpState, answerOtp, answerQuestion, retryRejectedReuse, learnAllowed, restartAfterRefusal, refusedBeforeReady, agentOtpAdapter,
};

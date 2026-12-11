// Runs agent commands through the user's interactive shell on the session's ControlMaster socket. Used only when a server
// access-control gateway refuses non-interactive exec. One pty is kept per agent session and reused, so `cd` persists and
// each command is serialized. Each command is wrapped in two printf markers with a random nonce; the output is the text
// between them and the exit code comes from the end marker. Nothing here spawns ssh: `open` is the connection's shell.
const { randomBytes } = require('node:crypto');
const { stripVTControlCharacters } = require('node:util');

const OUTPUT_LIMIT = 1024 * 1024;
// Turns the shell's setup off the echo and the prompts so the markers are the only framing. Failures are ignored.
const SETUP = "stty -echo 2>/dev/null; export PS1='' PS2='' PROMPT_COMMAND=''; unset HISTFILE";

// Removes terminal escape sequences and control characters, and turns CRLF into LF. An escape sequence that a chunk
// ends inside is held back and joined with the next chunk.
function createCleaner() {
  let carry = '';
  return chunk => {
    const input = carry + chunk;
    const partial = /\x1b(?:\[[0-?]*[ -/]*|\][^\x07\x1b]*|[()]|)?$/.exec(input);
    carry = partial ? partial[0] : '';
    const text = partial ? input.slice(0, partial.index) : input;
    return stripVTControlCharacters(text).replace(/\r/g, '').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '');
  };
}

// The shell line sent for one command. The begin printf starts a fresh line; the group keeps a trailing ';', '&' or a
// comment in the command from breaking the end printf. The end printf prints the command's exit status.
function payloadFor(id, command) {
  return `printf '\\n%s\\n' '__PFTP_B_${id}__'; {\n${command}\n}; printf '\\n%s:%s\\n' '__PFTP_E_${id}__' "$?"\n`;
}

// Reads the shell output for one command. Text is returned only after the begin marker line and before the end marker
// line. The printf before the end marker adds one newline, which is not part of the output and is dropped with the marker.
// Text is released only up to the last newline seen, so a marker split across chunks is never released early.
// Returns { text, exitCode } where exitCode is null until the end marker has arrived.
function createOutputParser(id) {
  const begin = `\n__PFTP_B_${id}__\n`;
  const end = new RegExp(`\\n__PFTP_E_${id}__:(\\d+)\\n`);
  let buffer = '\n';
  let phase = 'begin';
  return {
    push(chunk) {
      if (phase === 'done') return { text: '', exitCode: null };
      buffer += chunk;
      if (phase === 'begin') {
        const at = buffer.indexOf(begin);
        if (at === -1) {
          // Keep only the tail, enough to find the begin marker when it arrives in pieces.
          buffer = buffer.slice(-(begin.length + 64));
          return { text: '', exitCode: null };
        }
        buffer = buffer.slice(at + begin.length);
        phase = 'body';
      }
      const found = end.exec(buffer);
      if (found) {
        const text = buffer.slice(0, found.index);
        buffer = '';
        phase = 'done';
        return { text, exitCode: Number(found[1]) };
      }
      // A possible end marker starts with a newline, so everything before the last newline is safe to release.
      const last = buffer.lastIndexOf('\n');
      if (last === -1) {
        const text = buffer;
        buffer = '';
        return { text, exitCode: null };
      }
      const text = buffer.slice(0, last);
      buffer = buffer.slice(last);
      return { text, exitCode: null };
    },
  };
}

const defaultNonce = () => randomBytes(12).toString('hex');

// open(onData, onExit) returns { input(text), close() } for one interactive shell. Options exist for tests.
function createPtyRunner({ open, nonce = defaultNonce, settleMs = 300, settleMaxMs = 5000, interruptMs = 2000,
  setupTimeoutMs = 10000, limit = OUTPUT_LIMIT } = {}) {
  let session = null;
  let active = null;
  let lastData = 0;
  let queue = Promise.resolve();

  function openSession() {
    const owner = { shell: null, dead: false, clean: createCleaner() };
    lastData = Date.now();
    owner.shell = open(data => {
      if (owner.dead) return;
      lastData = Date.now();
      if (active) active.feed(owner.clean(String(data)));
    }, () => {
      if (owner.dead) return;
      owner.dead = true;
      if (session === owner) session = null;
      if (active) active.exited();
    });
    return owner;
  }
  // Waits until the shell has printed its first output and then been quiet for settleMs, or until settleMaxMs.
  function settle(owner) {
    const started = Date.now();
    return new Promise(resolve => {
      const check = () => {
        if (owner.dead || Date.now() - started >= settleMaxMs || Date.now() - lastData >= settleMs) resolve();
        else setTimeout(check, 50);
      };
      check();
    });
  }
  // Sends one command through the markers. Resolves once with what the shell printed, however the command ended.
  function exchange(owner, command, { signal, onText, timeoutMs = 0 } = {}) {
    const id = nonce();
    return new Promise(resolve => {
      const parser = createOutputParser(id);
      let text = '';
      let bytes = 0;
      let truncated = false;
      let settled = false;
      let interrupted = null;
      let timer = null;
      const finish = (exitCode, signalName = null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearTimeout(interrupted);
        signal?.removeEventListener('abort', interrupt);
        if (active === handle) active = null;
        resolve({ text, exitCode, signal: signalName, truncated });
      };
      const emit = chunk => {
        if (truncated || !chunk) return;
        const size = Buffer.byteLength(chunk);
        let piece = chunk;
        if (bytes + size > limit) {
          piece = Buffer.from(chunk).subarray(0, limit - bytes).toString();
          truncated = true;
          interrupt();
        }
        if (!piece) return;
        bytes += Buffer.byteLength(piece);
        text += piece;
        try { onText?.(piece); } catch {}
      };
      // Ctrl-C first. If the end marker does not come within interruptMs, the shell is killed and recreated next time.
      function interrupt() {
        if (settled || interrupted) return;
        try { owner.shell.input('\x03'); } catch {}
        interrupted = setTimeout(() => {
          owner.dead = true;
          if (session === owner) session = null;
          try { owner.shell.close(); } catch {}
          finish(null, 'SIGINT');
        }, interruptMs);
      }
      const handle = {
        feed(chunk) {
          if (settled) return;
          const out = parser.push(chunk);
          emit(out.text);
          if (out.exitCode !== null) finish(out.exitCode, interrupted || truncated ? 'SIGINT' : null);
        },
        exited() { finish(null, null); },
      };
      if (signal?.aborted) { finish(null, 'SIGINT'); return; }
      signal?.addEventListener('abort', interrupt, { once: true });
      if (timeoutMs > 0) timer = setTimeout(interrupt, timeoutMs);
      active = handle;
      try {
        owner.shell.input(payloadFor(id, command));
      } catch {
        finish(null, null);
      }
    });
  }
  async function runOne(command, signal, onText) {
    if (signal?.aborted) return { text: '', exitCode: null, signal: 'SIGINT', truncated: false };
    let owner = session;
    if (!owner || owner.dead) {
      owner = openSession();
      session = owner;
      await settle(owner);
      await exchange(owner, SETUP, { timeoutMs: setupTimeoutMs });
    }
    if (owner.dead) return { text: '', exitCode: null, signal: null, truncated: false };
    return exchange(owner, command, { signal, onText });
  }
  // One command at a time. A command waits for the one before it to end, including its interrupt.
  function run(command, { signal, onText } = {}) {
    const job = queue.then(() => runOne(command, signal, onText));
    queue = job.catch(() => {});
    return job;
  }
  function close() {
    const owner = session;
    session = null;
    if (owner && !owner.dead) {
      owner.dead = true;
      try { owner.shell.close(); } catch {}
    }
  }
  return { run, close };
}

module.exports = { createPtyRunner, createOutputParser, createCleaner, payloadFor, SETUP, OUTPUT_LIMIT };

// Runs agent commands through the user's interactive shell on the session's ControlMaster socket. Used only when a server
// access-control gateway refuses non-interactive exec. One pty is kept per agent session and reused, so `cd` persists and
// each command is serialized. The login shell only receives one line: a printf that writes the command, as data, into
// /bin/sh. That line has no quotes, '!' or '$' from the command in it, so the login shell's syntax does not matter (sh, bash,
// zsh, tcsh and csh all read it the same). /bin/sh prints the markers and the exit status itself.
const { randomBytes } = require('node:crypto');
const { stripVTControlCharacters } = require('node:util');

const OUTPUT_LIMIT = 1024 * 1024;
// A command that does not finish in this time is interrupted and returns exitCode null with reason TIMEOUT. It is under the
// 30 second request budget, so the request does not end the session.
const COMMAND_TIMEOUT_MS = 25000;
// The login shell reads a line of at most this many bytes (1024 on macOS). A longer line is cut by the tty, so it is refused.
const LINE_LIMIT = 1000;
// Sent once per shell, as a plain line in the login shell (it must act on the pty, which the sh child does not have).
const SETUP = 'stty -echo';
// An odd run of trailing backslashes leaves a backslash at the end of the command. sh accepts that silently, so it is refused.
const TRAILING_BACKSLASH = /(?<!\\)(?:\\\\)*\\$/;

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

const quote = text => `'${text.replace(/'/g, `'\\''`)}'`;
// The script /bin/sh runs for one command. The command is held in a variable as data, and checked with `sh -n` first, so a
// syntax error (such as an unterminated quote) prints sh's own message with exit 2 and does not hang. A valid command runs in
// a subshell, so `exit` ends only the command; its EXIT trap prints the end marker, the exit status and the directory, which
// the next command starts in. An interrupt prints the end marker with 130.
function scriptFor(id, command, cwd) {
  return [
    `printf '\\n%s\\n' ${quote(`__PFTP_B_${id}__`)}`,
    ...(cwd ? [`cd -- ${quote(cwd)} 2>/dev/null`] : []),
    `trap 'printf "\\n__PFTP_E_${id}__:130\\n"' INT`,
    `__c=${quote(command)}`,
    'if __e=$(/bin/sh -n -c "$__c" 2>&1); then',
    `  ( trap 'printf "\\n__PFTP_E_${id}__:%s:%s\\n" "$?" "$PWD"' EXIT; eval "$__c" )`,
    'else',
    '  __rc=$?',
    '  printf \'%s\\n\' "$__e"',
    `  printf '\\n%s:%s\\n' ${quote(`__PFTP_E_${id}__`)} "$__rc"`,
    'fi',
    '',
  ].join('\n');
}
// Every byte is written as a printf escape except printable ASCII that no shell or printf reads as syntax here. The quote,
// $, ! and backslash characters are always escaped, so the login shell's quoting and history never see them.
function encodeForPrintf(text) {
  return [...Buffer.from(text)].map(byte => {
    const char = String.fromCharCode(byte);
    return byte >= 0x20 && byte < 0x7f && !`'"\\%!$\``.includes(char) ? char : `\\${byte.toString(8).padStart(3, '0')}`;
  }).join('');
}
// The one line the login shell receives for one command. printf writes the script; /bin/sh runs it.
function payloadFor(id, command, cwd) {
  return `/usr/bin/printf '${encodeForPrintf(scriptFor(id, command, cwd))}' | /bin/sh\n`;
}

// Reads the shell output for one command. Text is returned only after the begin marker line and before the end marker
// line. Returns { text, exitCode, cwd } where exitCode is null until the end marker has arrived, and cwd is the directory the
// command ended in when the end marker carries it.
function createOutputParser(id) {
  const begin = `\n__PFTP_B_${id}__\n`;
  const end = new RegExp(`\\n__PFTP_E_${id}__:(\\d+)(?::([^\\n]*))?\\n`);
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
        return { text, exitCode: Number(found[1]), cwd: found[2] };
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
    // Output that has not been released yet. Only the text after the begin marker is pending.
    pending() {
      return phase === 'body' ? buffer : '';
    },
  };
}

const defaultNonce = () => randomBytes(12).toString('hex');

// open(onData, onExit) returns { input(text), close() } for one interactive shell. Options exist for tests.
function createPtyRunner({ open, nonce = defaultNonce, settleMs = 300, settleMaxMs = 5000, interruptMs = 2000,
  commandTimeoutMs = COMMAND_TIMEOUT_MS, limit = OUTPUT_LIMIT } = {}) {
  let session = null;
  let active = null;
  let lastData = 0;
  let queue = Promise.resolve();

  function openSession() {
    const owner = { shell: null, dead: false, cwd: undefined, clean: createCleaner() };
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
      let timedOut = false;
      let timer = null;
      const finish = (exitCode, signalName = null, reason = null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearTimeout(interrupted);
        signal?.removeEventListener('abort', interrupt);
        if (active === handle) active = null;
        // Some shells echo the ^C of an interrupt into the output. The result does not keep that echo.
        const shown = signalName === 'SIGINT' ? text.replace(/\^C\n?$/, '') : text;
        resolve({ text: shown, exitCode, signal: signalName, truncated, ...(reason && { reason }) });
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
          finish(null, 'SIGINT', timedOut ? 'TIMEOUT' : null);
        }, interruptMs);
      }
      const handle = {
        feed(chunk) {
          if (settled) return;
          const out = parser.push(chunk);
          emit(out.text);
          if (out.exitCode !== null) {
            if (out.cwd !== undefined) owner.cwd = out.cwd;
            finish(timedOut ? null : out.exitCode, interrupted || truncated ? 'SIGINT' : null, timedOut ? 'TIMEOUT' : null);
          }
        },
        // The shell closed during the command. Its own exit line (`exit` or `exit N`) is not output; N is the exit code.
        exited() {
          const rest = parser.pending();
          const own = /(?:^|\n)exit(?:\s+(\d+))?\s*$/.exec(rest);
          emit(own ? rest.slice(0, own.index) : rest);
          finish(own?.[1] ? Number(own[1]) : null, 'SHELL_EXITED');
        },
      };
      if (signal?.aborted) { finish(null, 'SIGINT'); return; }
      signal?.addEventListener('abort', interrupt, { once: true });
      if (timeoutMs > 0) timer = setTimeout(() => { timedOut = true; interrupt(); }, timeoutMs);
      active = handle;
      try {
        owner.shell.input(payloadFor(id, command, owner.cwd));
      } catch {
        finish(null, null);
      }
    });
  }
  async function runOne(command, signal, onText) {
    if (signal?.aborted) return { text: '', exitCode: null, signal: 'SIGINT', truncated: false };
    if (TRAILING_BACKSLASH.test(command)) {
      return { text: 'sh: -c: line 1: syntax error: backslash at end of command\n', exitCode: 2, signal: null, truncated: false };
    }
    let owner = session;
    if (!owner || owner.dead) {
      owner = openSession();
      session = owner;
      await settle(owner);
      if (!owner.dead) try { owner.shell.input(SETUP + '\n'); } catch {}
    }
    if (owner.dead) return { text: '', exitCode: null, signal: null, truncated: false };
    if (payloadFor('0'.repeat(32), command, owner.cwd).length > LINE_LIMIT) {
      return { text: '', exitCode: null, signal: null, truncated: false, reason: 'COMMAND_TOO_LONG' };
    }
    return exchange(owner, command, { signal, onText, timeoutMs: commandTimeoutMs });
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

module.exports = { createPtyRunner, createOutputParser, createCleaner, payloadFor, scriptFor, SETUP, OUTPUT_LIMIT,
  COMMAND_TIMEOUT_MS, LINE_LIMIT };

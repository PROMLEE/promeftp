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
// The exec-shell path (below) types only the command, so its line limit is the canonical tty limit of Linux (4096).
const EXEC_LINE_LIMIT = 4000;
// How long the exec shell has to answer the probe before the runner falls back to the per-line path.
const PROBE_TIMEOUT_MS = 3000;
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
// The exec-shell path. The login shell runs `exec /bin/sh` once per session, and then this function is defined there once.
// Each command line is then only `printf '<octal command>' | __pftp_run <id> "$(printf '<octal cwd>')"`. The function runs
// the same wrapper as scriptFor: markers, a syntax check, a subshell with an EXIT trap, and an INT trap.
const RUN_FUNCTION = `__pftp_run() {
  __id=$1
  if [ -n "$2" ]; then cd -- "$2" 2>/dev/null; fi
  __c=$(cat)
  printf '\\n%s\\n' "__PFTP_B_\${__id}__"
  trap 'printf "\\n__PFTP_E_%s__:130\\n" "$__id"' INT
  if __e=$(/bin/sh -n -c "$__c" 2>&1); then
    ( trap 'printf "\\n__PFTP_E_%s__:%s:%s\\n" "$__id" "$?" "$PWD"' EXIT; eval "$__c" )
  else
    __rc=$?
    printf '%s\\n' "$__e"
    printf '\\n__PFTP_E_%s__:%s\\n' "$__id" "$__rc"
  fi
}`;
// Typed once after `exec /bin/sh`: the function definition, then the probe. The probe answers only when the shell is POSIX.
const EXEC_STARTUP = `eval "$(/usr/bin/printf '${encodeForPrintf(RUN_FUNCTION)}')"\nprintf '%s\\n' "__PFTP_SH_$((1+1))__"\n`;
// The lines for one command on the exec-shell path. A long command is sent in pieces of EXEC_PIECE bytes, each in its own
// short line, because a tty line is limited (1024 bytes on macOS). Each piece is appended to __pftp_s. An X sentinel after
// each piece keeps $( ) from dropping its trailing newlines; the next line removes it, and the last line removes the final one.
// Every piece line but the last also prints an ack token, and the runner waits for it before it types the next line: a burst
// of lines can overflow the tty input queue.
const EXEC_PIECE = 150;
const ACK_TIMEOUT_MS = 5000;
const ackToken = (id, n) => `__PFTP_K_${id}_${n}__`;
function execLinesFor(id, command, cwd) {
  const dir = cwd ? ` "$(/usr/bin/printf '${encodeForPrintf(cwd)}')"` : '';
  const bytes = Buffer.from(command);
  if (bytes.length <= EXEC_PIECE) return [{ text: `/usr/bin/printf '${encodeForPrintf(bytes)}' | __pftp_run ${id}${dir}\n`, ack: false }];
  const lines = [];
  for (let at = 0, n = 0; at < bytes.length; at += EXEC_PIECE, n++) {
    const piece = encodeForPrintf(bytes.subarray(at, at + EXEC_PIECE));
    const set = at === 0 ? `__pftp_s=$(/usr/bin/printf '${piece}X')` : `__pftp_s="\${__pftp_s%X}$(/usr/bin/printf '${piece}X')"`;
    // The token is split in the typed text so that an echo of this line cannot contain it whole.
    const more = at + EXEC_PIECE < bytes.length;
    const ack = `; /usr/bin/printf '\\n%s\\n' '__PFTP_K_${id}_''${n}__'`;
    lines.push({ text: `${set}${more ? ack : ''}\n`, ack: more });
  }
  lines.push({ text: `/usr/bin/printf '%s' "\${__pftp_s%X}" | __pftp_run ${id}${dir}\n`, ack: false });
  return lines;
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
  commandTimeoutMs = COMMAND_TIMEOUT_MS, limit = OUTPUT_LIMIT, useExecShell = true, probeTimeoutMs = PROBE_TIMEOUT_MS } = {}) {
  let session = null;
  let active = null;
  let lastData = 0;
  let queue = Promise.resolve();

  function openSession() {
    // mode: 'exec' once the exec shell answered its probe, otherwise 'line' (the login shell gets one line per command).
    const owner = { shell: null, dead: false, cwd: undefined, mode: 'line', watch: null, clean: createCleaner() };
    lastData = Date.now();
    owner.shell = open(data => {
      if (owner.dead) return;
      lastData = Date.now();
      if (owner.watch) owner.watch(String(data));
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
  // Replaces the login shell by /bin/sh and checks that the new shell is POSIX. Any failure keeps the per-line path.
  async function startExecShell(owner, timeoutMs) {
    try { owner.shell.input('exec /bin/sh\n'); } catch { return; }
    await settle(owner);
    if (owner.dead) return;
    const answered = new Promise(resolve => {
      let seen = '';
      const timer = setTimeout(() => { owner.watch = null; resolve(false); }, timeoutMs);
      owner.watch = data => {
        seen = (seen + data).slice(-200);
        if (seen.includes('__PFTP_SH_2__')) { clearTimeout(timer); owner.watch = null; resolve(true); }
      };
    });
    try { owner.shell.input(EXEC_STARTUP); } catch { owner.watch = null; return; }
    owner.mode = (await answered) ? 'exec' : 'line';
  }
  // Waits until the exec shell prints the ack token, or gives up after ACK_TIMEOUT_MS.
  function waitForAck(owner, token) {
    return new Promise(resolve => {
      let seen = '';
      const timer = setTimeout(() => { owner.watch = null; resolve(false); }, ACK_TIMEOUT_MS);
      owner.watch = data => {
        seen = (seen + data).slice(-300);
        if (seen.includes(token)) { clearTimeout(timer); owner.watch = null; resolve(true); }
      };
    });
  }
  // Types the lines of one command. A line with an ack is followed by a wait for its token before the next line is typed.
  async function typeLines(owner, id, lines) {
    for (let n = 0; n < lines.length; n++) {
      owner.shell.input(lines[n].text);
      if (lines[n].ack && !(await waitForAck(owner, ackToken(id, n)))) throw Error('ack timeout');
    }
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
      const lines = owner.mode === 'exec' ? execLinesFor(id, command, owner.cwd) : [{ text: payloadFor(id, command, owner.cwd), ack: false }];
      typeLines(owner, id, lines).catch(() => finish(null, null));
    });
  }
  async function runOne(command, signal, onText) {
    if (signal?.aborted) return { text: '', exitCode: null, signal: 'SIGINT', truncated: false };
    if (TRAILING_BACKSLASH.test(command)) {
      return { text: 'sh: -c: line 1: syntax error: backslash at end of command\n', exitCode: 2, signal: null, truncated: false };
    }
    // Refused before anything is typed when the command cannot fit either path.
    if (encodeForPrintf(command).length > EXEC_LINE_LIMIT) {
      return { text: '', exitCode: null, signal: null, truncated: false, reason: 'COMMAND_TOO_LONG' };
    }
    let owner = session;
    if (!owner || owner.dead) {
      owner = openSession();
      session = owner;
      await settle(owner);
      if (!owner.dead) try { owner.shell.input(SETUP + '\n'); } catch {}
      if (!owner.dead && useExecShell) await startExecShell(owner, probeTimeoutMs);
    }
    if (owner.dead) return { text: '', exitCode: null, signal: null, truncated: false };
    const fits = owner.mode === 'exec' ? encodeForPrintf(command).length <= EXEC_LINE_LIMIT
      : payloadFor('0'.repeat(32), command, owner.cwd).length <= LINE_LIMIT;
    if (!fits) {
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

module.exports = { createPtyRunner, createOutputParser, createCleaner, payloadFor, scriptFor, execLinesFor, EXEC_STARTUP, SETUP, OUTPUT_LIMIT,
  COMMAND_TIMEOUT_MS, LINE_LIMIT, EXEC_LINE_LIMIT };

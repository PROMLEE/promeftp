const path = require('node:path');
const fs = require('node:fs/promises');
const { createWriteStream } = require('node:fs');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { createHash } = require('node:crypto');
const { stripVTControlCharacters } = require('node:util');
const openssh = require('../ssh/openssh.cjs');
const { compileTrigger, scanTriggers } = require('../ssh/terminal-triggers.cjs');
const { problem, downloadLimits, downloadLimitsOf } = require('./agent-service.cjs');
const { normalizedAuthQuestion } = require('../auth/auth-rules.cjs');
const { authScope, savedAuthDecision } = require('../auth/saved-auth.cjs');
const { createPtyRunner, OUTPUT_LIMIT } = require('../ssh/pty-exec.cjs');

// Text a server access-control gateway prints when it refuses a non-interactive command. The gateway refuses before the
// command runs, so re-running the same command through a shell is safe. Keep every pattern here.
const GATEWAY_REFUSAL = /access control is enforced|command(s)? access control|not allowed to execute|exec(ution)? (is )?(denied|not permitted)/i;

// Maps OpenSSH's own failure lines to a stable code. A server banner is printed by the same OpenSSH process, so only
// lines in OpenSSH's own message forms count.
const failureRules = [
  ['HOST_KEY_CHANGED', /REMOTE HOST IDENTIFICATION HAS CHANGED|REVOKED HOST KEY/, 'hostkey', 'The server host key changed. Confirm the change before you trust it again.'],
  ['HOST_KEY_UNKNOWN', /Host key verification failed|No .* host key is known/, 'hostkey', 'Connect once in PromeFTP and trust the host key.'],
  ['DNS_FAILED', /Could not resolve hostname/, 'connect', 'Check the host name.'],
  ['HOST_UNREACHABLE', /No route to host|Network is unreachable/, 'connect', 'Check the network or VPN.'],
  ['CONNECT_TIMEOUT', /Connection timed out|Operation timed out/, 'connect', 'Check firewalls and the port.'],
  ['CONNECTION_REFUSED', /Connection refused/, 'connect', 'Check that sshd is running and the port is correct.'],
  ['PROXY_FAILED', /ProxyCommand|ProxyJump/, 'connect', 'Check ProxyJump or ProxyCommand.'],
  // A handshake reset looks the same whether the server, a firewall, or a jump host caused it, so it stays generic.
  ['CONNECTION_FAILED', /kex_exchange_identification|Connection closed by UNKNOWN/, 'connect', 'The server closed the connection during the handshake. Check the port, access limits, and firewall, and ProxyJump if you use it.'],
  ['AUTH_FAILED', /Permission denied \(|Too many authentication failures/, 'auth', 'Check the key, password, or PAM answers.'],
  ['SFTP_SUBSYSTEM_FAILED', /subsystem request failed|Received message too long/, 'subsystem', 'Check the sftp-server setting and login shell output such as echo in .bashrc.'],
];
// The message forms OpenSSH prints for its own failures. A bare "Connection refused" in a banner does not match.
// OpenSSH prints "user@host: Permission denied (...)." for a failed login, and "Received disconnect from host port n:2: ..."
// or "Disconnected from host port n" when sshd drops the connection (for example after too many attempts).
const sshOwnLine = /^(ssh: |@.*(WARNING: |REMOTE HOST IDENTIFICATION)|[^\s:]+@[^\s:]+: Permission denied \(|Permission denied \(|Host key verification failed\.|REMOTE HOST IDENTIFICATION HAS CHANGED|Received disconnect from \S+ port \d+:\d+: |Disconnected from |kex_exchange_identification: |subsystem request failed on channel|Received message too long|Connection closed by (UNKNOWN|\d))/;
// Keeps the last 20 lines of OpenSSH output, with secrets masked, for the app's own diagnostics view.
function scrubLines(lines) {
  return lines.slice(-20).map(line => line.slice(0, 200).replace(/((?:password|passcode|otp|token|secret)[^:\n]*:\s*).*/i, '$1***'));
}
function classifySshFailure(lines, { exit = null, stage = 'connect' } = {}) {
  const own = lines.filter(line => sshOwnLine.test(line));
  // Rules are checked in order, so the most specific cause wins even when OpenSSH prints a generic line after it.
  for (const [code, pattern, ruleStage, hint] of failureRules) {
    if (own.some(line => pattern.test(line))) return { code, stage: ruleStage, hint, exit };
  }
  return { code: 'CONNECTION_FAILED', stage, hint: 'See the activity log for details.', exit };
}
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
// Next steps returned with a failure, for the agent. Fixed English text that never contains a secret.
const askUser = message => ({ action: 'ask_user', message });
const retry = { action: 'retry', message: 'Retry once. If it fails again, stop and report the error code.' };
const checkInput = { action: 'check_input', message: 'Check the host name, port, and ProxyJump or ProxyCommand settings.' };
const connectionNext = [retry, checkInput];
const defaultNext = [askUser('Ask the user to check this bookmark in PromeFTP.')];
const nextSteps = {
  HOST_KEY_UNKNOWN: [askUser('Ask the user to confirm the host key in the PromeFTP dialog, or connect once in PromeFTP.'),
    { action: 'retry', message: 'Retry only after the user has confirmed the host key.' }],
  HOST_KEY_CHANGED: [askUser('The server key differs from the trusted one. Ask the user to verify the new fingerprint; do not retry automatically.')],
  HOST_KEY_UNCONFIRMED: [askUser('The user declined or did not answer the host key dialog.')],
  AUTH_FAILED: [askUser('Saved credentials were rejected. Ask the user to update them in PromeFTP.')],
  SSH_CONFIG_CHANGED: [{ action: 'refresh_grant', message: "Ask the user to re-save this bookmark's agent permission." }],
  SFTP_SUBSYSTEM_FAILED: [askUser('Ask the user to check the sftp-server setting and login shell output such as echo in .bashrc.')],
  DNS_FAILED: connectionNext,
  HOST_UNREACHABLE: connectionNext,
  CONNECT_TIMEOUT: connectionNext,
  CONNECTION_REFUSED: connectionNext,
  PROXY_FAILED: connectionNext,
  CONNECTION_FAILED: connectionNext,
};
const nextFor = code => nextSteps[code] || defaultNext;
const withNext = failure => ({ ...failure, next: nextFor(failure.code) });
// Shown to the agent when a password prompt arrives and no saved answer exists.
const NO_PROMPT_IN_APP = 'PromeFTP signed in without a prompt (likely ssh-agent). Save the password/answer once in PromeFTP or set an identity file on this bookmark.';
// Only the lines that decide where OpenSSH connects. Other settings change how a login is authenticated, not where.
const targetLines = endpoint => endpoint.split('\n').filter(line => /^(hostname|user|port|proxyjump|proxycommand) /.test(line)).join('\n');
const sameTarget = (a, b) => targetLines(a) === targetLines(b);
// Decides what a host key is. A key is trusted when any trust source holds it: the app value, the agent value, or the
// user's known_hosts files (read only). OpenSSH trusts every known_hosts entry the same way, so a key the user's own
// file already trusts must not be refused here just because the app or the agent stored an older key.
// Only when no source holds the key is it judged against the stored keys: changed when a source has a key for the host,
// labelled with the first such key (app, then agent, then the files), and new when nothing has an entry at all.
// A key of another type than the question's is not treated as the same key, so it is classed as changed, never as new.
// A user or system file that could not be read is not "no entry": the key is judged as changed, with no previous key,
// so it is never trusted automatically in 'new' mode.
// A key that a known_hosts file marks @revoked is kind 'revoked' before any other source is checked: it is never trusted,
// never auto-trusted, and never offered for confirmation. A revoked entry still counts as an entry for the host.
function classifyHostKey({ fingerprint, keyType = '', app = [], agent = [], user = [], unreadable = false }) {
  if (user.some(entry => entry.revoked && entry.fingerprint === fingerprint)) return { kind: 'revoked', source: 'user_known_hosts' };
  const sameType = keyType ? user.filter(entry => entry.type === keyType) : user;
  if (app.includes(fingerprint)) return { kind: 'trusted', source: 'app' };
  if (agent.includes(fingerprint)) return { kind: 'trusted', source: 'agent' };
  if (sameType.some(entry => entry.fingerprint === fingerprint)) return { kind: 'trusted', source: 'user_known_hosts' };
  if (app.length) return { kind: 'changed', previous: app[0], source: 'app' };
  if (agent.length) return { kind: 'changed', previous: agent[0], source: 'agent' };
  if (!user.length && !unreadable) return { kind: 'new' };
  const usable = entry => !entry.revoked;
  const previous = (sameType.find(usable) ?? user.find(usable))?.fingerprint;
  return { kind: 'changed', ...(previous && { previous }), source: 'user_known_hosts' };
}
// The automatic trust each grant mode allows. 'off' never trusts without asking. 'new' accepts only a key never seen.
// 'changed' also accepts a key that differs from the trusted one or is of a new type. A revoked key is never allowed.
function autoTrustAllowed(mode, kind) {
  if (kind === 'revoked') return false;
  return mode === 'changed' ? kind !== 'trusted' : mode === 'new' ? kind === 'new' : false;
}

function eligibilityReason(p) {
  if (!/^[\w][\w.:%-]*$/.test(p.host)) return 'Use a valid SSH host name or alias.';
  // PAM gateways commonly encode a route as account@host@account@host.
  // This value is passed to OpenSSH as an argv value, never through a shell.
  if (p.username && !/^[\p{L}\p{N}_@.:%+-]+$/u.test(p.username)) return 'Use a valid SSH username.';
  if (p.keyPath && !(path.isAbsolute(p.keyPath) && !/[%\r\n]/.test(p.keyPath))) return 'Use an absolute path for the identity file.';
  return '';
}
function eligible(p) {
  return !eligibilityReason(p);
}
// A refusal is the whole output: after trimming, at most 3 non-empty lines, under 500 characters, and one line matches.
// The exit code does not matter, so a refusal that exits 0 is a refusal too.
function isGatewayRefusal(result) {
  if (result.truncated) return false;
  const text = (result.stdout + result.stderr).trim();
  const lines = text.split('\n').map(line => line.trim()).filter(Boolean);
  return lines.length > 0 && lines.length <= 3 && text.length < 500 && lines.some(line => GATEWAY_REFUSAL.test(line));
}
function command(value) {
  if (typeof value !== 'string' || !value.trim() || Buffer.byteLength(value) > 1024 ||
      /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value)) throw problem('INVALID_COMMAND');
  return value;
}

function createTransport({ state, readAnswer, validAuthAnswer, matchesGlobalPattern, snippetScope, directory, approve,
  profile, userKnownHosts, systemKnownHosts = '/etc/ssh/ssh_known_hosts', confirmHostKey, trustHostKey, otp, ssh = openssh }) {
  // `otp` is injected by main.cjs and is the same OTP path the app uses (per-entry queue, reuse learning, refusal restart).
  // Without it, agents are never answered with an OTP command. The transport runs no shell itself. Shape:
  //   answer({ profile, prompt, promptId, record, connection, isCurrent, onAnswered }) -> Promise<boolean>
  //   restart(record, question), learn(record), refused(record)
  // The same normalization as the app, so the endpoint, the scope and the reply key match what the app computes.
  function normalized(input) {
    try { return profile(input); }
    catch { throw problem('PROFILE_NOT_ELIGIBLE'); }
  }
  function catalog(p) {
    const scope = snippetScope({ mode: 'ssh', input: p });
    return {
      pam: (state().globalAuthRules || []).map(({ id, prompt }) => ({ id, name: prompt })),
      triggers: (state().terminalTriggers || []).filter(t => !t.scope || t.scope === scope)
        .map(({ id, name }) => ({ id, name })),
    };
  }
  // The trust sources for a host, in the order classifyHostKey uses them. Each source is read only. The user files are the
  // ones OpenSSH reads for this connection (ssh -G), with the app's own list first. A file that cannot be read is recorded
  // in unreadable, so a failed read is never mistaken for a file with no entry.
  async function trustedFor(host, scope, config = {}) {
    const app = [`host:${host}`, scope].filter(Boolean).map(key => state().trustedHostKeys?.[key]).filter(Boolean);
    const agent = [state().agent?.trustedHostKeys?.[`host:${host}`]].filter(Boolean);
    const unreadable = [];
    const readEntries = async file => {
      try { return await ssh.knownHostKeyEntries(file, host); }
      catch { unreadable.push(file); return []; }
    };
    const userFiles = [...new Set([userKnownHosts, ...(config.userKnownHostsFiles ?? [])])];
    const systemFiles = [...new Set([systemKnownHosts, ...(config.globalKnownHostsFiles ?? [])])];
    const user = [];
    for (const file of [...userFiles, ...systemFiles]) user.push(...await readEntries(file));
    return { app, agent, user, unreadable: unreadable.length > 0 };
  }
  // A key that is trusted is accepted. A key the grant's mode allows is trusted automatically and recorded. Any other key
  // goes to the user's confirmation in the app. A revoked key is refused without asking, as OpenSSH refuses it for the user.
  async function hostKeyDecision(prompt, { scope, profile: bookmark, endpoint, signal, mode = 'off', config }) {
    const info = ssh.parseHostKeyPrompt(prompt);
    if (!info?.fingerprint) return { code: 'HOST_KEY_UNKNOWN' };
    const verdict = classifyHostKey({ fingerprint: info.fingerprint, keyType: info.keyType, ...(await trustedFor(info.host, scope, config)) });
    if (verdict.kind === 'trusted') return { answer: info.accept, host: info.host, fingerprint: info.fingerprint };
    const { previous, source, kind } = verdict;
    const detail = { host: info.host, fingerprint: info.fingerprint,
      ...(kind === 'changed' && { ...(previous && { trusted: previous }), source }),
      ...(kind === 'revoked' && { source, revoked: true }) };
    if (kind === 'revoked') return { code: 'HOST_KEY_CHANGED', detail };
    // "Don't ask again for this server" in the app's host key dialog also applies to agent connections, whatever the
    // grant's hostKeyTrust is. The user made that choice for this server, and the agent gets the same answer. It is
    // recorded and reported as its own mode, 'dont-ask'.
    const dontAsk = state().hostKeyAutoAccept?.[`host:${info.host}`] === true;
    if (dontAsk || autoTrustAllowed(mode, kind)) {
      if (signal?.aborted) return { code: 'HOST_KEY_UNCONFIRMED', detail };
      const autoMode = dontAsk ? 'dont-ask' : mode;
      // A failure to record the key does not stop this connection. The audit event says it was not saved.
      const saved = await Promise.resolve().then(() => trustHostKey(info.host, info.fingerprint)).then(() => true, () => false);
      return { answer: info.accept, host: info.host, fingerprint: info.fingerprint, auto: true, kind, mode: autoMode,
        previous: previous ?? null, source: source ?? null, saved };
    }
    if (!confirmHostKey) return { code: kind === 'changed' ? 'HOST_KEY_CHANGED' : 'HOST_KEY_UNKNOWN', detail };
    const approved = await Promise.resolve()
      .then(() => confirmHostKey({ profile: bookmark, host: info.host, fingerprint: info.fingerprint,
        previous, source: kind === 'changed' ? source : undefined, endpoint, signal }))
      .catch(() => false);
    if (approved !== true) return { code: 'HOST_KEY_UNCONFIRMED', detail };
    return { answer: info.accept, host: info.host, fingerprint: info.fingerprint };
  }
  function validateGrant(value, p) {
    const choices = catalog(p);
    function selected(field) {
      const ids = value[field] ?? [];
      if (!Array.isArray(ids) || ids.length > 50 || ids.some(id => !choices[field].some(item => item.id === id))) throw problem('INVALID_REQUEST');
      return [...new Set(ids)];
    }
    const task = value.task ? { name: value.task.name, command: command(value.task.command) } : undefined;
    if (task && (typeof task.name !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(task.name))) throw problem('INVALID_TASK');
    if (value.sftp === false && !task && value.commandApproval !== true) throw problem('INVALID_REQUEST');
    const hostKeyTrust = value.hostKeyTrust ?? 'off';
    if (!['off', 'new', 'changed'].includes(hostKeyTrust)) throw problem('INVALID_REQUEST');
    // Running without asking needs command approval on. Without it the flag is stored as false.
    const commandAutoApprove = value.commandApproval === true && value.commandAutoApprove === true;
    const limits = {};
    for (const [field, rule] of Object.entries(downloadLimits)) {
      const given = value[field] ?? rule.fallback;
      if (!Number.isSafeInteger(given) || given < rule.min || given > rule.max) throw problem('INVALID_REQUEST');
      limits[field] = given;
    }
    return { sftp: value.sftp !== false, download: value.sftp !== false && value.download === true, savedAuth: value.savedAuth === true,
      commandApproval: value.commandApproval === true, commandAutoApprove, pam: selected('pam'), triggers: selected('triggers'),
      hostKeyTrust, ...limits, ...(task && { task }) };
  }

  async function resolve(input, legacy = false) {
    const p = normalized(input);
    if (!eligible(p)) throw problem('PROFILE_NOT_ELIGIBLE');
    // The known_hosts files come from the same ssh -G output as the endpoint, so the agent reads what its own ssh reads.
    const base = { ...p, configPath: legacy ? (process.platform === 'win32' ? 'NUL' : '/dev/null') : p.configPath || '' };
    const output = await ssh.effectiveOutput(base);
    const config = { ...base, ...(process.platform === 'win32' && { windowsResolved: output }), ...ssh.knownHostFilesFrom(output) };
    return { config, endpoint: ssh.authEndpoint(output), route: digest(output) };
  }

  async function connect(input, grant, mode, notify, check, signal) {
    const p = normalized(input);
    if (!grant.route && (p.usesAlias || p.configPath)) throw problem('ACCESS_DENIED');
    const target = await resolve(p, !grant.route);
    if (grant.route && grant.route !== target.route) throw problem('SSH_CONFIG_CHANGED');
    // Saved replies are keyed by the endpoint the app computes. A legacy connection uses that same endpoint, but only
    // when it reaches the same target. Otherwise saved replies are not used for this connection.
    const identity = grant.route ? target : await resolve(p, false);
    const mismatch = !sameTarget(target.endpoint, identity.endpoint);
    const endpoint = identity.endpoint;
    const scope = endpoint && !mismatch ? authScope(p, endpoint) : '';
    check();
    let connection;
    let authenticated = false;
    const answered = new Set();
    // The per-connection record the app's OTP code uses. `answered` is the same set as the app's autoAnswered.
    const otpRecord = { prompts: new Map(), autoAnswered: answered, otpAnswers: new Map(), otpRetried: new Set(),
      otpRestarted: false, get ready() { return authenticated; } };
    // OpenSSH output stays inside the app. It is scanned for the failure code and never streamed to a client.
    const output = [];
    let stage = 'connect';
    const onEvent = (event, value) => {
      if (signal.aborted) return;
      if (event === 'data') {
        output.push(...stripVTControlCharacters(String(value)).split(/\r?\n/).map(line => line.trim()).filter(Boolean));
        if (output.length > 200) output.splice(0, output.length - 200);
        return;
      }
      if (event === 'ready') {
        authenticated = true;
        otp?.learn(otpRecord);
        notify(event, { endpoint: target.endpoint });
        return;
      }
      if (event === 'prompt-clear') otpRecord.prompts.delete(value);
      if (event === 'closed') otp?.refused(otpRecord);
      if (event === 'closed' || event === 'prompt-clear') { notify(event, value); return; }
      if (event === 'error') {
        const exit = Number(/\((\d+)\)/.exec(String(value))?.[1]) || null;
        notify('error', withNext({ ...classifySshFailure(output, { exit, stage }), log: scrubLines(output) }));
        return;
      }
      if (event !== 'prompt') return;
      if (!authenticated) stage = value.hostKey ? 'hostkey' : 'auth';
      const handle = async () => {
        check();
        if (value.hostKey) {
          const decision = await hostKeyDecision(value.prompt, { scope, profile: p, endpoint: target.endpoint, signal,
            mode: grant.hostKeyTrust, config: target.config });
          if (decision.code) {
            notify('error', withNext({ code: decision.code, stage: 'hostkey',
              hint: failureRules.find(rule => rule[0] === decision.code)?.[3] || 'The user did not confirm the host key.',
              exit: null, detail: decision.detail, log: scrubLines(output) }));
            connection?.answer(value.id, 'no');
          } else if (decision.auto) {
            notify('hostkey.autotrusted', { host: decision.host, fingerprint: decision.fingerprint, previous: decision.previous,
              source: decision.source, kind: decision.kind, mode: decision.mode, saved: decision.saved });
            connection?.answer(value.id, decision.answer);
          } else {
            notify('hostkey.pinned', { host: decision.host, fingerprint: decision.fingerprint });
            connection?.answer(value.id, decision.answer);
          }
          return;
        }
        if (!authenticated) {
          const question = normalizedAuthQuestion(value.prompt);
          // A refused reused OTP code can restart the PAM sequence (see auth-command.cjs restartAfterRefusal).
          otp?.restart(otpRecord, question);
          const rules = state().globalAuthRules || [];
          const decision = savedAuthDecision({ state: state(), config: p, endpoint, scope, mismatch, prompt: value.prompt,
            canRemember: value.canRemember, answered, allowSaved: grant.savedAuth,
            allowedRuleIds: grant.savedAuth ? rules.map(rule => rule.id) : grant.pam, matchesGlobalPattern });
          let reason = decision.reason;
          // A saved reply (per bookmark) or a global rule. The chosen entry is read and checked the same way for both.
          const tryEntry = async () => {
            const answer = await readAnswer(decision.entry).catch(() => '');
            check();
            const latest = decision.source === 'global' ? state().globalAuthRules?.find(rule => rule.id === decision.used)
              : state().authReplies?.[decision.key];
            if (latest === decision.entry && state().useStoredAuthOnConnect !== false &&
                (decision.source === 'global' || state().useSavedRepliesAutomatically !== false) && validAuthAnswer(answer)) {
              notify('auth.rule', decision.used);
              if (connection?.answer(value.id, answer)) {
                answered.add(question);
                answered.add(decision.used);
                return true;
              }
            }
            return false;
          };
          // The bookmark's OTP command, as in the app. Only the code reaches the connection; the audit event carries the
          // rule name, never the code. Returns false when it does not answer.
          const tryOtp = async () => {
            if (!otp || !value.canRemember || state().useStoredAuthOnConnect === false) return false;
            otpRecord.prompts.set(value.id, value);
            const done = await otp.answer({ profile: p, prompt: value.prompt, promptId: value.id, record: otpRecord,
              connection: { answer: (promptId, code) => connection?.answer(promptId, code) === true },
              isCurrent: () => !signal.aborted, onAnswered: () => notify('auth.rule', 'otp-command') }).catch(() => false);
            check();
            if (done) return true;
            otpRecord.prompts.delete(value.id);
            return false;
          };
          // Saved per-bookmark replies go first. An All-Host rule (source 'global') goes after the OTP command, so a broad
          // rule cannot send its fixed text where the bookmark's code belongs. If OTP does not answer, the rule applies.
          const globalFirst = decision.entry && decision.source === 'global';
          if (decision.entry && !globalFirst) {
            if (await tryEntry()) return;
            reason = 'read_failed';
          }
          if (await tryOtp()) return;
          if (decision.entry && globalFirst) {
            if (await tryEntry()) return;
            reason = 'read_failed';
          }
          const lastLine = value.prompt.trim().split(/\r?\n/).at(-1);
          const next = reason === 'no_saved_reply' && /password|passphrase/i.test(lastLine) ? [askUser(NO_PROMPT_IN_APP)] : undefined;
          notify('prompt', { ...value, savedAuth: reason, ...(next && { next }) });
          return;
        }
        notify('prompt', value);
      };
      handle().catch(() => { if (!signal.aborted) notify('prompt', value); });
    };
    // Keep credentials on the authentication channel. Never stream the master PTY to a client.
    let password = '';
    if (grant.savedAuth && scope && state().useStoredAuthOnConnect !== false) {
      const entry = state().sshPasswords?.[scope];
      if (entry) {
        const answer = await readAnswer(entry).catch(() => '');
        check();
        if (entry === state().sshPasswords?.[scope] && state().useStoredAuthOnConnect !== false && validAuthAnswer(answer)) {
          password = answer;
        }
      }
    }
    const auditPassword = () => notify('auth.rule', 'saved-password');
    connection = await ssh.start(target.config, mode === 'ssh' ? 'exec' : mode, {}, onEvent, [],
      'ask', grant.savedAuth && state().useOpenSSHKeychain === true, password, auditPassword, true);
    if (signal.aborted) connection.close();
    return connection;
  }

  // Trigger matches are reported once per command. The scan keeps a short tail per stream, so a pattern split across
  // chunks still matches.
  function outputTracker(s, notify) {
    const scope = snippetScope({ mode: 'ssh', input: state().profiles.find(p => p.id === s.profile) });
    const matches = new Set();
    const rules = (state().terminalTriggers || []).filter(rule =>
      s.grant.triggers.includes(rule.id) && rule.enabled !== false && (!rule.scope || rule.scope === scope))
      .flatMap(rule => { try { return [{ id: rule.id, name: rule.name, regex: compileTrigger(rule.pattern) }]; } catch { return []; } });
    const tails = { stdout: '', stderr: '' };
    return {
      scan(key, chunk) {
        if (!rules.length) return;
        const hit = scanTriggers(tails[key], chunk, rules);
        tails[key] = hit.tail;
        for (const rule of hit.matches) if (!matches.has(rule.id)) {
          matches.add(rule.id);
          notify('trigger.match', JSON.stringify({ id: rule.id, name: rule.name }));
        }
      },
    };
  }
  // One pty runner per agent session. Its shell is the session's own connection shell, so it reuses the same socket.
  const ptyRunners = new WeakMap();
  function ptyFor(s) {
    let runner = ptyRunners.get(s);
    if (!runner) {
      runner = createPtyRunner({ open: (onData, onExit) => s.connection.shell({ cols: 240, rows: 50 }, onData, onExit) });
      ptyRunners.set(s, runner);
    }
    return runner;
  }
  // Hosts where the gateway refused exec. Kept for this app run only, keyed by profile id. Commands go straight to the shell.
  const ptyOnly = new Set();
  function runPty(s, value, notify, mirror) {
    const tracker = outputTracker(s, notify);
    return ptyFor(s).run(value, { signal: s.controller.signal, onText(text) {
      tracker.scan('stdout', text);
      try { mirror('stdout', text); } catch {}
    } }).then(result => ({ stdout: result.text, stderr: '', exitCode: result.exitCode, signal: result.signal, truncated: result.truncated,
      ...(result.reason && { reason: result.reason }) }));
  }
  // Default is exec. A result that is only a gateway refusal re-runs the same command once in the shell, and the host stays
  // on the shell path. Any other result, including output that merely contains a refusal phrase, is returned as it is.
  function run(s, value, notify, mirror = () => {}) {
    if (ptyOnly.has(s.profile)) return runPty(s, value, notify, mirror);
    return runExec(s, value, notify, mirror).then(result => {
      if (!isGatewayRefusal(result)) return result;
      ptyOnly.add(s.profile);
      notify('exec.mode', JSON.stringify({ mode: 'shell', firstExitCode: result.exitCode }));
      return runPty(s, value, notify, mirror);
    });
  }
  function runExec(s, value, notify, mirror) {
    const child = s.connection.exec(value, s.controller.signal);
    const tracker = outputTracker(s, notify);
    const output = { stdout: '', stderr: '' };
    // The most output one command may produce. Beyond it the command is stopped and the result is truncated.
    let remaining = OUTPUT_LIMIT;
    let truncated = false;
    for (const key of Object.keys(output)) {
      child[key].setEncoding('utf8');
      child[key].on('data', chunk => {
        tracker.scan(key, chunk);
        const bytes = Buffer.from(chunk);
        const count = Math.min(remaining, bytes.length);
        const kept = bytes.subarray(0, count).toString();
        output[key] += kept;
        remaining -= count;
        if (count) {
          const text = stripVTControlCharacters(kept);
          if (text) try { mirror(key, text); } catch {}
        }
        if (count < bytes.length) {
          truncated = true;
          child.kill();
        }
      });
    }
    return new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code, signal) => resolve({
        stdout: stripVTControlCharacters(output.stdout), stderr: stripVTControlCharacters(output.stderr),
        exitCode: code, signal, truncated,
      }));
    });
  }

  // size is the remote file's size from stat. A larger file is refused before anything is staged; the byte count below
  // still stops a file that grows while it is read.
  // verify() runs right before the file is opened, so a path changed since its check is refused (see agent-service recheck).
  async function download(s, remote, channel, size = 0, verify = async () => {}) {
    const { maxMiB, stagedFiles } = downloadLimitsOf(s.grant);
    const maxBytes = maxMiB * 1024 * 1024;
    if (size > maxBytes) throw problem('FILE_LIMIT');
    const base = path.join(directory, 'downloads');
    await fs.mkdir(base, { recursive: true, mode: 0o700 });
    const now = Date.now();
    for (const dir of await fs.readdir(base, { withFileTypes: true })) {
      if (!dir.isDirectory() || !dir.name.startsWith('file-')) continue;
      const target = path.join(base, dir.name);
      const info = await fs.lstat(target).catch(() => null);
      if (info?.isDirectory() && now - info.mtimeMs > 86400000) await fs.rm(target, { recursive: true, force: true });
    }
    if ((await fs.readdir(base)).length >= stagedFiles) throw problem('FILE_LIMIT');
    if (process.platform === 'win32' && !require('../platform/windows-path.cjs').validLeaf(path.posix.basename(remote))) throw problem('INVALID_PATH');
    const folder = await fs.mkdtemp(path.join(base, 'file-'));
    const localPath = path.join(folder, path.posix.basename(remote));
    let bytes = 0;
    const counter = new Transform({ transform(chunk, _encoding, callback) {
      bytes += chunk.length;
      if (bytes > maxBytes) callback(problem('FILE_LIMIT'));
      else callback(null, chunk);
    } });
    try {
      await verify();
      await pipeline(channel.createReadStream(remote), counter, createWriteStream(localPath, { flags: 'wx', mode: 0o600 }),
        { signal: s.controller.signal });
      return { path: localPath, bytes };
    } catch (error) {
      await fs.rm(folder, { recursive: true, force: true });
      throw error;
    }
  }
  return { eligible, eligibilityReason, resolve, command, catalog, validateGrant, connect, approve, run, download, nextFor };
}
module.exports = { createTransport, classifySshFailure, scrubLines, nextSteps, classifyHostKey, autoTrustAllowed, GATEWAY_REFUSAL,
  isGatewayRefusal, OUTPUT_LIMIT };

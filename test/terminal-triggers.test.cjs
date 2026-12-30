// Characterization tests for terminal-triggers.cjs: pattern validation and matching across PTY chunks, plus the
// main-process trigger runtime helpers (read from main.cjs source, because main.cjs needs Electron to load).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { compileTrigger, scanTriggers, splitSendLines, formatTriggerPayload, previewTrigger, LINE_SEND_DELAY_MS } = require('../src/ssh/terminal-triggers.cjs');
const stateRules = require('../src/main/state-rules.cjs');

const root = path.join(__dirname, '..');
const mainSource = fs.readFileSync(path.join(root, 'src/main/main.cjs'), 'utf8');
const helperStart = mainSource.indexOf('// TERMINAL_TRIGGER_HELPERS_START');
const helperEnd = mainSource.indexOf('// TERMINAL_TRIGGER_HELPERS_END');
const sessionMap = new Map();
const helpers = new Function('compileTrigger', 'scanTriggers', 'stateRules', 'randomUUID', 'splitSendLines', 'formatTriggerPayload', 'sessions',
  'setTimeout', 'clearTimeout', 'LINE_SEND_DELAY_MS', mainSource.slice(helperStart, helperEnd)
  + '\nreturn { appendPendingTriggerOutput, clearPendingTriggerOutput, takePendingTriggerOutput, handleTriggerEvent, saveTriggerInState, scanTriggerOutput, sendLinesSequentially, clearPendingLineTimers };')(
  compileTrigger, scanTriggers, stateRules, randomUUID, splitSendLines, formatTriggerPayload, sessionMap, setTimeout, clearTimeout, LINE_SEND_DELAY_MS,
);

const rule = (pattern, id = pattern) => ({ id, regex: compileTrigger(pattern) });

test('splitSendLines normalizes newlines, skips blank lines and keeps inner spacing', () => {
  assert.deepEqual(splitSendLines('echo 1\n\necho 2\r\n   \necho 3'), ['echo 1', 'echo 2', 'echo 3']);
  assert.deepEqual(splitSendLines('  indented  \r\n\t\r\nnext'), ['  indented  ', 'next']);
  assert.deepEqual(splitSendLines(''), []);
  assert.deepEqual(splitSendLines(undefined), []);
  assert.equal(LINE_SEND_DELAY_MS, 150);
});

test('compileTrigger accepts patterns of 1 to 512 characters', () => {
  assert.ok(compileTrigger('a'));
  assert.ok(compileTrigger('a'.repeat(512)));
});

test('compileTrigger rejects empty, blank, non-string and over-long patterns with the existing message', () => {
  const message = 'Enter a regular expression of 1–512 characters.';
  for (const bad of ['', '   ', undefined, 7, 'a'.repeat(513)]) {
    assert.throws(() => compileTrigger(bad), { message }, String(bad).slice(0, 20));
  }
});

test('compileTrigger rejects a pattern that is not a valid regular expression', () => {
  assert.throws(() => compileTrigger('(unclosed'));
});

test('a match is reported once per rule', () => {
  const trigger = rule('password:');
  assert.deepEqual(scanTriggers('', 'user@host password: ', [trigger]).matches, [trigger]);
  assert.deepEqual(scanTriggers('', 'nothing here', [trigger]).matches, []);
});

test('ANSI escape sequences are removed before matching', () => {
  const trigger = rule('Password:');
  assert.deepEqual(scanTriggers('', '\x1b[1m\x1b[31mPassword:\x1b[0m', [trigger]).matches, [trigger]);
});

test('carriage returns are removed before matching', () => {
  const trigger = rule('Are you sure');
  assert.deepEqual(scanTriggers('', 'Are\r you sure', [trigger]).matches, [trigger]);
  assert.deepEqual(scanTriggers('', 'Are you sure\r\n', [trigger]).matches, [trigger]);
});

test('a prompt split across two chunks still matches', () => {
  const trigger = rule('password:');
  const first = scanTriggers('', 'pass', [trigger]);
  assert.deepEqual(first.matches, []);
  const second = scanTriggers(first.tail, 'word: ', [trigger]);
  assert.deepEqual(second.matches, [trigger]);
});

test('a split escape sequence does not hide the text around it', () => {
  const trigger = rule('password:');
  const first = scanTriggers('', 'pass\x1b[', [trigger]);
  const second = scanTriggers(first.tail, '0mword:', [trigger]);
  assert.deepEqual(second.matches, [trigger]);
});

test('text already reported in an earlier chunk is not reported again', () => {
  const trigger = rule('password:');
  const first = scanTriggers('', 'password: ', [trigger]);
  assert.deepEqual(first.matches, [trigger]);
  const second = scanTriggers(first.tail, 'more output', [trigger]);
  assert.deepEqual(second.matches, []);
});

test('the kept tail is at most 8192 characters', () => {
  const { tail } = scanTriggers('', 'x'.repeat(20000), [rule('nomatch')]);
  assert.equal(tail.length, 8192);
});

test('a match that appears only after a chunk longer than 8192 characters is found', () => {
  const trigger = rule('needle');
  const chunk = 'a'.repeat(10000) + 'needle';
  assert.deepEqual(scanTriggers('', chunk, [trigger]).matches, [trigger]);
});

test('zero-length matches never trigger a rule and do not loop forever', () => {
  assert.deepEqual(scanTriggers('', 'abc', [rule('x*')]).matches, []);
});

test('several rules are checked in one pass and each matching rule is returned once', () => {
  const first = rule('alpha');
  const second = rule('beta');
  const third = rule('gamma');
  const result = scanTriggers('', 'alpha beta alpha', [first, second, third]);
  assert.deepEqual(result.matches, [first, second]);
});

test('an empty rule list matches nothing and keeps the tail', () => {
  const result = scanTriggers('previous', 'text', []);
  assert.deepEqual(result.matches, []);
  assert.equal(result.tail, 'previoustext');
});

// A send rule types into the shell. It matches completed lines (such as a login banner ending with a newline) as well
// as the unfinished last line (a prompt waiting for input), but only when the match touches newly arrived bytes.
const sendRule = (pattern, id = pattern) => ({ ...rule(pattern, id), action: 'send' });

test('send rules match completed banner lines and unfinished prompt lines', () => {
  const banner = sendRule('Last login:');
  const completed = scanTriggers('', 'Last login: Mon Dec 21 09:00:00 2026\nuser@host:~$ ', [banner]);
  assert.deepEqual(completed.matches, [banner]);
  assert.equal(completed.lines.get(banner), 'Last login: Mon Dec 21 09:00:00 2026');
  const prompt = sendRule('Continue\\?');
  const unfinished = scanTriggers('', 'build done\nContinue? ', [prompt]);
  assert.deepEqual(unfinished.matches, [prompt]);
  assert.equal(unfinished.lines.get(prompt), 'Continue? ');
});

test('send rules do not re-fire on already-scanned completed lines when later chunks arrive', () => {
  const trigger = sendRule('Last login:');
  const first = scanTriggers('', 'Last login: Mon Dec 21 09:00:00 2026\n', [trigger]);
  assert.deepEqual(first.matches, [trigger]);
  const second = scanTriggers(first.tail, 'user@host:~$ ', [trigger]);
  assert.deepEqual(second.matches, []);
  const third = scanTriggers(second.tail, 'echo hello\n', [trigger]);
  assert.deepEqual(third.matches, []);
});

test('send rules match a banner split across chunks exactly once', () => {
  const trigger = sendRule('Last login:');
  const first = scanTriggers('', 'Last log', [trigger]);
  assert.deepEqual(first.matches, []);
  const second = scanTriggers(first.tail, 'in: today\n', [trigger]);
  assert.deepEqual(second.matches, [trigger]);
  const third = scanTriggers(second.tail, 'user@host:~$ ', [trigger]);
  assert.deepEqual(third.matches, []);
});

test('send rules match completed lines in a mixed chunk and report the matched line', () => {
  const trigger = sendRule('Continue\\?');
  const mixed = scanTriggers('', 'Continue?\nnext line still running', [trigger]);
  assert.deepEqual(mixed.matches, [trigger]);
  assert.equal(mixed.lines.get(trigger), 'Continue?');
});

test('notify and ask rules keep firing on any line and report the matched line', () => {
  const notify = rule('Continue\\?', 'notify');
  const result = scanTriggers('', 'Continue?\nmore\n', [{ ...notify, action: 'notify' }]);
  assert.deepEqual(result.matches.map(item => item.id), ['notify']);
  assert.equal(result.lines.get(result.matches[0]), 'Continue?');
});

const bookmark = { id: 'b1', label: 'Box', host: 'box.example', username: 'alice', port: null, configPath: '' };
const otherBookmark = { ...bookmark, host: 'other.example' };
const home = '/Users/example-home';
const bookmarkScope = stateRules.snippetScope({ mode: 'ssh', input: bookmark }, home);
const otherScope = stateRules.snippetScope({ mode: 'ssh', input: otherBookmark }, home);

function scanDeps(state, sent, events, sentLines) {
  return {
    rules: state.terminalTriggers || [], compileTrigger, scanTriggers, formatTriggerPayload, cache: new Map(),
    send: (id, payload) => sent.push({ id, payload }),
    ...(sentLines && { sendLines: (id, lines) => sentLines.push({ id, lines }) }),
    tell: (id, event, value) => events.push({ id, event, value }),
  };
}

test('main.cjs has the trigger helper block and wires it into sessions', () => {
  assert.ok(helperStart > 0 && helperEnd > helperStart, 'trigger helper markers exist');
  assert.match(mainSource, /handleTriggerEvent\(record, id, event, value, mode, scanSessionOutput\);/);
  assert.match(mainSource, /pendingTriggerChunks: \[\], pendingTriggerLength: 0, firedOnceTriggerIds: new Set\(\)/);
  assert.match(mainSource, /clearPendingLineTimers\(record\)/);
});

test('saveTriggerInState stores lineByLine only for send triggers and clears it when unchecked', () => {
  const state = { terminalTriggers: [] };
  helpers.saveTriggerInState(state, 'Multi', 'prompt', 'send', 'echo 1\necho 2', undefined, undefined, false, home, true);
  const created = state.terminalTriggers[0];
  assert.equal(created.lineByLine, true);
  helpers.saveTriggerInState(state, 'Multi', 'prompt', 'send', 'echo 1\necho 2', undefined, created.id, false, home, false);
  assert.equal('lineByLine' in state.terminalTriggers[0], false, 'unchecked lineByLine is omitted from saved state');
  helpers.saveTriggerInState(state, 'Single', 'x', 'send', 'ok', undefined, undefined, false, home, false);
  assert.equal('lineByLine' in state.terminalTriggers[1], false);
  helpers.saveTriggerInState(state, 'Notify', 'x', 'notify', '', undefined, undefined, false, home, true);
  assert.equal('lineByLine' in state.terminalTriggers[2], false, 'notify never stores lineByLine');
  helpers.saveTriggerInState(state, 'Ask', 'x', 'ask', '', undefined, undefined, false, home, true);
  assert.equal('lineByLine' in state.terminalTriggers[3], false, 'ask never stores lineByLine');
});

test('a lineByLine send trigger skips blank lines and sends each line separately', () => {
  const state = { terminalTriggers: [{ id: 't1', name: 'Multi', pattern: 'ready', action: 'send', response: 'echo 1\n\n   \necho 2\r\necho 3', lineByLine: true }] };
  const sent = [];
  const sentLines = [];
  const events = [];
  helpers.scanTriggerOutput({ triggerTail: '', firedOnceTriggerIds: new Set() }, 's1', 'ready\n', scanDeps(state, sent, events, sentLines));
  assert.deepEqual(sentLines, [{ id: 's1', lines: ['echo 1', 'echo 2', 'echo 3'] }]);
  assert.deepEqual(sent, []);
  assert.equal(events[0].value.action, 'sent');

  // Without a deps.sendLines hook each non-empty line is still sent as its own write.
  const fallbackSent = [];
  helpers.scanTriggerOutput({ triggerTail: '', firedOnceTriggerIds: new Set() }, 's2', 'ready\n', scanDeps(state, fallbackSent, []));
  assert.deepEqual(fallbackSent.map(item => item.payload), ['echo 1\r', 'echo 2\r', 'echo 3\r']);

  // The default mode keeps the single multiline write.
  const plainState = { terminalTriggers: [{ id: 't2', name: 'Plain', pattern: 'ready', action: 'send', response: 'echo 1\necho 2\necho 3' }] };
  const plainSent = [];
  helpers.scanTriggerOutput({ triggerTail: '', firedOnceTriggerIds: new Set() }, 's3', 'ready\n', scanDeps(plainState, plainSent, []));
  assert.deepEqual(plainSent.map(item => item.payload), ['echo 1\recho 2\recho 3\r']);
});

test('sendLinesSequentially writes lines one at a time with CR and stops when the session closes', async () => {
  const sent = [];
  sessionMap.set('s1', { connection: { input() {} } });
  helpers.sendLinesSequentially('s1', ['echo 1', 'echo 2', 'echo 3'], (id, payload) => sent.push([id, payload]), 5);
  assert.deepEqual(sent, [['s1', 'echo 1\r']], 'the first line is sent immediately');
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.deepEqual(sent, [['s1', 'echo 1\r'], ['s1', 'echo 2\r'], ['s1', 'echo 3\r']]);
  assert.equal(sessionMap.get('s1').pendingSendTimers.size, 0);
  sessionMap.delete('s1');

  sent.length = 0;
  sessionMap.set('s2', { connection: { input() {} } });
  helpers.sendLinesSequentially('s2', ['a', 'b', 'c'], (id, payload) => sent.push(payload), 10);
  const record = sessionMap.get('s2');
  assert.equal(record.pendingSendTimers.size, 1);
  helpers.clearPendingLineTimers(record);
  sessionMap.delete('s2');
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.deepEqual(sent, ['a\r'], 'remaining lines stop after the session closes');

  helpers.sendLinesSequentially('missing', ['x'], (id, payload) => sent.push(payload), 5);
  assert.deepEqual(sent, ['a\r'], 'a missing session sends nothing');
});

test('saveTriggerInState persists once only when enabled and preserves the scope when editing with keep', () => {
  const state = { terminalTriggers: [] };
  helpers.saveTriggerInState(state, 'Auto TMOUT', 'Last login:', 'send', 'TMOUT=0', { mode: 'ssh', input: bookmark }, undefined, true, home);
  const created = state.terminalTriggers[0];
  assert.equal(created.once, true);
  assert.equal(created.scope, bookmarkScope);
  helpers.saveTriggerInState(state, 'Global', 'x', 'notify', '', undefined, undefined, false, home);
  assert.equal('once' in state.terminalTriggers[1], false, 'false once is omitted from saved state');
  assert.equal('scope' in state.terminalTriggers[1], false);

  // Editing an existing scoped trigger with mode keep from another context keeps its original scope.
  helpers.saveTriggerInState(state, 'Auto TMOUT 2', 'Last login:', 'send', 'TMOUT=0', { mode: 'keep' }, created.id, false, home);
  const kept = state.terminalTriggers[0];
  assert.equal(kept.name, 'Auto TMOUT 2');
  assert.equal(kept.scope, bookmarkScope);
  assert.equal('once' in kept, false);

  helpers.saveTriggerInState(state, 'Moved', 'Last login:', 'send', 'TMOUT=0', { mode: 'ssh', input: otherBookmark }, created.id, true, home);
  assert.equal(state.terminalTriggers[0].scope, otherScope, 'an explicit new scope replaces the old one');
  assert.equal(state.terminalTriggers[0].once, true);
  assert.throws(() => helpers.saveTriggerInState(state, 'Missing', 'x', 'notify', '', { mode: 'keep' }, 'nope', false, home), { message: 'Trigger no longer exists.' });
});

test('a once trigger fires only once per session and fires again in a new session', () => {
  const state = { terminalTriggers: [{ id: 't1', name: 'Auto TMOUT', pattern: 'Last login:', action: 'send', response: 'TMOUT=0', once: true, scope: bookmarkScope }] };
  const sent = [];
  const events = [];
  const deps = scanDeps(state, sent, events);
  const record = { triggerScope: bookmarkScope, triggerTail: '', firedOnceTriggerIds: new Set() };
  helpers.scanTriggerOutput(record, 's1', 'Last login: Mon Dec 21 09:00:00 2026\nuser@host:~$ ', deps);
  assert.deepEqual(sent.map(item => item.payload), ['TMOUT=0\r']);
  helpers.scanTriggerOutput(record, 's1', 'some command\nLast login: again\n', deps);
  assert.equal(sent.length, 1, 'does not fire twice in the same session');

  state.terminalTriggers.push({ id: 't2', name: 'Notify', pattern: 'again', action: 'notify', scope: bookmarkScope });
  helpers.scanTriggerOutput(record, 's1', 'again\n', deps);
  assert.equal(events.filter(entry => entry.value.id === 't2').length, 1);
  helpers.scanTriggerOutput(record, 's1', 'again\n', deps);
  assert.equal(events.filter(entry => entry.value.id === 't2').length, 2, 'a non-once trigger still fires on each new match');

  const fresh = { triggerScope: bookmarkScope, triggerTail: '', firedOnceTriggerIds: new Set() };
  helpers.scanTriggerOutput(fresh, 's2', 'Last login: next session\n', deps);
  assert.equal(sent.length, 2, 'a new/reconnected session fires the once trigger again');
});

test('pre-ready output is buffered, flushed on ready, and cleared when an auth prompt appears', () => {
  const state = { terminalTriggers: [{ id: 't1', name: 'Auto TMOUT', pattern: 'Last login:', action: 'send', response: 'TMOUT=0', once: true, scope: bookmarkScope }] };
  const sent = [];
  const deps = scanDeps(state, sent, []);
  const scan = (record, id, output) => helpers.scanTriggerOutput(record, id, output, deps);
  const record = { triggerScope: bookmarkScope, triggerTail: '', pendingTriggerChunks: [], pendingTriggerLength: 0, firedOnceTriggerIds: new Set(), ready: false };
  helpers.handleTriggerEvent(record, 's1', 'data', 'Last login: early\n', 'ssh', scan);
  assert.equal(sent.length, 0, 'data before ready is not scanned yet');
  assert.ok(record.pendingTriggerLength > 0);
  helpers.handleTriggerEvent(record, 's1', 'ready', undefined, 'ssh', scan);
  assert.deepEqual(sent.map(item => item.payload), ['TMOUT=0\r']);
  assert.equal(record.pendingTriggerChunks.length, 0);
  assert.equal(record.pendingTriggerLength, 0);

  const cleared = { triggerScope: bookmarkScope, triggerTail: '', pendingTriggerChunks: [], pendingTriggerLength: 0, firedOnceTriggerIds: new Set(), ready: false };
  helpers.handleTriggerEvent(cleared, 's2', 'data', 'Last login: before password?\n', 'ssh', scan);
  helpers.handleTriggerEvent(cleared, 's2', 'prompt', { id: 'p1', prompt: 'Password: ' }, 'ssh', scan);
  helpers.handleTriggerEvent(cleared, 's2', 'data', 'Password: ', 'ssh', scan);
  helpers.handleTriggerEvent(cleared, 's2', 'auto-answer', { question: 'Password: ' }, 'ssh', scan);
  helpers.handleTriggerEvent(cleared, 's2', 'ready', undefined, 'ssh', scan);
  assert.equal(sent.length, 1, 'pre-authentication output never triggers after ready');

  const postAuth = { triggerScope: bookmarkScope, triggerTail: '', pendingTriggerChunks: [], pendingTriggerLength: 0, firedOnceTriggerIds: new Set(), ready: false };
  helpers.handleTriggerEvent(postAuth, 's3', 'data', 'Last login: post-auth\n', 'ssh', scan);
  helpers.handleTriggerEvent(postAuth, 's3', 'ready', undefined, 'ssh', scan);
  assert.equal(sent.length, 2, 'the post-login banner buffered before ready triggers once');
});

test('pending pre-ready output is capped at 16384 characters', () => {
  const record = { pendingTriggerChunks: [], pendingTriggerLength: 0 };
  helpers.appendPendingTriggerOutput(record, 'a'.repeat(10000));
  helpers.appendPendingTriggerOutput(record, 'b'.repeat(10000));
  assert.equal(record.pendingTriggerLength, 16384);
  const output = helpers.takePendingTriggerOutput(record);
  assert.equal(output.length, 16384);
  assert.equal(output, 'a'.repeat(6384) + 'b'.repeat(10000));
  assert.deepEqual(record.pendingTriggerChunks, []);
  assert.equal(record.pendingTriggerLength, 0);
  helpers.appendPendingTriggerOutput(record, 'token');
  helpers.clearPendingTriggerOutput(record);
  assert.equal(helpers.takePendingTriggerOutput(record), '');
});

test('scanSessionOutput dispatches through the live connection and surfaces first and delayed failures', () => {
  const state = { terminalTriggers: [{ id: 'one', pattern: '!', action: 'send', response: 'a\nb\nc', once: true, lineByLine: true }] };
  const events = [], writes = [], timers = [];
  const scan = new Function('state', 'sessions', 'tell', 'compileTrigger', 'scanTriggers', 'splitSendLines', 'formatTriggerPayload', 'setTimeout', 'LINE_SEND_DELAY_MS',
    mainSource.slice(helperStart, helperEnd) + '\nconst triggerCache = new Map();\n'
    + mainSource.slice(mainSource.indexOf('function scanSessionOutput('), mainSource.indexOf('const languages ='))
    + '\nreturn scanSessionOutput;')(state, sessionMap, (_, event, value) => events.push(value.action || event),
    compileTrigger, scanTriggers, splitSendLines, formatTriggerPayload, fn => timers.push(fn), LINE_SEND_DELAY_MS);
  let fail = 'a\r';
  const record = { connection: { input(data) {
    if (data === fail) throw Error('failed');
    writes.push(data);
  } } };
  sessionMap.set('live', record);
  assert.throws(() => helpers.sendLinesSequentially('live', ['a']), /writer/);
  scan(record, 'live', '😀abc!');
  assert.deepEqual(events, ['error']);
  assert.equal(record.firedOnceTriggerIds.size, 0);
  fail = '';
  scan(record, 'live', '!');
  while (timers.length) timers.shift()();
  assert.deepEqual(writes, ['a\r', 'b\r', 'c\r']);
  assert.deepEqual(events, ['error', 'sent']);
  assert.ok(record.firedOnceTriggerIds.has('one'));
  record.firedOnceTriggerIds.clear();
  fail = 'b\r';
  scan(record, 'live', '!');
  timers.shift()();
  assert.equal(timers.length, 0);
  assert.equal(events.at(-1), 'error');
  sessionMap.delete('live');
});

test('dense old matches skip directly to fresh output', () => {
  const tail = 'a'.repeat(8192), trigger = rule('a');
  const start = performance.now();
  const result = scanTriggers(tail, 'b', [trigger]);
  const ms = performance.now() - start;
  assert.deepEqual(result.matches, []);
  assert.ok(ms < 50, ms + 'ms');
  assert.deepEqual(scanTriggers(tail, 'a', [trigger]).matches, [trigger]);
  const long = rule('from.*to');
  assert.deepEqual(scanTriggers('from to\nfrom' + tail.slice(100), 'to', [long]).matches, [long]);
  const crossing = rule('aab');
  assert.deepEqual(scanTriggers(tail, 'b', [crossing]).matches, [crossing]);
});

test('Unicode offsets preserve matched lines and split surrogate pairs for send and notify', () => {
  for (const action of ['send', 'notify']) {
    for (const [previous, chunk, pattern] of [['😀abc', '!', '!'], ['😀a', 'bc!', '😀abc'], ['\ud83d', '\ude00abc!', '😀']]) {
      const trigger = { ...rule(pattern), action };
      const result = scanTriggers('😀\n' + previous, chunk + '\nnext', [trigger]);
      assert.equal(result.lines.get(trigger), '😀abc!');
    }
  }
});

test('formatTriggerPayload matches the live single-write and line-by-line payloads', () => {
  assert.deepEqual(formatTriggerPayload('TMOUT=0', false), {
    mode: 'single', payload: 'TMOUT=0\r', writes: ['TMOUT=0\r'],
  });
  assert.deepEqual(formatTriggerPayload('echo 1\necho 2', false), {
    mode: 'single', payload: 'echo 1\recho 2\r', writes: ['echo 1\recho 2\r'],
  });
  assert.deepEqual(formatTriggerPayload('echo 1\r\necho 2\n', false), {
    mode: 'single', payload: 'echo 1\recho 2\r', writes: ['echo 1\recho 2\r'],
  });
  assert.deepEqual(formatTriggerPayload('echo 1\n\necho 2\r\n   \necho 3', true), {
    mode: 'lines', lines: ['echo 1', 'echo 2', 'echo 3'], writes: ['echo 1\r', 'echo 2\r', 'echo 3\r'],
  });
  assert.deepEqual(formatTriggerPayload('', true), { mode: 'lines', lines: [], writes: [] });
  assert.deepEqual(formatTriggerPayload(undefined, false), { mode: 'single', payload: '\r', writes: ['\r'] });
});

test('previewTrigger returns a clean error for invalid patterns', () => {
  const res = previewTrigger({ pattern: '(unclosed', action: 'send', response: 'x' }, 'anything');
  assert.equal(res.ok, false);
  assert.match(res.error, /regular expression|invalid|unclosed/i);
  const empty = previewTrigger({ pattern: '', action: 'notify' }, 'anything');
  assert.deepEqual(empty, { ok: false, error: 'Enter a regular expression of 1–512 characters.' });
});

test('previewTrigger strips ANSI and CR like live scanning and preserves emoji lines', () => {
  const ansi = previewTrigger({ pattern: 'Are you sure', action: 'notify', response: '' }, 'Are\r you sure\r\n');
  assert.equal(ansi.ok, true);
  assert.equal(ansi.matchCount, 1);
  assert.equal(ansi.fireCount, 1);
  assert.equal(ansi.events[0].line, 'Are you sure');
  const colored = previewTrigger({ pattern: 'Password:', action: 'notify' }, '\x1b[1m\x1b[31mPassword:\x1b[0m ');
  assert.equal(colored.matchCount, 1);
  assert.equal(colored.events[0].line, 'Password: ');

  const emoji = previewTrigger({ pattern: '!', action: 'send', response: 'TMOUT=0' }, ['😀abc', '!']);
  assert.equal(emoji.matchCount, 1);
  assert.equal(emoji.fireCount, 1);
  assert.equal(emoji.events[0].matched, false);
  assert.equal(emoji.events[1].matched, true);
  assert.equal(emoji.events[1].fired, true);
  assert.equal(emoji.events[1].line, '😀abc!');
  assert.deepEqual(emoji.events[1].matches, ['😀abc!']);
  assert.deepEqual(emoji.payloadPreview, formatTriggerPayload('TMOUT=0', false));

  const splitSurrogate = previewTrigger({ pattern: '😀abc', action: 'notify' }, ['\ud83d', '\ude00abc!']);
  assert.equal(splitSurrogate.matchCount, 1);
  assert.equal(splitSurrogate.events[1].line, '😀abc!');
});

test('previewTrigger counts once rules as fired once and skipped afterwards', () => {
  const res = previewTrigger({ pattern: 'Last login:', action: 'send', response: 'TMOUT=0', once: true, lineByLine: false },
    ['Last log', 'in: ok\n', 'Last login: again\n', 'nothing\n']);
  assert.equal(res.ok, true);
  assert.equal(res.matchCount, 2);
  assert.equal(res.fireCount, 1);
  assert.equal(res.skippedOnceCount, 1);
  assert.deepEqual(res.events.map(({ matched, fired, skippedOnce }) => ({ matched, fired, skippedOnce })), [
    { matched: false, fired: false, skippedOnce: false },
    { matched: true, fired: true, skippedOnce: false },
    { matched: true, fired: false, skippedOnce: true },
    { matched: false, fired: false, skippedOnce: false },
  ]);
  assert.equal(res.events[1].line, 'Last login: ok');
  assert.equal(res.events[2].line, 'Last login: again');
  assert.equal(res.events[2].skippedOnce, true);
  assert.deepEqual(res.payloadPreview, { mode: 'single', payload: 'TMOUT=0\r', writes: ['TMOUT=0\r'] });

  const repeat = previewTrigger({ pattern: 'again', action: 'notify', once: false }, 'again\n');
  assert.equal(repeat.matchCount, 1);
  assert.equal(repeat.skippedOnceCount, 0);
  assert.equal('payloadPreview' in repeat, false, 'notify previews carry no write payload');
});

test('previewTrigger is a dry run and rejects over-long samples', () => {
  const ruleInput = { pattern: 'ready', action: 'send', response: 'echo 1\necho 2', once: true, lineByLine: true };
  const snapshot = JSON.stringify(ruleInput);
  const first = previewTrigger(ruleInput, ['ready\n', 'ready\n']);
  const second = previewTrigger(ruleInput, ['ready\n', 'ready\n']);
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(ruleInput), snapshot, 'rule input is not mutated');
  assert.deepEqual(first.payloadPreview, { mode: 'lines', lines: ['echo 1', 'echo 2'], writes: ['echo 1\r', 'echo 2\r'] });
  assert.throws(() => previewTrigger({ pattern: 'x', action: 'notify' }, 'a'.repeat(32769)), /32768/);
  assert.equal(previewTrigger({ pattern: 'x', action: 'notify' }, 'a'.repeat(32768)).ok, true);
  // The live IPC handler delegates to the pure preview helper and never writes to a session.
  const previewBlock = mainSource.slice(mainSource.indexOf("handle('preview-terminal-trigger'"), mainSource.indexOf('function scanSessionOutput'));
  assert.ok(previewBlock.length > 0, 'preview-terminal-trigger handler exists');
  assert.doesNotMatch(previewBlock, /\.input\(|connection|scanSessionOutput|sendLinesSequentially|\btell\(/);
});

test('dense alternatives preserve overlapping quantified starts across chunks', () => {
  const trigger = rule('x|a{20}');
  const first = scanTriggers('', 'xxxx' + 'a'.repeat(19), [trigger]);
  assert.deepEqual(first.matches, [trigger]);
  const second = scanTriggers(first.tail, 'a', [trigger]);
  assert.deepEqual(second.matches, [trigger]);
  assert.equal(second.lines.get(trigger), 'xxxx' + 'a'.repeat(20));
});

test('blank line sends never dispatch or consume once in live or preview', () => {
  const input = { id: 'blank', pattern: 'ready', action: 'send', response: '  \n\t', once: true, lineByLine: true };
  const record = {}, sent = [], events = [], chunks = ['ready\n', 'ready\n'];
  const deps = scanDeps({ terminalTriggers: [input] }, sent, events);
  for (const chunk of chunks) helpers.scanTriggerOutput(record, 's', chunk, deps);
  assert.deepEqual([sent, events, record.firedOnceTriggerIds.size], [[], [], 0]);
  const result = previewTrigger(input, chunks);
  assert.deepEqual([result.matchCount, result.fireCount, result.skippedOnceCount], [2, 0, 0]);
});

test('preview IPC and direct replay bound raw text and chunk counts', () => {
  let preview;
  const source = mainSource.slice(mainSource.indexOf("handle('preview-terminal-trigger'")).split('\n});')[0] + '\n});';
  new Function('handle', 'previewTrigger', 'validatePreviewChunks', source)((_, fn) => { preview = fn; },
    previewTrigger, require('../src/ssh/terminal-triggers.cjs').validatePreviewChunks);
  for (const [sample, limit] of [['\n---\n'.repeat(6600), /32768/], ['\n---\n'.repeat(256), /256/], [Array(257).fill(''), /256/]]) {
    const input = { pattern: 'x', splitChunks: true };
    assert.throws(() => previewTrigger(input, sample, input), limit);
    assert.match(preview({ ...input, [Array.isArray(sample) ? 'chunks' : 'sample']: sample }).error, limit);
  }
});

// Characterization tests for terminal-triggers.cjs: pattern validation and matching across PTY chunks, plus the
// main-process trigger runtime helpers (read from main.cjs source, because main.cjs needs Electron to load).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { compileTrigger, scanTriggers } = require('../terminal-triggers.cjs');
const stateRules = require('../state-rules.cjs');

const root = path.join(__dirname, '..');
const mainSource = fs.readFileSync(path.join(root, 'main.cjs'), 'utf8');
const helperStart = mainSource.indexOf('// TERMINAL_TRIGGER_HELPERS_START');
const helperEnd = mainSource.indexOf('// TERMINAL_TRIGGER_HELPERS_END');
const helpers = new Function('compileTrigger', 'scanTriggers', 'stateRules', 'randomUUID', mainSource.slice(helperStart, helperEnd)
  + '\nreturn { appendPendingTriggerOutput, clearPendingTriggerOutput, takePendingTriggerOutput, handleTriggerEvent, saveTriggerInState, scanTriggerOutput };')(
  compileTrigger, scanTriggers, stateRules, randomUUID,
);

const rule = (pattern, id = pattern) => ({ id, regex: compileTrigger(pattern) });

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

function scanDeps(state, sent, events) {
  return {
    rules: state.terminalTriggers || [], compileTrigger, scanTriggers, cache: new Map(),
    send: (id, payload) => sent.push({ id, payload }),
    tell: (id, event, value) => events.push({ id, event, value }),
  };
}

test('main.cjs has the trigger helper block and wires it into sessions', () => {
  assert.ok(helperStart > 0 && helperEnd > helperStart, 'trigger helper markers exist');
  assert.match(mainSource, /handleTriggerEvent\(record, id, event, value, mode, scanSessionOutput\);/);
  assert.match(mainSource, /pendingTriggerChunks: \[\], pendingTriggerLength: 0, firedOnceTriggerIds: new Set\(\)/);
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

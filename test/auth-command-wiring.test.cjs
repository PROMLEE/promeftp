// Where the OTP command answer sits in main.cjs, and that its output never reaches a log, event, shared list or the old
// authCommands model. Reads the source text, so Electron is not needed (the same approach as window-registry.test.cjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const main = read('src/main/main.cjs');
const renderer = read('src/renderer/renderer.js');
const preferences = read('src/renderer/preferences.js');
const preload = read('src/main/preload.cjs');
const sharedKeys = /const sharedStateKeys = \[([^\]]*)\]/.exec(main)[1];

// The body of one top-level function or handler, from its start marker to the next top-level line that closes it.
function block(startMarker) {
  const start = main.indexOf(startMarker);
  assert.notEqual(start, -1, `missing ${startMarker}`);
  const end = main.indexOf('\n}', start);
  return main.slice(start, end);
}

test('the OTP answer runs after the bookmark saved answer and before the All-Host rules', () => {
  const saved = main.indexOf("source: 'Saved answer'");
  const otp = main.indexOf('if (await answerWithOtp(id, record, value, config)) return;');
  const rules = main.indexOf('if (record.globalAuth && state.useStoredAuthOnConnect !== false && value.canRemember && value.prompt) {');
  assert.ok(saved > 0 && otp > saved && rules > otp, `order: saved ${saved}, otp ${otp}, rules ${rules}`);
});

test('the OTP gate is the remembered-answer setting only, not the old saved-replies flag', () => {
  assert.match(main, /if \(config && value\.canRemember && state\.useStoredAuthOnConnect !== false\) \{/);
  // useSavedRepliesAutomatically is an older setting for saved answers; the OTP gate does not depend on it.
  assert.doesNotMatch(block('async function answerWithOtp('), /useSavedRepliesAutomatically/);
  assert.doesNotMatch(main.slice(main.indexOf('if (config && value.canRemember && state.useStoredAuthOnConnect'), main.indexOf('if (await answerWithOtp(id, record, value, config)) return;')), /useSavedRepliesAutomatically/);
});

test('an entry is chosen per bookmark, the question must match it, and a code is never reused for the same question', () => {
  const answer = block('async function answerWithOtp(');
  assert.match(answer, /authCommand\.selectOtpEntry\(\{ entries: state\.otpCommands \|\| \[\], globalId: state\.globalOtpId, value: config\.otp \}\)/);
  assert.match(answer, /authCommand\.otpMatches\(entry, value\.prompt, matchesGlobalPattern\)/);
  // The repeat check and the one retry per connection live in auth-command.cjs answerQuestion, where they are tested.
  assert.match(answer, /authCommand\.answerQuestion\(\{/);
  const queue = fs.readFileSync(path.join(root, 'src/auth/auth-command.cjs'), 'utf8');
  assert.match(queue, /if \(repeated && !retry\) return \{ ok: false, reason: 'repeated' \};/);
  assert.match(queue, /record\.autoAnswered\.has\(question\)/);
  // The app path stays free of agent code. Agents use agentOtpAdapter (auth-command.cjs), checked below and in
  // agent-transport.test.cjs.
  assert.doesNotMatch(answer, /agent/i);
});

test('agents get the OTP command through the injected adapter, with the same per-entry state as the app', () => {
  assert.match(main, /const agentOtp = authCommand\.agentOtpAdapter\(\{ runner: otpRunner, entries: \(\) => state\.otpCommands \|\| \[\], globalId: \(\) => state\.globalOtpId,/);
  assert.match(main, /stateFor: otpStateFor, matches: matchesGlobalPattern \}\);/);
  assert.match(main, /trustHostKey: trustAgentHostKey, otp: agentOtp,/);
  const adapter = fs.readFileSync(path.join(root, 'src/auth/auth-command.cjs'), 'utf8');
  assert.match(adapter, /const entry = selectOtpEntry\(\{ entries: entries\(\), globalId: globalId\(\), value: profile\?\.otp \?\? '' \}\);/);
  assert.match(adapter, /return answerQuestion\(\{ state: stateFor\(entry\.id\), record, question: normalizedAuthQuestion\(prompt\), promptId,/);
  // The agent transport runs no shell and reads no OTP command itself; it only calls the injected adapter.
  const transport = read('src/agent/agent-transport.cjs');
  assert.doesNotMatch(transport, /child_process|runLoginShell|require\(['"][^'"]*\/auth-command|otpCommands|globalOtpId/);
  assert.match(transport, /otp\?\.restart\(otpRecord, question\);/);
  assert.match(transport, /otp\?\.learn\(otpRecord\);/);
  assert.match(transport, /if \(event === 'closed'\) otp\?\.refused\(otpRecord\);/);
  assert.match(transport, /onAnswered: \(\) => notify\('auth\.rule', 'otp-command'\)/);
});

test('the answer state per entry is kept in memory only and never saved to profiles or shared state', () => {
  assert.match(main, /const otpStates = new Map\(\);/);
  assert.doesNotMatch(sharedKeys, /otp/i);
  assert.doesNotMatch(main, /state\.otpLast|otpLast\s*:|otpLast/);
});

test('the OTP output and the code are never logged, sent as events, or stored in shared lists', () => {
  const answer = block('async function answerWithOtp(');
  for (const call of answer.matchAll(/tell\(id, '([a-z-]+)'(?:, ([^;]*))?\)/g)) {
    assert.doesNotMatch((call[2] || '').replace(/'[^']*'/g, ''), /result\.code|\bcode\b/, `tell(${call[1]}) carries the code`);
  }
  const useHandler = block("handle('use-otp-for-prompt'");
  assert.doesNotMatch(useHandler, /tell\([^)]*result\.code/);
  assert.match(useHandler, /tell\(id, 'auto-answer', \{ question, source: 'OTP command' \}\)/);
  for (const body of [answer, useHandler, block("handle('test-otp-command'")]) assert.doesNotMatch(body, /console\.|log\(/);
});

test('the old authentication command model is gone from main, preload and both pages', () => {
  for (const source of [main, preload, renderer, preferences]) {
    assert.doesNotMatch(source, /authCommands|answerWithCommand|auth-command-list|update-auth-command|remove-auth-command|test-auth-command|save-auth-command|Use Command/);
  }
  assert.doesNotMatch(sharedKeys, /authCommands/);
});

test('saved OTP entries never answer a reveal', () => {
  assert.doesNotMatch(block("handle('reveal-auth-answer'"), /otp/i);
});

test('Preferences can list, save, remove, set the all-host entry and test; only the main window answers a prompt', () => {
  const preferencesMethods = /const preferencesMethods = new Set\(\[([\s\S]*?)\]\);/.exec(main)[1];
  for (const name of ['otp-list', 'save-otp-command', 'remove-otp-command', 'set-global-otp', 'test-otp-command']) {
    assert.match(preferencesMethods, new RegExp(`'${name}'`), `missing ${name}`);
  }
  assert.doesNotMatch(preferencesMethods, /'use-otp-for-prompt'/);
  assert.match(preload, /'use-otp-for-prompt'/);
});

test('the renderer shows the code only in the OTP dialog, never in a tab status', () => {
  assert.match(renderer, /byId\('otp-use-code'\)\.textContent = t\('Code'\) \+ ': ' \+ spacedCode\(code\);/);
  assert.doesNotMatch(renderer, /status\(session, [^)]*code/);
});

test('the Use OTP button is only offered for app prompts that can be remembered', () => {
  assert.match(renderer, /if \(value\.canRemember && !session\.agent\) \{\s*controls\.append\(button\(t\('Use OTP…'\), \(\) => openOtpDialog\(id, session, value, form\)\)\);/);
});

test('a refused reused code restarts the PAM sequence once, and a reused connection closing before ready refuses it', () => {
  const showAuth = block('async function showAuthPrompt(');
  assert.match(showAuth, /authCommand\.restartAfterRefusal\(record, question, otpStateFor\);/);
  assert.ok(showAuth.indexOf('restartAfterRefusal') < showAuth.indexOf('if (config && value.canRemember && value.prompt) {'), 'restart runs before the saved answers');
  assert.match(main, /if \(event === 'closed'\) \{\s*authCommand\.refusedBeforeReady\(record, otpStateFor\);/);
});

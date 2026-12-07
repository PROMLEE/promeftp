// Where the authentication command answer sits in main.cjs, and that its output never reaches a log, event or shared list.
// Reads the source text, so Electron is not needed (the same approach as window-registry.test.cjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const main = fs.readFileSync(path.join(root, 'main.cjs'), 'utf8');
const renderer = fs.readFileSync(path.join(root, 'renderer.js'), 'utf8');
const sharedKeys = /const sharedStateKeys = \[([^\]]*)\]/.exec(main)[1];

// The body of one top-level function or handler, from its start marker to the next top-level line that closes it.
function block(startMarker) {
  const start = main.indexOf(startMarker);
  assert.notEqual(start, -1, `missing ${startMarker}`);
  const end = main.indexOf('\n}', start);
  return main.slice(start, end);
}

test('the command answer runs after the bookmark saved answer and before the All-Host rules', () => {
  const saved = main.indexOf("source: 'Saved answer'");
  const command = main.indexOf('if (details && value.canRemember && state.useStoredAuthOnConnect !== false && state.useSavedRepliesAutomatically !== false) {');
  const rules = main.indexOf('if (record.globalAuth && state.useStoredAuthOnConnect !== false && value.canRemember && value.prompt) {');
  assert.ok(saved > 0 && command > saved && rules > command, `order: saved ${saved}, command ${command}, rules ${rules}`);
});

test('the command answer is used only for the app connection and its saved scope and exact question', () => {
  const answer = block('async function answerWithCommand(');
  assert.match(answer, /saved\.scope !== details\.scope/);
  assert.match(answer, /saved\.prompt !== question/);
  assert.match(answer, /record\.autoAnswered\.has\(question\)/);
  // Agents never reach showAuthPrompt: they have their own transport and no connection record here.
  assert.doesNotMatch(answer, /agent/i);
});

test('the command output and the code are never logged, sent as events, or stored in shared lists', () => {
  const answer = block('async function answerWithCommand(');
  for (const call of answer.matchAll(/tell\(id, '([a-z-]+)'(?:, ([^;]*))?\)/g)) {
    assert.doesNotMatch((call[2] || '').replace(/'[^']*'/g, ''), /result\.code|decision\.code|\bcode\b/, `tell(${call[1]}) carries the code`);
  }
  assert.doesNotMatch(answer, /console\.|log\(/);
  assert.doesNotMatch(sharedKeys, /authCommands/);
});

test('saved commands never answer a reveal and never reach the renderer except as the list', () => {
  assert.doesNotMatch(block("handle('reveal-auth-answer'"), /authCommands/);
  assert.match(main, /handle\('auth-command-list', \(\) => Object\.entries\(state\.authCommands \|\| \{\}\)\s*\.filter\(\(\[, entry\]\) => typeof entry === 'object' && typeof entry\?\.command === 'string'\)\s*\.map\(\(\[id, \{ host, prompt, command \}\]\) => \(\{ id, host, prompt, command \}\)\)\);/);
});

test('the save and test channels accept text only from the main window, not Preferences', () => {
  const preferences = /const preferencesMethods = new Set\(\[([\s\S]*?)\]\);/.exec(main)[1];
  assert.doesNotMatch(preferences, /'test-auth-command'|'save-auth-command'/);
  assert.match(preferences, /'auth-command-list', 'update-auth-command', 'remove-auth-command'/);
});

test('the renderer shows only the command status, never the code, in the tab', () => {
  assert.match(renderer, /commandPreview\.textContent = t\('Code'\) \+ ': ' \+ spacedCode\(code\);/);
  assert.doesNotMatch(renderer, /status\(session, [^)]*code/);
});

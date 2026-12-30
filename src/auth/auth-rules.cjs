// Question normalization and global regex rules for SSH and SFTP authentication prompts. No Electron dependency.
const { RE2 } = require('re2-wasm');

const globalPatternCache = new WeakMap();
function globalPattern(prompt) {
  return new RE2(prompt, 'u');
}
function matchesGlobalPattern(rule, question) {
  if (!globalPatternCache.has(rule)) {
    try { globalPatternCache.set(rule, globalPattern(rule.prompt)); }
    catch { globalPatternCache.set(rule, null); }
  }
  return globalPatternCache.get(rule)?.test(question) === true;
}

function normalizedAuthQuestion(question) {
  return question.replace(/^\([^\r\n)]{1,512}\) /, '');
}

// The app's own check for a rule pattern against one question, the same way a saved rule is matched at connect time.
// Patterns are stored trimmed, so they are trimmed here too. Returns { valid, matches, reason }.
function checkAuthPattern({ match, pattern, sample }) {
  const rule = { prompt: String(pattern ?? '').trim(), match: match === 'regex' ? 'regex' : 'exact' };
  const question = normalizedAuthQuestion(String(sample ?? ''));
  if (rule.match !== 'regex') {
    // The same exact compares as findGlobalRule and otpMatches, including the trailing-space fallback.
    const exact = rule.prompt === sample || rule.prompt === question
      || rule.prompt === question.trimEnd() || rule.prompt === String(sample ?? '').trimEnd();
    return { valid: true, matches: exact, reason: '' };
  }
  try { globalPattern(rule.prompt); }
  catch (error) {
    const message = String(error?.message ?? error);
    const cut = message.lastIndexOf('/u: ');
    return { valid: false, matches: false, reason: (cut === -1 ? message : message.slice(cut + 4)).slice(0, 120) };
  }
  return { valid: true, matches: matchesGlobalPattern(rule, question), reason: '' };
}

const REGEX_METACHARACTERS = /[\\^$.*+?()[\]{}|]/g;

// A regular expression that matches the sample question as the app sees it: the "(user@host) " prefix is removed,
// punctuation is escaped, each run of spaces is \s+, runs of digits are \d+ (OTP counters), and the pattern is
// anchored. Trailing spaces are optional (\s*$). Returns '' when the sample has no text.
function patternFromSample(sample) {
  const question = normalizedAuthQuestion(String(sample ?? ''));
  const words = question.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '';
  const leading = /^\s/.test(question) ? '\\s*' : '';
  const body = words
    .map(word => word.replace(REGEX_METACHARACTERS, '\\$&').replace(/\d+/g, '\\d+'))
    .join('\\s+');
  return `^${leading}${body}\\s*$`;
}

module.exports = { normalizedAuthQuestion, globalPattern, matchesGlobalPattern, checkAuthPattern, patternFromSample };

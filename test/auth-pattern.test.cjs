// The regex helper's pattern builder and the app's matcher check (auth-rules.cjs), and the examples in
// Preferences (read from preferences.js as source text, so no browser is needed). Every built pattern and every
// example must compile with RE2, the engine the app uses at connect time.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { globalPattern, checkAuthPattern, patternFromSample, normalizedAuthQuestion } = require('../src/auth/auth-rules.cjs');

const root = path.join(__dirname, '..');

test('a sample becomes an anchored pattern with \\s+ between words, \\s* at the end, and \\d+ for digit runs', () => {
  assert.equal(patternFromSample('Verification code: '), '^Verification\\s+code:\\s*$');
  assert.equal(patternFromSample('Password:'), '^Password:\\s*$');
  assert.equal(patternFromSample('OTP code [3/3]: '), '^OTP\\s+code\\s+\\[\\d+/\\d+\\]:\\s*$');
  assert.equal(patternFromSample('Code (6 digits)?: '), '^Code\\s+\\(\\d+\\s+digits\\)\\?:\\s*$');
});

test('the "(user@host) " prefix the app strips is not part of the pattern', () => {
  assert.equal(patternFromSample('(user@host) Verification code: '), '^Verification\\s+code:\\s*$');
  assert.equal(patternFromSample('(alice@example.invalid) Password: '), '^Password:\\s*$');
});

test('metacharacters are escaped, so the sample is matched literally', () => {
  const sample = 'a.b*c+d?e(f)g[h]i{j}k|l^m$n\\o: ';
  const pattern = patternFromSample(sample);
  assert.equal(pattern, '^a\\.b\\*c\\+d\\?e\\(f\\)g\\[h\\]i\\{j\\}k\\|l\\^m\\$n\\\\o:\\s*$');
  assert.deepEqual(checkAuthPattern({ match: 'regex', pattern, sample }), { valid: true, matches: true, reason: '' });
  assert.equal(checkAuthPattern({ match: 'regex', pattern, sample: 'axb' }).matches, false);
});

test('an empty or blank sample gives no pattern', () => {
  assert.equal(patternFromSample(''), '');
  assert.equal(patternFromSample('   '), '');
  assert.equal(patternFromSample(undefined), '');
});

const SAMPLES = [
  'Verification code: ',
  'Verification code:',
  '(user@host) Verification code: ',
  'OTP code [3/3]: ',
  'Code (6 digits)?: ',
  'Password: ',
  'Enter passcode for  alice:  ',
  'Token 12 of 40 ',
  'Passphrase for key "/Users/me/.ssh/id_ed25519": ',
];

test('each built pattern compiles with RE2 and matches its own sample through the app matcher', () => {
  for (const sample of SAMPLES) {
    const pattern = patternFromSample(sample);
    assert.doesNotThrow(() => globalPattern(pattern), `RE2 rejects ${pattern}`);
    const outcome = checkAuthPattern({ match: 'regex', pattern, sample });
    assert.deepEqual(outcome, { valid: true, matches: true, reason: '' }, `${JSON.stringify(sample)} -> ${pattern}`);
  }
});

test('a built pattern tolerates trailing spaces, and only trailing ones', () => {
  const pattern = patternFromSample('Verification code: ');
  for (const question of ['Verification code: ', 'Verification code:', 'Verification code:   ', 'Verification  code:\t']) {
    assert.equal(checkAuthPattern({ match: 'regex', pattern, sample: question }).matches, true, JSON.stringify(question));
  }
  assert.equal(checkAuthPattern({ match: 'regex', pattern, sample: 'Enter Verification code: ' }).matches, false);
  assert.equal(checkAuthPattern({ match: 'regex', pattern, sample: 'Verification code: now' }).matches, false);
});

test('a counter in the sample matches any counter value', () => {
  const pattern = patternFromSample('OTP code [3/3]: ');
  assert.equal(checkAuthPattern({ match: 'regex', pattern, sample: 'OTP code [1/12]: ' }).matches, true);
});

test('checkAuthPattern reports an invalid pattern with a short RE2 reason', () => {
  const outcome = checkAuthPattern({ match: 'regex', pattern: '(unclosed', sample: 'x' });
  assert.equal(outcome.valid, false);
  assert.equal(outcome.matches, false);
  assert.match(outcome.reason, /^missing \)/);
  assert.ok(outcome.reason.length <= 120);
  assert.equal(checkAuthPattern({ match: 'regex', pattern: '(?=x)a', sample: 'a' }).valid, false, 'lookahead is not RE2');
});

test('checkAuthPattern compares exact text the way findGlobalRule does (raw or without the prefix)', () => {
  assert.equal(checkAuthPattern({ match: 'exact', pattern: 'Password:', sample: 'Password:' }).matches, true);
  assert.equal(checkAuthPattern({ match: 'exact', pattern: 'Password:', sample: '(host) Password:' }).matches, true);
  assert.equal(checkAuthPattern({ match: 'exact', pattern: 'Password:', sample: 'Enter password:' }).matches, false);
  assert.equal(checkAuthPattern({ match: 'exact', pattern: '(unclosed', sample: 'x' }).valid, true, 'exact text is never a regex');
});

test('checkAuthPattern trims the pattern first, as a saved rule is trimmed', () => {
  assert.equal(checkAuthPattern({ match: 'regex', pattern: '  ^Password:$  ', sample: 'Password:' }).matches, true);
});

test('the examples in Preferences compile with RE2 and each matches a question it is meant for', () => {
  const source = fs.readFileSync(path.join(root, 'src/renderer/preferences.js'), 'utf8');
  const literal = source.match(/const REGEX_EXAMPLES = (\[[\s\S]*?\n\]);/);
  assert.ok(literal, 'REGEX_EXAMPLES is in preferences.js');
  const examples = vm.runInNewContext(literal[1]);
  assert.equal(examples.length, 4);
  const expectMatch = [
    ['Verification code: ', 'OTP code: ', 'One-time password for alice: '],
    ['Enter OTP: ', 'Enter code: '],
    ['Enter your OTP: ', 'Please enter the code: ', 'Security code (6 digits): '],
    ['Verification code [3/3]: ', 'Security code [1/2]: '],
  ];
  examples.forEach((example, index) => {
    assert.ok(example.label && example.pattern, 'label and pattern');
    assert.doesNotThrow(() => globalPattern(example.pattern), `RE2 rejects ${example.pattern}`);
    const hits = expectMatch[index].map(sample => checkAuthPattern({ match: 'regex', pattern: example.pattern, sample }).matches);
    assert.ok(hits.every(Boolean), `${example.pattern} should match ${JSON.stringify(expectMatch[index])}: ${hits}`);
  });
  assert.equal(checkAuthPattern({ match: 'regex', pattern: examples[1].pattern, sample: 'Please enter OTP: ' }).matches, false,
    'the "Enter (OTP|code)" example is anchored at the start of the question');
});

test('normalizedAuthQuestion keeps working for the sample the builder receives', () => {
  assert.equal(normalizedAuthQuestion('(a@b) Code: '), 'Code: ');
});

// The live helper (checkAuthPattern) must agree with connect-time matching (findGlobalRule, otpMatches) for exact
// rules, with and without trailing spaces and the "(user@host) " prefix.
test('the helper and connect-time exact matching agree on samples with and without trailing spaces', () => {
  const { findGlobalRule } = require('../src/auth/saved-auth.cjs');
  const { otpMatches } = require('../src/auth/auth-command.cjs');
  const samples = ['Verification code: ', 'Verification code:', '(user@host) Verification code: ', '(user@host) Verification code:',
    'Verification code:  ', 'Enter verification code: ', 'Verification code'];
  for (const stored of ['Verification code:', 'Verification code: ']) {
    for (const sample of samples) {
      const helper = checkAuthPattern({ match: 'exact', pattern: stored, sample }).matches;
      const rule = findGlobalRule([{ id: 'r', prompt: stored.trim(), match: 'exact' }], sample) !== undefined;
      const entry = otpMatches({ id: 'o', prompt: stored.trim(), match: 'exact' }, sample);
      assert.equal(helper, rule, `helper vs findGlobalRule for ${JSON.stringify(stored)} / ${JSON.stringify(sample)}`);
      assert.equal(helper, entry, `helper vs otpMatches for ${JSON.stringify(stored)} / ${JSON.stringify(sample)}`);
    }
  }
});

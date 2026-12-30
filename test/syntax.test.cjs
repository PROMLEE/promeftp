// Runs `node --check` on every source script and every test script, so a syntax error fails npm test
// even in a file no test imports.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const sources = ['src', 'scripts'].flatMap(dir => fs.readdirSync(path.join(root, dir), { recursive: true })
  .filter(name => /\.[cm]?js$/.test(name)).map(name => path.join(root, dir, name)));
const tests = fs.readdirSync(__dirname).filter(name => name.endsWith('.cjs')).map(name => path.join(__dirname, name));
const files = [...sources, ...tests];

test('the syntax check covers the source scripts and the test scripts', () => {
  assert.ok(sources.length >= 15, `only ${sources.length} source scripts found`);
  assert.ok(tests.length >= 7, `only ${tests.length} test scripts found`);
});

for (const file of files) {
  test(`node --check passes for ${path.relative(root, file)}`, () => {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  });
}

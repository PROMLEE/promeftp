// Copy Screen and Copy All Output read xterm buffer rows. These tests use a fake buffer with the same
// shape (length, viewportY, getLine(y) with translateToString and isWrapped), so Electron is not needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const { screenText, visibleScreenText, allOutputText } = require('../src/renderer/terminal-text.js');

// rows: an array of [text, isWrapped]. Text is padded to the width like xterm does, then trimmed by translateToString(true).
function fakeBuffer(rows, viewportY = 0) {
  return {
    length: rows.length,
    viewportY,
    getLine(y) {
      const row = rows[y];
      if (!row) return undefined;
      const [text, isWrapped = false] = row;
      return {
        isWrapped,
        translateToString(trimRight) {
          return trimRight ? text.replace(/\s+$/, '') : text.padEnd(20);
        },
      };
    },
  };
}

test('screenText joins a wrapped row to the row above without a newline', () => {
  const buffer = fakeBuffer([['$ cat long.txt'], ['aaaaaaaaaa'], ['bbbbb', true], ['next']]);
  assert.equal(screenText(buffer, { from: 0, to: 3 }), '$ cat long.txt\naaaaaaaaaabbbbb\nnext');
});

test('screenText keeps empty rows in the middle and drops empty rows at the end', () => {
  const buffer = fakeBuffer([['first'], [''], ['third'], [''], ['']]);
  assert.equal(screenText(buffer, { from: 0, to: 4 }), 'first\n\nthird');
});

test('screenText trims the trailing spaces of each row', () => {
  const buffer = fakeBuffer([['a   '], ['b\t ']]);
  assert.equal(screenText(buffer, { from: 0, to: 1 }), 'a\nb');
});

test('screenText of an empty buffer or an empty range is an empty string', () => {
  assert.equal(screenText(fakeBuffer([['', false], ['']]), { from: 0, to: 1 }), '');
  assert.equal(screenText(undefined, { from: 0, to: 3 }), '');
  assert.equal(screenText(fakeBuffer([]), {}), '');
});

test('screenText clamps the range to the buffer', () => {
  const buffer = fakeBuffer([['one'], ['two']]);
  assert.equal(screenText(buffer, { from: 1, to: 99 }), 'two');
  assert.equal(screenText(buffer, { from: -5, to: 0 }), 'one');
});

test('visibleScreenText copies the rows from viewportY for the terminal height', () => {
  const rows = Array.from({ length: 10 }, (_, index) => [`line ${index}`]);
  // Bottom of the output: viewportY is the last 3 rows.
  assert.equal(visibleScreenText(fakeBuffer(rows, 7), 3), 'line 7\nline 8\nline 9');
});

test('visibleScreenText follows the scroll position when the user scrolled up', () => {
  const rows = Array.from({ length: 10 }, (_, index) => [`line ${index}`]);
  assert.equal(visibleScreenText(fakeBuffer(rows, 2), 3), 'line 2\nline 3\nline 4');
});

test('visibleScreenText does not copy the rows of the scrollback below the viewport', () => {
  const rows = [['old 1'], ['old 2'], ['shown'], ['', false], ['', false]];
  // The viewport is rows 0-1 of a 2-row terminal, so the blank rows below are not copied.
  assert.equal(visibleScreenText(fakeBuffer(rows, 0), 2), 'old 1\nold 2');
});

test('allOutputText copies the whole buffer including scrollback and joins wrapped rows', () => {
  const rows = [['scrollback 1'], ['wrapped start'], ['continued', true], ['prompt $'], ['', false]];
  assert.equal(allOutputText(fakeBuffer(rows, 3)), 'scrollback 1\nwrapped startcontinued\nprompt $');
});

test('a wrapped row at the top of the copied range is kept as its own line', () => {
  // The first row of the range continues a row that is above the viewport.
  const buffer = fakeBuffer([['head'], ['tail', true], ['after']], 1);
  assert.equal(visibleScreenText(buffer, 2), 'tail\nafter');
});

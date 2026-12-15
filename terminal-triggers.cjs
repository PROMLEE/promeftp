const { stripVTControlCharacters } = require('node:util');
const { RE2 } = require('re2-wasm');

const tailLimit = 8192;

function compileTrigger(pattern) {
  if (typeof pattern !== 'string' || !pattern.trim() || pattern.length > 512) {
    throw Error('Enter a regular expression of 1–512 characters.');
  }
  return new RE2(pattern, 'gu');
}

function visibleOutput(value) {
  return stripVTControlCharacters(value).replaceAll('\r', '');
}

// The line of text around an index, without its line break. Used for the trigger notice.
function lineAround(text, index) {
  const start = text.lastIndexOf('\n', index - 1) + 1;
  const end = text.indexOf('\n', index);
  return text.slice(start, end === -1 ? text.length : end).slice(0, 200);
}

// Returns { tail, matches, lines }: matches are the rules that fired, and lines maps each fired rule to the text
// line that matched. A 'send' rule fires only on the unfinished last line (a prompt waiting for input), never on a
// line that ended with a newline, so text printed by `cat` cannot type into the shell.
function scanTriggers(previous, chunk, rules) {
  const prefix = visibleOutput(previous);
  const matches = [];
  const lines = new Map();
  // Keep boundaries across PTY chunks, including split escape sequences.
  for (let offset = 0; offset < chunk.length; offset += tailLimit) {
    const part = chunk.slice(offset, offset + tailLimit);
    const before = offset ? visibleOutput(previous) : prefix;
    const combined = previous + part;
    const after = visibleOutput(combined);
    previous = combined.slice(-tailLimit);
    let boundary = before.length;
    if (!after.startsWith(before)) {
      boundary = 0;
      while (boundary < before.length && before[boundary] === after[boundary]) boundary++;
    }
    if (after.length <= boundary) continue;
    // Start of the unfinished last line, or -1 when the output ends with a line break.
    const openLine = after.endsWith('\n') ? -1 : after.lastIndexOf('\n') + 1;
    for (const rule of rules) {
      if (matches.includes(rule)) continue;
      const { regex } = rule;
      regex.lastIndex = 0;
      for (let match; (match = regex.exec(after));) {
        const onPrompt = rule.action !== 'send' || (openLine !== -1 && match.index >= openLine);
        if (match[0].length && match.index + match[0].length > boundary && onPrompt) {
          matches.push(rule);
          lines.set(rule, lineAround(after, match.index));
          break;
        }
        if (!match[0].length) {
          if (regex.lastIndex >= after.length) break;
          regex.lastIndex += after.codePointAt(regex.lastIndex) > 0xffff ? 2 : 1;
        }
      }
    }
  }
  return { tail: previous, matches, lines };
}

module.exports = { compileTrigger, scanTriggers };

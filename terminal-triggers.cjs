const { stripVTControlCharacters } = require('node:util');
const { RE2 } = require('re2-wasm');

const tailLimit = 8192;
const LINE_SEND_DELAY_MS = 150;

// Splits text into the non-blank lines that "Send line by line" types one at a time.
function splitSendLines(text) {
  return String(text || '').replace(/\r\n?/g, '\n').split('\n').filter(line => line.trim() !== '');
}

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
// line that matched. Every rule, including 'send', matches completed lines (such as a login banner ending with a
// newline) as well as unfinished prompt lines. A match must touch bytes that arrived in this chunk, so text that was
// already scanned never fires again.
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
    for (const rule of rules) {
      if (matches.includes(rule)) continue;
      const { regex } = rule;
      regex.lastIndex = 0;
      for (let match; (match = regex.exec(after));) {
        if (match[0].length && match.index + match[0].length > boundary) {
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

module.exports = { compileTrigger, scanTriggers, splitSendLines, LINE_SEND_DELAY_MS };

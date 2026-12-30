// Text for the terminal Copy Screen and Copy All Output actions. Works on any xterm-like buffer
// (buffer.getLine(y) with isWrapped and translateToString), so tests can pass a fake buffer.
// A row that continues the one above (isWrapped) joins it without a newline, so a long line copies as one line.
// Empty rows at the end are dropped; empty rows in the middle stay.
function screenText(buffer, { from, to } = {}) {
  if (!buffer) return '';
  const first = Math.max(0, from ?? 0);
  const last = Math.min(buffer.length - 1, to ?? buffer.length - 1);
  const lines = [];
  for (let y = first; y <= last; y += 1) {
    const line = buffer.getLine(y);
    if (!line) continue;
    const text = line.translateToString(true);
    if (line.isWrapped && lines.length) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines.join('\n');
}

// The rows on screen: from the viewport's top row for `rows` rows. Scrolling up changes what this copies.
function visibleScreenText(buffer, rows) {
  if (!buffer) return '';
  return screenText(buffer, { from: buffer.viewportY, to: buffer.viewportY + rows - 1 });
}

// The whole buffer, including scrollback.
function allOutputText(buffer) {
  return screenText(buffer, { from: 0 });
}

if (typeof module !== 'undefined') module.exports = { screenText, visibleScreenText, allOutputText };

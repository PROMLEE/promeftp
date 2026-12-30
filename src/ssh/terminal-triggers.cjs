const { stripVTControlCharacters } = require('node:util');
const { RE2 } = require('re2-wasm');

const tailLimit = 8192;
const LINE_SEND_DELAY_MS = 150;
const PREVIEW_SAMPLE_LIMIT = 32768;

// Splits text into the non-blank lines that "Send line by line" types one at a time.
function splitSendLines(text) {
  return String(text || '').replace(/\r\n?/g, '\n').split('\n').filter(line => line.trim() !== '');
}

// Shared by live firing and the dry-run preview, so both send exactly the same bytes.
function formatTriggerPayload(response, lineByLine) {
  if (lineByLine === true) {
    const lines = splitSendLines(response);
    return { mode: 'lines', lines, writes: lines.map(line => line + '\r') };
  }
  const normalized = String(response || '').replace(/\r\n?/g, '\n');
  const payload = normalized.replace(/\n/g, '\r') + (normalized.endsWith('\n') ? '' : '\r');
  return { mode: 'single', payload, writes: [payload] };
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
    // A low surrogate can complete a code point started in the previous chunk.
    if (boundary && /[\uDC00-\uDFFF]/.test(after[boundary])) boundary--;
    if (after.length <= boundary) continue;
    // RE2-WASM takes and returns code-point offsets. JS slices use UTF-16.
    const offsets = [];
    let pointBoundary = 0;
    for (let i = 0; i < after.length; i += after.codePointAt(i) > 0xffff ? 2 : 1) {
      offsets.push(i);
      if (i < boundary) pointBoundary++;
    }
    for (const rule of rules) {
      if (matches.includes(rule)) continue;
      const { regex } = rule;
      // Only plain literals have a known width here. Quantifiers and alternatives
      // can span the entire tail, so retry every overlapping start for those.
      regex.lastIndex = /^[a-zA-Z0-9 _-]+$/.test(regex.source)
        ? Math.max(0, pointBoundary - regex.source.length + 1) : 0;
      for (let match; (match = regex.exec(after));) {
        const start = offsets[match.index];
        if (match[0].length && start + match[0].length > boundary) {
          matches.push(rule);
          lines.set(rule, lineAround(after, start));
          break;
        }
        const next = match.index + 1;
        if (next >= offsets.length) break;
        regex.lastIndex = next;
      }
    }
  }
  return { tail: previous, matches, lines };
}

function validatePreviewChunks(sampleChunks, splitChunks = false) {
  const limit = 256;
  let chunks = sampleChunks;
  if (typeof sampleChunks === 'string') {
    if (sampleChunks.length > PREVIEW_SAMPLE_LIMIT) throw Error(`Sample output can be at most ${PREVIEW_SAMPLE_LIMIT} characters.`);
    chunks = splitChunks ? sampleChunks.split(/\r?\n---\r?\n/, limit + 1) : [sampleChunks];
  }
  if (Array.isArray(chunks) && chunks.length > limit) throw Error(`Sample output can have at most ${limit} chunks.`);
  if (!Array.isArray(chunks) || chunks.some(chunk => typeof chunk !== 'string')) {
    throw TypeError('Sample output must be text or a list of text chunks.');
  }
  const totalLength = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  if (totalLength > PREVIEW_SAMPLE_LIMIT) {
    throw Error(`Sample output can be at most ${PREVIEW_SAMPLE_LIMIT} characters.`);
  }
  return chunks;
}

// Pure dry-run of one trigger over sample output chunks. It never writes to a terminal, touches session state or
// persists anything; it only replays the same matcher and once semantics used by live scanning.
function previewTrigger(rule, sampleChunks, options = {}) {
  const input = rule && typeof rule === 'object' ? rule : {};
  const chunks = validatePreviewChunks(sampleChunks, options.splitChunks);
  let compiled;
  try { compiled = compileTrigger(input.pattern); }
  catch (error) { return { ok: false, error: error.message }; }
  const action = ['notify', 'ask', 'send'].includes(input.action) ? input.action : 'notify';
  const previewRule = {
    id: typeof input.id === 'string' && input.id ? input.id : 'preview',
    pattern: input.pattern,
    action,
    response: typeof input.response === 'string' ? input.response : '',
    once: Boolean(input.once),
    lineByLine: Boolean(input.lineByLine),
    regex: compiled,
  };
  const payloadPreview = action === 'send' ? formatTriggerPayload(previewRule.response, previewRule.lineByLine) : null;
  const eligible = !payloadPreview || payloadPreview.writes.length > 0;
  const firedOnce = new Set();
  const events = [];
  let tail = '';
  let matchCount = 0;
  let fireCount = 0;
  let skippedOnceCount = 0;
  chunks.forEach((chunk, chunkIndex) => {
    const result = scanTriggers(tail, chunk, [previewRule]);
    tail = result.tail;
    const matched = result.matches.includes(previewRule);
    const line = matched ? result.lines.get(previewRule) || '' : '';
    const skippedOnce = matched && previewRule.once && firedOnce.has(previewRule.id);
    const fired = matched && eligible && !skippedOnce;
    if (matched) matchCount++;
    if (fired) fireCount++;
    if (skippedOnce) skippedOnceCount++;
    if (fired && previewRule.once) firedOnce.add(previewRule.id);
    events.push({ chunkIndex, matched, fired, skippedOnce, line, matches: matched ? [line] : [] });
  });
  return {
    ok: true,
    matchCount,
    fireCount,
    skippedOnceCount,
    events,
    ...(action === 'send' ? { payloadPreview } : {}),
  };
}

module.exports = {
  validatePreviewChunks, compileTrigger, scanTriggers, splitSendLines, formatTriggerPayload, previewTrigger,
  LINE_SEND_DELAY_MS, PREVIEW_SAMPLE_LIMIT,
};

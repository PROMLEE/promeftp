// Checks the translation table in localization.js: every row has ko, ja and zh values, and every key the code
// looks up with t('…') or localized('…') has a row. Missing entries are printed with their language.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const languages = [['ko', 'ko'], ['ja', 'ja'], ['zh-Hans', 'zh']];

// Rows are "key|ko|ja|zh" between the backticks of the messages template literal.
const sourceFiles = fs.readdirSync(path.join(root, 'src'), { recursive: true }).map(name => path.posix.join('src', name.split(path.sep).join('/')));
const source = fs.readFileSync(path.join(root, 'src/renderer/localization.js'), 'utf8');
const table = source.slice(source.indexOf('`') + 1, source.indexOf('`', source.indexOf('`') + 1));
const rows = table.split('\n').map(line => line.trim()).filter(Boolean).map(line => line.split('|'));
const rowByKey = new Map(rows.map(fields => [fields[0], fields]));

function codeKeys() {
  const files = sourceFiles.filter(name => /\.(c?js)$/.test(name) && name !== 'src/renderer/localization.js');
  const keys = new Set();
  for (const name of files) {
    const text = fs.readFileSync(path.join(root, name), 'utf8');
    for (const match of text.matchAll(/(?:\bt|\blocalized)\('((?:[^'\\\n]|\\.)+)'\)/g)) keys.add(match[1].replace(/\\'/g, "'"));
  }
  return [...keys].sort();
}

test('every translation row has a key and ko, ja, zh values', () => {
  const broken = rows.filter(fields => fields.length !== 4 || fields.some((field, index) => index > 0 && !field.trim()));
  assert.deepEqual(broken.map(fields => fields[0]), [], `rows without 4 filled fields: ${broken.map(f => f[0]).join(', ')}`);
});

test('every key used in code has ko, ja and zh translations', () => {
  const missing = [];
  for (const key of codeKeys()) {
    const fields = rowByKey.get(key);
    if (!fields) {
      for (const [language] of languages) missing.push(`${language}: ${key} (no row)`);
      continue;
    }
    for (const [language, column] of languages) {
      const index = { ko: 1, ja: 2, zh: 3 }[column];
      if (!fields[index]?.trim()) missing.push(`${language}: ${key}`);
    }
  }
  assert.deepEqual(missing, [], `missing translations:\n${missing.join('\n')}`);
});

// Messages picked from a table in the code, such as agentCodeMessages, are looked up by t(table[code]) rather than t('…'),
// so the scan above does not see them. Each value must still have a translation row.
test('T11: every message in the agent code-message table has ko, ja and zh translations', () => {
  const agent = fs.readFileSync(path.join(root, 'src/renderer/agent-preferences.js'), 'utf8');
  const block = agent.slice(agent.indexOf('const agentCodeMessages = {'), agent.indexOf('};', agent.indexOf('const agentCodeMessages = {')));
  const messages = [...block.matchAll(/^\s+[A-Z_]+: '((?:[^'\\\n]|\\.)+)',$/gm)].map(match => match[1]);
  assert.ok(messages.length >= 8, `only ${messages.length} agent messages found`);
  const missing = [];
  for (const key of messages) {
    const fields = rowByKey.get(key);
    if (!fields) { missing.push(`${key} (no row)`); continue; }
    for (const [language, column] of languages) {
      const index = { ko: 1, ja: 2, zh: 3 }[column];
      if (!fields[index]?.trim()) missing.push(`${language}: ${key}`);
    }
  }
  assert.deepEqual(missing, [], `missing translations:\n${missing.join('\n')}`);
});

// UI labels: the second argument of iconButton('…', label, …), the literal assigned to .title or set as aria-label in the
// renderer scripts, the title, aria-label and placeholder attributes in the HTML pages, and the data-tip texts and infoTip
// literals that show as info tips. Each one is shown to the user, so each needs a translation row, the same as a t('…') key.
// Example values that are not sentences (a path, a font, a command name) are listed in exampleValues.
const exampleValues = new Set(['/srv/releases', 'service-status', 'sftp.list', '~/.ssh/config', 'Menlo']);

// Returns the source text of an argument that starts at `rest`, up to the comma or closing bracket that ends it.
// Quoted strings are skipped, so commas inside them do not end the argument.
function argumentText(rest) {
  let depth = 0;
  for (let i = 0; i < rest.length; i++) {
    const char = rest[i];
    if (char === "'") {
      for (i++; i < rest.length && rest[i] !== "'"; i++) if (rest[i] === '\\') i++;
    } else if ('([{'.includes(char)) depth++;
    else if (')]}'.includes(char)) { if (depth === 0) return rest.slice(0, i); depth--; }
    else if (char === ',' && depth === 0) return rest.slice(0, i);
  }
  return rest.slice(0, 200);
}

function uiLabels() {
  const found = new Map();
  const add = (text, where) => { if (!found.has(text)) found.set(text, where); };
  const literal = /'((?:[^'\\\n]|\\.)+)'/g;
  for (const name of sourceFiles.filter(file => /\.js$/.test(file) && file !== 'src/renderer/localization.js')) {
    const text = fs.readFileSync(path.join(root, name), 'utf8');
    for (const match of text.matchAll(/iconButton\(\s*'[a-zA-Z]+',\s*/g)) {
      for (const label of argumentText(text.slice(match.index + match[0].length)).matchAll(literal)) add(label[1].replace(/\\'/g, "'"), name);
    }
    for (const match of text.matchAll(/\.title = '((?:[^'\\\n]|\\.)+)'/g)) add(match[1], name);
    for (const match of text.matchAll(/setAttribute\('aria-label', '((?:[^'\\\n]|\\.)+)'\)/g)) add(match[1], name);
    for (const match of text.matchAll(/infoTip\('((?:[^'\\\n]|\\.)+)'\)/g)) add(match[1], name);
  }
  for (const name of sourceFiles.filter(file => /\.html$/.test(file))) {
    const text = fs.readFileSync(path.join(root, name), 'utf8');
    for (const match of text.matchAll(/\s(?:title|aria-label|placeholder|data-tip)="([^"\n]+)"/g)) add(match[1], name);
  }
  return found;
}

test('every UI label, info tip and placeholder has ko, ja and zh translations', () => {
  const found = uiLabels();
  // The scan must find the labels it is meant to find; an empty scan would pass the check below without checking anything.
  assert.ok(found.size >= 100, `only ${found.size} UI labels found`);
  const exclusions = new Set(exampleValues);
  assert.deepEqual([...exclusions].filter(text => !found.has(text)), [], 'exclusion list has entries that no longer appear in the UI code');
  const missing = [];
  for (const [text, where] of found) {
    if (exclusions.has(text)) continue;
    const fields = rowByKey.get(text);
    if (!fields) { missing.push(`${text} (no row; ${where})`); continue; }
    for (const [language, column] of languages) {
      const index = { ko: 1, ja: 2, zh: 3 }[column];
      if (!fields[index]?.trim()) missing.push(`${language}: ${text} (${where})`);
    }
  }
  assert.deepEqual(missing, [], `missing translations:\n${missing.join('\n')}`);
});

// Dialog text in main.cjs must go through localized() too (review R13). A literal message: or buttons: value in a
// dialog.showMessageBox call is not translated, so it is reported with its line.
test('R13: no literal message or buttons text in dialog.showMessageBox calls in main.cjs', () => {
  const main = fs.readFileSync(path.join(root, 'src/main/main.cjs'), 'utf8');
  const literal = /^['"`]/;
  const found = [];
  for (const call of main.matchAll(/showMessageBox\(/g)) {
    const open = main.indexOf('{', call.index);
    let depth = 0;
    let end = open;
    for (; end < main.length; end++) {
      if (main[end] === '{') depth++;
      else if (main[end] === '}' && --depth === 0) break;
    }
    const options = main.slice(open, end + 1);
    const line = main.slice(0, call.index).split('\n').length;
    const message = /\bmessage:\s*([^,\n]+)/.exec(options);
    if (message && literal.test(message[1].trim())) found.push(`line ${line}: message ${message[1].trim()}`);
    const buttons = /\bbuttons:\s*\[([^\]]*)\]/.exec(options);
    if (buttons && buttons[1].split(',').some(item => literal.test(item.trim()))) found.push(`line ${line}: buttons ${buttons[1].trim()}`);
  }
  assert.deepEqual(found, [], `literal dialog text (use localized()):\n${found.join('\n')}`);
});

// R-15: the messages table is built with Object.fromEntries, so a key that appears twice silently keeps its last row.
// Each key must appear once, so the translation the reader sees is the one written in the table.
test('R15: every key appears once in the translation table', () => {
  const seen = new Map();
  for (const fields of rows) seen.set(fields[0], (seen.get(fields[0]) || 0) + 1);
  const duplicates = [...seen].filter(([, count]) => count > 1).map(([key, count]) => `${key} (${count} rows)`);
  assert.deepEqual(duplicates, [], `duplicate keys in localization.js:\n${duplicates.join('\n')}`);
});

// R-11: a sentence with a count is one translated template with a placeholder, not an English template literal, so the
// count and the wording can both change per language. The keys below must have ko, ja and zh rows.
test('R11: queued-transfer status sentences use translated templates', () => {
  const renderer = fs.readFileSync(path.join(root, 'src/renderer/renderer.js'), 'utf8');
  const composed = renderer.match(/`\$\{[^`]*transfer job/g) || [];
  assert.deepEqual(composed, [], 'status sentences with a count are built in an English template literal; use t() with {count}');
  const missing = [];
  for (const key of ['{count} transfer job queued.', '{count} transfer jobs queued.', '{queued} of {total} items were queued before the error.']) {
    const fields = rowByKey.get(key);
    if (!fields) { missing.push(`${key} (no row)`); continue; }
    for (const [language, column] of languages) {
      if (!fields[{ ko: 1, ja: 2, zh: 3 }[column]]?.trim()) missing.push(`${language}: ${key}`);
    }
  }
  assert.deepEqual(missing, [], `missing translations:\n${missing.join('\n')}`);
});

// R-12: every item of the terminal right-click menu goes through t(), so no label stays English in Korean, Japanese or Chinese.
// The menu is the chooseMenu([...]) call in the terminal's contextmenu listener. Labels are written as ['Label', handler, ...].
test('R12: terminal context menu labels go through t()', () => {
  const renderer = fs.readFileSync(path.join(root, 'src/renderer/renderer.js'), 'utf8');
  const start = renderer.indexOf("area.addEventListener('contextmenu'");
  const end = renderer.indexOf(']).catch', start);
  assert.ok(start > 0 && end > start, 'terminal context menu not found');
  const literalLabels = [...renderer.slice(start, end).matchAll(/\[\s*'([^'\\\n]+)'\s*,/g)].map(match => match[1]);
  assert.deepEqual(literalLabels, [], `terminal menu labels not wrapped in t(): ${literalLabels.join(', ')}`);
  const missing = [];
  for (const key of ['Select All', 'Find…']) {
    const fields = rowByKey.get(key);
    if (!fields) { missing.push(`${key} (no row)`); continue; }
    for (const [language, column] of languages) {
      if (!fields[{ ko: 1, ja: 2, zh: 3 }[column]]?.trim()) missing.push(`${language}: ${key}`);
    }
  }
  assert.deepEqual(missing, [], `missing translations:\n${missing.join('\n')}`);
});

// R-14: an aria-label set in code as a literal is read in English even when its text has a translation row, because the
// load-time walker only reaches attributes that exist at load. A literal whose text has a row must go through t().
test('R14: literal aria-labels that have a translation row use t()', () => {
  const found = [];
  for (const name of sourceFiles.filter(file => /\.js$/.test(file) && file !== 'src/renderer/localization.js')) {
    const text = fs.readFileSync(path.join(root, name), 'utf8');
    for (const match of text.matchAll(/setAttribute\('aria-label', '((?:[^'\\\n]|\\.)+)'\)/g)) {
      const label = match[1].replace(/\\'/g, "'");
      if (rowByKey.has(label)) found.push(`${name}: ${label}`);
    }
  }
  assert.deepEqual(found, [], `aria-label literals with a translation row (wrap in t()):\n${found.join('\n')}`);
});

// R-13: visible text in the trigger editor and the preferences page is translated by the load-time walker, so each
// sentence needs a row. Brand names and sample text are listed in htmlSamples; they are not translated.
const htmlSamples = new Set(['PromeFTP', 'OTP', 'SSH', 'GitHub', 'English', 'Aa 0O 1l │ ~ % ls -la', '^Password:$', '\\n', '(?i)', '© 2026 Promlee ·']);
test('R13: visible text in index.html and preferences.html has translation rows', () => {
  const missing = [];
  let checked = 0;
  for (const name of ['src/renderer/index.html', 'src/renderer/preferences.html']) {
    const html = fs.readFileSync(path.join(root, name), 'utf8').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '');
    // Tags are removed with a quote-aware pattern, so a ">" inside an attribute value is not read as text.
    const texts = html.replace(/<(?:[^>"']|"[^"]*"|'[^']*')*>/g, '\n').split('\n');
    for (const raw of texts) {
      const text = raw.replace(/\s+/g, ' ').trim().replace(/&amp;/g, '&');
      if (!text || !/[A-Za-z]/.test(text) || htmlSamples.has(text)) continue;
      checked++;
      if (!rowByKey.has(text)) missing.push(`${name}: ${text}`);
    }
  }
  assert.ok(checked > 100, `only ${checked} text nodes found`);
  assert.deepEqual(missing, [], `visible text with no translation row:\n${missing.join('\n')}`);
});
test('R13: the trigger editor title set at runtime goes through t()', () => {
  const renderer = fs.readFileSync(path.join(root, 'src/renderer/renderer.js'), 'utf8');
  assert.ok(!/'Edit Trigger' : 'Add Trigger'/.test(renderer), "renderer sets the trigger editor title as English literals; use t('Edit Trigger') : t('Add Trigger')");
});

// A10: the bookmark count is one placeholder in one translated sentence, not a number glued between translated fragments.
test('A10: the agent maximum text is one template with %s for the count, in ko, ja and zh-Hans', () => {
  const key = 'This client gets browsing, downloads, commands that run without asking, automatic trust of new host keys, saved authentication and every rule and trigger, for %s bookmark(s).';
  const fields = rowByKey.get(key);
  assert.ok(fields, 'the template has a row');
  for (const index of [1, 2, 3]) assert.equal(fields[index].split('%s').length - 1, 1, `one %s in ${fields[index]}`);
  const prefs = fs.readFileSync(path.join(root, 'src/renderer/agent-preferences.js'), 'utf8');
  assert.ok(prefs.includes(`t('${key}').replace('%s', String(bookmarkCount || 1))`), 'the dialog fills the count into the template');
  assert.equal(prefs.includes("t('bookmark(s).')"), false);
});

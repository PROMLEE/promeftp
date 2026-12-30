// R03: a folder transfer skips a symbolic link or special entry inside the folder, counts it and says so in the job note,
// while a link selected directly keeps the old error. Reads main.cjs source text (the same approach as auth-command-wiring.test.cjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const main = fs.readFileSync(path.join(root, 'src/main/main.cjs'), 'utf8');
const localization = fs.readFileSync(path.join(root, 'src/renderer/localization.js'), 'utf8');
const uploadStart = main.indexOf('async function upload(channel, local, remote');
const uploadEnd = main.indexOf('\nasync function conflictChoice', uploadStart);
const upload = main.slice(uploadStart, uploadEnd);
const downloadStart = main.indexOf('async function download(channel, remote, local');
const downloadEnd = main.indexOf('\nasync function ', downloadStart + 10);
const download = main.slice(downloadStart, downloadEnd);

test('an upload folder skips links and special entries and counts them', () => {
  assert.match(upload, /const childAttributes = await fs\.lstat\(childLocal\);/);
  assert.match(upload, /if \(!childAttributes\.isFile\(\) && !childAttributes\.isDirectory\(\)\) \{ skippedCount \+= 1; continue; \}/);
  assert.match(upload, /return \{ status: 'completed', skippedCount, note: skippedNote\(skippedCount\) \};/);
});

test('a download folder skips links and special entries from the listing and counts them', () => {
  assert.match(download, /if \(kind\?\.mode !== undefined && !kind\.isFile\?\.\(\) && !kind\.isDirectory\?\.\(\)\) \{ skippedCount \+= 1; continue; \}/);
  assert.match(download, /return \{ status: 'completed', skippedCount, note: skippedNote\(skippedCount\) \};/);
});

test('a top-level link keeps the existing error', () => {
  assert.match(upload, /if \(!attributes\.isFile\(\)\) throw Error\('Only regular files and folders can be uploaded\. ' \+ local\);/);
  assert.match(download, /if \(!attributes\.isFile\(\)\) throw Error\('Only regular files and folders can be downloaded\. ' \+ remote\);/);
});

test('the skip note has translations', () => {
  const row = localization.split('\n').find(line => line.startsWith('{count} symbolic links or special files skipped|'));
  assert.ok(row, 'missing translation row');
  assert.equal(row.split('|').length, 4);
});

// R02: the Edit upload must not overwrite a remote file that changed after it was opened. Reads main.cjs source text,
// because the handler needs Electron and a live SFTP channel (the same approach as auth-command-wiring.test.cjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const main = fs.readFileSync(path.join(root, 'src/main/main.cjs'), 'utf8');
const start = main.indexOf("const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'promeftp-edit-'));");
const end = main.indexOf("} else if (action === 'info') {", start);
const editBlock = main.slice(start, end);

test('the edit action records the remote size and time right after the download', () => {
  const download = editBlock.indexOf("await download(channel, target, local, true);");
  const record = editBlock.indexOf("const opened = await sftpCall(channel, 'lstat', target);");
  const open = editBlock.indexOf("await openAsText(local)");
  assert.ok(download !== -1 && record > download && record < open, 'the stat comes after the download and before the editor opens');
  assert.match(editBlock, /const openedRemote = \{ size: opened\.size, modifiedAt: opened\.mtime \* 1000 \};/);
});

test('the upload passes the recorded remote state as expectedDestination', () => {
  assert.match(editBlock, /upload\(channel, local, target, 0, undefined, undefined, expectedDestination, uploadPolicy\)/);
  assert.match(editBlock, /let expectedDestination = openedRemote, uploadPolicy;/);
});

test('a changed remote file asks with its own message and offers overwrite or keep the local copy', () => {
  assert.match(editBlock, /message: localized\('The remote file changed after you opened it\.'\)/);
  assert.match(editBlock, /buttons: \[localized\('Keep Local Copy'\), localized\('Overwrite Remote File'\)\]/);
  // Keeping the local copy reveals it and does not upload.
  const keep = editBlock.indexOf("if (overwrite.response !== 1) {");
  assert.ok(keep !== -1 && editBlock.slice(keep, keep + 200).includes('shell.showItemInFolder(local);'), 'keep reveals the local copy');
  assert.match(editBlock, /uploadStatus: 'remote-changed'/);
});

test('the new labels have translations', () => {
  const localization = fs.readFileSync(path.join(root, 'src/renderer/localization.js'), 'utf8');
  for (const key of ['The remote file changed after you opened it.', 'Keep Local Copy', 'Overwrite Remote File']) {
    assert.ok(localization.split('\n').some(line => line.startsWith(key + '|')), `missing row for ${key}`);
  }
});

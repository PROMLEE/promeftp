// R11: a folder transfer reports one job-level progress: bytes of finished files plus the current file, against the
// folder total counted up front. The helpers are taken from main.cjs source text and run for real on a temporary folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const main = fsSync.readFileSync(path.join(__dirname, '..', 'src/main/main.cjs'), 'utf8');
const helpers = main.slice(main.indexOf('async function localTreeBytes('), main.indexOf('async function upload(channel'));
const { localTreeBytes, folderProgress } = new Function('fs', 'path', `${helpers}\nreturn { localTreeBytes, folderProgress };`)(fs, path);

test('the folder total is the size of its regular files, found before the transfer starts', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'promeftp-folder-progress-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.mkdir(path.join(dir, 'sub'));
  await fs.writeFile(path.join(dir, 'a.txt'), '12345');
  await fs.writeFile(path.join(dir, 'sub', 'b.txt'), '123');
  await fs.symlink('a.txt', path.join(dir, 'link'));
  assert.equal(await localTreeBytes(dir), 8);
});

test('job bytes keep rising across files and never reset to zero at a file start', () => {
  const tracker = { total: 300, done: 0 };
  const seen = [];
  const report = event => seen.push(folderProgress(tracker, event).bytes);
  // file one: 100 bytes in two chunks, then it is finished
  report({ bytes: 40, total: 100, path: 'one' }); report({ bytes: 100, total: 100, path: 'one' });
  tracker.done += 100;
  // file two: starts from zero inside its own progress, but the job keeps counting
  report({ bytes: 50, total: 200, path: 'two' }); report({ bytes: 200, total: 200, path: 'two' });
  tracker.done += 200;
  assert.deepEqual(seen, [40, 100, 150, 300]);
  assert.ok(seen.every((value, index) => index === 0 || value >= seen[index - 1]), 'monotonic');
  assert.equal(folderProgress(tracker, { bytes: 0, total: 0, path: 'x' }).total, 300, 'the total is the folder total');
});

test('the folder helpers are used by upload and download, and file progress goes through them', () => {
  const uploadStart = main.indexOf('async function upload(channel, local, remote');
  const uploadBody = main.slice(uploadStart, main.indexOf('\nasync function conflictChoice', uploadStart));
  const downloadStart = main.indexOf('async function download(channel, remote, local');
  const downloadBody = main.slice(downloadStart, main.indexOf('\nasync function ', downloadStart + 10));
  assert.match(uploadBody, /const folder = tracker \?\? \(depth === 0 \? \{ total: await localTreeBytes\(local\), done: 0 \} : undefined\);/);
  assert.match(uploadBody, /progress: tracker \? event => progress\(folderProgress\(tracker, event\)\) : progress/);
  assert.match(downloadBody, /const folder = tracker \?\? \(depth === 0 \? \{ total: await remoteTreeBytes\(channel, remote\), done: 0 \} : undefined\);/);
  assert.match(downloadBody, /progress: tracker \? event => progress\(folderProgress\(tracker, event\)\) : progress/);
});

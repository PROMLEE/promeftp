// Pause and Stop for a transfer that is already running. The transfer service runs a real copy here (uploadParallel
// from sftp-parallel.cjs, the same helper main.cjs uses for uploads) against an in-memory SFTP channel.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createTransferService } = require('../src/sftp/transfer-service.cjs');
const { uploadParallel } = require('../src/sftp/sftp-parallel.cjs');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Every request answers on a later tick. After stallWritesAfter writes, further writes never answer, like a stuck server.
function fakeChannel(files, { delay = 2, stallWritesAfter = Infinity } = {}) {
  const handles = new Map();
  let nextHandle = 1;
  const channel = {
    writes: 0,
    open(name, flags, cb) {
      setTimeout(() => {
        if (flags === 'wx') files.set(name, Buffer.alloc(0));
        const id = Buffer.from(String(nextHandle++));
        handles.set(id.toString(), name);
        cb(undefined, id);
      }, delay);
    },
    write(handle, buf, off, len, position, cb) {
      channel.writes += 1;
      if (channel.writes > stallWritesAfter) return;
      const name = handles.get(handle.toString());
      setTimeout(() => {
        const data = files.get(name);
        const grown = Buffer.alloc(Math.max(data.length, position + len));
        data.copy(grown, 0);
        buf.copy(grown, position, off, off + len);
        files.set(name, grown);
        cb();
      }, delay);
    },
    close(handle, cb) {
      setTimeout(() => { handles.delete(handle.toString()); cb(); }, delay);
    },
  };
  return channel;
}

async function waitFor(check, description, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) assert.fail(`timed out waiting for: ${description}`);
    await sleep(5);
  }
}

// A single-file upload that copies in small chunks, so a pause or stop lands in the middle of the file.
async function setup(t, { size, chunkSize, window, stallWritesAfter }) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'promeftp-running-'));
  const local = path.join(dir, 'big.bin');
  const content = crypto.randomBytes(size);
  await fs.writeFile(local, content);
  const files = new Map();
  const channel = fakeChannel(files, { stallWritesAfter });
  const execute = async (job, signal, progress) => {
    const handle = await new Promise((resolve, reject) => channel.open(job.remotePath, 'wx', (error, value) => error ? reject(error) : resolve(value)));
    await uploadParallel(channel, handle, local, { size, signal, progress, chunkSize, window });
    return { status: 'completed' };
  };
  const service = createTransferService({ file: path.join(dir, 'queue.json'), historyFile: path.join(dir, 'history.jsonl'), execute, emit: () => {} });
  await service.start();
  // stop() waits for running transfers; a copy that never stops must not hang the test run.
  t.after(async () => {
    await Promise.race([service.stop(), sleep(2000)]);
    await fs.rm(dir, { recursive: true, force: true });
  });
  const id = await service.enqueue({ operation: 'upload', label: 'big.bin', sessionId: 's1', localPath: local, remotePath: '/remote/big.bin' });
  const current = () => service.list().find(job => job.id === id);
  return { service, id, content, files, channel, current, size };
}

test('Pause stops a running single-file upload within about a second, and Resume finishes the same file', async t => {
  const size = 1024 * 800;
  const env = await setup(t, { size, chunkSize: 1024, window: 4 });
  await waitFor(() => (env.current()?.progress?.bytes || 0) >= size / 4, 'the copy is under way');
  await env.service.control(env.id, 'pause');
  await sleep(300);
  const paused = env.current();
  assert.equal(paused?.state, 'paused');
  const atPause = paused.progress.bytes;
  assert.ok(atPause < size, 'the copy has not finished when paused');
  await sleep(600);
  const later = env.current();
  assert.ok(later, 'the paused copy is still in the queue');
  assert.equal(later.progress.bytes, atPause, 'no more bytes are copied while paused');

  await env.service.control(env.id, 'resume');
  await waitFor(() => env.service.list().length === 0, 'the resumed copy finishes', 5000);
  assert.equal(env.files.get('/remote/big.bin')?.equals(env.content), true, 'the uploaded file matches the local file');
});

test('Stop aborts a running upload whose SFTP write never answers, within about a second', async t => {
  const size = 1024 * 300;
  const env = await setup(t, { size, chunkSize: 1024, window: 2, stallWritesAfter: 6 });
  await waitFor(() => env.channel.writes >= 7, 'the server stops answering writes');
  await env.service.control(env.id, 'cancel');
  await waitFor(() => env.service.list().length === 0, 'the cancelled copy leaves the queue', 1000);
  const history = await env.service.history();
  assert.equal(history[0]?.state, 'cancelled');
  assert.equal(env.files.get('/remote/big.bin')?.equals(env.content), false, 'no complete file is left under the target name');
});

test('Stop on a paused running upload cancels it within about a second', async t => {
  const size = 1024 * 800;
  const env = await setup(t, { size, chunkSize: 1024, window: 4 });
  await waitFor(() => (env.current()?.progress?.bytes || 0) >= size / 4, 'the copy is under way');
  await env.service.control(env.id, 'pause');
  await sleep(200);
  await env.service.control(env.id, 'cancel');
  await waitFor(() => env.service.list().length === 0, 'the paused copy is cancelled', 1000);
  assert.equal((await env.service.history())[0]?.state, 'cancelled');
});

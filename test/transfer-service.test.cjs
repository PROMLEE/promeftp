// Characterization tests for transfer-service.cjs. The transfer itself is replaced by a fake execute(),
// and the queue and history files live in a temporary directory that each test removes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createTransferService, canResend } = require('../src/sftp/transfer-service.cjs');

async function setup(execute, { seed, withHistory = true } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'promeftp-transfer-'));
  const file = path.join(dir, 'transfers.json');
  const historyFile = withHistory ? path.join(dir, 'history.jsonl') : undefined;
  if (seed) await fs.writeFile(file, JSON.stringify(seed));
  const emitted = [];
  const service = createTransferService({ file, historyFile, execute, emit: (jobs, job) => emitted.push({ jobs, job }) });
  await service.start();
  // stop() waits for running transfers and pending file writes, so the directory is not removed under them.
  const cleanup = async () => {
    await service.stop();
    await fs.rm(dir, { recursive: true, force: true });
  };
  return { dir, file, historyFile, service, emitted, cleanup };
}

async function waitFor(check, description) {
  const deadline = Date.now() + 3000;
  while (!check()) {
    if (Date.now() > deadline) assert.fail(`timed out waiting for: ${description}`);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

// A promise the test resolves when it wants a blocked execute() to continue.
function gate() {
  let open;
  const promise = new Promise(resolve => { open = resolve; });
  return { promise, open };
}

test('an enqueued transfer runs, leaves the queue, and is logged to history', async t => {
  const env = await setup(async (job, signal, progress) => { progress({ bytes: 4, total: 4 }); });
  t.after(env.cleanup);
  const id = await env.service.enqueue({ operation: 'upload', label: 'a.txt', sessionId: 's1', localPath: '/x', remotePath: '/y' });
  await waitFor(() => env.service.list().length === 0, 'queue empties');
  const history = await env.service.history();
  assert.equal(history.length, 1);
  assert.equal(history[0].id, id);
  assert.equal(history[0].state, 'completed');
  assert.equal(history[0].label, 'a.txt');
  assert.equal(history[0].bytes, 4);
  assert.equal(history[0].total, 4);
});

test('a result with status skipped is recorded as skipped', async t => {
  const env = await setup(async () => ({ status: 'skipped', skippedCount: 3 }));
  t.after(env.cleanup);
  await env.service.enqueue({ operation: 'download', sessionId: 's1' });
  await waitFor(() => env.service.list().length === 0, 'queue empties');
  assert.deepEqual((await env.service.history()).map(entry => entry.state), ['skipped']);
});

test('a failed transfer stays queued with its error until it is retried', async t => {
  let calls = 0;
  const env = await setup(async () => { calls += 1; if (calls === 1) throw new Error('boom'); });
  t.after(env.cleanup);
  const id = await env.service.enqueue({ operation: 'download', sessionId: 's1' });
  await waitFor(() => env.service.list()[0]?.state === 'failed', 'job fails');
  assert.equal(env.service.list()[0].error, 'boom');
  await env.service.control(id, 'retry');
  await waitFor(() => env.service.list().length === 0, 'retry finishes');
  assert.equal(calls, 2);
  assert.deepEqual((await env.service.history()).map(entry => entry.state), ['completed', 'failed']);
});

test('error text is cut to 500 characters', async t => {
  const env = await setup(async () => { throw new Error('x'.repeat(900)); });
  t.after(env.cleanup);
  await env.service.enqueue({ operation: 'upload', sessionId: 's1' });
  await waitFor(() => env.service.list()[0]?.state === 'failed', 'job fails');
  assert.equal(env.service.list()[0].error.length, 500);
});

test('a queued transfer can be cancelled before it starts', async t => {
  const blocker = gate();
  const ran = [];
  const env = await setup(async job => { ran.push(job.label); if (job.label === 'first') await blocker.promise; });
  t.after(env.cleanup);
  await env.service.enqueue({ operation: 'upload', label: 'first', sessionId: 's1' });
  const second = await env.service.enqueue({ operation: 'upload', label: 'second', sessionId: 's1' });
  await waitFor(() => ran.includes('first'), 'first starts');
  await env.service.control(second, 'cancel');
  assert.equal(env.service.list().some(job => job.id === second), false, 'cancelled job leaves the queue');
  blocker.open();
  await waitFor(() => env.service.list().length === 0, 'queue empties');
  assert.deepEqual(ran, ['first'], 'the cancelled job never runs');
  assert.deepEqual((await env.service.history()).map(entry => [entry.label, entry.state]), [['first', 'completed'], ['second', 'cancelled']]);
});

test('a running transfer is aborted by cancel and recorded as cancelled', async t => {
  let started = false;
  const env = await setup((job, signal) => new Promise((resolve, reject) => {
    started = true;
    signal.addEventListener('abort', () => reject(new Error('aborted by test')));
  }));
  t.after(env.cleanup);
  const id = await env.service.enqueue({ operation: 'upload', sessionId: 's1' });
  await waitFor(() => started, 'transfer starts');
  await env.service.control(id, 'cancel');
  await waitFor(() => env.service.list().length === 0, 'cancelled job leaves the queue');
  assert.deepEqual((await env.service.history()).map(entry => entry.state), ['cancelled']);
});

test('a paused queued transfer waits until it is resumed', async t => {
  const blocker = gate();
  const ran = [];
  const env = await setup(async job => { ran.push(job.label); if (job.label === 'first') await blocker.promise; });
  t.after(env.cleanup);
  await env.service.enqueue({ operation: 'upload', label: 'first', sessionId: 's1' });
  const second = await env.service.enqueue({ operation: 'upload', label: 'second', sessionId: 's1' });
  await waitFor(() => ran.includes('first'), 'first starts');
  await env.service.control(second, 'pause');
  assert.equal(env.service.list().find(job => job.id === second).state, 'paused');
  blocker.open();
  await waitFor(() => env.service.list().length === 1 && env.service.list()[0].id === second, 'first finishes');
  assert.deepEqual(ran, ['first']);
  await env.service.control(second, 'resume');
  await waitFor(() => env.service.list().length === 0, 'resumed job finishes');
  assert.deepEqual(ran, ['first', 'second']);
});

test('the queue file is version 2 and never stores runtime-only fields', async t => {
  const blocker = gate();
  const env = await setup(async (job, signal, progress) => { progress({ bytes: 1, total: 2 }); await blocker.promise; });
  t.after(env.cleanup);
  await env.service.enqueue({ operation: 'upload', label: 'x', sessionId: 's1' });
  // emit() runs after the file is written, so wait for the running state to be emitted, not just set in memory.
  await waitFor(() => env.emitted.some(({ job }) => job?.state === 'running'), 'running state is saved');
  const saved = JSON.parse(await fs.readFile(env.file, 'utf8'));
  assert.equal(saved.version, 2);
  assert.equal(saved.jobs.length, 1);
  assert.equal(saved.jobs[0].state, 'running');
  for (const key of ['cancel', 'active', 'progressSample', 'shutdown']) {
    assert.equal(Object.hasOwn(saved.jobs[0], key), false, `${key} is not persisted`);
  }
  blocker.open();
  await waitFor(() => env.service.list().length === 0, 'queue empties');
});

test('restoring the queue marks unfinished jobs interrupted and moves finished ones to history', async t => {
  const seed = { version: 2, jobs: [
    { id: 'a', operation: 'upload', state: 'running', sessionId: 's1', createdAt: 1, active: true },
    { id: 'b', operation: 'download', state: 'queued', sessionId: 's2', createdAt: 2 },
    { id: 'c', operation: 'upload', state: 'completed', createdAt: 3, finishedAt: Date.now(), label: 'old.txt' },
  ] };
  const env = await setup(async () => {}, { seed });
  t.after(env.cleanup);
  const restored = env.service.list();
  assert.deepEqual(restored.map(job => [job.id, job.state]), [['a', 'interrupted'], ['b', 'interrupted']]);
  assert.deepEqual((await env.service.history()).map(entry => [entry.id, entry.state]), [['c', 'completed']]);
  const saved = JSON.parse(await fs.readFile(env.file, 'utf8'));
  assert.deepEqual(saved.jobs.map(job => job.id), ['a', 'b']);
});

test('invalid requests are rejected with the existing messages', async t => {
  const blocker = gate();
  const env = await setup(async () => { await blocker.promise; });
  t.after(async () => { blocker.open(); await env.cleanup(); });
  await assert.rejects(env.service.enqueue({ operation: 'delete', sessionId: 's1' }), { message: 'Invalid transfer request.' });
  await assert.rejects(env.service.enqueue(null), { message: 'Invalid transfer request.' });
  await assert.rejects(env.service.control('missing', 'cancel'), { message: 'Transfer no longer exists.' });
  const id = await env.service.enqueue({ operation: 'upload', sessionId: 's1' });
  await waitFor(() => env.service.list()[0]?.state === 'running', 'job runs');
  await assert.rejects(env.service.control(id, 'bogus'), { message: 'Unsupported transfer action.' });
});

test('history filters by text and honours the limit, newest first', async t => {
  const env = await setup(async () => {});
  t.after(env.cleanup);
  await env.service.enqueue({ operation: 'upload', label: 'alpha.txt', sessionId: 's1' });
  await waitFor(() => env.service.list().length === 0, 'alpha finishes');
  await env.service.enqueue({ operation: 'upload', label: 'beta.txt', sessionId: 's1' });
  await waitFor(() => env.service.list().length === 0, 'beta finishes');
  assert.deepEqual((await env.service.history('alp')).map(entry => entry.label), ['alpha.txt']);
  assert.deepEqual((await env.service.history('', 1)).map(entry => entry.label), ['beta.txt']);
  assert.deepEqual((await env.service.history()).map(entry => entry.label), ['beta.txt', 'alpha.txt']);
});

test('without a history file the history is empty and nothing is written', async t => {
  const env = await setup(async () => {}, { withHistory: false });
  t.after(env.cleanup);
  await env.service.enqueue({ operation: 'upload', label: 'gone.txt', sessionId: 's1' });
  await waitFor(() => env.service.list().length === 0, 'queue empties');
  assert.deepEqual(await env.service.history(), []);
});

test('T11: a remote-duplicate transfer (backup fallback) is accepted, runs, and is logged', async t => {
  const seen = [];
  const env = await setup(async job => { seen.push(job.operation); return { status: 'completed' }; });
  t.after(env.cleanup);
  const id = await env.service.enqueue({ operation: 'remote-duplicate', sessionId: 's1', sourcePath: '/srv/app.conf',
    targetPath: '/srv/app.conf.20261118-153000', label: 'app.conf' });
  await waitFor(() => env.service.list().length === 0, 'queue empties');
  assert.deepEqual(seen, ['remote-duplicate']);
  const history = await env.service.history();
  assert.equal(history[0].id, id);
  assert.equal(history[0].state, 'completed');
});

test('T10 a job keeps its decision group after enqueue, so answers can be shared within one request', async t => {
  // The transfer takes a moment, so the job is still listed right after enqueue. stop() waits for it at cleanup.
  const env = await setup(() => new Promise(resolve => setTimeout(() => resolve({ status: 'completed' }), 200)));
  t.after(env.cleanup);
  await env.service.enqueue({ operation: 'upload', label: 'one.txt', sessionId: 's1', localPath: '/x', remotePath: '/y', decisionGroup: '0f8b8f0e-1c2d-4e5f-8a9b-0c1d2e3f4a5b' });
  const [job] = env.service.list();
  assert.equal(job.decisionGroup, '0f8b8f0e-1c2d-4e5f-8a9b-0c1d2e3f4a5b');
});

test('history rows keep the connection scope and identity, so an upload or download can be sent again', async t => {
  const env = await setup(async () => {});
  t.after(env.cleanup);
  const id = await env.service.enqueue({ operation: 'upload', label: 'a.txt', sessionId: 's1', connectionScope: 'user@host:22',
    connectionIdentity: 'ssh-config:host', localPath: '/local/a.txt', remotePath: '/remote/a.txt', targetName: 'host' });
  await waitFor(() => env.service.list().length === 0, 'queue empties');
  const [entry] = await env.service.history();
  assert.equal(entry.id, id);
  assert.equal(entry.connectionScope, 'user@host:22');
  assert.equal(entry.connectionIdentity, 'ssh-config:host');
  assert.equal(entry.resendable, true);
  assert.equal(entry.localPath, '/local/a.txt');
  assert.equal(entry.remotePath, '/remote/a.txt');
  assert.equal((await env.service.historyEntry(id)).remotePath, '/remote/a.txt');
});

test('historyEntry returns the newest row when a retried job is logged again under the same id', async t => {
  let calls = 0;
  const env = await setup(async () => { calls += 1; if (calls === 1) throw new Error('offline'); });
  t.after(env.cleanup);
  const id = await env.service.enqueue({ operation: 'download', sessionId: 's1', connectionScope: 'user@host:22', localPath: '/l', remotePath: '/r' });
  await waitFor(() => env.service.list()[0]?.state === 'failed', 'job fails');
  await env.service.control(id, 'retry');
  await waitFor(() => env.service.list().length === 0, 'retry finishes');
  assert.equal((await env.service.historyEntry(id)).state, 'completed');
  assert.equal(await env.service.historyEntry('no-such-id'), undefined);
});

test('only uploads and downloads with a known connection can be sent again', () => {
  assert.equal(canResend({ operation: 'upload', connectionScope: 'user@host:22' }), true);
  assert.equal(canResend({ operation: 'download', connectionIdentity: 'ssh-config:host' }), true);
  assert.equal(canResend({ operation: 'remote-copy', connectionScope: 'user@host:22' }), false);
  assert.equal(canResend({ operation: 'remote-duplicate', connectionScope: 'user@host:22' }), false);
  assert.equal(canResend({ operation: 'mkdir-remote', connectionScope: 'user@host:22' }), false);
  // Rows logged before connection details were stored cannot find a connection.
  assert.equal(canResend({ operation: 'upload', label: 'old.txt' }), false);
  assert.equal(canResend(undefined), false);
});

test('the reasons shown when a history row cannot be sent again have translations', async () => {
  const fs = require('node:fs');
  const renderer = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/renderer.js'), 'utf8');
  const block = renderer.slice(renderer.indexOf('const transferResendMessages = {'), renderer.indexOf('};', renderer.indexOf('const transferResendMessages = {')));
  const keys = [...block.matchAll(/'([^']+)'/g)].map(match => match[1]).filter(key => key.includes(' ') || key.endsWith('.'));
  assert.ok(keys.length >= 5, `only ${keys.length} reason messages found`);
  const table = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/localization.js'), 'utf8');
  const rows = new Set(table.split('\n').map(line => line.split('|')[0].trim()));
  const missing = keys.filter(key => !rows.has(key));
  assert.deepEqual(missing, [], 'reason messages without a translation row');
});

test('historyEntry finds each row by its own id, even after other transfers were logged later', async t => {
  const env = await setup(async () => {});
  t.after(env.cleanup);
  const first = await env.service.enqueue({ operation: 'upload', label: 'first.txt', sessionId: 's1', connectionScope: 'user@host:22',
    localPath: '/local/first.txt', remotePath: '/remote/first.txt', targetName: 'host' });
  await waitFor(() => env.service.list().length === 0, 'first transfer finishes');
  const second = await env.service.enqueue({ operation: 'upload', label: 'second.txt', sessionId: 's1', connectionScope: 'user@host:22',
    localPath: '/local/second.txt', remotePath: '/remote/second.txt', targetName: 'host' });
  await waitFor(() => env.service.list().length === 0, 'second transfer finishes');
  // A row that an open history list still shows must keep pointing at its own file.
  assert.equal((await env.service.historyEntry(first)).remotePath, '/remote/first.txt');
  assert.equal((await env.service.historyEntry(second)).remotePath, '/remote/second.txt');
  assert.deepEqual((await env.service.history()).map(entry => entry.label), ['second.txt', 'first.txt']);
});

test('the history list reloads when a transfer is logged and ignores a slower earlier reload', () => {
  const fs = require('node:fs');
  const main = fs.readFileSync(path.join(__dirname, '..', 'src/main/main.cjs'), 'utf8');
  const renderer = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/renderer.js'), 'utf8');
  assert.match(main, /loggedTransferStates\.has\(job\.state\)\) broadcast\('session', \{ id: '\*', event: 'transfer-history-changed' \}\)/);
  assert.match(renderer, /event === 'transfer-history-changed'\) \{ if \(transferView === 'history'\) refreshTransferHistory\(\)/);
  assert.match(renderer, /if \(request !== transferHistoryRequest\) return;/);
});

// R01: one failed queue-file write must not block later writes, and a publish that rejects must not hold a worker slot.
test('a failed queue write is logged and later jobs still start', async t => {
  const env = await setup(async () => {});
  t.after(env.cleanup);
  const realWriteFile = fs.writeFile;
  const errors = [];
  const realError = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  let failNext = true;
  fs.writeFile = async (file, ...rest) => {
    if (failNext && String(file).endsWith('.tmp')) { failNext = false; throw Object.assign(Error('no space left'), { code: 'ENOSPC' }); }
    return realWriteFile(file, ...rest);
  };
  try {
    await env.service.enqueue({ operation: 'upload', label: 'first.txt', sessionId: 's1', localPath: '/x', remotePath: '/y' });
    await env.service.enqueue({ operation: 'upload', label: 'second.txt', sessionId: 's1', localPath: '/x', remotePath: '/y' });
  } finally {
    fs.writeFile = realWriteFile;
    console.error = realError;
  }
  await waitFor(() => env.service.list().length === 0, 'both queued jobs run after the failed write');
  assert.deepEqual((await env.service.history()).map(entry => entry.label).sort(), ['first.txt', 'second.txt']);
  assert.ok(errors.some(line => line.includes('no space left')), 'the write error is logged');
});

test('a publish that rejects still frees the worker so the next job runs', async t => {
  let fail = true;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'promeftp-transfer-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const service = createTransferService({
    file: path.join(dir, 'transfers.json'), execute: async () => {},
    emit: (jobs, job) => { if (fail && job?.state === 'completed') { fail = false; throw Error('emit failed'); } },
  });
  await service.start();
  t.after(() => service.stop());
  await service.enqueue({ operation: 'upload', label: 'first.txt', sessionId: 's1', localPath: '/x', remotePath: '/y' });
  await service.enqueue({ operation: 'upload', label: 'second.txt', sessionId: 's1', localPath: '/x', remotePath: '/y' });
  await waitFor(() => service.list().length === 0, 'second job runs after the first publish rejected');
});

// R14: a worker stuck in a server call must not hold quit. stop() waits at most stopTimeoutMs, then marks the job interrupted.
test('stop gives up on a stuck worker and records its job as interrupted', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'promeftp-transfer-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const service = createTransferService({
    file: path.join(dir, 'transfers.json'), execute: () => new Promise(() => {}), emit: () => {}, stopTimeoutMs: 100,
  });
  await service.start();
  await service.enqueue({ operation: 'upload', label: 'stuck.txt', sessionId: 's1', localPath: '/x', remotePath: '/y' });
  await waitFor(() => service.list()[0]?.state === 'running', 'the stuck job starts');
  const started = Date.now();
  await service.stop();
  assert.ok(Date.now() - started < 1000, 'stop returns after the timeout, not after the stuck worker');
  const [job] = service.list();
  assert.equal(job.state, 'interrupted');
  assert.equal(job.error, 'PromeFTP quit before this transfer finished.');
  const saved = JSON.parse(await fs.readFile(path.join(dir, 'transfers.json'), 'utf8'));
  assert.equal(saved.jobs[0].state, 'interrupted');
});

// R12: a paused job gives up its parallel slot and its endpoint lock, and gets them back when it is resumed.
// Each fake transfer waits at pausePoint() until its gate is opened, as a real transfer does between chunks.
function pausableExecute(gates) {
  return async (job, signal) => {
    while (!gates[job.label]) {
      await signal.pausePoint();
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  };
}

test('a paused transfer frees its parallel slot so a new transfer can start', async t => {
  const gates = {};
  const env = await setup(pausableExecute(gates));
  t.after(env.cleanup);
  const add = (label, sessionId) => env.service.enqueue({ operation: 'upload', label, sessionId, localPath: '/x', remotePath: '/y' });
  const a = await add('A', 's1'); await add('B', 's2'); await add('C', 's3');
  const stateOf = id => env.service.list().find(job => job.id === id)?.state;
  await waitFor(() => env.service.list().filter(job => job.state === 'running').length === 3, 'three transfers run');
  await env.service.control(a, 'pause');
  const d = await add('D', 's4');
  await waitFor(() => stateOf(d) === 'running', 'D starts in the slot A gave up');
  assert.equal(stateOf(a), 'paused');
  gates.B = gates.C = gates.D = true;
  await waitFor(() => env.service.list().length === 1, 'B, C and D finish');
});

test('a resumed transfer waits as queued until a slot is free, then runs again', async t => {
  const gates = {};
  const env = await setup(pausableExecute(gates));
  t.after(env.cleanup);
  const add = (label, sessionId) => env.service.enqueue({ operation: 'upload', label, sessionId, localPath: '/x', remotePath: '/y' });
  const a = await add('A', 's1'); const b = await add('B', 's2'); await add('C', 's3'); await add('D', 's4');
  const stateOf = id => env.service.list().find(job => job.id === id)?.state;
  await waitFor(() => env.service.list().filter(job => job.state === 'running').length === 3, 'three transfers run');
  await env.service.control(a, 'pause');
  await waitFor(() => stateOf(a) === 'paused' && stateOf(env.service.list().find(job => job.label === 'D').id) === 'running', 'A paused, D runs');
  await env.service.control(a, 'resume');
  await waitFor(() => stateOf(a) === 'queued', 'A waits for a slot as queued');
  gates.B = true;
  await waitFor(() => stateOf(a) === 'running', 'A runs again once B frees a slot');
  assert.equal(stateOf(b), undefined, 'B has left the queue');
  for (const label of ['A', 'C', 'D']) gates[label] = true;
  await waitFor(() => env.service.list().length === 0, 'everything finishes');
});

test('a paused transfer frees its endpoint lock so a transfer to the same server can start', async t => {
  const gates = {};
  const env = await setup(pausableExecute(gates));
  t.after(env.cleanup);
  const add = (label, sessionId) => env.service.enqueue({ operation: 'upload', label, sessionId, localPath: '/x', remotePath: '/y' });
  const a = await add('A', 's1');
  const stateOf = id => env.service.list().find(job => job.id === id)?.state;
  await waitFor(() => stateOf(a) === 'running', 'A runs');
  await env.service.control(a, 'pause');
  const e = await add('E', 's1');
  await waitFor(() => env.service.list().find(job => job.id === e)?.state === 'running', 'E runs on the same server while A is paused');
  gates.E = true;
  await waitFor(() => env.service.list().length === 1, 'E finishes');
  await env.service.control(a, 'resume');
  await waitFor(() => stateOf(a) === 'running', 'A runs again');
  gates.A = true;
  await waitFor(() => env.service.list().length === 0, 'A finishes');
});

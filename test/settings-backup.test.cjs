const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createBackup } = require('../src/sync/settings-backup.cjs');
const { groups } = require('../src/sync/portable-settings.cjs');

const password = 'synthetic-password';
const selected = Object.keys(groups).filter(group => group !== 'keys');
async function fixture(t, options = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pftp-backup-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const ctx = {
    file: path.join(dir, 'test.pftpbackup'),
    state: {
      profiles: [{ id: 'a', host: 'private.test', keyPath: '/home/test/key' }],
      language: 'ko', globalAuthRules: [{ id: 'rule', prompt: 'PIN', answer: 'secret' }],
      cloudSync: { cache: 'local' }, trustedHostKeys: { host: 'local' },
      agent: { clients: [{ name: 'test', token: 'local' }] },
    },
  };
  const api = createBackup({
    get: () => ctx.state, pickFile: () => ctx.file, saveFile: () => ctx.file,
    env: { home: '/home/test', nativeOtp: { read: e => e.sealed.slice(4), protect: seed => 'new:' + seed }, readAnswer: entry => entry.answer, validateProfile() {
      if (ctx.fail) throw Error('private.test');
    }, ...options },
    async commit(original, change) {
      assert.equal(original, ctx.state);
      const copy = structuredClone(original);
      await change(copy);
      ctx.state = copy;
    },
    afterApply(map) { ctx.applied = map; },
  });
  t.after(api.clear);
  return Object.assign(ctx, api, { preview: () => api.command('preview', { password }),
    save: () => api.command('export', { password, selected }) });
}

test('backup protects secrets, previews counts only and merges selected IDs once', async t => {
  const ctx = await fixture(t);
  assert.deepEqual(await ctx.save(), { count: 3 });
  const first = await fs.readFile(ctx.file);
  assert.doesNotMatch(first.toString(), /private.test|secret|synthetic-password|PIN/);
  await ctx.save();
  assert.notDeepEqual(await fs.readFile(ctx.file), first);
  ctx.state = { profiles: [{ id: 'a', host: 'old' }, { id: 'b' }], language: 'en' };
  const preview = await ctx.preview();
  assert.deepEqual(preview.counts, {
    bookmarks: { add: 0, update: 1 }, preferences: { add: 0, update: 1 }, auth: { add: 1, update: 0 },
  });
  assert.doesNotMatch(JSON.stringify(preview), /private.test|secret|PIN/);
  const input = { token: preview.token, selected: ['bookmarks'] };
  assert.deepEqual(await ctx.command('restore', input), { count: 1 });
  assert.deepEqual(ctx.state, { profiles: [{ id: 'a', host: 'private.test', keyPath: '/home/test/key' }, { id: 'b' }], language: 'en' });
  assert.equal(ctx.applied.size, 1);
  await assert.rejects(ctx.command('restore', input), /Preview/);
});

test('corruption, invalid versions, oversize and incorrect passwords fail closed', async t => {
  const ctx = await fixture(t);
  await ctx.save();
  await assert.rejects(ctx.command('preview', { password: password + 'wrong' }), /Incorrect/);
  const bytes = await fs.readFile(ctx.file);
  for (const offset of [0, bytes.length - 1]) {
    const altered = Buffer.from(bytes);
    altered[offset] ^= 1;
    await fs.writeFile(ctx.file, altered);
    await assert.rejects(ctx.preview(), /Incorrect/);
  }
  await fs.truncate(ctx.file, 16 * 1024 * 1024 + 1);
  await assert.rejects(ctx.preview(), /Incorrect/);
  assert.equal(ctx.applied, undefined);
});

test('cancel, invalid categories, stale state, and validation errors leave settings untouched', async t => {
  const ctx = await fixture(t);
  for (const list of [[], ['keys'], ['auth', 'auth'], ['unknown']]) {
    await assert.rejects(ctx.command('export', { password, selected: list }), /categories/);
  }
  await assert.rejects(ctx.command('export', { password: 'short', selected }), /12/);
  await ctx.save();
  const restore = token => ctx.command('restore', { token, selected: ['bookmarks'] });
  const canceled = await ctx.preview();
  await ctx.command('cancel');
  await assert.rejects(restore(canceled.token), /Preview/);
  const stale = await ctx.preview();
  ctx.state.language = 'ja';
  await assert.rejects(restore(stale.token), /Preview/);
  const original = ctx.state;
  ctx.fail = true;
  await assert.rejects(restore((await ctx.preview()).token), /^Error: Cannot restore selected settings\.$/);
  assert.equal(ctx.state, original);
  assert.equal(ctx.applied, undefined);
  ctx.file = undefined;
  assert.deepEqual(await ctx.preview(), { canceled: true });
  assert.deepEqual(await ctx.save(), { canceled: true });
});

test('empty export preserves a previous file and expired previews cannot be applied', async t => {
  const ctx = await fixture(t);
  await ctx.save();
  const before = await fs.readFile(ctx.file);
  await assert.rejects(ctx.command('export', { password, selected: ['agents'] }), /No settings/);
  assert.deepEqual(await fs.readFile(ctx.file), before);
  const { token } = await ctx.preview();
  const future = Date.now() + 301000;
  t.mock.method(Date, 'now', () => future);
  await assert.rejects(ctx.command('restore', { token, selected: ['auth'] }), /Preview/);
  assert.equal(ctx.applied, undefined);
});

test('restores native OTP, bookmark order and grants while retaining local identity and unrelated IDs', async t => {
  const ctx = await fixture(t);
  ctx.state.agent.clients[0].folderGrants = [{ folder: 'Work', grant: { sftp: true, root: '/' } }];
  ctx.state.bookmarkOrder = { folders: ['Work'], bookmarks: ['a'] };
  ctx.state.otpCommands = [{ id: 'code', kind: 'totp', name: 'Test', prompt: 'PIN', sealed: 'old:fixture' }];
  ctx.state.globalOtpId = 'code';
  await ctx.save();
  ctx.state = { profiles: [{ id: 'b' }], bookmarkOrder: { bookmarks: ['b'] },
    agent: { clients: [{ name: 'test', token: 'destination' }] } };
  const { token, counts } = await ctx.preview();
  await ctx.command('restore', { token, selected: Object.keys(counts) });
  assert.deepEqual(ctx.state.bookmarkOrder.bookmarks, ['a', 'b']);
  assert.equal(ctx.state.agent.clients[0].token, 'destination');
  assert.equal(ctx.state.agent.clients[0].folderGrants[0].grant.sftp, true);
  assert.equal(ctx.state.otpCommands[0].sealed, 'new:fixture');
  assert.equal(ctx.state.globalOtpId, 'code');
  assert.equal(ctx.state.cloudSync, undefined);
  assert.equal(ctx.state.trustedHostKeys, undefined);
});

test('a Mac backup restores Windows OTP commands and rebinds PAM only to the same SSH endpoint', async t => {
  const { authScope, replyKey } = require('../src/auth/saved-auth.cjs');
  const endpoint = (home, user = 'tester') => 'hostname server.test\nuser ' + user + '\nport 22\nidentityfile ' + home;
  const source = await fixture(t, { effective: () => endpoint('/home/test') });
  const bookmark = source.state.profiles[0];
  const scope = authScope(bookmark, endpoint('/home/test'));
  source.state.authReplies = {
    [replyKey(bookmark, endpoint('/home/test'), 'PIN:')]: { scope, prompt: 'PIN:', answer: 'test-answer' },
  };
  source.state.otpCommands = [{ id: 'otp', name: 'Office', command: 'mac-code', otherCommand: 'win-code', prompt: 'OTP:' }];
  source.state.globalOtpId = 'otp';
  await source.save();

  const home = 'C:/Users/Test';
  let user = 'other';
  const destination = await fixture(t, { windows: true, home, effective: () => endpoint(home, user) });
  destination.state = { profiles: [] };
  destination.file = source.file;
  const restore = async () => {
    const { token } = await destination.preview();
    return destination.command('restore', { token, selected: ['bookmarks', 'otp', 'auth'] });
  };
  await assert.rejects(restore(), /Cannot restore/);
  assert.deepEqual(destination.state, { profiles: [] });
  user = 'tester';
  await restore();
  const target = destination.state.profiles[0];
  assert.equal(target.keyPath, path.win32.join(home, 'key'));
  assert.equal(destination.state.authReplies[replyKey(target, endpoint(home), 'PIN:')].answer, 'test-answer');
  assert.equal(destination.state.otpCommands[0].command, 'win-code');
  assert.equal(destination.state.globalOtpId, 'otp');
});

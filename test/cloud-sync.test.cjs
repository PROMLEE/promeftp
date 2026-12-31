const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const { createSync } = require('../src/sync/cloud-sync.cjs');
const { groups } = require('../src/sync/portable-settings.cjs');
const { authScope, replyKey } = require('../src/auth/saved-auth.cjs');
const password = 'synthetic-fixture-only';
async function setup(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pftp-test-'));
  const folder = path.join(root, 'cloud');
  await fs.mkdir(folder);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  function device(name, windows = false) {
    const home = windows ? 'C:/Users/Windows' : '/Users/Mac';
    let state = { profiles: [], agent: { clients: [{ name: 'ci', digest: name }] } };
    const effective = async p => 'user tester\nhostname ' + p.host + '\nport 22\nidentityfile ' + home;
    const sync = createSync({
      get: () => state, local: path.join(root, name), deviceName: name, pickFolder: async () => folder,
      pickKey: () => path.join(root, 'fixture'), saveKey: () => path.join(root, 'restored'),
      env: { home, windows, effective, nativeOtp: { read: e => e.sealed.slice(4), protect: seed => name + ":" + seed }, readAnswer: async item => item.answer, validateProfile() {}, validateWorkspace() {} },
      safeStorage: { encryptString: s => Buffer.from(s), decryptString: b => b.toString() },
      async commit(original, fn) { assert.equal(original, state); const next = structuredClone(state); await fn(next); state = next; },
      afterApply() {},
    });
    const cmd = sync.command;
    return { get state() { return state; }, cmd, effective, schedule: sync.schedule, flush: sync.flush, connect: (create, options = {}) => cmd('connect', { create, password, selected: Object.keys(groups), ...options }) };
  }
  return { a: device('mac'), b: device('win', true), device, folder, root };
}
test('encrypted Mac to Windows settings rebind auth, paths and OTP without copying local agent tokens', async t => {
  const { a, b, folder } = await setup(t);
  const p = { id: 'bookmark', host: 'example.test', username: 'tester', keyPath: '/Users/Mac/.ssh/id_key' };
  const endpoint = await a.effective(p), scope = authScope(p, endpoint);
  Object.assign(a.state, {
    profiles: [p], sshPasswords: { [scope]: { answer: 'secret-data' } },
    authReplies: { [replyKey(p, endpoint, 'PIN:')]: { scope, prompt: 'PIN:', answer: 'pam-answer' } },
    workspaces: [{ id: 'w', name: 'workspace', tabs: [{ input: p, local: '/Users/Mac/docs', remote: '/home' }] }],
    otpCommands: [{ id: 'otp', name: 'Work', command: 'mac-code', otherCommand: 'win-code', prompt: 'Code:' }],
    globalOtpId: 'otp', trustedHostKeys: { one: 'local' },
  });
  a.state.agent.clients[0].folderGrants = [{ folder: 'Servers', grant: { sftp: true, root: '/' } }];
  await a.connect(true);
  for (const file of await fs.readdir(folder)) assert.doesNotMatch(await fs.readFile(path.join(folder,file),'utf8'), /secret-data|pam-answer|mac-code|example.test/);
  const pending = await b.connect(false);
  assert.ok(pending.review.length);
  assert.equal(b.state.profiles.length, 0);
  assert.doesNotMatch(JSON.stringify(pending), /secret-data|pam-answer/);
  await b.cmd('approve', { token: pending.token });
  const target = b.state.profiles[0], ep = await b.effective(target);
  assert.equal(target.keyPath, path.win32.join('C:/Users/Windows','.ssh/id_key'));
  assert.equal(b.state.sshPasswords[authScope(target, ep)].answer, 'secret-data');
  assert.equal(b.state.authReplies[replyKey(target, ep, 'PIN:')].answer, 'pam-answer');
  assert.equal(b.state.workspaces[0].tabs[0].local, path.win32.join('C:/Users/Windows','docs'));
  assert.equal(b.state.otpCommands[0].command, 'win-code');
  assert.equal(b.state.globalOtpId, 'otp');
  assert.equal(b.state.agent.clients[0].digest, 'win');
  assert.equal(b.state.agent.clients[0].folderGrants[0].folder, 'Servers');
  assert.equal(b.state.trustedHostKeys, undefined);
  assert.ok(!(await b.cmd('sync')).token);
  assert.ok(!(await a.cmd('sync')).token);
});
test('independent changes merge, concurrent edits require review, deletions and restore propagate', async t => {
  const {a,b} = await setup(t);
  a.state.profiles = [{ id: 'x', host: 'example.test' }];
  await a.connect(true); await b.connect(false);
  a.state.profiles.push({ id: 'y', host: 'two' });
  b.state.profiles.push({ id: 'z', host: 'three' });
  await a.cmd('sync'); await b.cmd('sync'); await a.cmd('sync');
  assert.equal(a.state.profiles.length, 3);
  a.state.profiles[0].label = 'Mac';
  b.state.profiles[0].label = 'Windows';
  await a.cmd('sync');
  const result = await b.cmd('sync');
  assert.equal(result.conflicts.length, 1);
  await b.cmd('approve', { token: result.token, choices: { [result.conflicts[0].token]: 0 } });
  await a.cmd('sync');
  assert.equal(a.state.profiles[0].label, 'Windows');
  a.state.profiles.shift(); await a.cmd('sync');
  const deleted = await b.cmd('sync');
  assert.equal(b.state.profiles.length, 2);
  await b.cmd('restore', { file: deleted.backups[0] });
  await a.cmd('sync');
  assert.equal(a.state.profiles.length, 3);
});
test('wrong password, damaged snapshots and stale review cannot overwrite state', async t => {
  const {a,b,folder} = await setup(t);
  a.state.globalAuthRules = [{ id: 'one', prompt: 'PIN:', answer: 'abc' }];
  await a.connect(true);
  await assert.rejects(b.connect(false, { password: 'wrong-password' }), /Incorrect/);
  const first = await b.connect(false);
  a.state.globalAuthRules[0].answer = 'def';
  await a.cmd('sync');
  await assert.rejects(b.cmd('approve', { token: first.token }), /changed/);
  await fs.writeFile(path.join(folder, a.state.cloudSync.id + '.pftp'), 'broken');
  await assert.rejects(b.cmd('sync'), /damaged/);
  assert.equal(b.state.globalAuthRules, undefined);
});
test('selected keys require explicit file selection at both ends and never overwrite a file', async t => {
  const {a,b,root} = await setup(t);
  const sample = '-----BEGIN OPENSSH PRIVATE KEY-----\nfixture';
  await fs.writeFile(path.join(root, 'fixture'), sample);
  await a.connect(true); await a.cmd('add-key');
  const status = await b.connect(false);
  const id = status.keys[0].id;
  await b.cmd('save-key', { id });
  assert.equal(await fs.readFile(path.join(root, 'restored'),'utf8'), sample);
  await assert.rejects(b.cmd('save-key', { id }), /EEXIST/);
  await a.cmd('remove-key', { id });
  assert.equal((await b.cmd('sync')).keys.length, 0);
});
test('offline edits wait for the folder to return and unselected secrets are never sent', async t => {
  const { a, b, folder, root } = await setup(t);
  a.state.globalAuthRules = [{ id: 'secret', prompt: 'PIN:', answer: 'fixture' }];
  await a.connect(true, { selected: ['bookmarks'] });
  const away = path.join(root, 'away');
  await fs.rename(folder, away);
  a.state.profiles.push({ id: 'offline', host: 'offline.invalid' });
  await assert.rejects(a.cmd('sync'), /ENOENT/);
  assert.equal(a.state.profiles.length, 1);
  await fs.rename(away, folder);
  await a.cmd('sync');
  await b.connect(false);
  assert.equal(b.state.profiles[0].host, 'offline.invalid');
  assert.equal(b.state.globalAuthRules, undefined);
  await b.cmd('disconnect');
  assert.equal(b.state.cloudSync, undefined);
  assert.equal(b.state.profiles.length, 1);
});
test('a changed credential target rejects the transaction before saving a password', async t => {
  const { a, b } = await setup(t);
  const p = { id: 'one', label: 'demo', host: 'old.invalid' };
  a.state.profiles.push(p);
  a.state.sshPasswords = { [authScope(p, await a.effective(p))]: { answer: 'example' } };
  await a.connect(true);
  b.state.profiles.push({ ...p, host: 'new.invalid' });
  const review = await b.connect(false);
  assert.equal(review.conflicts.length, 1);
  await assert.rejects(b.cmd('approve', { token: review.token, choices: { [review.conflicts[0].token]: 0 } }), /target differs/);
  assert.equal(b.state.sshPasswords, undefined);
  assert.equal(b.state.profiles[0].host, 'new.invalid');
});
test('flush publishes an edit made immediately before quitting', async t => {
  const { a, b } = await setup(t);
  await a.connect(true);
  a.state.profiles.push({ id: 'last', host: 'just-before-quit.invalid' });
  a.schedule();
  await a.flush();
  await b.connect(false);
  assert.equal(b.state.profiles[0].host, 'just-before-quit.invalid');
});

test('command conversion preserves global and bookmark IDs on a synced Windows device', async t => {
  const { a, b } = await setup(t);
  const entry = { id:'otp', name:'Work', prompt:'Code:', match:'exact' };
  const seed = 'JBSWY3DPEHPK3PXP';
  Object.assign(a.state, { profiles:[{id:'one',host:'example.test',otp:entry.id}], globalOtpId:entry.id,
    otpCommands:[{...entry,command:'oathtool --totp -b '+seed}] });
  await a.connect(true);
  const approve = async pending => {
    assert.ok(pending.token);
    assert.ok(!JSON.stringify(pending).includes(seed));
    await b.cmd('approve', { token:pending.token });
  };
  await approve(await b.connect(false));
  a.state.otpCommands = [{ ...entry, kind:'totp', sealed:'mac:'+seed }];
  await a.cmd('sync');
  await approve(await b.cmd('sync'));
  assert.equal(b.state.otpCommands.length,1);
  assert.equal(b.state.otpCommands[0].sealed,'win:'+seed);
  assert.ok(!b.state.otpCommands[0].otherCommand);
  assert.equal(b.state.globalOtpId,entry.id);
  assert.equal(b.state.profiles[0].otp,entry.id);
  assert.ok(!(await b.cmd('sync')).token);
});

test('Windows restores a synced workspace alias from a unique bookmark without changing the cloud snapshot', async t => {
  const { windowsWorkspace, profile } = require('../src/main/state-rules.cjs');
  const { a, b } = await setup(t);
  const input = profile({host:'work-alias', usesAlias:true, username:'tester', pam:true}, '/Users/Mac');
  const bookmark = {...input, id:'p', hostname:'127.0.0.1'};
  a.state.profiles = [bookmark];
  a.state.workspaces = [{id:'w', name:'w', tabs:['ssh','sftp'].map(mode=>({mode,input}))}];
  await a.connect(true);
  const pending = await b.connect(false);
  await b.cmd('approve', {token:pending.token});
  const saved = b.state.workspaces[0];
  const restored = windowsWorkspace(saved,b.state.profiles);
  for (const tab of restored.tabs) assert.deepEqual(tab.input,bookmark);
  assert.deepEqual(saved.tabs[0].input,input);
  assert.ok(!(await b.cmd('sync')).token);
  const other = {...bookmark,id:'q',hostname:'192.0.2.2'};
  for (const choices of [[], [bookmark,other], [{...bookmark,username:'other'}]])
    assert.deepEqual(windowsWorkspace(saved,choices),saved);
  const linked = {tabs:[{mode:'ssh',input:{...input,id:'p'}}]};
  assert.deepEqual(windowsWorkspace(linked,[bookmark,other]).tabs[0].input,bookmark);
  assert.deepEqual(windowsWorkspace(linked,[other]),linked);
  assert.deepEqual(windowsWorkspace(restored,[{...bookmark,hostname:'192.0.2.3'}]),restored);
});

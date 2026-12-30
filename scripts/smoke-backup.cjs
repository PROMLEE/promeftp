// Run against an installed app. Nothing from the user's profile enters the backup.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright');

const binary = process.argv[2];
assert.ok(binary, 'Usage: node scripts/smoke-backup.cjs <binary>');
const password = 'synthetic-backup-only-2026';
const selected = ['bookmarks', 'workspace', 'preferences', 'otp', 'totp'];
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'promeftp-backup-'));
const file = path.join(root, 'fixture.pftpbackup');

async function withProfile(name, test) {
  const profile = path.join(root, name);
  fs.mkdirSync(profile);
  const app = await _electron.launch({ executablePath: binary, args: ['--user-data-dir=' + profile, ...(process.platform === 'darwin' ? ['--use-mock-keychain'] : [])] });
  try {
    const actual = await app.evaluate(({ app }) => app.getPath('userData'));
    assert.equal(fs.realpathSync(actual), fs.realpathSync(profile));
    const page = await app.firstWindow({ timeout: 10000 });
    await page.waitForSelector('#tabs', { state: 'attached' });
    await assert.rejects(page.evaluate(() => window.promeftp['settings-backup']('cancel')), /Untrusted request/);
    const next = app.waitForEvent('window', { timeout: 10000 });
    await page.evaluate(() => window.promeftp['open-preferences']('general'));
    const prefs = await next;
    await prefs.waitForFunction(() => !!document.documentElement.lang);
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, file);
    const backup = (action, input) => prefs.evaluate(([action, input]) =>
      window.promeftp['settings-backup'](action, input), [action, input]);
    await test(page, prefs, backup);
  } finally {
    await app.close();
  }
}

async function smoke() {
  await withProfile('source', async (page, prefs, backup) => {
    await page.evaluate(async local => {
      const api = window.promeftp;
      const input = { host: 'backup.invalid', label: 'Fixture bookmark', username: 'ci' };
      await api['save-profile'](input);
      await api['save-workspace']('Fixture workspace', [{ mode: 'sftp', input, local, remote: '/fixture' }], {});
      await api['save-snippet']('Excluded snippet', 'pwd');
    }, path.join(os.homedir(), 'Documents'));
    await prefs.evaluate(async () => {
      const api = window.promeftp;
      await api['save-global-auth-rule']('Excluded PIN:', 'excluded-answer');
      await api['save-otp-command']({ name: 'Test OTP', kind: 'totp', seed: 'JBSWY3DPEHPK3PXP', prompt: 'Backup OTP:', useForAll: true });
      await api['save-preferences']({ language: 'ko', appearance: 'dark', terminal: { size: 19 } });
    });
    assert.ok((await backup('export', { password, selected })).count >= 3);
    const bytes = fs.readFileSync(file);
    assert.ok(bytes.length);
    assert.doesNotMatch(bytes.toString(), /backup\.invalid|Fixture workspace|Excluded snippet|excluded-answer|synthetic-backup-only|JBSWY3DPEHPK3PXP/);
  });

  await withProfile('destination', async (page, prefs, backup) => {
    const read = async () => ({
      ...await page.evaluate(async () => {
        const api = window.promeftp;
        return { bookmarks: await api.profiles(), workspaces: await api.workspaces(),
          snippets: await api.snippets({ mode: 'all' }) };
      }),
      ...await prefs.evaluate(async () => {
        const api = window.promeftp;
        const { language, terminal } = await api['preferences-data']();
        return { language, terminal, rules: await api['global-auth-rules']() };
      }),
    });
    const initial = await read();
    assert.equal(initial.bookmarks.length, 0);
    assert.equal(initial.workspaces.length, 0);
    await assert.rejects(backup('preview', { password: password + '-wrong' }));
    const { token, counts, createdAt } = await backup('preview', { password });
    assert.ok(token && createdAt > 0);
    assert.ok(counts.bookmarks.add >= 1);
    assert.equal(counts.workspace.add, 1);
    assert.ok(counts.preferences.add + counts.preferences.update > 0);
    for (const key of ['commands', 'auth']) {
      assert.equal((counts[key]?.add || 0) + (counts[key]?.update || 0), 0);
    }
    await backup('cancel', { token });
    await assert.rejects(backup('restore', { token, selected }));
    assert.deepEqual(await read(), initial);

    const preview = await backup('preview', { password });
    assert.ok((await backup('restore', { token: preview.token, selected })).count >= 3);
    const restored = await read();
    const otpWorks = await prefs.evaluate(async () => {
      const api = window.promeftp;
      const { entries, globalOtpId } = await api['otp-list']();
      const target = entries.find(item => item.id === globalOtpId);
      return target?.kind === 'totp' && !target.seed && !target.sealed &&
        /^\d{6}$/.test((await api['test-otp-command']({ id: globalOtpId, kind: 'totp' })).code);
    });
    assert.equal(otpWorks, true);
    assert.equal(restored.bookmarks[0].host, 'backup.invalid');
    assert.equal(restored.workspaces[0].tabs[0].remote, '/fixture');
    assert.equal(restored.workspaces[0].tabs[0].local, path.join(os.homedir(), 'Documents'));
    assert.equal(restored.language, 'ko');
    assert.equal(restored.terminal.size, 19);
    assert.deepEqual(restored.snippets, initial.snippets);
    assert.deepEqual(restored.rules, initial.rules);
  });
  console.log('Encrypted backup passed with two isolated profiles, wrong password, cancellation and exclusions');
}

smoke().finally(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }))
  .catch(error => { console.error(error); process.exitCode = 1; });

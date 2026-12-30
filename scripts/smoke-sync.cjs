// Use a fresh profile per run. Only synthetic settings belong in the CI exchange folder.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { _electron } = require('playwright');
const [stage, directory, binary] = process.argv.slice(2);
assert.ok(['seed', 'windows', 'verify', 'probe'].includes(stage));
const folder = path.resolve(directory);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'promeftp-cloud-'));
const password = 'ci-only-synthetic-data';
async function smoke() {
  fs.mkdirSync(folder, { recursive: true });
  const app = await _electron.launch({ executablePath: binary || require('electron'),
    args: ['--user-data-dir=' + profile, ...(binary ? [] : [path.resolve(__dirname, '..')])] });
  try {
    console.log('Launched', stage);
    assert.equal(fs.realpathSync(await app.evaluate(({app}) => app.getPath('userData'))), fs.realpathSync(profile));
    const page = await app.firstWindow({ timeout: 10000 });
    console.log('First window',page.url());
    await page.waitForSelector('#tabs', {state:'attached'});
    const next = app.waitForEvent('window', { timeout: 10000 });
    await page.evaluate(() => window.promeftp['open-preferences']('general'));
    const prefs = await next;
    prefs.setDefaultTimeout(7000);
    console.log('Preferences ready');
    await prefs.waitForFunction(() => !!document.documentElement.lang);
    await prefs.locator('#settings-tab-sync').click();
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    }, folder);
    const call = (action, args) => prefs.evaluate(([method, input]) => window.promeftp['cloud-sync'](method, input), [action, args]);
    if (stage === 'seed') {
      await page.evaluate(async home => {
        const api = window.promeftp;
        const input = {host:'sample.invalid', label:'Design', username:'ci', group:'Servers', pam:true};
        await api['save-profile'](input);
        await api['save-workspace']('Team', [{ mode:'sftp', input, local:home + '/Documents', remote:'/srv' }], {});
        await api['save-snippet']('Fixture', 'pwd');
      }, os.homedir());
      await prefs.evaluate(async () => {
        const api = window.promeftp;
        await api['save-global-auth-rule']('Sample PIN:', 'fixture-only');
        await api['save-otp-command']({ name:'Shared OTP', command:'printf 654321', otherCommand:'Write-Output 654321', prompt:'Sample OTP:', useForAll:true });
      });
    }
    if (stage === 'windows') {
      const blocked = await prefs.evaluate(async () => {
        const api = window.promeftp;
        const record = { name:'Mac only', command:'Write-Output 123456', otherCommand:'otp code pam', prompt:'OTP:' };
        const id = await api['save-otp-command'](record);
        try {
          const info = (await api['otp-list']()).entries.find(e => e.id === id);
          if (info.macLabel !== 'pam') return false;
          try { await api['save-otp-command']({ ...record, id, kind:'totp', convert:true, keychainImport:{} }); }
          catch { return true; }
          return false;
        } finally { await api['remove-otp-command'](id); }
      });
      assert.ok(blocked, 'Keychain imports must be Mac-only');
      console.log('Windows recognizes Mac OTP label and refuses local Keychain import');
    }
    await prefs.locator('#cloud-password').fill(password);
    await prefs.locator('#cloud-remember').setChecked(stage === 'windows');
    for (const group of ['auth','otp','totp']) await prefs.locator('.cloud-grid [value=' + group + ']').check();
    await prefs.locator(stage === 'seed' ? '#cloud-create' : '#cloud-link').click();
    await prefs.waitForFunction(() => !document.querySelector('#cloud-active').hidden || document.querySelector('#cloud-error').textContent);
    assert.equal((await call('status')).error, '');
    if (stage !== 'seed') {
      await prefs.locator('#cloud-approve').click({timeout:5000});
      await prefs.waitForFunction(() => document.querySelector('#cloud-review').hidden || document.querySelector('#cloud-error').textContent);
    }
    const info = await call('status');
    assert.equal(info.error, '');
    assert.ok(info.last);
    const result = await page.evaluate(async () => {
      const api = window.promeftp;
      return { profiles: await api.profiles(), workspaces: await api.workspaces(), snippets: await api.snippets({mode:'all'}) };
    });
    assert.equal(result.workspaces[0].tabs[0].local, path.join(os.homedir(), 'Documents'));
    assert.equal(result.workspaces[0].tabs[0].remote, '/srv');
    assert.equal(result.profiles[0].pam, true);
    assert.equal(result.snippets[0].name, 'Fixture');
    const otp = await prefs.evaluate(async () => {
      const api = window.promeftp;
      const { entries, globalOtpId } = await api['otp-list']();
      const entry = entries.find(e => e.id === globalOtpId);
      const rules = await api['global-auth-rules']();
      return { command: entry.command, prompt: rules[0].prompt, code: (await api['test-otp-command'](entry.command)).code };
    });
    assert.equal(otp.command, stage === 'windows' ? 'Write-Output 654321' : 'printf 654321');
    assert.equal(otp.code, '654321');
    assert.equal(otp.prompt, 'Sample PIN:');
    if (stage === 'windows' || stage === 'probe') {
      await prefs.evaluate(async () => {
        const api = window.promeftp;
        const entry = { name:'Synthetic TOTP', command:'oathtool --totp -b JBSWY3DPEHPK3PXP', prompt:'Test TOTP:' };
        const id = await api['save-otp-command'](entry);
        await api['save-otp-command']({ ...entry, id, kind:'totp', convert:true });
        const saved = (await api['otp-list']()).entries.find(e => e.id === id);
        if (saved?.kind !== 'totp' || saved.command || saved.otherCommand) throw Error('Conversion failed');
      });
      await page.evaluate(() => window.promeftp['save-profile']({ host:'windows.invalid', label:'Windows', group:'Servers' }));
      // Poll the encrypted file itself. A successful status check need not have published this edit.
      const meta = JSON.parse(fs.readFileSync(path.join(folder, 'vault.json')));
      const key = require('node:crypto').scryptSync(password, meta.salt, 32, { N: 65536, maxmem: 96 * 1024 * 1024 });
      const readBack = () => fs.readdirSync(folder).filter(f => f.endsWith('.pftp')).some(file => {
        const snapshot = require('../src/sync/cloud-sync.cjs').open(key, 'snapshot:' + meta.id, fs.readFileSync(path.join(folder,file),'utf8'));
        return snapshot.records.some(([,row]) => row.value?.host === 'windows.invalid');
      });
      for (let i = 0; i < 60 && !readBack(); i++) await new Promise(resolve => setTimeout(resolve, 200));
      assert.ok(readBack(), 'Auto-sync did not publish the new bookmark: ' + (await call('status')).error);
      console.log('Confirmed encrypted bookmark on disk');
    }
    if (stage !== 'seed') {
      const valid = await prefs.evaluate(async () => {
        const api = window.promeftp;
        const entry = (await api['otp-list']()).entries.find(e => e.kind === 'totp');
        return entry && !entry.seed && !entry.sealed && /^\d{6}$/.test((await api['test-otp-command']({ kind:'totp', id:entry.id })).code);
      });
      assert.equal(valid, true);
      console.log('Built-in TOTP verified');
    }
    if (stage === 'verify') assert.ok(result.profiles.some(p => p.host === 'windows.invalid'));
    for (const file of fs.readdirSync(folder)) assert.doesNotMatch(fs.readFileSync(path.join(folder,file),'utf8'), /sample\.invalid|fixture-only|Shared OTP|JBSWY3DPEHPK3PXP/);
    console.log('Cloud sync', stage, 'passed: real GUI, bookmark, workspace, home path, snippet, PAM and global OTP');
  } finally { await app.close(); }
}
smoke().catch(error => { console.error(error); process.exitCode = 1; });

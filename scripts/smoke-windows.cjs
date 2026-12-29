// Only run in a disposable CI account. Exercise the installed app, including its real CLI.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { _electron } = require('../.build/node_modules/playwright');
const root = path.join(process.env.LOCALAPPDATA, 'Programs/PromeFTP');
const profile = path.join(process.env.APPDATA, 'PromeFTP');
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.ok(!fs.existsSync(path.join(profile, 'profiles.dat')));
async function main() {
  const app = await _electron.launch({ executablePath: path.join(root, 'PromeFTP.exe'), timeout: 30000 });
  try {
    const page = await app.firstWindow();
    await page.waitForSelector('#tabs', { state: 'attached' });
    await page.evaluate(async () => {
      const api = window.promeftp;
      if (api.windows !== true) throw Error('Windows bridge unavailable');
      const listing = await api['local-list']('');
      if (!/^[A-Za-z]:\//.test(listing.directory)) throw Error('Invalid local directory');
      await api['save-bookmark-folder']('ci-folder');
      const otp = await api['test-otp-command']("Write-Output '123456'");
      if (otp.code !== '123456') throw Error('PowerShell OTP failed');
      await api.connect('ci-local', {}, 'local', { cols: 80, rows: 24 });
      await api.disconnect('ci-local');
    });
    console.log('Local paths, ConPTY, PowerShell OTP and encrypted state');
    assert.ok(!fs.readFileSync(path.join(profile, 'profiles.dat')).includes('ci-folder'));
    const next = app.waitForEvent('window');
    await page.evaluate(() => window.promeftp['open-preferences']('agent'));
    const prefs = await next;
    await prefs.waitForSelector('#agent-enabled', { state: 'attached' });
    await app.evaluate(({ dialog }) => {
      const original = dialog.showMessageBox;
      dialog.showMessageBox = async () => { dialog.showMessageBox = original; return { response: 1 }; };
    });
    await prefs.evaluate(async () => {
      const api = window.promeftp;
      await api['agent-enable'](true);
      const client = await api['agent-register']('ci');
      await api['agent-save-token'](client.id, client.token);
      await api['agent-folder-grant'](client.id, 'ci-folder', { sftp: true, root: '/' });
    });
    await page.evaluate(async () => {
      await window.promeftp['save-profile']({ label: 'allowed', host: '127.0.0.1', group: 'ci-folder' });
      await window.promeftp['save-profile']({ label: 'other', host: 'localhost' });
    });
    const response = JSON.parse(execFileSync(path.join(root, 'bin/promeftp.exe'), ['profiles', 'list', '--json'], { timeout: 20000 }));
    assert.deepEqual(response.data.map(p => p.name), ['allowed']);
    console.log('Named pipe, protected CLI token and folder grant passed');
  } finally { await app.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

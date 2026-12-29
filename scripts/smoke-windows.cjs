// Only run in a disposable CI account. Exercise the installed app, including its real CLI.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { promisify } = require('node:util');
const execFile = promisify(require('node:child_process').execFile);
const { Server, utils } = require('ssh2');
const { once } = require('node:events');
const { createHash } = require('node:crypto');
const { _electron } = require('../.build/node_modules/playwright');
const root = path.join(process.env.LOCALAPPDATA, 'Programs/PromeFTP');
const profile = path.join(process.env.APPDATA, 'PromeFTP');
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.ok(!fs.existsSync(path.join(profile, 'profiles.dat')));
async function main() {
  const app = await _electron.launch({ executablePath: path.join(root, 'PromeFTP.exe'), timeout: 30000 });
  const key = utils.generateKeyPairSync('ed25519').private;
  const fingerprint = 'SHA256:' + createHash('sha256').update(utils.parseKey(key).getPublicSSH()).digest('base64').replace(/=+$/, '');
  let authenticated = false;
  const server = new Server({ hostKeys: [key] }, client => {
    client.on('error', () => {});
    client.on('authentication', ctx => {
      if (ctx.method !== 'keyboard-interactive') return ctx.reject(['keyboard-interactive']);
      ctx.prompt([{ prompt: 'Verification code:', echo: false }], answers => {
        if (answers[0] !== '123456') return ctx.reject();
        authenticated = true;
        ctx.accept();
      });
    });
    client.on('session', accept => accept().on('sftp', yes => {
      const channel = yes();
      channel.on('REALPATH', id => channel.name(id, [{ filename: '/', longname: '/', attrs: {} }]));
    }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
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
    await prefs.locator('#settings-tab-about').click();
    await prefs.locator('#preferences-automatic').uncheck({timeout:5000});
    await prefs.waitForFunction(() => !document.querySelector('#preferences-automatic').disabled);
    assert.equal(await prefs.evaluate(async () => (await window.promeftp['application-info']()).automatic),false);
    assert.ok(await prefs.evaluate(async () => (await window.promeftp['update-status']()).installed));
    console.log('Windows installed update settings verified');
    await prefs.locator('#settings-tab-general').click();
    await prefs.locator('#preferences-config').click();
    await page.locator('#config-dialog').waitFor({ state:'visible', timeout:5000 });
    await page.locator('#edit-config-file').click({timeout:5000});
    await page.locator('#cancel-ssh-config').click({timeout:5000});
    await page.locator('#close-config').click({timeout:5000});
    await page.locator('#rail-config').click({timeout:5000});
    await page.locator('#close-config').click({timeout:5000});
    await page.evaluate(() => window.promeftp['open-preferences']('agent'));
    await prefs.locator('#agent-enabled').waitFor({ state:'visible', timeout:5000 });
    console.log('OpenSSH settings, editor, close and reopen passed');
    await app.evaluate(({ dialog }) => {
      const original = dialog.showMessageBox;
      dialog.showMessageBox = async () => { dialog.showMessageBox = original; return { response: 1 }; };
    });
    await prefs.evaluate(async () => {
      const api = window.promeftp;
      await api['save-otp-command']({ name: 'CI', command: "Write-Output '123456'", prompt: 'Verification code:', useForAll: true });
      await api['agent-enable'](true);
      const client = await api['agent-register']('ci');
      await api['agent-save-token'](client.id, client.token);
      await api['agent-folder-grant'](client.id, 'ci-folder', { sftp: true, root: '/' });
    });
    await page.evaluate(async port => {
      await window.promeftp['save-profile']({ label: 'allowed', host: '127.0.0.1', port, username: 'tester', pam: true, group: 'ci-folder' });
      await window.promeftp['save-profile']({ label: 'other', host: 'localhost' });
    }, server.address().port);
    async function cli(...args) {
      const result = await execFile(path.join(root, 'bin/promeftp.exe'), [...args, '--json'], { timeout: 30000 });
      return JSON.parse(result.stdout).data;
    }
    const profiles = await cli('profiles', 'list');
    assert.deepEqual(profiles.map(p => p.name), ['allowed']);
    console.log('Named pipe, protected CLI token and folder grant passed');
    await app.evaluate(({ dialog }, fingerprint) => {
      const original = dialog.showMessageBox;
      dialog.showMessageBox = async (_, options) => {
        dialog.showMessageBox = original;
        return { response: options.detail?.includes(fingerprint) ? 1 : 0 };
      };
    }, fingerprint);
    const { session } = await cli('session', 'open', '--profile', profiles[0].id, '--mode', 'sftp');
    const status = await cli('session', 'wait', '--session', session);
    if (status.status !== 'ready') throw Error(JSON.stringify(status));
    assert.ok(authenticated);
    await cli('session', 'close', '--session', session);
    const close = page.locator('.close-ended-agent-tabs-button');
    await close.click({ timeout: 5000 });
    await close.waitFor({ state: 'hidden', timeout: 5000 });
    console.log('Agent SFTP, global PowerShell OTP and close disconnected tabs passed');
  } finally { server.close(); await app.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

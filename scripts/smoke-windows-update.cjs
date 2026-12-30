// Windows Actions only. Test a signed upgrade using the packaged module and actual NSIS EXE.
// The test key exists only in memory. Never replace the production trust anchor.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { spawnSync } = require('node:child_process');
const root = path.join(process.env.LOCALAPPDATA, 'Programs', 'PromeFTP');
const resource = path.join(root,'resources','app');
const { createUpdater, feed } = require(path.join(resource,'src/platform/windows-update.cjs'));
const { version } = require('../package.json');
const name = 'PromeFTP-' + version + '-windows-x64-setup.exe';
const installer = path.resolve('dist','windows-' + version,name);
const cache = path.resolve('.build','upgrade');
const marker = path.join(resource,'src/auth/otp-import.cjs');
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
async function child() {
  const keys=crypto.generateKeyPairSync('ed25519');
  const manifest=Buffer.from(JSON.stringify({ product:'PromeFTP-windows-x64-setup-v1',version,
    size:fs.statSync(installer).size,sha256:hash(installer) }));
  const signed=JSON.stringify({manifest:manifest.toString('base64'),signature:crypto.sign(null,manifest,keys.privateKey).toString('base64')});
  let launched=false;
  const updater=createUpdater({
    current:'1.3.2',installed:true,enabled:true,cache,
    publicKey:keys.publicKey.export({type:'spki',format:'der'}).subarray(-32).toString('base64'),
    request:async url=>{
      if (url === feed) return new Response(signed);
      assert.equal(url,'https://github.com/PROMLEE/promeftp/releases/download/v'+version+'/'+name);
      return new Response(Readable.toWeb(fs.createReadStream(installer)));
    },
    notify:message=>{throw Error(message);},prompt:async v=>v===version,quit:()=>{launched=true;},
  });
  await updater.check(false);
  assert.ok(launched);
  await wait(1800);
  assert.ok(!fs.existsSync(marker),'Installer must wait for the old process to exit');
}
async function parent() {
  const oldHash=hash(marker);
  const saved=path.join(process.env.APPDATA,'PromeFTP','profiles.dat');
  assert.ok(fs.existsSync(saved));
  fs.unlinkSync(marker); // Only the disposable CI installation. Verify that setup actually writes the file.
  const result=spawnSync(process.execPath,[__filename,'child'],{stdio:'inherit',timeout:90000});
  assert.equal(result.status,0);
  for(let i=0;i<100;i++) {
    await wait(1000);
    if (!fs.existsSync(marker) || hash(marker)!==oldHash) continue;
    const running=spawnSync('tasklist.exe',['/FI','IMAGENAME eq PromeFTP.exe','/NH'],{encoding:'utf8'});
    if (!running.stdout.includes('PromeFTP.exe')) continue;
    assert.ok(fs.statSync(saved).size);
    console.log('Windows signed fixture: verified download, PID wait, real setup, profile retained and restart passed');
    return;
  }
  throw Error('Update did not install and restart');
}
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(process.platform,'win32');
(process.argv[2]==='child'?child():parent()).catch(e=>{console.error(e);process.exitCode=1});

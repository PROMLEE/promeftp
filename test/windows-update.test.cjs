const { test } = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPairSync, sign, createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { newer, readRelease, createUpdater, feed } = require('../src/platform/windows-update.cjs');
const pair = generateKeyPairSync('ed25519');
const publicKey = pair.publicKey.export({type:'spki',format:'der'}).subarray(-32).toString('base64');
const file = Buffer.from('synthetic installer');
function envelope(fields = {}) {
  const data=Buffer.from(JSON.stringify({product:'PromeFTP-windows-x64-setup-v1',version:'1.3.4',size:file.length,
    sha256:createHash('sha256').update(file).digest('hex'),...fields}));
  return JSON.stringify({manifest:data.toString('base64'),signature:sign(null,data,pair.privateKey).toString('base64')});
}
test('only signed newer windows releases with bounded metadata are eligible',()=>{
  assert.ok(newer('1.10.0','1.9.99'));
  for(const version of ['1.3.3','1.2.99']) assert.equal(readRelease(envelope({version}),publicKey,'1.3.3'),null);
  for(const fields of [{product:'mac'},{version:'../x'},{size:1e10},{sha256:'xx'}])
    assert.throws(()=>readRelease(envelope(fields),publicKey,'1.3.3'));
  const bad=JSON.parse(envelope()); bad.manifest=JSON.parse(envelope({version:'9.0.0'})).manifest;
  assert.throws(()=>readRelease(JSON.stringify(bad),publicKey,'1.3.3'));
});
async function fixture(t, options={}) {
  const cache=await fs.mkdtemp(path.join(tmpdir(),'pftp-update-'));
  const events=[];
  const updater=createUpdater({cache,current:'1.3.3',installed:true,enabled:true,publicKey,
    request:async url=>{events.push(url===feed?'feed':'download');return new Response(url===feed?envelope():file);},
    prompt:()=>{events.push('prompt');return true;},notify:()=>events.push('notice'),run:()=>events.push('install'),
    quit:()=>events.push('quit'),persist:v=>events.push(v),...options});
  t.after(async()=>{updater.stop();await fs.rm(cache,{recursive:true,force:true});});
  return {updater,events,cache};
}
test('download now, postpone while busy and verify cached installer on manual retry',async t=>{
  const {updater,events}=await fixture(t);
  updater.setBusy(true);await updater.check();
  assert.deepEqual(events,['feed','download','notice']);
  updater.setBusy(false);await updater.check();
  assert.deepEqual(events.slice(3),['feed','prompt','install','quit']);
});
test('reject altered file after approval, truncated response and oversize data',async t=>{
  const {updater,events,cache}=await fixture(t,{prompt:async()=>{await fs.writeFile(path.join(cache,(await fs.readdir(cache))[0]),'changed');return true;}});
  await updater.check();
  assert.deepEqual(events,['feed','download','notice']);
  for(const bytes of [file.subarray(1),Buffer.concat([file,file]),Buffer.alloc(file.length)]){
    const f=await fixture(t,{request:async url=>new Response(url===feed?envelope():bytes)});
    await f.updater.check();assert.deepEqual(f.events,['notice']);assert.deepEqual(await fs.readdir(f.cache),[]);
  }
});
test('automatic off, Later, portable mode and a session starting during confirmation',async t=>{
  const f=await fixture(t,{prompt:()=>false});
  await f.updater.setAutomatic(false);await f.updater.check(false);assert.deepEqual(f.events,[false]);
  await f.updater.check();assert.deepEqual(f.events,[false,'feed','download']);
  const zip=await fixture(t,{installed:false});await zip.updater.check();assert.deepEqual(zip.events,['feed','prompt']);
  const race=await fixture(t,{prompt:()=>{race.updater.setBusy(true);return true;}});
  await race.updater.check();assert.deepEqual(race.events,['feed','download','notice']);
});
test('manual update failures identify the stage without exposing paths, tokens or server bodies',async t=>{
  for (const [request,expected] of [
    [()=>{throw Error('net::ERR_PROXY_CONNECTION_FAILED private');},['Cannot reach the update feed. Check network and proxy settings.','ERR_PROXY_CONNECTION_FAILED']],
    [()=>new Response('private',{status:403}),['Cannot reach the update feed. Check network and proxy settings.','HTTP 403']],
    [()=>new Response(envelope().replace('"signature":"','"signature":"AAAA')),['The update feed could not be verified.','']],
    [url=>url===feed?new Response(envelope()):new Response('private',{status:502}),['Could not download or save the installer.','HTTP 502']],
    [url=>new Response(url===feed?envelope():'private'),['Installer verification failed. Installation cancelled.','']],
  ]) {
    const notices=[];
    const f=await fixture(t,{request,notify:(...args)=>notices.push(args)});
    await f.updater.check(false);
    assert.deepEqual(notices,[]);
    await f.updater.check();
    assert.deepEqual(notices,[expected]);
    assert.deepEqual(f.events,[]);
  }
});

test('manual check during background request gets one result and About retains a safe error until retry',async t=>{
  const notices=[];
  let calls=0;
  const {updater}=await fixture(t,{
    request:async()=>++calls<=2 ? new Response('private',{status:403}) : new Response(envelope({version:'1.3.3'})),
    notify:(...args)=>notices.push(args)
  });
  const background=updater.check(false);
  await updater.check(true);
  await background;
  assert.equal(calls,2);
  assert.deepEqual(notices,[['Cannot reach the update feed. Check network and proxy settings.','HTTP 403']]);
  assert.deepEqual(updater.status().failure,{message:notices[0][0],code:'HTTP 403'});
  await updater.check();
  assert.equal(updater.status().failure,null);
  assert.equal(notices[1][0],'PromeFTP is up to date.');
});

test('unreachable raw feed retries the signed release asset but invalid signatures never retry',async t=>{
  for (const blocked of [true,false]) {
    const urls=[];
    const f=await fixture(t,{request:async url=>{
      urls.push(url);
      if(url===feed){
        if(blocked) throw Error('net::ERR_NAME_NOT_RESOLVED');
        return new Response(envelope().replace('"signature":"','"signature":"AAAA'));
      }
      if(url.endsWith('windows-x64.json')) return new Response(envelope());
      return new Response(file);
    }});
    await f.updater.check();
    if(blocked){
      assert.deepEqual(urls,[feed,'https://github.com/PROMLEE/promeftp/releases/latest/download/windows-x64.json',
        'https://github.com/PROMLEE/promeftp/releases/download/v1.3.4/PromeFTP-1.3.4-windows-x64-setup.exe']);
      assert.deepEqual(f.events,['prompt','install','quit']);
    }else{
      assert.deepEqual(urls,[feed]);
      assert.deepEqual(f.events,['notice']);
    }
  }
});

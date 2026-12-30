const test = require('node:test');
const assert = require('node:assert/strict');
const { otpLabel, importOtp } = require('../src/auth/otp-import.cjs');
const { createNativeOtp, parse } = require('../src/auth/native-otp.cjs');
const { project, apply } = require('../src/sync/portable-settings.cjs');

const key = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const entry = { id: 'work', name:'Office', command: 'otp code pam', prompt: 'OTP:', match:'exact' };
const input = { service:'CI TOTP', account:'pam', code:'287082' };
const deps = { now:()=>59000, confirm:async()=>true, read:async()=>key, seal:async uri=>uri };
test('recognizes otp code label, ignores substitutions, options, multiline commands and shell pipelines', () => {
  for (const cmd of ['otp code pam', '~/.local/bin/otp code "pam"', "/Users/test/.local/bin/otp code 'pam'"]) assert.equal(otpLabel(cmd),'pam');
  for (const cmd of ['otp code -a', 'otp code $USER', 'otp code pam; echo', 'otp code pam\n', 'otp code pam | cat', 'otp add pam']) assert.equal(otpLabel(cmd),'');
});
test('requires confirmation and one exact lookup, keeps read and verification errors private', async () => {
  let reads=0, seals=0;
  const mock={...deps, read:async(s,a)=>{assert.equal(s,input.service);assert.equal(a,input.account);reads++;return key},seal:async()=>{seals++}};
  await assert.rejects(importOtp(entry,input,{...mock,confirm:()=>false}), /cancelled/);
  await assert.rejects(importOtp(entry,{...input,account:'other'},mock),/label/);
  await assert.rejects(importOtp(entry,{...input,service:''},mock),/label/);
  assert.equal(reads,0);
  await assert.rejects(importOtp(entry,{...input,code:'000000'},mock),/does not match/);
  assert.equal(reads,1);
  assert.equal(seals,0);
  await assert.rejects(importOtp(entry,input,{...deps,read:()=>{throw Error(key)}}),e=>!e.message.includes(key));
  await assert.rejects(importOtp(entry,input,{...deps,seal:()=>{throw Error(key)}}),e=>!e.message.includes(key));
  assert.equal(await importOtp(entry,input,deps),parse(key));
});
test('Mac import carries only TOTP through opt-in sync and Windows generates the matching code', async () => {
  const mac={...entry,kind:'totp',command:'',sealed:await importOtp(entry,input,deps)};
  const source={profiles:[],otpCommands:[mac],globalOtpId:entry.id};
  const env={home:'/tmp',selected:['otp','totp'],nativeOtp:{readAsync:async e=>e.sealed}};
  const data=await project(source,env);
  assert.doesNotMatch(JSON.stringify([...data]),/CI TOTP|otp code pam|287082/);
  const nativeOtp=createNativeOtp({isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()});
  const dest={profiles:[]};
  await apply(dest,data,{...env,home:'C:/Users/CI',windows:true,nativeOtp});
  assert.equal(dest.globalOtpId,mac.id);
  assert.equal(nativeOtp.code(dest.otpCommands[0],59000),input.code);
});

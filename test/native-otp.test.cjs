const test = require('node:test');
const assert = require('node:assert/strict');
const { createNativeOtp, parse } = require('../src/auth/native-otp.cjs');
const { project, apply } = require('../src/sync/portable-settings.cjs');
const auth = require('../src/auth/auth-command.cjs');
const seed = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
function device(tag) {
  return createNativeOtp({
    isEncryptionAvailable: () => true,
    encryptString: text => Buffer.from(tag + text),
    decryptString: bytes => {
      assert.ok(bytes.toString().startsWith(tag));
      return bytes.toString().slice(tag.length);
    },
  });
}
test('RFC 6238 at 59 seconds, invalid inputs never echoed', () => {
  const otp = device('mac');
  const sealed = otp.protect('otpauth://totp/user?digits=8&secret=' + seed);
  assert.equal(otp.code({ sealed }, 59000), '94287082');
  assert.equal(otp.code({ sealed: otp.protect(seed.toLowerCase()) }, 59000), '287082');
  for (const input of ['short', 'otpauth://hotp/user?counter=1&secret=' + seed, 'otpauth://totp/user?period=0&secret=' + seed]) {
    assert.throws(() => parse(input), { message:'Invalid TOTP key or URI.' });
  }
});
test('TOTP opt-in, local rewrapping, global agent answer without shell', async () => {
  const mac = device('mac'), win = device('win');
  const item = { id:'a', name:'Example', prompt:'OTP:', kind:'totp', sealed:mac.protect(seed), match:'exact' };
  const source = { profiles:[], otpCommands:[item], globalOtpId:'a' };
  const env = { selected:['otp'], nativeOtp:mac, home:'/tmp' };
  assert.deepEqual([...await project(source, env)].map(([key]) => JSON.parse(key)[0]), ['globalOtpId']);
  env.selected.push('totp');
  const changes = await project(source, env);
  const dest = { profiles:[] };
  await apply(dest, changes, { ...env, nativeOtp:win });
  assert.notEqual(dest.otpCommands[0].sealed, item.sealed);
  assert.deepEqual(await project(dest, { ...env, nativeOtp:win }), changes);
  const agent = auth.agentOtpAdapter({ entries:() => dest.otpCommands, globalId:() => dest.globalOtpId,
    stateFor:auth.createOtpState, runner:entry => () => win.code(entry,59000) });
  let answer;
  const ok = await agent.answer({ prompt:'OTP:', promptId:1, record:{ prompts:new Set([1]), autoAnswered:new Set(), otpAnswers:new Map(), otpRetried:new Set() },
    connection:{ answer:(_, code) => { answer = code; return true; } } });
  assert.equal(ok,true);
  assert.equal(answer,'287082');
});

test('convert literal Mac oathtool from either OS without running a shell, reject mismatches', () => {
  const { conversion, literalTotp } = require('../src/auth/native-otp.cjs');
  const command = "/opt/homebrew/bin/oathtool --totp -b '" + seed + "'";
  assert.equal(conversion({ command }, {}, 59000), parse(seed));
  assert.equal(conversion({ otherCommand:command }, {}, 59000), parse(seed));
  assert.equal(conversion({ command:'helper' }, { seed, currentCode:'287082' }, 59000), parse(seed));
  assert.throws(() => conversion({ command:'helper' }, {seed, currentCode:'999999'},59000));
  assert.throws(() => conversion({ command }, {seed:'JBSWY3DPEHPK3PXP'}));
  for (const bad of [command+'; echo test', command+' | cat', 'oathtool --totp -b $(helper)', 'oathtool -b '+seed]) assert.equal(literalTotp(bad), undefined);
});

const assert = require('node:assert/strict');
const { importOtp } = require('../src/auth/otp-import.cjs');
const { URI } = require('otpauth');
assert.ok(process.platform === 'darwin' && process.env.GITHUB_ACTIONS === 'true');
const fixture = require('../.build/keychain-fixture.node');
async function run() {
  const service = fixture.prepare();
  try {
    const result = await importOtp({command:'otp code pam'}, {service, account:'pam', code:'287082'}, {
      confirm: async item => item.service === service && item.account === 'pam',
      read: fixture.read, now: () => 59000, seal: async uri => URI.parse(uri).generate({timestamp:59000}) === '287082',
    });
    assert.equal(result, true);
    console.log('Mac Keychain synthetic item and TOTP verification passed');
  } finally { fixture.cleanup(); }
}
run().catch(e => { console.error(e.message); process.exitCode = 1; });

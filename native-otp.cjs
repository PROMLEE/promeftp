const { TOTP, URI, Secret } = require('otpauth');

// Keep only generation parameters. Never store an issuer, account label or source URL.
function parse(input) {
  try {
    if (typeof input !== 'string' || input.length > 4096) throw Error();
    const raw = input.trim();
    const uri = /^otpauth:\/\/totp\//i.test(raw);
    const params = uri && new URL(raw).searchParams;
    if (uri && ['secret','algorithm','digits','period'].some(k => params.getAll(k).length > 1)) throw Error();
    const seed = (uri ? params.get('secret') : raw).replace(/\s/g, '').toUpperCase().replace(/=+$/, '');
    if (!/^[A-Z2-7]{16,1024}$/.test(seed)) throw Error();
    const secret = Secret.fromBase32(seed);
    if (secret.base32 !== seed) throw Error();
    const otp = uri ? URI.parse(raw) : new TOTP({ secret });
    if (!(otp instanceof TOTP) || otp.secret.base32 !== seed || !['SHA1','SHA256','SHA512'].includes(otp.algorithm)
      || ![6,8].includes(otp.digits) || ![30,60].includes(otp.period)) throw Error();
    return new TOTP({ secret, algorithm: otp.algorithm, digits: otp.digits, period: otp.period }).toString();
  } catch { throw Error('Invalid TOTP key or URI.'); }
}

function createNativeOtp(storage) {
  function protect(input) {
    const uri = parse(input);
    if (!storage.isEncryptionAvailable()) throw Error('Secure storage unavailable.');
    return storage.encryptString(uri).toString('base64');
  }
  function read(entry) {
    try { return parse(storage.decryptString(Buffer.from(entry.sealed, 'base64'))); }
    catch { throw Error('Cannot open the local TOTP key.'); }
  }
  function code(entry, timestamp = Date.now()) {
    return URI.parse(read(entry)).generate({ timestamp });
  }
  return { protect, read, code };
}
module.exports = { createNativeOtp, parse };

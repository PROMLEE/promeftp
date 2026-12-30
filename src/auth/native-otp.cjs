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
  async function readAsync(entry) {
    if (!storage.decryptStringAsync) return read(entry);
    try { return parse((await storage.decryptStringAsync(Buffer.from(entry.sealed, 'base64'))).result); }
    catch { throw Error('Cannot open the local TOTP key.'); }
  }
  async function codeAsync(entry) { return URI.parse(await readAsync(entry)).generate(); }
  return { protect, read, code, readAsync, codeAsync };
}
module.exports = { createNativeOtp, parse };

// Recognize only a literal Base32 argument. No evaluation, substitution or shell execution.
function literalTotp(command) {
  if (typeof command !== 'string' || command.length > 500 || /[\r\n]/.test(command)) return;
  const words = command.trim().split(/[ \t]+/);
  if (!/^(?:\/(?:opt\/homebrew|usr(?:\/local)?)\/bin\/)?oathtool$/.test(words.shift())) return;
  const key = /^(["']?)([a-z2-7]+=*)\1$/i.exec(words.pop() || '');
  if (!key) return;
  let base32 = false, algorithm, digits = '6', period = '30';
  while (words.length) {
    const flag = words.shift();
    if (flag === '-b' || flag === '--base32') base32 = true;
    else if (/^--totp(?:=sha(?:1|256|512))?$/i.test(flag) && !algorithm) algorithm = flag.split('=')[1]?.toUpperCase() || 'SHA1';
    else if (flag === '-d' || flag === '--digits') digits = words.shift();
    else if (flag.startsWith('--digits=')) digits = flag.slice(9);
    else if (flag === '-s' || flag === '--time-step-size') period = words.shift();
    else if (flag.startsWith('--time-step-size=')) period = flag.split('=')[1];
    else return;
  }
  if (!base32 || !algorithm || !/^[68]$/.test(digits) || !/^(30|60)s?$/.test(period)) return;
  try { return parse('otpauth://totp/OTP?secret=' + key[2] + '&algorithm=' + algorithm + '&digits=' + digits + '&period=' + parseInt(period, 10)); }
  catch { return; }
}

function conversion(entry, input, timestamp = Date.now()) {
  const original = literalTotp(entry.command) || literalTotp(entry.otherCommand);
  if (!original && !input.seed) throw Error('Enter the original TOTP key or URI and a current code.');
  const uri = input.seed ? parse(input.seed) : original;
  const code = URI.parse(uri).generate({ timestamp });
  if (original ? original !== uri || URI.parse(original).generate({ timestamp }) !== code : code !== input.currentCode)
    throw Error('The original OTP does not match. Check the key and time.');
  return uri;
}
module.exports.literalTotp = literalTotp;
module.exports.conversion = conversion;

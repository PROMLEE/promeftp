// Import only an explicitly selected OTP entry. Never run the command or enumerate the Keychain.
const { URI } = require('otpauth');
const { parse } = require('./native-otp.cjs');

function otpLabel(command) {
  if (typeof command !== 'string' || command.length > 500 || /[\r\n]/.test(command)) return '';
  return /^(?:(?:~|\/Users\/[\w.-]+)\/\.local\/bin\/)?otp[ \t]+code[ \t]+(["']?)([a-zA-Z0-9_][a-zA-Z0-9_.@+-]{0,99})\1$/.exec(command.trim())?.[2] || '';
}

async function importOtp(entry, input, { confirm, read, seal, now = Date.now }) {
  const label = otpLabel(entry?.command);
  const service = input?.service?.trim?.(), account = input?.account?.trim?.();
  if (!label || entry.kind === 'totp' || ![service, account].every(x => typeof x === 'string' && x.length && x.length <= 200 && !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(x))
    || !(service.includes(label) || account.includes(label)) || !/^(?:\d{6}|\d{8})$/.test(input?.code || ''))
    throw Error('Check the service, account and current OTP. The label must appear in the service or account.');
  const started = now();
  if (!await confirm({ label, service, account })) throw Error('Import cancelled.');
  let uri;
  try { uri = parse(await read(service, account)); }
  catch { throw Error('Cannot read this TOTP item. Check the service, account and Keychain access.'); }
  const otp = URI.parse(uri);
  if (now() - started > 60000 || otp.generate({timestamp:started}) !== input.code)
    throw Error('The original OTP does not match. Check the key and time.');
  try { return await seal(uri); }
  catch { throw Error('Cannot protect the TOTP key on this Mac.'); }
}
module.exports = { otpLabel, importOtp };

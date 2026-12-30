// The PAM sequence can start again after a refused reused OTP code: the connection's answered set is cleared once, the
// entry becomes 'rejected', and a connection that closes before ready refuses its reused code too. Pure logic, no SSH.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createOtpState, answerQuestion, restartAfterRefusal, refusedBeforeReady } = require('../src/auth/auth-command.cjs');

function connection(record) {
  return {
    sent: [],
    answer(promptId, code) { this.sent.push(code); record.prompts.delete(promptId); return true; },
  };
}

// A connection after a password and a choice were answered by saved answers or rules, and OTP got a reused code.
function connectionWithReusedOtp(reused = true) {
  const record = {
    prompts: new Map(), autoAnswered: new Set(['Password:', 'Choose 1 or 2:']), otpAnswers: new Map([
      ['Verification code:', { entryId: 'e', reused }],
    ]), otpRetried: new Set(), otpRestarted: false, ready: false,
  };
  record.autoAnswered.add('Verification code:');
  return record;
}

test('a question answered earlier that comes back before ready restarts the sequence once, and the entry becomes rejected', () => {
  const states = new Map([['e', createOtpState()]]);
  const stateFor = id => states.get(id);
  const record = connectionWithReusedOtp();
  assert.equal(restartAfterRefusal(record, 'Password:', stateFor), true);
  assert.equal(states.get('e').mode, 'rejected');
  assert.equal(record.autoAnswered.size, 0, 'the answered set is cleared');
  assert.equal(record.otpRestarted, true);
  // The second repeat does not restart again: it goes to the user as before.
  record.autoAnswered.add('Password:');
  assert.equal(restartAfterRefusal(record, 'Password:', stateFor), false);
  assert.equal(record.autoAnswered.has('Password:'), true);
});

test('after the restart the OTP question is answered with a fresh code, not the reused one', async () => {
  const states = new Map([['e', createOtpState()]]);
  const stateFor = id => states.get(id);
  const record = connectionWithReusedOtp();
  states.get('e').used.push({ code: '111111', at: 0 });
  restartAfterRefusal(record, 'Password:', stateFor);
  const conn = connection(record);
  record.prompts.set('otp', null);
  // Rejected mode: the first run gives the used code, the second gives a fresh one after one poll.
  const outputs = ['111111\n', '222222\n'];
  let runs = 0;
  let clock = 0;
  const result = await answerQuestion({
    state: states.get('e'), record, question: 'Verification code:', promptId: 'otp', entryId: 'e', connection: conn,
    command: 'otp', run: async () => outputs[runs++], now: () => clock, sleep: async ms => { clock += ms; },
  });
  assert.equal(result.ok, true);
  assert.equal(result.code, '222222');
  assert.deepEqual(conn.sent, ['222222']);
});

test('a connection whose OTP code was fresh never gets the restart', () => {
  const states = new Map([['e', createOtpState()]]);
  const stateFor = id => states.get(id);
  const record = connectionWithReusedOtp(false);
  assert.equal(restartAfterRefusal(record, 'Password:', stateFor), false);
  assert.equal(record.autoAnswered.has('Password:'), true, 'the answered set is kept');
  assert.equal(record.otpRestarted, false);
  assert.equal(states.get('e').mode, 'unknown', 'a fresh code leaves the entry alone');
  // The OTP question stays answered, so its repeat goes to the user (no retry for a fresh code).
  assert.equal(record.autoAnswered.has('Verification code:'), true);
});

test('no restart once the connection is ready, or when the question was not answered before', () => {
  const states = new Map([['e', createOtpState()]]);
  const stateFor = id => states.get(id);
  const ready = connectionWithReusedOtp();
  ready.ready = true;
  assert.equal(restartAfterRefusal(ready, 'Password:', stateFor), false);
  assert.equal(states.get('e').mode, 'unknown');
  const fresh = connectionWithReusedOtp();
  assert.equal(restartAfterRefusal(fresh, 'Never answered:', stateFor), false);
  const none = { ...connectionWithReusedOtp(), otpAnswers: new Map() };
  assert.equal(restartAfterRefusal(none, 'Password:', stateFor), false, 'no reused answer, no restart');
});

test('a reused connection that closes before ready marks its entry rejected; a ready or fresh one does not', () => {
  const states = new Map([['e', createOtpState()]]);
  const stateFor = id => states.get(id);
  refusedBeforeReady(connectionWithReusedOtp(false), stateFor);
  assert.equal(states.get('e').mode, 'unknown', 'a fresh code that closes is not a refusal');
  refusedBeforeReady(connectionWithReusedOtp(true), stateFor);
  assert.equal(states.get('e').mode, 'rejected');
  const other = createOtpState();
  const ok = connectionWithReusedOtp(true);
  ok.ready = true;
  states.set('f', other);
  ok.otpAnswers.set('Verification code:', { entryId: 'f', reused: true });
  refusedBeforeReady(ok, stateFor);
  assert.equal(other.mode, 'unknown', 'a ready connection proved reuse works');
});

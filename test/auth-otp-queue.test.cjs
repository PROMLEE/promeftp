// OTP answers for many prompts at once: one queue per entry, reuse learned per entry, and the rejected-reuse retry.
// A fake clock (codes change every 30 s), a fake server and fake connections. No shell, no SSH, no Electron.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createOtpState, answerQuestion, learnAllowed, POLL_MS, MAX_WAIT_MS, USED_MS } = require('../src/auth/auth-command.cjs');

const PERIOD = 30_000;
const codeAt = ms => String(100_000 + Math.floor(ms / PERIOD));

// Virtual time. sleep() parks a timer; until() moves the clock to the next timer when nothing else can run.
function world() {
  let current = 0;
  const timers = [];
  const w = {
    now: () => current,
    sleep: ms => new Promise(resolve => timers.push({ at: current + ms, resolve })),
    async until(done) {
      for (let steps = 0; !done(); steps++) {
        assert.ok(steps < 100_000, 'the scenario did not finish');
        await new Promise(resolve => setImmediate(resolve));
        if (done() || timers.length === 0) continue;
        timers.sort((a, b) => a.at - b.at);
        const next = timers.shift();
        current = next.at;
        next.resolve();
      }
    },
  };
  return w;
}

// Runs the clock until the promise settles, then returns its value.
async function settle(w, promise) {
  let done = false;
  promise.then(() => { done = true; }, () => { done = true; });
  await w.until(() => done);
  return promise;
}

// The server accepts a code once (strict), or any code (reuse). `refuse` makes it refuse every answer after the first.
function server({ reuse = false, refuseAfterFirst = false } = {}) {
  const accepted = [];
  let answers = 0;
  return {
    accepted,
    accept(code) {
      answers += 1;
      if (refuseAfterFirst && answers > 1) return false;
      if (!reuse && accepted.includes(code)) return false;
      accepted.push(code);
      return true;
    },
  };
}

// One tab (a connection with its own record, as in main.cjs). A refused answer makes the server ask the same question
// again on this connection, which is what the real connection does.
function tab(name, { world: w, server: srv, state, run = async () => `${codeAt(w.now())}\n`, command = 'otp code pam' }) {
  const record = { prompts: new Map(), autoAnswered: new Set(), otpAnswers: new Map(), otpRetried: new Set() };
  const sent = [];
  const events = [];
  let refused = false;
  let closed = false;
  const connection = {
    answer(promptId, code) {
      sent.push(code);
      refused = !srv.accept(code);
      return true;
    },
  };
  const outcomes = [];
  async function ask(promptId) {
    record.prompts.set(promptId, null);
    refused = false;
    return answerQuestion({
      state, record, question: 'Verification code:', promptId, entryId: 'e', connection, command,
      isCurrent: () => true, run, now: w.now, sleep: w.sleep,
      onQueued: ahead => events.push(['queued', ahead, w.now()]),
      onWait: () => events.push(['wait', w.now()]),
    });
  }
  return {
    name, sent, events, outcomes,
    get refused() { return refused; },
    close() { closed = true; record.prompts.clear(); },
    get closed() { return closed; },
    // Asks, and asks again while the server refuses the answer (at most the retry the code allows).
    async session(promptId = 'p') {
      for (let round = 0; round < 3; round++) {
        const result = await ask(promptId);
        outcomes.push(result);
        if (!result.ok || !refused) return result;
      }
      return outcomes.at(-1);
    },
  };
}

test('5 concurrent prompts, server accepts reuse: all answered with the same code at once, no waits, command run at most 5 times', async () => {
  const w = world();
  const state = createOtpState();
  const srv = server({ reuse: true });
  let runs = 0;
  const run = async () => { runs += 1; return `${codeAt(w.now())}\n`; };
  const tabs = Array.from({ length: 5 }, (_, i) => tab(`t${i + 1}`, { world: w, server: srv, state, run }));
  const results = [];
  for (const t of tabs) results.push(t.session());
  await w.until(() => results.every(() => true) && tabs.every(t => t.sent.length === 1));
  const outcomes = await Promise.all(results);
  assert.ok(outcomes.every(result => result.ok), JSON.stringify(outcomes));
  assert.deepEqual([...new Set(tabs.map(t => t.sent[0]))], [codeAt(0)], 'every tab got the same code');
  assert.equal(w.now(), 0, 'nobody waited');
  assert.ok(tabs.every(t => t.events.length === 0), 'no wait or queue message');
  assert.ok(runs <= 5, `ran ${runs} times`);
  assert.equal(state.mode, 'unknown', 'reuse is learned only when a reused code reaches the connected state');
});

test('5 concurrent prompts, server refuses reuse: the first is answered, the others are re-asked, the entry becomes rejected, each gets one fresh code in turn', async () => {
  const w = world();
  const state = createOtpState();
  const srv = server();
  const tabs = Array.from({ length: 5 }, (_, i) => tab(`t${i + 1}`, { world: w, server: srv, state }));
  const sessions = tabs.map(t => t.session());
  let finished = 0;
  for (const p of sessions) p.then(() => { finished += 1; });
  await w.until(() => finished === 5);
  const outcomes = await Promise.all(sessions);
  assert.ok(outcomes.every(result => result.ok), `a prompt fell to the user: ${JSON.stringify(outcomes.map(r => r.reason))}`);
  assert.equal(state.mode, 'rejected');
  assert.equal(new Set(srv.accepted).size, 5, 'five distinct accepted codes');
  for (const t of tabs) assert.ok(t.outcomes.length <= 2, `${t.name} asked more than once more`);
  // Tabs 2 and 3 were answered before the entry switched; tabs 4 and 5 started after the switch and asked for fresh codes.
  assert.deepEqual(tabs.map(t => t.sent[0]), [codeAt(0), codeAt(0), codeAt(0), codeAt(30_000), codeAt(60_000)]);
  assert.ok(w.now() <= 130_000 && w.now() >= 90_000, `total wait ${w.now()} ms`);
});

test('a fresh code that comes back refused falls to the user with no retry', async () => {
  const w = world();
  const state = createOtpState();
  const srv = server({ refuseAfterFirst: true });
  let runs = 0;
  const run = async () => { runs += 1; return `${codeAt(w.now())}\n`; };
  const first = tab('t1', { world: w, server: srv, state, run });
  const result = await settle(w, first.session());
  assert.ok(result.ok);
  assert.equal(first.sent.length, 1);
  const second = tab('t2', { world: w, server: srv, state, run });
  // t2 answers with the reused code of t1 first (refused), then gets one fresh retry, which the server refuses too:
  // the question goes to the user. The retry is the only one this connection gets.
  const outcome = await settle(w, second.session());
  assert.equal(outcome.reason, 'repeated', JSON.stringify(outcome));
  assert.equal(second.sent.length, 2, 'one retry only');
  // A fresh answer followed by a re-ask (no reuse) does not retry at all.
  const srvStrict = server({ refuseAfterFirst: true });
  srvStrict.accept('000000'); // the server's first answer is spent, so this tab's first answer is refused
  // A fresh code (not reused) that the server refuses: no retry.
  const state2 = createOtpState();
  const solo = tab('solo', { world: w, server: srvStrict, state: state2, run });
  const soloResult = await settle(w, solo.session());
  assert.equal(soloResult.reason, 'repeated');
  assert.equal(solo.sent.length, 1, 'no retry for a code that was not reused');
  assert.equal(state2.mode, 'unknown');
});

test('a closed tab that is still queued does not block the next tab', async () => {
  const w = world();
  const state = createOtpState();
  state.mode = 'rejected';
  state.used.push({ code: codeAt(0), at: 0 }); // another connection used the current code
  const srv = server();
  const first = tab('t1', { world: w, server: srv, state });
  const queued = tab('t2', { world: w, server: srv, state });
  const next = tab('t3', { world: w, server: srv, state });
  const p1 = first.session();
  const p2 = queued.session();
  const p3 = next.session();
  queued.close();
  let done = 0;
  for (const p of [p1, p2, p3]) p.then(() => { done += 1; });
  await w.until(() => done === 3);
  assert.equal((await p2).reason, 'cancelled');
  assert.equal(queued.sent.length, 0, 'the closed tab never sent a code');
  assert.ok((await p3).ok, 'the next tab was answered');
  assert.ok(w.now() <= 2 * PERIOD + POLL_MS, `waited ${w.now()} ms`);
});

test('a closed tab that is polling for a new code leaves the queue at once', async () => {
  const w = world();
  const state = createOtpState();
  state.mode = 'rejected';
  state.used.push({ code: codeAt(0), at: 0 });
  const srv = server();
  const polling = tab('t1', { world: w, server: srv, state });
  const next = tab('t2', { world: w, server: srv, state });
  const p1 = polling.session();
  const p2 = next.session();
  await w.until(() => polling.events.length > 0);
  polling.close();
  const r1 = await settle(w, p1);
  assert.equal(r1.reason, 'cancelled');
  assert.ok(w.now() <= 12_000, `kept polling until ${w.now()} ms`);
  const r2 = await settle(w, p2);
  assert.ok(r2.ok, JSON.stringify(r2));
  assert.equal(r2.code, codeAt(30_000), 'the next tab got the next period code');
  assert.ok(w.now() <= 35_000, `the next tab waited ${w.now()} ms`);
  assert.equal(MAX_WAIT_MS, 35_000);
});

test('concurrent calls never send the same code twice in rejected mode, and report their place in the queue', async () => {
  const w = world();
  const state = createOtpState();
  state.mode = 'rejected';
  const srv = server();
  const tabs = Array.from({ length: 5 }, (_, i) => tab(`t${i + 1}`, { world: w, server: srv, state }));
  const sessions = tabs.map(t => t.session());
  let finished = 0;
  for (const p of sessions) p.then(() => { finished += 1; });
  await w.until(() => finished === 5);
  const outcomes = await Promise.all(sessions);
  assert.ok(outcomes.every(result => result.ok));
  const all = tabs.flatMap(t => t.sent);
  assert.equal(new Set(all).size, all.length, `a code was sent twice: ${all}`);
  const aheads = tabs.flatMap(t => t.events.filter(e => e[0] === 'queued').map(e => e[1])).sort();
  assert.deepEqual(aheads, [1, 2, 3, 4]);
  assert.ok(w.now() <= 4 * PERIOD + POLL_MS, `took ${w.now()} ms`);
});

test('learning: a reused code that reaches the connected state marks the entry allowed; never from rejected', () => {
  const state = createOtpState();
  learnAllowed(state, false);
  assert.equal(state.mode, 'unknown', 'a fresh code teaches nothing');
  learnAllowed(state, true);
  assert.equal(state.mode, 'allowed');
  const other = createOtpState();
  other.mode = 'rejected';
  learnAllowed(other, true);
  assert.equal(other.mode, 'rejected');
});

test('the used-code memory keeps codes for 90 s only', async () => {
  const w = world();
  const state = createOtpState();
  state.used.push({ code: '999999', at: 0 });
  const reused = tab('t1', { world: w, server: server({ reuse: true }), state, run: async () => '999999\n' });
  const r1 = await settle(w, reused.session());
  assert.ok(r1.ok && r1.reused === true, 'a code used within 90 s is reused');
  // Move the clock past the window, then a code used at time 0 is no longer recent.
  await settle(w, w.sleep(USED_MS));
  const expiredState = createOtpState();
  expiredState.used.push({ code: '888888', at: 0 });
  const late = tab('t2', { world: w, server: server({ reuse: true }), state: expiredState, run: async () => '888888\n' });
  const r2 = await settle(w, late.session());
  assert.ok(r2.ok && r2.reused === false, 'a code older than 90 s is fresh');
});

test('the retry happens once per connection: a second refusal of the fresh code goes to the user', async () => {
  const w = world();
  const state = createOtpState();
  const srv = server({ refuseAfterFirst: true });
  const first = tab('t1', { world: w, server: srv, state });
  assert.ok((await settle(w, first.session())).ok);
  const second = tab('t2', { world: w, server: srv, state });
  const result = await settle(w, second.session());
  assert.equal(result.reason, 'repeated');
  assert.equal(second.sent.length, 2);
  assert.equal(state.mode, 'rejected');
});

test('an unchanged code in rejected mode gives up within the wait limit and does not answer again', async () => {
  const w = world();
  const state = createOtpState();
  state.mode = 'rejected';
  state.used.push({ code: codeAt(0), at: 0 });
  const stuck = tab('t1', { world: w, server: server(), state, run: async () => `${codeAt(0)}\n` });
  const result = await settle(w, stuck.session());
  assert.equal(result.reason, 'unchanged');
  assert.equal(stuck.sent.length, 0);
  assert.ok(w.now() <= MAX_WAIT_MS, `waited ${w.now()} ms`);
  assert.ok(POLL_MS > 0);
});

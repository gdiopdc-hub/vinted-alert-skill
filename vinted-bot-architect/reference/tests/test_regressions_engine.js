"use strict";
/* Regression tests for the ENGINE: one test per bug found in the blind rounds (aveugle-moteur-1 ... 7).

Each test is named "rN <what>", N = the round that found the bug; its comment says the bug in one sentence.
Everything is offline: fake sources, fake notifiers, fake clocks, temporary folders. Nothing reaches Vinted or Discord.
Works in a bot that has only the architect files and in a full bot (the /try tests need main.try_filter and
discord_alerts, and are skipped without them).
*/
const { describe, test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const main = require("../main");
const memory_module = require("../memory");
const { FilterFile } = require("../filters");
const { Engine } = main;
const { Memory, read_json, write_atomic, sleep, TimeoutError } = memory_module;
const { Dispatcher, Notifier } = require("../notifiers");
const { Pacer } = require("../pacing");
const { Source, Throttled } = require("../sources");

let HAS_TRY = false;
try {
  require("../discord_alerts");                // alerts part: /try builds its cards with it
  HAS_TRY = typeof main.try_filter === "function";
} catch (e) {
  if (e.code !== "MODULE_NOT_FOUND") throw e;
}
const NEEDS_TRY = HAS_TRY ? {} : { skip: "needs /try (alerts part)" };

let BUMP = 0;

function item(i, price = 50, title = "Arc'teryx jacket") {
  return { id: i, title, brand: "Arc'teryx", price, size: "M", url: "" };
}

function flt(name, extra = {}) {
  return { search: name, brand: "Arc'teryx", max_price: 80, channel: name, ...extra };
}

class ConnectionError extends Error {
  constructor(m) { super(m); this.name = "ConnectionError"; }
}

class Event {
  /* Like asyncio.Event: wait() ends once set() is called. */
  constructor() {
    this.is_set = false;
    this.waiters = [];
  }

  set() {
    this.is_set = true;
    for (const w of this.waiters.splice(0)) w(true);
  }

  wait() {
    return this.is_set ? Promise.resolve(true) : new Promise((resolve) => this.waiters.push(resolve));
  }
}

class Src extends Source {
  /* answers[search text] = list of listings, or an error to throw. delay[search text] = real seconds. */
  constructor(t) {
    super();
    this.test = t;
    this.answers = {};
    this.delay = {};
    this.asked = [];
    this.asked_at = [];
    this.price_applied = false;               // true: Vinted keeps only the filter's price range
  }

  async search(f) {
    const s = f.search;
    this.asked.push(s);
    this.asked_at.push([s, this.test.now[0]]);
    if (this.delay[s]) await sleep(this.delay[s]);
    let a = s in this.answers ? this.answers[s] : [];
    if (a instanceof Error) throw a;
    a = a.map((i) => ({ ...i }));
    if (this.price_applied) a = a.filter((i) => i.price <= ("max_price" in f ? f.max_price : 1e9));
    return a;
  }
}

class SharedSrc extends Src {
  /* A source whose filters share requests: share_key(f) says which. */
  constructor(t, keys) {
    super(t);
    this.keys = keys;
  }

  share_key(f) {
    return f.search in this.keys ? this.keys[f.search] : f.search;
  }
}

class Recorder extends Notifier {
  constructor(fail = false) {
    super();
    this.sent = [];
    this.cards = [];
    this.fail = fail;
    this.gate = null;
  }

  async send(channel, name, listing) {
    if (this.gate !== null) await this.gate.wait();
    if (this.fail) throw new Error("Discord down");
    this.sent.push([name, listing.id]);
    this.cards.push({ ...listing });
  }
}

class FakeBuyer {
  handle() {
    return "off";
  }
}

class FakePacer {
  /* No real pacing: wait() jumps the fake clock to the end of any pause, and calls on_wait first. */
  constructor(now) {
    this.now = now;
    this.pause_until = 0.0;
    this.refusals = 0;
    this.strikes = 0;
    this.next_slot = 0.0;
    this.on_wait = null;
    this.waits = 0;
  }

  delay() {
    return Math.max(0.0, this.pause_until - this.now[0]);
  }

  async wait() {
    this.waits += 1;
    if (this.on_wait) this.on_wait();
    if (this.pause_until > this.now[0]) this.now[0] = this.pause_until;
  }

  throttled(retry_after = null) {
    this.refusals += 1;
    const d = Math.max(30, retry_after || 0);
    this.pause_until = this.now[0] + d;
    return d;
  }

  failed() {
    this.pause_until = this.now[0] + 30;
    return 30;
  }

  success() {
    this.refusals = 0;
  }

  state() {
    return this.refusals ? [this.pause_until, this.refusals] : [0, 0];
  }

  resume(state) {
    return 0;
  }

  charge(extra) {}

  interval() {
    return 0.0;
  }
}

class CountingMemory extends Memory {
  static saves = 0;

  save() {
    CountingMemory.saves += 1;
    super.save();
  }
}

async function drain(e) {
  /* Wait until every alert chain (live source) has finished. */
  for (let k = 0; k < 100; k++) {
    const chains = Object.values(e.chains || {});
    if (!chains.length) return;
    await Promise.allSettled(chains);
  }
}

class Base {
  setUp() {
    this.dir = fs.mkdtempSync(path.join(os.tmpdir(), "bot-test-"));
    this.data = path.join(this.dir, "data");
    this.filters_path = path.join(this.dir, "filters.json");
    this.now = [1_000_000.0];
    this.logs = [];
    this.on_sleep = null;
    this.source = null;
    this.write_filters({ a: flt("a") });
  }

  tearDown() {
    fs.rmSync(this.dir, { recursive: true, force: true });
  }

  clock() {
    return this.now[0];
  }

  async sleep(seconds) {                       // the real Pacer's sleep: moves the fake clock
    this.now[0] += Math.max(0, seconds);
    if (this.on_sleep) this.on_sleep();
  }

  write_filters(data) {
    fs.writeFileSync(this.filters_path, typeof data === "string" ? data : JSON.stringify(data), "utf8");
    const st = fs.statSync(this.filters_path);
    fs.utimesSync(this.filters_path, st.atimeMs / 1000, st.mtimeMs / 1000 + 10 * ++BUMP);   // always a new mtime
  }

  real_pacer() {
    return new Pacer(0, 0, 0, 0, { clock: () => this.clock(), sleep: (s) => this.sleep(s) });
  }

  engine({ source = null, notifier = null, pacer = null, memory = null, busy_first = false, resume_after_min = 5 } = {}) {
    this.source = source || this.source || new Src(this);
    this.notifier = notifier || new Recorder();
    const log = (m) => this.logs.push(m);
    const e = new Engine(new FilterFile(this.filters_path, { log }), memory || new Memory(this.data), this.source,
      new Dispatcher(this.notifier, { log }), pacer || this.real_pacer(), new FakeBuyer(),
      { resume_after_min, clock: () => this.clock(), log, busy_first });
    e.start();
    return e;
  }

  async run_pass(e) {
    await e.run_pass();
  }

  alerted(name = "a") {
    return this.notifier.sent.filter(([n]) => n === name).map(([, i]) => i);
  }
}

function suite(name, body) {
  describe(name, () => {
    const t = new Base();
    beforeEach(() => t.setUp());
    afterEach(() => t.tearDown());
    body(t);
  });
}

const range = (from, to) => {                   // from, from - 1, ... down to (and without) to
  const out = [];
  for (let i = from; i > to; i--) out.push(i);
  return out;
};

// ----------------------------------------------------------------------------------------------- round 1
suite("TestRound1", (t) => {
  test("r1 budget left by a busy search goes to the calm ones", () => {
    /* A busy search capped at BUSY_EVERY kept its whole share, so the calm searches were looked at less often and half the budget was wasted. */
    t.write_filters(Object.fromEntries(["levis", "denim", "knit"].map((n) => [n, flt(n)])));
    const e = t.engine();
    e.pacer = { interval: () => 0.125 };          // 8 requests a second
    e.activity = { knit: new Array(50).fill(t.now[0]) };
    const every = Object.fromEntries(["levis", "denim", "knit"].map((n) => [n, e._every(n)]));
    assert.ok(every.levis <= 0.6, JSON.stringify(every));
    assert.ok(every.denim <= 0.6, JSON.stringify(every));
    assert.ok(Object.values(every).reduce((s, v) => s + 1 / v, 0) >= 0.75 * 0.9 * 8, JSON.stringify(every));
  });

  test("r1 a filter reset while its alerts are sent drops the old answer", async () => {
    /* A filter changed while its alert chain was still running had its memory re-created by that old chain, so its next answer alerted old listings. */
    const e = t.engine();
    e.wait_alerts = false;                        // real Vinted: alerts run while the next searches leave
    t.source.answers.a = [item(5), item(4)];
    await e.run_pass();
    await drain(e);
    t.notifier.gate = new Event();                // Discord is slow
    t.source.answers.a = [item(7), item(6), item(5), item(4)];
    await e.run_pass();
    await sleep(0.01);
    t.write_filters({ a: flt("a", { max_price: 60 }) });   // /price while the chain is sending
    e._reload();
    t.notifier.gate.set();
    await drain(e);
    t.notifier.gate = null;
    t.source.answers.a = [7, 6, 5, 4, 3, 2, 1].map((i) => item(i));
    await e.run_pass();
    await drain(e);
    assert.deepEqual(t.alerted().filter((i) => i !== 6), []);   // 6 was already on its way: nothing else
  });

  test("r1 an answer sent before a sleep keeps the silent turn", async () => {
    /* An answer whose request left before a computer sleep used up the silent turn, so the next answer alerted the whole night's backlog. */
    t.write_filters({ a: flt("a"), b: flt("b") });
    const pacer = new FakePacer(t.now);
    const e = t.engine({ pacer });
    t.source.answers = { a: [item(1)], b: [item(501)] };
    await t.run_pass(e);                          // first pass: memorized
    t.source.delay.a = 0.02;                      // a's answer is still on its way...
    const calls = [];
    pacer.on_wait = () => {
      calls.push(1);
      if (calls.length === 2) t.now[0] += 7200;   // ...while b waits its turn, the laptop sleeps 2 h
    };
    await t.run_pass(e);
    pacer.on_wait = null;
    t.source.delay = {};
    t.source.answers.a = [...range(107, 99).map((i) => item(i)), item(1)];   // the night's backlog
    await t.run_pass(e);
    assert.deepEqual(t.alerted("a"), []);
  });

  test("r1 a failed alert is sent once back even off the page", async () => {
    /* An alert that failed (Discord down) was lost for good once its listing slid out of the newest page. */
    const e = t.engine({ notifier: new Recorder(true) });
    t.source.answers.a = [item(1)];
    await t.run_pass(e);
    t.source.answers.a = [item(2), item(1)];
    await t.run_pass(e);                          // Discord down: 2 fails
    t.source.answers.a = range(40, 19).map((i) => item(i));   // 2 has left the page
    t.notifier.fail = false;
    await t.run_pass(e);
    assert.ok(t.alerted().includes(2));
  });

  test("r1 an answer used after a refusal never clears it", async () => {
    /* A search that left before a 429 and answered OK afterwards reset the refusal count and cleared the saved pause. */
    t.write_filters({ a: flt("a"), b: flt("b") });
    const e = t.engine();
    t.source.answers = { a: new Throttled(600), b: [] };
    t.source.delay = { a: 0.005, b: 0.02 };       // a's refusal comes back first, b answers OK after it
    await t.run_pass(e);
    assert.equal(e.pacer.refusals, 1);
    assert.ok(e.memory.pause[0] > t.now[0] + 500);
  });

  test("r1 no search leaves after a refusal behind a slow answer", async () => {
    /* Only the oldest search in flight was checked, so after a 429 sitting behind a slow answer the bot kept sending searches into the refusal. */
    const names = Array.from({ length: 12 }, (_, i) => `f${i}`);
    t.write_filters(Object.fromEntries(names.map((n) => [n, flt(n)])));
    const e = t.engine();
    t.source.answers = Object.fromEntries(names.map((n) => [n, []]));
    t.source.answers.f1 = new Throttled(null);
    t.source.delay.f0 = 0.05;                     // a slow answer at the head
    await t.run_pass(e);
    assert.deepEqual(t.source.asked, ["f0", "f1"]);
  });

  test("r1 filters sharing one request are due together", async () => {
    /* With BUSY_FIRST, two filters sharing one request drifted a few ms apart and each sent the shared search on its own. */
    t.write_filters({ x: flt("lacoste polo"), y: flt("lacoste pull") });
    const src = new SharedSrc(t, { "lacoste polo": "lacoste", "lacoste pull": "lacoste" });
    const e = t.engine({ source: src, busy_first: true });
    await t.run_pass(e);
    e.next_check = { x: t.now[0] - 1, y: t.now[0] + 0.003 };
    src.asked.length = 0;
    await t.run_pass(e);
    assert.deepEqual([...src.asked].sort(), ["lacoste polo", "lacoste pull"]);
  });

  test("r1 a failing alert is reported once", async () => {
    /* (cosmetic) "Could not send ... retried" was printed again for the same listing on every pass while Discord was down. */
    const logs = [];
    const d = new Dispatcher(new Recorder(true), { log: (m) => logs.push(m) });
    const got = [];
    for (let k = 0; k < 3; k++) got.push(await d.deliver("c1", "a", item(1)));
    assert.deepEqual(got, ["failed", "failed", "failed"]);
    assert.equal(logs.length, 1, JSON.stringify(logs));
  });
});

// ----------------------------------------------------------------------------------------------- round 2
suite("TestRound2", (t) => {
  test("r2 a changed shared request memorizes once", async () => {
    /* When a filter's shared request changed (a neighbour paused, a brand group changed), listings that had always been online were alerted as new. */
    const keys = { a: "k1" };
    const src = new SharedSrc(t, keys);
    const e = t.engine({ source: src });
    src.answers.a = [item(1)];
    await t.run_pass(e);
    src.answers.a = [item(2), item(1)];
    await t.run_pass(e);                          // 2 is new: alerted
    keys.a = "k2";                                // its request changes: older listings show up
    src.answers.a = [item(5), item(4), item(3), item(2), item(1)];
    await t.run_pass(e);
    src.answers.a = [item(6), ...src.answers.a];
    await t.run_pass(e);
    assert.deepEqual(t.alerted(), [2, 6]);
  });

  test("r2 an answer queued before a sleep keeps the silent turn", async () => {
    /* An old answer still waiting in the alert chain when a sleep was seen took the silent turn, so the first answer after waking alerted the backlog. */
    const e = t.engine();
    e.wait_alerts = false;
    t.source.answers.a = [item(1)];
    await e.run_pass();
    await drain(e);
    t.notifier.gate = new Event();                // Discord is slow: answers queue up in the chain
    t.source.answers.a = [item(2), item(1)];
    await e.run_pass();
    t.source.answers.a = [item(3), item(2), item(1)];
    await e.run_pass();
    t.now[0] += 7200;                             // the laptop sleeps 2 h, seen now
    e._check_sleep(7200);
    e.ended = t.now[0];
    t.notifier.gate.set();
    await drain(e);
    t.notifier.gate = null;
    t.source.answers.a = range(8, 0).map((i) => item(i));
    await e.run_pass();
    await drain(e);
    assert.deepEqual(t.alerted().filter((i) => i >= 4), []);
  });

  test("r2 an owed alert survives a restart", async () => {
    /* Failed alerts waited in RAM only, so a restart lost them once their listing had left the page. */
    let e = t.engine({ notifier: new Recorder(true) });
    t.source.answers.a = [item(1)];
    await t.run_pass(e);
    t.source.answers.a = [item(2), item(1)];
    await t.run_pass(e);                          // 2 fails: owed
    t.now[0] += 120;                              // restarted 2 min later, Discord back, 2 gone from the page
    t.source.answers.a = range(40, 19).map((i) => item(i));
    e = t.engine({ notifier: new Recorder() });
    await t.run_pass(e);
    assert.ok(t.alerted().includes(2));
  });

  test("r2 an owed alert survives a silent turn", async () => {
    /* The silent pass after a long stop or a sleep dropped (and memorized) the alerts still owed to Discord. */
    let e = t.engine({ notifier: new Recorder(true) });
    t.source.answers.a = [item(1)];
    await t.run_pass(e);
    t.source.answers.a = [item(2), item(1)];
    await t.run_pass(e);                          // 2 fails: owed
    t.now[0] += 600;                              // off 10 min: a silent turn
    e = t.engine({ notifier: new Recorder() });
    await t.run_pass(e);
    await t.run_pass(e);
    assert.ok(t.alerted().includes(2));
  });

  test("r2 one failing search rests alone", async () => {
    /* One search that always failed made the global pacer pause after every pass, slowing every filter to one look per minute. */
    t.write_filters({ bad: flt("bad"), good: flt("good") });
    const pacer = new FakePacer(t.now);
    const e = t.engine({ pacer });
    t.source.answers = { bad: new ConnectionError("strange answer"), good: [item(1)] };
    for (let k = 0; k < 3; k++) await t.run_pass(e);
    const start = t.now[0];
    for (let k = 0; k < 3; k++) await t.run_pass(e);
    assert.ok(t.now[0] - start < 30);             // the good search is not held back
    assert.ok(t.source.asked.filter((s) => s === "good").length >= 4);
  });

  test("r2 a failure used before a refusal keeps vinted's wait", async () => {
    /* A timeout used before a 429 made the refusal "quiet", so Vinted's Retry-After was ignored, not counted and not saved. */
    t.write_filters({ a: flt("a"), b: flt("b") });
    const e = t.engine();
    t.source.answers = { a: new TimeoutError("slow"), b: new Throttled(600) };
    t.source.delay = { a: 0.02, b: 0.04 };
    await t.run_pass(e);
    assert.ok(e.pacer.pause_until - t.now[0] >= 590);
    assert.equal(e.pacer.refusals, 1);
    assert.ok(e.memory.pause[0] > t.now[0]);
  });

  test("r2 a listing on its way is a duplicate only if it went", async () => {
    /* A second filter finding a listing already on its way got "duplicate" and memorized it, even when that first post then failed. */
    class Flaky extends Notifier {
      static calls = 0;

      async send(channel, name, listing) {
        Flaky.calls += 1;
        if (Flaky.calls === 1) {
          await sleep(0.02);
          throw new Error("Discord down");
        }
      }
    }
    const d = new Dispatcher(new Flaky(), { log: () => {} });
    const first = d.deliver("c1", "a", item(3));
    await sleep(0.005);
    const second = await d.deliver("c1", "b", item(3));
    assert.deepEqual([await first, second], ["failed", "sent"]);
  });

  test("r2 quiet passes do not rewrite the memory", async () => {
    /* Every pass, even an empty one, rewrote seen.json and state.json: about 6 file writes a second, forever. */
    CountingMemory.saves = 0;
    const e = t.engine({ memory: new CountingMemory(t.data) });
    t.source.answers.a = [item(1)];
    await t.run_pass(e);
    const before = CountingMemory.saves;
    for (let k = 0; k < 50; k++) {
      t.now[0] += 0.2;
      await t.run_pass(e);
    }
    assert.ok(CountingMemory.saves - before <= 2);
  });
});

// ----------------------------------------------------------------------------------------------- round 3
suite("TestRound3", (t) => {
  test("r3 try follows a change made in filters.json", NEEDS_TRY, async () => {
    /* /try loaded filters.json itself, so the engine never saw a /pause: after /resume the whole backlog was alerted. */
    t.write_filters({ a: flt("a"), b: flt("b") });
    const e = t.engine();
    t.source.answers = { a: [item(1)], b: [] };
    await t.run_pass(e);
    await t.run_pass(e);
    t.write_filters({ a: flt("a", { active: false }), b: flt("b") });     // /pause a
    await main.try_filter(e, "b", "£", { clock: () => t.clock() });       // /try b
    await t.run_pass(e);
    assert.ok(e.memory.needs_first_pass("a"));
    t.write_filters({ a: flt("a"), b: flt("b") });                        // /resume a
    t.source.answers.a = range(15, 0).map((i) => item(i));
    await t.run_pass(e);
    assert.deepEqual(t.alerted("a"), []);
  });

  test("r3 vinted's wait is on disk at once", async () => {
    /* A 429's Retry-After did not mark the memory dirty, so state.json kept "no pause" and a restart asked Vinted again at once. */
    const pacer = new FakePacer(t.now);
    const e = t.engine({ pacer });
    t.source.answers.a = [item(1)];
    await t.run_pass(e);
    t.now[0] += 5;
    t.source.answers.a = new Throttled(3600);
    await t.run_pass(e);
    const pause = (read_json(path.join(t.data, "state.json"), {}) || {}).pause;
    assert.ok(pause[0] > t.now[0] + 3500, JSON.stringify(pause));
    t.source.answers.a = [item(1)];
    await t.run_pass(e);                          // the pause is over and the search answers: cleared on disk too
    assert.deepEqual(read_json(path.join(t.data, "state.json"), {}).pause, [0, 0]);
  });

  test("r3 a resting search does not make the loop spin", () => {
    /* With BUSY_FIRST, a failing search that rests kept an old next_check, so idle() returned 0.05 s and the loop spun 20 times a second. */
    const e = t.engine({ busy_first: true });
    e.next_check = { a: t.now[0] - 5 };
    e.rest = { a: t.now[0] + 120 };
    assert.ok(e.idle() >= 0.9);
  });

  test("r3 an owed alert keeps the time it was found", async () => {
    /* The time an alert first failed was not saved with it, so after a restart the card said "found just now" and the sniper's 30-min rule was lost. */
    let e = t.engine({ notifier: new Recorder(true) });
    t.source.answers.a = [item(1)];
    await t.run_pass(e);
    const found = t.now[0];
    t.source.answers.a = [item(2), item(1)];
    await t.run_pass(e);                          // 2 fails at `found`
    t.now[0] += 120;
    e = t.engine({ notifier: new Recorder() });   // restart 2 min later, Discord back
    await t.run_pass(e);
    const cards = t.notifier.cards.filter((c) => c.id === 2);
    assert.equal(cards.length, 1);
    assert.equal(cards[0].first_failed, found);
  });

  test("r3 memory is not rewritten every two seconds", async () => {
    /* The mid-pass save ignored Memory.dirty and an alert waiting for Discord set it again every pass, so data/ was rewritten every 2 s. */
    CountingMemory.saves = 0;
    const e = t.engine({ memory: new CountingMemory(t.data), notifier: new Recorder(true) });
    t.source.answers.a = [item(1)];
    await t.run_pass(e);
    t.source.answers.a = [item(2), item(1)];      // 2 keeps failing: Discord down all along
    await t.run_pass(e);
    const before = CountingMemory.saves;
    for (let k = 0; k < 100; k++) {
      t.now[0] += 1;
      await t.run_pass(e);
    }
    assert.ok(CountingMemory.saves - before <= 5);
  });
});

// ----------------------------------------------------------------------------------------------- round 4
suite("TestRound4", (t) => {
  test("r4 price changed while a search waits its turn", async () => {
    /* A search that left with the old filter after a /price + /try became the "fresh first pass", so listings online all along were alerted as new. */
    const pacer = new FakePacer(t.now);
    const e = t.engine({ pacer });
    t.source.price_applied = true;
    t.source.answers.a = [item(22, 90), item(21, 70), item(2, 45), item(1, 40)];
    t.write_filters({ a: flt("a", { max_price: 50 }) });
    e._reload();
    await t.run_pass(e);                          // first pass under 50: 1, 2 memorized
    pacer.on_wait = () => {
      pacer.on_wait = null;
      t.write_filters({ a: flt("a", { max_price: 100 }) });   // /price a 100, then /try reloads the engine
      e._reload();
    };
    await t.run_pass(e);
    await t.run_pass(e);
    t.source.answers.a = [item(23, 60), ...t.source.answers.a];
    await t.run_pass(e);
    assert.deepEqual(t.alerted(), [23]);
  });

  test("r4 pause and try while a search waits then resume", async () => {
    /* /pause + /try typed while a search waited its turn let that old search re-create the paused filter's memory, so /resume alerted the backlog. */
    const pacer = new FakePacer(t.now);
    const e = t.engine({ pacer });
    t.source.answers.a = [item(2), item(1)];
    await t.run_pass(e);
    pacer.on_wait = () => {
      pacer.on_wait = null;
      t.write_filters({ a: flt("a", { active: false }) });
      e._reload();
    };
    await t.run_pass(e);
    await t.run_pass(e);
    t.write_filters({ a: flt("a") });             // /resume an hour later
    t.source.answers.a = [item(12), item(11), item(10), item(2), item(1)];
    await t.run_pass(e);
    assert.deepEqual(t.alerted(), []);
  });

  test("r4 try waits out vinted's pause", NEEDS_TRY, async () => {
    /* /try sent a request to Vinted while the bot was honouring Vinted's "slow down" pause. */
    const e = t.engine();
    t.source.answers.a = [item(1)];
    e.pacer.throttled(600);
    const [, cards] = await main.try_filter(e, "a", "£", { clock: () => t.clock() });
    assert.deepEqual(t.source.asked, []);
    assert.deepEqual(cards, []);
  });

  test("r4 a quiet bot keeps state.json fresh", async () => {
    /* With dirty-only saves, a quiet bot's last_loop on disk was up to a minute old, so a short stop was measured as a long one and its listings memorized. */
    const e = t.engine();
    t.source.answers.a = [item(1)];
    await t.run_pass(e);
    for (let k = 0; k < 28; k++) {
      t.now[0] += 2;
      await t.run_pass(e);
    }
    const state = read_json(path.join(t.data, "state.json"), {});
    const last = "last_loop" in state ? state.last_loop : 0;
    assert.ok(t.now[0] - last <= 12);
  });
});

// ----------------------------------------------------------------------------------------------- round 5
suite("TestRound5", (t) => {
  test("r5 state.json kept fresh during a long pause", async () => {
    /* state.json was not written while the pass sat in a long Vinted pause, so a restart during it was taken for a long stop. */
    const e = t.engine();
    t.source.answers.a = [item(1)];
    await t.run_pass(e);
    const ages = [];
    const state = path.join(t.data, "state.json");
    t.on_sleep = () => {
      const s = read_json(state, {});
      ages.push(t.now[0] - ("last_loop" in s ? s.last_loop : 0));
    };
    e.pacer.pause_until = t.now[0] + 300;         // Vinted asked for 5 min
    await t.run_pass(e);
    assert.ok(ages.length > 0);
    assert.ok(Math.max(...ages) <= 15, JSON.stringify(ages));
  });

  test("r5 a damaged state.json memorizes instead of alerting", async () => {
    /* An empty or torn state.json next to a good seen.json was read as a fresh install, so a long stop's backlog was alerted (and writes were not fsynced). */
    const real = fs.fsyncSync;
    let called = false;
    fs.fsyncSync = (...a) => {
      called = true;
      return real(...a);
    };
    try {
      write_atomic(path.join(t.dir, "x.json"), { x: 1 });
      assert.ok(called);
    } finally {
      fs.fsyncSync = real;
    }
    let e = t.engine();
    t.source.answers.a = [item(1)];
    await t.run_pass(e);
    fs.writeFileSync(path.join(t.data, "state.json"), "");   // power cut: state.json empty, seen.json fine
    t.now[0] += 3 * 3600;
    e = t.engine();
    t.source.answers.a = range(6, 0).map((i) => item(i));
    await t.run_pass(e);
    assert.deepEqual(t.alerted(), []);
  });

  test("r5 a refused try slows the bot down", NEEDS_TRY, async () => {
    /* A 429 given to /try was turned into a sentence, and the bot's pacer never heard of it, so the main loop kept asking at full speed. */
    const e = t.engine();
    t.source.answers.a = new Throttled(600);
    await main.try_filter(e, "a", "£", { clock: () => t.clock() });
    assert.ok(e.pacer.pause_until > t.now[0] + 500);
    assert.equal(e.pacer.refusals, 1);
    assert.equal(e.memory.pause[1], 1);
  });
});

// ----------------------------------------------------------------------------------------------- round 6
suite("TestRound6", (t) => {
  test("r6 a broken filters.json at start still memorizes the backlog", async () => {
    /* When filters.json had a typo at start, no filter got the silent turn, so fixing the typo later alerted the whole backlog. */
    let e = t.engine();
    t.source.answers.a = [item(1)];
    await t.run_pass(e);
    t.now[0] += 2 * 3600;                         // off 2 h
    t.write_filters('{"a": {"search": "a",, }');  // typo at start
    e = t.engine();
    t.write_filters({ a: flt("a") });             // fixed while it runs
    t.source.answers.a = range(6, 0).map((i) => item(i));
    await t.run_pass(e);
    assert.deepEqual(t.alerted(), []);
    t.source.answers.a = [item(7), ...t.source.answers.a];
    await t.run_pass(e);
    assert.deepEqual(t.alerted(), [7]);           // what is really new is still alerted
  });

  test("r6 a search waiting its turn obeys a pause set meanwhile", async () => {
    /* A pause set while a search slept in pacer.wait() (a refused /try) was ignored: the search left at its old time, inside Vinted's pause. */
    const e = t.engine();
    t.source.answers.a = [item(1)];
    await t.run_pass(e);
    const start = t.now[0];
    e.pacer.next_slot = start + 1;                // the engine sleeps 1 s for its turn...
    t.on_sleep = () => {
      t.on_sleep = null;
      e.pacer.throttled(null);                    // ...and /try is refused meanwhile: 30 s pause
    };
    t.source.asked_at.length = 0;
    await t.run_pass(e);
    assert.equal(t.source.asked_at.length, 1);
    assert.ok(t.source.asked_at[0][1] >= start + 30);
  });

  test("r6 a pause typed during a long wait is obeyed", async () => {
    /* /pause sent from the phone while the pass waited out a long pause was not read again, so the paused filter was searched, alerted and pinged after it. */
    const e = t.engine();
    t.source.answers.a = [item(1)];
    await t.run_pass(e);
    e.pacer.next_slot = t.now[0] + 5;
    t.on_sleep = () => {
      t.on_sleep = null;
      t.write_filters({ a: flt("a", { active: false }) });
    };
    t.source.answers.a = [item(2), item(1)];
    t.source.asked.length = 0;
    await t.run_pass(e);
    assert.deepEqual(t.source.asked, []);
    assert.deepEqual(t.alerted(), []);
  });
});

// ----------------------------------------------------------------------------------------------- round 7
suite("TestRound7", (t) => {
  test("r7 waiting out a try refusal is not a computer sleep", async () => {
    /* A search that waited again after a /try refusal took Vinted's pause for a computer sleep, so the listings of that pause were memorized, not alerted. */
    const e = t.engine({ resume_after_min: 1 });
    t.source.answers.a = [item(1)];
    await t.run_pass(e);
    e.pacer.next_slot = t.now[0] + 1;
    t.on_sleep = () => {
      t.on_sleep = null;
      e.pacer.throttled(120);                     // /try refused: Vinted asks 2 min
    };
    t.source.answers.a = [item(2), item(1)];
    await t.run_pass(e);
    assert.deepEqual(t.alerted(), [2]);
  });

  test("r7 a new filter paused before its first answer starts fresh", async () => {
    /* A NEW filter paused while its first search waited was not reset, so /resume later alerted what was posted while it was paused. */
    const pacer = new FakePacer(t.now);
    t.write_filters({ new: flt("new") });
    const e = t.engine({ pacer });
    t.source.answers.new = [item(2), item(1)];
    pacer.on_wait = () => {
      pacer.on_wait = null;
      t.write_filters({ new: flt("new", { active: false }) });
    };
    await t.run_pass(e);                          // its first search waits; /pause meanwhile
    await t.run_pass(e);
    t.write_filters({ new: flt("new") });         // /resume
    t.source.answers.new = [item(4), item(3), item(2), item(1)];
    await t.run_pass(e);
    assert.deepEqual(t.alerted("new"), []);
  });
});

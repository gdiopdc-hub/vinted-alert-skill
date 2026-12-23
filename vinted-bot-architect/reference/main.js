"use strict";
/* Entry point: lock -> load -> loop.

    node main.js          run the bot (offline with fake listings until the search skill is added)
    node main.js --demo   quick offline demo: a few passes over fake_listings.json, no waiting
*/
const fs = require("fs");
const path = require("path");

const config = require("./config");
const { Buyer } = require("./buyer");
const { FilterFile, fingerprint } = require("./filters");
const { match } = require("./matcher");
const {
  Memory, dict, get, has, need, attr, has_attr, truthy, keys_of, same, pyStr, typeName, errText, f0, sleep, tick, task,
  KeyError, ValueError, AttributeError, NotImplementedError,
} = require("./memory");
const { ConsoleNotifier, Dispatcher } = require("./notifiers");
const { Pacer } = require("./pacing");

const BUSY_EVERY = 0.5;          // seconds: the most often one search is asked
const CALM_EVERY = 8;            // the least often (20 s at night): in between, the budget is shared out by activity
const NIGHT_CALM_EVERY = 20;
const ACTIVITY_WINDOW = 900;     // seconds: the new listings of the last 15 min decide each search's share
const SAVE_EVERY = 2;            // seconds between two memory saves during a pass (always at its end)
const STATE_EVERY = 10;          // seconds: state.json (when the bot last looked) at least this often, even with nothing new
const STILL_EVERY = 1800;        // seconds between two "still searching" lines
const LONGEST_PROCESS = 1500;    // seconds: sending alerts can be slow, longer than this = the computer slept
const { FakeSource, Throttled, VintedSource } = require("./sources");

const M = module.exports;

class Engine {
  constructor(filter_file, memory, source, dispatcher, pacer, buyer,
              { resume_after_min = 5, clock = () => Date.now() / 1000, log = (m) => console.log(m), verbose = false, busy_first = false } = {}) {
    this.filter_file = filter_file;
    this.memory = memory;
    this.source = source;
    this.dispatcher = dispatcher;
    this.pacer = pacer;
    this.buyer = buyer;
    this.resume_after_min = resume_after_min;
    this.clock = clock;
    this.log = log;
    this.verbose = verbose;
    this.silent_once = new Set();   // filters whose next pass only memorizes
    this.busy_first = busy_first;   // busy searches asked more often: the budget goes where listings appear
    this.activity = dict();         // filter -> when it brought new listings (15 min)
    this.next_check = dict();       // filter -> when it's due
    this.saved = 0;                 // when the memory was last written
    this.wait_alerts = !attr(source, "live", false);   // real Vinted: the searches never wait for Discord
    this.chains = dict();           // filter -> its answers being used, one after the other (never two at once)
    this.beat = 0;                  // last "still searching" line
    this.answered = 0;              // searches answered since
    this.ended = 0;                 // when the last pass ended (a long gap = the computer slept)
    this.failing = [null, 0];       // last filter whose search failed, how many times in a row
    this.slept_at = -1e18;          // when a sleep was last seen (answers sent before it keep the silent turn)
    this.retry = attr(memory, "retry", dict());   // filter -> {id: listing} whose alert failed (saved, retried)
    this.silent_since = dict();     // filter -> when its silent turn was set (answers sent before keep it)
    this.sent_as = dict();          // filter -> the request it shared last pass (a change = one silent turn)
    this.rest = dict();             // filter -> until when a search that keeps failing rests alone
    this.ok_at = dict();            // filter -> when its search last answered
    this.refused_now = false;       // a refusal already handled this pass
    this.context = dict();          // filter -> [memory epoch, sent before a sleep] of the answer being used
    this.read_at = dict();          // filter -> the reading of its page used last (vinted_reader.js reads the pages)
  }

  start() {
    this._reload(true);
    const left = this.pacer.resume(this.memory.pause);
    if (left) this.log(`⏳ Vinted asked us to slow down before the restart: still waiting ${f0(left / 60)} min.`);
    const down = this.memory.downtime_minutes(this.clock());
    const known = new Set([...Object.keys(this.filter_file.active()), ...keys_of(attr(this.memory, "seen", {}))]);   // filters.json broken now: later
    if (down === null && attr(this.memory, "state_lost", false)) {   // state.json unreadable: off for how long? unknown
      this._silence(known);
      this.log("⏸️ data/state.json could not be read: what is online now is memorized, not alerted.");
    } else if (down !== null && down > this.resume_after_min) {
      this._silence(known);
      this.log(`⏸️ The bot was off for ${f0(down)} min: what appeared meanwhile is memorized, not alerted.`);
    }
  }

  _silence(names) {
    /* The next answer of these filters memorizes instead of alerting (an answer sent before keeps the turn). */
    const now = this.clock();
    for (const n of keys_of(names)) {
      this.silent_once.add(n);
      this.silent_since[n] = now;
    }
  }

  _reload(first = false) {
    if (!this.filter_file.load_if_changed()) return;
    const changed = this.memory.sync_fingerprints(this.filter_file.filters, fingerprint);
    const n = Object.keys(this.filter_file.active()).length;
    this.log(first ? `✅ ${n} active filter(s) loaded.` : `🔄 filters.json changed: ${n} active filter(s).`);
    for (const name of changed) this.log(`🔁 [${name}] search changed: starting fresh (current listings memorized, not alerted).`);
  }

  _check_sleep(extra) {
    /* A wait far longer than planned: the computer slept. Same rule as a stop: memorize, don't alert the backlog. */
    if (extra <= Math.max(60, this.resume_after_min * 60)) return;     // a late second is not a sleep, even at 0
    if (this.clock() - this.slept_at < 60) return;                     // the same sleep, seen again by another search
    this.slept_at = this.clock();
    this._silence(this.filter_file.active());
    this.source.new_pass(this.filter_file.active());                   // answers shared before the sleep are stale
    this.log(`💤 The computer slept for ${f0(extra / 60)} min: what appeared meanwhile is memorized, not alerted.`);
  }

  async run_pass() {
    if (this.ended) this._check_sleep(this.clock() - this.ended);
    this._reload();
    this.source.new_pass(this.filter_file.active());
    const now = this.clock();
    const active = this.filter_file.active();
    if (has_attr(this.source, "seed")) {        // a restart: the memory says where the last look stopped
      for (const [n, f] of Object.entries(active)) {
        const ids = get(attr(this.memory, "seen", {}), n, null);
        if (truthy(ids)) this.source.seed(f, Math.max(...ids));
      }
    }
    const share = attr(this.source, "share_key", null);          // filters sharing one request are due together
    const key = share ? (f) => share.call(this.source, f) : null;

    const due = (n) => this.memory.needs_first_pass(n) || get(this.next_check, n, 0) <= now;
    this.refused_now = false;
    if (key) {                                  // its shared request changed (a neighbour paused, a group): memorize once
      for (const [n, f] of Object.entries(active)) {
        const k = key(f);
        if (!same(has(this.sent_as, n) ? this.sent_as[n] : k, k) && !this.memory.needs_first_pass(n)) this._silence([n]);
        this.sent_as[n] = k;
      }
    }
    const due_keys = key && this.busy_first
      ? new Set(Object.entries(active).filter(([n]) => due(n)).map(([, f]) => JSON.stringify(key(f)))) : new Set();
    let todo = Object.entries(active).filter(([n, f]) =>
      (!this.busy_first || due(n) || (key !== null && due_keys.has(JSON.stringify(key(f))))) && get(this.rest, n, 0) <= now);
    if (has_attr(this.source, "version")) todo = this._just_read(todo);   // the pages are read beside: a filter is due once its own was read again
    if (this.failing[1] >= 2) {                 // it keeps failing: last, so it can't starve the others
      todo.sort((a, b) => (a[0] === this.failing[0]) - (b[0] === this.failing[0]));
    }
    const epochs = dict();                      // a reset mid-pass (/try) wins
    for (const n of Object.keys(active)) epochs[n] = get(attr(this.memory, "epoch", {}), n, 0);
    let flying = [];                            // searches sent whose answers aren't used yet, oldest first
    let stop = false;
    for (const [name, f] of todo) {
      if (!this.source.cached(f)) {             // a shared answer costs no request: no turn to wait for
        const began = this.clock();
        let planned = this.pacer.delay();
        await this._wait_turn();
        if (attr(this.pacer, "pause_until", 0) > this.clock()) {   // set while it waited (/try refused)
          const pause = this.pacer.delay();
          planned += pause;                     // a pause Vinted asked for, not a sleep
          flying = flying.map(([n, ff, b, t, ep]) => [n, ff, b + pause, t, ep]);   // theirs too
          await this._wait_turn();
        }
        this._check_sleep(this.clock() - began - planned);
        this._reload();                         // /pause, /price typed while it waited: a reset = skipped below
        if (Engine._refused(flying)) break;     // refused while this search waited: it never leaves
      }
      if (get(attr(this.memory, "epoch", {}), name, 0) !== epochs[name]) continue;   // changed while it waited (/try reloaded): next pass, new filter
      if (this.memory.needs_first_pass(name) && has_attr(this.source, "restart_round")) {
        this.source.restart_round(f);           // its silent first look at the deepest address
      }
      flying.push([name, f, this.clock(), task(() => this.source.search(f)), epochs[name]]);
      await tick();                             // a quick answer is used before the next search leaves
      while (flying.length && flying[0][3].done() && !stop) stop = !(await this._use(...flying.shift()));
      if (stop || Engine._refused(flying)) break;   // a refusal behind a slow answer stops the next searches too
    }
    for (const entry of flying) stop = !(await this._use(...entry, stop)) || stop;   // answers still on their way: used, in order
    this.ended = this.clock();
    this._looked();
    if (truthy(attr(this.memory, "dirty", true)) || this.ended - this.saved >= 60) {   // not rewritten for nothing
      this.memory.save();
      this.saved = this.state_saved = this.ended;
    } else if (has_attr(this.memory, "save_state") && this.ended - (this.state_saved || 0) >= STATE_EVERY) {
      this.memory.save_state();                 // the small state.json: a short stop is measured as short
      this.state_saved = this.ended;
    }
    this._still_searching();
  }

  _just_read(todo) {
    /* The filters whose page was read since their last look. After a long gap (connection cut, a refusal from
       Vinted): same rule as a stop, what appeared meanwhile is memorized, not alerted. */
    const ready = [];
    const late = dict();
    for (const [name, f] of todo) {
      const version = this.source.version(f), first = this.memory.needs_first_pass(name);
      if (version === null || version === undefined || (same(get(this.read_at, name, null), version) && !first)) continue;
      this.read_at[name] = version;
      ready.push([name, f]);
      if (!first && this.source.late(f) > this.resume_after_min) late[name] = this.source.late(f);
    }
    if (Object.keys(late).length) {
      this._silence(late);
      this.log(`⏸️ [${Object.keys(late).join(", ")}] page not read for ${f0(Math.max(...Object.values(late)))} min more than planned (connection cut, ` +
               "or a refusal): what appeared meanwhile is memorized, not alerted.");
    }
    return ready;
  }

  _looked() {
    /* A stop is measured from the last real look at Vinted: the last page read, or now. */
    const look = attr(this.source, "last_look", null);
    this.memory.last_loop = look === null || look === undefined ? this.clock() : truthy(look) ? look : this.memory.last_loop;
  }

  async _wait_turn() {
    /* pacer.wait(); a long pause (Vinted said slow down) keeps state.json fresh, so a restart meanwhile is short. */
    const wait = attr(this.pacer, "sleep", null);
    const steps = wait && has_attr(this.memory, "save_state") ? Math.floor(this.pacer.delay() / STATE_EVERY) : 0;
    for (let i = 0; i < steps; i++) {          // counted ahead: a sleep that doesn't wait (demo, tests) never spins
      if (this.pacer.delay() <= STATE_EVERY) break;
      await wait(STATE_EVERY);
      this.memory.last_loop = this.state_saved = this.clock();
      this.memory.save_state();
    }
    await this.pacer.wait();
  }

  async _use(name, f, began, search, sent_epoch = null, quiet = false) {
    /* One search's answer: alerts and memory. false = refused or failed: no more searches this pass.
       quiet: a refusal was already handled this pass (the pause isn't doubled twice). */
    let items;
    try {
      try {
        items = await search;
      } finally {
        this.pacer.charge(this.source.extra_requests());
        this._check_sleep(this.clock() - began - this.source.slowest);   // closed during a request
      }
    } catch (e) {
      if (e instanceof Throttled) {
        this._note_failure(name);
        if (!this.refused_now) {                // a failure handled before it never hides Vinted's Retry-After
          this.refused_now = true;
          if (has_attr(this.memory, "dirty")) this.memory.dirty = true;   // Vinted's wait survives a restart (saved this pass)
          const delay = this.pacer.throttled(e.retry_after);
          this.memory.pause = this.pacer.state();
          this.log(`⏳ Vinted asks us to slow down: pausing ${f0(delay)} s before the next request.`);
        }
        return false;
      }
      if (e instanceof NotImplementedError) throw e;
      this._note_failure(name);                 // timeout, network cut, strange answer: never stop the bot
      const others_ok = Object.entries(this.ok_at).some(([n, t]) => n !== name && t > this.clock() - 60);
      if (this.failing[1] >= 2 && others_ok) {  // only this search fails: it rests alone, the others go on
        const wait = Math.min(300, 30 * 2 ** (this.failing[1] - 2));
        this.rest[name] = this.clock() + wait;
        if (!quiet) this.log(`⚠️ [${name}] keeps failing (${typeName(e)}): this search rests ${wait} s, the others go on.`);
        return false;
      }
      if (!quiet) {
        const delay = this.pacer.failed();
        this.log(`⚠️ [${name}] Vinted did not answer properly (${typeName(e)}). ` +
                 `Pausing ${f0(delay)} s, the bot keeps running.`);
      }
      return false;
    }
    if (!quiet) {                               // an answer sent before a refusal never erases it
      this.pacer.success();
      if (!same(attr(this.memory, "pause", [0, 0]), [0, 0])) {
        this.memory.pause = [0, 0];
        if (has_attr(this.memory, "dirty")) this.memory.dirty = true;
      }
    }
    this.ok_at[name] = this.clock();
    const before_wake = began;                  // when it left: compared when its alerts run (silent turns)
    const epoch = sent_epoch === null || sent_epoch === undefined ? get(attr(this.memory, "epoch", {}), name, 0) : sent_epoch;   // as it LEFT
    this.answered += 1;
    if (this.failing[0] === name) this.failing = [null, 0];
    if (this.busy_first) this._note_activity(name, items);
    if (this.wait_alerts) {                     // offline (demo, tests): one thing after the other
      await this._process(name, f, items, { epoch, before_wake });
    } else {                                    // the alerts go while the next searches leave
      const after = get(this.chains, name, null);
      const job = task(() => this._process(name, f, items, { after, epoch, before_wake }));
      this.chains[name] = job;
      const forget = () => { if (this.chains[name] === job) delete this.chains[name]; };
      job.then(forget, forget);
    }
    if (truthy(attr(this.memory, "dirty", true)) && this.clock() - this.saved >= SAVE_EVERY) {
      this.memory.save();
      this.saved = this.clock();
    }
    return !quiet;
  }

  static _refused(flying) {
    return flying.some((entry) => entry[3].done() && !entry[3].cancelled() && entry[3].exception() instanceof Throttled);
  }

  async _process(name, f, items, { after = null, epoch = null, before_wake = false } = {}) {
    /* One answer's alerts. after: this filter's previous answer, finished first (its memory stays in order). */
    if (after !== null && after !== undefined) await after.then(() => {}, () => {});
    const began = this.clock();
    try {
      this.context[name] = [epoch, before_wake];   // one filter's answers run one at a time: no mix-up
      await this.process(name, f, items);
    } catch (e) {
      if (this.wait_alerts) throw e;
      this.log(`⚠️ [${name}] alerts of this search stopped (${typeName(e)}: ${errText(e)}); the next search tries again.`);
    }
    this._check_sleep(this.clock() - began - LONGEST_PROCESS);     // closed while sending alerts
    this._looked();                             // a long pass (night, many filters): the stop is measured from here
  }

  idle() {
    /* Seconds until a search is due: the loop sleeps that long (1 s at most), so it never spins. */
    const active = Object.keys(this.filter_file.active());
    if (!active.length || has_attr(this.source, "version")) return 1.0;   // the pages are read beside: just look at what came
    const due = this.busy_first ? Math.min(...active.map((n) => Math.max(get(this.next_check, n, 0), get(this.rest, n, 0)))) : 0;
    return Math.min(1.0, Math.max(0.05, due - this.clock()));
  }

  _still_searching() {
    /* A quiet bot is not a stuck bot: one line every 30 min. */
    if (!this.beat) {
      this.beat = this.ended;
    } else if (this.ended - this.beat >= STILL_EVERY) {
      this.log(`🔎 Still searching: ${this.answered} search(es) answered in the last ${f0((this.ended - this.beat) / 60)} min.`);
      this.beat = this.ended;
      this.answered = 0;
    }
  }

  _note_failure(name) {
    this.failing = [name, this.failing[0] === name ? this.failing[1] + 1 : 1];
  }

  _note_activity(name, items) {
    /* What each search brought in the last 15 min shares out the request budget (busy ones more
       often). The whole budget is used: Vinted refreshes a search about once a minute, so asking often is what
       catches the refresh at once. Between every 0.5 s and every 8 s (20 s at night). */
    const now = this.clock();
    const fresh = this.memory.needs_first_pass(name) ? 0 : items.filter((i) => !this.memory.has_seen(name, need(i, "id"))).length;
    if (!(name in this.activity)) this.activity[name] = [];
    const times = this.activity[name];
    for (let k = 0; k < Math.min(fresh, 50); k++) times.push(now);
    while (times.length && times[0] < now - ACTIVITY_WINDOW) times.shift();
    this.next_check[name] = now + this._every(name);
  }

  _every(name) {
    /* Seconds between two looks at this filter's search: its share of the budget (90 %: room for extra pages). */
    const weights = dict();
    for (const n of Object.keys(this.filter_file.active())) weights[n] = (1 + get(this.activity, n, []).length) ** 0.5;
    const interval = attr(this.pacer, "interval", () => 0.125);
    let budget = 0.9 / Math.max(interval.call(this.pacer), 0.001);        // requests a second
    const rates = dict();
    const left = dict(weights);
    while (Object.keys(left).length) {          // a search can't use more than BUSY_EVERY allows: the rest goes to others
      const total = Object.values(left).reduce((a, b) => a + b, 0) || 1;
      const capped = Object.entries(left).filter(([, w]) => budget * w / total >= 1 / BUSY_EVERY);
      if (!capped.length) {
        for (const [n, w] of Object.entries(left)) rates[n] = budget * w / total;
        break;
      }
      for (const [n] of capped) {
        rates[n] = 1 / BUSY_EVERY;
        budget -= 1 / BUSY_EVERY;
        delete left[n];
      }
      if (budget <= 0) {
        for (const n of Object.keys(left)) rates[n] = 0.001;
        break;
      }
    }
    const blend = attr(this.pacer, "blend", null);
    const longest = blend ? blend.call(this.pacer, CALM_EVERY, NIGHT_CALM_EVERY) : CALM_EVERY;   // 8 s by day, 20 s at night, step by step
    return Math.min(longest, Math.max(BUSY_EVERY, 1 / Math.max(get(rates, name, 0.001), 0.001)));
  }

  _slid_up(name, items) {
    /* A page comes in order, newest first. Never seen, but placed after the last known listing and
       with an older number: it isn't new, it came up from the next page (others were sold). The page says it ("slid");
       right after a start, the filter's own memory does. */
    if (!attr(this.source, "page_order", false)) return new Set();
    if (items.every((i) => has(i, "slid"))) return new Set(items.filter((i) => truthy(i.slid)).map((i) => i.id));
    const known = new Set(get(attr(this.memory, "seen", {}), name, []));
    const newest = known.size ? Math.max(...known) : 0;
    let last = -1;
    items.forEach((i, n) => { if (known.has(i.id)) last = n; });
    return new Set(items.filter((i, n) => n > last && i.id < newest).map((i) => i.id));
  }

  async process(name, f, items) {
    const [epoch, began] = name in this.context ? this.context[name] : [null, null];
    delete this.context[name];
    const before_wake = began !== null && began !== undefined && began < get(this.silent_since, name, -1e18);   // sent before: keeps the turn

    const stale = () =>                   // the filter was changed or paused since this answer left: dropped
      epoch !== null && epoch !== undefined && get(attr(this.memory, "epoch", {}), name, 0) !== epoch;
    if (stale()) return;
    if (this.memory.needs_first_pass(name) || this.silent_once.has(name)) {
      const owed = !this.memory.needs_first_pass(name) ? get(this.retry, name, new Map()) : new Map();
      if (!truthy(owed)) delete this.retry[name];
      this.memory.remember(name, [...items].reverse().filter((i) => !owed.has(need(i, "id"))).map((i) => i.id));   // owed: still sent
      if (!before_wake) this.silent_once.delete(name);
      this.log(`🧠 [${name}] first pass: ${items.length} listing(s) already online memorized, no alert.`);
      return;
    }
    const slid = this._slid_up(name, items);
    if (!(name in this.retry)) this.retry[name] = new Map();
    const waiting = this.retry[name];
    const here = new Set(items.map((i) => need(i, "id")));
    items = [...items, ...[...waiting].filter(([k]) => !here.has(k)).map(([, i]) => i).sort((a, b) => b.id - a.id)];
    for (let item of [...items].reverse()) {          // oldest first, so alerts arrive in order
      if (stale()) return;
      if (this.memory.has_seen(name, item.id)) {
        waiting.delete(item.id);
        continue;
      }
      if (slid.has(item.id) && !waiting.has(item.id)) {
        this.memory.remember(name, [item.id]);
        if (this.verbose) this.log(`   · [${name}] ignored: ${pyStr(get(item, "title", null))} → already online before`);
        continue;
      }
      if (waiting.has(item.id) && has(waiting.get(item.id), "first_failed")) {
        item = { ...item, first_failed: waiting.get(item.id).first_failed };   // the card says when it was found
      }
      let ok, reason;
      try {
        [ok, reason] = match(item, f);
      } catch (e) {                     // one odd listing never blocks the others
        if (!(e instanceof KeyError || e instanceof TypeError || e instanceof ValueError || e instanceof AttributeError)) throw e;
        [ok, reason] = [false, `unreadable listing (${typeName(e)})`];
      }
      if (!ok) {
        this.memory.remember(name, [item.id]);
        if (this.verbose) this.log(`   · [${name}] ignored: ${pyStr(get(item, "title", null))} → ${reason}`);
        continue;
      }
      const status = await this.dispatcher.deliver(need(f, "channel"), name, item);
      if (stale()) return;
      if (status === "failed") {
        const old = waiting.get(item.id) || {};
        if (!has(old, "first_failed")) {
          waiting.set(item.id, { ...item, first_failed: this.clock() });   // retried even once off the page (saved)
          if (has_attr(this.memory, "dirty")) this.memory.dirty = true;
        }
        while (waiting.size > 200) waiting.delete(waiting.keys().next().value);
        continue;                       // not memorized: retried next pass
      }
      this.memory.remember(name, [item.id]);
      waiting.delete(item.id);
      if (status === "duplicate") {
        if (this.verbose) this.log(`   · [${name}] already sent to ${f.channel}: ${pyStr(need(item, "title"))}`);
        continue;
      }
      const bought = this.buyer.handle(name, f, item);
      if (bought !== "off") this.log(`   🛒 auto-buy: ${bought}`);
    }
  }
}

function build(data_dir, { sleep: wait = sleep, verbose = false, busy_first = null } = {}) {
  const source = config.SOURCE === "vinted" ? new VintedSource() : new FakeSource(config.FAKE_LISTINGS_FILE);
  return new Engine(
    new FilterFile(config.FILTERS_FILE),
    new Memory(data_dir, { cap: config.SEEN_CAP }),
    source,
    new Dispatcher(new ConsoleNotifier(), { path: path.join(data_dir, "sent.json") }),
    new Pacer(config.SECONDS_PER_REQUEST, config.NIGHT_SECONDS_PER_REQUEST,
              config.NIGHT_START, config.NIGHT_END, { sleep: wait }),
    new Buyer(config.BUY_MODE, { limit_per_filter: config.BUY_DAILY_LIMIT_PER_FILTER, limit_total: config.BUY_DAILY_LIMIT_TOTAL,
                                 journal_path: path.join(data_dir, "purchases.jsonl") }),
    {
      resume_after_min: config.RESUME_AFTER_MIN,
      verbose: verbose || config.SHOW_SKIPPED,
      busy_first: busy_first === null ? config.BUSY_FIRST : busy_first,
    },
  );
}

async function demo() {
  /* Offline demo on fake_listings.json: fresh memory, no real waiting. */
  const data_dir = path.join(config.DATA_DIR, "demo");
  try {
    fs.rmSync(data_dir, { recursive: true, force: true });
  } catch (e) {
    // already gone, or a file kept open: the demo starts anyway
  }

  const no_wait = async (seconds) => {};

  config.SOURCE = "fake";
  let engine = M.build(data_dir, { sleep: no_wait, verbose: true, busy_first: false });
  engine.start();
  const restart_after = attr(engine.source, "restart_after_pass", null);
  const passes = Math.max(...engine.source.listings.map((l) => get(l, "appears_at_pass", 1)), 1, restart_after || 1,
                          ...engine.source.throttle_on, ...engine.source.error_on) + 1;
  for (let n = 1; n <= passes; n++) {
    console.log(`\n--- pass ${n} ---`);
    await engine.run_pass();
    if (n === restart_after) {             // simulate stopping and relaunching the bot
      console.log("\n🔁 (demo) bot restarted, same memory on disk");
      const pass_no = engine.source.pass_no;
      engine = M.build(data_dir, { sleep: no_wait, verbose: true, busy_first: false });
      engine.source.pass_no = pass_no;
      engine.start();
    }
  }
  console.log("\n✅ Demo finished. Nothing was sent to Vinted or Discord.");
}

async function run_forever() {
  const engine = M.build(path.join(config.DATA_DIR, config.SOURCE));   // fake and real memories never mix
  engine.start();
  const mode = config.SOURCE !== "vinted" ? "offline test data" : config.VINTED_DOMAIN;
  console.log(`✅ Bot started (${mode}, auto-buy: ${config.BUY_MODE}). Press Ctrl+C to stop.`);
  while (true) {
    try {
      await engine.run_pass();
    } catch (e) {
      if (e instanceof NotImplementedError) {
        console.log(`⛔ ${errText(e)}`);
        return;
      }
      console.log(`⚠️ Unexpected problem (${typeName(e)}: ${errText(e)}). Restarting the pass in 30 s.`);   // last safety net: log, wait, carry on
      await M.sleep(30);
    }
    await M.sleep(engine.idle());           // until a search is due (1 s at most): never spins
  }
}

Object.assign(module.exports, {
  Engine, build, demo, run_forever, sleep,
  BUSY_EVERY, CALM_EVERY, NIGHT_CALM_EVERY, ACTIVITY_WINDOW, SAVE_EVERY, STATE_EVERY, STILL_EVERY, LONGEST_PROCESS,
});

function quit(code) {
  /* The end: every line printed first, then nothing keeps running. */
  process.stdout.write("", () => process.stderr.write("", () => process.exit(code)));
}

function crash(e) {
  console.error(e && e.stack ? e.stack : e);
  quit(1);
}

if (require.main === module) {
  if (process.argv.includes("--demo")) {
    M.demo().then(() => quit(0), crash);
  } else {
    (async () => {
      const lock = require("./lock");
      M._lock = await lock.acquire(config.DISCORD_TOKEN || config.BASE);
      process.on("SIGINT", () => {
        console.log("\n👋 Bot stopped.");
        quit(0);
      });
      await M.run_forever();
    })().then(() => quit(0), crash);
  }
}

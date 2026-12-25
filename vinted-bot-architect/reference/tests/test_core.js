"use strict";
/* Offline tests. Run from the project folder:  node --test tests/ */
const { describe, test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const HERE = path.dirname(__dirname);
const { Buyer } = require("../buyer");
const { FilterFile, clean, fingerprint, SEARCH_KEYS } = require("../filters");
const main = require("../main");
const { Engine } = main;
const { match, is_type, size_key, has_phrase, plain } = require("../matcher");
const memory = require("../memory");
const { Memory, read_json, write_atomic, dict, sleep, pyJson, NotImplementedError, TimeoutError } = memory;
const { Dispatcher, Notifier } = require("../notifiers");
const { Pacer } = require("../pacing");
const sources = require("../sources");
const { Source, Throttled } = sources;
const config = require("../config");

function item(i, { price = 50, brand = "Arc'teryx", size = "M", title = "Arc'teryx jacket" } = {}) {
  return { id: i, title, brand, price, size, url: "" };
}

let BUMP = 0;

class ListSource extends Source {
  constructor() {
    super();
    this.items = [];
  }

  async search(f) {
    return [...this.items];
  }
}

class Recorder extends Notifier {
  constructor(fail = false) {
    super();
    this.sent = [];
    this.fail = fail;
  }

  async send(channel, name, listing) {
    if (this.fail) throw new Error("Discord down");
    this.sent.push([channel, listing.id]);
  }
}

class ConnectionError extends Error {
  constructor(m) { super(m); this.name = "ConnectionError"; }
}

const no_wait = async () => {};
const quiet = () => {};

function tempdir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "bot-test-"));
}

function bytes(text, encoding) {
  /* The text as an old Notepad saves it. */
  if (encoding === "utf-8") return Buffer.from(text, "utf8");
  if (encoding === "utf-8-sig") return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, "utf8")]);
  if (encoding === "cp1252") return Buffer.from(text, "latin1");
  if (encoding === "cp1250") return Buffer.from([...text].map((c) => (c === "ż" ? 0xbf : c.charCodeAt(0))));
  throw new Error(encoding);
}

function setEnv(values) {
  const old = {};
  for (const [k, v] of Object.entries(values)) {
    old[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return old;
}

function restoreEnv(old) {
  for (const [k, v] of Object.entries(old)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

class Base {
  setUp() {
    this.dir = tempdir();
    this.filters_path = path.join(this.dir, "filters.json");
    this.now = [1_000_000.0];
    this.write_filters({ a: { brand: "Arc'teryx", max_price: 80, channel: "c1" } });
  }

  tearDown() {
    fs.rmSync(this.dir, { recursive: true, force: true });
  }

  write_filters(data) {
    fs.writeFileSync(this.filters_path, JSON.stringify(data), "utf8");
    const st = fs.statSync(this.filters_path);
    fs.utimesSync(this.filters_path, st.atimeMs / 1000, st.mtimeMs / 1000 + 10 * ++BUMP);   // always a new mtime, even within one clock tick
  }

  engine({ notifier = null, source = null } = {}) {
    this.source = source || new ListSource();
    this.notifier = notifier || new Recorder();
    const clock = () => this.now[0];
    const e = new Engine(new FilterFile(this.filters_path, { log: quiet }), new Memory(this.dir), this.source,
      new Dispatcher(this.notifier, { log: quiet }),
      new Pacer(0, 0, 0, 0, { clock, sleep: no_wait }), new Buyer(),
      { resume_after_min: 5, clock, log: quiet });
    e.start();
    return e;
  }
}

describe("TestPrinciples", () => {
  let t;
  beforeEach(() => { t = new Base(); t.setUp(); });
  afterEach(() => t.tearDown());

  test("a failed alert is sent even once off the page", async () => {
    const e = t.engine({ notifier: new Recorder(true) });
    t.source.items = [item(1)];
    await e.run_pass();                                   // first pass: memorized
    t.source.items = [item(2), item(1)];
    await e.run_pass();                                   // Discord down: 2 fails, kept aside
    t.source.items = Array.from({ length: 21 }, (_, k) => item(30 - k));   // 2 has left the page
    t.notifier.fail = false;
    await e.run_pass();
    assert.ok(t.notifier.sent.some(([c, i]) => c === "c1" && i === 2));
  });

  test("an answer sent before a refusal never erases it", async () => {
    const e = t.engine();
    t.write_filters({ a: { brand: "Arc'teryx", channel: "c1" }, b: { brand: "Arc'teryx", search: "b", channel: "c1" } });
    e._reload();

    class Src extends ListSource {
      async search(f) {
        if (f.search !== "b") {
          await sleep(0.005);
          throw new Throttled(600);                   // a's refusal comes back first...
        }
        await sleep(0.02);                            // ...b had left already and answers OK after it
        return [];
      }
    }
    e.source = new Src();
    await e.run_pass();
    assert.equal(e.pacer.refusals, 1);                // the refusal still counts
    assert.notDeepEqual(e.memory.pause, [0, 0]);      // and the pause is kept for a restart
  });

  test("R3 first pass memorizes without alerting", async () => {
    const e = t.engine();
    t.source.items = [item(1), item(2)];
    await e.run_pass();
    assert.deepEqual(t.notifier.sent, []);
    t.source.items = [item(3), item(1), item(2)];
    await e.run_pass();
    assert.deepEqual(t.notifier.sent, [["c1", 3]]);
  });

  test("R4 long downtime memorizes backlog", async () => {
    const e = t.engine();
    t.source.items = [item(1)];
    await e.run_pass();
    t.now[0] += 60 * 60;                              // bot off for 1 hour
    const e2 = t.engine();
    t.source.items = [item(2), item(1)];
    await e2.run_pass();
    assert.deepEqual(t.notifier.sent, []);
    t.source.items = [item(3), item(2), item(1)];
    await e2.run_pass();
    assert.deepEqual(t.notifier.sent, [["c1", 3]]);
  });

  test("R4 short restart keeps alerting", async () => {
    const e = t.engine();
    t.source.items = [item(1)];
    await e.run_pass();
    t.now[0] += 60;                                   // off for 1 minute only
    const e2 = t.engine();
    t.source.items = [item(2), item(1)];
    await e2.run_pass();
    assert.deepEqual(t.notifier.sent, [["c1", 2]]);
  });

  test("R5 search change resets but channel change does not", async () => {
    const e = t.engine();
    t.source.items = [item(1)];
    await e.run_pass();
    t.write_filters({ a: { brand: "Arc'teryx", max_price: 80, channel: "c2" } });   // channel only
    t.source.items = [item(2), item(1)];
    await e.run_pass();
    assert.deepEqual(t.notifier.sent, [["c2", 2]]);
    t.write_filters({ a: { brand: "Arc'teryx", max_price: 60, channel: "c2" } });   // search change
    t.source.items = [item(3, { price: 40 }), item(2), item(1)];
    await e.run_pass();
    assert.deepEqual(t.notifier.sent, [["c2", 2]]);   // fresh start: memorized, not alerted
  });

  test("R6 once per channel even with two filters", async () => {
    t.write_filters({ a: { brand: "Arc'teryx", channel: "c1" },
                      b: { search: "jacket", keywords: ["jacket"], channel: "c1" } });
    const e = t.engine();
    await e.run_pass();                               // first passes
    t.source.items = [item(7)];
    await e.run_pass();
    assert.deepEqual(t.notifier.sent, [["c1", 7]]);
  });

  test("failed send is retried next pass", async () => {
    const e = t.engine({ notifier: new Recorder(true) });
    await e.run_pass();
    t.source.items = [item(9)];
    await e.run_pass();
    t.notifier.fail = false;
    await e.run_pass();
    assert.deepEqual(t.notifier.sent, [["c1", 9]]);
  });

  test("R20 search error does not stop the bot", async () => {
    class Flaky extends ListSource {
      fail = true;

      async search(f) {
        if (this.fail) throw new TimeoutError("no answer");
        return [...this.items];
      }
    }
    const e = t.engine({ source: new Flaky() });
    await e.run_pass();                               // error: must not raise
    t.source.fail = false;
    await e.run_pass();                               // first pass
    t.source.items = [item(4)];
    await e.run_pass();
    assert.deepEqual(t.notifier.sent, [["c1", 4]]);
  });

  test("R8 atomic write and corrupt file ignored", () => {
    const file = path.join(t.dir, "data", "x.json");
    write_atomic(file, { ok: 1 });
    assert.equal(fs.existsSync(file + ".tmp"), false);
    fs.writeFileSync(file, '{"half": ');
    assert.equal(read_json(file, "default"), "default");
  });

  test("R8 broken filters keep previous", async () => {
    const e = t.engine();
    fs.writeFileSync(t.filters_path, '{"a": {"brand": ');
    fs.utimesSync(t.filters_path, 0, 2_000_000_000);
    await e.run_pass();
    assert.ok("a" in e.filter_file.filters);
  });

  test("R9 memory is capped", () => {
    const m = new Memory(t.dir, { cap: 300 });
    m.remember("a", Array.from({ length: 1000 }, (_, i) => i));
    assert.equal(m.seen.a.length, 300);
    assert.equal(m.seen.a[m.seen.a.length - 1], 999);
  });

  test("R12 backoff doubles honours retry after and resets", () => {
    const p = new Pacer(1, 1, 0, 0, { clock: () => 0 });
    assert.deepEqual([p.throttled(), p.throttled(), p.throttled()], [30, 60, 120]);
    assert.equal(p.throttled(400), 400);              // Vinted's own time is respected
    p.success();
    assert.equal(p.throttled(), 30);
    assert.equal([0, 1, 2, 3].map(() => p.throttled())[3], 1800);   // 5 in a row: 30 min
  });

  test("one vinted page every 20 seconds at most", () => {
    const keys = ["SECONDS_PER_PAGE", "NIGHT_SECONDS_PER_PAGE", "REQUESTS_PER_SECOND"];
    const old = setEnv(Object.fromEntries(keys.map((k) => [k, ""])));      // empty: the defaults, whatever the customer's .env says
    try {
      config.reload();
      assert.deepEqual([config.SECONDS_PER_PAGE, config.NIGHT_SECONDS_PER_PAGE], [20, 60]);
      setEnv({ SECONDS_PER_PAGE: "2", NIGHT_SECONDS_PER_PAGE: "5", REQUESTS_PER_SECOND: "50" });
      config.reload();                                // the old line is ignored, one every 20 s is the ceiling
      assert.deepEqual([config.SECONDS_PER_PAGE, config.NIGHT_SECONDS_PER_PAGE], [20, 20]);
      setEnv({ SECONDS_PER_PAGE: "300", NIGHT_SECONDS_PER_PAGE: "120" });
      config.reload();                                // never faster at night than by day
      assert.deepEqual([config.SECONDS_PER_PAGE, config.NIGHT_SECONDS_PER_PAGE], [300, 300]);
    } finally {
      restoreEnv(old);
      config.reload();
    }
  });

  test("a refusal halves the pace then it comes back", () => {
    const now = [0];
    const p = new Pacer(0.125, 0.125, 0, 0, { clock: () => now[0] });
    p.throttled();
    assert.equal(p.interval(), 0.25);                 // 8 a second -> 4
    p.throttled();
    p.throttled();
    p.throttled();
    assert.equal(p.interval(), 1.0);                  // never under 1 request a second
    p.success();
    assert.equal(p.interval(), 1.0);                  // too soon after the refusal
    now[0] = 200;
    p.success();
    now[0] = 210;
    p.success();                                      // one step every 30 s
    assert.ok(Math.abs(p.interval() - 0.125 * 8 / 1.25) < 1e-7);   // 1 a second at worst, then x1.25
    for (let k = 0; k < 40; k++) {
      now[0] += 30;
      p.success();
    }
    assert.equal(p.interval(), 0.125);                // back to full speed by itself
  });

  test("ansi file of this country and warning", () => {
    const old = memory.ANSI;
    const logs = [];
    memory.ANSI = "cp1250";
    const d = tempdir();
    try {
      const file = path.join(d, "filters.json");
      fs.writeFileSync(file, bytes('{"a": {"search": "x", "keywords": ["ko\u017cuch"]}}', "cp1250"));
      const ff = new FilterFile(file, { log: (m) => logs.push(m) });
      ff.load_if_changed();
      assert.deepEqual(ff.filters.a.keywords, ["ko\u017cuch"]);
      assert.ok(logs[0].includes("UTF-8"));
    } finally {
      memory.ANSI = old;
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  test("settings typed by a beginner", () => {
    const cases = { VINTED_DOMAIN: ["https://vinted.fr/", "www.vinted.fr"], SOURCE: [" Vinted ", "vinted"], SEEN_CAP: ["5", 200],
                    SECONDS_PER_PAGE: ["nan", 20], BUY_DAILY_LIMIT_TOTAL: ["inf", 0], BUY_MODE: [" OFF ", "off"] };
    const old = setEnv({ ...Object.fromEntries(Object.entries(cases).map(([k, [v]]) => [k, v])), QUOTED_TEST: undefined });
    const d = tempdir();
    try {
      config.reload();
      for (const [k, [, want]] of Object.entries(cases)) assert.equal(config[k], want, k);
      process.env.SOURCE = "real";
      config.reload();
      assert.equal(config.SOURCE, "fake");
      const file = path.join(d, "x.env");
      fs.writeFileSync(file, 'QUOTED_TEST="a b"\n', "utf8");
      config._load_env(file);
      assert.equal(process.env.QUOTED_TEST, "a b");
    } finally {
      restoreEnv(old);
      config.reload();
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  test("a warning never crashes an old console", () => {
    const done = spawnSync(process.execPath, ["-e", "require('./config')"], { cwd: HERE, env: { ...process.env, SECONDS_PER_PAGE: "2" } });
    assert.equal(done.status, 0, String(done.stderr));
    assert.ok(String(done.stdout).includes("not allowed"));
  });

  test("same listing on its way is never sent twice", async () => {
    class Slow extends Notifier {
      constructor() {
        super();
        this.got = [];
      }

      async send(channel, filter_name, listing) {
        await sleep(0.01);
        this.got.push(listing.id);
      }
    }
    const d = new Dispatcher(new Slow(), { log: quiet });
    const both = await Promise.all([d.deliver("c", "a", item(1)), d.deliver("c", "b", item(1))]);
    assert.deepEqual(both.sort(), ["duplicate", "sent"]);
    assert.deepEqual(d.notifier.got, [1]);
  });

  test("type of garment like ticbot", () => {
    const f = clean("n", { search: "nike sweat", brand: "Nike", type: "Sweat" })[0];
    const titles = ["Sweat Nike gris", "Hoodie Nike vintage", "Sudadera Nike", "T-shirt Nike", "Jogging Nike tech",
                    "Nike sweat pants", "Short Nike"];
    assert.deepEqual(titles.filter((x) => match(item(1, { brand: "Nike", title: x }), f)[0]),
                     ["Sweat Nike gris", "Hoodie Nike vintage", "Sudadera Nike"]);
    const polo = clean("p", { brand: "Ralph Lauren", type: ["polo"] })[0];
    assert.equal(match(item(2, { brand: "Ralph Lauren", title: "Pull Polo Ralph Lauren" }), polo)[0], false);   // the brand isn't a polo
    assert.equal(match(item(3, { brand: "Ralph Lauren", title: "Polo shirt Ralph Lauren bleu" }), polo)[0], true);
    assert.ok(clean("x", { brand: "Nike", type: "sweet" })[1].includes("not known"));
    for (const [title, kind, want] of [["Ralph Lauren t shirt", "shirt", false], ["Ralph Lauren tee shirt", "shirt", false],
                                       ["Oxford shirt Ralph Lauren", "shirt", true], ["Ralph Lauren polo neck jumper", "polo", false],
                                       ["Levi's trucker cap", "jacket", false], ["Levi's trucker jacket", "jacket", true]]) {
      assert.equal(is_type(title, kind), want, `${title} ${kind}`);     // the traps found in a blind test
    }
    for (const [title, kind, want] of [["Robe polo Lacoste", "polo", false], ["Robe t-shirt Lacoste", "tshirt", false],
                                       ["Veste à capuche Lacoste", "sweat", false], ["Sweat à capuche Lacoste", "sweat", true],
                                       ["Doudoune Nike à capuche", "sweat", false], ["Parka à capuche", "sweat", false],
                                       ["Chemise Ralph Lauren Polo homme", "shirt", true],
                                       ["Chemise Ralph Lauren logo polo brodé", "shirt", true]]) {
      assert.equal(is_type(title, kind), want, `${title} ${kind}`);     // round 2
    }
    for (const [title, kind] of [["K-Way Jacke", "jacket"], ["Daunenjacke Moncler", "coat"], ["Strickpullover Stone Island", "jumper"],
                                 ["Pulli Lacoste", "jumper"], ["Oxfordhemd Ralph Lauren", "shirt"], ["Kapuzenpullover Nike", "sweat"]]) {
      assert.ok(is_type(title, kind), `${title} ${kind}`);              // German titles (round 6)
    }
    for (const [title, kind, want] of [["Vaqueros Levi's 501", "jeans", true], ["Falda vaquera Levi's", "jeans", false],
                                       ["Short vaquero Levi's", "jeans", false], ["Plumífero The North Face", "coat", true]]) {
      assert.equal(is_type(title, kind), want, `${title} ${kind}`);     // Spanish titles (round 7)
    }
    const kids = clean("k", { brand: "Ralph Lauren", exclude: ["ans"] })[0];
    assert.equal(match({ ...item(9, { brand: "Ralph Lauren", title: "Chemise Ralph Lauren" }), size_label: "12 ans / 152 cm" }, kids)[0], false);
    assert.equal(clean("g", { brand: "A", group: "false" })[0].group, false);
  });

  test("condition like ticbot", () => {
    const f = clean("n", { brand: "Nike", condition: ["Très bon état", "new_with_tags", "new"] })[0];
    assert.deepEqual(f.condition, ["very_good", "new_with_tags", "new"]);
    const conditions = ["Très bon état", "Neuf avec étiquette", "Neuf sans étiquette", "Bon état", "Satisfaisant", "Very good", ""];
    assert.deepEqual(conditions.filter((c) => !match({ ...item(1, { brand: "Nike" }), condition: c }, f)[0]),
                     ["Bon état", "Satisfaisant"]);   // "" = not given: kept
    assert.ok(match({ ...item(2, { brand: "Nike" }), condition: "Wie neu" }, f)[0]);   // unknown word: never lost
    assert.ok(clean("n", { brand: "Nike", condition: "mint" })[1].includes("condition"));
    assert.deepEqual(clean("n", { brand: "Nike", condition: ["neuf", "très bon état"] })[0].condition,
                     ["new_with_tags", "new", "very_good"]);   // the customer's own "neuf": both new
  });

  test("category number or vinted link", () => {
    for (const value of [267, "267", "https://www.vinted.fr/catalog/267-sweats-et-sweats-a-capuche",
                         ["https://www.vinted.fr/catalog?catalog[]=267&search_text=nike"]]) {
      assert.deepEqual(clean("n", { brand: "Nike", category: value })[0].category, [267]);
    }
    assert.ok(clean("n", { brand: "Nike", category: "sweats" })[1].includes("category"));
    const old = clean("n", { search: "a", brand: ["A"] })[0];
    const picked = Object.fromEntries(SEARCH_KEYS.map((k) => [k, k in old ? old[k] : null]));
    const before = crypto.createHash("sha256").update(pyJson(picked, true)).digest("hex").slice(0, 16);
    assert.equal(fingerprint(old), before);           // the same as before this version: old filters keep their memory
  });

  test("filters typed by a beginner", () => {
    const [f] = clean("a", { brand: "Nike", keywords: "Pull", sizes: "m", exclude: ["", null, "Kids"], active: "false" });
    assert.deepEqual([f.brand, f.keywords, f.sizes, f.exclude, f.active], [["Nike"], ["pull"], ["M"], ["kids"], false]);
    assert.deepEqual(clean("a", { brand: "Nike", sizes: 42 })[0].sizes, ["42"]);
    assert.equal(clean("a", { brand: "Nike", max_price: "nan" })[0], null);
    for (const encoding of ["utf-8-sig", "cp1252", "utf-8"]) {           // how Notepad may save the file
      const d = tempdir();
      try {
        const file = path.join(d, "filters.json");
        fs.writeFileSync(file, bytes('{"a": {"brand": "S\u00e9zane"}}', encoding));
        const ff = new FilterFile(file, { log: quiet });
        ff.load_if_changed();
        assert.deepEqual(ff.filters.a.brand, ["S\u00e9zane"], encoding);
      } finally {
        fs.rmSync(d, { recursive: true, force: true });
      }
    }
  });

  test("R13 night mode wraps midnight", () => {
    const hour = [23.5];
    const p = new Pacer(2, 6, 22, 7, { hour: () => hour[0] });
    assert.equal(p.interval(), 6);
    hour[0] = 12;
    assert.equal(p.interval(), 2);
  });

  test("day to night step by step like ticbot", () => {
    const hour = [22];
    const p = new Pacer(2, 8, 22, 7, { hour: () => hour[0] });
    const seen = [];
    for (const h of [21.9, 22, 22.25, 22.5, 3, 6.75, 7, 12]) {
      hour[0] = h;
      seen.push(Math.round(p.interval() * 100) / 100);
    }
    assert.deepEqual(seen, [2, 2, 4, 8, 8, 4, 2, 2]);   // 30 min to slow down, 30 min to come back
    assert.equal(new Pacer(2, 8, 1, 1, { hour: () => 3 }).interval(), 2);   // same start and end: no night
  });
});

describe("TestMatcher", () => {
  const f = { brand: "Arc'teryx", min_price: 10.0, max_price: 80.0, sizes: ["S", "M", "L"], exclude: ["replica", "kids"] };

  test("brand variants", () => {
    for (const brand of ["Arc'teryx", "ARC’TERYX", "Arcteryx", "arc-teryx"]) assert.ok(match(item(1, { brand }), f)[0], brand);
  });

  test("rejections", () => {
    assert.ok(match(item(1, { price: 81 }), f)[1].includes("expensive"));
    assert.ok(match(item(1, { price: 5 }), f)[1].includes("minimum"));
    assert.ok(match(item(1, { brand: "Nike" }), f)[1].includes("brand"));
    assert.ok(match(item(1, { size: "XXL" }), f)[1].includes("size"));
    assert.ok(match(item(1, { title: "Arc'teryx REPLICA" }), f)[1].includes("excluded"));
  });

  test("R17 keywords checked locally", () => {
    const k = { keywords: ["denim jacket", "jean jacket"], max_price: 35.0 };
    assert.ok(match(item(1, { price: 30, brand: "Lee", title: "Vintage Lee denim jacket" }), k)[0]);
    assert.equal(match(item(2, { price: 30, brand: "Zara", title: "Zara summer dress" }), k)[0], false);
    assert.equal(match(item(3, { price: 30, brand: "RL", title: "Ralph Lauren Oxford shirt" }), k)[0], false);
  });

  test("R18 brand accepts sub brands", () => {
    const b = { brand: ["Ralph Lauren", "Polo Ralph Lauren"] };
    assert.ok(match(item(1, { brand: "Polo Ralph Lauren" }), b)[0]);
    assert.equal(match(item(2, { brand: "Lauren by Someone" }), b)[0], false);
  });

  test("R17 filter without brand needs keywords", () => {
    assert.equal(clean("x", { search: "vintage" })[0], null);
    assert.notEqual(clean("x", { search: "vintage", keywords: ["jacket"] })[0], null);
  });
});

describe("TestBuyer", () => {
  const f = { buy: { enabled: true, max_price: 60 } };

  test("off by default", () => {
    assert.equal(new Buyer().handle("a", f, item(1)), "off");
  });

  test("test mode respects budget", () => {
    const b = new Buyer("test", { limit_per_filter: 100, limit_total: 100, clock: () => 1_000_000 });
    assert.equal(b.handle("a", f, item(1, { price: 50 })), "test: would buy");
    assert.equal(b.handle("a", f, item(2, { price: 50 })), "test: would buy");
    assert.equal(b.handle("a", f, item(3, { price: 10 })), "daily budget reached");
  });

  test("no budget means no purchase", () => {
    assert.equal(new Buyer("test").handle("a", f, item(1)), "daily budget reached");
  });
});

describe("TestLoop", () => {
  test("every filter paused does not spin", async () => {
    class E {
      passes = 0;

      start() {}

      async run_pass() {                       // every filter paused: awaits nothing
        this.passes += 1;
        if (this.passes === 3) throw new NotImplementedError("stop");
      }

      idle() {                                 // no search due: the real engine says 1 s at most
        return 1.0;
      }
    }
    const eng = new E();
    const sleeps = [];
    const old = [main.build, main.sleep, config.DISCORD_TOKEN, config.SOURCE];
    main.build = () => eng;
    main.sleep = async (s) => { sleeps.push(s); };
    config.DISCORD_TOKEN = "";
    config.SOURCE = "fake";                    // whatever the customer's .env says: no real reader in a test
    try {
      await main.run_forever();
    } finally {
      [main.build, main.sleep, config.DISCORD_TOKEN, config.SOURCE] = old;
    }
    assert.ok(sleeps.length >= 2 && sleeps.every((s) => s >= 1));   // a pause after each pass
  });
});

describe("TestBusyFirst", () => {
  /* The real run_pass: calm searches are asked less often, shared answers don't wait, a failing search goes last.
     The clock moves 1 s per pass. */
  const ctx = { now: 0 };
  const key = (name, id) => JSON.stringify([name, id]);

  function engine(filters, answers, shared = []) {
    class Mem {
      constructor() {
        this.seen = new Set();
        this.first = new Set();
        this.last_loop = 0;
      }

      needs_first_pass(name) { return this.first.has(name); }

      has_seen(name, i) { return this.seen.has(key(name, i)); }

      save() {}
    }

    class Files {
      load_if_changed() { return false; }

      active() { return filters; }
    }

    class Pace {
      waits = 0;

      async wait() { this.waits += 1; }

      throttled(retry_after = null) { return 30; }

      failed() { return 30; }

      success() {}

      delay() { return 0; }

      charge(extra) {}
    }

    class Src extends Source {
      n = 0;

      constructor() {
        super();
        this.asked = [];
      }

      new_pass(f = null) { this.n += 1; }

      cached(f) { return shared.includes(f.search); }

      async search(f) {
        this.asked.push(f.search);
        return answers(f.search, this.n);
      }
    }

    ctx.now = 0;
    const e = new Engine(new Files(), new Mem(), new Src(), null, new Pace(), null, { log: quiet, busy_first: true, clock: () => ctx.now });
    e.process = async (name, f, items) => {
      e.memory.first.delete(name);
      for (const i of items) e.memory.seen.add(key(name, i.id));
    };
    return e;
  }

  async function passes(e, n) {
    for (let k = 0; k < n; k++) {
      ctx.now += 1;
      await e.run_pass();
    }
  }

  const count = (list, x) => list.filter((v) => v === x).length;
  const nothing = async () => {};

  test("budget shared out by activity like ticbot", async () => {
    const names = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`f${i}`, { search: `s${i}` }]));
    const e = engine(names, (s, n) => [{ id: s === "s0" ? n : 0 }]);
    e.pacer.interval = () => 0.125;                       // 8 requests a second for the whole bot
    for (let i = 0; i < 20; i++) e.memory.seen.add(key(`f${i}`, 0));
    await passes(e, 10);
    const busy = e._every("f0"), calm = e._every("f1");
    assert.ok(busy >= 0.5 && busy < calm && calm <= 8, `${busy} ${calm}`);
    assert.ok(count(e.source.asked, "s0") > count(e.source.asked, "s1"));   // busy: asked more often
    e.memory.first.add("f1");                             // its search was changed: asked now, due or not
    const before = count(e.source.asked, "s1");
    await passes(e, 1);
    assert.equal(count(e.source.asked, "s1"), before + 1);
    const few = engine({ a: { search: "a" }, b: { search: "b" } }, () => [{ id: 0 }]);
    assert.equal(few._every("a"), 0.5);                   // few searches: all asked twice a second, calm or not
    const mixed = engine(Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`m${i}`, { search: `m${i}` }])), () => [{ id: 0 }]);
    mixed.pacer.interval = () => 0.125;
    mixed.activity.m0 = new Array(400).fill(0);           // one very busy search: capped at twice a second...
    const used = Array.from({ length: 6 }, (_, i) => 1 / mixed._every(`m${i}`)).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(used - 7.2) < 0.0005, String(used));   // ...and what it can't use goes to the others
  });

  test("a network cut never leads to the long pause", () => {
    const p = new Pacer(10, 30, 1, 7);
    assert.deepEqual(Array.from({ length: 8 }, () => p.failed()), [30, 60, 120, 240, 300, 300, 300, 300]);
    assert.equal(p.throttled(), 300);                     // one real refusal after it: not "5 in a row"
    assert.equal(p.throttled(99999), 3600);
  });

  test("stop is measured from the last search not the whole pass", async () => {
    const seen = [];
    const e = engine({ a: { search: "a" }, b: { search: "b" } }, (s, n) => [{ id: n }]);
    let tick = 100;
    e.clock = () => tick++;
    e.memory.save = () => seen.push(e.memory.last_loop);
    await passes(e, 1);
    assert.equal(new Set(seen).size, 3);                  // after each search, then at the end
  });

  test("env file last line wins and old notepad encoding", () => {
    const d = tempdir();
    const file = path.join(d, ".env");
    fs.writeFileSync(file, bytes("ZZ_TEST_A=1\nZZ_TEST_B=£\nZZ_TEST_A=2\n", "cp1252"));
    try {
      config._load_env(file);
      assert.deepEqual([process.env.ZZ_TEST_A, process.env.ZZ_TEST_B], ["2", "£"]);
    } finally {
      delete process.env.ZZ_TEST_A;
      delete process.env.ZZ_TEST_B;
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  test("computer that slept memorizes a planned pause does not", async () => {
    let e, now, quietList;
    for (const [planned, real, silent] of [[3600, 3605, false], [10, 4000, true]]) {
      e = engine({ a: { search: "a" }, b: { search: "b" } }, (s, n) => [{ id: n }]);
      now = [1000.0];
      e.clock = () => now[0];
      e.pacer.delay = () => planned;
      e.pacer.wait = async () => { now[0] += real; };
      quietList = [];
      const eng = e;
      e.process = async (name) => { quietList.push([name, eng.silent_once.has(name)]); };
      await passes(e, 1);
      assert.deepEqual(quietList[0], ["a", silent]);      // 1 h asked by Vinted is not a sleep
    }
    e.silent_once = new Set();
    e.pacer.delay = () => 0;
    delete e.pacer.wait;
    now[0] += 4000;                                       // asleep between two passes
    quietList.length = 0;
    await passes(e, 1);
    assert.deepEqual(quietList, [["a", true], ["b", true]]);
  });

  test("computer that slept during a search or an alert memorizes", async () => {
    for (const [where, asleep, silent] of [["search", 3600, true], ["failed", 3600, true], ["search", 50, false],
                                           ["process", 3600, true], ["process", 600, false]]) {
      const now = [1000.0], calls = [];
      const search = async (f) => {
        calls.push(f.search);
        if (calls.length === 3 && where !== "process") {
          now[0] += asleep;
          if (where === "failed") throw new TimeoutError();
        }
        return [];
      };
      const e = engine({ a: { search: "a" }, b: { search: "b" } }, () => []);
      e.busy_first = false;
      e.process = nothing;
      e.clock = () => now[0];
      e.pacer.delay = () => 0;
      e.source.search = search;
      await passes(e, 1);
      e.process = async (name) => {
        if (where === "process" && name === "a" && calls.length === 3) now[0] += asleep;
      };
      e.silent_once = new Set();
      await passes(e, 1);
      assert.equal(e.silent_once.size > 0, silent, `${where} ${asleep}`);
    }
  });

  test("same size however it is written", () => {
    for (const [a, b] of [["42,5", "42.5"], ["EU 43", "43"], ["eu43", "43"], [43.0, "43"], ["m", "M"], [null, ""], [" 42 2/3", "42 2/3"],
                          ["62 cm", "62"], ["3 – 6 mois", "3-6 MOIS"]]) {
      assert.equal(size_key(a), size_key(b));
    }
    for (const [a, b] of [["42", "42.5"], ["42 2/3", "42"], ["L", "XL"], ["IT 43", "43"]]) assert.notEqual(size_key(a), size_key(b));
  });

  test("words of every country", () => {
    for (const [phrase, title, ok] of [["παιδικά", "Nike hoodie", false], ["παιδικά", "Nike ΠΑΙΔΙΚΑ", true], ["płaszcz", "Plaszcz Burberry", true],
                                       ["plaszcz", "Płaszcz", true], ["strasse", "Straße", true], ["trøje", "Troje", true], ["", "x", false],
                                       ["!", "x", false], ["501", "Levi's 501™", true], ["pl", "Płaszcz", false], ["été", "Robe d'ete", true]]) {
      assert.equal(has_phrase(phrase, plain(title)), ok, `${phrase} ${title}`);
    }
    assert.equal(match({ price: 5, brand: "", title: "t" }, { brand: ["®"] })[0], false);
    assert.ok(match({ price: 5, brand: "ΜΟΔΑ", title: "t" }, { brand: ["μόδα"] })[0]);
  });

  test("every size of a label counts", () => {
    const f = { brand: ["X"], sizes: ["60", "M", "42 2/3"] };
    const it = { price: 5, brand: "X", title: "t" };
    for (const [label, ok] of [["3 mois / 60 cm", true], ["38 / M", true], ["S/M", true], ["M | 43–46", true], ["42 2/3", true],
                               ["L / 40 / 12", false], ["62 cm", false], ["42", false], ["2", false], ["", false], [null, false]]) {
      assert.equal(match({ ...it, size: label }, f)[0], ok, String(label));
    }
    assert.ok(match({ ...it, size: "3 mois", size_label: "3 mois / 60 cm" }, f)[0]);
    for (const [label, wanted, ok] of [["W30 | FR 40", "W30", true], ["W30 | FR 40", "30", true], ["W30 | FR 40", "40", false],   // real ones
                                       ["W30 | FR 40", "W40", false], ["6-9 mois / 68 cm", "68", true], ["6-9 mois / 68 cm", "6-9 mois", true],
                                       ["3-6 mois / 62 cm", "6 mois", false], ["42,5", "42.5", true], ["EU\u00a036", "36", true],
                                       ["10 ans / 140 cm", "10 ans", true], ["10 ans / 140 cm", "10", false]]) {
      assert.equal(match({ ...it, size: label }, { brand: ["X"], sizes: [wanted] })[0], ok, `${label} ${wanted}`);
    }
    for (const [label, wanted, ok] of [["42/43", "43", true], ["42/43", "42", true], ["42/43", "W42", false], ["33/32", "W33", true],
                                       ["33/32", "32", false]]) {
      assert.equal(match({ ...it, size: label }, { brand: ["X"], sizes: [wanted] })[0], ok, `${label} ${wanted}`);
    }
    for (const [a, b, same] of [["UK8", "UK 8", true], ["uk 8,0", "UK8", true], ["6mois", "6 mois", true], ["UK 8", "8", false]]) {
      assert.equal(match({ ...it, size: a }, { brand: ["X"], sizes: [b] })[0], same, `${a} ${b}`);
    }
    assert.ok(match({ price: 99, brand: "Y", title: "t" }, { brand: ["X"], max_price: 5 })[1].includes("brand"));
    assert.ok(match({ price: 99, brand: "X", title: "t" }, { keywords: ["zelda"], max_price: 5 })[1].includes("not a"));
    const g = { brand: ["X"], sizes: ["W33", "6 mois", "38"] };
    for (const [label, ok] of [["W33 L32", true], ["W33/L32", true], ["33x32", true], ["33 L32", true], ["W32 L33", false], ["32x33", false],
                               ["6 mois - 68 cm", true], ["6 mois (68 cm)", true], ["3 - 6 mois", false], ["FR 38", true], ["38 (FR)", true],
                               ["T38", true], ["IT 38", false], ["38 2/3", false]]) {
      assert.equal(match({ ...it, size: label }, g)[0], ok, label);
    }
  });

  test("one unreadable listing never blocks the others", async () => {
    const e = engine({ a: { search: "a" } }, () => []);
    const sent = [];
    e.verbose = false;
    e.dispatcher = { async deliver(channel, name, listing) { sent.push(listing.id); return "sent"; } };
    e.buyer = { handle: () => "off" };
    e.memory.remember = (name, ids) => { for (const i of ids) e.memory.seen.add(key(name, i)); };
    const f = { search: "a", brand: ["X"], channel: "c", max_price: 9 };
    const good = { title: "t", brand: "X", price: 5, url: "" };
    await Engine.prototype.process.call(e, "a", f, [{ ...good, id: 3 }, { id: 2, title: "t", brand: "X" }, { ...good, id: 1 }]);
    assert.deepEqual(sent, [1, 3]);
    assert.ok(e.memory.seen.has(key("a", 2)));
  });

  test("the pause vinted asked for survives a restart", () => {
    const now = [1000.0];
    const p = new Pacer(10, 30, 1, 7, { clock: () => now[0] });
    for (let k = 0; k < 5; k++) p.throttled(null);
    const kept = p.state();
    const again = new Pacer(10, 30, 1, 7, { clock: () => now[0] });
    assert.equal(again.resume(kept), 1800);
    assert.deepEqual([again.delay(), again.refusals], [1800, 5]);
    for (const bad of [[0, 0], null, "x", [now[0] + 99999, 5], [now[0] - 5, 5]]) {
      const fresh = new Pacer(10, 30, 1, 7, { clock: () => now[0] });
      assert.deepEqual([fresh.resume(bad), fresh.delay()], [0, 0], String(bad));
    }
    p.failed();
    p.success();
    assert.deepEqual(p.state(), [0, 0]);
  });

  test("a refusal is saved and a success clears it", async () => {
    const e = engine({ a: { search: "a" } }, () => []);
    const now = [1000.0];
    e.clock = () => now[0];
    e.process = nothing;
    e.pacer = new Pacer(10, 10, 1, 1, { clock: e.clock, sleep: async (s) => { now[0] += s; } });
    const good = e.source.search;
    e.source.search = async () => { throw new Throttled(null); };
    await passes(e, 1);
    assert.deepEqual(e.memory.pause, [now[0] + 30, 1]);
    e.source.search = good;
    await passes(e, 1);
    assert.deepEqual(e.memory.pause, [0, 0]);
  });

  test("a restart keeps waiting", () => {
    const d = tempdir();
    try {
      const first = engine({ a: { search: "a" } }, () => []);
      first.memory = new Memory(d);
      first.memory.pause = [first.clock() + 1200, 5];
      first.memory.save();
      const logs = [];
      const e = engine({ a: { search: "a" } }, () => []);
      e.memory = new Memory(d);
      e.log = (m) => logs.push(m);
      e.pacer = new Pacer(10, 30, 1, 7, { clock: e.clock });
      Engine.prototype.start.call(e);
      assert.ok(logs.some((l) => l.includes("before the restart")));
      assert.ok(e.pacer.delay() > 1100);
    } finally {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  test("a file being read is retried", () => {
    const d = tempdir();
    const tries = [];
    const real = fs.renameSync, realSleep = memory.sleep_sync;
    fs.renameSync = (a, b) => {
      tries.push(a);
      if (tries.length < 3) throw Object.assign(new Error("busy"), { code: "EPERM" });
      real(a, b);
    };
    memory.sleep_sync = () => {};
    try {
      memory.write_atomic(path.join(d, "x.json"), { a: 1 });
      assert.deepEqual([tries.length, memory.read_json(path.join(d, "x.json"), null)], [3, { a: 1 }]);
    } finally {
      fs.renameSync = real;
      memory.sleep_sync = realSleep;
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  test("one channel however it is typed", () => {
    for (const typed of ["vintage-denim", "#Vintage-Denim", " vintage denim "]) {
      assert.equal(clean("a", { brand: "X", channel: typed })[0].channel, "vintage-denim");
    }
    assert.equal(clean("a", { brand: "X" })[0].channel, "console");
  });

  test("a quiet bot says it is still searching", async () => {
    const e = engine({ a: { search: "a" } }, () => []);
    const now = [1000.0], logs = [];
    e.clock = () => now[0];
    e.log = (m) => logs.push(m);
    e.resume_after_min = 999;
    e.busy_first = false;
    e.process = nothing;
    for (let k = 0; k < 40; k++) {
      await passes(e, 1);
      now[0] += 60;
    }
    assert.deepEqual(logs.filter((l) => l.includes("Still")), ["🔎 Still searching: 31 search(es) answered in the last 30 min."]);
  });

  test("demo runs until every simulated event", async () => {
    const keys = ["FAKE_LISTINGS_FILE", "FILTERS_FILE", "DATA_DIR", "SOURCE"];
    const old = Object.fromEntries(keys.map((k) => [k, config[k]]));
    const d = tempdir();
    const shown = [];
    const realLog = console.log;
    try {
      fs.writeFileSync(path.join(d, "l.json"), JSON.stringify({ throttle_on_passes: [4], listings: [
        { id: 1, title: "t", brand: "X", price: 1, url: "u" }] }));
      fs.writeFileSync(path.join(d, "f.json"), JSON.stringify({ a: { brand: "X" } }));
      config.FAKE_LISTINGS_FILE = path.join(d, "l.json");
      config.FILTERS_FILE = path.join(d, "f.json");
      config.DATA_DIR = d;
      console.log = (...a) => shown.push(a.join(" "));
      await main.demo();
      console.log = realLog;
      assert.ok(shown.join("\n").includes("pass 5"));
      assert.ok(shown.join("\n").includes("slow down"));
    } finally {
      console.log = realLog;
      Object.assign(config, old);
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  test("extra requests use extra turns", async () => {
    const now = [0.0], slept = [];
    const p = new Pacer(10, 10, 1, 1, { clock: () => now[0], sleep: async (s) => { slept.push(s); now[0] += s; } });
    await p.wait();
    p.charge(2);
    await p.wait();
    assert.deepEqual(slept, [30]);
  });

  test("dashes in titles are spaces", () => {
    for (const [phrase, title] of [["501", "Levi's 501–jeans"], ["zip up", "Zip-up sweat"], ["carhartt wip", "Carhartt-WIP vest"]]) {
      assert.ok(has_phrase(phrase, plain(title)), title);
    }
  });

  test("first pass keeps the newest ids", () => {
    const d = tempdir();
    try {
      const m = new Memory(d, { cap: 3 });
      m.remember("a", [9, 8, 7, 6].reverse());
      assert.deepEqual(m.seen.a, [7, 8, 9]);
    } finally {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  test("shared answer waits for no turn", async () => {
    const e = engine({ a: { search: "a" }, b: { search: "b" } }, (s, n) => [{ id: n }], ["b"]);
    await passes(e, 3);
    assert.deepEqual([e.pacer.waits, e.source.asked.length], [3, 6]);
  });

  test("searches leave without waiting for the answers", async () => {
    const e = engine({ a: { search: "a" }, b: { search: "b" }, c: { search: "c" } }, (s, n) => [{ id: n }]);
    const running = [0], most = [0];
    e.source.search = async (f) => {                      // Vinted takes a moment to answer
      e.source.asked.push(f.search);
      running[0] += 1;
      most[0] = Math.max(most[0], running[0]);
      await sleep(0.01);
      running[0] -= 1;
      return [{ id: 1 }];
    };
    await passes(e, 1);
    assert.deepEqual([most[0], e.source.asked], [3, ["a", "b", "c"]]);   // side by side
  });

  test("live searches never wait for discord", async () => {
    const e = engine({ a: { search: "a" } }, (s, n) => [{ id: n }]);
    e.wait_alerts = false;                                // the real Vinted source
    const order = [];
    e.process = async (name, f, items) => {               // Discord takes a moment
      order.push(["start", items[0].id]);
      await sleep(0.02);
      order.push(["end", items[0].id]);
    };
    for (let k = 0; k < 2; k++) {
      ctx.now += 1;
      await e.run_pass();
    }
    const early = order.length;                           // both searches done, alerts still going
    await Promise.all(Object.values(e.chains).map((job) => job.promise));
    assert.ok(early < 4);
    assert.deepEqual(order, [["start", 1], ["end", 1], ["start", 2], ["end", 2]]);   // one filter: in order
  });

  test("search that keeps failing never starves the others", async () => {
    const answers = (s, n) => {
      if (s === "bad") throw new ConnectionError("strange answer");
      return [{ id: n }];
    };
    const e = engine({ bad: { search: "bad" }, good: { search: "good" } }, answers);
    await passes(e, 5);
    assert.equal(count(e.source.asked, "good"), 3);       // passes 3, 4, 5: "bad" goes last
  });
});

describe("TestV7", () => {
  test("r6 channel memory survives restart", async () => {
    /* A listing sent by filter A is not re-sent by filter B on the same channel after a short restart. */
    const d = tempdir();
    try {
      const file = path.join(d, "sent.json");
      const rec = new Recorder();
      const it = { id: 7, title: "x", price: 10 };
      assert.equal(await new Dispatcher(rec, { log: quiet, path: file }).deliver("deals", "a", it), "sent");
      const again = new Dispatcher(rec, { log: quiet, path: file });     // restart: new object, same data/
      assert.equal(await again.deliver("deals", "b", it), "duplicate");
    } finally {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  test("r7 reserved port is not already running", async () => {
    /* A Windows reserved port (error 10013) must not be mistaken for a second copy. */
    const net = require("net");
    const { EventEmitter } = require("events");
    const lock = require("../lock");
    const real = net.createServer, realLog = console.log;
    net.createServer = () => {
      const s = new EventEmitter();
      s.listen = () => {
        process.nextTick(() => s.emit("error", Object.assign(new Error("access denied"), { code: "EACCES" })));
        return s;
      };
      s.close = () => {};
      s.unref = () => {};
      return s;
    };
    console.log = () => {};
    try {
      assert.equal(await lock.acquire("k", 2), null);   // starts anyway, no exit
    } finally {
      net.createServer = real;
      console.log = realLog;
    }
  });
});

describe("TestV9", () => {
  test("reactivated filter starts fresh", () => {
    /* A filter switched off then on again memorizes on its next search instead of alerting the backlog. */
    const fp = (f) => f.search;
    const d = tempdir();
    try {
      let m = new Memory(d);
      m.sync_fingerprints({ a: { search: "x", active: true } }, fp);
      m.remember("a", [1, 2]);
      m.sync_fingerprints({ a: { search: "x", active: false } }, fp);
      m.save();
      m = new Memory(d);                                  // survives a restart too
      m.sync_fingerprints({ a: { search: "x", active: true } }, fp);
      assert.ok(m.needs_first_pass("a"));
    } finally {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  test("fake and real memories are separate", () => {
    /* node main.js keeps its memory in data/<SOURCE>/, so fake replay ids never stand in for real ones. */
    const src = fs.readFileSync(require.resolve("../main"), "utf8");
    assert.ok(src.includes("path.join(config.DATA_DIR, config.SOURCE)"));
  });
});

"use strict";
/* "Already seen" memory and bot state, saved in data/ with atomic writes.
   Also the small helpers every file of the bot shares (settings lists, numbers in messages, waiting). */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

// ---------- Shared helpers ----------

class PyError extends Error {
  constructor(message = "") {
    super(message);
    this.name = new.target.name;
  }
}
class KeyError extends PyError {}              // a listing without a key it needs
class ValueError extends PyError {}            // a value that can't be read
class AttributeError extends PyError {}
class NotImplementedError extends PyError {}   // a feature that comes with another skill
class TimeoutError extends PyError {}          // no answer in time

function dict(from) {
  /* A table of names (filters, channels): no hidden keys, so any name works. */
  const d = Object.create(null);
  if (from) Object.assign(d, from);
  return d;
}

function has(obj, key) {
  return obj !== null && obj !== undefined && Object.prototype.hasOwnProperty.call(obj, key);
}

function get(obj, key, otherwise) {
  return has(obj, key) ? obj[key] : otherwise;
}

function need(obj, key) {
  /* obj[key], or a KeyError when it isn't there (one odd listing is reported, never read as "nothing"). */
  if (!has(obj, key)) throw new KeyError(`'${key}'`);
  return obj[key];
}

function has_attr(obj, name) {
  return obj !== null && obj !== undefined && name in Object(obj);
}

function attr(obj, name, otherwise) {
  return has_attr(obj, name) ? obj[name] : otherwise;
}

function isDict(x) {
  return x !== null && typeof x === "object" && !Array.isArray(x) && !(x instanceof Map) && !(x instanceof Set);
}

function truthy(x) {
  /* Empty lists and empty blocks count as nothing, like an empty text. */
  if (Array.isArray(x)) return x.length > 0;
  if (x instanceof Map || x instanceof Set) return x.size > 0;
  if (isDict(x)) return Object.keys(x).length > 0;
  return Boolean(x);
}

function keys_of(names) {
  /* The names in a list, a set or a table. */
  if (names instanceof Map) return [...names.keys()];
  if (Array.isArray(names) || names instanceof Set) return [...names];
  return Object.keys(names || {});
}

function same(a, b) {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

function pyStr(x) {
  if (x === null || x === undefined) return "None";
  if (x === true) return "True";
  if (x === false) return "False";
  return String(x);
}

function typeName(x) {
  if (x === null || x === undefined) return "NoneType";
  if (x instanceof Error) return x.name && x.name !== "Error" ? x.name : (x.constructor && x.constructor.name) || "Error";
  return (x.constructor && x.constructor.name) || typeof x;
}

function errText(e) {
  return e instanceof Error ? e.message : String(e);
}

const PY_SPACE = /[\t\n\v\f\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/;

function digit_value(c) {
  /* 0 to 9 for a digit of any script ("٣" is 3): digits come in runs of ten, from 0. */
  const cp = c.codePointAt(0);
  let start = cp;
  while (/\p{Nd}/u.test(String.fromCodePoint(start - 1))) start -= 1;
  return (cp - start) % 10;
}

function pyFloat(text) {
  /* A number as typed: " 5 ", "5.", ".5", "1e3", "1_000", "inf", "nan". null if it isn't one (like Python's float()). */
  let t = "";
  for (const c of String(text)) {             // spaces of any kind are spaces, digits of any script are digits
    if (c.codePointAt(0) < 127) t += c;
    else if (PY_SPACE.test(c)) t += " ";
    else if (/\p{Nd}/u.test(c)) t += String(digit_value(c));
    else return null;                         // any other letter: not a number ("40" + an invisible mark too)
  }
  t = t.replace(/^[ \t\n\v\f\r]+|[ \t\n\v\f\r]+$/g, "");
  const m = /^([+-]?)(?:(inf(?:inity)?|nan)|(\d(?:_?\d)*(?:\.(?:\d(?:_?\d)*)?)?|\.\d(?:_?\d)*)([eE][+-]?\d(?:_?\d)*)?)$/i.exec(t);
  if (!m) return null;
  if (m[2]) {
    const v = m[2].toLowerCase() === "nan" ? NaN : Infinity;
    return m[1] === "-" ? -v : v;
  }
  return Number(m[1] + (m[3] + (m[4] || "")).replace(/_/g, ""));
}

function toFloat(v) {
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return Number(v);
  if (typeof v === "string") {
    const n = pyFloat(v);
    if (n === null) throw new ValueError(`could not convert string to float: '${v}'`);
    return n;
  }
  throw new TypeError(`float() argument must be a string or a real number, not '${typeName(v)}'`);
}

function toInt(v) {
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new ValueError("cannot convert float to integer");
    return Math.trunc(v);
  }
  if (typeof v === "boolean") return Number(v);
  if (typeof v === "string") {
    const t = v.trim();
    if (/^[+-]?\d(?:_?\d)*$/.test(t)) return Number(t.replace(/_/g, ""));
    throw new ValueError(`invalid literal for int() with base 10: '${v}'`);
  }
  throw new TypeError(`int() argument must be a string or a real number, not '${typeName(v)}'`);
}

function num(x) {
  /* A price to compare: a number, never a text. */
  if (typeof x === "number") return x;
  if (typeof x === "boolean") return Number(x);
  throw new TypeError(`'<' not supported with '${typeName(x)}'`);
}

function pyMod(a, b) {
  /* The remainder that follows the divisor's sign: -1 % 24 = 23 (hours over midnight). */
  let m = a % b;
  if (m && (b < 0) !== (m < 0)) m += b;
  return m;
}

function g(x) {
  /* A number in a message, short: 20, 12.5, 0.125 (like Python's {x:g}). */
  if (typeof x === "boolean") x = Number(x);
  if (typeof x !== "number") throw new ValueError(`Unknown format code 'g' for object of type '${typeName(x)}'`);
  if (Number.isNaN(x)) return "nan";
  if (!Number.isFinite(x)) return x > 0 ? "inf" : "-inf";
  if (x === 0) return Object.is(x, -0) ? "-0" : "0";
  const [mant, e] = x.toExponential(5).split("e");
  const exp = Number(e);
  if (exp < -4 || exp >= 6) {
    return `${mant.replace(/\.?0+$/, "")}e${exp < 0 ? "-" : "+"}${String(Math.abs(exp)).padStart(2, "0")}`;
  }
  return x.toFixed(5 - exp).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

function f0(x) {
  /* A number without decimals, a tie to the even one (like Python's {x:.0f}). */
  if (typeof x !== "number") x = Number(x);
  if (Number.isNaN(x)) return "nan";
  if (!Number.isFinite(x)) return x > 0 ? "inf" : "-inf";
  let r = Math.round(x);
  if (Math.abs(x % 1) === 0.5) r = 2 * Math.round(x / 2);
  return Object.is(r, -0) || (r === 0 && x < 0) ? "-0" : String(r);
}

function fixed(x, digits) {
  /* A number with this many decimals, a tie to the even one (like Python's {x:.2f}). */
  if (typeof x !== "number") x = Number(x);
  if (Number.isNaN(x)) return "nan";
  if (!Number.isFinite(x)) return x > 0 ? "inf" : "-inf";
  const near = x.toFixed(digits);
  const long = Math.abs(x).toFixed(Math.min(100, digits + 25));
  const dot = long.indexOf(".");
  if (!/^50*$/.test(long.slice(dot + 1 + digits))) return near;     // not exactly half way
  const cut = digits ? long.slice(0, dot + 1 + digits) : long.slice(0, dot);
  return Number(cut[cut.length - 1]) % 2 === 0 ? (x < 0 ? "-" : "") + cut : near;
}

function pyJson(value, sort_keys = false) {
  /* JSON written the classic way: {"a": 1, "b": [1, 2]}, accents as \u00e9. */
  const out = (v) => {
    if (v === null || v === undefined) return "null";
    if (v === true) return "true";
    if (v === false) return "false";
    if (typeof v === "number") {
      if (Number.isNaN(v)) return "NaN";
      if (!Number.isFinite(v)) return v > 0 ? "Infinity" : "-Infinity";
      return String(v);
    }
    if (typeof v === "string") {
      return JSON.stringify(v).replace(/[\u007f-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
    }
    if (Array.isArray(v)) return "[" + v.map(out).join(", ") + "]";
    const names = Object.keys(v);
    if (sort_keys) names.sort();
    return "{" + names.map((k) => out(k) + ": " + out(v[k])).join(", ") + "}";
  };
  return out(value);
}

function sleep(seconds) {
  /* Wait without blocking the rest of the bot. */
  return new Promise((resolve) => {
    let left = Math.max(0, Number(seconds) || 0) * 1000;
    const step = () => {
      const now = Math.min(left, 2 ** 31 - 1);
      left -= now;
      setTimeout(left > 0 ? step : resolve, now);
    };
    step();
  });
}

function tick() {
  /* Let everything that is ready run, then go on. */
  return new Promise((resolve) => setImmediate(resolve));
}

function sleep_sync(seconds) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, seconds * 1000);
}

class Task {
  /* Work running on its own (a search, alerts being sent): look at it with done(), or wait for it with await. */
  constructor(promise) {
    this._done = false;
    this._failed = false;
    this._error = undefined;
    this._result = undefined;
    this.promise = Promise.resolve(promise);
    this.promise.then(
      (r) => { this._done = true; this._result = r; },
      (e) => { this._done = true; this._failed = true; this._error = e; });
  }

  done() { return this._done; }

  cancelled() { return false; }

  exception() { return this._failed ? this._error : null; }

  result() {
    if (this._failed) throw this._error;
    return this._result;
  }

  then(ok, fail) { return this.promise.then(ok, fail); }
}

function task(work) {
  /* Start work on its own, a moment later (like asyncio.ensure_future). */
  return new Task(Promise.resolve().then(work));
}

// ---------- Files ----------

const ANSI_PAGES = { 874: "windows-874", 932: "shift_jis", 936: "gbk", 949: "euc-kr", 950: "big5" };

function system_ansi() {
  /* This computer's own "ANSI" alphabet (Polish, French...), as Windows says it. */
  if (process.platform !== "win32") return "windows-1252";
  try {
    const out = execFileSync("reg", ["query", "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Nls\\CodePage", "/v", "ACP"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true, timeout: 5000 });
    const n = Number((/ACP\s+REG_SZ\s+(\d+)/.exec(out) || [])[1]);
    return ANSI_PAGES[n] || (n >= 1250 && n <= 1258 ? `windows-${n}` : "windows-1252");
  } catch (e) {
    return "windows-1252";
  }
}

exports.ANSI = null;      // this computer's own "ANSI" alphabet: found the first time a file needs it

function decode(raw) {
  /* A file's text: UTF-8 (Notepad may add a hidden mark at the start), else this computer's "ANSI". */
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(raw);
  } catch (e) {
    exports.ANSI = exports.ANSI || system_ansi();
    return new TextDecoder(exports.ANSI).decode(raw);       // saved by an old Notepad ("ANSI")
  }
}

function read_json(file, otherwise) {
  let raw;
  try {
    raw = fs.readFileSync(file);
  } catch (e) {
    if (e.code === "ENOENT") return otherwise;
    throw e;
  }
  try {
    return JSON.parse(decode(raw));
  } catch (e) {
    return otherwise;
  }
}

function is_utf8(file) {
  let raw;
  try {
    raw = fs.readFileSync(file);
  } catch (e) {
    return true;
  }
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(raw);
    return true;
  } catch (e) {
    return false;
  }
}

function write_atomic(file, data) {
  /* Write to file.tmp then swap: a crash mid-write never leaves a half file. */
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp";
  const fd = fs.openSync(tmp, "w");
  try {
    fs.writeSync(fd, JSON.stringify(data, null, 2));
    fs.fsyncSync(fd);                  // on disk before the swap: a power cut never leaves an empty file
  } finally {
    fs.closeSync(fd);
  }
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (e) {                      // Windows: a backup or an antivirus is reading the file right now
      if (!["EPERM", "EACCES", "EBUSY"].includes(e.code) || attempt === 19) throw e;
      exports.sleep_sync(0.1);
    }
  }
}

// ---------- The memory ----------

class Memory {
  constructor(data_dir, { cap = 300 } = {}) {
    this.cap = cap;
    this.seen_path = path.join(data_dir, "seen.json");
    this.state_path = path.join(data_dir, "state.json");
    const raw = read_json(this.seen_path, {});
    this.seen = dict();
    if (isDict(raw)) for (const [n, ids] of Object.entries(raw)) this.seen[n] = Array.from(ids);
    let state = read_json(this.state_path, null);
    this.state_lost = Object.keys(this.seen).length > 0 && !isDict(state);   // memory without its state: stop time unknown
    state = isDict(state) ? state : {};
    this.last_loop = get(state, "last_loop", 0);
    this.pause = get(state, "pause", [0, 0]);          // Vinted's "slow down": until when, how many refusals in a row
    this.fingerprints = dict(get(state, "fingerprints", {}));
    this.epoch = dict();       // filter -> resets so far (an answer from before a reset is dropped)
    this.retry_path = path.join(data_dir, "retry.json");     // failed alerts survive a restart
    const saved = read_json(this.retry_path, {});
    this.retry = dict();
    if (isDict(saved)) {
      for (const [n, w] of Object.entries(saved)) {
        if (isDict(w)) this.retry[n] = new Map(Object.entries(w).map(([k, v]) => [Number(k), v]));
      }
    }
    this.dirty = true;         // something to write (the files aren't rewritten when nothing changed)
  }

  needs_first_pass(name) {
    return !(name in this.seen);
  }

  has_seen(name, item_id) {
    return (this.seen[name] || []).includes(item_id);
  }

  remember(name, ids) {
    if (!(name in this.seen)) this.seen[name] = [];
    const known = this.seen[name];
    for (const i of ids) {
      if (!known.includes(i)) known.push(i);
    }
    if (this.cap > 0 && known.length > this.cap) known.splice(0, known.length - this.cap);   // keep only the most recent ids
    this.dirty = true;
  }

  reset(name) {
    delete this.seen[name];
    this.epoch[name] = get(this.epoch, name, 0) + 1;    // answers already on their way for it are now stale
    delete this.retry[name];
    this.dirty = true;
  }

  sync_fingerprints(filters, fingerprint) {
    /* Reset filters whose SEARCH criteria changed. Returns their names. */
    const changed = [];
    const known = [...new Set([...Object.keys(this.seen), ...Object.keys(this.fingerprints)])];
    for (const name of known.filter((n) => !truthy(get(get(filters, n, {}), "active")))) {
      this.reset(name);                 // switched off or removed: forget, so switching back on starts fresh
      delete this.fingerprints[name];
    }
    for (const [name, f] of Object.entries(filters)) {
      if (!truthy(get(f, "active"))) continue;
      const fp = fingerprint(f);
      if (name in this.fingerprints && this.fingerprints[name] !== fp) {
        this.reset(name);
        changed.push(name);
      }
      this.fingerprints[name] = fp;
    }
    return changed;
  }

  downtime_minutes(now) {
    return !this.last_loop ? null : (now - this.last_loop) / 60;
  }

  save_state() {
    write_atomic(this.state_path, { last_loop: this.last_loop, fingerprints: this.fingerprints, pause: this.pause });
  }

  save() {
    write_atomic(this.seen_path, this.seen);
    this.save_state();
    const retry = {};
    for (const [n, w] of Object.entries(this.retry)) {
      if (truthy(w)) retry[n] = Object.fromEntries([...w].map(([k, v]) => [String(k), v]));
    }
    write_atomic(this.retry_path, retry);
    this.dirty = false;
  }
}

Object.assign(exports, {
  PyError, KeyError, ValueError, AttributeError, NotImplementedError, TimeoutError,
  dict, has, get, need, has_attr, attr, isDict, truthy, keys_of, same, pyStr, typeName, errText,
  pyFloat, toFloat, toInt, num, pyMod, g, f0, fixed, pyJson, sleep, tick, sleep_sync, Task, task,
  decode, read_json, is_utf8, write_atomic, Memory,
});

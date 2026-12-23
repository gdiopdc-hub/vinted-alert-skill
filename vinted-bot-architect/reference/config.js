"use strict";
/* All settings live here. Values come from .env (if it exists), otherwise from the defaults below. */
const fs = require("fs");
const path = require("path");
const { decode, g, pyFloat } = require("./memory");

const BASE = __dirname;
exports.BASE = BASE;

function _load_env(file) {
  /* Tiny .env reader (KEY=VALUE per line). Real environment variables win over the file. */
  let raw;
  try {
    raw = fs.readFileSync(file);
  } catch (e) {
    if (e.code === "ENOENT") return;
    throw e;
  }
  const values = new Map();
  for (let line of decode(raw).split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/)) {
    line = line.trim();
    if (line && !line.startsWith("#") && line.includes("=")) {
      const at = line.indexOf("=");
      const key = line.slice(0, at).trim();
      let value = line.slice(at + 1).trim();
      if (value.length > 1 && value[0] === value[value.length - 1] && (value[0] === '"' || value[0] === "'")) {
        value = value.slice(1, -1);                 // "quoted" = quoted
      }
      if (key) values.set(key, value);              // the same setting twice: the last line wins
    }
  }
  for (const [key, value] of values) {
    if (!(key in process.env)) process.env[key] = value;
  }
}
exports._load_env = _load_env;

function getenv(name, otherwise) {
  return name in process.env ? process.env[name] : otherwise;
}

function _num(name, otherwise) {
  const raw = getenv(name, otherwise);
  const number = typeof raw === "number" ? raw : pyFloat(raw);
  if (number === null || !Number.isFinite(number)) {          // "nan" would switch off every limit
    console.log(`⚠️ Setting ${name} is not a number, using ${otherwise}.`);
    return Number(otherwise);
  }
  return number;
}

function load() {
  _load_env(path.join(BASE, ".env"));

  // Where to search
  exports.VINTED_DOMAIN = getenv("VINTED_DOMAIN", "www.vinted.co.uk");
  exports.CURRENCY_SYMBOL = getenv("CURRENCY_SYMBOL", "£");
  exports.SOURCE = getenv("SOURCE", "fake");         // fake = offline test data, vinted = real search (search skill)
  exports.VINTED_DOMAIN = exports.VINTED_DOMAIN.trim().toLowerCase().split("://").pop().split("/")[0];   // https://www.vinted.fr/ = www.vinted.fr
  if (exports.VINTED_DOMAIN.startsWith("vinted.")) exports.VINTED_DOMAIN = "www." + exports.VINTED_DOMAIN;
  exports.SOURCE = exports.SOURCE.trim().toLowerCase();
  if (!["fake", "vinted"].includes(exports.SOURCE)) {
    console.log(`⚠️ SOURCE=${exports.SOURCE} is not known (fake or vinted): using fake, offline.`);
    exports.SOURCE = "fake";
  }

  // Secrets (only in .env, never in code)
  exports.DISCORD_TOKEN = getenv("DISCORD_TOKEN", "");

  // The pace: seconds between two Vinted pages for the WHOLE bot, longer at night (R11)
  exports.SECONDS_PER_PAGE = _num("SECONDS_PER_PAGE", 20);
  exports.NIGHT_START = _num("NIGHT_START", 3);
  exports.NIGHT_END = _num("NIGHT_END", 8);
  exports.NIGHT_SECONDS_PER_PAGE = _num("NIGHT_SECONDS_PER_PAGE", 60);
  if (exports.SECONDS_PER_PAGE < 20) {      // someone reloading the page again and again: never faster
    console.log("⚠️ SECONDS_PER_PAGE below 20 is not allowed: using 20.");
  }
  exports.SECONDS_PER_PAGE = Math.min(Math.max(exports.SECONDS_PER_PAGE, 20.0), 3600.0);
  exports.NIGHT_SECONDS_PER_PAGE = Math.min(Math.max(exports.NIGHT_SECONDS_PER_PAGE, exports.SECONDS_PER_PAGE), 3600.0);
  for (const old of ["REQUESTS_PER_SECOND", "NIGHT_REQUESTS_PER_SECOND", "SECONDS_PER_REQUEST", "NIGHT_SECONDS_PER_REQUEST"]) {
    if (getenv(old, "").trim()) {
      console.log(`ℹ️ ${old} (in .env) is from an older version and no longer used: the pace is SECONDS_PER_PAGE ` +
                  `(now ${g(exports.SECONDS_PER_PAGE)}).`);
    }
  }
  exports.SECONDS_PER_REQUEST = exports.NIGHT_SECONDS_PER_REQUEST = 0.125;   // the offline test listings only: nothing leaves the computer
  exports.BUSY_FIRST = getenv("BUSY_FIRST", "1").trim() !== "0";      // the pages with the most new listings are read sooner

  // Memory
  exports.RESUME_AFTER_MIN = _num("RESUME_AFTER_MIN", 5);
  exports.SEEN_CAP = Math.max(200, Math.trunc(_num("SEEN_CAP", 300)));      // never less than a full page of Vinted

  // Also print the listings the searches skipped, and why (1 = yes: long, to check a filter)
  exports.SHOW_SKIPPED = getenv("SHOW_SKIPPED", "0").trim() === "1";

  // Auto-buy: off | test | real
  exports.BUY_MODE = getenv("BUY_MODE", "off").trim().toLowerCase();
  exports.BUY_DAILY_LIMIT_PER_FILTER = _num("BUY_DAILY_LIMIT_PER_FILTER", 0);
  exports.BUY_DAILY_LIMIT_TOTAL = _num("BUY_DAILY_LIMIT_TOTAL", 0);

  // Files
  exports.FILTERS_FILE = path.join(BASE, "filters.json");
  exports.FAKE_LISTINGS_FILE = path.join(BASE, "fake_listings.json");
  exports.DATA_DIR = path.join(BASE, "data");
}

load();
exports.reload = load;       // reads .env and every setting again (the tests use it)

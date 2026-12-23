"use strict";
/* Load, check and live-reload filters.json. */
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { dict, get, has, isDict, truthy, pyStr, toFloat, ValueError, read_json, is_utf8, pyJson } = require("./memory");

// Keys that change WHICH listings a filter finds. Changing one resets the filter's memory.
const SEARCH_KEYS = ["search", "brand", "keywords", "min_price", "max_price", "sizes", "exclude"];

function fingerprint(f) {
  const picked = {};
  for (const k of SEARCH_KEYS) picked[k] = get(f, k, null);
  for (const k of ["type", "category", "condition", "link"]) {     // newer keys: counted only when set (old filters keep their memory)
    if (truthy(get(f, k))) picked[k] = f[k];
  }
  if (get(f, "group") === false) picked.group = false;              // a page of its own: other listings come up
  return crypto.createHash("sha256").update(pyJson(picked, true)).digest("hex").slice(0, 16);
}

function words(value) {
  /* A list of words; one word typed without the [ ] is that word, not its letters. */
  value = Array.isArray(value) ? value : value === null || value === undefined ? [] : [value];
  return value.filter((v) => v !== null && v !== undefined && pyStr(v).trim()).map((v) => pyStr(v).trim());
}

function categories(value) {
  /* Vinted categories: 1206, "1206", or a link copied from Vinted (…/catalog/1206-sweats or …catalog[]=1206). */
  const found = [];
  for (const v of words(value)) {
    let ids = [...v.matchAll(/catalog(?:\/|\[\]=|%5B%5D=)(\d+)/g)].map((m) => m[1]);
    if (!ids.length) ids = /^\d+$/.test(v) ? [v] : [];
    if (!ids.length) return null;
    found.push(...ids.map(Number).filter((i) => !found.includes(i)));
  }
  return found;
}

function link_ok(link) {
  /* An address copied from Vinted that says what to search. (pages.js comes with the search skill.) */
  let pages;
  try {
    pages = require("./pages");
  } catch (e) {
    if (e && e.code === "MODULE_NOT_FOUND" && String(e.message).includes("pages")) return true;
    throw e;
  }
  return pages.read_link(link) !== null;
}

function clean(name, f) {
  /* Return [filter, null] if valid, else [null, reason]. */
  if (!isDict(f)) return [null, "not a block of settings"];
  if (!(truthy(get(f, "search")) || truthy(get(f, "brand")) || truthy(get(f, "link")))) {
    return [null, "needs at least 'search', 'brand' or 'link'"];
  }
  const out = { ...f };
  out.link = pyStr(truthy(get(out, "link")) ? out.link : "").trim();
  if (out.link && !link_ok(out.link)) {
    return [null, "'link' must be the address of a Vinted search or of a brand's page, copied from the browser"];
  }
  for (const key of ["min_price", "max_price"]) {
    if (get(out, key, null) !== null) {
      try {
        out[key] = toFloat(out[key]);
      } catch (e) {
        if (e instanceof TypeError || e instanceof ValueError) return [null, `'${key}' must be a number`];
        throw e;
      }
      if (!Number.isFinite(out[key])) return [null, `'${key}' must be a number`];
    }
  }
  out.brand = words(get(out, "brand"));
  out.keywords = words(get(out, "keywords")).map((k) => k.toLowerCase());
  if (!out.brand.length && !out.keywords.length && !out.link) {
    return [null, 'a filter without "brand" needs "keywords" (e.g. ["denim jacket", "jean jacket"])'];
  }
  const { TYPES, CONDITIONS, condition_key, NEW_ANY, plain } = require("./matcher");
  out.type = words(get(out, "type")).map((t) => t.toLowerCase());
  const unknown = out.type.filter((t) => !has(TYPES, t));
  if (unknown.length) return [null, `'type' ${unknown[0]} is not known (one of: ${Object.keys(TYPES).join(", ")})`];
  out.category = categories(get(out, "category"));
  if (out.category === null) {
    return [null, "'category' must be a Vinted category number or a link copied from a Vinted category page"];
  }
  const wanted = [];
  for (const c of words(get(out, "condition"))) {
    for (const key of NEW_ANY.has(plain(c)) ? ["new_with_tags", "new"] : [condition_key(c)]) {   // "neuf": both new
      if (!wanted.includes(key)) wanted.push(key);
    }
  }
  out.condition = wanted;
  if (out.condition.includes(null)) {
    return [null, `'condition' must be among: ${Object.keys(CONDITIONS).join(", ")} (or Vinted's words, like "very good")`];
  }
  out.sizes = words(get(out, "sizes")).map((s) => s.toUpperCase());
  out.exclude = words(get(out, "exclude")).map((w) => w.toLowerCase());
  out.channel = pyStr(truthy(get(out, "channel")) ? out.channel : "console").trim().replace(/^#+/, "").toLowerCase()
    .split(/\s+/).filter(Boolean).join("-");                // as Discord writes it
  if (!has(out, "active")) out.active = true;
  if (typeof out.active === "string") out.active = ["true", "yes", "1"].includes(out.active.trim().toLowerCase());   // "false" in quotes is still false
  if (typeof get(out, "group") === "string") out.group = !["false", "no", "0"].includes(out.group.trim().toLowerCase());   // "group": "false" too
  return [out, null];
}

class FilterFile {
  constructor(file, { log = (m) => console.log(m) } = {}) {
    this.path = file;
    this.log = log;
    this.mtime = null;
    this.filters = dict();
  }

  load_if_changed() {
    /* True if filters were (re)loaded. A broken file keeps the previous filters. */
    let mtime;
    try {
      mtime = fs.statSync(this.path).mtimeMs;
    } catch (e) {
      if (this.mtime === null) {
        this.log(`⚠️ ${path.basename(this.path)} not found: no filters to run.`);
        this.mtime = -1;
      }
      return false;
    }
    if (mtime === this.mtime) return false;
    this.mtime = mtime;
    const raw = read_json(this.path, null);
    if (!isDict(raw)) {
      const keep = Object.keys(this.filters).length ? "Keeping the previous filters." : "No filter is running.";
      this.log(`⚠️ filters.json is broken (check commas and quotes). ${keep}`);
      return false;
    }
    if (!is_utf8(this.path)) {
      this.log("⚠️ filters.json is not saved in UTF-8: accents may be wrong. In Notepad: Save as, Encoding: UTF-8.");
    }
    const loaded = dict();
    for (const [name, f] of Object.entries(raw)) {
      const [good, problem] = clean(name, f);
      if (problem) this.log(`⚠️ Filter '${name}' skipped: ${problem}.`);
      else loaded[name] = good;
    }
    this.filters = loaded;
    return true;
  }

  active() {
    const out = dict();
    for (const [n, f] of Object.entries(this.filters)) if (truthy(get(f, "active"))) out[n] = f;
    return out;
  }
}

module.exports = { SEARCH_KEYS, fingerprint, words, categories, link_ok, clean, FilterFile };

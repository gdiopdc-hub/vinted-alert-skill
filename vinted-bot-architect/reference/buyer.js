"use strict";
/* Buying seam. OFF by default. "test" only writes what it would buy. The pack never buys: no "real". */
const fs = require("fs");
const path = require("path");
const { get, need, truthy, num, toFloat, pyJson, NotImplementedError } = require("./memory");

class Buyer {
  constructor(mode = "off", { limit_per_filter = 0.0, limit_total = 0.0, journal_path = null, clock = () => Date.now() / 1000 } = {}) {
    this.mode = ["off", "test", "real"].includes(mode) ? mode : "off";
    this.limit_per_filter = limit_per_filter;
    this.limit_total = limit_total;
    this.journal_path = journal_path;
    this.clock = clock;
    this.spent = new Map();   // [day, filter] -> amount
  }

  _today() {
    const d = new Date(this.clock() * 1000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  _spent_today(name = null) {
    const today = this._today();
    let total = 0;
    for (const [key, v] of this.spent) {
      const [d, n] = JSON.parse(key);
      if (d === today && (name === null || n === name)) total += v;
    }
    return total;
  }

  within_budget(name, price) {
    if (this.limit_per_filter <= 0 || this.limit_total <= 0) return false;   // no budget set = no purchase, ever
    return this._spent_today(name) + price <= this.limit_per_filter && this._spent_today() + price <= this.limit_total;
  }

  handle(name, f, listing) {
    /* Returns a short status. Never buys unless mode, filter AND budget all allow it. */
    const buy = truthy(get(f, "buy")) ? f.buy : {};
    if (this.mode === "off" || !truthy(get(buy, "enabled"))) return "off";
    const price = need(listing, "price");
    const cap = get(buy, "max_price", null);
    if (cap !== null && num(price) > toFloat(cap)) return "above buy price";
    if (!this.within_budget(name, price)) return "daily budget reached";
    if (this.mode === "real") {
      throw new NotImplementedError("The pack never buys for you: the vinted-bot-sniper skill rings your phone instead.");
    }
    const key = JSON.stringify([this._today(), name]);
    this.spent.set(key, (this.spent.get(key) || 0) + price);
    this._journal({ time: this.clock(), filter: name, id: need(listing, "id"), price, mode: "test" });
    return "test: would buy";
  }

  _journal(entry) {
    if (this.journal_path) {
      fs.mkdirSync(path.dirname(this.journal_path), { recursive: true });
      fs.appendFileSync(this.journal_path, pyJson(entry) + "\n", "utf8");
    }
  }
}

module.exports = { Buyer };

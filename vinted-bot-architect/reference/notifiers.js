"use strict";
/* Where alerts go. Discord comes with the alerts skill; for now alerts print in the console. */
const config = require("./config");
const { read_json, write_atomic, dict, get, need, isDict, truthy, pyStr, g, sleep, errText, NotImplementedError } = require("./memory");

class Notifier {
  async send(channel, filter_name, listing) {
    throw new NotImplementedError();
  }
}

class ConsoleNotifier extends Notifier {
  async send(channel, filter_name, listing) {
    const where = channel === "console" ? "" : `#${channel} `;
    console.log(`🔔 ${where}[${filter_name}] ${pyStr(need(listing, "title"))} | ${config.CURRENCY_SYMBOL}${g(need(listing, "price"))} ` +
                `| size ${truthy(get(listing, "size")) ? pyStr(listing.size) : "?"} | ${pyStr(get(listing, "url", ""))}`);
  }
}

class Dispatcher {
  /* Sends each listing at most once per channel, even if several filters find it. */
  constructor(notifier, { cap = 3000, log = (m) => console.log(m), path = null } = {}) {
    this.notifier = notifier;
    this.cap = cap;
    this.log = log;
    this.path = path;   // saved in data/ so a short restart can't re-send (R6)
    const saved = path ? read_json(path, {}) : {};
    this.sent = dict();
    if (isDict(saved)) for (const [ch, ids] of Object.entries(saved)) this.sent[ch] = new Set(ids);
    this.flying = new Set();   // [channel, id] being sent right now: a second filter finding it waits for nothing
    this.warned = new Set();   // [channel, id] whose failure was already said: once, not every pass
  }

  async deliver(channel, filter_name, listing) {
    /* Returns "sent", "duplicate" or "failed" (failed = retried next pass). */
    if (!(channel in this.sent)) this.sent[channel] = new Set();
    const done = this.sent[channel];
    const id = need(listing, "id");
    const key = JSON.stringify([channel, id]);
    while (this.flying.has(key)) await sleep(0.05);     // the same listing on its way: wait, "duplicate" only if it went
    if (done.has(id)) return "duplicate";
    this.flying.add(key);
    try {
      await this.notifier.send(channel, filter_name, listing);
    } catch (e) {
      if (!this.warned.has(key)) {
        this.warned.add(key);
        this.log(`⚠️ Could not send '${pyStr(need(listing, "title"))}' (${errText(e)}). It will be retried by itself.`);
      }
      return "failed";
    } finally {
      this.flying.delete(key);
    }
    done.add(id);
    this.warned.delete(key);
    while (done.size > this.cap) done.delete(done.values().next().value);
    if (this.path) {
      const all = {};
      for (const [ch, ids] of Object.entries(this.sent)) all[ch] = [...ids];
      write_atomic(this.path, all);
    }
    return "sent";
  }
}

module.exports = { Notifier, ConsoleNotifier, Dispatcher };

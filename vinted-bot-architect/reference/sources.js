"use strict";
/* Where listings come from. The bot only talks to the Source interface, so tests never touch the network. */
const { read_json, get, need, NotImplementedError, TimeoutError } = require("./memory");

class Throttled extends Error {
  /* Vinted asked us to slow down (HTTP 429/403). */
  constructor(retry_after = null) {
    super("throttled");
    this.name = "Throttled";
    this.retry_after = retry_after;
  }
}

class Source {
  slowest = 60;          // seconds: the longest a search can take; much longer = the computer slept

  new_pass(filters = null) {
    /* Called at the start of every pass (no-op for real sources). */
  }

  extra_requests() {
    /* Requests sent since the last call beyond the one a search is allowed (a visitor ticket…). */
    return 0;
  }

  cached(f) {
    /* True = this filter's answer is already here this pass: no request, so no turn to wait for. */
    return false;
  }

  async search(f) {
    /* Return the newest listings for filter f, as objects: id, title, brand, price, size, url. */
    throw new NotImplementedError();
  }
}

class FakeSource extends Source {
  /* Offline listings from fake_listings.json. "appears_at_pass" simulates listings going online over time. */
  constructor(file) {
    super();
    const data = read_json(file, {});
    this.listings = get(data, "listings", []);
    this.throttle_on = new Set(get(data, "throttle_on_passes", []));
    this.error_on = new Set(get(data, "error_on_passes", []));          // simulate a timeout / network cut
    this.restart_after_pass = get(data, "restart_after_pass", null);    // demo only: simulate a bot restart
    this.pass_no = 0;
    this.throttled_this_pass = false;
  }

  new_pass(filters = null) {
    this.pass_no += 1;
    this.throttled_this_pass = false;
  }

  async search(f) {
    if (this.throttle_on.has(this.pass_no) && !this.throttled_this_pass) {
      this.throttled_this_pass = true;
      throw new Throttled(null);
    }
    if (this.error_on.has(this.pass_no) && !this.throttled_this_pass) {
      this.throttled_this_pass = true;
      throw new TimeoutError("no answer within 8 s");
    }
    const online = this.listings.filter((l) => get(l, "appears_at_pass", 1) <= this.pass_no).map((l) => ({ ...l }));
    return online.sort((a, b) => {                // newest first, like Vinted
      const x = need(a, "id"), y = need(b, "id");
      return x < y ? 1 : x > y ? -1 : 0;
    });
  }
}

class VintedSource extends Source {
  async search(f) {
    throw new NotImplementedError("Real Vinted search comes with the vinted-bot-search skill. " +
                                  "Set SOURCE=fake in .env to keep testing offline.");
  }
}

module.exports = { Throttled, Source, FakeSource, VintedSource };

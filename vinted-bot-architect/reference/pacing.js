"use strict";
/* The pace: one shared request budget, back-off when Vinted says "slow down", slower at night.
   After a refusal the pace is also halved (never under 1 request a second), and it comes back by itself. */
const { sleep, truthy, toFloat, toInt, pyMod } = require("./memory");

const LONG_PAUSE_AFTER = 5;        // slow-downs in a row
const MAX_RETRY_AFTER = 3600;      // Vinted's own waiting time is respected up to 1 h
const LONG_PAUSE = 1800;           // then 30 min without asking Vinted anything
const CALM_AFTER = 120;            // seconds without a refusal before the pace comes back up
const EASE_EVERY = 30;             // then one step (x1.25) every 30 s
const TRANSITION = 30;             // minutes to go from the day pace to the night pace, and back

function _hour_now() {
  const now = new Date();
  return now.getHours() + now.getMinutes() / 60;
}

class Pacer {
  constructor(seconds_per_request, night_seconds, night_start, night_end,
              { clock = () => Date.now() / 1000, hour = _hour_now, sleep: wait = sleep } = {}) {
    this.day = seconds_per_request;
    this.night = night_seconds;
    this.night_start = night_start;
    this.night_end = night_end;
    this.clock = clock;
    this.hour = hour;
    this.sleep = wait;
    this.next_slot = 0.0;
    this.pause_until = 0.0;
    this.strikes = 0;            // failures of any kind in a row (the doubling)
    this.refusals = 0;           // "slow down" answers since the last success (the long pause)
    this.slow = 1.0;             // >1 after a refusal: the pace is divided by it, back to 1 by itself
    this.slowed_at = this.eased_at = 0.0;
  }

  night_part() {
    /* 0 = day, 1 = deep night, in between during the first and the last 30 min of the night (a smooth change). */
    if (this.night_start === this.night_end) return 0.0;                          // no night
    const length = pyMod(this.night_end - this.night_start, 24) * 60 || 1440;    // minutes (over midnight too; 0 to 24 = all day)
    if (length >= 1440) return 1.0;
    const since = pyMod(this.hour() - this.night_start, 24) * 60;
    if (since >= length) return 0.0;
    const ramp = Math.min(TRANSITION, length / 2);
    return ramp <= 0 ? 1.0 : Math.min(1.0, since / ramp, (length - since) / ramp);
  }

  is_night() {
    return this.night_part() >= 0.5;
  }

  blend(day, night) {
    /* From the day value to the night one, step by step (geometric). */
    const p = this.night_part();
    return day > 0 && night > 0 ? day * (night / day) ** p : day + (night - day) * p;
  }

  interval() {
    const base = this.blend(this.day, this.night);
    return Math.min(base * this.slow, Math.max(base, 1.0));   // slowed after a refusal: never under 1 request a second
  }

  async wait() {
    /* Wait for our turn in the shared budget (and for any back-off pause). */
    const now = this.clock();
    const target = Math.max(this.next_slot, this.pause_until);
    if (target > now) await this.sleep(target - now);
    this.next_slot = Math.max(now, target) + this.interval();
  }

  throttled(retry_after = null) {
    /* Vinted said slow down: 30 s doubling (max 5 min), never less than its Retry-After (max 1 h). Returns the pause. */
    let delay = Math.max(Math.min(300, 30 * 2 ** this.strikes), Math.min(truthy(retry_after) ? retry_after : 0, MAX_RETRY_AFTER));
    this.strikes += 1;
    this.refusals += 1;
    this.slow = this.day > 0 ? Math.min(this.slow * 2, Math.max(1.0, 1.0 / this.day)) : 1.0;   // half the pace, 1 a second at worst
    this.slowed_at = this.clock();
    if (this.refusals >= LONG_PAUSE_AFTER) delay = Math.max(delay, LONG_PAUSE);   // refused again and again: stop insisting for a while
    this.pause_until = this.clock() + delay;
    return delay;
  }

  failed() {
    /* No proper answer (network cut, timeout): the same doubling pause, but never the long one (nobody refused us). */
    const delay = Math.min(300, 30 * 2 ** this.strikes);
    this.strikes += 1;
    this.pause_until = this.clock() + delay;
    return delay;
  }

  state() {
    /* What a restart must not forget: until when Vinted asked to wait, how many refusals in a row. */
    return this.refusals ? [this.pause_until, this.refusals] : [0, 0];
  }

  resume(state) {
    /* Back from a restart: the pause Vinted asked for goes on. Returns the seconds left. */
    let until, refusals;
    try {
      until = toFloat(state[0]);
      refusals = toInt(state[1]);
    } catch (e) {
      return 0;
    }
    const left = until - this.clock();
    if (refusals <= 0 || !(0 < left && left <= MAX_RETRY_AFTER)) return 0;
    this.pause_until = until;
    this.refusals = refusals;
    this.strikes = refusals;
    return left;
  }

  delay() {
    /* How long wait() would wait now. */
    return Math.max(0, Math.max(this.next_slot, this.pause_until) - this.clock());
  }

  charge(extra) {
    /* A search that cost more than one request (a renewed ticket) uses that many more turns. */
    this.next_slot += extra * this.interval();
  }

  success() {
    this.strikes = this.refusals = 0;
    const now = this.clock();
    if (this.slow > 1 && now - this.slowed_at >= CALM_AFTER && now - this.eased_at >= EASE_EVERY) {
      this.slow = Math.max(1.0, this.slow / 1.25);
      this.eased_at = now;
    }
  }
}

module.exports = { Pacer, LONG_PAUSE_AFTER, MAX_RETRY_AFTER, LONG_PAUSE, CALM_AFTER, EASE_EVERY, TRANSITION, _hour_now };

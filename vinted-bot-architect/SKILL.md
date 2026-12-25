---
name: vinted-bot-architect
description: Plan and scaffold a personal Vinted deal-alert bot (Node.js) for a beginner, with the project structure, safe defaults and offline tests already in place. Use when the user wants to build, start, or restructure their own Vinted bot / Vinted monitor / Vinted sniper / Vinted alert bot, or asks "how do I make a bot that finds Vinted deals". First skill of the Vinted Bot Builder pack; later skills (search, Discord alerts, reliability and hosting, deal pings) plug into the structure it creates.
---

# Vinted Bot Architect

You help a **beginner** (a reseller, not a developer) get a bot skeleton that **runs on day one**, offline, with the
right foundations. You do not build every feature here: you lay the plan and the seams, so each later skill of the
pack plugs in without a rewrite.

The principles below come from a real Vinted bot that ran 24/7 for months. Each one exists because its absence
caused a real failure (floods of old listings, duplicates, bans for hammering the site, lost settings, leaked tokens).

## 0. Disclaimer: show it first, once per conversation

Before anything else, show this block to the user, in their language, then continue:

> ⚠️ **Before we start**
> - This pack is **not affiliated with, endorsed by or connected to Vinted**.
> - Vinted's Terms of Service restrict automated access. Running a bot can get your Vinted account limited or banned. **You use it at your own risk.**
> - **Personal use only**, on your own account. Don't resell scraped data or use other people's accounts.
> - **No earnings are guaranteed.** The bot finds listings faster; whether you make money reselling them depends on you and the market.
> - If you resell regularly, Vinted may report your sales to your tax authority (HMRC in the UK, DGFiP in France…). Declaring that income is your responsibility.
> - Rules for resellers differ by country (for example Vinted Pro isn't available everywhere): check Vinted's help pages for yours.
> - **The bot never buys for you.** Part 5 rings your phone for the deals that fit your own rules; you buy them yourself, in the Vinted app.
> - Never share your Discord token or Vinted cookie with anyone, including the seller of this pack.
> - The pack never teaches how to evade Vinted's protections (proxies or rotating addresses, undetectable browsers, CAPTCHA/Datadome bypass, account farms). Some bots use proxies so Vinted thinks they are many people: that is working around Vinted's rules, it gets accounts banned and can bring legal trouble. This pack has none, doesn't explain them, and your assistant won't add them. The bot asks Vinted from one ordinary connection, one request every 20 seconds at most, shows itself as it is, and stops at the first refusal.

## 1. Inputs to collect (ask only what is missing, max 3 questions)

| Input | Default if the user doesn't say |
|---|---|
| Country / Vinted domain | ask (it sets `VINTED_DOMAIN` and `CURRENCY_SYMBOL`): e.g. United States `www.vinted.com` $, UK `www.vinted.co.uk` £, France `www.vinted.fr` €; the search skill lists every country |
| What to find: brand(s), item type, max price, sizes | ask, at least one filter |
| Where alerts go | console now; Discord comes with the alerts skill |
| Their level | assume total beginner: Windows, Node.js not installed, never used a terminal |
| Their existing bot (if any) | none: build from scratch. If they share code or describe a broken bot, follow step 2b |

If the user gives a vague wish ("cheap North Face"), propose a concrete filter and ask "ok?" instead of asking an open question.
Don't block on answers: build with the most sensible assumption, list each assumption in your answer (section 5), and let the user correct it. Never add a criterion the user didn't ask for (no invented size filter); the only exception is protective `exclude` words (kids, junior, shorts, replica…), listed as an assumption. "Under £80" means **£80 included** (item price, without Vinted fees or postage). Style words a title may not contain (vintage, y2k, retro) go in `search` only, listed as an assumption.

## 2. Process

1. **Show the disclaimer** (section 0).
2. **Restate the need in 2 lines** + the filter(s) you will start with.
2b. **Existing bot only.** Read their code, never edit or delete it: the new project goes in a new `my-vinted-bot/` folder in the same folder as their file (a sibling of it, not inside a subfolder).
   - Build a table **what you saw → cause in your code (with the line) → what the new bot does instead**, in plain words, never rule numbers (e.g. "re-posts after a restart → `seen = []` (line 14) lives only in memory → the bot saves what it has seen in `data/`, and its first look after a long stop sends nothing"). Cover every symptom they reported, plus the dangerous causes they didn't notice yet (secrets in code, no timeout, no local price/brand check).
   - Migrate their searches into `filters.json` (merge overlapping searches like "nike tech" / "nike tech fleece" into one filter: union of their `keywords` (if they had none, the item words of their search texts), the broader `search` text, the **higher** max price, and say so) and move any secret to `.env.example` as an empty line.
   - If a secret (token, webhook, cookie) was written in their code, tell them to **regenerate it** if the file was ever shared or uploaded, with the exact clicks (Discord webhook: Channel settings > Integrations > Webhooks > delete it, create a new one; Discord bot token: Developer Portal > Bot > Reset Token; Vinted cookie: log out of Vinted in the browser).
   - Make `fake_listings.json` **reproduce their symptoms** with the keys of section 3 (`restart_after_pass`, `error_on_passes`, `throttle_on_passes`) so the demo shows each problem is gone.
3. **Show the plan**: the module map (section 3) as a short text diagram, one line per file saying what it does in plain words.
4. **Create the project**: copy the files of this skill's `reference/` folder **word for word** (section 3). You write only `filters.json`, `fake_listings.json` and the README's adaptation to their computer, and set the country. The bot's own messages stay in English (they are tested); your answer is in the user's language.
5. **Fill `filters.json`** with the user's filter(s) and `fake_listings.json` with ~10 realistic fake listings for *their* filter (several filters: ~6 each, the must-not ones shared; every filter sees every listing, so the demo is long: quote an excerpt): some that must match, some that must not, one per criterion the filter actually uses, so none for a criterion it doesn't have (wrong brand, too expensive, wrong size, excluded word, **wrong item type with the same words**, a **sub-brand spelling** like "Polo Ralph Lauren"), and one duplicate (the same id twice in one search result). `FakeSource` returns every listing to every filter on purpose: like Vinted's loose search, it proves the local checks (R17) do the filtering. With several filters, include one listing that two filters of the **same channel** both match, if their criteria allow one (otherwise skip it and say so in the proof; never widen a filter just for the test).
6. **Run `check_copy.js`, the offline self-test** (`node --test "tests/*.js"`) and **the offline demo** (`node main.js --demo`, see section 3). All must pass; if not, fix your filters, fake listings or copy, never the engine or its tests. Never contact Vinted or Discord in this skill.
7. **Deliver** in the output format (section 5).

## 3. Project structure (always this, names included)

**The engine is shipped, tested, in `reference/`: never write your own, never shorten, rename or "improve" it.** Copy:
- `config.js`, `main.js`, `lock.js`, `filters.js`, `memory.js`, `matcher.js`, `sources.js`, `notifiers.js`, `pacing.js`, `buyer.js`, `tests/test_core.js`, `tests/test_regressions_engine.js`, `tests/test_regressions_matching.js` (every bug the blind rounds found, one test each: never remove one): as they are;
- `gitignore.txt` → `.gitignore`, `env.example.txt` → `.env.example`, `README.template.md` → `README.md` (adapt the README to their computer: Mac first on a Mac);
- **the country**: change only the two default values `VINTED_DOMAIN` and `CURRENCY_SYMBOL` in `config.js`, and the same two lines (and their comment) in `.env.example`. Nothing else in `config.js`: the pace and the night hours go in `.env`. If the customer gave them, write them in `.env.example` (`NIGHT_START`, `NIGHT_END`, `SECONDS_PER_PAGE`, `NIGHT_SECONDS_PER_PAGE`; the old `...REQUESTS_PER_SECOND` and `...SECONDS_PER_REQUEST` lines are ignored, with one line saying so) and give the copy command (section 5): without that copy the bot silently keeps its defaults, say it;
- then run this skill's checker, `node <this skill's folder>/reference/check_copy.js <path to my-vinted-bot>` (don't copy it): it must print `OK`.

**Growing the base later** (the customer asks for something new): put it in a new file plugged through a seam when you can; if a reference file really must change, say so, keep a copy, and every reference test must still pass. A failing reference test means your edit is wrong: fix the edit, never the test.

```
my-vinted-bot/
  README.md            how to install and run, for a beginner (Windows first)
  .env.example         every setting with a comment; the real .env is never shared
  .gitignore           ignores .env, data/, node_modules/
  config.js            reads .env + defaults; the ONLY place settings live
  filters.json         the user's searches (edited by hand, reloaded live)
  main.js              entry point: lock -> load -> loop
  lock.js              single-instance lock
  filters.js           load, validate, hot-reload filters
  memory.js            "already seen" store, saved to data/
  matcher.js           does a listing match a filter?
  sources.js           Source interface + FakeSource (offline) + VintedSource placeholder
                       (the engine starts each pass with `source.new_pass(active_filters)`; `new_pass(filters = null)`)
  notifiers.js         Notifier interface + ConsoleNotifier, per-channel dedupe
  pacing.js            request budget, backoff, night mode
  buyer.js             auto-buy seam: mode off/test/real + budget guard (off by default)
  fake_listings.json   offline test data for the user's filters
  tests/test_core.js   node:test (built into Node.js, no package), runs offline
  tests/test_regressions_engine.js, tests/test_regressions_matching.js   the bugs already fixed, kept fixed
```
`data/` is created when the bot runs; it is git-ignored and doesn't count as a project file.

**Two ways to run, always these:**
- `node main.js --demo`: offline demo. Starts from an empty `data/demo/`, uses `FakeSource`, **never really waits** (the pacer gets a no-op sleep), runs passes 1 to N where N = the highest pass number in the file (`appears_at_pass`, `throttle_on_passes`, `error_on_passes`, `restart_after_pass`) + 1, prints each alert and, the first time a filter sees it, each ignored listing with the filter's name and reason, then "Nothing was sent to Vinted or Discord."
- `node main.js`: the real bot, takes the lock, loops forever at the real pace (the R11 budget is the pace; after each pass `await sleep(engine.idle())`: until the next search is due, 0.05 to 1 s, so a pass with every filter paused never spins at 100 % CPU). Until the search skill is added it replays the fake listings (`SOURCE=fake`, the default); its memory lives in `data/<SOURCE>/` (`data/fake/`, later `data/vinted/`) so fake ids never stand in for real ones; `SOURCE=vinted` stops with the "comes with the search skill" message.

**The seams later skills plug into (keep these names):** `Source`: `new_pass(filters = null)`, `cached(f)` -> true or false, `async search(f)` -> list of listings (objects with the keys of `fake_listings.json`), `Throttled(retry_after = null)`. `Notifier`: `async send(channel, filter_name, listing)`. `Dispatcher(notifier, path=...)`: `async deliver(channel, filter_name, listing)`, which answers `"duplicate"`, `"failed"` or sent. `Pacer`: `wait()`, `throttled(retry_after)`, `failed()`, `success()`, `delay()`, `charge(extra)` (a search that cost more than one request uses that many more turns; the engine calls it after each search with `source.extra_requests()`, 0 by default). `new_pass` receives an object `{name: filter}`. `Buyer.handle(filter_name, f, listing)` -> text. `Engine(filter_file, memory, source, dispatcher, pacer, buyer, {..., busy_first: false})` with `start()` and `async run_pass()`; `build(data_dir, {sleep, verbose, busy_first = null})` in `main.js` (later skills add `notifier`, `buyer`).

**`filters.json` format (example; later skills add keys, never rename these):**
```json
{
  "arcteryx-jackets": {
    "search": "arcteryx jacket", "brand": ["Arc'teryx", "Arc'teryx Veilance"],
    "keywords": ["jacket", "shell", "parka"], "max_price": 80, "exclude": ["kids", "replica"],
    "channel": "console", "active": true,
    "buy": {"enabled": false, "max_price": 60}
  }
}
```
Optional keys: `min_price`, `sizes`, `type` (the kind of garment read in the title, R17d), `category` (a Vinted category, R17d), `condition` (R17d), `group` (`false` keeps the filter's own search, search skill S6). No `buy` key = never bought; `BUY_MODE` in `.env` (off/test/real) is the global switch, `buy.enabled` the per-filter one, and both must allow it.

**`fake_listings.json` format (example):**
```json
{
  "throttle_on_passes": [4],
  "error_on_passes": [3],
  "restart_after_pass": 2,
  "listings": [
    {"id": 1001, "appears_at_pass": 1, "title": "Arc'teryx Beta LT jacket", "brand": "Arc'teryx",
     "price": 70, "size": "M", "url": "https://www.vinted.co.uk/items/1001", "expect": "memorized on first pass, no alert"},
    {"id": 2001, "appears_at_pass": 2, "title": "Arc'teryx Beta AR shell", "brand": "ARC’TERYX",
     "price": 65, "size": "M", "url": "https://www.vinted.co.uk/items/2001", "expect": "ALERT"}
  ]
}
```
A listing is online from its `appears_at_pass` onwards (pass 1 = already online, memorized silently). On a pass listed in `throttle_on_passes` the first search of that pass raises `Throttled`; in `error_on_passes` it raises `TimeoutError`. Either way the pass stops there (R12/R20) and the remaining filters are searched next pass. After `restart_after_pass`, the demo rebuilds the bot on the same `data/demo/` (a short restart). `expect` is for humans; ids increase with time.

Dependencies for this skill: **Node.js only, no package**. Later skills add `discord.js` (alerts).

## 4. Rules (what the reference engine does; each mandatory)

The reference files already follow them, and `test_core.js` proves it: read them to explain, to fill the filters and to answer, not to rewrite.

**Safety & secrets**
- R1. Secrets (tokens, cookies, proxy credentials) live only in `.env`, never in code, never in `filters.json`, never printed in full in logs. `.env` is in `.gitignore`.
- R2. Everything that spends money is **off by default**, then **test** (logs "would buy X for Y"), then **real** only when the user sets it. Real mode always enforces a daily budget per filter and per account (both default to 0 = nothing bought until the user sets them), and every purchase is journaled. Until the auto-buy skill is added, real mode checks the budget then stops with a "comes with the auto-buy skill" message.

**No floods, no duplicates**
- R3. A **new filter's first successful search memorizes** current listings without alerting (a failed search doesn't count). Only listings that appear afterwards are alerted.
- R4. If the bot was **stopped longer than `RESUME_AFTER_MIN`** (default 5; measured from the last answered search, `last_loop`, saved in `data/<SOURCE>/` after each search and at the end of each pass, aborted ones included: a network outage is not a stop, its listings are alerted when it ends), the first pass memorizes again instead of alerting the backlog.
- R4b. **A sleeping computer is a stop** (a laptop wakes up inside the same run): in `run_pass`, when a pacing wait lasts longer than planned (`Pacer.delay()`, wall clock), a search longer than `source.slowest`, the sending of alerts longer than 25 min, or the gap since the last pass ended is over `RESUME_AFTER_MIN` (at least 60 s), every filter memorizes once (`silent_once`), answers shared before the sleep are dropped (`source.new_pass`), and one line says it. A planned pause (night, `Retry-After`, the 30 min pause) is never a sleep. The demo can't show it: unit test.
- R5. Changing a filter's **search criteria** (`search`, `brand`, `keywords`, `min_price`, `max_price`, `sizes`, `exclude`, `type`, `category`, `condition`; the last three count only when set, so older filters keep their memory) resets its memory (and its first pass memorizes). Changing a **non-search setting** (channel, auto-buy) must NOT reset it, or auto-buy would rebuy everything. A filter switched off (`active: false`) or removed forgets its memory, so when it's switched back on its first successful search memorizes instead of alerting what appeared meanwhile.
- R6. A listing goes **once per channel**, even if several filters match it (list per channel, last 3000 ids, saved in `data/<SOURCE>/sent.json` (the demo: `data/demo/`) with R8's atomic write, so a short restart can't re-send through another filter of the same channel).
- R7. **One instance**: a second launch stops itself with a clear message (otherwise every alert is doubled). Lock = bind a local TCP port derived from a hash of the bot token (or of the project path while there is no token), never shared with another program (`exclusive: true`); the OS frees it when the bot dies. Only "address in use" (`EADDRINUSE`, Windows 10048) means a second copy; any other bind error (Windows 10013 = a port Windows keeps for itself) tries the next port, up to 10, then starts with a warning. Never PID checks: a process number can belong to another program after a restart.

**Robust storage**
- R12b. **A restart never forgets a slow-down**: `state.json` keeps until when Vinted asked to wait and the refusals in a row (`Pacer.state`/`resume`, 1 h at most); the bot says "still waiting N min" and waits.
- R8. Saved files are written **atomically** (write `file.tmp`, then replace, retried for 2 s if another program is reading the file). A corrupt or half-written file is ignored: memory files fall back to empty, `filters.json` keeps the filters already loaded.
- R9. The seen-memory holds every id the filter has looked at, matching or not, **except a matching listing whose alert failed to send**: it is not memorized, so it is retried next pass. It is **capped** per filter (the ~300 last remembered; the first pass remembers the oldest first, so the cap drops those), so it never grows forever.
- R10. `filters.json` is **reloaded live** when its modification time changes: no restart to edit a search.

**Polite pace (this is what keeps a personal bot alive)**
- R11. **The pace**: on the real Vinted, **one request every 20 seconds at most for the whole bot** (`SECONDS_PER_PAGE`, default 20), one a minute at night (`NIGHT_SECONDS_PER_PAGE`, default 60) between `NIGHT_START` (3) and `NIGHT_END` (8), reached **step by step** (`Pacer.night_part`/`blend`: 30 min to slow down after `NIGHT_START`, 30 min to come back before `NIGHT_END`). **20 is the floor**: a lower number is raised with a warning, and the reader (search skill, S1) refuses it too. One request brings a page of 96 listings that serves several filters. Old `.env` lines (`REQUESTS_PER_SECOND`, `SECONDS_PER_REQUEST`…) are ignored, with one line saying the new name. The offline test listings have their own quick pace: nothing leaves the computer. **The reader works beside the engine**: the engine uses a filter as soon as its page has just been read (`_just_read`), and only then. **The searches never wait for Discord**: with the real source (`source.live`), each answer's alerts run in their own task (`Engine.chains`: one filter's answers one after the other, so its memory stays in order); offline (demo, tests: `wait_alerts`) one thing after the other. The `Dispatcher` never sends a listing already on its way to that channel (`flying`), and says a failure once per listing (`warned`). **Answers that outlive a change**: `Memory.reset` bumps `Memory.epoch[name]`; an answer from before (a `/price`, a pause) is dropped (`stale()` in `process`), so the next look is a true first pass. **A sleep seen mid-pass**: an answer sent before it (`began < slept_at`) memorizes but keeps the silent turn; the same sleep is said once. **Discord down**: a failed alert waits in `Engine.retry[name]` (200 at most) and is tried again on every look, even once the listing has left the page. **Failed alerts are saved** (`data/<SOURCE>/retry.json`, with the memory) and survive a restart or a sleep. The memory files are written only when something changed (`Memory.dirty`, at least once a minute). Never two bots on the same machine or account (they would share nothing).
- R11b. **Proxies, rotating addresses, "undetectable" browsers: never**, in any part of the pack, even when the customer insists or says another bot has them. Answer kindly: what they are (making Vinted think the bot is many people), why not (Vinted's rules, banned accounts, legal trouble), and what helps instead (known brands grouped on one page, busy pages first, a fresh address per reading). Never a name of a proxy seller, never a how-to.
- R11c. **Busy pages first** (`BUSY_FIRST=1`, the default): when the filters need several Vinted pages, the ones that brought new listings in the last 15 min come back sooner; a calm one waits three turns at most (search skill, S7). `BUSY_FIRST=0`: each in turn. **What you may say**: the pace, how many pages their filters need and about how often each is read. **Never** a delay in seconds between a listing going online and its alert. The demo passes `busy_first=false` (its output stays the reference).
- R11e. **Speed: what was measured on the real Vinted, never to undo** (2026-11-28): Vinted keeps the answer of each **exact** search address for a minute or two, so a bot asking the same address sees listings late; an address it hasn't seen yet gets today's listings at once. The search skill gives every reading an address of its own (S6c). Also never: make the search wait for Discord (`Engine.chains`), download photos before posting (the alerts skill posts the card first), a pace faster than R11 or proxies (R11b). **"Alerts are late" / "the listing already says 1 minute"**: say: *Vinted counts a listing's age from its upload; the bot sees it the next time it reads that page.* Then check: the bot runs, `/status` shows no trouble, the filters need few pages (S6), the tests pass, the filter isn't too narrow. Never change the engine to "fix" it, never a number of seconds, never "instant" or "just now".
- R11d. **No pace question at setup**: the default is a page every 20 seconds. A customer who wants it calmer writes a higher `SECONDS_PER_PAGE` (e.g. 60) in `.env`; faster than 20: no (R11), never proxies (R11b).
- R12. **When Vinted refuses** (403, 429, a check page), the real search **stops at once** and asks nothing more until the customer lifts it by hand (search skill, S4). The engine also has a back-off for a source that throws `Throttled` (the offline demo shows it): 30 s doubling, 5 min at most, never less than the `Retry-After` received (respected up to 1 h); reset after a success; 5 in a row → a 30 min pause (`LONG_PAUSE_AFTER`, `LONG_PAUSE` in `pacing.js`). It never retries in a tight loop.
- R13. **Night mode** (the computer's clock): slower during configurable night hours (default 03:00–08:00, one page a minute, reached step by step, R11; a customer who doesn't buy at night: offer `NIGHT_SECONDS_PER_PAGE=900`: far fewer requests while nobody reads the alerts).
- R20. **Nothing stops the loop.** An error in one search (timeout, network cut, strange answer) is logged in one plain line, triggers the same doubling pause (`Pacer.failed()`: 30 s doubling, max 5 min, same counter for the doubling), and the bot carries on. The 30 min pause counts **refusals only** (R12): a network cut never leads to it. `run_forever` also wraps each whole pass: log, wait 30 s, continue. Only a deliberate stop (missing feature, Ctrl+C, second instance) ends the bot.

**Beginner-proof**
- R14c. **Beginner typing is understood**: quotes around a value, `https://vinted.fr/`, `SOURCE= Vinted`, one word instead of a list, `"false"`, a `filters.json` saved by any Notepad (the computer's own ANSI alphabet, with a warning to save in UTF-8; `ł`, `ż`, accents may be typed without the sign); an impossible number (`nan`) or an unknown `SOURCE` is said and the default is used.
- R14b. `.env` is read as UTF-8 (with or without the mark Notepad adds at the start), else the computer's ANSI alphabet (`cp1252`: an old Notepad saves `£` that way and must not crash the bot); the same setting twice: the **last** line wins; real environment variables win over the file.
- R14. Every setting has a default and a one-line comment in `.env.example`. The bot runs with no `.env` at all (offline mode).
- R15. Logs are short, plain sentences with an emoji status (✅ ⏳ ⚠️ ⛔), never raw stack traces for expected problems. Ignored listings are logged only in the demo, never in the real run. Node.js writes the console in UTF-8 and at once, even when redirected to a file, so emojis never crash an old Windows console and logs show at once (`config.js` itself never crashes on its own warnings); `main.js` ends by letting every line be written before it exits.
- R16. Every module can be tested offline through the `Source` and `Notifier` interfaces. No test touches the network.

**Follow-up requests on a bot already built** (any part): a new filter on a bot with Discord gets its own channel named after it (or the one the customer names), never `console`; list the channels to create and `--check-discord`. Then: the disclaimer once per conversation; then **What changed** (8 lines at most, files listed), the answers to each question (a refusal says why, R11/R11e), **Proof** (the `node --test` result line before and after, and the demo identical or what differs), **Assumptions**, "this filter memorizes once" when its search criteria changed (R5), and one next-step line. A change in several parts: the part that owns each file applies its own rules.

**Matching (Vinted's search is loose: never trust it alone)**
- R17. Each filter re-checks every listing locally: `brand`, `keywords` (the title must contain at least one phrase as whole words, compared like brands in R18: the item type, e.g. `["denim jacket", "jean jacket", "trucker jacket"]`), price range, sizes, `exclude` words. `keywords` means *any one* of the phrases: for a model number pick the phrase most titles contain (`["501"]`) and block the wrong items with `exclude` (`["shorts"]`). A filter **without `brand` must have `keywords`**, or it is rejected with a plain explanation.
- R17d. **Type and category**. `type`: one or more of `jeans tshirt polo sweat jumper coat jacket suit trousers tracksuit shorts shirt dress skirt fleece gilet zip bag scarf` (`TYPES` in `matcher.js`, word lists in 6 languages): the title must hold one of the type's words and none of the words that rule it out (`sweat` refuses `sweat pants`, `jogging`; `Polo Ralph Lauren` is a brand, not a polo; `short sleeves` is not shorts). Unknown type: the filter is skipped with the list. **Propose it whenever the user names a garment** (not when titles often name only the model: `Levi's 501 W32 L32`, `Barbour Bedale`: there `keywords` with the model are safer) ("Nike sweats" → `"type": ["sweat"]`): it is what stops t-shirts and joggers in a sweat search. `category`: a Vinted category, as a number (`267`) or a link copied from a Vinted category page (`…/catalog/267-…` or `…catalog[]=267`), kept as numbers; the search skill sends it to Vinted, so the page holds only that category. Never invent a number: ask them to open the category on Vinted and paste the link, or leave it out (the type does most of the work).
- R17e. **Condition**: `condition`, one or more of `new_with_tags new very_good good satisfactory` (Vinted's own words are understood too: "très bon état", "very good"; "neuf", "nuevo", "neu"... alone = both new ones; `CONDITIONS`/`NEW_ANY` in `matcher.js`, 6 languages; any other word: the filter is skipped with the list, so write the keys). The listing's condition (search skill) must be one of them; a listing without one, or with a word the list doesn't know, is **kept** (a deal is never lost on a word). Propose it only when the user asks ("only good condition"): it replaces the `exclude`-words workaround.
- R17g. **"With a hood" / "à capuche"**: `type: ["sweat"]` takes hoodies and crew necks alike: add `keywords` `["capuche", "hoodie", "hooded", "hood"]` (the local words) and `exclude` `["sans capuche", "without hood"]`.
- R17f. **Type traps** the lists already handle (don't add them by hand): `shirt` refuses t-shirts however written (`t shirt`, `tee shirt`, `tee`) and shirt dresses; `polo` refuses polo-neck and knitted jumpers and polo dresses; `tshirt` refuses t-shirt dresses; `sweat` refuses hooded jackets (`veste à capuche` is a `jacket`); `jacket` refuses caps and hats (`trucker cap`); "Ralph Lauren Polo", "logo polo", "polo player" in a title are the brand, not a polo; `gilet` is the sleeveless `gilet` type, never a jumper (a French cardigan "gilet": add `"gilet"` to `keywords` of a filter without type); jackets: propose `["jacket", "coat"]` (a "chore coat" or "Active coat" is a jacket too). The lists are not complete: Another trap found in real titles: add it to `exclude`, as an assumption.
- R17b. **Sizes**: the listing's `size` must be one of the filter's `sizes`, however it is written (`size_key`: capitals, `42,5` = `42.5`, `EU 43` = `FR 43` = `T43` = `43` (`IT`, `UK`, `US` are other sizes), `W33 L32` and `33x32` = waist `W33`/`33`, `42/43` (shoes) = 42 and 43, `43.0` = `43`, `62 cm` = `62`; every part of a label counts, `sizes_of`: `M / 38 / 10` is M, 38 and 10, `3 mois / 60 cm` is `3 mois` and `60`, `S/M` is S and M; a fraction like `42 2/3` is a size of its own: list it for Adidas); no size = not wanted when `sizes` is set (the search skill turns real labels like `M / 38 / 10` into `M`). **Plurals and spellings**: whole words only (`men` catches `men's`, never `women's`), so propose them yourself like sub-brands, with the endings of languages that have them (`kożuch`, `kożucha`, `kożuszek`: never complete, offer to grow the list from real titles) (`polo`, `polos`; `zip up`, `zip-up`), and the local words outside English-speaking countries.
- R17c. **Number sizes** (jeans, shoes): propose the usual spellings (jeans: `W32` only, never a bare `32`: it also catches women's EU 32 ("XXS / 32 / 4"), the size box reads "W32 L32" and "32/32" as W32 anyway; UK shoes: `UK 8` and, as an assumption, `8`; never mix with the EU number), and for models the spellings sellers use (`air force 1`, `air force 1s`, `airforce 1`, `af1`), say it as an assumption. **What Vinted really writes** (vinted.fr, 2026-11-25, about 470 listings): letters `S`…`7XL`; jeans `W34 | FR 44` (`W34` and `34` match, the FR number never does); shoes `42`, `42.5` or `42,5`; women `38` or `EU 38`; children `10 ans / 140 cm`; babies `3-6 mois / 62 cm` (so propose `3-6 mois`, `6-9 mois` or the cm, never `6 mois`); `Taille unique`; many accessories have none. Other countries: their own words. **Dashes**: nothing in brands (`Arc-teryx` = `Arcteryx`), a space in titles, keywords and exclude words, every kind of dash (`501–jeans`, `zip-up` = `zip up`).
- R18. `brand` is a **list of accepted names**, sub-brands included (`["Ralph Lauren", "Polo Ralph Lauren", "Polo by Ralph Lauren"]`). Comparison ignores case, accents, apostrophes of every shape (`Arc'teryx`, `Arc’teryx`, `Arc‘teryx` are equal: real titles use all three) and dashes, then must be **equal** to one accepted name (no "contains"): collaborations like "Stone Island x Nike" match only if listed. Propose the usual sub-brands yourself when filling the filter.
- R19. Console alerts show the target channel (`🔔 #channel [filter] …`) when it isn't `console`.

- R21. **What the base doesn't do** (say it plainly, never fake it, never promise that another skill of the pack does it):
  - *no kids items*: kids words in `exclude` are checked in the title **and the size label** (`ans`, `mois` catch "12 ans / 152 cm", but also an adult title like "porté 2 mois": prefer adult `sizes` when the customer has them); with adult `sizes` it's tighter still. Say what it misses (a kids item with an adult size and no kids word).
  - *condition* ("only good condition"): the `condition` key (R17e). The fake listings have none, so the demo can't show it: prove it in `tests/test_filters.js`.
  - *bundles only, men's or women's*: no such field. Title words in `keywords`/`exclude` as an assumption (`lot`, `bundle` and the local word; `set` is too broad), saying what they miss.
  - *a price drop on an item already seen*: not done (an id seen once, even too expensive, is never re-tested). It can be grown later, don't promise it.
  - *two words both required* (`lot` AND `baby`): `keywords` is "one of these". Say which word isn't checked, lean on sizes and `exclude`, or use phrases (`lot bebe`). Platform + item (a PS2 console): list the real spellings (`ps2 console`, `ps2 slim`, `playstation 2 console`, `scph`) and say that other wordings are missed; a game for one platform: the game's name, and exclude the other platforms.
  - *"what did it skip, and why?"*: `SHOW_SKIPPED=1` in `.env` prints each skipped listing once, with the search and the reason (long: to check a filter, then back to 0); the demo always shows it.
  - *no fakes*: no such check, `exclude` words (`replica`, `counterfeit`, `dupe`, the local word) and a `min_price`; never `fake` or `copy` (honest sellers write "not fake"); say what they miss.
  - *seller rating*: not in the search answer, one more request per seller: refuse it at this pace.
  - *the bot's messages in their language*: with the alerts skill, what it writes on Discord can be in French (`BOT_LANGUAGE=fr`); its window and its log stay in English (title, price, size and link read in any language), like Discord in any other language. The README may be translated.
- R21b. **"If I change a price while it runs?"**: R5 in plain words: that search memorizes once, so what appeared just before the change, or was already online and only now fits, is not alerted. Say it unasked in the answer too.
- R21d. **"Is it stuck?"**: every 30 min the bot prints `🔎 Still searching: N search(es) answered`; a problem prints its own line.
- R21c. **A trap word**: a keyword that is also another item (`trucker` = `trucker cap`): exclude the other item (`cap`, the local word), as an assumption. Same when the **brand's name holds the word** (`polo` in `Polo Ralph Lauren hoodie`): keep `polo`, `polos` and exclude the other items (`hoodie`, `jumper`, `sweatshirt`, `jacket`, `shorts`…); say it may still let some through.
- R21f. **"How likely is a ban?"**: no percentage, nobody knows it; never zero (Vinted's rules restrict bots); the number of requests is what counts (R11), refusals ignored make it worse; nothing contacts Vinted until the search skill. **"How do I remove a search?"**: the README's section (the comma trap). **Channel names**: lowercase, no spaces (future Discord channels); renaming one resets and re-sends nothing. **"How many alerts a day?"**: unknown before the real search, no figure invented; too many wrong ones: add `exclude` words first, then tighten `keywords` and the price (`SHOW_SKIPPED=1` shows what was dropped and why). **A sound**: none in the base; Discord makes one with the alerts skill.
- R21g. **"Which computer?"**: any ordinary Windows, Mac or Linux computer that stays on, plugged in and connected (little power needed); a small always-on PC at home is the calmest. **"From my phone?"**: no, the searches are in a file on that computer. **Wool pullovers** (item + material): `keywords` = the item (`pull`, `pulls`), the material in the search text, and say it isn't checked; or the material as `keywords` with the other items in `exclude`. Item words in `exclude` are allowed as assumptions.
- R21h. **Automatic buying**: the pack never buys. Part 5 (`vinted-bot-sniper`) rings the phone for the deals that fit the `buy` rules, with a link to buy by hand; if it isn't installed, say so plainly. Never build a buyer, a browser, a login, a checkout or a CAPTCHA step yourself, never promise automatic buying. The base never buys (`BUY_MODE=off`).
- R21e. **"Can I run it twice to go faster?"**: no: the pace is per connection, two bots = twice the requests and each alert twice. The lock stops a second copy of the **same folder** (or the same Discord token); a copied folder isn't seen, so say it. **"And when the Mac/PC is closed?"**: nothing runs; at wake-up it memorizes (R4b), the night isn't alerted; awake all night = plugged in, lid open, `caffeinate` on a Mac.
- R22. **Several people**: one bot feeding one Discord server that everybody reads. A second copy on another computer = twice the requests and the alerts (the lock and the memory are per computer): never on the same account or wifi. Someone living apart, with their own account and connection: their own copy of the folder, filters and `.env`.

## 5. Output format (to the user)

1. The disclaimer (first time only).
2. **What you asked for**: 2 lines + the starting filter(s), then, always: "**not connected to the real Vinted yet**: until the search skill, `node main.js` only replays fake listings (their links lead nowhere useful), and alerts only show on this computer's screen until the alerts skill". Their own questions and the assumptions don't count in the 25 lines.
   *Existing bot:* then **Why your bot did that**: the table from step 2b, plus the "regenerate your secret" warning if needed.
   Then **My assumptions**: one line each, if you assumed anything.
3. **The plan**: text diagram + one line per file (say the engine comes ready and tested).
   Their own questions, answered in 1–2 lines each, come right after the assumptions.
4. **What I created**: the folder path and the file tree.
5. **Proof it works**: the self-test result line and an excerpt of the offline run (which fake listings were alerted, which were ignored and why).
6. **How to run it yourself**: numbered steps, copy-paste commands, for **their** computer (Windows if unknown). Mac: Node.js (LTS) from nodejs.org, Terminal (Cmd+Space), `cd ` then drag the folder into the window, `caffeinate -i node main.js` to keep it awake (lid open, plugged in), TextEdit in plain text with straight quotes, Cmd+Shift+. to see `.env`; the README follows the same computer first. A setting to change: `copy .env.example .env` (Mac: `cp`), then Notepad (the dot first, no `.txt` at the end).
7. **Next step in the pack**: one line (usually: "connect it to real Vinted search with the *vinted-bot-search* skill"). Then one line presenting the bot as **a base that works now and that they grow with you**, with 2–3 ideas that fit their case (another filter, another card style, an evening summary): ideas only, build one when they ask. Never proxies, or a pace faster than a page every 20 seconds, as an idea (R11, R11b).

Keep points 2–3 of this format under 25 lines (the step 2b table and the assumptions don't count; small files may share a line in the plan). No jargon without a 3-word explanation in brackets.

## 6. Final check before delivering

- [ ] Disclaimer shown.
- [ ] All files of section 3 exist, nothing else at the project root.
- [ ] `check_copy.js` prints `OK` (the engine and its tests are the skill's own), and `node --test "tests/*.js"` passes (every test).
- [ ] Existing bot: every reported symptom is in the table AND reproduced then fixed in the demo (or, for one the fake data can't simulate, such as two copies running, proven by a unit test); their original file is untouched.
- [ ] `node main.js --demo`: every "must match" fake listing alerted exactly once **in the right channel**, every "must not" listing ignored, the duplicate sent once.
- [ ] Every filter has `brand` or `keywords`; brand lists include the usual sub-brands.
- [ ] Searching the `.js` and `.json` files for `webhooks/`, `Bearer`, and for any secret value the user pasted finds nothing (empty `KEY=` lines in `.env.example` are expected); `.env` is gitignored.
- [ ] Buyer mode default is `off`; the real mode path checks the budget.
- [ ] No network call anywhere in this skill's code path except the `VintedSource` placeholder (which raises a clear "comes with the search skill" message).
- [ ] The user-facing answer follows section 5, in the user's language.

---

## Version
v35, Node.js edition (history in CHANGELOG.md, not needed to use this skill)

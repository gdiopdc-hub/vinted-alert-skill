# My Vinted bot

A personal bot that watches Vinted for the items you want and alerts you when a new one appears.
Right now it runs **offline** on fake listings, so you can check it works before connecting anything.

## Install (Windows, once)

1. Install Node.js (the **LTS** version) from https://nodejs.org/ and keep the default choices during setup.
2. Open this folder, click the address bar, type `cmd` and press Enter. A black window opens in this folder.

## Check it works

```
node --test "tests/*.js"
```
You should see `fail 0` at the end (warning lines above it are normal: the tests make them on purpose).

```
node main.js --demo
```
You will see which fake listings are alerted (🔔) and which are ignored, with the reason.

## Change what it looks for

Open `filters.json` with Notepad. Each block is one search:

| Setting | Meaning |
|---|---|
| `search` | words typed in the Vinted search bar |
| `brand` | accepted brand names, e.g. `["Ralph Lauren", "Polo Ralph Lauren"]` (spelling variants like ARC’TERYX / Arcteryx are handled) |
| `keywords` | the title must contain at least one of these, e.g. `["denim jacket", "jean jacket"]`. Required if there is no `brand` |
| `min_price` / `max_price` | price range; a very low price often means a fake |
| `sizes` | sizes you want, e.g. `["S", "M", "L"]` |
| `exclude` | words that reject a listing (e.g. `"replica"`, `"kids"`) |
| `type` | the kind of garment read in the title, e.g. `["sweat"]` refuses t-shirts and joggers. One or more of: jeans, tshirt, polo, sweat, jumper, coat, jacket, suit, trousers, tracksuit, shorts, shirt, dress, skirt, fleece, gilet, zip, bag, scarf |
| `condition` | e.g. `["very_good", "new"]`: new_with_tags, new, very_good, good, satisfactory (Vinted's words work too) |
| `category` | a Vinted category: paste the link of the category page, e.g. `"https://www.vinted.fr/catalog/267-..."` |
| `group` | `false` keeps this filter's own Vinted search (by default, searches of the same brand share one) |
| `channel` | where alerts go (`console` for now) |
| `active` | `true` to run it, `false` to pause it |
| `buy` | your buying rules for this filter: with the sniper skill (part 5), a listing that fits them rings your phone; the bot never buys |

Save the file: the running bot picks up the change by itself, no restart needed. A search whose words, brand, sizes, type, condition, category or **prices** you changed starts fresh: its next look only memorizes, so a listing that appeared just before your change is not alerted. Changing only the channel resets nothing.

**Pause a search**: `"active": false`. **Remove it**: delete its whole block, from its name to its closing `}`; blocks are separated by commas, and there is **no comma after the last one**. If the bot says "filters.json is broken", it keeps the previous searches until you fix the comma.

## Settings

Type `copy .env.example .env` (Mac: `cp .env.example .env`), then edit `.env` in Notepad to change the pace, night hours or auto-buy mode. Without that copy, the defaults apply (even if `.env.example` says something else). Keep `.env` private.

## Run it

```
node main.js
```
Stop it with Ctrl+C. Only one copy can run at a time. To leave it on: Windows Settings > System > Power & battery (Windows 10: Power & sleep) > never sleep when plugged in (Mac: `caffeinate -i node main.js`, plugged in). A closed laptop sleeps: nothing is searched, and at wake-up it memorizes without alerting.

Mac: edit with TextEdit in plain text (Format > Make Plain Text) and straight quotes (Edit > Substitutions, no smart quotes); files starting with a dot appear with Cmd+Shift+. in Finder.

"use strict";
/* Are the bot's files the ones of this skill? Usage: node check_copy.js <path to my-vinted-bot> [--diff]
Compares every reference file with the bot's copy (line endings and the two country lines aside). Changes nothing. README.md and the values in .env.example are the customer's: not compared. */
const fs = require("fs");
const path = require("path");

const HERE = __dirname;
const SKIP = new Set(["check_copy.js", "README.template.md", "env.example.txt", "README_account_safe.md", "config_lines.js",
                      "env_lines.txt"]);
const NAMES = { "gitignore.txt": ".gitignore" };

function text_of(file) {
  return fs.readFileSync(file, "utf8").replace(/\r\n?/g, "\n");     // line endings aside
}

function content(file) {
  return text_of(file).replace(/(getenv\("(?:VINTED_DOMAIN|CURRENCY_SYMBOL)", )"[^"]*"/g, "$1COUNTRY");
}

function read(folder, name) {
  try {
    return text_of(path.join(folder, name));
  } catch (e) {
    return "";
  }
}

function settings(bot) {
  /* The country is the same in config.js and .env.example; the settings this skill inserts are in both. */
  const wrong = [], config = read(bot, "config.js"), example = read(bot, ".env.example");
  for (const name of ["VINTED_DOMAIN", "CURRENCY_SYMBOL"]) {
    const here = config.match(new RegExp(`getenv\\("${name}", "([^"]*)"\\)`));
    const there = example.match(new RegExp(`^${name}=(.*)$`, "m"));
    if (!here || !there || here[1] !== there[1].trim()) {
      wrong.push(`different country: ${name} is not the same in config.js and .env.example`);
    }
  }
  for (const [, name] of read(HERE, "config_lines.js").matchAll(/^[ \t]*exports\.([A-Z_]+) =/gm)) {
    if (!new RegExp(`^[ \\t]*exports\\.${name} =`, "m").test(config)) wrong.push(`missing setting: ${name} in config.js`);
  }
  for (const [, name] of (read(HERE, "env.example.txt") + read(HERE, "env_lines.txt")).matchAll(/^([A-Z_]+)=/gm)) {
    if (!new RegExp(`^#? ?${name}=`, "m").test(example)) wrong.push(`missing setting: ${name} in .env.example`);
  }
  return wrong;
}

function unified_diff(a, b, fromfile, tofile, n = 1) {
  /* What b has (+) and lacks (-) compared with a, n lines around each change. */
  const m = a.length, k = b.length;
  const lcs = Array.from({ length: m + 1 }, () => new Int32Array(k + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = k - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  }
  const ops = [];
  let i = 0, j = 0;
  while (i < m || j < k) {
    if (i < m && j < k && a[i] === b[j]) ops.push([" ", a[i++], j++]);
    else if (i < m && (j === k || lcs[i + 1][j] >= lcs[i][j + 1])) ops.push(["-", a[i++], j]);
    else ops.push(["+", b[j++], i]);
  }
  const changed = ops.map((op, x) => (op[0] === " " ? -1 : x)).filter((x) => x >= 0);
  if (!changed.length) return [];
  const range = (start, length) => {
    if (length === 1) return `${start + 1}`;
    return `${length ? start + 1 : start},${length}`;
  };
  const out = [`--- ${fromfile}`, `+++ ${tofile}`];
  let h = 0;
  while (h < changed.length) {
    let last = h;
    while (last + 1 < changed.length && changed[last + 1] - changed[last] - 1 <= 2 * n) last += 1;
    const lo = Math.max(0, changed[h] - n), hi = Math.min(ops.length, changed[last] + n + 1);
    let a_start = 0, b_start = 0;
    for (let x = 0; x < lo; x++) {
      if (ops[x][0] !== "+") a_start += 1;
      if (ops[x][0] !== "-") b_start += 1;
    }
    const part = ops.slice(lo, hi);
    const a_len = part.filter((op) => op[0] !== "+").length, b_len = part.filter((op) => op[0] !== "-").length;
    out.push(`@@ -${range(a_start, a_len)} +${range(b_start, b_len)} @@`);
    // the lines of a change block: what it lacks first, then what it has
    let x = 0;
    while (x < part.length) {
      if (part[x][0] === " ") {
        out.push(" " + part[x][1]);
        x += 1;
        continue;
      }
      const block = [];
      while (x < part.length && part[x][0] !== " ") block.push(part[x++]);
      for (const op of block) if (op[0] === "-") out.push("-" + op[1]);
      for (const op of block) if (op[0] === "+") out.push("+" + op[1]);
    }
    h = last + 1;
  }
  return out;
}

function lines(text) {
  const all = text.split("\n");
  if (all[all.length - 1] === "") all.pop();
  return all;
}

function walk(folder, found = []) {
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") walk(path.join(folder, entry.name), found);
    } else {
      found.push([folder, entry.name]);
    }
  }
  return found;
}

function main(bot) {
  let wrong = [];
  for (const [folder, name] of walk(HERE)) {
    if (SKIP.has(name)) continue;
    const rel = path.join(path.relative(HERE, folder), NAMES[name] || name);
    const mine = path.normalize(path.join(bot, rel));
    if (!fs.existsSync(mine)) {
      wrong.push(`missing: ${path.normalize(rel)}`);
    } else if (content(mine) !== content(path.join(folder, name))) {
      wrong.push(`different: ${path.normalize(rel)}`);
      if (process.argv.includes("--diff")) {          // what the bot's file has (+) and lacks (-)
        console.log(unified_diff(lines(content(path.join(folder, name))), lines(content(mine)), name, "bot").join("\n"));
      }
    }
  }
  wrong = wrong.concat(settings(bot));
  console.log(wrong.sort().join("\n") || "OK: every file is the skill's own.");
  return wrong.length ? 1 : 0;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length === 1 || args.length === 2) {
    process.exitCode = main(args[0]);
  } else {
    console.log(fs.readFileSync(__filename, "utf8").split("*/")[0].split("/*")[1].trim());
    process.exitCode = 2;
  }
}

module.exports = { content, settings, unified_diff, main };

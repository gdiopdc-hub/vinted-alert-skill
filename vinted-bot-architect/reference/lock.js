"use strict";
/* Single-instance lock: a second copy of the bot stops itself (otherwise every alert would be sent twice). */
const crypto = require("crypto");
const net = require("net");

const IN_USE = new Set(["EADDRINUSE"]);   // Windows "address already in use" (10048) too

async function acquire(key, tries = 10) {
  /* Reserve a local port derived from `key`. The OS frees it automatically when the bot stops.
     Only "address in use" means another copy is running; a port Windows reserves for itself
     (error 10013) is skipped and the next one is tried. */
  const port = 40000 + Number(BigInt("0x" + crypto.createHash("sha256").update(key, "utf8").digest("hex")) % 20000n);
  for (let i = 0; i < tries; i++) {
    const server = net.createServer();
    try {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen({ host: "127.0.0.1", port: port + i, exclusive: true }, resolve);   // never shared with another program
      });
      server.unref();          // the lock never keeps the bot running by itself
      return server;           // keep a reference, or the lock is released
    } catch (e) {
      server.close();
      if (IN_USE.has(e.code)) {
        console.log("⛔ The bot is already running in another window. This one stops to avoid double alerts.");
        process.exit(3);
      }
    }
  }
  console.log("⚠️ Could not reserve a lock port (Windows keeps them for itself). Starting anyway: don't open the bot twice.");
  return null;
}

module.exports = { acquire, IN_USE };

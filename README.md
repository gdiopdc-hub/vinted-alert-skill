# Vinted alert bot, built by Claude (part 1 of 5)

[Version française](README.fr.md)

A Claude Code skill that builds a small Vinted alert bot with you, and runs it on **made-up listings**. Nothing real is contacted in this part, so you can see how it works before going further.

I don't code: I made all of this with Claude Code.

## Try it

You need Claude Code and [Node.js](https://nodejs.org) 24 or higher.

1. On this page, click **Code > Download ZIP**.
2. In Claude Code, open a new folder and write:
   > Unzip the vinted-alert-skill file from my Downloads folder and install its vinted-bot-architect folder as a personal skill. Then tell me it's installed.
3. Open a new conversation in the same folder and write:
   > Use the vinted-bot-architect skill. Build me a Vinted bot for: Levi's 501 jeans, W32 L32, 30 € max.

You should see the tests end with `fail 0`, then a demo that alerts only the right listings.

## The other 4 parts

They read the real Vinted, send the alerts to your Discord, keep the bot running, and ring your phone for the best deals. The bot never buys anything. They are free for people who test them now, and will cost 10 € later.

## Please read first

- Not affiliated with, endorsed by or connected to Vinted.
- Vinted doesn't allow this kind of tool and already blocked an older version. Running it can get your account limited or banned. You use it at your own risk.
- It runs on your computer and never asks for your Vinted login. Later parts use a Discord bot key, which stays in a file on your side. Never share it.

You can use this part for yourself. Please don't resell it.

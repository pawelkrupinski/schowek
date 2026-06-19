# Schowek

An ephemeral, link-free drop box. Open the page, drop a file or paste text, and
anyone else who opens the same page can grab it for **3 minutes** — then it's
gone. Nothing is persisted: everything lives in the server's memory and vanishes
on restart or expiry.

- **Files** download by a random token.
- **Text** is shared with one tap ("Wklej i udostępnij" reads the clipboard and
  posts it) and copied back by a button that never displays the content.
- The list **updates live on every open page** via long-polling — a drop on one
  device shows up everywhere without a reload. A tab that's **hidden or
  unfocused pauses its long-poll** so it stops holding the scale-to-zero
  machine awake; returning to it catches up at once.
- **Optional end-to-end encryption.** Type the same key into the box on both
  devices and everything you send is sealed in the browser with AES-256-GCM (key
  derived from the passphrase via PBKDF2). The key lives only in `localStorage`
  and is **never sent to the server** — it only ever stores ciphertext, and for
  files even the original filename is hidden inside the encrypted blob. Leave the
  key blank for plain, server-readable drops.

## Stack

Plain TypeScript on Express. No database, no client framework — the page is
server-rendered. The client logic (long-poll loop + the in-browser encryption)
lives in `client/app.js`; the build obfuscates it into `dist/client/app.js`,
which `render.ts` inlines into the page.

> **Obfuscation is cosmetic, not a security boundary.** It deters casual
> "view source" reading only — anyone can beautify the output or read the live
> key in DevTools, and an active MITM can replace the script wholesale. The real
> protection is a strong shared key. Edit and read the client logic in
> `client/app.js`, never the obfuscated build artifact.

## Develop

```bash
npm install
npm run build      # tsc → dist/, then obfuscate client/app.js → dist/client/app.js
npm start          # serve on :8080 (override with PORT)
npm test           # build + run the node:test suites
```

## Deploy

Runs on [Fly.io](https://fly.io) as the app `schowek`. Pushing to `main` builds,
tests, and deploys via GitHub Actions (needs a `FLY_API_TOKEN` repo secret).

Manual deploy:

```bash
fly deploy
```

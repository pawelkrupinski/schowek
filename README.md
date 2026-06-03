# Schowek

An ephemeral, link-free drop box. Open the page, drop a file or paste text, and
anyone else who opens the same page can grab it for **3 minutes** — then it's
gone. Nothing is persisted: everything lives in the server's memory and vanishes
on restart or expiry.

- **Files** download by a random token.
- **Text** is shared with one tap ("Wklej i udostępnij" reads the clipboard and
  posts it) and copied back by a button that never displays the content.
- The list **updates live on every open page** via long-polling — a drop on one
  device shows up everywhere without a reload.

## Stack

Plain TypeScript on Express. No database, no client framework — the page is
server-rendered and the only client JS is a small inline long-poll loop.

## Develop

```bash
npm install
npm run build      # tsc → dist/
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

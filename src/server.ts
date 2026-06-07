import express from "express";
import multer from "multer";
import { SecretStore } from "./store";
import { renderItems, renderPage } from "./render";

/** How long a long-poll request hangs before returning the (possibly
 *  unchanged) list — short enough to dodge proxy/idle timeouts, long enough to
 *  keep the request count low. */
const LONG_POLL_MS = 30_000;

/** Largest file we'll hold in memory. The store is RAM-only, so this caps a
 *  single drop's blast radius. */
const MAX_FILE_BYTES = 25 * 1024 * 1024;

export function createApp(store: SecretStore): express.Express {
  const app = express();
  app.disable("x-powered-by");

  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_BYTES } });
  app.use(express.urlencoded({ extended: false, limit: "2mb" }));

  app.get("/", (_req, res) => {
    res.type("html").send(renderPage(store.listLive(), null, store.currentVersion));
  });

  // Long-poll the live set: reply at once if it already moved past `since`,
  // otherwise hang until the next change (or the timeout) and reply then. The
  // body is the rendered list; `X-Secret-Version` carries the version to poll
  // with next.
  app.get("/items", async (req, res) => {
    const since = Number(req.query.since);
    const sendNow = () => {
      // Render the list first, then read the version, so the version reflects
      // any expiry the render just swept — never one step behind the markup.
      const html = renderItems(store.listLive());
      res.setHeader("X-Secret-Version", String(store.currentVersion));
      res.type("html").send(html);
    };

    const change = store.nextChange(); // capture before reading the version (see SecretStore)
    if (!Number.isFinite(since) || store.currentVersion !== since) {
      sendNow();
      return;
    }

    let settled = false;
    const settle = (send: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (send) sendNow();
    };
    const timer = setTimeout(() => settle(true), LONG_POLL_MS);
    req.on("close", () => settle(false)); // client navigated away — stop waiting, don't write
    await change;
    settle(true);
  });

  app.post("/upload", upload.single("file"), (req, res) => {
    const file = req.file;
    // `encrypted=1` marks a client-encrypted blob: the buffer is an opaque
    // container the browser built with the shared key, so the real filename is
    // hidden inside it and only a matching browser can read either back.
    const encrypted = (req.body as { encrypted?: unknown }).encrypted === "1";
    if (file && file.originalname) {
      store.putFile(file.originalname, file.mimetype, file.buffer, encrypted);
      res.redirect(303, "/");
      return;
    }
    res.status(400).type("html").send(renderPage(store.listLive(), "Najpierw wybierz plik.", store.currentVersion));
  });

  app.post("/share", (req, res) => {
    const body = req.body as { text?: unknown; encrypted?: unknown };
    const raw = body.text;
    const text = typeof raw === "string" ? raw.trim() : "";
    // For encrypted shares `text` is the base64 of a client-built container;
    // the server stores it verbatim and never sees the plaintext or the key.
    const encrypted = body.encrypted === "1";
    if (text.length > 0) {
      store.putText(text, encrypted);
      res.redirect(303, "/");
      return;
    }
    res.status(400).type("html").send(renderPage(store.listLive(), "Najpierw wpisz lub wklej tekst.", store.currentVersion));
  });

  app.get("/file/:token", (req, res) => {
    const item = store.get(req.params.token);
    if (!item) {
      res.status(404).type("text/plain; charset=utf-8").send("Link wygasł albo nigdy nie istniał.");
      return;
    }
    res.setHeader("Content-Type", item.contentType ?? "application/octet-stream");
    // Strip quotes so a crafted filename can't break out of the header value.
    res.setHeader("Content-Disposition", `attachment; filename="${item.name.replace(/"/g, "")}"`);
    res.send(item.bytes);
  });

  return app;
}

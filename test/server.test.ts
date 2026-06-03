import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/server";
import { SecretStore } from "../src/store";

/** Run `fn` against a freshly-started server + store, then shut it down — each
 *  test gets an isolated live set so version numbers don't drift between them. */
async function withServer(fn: (base: string, store: SecretStore) => Promise<void>): Promise<void> {
  const store = new SecretStore();
  const server = createApp(store).listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`, store);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("GET / renders the upload form with a single clipboard share, no textarea", async () => {
  await withServer(async (base) => {
    const body = await (await fetch(`${base}/`)).text();
    assert.match(body, /<h1>Schowek<\/h1>/);
    assert.match(body, /Wklej i udostępnij/);
    assert.ok(!body.includes("Udostępnij tekst"), "old separate submit should be gone");
    assert.ok(!body.includes("<textarea"), "the textbox should be gone");
  });
});

test("POST /share stores the text and shows only a copy button carrying it", async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/share`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ text: "hej, to sekret" }).toString(),
    });
    assert.equal(res.ok, true); // followed the 303 back to /
    const body = await res.text();
    assert.match(body, /class="copy"/);
    assert.match(body, /data-text="hej, to sekret"/); // text rides on the button for copy
    assert.ok(!body.includes('class="src"'), "no visible textarea on the receiving side");
  });
});

test("POST /share rejects blank text", async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/share`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ text: "   " }).toString(),
    });
    assert.equal(res.status, 400);
  });
});

test("POST /upload stores the file; GET /file/:token serves the original bytes", async () => {
  await withServer(async (base, store) => {
    const form = new FormData();
    form.append("file", new Blob([Buffer.from("file-body")], { type: "text/plain" }), "photo.txt");
    const up = await fetch(`${base}/upload`, { method: "POST", body: form });
    assert.equal(up.ok, true);
    assert.match(await up.text(), /photo\.txt/); // the filename shows in the listing

    const token = store.listLive()[0].token;
    const dl = await fetch(`${base}/file/${token}`);
    assert.equal(dl.status, 200);
    assert.match(dl.headers.get("content-disposition") ?? "", /filename="photo\.txt"/);
    assert.equal(Buffer.from(await dl.arrayBuffer()).toString(), "file-body");
  });
});

test("GET /file/:token 404s an unknown token", async () => {
  await withServer(async (base) => {
    assert.equal((await fetch(`${base}/file/deadbeef`)).status, 404);
  });
});

test("GET /items returns the current list immediately with the version header", async () => {
  await withServer(async (base, store) => {
    store.putFile("shared.txt", "text/plain", Buffer.from("hi"));
    // since is stale (-1) → no waiting.
    const res = await fetch(`${base}/items?since=-1`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("X-Secret-Version"), String(store.currentVersion));
    assert.match(await res.text(), /shared\.txt/);
  });
});

test("GET /items hangs until a drop lands, then returns the freshly dropped item", { timeout: 10_000 }, async () => {
  await withServer(async (base, store) => {
    const v = store.currentVersion;
    // since == currentVersion → the request blocks on the next change.
    const pending = fetch(`${base}/items?since=${v}`);
    await delay(100); // let the request reach the server and start waiting

    store.putText("dropped while you waited");

    const res = await pending;
    assert.equal(res.status, 200);
    assert.ok(Number(res.headers.get("X-Secret-Version")) > v);
    assert.match(await res.text(), /dropped while you waited/);
  });
});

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

test("POST /share with encrypted=1 marks the item and stores the ciphertext verbatim", async () => {
  await withServer(async (base, store) => {
    const cipher = "U0NIVwE="; // opaque to the server — just stored and echoed back
    const res = await fetch(`${base}/share`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ text: cipher, encrypted: "1" }).toString(),
    });
    assert.equal(res.ok, true);
    const body = await res.text();
    assert.match(body, /data-enc="1"/); // the page routes copy through decrypt
    assert.match(body, /🔒 Tekst/); // labelled as encrypted, plaintext never shown
    assert.equal(store.listLive()[0].encrypted, true);
    assert.equal(store.listLive()[0].text, cipher); // server kept the ciphertext as-is
  });
});

test("POST /upload with encrypted=1 hides the filename and serves the raw container", async () => {
  await withServer(async (base, store) => {
    const container = Buffer.from("SCHW\x01opaque-ciphertext");
    const form = new FormData();
    form.append("file", new Blob([container]), "encrypted.bin");
    form.append("encrypted", "1");
    const up = await fetch(`${base}/upload`, { method: "POST", body: form });
    assert.equal(up.ok, true);
    const body = await up.text();
    assert.match(body, /Zaszyfrowany plik/); // generic label — real name is inside the bytes
    assert.match(body, /class="dl enc"/); // download goes through client-side decrypt

    const token = store.listLive()[0].token;
    assert.equal(store.listLive()[0].encrypted, true);
    const dl = await fetch(`${base}/file/${token}`);
    assert.equal(Buffer.from(await dl.arrayBuffer()).toString(), container.toString()); // bytes untouched
  });
});

test("the SCHW container the browser builds round-trips with the same passphrase", async () => {
  // Mirrors the inline render.ts crypto (AES-256-GCM + PBKDF2/SHA-256) using
  // the very same WebCrypto API, so the on-the-wire format is verified end to
  // end without a browser. A wrong key must fail to decrypt.
  const { webcrypto } = await import("node:crypto");
  const subtle = webcrypto.subtle;
  const deriveKey = async (pass: string, salt: Uint8Array) => {
    const base = await subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveKey"]);
    return subtle.deriveKey(
      { name: "PBKDF2", salt, iterations: 200000, hash: "SHA-256" },
      base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  };
  const MAGIC = [0x53, 0x43, 0x48, 0x57];
  const seal = async (pass: string, plain: Uint8Array) => {
    const salt = webcrypto.getRandomValues(new Uint8Array(16));
    const iv = webcrypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv }, await deriveKey(pass, salt), plain));
    const out = new Uint8Array(33 + ct.length);
    out.set(MAGIC, 0); out[4] = 1; out.set(salt, 5); out.set(iv, 21); out.set(ct, 33);
    return out;
  };
  const open = async (pass: string, c: Uint8Array) => {
    assert.deepEqual([c[0], c[1], c[2], c[3]], MAGIC);
    const salt = c.slice(5, 21), iv = c.slice(21, 33), ct = c.slice(33);
    return new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv }, await deriveKey(pass, salt), ct));
  };

  const msg = new TextEncoder().encode("hej, to sekret 🔒");
  const container = await seal("wspólne-hasło", msg);
  assert.deepEqual(await open("wspólne-hasło", container), msg);
  await assert.rejects(open("złe-hasło", container)); // GCM auth tag rejects a wrong key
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

test("aborting an in-flight /items long-poll releases it server-side", { timeout: 10_000 }, async () => {
  // The client drops its long-poll whenever the tab is hidden/unfocused
  // (see client/app.js) precisely so the scale-to-zero machine can go idle.
  // That only works if the server stops holding the request the instant the
  // socket closes — otherwise the request keeps counting and the machine
  // stays awake. Prove the disconnect frees it: after an abort, the next
  // change must not be consumed by the dead request, and a fresh poll still
  // settles on it.
  await withServer(async (base, store) => {
    const v = store.currentVersion;
    const ac = new AbortController();
    const aborted = fetch(`${base}/items?since=${v}`, { signal: ac.signal }).catch((e) => e as Error);
    await delay(100); // let it reach the server and start waiting
    ac.abort();
    assert.ok((await aborted) instanceof Error, "the client sees the abort, no body");

    // A drop now lands on a fresh waiter, not the abandoned one.
    const next = fetch(`${base}/items?since=${store.currentVersion}`);
    await delay(50);
    store.putText("dropped after the earlier poll was aborted");
    const res = await next;
    assert.equal(res.status, 200);
    assert.match(await res.text(), /dropped after the earlier poll was aborted/);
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

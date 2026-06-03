import { test } from "node:test";
import assert from "node:assert/strict";
import { SecretStore } from "../src/store";

const MIN = 60 * 1000;

/** A store backed by a clock we can wind forward, so the TTL boundary is
 *  testable without sleeping. */
function withClock() {
  let now = 1_700_000_000_000;
  const store = new SecretStore(() => now);
  return { store, advance: (ms: number) => { now += ms; } };
}

test("returns a stored file within the TTL", () => {
  const { store } = withClock();
  const token = store.putFile("note.txt", "text/plain", Buffer.from("hello"));
  const item = store.get(token);
  assert.equal(item?.name, "note.txt");
  assert.equal(item?.contentType, "text/plain");
  assert.equal(item?.bytes.toString(), "hello");
});

test("expires an item once the TTL has elapsed", () => {
  const { store, advance } = withClock();
  const token = store.putFile("note.txt", undefined, Buffer.from("hello"));
  advance(3 * MIN + 1000);
  assert.equal(store.get(token), undefined);
});

test("still serves an item one second before the TTL", () => {
  const { store, advance } = withClock();
  const token = store.putFile("note.txt", undefined, Buffer.from("hello"));
  advance(3 * MIN - 1000);
  assert.ok(store.get(token));
});

test("surfaces a text snippet inline in the listing, files without text", () => {
  const { store } = withClock();
  store.putText("hej, to sekret");
  store.putFile("note.txt", undefined, Buffer.from("x"));
  const live = store.listLive();
  assert.equal(live.find((i) => i.name === "Tekst")?.text, "hej, to sekret");
  assert.equal(live.find((i) => i.name === "note.txt")?.text, undefined);
});

test("lists live items newest (most time left) first", () => {
  const { store, advance } = withClock();
  store.putFile("first.txt", undefined, Buffer.from("1"));
  advance(1 * MIN);
  store.putText("second");
  const live = store.listLive();
  assert.deepEqual(live.map((i) => i.secondsRemaining), [180, 120]);
  assert.equal(live[0].text, "second");
});

test("drops expired items from the listing", () => {
  const { store, advance } = withClock();
  store.putFile("stale.txt", undefined, Buffer.from("old"));
  advance(2 * MIN);
  store.putFile("fresh.txt", undefined, Buffer.from("new"));
  advance(1 * MIN + 1000);
  assert.deepEqual(store.listLive().map((i) => i.name), ["fresh.txt"]);
});

test("returns undefined for a token that was never issued", () => {
  const { store } = withClock();
  assert.equal(store.get("deadbeef"), undefined);
});

// ── Live-set versioning (drives the long-poll endpoint) ──────────────────────

test("advances the version on every drop", () => {
  const { store } = withClock();
  const v0 = store.currentVersion;
  store.putFile("a.txt", undefined, Buffer.from("a"));
  const v1 = store.currentVersion;
  store.putText("b");
  const v2 = store.currentVersion;
  assert.ok(v1 > v0);
  assert.ok(v2 > v1);
});

test("completes the pending change-promise when an item is dropped", async () => {
  const { store } = withClock();
  let resolved = false;
  const change = store.nextChange().then(() => { resolved = true; });
  assert.equal(resolved, false);
  store.putText("now there's something");
  await change;
  assert.equal(resolved, true);
});

test("advances the version when an expiry shrinks the live set", () => {
  const { store, advance } = withClock();
  store.putFile("stale.txt", undefined, Buffer.from("x"));
  const afterPut = store.currentVersion;
  advance(3 * MIN + 1000);
  assert.deepEqual(store.listLive(), []); // the read sweeps the expired item
  assert.ok(store.currentVersion > afterPut); // …and that sweep is a change
});

test("hands a fresh change-promise to the next waiter after a drop", async () => {
  const { store } = withClock();
  const first = store.nextChange();
  store.putFile("a.txt", undefined, Buffer.from("a"));
  await first;

  let secondResolved = false;
  const second = store.nextChange().then(() => { secondResolved = true; });
  await Promise.resolve();
  assert.equal(secondResolved, false); // the first drop must not pre-complete the next wait
  store.putText("b");
  await second;
});

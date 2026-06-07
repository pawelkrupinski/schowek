import { randomBytes } from "node:crypto";

/** How long a dropped item stays available before it's evicted. */
export const TTL_MS = 3 * 60 * 1000;

export type Kind = "file" | "text";

/** One in-memory item — a file or a text snippet — plus its expiry. */
export interface StoredItem {
  name: string;
  contentType?: string;
  bytes: Buffer;
  kind: Kind;
  expiresAt: number; // epoch millis
  /** True when the bytes are an end-to-end-encrypted container the client
   *  produced with the shared key. The server never holds that key, so for
   *  these the `bytes` (and, for files, the original filename hidden inside
   *  them) are opaque ciphertext — only a matching browser can read them. */
  encrypted: boolean;
}

/** A live item as the page sees it. `text` is set only for snippets, so the
 *  copy button has the content inline; files carry just a download token.
 *  `encrypted` tells the page to route the value through client-side decrypt
 *  before copying/saving. */
export interface LiveItem {
  token: string;
  name: string;
  text?: string;
  secondsRemaining: number;
  encrypted: boolean;
}

/**
 * Holds dropped items in memory and hands each one a random token. Anyone who
 * opens the page sees every live item: a file is downloaded by token, a text
 * snippet is copied to the clipboard by a button that never displays it. Each
 * item is available for {@link TTL_MS} after it's dropped, then gone — lazily
 * on the next read and swept whenever another item lands.
 *
 * In-memory only: nothing touches disk, so a process restart drops everything.
 * That ephemerality is the contract — these are throwaway hand-offs.
 *
 * A monotonically increasing {@link currentVersion} is bumped on every change
 * to the live set (a drop, or an expiry sweep). Long-polling clients pass the
 * version they last rendered to {@link nextChange}; the server replies the
 * moment it advances, so every open page reflects a new drop without a reload.
 *
 * The clock is injected so the TTL boundary is testable without sleeping.
 */
export class SecretStore {
  private readonly items = new Map<string, StoredItem>();
  private versionN = 0;
  private waiters: Array<() => void> = [];

  constructor(private readonly now: () => number = Date.now) {}

  /** The current live-set version. A change since a given value means the
   *  caller's view is stale and should be re-rendered. */
  get currentVersion(): number {
    return this.versionN;
  }

  /** A promise that resolves the next time the live set changes. Capture this
   *  *before* reading {@link currentVersion} so a change racing in between
   *  still wakes the waiter rather than being lost. */
  nextChange(): Promise<void> {
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  private bump(): void {
    this.versionN++;
    const woken = this.waiters;
    this.waiters = [];
    for (const resolve of woken) resolve();
  }

  /** Store a binary file, returning the token it's downloaded with. When
   *  `encrypted`, the bytes are a client-built encrypted container. */
  putFile(name: string, contentType: string | undefined, bytes: Buffer, encrypted = false): string {
    return this.put({ name, contentType, bytes, kind: "file", expiresAt: this.now() + TTL_MS, encrypted });
  }

  /** Store a text snippet, returning its token. When `encrypted`, `text` is the
   *  base64 of a client-built encrypted container, not readable plaintext. */
  putText(text: string, encrypted = false): string {
    return this.put({
      name: "Tekst",
      contentType: "text/plain; charset=utf-8",
      bytes: Buffer.from(text, "utf8"),
      kind: "text",
      expiresAt: this.now() + TTL_MS,
      encrypted,
    });
  }

  private put(item: StoredItem): string {
    this.sweepExpired();
    const token = randomBytes(16).toString("hex");
    this.items.set(token, item);
    this.bump();
    return token;
  }

  /** The stored item for `token`, or `undefined` if it never existed or has
   *  expired. Frees the bytes the moment they're stale. */
  get(token: string): StoredItem | undefined {
    const item = this.items.get(token);
    if (!item) return undefined;
    if (item.expiresAt <= this.now()) {
      this.items.delete(token);
      return undefined;
    }
    return item;
  }

  /** Every item that hasn't expired, newest (most time left) first. */
  listLive(): LiveItem[] {
    this.sweepExpired();
    const now = this.now();
    const live: LiveItem[] = [];
    for (const [token, item] of this.items) {
      if (item.expiresAt > now) {
        live.push({
          token,
          name: item.name,
          text: item.kind === "text" ? item.bytes.toString("utf8") : undefined,
          secondsRemaining: Math.max(0, Math.floor((item.expiresAt - now) / 1000)),
          encrypted: item.encrypted,
        });
      }
    }
    return live.sort((a, b) => b.secondsRemaining - a.secondsRemaining);
  }

  private sweepExpired(): void {
    const now = this.now();
    let removed = false;
    for (const [token, item] of this.items) {
      if (item.expiresAt <= now) {
        this.items.delete(token);
        removed = true;
      }
    }
    if (removed) this.bump(); // an expiry shrinks the live set — wake long-pollers
  }
}

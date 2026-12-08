// Private alert keys. Each person gets a long random key that only their
// browser holds; the database stores just its SHA-256 fingerprint, so a
// leaked database can't be used to read or change anyone's alerts.

import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { insert, select, update } from "../db";

export const KEY_HEADER = "x-alert-key";

/** 32 random bytes, URL-safe: about 2^256 possibilities, not guessable. */
export function newKey(): string {
  return randomBytes(32).toString("base64url");
}

export function hashKey(key: string): string {
  return createHash("sha256").update(key, "utf8").digest("hex");
}

/** Keys we issue are exactly 43 URL-safe characters; anything else is refused before touching the database. */
export function wellFormed(key: string | null): key is string {
  return !!key && /^[A-Za-z0-9_-]{43}$/.test(key);
}

interface Owner {
  id: string;
  key_hash: string;
}

/** The owner for a key, or null. Compares fingerprints in constant time. */
export async function ownerFor(key: string | null): Promise<Owner | null> {
  if (!wellFormed(key)) return null;
  const hash = hashKey(key);
  const rows = await select<Owner>("alert_owners", `key_hash=eq.${hash}&select=id,key_hash`);
  const row = rows[0];
  if (!row || !timingSafeEqual(Buffer.from(row.key_hash), Buffer.from(hash))) return null;
  await update("alert_owners", `id=eq.${row.id}`, { last_seen_at: new Date().toISOString() }).catch(() => {});
  return row;
}

/** A new owner with a fresh key. The key is returned once and never stored. */
export async function newOwner(): Promise<{ owner: Owner; key: string }> {
  const key = newKey();
  const [owner] = await insert<Owner>("alert_owners", { key_hash: hashKey(key) });
  return { owner, key };
}

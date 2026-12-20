import { randomBytes, scrypt as scryptCb, timingSafeEqual, createHash } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCb);
const KEYLEN = 64;
const SCRYPT_OPTS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

/** Hash a password as: scrypt$N$r$p$saltB64$hashB64 */
export async function hashPassword(password) {
  const salt = randomBytes(16);
  const derived = await scrypt(password, salt, KEYLEN, SCRYPT_OPTS);
  return [
    "scrypt",
    SCRYPT_OPTS.N,
    SCRYPT_OPTS.r,
    SCRYPT_OPTS.p,
    salt.toString("base64"),
    derived.toString("base64"),
  ].join("$");
}

/** Constant-time password verification against a stored hash. */
export async function verifyPassword(password, stored) {
  try {
    const parts = String(stored).split("$");
    if (parts.length !== 6 || parts[0] !== "scrypt") return false;
    const [, n, r, p, saltB64, hashB64] = parts;
    const salt = Buffer.from(saltB64, "base64");
    const expected = Buffer.from(hashB64, "base64");
    const derived = await scrypt(password, salt, expected.length, {
      N: Number(n),
      r: Number(r),
      p: Number(p),
      maxmem: 64 * 1024 * 1024,
    });
    return derived.length === expected.length && timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

/** 32-byte opaque session token for the cookie. */
export function newSessionToken() {
  return randomBytes(32).toString("base64url");
}

/** Only a hash of the token is stored in the database. */
export function hashToken(token) {
  return createHash("sha256").update(String(token)).digest("hex");
}

export function newMemberId() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(4);
  let out = "";
  for (let i = 0; i < 4; i += 1) out += alphabet[bytes[i] % alphabet.length];
  return `GDGC-26-${out}`;
}

/** Random, URL-safe id for an organizer-created event. */
export function newEventId() {
  return `evt_${randomBytes(6).toString("hex")}`;
}

/** Deterministic id for an imported registration, used to skip duplicates. */
export function registrationId(eventId, sourceKey) {
  return `reg_${hashToken(`${eventId}|${sourceKey}`).slice(0, 24)}`;
}

/** Neutralise spreadsheet formula injection in exported CSV cells. */
export function csvCell(value) {
  let s = value == null ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\n\r]/.test(s)) s = `"${s.replaceAll('"', '""')}"`;
  return s;
}

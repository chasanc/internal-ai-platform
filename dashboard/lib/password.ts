import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

// OWASP scrypt setting: N=2^16, r=8, p=2. The parameters are stored in the hash so they can be raised later.
const N = 2 ** 16;
const R = 8;
const P = 2;
const KEYLEN = 64;

function derive(password: string, salt: Buffer, n: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password, salt, KEYLEN, { N: n, r, p, maxmem: 256 * n * r }, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  );
}

/** Format: scrypt$N$r$p$salt$hash (base64). The plaintext is never stored. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, N, R, P);
  return ["scrypt", N, R, P, salt.toString("base64"), key.toString("base64")].join("$");
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (password.length > MAX_LENGTH) return false; // bounds the work a request can ask for
  const [scheme, n, r, p, salt, hash] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64");
  const actual = await derive(password, Buffer.from(salt, "base64"), Number(n), Number(r), Number(p));
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** 24 characters from 18 random bytes: 144 bits. */
export function generatePassword(): string {
  return randomBytes(18).toString("base64url");
}

export const MIN_LENGTH = 12;
export const MAX_LENGTH = 256;

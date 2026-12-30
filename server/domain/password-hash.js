'use strict';

const crypto = require('crypto');
const { promisify } = require('util');

const scrypt = promisify(crypto.scrypt);

/** Scrypt parameters (~16 MiB per hash); encoded into every stored hash. */
const PARAMS = Object.freeze({ N: 16384, r: 8, p: 1, keylen: 64 });
const SALT_BYTES = 16;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;
const FORMAT = /^scrypt\$(\d+)\$(\d+)\$(\d+)\$([0-9a-f]+)\$([0-9a-f]+)$/i;

let dummyPromise = null;

/** One precomputed bogus hash, so missing accounts take the same time as real ones. */
function dummyHash() {
  if (!dummyPromise) dummyPromise = hashPassword('dummy-password-for-timing-only');
  return dummyPromise;
}

/**
 * Validate a candidate password. Returns an error message, or null when fine.
 * Spaces are allowed inside a password; only blank / too short / too long are
 * refused (no arbitrary character-class rules).
 */
function validatePassword(password) {
  if (typeof password !== 'string' || !password.length) return 'Enter a password';
  if (password.length < MIN_PASSWORD_LENGTH) return `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
  if (password.length > MAX_PASSWORD_LENGTH) return `Password must be ${MAX_PASSWORD_LENGTH} characters or fewer`;
  return null;
}

/** @returns {Promise<string>} encoded `scrypt$N$r$p$salt$hash` */
async function hashPassword(password) {
  const salt = crypto.randomBytes(SALT_BYTES);
  const derived = await scrypt(password, salt, PARAMS.keylen, PARAMS);
  return `scrypt$${PARAMS.N}$${PARAMS.r}$${PARAMS.p}$${salt.toString('hex')}$${derived.toString('hex')}`;
}

/** Constant-time check against an encoded scrypt hash. */
async function verifyPassword(password, encoded) {
  const target = typeof encoded === 'string' ? encoded.match(FORMAT) : null;
  if (!target) {
    await dummyHash();
    return false;
  }
  const [, n, r, p, saltHex, hashHex] = target;
  const options = { N: Number(n), r: Number(r), p: Number(p), keylen: hashHex.length / 2 };
  const expected = Buffer.from(hashHex, 'hex');
  const powerOfTwo = (value) => Number.isInteger(value) && value > 1 && (value & (value - 1)) === 0;
  if (
    !powerOfTwo(options.N) || options.N < 1024 || options.N > 1_048_576 ||
    !Number.isInteger(options.r) || options.r < 1 || options.r > 32 ||
    !Number.isInteger(options.p) || options.p < 1 || options.p > 16 ||
    expected.length < 16 || saltHex.length % 2 !== 0
  ) {
    await dummyHash();
    return false;
  }
  try {
    const derived = await scrypt(String(password ?? ''), Buffer.from(saltHex, 'hex'), options.keylen, options);
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  } catch {
    return false; // parameters the running Node refuses (e.g. maxmem) are not a match
  }
}

module.exports = { hashPassword, verifyPassword, validatePassword, dummyHash, MIN_PASSWORD_LENGTH, MAX_PASSWORD_LENGTH };

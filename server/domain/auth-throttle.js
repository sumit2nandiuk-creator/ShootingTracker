'use strict';

/**
 * Small in-memory failure counter for password sign-in attempts, keyed per
 * account + client IP. Limits online guessing without locking an account out
 * for everyone because of one attacker.
 */
class AuthThrottle {
  /** @param {{ maxAttempts?: number, windowMs?: number, clock?: () => number }} [options] */
  constructor({ maxAttempts = 10, windowMs = 15 * 60 * 1000, clock = Date.now } = {}) {
    this.maxAttempts = maxAttempts;
    this.windowMs = windowMs;
    this.clock = clock;
    this.attempts = new Map();
  }

  /** @returns {{ allowed: boolean, retryAfterSeconds: number }} */
  check(key) {
    const now = this.clock();
    const entry = this.attempts.get(key);
    if (!entry || now >= entry.until) {
      if (entry) this.attempts.delete(key);
      return { allowed: true, retryAfterSeconds: 0 };
    }
    if (entry.failures < this.maxAttempts) return { allowed: true, retryAfterSeconds: 0 };
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((entry.until - now) / 1000)) };
  }

  recordFailure(key) {
    const now = this.clock();
    const entry = this.attempts.get(key);
    if (!entry || now >= entry.until) {
      this.attempts.set(key, { failures: 1, until: now + this.windowMs });
    } else {
      entry.failures += 1;
    }
    this.#prune(now);
  }

  reset(key) {
    this.attempts.delete(key);
  }

  #prune(now) {
    if (this.attempts.size < 500) return;
    for (const [key, entry] of this.attempts) {
      if (now >= entry.until) this.attempts.delete(key);
    }
  }
}

module.exports = { AuthThrottle };

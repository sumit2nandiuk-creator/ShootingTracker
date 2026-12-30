'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

const { SessionService } = require('../../server/services/session-service');
const { GoogleIdentityVerifier } = require('../../server/services/google-identity-verifier');
const { AuthenticationService } = require('../../server/services/authentication-service');
const { UnauthorizedError, ForbiddenError, ServiceUnavailableError } = require('../../server/core/errors');

/* ---------------- sessions ---------------- */

const sessionService = (overrides = {}) =>
  new SessionService({ secret: 'unit-test-secret', ttlSeconds: 3600, ...overrides });

test('a freshly issued session round-trips', () => {
  const sessions = sessionService();
  const session = sessions.read(sessions.issue({ email: 'a@example.com', name: 'A' }));
  assert.deepEqual(session, { email: 'a@example.com', name: 'A' });
});

test('a tampered payload is rejected', () => {
  const sessions = sessionService();
  const [, signature] = sessions.issue({ email: 'a@example.com', name: 'A' }).split('.');
  const forged = Buffer.from(JSON.stringify({ email: 'evil@example.com', exp: 9e9 })).toString('base64url');
  assert.equal(sessions.read(`${forged}.${signature}`), null);
});

test('a session signed with another secret is rejected', () => {
  const token = sessionService({ secret: 'other-secret' }).issue({ email: 'a@example.com', name: 'A' });
  assert.equal(sessionService().read(token), null);
});

test('an expired session is rejected', () => {
  let now = 1_000_000_000_000;
  const sessions = sessionService({ ttlSeconds: 60, clock: () => now });
  const token = sessions.issue({ email: 'a@example.com', name: 'A' });
  now += 61_000;
  assert.equal(sessions.read(token), null);
});

test('malformed tokens never throw', () => {
  const sessions = sessionService();
  for (const token of ['', 'nonsense', 'a.b.c', '...', null, undefined]) {
    assert.equal(sessions.read(token), null);
  }
});

test('the session cookie is read out of the Cookie header', () => {
  const sessions = sessionService({ cookieName: 'st_session' });
  const token = sessions.issue({ email: 'a@example.com', name: 'A' });
  const req = { headers: { cookie: `other=1; st_session=${token}; another=2` } };
  assert.equal(sessions.fromRequest(req).email, 'a@example.com');
  assert.equal(sessions.fromRequest({ headers: {} }), null);
});

test('cookies are http-only, same-site and secure in production', () => {
  const dev = sessionService().cookieOptions({ secure: false });
  assert.equal(dev.httpOnly, true);
  assert.equal(dev.sameSite, 'lax');
  assert.equal(dev.secure, false);
  assert.equal(sessionService({ isProduction: true }).cookieOptions({ secure: false }).secure, true);
  assert.equal(sessionService().cookieOptions({ secure: true }).secure, true, 'honours a TLS-terminating proxy');
});

/* ---------------- Google ID tokens ---------------- */

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key', alg: 'RS256', use: 'sig' };
const CLIENT_ID = 'client-id.apps.googleusercontent.com';

function signIdToken(claims, { kid = 'test-key', alg = 'RS256' } = {}) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const body = `${encode({ alg, kid })}.${encode(claims)}`;
  const signature = crypto.sign('RSA-SHA256', Buffer.from(body), privateKey).toString('base64url');
  return `${body}.${signature}`;
}

function validClaims(overrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  return {
    iss: 'https://accounts.google.com',
    aud: CLIENT_ID,
    email: 'Person@Example.com',
    email_verified: true,
    name: 'Person',
    iat: now - 10,
    exp: now + 600,
    ...overrides
  };
}

function verifierWithKeys(keys = [jwk]) {
  let fetches = 0;
  const verifier = new GoogleIdentityVerifier({
    clientId: CLIENT_ID,
    fetchImpl: async () => {
      fetches++;
      return {
        ok: true,
        json: async () => ({ keys }),
        headers: { get: () => 'public, max-age=3600' }
      };
    }
  });
  return { verifier, fetchCount: () => fetches };
}

test('a correctly signed token yields a normalized identity', async () => {
  const { verifier, fetchCount } = verifierWithKeys();
  const identity = await verifier.verify(signIdToken(validClaims()));
  assert.deepEqual(identity, { email: 'person@example.com', name: 'Person' });

  await verifier.verify(signIdToken(validClaims()));
  assert.equal(fetchCount(), 1, 'signing keys are cached');
});

test('tokens failing any claim check are rejected', async () => {
  const cases = {
    'wrong audience': { aud: 'someone-else' },
    'wrong issuer': { iss: 'https://evil.example.com' },
    expired: { exp: Math.floor(Date.now() / 1000) - 1 },
    'issued in the future': { iat: Math.floor(Date.now() / 1000) + 600 },
    'unverified email': { email_verified: false }
  };
  for (const [name, overrides] of Object.entries(cases)) {
    const { verifier } = verifierWithKeys();
    await assert.rejects(verifier.verify(signIdToken(validClaims(overrides))), UnauthorizedError, name);
  }
});

test('a token signed by an unknown key is rejected after one key refresh', async () => {
  const { verifier, fetchCount } = verifierWithKeys([{ ...jwk, kid: 'another-key' }]);
  await assert.rejects(verifier.verify(signIdToken(validClaims())), /signing key not found/);
  assert.equal(fetchCount(), 2, 'keys are refetched once in case Google rotated them');
});

test('a tampered signature is rejected', async () => {
  const { verifier } = verifierWithKeys();
  const [header, payload] = signIdToken(validClaims()).split('.');
  const forged = Buffer.from(JSON.stringify(validClaims({ email: 'evil@example.com' }))).toString('base64url');
  await assert.rejects(verifier.verify(`${header}.${forged}.${payload}`), UnauthorizedError);
});

test('non-RS256 tokens are refused outright', async () => {
  const { verifier } = verifierWithKeys();
  await assert.rejects(verifier.verify(signIdToken(validClaims(), { alg: 'none' })), /Unsupported/);
  await assert.rejects(verifier.verify('not.a.jwt'), UnauthorizedError);
  await assert.rejects(verifier.verify(''), UnauthorizedError);
});

/* ---------------- sign-in flow ---------------- */

const knownAccount = { id: 1, email: 'a@example.com', role: 'owner', is_active: true, name: 'A', tour_completed: true };

function authServiceWith({ account = knownAccount, verify = async () => ({ email: 'a@example.com', name: 'A' }) } = {}) {
  const created = [];
  return {
    service: new AuthenticationService({
      identityVerifier: { verify },
      userDirectory: {
        lookup: async (email) => (account && String(account.email).toLowerCase() === String(email).toLowerCase() ? account : null)
      },
      accessService: {
        createNewUser: async (input) => {
          created.push(input);
          return { id: 9, ...input, role: 'member' };
        },
        markTourCompleted: async () => {}
      },
      sessionService: sessionService(),
      googleClientId: CLIENT_ID
    }),
    created
  };
}

test('sign-in issues a session for a known active account', async () => {
  const { service } = authServiceWith();
  const { user, token, needsConsent } = await service.signInWithGoogle('credential');
  assert.equal(user.email, 'a@example.com');
  assert.ok(token.includes('.'));
  assert.equal(needsConsent, undefined);
});

test('a brand-new account is not refused — it is sent to the consent form', async () => {
  const { service, created } = authServiceWith({ account: null });
  const result = await service.signInWithGoogle('credential');
  assert.equal(result.needsConsent, true, 'flagged for the consent step');
  assert.equal(result.token, undefined, 'no session before consent');
  assert.equal(result.user.email, 'a@example.com');
  assert.equal(created.length, 0, 'and no profile was created yet');
});

test('a deactivated account is refused, not sent to consent', async () => {
  const { service } = authServiceWith({ account: { ...knownAccount, is_active: false } });
  await assert.rejects(service.signInWithGoogle('credential'), (error) => {
    assert.ok(error instanceof ForbiddenError);
    assert.match(error.message, /deactivated/);
    return true;
  });
});

test('consent creates the profile as a member and issues a session', async () => {
  const { service, created } = authServiceWith({ account: null });
  const { user, token } = await service.acceptConsent('credential', 'A. Person');
  assert.ok(token.includes('.'));
  assert.equal(user.email, 'a@example.com');
  assert.deepEqual(created, [{ email: 'a@example.com', name: 'A. Person' }], 'exactly one creation, with the form name');
});

test('consent falls back to the Google-provided name', async () => {
  const { service, created } = authServiceWith({ account: null });
  await service.acceptConsent('credential', '  ');
  assert.equal(created[0].name, 'A');
});

test('consent for an existing active account just signs them in', async () => {
  const { service, created } = authServiceWith();
  const { token } = await service.acceptConsent('credential');
  assert.ok(token);
  assert.equal(created.length, 0, 'no second account');
});

test('consent cannot re-activate a deactivated account', async () => {
  const { service } = authServiceWith({ account: { ...knownAccount, is_active: false } });
  await assert.rejects(service.acceptConsent('credential'), ForbiddenError);
});

test('verification details are replaced by a generic message', async () => {
  const { service } = authServiceWith({
    verify: async () => {
      throw new UnauthorizedError('kid 42 not in JWKS cache');
    }
  });
  await assert.rejects(service.signInWithGoogle('credential'), (error) => {
    assert.equal(error.status, 401);
    assert.equal(error.message, 'Google sign-in could not be verified. Please try again.');
    return true;
  });
});

test('a database outage during sign-in is not reported as a bad credential', async () => {
  const { service } = authServiceWith({
    verify: async () => {
      throw new ServiceUnavailableError('allow-list unreachable');
    }
  });
  await assert.rejects(service.signInWithGoogle('credential'), ServiceUnavailableError);
});

test('sign-in is refused when Google is not configured', async () => {
  const service = new AuthenticationService({
    identityVerifier: { verify: async () => ({}) },
    userDirectory: { lookup: async () => null },
    accessService: {},
    sessionService: sessionService(),
    googleClientId: null
  });
  assert.equal(service.isGoogleConfigured, false);
  await assert.rejects(service.signInWithGoogle('x'), /GOOGLE_CLIENT_ID/);
});

test('the current user combines the session with the live account row', async () => {
  const sessions = sessionService();
  const service = new AuthenticationService({
    identityVerifier: { verify: async () => ({}) },
    userDirectory: {
      lookup: async () => ({ id: 7, email: 'a@example.com', name: 'Stored', role: 'owner', is_active: true, tour_completed: true })
    },
    accessService: {},
    sessionService: sessions,
    googleClientId: CLIENT_ID
  });
  const token = sessions.issue({ email: 'a@example.com', name: 'Session Name' });
  const user = await service.resolveCurrentUser({ headers: { cookie: `shootingtracker_session=${token}` } });
  assert.deepEqual(user, {
    id: 7,
    email: 'a@example.com',
    name: 'Session Name',
    role: 'owner',
    tour_completed: true,
    hasPassword: false
  });
});

test('a deactivated account has no current user even with a valid cookie', async () => {
  const sessions = sessionService();
  const service = new AuthenticationService({
    identityVerifier: { verify: async () => ({}) },
    userDirectory: { lookup: async () => ({ email: 'a@example.com', role: 'member', is_active: false }) },
    accessService: {},
    sessionService: sessions,
    googleClientId: CLIENT_ID
  });
  const token = sessions.issue({ email: 'a@example.com', name: 'A' });
  assert.equal(await service.resolveCurrentUser({ headers: { cookie: `shootingtracker_session=${token}` } }), null);
});

test('DEV_SIGN_IN_EMAIL signs in without a cookie but still respects the allow-list', async () => {
  const build = (account) =>
    new AuthenticationService({
      identityVerifier: { verify: async () => ({}) },
      userDirectory: { lookup: async () => account },
      accessService: {},
      sessionService: sessionService(),
      googleClientId: CLIENT_ID,
      devSignInEmail: 'dev@example.com'
    });

  const active = await build({ id: 3, email: 'dev@example.com', name: 'Dev', role: 'owner', is_active: true, tour_completed: true })
    .resolveCurrentUser({ headers: {} });
  assert.deepEqual(active, {
    id: 3,
    email: 'dev@example.com',
    name: 'Dev',
    role: 'owner',
    tour_completed: true,
    hasPassword: false
  });

  assert.equal(await build(null).resolveCurrentUser({ headers: {} }), null, 'unknown accounts are still refused');
  assert.equal(
    await build({ email: 'dev@example.com', role: 'member', is_active: false }).resolveCurrentUser({ headers: {} }),
    null,
    'deactivated accounts are still refused'
  );
});

test('production refuses to start with the development bypass enabled', async () => {
  const { loadConfig } = require('../../server/config');
  const { ConfigurationError } = require('../../server/core/errors');
  assert.throws(
    () => loadConfig({ NODE_ENV: 'production', DEV_SIGN_IN_EMAIL: 'dev@example.com' }),
    ConfigurationError
  );
  assert.doesNotThrow(() => loadConfig({ DEV_SIGN_IN_EMAIL: 'dev@example.com' }));
});

/* ---------------- password hashing ---------------- */

const { hashPassword, verifyPassword, validatePassword } = require('../../server/domain/password-hash');
const { AuthThrottle } = require('../../server/domain/auth-throttle');

test('passwords are stored as salted scrypt hashes and verify back', async () => {
  const hash = await hashPassword('correct horse battery');
  assert.match(hash, /^scrypt\$16384\$8\$1\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
  assert.equal(await verifyPassword('correct horse battery', hash), true);
  assert.equal(await verifyPassword('wrong password', hash), false);

  const second = await hashPassword('correct horse battery');
  assert.notEqual(second, hash, 'each hash uses a fresh salt, so equal passwords differ on disk');
  assert.equal(await verifyPassword('correct horse battery', second), true);
});

test('malformed or tampered hashes never verify and never throw', async () => {
  for (const stored of ['', null, 'plaintext', 'scrypt$1$x$y$zz$zz', 'scrypt$16384$8$1$abcd$12']) {
    assert.equal(await verifyPassword('anything', stored), false, String(stored));
  }
  const hash = await hashPassword('a-real-password');
  const [scheme, n, r, p, salt, digest] = hash.split('$');
  const flipped = `${scheme}$${n}$${r}$${p}$${salt}$${digest.replace(/^./, (c) => (c === 'a' ? 'b' : 'a'))}`;
  assert.equal(await verifyPassword('a-real-password', flipped), false);
});

test('password rules: at least 8 characters, at most 128, never blank', () => {
  assert.equal(validatePassword('1234567'), 'Password must be at least 8 characters');
  assert.equal(validatePassword('12345678'), null);
  assert.equal(validatePassword('a'.repeat(129)), 'Password must be 128 characters or fewer');
  assert.equal(validatePassword(''), 'Enter a password');
  assert.equal(validatePassword(undefined), 'Enter a password');
  assert.equal(validatePassword('spaces are fine'), null);
});

test('the failure throttle blocks after the limit and forgets after the window', () => {
  let now = 1_000_000;
  const throttle = new AuthThrottle({ maxAttempts: 3, windowMs: 60_000, clock: () => now });
  for (let i = 0; i < 3; i++) {
    assert.equal(throttle.check('ip|a@example.com').allowed, true);
    throttle.recordFailure('ip|a@example.com');
  }
  const blocked = throttle.check('ip|a@example.com');
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds > 0);
  assert.equal(throttle.check('other-ip|a@example.com').allowed, true, 'other clients are unaffected');

  now += 60_001;
  assert.equal(throttle.check('ip|a@example.com').allowed, true, 'the window expires');

  throttle.recordFailure('ip|a@example.com');
  throttle.reset('ip|a@example.com');
  assert.equal(throttle.check('ip|a@example.com').allowed, true);
});

/* ---------------- password sign-in ---------------- */

const { BAD_PASSWORD } = require('../../server/services/authentication-service');

async function passwordService({ account, throttle, clock } = {}) {
  const updates = [];
  const known =
    account === undefined
      ? {
          id: 5,
          email: 'p@example.com',
          name: 'P',
          role: 'member',
          is_active: true,
          tour_completed: true,
          password_hash: await hashPassword('secret-password')
        }
      : account;
  const service = new AuthenticationService({
    identityVerifier: { verify: async () => ({}) },
    userDirectory: { lookup: async () => known, invalidate: () => invalidated++ },
    accessService: {},
    sessionService: sessionService(),
    userRepository: {
      findCredentialsByEmail: async (email) =>
        known && String(known.email).toLowerCase() === String(email).toLowerCase() ? known : null,
      setPasswordHash: async (email, hash) => {
        updates.push({ email, hash });
        if (known) known.password_hash = hash;
        return true;
      }
    },
    authThrottle: throttle,
    googleClientId: CLIENT_ID
  });
  let invalidated = 0;
  return { service, updates, invalidations: () => invalidated, account: known };
}

test('a correct password issues a session for an active account', async () => {
  const { service } = await passwordService();
  const { user, token } = await service.signInWithPassword('P@Example.com ', 'secret-password', { ip: '1.2.3.4' });
  assert.equal(user.email, 'p@example.com');
  assert.equal(user.hasPassword, true);
  assert.deepEqual(service.sessionService.read(token), { email: 'p@example.com', name: 'P' });
});

test('a wrong password, an unknown email and a Google-only account all answer the same generic error', async () => {
  const { service } = await passwordService();
  const wrong = await service.signInWithPassword('p@example.com', 'nope-nope', { ip: 'ip-1' }).catch((e) => e);
  assert.equal(wrong.status, 401);
  assert.equal(wrong.message, BAD_PASSWORD);

  const unknown = await service.signInWithPassword('nobody@example.com', 'secret-password', { ip: 'ip-2' }).catch((e) => e);
  assert.equal(unknown.status, 401);
  assert.equal(unknown.message, BAD_PASSWORD);

  const googleOnly = await passwordService({ account: { ...(await passwordService()).account, password_hash: null } });
  const error = await googleOnly.service
    .signInWithPassword('p@example.com', 'secret-password', { ip: 'ip-3' })
    .catch((e) => e);
  assert.equal(error.status, 401);
  assert.equal(error.message, BAD_PASSWORD, 'a Google-only account cannot be entered by password');
});

test('a deactivated account is refused by password sign-in too', async () => {
  const { service, account } = await passwordService();
  account.is_active = false;
  await assert.rejects(service.signInWithPassword('p@example.com', 'secret-password'), (error) => {
    assert.ok(error instanceof ForbiddenError);
    assert.match(error.message, /deactivated/);
    return true;
  });
});

test('repeated failures are throttled per client, and a success clears the count', async () => {
  let now = 0;
  const throttle = new AuthThrottle({ maxAttempts: 2, windowMs: 60_000, clock: () => now });
  const { service } = await passwordService({ throttle });
  for (let i = 0; i < 2; i++) {
    await assert.rejects(service.signInWithPassword('p@example.com', 'bad-password', { ip: '1.1.1.1' }), UnauthorizedError);
  }
  await assert.rejects(service.signInWithPassword('p@example.com', 'secret-password', { ip: '1.1.1.1' }), (error) => {
    assert.equal(error.status, 429);
    return true;
  });
  assert.equal(
    await service.signInWithPassword('p@example.com', 'secret-password', { ip: '2.2.2.2' }).then(() => 'ok'),
    'ok',
    'another client is not blocked by this one'
  );
});

test('setting a first password needs no current one; changing one does', async () => {
  const { service, updates, invalidations, account } = await passwordService();
  account.password_hash = null;

  await assert.rejects(service.setPassword({ email: 'p@example.com' }, { newPassword: 'short' }), (error) => {
    assert.equal(error.status, 400);
    assert.match(error.message, /at least 8 characters/);
    return true;
  });

  const first = await service.setPassword({ email: 'p@example.com' }, { newPassword: 'brand-new-pass' });
  assert.deepEqual(first, { ok: true, hasPassword: true });
  assert.equal(updates.length, 1);
  assert.equal(invalidations(), 1, 'the cached allow-list row is refreshed');
  assert.equal(await verifyPassword('brand-new-pass', updates[0].hash), true);

  await assert.rejects(
    service.setPassword({ email: 'p@example.com' }, { currentPassword: 'wrong', newPassword: 'another-pass' }),
    (error) => {
      assert.equal(error.status, 401);
      assert.match(error.message, /Current password/);
      return true;
    }
  );
  await assert.rejects(service.setPassword({ email: 'p@example.com' }, { newPassword: 'another-pass' }), UnauthorizedError);

  await service.setPassword({ email: 'p@example.com' }, { currentPassword: 'brand-new-pass', newPassword: 'another-pass' });
  assert.equal(await verifyPassword('another-pass', updates[1].hash), true);
});

test('a password can only be set for an active account that owns the session', async () => {
  const { service, account } = await passwordService();
  account.is_active = false;
  await assert.rejects(service.setPassword({ email: 'p@example.com' }, { newPassword: 'brand-new-pass' }), ForbiddenError);
  account.is_active = true;
  await assert.rejects(service.setPassword({ email: 'someone-else@example.com' }, { newPassword: 'brand-new-pass' }), ForbiddenError);
});

test('the current user reports whether a password is set', async () => {
  const { service, account } = await passwordService();
  account.has_password = true;
  const sessions = service.sessionService;
  const user = await service.resolveCurrentUser({
    headers: { cookie: `shootingtracker_session=${sessions.issue({ email: 'p@example.com', name: 'P' })}` }
  });
  assert.equal(user.hasPassword, true);
  account.has_password = false;
  const again = await service.resolveCurrentUser({
    headers: { cookie: `shootingtracker_session=${sessions.issue({ email: 'p@example.com', name: 'P' })}` }
  });
  assert.equal(again.hasPassword, false);
});

test('the sign-in page is told password sign-in is available', () => {
  const { service } = { service: new AuthenticationService({ identityVerifier: {}, userDirectory: {}, accessService: {}, sessionService: sessionService() }) };
  assert.deepEqual(service.describeClientConfig(), { clientId: null, passwordEnabled: true });
});

test('one account can sign in with Google and, later, with a password', async () => {
  const account = {
    id: 5,
    email: 'both@example.com',
    name: 'Both',
    role: 'member',
    is_active: true,
    tour_completed: true,
    password_hash: await hashPassword('secret-password')
  };
  const service = new AuthenticationService({
    identityVerifier: { verify: async () => ({ email: 'both@example.com', name: 'Both' }) },
    userDirectory: { lookup: async () => account, invalidate() {} },
    accessService: {},
    sessionService: sessionService(),
    userRepository: { findCredentialsByEmail: async () => account, setPasswordHash: async () => true },
    googleClientId: CLIENT_ID
  });

  const withGoogle = await service.signInWithGoogle('google-credential');
  const withPassword = await service.signInWithPassword('both@example.com', 'secret-password');

  assert.ok(withGoogle.token, 'Google still works after a password is set');
  assert.ok(withPassword.token, 'the password works on the same account');
  assert.equal(withGoogle.user.email, withPassword.user.email);
  assert.deepEqual(service.sessionService.read(withGoogle.token), service.sessionService.read(withPassword.token));
});

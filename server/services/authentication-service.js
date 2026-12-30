'use strict';

const { AppError, ForbiddenError, RateLimitError, ServiceUnavailableError, UnauthorizedError, ValidationError } = require('../core/errors');
const { silentLogger } = require('../core/logger');
const { AuthThrottle } = require('../domain/auth-throttle');
const { hashPassword, verifyPassword, validatePassword, dummyHash } = require('../domain/password-hash');
const { AccessPolicy } = require('../domain/access-policy');

const NOT_VERIFIED = 'Google sign-in could not be verified. Please try again.';
const NOT_CONFIGURED = 'Google sign-in is not configured. Set GOOGLE_CLIENT_ID on the server.';
const DEACTIVATED = 'This account has been deactivated. Ask an owner to re-enable it in People with Access.';
const BAD_PASSWORD = 'Incorrect email or password.';

/**
 * Sign-in and "who is calling?" in one place.
 *
 * Two sign-in methods share one session cookie and one allow-list:
 *  - Google verifies the visitor's identity with a signed ID token;
 *  - email + password checks a scrypt hash stored on the account, which users
 *    can set from their Profile page (required for password sign-in).
 *
 * The identity provider proves *who* the visitor is; what happens next depends
 * on the allow-list:
 *  - an active account signs straight in;
 *  - a deactivated account is refused (the owner must re-enable it);
 *  - an account the app has never seen is *not* refused — it is sent back to
 *    the client flagged `needsConsent`, and its profile is created only once
 *    the visitor accepts, via {@link acceptConsent}.
 *
 * Every request afterwards re-checks the allow-list through the user directory,
 * so revoking access takes effect without invalidating cookies.
 */
class AuthenticationService {
  /**
   * @param {{ identityVerifier: object, userDirectory: object, accessService: object,
   *           sessionService: object, userRepository?: object,
   *           passwordHasher?: object, authThrottle?: object,
   *           googleClientId?: string|null, devSignInEmail?: string|null, logger?: object }} deps
   */
  constructor({
    identityVerifier, userDirectory, accessService, sessionService,
    userRepository = null, passwordHasher = null, authThrottle = null,
    googleClientId, devSignInEmail, logger = silentLogger
  }) {
    this.identityVerifier = identityVerifier;
    this.userDirectory = userDirectory;
    this.accessService = accessService;
    this.sessionService = sessionService;
    this.userRepository = userRepository;
    this.passwordHasher = passwordHasher || { hashPassword, verifyPassword, validatePassword, dummyHash };
    this.authThrottle = authThrottle || new AuthThrottle();
    this.googleClientId = googleClientId || null;
    this.devSignInEmail = devSignInEmail || null;
    this.logger = logger;
  }

  get isGoogleConfigured() {
    return Boolean(this.googleClientId);
  }

  /** Public configuration for the sign-in page (the client id is public by design). */
  describeClientConfig() {
    return { clientId: this.googleClientId, passwordEnabled: true };
  }

  /**
   * Exchange a Google credential for an app session.
   *
   * @param {string} credential
   * @returns {Promise<{ user: object, token?: string, needsConsent?: boolean }>}
   */
  async signInWithGoogle(credential) {
    if (!this.isGoogleConfigured) throw new ServiceUnavailableError(NOT_CONFIGURED);

    const identity = await this.#verifyIdentity(credential);
    const account = await this.userDirectory.lookup(identity.email);
    if (!account) return { user: identity, needsConsent: true };
    if (!account.is_active) throw new ForbiddenError(DEACTIVATED);

    return { user: identity, token: this.sessionService.issue(identity) };
  }

  /**
   * Sign in with the account's email and password.
   *
   * Unknown emails, wrong passwords and Google-only accounts all answer the
   * same generic error; a missing account still runs a dummy scrypt check so
   * the response time does not reveal whether the email exists.
   *
   * @param {string} email
   * @param {string} password
   * @param {{ ip?: string }} [context]
   * @returns {Promise<{ user: object, token: string }>}
   */
  async signInWithPassword(email, password, context = {}) {
    if (!this.userRepository) throw new ServiceUnavailableError('Password sign-in is not available');

    const normalized = AccessPolicy.normalizeEmail(email);
    const throttleKey = `${context.ip || 'local'}|${normalized || 'blank'}`;
    const limit = this.authThrottle.check(throttleKey);
    if (!limit.allowed) {
      throw new RateLimitError('Too many sign-in attempts. Please wait a few minutes and try again.', {
        retryAfterSeconds: limit.retryAfterSeconds
      });
    }

    if (!normalized || typeof password !== 'string' || !password) {
      this.authThrottle.recordFailure(throttleKey);
      throw new UnauthorizedError(BAD_PASSWORD);
    }

    // The directory read also applies a pending migration and turns a missing
    // table into the actionable 503 hint; the credential row itself is then
    // read straight from the database, uncached.
    await this.userDirectory.lookup(normalized);
    const account = await this.userRepository.findCredentialsByEmail(normalized);
    if (!account || !account.password_hash) {
      await this.passwordHasher.verifyPassword(password, await this.passwordHasher.dummyHash());
      this.authThrottle.recordFailure(throttleKey);
      throw new UnauthorizedError(BAD_PASSWORD);
    }
    if (!account.is_active) throw new ForbiddenError(DEACTIVATED);

    const valid = await this.passwordHasher.verifyPassword(password, account.password_hash);
    if (!valid) {
      this.authThrottle.recordFailure(throttleKey);
      throw new UnauthorizedError(BAD_PASSWORD);
    }

    this.authThrottle.reset(throttleKey);
    const user = {
      id: account.id,
      email: account.email,
      name: account.name,
      role: account.role,
      tour_completed: account.tour_completed !== false,
      hasPassword: true
    };
    return { user, token: this.sessionService.issue(user) };
  }

  /**
   * Set a password on the signed-in account, or change an existing one.
   *
   * First-time setup (Google-only account) needs no current password; changing
   * an existing password requires verifying the current one.
   *
   * @param {{ email: string }} user signed-in caller
   * @param {{ currentPassword?: string, newPassword?: string }} body
   * @returns {Promise<{ ok: true, hasPassword: true }>}
   */
  async setPassword(user, body = {}) {
    if (!this.userRepository) throw new ServiceUnavailableError('Password setup is not available');
    const error = this.passwordHasher.validatePassword(body.newPassword);
    if (error) throw new ValidationError(error);

    await this.userDirectory.lookup(user.email);
    const account = await this.userRepository.findCredentialsByEmail(user.email);
    if (!account || !account.is_active || account.email.toLowerCase() !== String(user.email).toLowerCase()) {
      throw new ForbiddenError(DEACTIVATED);
    }
    if (account.password_hash) {
      const currentOk = await this.passwordHasher.verifyPassword(body.currentPassword, account.password_hash);
      if (!currentOk) throw new UnauthorizedError('Current password is incorrect');
    }

    const hash = await this.passwordHasher.hashPassword(body.newPassword);
    await this.userRepository.setPasswordHash(user.email, hash);
    this.userDirectory.invalidate();
    return { ok: true, hasPassword: true };
  }

  /**
   * Complete a first sign-in: the visitor accepted the consent form, so their
   * profile may now exist.
   */
  async acceptConsent(credential, name) {
    if (!this.isGoogleConfigured) throw new ServiceUnavailableError(NOT_CONFIGURED);

    const identity = await this.#verifyIdentity(credential);
    const displayName = (name && String(name).trim()) || identity.name;

    const account = await this.userDirectory.lookup(identity.email);
    if (account) {
      if (!account.is_active) throw new ForbiddenError(DEACTIVATED);
      return { user: identity, token: this.sessionService.issue(identity) };
    }

    const created = await this.accessService.createNewUser({ email: identity.email, name: displayName });
    this.logger.info(`new account created via consent: ${created.email}`);
    return { user: { ...identity, name: created.name || identity.name }, token: this.sessionService.issue(identity) };
  }

  /**
   * Resolve the caller of a request.
   *
   * @returns {Promise<{ id: number, email: string, name: string, role: string, tour_completed: boolean, hasPassword: boolean }|null>}
   *          null when there is no valid session or the account is not active
   */
  async resolveCurrentUser(req) {
    const session = this.sessionService.fromRequest(req) || this.#developmentSession();
    if (!session) return null;
    const account = await this.userDirectory.lookup(session.email);
    if (!account || !account.is_active) return null;
    return {
      id: account.id,
      email: session.email,
      name: session.name || account.name,
      role: account.role,
      tour_completed: account.tour_completed !== false,
      hasPassword: Boolean(account.has_password)
    };
  }

  /** Stand-in session for local development (`DEV_SIGN_IN_EMAIL`). */
  #developmentSession() {
    return this.devSignInEmail ? { email: this.devSignInEmail, name: null } : null;
  }

  /** Verification details are logged, never returned: they only help an attacker. */
  async #verifyIdentity(credential) {
    try {
      return await this.identityVerifier.verify(credential);
    } catch (error) {
      if (error instanceof AppError && error.status >= 500) throw error;
      this.logger.warn('google credential rejected:', error.message);
      throw new UnauthorizedError(NOT_VERIFIED);
    }
  }
}

module.exports = { AuthenticationService, NOT_VERIFIED, NOT_CONFIGURED, DEACTIVATED, BAD_PASSWORD };

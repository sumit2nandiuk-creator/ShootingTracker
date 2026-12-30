'use strict';

const { NotFoundError, ValidationError } = require('../core/errors');
const {
  buildCalendarFeedIcs,
  classifyCalendarClient,
  computeFeedEtag,
  generateFeedToken,
  isValidFeedToken
} = require('../domain/ics-feed');

const FEED_PATH_PREFIX = '/api/calendar/';

/**
 * Manages private tokenized `.ics` / `webcal://` calendar subscription feeds.
 *
 * Each account gets at most one active opaque token stored in `calendar_feeds`.
 * Resetting rotates the token immediately (old URLs return 404); disabling
 * deletes the row. Toggling `includePrivate` keeps the existing token intact so
 * mobile calendar subscriptions continue polling without re-subscribing.
 */
class CalendarFeedService {
  /**
   * @param {{ calendarFeedRepository: import('../repositories/calendar-feed-repository').CalendarFeedRepository,
   *           shootRepository: import('../repositories/shoot-repository').ShootRepository,
   *           schemaInitializer: import('../persistence/schema-initializer').SchemaInitializer }} deps
   */
  constructor({ calendarFeedRepository, shootRepository, schemaInitializer }) {
    this.calendarFeedRepository = calendarFeedRepository;
    this.shootRepository = shootRepository;
    this.schemaInitializer = schemaInitializer;
  }

  /** @param {import('../domain/data-scope').DataScope} scope */
  async getStatus(scope) {
    await this.schemaInitializer.ensureApplied();
    const row = await this.calendarFeedRepository.findByOwnerId(scope.targetId);
    return presentStatus(row);
  }

  /**
   * Enable a feed for the first time, or rotate an existing token to revoke
   * any previously shared link immediately.
   *
   * @param {import('../domain/data-scope').DataScope} scope
   * @param {{ includePrivate?: boolean, excludeImported?: boolean }} [options]
   */
  async enableOrReset(scope, { includePrivate, excludeImported } = {}) {
    await this.schemaInitializer.ensureApplied();
    const existing = await this.calendarFeedRepository.findByOwnerId(scope.targetId);
    const keepPrivate =
      typeof includePrivate === 'boolean'
        ? includePrivate
        : existing
          ? Boolean(existing.include_private)
          : false;
    const hideImported =
      typeof excludeImported === 'boolean'
        ? excludeImported
        : existing
          ? Boolean(existing.exclude_imported)
          : true;
    const token = generateFeedToken();
    const saved = await this.calendarFeedRepository.upsertForOwner(scope.targetId, {
      token,
      includePrivate: keepPrivate,
      excludeImported: hideImported
    });
    return presentStatus(saved);
  }

  /**
   * Update privacy/filtering preferences without rotating the subscribed link.
   *
   * @param {import('../domain/data-scope').DataScope} scope
   * @param {{ includePrivate?: unknown, excludeImported?: unknown }} input
   */
  async updateSettings(scope, input = {}) {
    const patch = {};
    if (input.includePrivate !== undefined) {
      if (typeof input.includePrivate !== 'boolean') {
        throw new ValidationError('includePrivate must be a boolean');
      }
      patch.includePrivate = input.includePrivate;
    }
    if (input.excludeImported !== undefined) {
      if (typeof input.excludeImported !== 'boolean') {
        throw new ValidationError('excludeImported must be a boolean');
      }
      patch.excludeImported = input.excludeImported;
    }
    if (!Object.keys(patch).length) {
      throw new ValidationError('Provide includePrivate or excludeImported');
    }
    await this.schemaInitializer.ensureApplied();
    const updated = await this.calendarFeedRepository.updatePreferences(scope.targetId, patch);
    if (!updated) throw new NotFoundError('Calendar sync link is not enabled yet');
    return presentStatus(updated);
  }

  /** @param {import('../domain/data-scope').DataScope} scope */
  async revoke(scope) {
    await this.schemaInitializer.ensureApplied();
    await this.calendarFeedRepository.deleteByOwnerId(scope.targetId);
    return presentStatus(null);
  }

  /**
   * Render the live ICS feed for a public token. Returns `null` for malformed,
   * unknown, revoked, or deactivated-user tokens so callers always answer 404.
   *
   * @param {string} token
   * @param {{ now?: Date, userAgent?: string }} [options]
   * @returns {Promise<{ filename: string, ics: string, etag: string }|null>}
   */
  async renderFeedByToken(token, { now, userAgent } = {}) {
    if (!isValidFeedToken(token)) return null;
    await this.schemaInitializer.ensureApplied();
    const feed = await this.calendarFeedRepository.findByToken(token);
    if (!feed) return null;

    const shoots = await this.shootRepository.findAllByOwner(feed.owner_id);
    const holder = String(feed.owner_name || feed.owner_email || '').trim();
    const calName = holder ? `${holder} Schedule` : 'Financial Tracker Schedule';
    const ics = buildCalendarFeedIcs(shoots, {
      calName,
      includePrivate: Boolean(feed.include_private),
      excludeImported: Boolean(feed.exclude_imported),
      now
    });

    if (typeof this.calendarFeedRepository.recordPoll === 'function') {
      try {
        await this.calendarFeedRepository.recordPoll(feed.owner_id, {
          clientLabel: classifyCalendarClient(userAgent)
        });
      } catch {
        /* sync telemetry must never prevent delivering the calendar feed */
      }
    }

    return {
      filename: 'income-tracker-schedule.ics',
      ics,
      etag: computeFeedEtag(ics)
    };
  }
}

function presentStatus(row) {
  if (!row) {
    return {
      enabled: false,
      token: null,
      feedPath: null,
      includePrivate: false,
      excludeImported: true,
      lastPolledAt: null,
      lastPolledAgent: null,
      pollCount: 0,
      updatedAt: null
    };
  }
  return {
    enabled: true,
    token: row.token,
    feedPath: `${FEED_PATH_PREFIX}${row.token}.ics`,
    includePrivate: Boolean(row.include_private),
    excludeImported: row.exclude_imported !== undefined ? Boolean(row.exclude_imported) : true,
    lastPolledAt: row.last_polled_at || null,
    lastPolledAgent: row.last_polled_agent || null,
    pollCount: Number(row.poll_count) || 0,
    updatedAt: row.updated_at || null
  };
}

module.exports = { CalendarFeedService, FEED_PATH_PREFIX };

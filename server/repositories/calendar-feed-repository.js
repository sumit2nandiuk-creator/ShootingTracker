'use strict';

const FEED_COLUMNS =
  'owner_id, token, include_private, exclude_imported, last_polled_at, last_polled_agent, poll_count, created_at, updated_at';

/** SQL for `calendar_feeds` — private tokenized .ics subscription links. */
class CalendarFeedRepository {
  /** @param {{ database: import('../persistence/postgres-database').Database }} deps */
  constructor({ database }) {
    this.database = database;
  }

  /** @returns {Promise<object|null>} */
  async findByOwnerId(ownerId) {
    const result = await this.database.query(
      `SELECT ${FEED_COLUMNS}
       FROM calendar_feeds
       WHERE owner_id = $1`,
      [Number(ownerId)]
    );
    return result.rows[0] || null;
  }

  /**
   * Look up a feed by its opaque token, returning null when the owner account
   * has been deactivated.
   *
   * @returns {Promise<object|null>}
   */
  async findByToken(token) {
    const result = await this.database.query(
      `SELECT cf.owner_id, cf.token, cf.include_private, cf.exclude_imported, cf.last_polled_at,
              cf.last_polled_agent, cf.poll_count, cf.created_at, cf.updated_at,
              u.name AS owner_name, u.email AS owner_email
       FROM calendar_feeds cf
       INNER JOIN app_users u ON u.id = cf.owner_id
       WHERE cf.token = $1 AND u.is_active = TRUE`,
      [String(token)]
    );
    return result.rows[0] || null;
  }

  /** Create or rotate an owner's feed token atomically (resets poll telemetry). */
  async upsertForOwner(ownerId, { token, includePrivate = false, excludeImported = true }) {
    const result = await this.database.query(
      `INSERT INTO calendar_feeds (owner_id, token, include_private, exclude_imported, last_polled_at, last_polled_agent, poll_count, updated_at)
       VALUES ($1, $2, $3, $4, NULL, NULL, 0, now())
       ON CONFLICT (owner_id) DO UPDATE
         SET token = EXCLUDED.token,
             include_private = EXCLUDED.include_private,
             exclude_imported = EXCLUDED.exclude_imported,
             last_polled_at = NULL,
             last_polled_agent = NULL,
             poll_count = 0,
             updated_at = now()
       RETURNING ${FEED_COLUMNS}`,
      [Number(ownerId), String(token), Boolean(includePrivate), Boolean(excludeImported)]
    );
    return result.rows[0];
  }

  /** Update feed preferences without rotating the subscribed URL. */
  async updatePreferences(ownerId, patch = {}) {
    const assignments = [];
    const params = [Number(ownerId)];
    if (typeof patch.includePrivate === 'boolean') {
      params.push(patch.includePrivate);
      assignments.push(`include_private = $${params.length}`);
    }
    if (typeof patch.excludeImported === 'boolean') {
      params.push(patch.excludeImported);
      assignments.push(`exclude_imported = $${params.length}`);
    }
    if (!assignments.length) return this.findByOwnerId(ownerId);
    assignments.push('updated_at = now()');
    const result = await this.database.query(
      `UPDATE calendar_feeds
       SET ${assignments.join(', ')}
       WHERE owner_id = $1
       RETURNING ${FEED_COLUMNS}`,
      params
    );
    return result.rows[0] || null;
  }

  /** Record that a calendar client fetched (or revalidated via ETag) this feed. */
  async recordPoll(ownerId, { clientLabel = null } = {}) {
    await this.database.query(
      `UPDATE calendar_feeds
       SET last_polled_at = now(),
           last_polled_agent = $2,
           poll_count = COALESCE(poll_count, 0) + 1
       WHERE owner_id = $1`,
      [Number(ownerId), clientLabel ? String(clientLabel).slice(0, 64) : null]
    );
  }

  /** Delete an owner's feed link, immediately revoking access. */
  async deleteByOwnerId(ownerId) {
    const result = await this.database.query(
      'DELETE FROM calendar_feeds WHERE owner_id = $1',
      [Number(ownerId)]
    );
    return result.rowCount > 0;
  }
}

module.exports = { CalendarFeedRepository };

'use strict';

/** SQL for `calendar_feeds` — private tokenized .ics subscription links. */
class CalendarFeedRepository {
  /** @param {{ database: import('../persistence/postgres-database').Database }} deps */
  constructor({ database }) {
    this.database = database;
  }

  /** @returns {Promise<object|null>} */
  async findByOwnerId(ownerId) {
    const result = await this.database.query(
      `SELECT owner_id, token, include_private, created_at, updated_at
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
      `SELECT cf.owner_id, cf.token, cf.include_private, cf.created_at, cf.updated_at,
              u.name AS owner_name, u.email AS owner_email
       FROM calendar_feeds cf
       INNER JOIN app_users u ON u.id = cf.owner_id
       WHERE cf.token = $1 AND u.is_active = TRUE`,
      [String(token)]
    );
    return result.rows[0] || null;
  }

  /** Create or rotate an owner's feed token atomically. */
  async upsertForOwner(ownerId, { token, includePrivate = false }) {
    const result = await this.database.query(
      `INSERT INTO calendar_feeds (owner_id, token, include_private, updated_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (owner_id) DO UPDATE
         SET token = EXCLUDED.token,
             include_private = EXCLUDED.include_private,
             updated_at = now()
       RETURNING owner_id, token, include_private, created_at, updated_at`,
      [Number(ownerId), String(token), Boolean(includePrivate)]
    );
    return result.rows[0];
  }

  /** Update feed preferences without rotating the subscribed URL. */
  async updatePreferences(ownerId, { includePrivate }) {
    const result = await this.database.query(
      `UPDATE calendar_feeds
       SET include_private = $2, updated_at = now()
       WHERE owner_id = $1
       RETURNING owner_id, token, include_private, created_at, updated_at`,
      [Number(ownerId), Boolean(includePrivate)]
    );
    return result.rows[0] || null;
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

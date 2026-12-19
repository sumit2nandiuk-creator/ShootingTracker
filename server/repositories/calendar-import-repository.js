'use strict';

const IMPORT_COLUMNS = 'owner_id, source_url, last_synced_at, last_summary, created_at, updated_at';

/** SQL for `calendar_imports` — one saved iCloud/Google `.ics` source URL per account. */
class CalendarImportRepository {
  /** @param {{ database: import('../persistence/postgres-database').Database }} deps */
  constructor({ database }) {
    this.database = database;
  }

  /** @returns {Promise<object|null>} */
  async findByOwnerId(ownerId) {
    const result = await this.database.query(
      `SELECT ${IMPORT_COLUMNS}
       FROM calendar_imports
       WHERE owner_id = $1`,
      [Number(ownerId)]
    );
    return result.rows[0] || null;
  }

  /** Save or replace the owner's inbound calendar URL. */
  async upsertSource(ownerId, { sourceUrl }) {
    const result = await this.database.query(
      `INSERT INTO calendar_imports (owner_id, source_url, updated_at)
       VALUES ($1, $2, now())
       ON CONFLICT (owner_id) DO UPDATE
         SET source_url = EXCLUDED.source_url,
             last_synced_at = CASE WHEN calendar_imports.source_url = EXCLUDED.source_url THEN calendar_imports.last_synced_at ELSE NULL END,
             last_summary = CASE WHEN calendar_imports.source_url = EXCLUDED.source_url THEN calendar_imports.last_summary ELSE NULL END,
             updated_at = now()
       RETURNING ${IMPORT_COLUMNS}`,
      [Number(ownerId), String(sourceUrl)]
    );
    return result.rows[0];
  }

  /** Record the timestamp and counts from a completed pull/apply. */
  async recordSync(ownerId, { summary }) {
    const result = await this.database.query(
      `UPDATE calendar_imports
       SET last_synced_at = now(),
           last_summary = $2::jsonb,
           updated_at = now()
       WHERE owner_id = $1
       RETURNING ${IMPORT_COLUMNS}`,
      [Number(ownerId), JSON.stringify(summary || {})]
    );
    return result.rows[0] || null;
  }

  /** Disconnect the saved URL (existing imported shoots remain untouched). */
  async deleteByOwnerId(ownerId) {
    const result = await this.database.query(
      'DELETE FROM calendar_imports WHERE owner_id = $1',
      [Number(ownerId)]
    );
    return result.rowCount > 0;
  }
}

module.exports = { CalendarImportRepository };

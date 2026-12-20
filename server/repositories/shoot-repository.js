'use strict';

const { BASE_CTE, SHOOT_COLUMNS } = require('./shoot-queries');
const { ConflictError } = require('../core/errors');
const { withTranslatedErrors } = require('../persistence/pg-error-translator');

/**
 * All SQL for the `shoots` table, and nothing else.
 *
 * Services talk to this narrow interface, so business rules can be tested with
 * an in-memory double and the storage engine can change without touching them.
 */
class ShootRepository {
  /**
   * @param {{ database: import('../persistence/postgres-database').Database, maxRows?: number }} deps
   */
  constructor({ database, maxRows = 2000 }) {
    this.database = database;
    this.maxRows = maxRows;
  }

  /**
   * @param {import('../domain/shoot-filter').ShootFilter} filter
   * @returns {Promise<object[]>}
   */
  async findMany(filter) {
    const { where, params } = filter.toSql({ alias: 'b' });
    const result = await this.database.query(
      `${BASE_CTE}
      SELECT ${SHOOT_COLUMNS}
      FROM base b ${where}
      ORDER BY b.shoot_date DESC, b.id DESC
      LIMIT ${this.maxRows}`,
      params
    );
    return result.rows;
  }

  /** @returns {Promise<object|null>} */
  async findById(id) {
    const result = await this.database.query(
      `${BASE_CTE}
      SELECT ${SHOOT_COLUMNS}
      FROM base b WHERE b.id = $1`,
      [id]
    );
    return result.rows[0] || null;
  }

  async existsById(id, executor = this.database) {
    const result = await executor.query('SELECT 1 FROM shoots WHERE id = $1', [id]);
    return result.rows.length > 0;
  }

  /**
   * @param {Record<string, unknown>} values column → value (whitelisted upstream by ShootInput)
   * @param {{ query: Function }} [executor] a transaction client, when part of one
   * @returns {Promise<number>} the new id
   */
  async insert(values, executor = this.database) {
    const columns = Object.keys(values);
    const placeholders = columns.map((_column, index) => `$${index + 1}`);
    const result = await withTranslatedErrors(() =>
      executor.query(
        `INSERT INTO shoots (${columns.join(',')}) VALUES (${placeholders.join(',')}) RETURNING id`,
        Object.values(values).map(normalizeJson)
      )
    );
    return result.rows[0].id;
  }

  /**
   * Insert a shoot carrying a `dedupe_hash`, or return the existing row's id
   * when a retry sends the same owner-scoped request key.
   *
   * @param {Record<string, unknown>} values column → value (must include `dedupe_hash` and `owner_id`)
   * @param {{ query: Function }} [executor] a transaction client, when part of one
   * @returns {Promise<{ id: number, duplicate: boolean }>}
   */
  async insertIdempotent(values, executor = this.database) {
    const columns = Object.keys(values);
    const placeholders = columns.map((_column, index) => `$${index + 1}`);
    const result = await withTranslatedErrors(() =>
      executor.query(
        `INSERT INTO shoots (${columns.join(',')}) VALUES (${placeholders.join(',')})
         ON CONFLICT (dedupe_hash) DO NOTHING
         RETURNING id`,
        Object.values(values).map(normalizeJson)
      )
    );
    if (result.rows.length) return { id: result.rows[0].id, duplicate: false };

    const existing = await executor.query(
      'SELECT id FROM shoots WHERE dedupe_hash = $1 AND owner_id = $2',
      [values.dedupe_hash, values.owner_id]
    );
    if (existing.rows.length) return { id: existing.rows[0].id, duplicate: true };
    throw new ConflictError('Duplicate request key conflicted with an existing shoot');
  }

  /** @returns {Promise<boolean>} whether a row was updated */
  async update(id, values, executor = this.database) {
    const columns = Object.keys(values);
    if (!columns.length) return this.existsById(id, executor);
    const assignments = columns.map((column, index) => `${column} = $${index + 1}`).join(', ');
    const result = await withTranslatedErrors(() =>
      executor.query(
        `UPDATE shoots SET ${assignments} WHERE id = $${columns.length + 1}`,
        [...Object.values(values).map(normalizeJson), id]
      )
    );
    return result.rowCount > 0;
  }

  /** @returns {Promise<boolean>} whether a row was deleted */
  async deleteById(id) {
    const result = await this.database.query('DELETE FROM shoots WHERE id = $1', [id]);
    return result.rowCount > 0;
  }

  async countByCoordinator(coordinatorId) {
    const result = await this.database.query(
      'SELECT count(*)::int AS n FROM shoots WHERE coordinator_id = $1',
      [coordinatorId]
    );
    return result.rows[0].n;
  }

  /**
   * Load every shoot owned by one account (no row cap) with computed payment
   * columns, ready for live calendar subscription feeds.
   *
   * @param {number} ownerId
   * @returns {Promise<object[]>}
   */
  async findAllByOwner(ownerId) {
    const result = await this.database.query(
      `${BASE_CTE}
      SELECT ${SHOOT_COLUMNS}
      FROM base b
      WHERE b.owner_id = $1
      ORDER BY b.shoot_date ASC, b.id ASC`,
      [Number(ownerId)]
    );
    return result.rows;
  }

  /**
   * Load every shoot owned by one account (no row cap) with full coordinator,
   * owner and ledger summary columns, ready for a lossless database export.
   *
   * @param {number} ownerId
   * @returns {Promise<object[]>}
   */
  async findAllForExport(ownerId) {
    const result = await this.database.query(
      `${BASE_CTE}
      SELECT b.id, b.title, b.client_name, b.shoot_type, b.shoot_date, b.end_date,
             b.start_time, b.end_time, b.venue, b.location,
             b.coordinator_id, b.coordinator,
             c.email AS coordinator_email, c.phone AS coordinator_phone,
             c.notes AS coordinator_notes, c.created_at AS coordinator_created_at,
             b.fee, b.paid_amount, b.payment_status, b.status,
             b.contact_name, b.contact_phone, b.notes,
             b.owner_id, u.email AS owner_email, u.name AS owner_name,
             u.role AS owner_role, u.is_active AS owner_is_active,
             u.tour_completed AS owner_tour_completed, u.created_at AS owner_created_at,
             b.extra, b.dedupe_hash, b.created_at, b.updated_at
      FROM base b
      LEFT JOIN coordinators c ON c.id = b.coordinator_id
      LEFT JOIN app_users u ON u.id = b.owner_id
      WHERE b.owner_id = $1
      ORDER BY b.shoot_date ASC, b.id ASC`,
      [ownerId]
    );
    return result.rows;
  }

  /**
   * Load an owner's shoots for matching inbound calendar events (both exact
   * calendar UID matches and manual date+title duplicate hints).
   *
   * @param {number} ownerId
   * @returns {Promise<object[]>}
   */
  async findForCalendarCompare(ownerId) {
    const result = await this.database.query(
      `SELECT id, title, shoot_date, end_date, start_time, end_time, venue, notes, status, fee, dedupe_hash, extra
       FROM shoots
       WHERE owner_id = $1`,
      [Number(ownerId)]
    );
    return result.rows;
  }

  /**
   * Insert a new shoot imported from an external `.ics` calendar URL, file, or
   * pasted schedule (with optional user-edited fee, status, or coordinator from
   * the preview popup).
   *
   * @returns {Promise<number|null>}
   */
  async insertCalendarShoot(record, executor = this.database) {
    const fee = record.fee === undefined || record.fee === null ? 0 : Number(record.fee);
    const status = record.status === 'completed' ? 'completed' : 'planned';
    const coordinatorId = record.coordinator_id ? Number(record.coordinator_id) : null;
    const result = await executor.query(
      `INSERT INTO shoots (title, shoot_date, end_date, start_time, end_time,
                           venue, notes, fee, status, coordinator_id, owner_id, extra, dedupe_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13)
       ON CONFLICT (dedupe_hash) DO NOTHING
       RETURNING id`,
      [
        record.title,
        record.shoot_date,
        record.end_date || null,
        record.start_time || null,
        record.end_time || null,
        record.venue || null,
        record.notes || null,
        Number.isFinite(fee) && fee >= 0 ? fee : 0,
        status,
        coordinatorId,
        Number(record.owner_id),
        JSON.stringify(record.extra || {}),
        record.dedupe_hash
      ]
    );
    return result.rows.length ? result.rows[0].id : null;
  }

  /**
   * Update calendar-owned fields on an already-linked shoot. Leaves fee,
   * coordinator, and status untouched unless the user explicitly supplied an
   * override for them in the preview popup.
   */
  async updateCalendarShoot(id, ownerId, fields, executor = this.database) {
    const sets = [
      'title = $3',
      'shoot_date = $4',
      'end_date = $5',
      'start_time = $6',
      'end_time = $7',
      'venue = $8',
      'notes = $9',
      `extra = COALESCE(extra, '{}'::jsonb) || $10::jsonb`
    ];
    const params = [
      Number(id),
      Number(ownerId),
      fields.title,
      fields.shoot_date,
      fields.end_date || null,
      fields.start_time || null,
      fields.end_time || null,
      fields.venue || null,
      fields.notes || null,
      JSON.stringify(fields.extraPatch || {})
    ];
    if (fields.fee !== undefined) {
      params.push(Number(fields.fee));
      sets.push(`fee = $${params.length}`);
    }
    if (fields.status !== undefined) {
      params.push(fields.status === 'completed' ? 'completed' : 'planned');
      sets.push(`status = $${params.length}`);
    }
    if (fields.coordinator_id !== undefined) {
      params.push(fields.coordinator_id ? Number(fields.coordinator_id) : null);
      sets.push(`coordinator_id = $${params.length}`);
    }

    const result = await executor.query(
      `UPDATE shoots
       SET ${sets.join(', ')}
       WHERE id = $1 AND owner_id = $2
       RETURNING id`,
      params
    );
    return result.rowCount > 0;
  }

  /**
   * Insert an imported row, skipping rows already present (same dedupe hash).
   *
   * @returns {Promise<number|null>} the new id, or null when skipped as duplicate
   */
  async insertImported(record, executor = this.database) {
    const result = await executor.query(
      `INSERT INTO shoots (title, client_name, shoot_type, shoot_date, end_date, start_time, end_time,
                           venue, location, coordinator_id, fee, status, contact_name, contact_phone,
                           notes, owner_id, extra, dedupe_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb,$18)
       ON CONFLICT (dedupe_hash) DO NOTHING
       RETURNING id`,
      [
        record.title,
        record.client_name,
        record.shoot_type,
        record.shoot_date,
        record.end_date,
        record.start_time,
        record.end_time,
        record.venue,
        record.location,
        record.coordinator_id,
        record.fee,
        record.status,
        record.contact_name,
        record.contact_phone,
        record.notes,
        record.owner_id ?? null,
        JSON.stringify(record.extra || {}),
        record.dedupe_hash
      ]
    );
    return result.rows.length ? result.rows[0].id : null;
  }
}

/** `extra` is JSONB: pg needs a string, not a JS object. */
function normalizeJson(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)
    ? JSON.stringify(value)
    : value;
}

module.exports = { ShootRepository };

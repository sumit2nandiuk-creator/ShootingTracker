'use strict';

const { withTranslatedErrors } = require('../persistence/pg-error-translator');

const EXPENSE_COLUMNS = `id, expense_date, details, amount, owner_id, created_at, updated_at`;

/**
 * All SQL for the simple `expenses` ledger, and nothing else.
 *
 * An expense is just a date, free-text details and an amount — it does not
 * have to belong to a shoot. The owner_id column gives it the same
 * read/write data scope as shoots and payments.
 */
class ExpenseRepository {
  /** @param {{ database: import('../persistence/postgres-database').Database, maxRows?: number }} deps */
  constructor({ database, maxRows = 2000 }) {
    this.database = database;
    this.maxRows = maxRows;
  }

  /**
   * @param {{ ownerId: number, from?: string|null, to?: string|null }} options
   * @returns {Promise<object[]>}
   */
  async findMany({ ownerId, from = null, to = null }) {
    const result = await this.database.query(
      `SELECT ${EXPENSE_COLUMNS}
       FROM expenses
       WHERE owner_id = $1
         AND ($2::date IS NULL OR expense_date >= $2::date)
         AND ($3::date IS NULL OR expense_date <= $3::date)
       ORDER BY expense_date DESC, id DESC
       LIMIT ${this.maxRows}`,
      [ownerId, from, to]
    );
    return result.rows;
  }

  /** @returns {Promise<object|null>} */
  async findById(id) {
    const result = await this.database.query(
      `SELECT ${EXPENSE_COLUMNS} FROM expenses WHERE id = $1`,
      [id]
    );
    return result.rows[0] || null;
  }

  /** @returns {Promise<number>} the new expense id */
  async insert(values) {
    const columns = Object.keys(values);
    const placeholders = columns.map((_column, index) => `$${index + 1}`);
    const result = await withTranslatedErrors(() =>
      this.database.query(
        `INSERT INTO expenses (${columns.join(',')}) VALUES (${placeholders.join(',')}) RETURNING id`,
        Object.values(values)
      )
    );
    return result.rows[0].id;
  }

  /** @returns {Promise<boolean>} whether a row was updated */
  async update(id, values) {
    const columns = Object.keys(values);
    if (!columns.length) return this.existsById(id);
    const assignments = columns.map((column, index) => `${column} = $${index + 1}`).join(', ');
    const result = await withTranslatedErrors(() =>
      this.database.query(
        `UPDATE expenses SET ${assignments} WHERE id = $${columns.length + 1}`,
        [...Object.values(values), id]
      )
    );
    return result.rowCount > 0;
  }

  /** @returns {Promise<boolean>} whether a row was deleted */
  async deleteById(id) {
    const result = await this.database.query('DELETE FROM expenses WHERE id = $1', [id]);
    return result.rowCount > 0;
  }

  async existsById(id) {
    const result = await this.database.query('SELECT 1 FROM expenses WHERE id = $1', [id]);
    return result.rows.length > 0;
  }

  /**
   * Monthly expense totals for the net cashflow chart.
   *
   * @param {{ ownerId: number, month?: string|null, through?: string|null }} options
   *        `month` narrows to a single `YYYY-MM` (matching the filter bar);
   *        `through` excludes future months relative to the viewer's local day.
   * @returns {Promise<{ ym: string, amount: number, count: number }[]>}
   */
  async monthlyTotals({ ownerId, month = null, through = null }) {
    const result = await this.database.query(
      `SELECT to_char(expense_date, 'YYYY-MM') AS ym,
              COALESCE(SUM(amount), 0)::numeric AS amount,
              COUNT(*)::int AS count
       FROM expenses
       WHERE owner_id = $1
         AND ($2::text IS NULL OR to_char(expense_date, 'YYYY-MM') = $2)
         AND ($3::date IS NULL OR expense_date < (date_trunc('month', $3::date) + interval '1 month')::date)
       GROUP BY 1 ORDER BY 1 DESC`,
      [ownerId, month, through]
    );
    return result.rows;
  }
}

module.exports = { ExpenseRepository, EXPENSE_COLUMNS };

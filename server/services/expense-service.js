'use strict';

const { ValidationError, NotFoundError } = require('../core/errors');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DETAILS = 500;
const MAX_AMOUNT = 999999999999.99;

function validDateKey(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function normalizeAmount(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    throw new ValidationError('Enter an expense amount');
  }
  const amount = Number(raw);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new ValidationError('Expense amount must be greater than zero');
  }
  if (amount > MAX_AMOUNT) {
    throw new ValidationError('Expense amount is too large');
  }
  return Math.round(amount * 100) / 100;
}

function normalizeDetails(raw) {
  const details = String(raw ?? '').trim();
  if (!details) throw new ValidationError('Enter expense details');
  if (details.length > MAX_DETAILS) {
    throw new ValidationError(`Expense details must be ${MAX_DETAILS} characters or fewer`);
  }
  return details;
}

/**
 * The simple expense ledger: record, list, edit and delete outgoings.
 *
 * Expenses are deliberately independent of shoots — anything from taxi fare to
 * rent belongs here. Every call is scoped to the account currently on screen,
 * using the same `DataScope` rule as shoots.
 */
class ExpenseService {
  /** @param {{ expenseRepository: import('../repositories/expense-repository').ExpenseRepository }} deps */
  constructor({ expenseRepository }) {
    this.expenseRepository = expenseRepository;
  }

  /** @param {import('../domain/data-scope').DataScope} scope */
  async list(query = {}, scope) {
    const from = typeof query.from === 'string' && validDateKey(query.from) ? query.from : null;
    const to = typeof query.to === 'string' && validDateKey(query.to) ? query.to : null;
    return this.expenseRepository.findMany({ ownerId: scope.targetId, from, to });
  }

  async get(id, scope) {
    return this.#owned(id, scope.targetId);
  }

  async create(body, scope) {
    const values = {
      details: normalizeDetails(body.details),
      amount: normalizeAmount(body.amount),
      owner_id: scope.writeId
    };
    // Omitting the date lets the database apply DEFAULT CURRENT_DATE.
    if (body.expense_date !== undefined && body.expense_date !== null && String(body.expense_date).trim() !== '') {
      if (!validDateKey(body.expense_date)) throw new ValidationError('Enter a valid expense date');
      values.expense_date = body.expense_date;
    }
    const id = await this.expenseRepository.insert(values);
    return this.expenseRepository.findById(id);
  }

  async update(id, body, scope) {
    await this.#owned(id, scope.writeId);
    const values = {};
    if (body.expense_date !== undefined) {
      if (!validDateKey(body.expense_date)) throw new ValidationError('Enter a valid expense date');
      values.expense_date = body.expense_date;
    }
    if (body.details !== undefined) values.details = normalizeDetails(body.details);
    if (body.amount !== undefined) values.amount = normalizeAmount(body.amount);
    const updated = await this.expenseRepository.update(id, values);
    if (!updated) throw new NotFoundError();
    return this.expenseRepository.findById(id);
  }

  async remove(id, scope) {
    await this.#owned(id, scope.writeId);
    const deleted = await this.expenseRepository.deleteById(id);
    if (!deleted) throw new NotFoundError();
  }

  async #owned(id, ownerId) {
    const expense = await this.expenseRepository.findById(id);
    if (!expense || expense.owner_id !== ownerId) throw new NotFoundError();
    return expense;
  }
}

module.exports = { ExpenseService, validDateKey, normalizeAmount, normalizeDetails };

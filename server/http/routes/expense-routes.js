'use strict';

const express = require('express');
const { asyncHandler } = require('../../core/async-handler');
const { parseId } = require('../../domain/identifier');

/**
 * `/api/expenses` — CRUD for the simple expense ledger.
 *
 * @param {{ expenseService: import('../../services/expense-service').ExpenseService }} deps
 */
function createExpenseRouter({ expenseService }) {
  const router = express.Router();

  router.get(
    '/expenses',
    asyncHandler(async (req, res) => {
      res.json(await expenseService.list(req.query, req.scope));
    })
  );

  router.get(
    '/expenses/:id',
    asyncHandler(async (req, res) => {
      res.json(await expenseService.get(parseId(req.params.id, 'expense id'), req.scope));
    })
  );

  router.post(
    '/expenses',
    asyncHandler(async (req, res) => {
      res.status(201).json(await expenseService.create(req.body || {}, req.scope));
    })
  );

  router.put(
    '/expenses/:id',
    asyncHandler(async (req, res) => {
      res.json(await expenseService.update(parseId(req.params.id, 'expense id'), req.body || {}, req.scope));
    })
  );

  router.delete(
    '/expenses/:id',
    asyncHandler(async (req, res) => {
      await expenseService.remove(parseId(req.params.id, 'expense id'), req.scope);
      res.json({ ok: true });
    })
  );

  return router;
}

module.exports = { createExpenseRouter };

'use strict';

const express = require('express');
const { asyncHandler } = require('../../core/async-handler');
const { noStore } = require('../middleware/security-headers');

/**
 * `/api/export` — full, un-truncated records for database migration.
 *
 * Respects `req.scope`, so members only export their own data and owners
 * export the account they are currently viewing.
 *
 * @param {{ exportService: import('../../services/export-service').ExportService }} deps
 */
function createExportRouter({ exportService }) {
  const router = express.Router();

  router.get(
    '/export',
    noStore,
    asyncHandler(async (req, res) => {
      res.json(await exportService.exportShoots(req.scope));
    })
  );

  return router;
}

module.exports = { createExportRouter };

'use strict';

const express = require('express');
const { createInsightRouter } = require('./insight-routes');
const { createShootRouter } = require('./shoot-routes');
const { createPaymentRouter } = require('./payment-routes');
const { createMediaRouter } = require('./media-routes');
const { createCoordinatorRouter } = require('./coordinator-routes');
const { createImportRouter } = require('./import-routes');
const { createExportRouter } = require('./export-routes');
const { createUserRouter } = require('./user-routes');
const { createCalendarFeedRouter } = require('./calendar-feed-routes');
const { createCalendarImportRouter } = require('./calendar-import-routes');
const { createExpenseRouter } = require('./expense-routes');

/**
 * The authenticated half of the API, assembled from one router per resource.
 *
 * Adding a resource means adding a file and one line here; no existing router
 * is touched.
 */
function createApiRouter(deps) {
  const router = express.Router();
  router.use(createInsightRouter(deps));
  router.use(createShootRouter(deps));
  router.use(createPaymentRouter(deps));
  router.use(createMediaRouter(deps));
  router.use(createCoordinatorRouter(deps));
  router.use(createImportRouter(deps));
  router.use(createExportRouter(deps));
  router.use(createUserRouter(deps));
  router.use('/calendar-feed', createCalendarFeedRouter(deps));
  router.use('/calendar-import', createCalendarImportRouter(deps));
  router.use(createExpenseRouter(deps));
  return router;
}

module.exports = { createApiRouter };

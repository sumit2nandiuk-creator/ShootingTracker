'use strict';

const express = require('express');
const { asyncHandler } = require('../../core/async-handler');
const { noStore } = require('../middleware/security-headers');

function requestHosts(req) {
  const host = req.headers && req.headers.host;
  const forwarded = req.headers && req.headers['x-forwarded-host'];
  return [host, forwarded].filter(Boolean).flatMap((v) => String(v).split(',').map((s) => s.trim()));
}

/**
 * Authenticated endpoints for pulling events from an external iCloud / Google
 * `.ics` calendar URL into the current scoped account.
 *
 * @param {{ calendarImportService: import('../../services/calendar-import-service').CalendarImportService }} deps
 */
function createCalendarImportRouter({ calendarImportService }) {
  const router = express.Router();

  router.get(
    '/',
    noStore,
    asyncHandler(async (req, res) => {
      res.json(await calendarImportService.getStatus(req.scope));
    })
  );

  router.put(
    '/',
    noStore,
    asyncHandler(async (req, res) => {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      res.json(
        await calendarImportService.saveSource(req.scope, {
          sourceUrl: body.sourceUrl,
          selfHosts: requestHosts(req)
        })
      );
    })
  );

  router.delete(
    '/',
    noStore,
    asyncHandler(async (req, res) => {
      res.json(await calendarImportService.disconnect(req.scope));
    })
  );

  router.post(
    '/preview',
    noStore,
    asyncHandler(async (req, res) => {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      res.json(
        await calendarImportService.preview(req.scope, {
          sourceUrl: body.sourceUrl,
          icsContent: body.icsContent,
          scheduleText: body.scheduleText,
          fromDate: body.fromDate,
          mode: body.mode,
          selfHosts: requestHosts(req)
        })
      );
    })
  );

  router.post(
    '/apply',
    noStore,
    asyncHandler(async (req, res) => {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      res.json(
        await calendarImportService.apply(req.scope, {
          selectedUids: body.selectedUids,
          overrides: body.overrides,
          sourceUrl: body.sourceUrl,
          icsContent: body.icsContent,
          scheduleText: body.scheduleText,
          fromDate: body.fromDate,
          mode: body.mode,
          selfHosts: requestHosts(req)
        })
      );
    })
  );

  return router;
}

module.exports = { createCalendarImportRouter };

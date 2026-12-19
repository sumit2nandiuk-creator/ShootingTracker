'use strict';

const express = require('express');
const { asyncHandler } = require('../../core/async-handler');
const { noStore } = require('../middleware/security-headers');

/**
 * Unauthenticated token-protected `.ics` subscription feed endpoint.
 * Calendar apps (Apple Calendar, Google Calendar, Outlook) poll this URL
 * directly without session cookies.
 *
 * @param {{ calendarFeedService: import('../../services/calendar-feed-service').CalendarFeedService }} deps
 */
function createPublicCalendarFeedRouter({ calendarFeedService }) {
  const router = express.Router();

  router.get(
    '/:token.ics',
    asyncHandler(async (req, res) => {
      const rendered = await calendarFeedService.renderFeedByToken(req.params.token, {
        userAgent: typeof req.get === 'function' ? req.get('user-agent') : req.headers['user-agent']
      });
      if (!rendered) {
        res.set('Cache-Control', 'no-store');
        res.set('X-Robots-Tag', 'noindex, nofollow');
        res.status(404).type('text/plain; charset=utf-8').send('Calendar feed not found');
        return;
      }

      res.set('Content-Type', 'text/calendar; charset=utf-8');
      res.set('Content-Disposition', `inline; filename="${rendered.filename}"`);
      res.set('Cache-Control', 'private, no-cache');
      res.set('ETag', rendered.etag);
      res.set('X-Robots-Tag', 'noindex, nofollow');

      const inm = String(req.headers['if-none-match'] || '').trim();
      if (inm === rendered.etag || inm === `W/${rendered.etag}`) {
        res.status(304).end();
        return;
      }

      res.send(rendered.ics);
    })
  );

  return router;
}

/**
 * Authenticated management endpoints for enabling, rotating, configuring, and
 * revoking the current scoped account's calendar feed link.
 *
 * @param {{ calendarFeedService: import('../../services/calendar-feed-service').CalendarFeedService }} deps
 */
function createCalendarFeedRouter({ calendarFeedService }) {
  const router = express.Router();

  router.get(
    '/',
    noStore,
    asyncHandler(async (req, res) => {
      res.json(await calendarFeedService.getStatus(req.scope));
    })
  );

  router.post(
    '/',
    noStore,
    asyncHandler(async (req, res) => {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const includePrivate = typeof body.includePrivate === 'boolean' ? body.includePrivate : undefined;
      const excludeImported = typeof body.excludeImported === 'boolean' ? body.excludeImported : undefined;
      res.json(await calendarFeedService.enableOrReset(req.scope, { includePrivate, excludeImported }));
    })
  );

  router.patch(
    '/',
    noStore,
    asyncHandler(async (req, res) => {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const input = {};
      if (body.includePrivate !== undefined) input.includePrivate = body.includePrivate;
      if (body.excludeImported !== undefined) input.excludeImported = body.excludeImported;
      res.json(await calendarFeedService.updateSettings(req.scope, input));
    })
  );

  router.delete(
    '/',
    noStore,
    asyncHandler(async (req, res) => {
      res.json(await calendarFeedService.revoke(req.scope));
    })
  );

  return router;
}

module.exports = { createPublicCalendarFeedRouter, createCalendarFeedRouter };

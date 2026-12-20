'use strict';

const dns = require('dns').promises;
const { ValidationError } = require('../core/errors');
const {
  calendarDedupeHash,
  findDuplicateMatch,
  isPrivateIpAddress,
  normalizeCalendarSourceUrl,
  parseIcsCalendar
} = require('../domain/ics-parser');
const { parseScheduleText } = require('../domain/schedule-text-parser');

const FETCH_TIMEOUT_MS = 12_000;
const MAX_ICS_BYTES = 2 * 1024 * 1024; // 2 MB safety ceiling
const MAX_REDIRECTS = 3;

/**
 * Pulls events from a user's external iCloud / Google `.ics` (or `webcal://`)
 * calendar link into Income Tracker with preview & duplicate protection.
 *
 * Strictly one-way import for calendar-owned fields (title, date, time, venue,
 * notes): updates never touch fees, payments, coordinator, client name, or
 * status.
 */
class CalendarImportService {
  /**
   * @param {{ calendarImportRepository: import('../repositories/calendar-import-repository').CalendarImportRepository,
   *           shootRepository: import('../repositories/shoot-repository').ShootRepository,
   *           schemaInitializer: import('../persistence/schema-initializer').SchemaInitializer,
   *           fetchImpl?: typeof fetch,
   *           lookupImpl?: (hostname: string, opts: { all: true }) => Promise<Array<{ address: string }>> }} deps
   */
  constructor({
    calendarImportRepository,
    shootRepository,
    schemaInitializer,
    fetchImpl = (...args) => fetch(...args),
    lookupImpl = (hostname, opts) => dns.lookup(hostname, opts)
  }) {
    this.calendarImportRepository = calendarImportRepository;
    this.shootRepository = shootRepository;
    this.schemaInitializer = schemaInitializer;
    this.fetchImpl = fetchImpl;
    this.lookupImpl = lookupImpl;
  }

  /** @param {import('../domain/data-scope').DataScope} scope */
  async getStatus(scope) {
    await this.schemaInitializer.ensureApplied();
    const row = await this.calendarImportRepository.findByOwnerId(scope.targetId);
    return presentImportStatus(row);
  }

  /**
   * Validate and store the owner's inbound `.ics` / `webcal://` URL.
   *
   * @param {import('../domain/data-scope').DataScope} scope
   * @param {{ sourceUrl?: string, selfHosts?: string[] }} input
   */
  async saveSource(scope, { sourceUrl, selfHosts = [] } = {}) {
    await this.schemaInitializer.ensureApplied();
    let normalized;
    try {
      normalized = normalizeCalendarSourceUrl(sourceUrl, { selfHosts });
    } catch (error) {
      throw new ValidationError(error.message);
    }
    const row = await this.calendarImportRepository.upsertSource(scope.targetId, { sourceUrl: normalized });
    return presentImportStatus(row);
  }

  /** @param {import('../domain/data-scope').DataScope} scope */
  async disconnect(scope) {
    await this.schemaInitializer.ensureApplied();
    await this.calendarImportRepository.deleteByOwnerId(scope.targetId);
    return presentImportStatus(null);
  }

  /**
   * Fetch a remote `.ics` link — or parse an uploaded `.ics` file or pasted
   * WhatsApp/text schedule — and compare it against existing shoots without
   * writing anything.
   *
   * @param {import('../domain/data-scope').DataScope} scope
   * @param {{ sourceUrl?: string, icsContent?: string, scheduleText?: string, fromDate?: string|null, selfHosts?: string[] }} [options]
   */
  async preview(scope, { sourceUrl, icsContent, scheduleText, fromDate = null, selfHosts = [] } = {}) {
    await this.schemaInitializer.ensureApplied();
    const isText = typeof scheduleText === 'string' && scheduleText.trim().length > 0;
    const isFile = !isText && typeof icsContent === 'string' && icsContent.length > 0;
    const url = isText || isFile ? null : await this.#resolveUrl(scope, sourceUrl, selfHosts);
    const parsed = isText
      ? this.#parseTextOrThrow(scheduleText)
      : this.#parseOrThrow(isFile ? assertIcsPayloadSize(icsContent) : await this.#fetchIcsSafely(url, selfHosts));
    const existing = await this.shootRepository.findForCalendarCompare(scope.targetId);
    const compared = compareEvents(parsed.events, existing, { ownerId: scope.targetId, fromDate });

    return {
      sourceUrl: url,
      sourceType: isText ? 'text' : isFile ? 'file' : 'url',
      sourceLanguage: isText ? parsed.sourceLanguage || 'en' : null,
      fromDate: normalizeFromDate(fromDate),
      events: compared.items,
      counts: {
        total: compared.items.length,
        new: compared.newCount,
        updated: compared.updatedCount,
        unchanged: compared.unchangedCount,
        duplicates: compared.duplicateCount,
        existingDuplicates: compared.existingDuplicateCount,
        fileDuplicates: compared.fileDuplicateCount,
        cancelled: parsed.cancelledCount,
        selfSkipped: parsed.selfSkippedCount,
        filteredOld: compared.filteredOldCount
      }
    };
  }

  /**
   * Re-fetch the saved (or supplied) `.ics` link — or parse an uploaded `.ics`
   * file or pasted schedule text — and apply ONLY the events selected by UID
   * in the preview modal.
   *
   * @param {import('../domain/data-scope').DataScope} scope
   * @param {{ selectedUids?: string[], sourceUrl?: string, icsContent?: string, scheduleText?: string, fromDate?: string|null, selfHosts?: string[] }} [options]
   */
  async apply(scope, { selectedUids = [], sourceUrl, icsContent, scheduleText, fromDate = null, selfHosts = [] } = {}) {
    if (!Array.isArray(selectedUids) || !selectedUids.length) {
      throw new ValidationError('Select at least one calendar event to import');
    }
    const wanted = new Set(selectedUids.map((uid) => String(uid || '')).filter(Boolean));
    if (!wanted.size) {
      throw new ValidationError('Select at least one calendar event to import');
    }

    await this.schemaInitializer.ensureApplied();
    const isText = typeof scheduleText === 'string' && scheduleText.trim().length > 0;
    const isFile = !isText && typeof icsContent === 'string' && icsContent.length > 0;
    const url = isText || isFile ? null : await this.#resolveUrl(scope, sourceUrl, selfHosts);
    const icalSource = isText ? 'text_import' : isFile ? 'calendar_file' : 'calendar_url';
    const parsed = isText
      ? this.#parseTextOrThrow(scheduleText)
      : this.#parseOrThrow(isFile ? assertIcsPayloadSize(icsContent) : await this.#fetchIcsSafely(url, selfHosts));
    const existing = await this.shootRepository.findForCalendarCompare(scope.targetId);
    const compared = compareEvents(parsed.events, existing, { ownerId: scope.targetId, fromDate });

    let added = 0;
    let updated = 0;
    let skipped = 0;
    const appliedUids = new Set();

    for (const item of compared.items) {
      if (!wanted.has(item.uid)) continue;
      if (appliedUids.has(item.uid)) {
        skipped += 1;
        continue;
      }
      if (item.status === 'new') {
        const insertedId = await this.shootRepository.insertCalendarShoot({
          title: item.title,
          shoot_date: item.shoot_date,
          end_date: item.end_date,
          start_time: item.start_time,
          end_time: item.end_time,
          venue: item.venue,
          notes: item.notes,
          owner_id: scope.targetId,
          dedupe_hash: calendarDedupeHash(scope.targetId, item.uid),
          extra: {
            ical_uid: item.uid,
            ical_source: icalSource,
            ical_sequence: item.sequence || 0
          }
        });
        appliedUids.add(item.uid);
        if (insertedId) added += 1;
        else skipped += 1;
      } else if (item.status === 'updated' && item.existingShootId) {
        const ok = await this.shootRepository.updateCalendarShoot(item.existingShootId, scope.targetId, {
          title: item.title,
          shoot_date: item.shoot_date,
          end_date: item.end_date,
          start_time: item.start_time,
          end_time: item.end_time,
          venue: item.venue,
          notes: item.notes,
          extraPatch: {
            ical_uid: item.uid,
            ical_source: icalSource,
            ical_sequence: item.sequence || 0
          }
        });
        appliedUids.add(item.uid);
        if (ok) updated += 1;
        else skipped += 1;
      } else {
        skipped += 1;
      }
    }

    const summary = { added, updated, skipped };
    let savedRow = await this.calendarImportRepository.findByOwnerId(scope.targetId);
    if (!isText && !isFile && savedRow && savedRow.source_url === url) {
      savedRow = await this.calendarImportRepository.recordSync(scope.targetId, { summary });
    }

    return {
      added,
      updated,
      skipped,
      ...presentImportStatus(savedRow)
    };
  }

  #parseTextOrThrow(text) {
    try {
      return parseScheduleText(text);
    } catch (error) {
      throw new ValidationError(error.message);
    }
  }

  async #resolveUrl(scope, overrideUrl, selfHosts) {
    let raw = overrideUrl;
    if (!raw) {
      const saved = await this.calendarImportRepository.findByOwnerId(scope.targetId);
      raw = saved && saved.source_url;
    }
    if (!raw) {
      throw new ValidationError('Paste and save an iCloud or Google Calendar .ics link first');
    }
    try {
      return normalizeCalendarSourceUrl(raw, { selfHosts });
    } catch (error) {
      throw new ValidationError(error.message);
    }
  }

  #parseOrThrow(icsText) {
    try {
      return parseIcsCalendar(icsText);
    } catch (error) {
      throw new ValidationError(error.message);
    }
  }

  async #assertPublicHost(urlString) {
    const { hostname } = new URL(urlString);
    const cleanHost = hostname.replace(/^\[|\]$/g, '');
    let records;
    try {
      records = await this.lookupImpl(cleanHost, { all: true });
    } catch {
      throw new ValidationError('Could not resolve that calendar server address');
    }
    if (!Array.isArray(records) || !records.length) {
      throw new ValidationError('Could not resolve that calendar server address');
    }
    for (const record of records) {
      if (isPrivateIpAddress(record && record.address)) {
        throw new ValidationError('Calendar URLs must point to a public server');
      }
    }
  }

  async #fetchIcsSafely(startUrl, selfHosts) {
    let currentUrl = startUrl;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      let normalized;
      try {
        normalized = normalizeCalendarSourceUrl(currentUrl, { selfHosts });
      } catch (error) {
        throw new ValidationError(error.message);
      }
      await this.#assertPublicHost(normalized);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
      let response;
      try {
        response = await this.fetchImpl(normalized, {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            Accept: 'text/calendar, text/plain;q=0.9, */*;q=0.1',
            'User-Agent': 'IncomeTracker-CalendarImport/1.0'
          }
        });
      } catch (error) {
        if (error && error.name === 'AbortError') {
          throw new ValidationError('The calendar server took too long to respond. Please try again.');
        }
        throw new ValidationError('Could not reach that calendar URL. Check the link and make sure Public Calendar is enabled.');
      } finally {
        clearTimeout(timer);
      }

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers && typeof response.headers.get === 'function'
          ? response.headers.get('location')
          : null;
        if (!location || hop === MAX_REDIRECTS) {
          throw new ValidationError('Calendar URL redirected too many times');
        }
        currentUrl = new URL(location, normalized).toString();
        continue;
      }

      if (!response.ok) {
        throw new ValidationError(`Calendar server returned HTTP ${response.status}. Confirm the link is still public/valid.`);
      }

      return readBodyLimited(response, MAX_ICS_BYTES);
    }
    throw new ValidationError('Calendar URL redirected too many times');
  }
}

function assertIcsPayloadSize(icsText) {
  if (typeof icsText !== 'string' || !icsText.trim()) {
    throw new ValidationError('The selected .ics file is empty');
  }
  if (Buffer.byteLength(icsText, 'utf8') > MAX_ICS_BYTES) {
    throw new ValidationError('Calendar file is larger than the 2 MB limit');
  }
  return icsText;
}

async function readBodyLimited(response, maxBytes) {
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new ValidationError('Calendar feed is larger than the 2 MB limit');
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks).toString('utf8');
  }
  const text = await response.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new ValidationError('Calendar feed is larger than the 2 MB limit');
  }
  return text;
}

function compareEvents(events, existingRows, { ownerId, fromDate }) {
  const minDate = normalizeFromDate(fromDate);
  const byDedupe = new Map();
  const byIcalUid = new Map();
  const existingPool = [];
  const seenIncoming = [];

  for (const row of existingRows || []) {
    if (row.dedupe_hash) byDedupe.set(String(row.dedupe_hash), row);
    const uid = row.extra && typeof row.extra === 'object' ? row.extra.ical_uid : null;
    if (uid) byIcalUid.set(String(uid), row);
    existingPool.push(row);
  }

  const items = [];
  let newCount = 0;
  let updatedCount = 0;
  let unchangedCount = 0;
  let duplicateCount = 0;
  let existingDuplicateCount = 0;
  let fileDuplicateCount = 0;
  let filteredOldCount = 0;

  for (const event of events) {
    const eventLastDate = event.end_date || event.shoot_date;
    if (minDate && eventLastDate < minDate) {
      filteredOldCount += 1;
      continue;
    }

    const hash = calendarDedupeHash(ownerId, event.uid);
    const match = byIcalUid.get(event.uid) || byDedupe.get(hash) || null;

    if (!match) {
      // Check against existing shoots in DB first, then earlier events in this same upload.
      const existingDup = findDuplicateMatch(event, existingPool);
      const fileDup = existingDup ? null : findDuplicateMatch(event, seenIncoming, { checkUid: true });
      const dup = existingDup || fileDup;
      const duplicateSource = existingDup ? 'existing' : fileDup ? 'file' : null;

      if (dup) {
        duplicateCount += 1;
        if (duplicateSource === 'existing') existingDuplicateCount += 1;
        else fileDuplicateCount += 1;
      }

      newCount += 1;
      items.push({
        ...event,
        status: 'new',
        possibleDuplicate: Boolean(dup),
        duplicateSource,
        duplicateReason: dup ? dup.reason : null,
        duplicateMatchTitle: dup && dup.match ? dup.match.title || null : null,
        existingShootId: null,
        changedFields: []
      });
      seenIncoming.push(event);
      continue;
    }

    seenIncoming.push(event);
    const changedFields = diffCalendarFields(match, event);
    if (changedFields.length) {
      updatedCount += 1;
      items.push({
        ...event,
        status: 'updated',
        possibleDuplicate: false,
        duplicateSource: null,
        duplicateReason: null,
        duplicateMatchTitle: null,
        existingShootId: match.id,
        changedFields
      });
    } else {
      unchangedCount += 1;
      items.push({
        ...event,
        status: 'unchanged',
        possibleDuplicate: false,
        duplicateSource: null,
        duplicateReason: null,
        duplicateMatchTitle: null,
        existingShootId: match.id,
        changedFields: []
      });
    }
  }

  return {
    items,
    newCount,
    updatedCount,
    unchangedCount,
    duplicateCount,
    existingDuplicateCount,
    fileDuplicateCount,
    filteredOldCount
  };
}

function diffCalendarFields(existing, incoming) {
  const changed = [];
  if (normText(existing.title) !== normText(incoming.title)) changed.push('Title');
  if (normDate(existing.shoot_date) !== normDate(incoming.shoot_date)) changed.push('Date');
  if (normDate(existing.end_date) !== normDate(incoming.end_date)) changed.push('End date');
  if (normTime(existing.start_time) !== normTime(incoming.start_time)) changed.push('Start time');
  if (normTime(existing.end_time) !== normTime(incoming.end_time)) changed.push('End time');
  if (normText(existing.venue) !== normText(incoming.venue)) changed.push('Venue');
  if (normText(existing.notes) !== normText(incoming.notes)) changed.push('Notes');
  return changed;
}

const normText = (v) => String(v || '').trim();
const normDate = (v) => (v ? String(v).slice(0, 10) : '');
const normTime = (v) => (v ? String(v).slice(0, 5) : '');

function normalizeFromDate(fromDate) {
  const str = String(fromDate || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(str) ? str : null;
}

function presentImportStatus(row) {
  if (!row) {
    return {
      configured: false,
      sourceUrl: '',
      lastSyncedAt: null,
      lastSummary: null
    };
  }
  return {
    configured: Boolean(row.source_url),
    sourceUrl: row.source_url || '',
    lastSyncedAt: row.last_synced_at || null,
    lastSummary: row.last_summary || null
  };
}

module.exports = { CalendarImportService, MAX_ICS_BYTES };

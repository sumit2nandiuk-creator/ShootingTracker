'use strict';

const dns = require('dns').promises;
const { ValidationError } = require('../core/errors');
const {
  calendarDedupeHash,
  datesOverlap,
  findDuplicateMatch,
  isPrivateIpAddress,
  normalizeCalendarSourceUrl,
  parseIcsCalendar
} = require('../domain/ics-parser');
const { parseMessage } = require('../domain/message-parser');

const FETCH_TIMEOUT_MS = 12_000;
const MAX_ICS_BYTES = 2 * 1024 * 1024; // 2 MB safety ceiling
const MAX_REDIRECTS = 3;
const MAX_OVERRIDE_TEXT = 240;
const MAX_OVERRIDE_NOTES = 4000;

/**
 * Pulls events from a user's external iCloud / Google `.ics` (or `webcal://`)
 * calendar link, uploaded `.ics` file, or pasted WhatsApp schedule text into
 * Financial Tracker with preview, inline editing, & duplicate protection.
 *
 * Strictly one-way import for calendar-owned fields unless the user explicitly
 * edits fee, status, or coordinator inside the preview popup before importing.
 */
class CalendarImportService {
  /**
   * @param {{ calendarImportRepository: import('../repositories/calendar-import-repository').CalendarImportRepository,
   *           shootRepository: import('../repositories/shoot-repository').ShootRepository,
   *           coordinatorRepository?: import('../repositories/coordinator-repository').CoordinatorRepository|null,
   *           schemaInitializer: import('../persistence/schema-initializer').SchemaInitializer,
   *           fetchImpl?: typeof fetch,
   *           lookupImpl?: (hostname: string, opts: { all: true }) => Promise<Array<{ address: string }>> }} deps
   */
  constructor({
    calendarImportRepository,
    shootRepository,
    coordinatorRepository = null,
    schemaInitializer,
    fetchImpl = (...args) => fetch(...args),
    lookupImpl = (hostname, opts) => dns.lookup(hostname, opts)
  }) {
    this.calendarImportRepository = calendarImportRepository;
    this.shootRepository = shootRepository;
    this.coordinatorRepository = coordinatorRepository;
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
   * @param {{ sourceUrl?: string, icsContent?: string, scheduleText?: string, fromDate?: string|null, mode?: string, selfHosts?: string[] }} [options]
   */
  async preview(scope, { sourceUrl, icsContent, scheduleText, fromDate = null, mode = null, selfHosts = [] } = {}) {
    await this.schemaInitializer.ensureApplied();
    const isText = typeof scheduleText === 'string' && scheduleText.trim().length > 0;
    const isFile = !isText && typeof icsContent === 'string' && icsContent.length > 0;
    const url = isText || isFile ? null : await this.#resolveUrl(scope, sourceUrl, selfHosts);
    const wanted = normalizeMessageMode(mode);
    const parsed = isText
      ? this.#parseTextOrThrow(scheduleText, wanted)
      : this.#parseOrThrow(isFile ? assertIcsPayloadSize(icsContent) : await this.#fetchIcsSafely(url, selfHosts));
    const existing = await this.shootRepository.findForCalendarCompare(scope.targetId);
    const compared = compareEvents(parsed.events, existing, { ownerId: scope.targetId, fromDate });

    return {
      sourceUrl: url,
      mode: wanted,
      sourceType: isText ? 'text' : isFile ? 'file' : 'url',
      sourceLanguage: isText ? parsed.sourceLanguage || 'en' : null,
      unrecognizedLines: isText ? parsed.unrecognizedLines || [] : [],
      // Simple expenses found in the same message (date, details, amount).
      // They are confirmed in the same preview but saved through the ordinary
      // expense endpoints, so they never mix with the calendar sync state.
      expenses: isText ? parsed.expenses || [] : [],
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
        invalid: parsed.invalidCount || 0,
        sameDate: compared.sameDateCount || 0,
        expenses: isText ? (parsed.expenses || []).length : 0,
        filteredOld: compared.filteredOldCount
      }
    };
  }

  /**
   * Re-fetch the saved (or supplied) `.ics` link — or parse an uploaded `.ics`
   * file or pasted schedule text — and apply ONLY the events selected by UID
   * in the preview modal, honoring any per-UID edits made in the popup.
   *
   * @param {import('../domain/data-scope').DataScope} scope
   * @param {{ selectedUids?: string[], overrides?: Record<string, object>, sourceUrl?: string, icsContent?: string, scheduleText?: string, fromDate?: string|null, mode?: string, selfHosts?: string[] }} [options]
   */
  async apply(scope, { selectedUids = [], overrides = null, sourceUrl, icsContent, scheduleText, fromDate = null, mode = null, selfHosts = [] } = {}) {
    if (!Array.isArray(selectedUids) || !selectedUids.length) {
      throw new ValidationError('Select at least one calendar event to import');
    }
    const wanted = new Set(selectedUids.map((uid) => String(uid || '')).filter(Boolean));
    if (!wanted.size) {
      throw new ValidationError('Select at least one calendar event to import');
    }
    const overridesMap = overrides && typeof overrides === 'object' && !Array.isArray(overrides) ? overrides : {};

    await this.schemaInitializer.ensureApplied();
    const isText = typeof scheduleText === 'string' && scheduleText.trim().length > 0;
    const isFile = !isText && typeof icsContent === 'string' && icsContent.length > 0;
    const url = isText || isFile ? null : await this.#resolveUrl(scope, sourceUrl, selfHosts);
    const icalSource = isText ? 'text_import' : isFile ? 'calendar_file' : 'calendar_url';
    const parsed = isText
      ? this.#parseTextOrThrow(scheduleText, normalizeMessageMode(mode))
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
      const rawOverride = Object.prototype.hasOwnProperty.call(overridesMap, item.uid)
        ? overridesMap[item.uid]
        : null;
      if (item.status === 'new') {
        const merged = sanitizeEventOverride(rawOverride, item, { isNew: true });
        let coordinatorId = null;
        if (merged.coordinator && this.coordinatorRepository && typeof this.coordinatorRepository.upsertByName === 'function') {
          coordinatorId = await this.coordinatorRepository.upsertByName(merged.coordinator);
        }
        const payload = {
          title: merged.title,
          shoot_date: merged.shoot_date,
          end_date: merged.end_date,
          start_time: merged.start_time,
          end_time: merged.end_time,
          venue: merged.venue,
          notes: merged.notes,
          owner_id: scope.targetId,
          dedupe_hash: calendarDedupeHash(scope.targetId, item.uid),
          extra: {
            ical_uid: item.uid,
            ical_source: icalSource,
            ical_sequence: item.sequence || 0
          }
        };
        if (merged.fee !== undefined) payload.fee = merged.fee;
        if (merged.status !== undefined) payload.status = merged.status;
        if (coordinatorId !== null) payload.coordinator_id = coordinatorId;
        const insertedId = await this.shootRepository.insertCalendarShoot(payload);
        appliedUids.add(item.uid);
        if (insertedId) added += 1;
        else skipped += 1;
      } else if (item.status === 'updated' && item.existingShootId) {
        const merged = sanitizeEventOverride(rawOverride, item, { isNew: false });
        const patch = {
          title: merged.title,
          shoot_date: merged.shoot_date,
          end_date: merged.end_date,
          start_time: merged.start_time,
          end_time: merged.end_time,
          venue: merged.venue,
          notes: merged.notes,
          extraPatch: {
            ical_uid: item.uid,
            ical_source: icalSource,
            ical_sequence: item.sequence || 0
          }
        };
        if (merged.fee !== undefined) patch.fee = merged.fee;
        if (merged.status !== undefined) patch.status = merged.status;
        if (merged.hasCoordinator && this.coordinatorRepository && typeof this.coordinatorRepository.upsertByName === 'function') {
          patch.coordinator_id = merged.coordinator
            ? await this.coordinatorRepository.upsertByName(merged.coordinator)
            : null;
        }
        const ok = await this.shootRepository.updateCalendarShoot(item.existingShootId, scope.targetId, patch);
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

  #parseTextOrThrow(text, mode = 'both') {
    try {
      return parseMessage(text, { mode });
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
  let sameDateCount = 0;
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
      const sameDateEntries = findSameDateEntries(event, existingPool);

      if (dup) {
        duplicateCount += 1;
        if (duplicateSource === 'existing') existingDuplicateCount += 1;
        else fileDuplicateCount += 1;
      }
      if (sameDateEntries.length) sameDateCount += 1;

      newCount += 1;
      items.push({
        ...event,
        status: 'new',
        possibleDuplicate: Boolean(dup),
        duplicateSource,
        duplicateReason: dup ? dup.reason : null,
        duplicateMatchTitle: dup && dup.match ? dup.match.title || null : null,
        sameDateEntries,
        existingShootId: null,
        changedFields: []
      });
      seenIncoming.push(event);
      continue;
    }

    seenIncoming.push(event);
    const changedFields = diffCalendarFields(match, event);
    if (changedFields.length) {
      const sameDateEntries = findSameDateEntries(event, existingPool);
      if (sameDateEntries.length) sameDateCount += 1;
      updatedCount += 1;
      items.push({
        ...event,
        status: 'updated',
        possibleDuplicate: false,
        duplicateSource: null,
        duplicateReason: null,
        duplicateMatchTitle: null,
        sameDateEntries,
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
        sameDateEntries: [],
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
    sameDateCount,
    filteredOldCount
  };
}

function findSameDateEntries(incoming, existingPool) {
  const matches = [];
  for (const row of existingPool) {
    if (!row) continue;
    if (!datesOverlap(incoming, row)) continue;
    matches.push({
      id: row.id ?? null,
      title: row.title || 'Untitled entry',
      shoot_date: normDate(row.shoot_date) || null,
      end_date: row.end_date ? normDate(row.end_date) : null,
      start_time: row.start_time ? normTime(row.start_time) : null,
      end_time: row.end_time ? normTime(row.end_time) : null,
      venue: row.venue ? String(row.venue).trim() : null,
      fee: Number.isFinite(Number(row.fee)) ? Number(row.fee) : 0,
      status: row.status || 'planned'
    });
  }

  matches.sort((a, b) => {
    const ta = a.start_time || '';
    const tb = b.start_time || '';
    if (Boolean(ta) !== Boolean(tb)) return ta ? -1 : 1;
    if (ta !== tb) return ta < tb ? -1 : 1;
    return a.title.localeCompare(b.title);
  });
  return matches;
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

/** Which half of a pasted message to read: entries, expenses, or both. */
function normalizeMessageMode(mode) {
  const value = String(mode || '').trim().toLowerCase();
  if (value === 'entries' || value === 'expense' || value === 'expenses') {
    return value === 'entries' ? 'entries' : 'expenses';
  }
  return 'both';
}

const normText = (v) => String(v || '').trim();
const normDate = (v) => (v ? String(v).slice(0, 10) : '');
const normTime = (v) => (v ? String(v).slice(0, 5) : '');

function normalizeFromDate(fromDate) {
  const str = String(fromDate || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(str) ? str : null;
}

function sanitizeEventOverride(raw, fallback, { isNew }) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  const title = src && Object.prototype.hasOwnProperty.call(src, 'title')
    ? String(src.title ?? '').trim().slice(0, MAX_OVERRIDE_TEXT)
    : String(fallback.title || '').trim().slice(0, MAX_OVERRIDE_TEXT);
  if (!title) {
    throw new ValidationError('Event title cannot be empty');
  }

  const shootDate = src && Object.prototype.hasOwnProperty.call(src, 'shoot_date')
    ? String(src.shoot_date ?? '').trim().slice(0, 10)
    : String(fallback.shoot_date || '').slice(0, 10);
  if (!isValidIsoDate(shootDate)) {
    throw new ValidationError(`Invalid date for "${title}"`);
  }

  let endDate = fallback.end_date ? String(fallback.end_date).slice(0, 10) : null;
  if (src && Object.prototype.hasOwnProperty.call(src, 'end_date')) {
    const rawEnd = String(src.end_date ?? '').trim().slice(0, 10);
    if (!rawEnd) endDate = null;
    else if (!isValidIsoDate(rawEnd)) throw new ValidationError(`Invalid end date for "${title}"`);
    else if (rawEnd < shootDate) throw new ValidationError(`End date cannot be before start date for "${title}"`);
    else endDate = rawEnd === shootDate ? null : rawEnd;
  }

  const startTime = src && Object.prototype.hasOwnProperty.call(src, 'start_time')
    ? normOverrideTime(src.start_time, title)
    : (fallback.start_time ? String(fallback.start_time).slice(0, 5) : null);
  const endTime = src && Object.prototype.hasOwnProperty.call(src, 'end_time')
    ? normOverrideTime(src.end_time, title)
    : (fallback.end_time ? String(fallback.end_time).slice(0, 5) : null);

  const venue = src && Object.prototype.hasOwnProperty.call(src, 'venue')
    ? (String(src.venue ?? '').trim().slice(0, MAX_OVERRIDE_TEXT) || null)
    : (fallback.venue ? String(fallback.venue).trim().slice(0, MAX_OVERRIDE_TEXT) : null);

  const notes = src && Object.prototype.hasOwnProperty.call(src, 'notes')
    ? (String(src.notes ?? '').trim().slice(0, MAX_OVERRIDE_NOTES) || null)
    : (fallback.notes ? String(fallback.notes).trim().slice(0, MAX_OVERRIDE_NOTES) : null);

  let fee;
  if (src && Object.prototype.hasOwnProperty.call(src, 'fee')) {
    const rawFee = src.fee === null || src.fee === undefined ? '' : String(src.fee).replace(/[,₹\s]/g, '').trim();
    if (rawFee === '') {
      fee = isNew ? 0 : undefined;
    } else {
      const parsed = Number(rawFee);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1e11) {
        throw new ValidationError(`Invalid payment amount for "${title}"`);
      }
      fee = Math.round(parsed * 100) / 100;
    }
  } else {
    const parsedFee = Number(fallback && fallback.fee);
    fee = Number.isFinite(parsedFee) && parsedFee > 0 ? parsedFee : isNew ? 0 : undefined;
  }

  let status;
  if (src && Object.prototype.hasOwnProperty.call(src, 'status')) {
    const rawStatus = String(src.status ?? '').trim().toLowerCase();
    if (!rawStatus) status = isNew ? 'planned' : undefined;
    else if (rawStatus === 'planned' || rawStatus === 'completed') status = rawStatus;
    else throw new ValidationError(`Invalid status for "${title}"`);
  } else {
    status = isNew ? 'planned' : undefined;
  }

  const hasCoordinator = Boolean(src && Object.prototype.hasOwnProperty.call(src, 'coordinator'));
  const coordinator = hasCoordinator
    ? (String(src.coordinator ?? '').trim().slice(0, MAX_OVERRIDE_TEXT) || null)
    : null;

  return {
    title,
    shoot_date: shootDate,
    end_date: endDate,
    start_time: startTime,
    end_time: endTime,
    venue,
    notes,
    fee,
    status,
    coordinator,
    hasCoordinator
  };
}

function isValidIsoDate(ymd) {
  const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function normOverrideTime(raw, title) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const m = s.match(/^([01]\d|2[0-3]):([0-5]\d)(?::\d{2})?$/);
  if (!m) throw new ValidationError(`Invalid time for "${title}"`);
  return `${m[1]}:${m[2]}`;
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

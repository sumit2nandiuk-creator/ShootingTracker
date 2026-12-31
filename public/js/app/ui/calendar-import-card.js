import { $, escapeHtml } from '../core/dom.js';
import { formatMoney } from '../core/format.js';
import { cancelOverlayClose, closeOverlay, openOverlay } from '../core/motion.js';

/**
 * Profile card + preview modal for pulling events from an iCloud Public
 * Calendar (`webcal://`) or Google Calendar secret `.ics` URL into Income
 * Tracker. Nothing is saved until the user previews and confirms.
 */
export class CalendarImportCard {
  constructor({ api, actions, confirm }) {
    this.api = api;
    this.actions = actions;
    this.confirm = confirm;
    this.status = null;
    this.busy = false;
    this.loadSeq = 0;
    this.previewState = null; // { events, expenses, counts, unrecognizedLines, fromDate, icsContent, scheduleText, sourceLanguage }
    this.previewToken = 0; // bumped when the sheet is dismissed, so a slow reply cannot reopen it
    this.edits = new Map(); // uid -> user-edited override fields
    this.coordinators = []; // names offered by the Coordinator picker
    this.expandedUids = new Set();
  }

  mount() {
    if (!$('#calendar-import-card')) return;
    $('#btn-cal-import-save')?.addEventListener('click', () => this.saveSource());
    $('#btn-cal-import-pull')?.addEventListener('click', () => this.pullPreview());
    $('#btn-cal-import-upload')?.addEventListener('click', () => $('#cal-import-file')?.click());
    $('#cal-import-file')?.addEventListener('change', (event) => {
      const file = event.target && event.target.files ? event.target.files[0] : null;
      if (event.target) event.target.value = '';
      if (file) this.previewFile(file);
    });
    $('#btn-cal-import-disconnect')?.addEventListener('click', () => this.disconnect());

    const modal = $('#cal-import-modal');
    if (modal) {
      modal.querySelectorAll('[data-close]').forEach((el) =>
        el.addEventListener('click', () => this.closePreview())
      );
      modal.addEventListener('click', (event) => {
        if (event.target === modal) this.closePreview();
      });
    }
    $('#btn-cal-import-all')?.addEventListener('click', () => this.#setAllSelected(true));
    $('#btn-cal-import-none')?.addEventListener('click', () => this.#setAllSelected(false));
    $('#btn-cal-import-apply')?.addEventListener('click', () => this.applySelected());
    $('#btn-cal-import-add-expenses')?.addEventListener('click', () => this.addExpenses());
    $('#cal-import-expense-list')?.addEventListener('change', (event) => {
      if (event.target && event.target.classList.contains('cal-exp-check')) this.#syncExpenseButton();
    });
    // an expense row can sit in its own block or straight in the list
    for (const selector of ['#cal-import-expense-list', '#cal-import-list']) {
      const host = $(selector);
      host?.addEventListener('click', (event) => {
        const editBtn = event.target && event.target.closest ? event.target.closest('[data-exp-edit]') : null;
        if (!editBtn) return;
        event.preventDefault();
        event.stopPropagation();
        this.#toggleExpensePanel(editBtn);
      });
      host?.addEventListener('input', (event) => {
        const target = event.target;
        if (target && target.dataset && target.dataset.expField) this.#syncExpenseRow(target);
      });
      host?.addEventListener('change', (event) => {
        const target = event.target;
        if (target && target.dataset && target.dataset.expField) this.#syncExpenseRow(target);
      });
    }
    const listEl = $('#cal-import-list');
    listEl?.addEventListener('click', (event) => {
      const toggleBtn = event.target && event.target.closest ? event.target.closest('[data-edit-toggle]') : null;
      if (!toggleBtn) return;
      event.preventDefault();
      event.stopPropagation();
      const row = toggleBtn.closest('.cal-import-row');
      if (!row) return;
      const uid = row.dataset.uid;
      if (!uid) return;
      this.#toggleEditPanel(row, uid);
    });
    listEl?.addEventListener('change', (event) => {
      const target = event.target;
      if (!target) return;
      if (target.type === 'checkbox' && target.classList.contains('cal-import-check')) {
        this.#syncApplyCount();
        return;
      }
      // expenses-only rows live in this list too
      if (target.type === 'checkbox' && target.classList.contains('cal-exp-check')) {
        this.#syncExpenseButton();
        this.#syncApplyCount();
        return;
      }
      if (target.dataset && target.dataset.editField) {
        this.#handleEditFieldInput(target);
      }
    });
    listEl?.addEventListener('input', (event) => {
      const target = event.target;
      if (target && target.dataset && target.dataset.editField) {
        this.#handleEditFieldInput(target);
      }
    });
  }

  /** Format all existing entries present on the same date as newline-separated rows starting with title. */
  static formatSameDateNote(entries) {
    if (!Array.isArray(entries) || !entries.length) return '';
    const describe = (entry) => {
      const bits = [];
      if (entry.start_time) bits.push(entry.end_time ? `${entry.start_time}–${entry.end_time}` : entry.start_time);
      else bits.push('All day');
      if (entry.venue) bits.push(entry.venue);
      if (Number(entry.fee) > 0) bits.push(formatMoney(Number(entry.fee)));
      return `${entry.title || 'Untitled entry'} (${bits.join(' · ')})`;
    };
    const heading = entries.length === 1
      ? 'Also on this date in app:'
      : `Also on this date in app (${entries.length}):`;
    return [heading, ...entries.map(describe)].join('\n');
  }

  /** Render all existing entries present on the same date as separate rows starting with each title. */
  static renderSameDateNote(entries) {
    if (!Array.isArray(entries) || !entries.length) return '';
    const heading = entries.length === 1
      ? 'Also on this date in app:'
      : `Also on this date in app (${entries.length}):`;
    const rows = entries
      .map((entry) => {
        const bits = [];
        if (entry.start_time) bits.push(entry.end_time ? `${entry.start_time}–${entry.end_time}` : entry.start_time);
        else bits.push('All day');
        if (entry.venue) bits.push(entry.venue);
        if (Number(entry.fee) > 0) bits.push(formatMoney(Number(entry.fee)));
        const title = escapeHtml(entry.title || 'Untitled entry');
        const meta = escapeHtml(`(${bits.join(' · ')})`);
        return `<li class="cal-import-samedate-item"><b class="cal-import-samedate-title">${title}</b> <span class="cal-import-samedate-meta">${meta}</span></li>`;
      })
      .join('');
    return `<div class="cal-import-samedate-note" data-samedate-line><span class="cal-import-samedate-head">${heading}</span><ul class="cal-import-samedate-list">${rows}</ul></div>`;
  }

  /** Local today as YYYY-MM-DD (never UTC-shifted). */
  static todayYmd(now = new Date()) {
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  /** True when an event's last date is strictly before today. */
  static isPastEvent(event, todayYmd = CalendarImportCard.todayYmd()) {
    const lastDate = String((event && (event.end_date || event.shoot_date)) || '').slice(0, 10);
    return Boolean(lastDate && todayYmd && lastDate < todayYmd);
  }

  /** Validate an optional rupee payment amount string inside the preview popup. */
  static parseOverrideFee(raw) {
    const cleaned = String(raw ?? '').replace(/[,₹\s]/g, '').trim();
    if (!cleaned) return { ok: true, value: undefined };
    const n = Number(cleaned);
    if (!Number.isFinite(n) || n < 0 || n > 1e11) {
      return { ok: false, error: 'Enter a valid non-negative payment amount.' };
    }
    return { ok: true, value: Math.round(n * 100) / 100 };
  }

  /** Convert the range selector into an inclusive YYYY-MM-DD floor (or null). */
  static fromDateForRange(range, now = new Date()) {
    const y = now.getFullYear();
    const m = now.getMonth();
    const d = now.getDate();
    if (range === 'all') return null;
    const offsetDays = range === 'upcoming' ? 0 : -30;
    const date = new Date(Date.UTC(y, m, d + offsetDays));
    return date.toISOString().slice(0, 10);
  }

  /** Format a calendar event's date/time compactly in DD-MM-YY style. */
  static formatEventWhen(event) {
    const fmt = (ymd) => {
      const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
      return m ? `${m[3]}-${m[2]}-${m[1].slice(2)}` : '';
    };
    const start = fmt(event.shoot_date);
    const end = event.end_date && event.end_date !== event.shoot_date ? fmt(event.end_date) : '';
    const dateText = end ? `${start} → ${end}` : start;
    if (event.start_time && event.end_time) return `${dateText} · ${event.start_time}–${event.end_time}`;
    if (event.start_time) return `${dateText} · ${event.start_time}`;
    return `${dateText} · All day`;
  }

  /** Render the scoped owner description copy when an owner views a member. */
  renderContext(user, users = [], viewingAs = null) {
    const desc = $('#cal-import-desc');
    if (!desc) return;
    const isOwner = user && user.role === 'owner';
    const other = isOwner && viewingAs && viewingAs.toLowerCase() !== String((user && user.email) || '').toLowerCase();
    if (other) {
      const target = (users || []).find((entry) => String(entry.email).toLowerCase() === viewingAs.toLowerCase());
      const name = (target && (target.name || target.email)) || viewingAs;
      desc.textContent = `Pull events from ${name}'s iCloud "Shoots" link, Google .ics URL, or upload an .ics file. You preview every event before saving.`;
    } else {
      desc.textContent =
        'Paste a dedicated iCloud "Shoots" Public Calendar link, Google .ics URL, or upload an .ics file directly. You preview every event before anything is saved.';
    }
  }

  /** Fetch the scoped account's saved calendar import URL and last pull summary. */
  async load() {
    if (!$('#calendar-import-card')) return;
    const seq = ++this.loadSeq;
    try {
      const status = await this.api.getCalendarImport();
      if (seq !== this.loadSeq) return;
      this.status = status;
      this.render(status);
    } catch (error) {
      if (seq !== this.loadSeq) return;
      this.#notifyError(`Calendar import: ${error.message}`);
    }
  }

  /**
   * The Coordinator select offers the same names the New Entry form offers.
   *
   * @param {{ coordinators?: Array<{ name: string }> }} meta from `/api/meta`
   */
  populate(meta) {
    this.coordinators = (meta && Array.isArray(meta.coordinators) ? meta.coordinators : [])
      .map((item) => (typeof item === 'string' ? item : item && item.name))
      .filter(Boolean);
  }

  render(status) {
    const configured = Boolean(status && status.configured);
    const pill = $('#cal-import-status');
    if (pill) {
      pill.textContent = configured ? 'Saved' : 'Not set';
      pill.classList.toggle('live', configured);
    }
    const input = $('#cal-import-url');
    if (input) input.value = (status && status.sourceUrl) || '';
    const actionsRow = $('#cal-import-saved-actions');
    if (actionsRow) actionsRow.hidden = !configured;
    const meta = $('#cal-import-meta');
    if (meta) {
      if (!configured) {
        meta.textContent = '';
      } else if (status.lastSyncedAt) {
        const when = new Date(status.lastSyncedAt).toLocaleString('en-IN');
        const s = status.lastSummary || {};
        const parts = [];
        if (s.added) parts.push(`${s.added} added`);
        if (s.updated) parts.push(`${s.updated} updated`);
        meta.textContent = `Last pull: ${when}${parts.length ? ` · ${parts.join(', ')}` : ' · up to date'}`;
      } else {
        meta.textContent = 'Saved — tap Pull from Calendar to preview events.';
      }
    }
  }

  async saveSource() {
    if (this.busy) return;
    const raw = ($('#cal-import-url')?.value || '').trim();
    if (!raw) {
      this.#notifyError('Paste your iCloud or Google Calendar .ics link first.');
      return;
    }
    this.#setBusy(true);
    try {
      this.status = await this.api.saveCalendarImport(raw);
      this.render(this.status);
      this.#notify('Calendar link saved — tap Pull from Calendar to preview.');
    } catch (error) {
      this.#notifyError(error.message);
    } finally {
      this.#setBusy(false);
    }
  }

  async disconnect() {
    if (this.busy || !this.status?.configured) return;
    const ok = await this.confirm(
      'Disconnecting removes the saved calendar link. Entries already imported into Financial Tracker will stay untouched.',
      { title: 'Disconnect calendar link?', confirmLabel: 'Disconnect' }
    );
    if (!ok) return;
    this.#setBusy(true);
    try {
      this.status = await this.api.deleteCalendarImport();
      this.render(this.status);
      this.#notify('Calendar link disconnected.');
    } catch (error) {
      this.#notifyError(error.message);
    } finally {
      this.#setBusy(false);
    }
  }

  async pullPreview() {
    if (this.busy) return;
    const inputUrl = ($('#cal-import-url')?.value || '').trim();
    if (!inputUrl && !this.status?.configured) {
      this.#notifyError('Paste your iCloud or Google Calendar .ics link first.');
      return;
    }
    const range = $('#cal-import-range')?.value || 'recent30';
    const fromDate = CalendarImportCard.fromDateForRange(range);
    this.#setBusy(true);
    this.#showLoading('Reading your calendar…');
    const token = this.previewToken;
    try {
      // Save automatically if the user edited the URL box before clicking Pull
      const sourceUrl = inputUrl && inputUrl !== (this.status?.sourceUrl || '') ? inputUrl : undefined;
      if (sourceUrl) {
        this.status = await this.api.saveCalendarImport(sourceUrl);
        this.render(this.status);
      }
      const preview = await this.api.previewCalendarImport({ fromDate });
      if (token !== this.previewToken) return;
      this.edits.clear();
      this.expandedUids.clear();
      this.previewState = {
        events: preview.events || [],
        counts: preview.counts || {},
        unrecognizedLines: preview.unrecognizedLines || [],
        fromDate,
        icsContent: null,
        scheduleText: null,
        sourceLanguage: null
      };
      this.#renderPreview(this.previewState);
      const modal = $('#cal-import-modal');
      if (modal) openOverlay(modal);
    } catch (error) {
      this.closePreview();
      this.#notifyError(error.message);
    } finally {
      this.#setBusy(false);
    }
  }

  async previewFile(file) {
    if (this.busy || !file) return;
    if (file.size > 2 * 1024 * 1024) {
      this.#notifyError('Calendar file is larger than the 2 MB limit.');
      return;
    }
    const range = $('#cal-import-range')?.value || 'recent30';
    const fromDate = CalendarImportCard.fromDateForRange(range);
    this.#setBusy(true);
    this.#showLoading('Reading your calendar file…');
    const token = this.previewToken;
    try {
      const icsContent = await file.text();
      if (!icsContent.trim()) {
        throw new Error('The selected .ics file is empty.');
      }
      const preview = await this.api.previewCalendarImport({ icsContent, fromDate });
      if (token !== this.previewToken) return;
      this.edits.clear();
      this.expandedUids.clear();
      this.previewState = {
        events: preview.events || [],
        counts: preview.counts || {},
        unrecognizedLines: preview.unrecognizedLines || [],
        fromDate,
        icsContent,
        scheduleText: null,
        sourceLanguage: null
      };
      this.#renderPreview(this.previewState);
      const modal = $('#cal-import-modal');
      if (modal) openOverlay(modal);
    } catch (error) {
      this.closePreview();
      this.#notifyError(error.message);
    } finally {
      this.#setBusy(false);
    }
  }

  /**
   * Preview a message pasted in the + button's chooser.
   *
   * @param {string} rawText
   * @param {{ mode?: 'entries'|'expenses' }} [options] which box it came from: the
   *   shooting-entry box reads only entries, the expense box only expenses
   * @returns {Promise<boolean>} true when the message was read
   */
  async previewRawText(rawText, { mode = 'both' } = {}) {
    if (this.busy) return false;
    const raw = String(rawText ?? '').trim();
    if (!raw) {
      this.#notifyError('Paste your WhatsApp or text schedule message first.');
      return false;
    }
    const range = $('#cal-import-range')?.value || 'recent30';
    const fromDate = CalendarImportCard.fromDateForRange(range);
    this.#setBusy(true);
    this.#showLoading();
    const token = this.previewToken;
    try {
      const preview = await this.api.previewCalendarImport({ scheduleText: raw, fromDate, mode });
      if (token !== this.previewToken) return false; // dismissed while reading
      this.edits.clear();
      this.expandedUids.clear();
      this.previewState = {
        events: preview.events || [],
        expenses: preview.expenses || [],
        counts: preview.counts || {},
        unrecognizedLines: preview.unrecognizedLines || [],
        fromDate,
        icsContent: null,
        scheduleText: raw,
        mode: preview.mode || mode,
        sourceLanguage: preview.sourceLanguage || 'en'
      };
      this.#renderPreview(this.previewState);
      const modal = $('#cal-import-modal');
      if (modal) openOverlay(modal);
      return true;
    } catch (error) {
      this.closePreview();
      this.#notifyError(error.message);
      return false;
    } finally {
      this.#setBusy(false);
    }
  }

  #renderPreview({ events, counts, unrecognizedLines = [], sourceLanguage, scheduleText }) {
    const titleEl = $('#cal-import-modal-title');
    if (titleEl) {
      const expenseCount = (this.previewState?.expenses || []).length;
      const mode = this.previewState?.mode;
      const heading = (() => {
        if (!scheduleText) return 'Preview Calendar Events';
        if (expenseCount && !events.length) return 'Preview Expenses';
        if (mode === 'entries') return 'Preview Shooting Entries';
        if (mode === 'expenses') return 'Preview Expenses';
        if (sourceLanguage === 'bn') return 'Preview Bengali → English Schedule';
        return 'Preview Pasted Schedule';
      })();
      titleEl.textContent = heading;
    }
    const actionable = events.filter((e) => e.status === 'new' || e.status === 'updated');
    const todayYmd = CalendarImportCard.todayYmd();
    const pastCount = actionable.filter((e) => CalendarImportCard.isPastEvent(e, todayYmd)).length;

    // A message that only carried expenses has no entries to select or import:
    // hide those controls so the rows get the whole screen.
    const expenseItems = this.previewState?.expenses || [];
    // a message that only carried expenses still needs its action button
    const expenseOnlyPreview = actionable.length === 0 && expenseItems.length > 0;
    const selectBar = $('.cal-import-select-bar');
    if (selectBar) selectBar.hidden = actionable.length === 0;
    const applyBtn = $('#btn-cal-import-apply');
    if (applyBtn) applyBtn.hidden = actionable.length === 0 && !expenseOnlyPreview;

    const summaryEl = $('#cal-import-summary');
    if (summaryEl) {
      const notes = [];
      if (sourceLanguage === 'bn') notes.push('Converted from Bengali to English');
      const nonDupNew = Math.max(0, (counts.new || 0) - (counts.duplicates || 0));
      if (nonDupNew) notes.push(`${nonDupNew} new`);
      if (pastCount) notes.push(`${pastCount} past (unchecked)`);
      if (counts.duplicates) {
        const dupParts = [];
        if (counts.existingDuplicates) dupParts.push(`${counts.existingDuplicates} already in app`);
        if (counts.fileDuplicates) dupParts.push(`${counts.fileDuplicates} ${this.previewState?.scheduleText ? 'in text' : 'in file'}`);
        notes.push(`${counts.duplicates} duplicate${counts.duplicates === 1 ? '' : 's'}${dupParts.length ? ` (${dupParts.join(', ')})` : ''}`);
      }
      if (counts.updated) notes.push(`${counts.updated} updated`);
      if (counts.sameDate) notes.push(`${counts.sameDate} with same-date entry in app`);
      if (counts.unchanged) notes.push(`${counts.unchanged} already synced`);
      if (counts.cancelled) notes.push(`${counts.cancelled} cancelled skipped`);
      if (counts.selfSkipped) notes.push(`${counts.selfSkipped} Financial Tracker event${counts.selfSkipped === 1 ? '' : 's'} skipped`);
      if (unrecognizedLines.length) {
        notes.push(`${unrecognizedLines.length} line${unrecognizedLines.length === 1 ? '' : 's'} unrecognized`);
      } else if (counts.invalid) {
        notes.push(`${counts.invalid} invalid skipped`);
      }
      if (counts.expenses) notes.push(`${counts.expenses} expense${counts.expenses === 1 ? '' : 's'} found`);
      if (counts.filteredOld) notes.push(`${counts.filteredOld} older hidden`);
      if (!notes.length) {
        // say plainly that nothing could be added, rather than staying silent
        notes.push(
          this.previewState?.mode === 'expenses'
            ? 'Nothing readable as an expense — each line needs a name and a price'
            : 'No events found in this calendar'
        );
      }
      summaryEl.textContent = notes.join(' · ');
    }

    this.#renderUnparsed(unrecognizedLines);
    // Entries and expenses together: entries in the list, expenses in the block
    // above it. Expenses on their own: the rows go straight into the list, so
    // the sheet never shows a note that points at rows which are not there.
    this.#renderExpenses(actionable.length ? expenseItems : []);

    const listEl = $('#cal-import-list');
    if (!listEl) return;
    if (actionable.length === 0 && expenseItems.length) {
      listEl.innerHTML = expenseItems.map((expense) => CalendarImportCard.expenseRowHtml(expense)).join('');
      this.#syncExpenseButton();
      this.#syncApplyCount();
      return;
    }
    if (!actionable.length) {
      const expenseOnly = this.previewState?.mode === 'expenses';
      const entryOnly = this.previewState?.mode === 'entries';
      if (expenseOnly) {
        listEl.innerHTML = '<p class="cal-import-empty muted small">No expenses found in that message. Check the lines for a name and a price, e.g. “Kfc 154”.</p>';
      } else if (entryOnly) {
        listEl.innerHTML = '<p class="cal-import-empty muted small">No dated entries found in that message. Give each line a date, e.g. “31/12/27 xyz 1000”.</p>';
      } else {
        listEl.innerHTML = '<p class="cal-import-empty muted small">Everything in this range is already up to date. Nothing new to import.</p>';
      }
      this.#syncApplyCount();
      return;
    }

    listEl.innerHTML = actionable
      .map((event) => {
        const uidAttr = escapeHtml(event.uid);
        const eff = this.#effectiveEvent(event);
        const isPast = CalendarImportCard.isPastEvent(event, todayYmd);
        const isFileDup = event.possibleDuplicate && event.duplicateSource === 'file';
        const isTextSource = Boolean(this.previewState?.scheduleText);
        const isEdited = this.edits.has(event.uid);
        const isExpanded = this.expandedUids.has(event.uid);
        const checked = !isPast && (event.status === 'updated' || (event.status === 'new' && !event.possibleDuplicate));
        const badgeClass = isFileDup
          ? 'dup-file'
          : event.possibleDuplicate
            ? 'warn'
            : event.status === 'updated'
              ? 'update'
              : 'new';
        const badgeLabel = isFileDup
          ? (isTextSource ? 'Duplicate in text' : 'Duplicate in file')
          : event.possibleDuplicate
            ? 'Already in app'
            : event.status === 'updated'
              ? `Updated (${escapeHtml((event.changedFields || []).join(', '))})`
              : 'New';
        const details = [CalendarImportCard.formatEventWhen(eff), eff.venue, eff.coordinator].filter(Boolean).join(' · ');
        const feeVal = CalendarImportCard.parseOverrideFee(eff.fee);
        const feePill = feeVal.ok && feeVal.value !== undefined && feeVal.value > 0
          ? `<span class="cal-import-fee-pill" data-fee-pill>${escapeHtml(formatMoney(feeVal.value))}</span>`
          : `<span class="cal-import-fee-pill" data-fee-pill hidden></span>`;
        const pastBadge = isPast ? '<span class="cal-import-badge past">Past</span>' : '';
        const editedBadge = isEdited
          ? '<span class="cal-import-badge edited" data-edited-badge>Edited</span>'
          : '<span class="cal-import-badge edited" data-edited-badge hidden>Edited</span>';
        const noteLine = eff.notes
          ? `<span class="cal-import-item-note" data-note-line>Notes: ${escapeHtml(eff.notes)}</span>`
          : `<span class="cal-import-item-note" data-note-line hidden></span>`;
        const origLine = event.originalText
          ? `<span class="cal-import-orig-note">From Bengali: ${escapeHtml(event.originalText)}</span>`
          : '';
        const sameDateLine = CalendarImportCard.renderSameDateNote(event.sameDateEntries);
        let dupNote = '';
        if (event.possibleDuplicate) {
          const prefix = isFileDup ? 'Matches another entry in this import' : 'Matches existing entry';
          const matchedTitle = event.duplicateMatchTitle ? `: “${escapeHtml(event.duplicateMatchTitle)}”` : '';
          const reason = event.duplicateReason ? ` — ${escapeHtml(event.duplicateReason)}` : '';
          dupNote = `<span class="cal-import-dup-note${isFileDup ? ' is-file' : ''}">${prefix}${matchedTitle}${reason}</span>`;
        }
        const statusValue = eff.status || 'planned';
    // the same coordinator names the New Entry form offers, plus this event's
    // own name if it is not in the list yet
    const coordinatorOptions = (current) => {
      const names = [...(this.coordinators || [])];
      if (current && !names.includes(current)) names.push(current);
      names.sort((a, b) => a.localeCompare(b));
      return [
        `<option value="" ${current ? '' : 'selected'}>— none —</option>`,
        ...names.map(
          (name) => `<option value="${escapeHtml(name)}" ${name === current ? 'selected' : ''}>${escapeHtml(name)}</option>`
        )
      ].join('');
    };
        return `
          <div class="cal-import-row${event.possibleDuplicate ? ' is-dup' : ''}${isPast ? ' is-past' : ''}" data-uid="${uidAttr}">
            <div class="cal-import-row-main">
              <label class="pdf-check">
                <input type="checkbox" class="cal-import-check" data-uid="${uidAttr}" ${checked ? 'checked' : ''} />
              </label>
              <div class="cal-import-row-body">
                <div class="cal-import-row-top">
                  <b data-row-title>${escapeHtml(eff.title)}</b>
                  <span class="cal-import-row-badges">
                    ${pastBadge}
                    ${editedBadge}
                    <span class="cal-import-badge ${badgeClass}">${badgeLabel}</span>
                    <button type="button" class="cal-import-edit-btn" data-edit-toggle aria-expanded="${isExpanded ? 'true' : 'false'}">${isExpanded ? 'Done' : 'Edit'}</button>
                  </span>
                </div>
                <div class="cal-import-row-meta">
                  <span class="muted small" data-row-details>${escapeHtml(details)}${event.recurring ? ' · Recurring' : ''}</span>
                  ${feePill}
                </div>
                ${noteLine}
                ${origLine}
                ${dupNote}
                ${sameDateLine}
              </div>
            </div>
            <div class="cal-import-edit-panel" data-edit-panel ${isExpanded ? '' : 'hidden'}>
              <div class="form-grid cal-import-edit-form">
                <div class="field span-2">
                  <label>Title *</label>
                  <input type="text" data-edit-field="title" value="${escapeHtml(eff.title || '')}" maxlength="240" autocomplete="off" placeholder="Entry title" />
                </div>
                <div class="field">
                  <label>Date *</label>
                  <input type="date" data-edit-field="shoot_date" value="${escapeHtml(eff.shoot_date || '')}" />
                </div>
                <div class="field">
                  <label>Expected Income (₹)</label>
                  <input type="number" min="0" step="0.01" inputmode="decimal" data-edit-field="fee" value="${escapeHtml(eff.fee === undefined || eff.fee === null ? '' : String(eff.fee))}" placeholder="${event.status === 'updated' ? 'Leave blank to keep' : '0'}" />
                </div>
                <div class="field">
                  <label>Coordinator</label>
                  <select data-edit-field="coordinator">
                    ${coordinatorOptions(eff.coordinator || '')}
                  </select>
                </div>
                <div class="field">
                  <label>Status</label>
                  <select data-edit-field="status">
                    <option value="planned" ${statusValue === 'planned' ? 'selected' : ''}>Planned</option>
                    <option value="completed" ${statusValue === 'completed' ? 'selected' : ''}>Completed</option>
                  </select>
                </div>
                <details class="field span-2 more-details" data-edit-more>
                  <summary>More Details</summary>
                  <div class="sub-grid">
                    <div class="field">
                      <label>Start Time</label>
                      <input type="time" data-edit-field="start_time" value="${escapeHtml(eff.start_time || '')}" />
                    </div>
                    <div class="field">
                      <label>End Time</label>
                      <input type="time" data-edit-field="end_time" value="${escapeHtml(eff.end_time || '')}" />
                    </div>
                    <div class="field">
                      <label>End Date</label>
                      <input type="date" data-edit-field="end_date" value="${escapeHtml(eff.end_date || '')}" />
                    </div>
                    <div class="field">
                      <label>Venue</label>
                      <input type="text" data-edit-field="venue" value="${escapeHtml(eff.venue || '')}" maxlength="240" placeholder="Hall / studio" autocomplete="off" />
                    </div>
                    <div class="field span-2">
                      <label>Notes</label>
                      <textarea rows="2" data-edit-field="notes" maxlength="4000" placeholder="Notes">${escapeHtml(eff.notes || '')}</textarea>
                    </div>
                  </div>
                </details>
              </div>
              <div class="cal-import-edit-foot">
                <button type="button" class="btn btn-primary" data-edit-toggle>Done</button>
              </div>
            </div>
          </div>
        `;
      })
      .join('');
    this.#syncApplyCount();
  }

  #renderUnparsed(unrecognizedLines) {
    const box = $('#cal-import-unparsed');
    if (!box) return;
    if (!Array.isArray(unrecognizedLines) || !unrecognizedLines.length) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    const items = unrecognizedLines
      .map((item) => {
        const lineLabel = item.lineNumber ? `<b>Line ${Number(item.lineNumber)}:</b> ` : '';
        const reason = item.reason ? ` <span class="cal-import-unparsed-reason">— ${escapeHtml(item.reason)}</span>` : '';
        return `<li>${lineLabel}“${escapeHtml(item.text || '')}”${reason}</li>`;
      })
      .join('');
    box.hidden = false;
    box.innerHTML = `
      <p class="cal-import-unparsed-head">${unrecognizedLines.length} line${unrecognizedLines.length === 1 ? '' : 's'} could not be understood or added</p>
      <p class="cal-import-unparsed-hint">Review these lines from your pasted text — edit the message and preview again, or add them manually later.</p>
      <ul class="cal-import-unparsed-list">${items}</ul>
    `;
  }

  #effectiveEvent(baseEvent) {
    const override = this.edits.get(baseEvent.uid);
    if (!override) {
      // the row shows what the parser found (payment, coordinator); the sheet
      // only sends fields the user actually touched
      return { ...baseEvent, status: baseEvent.status || 'planned' };
    }
    return {
      ...baseEvent,
      ...override
    };
  }

  #toggleEditPanel(row, uid) {
    const panel = row.querySelector('[data-edit-panel]');
    if (!panel) return;
    const willOpen = panel.hidden;
    panel.hidden = !willOpen;
    if (willOpen) this.expandedUids.add(uid);
    else this.expandedUids.delete(uid);
    row.querySelectorAll('[data-edit-toggle]').forEach((btn) => {
      btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      if (btn.classList.contains('cal-import-edit-btn')) {
        btn.textContent = willOpen ? 'Done' : 'Edit';
      }
    });
  }

  #handleEditFieldInput(input) {
    const row = input.closest('.cal-import-row');
    if (!row || !this.previewState) return;
    const uid = row.dataset.uid;
    const field = input.dataset.editField;
    if (!uid || !field) return;
    const baseEvent = this.previewState.events.find((e) => e.uid === uid);
    if (!baseEvent) return;

    const existing = this.edits.get(uid) || {
      title: baseEvent.title || '',
      shoot_date: baseEvent.shoot_date || '',
      end_date: baseEvent.end_date || '',
      start_time: baseEvent.start_time || '',
      end_time: baseEvent.end_time || '',
      venue: baseEvent.venue || '',
      coordinator: baseEvent.coordinator || '',
      fee: '',
      status: 'planned',
      notes: baseEvent.notes || ''
    };
    existing[field] = input.value;
    this.edits.set(uid, existing);
    this.#syncRowSummary(row, baseEvent, existing);
  }

  #syncRowSummary(row, baseEvent, eff) {
    const titleEl = row.querySelector('[data-row-title]');
    if (titleEl) titleEl.textContent = eff.title || baseEvent.title || '';
    const detailsEl = row.querySelector('[data-row-details]');
    if (detailsEl) {
      const details = [CalendarImportCard.formatEventWhen(eff), eff.venue, eff.coordinator].filter(Boolean).join(' · ');
      detailsEl.textContent = `${details}${baseEvent.recurring ? ' · Recurring' : ''}`;
    }
    const feePill = row.querySelector('[data-fee-pill]');
    if (feePill) {
      const parsed = CalendarImportCard.parseOverrideFee(eff.fee);
      if (parsed.ok && parsed.value !== undefined && parsed.value > 0) {
        feePill.textContent = formatMoney(parsed.value);
        feePill.hidden = false;
      } else {
        feePill.hidden = true;
      }
    }
    const noteLine = row.querySelector('[data-note-line]');
    if (noteLine) {
      if (eff.notes && String(eff.notes).trim()) {
        noteLine.textContent = `Notes: ${eff.notes.trim()}`;
        noteLine.hidden = false;
      } else {
        noteLine.hidden = true;
      }
    }
    const editedBadge = row.querySelector('[data-edited-badge]');
    if (editedBadge) editedBadge.hidden = false;
    const sameDateEl = row.querySelector('[data-samedate-line]');
    if (sameDateEl) {
      const sameDate = String(eff.shoot_date || '') === String(baseEvent.shoot_date || '')
        && String(eff.end_date || '') === String(baseEvent.end_date || '');
      sameDateEl.hidden = !sameDate;
    }
  }

  /**
   * One editable row per expense found in the pasted message.
   *
   * The checkbox has its own small label — the row itself is a plain div, so
   * tapping a field never toggles the selection (the same rule the calendar
   * rows follow).
   *
   * @param {object} expense parsed expense (uid, details, expense_date, amount, warnings, raw)
   * @returns {string} HTML
   */
  /**
   * An expense row looks like an entry row: tick, name, a badge and an Edit
   * button, then one muted line with the date and the amount. The editable
   * fields live in a panel that Edit opens.
   */
  static expenseRowHtml(expense) {
    const warnings = Array.isArray(expense.warnings) ? expense.warnings.filter(Boolean) : [];
    const assumedToday = Boolean(expense.assumedToday) || warnings.some((warning) => /using today/i.test(warning));
    const notes = [
      ...warnings.filter((warning) => !/using today/i.test(warning)),
      expense.raw && expense.raw !== expense.details ? `from: ${expense.raw}` : ''
    ].filter(Boolean);
    const uid = escapeHtml(expense.uid);
    const details = escapeHtml(expense.details || '');
    const amount = expense.amount === undefined || expense.amount === null ? '' : String(expense.amount);
    const amountLabel = Number(expense.amount) > 0 ? formatMoney(Number(expense.amount)) : '';
    return `<div class="cal-import-row cal-import-exp-row" data-exp-uid="${uid}">
      <div class="cal-import-row-main">
        <label class="pdf-check">
          <input type="checkbox" class="cal-exp-check" data-exp-uid="${uid}" checked aria-label="Include expense ${details}" />
        </label>
        <div class="cal-import-row-body">
          <div class="cal-import-row-top">
            <b data-exp-title>${details || 'Expense'}</b>
            <span class="cal-import-row-badges">
              <span class="cal-import-badge new" data-exp-badge>New</span>
              <button type="button" class="cal-import-edit-btn" data-exp-edit aria-expanded="false">Edit</button>
            </span>
          </div>
          <div class="cal-import-row-meta">
            <span class="muted small" data-exp-when>${escapeHtml(CalendarImportCard.expenseDateLabel(expense.expense_date))}</span>
            ${assumedToday ? '<span class="cal-exp-today" data-exp-today>today</span>' : ''}
            <span class="cal-import-fee-pill" data-exp-pill title="Amount" ${amountLabel ? '' : 'hidden'}>${amountLabel}</span>
          </div>
          <span class="cal-import-item-note" data-exp-note ${notes.length ? '' : 'hidden'}>${escapeHtml(notes.join(' · '))}</span>
        </div>
      </div>
      <div class="cal-import-edit-panel" data-exp-panel hidden>
        <div class="form-grid cal-import-edit-form">
          <div class="field span-2">
            <label>Details *</label>
            <input type="text" data-exp-field="details" value="${details}" placeholder="What was it for?" maxlength="240" autocomplete="off" />
          </div>
          <div class="field">
            <label>Date *</label>
            <input type="date" data-exp-field="expense_date" value="${escapeHtml(expense.expense_date || '')}" />
          </div>
          <div class="field">
            <label>Amount (₹) *</label>
            <input type="number" min="0.01" step="0.01" inputmode="decimal" data-exp-field="amount" value="${escapeHtml(amount)}" placeholder="0" />
          </div>
        </div>
        <div class="cal-import-edit-foot">
          <button type="button" class="btn btn-primary" data-exp-edit>Done</button>
        </div>
      </div>
    </div>`;
  }

  /** "2026-12-31" -> "31 Dec 2026" for the row's muted line. */
  static expenseDateLabel(ymd) {
    const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return '';
    const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  #renderExpenses(expenses) {
    const block = $('#cal-import-expenses');
    const list = $('#cal-import-expense-list');
    if (!block || !list) return;
    if (!expenses.length) {
      block.hidden = true;
      list.innerHTML = '';
      return;
    }
    block.hidden = false;
    list.innerHTML = expenses.map((expense) => CalendarImportCard.expenseRowHtml(expense)).join('');
    const total = expenses.reduce((sum, expense) => sum + (Number(expense.amount) || 0), 0);
    const summary = $('#cal-import-expense-summary');
    if (summary) {
      summary.textContent = `${expenses.length} ${expenses.length === 1 ? 'expense' : 'expenses'} · ${formatMoney(total)}`;
    }
    this.#syncExpenseButton();
  }

  #syncExpenseButton() {
    const button = $('#btn-cal-import-add-expenses');
    if (!button) return;
    const rows = this.#checkedExpenseRows();
    button.disabled = rows.length === 0 || this.busy;
    button.textContent = rows.length ? `Add ${rows.length} Expense${rows.length === 1 ? '' : 's'}` : 'Add Expenses';
  }

  /** Open or close the editable fields of one expense row. */
  #toggleExpensePanel(button) {
    const row = button.closest('.cal-import-exp-row');
    if (!row) return;
    const panel = row.querySelector('[data-exp-panel]');
    if (!panel) return;
    const open = panel.hidden;
    panel.hidden = !open;
    row.querySelectorAll('[data-exp-edit]').forEach((el) => {
      el.setAttribute('aria-expanded', String(open));
      if (el.classList.contains('cal-import-edit-btn')) el.textContent = open ? 'Done' : 'Edit';
    });
    if (open) {
      const first = panel.querySelector('[data-exp-field]');
      first?.focus?.();
    }
  }

  /** Keep the row's summary line in step with what is typed in its panel. */
  #syncExpenseRow(input) {
    const row = input.closest('.cal-import-exp-row');
    if (!row) return;
    const read = (field) => {
      const el = row.querySelector(`[data-exp-field="${field}"]`);
      return el ? String(el.value ?? '') : '';
    };
    const title = row.querySelector('[data-exp-title]');
    if (title) title.textContent = read('details').trim() || 'Expense';
    const when = row.querySelector('[data-exp-when]');
    if (when) when.textContent = CalendarImportCard.expenseDateLabel(read('expense_date'));
    const pill = row.querySelector('[data-exp-pill]');
    if (pill) {
      const amount = Number(read('amount'));
      const ok = Number.isFinite(amount) && amount > 0;
      pill.textContent = ok ? formatMoney(amount) : '';
      pill.hidden = !ok;
    }
    this.#syncExpenseButton();
    this.#syncApplyCount();
  }

  #checkedExpenseRows() {
    const rows = [];
    // the rows sit in their own block when entries share the sheet, and in the
    // main list when the message carried expenses only
    for (const selector of ['#cal-import-expense-list', '#cal-import-list']) {
      const host = $(selector);
      if (!host || typeof host.querySelectorAll !== 'function') continue;
      for (const input of host.querySelectorAll('input.cal-exp-check:checked')) {
        const row = typeof input.closest === 'function' ? input.closest('.cal-import-exp-row') : null;
        if (row && !rows.includes(row)) rows.push(row);
      }
    }
    return rows;
  }

  /** Only expenses on the table — nothing left to import as an entry. */
  #isExpensesOnly() {
    const actionable = (this.previewState?.events || []).filter(
      (event) => event.status === 'new' || event.status === 'updated'
    );
    return actionable.length === 0;
  }

  /**
   * A veil over the whole sheet while the server works — the rows behind it
   * keep their ticks and cannot be tapped twice.
   */
  #markWorking(label) {
    const modal = $('#cal-import-modal');
    if (!modal || typeof modal.appendChild !== 'function') return;
    this.#clearWorking();
    const veil = document.createElement('div');
    veil.className = 'cal-import-working';
    veil.id = 'cal-import-working';
    veil.setAttribute('role', 'status');
    veil.setAttribute('aria-live', 'polite');
    veil.innerHTML = `<span class="cal-import-spinner" aria-hidden="true"></span><b>${label}</b>`;
    modal.appendChild(veil);
  }

  #clearWorking() {
    const veil = $('#cal-import-working');
    if (veil && typeof veil.remove === 'function') veil.remove();
  }

  /**
   * Save the ticked expenses through the ordinary expense API (so the owner's
   * "viewing as" scope applies), then leave the modal open for the entries in
   * the same message.
   */
  async addExpenses() {
    if (this.busy) return;
    const rows = this.#checkedExpenseRows();
    if (!rows.length) return;
    // expenses on their own leave the sheet when the last one is saved; a
    // mixed message stays open for the entries below
    const expensesOnly = this.#isExpensesOnly();

    const payloads = [];
    for (const row of rows) {
      const details = String(row.querySelector('[data-exp-field="details"]')?.value || '').trim();
      const date = String(row.querySelector('[data-exp-field="expense_date"]')?.value || '').trim();
      const amount = Number(row.querySelector('[data-exp-field="amount"]')?.value);
      if (!details) {
        this.#notifyError('Every expense needs details — or untick it.');
        return;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        this.#notifyError(`Choose a date for "${details}".`);
        return;
      }
      if (!Number.isFinite(amount) || amount <= 0) {
        this.#notifyError(`Enter an amount greater than zero for "${details}".`);
        return;
      }
      payloads.push({ row, payload: { details, expense_date: date, amount } });
    }

    this.#setBusy(true);
    this.#markWorking('Adding…');
    let added = 0;
    let failed = 0;
    try {
      for (const { row, payload } of payloads) {
        try {
          await this.api.createExpense(payload);
          added += 1;
          // the tick stays: unticking rows one by one looked like the app was
          // undoing the selection while it worked
          row.classList.add('is-added');
        } catch {
          failed += 1;
        }
      }
      if (failed) this.#notifyError(`${failed} expense${failed === 1 ? '' : 's'} could not be saved. Try again.`);
      if (!failed) {
        const block = $('#cal-import-expenses');
        if (block) block.hidden = true;
        if (this.previewState) this.previewState.expenses = [];
        if (expensesOnly) {
          await this.#finishAndLeave({
            message: added ? `Added ${added} expense${added === 1 ? '' : 's'}.` : 'No expenses were added.',
            tick: 'Added'
          });
          return;
        }
        if (added) {
          this.#notify(`Added ${added} expense${added === 1 ? '' : 's'}.`);
          if (this.actions && typeof this.actions.dataChanged === 'function') {
            await this.actions.dataChanged({ reloadMeta: false });
          }
        }
      }
    } finally {
      this.#setBusy(false);
      this.#syncExpenseButton();
    }
  }

  #selectedUids() {
    const listEl = $('#cal-import-list');
    if (!listEl) return [];
    return [...listEl.querySelectorAll('input.cal-import-check:checked')].map((el) => el.dataset.uid).filter(Boolean);
  }

  #setAllSelected(checked) {
    const listEl = $('#cal-import-list');
    if (!listEl) return;
    listEl.querySelectorAll('input.cal-import-check').forEach((el) => {
      el.checked = checked;
    });
    this.#syncApplyCount();
  }

  #syncApplyCount() {
    const btn = $('#btn-cal-import-apply');
    if (!btn) return;
    const hasExpenses = (this.previewState?.expenses || []).length > 0;
    if (hasExpenses && this.#isExpensesOnly()) {
      const rows = this.#checkedExpenseRows().length;
      btn.disabled = rows === 0 || this.busy;
      btn.textContent = rows ? `Add ${rows} Expense${rows === 1 ? '' : 's'}` : 'Add Expenses';
      return;
    }
    const count = this.#selectedUids().length;
    btn.disabled = count === 0 || this.busy;
    btn.textContent = count ? `Import Selected (${count})` : 'Import Selected';
  }

  async applySelected() {
    if (this.busy || !this.previewState) return;
    // nothing to import as an entry: the footer button adds the expenses
    if ((this.previewState.expenses || []).length && this.#isExpensesOnly()) {
      return this.addExpenses();
    }
    const selectedUids = this.#selectedUids();
    if (!selectedUids.length) return;

    const overrides = {};
    for (const uid of selectedUids) {
      const edit = this.edits.get(uid);
      if (!edit) continue;
      if (!String(edit.title || '').trim()) {
        this.#notifyError('Event title cannot be empty.');
        return;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(edit.shoot_date || '').trim())) {
        this.#notifyError(`Enter a valid date for "${edit.title}".`);
        return;
      }
      if (edit.end_date && edit.end_date < edit.shoot_date) {
        this.#notifyError(`End date cannot be before start date for "${edit.title}".`);
        return;
      }
      const feeCheck = CalendarImportCard.parseOverrideFee(edit.fee);
      if (!feeCheck.ok) {
        this.#notifyError(`Payment amount for "${edit.title}": ${feeCheck.error}`);
        return;
      }
      overrides[uid] = {
        title: String(edit.title).trim(),
        shoot_date: String(edit.shoot_date).trim(),
        end_date: String(edit.end_date || '').trim(),
        start_time: String(edit.start_time || '').trim(),
        end_time: String(edit.end_time || '').trim(),
        venue: String(edit.venue || '').trim(),
        coordinator: String(edit.coordinator || '').trim(),
        fee: feeCheck.value === undefined ? '' : feeCheck.value,
        status: edit.status === 'completed' ? 'completed' : 'planned',
        notes: String(edit.notes || '').trim()
      };
    }

    this.#setBusy(true);
    this.#syncApplyCount();
    this.#markWorking('Importing…');
    try {
      const payload = {
        selectedUids,
        fromDate: this.previewState.fromDate,
        mode: this.previewState.mode || 'both'
      };
      if (Object.keys(overrides).length) payload.overrides = overrides;
      if (this.previewState.scheduleText) payload.scheduleText = this.previewState.scheduleText;
      else if (this.previewState.icsContent) payload.icsContent = this.previewState.icsContent;
      const result = await this.api.applyCalendarImport(payload);
      this.status = {
        configured: result.configured,
        sourceUrl: result.sourceUrl,
        lastSyncedAt: result.lastSyncedAt,
        lastSummary: result.lastSummary
      };
      this.render(this.status);
      const parts = [];
      if (result.added) parts.push(`${result.added} added`);
      if (result.updated) parts.push(`${result.updated} updated`);
      if ((this.previewState?.expenses || []).length) {
        // a mixed message: the entries are in, but the expenses still need
        // their own tap, so the sheet stays open rather than losing them
        this.#notify(parts.length ? `Calendar imported: ${parts.join(', ')}.` : 'No changes were needed.');
        if (parts.length) this.#clearPastedBox('entries');
        this.#syncApplyCount();
        return;
      }
      await this.#finishAndLeave({
        message: parts.length ? `Calendar imported: ${parts.join(', ')}.` : 'No changes were needed.'
      });
    } catch (error) {
      this.#notifyError(error.message);
    } finally {
      this.#setBusy(false);
      this.#syncApplyCount();
    }
  }

  /**
   * Everything went in: a green tick, then out of the sheet — home when the
   * whole message was read, back to the + popup carrying only the lines that
   * could not be read when some of it was left behind.
   */
  async #finishAndLeave({ message = '', tick = 'Added' } = {}) {
    const leftovers = (this.previewState?.unrecognizedLines || [])
      .map((line) => String(line.text || '').trim())
      .filter(Boolean);
    const mode = this.previewState?.mode || 'both';
    if (message) this.#notify(message);
    const modal = $('#cal-import-modal');
    // a successful save is not a cancel: the chooser must not snap open below
    cancelOverlayClose(modal);

    if (leftovers.length) {
      // Half the message went in: the + popup comes back at once, already
      // holding the leftovers. No tick, no slide-away, nothing waited on.
      this.#clearWorking();
      this.#closePreviewNow();
      if (this.actions && typeof this.actions.reopenPasteChooser === 'function') {
        this.actions.reopenPasteChooser({ mode, text: leftovers.join('\n') });
      }
      // the lists refresh behind the popup, so it never holds the user up
      if (this.actions && typeof this.actions.dataChanged === 'function') this.actions.dataChanged();
      return;
    }

    // everything in the box went in: it starts empty next time + is tapped
    this.#clearPastedBox(mode);
    await this.#showSuccessTick(tick);
    this.closePreview();
    if (this.actions && typeof this.actions.dataChanged === 'function') {
      await this.actions.dataChanged();
    }
    // let the sheet finish sliding away before home appears
    await new Promise((resolve) => setTimeout(resolve, 260));
    if (this.actions && typeof this.actions.goHome === 'function') this.actions.goHome();
  }

  /**
   * Empty the box the message came from — only ever after a full success. A
   * message read from a calendar URL has no box to clear.
   */
  #clearPastedBox(mode = 'both') {
    if (!this.previewState?.scheduleText) return;
    if (this.actions && typeof this.actions.clearPastedBox === 'function') {
      this.actions.clearPastedBox(mode);
    }
  }

  /** Shut the sheet in the same frame, so the next layer can open at once. */
  #closePreviewNow() {
    this.previewToken += 1;
    const modal = $('#cal-import-modal');
    if (modal && !modal.classList.contains('hidden')) closeOverlay(modal, { immediate: true });
  }

  /** A drawn tick, held just long enough to be seen. */
  async #showSuccessTick(label = 'Added') {
    this.#clearWorking();
    const modal = $('#cal-import-modal');
    if (!modal) return;
    const sheet = (modal.querySelector && modal.querySelector('.modal')) || modal;
    if (!sheet || typeof sheet.appendChild !== 'function') return;
    const tick = document.createElement('div');
    tick.className = 'cal-import-success';
    tick.id = 'cal-import-success';
    tick.setAttribute('role', 'status');
    tick.innerHTML =
      '<svg class="cal-import-tick" viewBox="0 0 52 52" aria-hidden="true">' +
      '<circle class="cal-import-tick-ring" cx="26" cy="26" r="23" fill="none"/>' +
      '<path class="cal-import-tick-mark" fill="none" d="M15 27.5l7.5 7.5L37 20"/>' +
      '</svg>' +
      `<b>${label}</b>`;
    sheet.appendChild(tick);
    await new Promise((resolve) => setTimeout(resolve, 780));
    tick.remove();
  }

  /**
   * Show the sheet straight away with a spinner, so tapping "Read pasted
   * message" answers immediately instead of looking like nothing happened.
   */
  #showLoading(title = 'Reading your message…') {
    const modal = $('#cal-import-modal');
    if (!modal) return;
    const titleEl = $('#cal-import-modal-title');
    if (titleEl) titleEl.textContent = title;
    const summary = $('#cal-import-summary');
    if (summary) summary.textContent = 'Just a moment — the rules are checking every line.';
    const selectBar = $('.cal-import-select-bar');
    if (selectBar) selectBar.hidden = true;
    const applyBtn = $('#btn-cal-import-apply');
    if (applyBtn) {
      applyBtn.disabled = true;
      applyBtn.hidden = false;
      applyBtn.textContent = 'Import Selected';
    }
    const expenses = $('#cal-import-expenses');
    if (expenses) expenses.hidden = true;
    const unparsed = $('#cal-import-unparsed');
    if (unparsed) {
      unparsed.hidden = true;
      unparsed.innerHTML = '';
    }
    const list = $('#cal-import-list');
    if (list) {
      list.innerHTML =
        '<div class="cal-import-loading" role="status" aria-live="polite">' +
        '<span class="cal-import-spinner" aria-hidden="true"></span>' +
        '<span>Reading…</span>' +
        '</div>';
    }
    openOverlay(modal);
  }

  closePreview() {
    this.previewToken += 1;
    const modal = $('#cal-import-modal');
    if (modal && !modal.classList.contains('hidden')) closeOverlay(modal);
  }

  #setBusy(busy) {
    this.busy = busy;
    if (!busy) this.#clearWorking();
    for (const id of [
      'btn-cal-import-save',
      'btn-cal-import-pull',
      'btn-cal-import-upload',
      'cal-import-file',
      'btn-cal-import-disconnect'
    ]) {
      const el = $(`#${id}`);
      if (el) el.disabled = busy;
    }
    this.#syncApplyCount();
    // the rows were rendered while the read was still in flight, which left
    // Add Expenses greyed out and inert; now that the wait is over, wake it up
    this.#syncExpenseButton();
  }

  #notify(message) {
    if (this.actions && typeof this.actions.notify === 'function') this.actions.notify(message);
  }

  #notifyError(message) {
    if (this.actions && typeof this.actions.notifyError === 'function') this.actions.notifyError(message);
  }
}

import { $, escapeHtml } from '../core/dom.js';
import { closeOverlay, openOverlay } from '../core/motion.js';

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
    this.previewState = null; // { events, fromDate, sourceUrl }
  }

  mount() {
    if (!$('#calendar-import-card')) return;
    $('#btn-cal-import-save')?.addEventListener('click', () => this.saveSource());
    $('#btn-cal-import-pull')?.addEventListener('click', () => this.pullPreview());
    $('#btn-cal-import-upload')?.addEventListener('click', () => $('#cal-import-file')?.click());
    $('#btn-cal-import-text')?.addEventListener('click', () => this.previewText());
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
    $('#cal-import-list')?.addEventListener('change', (event) => {
      if (event.target && event.target.type === 'checkbox') this.#syncApplyCount();
    });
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
      'Disconnecting removes the saved calendar link. Entries already imported into Income Tracker will stay untouched.',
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
    try {
      // Save automatically if the user edited the URL box before clicking Pull
      const sourceUrl = inputUrl && inputUrl !== (this.status?.sourceUrl || '') ? inputUrl : undefined;
      if (sourceUrl) {
        this.status = await this.api.saveCalendarImport(sourceUrl);
        this.render(this.status);
      }
      const preview = await this.api.previewCalendarImport({ fromDate });
      this.previewState = {
        events: preview.events || [],
        counts: preview.counts || {},
        fromDate,
        icsContent: null,
        scheduleText: null,
        sourceLanguage: null
      };
      this.#renderPreview(this.previewState);
      const modal = $('#cal-import-modal');
      if (modal) openOverlay(modal);
    } catch (error) {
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
    try {
      const icsContent = await file.text();
      if (!icsContent.trim()) {
        throw new Error('The selected .ics file is empty.');
      }
      const preview = await this.api.previewCalendarImport({ icsContent, fromDate });
      this.previewState = {
        events: preview.events || [],
        counts: preview.counts || {},
        fromDate,
        icsContent,
        scheduleText: null,
        sourceLanguage: null
      };
      this.#renderPreview(this.previewState);
      const modal = $('#cal-import-modal');
      if (modal) openOverlay(modal);
    } catch (error) {
      this.#notifyError(error.message);
    } finally {
      this.#setBusy(false);
    }
  }

  async previewText() {
    if (this.busy) return;
    const raw = ($('#cal-import-text')?.value || '').trim();
    if (!raw) {
      this.#notifyError('Paste your WhatsApp or text schedule message first.');
      return;
    }
    const range = $('#cal-import-range')?.value || 'recent30';
    const fromDate = CalendarImportCard.fromDateForRange(range);
    this.#setBusy(true);
    try {
      const preview = await this.api.previewCalendarImport({ scheduleText: raw, fromDate });
      this.previewState = {
        events: preview.events || [],
        counts: preview.counts || {},
        fromDate,
        icsContent: null,
        scheduleText: raw,
        sourceLanguage: preview.sourceLanguage || 'en'
      };
      this.#renderPreview(this.previewState);
      const modal = $('#cal-import-modal');
      if (modal) openOverlay(modal);
    } catch (error) {
      this.#notifyError(error.message);
    } finally {
      this.#setBusy(false);
    }
  }

  #renderPreview({ events, counts, sourceLanguage, scheduleText }) {
    const titleEl = $('#cal-import-modal-title');
    if (titleEl) {
      titleEl.textContent = sourceLanguage === 'bn'
        ? 'Preview Bengali → English Schedule'
        : scheduleText
          ? 'Preview Pasted Schedule'
          : 'Preview Calendar Events';
    }
    const actionable = events.filter((e) => e.status === 'new' || e.status === 'updated');
    const summaryEl = $('#cal-import-summary');
    if (summaryEl) {
      const notes = [];
      if (sourceLanguage === 'bn') notes.push('Converted from Bengali to English');
      const nonDupNew = Math.max(0, (counts.new || 0) - (counts.duplicates || 0));
      if (nonDupNew) notes.push(`${nonDupNew} new`);
      if (counts.duplicates) {
        const dupParts = [];
        if (counts.existingDuplicates) dupParts.push(`${counts.existingDuplicates} already in app`);
        if (counts.fileDuplicates) dupParts.push(`${counts.fileDuplicates} ${this.previewState?.scheduleText ? 'in text' : 'in file'}`);
        notes.push(`${counts.duplicates} duplicate${counts.duplicates === 1 ? '' : 's'}${dupParts.length ? ` (${dupParts.join(', ')})` : ''}`);
      }
      if (counts.updated) notes.push(`${counts.updated} updated`);
      if (counts.unchanged) notes.push(`${counts.unchanged} already synced`);
      if (counts.cancelled) notes.push(`${counts.cancelled} cancelled skipped`);
      if (counts.selfSkipped) notes.push(`${counts.selfSkipped} Income Tracker event${counts.selfSkipped === 1 ? '' : 's'} skipped`);
      if (counts.filteredOld) notes.push(`${counts.filteredOld} older hidden`);
      summaryEl.textContent = notes.length ? notes.join(' · ') : 'No events found in this calendar.';
    }

    const listEl = $('#cal-import-list');
    if (!listEl) return;
    if (!actionable.length) {
      listEl.innerHTML = `<p class="cal-import-empty muted small">Everything in this range is already up to date. Nothing new to import.</p>`;
      this.#syncApplyCount();
      return;
    }

    listEl.innerHTML = actionable
      .map((event) => {
        const isFileDup = event.possibleDuplicate && event.duplicateSource === 'file';
        const isTextSource = Boolean(this.previewState?.scheduleText);
        const checked = event.status === 'updated' || (event.status === 'new' && !event.possibleDuplicate);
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
        const details = [CalendarImportCard.formatEventWhen(event), event.venue].filter(Boolean).join(' · ');
        const noteLine = event.notes
          ? `<span class="cal-import-item-note">Notes: ${escapeHtml(event.notes)}</span>`
          : '';
        const origLine = event.originalText
          ? `<span class="cal-import-orig-note">From Bengali: ${escapeHtml(event.originalText)}</span>`
          : '';
        let dupNote = '';
        if (event.possibleDuplicate) {
          const prefix = isFileDup ? 'Matches another entry in this import' : 'Matches existing entry';
          const matchedTitle = event.duplicateMatchTitle ? `: “${escapeHtml(event.duplicateMatchTitle)}”` : '';
          const reason = event.duplicateReason ? ` — ${escapeHtml(event.duplicateReason)}` : '';
          dupNote = `<span class="cal-import-dup-note${isFileDup ? ' is-file' : ''}">${prefix}${matchedTitle}${reason}</span>`;
        }
        return `
          <label class="cal-import-row${event.possibleDuplicate ? ' is-dup' : ''}">
            <span class="pdf-check">
              <input type="checkbox" data-uid="${escapeHtml(event.uid)}" ${checked ? 'checked' : ''} />
            </span>
            <span class="cal-import-row-body">
              <span class="cal-import-row-top">
                <b>${escapeHtml(event.title)}</b>
                <span class="cal-import-badge ${badgeClass}">${badgeLabel}</span>
              </span>
              <span class="muted small">${escapeHtml(details)}${event.recurring ? ' · Recurring' : ''}</span>
              ${noteLine}
              ${origLine}
              ${dupNote}
            </span>
          </label>
        `;
      })
      .join('');
    this.#syncApplyCount();
  }

  #selectedUids() {
    const listEl = $('#cal-import-list');
    if (!listEl) return [];
    return [...listEl.querySelectorAll('input[type="checkbox"]:checked')].map((el) => el.dataset.uid).filter(Boolean);
  }

  #setAllSelected(checked) {
    const listEl = $('#cal-import-list');
    if (!listEl) return;
    listEl.querySelectorAll('input[type="checkbox"]').forEach((el) => {
      el.checked = checked;
    });
    this.#syncApplyCount();
  }

  #syncApplyCount() {
    const btn = $('#btn-cal-import-apply');
    if (!btn) return;
    const count = this.#selectedUids().length;
    btn.disabled = count === 0 || this.busy;
    btn.textContent = count ? `Import Selected (${count})` : 'Import Selected';
  }

  async applySelected() {
    if (this.busy || !this.previewState) return;
    const selectedUids = this.#selectedUids();
    if (!selectedUids.length) return;
    this.#setBusy(true);
    this.#syncApplyCount();
    try {
      const payload = {
        selectedUids,
        fromDate: this.previewState.fromDate
      };
      if (this.previewState.scheduleText) payload.scheduleText = this.previewState.scheduleText;
      else if (this.previewState.icsContent) payload.icsContent = this.previewState.icsContent;
      const result = await this.api.applyCalendarImport(payload);
      if (this.previewState.scheduleText) {
        const textEl = $('#cal-import-text');
        if (textEl) textEl.value = '';
      }
      this.status = {
        configured: result.configured,
        sourceUrl: result.sourceUrl,
        lastSyncedAt: result.lastSyncedAt,
        lastSummary: result.lastSummary
      };
      this.render(this.status);
      this.closePreview();
      const parts = [];
      if (result.added) parts.push(`${result.added} added`);
      if (result.updated) parts.push(`${result.updated} updated`);
      this.#notify(parts.length ? `Calendar imported: ${parts.join(', ')}.` : 'No changes were needed.');
      if (this.actions && typeof this.actions.dataChanged === 'function') {
        await this.actions.dataChanged();
      }
    } catch (error) {
      this.#notifyError(error.message);
    } finally {
      this.#setBusy(false);
      this.#syncApplyCount();
    }
  }

  closePreview() {
    const modal = $('#cal-import-modal');
    if (modal && !modal.classList.contains('hidden')) closeOverlay(modal);
  }

  #setBusy(busy) {
    this.busy = busy;
    for (const id of [
      'btn-cal-import-save',
      'btn-cal-import-pull',
      'btn-cal-import-upload',
      'cal-import-file',
      'cal-import-text',
      'btn-cal-import-text',
      'btn-cal-import-disconnect'
    ]) {
      const el = $(`#${id}`);
      if (el) el.disabled = busy;
    }
  }

  #notify(message) {
    if (this.actions && typeof this.actions.notify === 'function') this.actions.notify(message);
  }

  #notifyError(message) {
    if (this.actions && typeof this.actions.notifyError === 'function') this.actions.notifyError(message);
  }
}

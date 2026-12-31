/**
 * Browser composition root.
 *
 * Builds every collaborator once, hands each view the few things it needs, and
 * owns the only pieces of cross-view logic: which tab is showing, which filters
 * belong to it, and what "refresh" means. Views never import each other — they
 * report to the `actions` mediator defined here.
 */

import { $, $$, escapeHtml } from './core/dom.js';
import { Store } from './core/store.js';
import { ThemeController } from './core/theme.js';
import { ApiClient } from './data/api-client.js';
import { ShootingTrackerApi } from './data/shooting-tracker-api.js';
import { FilterCriteria } from './domain/filter-criteria.js';
import { buildExportCsv, downloadText } from './domain/csv-export.js';
import { buildExportIcs } from './domain/ics-export.js';
import {
  buildSchedulePdf,
  downloadBytes,
  formatAyLabel,
  formatFyLabel,
  fyStartYearForDate,
  resolveScheduleRange
} from './domain/schedule-pdf.js';
import { buildTaxReportPdf } from './domain/tax-report-pdf.js';
import { dayKey } from './core/format.js';
import { lockZoom } from './core/zoom-lock.js';
import { Toaster } from './ui/toaster.js';
import { ConfirmDialog } from './ui/confirm-dialog.js';
import { DatabaseStatus } from './ui/database-status.js';
import { FilterBar } from './ui/filter-bar.js';
import { DashboardView } from './ui/dashboard-view.js';
import { CalendarView } from './ui/calendar-view.js';
import { ShootsView } from './ui/shoots-view.js';
import { ShootDrawer } from './ui/shoot-drawer.js';
import { ShootForm } from './ui/shoot-form.js';
import { AccessView } from './ui/access-view.js';
import { ProfileView } from './ui/profile-view.js';
import { CalendarImportCard } from './ui/calendar-import-card.js';
import { ExpensesView } from './ui/expenses-view.js';
import { EntryChooser } from './ui/entry-chooser.js';
import { PullToRefresh } from './ui/pull-to-refresh.js';
import { CustomSelectManager } from './ui/custom-select.js';
import { SiteTour } from './ui/tour.js';

/** The destinations the filter bar applies to; the others hide it. */
const FILTERED_VIEWS = new Set(['dashboard', 'shoots']);

/** The owner's "viewing" choice survives reloads, per browser. */
const VIEWING_STORAGE_KEY = 'shootingtracker-viewing-as';

/** Preserves view, PDF selections and scroll position if viewing a PDF reloads the tab. */
const RETURN_STATE_STORAGE_KEY = 'shootingtracker-return-state';
const RETURN_STATE_TTL_MS = 10 * 60 * 1000;

class Application {
  #hasPendingReturnState = false;
  #pendingReturnClearTimer = null;

  constructor() {
    this.store = new Store({
      view: 'dashboard',
      user: null,
      users: [], // the allow-list; loaded for owners (viewing selector)
      viewingAs: null, // whose data an owner is currently viewing (email or null)
      meta: { statuses: [], coordinators: [], clients: [], types: [], months: [] },
      filters: FilterCriteria.empty(),
      shootsFiltersOpen: false,
      dbOk: null
    });

    this.toaster = new Toaster();
    this.pdfPeriod = 'month';
    this.confirmDialog = new ConfirmDialog();
    const confirm = (...args) => this.confirmDialog.ask(...args);
    this.theme = new ThemeController();
    this.api = new ShootingTrackerApi({
      client: new ApiClient({ onUnauthorized: () => window.location.replace('/') })
    });

    // The mediator: what a view can ask the application to do.
    const actions = {
      openShoot: (id) => this.drawer.showShoot(id),
      openDay: (dateKey, shoots) => this.drawer.showDay(dateKey, shoots),
      // while an owner views a member's data these writes are filed under
      // that member's account (the server resolves it); for everyone else
      // they land on their own data as always
      newShoot: (dateKey) => this.shootForm.open(null, dateKey),
      newExpense: (dateKey) => this.expenses.openCreate(dateKey),
      // the + popup takes a pasted chat message (expenses, schedule, or both)
      // and opens the same preview the Profile card uses
      previewPastedMessage: (rawText, mode) => this.calendarImport.previewRawText(rawText, { mode }),
      // after an import: home when it all went in, or the + popup carrying the
      // lines that could not be read
      reopenPasteChooser: ({ mode, text } = {}) =>
        this.entryChooser.openWith(mode === 'expenses' ? 'expense' : 'shoot', text),
      // an added message leaves its box empty for the next + tap
      clearPastedBox: (mode) => this.entryChooser.clearRead(mode),
      goHome: () => this.setView('dashboard'),
      editShoot: (shoot) => this.shootForm.open(shoot),
      // the entry point does not exist in a member's app, and the modal's own
      // open() re-checks the role — belt and braces
      openAccess: () => this.access.open(),
      setViewingAs: (email) => this.#applyViewing(email),
      dataChanged: (options) => this.dataChanged(options),
      showShootsFiltered: (extra) => this.showShootsFiltered(extra),
      resetFilters: () => this.resetShootsFilters(),
      toggleFilters: () => this.toggleShootsFilters(),
      clearFilters: () => this.filterBar.clear(),
      notify: (message) => this.toaster.success(message),
      notifyError: (message) => this.toaster.error(message)
    };
    this.actions = actions;

    this.filterBar = new FilterBar({ onChange: () => this.refresh() });
    const confirmPayment = (...args) => this.confirmDialog.askAmount(...args);
    this.dashboard = new DashboardView({ api: this.api, actions, confirmPayment });
    this.calendar = new CalendarView({ api: this.api, actions });
    this.shoots = new ShootsView({ api: this.api, actions, confirm });
    this.drawer = new ShootDrawer({ api: this.api, actions, confirm });
    this.shootForm = new ShootForm({ api: this.api, actions });
    this.access = new AccessView({ api: this.api, store: this.store, actions, confirm });
    this.profile = new ProfileView({ api: this.api, actions, confirm });
    this.calendarImport = new CalendarImportCard({ api: this.api, actions, confirm });
    this.expenses = new ExpensesView({ api: this.api, actions, confirm });
    this.entryChooser = new EntryChooser({ actions });
    this.dbStatus = new DatabaseStatus({ api: this.api, store: this.store });
    this.customSelects = new CustomSelectManager();
    this.pullToRefresh = new PullToRefresh({
      onRefresh: async () => {
        await Promise.all([this.dbStatus.poll(), this.dataChanged()]);
      }
    });

    /** view id → the object that knows how to load it */
    this.loaders = {
      dashboard: () => this.dashboard.load(this.store.get().filters),
      shoots: () => this.shoots.load(this.store.get().filters),
      calendar: () => this.calendar.load(),
      expenses: () => this.expenses.load(),
      profile: async () => {
        const { user, users, viewingAs } = this.store.get();
        this.profile.render(user, users, viewingAs);
        this.calendarImport.renderContext(user, users, viewingAs);
        await Promise.all([this.profile.loadCalendarFeed(), this.calendarImport.load()]);
      }
    };
  }

  /* ---------------- wiring ---------------- */

  mount() {
    this.confirmDialog.mount();
    this.theme.start();
    this.theme.onChange((theme) => this.#applyThemeChrome(theme));
    this.#applyThemeChrome(this.theme.current);
    $('#btn-theme').addEventListener('click', () => this.theme.toggle());

    [this.filterBar, this.dashboard, this.calendar, this.shoots, this.drawer, this.shootForm, this.access, this.profile, this.calendarImport, this.expenses, this.entryChooser, this.pullToRefresh, this.customSelects].forEach(
      (component) => component.mount()
    );

    $$('.tab[data-view]').forEach((tab) => tab.addEventListener('click', () => this.setView(tab.dataset.view)));
    $('#btn-export').addEventListener('click', () => this.exportCsv());
    $('#btn-export-ics').addEventListener('click', () => this.exportIcs());
    this.#mountPdfControls();
    // one scale only — see core/zoom-lock.js for why the meta tag is not enough
    this.unlockZoom = lockZoom();
    $('#viewing-banner-back')?.addEventListener('click', () => this.#applyViewing(null));
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || this.customSelects.isOpen() || !$('#confirm-modal').classList.contains('hidden')) return;
      // Escape over the preview hands control back to the + popup with its
      // text; Escape over the + popup itself abandons the draft
      const previewWasOpen = !$('#cal-import-modal').classList.contains('hidden');
      this.shootForm.close();
      this.drawer.close();
      this.access.close();
      this.calendarImport.closePreview();
      this.expenses.close();
      if (previewWasOpen) this.entryChooser.close();
      else this.entryChooser.dismiss();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        clearTimeout(this.#pendingReturnClearTimer);
      } else if (document.visibilityState === 'visible') {
        this.#scheduleClearReturnState(1500);
      }
    });
    window.addEventListener('pagehide', () => clearTimeout(this.#pendingReturnClearTimer));
  }

  async start() {
    this.mount();
    // the splash is capped: 1.2s on screen + a 0.3s fade = 1.5s, whatever the
    // network is doing. It still leaves earlier, the moment the data is in.
    setTimeout(() => this.#hideLoader(), 1200);

    let user;
    try {
      user = await this.api.currentUser();
    } catch {
      this.#hideLoader();
      return; // the API client already redirected to the sign-in page
    }
    this.store.update({ user });
    await this.#setupViewing(user);
    this.profile.render(user, this.store.get().users, this.store.get().viewingAs);

    this.dbStatus.start();
    await this.loadMeta();
    const returnState = this.#consumeReturnState();
    if (returnState) {
      if (returnState.pdf) this.#applyPdfState(returnState.pdf);
      const savedFilters = returnState.filters ? new FilterCriteria(returnState.filters) : null;
      await this.setView(returnState.view || 'dashboard', { filters: savedFilters, preserveScroll: true });
      this.#hideLoader();
      this.#restoreScroll(returnState.scrollY);
    } else {
      await this.setView('dashboard');
      this.#hideLoader();
    }

    // a brand-new account (created moments ago via the consent form) gets the
    // website tour on this, their very first login
    this.#maybeStartTour(user);
  }

  /* ---------------- owner "viewing" mode ---------------- */

  /**
   * Owners can look at any account's data, chosen in the profile tab;
   * members always see their own. The choice is restored from storage, but
   * only while the account still exists — the server would reject it anyway.
   */
  async #setupViewing(user) {
    if (!user || user.role !== 'owner') {
      this.api.setViewingAs(null);
      this.#syncViewingChrome();
      return;
    }
    let users = [];
    try {
      users = await this.api.listUsers();
    } catch {
      users = []; // the status pill reports the outage
    }
    this.store.update({ users });

    const saved = this.#readSavedViewing();
    const stillKnown = saved && users.some((entry) => entry.email.toLowerCase() === String(saved).toLowerCase());
    this.#applyViewing(stillKnown ? saved : null);
  }

  #readSavedViewing() {
    try {
      return localStorage.getItem(VIEWING_STORAGE_KEY) || null;
    } catch {
      return null; // storage blocked (private mode) — start with one's own data
    }
  }

  /**
   * Switch whose data the owner is viewing (null = their own), remember it,
   * and reload the reference data and whatever is on screen.
   */
  async #applyViewing(email) {
    const { user, users } = this.store.get();
    const match = email && users.find((entry) => entry.email.toLowerCase() === String(email).toLowerCase());
    // Choosing one's own account is the same as choosing nobody: own data is
    // the default, and the "Back to my data" banner never belongs to it.
    const isSelf = match && String(match.email).toLowerCase() === String((user && user.email) || '').toLowerCase();
    const viewingAs = match && !isSelf ? match.email : null;

    this.store.update({ viewingAs });
    this.api.setViewingAs(viewingAs);
    try {
      if (viewingAs) localStorage.setItem(VIEWING_STORAGE_KEY, viewingAs);
      else localStorage.removeItem(VIEWING_STORAGE_KEY);
    } catch {
      /* the choice simply will not survive a reload */
    }
    this.#syncViewingChrome();
    this.profile.render(user, users, viewingAs);
    await this.loadMeta();
    await this.refresh(false);
  }

  /**
   * The "whose data is on screen" banner. It is visible exactly while an
   * owner looks at another account — never for members, never for one's own
   * data — and it always names the account currently on screen.
   */
  #syncViewingChrome() {
    const { user, users, viewingAs } = this.store.get();
    const other = Boolean(
      user && user.role === 'owner' && viewingAs && viewingAs.toLowerCase() !== String(user.email).toLowerCase()
    );

    const banner = $('#viewing-banner');
    if (!banner) return;
    if (!other) {
      banner.hidden = true;
      return;
    }
    const target = (users || []).find((entry) => entry.email.toLowerCase() === String(viewingAs).toLowerCase());
    const name = (target && (target.name || target.email)) || viewingAs;
    $('#viewing-banner-text').innerHTML = `<b>Viewing ${escapeHtml(name)}'s data</b>`;
    banner.hidden = false;
  }

  /* ---------------- first-login tour ---------------- */

  #maybeStartTour(user) {
    if (!user || user.tour_completed) return;
    this.tour = new SiteTour({
      onComplete: () => this.#finishTour('You are all set — happy shooting!'),
      onSkip: () => this.#finishTour()
    });
    this.tour.start();
  }

  /** Remember the tour was seen, locally and on the server. */
  async #finishTour(message) {
    const user = this.store.get().user;
    if (user) this.store.update({ user: { ...user, tour_completed: true } });
    try {
      await this.api.markTourCompleted();
    } catch {
      /* the flag will simply be saved on the next visit */
    }
    if (message) this.toaster.success(message);
  }

  /** Fade the boot splash out, then take it out of the document entirely. */
  #hideLoader() {
    const loader = $('#app-loader');
    if (!loader || document.body.classList.contains('app-ready')) return;
    document.body.classList.add('app-ready');
    setTimeout(() => loader.remove(), 320); // once the fade is done
  }

  /* ---------------- shared data ---------------- */

  async loadMeta() {
    let meta;
    try {
      meta = await this.api.meta();
    } catch {
      return; // the status pill already reports the outage
    }
    this.store.update({ meta });
    this.filterBar.populate(meta);
    this.shootForm.populate(meta);
    this.calendar.populate(meta);
    this.calendarImport.populate(meta);
    this.#populatePdfPickers(meta);
  }

  /** Something was created, edited or deleted: reload reference data and the view. */
  async dataChanged({ reloadMeta = true } = {}) {
    if (reloadMeta) await this.loadMeta();
    return this.refresh(false);
  }

  /* ---------------- routing ---------------- */

  /**
   * Show a destination. Every visit starts from scratch — no filters, no
   * expanded groups and no leftover month from last time — unless the caller
   * passes criteria on purpose (a dashboard tile drilling into Shoots).
   *
   * @param {string} view
   * @param {{ filters?: import('./domain/filter-criteria.js').FilterCriteria | null, preserveScroll?: boolean }} [options]
   */
  setView(view, { filters = null, preserveScroll = false } = {}) {
    this.store.update({ view, shootsFiltersOpen: view === 'shoots' && Boolean(filters) });
    $$('.tab').forEach((tab) => tab.classList.toggle('active', tab.dataset.view === view));
    $$('.view').forEach((section) => section.classList.toggle('hidden', section.id !== `view-${view}`));

    // every month group open only when a tile asked for a specific slice
    this.shoots.setExpandAll(Boolean(filters));
    if (view === 'calendar') this.calendar.resetToToday();

    if (!preserveScroll) window.scrollTo(0, 0); // a fresh tab starts at the top, not where the last one was
    this.filterBar.write(filters || FilterCriteria.empty());
    this.filterBar.setContext(view);
    this.#syncFilterVisibility(view);
    this.store.update({ filters: this.filterBar.read() });
    return this.refresh(false);
  }

  /** The filter bar belongs to the dashboard, and to Shoots when asked for. */
  #syncFilterVisibility(view = this.store.get().view) {
    const open = this.store.get().shootsFiltersOpen;
    const shown = view === 'dashboard' || (view === 'shoots' && open);
    this.filterBar.setVisible(FILTERED_VIEWS.has(view) && shown);
    const toggle = $('#btn-shoots-filter');
    if (toggle) {
      toggle.setAttribute('aria-expanded', String(open));
      toggle.classList.toggle('active', open);
    }
  }

  /** @param {boolean} reRead read the controls again (false when we just wrote them) */
  refresh(reRead = true) {
    if (reRead) this.store.update({ filters: this.filterBar.read() });
    this.#syncPdfLabels();
    const load = this.loaders[this.store.get().view];
    if (!load) return Promise.resolve();
    return load().catch((error) => this.toaster.error(`${this.store.get().view}: ${error.message}`));
  }

  /* ---------------- shoots tab helpers ---------------- */

  /** A dashboard tile was clicked: open the Shoots tab already filtered. */
  showShootsFiltered(extra) {
    const current = this.store.get().filters;
    this.setView('shoots', {
      filters: new FilterCriteria({ month: current.month, coordinator: current.coordinator, ...extra })
    });
  }

  toggleShootsFilters() {
    this.store.update({ shootsFiltersOpen: !this.store.get().shootsFiltersOpen });
    this.#syncFilterVisibility();
    this.store.update({ filters: this.filterBar.read() });
  }

  resetShootsFilters() {
    const empty = FilterCriteria.empty();
    this.filterBar.write(empty);
    this.store.update({ filters: empty });
    this.shoots.syncResetButton(empty);
    this.refresh(false);
    this.toaster.success('Showing all shoots');
  }

  /* ---------------- export ---------------- */

  async exportCsv() {
    try {
      const rows = await this.api.exportShoots();
      if (!rows.length) {
        this.toaster.error('Nothing to export yet — add some shoots first');
        return;
      }
      downloadText(`ShootingTracker-Export-${this.#earliestYear(rows)}.csv`, buildExportCsv(rows));
      this.toaster.success(`Exported ${rows.length} entries with full migration details`);
    } catch (error) {
      this.toaster.error('Export failed: ' + error.message);
    }
  }

  /** The same shoots as a calendar file, for Google Calendar and friends. */
  async exportIcs() {
    try {
      const rows = await this.api.listShoots('');
      if (!rows.length) {
        this.toaster.error('Nothing to export yet — add some shoots first');
        return;
      }
      downloadText(
        `Shooting-Calendar-${this.#earliestYear(rows)}.ics`,
        buildExportIcs(rows),
        'text/calendar;charset=utf-8'
      );
      this.toaster.success(`Exported ${rows.length} shoots as a calendar file`);
    } catch (error) {
      this.toaster.error('Export failed: ' + error.message);
    }
  }

  #mountPdfControls() {
    const typeButtons = $$('.pdf-type-btn[data-pdf-type]');
    if (!typeButtons.length) return;
    typeButtons.forEach((button) => {
      button.addEventListener('click', () => {
        this.#selectPdfPeriod(button.dataset.pdfType);
        this.#syncPdfLabels();
      });
    });

    $$('[data-pdf-week]').forEach((button) => {
      button.addEventListener('click', () => {
        const input = $('#pdf-week-date');
        if (!input) return;
        const base = new Date();
        if (button.dataset.pdfWeek === 'next') base.setDate(base.getDate() + 7);
        input.value = dayKey(base);
        this.#syncPdfLabels();
      });
    });

    ['#pdf-week-date', '#pdf-month', '#pdf-year', '#pdf-tax-year', '#pdf-from', '#pdf-to', '#pdf-exclude-private'].forEach((selector) => {
      $(selector)?.addEventListener('change', () => this.#syncPdfLabels());
    });

    const downloadBtn = $('#btn-pdf-download');
    if (downloadBtn) {
      downloadBtn.addEventListener('click', () => this.exportSchedulePdf(downloadBtn));
    }
  }

  #selectPdfPeriod(period) {
    const typeButtons = $$('.pdf-type-btn[data-pdf-type]');
    if (!typeButtons.length) return;
    const valid = typeButtons.some((item) => item.dataset.pdfType === period);
    this.pdfPeriod = valid ? period : 'month';
    typeButtons.forEach((item) => {
      const active = item.dataset.pdfType === this.pdfPeriod;
      item.classList.toggle('active', active);
      item.setAttribute('aria-pressed', String(active));
    });
    $$('[data-pdf-panel]').forEach((panel) => {
      panel.classList.toggle('hidden', panel.dataset.pdfPanel !== this.pdfPeriod);
    });
  }

  #applyPdfState(pdf) {
    if (!pdf || typeof pdf !== 'object') return;
    this.#selectPdfPeriod(pdf.period);
    if (pdf.weekDate && $('#pdf-week-date')) $('#pdf-week-date').value = pdf.weekDate;
    if (pdf.month && $('#pdf-month')) $('#pdf-month').value = pdf.month;
    if (pdf.year && $('#pdf-year')?.querySelector(`option[value="${pdf.year}"]`)) {
      $('#pdf-year').value = pdf.year;
    }
    if (pdf.taxYear && $('#pdf-tax-year')?.querySelector(`option[value="${pdf.taxYear}"]`)) {
      $('#pdf-tax-year').value = pdf.taxYear;
    }
    if (pdf.from && $('#pdf-from')) $('#pdf-from').value = pdf.from;
    if (pdf.to && $('#pdf-to')) $('#pdf-to').value = pdf.to;
    if ($('#pdf-exclude-private')) $('#pdf-exclude-private').checked = Boolean(pdf.excludePrivate);
    this.#syncPdfLabels();
  }

  #saveReturnState(state) {
    clearTimeout(this.#pendingReturnClearTimer);
    this.#hasPendingReturnState = true;
    try {
      sessionStorage.setItem(RETURN_STATE_STORAGE_KEY, JSON.stringify({ ...state, ts: Date.now() }));
    } catch {
      /* storage blocked — download still works normally */
    }
    this.#scheduleClearReturnState(10000);
  }

  #consumeReturnState() {
    let raw = null;
    try {
      raw = sessionStorage.getItem(RETURN_STATE_STORAGE_KEY);
      sessionStorage.removeItem(RETURN_STATE_STORAGE_KEY);
    } catch {
      return null;
    }
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      if (Date.now() - Number(parsed.ts || 0) > RETURN_STATE_TTL_MS) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  #scheduleClearReturnState(delayMs = 1500) {
    if (!this.#hasPendingReturnState) return;
    clearTimeout(this.#pendingReturnClearTimer);
    this.#pendingReturnClearTimer = setTimeout(() => {
      this.#hasPendingReturnState = false;
      try {
        sessionStorage.removeItem(RETURN_STATE_STORAGE_KEY);
      } catch {
        /* ignore */
      }
    }, delayMs);
  }

  #restoreScroll(scrollY) {
    const target = Number(scrollY);
    const apply = () => {
      if (Number.isFinite(target) && target > 0) {
        window.scrollTo({ top: target, left: 0, behavior: 'auto' });
      } else {
        document.querySelector('.pdf-export-card')?.scrollIntoView({ behavior: 'auto', block: 'center' });
      }
    };
    requestAnimationFrame(() => requestAnimationFrame(apply));
    setTimeout(apply, 100);
  }

  #populatePdfPickers(meta) {
    const today = dayKey(new Date());
    const [ty, tm] = today.split('-').map(Number);

    const weekInput = $('#pdf-week-date');
    if (weekInput && !weekInput.value) weekInput.value = today;

    const monthInput = $('#pdf-month');
    if (monthInput && !monthInput.value) monthInput.value = today.slice(0, 7);

    const fromInput = $('#pdf-from');
    const toInput = $('#pdf-to');
    if (fromInput && !fromInput.value) fromInput.value = `${today.slice(0, 7)}-01`;
    if (toInput && !toInput.value) {
      const lastDay = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
      toInput.value = `${today.slice(0, 7)}-${String(lastDay).padStart(2, '0')}`;
    }

    const yearSelect = $('#pdf-year');
    if (yearSelect) {
      const years = new Set(((meta && meta.months) || []).map((ym) => +String(ym).slice(0, 4)).filter(Boolean));
      years.add(ty);
      const minYear = Math.min(...years) - 1;
      const maxYear = Math.max(...years) + 1;
      const keep = yearSelect.value || String(ty);
      yearSelect.innerHTML = '';
      for (let year = minYear; year <= maxYear; year += 1) {
        yearSelect.innerHTML += `<option value="${year}">${year}</option>`;
      }
      yearSelect.value = yearSelect.querySelector(`option[value="${keep}"]`) ? keep : String(ty);
    }

    const taxYearSelect = $('#pdf-tax-year');
    if (taxYearSelect) {
      const currentFy = fyStartYearForDate(today);
      const fyYears = new Set(((meta && meta.months) || []).map((ym) => fyStartYearForDate(ym)).filter(Boolean));
      fyYears.add(currentFy);
      fyYears.add(currentFy - 1);
      const minFy = Math.min(...fyYears);
      const maxFy = Math.max(...fyYears);
      const keepFy = taxYearSelect.value || String(currentFy);
      taxYearSelect.innerHTML = '';
      for (let fy = minFy; fy <= maxFy; fy += 1) {
        taxYearSelect.innerHTML += `<option value="${fy}">${formatFyLabel(fy)} (${formatAyLabel(fy)})</option>`;
      }
      taxYearSelect.value = taxYearSelect.querySelector(`option[value="${keepFy}"]`) ? keepFy : String(currentFy);
    }

    this.#syncPdfLabels();
  }

  #accountHolderName() {
    const { user, users = [], viewingAs } = this.store.get();
    if (viewingAs) {
      const target = users.find((entry) => String(entry.email).toLowerCase() === String(viewingAs).toLowerCase());
      return (target && (target.name || target.email)) || viewingAs;
    }
    return (user && (user.name || user.email)) || '';
  }

  #accountHolderEmail() {
    const { user, users = [], viewingAs } = this.store.get();
    if (viewingAs) {
      const target = users.find((entry) => String(entry.email).toLowerCase() === String(viewingAs).toLowerCase());
      return (target && target.email) || viewingAs;
    }
    return (user && user.email) || '';
  }

  /** Download a formatted A4 PDF schedule or Tax Year (ITR) report matching the selected controls. */
  async exportSchedulePdf(button) {
    button?.blur?.();
    if (button) button.disabled = true;
    try {
      const today = dayKey(new Date());
      const filters = this.store.get().filters || FilterCriteria.empty();
      const isTaxReport = this.pdfPeriod === 'tax-year';
      const excludePrivate = !isTaxReport && Boolean($('#pdf-exclude-private')?.checked);
      const weekDate = $('#pdf-week-date')?.value || today;
      const selectedMonth = $('#pdf-month')?.value || filters.month || today.slice(0, 7);
      const selectedYear = $('#pdf-year')?.value || today.slice(0, 4);
      const taxYear = $('#pdf-tax-year')?.value || String(fyStartYearForDate(today));
      const fromDate = $('#pdf-from')?.value || '';
      const toDate = $('#pdf-to')?.value || '';
      const range = resolveScheduleRange(this.pdfPeriod, {
        today,
        weekDate,
        selectedMonth,
        selectedYear,
        taxYear,
        fromDate,
        toDate,
        excludePrivate
      });

      const accountHolder = this.#accountHolderName();
      const accountEmail = this.#accountHolderEmail();
      let pdfBytes;
      let successMessage;

      if (isTaxReport) {
        const allShoots = await this.api.exportShoots();
        pdfBytes = buildTaxReportPdf(allShoots, { range, today, accountHolder, accountEmail });
        successMessage = `Downloaded ${range.fyLabel} Tax Report PDF`;
      } else {
        const params = new URLSearchParams();
        if (range.from) params.set('from', range.from);
        if (range.to) params.set('to', range.to);
        for (const key of ['coordinator', 'client', 'status', 'paymentStatus', 'type', 'q']) {
          if (filters[key]) params.set(key, filters[key]);
        }

        const rows = await this.api.listShoots(params.toString());
        if (!rows.length) {
          this.toaster.info(`No entries found for ${range.title.toLowerCase()}`);
          return;
        }

        const filterSummary = this.#buildPdfFilterSummary(filters, { excludePrivate });
        pdfBytes = buildSchedulePdf(rows, { range, today, accountHolder, filterSummary, excludePrivate });
        successMessage = `Downloaded ${range.title} PDF (${rows.length} ${rows.length === 1 ? 'entry' : 'entries'})`;
      }

      this.#saveReturnState({
        view: this.store.get().view || 'dashboard',
        scrollY: window.scrollY || document.documentElement?.scrollTop || 0,
        pdf: {
          period: this.pdfPeriod,
          weekDate: $('#pdf-week-date')?.value || '',
          month: $('#pdf-month')?.value || '',
          year: $('#pdf-year')?.value || '',
          taxYear: $('#pdf-tax-year')?.value || '',
          from: fromDate,
          to: toDate,
          excludePrivate: Boolean($('#pdf-exclude-private')?.checked)
        },
        filters: {
          month: filters.month || '',
          coordinator: filters.coordinator || ''
        }
      });
      downloadBytes(range.filename, pdfBytes, 'application/pdf');
      this.toaster.success(successMessage);
    } catch (error) {
      this.toaster.error('PDF export failed: ' + error.message);
    } finally {
      if (button) button.disabled = false;
    }
  }

  #syncPdfLabels() {
    const scopeNote = $('#pdf-scope-note');
    const isTaxReport = this.pdfPeriod === 'tax-year';
    const excludeInput = $('#pdf-exclude-private');
    const excludeWrap = $('#pdf-exclude-wrap');
    if (excludeInput) excludeInput.disabled = isTaxReport;
    if (excludeWrap) excludeWrap.classList.toggle('is-disabled', isTaxReport);

    const downloadLabel = $('#btn-pdf-download-label');
    if (downloadLabel) {
      downloadLabel.textContent = isTaxReport ? 'Download Tax Report PDF' : 'Download PDF';
    }

    if (!scopeNote) return;
    try {
      const today = dayKey(new Date());
      const range = resolveScheduleRange(this.pdfPeriod, {
        today,
        weekDate: $('#pdf-week-date')?.value || today,
        selectedMonth: $('#pdf-month')?.value || today.slice(0, 7),
        selectedYear: $('#pdf-year')?.value || today.slice(0, 4),
        taxYear: $('#pdf-tax-year')?.value || String(fyStartYearForDate(today)),
        fromDate: $('#pdf-from')?.value || '',
        toDate: $('#pdf-to')?.value || ''
      });
      if (isTaxReport) {
        scopeNote.textContent = `${range.shortLabel} · Full account statement`;
      } else {
        const excludePrivate = Boolean(excludeInput?.checked);
        scopeNote.textContent = excludePrivate ? `${range.shortLabel} · Schedule only` : range.shortLabel;
      }
    } catch {
      scopeNote.textContent = 'Choose valid date range';
    }
  }

  #buildPdfFilterSummary(filters, { excludePrivate = false } = {}) {
    const parts = [];
    const pickLabel = (selector, fallback) =>
      $(selector)?.selectedOptions?.[0]?.textContent?.trim() || fallback;
    if (!excludePrivate && filters.coordinator) {
      parts.push(`Coordinator: ${pickLabel('#f-coordinator', filters.coordinator)}`);
    }
    if (filters.client) parts.push(`Client: ${filters.client}`);
    if (filters.status) parts.push(`Status: ${filters.status}`);
    if (!excludePrivate && filters.paymentStatus) {
      parts.push(`Payment: ${pickLabel('#f-payment', filters.paymentStatus)}`);
    }
    if (filters.type) parts.push(`Type: ${filters.type}`);
    if (filters.q) parts.push(`Search: "${filters.q}"`);
    return parts.join(' | ');
  }

  #earliestYear(rows) {
    return rows.reduce(
      (earliest, shoot) => (String(shoot.shoot_date).slice(0, 4) < earliest ? String(shoot.shoot_date).slice(0, 4) : earliest),
      '9999'
    );
  }

  #applyThemeChrome(theme) {
    const dark = theme === 'dark';
    const meta = $('#meta-theme-color');
    if (meta) meta.setAttribute('content', dark ? '#000000' : '#f4f3f9');
    const button = $('#btn-theme');
    if (button) {
      const label = dark ? 'Switch to light mode' : 'Switch to dark mode';
      button.title = label;
      button.setAttribute('aria-label', label);
    }
  }
}

new Application().start();

export { Application };

import { $, escapeHtml } from '../core/dom.js';

/**
 * The Profile destination: who is signed in, and what they can do about it.
 *
 * It is a view like Dashboard, Calendar and Shoots — the router shows and
 * hides it — so this class only renders the account and wires its actions.
 *
 * A member's profile shows their own details and nothing else — the
 * "People with Access" entry is not hidden for them, it is removed from the
 * page. An owner additionally gets the "viewing" switch — whose data to look
 * at — and the People-with-Access management entry.
 */
export class ProfileView {
  constructor({ api, actions, confirm }) {
    this.api = api;
    this.actions = actions;
    this.confirm = confirm;
    this.feed = null;
    this.feedBusy = false;
    this.feedLoadSeq = 0;
    this.hasPassword = false;
    this.passwordBusy = false;
  }

  mount() {
    $('#btn-access').addEventListener('click', () => this.actions.openAccess());
    $('#btn-signout').addEventListener('click', () => this.signOut());
    $('#viewing-select').addEventListener('change', (event) => this.actions.setViewingAs(event.target.value));

    $('#btn-cal-feed-enable')?.addEventListener('click', () => this.enableCalendarFeed());
    $('#btn-cal-feed-copy')?.addEventListener('click', () => this.copyCalendarFeedUrl());
    $('#btn-cal-feed-refresh')?.addEventListener('click', () => this.loadCalendarFeed({ notify: true }));
    $('#cal-feed-exclude-on')?.addEventListener('change', (event) => this.toggleExcludePrivate(event.target.checked));
    $('#cal-feed-exclude-imported-on')?.addEventListener('change', (event) => this.toggleExcludeImported(event.target.checked));
    $('#btn-cal-feed-reset')?.addEventListener('click', () => this.resetCalendarFeed());
    $('#btn-cal-feed-revoke')?.addEventListener('click', () => this.revokeCalendarFeed());
    $('#password-form')?.addEventListener('submit', (event) => {
      event.preventDefault();
      this.savePassword();
    });
  }

  /**
   * Paint the password card: label the button "Set" vs "Change" and only ask
   * for the current password when one already exists.
   *
   * @param {{ hasPassword?: boolean }} user
   * @param {{ reset?: boolean }} [options] clear any half-typed password
   */
  renderPassword(user, { reset = false } = {}) {
    const hasPassword = Boolean(user && user.hasPassword);
    const modeChanged = hasPassword !== this.hasPassword;
    this.hasPassword = hasPassword;
    const pill = $('#password-status');
    if (pill) {
      pill.textContent = hasPassword ? 'On' : 'Off';
      pill.classList.toggle('live', hasPassword);
    }
    const current = $('#password-current-field');
    if (current) current.hidden = !hasPassword;
    const label = $('#btn-password-save-label');
    if (label) label.textContent = hasPassword ? 'Change Password' : 'Set Password';
    const desc = $('#password-desc');
    if (desc) {
      desc.textContent = hasPassword
        ? 'You can sign in with Google or with your email and password. Enter your current password to change it.'
        : 'Set a password to sign in with your email and password instead of Google.';
    }
    // A re-render (switching tabs, refreshing the access list) must not wipe a
    // password being typed; only a mode change or an explicit reset clears it.
    if (!modeChanged && !reset) return;
    for (const id of ['password-current', 'password-new', 'password-confirm']) {
      const input = $(`#${id}`);
      if (input) input.value = '';
    }
  }

  /**
   * Save a password from the profile form.
   *
   * Validation happens here first (matching the server's rule) so a mistyped
   * confirmation never costs a round trip.
   */
  async savePassword() {
    if (this.passwordBusy) return;
    const newPassword = $('#password-new')?.value || '';
    const confirmation = $('#password-confirm')?.value || '';
    const currentPassword = this.hasPassword ? $('#password-current')?.value || '' : '';

    if (newPassword.length < 8) {
      this.#notifyError('Password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmation) {
      this.#notifyError('The two passwords do not match.');
      return;
    }
    if (this.hasPassword && !currentPassword) {
      this.#notifyError('Enter your current password to change it.');
      return;
    }

    const changing = this.hasPassword;
    this.#setPasswordBusy(true);
    try {
      await this.api.setPassword({ currentPassword: currentPassword || undefined, newPassword });
      this.renderPassword({ hasPassword: true }, { reset: true });
      this.#notify(
        changing
          ? 'Password changed.'
          : 'Password set — you can now sign in with your email and password.'
      );
    } catch (error) {
      this.#notifyError(`Could not save password: ${error.message}`);
    } finally {
      this.#setPasswordBusy(false);
    }
  }

  #setPasswordBusy(busy) {
    this.passwordBusy = busy;
    const button = $('#btn-password-save');
    if (button) button.disabled = busy;
    for (const id of ['password-current', 'password-new', 'password-confirm']) {
      const input = $(`#${id}`);
      if (input) input.disabled = busy;
    }
  }

  /** The avatar carries the first letter of the account name (or its email). */
  static initial(user) {
    return String((user && (user.name || user.email)) || '?').trim().charAt(0).toUpperCase() || '?';
  }

  /**
   * Build the absolute subscription URL and Apple `webcal://` equivalent.
   *
   * @param {string|null} feedPath relative path returned by the API
   * @param {string} [origin] browser origin (injectable for tests)
   */
  static feedUrls(feedPath, origin = window.location.origin) {
    if (!feedPath) return { httpsUrl: '', webcalUrl: '' };
    const httpsUrl = `${String(origin).replace(/\/+$/, '')}${feedPath}`;
    const webcalUrl = httpsUrl.replace(/^https?:\/\//i, 'webcal://');
    return { httpsUrl, webcalUrl };
  }

  /**
   * Format the sync telemetry returned by `GET /api/calendar-feed` into a
   * compact status summary for the Profile card.
   *
   * @param {object|null} feed
   * @param {number} [nowMs] injectable clock for deterministic tests
   */
  static formatSyncSummary(feed, nowMs = Date.now()) {
    if (!feed || !feed.lastPolledAt) {
      return {
        state: 'waiting',
        text: 'Waiting for first sync',
        detail: 'Not fetched by your calendar app yet',
        exactTitle: ''
      };
    }

    const polledMs = new Date(feed.lastPolledAt).getTime();
    if (!Number.isFinite(polledMs)) {
      return {
        state: 'waiting',
        text: 'Waiting for first sync',
        detail: 'Not fetched by your calendar app yet',
        exactTitle: ''
      };
    }

    const ageSec = Math.max(0, Math.floor((nowMs - polledMs) / 1000));
    let ageLabel;
    if (ageSec < 45) ageLabel = 'just now';
    else if (ageSec < 3600) ageLabel = `${Math.floor(ageSec / 60)} min ago`;
    else if (ageSec < 48 * 3600) ageLabel = `${Math.floor(ageSec / 3600)} hr ago`;
    else ageLabel = `${Math.floor(ageSec / 86400)} days ago`;

    const agent = feed.lastPolledAgent ? String(feed.lastPolledAgent) : '';
    const staleLimitHours = agent === 'Google Calendar' ? 30 : 3;
    const state = ageSec > staleLimitHours * 3600 ? 'stale' : 'ok';
    const count = Number(feed.pollCount) || 1;
    const checkText = count === 1 ? '1 check recorded' : `${count} checks recorded`;

    return {
      state,
      text: `Last synced: ${ageLabel}${agent ? ` · ${agent}` : ''}`,
      detail: state === 'stale' ? `${checkText} — longer than usual` : checkText,
      exactTitle: new Date(polledMs).toLocaleString('en-IN')
    };
  }

  /**
   * Paint the account into both the tab avatar and the profile view.
   *
   * @param {object} user the signed-in account
   * @param {object[]} [users] the allow-list, owner-only (the viewing choices)
   * @param {string|null} [viewingAs] the account the owner is currently viewing
   */
  render(user, users = [], viewingAs = null) {
    const initial = ProfileView.initial(user);
    $('#profile-logo').textContent = initial;
    $('#profile-avatar').textContent = initial;
    $('#profile-name').textContent = (user && user.name) || (user && user.email) || 'Signed in';
    $('#profile-email').textContent = (user && user.email) || '';
    const isOwner = user && user.role === 'owner';
    $('#profile-role').textContent = isOwner ? 'Owner' : 'Member';
    $('#profile-role').classList.toggle('owner', Boolean(isOwner));
    this.renderPassword(user);
    // the viewing switch is an owner's tool; members see their own data only
    $('#viewing-card').hidden = !isOwner;

    const desc = $('#cal-feed-desc');
    if (desc) {
      const other = isOwner && viewingAs && viewingAs.toLowerCase() !== String((user && user.email) || '').toLowerCase();
      if (other) {
        const target = (users || []).find((entry) => String(entry.email).toLowerCase() === viewingAs.toLowerCase());
        const name = (target && (target.name || target.email)) || viewingAs;
        desc.textContent = `Manage ${name}'s private live calendar link. Added, edited, and deleted entries update automatically.`;
      } else {
        desc.textContent =
          'Subscribe once in Apple Calendar or Google Calendar. Added, edited, and deleted entries update automatically.';
      }
    }

    // managing access is an owner's job — for members the entry point is not
    // just hidden, it is gone from the page
    const accessButton = $('#btn-access');
    if (!isOwner) {
      if (accessButton) accessButton.remove();
      return;
    }
    if (accessButton) accessButton.hidden = false;

    const select = $('#viewing-select');
    const me = String((user && user.email) || '').toLowerCase();
    // The first option *is* the owner's own data — their account is not
    // offered as a second "(you)" row, so there is one way to say "mine".
    const options = [`<option value="">My own data (${escapeHtml((user && (user.name || user.email)) || 'me')})</option>`];
    for (const entry of users) {
      if (String(entry.email).toLowerCase() === me) continue;
      const label = `${entry.name || entry.email}${entry.is_active ? '' : ' (inactive)'}`;
      options.push(`<option value="${escapeHtml(entry.email)}">${escapeHtml(label)}</option>`);
    }
    select.innerHTML = options.join('');
    select.value = viewingAs || '';
    // a restored choice that no longer matches an option snaps back to "me"
    if (select.value !== (viewingAs || '')) select.value = '';
  }

  /** Fetch the scoped account's current live calendar feed status. */
  async loadCalendarFeed({ notify = false } = {}) {
    if (!$('#calendar-sync-card')) return;
    const seq = ++this.feedLoadSeq;
    const refreshBtn = $('#btn-cal-feed-refresh');
    if (notify && refreshBtn) refreshBtn.disabled = true;
    try {
      const feed = await this.api.getCalendarFeed();
      if (seq !== this.feedLoadSeq) return;
      this.feed = feed;
      this.renderCalendarFeed(feed);
      if (notify) this.#notify('Sync status refreshed.');
    } catch (error) {
      if (seq !== this.feedLoadSeq) return;
      this.#notifyError(`Calendar sync: ${error.message}`);
    } finally {
      if (refreshBtn && seq === this.feedLoadSeq) refreshBtn.disabled = false;
    }
  }

  renderCalendarFeed(feed) {
    const enabled = Boolean(feed && feed.enabled && feed.feedPath);
    const pill = $('#cal-feed-status');
    if (pill) {
      pill.textContent = enabled ? 'Live' : 'Off';
      pill.classList.toggle('live', enabled);
    }
    const offPane = $('#cal-feed-off');
    const onPane = $('#cal-feed-on');
    if (offPane) offPane.hidden = enabled;
    if (onPane) onPane.hidden = !enabled;

    if (!enabled) {
      const urlInput = $('#cal-feed-url');
      if (urlInput) urlInput.value = '';
      const webcalLink = $('#cal-feed-webcal');
      if (webcalLink) webcalLink.setAttribute('href', '#');
      return;
    }
    const { httpsUrl, webcalUrl } = ProfileView.feedUrls(feed.feedPath);
    const urlInput = $('#cal-feed-url');
    if (urlInput) urlInput.value = httpsUrl;
    const webcalLink = $('#cal-feed-webcal');
    if (webcalLink) webcalLink.setAttribute('href', webcalUrl);
    const excludeToggle = $('#cal-feed-exclude-on');
    if (excludeToggle) excludeToggle.checked = !feed.includePrivate;
    const excludeImportedToggle = $('#cal-feed-exclude-imported-on');
    if (excludeImportedToggle) excludeImportedToggle.checked = feed.excludeImported !== false;

    const summary = ProfileView.formatSyncSummary(feed);
    const dot = $('#cal-feed-sync-dot');
    if (dot) dot.className = `cal-sync-dot ${summary.state}`;
    const label = $('#cal-feed-sync-label');
    if (label) {
      label.textContent = summary.text;
      if (summary.exactTitle) label.setAttribute('title', summary.exactTitle);
      else label.removeAttribute('title');
    }
    const detail = $('#cal-feed-sync-detail');
    if (detail) detail.textContent = summary.detail;
  }

  async enableCalendarFeed() {
    if (this.feedBusy) return;
    const excludeChecked = Boolean($('#cal-feed-exclude-off')?.checked);
    const excludeImportedChecked = $('#cal-feed-exclude-imported-off')
      ? Boolean($('#cal-feed-exclude-imported-off').checked)
      : true;
    this.#setFeedBusy(true);
    try {
      this.feed = await this.api.enableOrResetCalendarFeed({
        includePrivate: !excludeChecked,
        excludeImported: excludeImportedChecked
      });
      this.renderCalendarFeed(this.feed);
      this.#notify('Live calendar link ready — tap Copy Link or Subscribe (iPhone).');
    } catch (error) {
      this.#notifyError(`Could not enable calendar sync: ${error.message}`);
    } finally {
      this.#setFeedBusy(false);
    }
  }

  async toggleExcludePrivate(excludeChecked) {
    if (this.feedBusy || !this.feed?.enabled) return;
    this.#setFeedBusy(true);
    const toggle = $('#cal-feed-exclude-on');
    try {
      this.feed = await this.api.updateCalendarFeed({ includePrivate: !excludeChecked });
      this.renderCalendarFeed(this.feed);
      this.#notify(
        excludeChecked
          ? 'Payment & coordinator details excluded from calendar feed.'
          : 'Payment & coordinator details included in calendar feed.'
      );
    } catch (error) {
      if (toggle) toggle.checked = !excludeChecked;
      this.#notifyError(`Could not update calendar privacy: ${error.message}`);
    } finally {
      this.#setFeedBusy(false);
    }
  }

  async toggleExcludeImported(excludeImportedChecked) {
    if (this.feedBusy || !this.feed?.enabled) return;
    this.#setFeedBusy(true);
    const toggle = $('#cal-feed-exclude-imported-on');
    try {
      this.feed = await this.api.updateCalendarFeed({ excludeImported: excludeImportedChecked });
      this.renderCalendarFeed(this.feed);
      this.#notify(
        excludeImportedChecked
          ? 'Imported iPhone Calendar events hidden from this feed (no duplicates).'
          : 'Imported iPhone Calendar events included in this feed.'
      );
    } catch (error) {
      if (toggle) toggle.checked = !excludeImportedChecked;
      this.#notifyError(`Could not update calendar filter: ${error.message}`);
    } finally {
      this.#setFeedBusy(false);
    }
  }

  async copyCalendarFeedUrl() {
    const url = $('#cal-feed-url')?.value || '';
    if (!url) return;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(url);
      } else {
        this.#fallbackCopy(url);
      }
      this.#notify('Calendar sync link copied.');
    } catch {
      try {
        this.#fallbackCopy(url);
        this.#notify('Calendar sync link copied.');
      } catch {
        this.#notifyError('Could not copy automatically — select the link and copy it.');
      }
    }
  }

  async resetCalendarFeed() {
    if (this.feedBusy || !this.feed?.enabled) return;
    const ok = await this.confirm(
      'Resetting creates a new private link and immediately stops the old link from syncing on any phone already subscribed.',
      { title: 'Reset calendar link?', confirmLabel: 'Reset link' }
    );
    if (!ok) return;
    this.#setFeedBusy(true);
    try {
      this.feed = await this.api.enableOrResetCalendarFeed({
        includePrivate: Boolean(this.feed.includePrivate),
        excludeImported: this.feed.excludeImported !== false
      });
      this.renderCalendarFeed(this.feed);
      this.#notify('Link reset — subscribe again with the new link.');
    } catch (error) {
      this.#notifyError(`Could not reset link: ${error.message}`);
    } finally {
      this.#setFeedBusy(false);
    }
  }

  async revokeCalendarFeed() {
    if (this.feedBusy || !this.feed?.enabled) return;
    const ok = await this.confirm(
      'Turning off calendar sync immediately revokes the private link. Phones already subscribed will stop receiving updates.',
      { title: 'Turn off calendar sync?', confirmLabel: 'Turn off' }
    );
    if (!ok) return;
    this.#setFeedBusy(true);
    try {
      this.feed = await this.api.revokeCalendarFeed();
      this.renderCalendarFeed(this.feed);
      this.#notify('Calendar sync turned off.');
    } catch (error) {
      this.#notifyError(`Could not turn off calendar sync: ${error.message}`);
    } finally {
      this.#setFeedBusy(false);
    }
  }

  #setFeedBusy(busy) {
    this.feedBusy = busy;
    for (const id of [
      'btn-cal-feed-enable',
      'btn-cal-feed-reset',
      'btn-cal-feed-revoke',
      'cal-feed-exclude-on',
      'cal-feed-exclude-imported-on'
    ]) {
      const el = $(`#${id}`);
      if (el) el.disabled = busy;
    }
  }

  #fallbackCopy(text) {
    const input = $('#cal-feed-url');
    if (input) {
      input.focus();
      input.select();
      input.setSelectionRange(0, text.length);
      if (document.execCommand('copy')) return;
    }
    throw new Error('Clipboard unavailable');
  }

  #notify(message) {
    if (this.actions && typeof this.actions.notify === 'function') this.actions.notify(message);
  }

  #notifyError(message) {
    if (this.actions && typeof this.actions.notifyError === 'function') this.actions.notifyError(message);
  }

  async signOut() {
    try {
      await this.api.signOut();
    } finally {
      window.location.replace('/');
    }
  }
}

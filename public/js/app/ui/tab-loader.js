const LOADER_MARK = `
  <div class="app-loader-mark">
    <svg class="app-loader-ring" viewBox="0 0 80 80" aria-hidden="true">
      <circle class="ring-track" cx="40" cy="40" r="35" />
      <circle class="ring-arc" cx="40" cy="40" r="35" />
    </svg>
    <span class="app-loader-badge" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6.5A2.5 2.5 0 0 1 6.5 4H20v16H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3"/><path d="M3 8h17M16 13h4"/><circle cx="16" cy="13" r=".6" fill="currentColor"/></svg>
    </span>
  </div>`;

/**
 * Scoped loader shown strictly inside the section currently fetching data
 * (never full-page), mirroring the launch splash mark. Tracks a sequence token
 * so an earlier slower load never dismisses a newer section's loader.
 */
export class TabLoader {
  constructor() {
    this.seq = 0;
    this.activeContainer = null;
    this.overlay = null;
  }

  /** Show the loader inside `container` and return a token for `end`. */
  begin(container) {
    this.clear();
    const token = ++this.seq;
    if (!container) return token;

    const overlay = document.createElement('div');
    overlay.className = 'section-loader';
    overlay.setAttribute('role', 'status');
    overlay.setAttribute('aria-label', 'Loading');
    overlay.innerHTML = LOADER_MARK;

    container.classList.add('section-loading');
    container.setAttribute('aria-busy', 'true');
    container.appendChild(overlay);
    this.activeContainer = container;
    this.overlay = overlay;
    return token;
  }

  /** Remove the loader only if `token` still belongs to the latest load. */
  end(token) {
    if (token !== this.seq) return;
    this.#teardown();
  }

  /** Remove any active section loader immediately and invalidate its token. */
  clear() {
    this.seq += 1;
    this.#teardown();
  }

  #teardown() {
    if (this.overlay) {
      this.overlay.remove();
      this.overlay = null;
    }
    if (this.activeContainer) {
      this.activeContainer.classList.remove('section-loading');
      this.activeContainer.removeAttribute('aria-busy');
      this.activeContainer = null;
    }
  }
}

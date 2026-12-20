import { prefersReducedMotion } from '../core/motion.js';

/** Damped indicator travel (px) required before releasing triggers a refresh. */
export const PULL_THRESHOLD = 64;
/** Maximum damped travel (px) the indicator can be pulled down. */
export const PULL_MAX = 104;
/** Parked offset (px from top) while the refresh request is running. */
const HOLD_OFFSET = 72;
/** Starting offset (px) keeping the indicator hidden above the viewport. */
const HIDDEN_OFFSET = -56;
/** Brief minimum spin so fast responses still give clear visual feedback. */
const MIN_SPIN_MS = 350;
/** Resistance factor turning finger drag distance into indicator travel. */
const DAMPING = 0.55;

/**
 * Turn raw downward finger movement (px) into damped indicator travel (px).
 *
 * Pure so the feel and threshold bounds can be pinned by unit tests.
 */
export function pullDistance(rawDelta, max = PULL_MAX) {
  if (!Number.isFinite(rawDelta) || rawDelta <= 0) return 0;
  return Math.min(max, Math.round(rawDelta * DAMPING * 10) / 10);
}

/** Whether releasing at `rawDelta` px should trigger a refresh. */
export function shouldTriggerRefresh(rawDelta, threshold = PULL_THRESHOLD) {
  return pullDistance(rawDelta) >= threshold;
}

const SKIP_TARGETS = 'input, textarea, select, option, [contenteditable="true"], .cs-trigger, .cs-backdrop, .cs-popover, .cs-sheet, [role="listbox"]';

/**
 * Mobile-first pull-to-refresh controller.
 *
 * Listens for single-finger downward drags while the page is at scrollTop 0
 * and no overlay is open. Horizontal drags are ignored immediately so
 * calendar month swipes and wide table scrolls keep working natively.
 */
export class PullToRefresh {
  /**
   * @param {{
   *   onRefresh: () => Promise<unknown>,
   *   element?: HTMLElement | null,
   *   target?: EventTarget,
   *   getScrollTop?: () => number,
   *   isBlocked?: () => boolean,
   *   minSpinMs?: number
   * }} options
   */
  constructor({
    onRefresh,
    element = null,
    target = typeof document !== 'undefined' ? document : null,
    getScrollTop = defaultScrollTop,
    isBlocked = defaultIsBlocked,
    minSpinMs = MIN_SPIN_MS
  }) {
    this.onRefresh = onRefresh;
    this.element = element;
    this.target = target;
    this.getScrollTop = getScrollTop;
    this.isBlocked = isBlocked;
    this.minSpinMs = minSpinMs;

    this.tracking = false;
    this.pulling = false;
    this.refreshing = false;
    this.startX = 0;
    this.startY = 0;
    this.distance = 0;

    this.onTouchStart = (event) => this.#handleStart(event);
    this.onTouchMove = (event) => this.#handleMove(event);
    this.onTouchEnd = () => this.#handleEnd();
  }

  mount() {
    if (!this.target) return;
    if (!this.element && typeof document !== 'undefined') {
      this.element = document.getElementById('ptr-indicator') || this.#createIndicator();
    }
    this.target.addEventListener('touchstart', this.onTouchStart, { passive: true });
    this.target.addEventListener('touchmove', this.onTouchMove, { passive: false });
    this.target.addEventListener('touchend', this.onTouchEnd, { passive: true });
    this.target.addEventListener('touchcancel', this.onTouchEnd, { passive: true });
  }

  unmount() {
    if (!this.target) return;
    this.target.removeEventListener('touchstart', this.onTouchStart);
    this.target.removeEventListener('touchmove', this.onTouchMove);
    this.target.removeEventListener('touchend', this.onTouchEnd);
    this.target.removeEventListener('touchcancel', this.onTouchEnd);
  }

  #createIndicator() {
    const el = document.createElement('div');
    el.id = 'ptr-indicator';
    el.className = 'ptr-indicator';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.setAttribute('aria-label', 'Pull to refresh');
    el.innerHTML =
      '<svg class="ptr-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M21 12a9 9 0 1 1-2.64-6.36"/>' +
      '<path d="M21 3v5.5h-5.5"/>' +
      '</svg>';
    document.body.appendChild(el);
    return el;
  }

  #handleStart(event) {
    if (this.refreshing || this.isBlocked() || this.getScrollTop() > 0) return;
    if (!event.touches || event.touches.length !== 1) return;
    if (shouldSkipTarget(event.target)) return;

    const touch = event.touches[0];
    this.tracking = true;
    this.pulling = false;
    this.startX = touch.clientX;
    this.startY = touch.clientY;
    this.distance = 0;
  }

  #handleMove(event) {
    if (!this.tracking || this.refreshing) return;
    if (!event.touches || event.touches.length !== 1) {
      this.#cancel();
      return;
    }
    if (this.getScrollTop() > 0 || this.isBlocked()) {
      this.#cancel();
      return;
    }

    const touch = event.touches[0];
    const dx = touch.clientX - this.startX;
    const dy = touch.clientY - this.startY;

    if (!this.pulling) {
      // Wait for clear downward intent so horizontal swipes (calendar/tables)
      // and upward scrolling never get hijacked.
      if (dy <= 0) return;
      if (Math.abs(dx) > dy) {
        this.#cancel();
        return;
      }
      if (dy < 8) return;
      this.pulling = true;
      this.element?.classList.add('is-pulling');
    }

    if (dy <= 0) {
      this.distance = 0;
      this.#paintPull(0);
      return;
    }

    if (event.cancelable) event.preventDefault();
    this.distance = pullDistance(dy);
    this.#paintPull(this.distance);
  }

  #handleEnd() {
    if (!this.tracking) return;
    const wasPulling = this.pulling;
    const triggered = wasPulling && this.distance >= PULL_THRESHOLD;
    this.tracking = false;
    this.pulling = false;
    this.distance = 0;

    if (!triggered) {
      this.#reset();
      return;
    }
    this.#runRefresh();
  }

  #cancel() {
    const wasPulling = this.pulling;
    this.tracking = false;
    this.pulling = false;
    this.distance = 0;
    if (wasPulling) this.#reset();
  }

  async #runRefresh() {
    this.refreshing = true;
    const startedAt = Date.now();
    this.#paintRefreshing();

    try {
      await this.onRefresh();
    } catch {
      /* caller handles user-facing error notifications */
    } finally {
      const elapsed = Date.now() - startedAt;
      const wait = prefersReducedMotion() ? 0 : Math.max(0, this.minSpinMs - elapsed);
      if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
      this.refreshing = false;
      this.#reset();
    }
  }

  #paintPull(distance) {
    if (!this.element) return;
    const progress = Math.min(1, distance / PULL_THRESHOLD);
    const y = HIDDEN_OFFSET + distance * 1.25;
    this.element.classList.toggle('is-ready', distance >= PULL_THRESHOLD);
    this.element.style.transform = `translate(-50%, ${y}px) scale(${0.86 + progress * 0.2})`;
    this.element.style.opacity = String(Math.min(1, progress * 1.15));
    const icon = this.element.querySelector?.('.ptr-icon');
    if (icon) icon.style.transform = `rotate(${Math.round(progress * 260)}deg)`;
  }

  #paintRefreshing() {
    if (!this.element) return;
    this.element.classList.remove('is-pulling', 'is-ready');
    this.element.classList.add('is-refreshing');
    this.element.style.transform = `translate(-50%, ${HOLD_OFFSET}px) scale(1)`;
    this.element.style.opacity = '1';
    this.element.setAttribute?.('aria-label', 'Refreshing');
    const icon = this.element.querySelector?.('.ptr-icon');
    if (icon) icon.style.transform = '';
  }

  #reset() {
    if (!this.element) return;
    this.element.classList.remove('is-pulling', 'is-ready', 'is-refreshing');
    this.element.style.transform = '';
    this.element.style.opacity = '';
    this.element.setAttribute?.('aria-label', 'Pull to refresh');
    const icon = this.element.querySelector?.('.ptr-icon');
    if (icon) icon.style.transform = '';
  }
}

function defaultScrollTop() {
  if (typeof window === 'undefined') return 0;
  return window.scrollY || document.documentElement?.scrollTop || document.body?.scrollTop || 0;
}

function defaultIsBlocked() {
  if (typeof document === 'undefined') return false;
  if (document.documentElement?.classList.contains('overlay-open')) return true;
  if (document.body?.classList.contains('overlay-open')) return true;
  if (document.querySelector?.('.tour-backdrop:not(.hidden)')) return true;
  return false;
}

function shouldSkipTarget(target) {
  if (!target || typeof target.closest !== 'function') return false;
  if (target.closest(SKIP_TARGETS)) return true;
  // Don't steal pulls inside a nested scrollable container that isn't at its top.
  let node = target;
  while (node && node !== document.body && node !== document.documentElement) {
    if (node.scrollTop > 0) return true;
    node = node.parentElement;
  }
  return false;
}

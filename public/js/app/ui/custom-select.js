import { closeOverlay, openOverlay, prefersReducedMotion } from '../core/motion.js';

const CHEVRON_SVG =
  '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4.25L6 7.75l3.5-3.5"/></svg>';
const CHECK_SVG =
  '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.2 8.4l3 3 6.6-6.8"/></svg>';
const CLOSE_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>';

const MOBILE_QUERY = '(max-width: 640px)';
const MAX_POPOVER_HEIGHT = 300;
const EDGE_MARGIN = 8;
const POPOVER_GAP = 6;
const TYPEAHEAD_RESET_MS = 650;

/**
 * Extract normalized option items from a native `<select>` element.
 */
export function readSelectOptions(select) {
  const options = [...(select?.options || [])];
  const selectedIndex = typeof select?.selectedIndex === 'number' ? select.selectedIndex : -1;
  return options.map((option, index) => ({
    index,
    value: String(option.value ?? ''),
    label: String(option.textContent ?? option.label ?? '').trim() || String(option.value ?? ''),
    disabled: Boolean(option.disabled),
    selected: index === selectedIndex || Boolean(option.selected && selectedIndex === -1)
  }));
}

/**
 * Resolve a friendly label for a `<select>` to reuse as `aria-label` and the
 * mobile bottom-sheet heading.
 */
export function resolveSelectLabel(select, doc = typeof document !== 'undefined' ? document : null) {
  if (!select) return 'Select';
  const ariaLabel = typeof select.getAttribute === 'function' ? select.getAttribute('aria-label') : '';
  if (ariaLabel && ariaLabel.trim()) return ariaLabel.trim();

  if (select.id && doc && typeof doc.querySelector === 'function') {
    const linked = doc.querySelector(`label[for="${select.id}"]`);
    const linkedText = linked?.textContent?.trim();
    if (linkedText) return linkedText;
  }

  const group = typeof select.closest === 'function'
    ? select.closest('.field, .filter-group, .pdf-field, .cal-import-range-wrap')
    : null;
  const groupLabel = group?.querySelector?.('label')?.textContent?.trim();
  if (groupLabel) return groupLabel;

  return 'Select';
}

/**
 * Compute clamped fixed coordinates for a desktop floating dropdown popover.
 * Pure so placement, edge clamping and upward flip can be unit-tested in Node.
 */
export function computePopoverPosition(rect, viewport, { menuHeight = 240, minWidth = 160 } = {}) {
  const viewW = Math.max(240, Number(viewport?.width) || 1024);
  const viewH = Math.max(240, Number(viewport?.height) || 768);
  const maxAllowedW = viewW - EDGE_MARGIN * 2;
  const width = Math.min(maxAllowedW, Math.max(Number(rect.width) || 0, minWidth));
  const rawLeft = Number(rect.left) || 0;
  const left = Math.max(EDGE_MARGIN, Math.min(rawLeft, viewW - width - EDGE_MARGIN));

  const spaceBelow = Math.max(0, viewH - (Number(rect.bottom) || 0) - EDGE_MARGIN - POPOVER_GAP);
  const spaceAbove = Math.max(0, (Number(rect.top) || 0) - EDGE_MARGIN - POPOVER_GAP);
  const desired = Math.min(MAX_POPOVER_HEIGHT, Math.max(48, Number(menuHeight) || 240));
  const flipUp = spaceBelow < Math.min(200, desired) && spaceAbove > spaceBelow;

  if (flipUp) {
    const maxHeight = Math.min(MAX_POPOVER_HEIGHT, Math.max(96, spaceAbove));
    return {
      left: Math.round(left),
      width: Math.round(width),
      top: null,
      bottom: Math.round(viewH - (Number(rect.top) || 0) + POPOVER_GAP),
      maxHeight: Math.round(maxHeight),
      placement: 'top'
    };
  }

  const maxHeight = Math.min(MAX_POPOVER_HEIGHT, Math.max(96, spaceBelow));
  return {
    left: Math.round(left),
    width: Math.round(width),
    top: Math.round((Number(rect.bottom) || 0) + POPOVER_GAP),
    bottom: null,
    maxHeight: Math.round(maxHeight),
    placement: 'bottom'
  };
}

/**
 * Find the next enabled option whose label starts with `query` (case-insensitive).
 */
export function findTypeAheadMatch(options, query, startIndex = -1) {
  const needle = String(query || '').trim().toLowerCase();
  if (!needle || !Array.isArray(options) || options.length === 0) return -1;
  const count = options.length;
  for (let offset = 1; offset <= count; offset += 1) {
    const idx = (startIndex + offset + count) % count;
    const item = options[idx];
    if (!item || item.disabled) continue;
    if (String(item.label || '').toLowerCase().startsWith(needle)) return idx;
  }
  return -1;
}

/**
 * Progressive-enhancement controller that turns every native `<select>` into an
 * app-owned dropdown: floating popover on desktop, bottom sheet on mobile.
 *
 * The underlying `<select>` stays in the DOM (visually hidden) so existing
 * views, `FormData`, `.value`, `.options`, and `'change'` listeners keep working
 * without modification.
 */
export class CustomSelectManager {
  constructor() {
    this.entries = new Map();
    this.docObserver = null;
    this.portal = null;
    this.active = null;
    this.typeAhead = { text: '', timer: null };
    this.onDocKeydown = (event) => this.#handleGlobalKeydown(event);
    this.onDocLabelClick = (event) => this.#handleLabelClick(event);
    this.onViewportChange = () => this.#handleViewportChange();
    this.onScrollCapture = (event) => this.#handleScrollCapture(event);
    this.nativeValueDesc = typeof HTMLSelectElement !== 'undefined'
      ? Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')
      : null;
    this.nativeIndexDesc = typeof HTMLSelectElement !== 'undefined'
      ? Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex')
      : null;
  }

  mount() {
    if (typeof document === 'undefined') return;
    this.#ensurePortal();
    this.#scan(document.body);

    this.docObserver = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        mutation.addedNodes.forEach((node) => {
          if (node.nodeType === 1) this.#scan(node);
        });
        mutation.removedNodes.forEach((node) => {
          if (node.nodeType === 1) this.#pruneRemoved(node);
        });
      }
    });
    this.docObserver.observe(document.body, { childList: true, subtree: true });

    document.addEventListener('keydown', this.onDocKeydown, true);
    document.addEventListener('click', this.onDocLabelClick, true);
    window.addEventListener('resize', this.onViewportChange);
    window.addEventListener('scroll', this.onScrollCapture, true);
  }

  isOpen() {
    return Boolean(this.active);
  }

  close({ restoreFocus = true } = {}) {
    if (!this.active) return;
    const { select, entry, backdrop, mode } = this.active;
    this.active = null;
    this.#clearTypeAhead();

    entry.trigger.setAttribute('aria-expanded', 'false');
    entry.wrap.classList.remove('is-open');

    if (mode === 'sheet') {
      closeOverlay(backdrop);
      const cleanupDelay = prefersReducedMotion() ? 0 : 280;
      setTimeout(() => {
        if (backdrop.parentNode && !backdrop.classList.contains('closing')) {
          backdrop.remove();
        } else if (backdrop.parentNode && backdrop.classList.contains('hidden')) {
          backdrop.remove();
        }
      }, cleanupDelay + 60);
    } else {
      backdrop.classList.add('closing');
      const remove = () => backdrop.remove();
      if (prefersReducedMotion()) {
        remove();
      } else {
        setTimeout(remove, 160);
      }
    }

    if (restoreFocus && select.isConnected && !entry.trigger.disabled) {
      const activeEl = document.activeElement;
      const focusInsideOverlay = !activeEl || activeEl === document.body || backdrop.contains(activeEl);
      if (focusInsideOverlay) entry.trigger.focus({ preventScroll: true });
    }
  }

  #ensurePortal() {
    let portal = document.getElementById('cs-portal');
    if (!portal) {
      portal = document.createElement('div');
      portal.id = 'cs-portal';
      document.body.appendChild(portal);
    }
    this.portal = portal;
  }

  #scan(root) {
    if (!root) return;
    if (root.tagName === 'SELECT') {
      this.#enhance(root);
      return;
    }
    if (typeof root.querySelectorAll !== 'function') return;
    root.querySelectorAll('select').forEach((select) => this.#enhance(select));
  }

  #pruneRemoved(root) {
    for (const [select, entry] of this.entries) {
      if (root === select || root.contains(select) || !select.isConnected) {
        if (this.active?.select === select) this.close({ restoreFocus: false });
        entry.observer.disconnect();
        this.entries.delete(select);
      }
    }
  }

  #enhance(select) {
    if (!select || select.dataset.csEnhanced === '1' || select.multiple || select.size > 1) return;
    select.dataset.csEnhanced = '1';

    const wrap = document.createElement('div');
    wrap.className = 'cs-wrap';
    if (select.id) wrap.dataset.csFor = select.id;

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'cs-trigger';
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');

    const labelSpan = document.createElement('span');
    labelSpan.className = 'cs-label';
    const chevronSpan = document.createElement('span');
    chevronSpan.className = 'cs-chevron';
    chevronSpan.innerHTML = CHEVRON_SVG;
    trigger.append(labelSpan, chevronSpan);

    const parent = select.parentNode;
    if (!parent) return;
    parent.insertBefore(wrap, select);
    wrap.append(select, trigger);
    select.classList.add('cs-native');
    select.tabIndex = -1;
    select.setAttribute('aria-hidden', 'true');

    const observer = new MutationObserver(() => {
      this.#sync(select);
      if (this.active?.select === select) this.#renderOptions();
    });
    observer.observe(select, {
      childList: true,
      characterData: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['disabled', 'hidden', 'class', 'title', 'aria-label']
    });

    const entry = { wrap, trigger, labelSpan, observer };
    this.entries.set(select, entry);

    // Intercept programmatic writes (`select.value = ...`, `select.selectedIndex = ...`)
    // so the visible trigger stays in sync on the same tick.
    if (this.nativeValueDesc && this.nativeValueDesc.get && this.nativeValueDesc.set) {
      const { get, set } = this.nativeValueDesc;
      const sync = () => this.#sync(select);
      Object.defineProperty(select, 'value', {
        configurable: true,
        enumerable: true,
        get() { return get.call(this); },
        set(next) {
          set.call(this, next);
          sync();
        }
      });
    }
    if (this.nativeIndexDesc && this.nativeIndexDesc.get && this.nativeIndexDesc.set) {
      const { get, set } = this.nativeIndexDesc;
      const sync = () => this.#sync(select);
      Object.defineProperty(select, 'selectedIndex', {
        configurable: true,
        enumerable: true,
        get() { return get.call(this); },
        set(next) {
          set.call(this, next);
          sync();
        }
      });
    }

    select.addEventListener('change', () => this.#sync(select));
    const form = select.closest('form');
    if (form) form.addEventListener('reset', () => queueMicrotask(() => this.#sync(select)));

    trigger.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (trigger.disabled) return;
      if (this.active?.select === select) {
        this.close();
      } else {
        this.#open(select);
      }
    });
    trigger.addEventListener('keydown', (event) => this.#handleTriggerKeydown(event, select));

    this.#sync(select);
  }

  #sync(select) {
    const entry = this.entries.get(select);
    if (!entry) return;
    const { wrap, trigger, labelSpan } = entry;

    wrap.hidden = Boolean(select.hidden);
    wrap.classList.toggle('is-disabled', Boolean(select.disabled));
    trigger.disabled = Boolean(select.disabled);

    wrap.classList.toggle('cs-cal', select.classList.contains('cal-select'));
    wrap.classList.toggle('cs-role', select.classList.contains('role-select'));
    wrap.classList.toggle('is-owner', select.classList.contains('owner'));
    wrap.classList.toggle('cs-viewing', select.classList.contains('viewing-select'));
    wrap.classList.toggle('cs-filter', Boolean(select.closest('.filter-group')));
    wrap.classList.toggle('cs-pdf', Boolean(select.closest('.pdf-field')));

    const title = select.getAttribute('title');
    if (title) trigger.title = title;
    else trigger.removeAttribute('title');

    const label = resolveSelectLabel(select, document);
    trigger.setAttribute('aria-label', label);

    const options = readSelectOptions(select);
    const chosen = options.find((item) => item.selected) || options[0] || null;
    labelSpan.textContent = chosen ? chosen.label : '—';
  }

  #isMobile() {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(MOBILE_QUERY).matches
      : false;
  }

  #open(select) {
    const entry = this.entries.get(select);
    if (!entry) return;
    if (this.active) this.close({ restoreFocus: false });

    this.#ensurePortal();
    const mode = this.#isMobile() ? 'sheet' : 'popover';
    const labelText = resolveSelectLabel(select, document);
    const options = readSelectOptions(select);
    const initialActive = Math.max(0, options.findIndex((item) => item.selected && !item.disabled));

    const backdrop = document.createElement('div');
    backdrop.className = `cs-backdrop cs-mode-${mode}`;

    const panel = document.createElement('div');
    panel.className = mode === 'sheet' ? 'cs-sheet' : 'cs-popover';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', mode === 'sheet' ? 'true' : 'false');
    panel.setAttribute('aria-label', labelText);

    if (mode === 'sheet') {
      const handle = document.createElement('div');
      handle.className = 'cs-sheet-handle';
      const head = document.createElement('div');
      head.className = 'cs-sheet-head';
      const heading = document.createElement('h4');
      heading.textContent = labelText;
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'btn popup-close';
      closeBtn.setAttribute('aria-label', 'Close');
      closeBtn.innerHTML = CLOSE_SVG;
      closeBtn.addEventListener('click', () => this.close());
      head.append(heading, closeBtn);
      panel.append(handle, head);
    }

    const list = document.createElement('div');
    list.className = 'cs-list';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', labelText);
    panel.appendChild(list);
    backdrop.appendChild(panel);
    this.portal.appendChild(backdrop);

    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) this.close();
    });

    this.active = { select, entry, backdrop, panel, list, mode, activeIndex: initialActive };
    entry.trigger.setAttribute('aria-expanded', 'true');
    entry.wrap.classList.add('is-open');

    this.#renderOptions();

    if (mode === 'sheet') {
      openOverlay(backdrop);
    } else {
      this.#positionPopover();
    }

    const selectedEl = list.querySelector('.cs-option.is-selected') || list.querySelector('.cs-option.is-active');
    if (selectedEl && typeof selectedEl.scrollIntoView === 'function') {
      selectedEl.scrollIntoView({ block: 'nearest' });
    }
  }

  #renderOptions() {
    if (!this.active) return;
    const { select, list } = this.active;
    const options = readSelectOptions(select);
    if (this.active.activeIndex >= options.length) {
      this.active.activeIndex = Math.max(0, options.findIndex((item) => item.selected));
    }

    list.innerHTML = '';
    if (options.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'cs-empty';
      empty.textContent = 'No options available';
      list.appendChild(empty);
      return;
    }

    options.forEach((option) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cs-option';
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', option.selected ? 'true' : 'false');
      btn.dataset.index = String(option.index);
      if (option.selected) btn.classList.add('is-selected');
      if (option.index === this.active.activeIndex && !option.disabled) btn.classList.add('is-active');
      if (option.disabled) {
        btn.disabled = true;
        btn.classList.add('is-disabled');
      }

      const textSpan = document.createElement('span');
      textSpan.className = 'cs-option-label';
      textSpan.textContent = option.label;
      btn.appendChild(textSpan);

      if (option.selected) {
        const check = document.createElement('span');
        check.className = 'cs-check';
        check.innerHTML = CHECK_SVG;
        btn.appendChild(check);
      }

      btn.addEventListener('pointerenter', () => {
        if (!option.disabled && this.active?.mode === 'popover') {
          this.#setActiveIndex(option.index);
        }
      });
      btn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!option.disabled) this.#commitOption(option.index);
      });

      list.appendChild(btn);
    });
  }

  #positionPopover() {
    if (!this.active || this.active.mode !== 'popover') return;
    const { entry, panel, list } = this.active;
    const rect = entry.trigger.getBoundingClientRect();
    const minWidth = entry.wrap.classList.contains('cs-cal')
      ? 148
      : entry.wrap.classList.contains('cs-role')
        ? 156
        : 168;
    const estimatedHeight = Math.min(MAX_POPOVER_HEIGHT, list.scrollHeight + 12);
    const pos = computePopoverPosition(
      rect,
      { width: window.innerWidth, height: window.innerHeight },
      { menuHeight: estimatedHeight, minWidth }
    );

    panel.style.left = `${pos.left}px`;
    panel.style.width = `${pos.width}px`;
    panel.style.top = pos.top !== null ? `${pos.top}px` : 'auto';
    panel.style.bottom = pos.bottom !== null ? `${pos.bottom}px` : 'auto';
    panel.dataset.placement = pos.placement;
    list.style.maxHeight = `${pos.maxHeight}px`;
  }

  #setActiveIndex(index) {
    if (!this.active) return;
    this.active.activeIndex = index;
    const buttons = this.active.list.querySelectorAll('.cs-option');
    buttons.forEach((btn) => {
      const match = Number(btn.dataset.index) === index;
      btn.classList.toggle('is-active', match);
      if (match && typeof btn.scrollIntoView === 'function') {
        btn.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  #moveActive(delta) {
    if (!this.active) return;
    const options = readSelectOptions(this.active.select);
    if (!options.length) return;
    const count = options.length;
    let idx = this.active.activeIndex;
    for (let step = 0; step < count; step += 1) {
      idx = (idx + delta + count) % count;
      if (!options[idx].disabled) {
        this.#setActiveIndex(idx);
        return;
      }
    }
  }

  #jumpEdge(toEnd) {
    if (!this.active) return;
    const options = readSelectOptions(this.active.select);
    const indices = toEnd ? options.map((o) => o.index).reverse() : options.map((o) => o.index);
    const target = indices.find((idx) => !options[idx].disabled);
    if (target !== undefined) this.#setActiveIndex(target);
  }

  #commitOption(index) {
    if (!this.active) return;
    const { select } = this.active;
    const previousIndex = select.selectedIndex;
    const option = select.options[index];
    if (!option || option.disabled) return;

    const changed = index !== previousIndex;
    if (this.nativeIndexDesc?.set) {
      this.nativeIndexDesc.set.call(select, index);
    } else {
      select.selectedIndex = index;
    }
    this.#sync(select);

    if (changed) {
      select.dispatchEvent(new Event('input', { bubbles: true }));
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
    this.close({ restoreFocus: true });
  }

  #handleTriggerKeydown(event, select) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
      if (this.active?.select !== select) {
        event.preventDefault();
        this.#open(select);
      }
    } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      this.#handleTypeAhead(event.key, select, false);
    }
  }

  #handleGlobalKeydown(event) {
    if (!this.active) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.close({ restoreFocus: true });
      return;
    }
    if (event.key === 'Tab') {
      this.close({ restoreFocus: false });
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.#moveActive(1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.#moveActive(-1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      this.#jumpEdge(false);
    } else if (event.key === 'End') {
      event.preventDefault();
      this.#jumpEdge(true);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      this.#commitOption(this.active.activeIndex);
    } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      this.#handleTypeAhead(event.key, this.active.select, true);
    }
  }

  #handleTypeAhead(char, select, isOpen) {
    clearTimeout(this.typeAhead.timer);
    this.typeAhead.text += char.toLowerCase();
    this.typeAhead.timer = setTimeout(() => this.#clearTypeAhead(), TYPEAHEAD_RESET_MS);

    const options = readSelectOptions(select);
    const start = isOpen ? this.active.activeIndex : select.selectedIndex;
    let match = findTypeAheadMatch(options, this.typeAhead.text, start);
    if (match === -1 && this.typeAhead.text.length > 1) {
      this.typeAhead.text = char.toLowerCase();
      match = findTypeAheadMatch(options, this.typeAhead.text, start);
    }
    if (match === -1) return;

    if (isOpen) {
      this.#setActiveIndex(match);
    } else {
      if (this.nativeIndexDesc?.set) this.nativeIndexDesc.set.call(select, match);
      else select.selectedIndex = match;
      this.#sync(select);
      select.dispatchEvent(new Event('input', { bubbles: true }));
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  #clearTypeAhead() {
    clearTimeout(this.typeAhead.timer);
    this.typeAhead.timer = null;
    this.typeAhead.text = '';
  }

  #handleLabelClick(event) {
    const label = event.target?.closest?.('label[for]');
    if (!label || !label.htmlFor) return;
    const target = document.getElementById(label.htmlFor);
    if (!target || target.tagName !== 'SELECT') return;
    const entry = this.entries.get(target);
    if (!entry || entry.trigger.disabled || entry.wrap.hidden) return;
    event.preventDefault();
    entry.trigger.focus({ preventScroll: true });
    if (this.active?.select !== target) this.#open(target);
  }

  #handleViewportChange() {
    if (!this.active) return;
    if (this.active.mode === 'popover') {
      if (this.#isMobile()) {
        const select = this.active.select;
        this.close({ restoreFocus: false });
        this.#open(select);
      } else {
        this.#positionPopover();
      }
    } else if (!this.#isMobile()) {
      const select = this.active.select;
      this.close({ restoreFocus: false });
      this.#open(select);
    }
  }

  #handleScrollCapture(event) {
    if (!this.active || this.active.mode !== 'popover') return;
    if (this.active.panel.contains(event.target)) return;
    this.close({ restoreFocus: false });
  }
}

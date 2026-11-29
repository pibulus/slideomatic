// ═══════════════════════════════════════════════════════════════════════════
// Drawer Base Module
// ═══════════════════════════════════════════════════════════════════════════
//
// Provides shared drawer behaviors used throughout Slide-o-Matic.
// - Creates drawer instances with configurable hooks
// - Handles open/close animations and focus restoration
// - Implements focus trapping utilities for accessibility
//
// Dependencies: utils.js (focus helpers)
// Used by: edit-drawer.js, main.js, theme drawer implementation
//
// ═══════════════════════════════════════════════════════════════════════════

const FOCUSABLE_SELECTORS = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])'
].join(',');

function getFocusableElements(container) {
  return Array.from(container.querySelectorAll(FOCUSABLE_SELECTORS)).filter((el) =>
    !el.hasAttribute('disabled') &&
    el.getAttribute('tabindex') !== '-1' &&
    typeof el.focus === 'function' &&
    (el.offsetWidth > 0 || el.offsetHeight > 0 || el.getClientRects().length > 0)
  );
}

function trapFocus(event, container) {
  if (event.key !== 'Tab') return;
  const focusable = getFocusableElements(container);
  if (focusable.length === 0) {
    event.preventDefault();
    container.setAttribute('tabindex', '-1');
    container.focus({ preventScroll: true });
    return;
  }

  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = document.activeElement;
  const isShift = event.shiftKey;

  if (!isShift && active === last) {
    event.preventDefault();
    first.focus();
  } else if (isShift && active === first) {
    event.preventDefault();
    last.focus();
  }
}

function focusFirstElement(container) {
  const focusable = getFocusableElements(container);
  if (focusable.length > 0) {
    focusable[0].focus();
  } else {
    container.setAttribute('tabindex', '-1');
    container.focus({ preventScroll: true });
  }
}

function createDrawer(config) {
  const {
    id,
    element: elementRef,
    side = 'right',
    onOpen,
    onClose,
    trapFocus: shouldTrapFocus = true,
  } = config;

  const element = elementRef || (typeof id === 'string' ? document.getElementById(id) : null);
  if (!element) {
    throw new Error(`Drawer element "${id ?? '(unknown)'}" not found`);
  }

  if (!element.hasAttribute('aria-hidden')) {
    element.setAttribute('aria-hidden', 'true');
  }
  if (element.getAttribute('aria-hidden') !== 'false') {
    element.setAttribute('inert', '');
  }

  return {
    id: typeof id === 'string' ? id : element.id,
    element,
    side,
    onOpen,
    onClose,
    trapFocus: shouldTrapFocus,
    isOpen: element.classList.contains('is-open'),
    previousFocus: null,
    keydownHandler: null,
    clickOutsideHandler: null,
    clickOutsideTimeout: null,
  };
}

const OVERLAY_BLOCKER_SELECTOR =
  '.modal-base.is-open, .cheat-console.is-open, .image-modal.is-active, .slide-index.is-open';

function hasTopOverlay() {
  return Boolean(document.querySelector(OVERLAY_BLOCKER_SELECTOR));
}

function openDrawer(drawer) {
  if (!drawer || drawer.isOpen) return;
  const { element, trapFocus: shouldTrapFocus } = drawer;

  drawer.previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  drawer.isOpen = true;

  element.classList.remove('is-closing');
  element.removeAttribute('inert');
  element.classList.add('is-open');
  element.setAttribute('aria-hidden', 'false');

  if (shouldTrapFocus) {
    drawer.keydownHandler = (event) => {
      if (hasTopOverlay()) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        const active = document.activeElement;
        if (
          active &&
          element.contains(active) &&
          active.matches('input, textarea, select, [contenteditable="true"]')
        ) {
          active.blur();
          return;
        }
        closeDrawer(drawer, { restoreFocus: true });
        return;
      }
      if (event.key === 'Tab') {
        trapFocus(event, element);
      }
    };
    document.addEventListener('keydown', drawer.keydownHandler, true);
  }

  // Click-outside-to-close handler (ignores clicks while a modal or popover is open above drawer)
  drawer.clickOutsideHandler = (event) => {
    if (hasTopOverlay()) return;
    const target = event.target;
    if (target instanceof Element) {
      if (element.contains(target)) return;
      if (target.closest('.custom-select__dropdown, .add-slide-popover, .toast-container')) return;
    }
    closeDrawer(drawer, { restoreFocus: true });
  };
  drawer.clickOutsideTimeout = setTimeout(() => {
    drawer.clickOutsideTimeout = null;
    if (drawer.isOpen && drawer.clickOutsideHandler) {
      document.addEventListener('click', drawer.clickOutsideHandler, true);
    }
  }, 100);

  focusFirstElement(element);
  drawer.onOpen?.(drawer);
}

function closeDrawer(drawer, options = {}) {
  if (!drawer || !drawer.isOpen) return;
  const { element } = drawer;
  const { restoreFocus = true } = options;
  const target = restoreFocus && drawer.previousFocus && typeof drawer.previousFocus.focus === 'function'
    ? drawer.previousFocus
    : null;

  drawer.isOpen = false;
  target?.focus({ preventScroll: true });
  element.classList.remove('is-springing');
  element.classList.add('is-closing');
  element.setAttribute('aria-hidden', 'true');

  if (drawer.keydownHandler) {
    document.removeEventListener('keydown', drawer.keydownHandler, true);
    drawer.keydownHandler = null;
  }

  if (drawer.clickOutsideTimeout) {
    clearTimeout(drawer.clickOutsideTimeout);
    drawer.clickOutsideTimeout = null;
  }
  if (drawer.clickOutsideHandler) {
    document.removeEventListener('click', drawer.clickOutsideHandler, true);
    drawer.clickOutsideHandler = null;
  }

  let finished = false;
  const finishClose = () => {
    if (finished) return;
    finished = true;
    element.removeEventListener('animationend', onEnd);
    element.removeEventListener('transitionend', onEnd);
    element.classList.remove('is-open', 'is-closing');
    element.setAttribute('inert', '');
    drawer.previousFocus = null;
    drawer.onClose?.(drawer);
  };
  const onEnd = (event) => {
    if (event.target !== element) return;
    finishClose();
  };

  element.addEventListener('animationend', onEnd);
  element.addEventListener('transitionend', onEnd);

  // Fast fallback in case reduced-motion or mobile disables animations
  setTimeout(finishClose, 280);
}

export {
  createDrawer,
  openDrawer,
  closeDrawer,
  trapFocus,
  getFocusableElements,
  focusFirstElement,
};

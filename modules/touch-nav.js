// ═══════════════════════════════════════════════════════════════════════════
// Touch Navigation Module
// ═══════════════════════════════════════════════════════════════════════════
//
// Handles horizontal touch swipe gestures between top-level slides while
// letting native vertical scroll-snap handle multi-frame slides & long copy.
//
// ═══════════════════════════════════════════════════════════════════════════

import { vibrate } from './haptics.js';

const SWIPE_THRESHOLD = 54;
const HORIZONTAL_DOMINANCE_RATIO = 1.4;
const IGNORE_TARGET_SELECTOR =
  '.edit-drawer.is-open, .modal-base.is-open, .cheat-console.is-open, .slide-index.is-open, .image-modal.is-active, .hud, .radio-dock, pre, table, .code-card, .slide-table-wrap, input, textarea, select';

let touchStartX = 0;
let touchStartY = 0;
let multiTouchGesture = false;
let ignoredGesture = false;

let touchContext = {
  setActiveSlide: (_) => {},
  getCurrentIndex: () => 0,
  isOverview: () => false,
};

function isHorizontallyScrollable(el) {
  let node = el instanceof Element ? el : null;
  while (node && node !== document.body) {
    if (node.scrollWidth > node.clientWidth + 4) {
      const overflowX = getComputedStyle(node).overflowX;
      if (overflowX === 'auto' || overflowX === 'scroll') return true;
    }
    node = node.parentElement;
  }
  return false;
}

export function initTouchNav(partialContext = {}, targetElement = document.body) {
  touchContext = { ...touchContext, ...partialContext };

  const target = targetElement;
  target.addEventListener('touchstart', handleTouchStart, { passive: true });
  target.addEventListener('touchend', handleTouchEnd, { passive: true });

  return () => {
    target.removeEventListener('touchstart', handleTouchStart, { passive: true });
    target.removeEventListener('touchend', handleTouchEnd, { passive: true });
  };
}

function handleTouchStart(event) {
  if (touchContext.isOverview()) return;

  if (event.touches.length > 1) {
    multiTouchGesture = true;
    return;
  }

  multiTouchGesture = false;
  const target = event.target instanceof Element ? event.target : null;
  ignoredGesture = Boolean(
    target && (target.closest(IGNORE_TARGET_SELECTOR) || isHorizontallyScrollable(target))
  );
  if (ignoredGesture) return;

  touchStartX = event.changedTouches[0].screenX;
  touchStartY = event.changedTouches[0].screenY;
}

function handleTouchEnd(event) {
  if (touchContext.isOverview()) return;

  if (multiTouchGesture) {
    if (event.touches.length === 0) {
      multiTouchGesture = false;
    }
    return;
  }

  if (ignoredGesture) {
    ignoredGesture = false;
    return;
  }

  const touchEndX = event.changedTouches[0].screenX;
  const touchEndY = event.changedTouches[0].screenY;
  const deltaX = touchEndX - touchStartX;
  const deltaY = touchEndY - touchStartY;

  if (
    Math.abs(deltaX) > SWIPE_THRESHOLD &&
    Math.abs(deltaX) > Math.abs(deltaY) * HORIZONTAL_DOMINANCE_RATIO
  ) {
    vibrate('medium');
    if (deltaX > 0) {
      touchContext.setActiveSlide(touchContext.getCurrentIndex() - 1, 0);
    } else {
      touchContext.setActiveSlide(touchContext.getCurrentIndex() + 1, 0);
    }
  }
}

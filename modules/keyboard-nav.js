// ═══════════════════════════════════════════════════════════════════════════
// Keyboard Navigation Module (2D Slides + Multi-Frame + Undo/Redo)
// ═══════════════════════════════════════════════════════════════════════════

const defaultContext = {
  isOverview: () => false,
  moveOverviewCursorBy: (_x, _y) => {},
  exitOverview: (_targetIndex) => {},
  getOverviewCursor: () => 0,
  toggleOverview: () => {},
  toggleSpeakerNotes: () => {},
  setActiveSlide: (_index, _frame) => {},
  stepNext: () => {},
  stepPrev: () => {},
  stepVertical: (_delta) => false,
  getCurrentIndex: () => 0,
  getSlideCount: () => 0,
  toggleEditDrawer: () => {},
  toggleDeckPanel: () => {},
  openDeckPanel: () => {},
  randomizeTheme: () => {},
  toggleVoiceRecording: (_mode) => {},
  toggleKeyboardHelp: () => {},
  toggleSlideIndex: () => {},
  toggleHud: () => {},
  toggleRadio: () => {},
  undo: () => false,
  redo: () => false,
};

const BLOCKING_OVERLAY_SELECTOR =
  '.modal-base.is-open, .cheat-console.is-open, .slide-index.is-open, .image-modal.is-active';

let keyboardContext = { ...defaultContext };
let keydownHandler = null;

export function initKeyboardNav(partialContext = {}) {
  keyboardContext = { ...defaultContext, ...partialContext };

  if (keydownHandler) {
    document.removeEventListener('keydown', keydownHandler);
  }

  keydownHandler = (event) => {
    const target = event.target;
    const isTypingField =
      target instanceof HTMLElement &&
      (target.matches('input, textarea, select') || target.isContentEditable);

    // Undo / Redo when not focused inside a text input (preserves native field undo)
    if ((event.metaKey || event.ctrlKey) && !event.altKey) {
      if (!isTypingField && !document.querySelector(BLOCKING_OVERLAY_SELECTOR)) {
        const lower = event.key.toLowerCase();
        if (lower === 'z' && !event.shiftKey) {
          if (keyboardContext.undo?.()) {
            event.preventDefault();
          }
          return;
        }
        if ((lower === 'z' && event.shiftKey) || (lower === 'y' && event.ctrlKey)) {
          if (keyboardContext.redo?.()) {
            event.preventDefault();
          }
          return;
        }
      }
      return;
    }

    if (event.altKey || isTypingField) {
      return;
    }

    // Disable global shortcuts whenever a modal, lightbox, console, or jump list is open
    if (document.querySelector(BLOCKING_OVERLAY_SELECTOR)) {
      return;
    }

    const context = keyboardContext;
    const { key } = event;
    const lowerKey = key.toLowerCase();

    const isInteractiveTarget =
      target instanceof HTMLElement &&
      Boolean(
        target.closest(
          'button, a, summary, [role="button"], [role="tab"], [role="radio"], [role="slider"], .edit-drawer.is-open'
        )
      );

    if (context.isOverview()) {
      if (key === 'ArrowRight') {
        event.preventDefault();
        context.moveOverviewCursorBy(1, 0);
        return;
      }
      if (key === 'ArrowLeft') {
        event.preventDefault();
        context.moveOverviewCursorBy(-1, 0);
        return;
      }
      if (key === 'ArrowDown') {
        event.preventDefault();
        context.moveOverviewCursorBy(0, 1);
        return;
      }
      if (key === 'ArrowUp') {
        event.preventDefault();
        context.moveOverviewCursorBy(0, -1);
        return;
      }
      if (key === 'Enter' || (key === ' ' && !isInteractiveTarget)) {
        event.preventDefault();
        context.exitOverview(context.getOverviewCursor());
        return;
      }
      if (key === 'Escape') {
        event.preventDefault();
        context.exitOverview();
        return;
      }
      if (key === 'Home' || key === 'End') {
        event.preventDefault();
        context.moveOverviewCursorBy(key === 'Home' ? -9999 : 9999, 0);
        return;
      }
    }

    // Space / Shift+Space: linear step through frames and slides (ideal for presenting)
    if (key === ' ' && !isInteractiveTarget) {
      event.preventDefault();
      if (event.shiftKey) {
        context.stepPrev();
      } else {
        context.stepNext();
      }
      return;
    }

    if (key === 'Backspace' && !isInteractiveTarget) {
      event.preventDefault();
      context.stepPrev();
      return;
    }

    // ArrowDown / ArrowUp: vertical frames within multi-frame slides (falls through to native scroll if single-frame)
    if (key === 'ArrowDown' && !isInteractiveTarget) {
      if (context.stepVertical(1)) {
        event.preventDefault();
      }
      return;
    }

    if (key === 'ArrowUp' && !isInteractiveTarget) {
      if (context.stepVertical(-1)) {
        event.preventDefault();
      }
      return;
    }

    // Hardware presenter clickers send PageDown / PageUp
    if (key === 'PageDown') {
      event.preventDefault();
      context.stepNext();
      return;
    }

    if (key === 'PageUp') {
      event.preventDefault();
      context.stepPrev();
      return;
    }

    if (key === 'ArrowRight' && !isInteractiveTarget) {
      event.preventDefault();
      context.setActiveSlide(context.getCurrentIndex() + 1, 0);
      return;
    }

    if (key === 'ArrowLeft' && !isInteractiveTarget) {
      event.preventDefault();
      context.setActiveSlide(context.getCurrentIndex() - 1, 0);
      return;
    }

    if (key === 'Home' && !isInteractiveTarget) {
      event.preventDefault();
      context.setActiveSlide(0, 0);
      return;
    }

    if (key === 'End' && !isInteractiveTarget) {
      event.preventDefault();
      context.setActiveSlide(Math.max(0, context.getSlideCount() - 1), 0);
      return;
    }

    if (lowerKey === 'o') {
      event.preventDefault();
      context.toggleOverview();
      return;
    }

    if (lowerKey === 'n') {
      event.preventDefault();
      context.toggleSpeakerNotes();
      return;
    }

    if (lowerKey === 'e') {
      event.preventDefault();
      context.toggleEditDrawer();
      return;
    }

    if (lowerKey === 'v') {
      event.preventDefault();
      context.toggleVoiceRecording('add');
      return;
    }

    if (lowerKey === 's') {
      event.preventDefault();
      if (typeof context.toggleDeckPanel === 'function') {
        context.toggleDeckPanel();
      } else {
        context.openDeckPanel();
      }
      return;
    }

    if (lowerKey === 't') {
      event.preventDefault();
      context.randomizeTheme?.();
      return;
    }

    if (lowerKey === 'h') {
      event.preventDefault();
      context.toggleHud();
      return;
    }

    if (lowerKey === 'i') {
      event.preventDefault();
      context.toggleSlideIndex();
      return;
    }

    if (lowerKey === 'r') {
      event.preventDefault();
      context.toggleRadio();
      return;
    }

    if (lowerKey === '?' || (event.shiftKey && lowerKey === '/')) {
      event.preventDefault();
      context.toggleKeyboardHelp();
    }
  };

  document.addEventListener('keydown', keydownHandler);

  return () => {
    if (keydownHandler) {
      document.removeEventListener('keydown', keydownHandler);
      keydownHandler = null;
    }
  };
}

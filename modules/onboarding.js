import { trapFocus, focusFirstElement } from './utils.js';

let previousFocus = null;
let keydownHandler = null;

// Kept as harmless exported stubs in case external callers still import them
export function showIntroModalIfFirstVisit() {}
export function showKeyboardHintsIfFirstVisit() {}

export function toggleKeyboardHelp() {
  const modal = document.getElementById('hints-modal');
  if (!modal) return;

  const isOpen =
    modal.getAttribute('aria-hidden') === 'false' ||
    modal.classList.contains('is-open');
  if (isOpen) {
    closeKeyboardHelp();
  } else {
    openKeyboardHelp();
  }
}

export function openKeyboardHelp() {
  const modal = document.getElementById('hints-modal');
  if (!modal) return;

  const voiceHint = document.getElementById('hint-voice');
  if (voiceHint) {
    const canRecord = Boolean(
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function' &&
      window.MediaRecorder
    );
    voiceHint.hidden = !canRecord;
  }

  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  modal.removeAttribute('inert');
  modal.setAttribute('aria-hidden', 'false');
  modal.classList.add('is-open');

  focusFirstElement(modal);

  if (keydownHandler) document.removeEventListener('keydown', keydownHandler, true);
  keydownHandler = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeKeyboardHelp();
    } else if (e.key === 'Tab') {
      trapFocus(e, modal);
    }
  };
  document.addEventListener('keydown', keydownHandler, true);

  setupKeyboardHelpListeners();
}

export function closeKeyboardHelp() {
  const modal = document.getElementById('hints-modal');
  if (!modal || !modal.classList.contains('is-open')) return;

  if (previousFocus && typeof previousFocus.focus === 'function') {
    previousFocus.focus({ preventScroll: true });
    previousFocus = null;
  }

  modal.setAttribute('aria-hidden', 'true');
  modal.setAttribute('inert', '');
  modal.classList.remove('is-open');

  if (keydownHandler) {
    document.removeEventListener('keydown', keydownHandler, true);
    keydownHandler = null;
  }
}

function setupKeyboardHelpListeners() {
  const closeBtn = /** @type {HTMLElement | null} */ (document.getElementById('hints-modal-close'));
  const gotItBtn = /** @type {HTMLElement | null} */ (document.getElementById('hints-modal-got-it'));
  const backdrop = /** @type {HTMLElement | null} */ (document.querySelector('.hints-modal__backdrop'));

  if (closeBtn && !closeBtn.dataset.listenerAttached) {
    closeBtn.addEventListener('click', closeKeyboardHelp);
    closeBtn.dataset.listenerAttached = 'true';
  }

  if (gotItBtn && !gotItBtn.dataset.listenerAttached) {
    gotItBtn.addEventListener('click', closeKeyboardHelp);
    gotItBtn.dataset.listenerAttached = 'true';
  }

  if (backdrop && !backdrop.dataset.listenerAttached) {
    backdrop.addEventListener('click', closeKeyboardHelp);
    backdrop.dataset.listenerAttached = 'true';
  }
}

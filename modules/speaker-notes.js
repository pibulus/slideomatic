import { slides, currentIndex, currentFrameIndex } from './state.js';
import { trapFocus, focusFirstElement } from './utils.js';

let previousFocus = null;
let keydownHandler = null;
let stepSlideCallback = null;
let stepFrameCallback = null;

function resolveActiveNotes() {
  const currentSlide = slides[currentIndex];
  const frames = Array.isArray(currentSlide?.frames) && currentSlide.frames.length > 0
    ? currentSlide.frames
    : null;
  const activeFrame = frames ? frames[Math.min(currentFrameIndex, frames.length - 1)] : null;
  const notes =
    activeFrame?.notes ||
    activeFrame?.speaker_notes ||
    currentSlide?.notes ||
    currentSlide?.speaker_notes ||
    '';

  const frameSuffix = frames && frames.length > 1
    ? ` · Frame ${Math.min(currentFrameIndex, frames.length - 1) + 1}/${frames.length}`
    : '';

  return {
    title: `Slide ${currentIndex + 1} of ${slides.length}${frameSuffix}`,
    notes,
  };
}

export function refreshSpeakerNotes() {
  const modal = document.getElementById('notes-modal');
  if (!modal || !modal.classList.contains('is-open')) return;

  const { title, notes } = resolveActiveNotes();
  const slideTitle = document.getElementById('notes-slide-title');
  const notesText = document.getElementById('notes-text');
  const prevBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('notes-prev-btn'));
  const nextBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('notes-next-btn'));

  if (slideTitle) slideTitle.textContent = title;
  if (notesText) notesText.textContent = notes || 'No speaker notes for this slide.';
  if (prevBtn) prevBtn.disabled = currentIndex <= 0;
  if (nextBtn) nextBtn.disabled = currentIndex >= slides.length - 1;
}

export function toggleSpeakerNotes() {
  const modal = document.getElementById('notes-modal');
  if (!modal) return;

  if (modal.classList.contains('is-open')) {
    closeSpeakerNotes(modal);
  } else {
    openSpeakerNotes(modal);
  }
}

function openSpeakerNotes(modal) {
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  modal.removeAttribute('inert');
  modal.classList.add('is-open');
  modal.setAttribute('aria-hidden', 'false');
  refreshSpeakerNotes();
  focusFirstElement(modal);

  if (keydownHandler) {
    document.removeEventListener('keydown', keydownHandler, true);
  }
  keydownHandler = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeSpeakerNotes(modal);
      return;
    }
    if (event.key === 'ArrowRight' || event.key === 'PageDown') {
      event.preventDefault();
      stepSlideCallback?.(1);
      refreshSpeakerNotes();
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
      event.preventDefault();
      stepSlideCallback?.(-1);
      refreshSpeakerNotes();
      return;
    }
    if (event.key === 'ArrowDown' && stepFrameCallback) {
      event.preventDefault();
      stepFrameCallback(1);
      refreshSpeakerNotes();
      return;
    }
    if (event.key === 'ArrowUp' && stepFrameCallback) {
      event.preventDefault();
      stepFrameCallback(-1);
      refreshSpeakerNotes();
      return;
    }
    if (event.key === 'Tab') {
      trapFocus(event, modal);
    }
  };
  document.addEventListener('keydown', keydownHandler, true);
}

function closeSpeakerNotes(modal) {
  if (!modal.classList.contains('is-open')) return;

  if (keydownHandler) {
    document.removeEventListener('keydown', keydownHandler, true);
    keydownHandler = null;
  }

  const target = previousFocus && typeof previousFocus.focus === 'function'
    ? previousFocus
    : null;
  previousFocus = null;
  target?.focus({ preventScroll: true });

  modal.classList.remove('is-open');
  modal.setAttribute('aria-hidden', 'true');
  modal.setAttribute('inert', '');
}

export function initSpeakerNotes({ onStepSlide, onStepFrame } = {}) {
  if (typeof onStepSlide === 'function') stepSlideCallback = onStepSlide;
  if (typeof onStepFrame === 'function') stepFrameCallback = onStepFrame;

  const notesModal = document.getElementById('notes-modal');
  if (!notesModal) return;

  const closeBtn = notesModal.querySelector('.notes-modal__close');
  const backdrop = notesModal.querySelector('.notes-modal__backdrop');
  const prevBtn = document.getElementById('notes-prev-btn');
  const nextBtn = document.getElementById('notes-next-btn');

  closeBtn?.addEventListener('click', () => closeSpeakerNotes(notesModal));
  backdrop?.addEventListener('click', () => closeSpeakerNotes(notesModal));
  prevBtn?.addEventListener('click', () => {
    stepSlideCallback?.(-1);
    refreshSpeakerNotes();
  });
  nextBtn?.addEventListener('click', () => {
    stepSlideCallback?.(1);
    refreshSpeakerNotes();
  });
}

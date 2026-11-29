import { trapFocus } from './utils.js';
import { iconSvg } from './icons.js';

let getSlides = () => [];
let getCurrentIndex = () => 0;
let setActiveSlide = () => {};

let panel = null;
let panelContent = null;
let listEl = null;
let entries = [];
let isOpen = false;
let previousFocus = null;

export function initSlideIndex({ getSlides: gs, getCurrentIndex: gci, setActiveSlide: sas }) {
  getSlides = typeof gs === 'function' ? gs : getSlides;
  getCurrentIndex = typeof gci === 'function' ? gci : getCurrentIndex;
  setActiveSlide = typeof sas === 'function' ? sas : setActiveSlide;
  ensurePanel();
}

export function refreshSlideIndex() {
  ensurePanel();
  if (!listEl) return;
  entries = getSlides()
    .map((slide, index) => ({ slide, index }))
    .filter(({ slide }) => slide && slide.type !== '_schema');

  listEl.innerHTML = '';

  if (entries.length === 0) {
    const emptyState = document.createElement('li');
    emptyState.className = 'slide-index__empty';
    emptyState.textContent = 'No slides available.';
    listEl.appendChild(emptyState);
    return;
  }

  entries.forEach(({ slide, index }) => {
    const item = document.createElement('li');
    item.className = 'slide-index__item';
    item.dataset.slideIndex = String(index);

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'slide-index__button';

    const number = document.createElement('span');
    number.className = 'slide-index__number';
    number.textContent = String(index + 1).padStart(2, '0');

    const label = document.createElement('span');
    label.className = 'slide-index__label';
    label.textContent = deriveSlideLabel(slide, index);

    button.append(number, label);

    if (Array.isArray(slide?.frames) && slide.frames.length > 1) {
      const framesPill = document.createElement('span');
      framesPill.className = 'slide-index__frames';
      framesPill.textContent = `${slide.frames.length}f`;
      framesPill.title = `${slide.frames.length} vertical frames`;
      button.appendChild(framesPill);
    }

    button.addEventListener('click', () => {
      closeSlideIndex();
      setActiveSlide(index);
    });

    item.appendChild(button);
    listEl.appendChild(item);
  });

  updateSlideIndexHighlight(getCurrentIndex());
}

export function toggleSlideIndex() {
  if (isOpen) {
    closeSlideIndex();
  } else {
    openSlideIndex();
  }
}

export function openSlideIndex() {
  ensurePanel();
  if (isOpen) return;
  refreshSlideIndex();
  if (!entries.length) return;

  isOpen = true;
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  panel.removeAttribute('inert');
  panel.classList.remove('is-closing');
  panel.classList.add('is-open');
  panel.setAttribute('aria-hidden', 'false');
  document.addEventListener('keydown', handleKeydown, true);
  updateSlideIndexHighlight(getCurrentIndex());

  const currentButton = listEl?.querySelector(`.slide-index__item[data-slide-index="${getCurrentIndex()}"] button`);
  requestAnimationFrame(() => {
    (currentButton || panelContent)?.focus({ preventScroll: true });
  });
}

export function closeSlideIndex() {
  if (!isOpen || !panel) return;

  isOpen = false;
  document.removeEventListener('keydown', handleKeydown, true);

  const target = previousFocus && typeof previousFocus.focus === 'function'
    ? previousFocus
    : document.getElementById('hud-counter');
  previousFocus = null;
  target?.focus({ preventScroll: true });

  panel.classList.add('is-closing');
  let finished = false;
  const finishClose = () => {
    if (finished || !panel) return;
    finished = true;
    panelContent?.removeEventListener('transitionend', onEnd);
    panel.classList.remove('is-open', 'is-closing');
    panel.setAttribute('aria-hidden', 'true');
    panel.setAttribute('inert', '');
  };
  const onEnd = (event) => {
    if (event.target !== panelContent) return;
    finishClose();
  };
  panelContent?.addEventListener('transitionend', onEnd);
  setTimeout(finishClose, 280);
}

export function updateSlideIndexHighlight(activeIndex) {
  if (!listEl) return;
  listEl.querySelectorAll('.slide-index__item.is-current').forEach((item) => {
    item.classList.remove('is-current');
  });
  const currentItem = listEl.querySelector(`.slide-index__item[data-slide-index="${activeIndex}"]`);
  if (currentItem) {
    currentItem.classList.add('is-current');
    if (isOpen) {
      currentItem.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }
}

function handleKeydown(event) {
  if (!isOpen || !panelContent) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    closeSlideIndex();
    return;
  }
  if (event.key === 'Tab') {
    trapFocus(event, panelContent);
  }
}

function ensurePanel() {
  if (panel) return;

  panel = document.createElement('div');
  panel.id = 'slide-index';
  panel.className = 'slide-index';
  panel.setAttribute('aria-hidden', 'true');
  panel.setAttribute('inert', '');

  const backdrop = document.createElement('div');
  backdrop.className = 'slide-index__backdrop';
  backdrop.dataset.indexClose = 'true';

  panelContent = document.createElement('aside');
  panelContent.className = 'slide-index__panel';
  panelContent.setAttribute('role', 'dialog');
  panelContent.setAttribute('aria-modal', 'true');
  panelContent.setAttribute('aria-label', 'Jump to slide');

  const header = document.createElement('header');
  header.className = 'slide-index__header';

  const title = document.createElement('h2');
  title.className = 'slide-index__title';
  title.textContent = 'Jump List';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'slide-index__close chrome-close';
  closeBtn.setAttribute('aria-label', 'Close slide index');
  closeBtn.dataset.indexClose = 'true';
  closeBtn.innerHTML = iconSvg('close', { size: 16, strokeWidth: 2.3 });

  header.append(title, closeBtn);

  const body = document.createElement('div');
  body.className = 'slide-index__body';

  listEl = document.createElement('ol');
  listEl.className = 'slide-index__list';

  body.appendChild(listEl);

  const footer = document.createElement('div');
  footer.className = 'slide-index__footer';
  footer.textContent = 'Press I anytime to jump between slides.';

  panelContent.append(header, body, footer);
  panel.append(backdrop, panelContent);
  document.body.appendChild(panel);

  panel.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target.closest('[data-index-close]') : null;
    if (target) {
      closeSlideIndex();
    }
  });
}

function deriveSlideLabel(slide, index) {
  const firstFrame = Array.isArray(slide?.frames) && slide.frames.length > 0 ? slide.frames[0] : slide;
  const primary =
    slide?.title ||
    slide?.headline ||
    slide?.quote ||
    slide?.description ||
    firstFrame?.title ||
    firstFrame?.headline ||
    firstFrame?.quote ||
    firstFrame?.description;
  const secondary = slide?.badge || firstFrame?.badge;
  let text = primary || secondary || `Slide ${index + 1}`;
  if (secondary && primary && secondary !== primary) {
    text = `${secondary} — ${primary}`;
  }
  return text.length > 80 ? `${text.slice(0, 77)}…` : text;
}

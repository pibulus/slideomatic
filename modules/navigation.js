// ═══════════════════════════════════════════════════════════════════════════
// Navigation Module (2D Slide + Vertical Multi-Frame Engine)
// ═══════════════════════════════════════════════════════════════════════════

import {
  slides,
  slideElements,
  currentIndex,
  setCurrentIndex,
  currentFrameIndex,
  setCurrentFrameIndex,
  slideFramePositions,
  isOverview,
  setOverview,
  overviewCursor,
  setOverviewCursor,
  lastOverviewHighlight,
  setLastOverviewHighlight,
  overviewRowCount,
  setOverviewRowCount,
  overviewColumnCount,
  setOverviewColumnCount,
  slideScrollPositions,
  isEditDrawerOpen,
  addPreloadedImage,
  hasPreloadedImage,
} from './state.js';
import { clamp } from './utils.js';
import { slidesRoot, currentCounter, totalCounter, progressBar } from './dom-refs.js';
import { loadLazyImage } from './lazy-images.js';
import { closeSlideIndex, updateSlideIndexHighlight } from './slide-index.js';
import { closeZLayer } from './z-layers.js';
import { refreshSpeakerNotes } from './speaker-notes.js';
import { getFrameCount, clampFrameIndex } from './slide-frames.js';
import { vibrate } from './haptics.js';

let closeThemeDrawerHook = () => {};
let getEditDrawerContextHook = () => ({
  getSlides: () => slides,
  getCurrentIndex: () => currentIndex,
  getCurrentFrameIndex: () => currentFrameIndex,
});
let renderEditFormHook = (_context) => {};
let flushEditDrawerHook = (_context) => {};
let toggleSpeakerNotesHook = () => {};
let onSlideChangeHook = (_index, _frameIndex) => {};

let glideAnimationFrame = null;
let frameObserver = null;
let frameScrollSyncLockUntil = 0;

function prefersReducedMotion() {
  return typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function cancelGlide() {
  if (glideAnimationFrame) {
    cancelAnimationFrame(glideAnimationFrame);
    glideAnimationFrame = null;
  }
}

function startGlide(target) {
  if (!slidesRoot) return;
  cancelGlide();
  if (prefersReducedMotion()) {
    slidesRoot.scrollTop = target;
    return;
  }
  const duration = 380;
  const start = slidesRoot.scrollTop;
  const distance = target - start;
  if (Math.abs(distance) < 1) {
    slidesRoot.scrollTop = target;
    return;
  }

  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
  const initialTime = performance.now();

  const step = (now) => {
    const elapsed = now - initialTime;
    const progress = Math.min(elapsed / duration, 1);
    const eased = easeOutCubic(progress);
    slidesRoot.scrollTop = start + distance * eased;

    if (progress < 1) {
      glideAnimationFrame = requestAnimationFrame(step);
    } else {
      glideAnimationFrame = null;
    }
  };

  glideAnimationFrame = requestAnimationFrame(step);
}

function glideToSlide(slide) {
  if (!slidesRoot || !slide) return;
  const containerRect = slidesRoot.getBoundingClientRect();
  const slideRect = slide.getBoundingClientRect();
  const delta = slideRect.top - containerRect.top;
  const rawTarget = slidesRoot.scrollTop + delta - (slidesRoot.clientHeight - slideRect.height) / 2;
  const maxScroll = Math.max(slidesRoot.scrollHeight - slidesRoot.clientHeight, 0);
  startGlide(clamp(rawTarget, 0, maxScroll));
}

function bindGlideInterruptions(shouldBind) {
  if (!slidesRoot) return;
  const events = ['wheel', 'pointerdown', 'touchstart'];
  events.forEach((eventName) => {
    if (shouldBind) {
      slidesRoot.addEventListener(eventName, cancelGlide, { passive: true });
    } else {
      slidesRoot.removeEventListener(eventName, cancelGlide, { passive: true });
    }
  });
}

function disconnectFrameObserver() {
  if (frameObserver) {
    frameObserver.disconnect();
    frameObserver = null;
  }
}

function attachFrameObserver(slideEl, slideIndex) {
  disconnectFrameObserver();
  if (!slideEl || !slideEl.classList.contains('slide--multiframe')) return;
  const track = slideEl.querySelector('.slide__frame-track');
  const frameEls = Array.from(slideEl.querySelectorAll('.slide__frame'));
  if (!track || frameEls.length <= 1 || typeof IntersectionObserver !== 'function') return;

  frameObserver = new IntersectionObserver(
    (entries) => {
      if (isOverview || currentIndex !== slideIndex) return;
      if (Date.now() < frameScrollSyncLockUntil) return;
      let best = null;
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        if (!best || entry.intersectionRatio > best.intersectionRatio) {
          best = entry;
        }
      }
      if (!best) return;
      const idx = Number.parseInt(best.target.dataset.frameIndex || '0', 10);
      if (Number.isNaN(idx) || idx === currentFrameIndex) return;
      syncActiveFrameState(slideEl, slideIndex, idx, { fromScroll: true });
    },
    { root: track, threshold: [0.55, 0.75] }
  );

  frameEls.forEach((frameEl) => frameObserver.observe(frameEl));
}

function syncActiveFrameState(slideEl, slideIndex, frameIndex, { fromScroll = false } = {}) {
  const slideData = slides[slideIndex];
  const clampedFrame = clampFrameIndex(slideData, frameIndex);
  const changed = clampedFrame !== currentFrameIndex;

  if (isEditDrawerOpen && changed && fromScroll) {
    flushEditDrawerHook(getEditDrawerContextHook());
  }

  setCurrentFrameIndex(clampedFrame);
  slideFramePositions.set(slideIndex, clampedFrame);

  if (slideEl) {
    slideEl.dataset.activeFrame = String(clampedFrame);
    const frameEls = slideEl.querySelectorAll('.slide__frame');
    frameEls.forEach((el, idx) => {
      const isCurrent = idx === clampedFrame;
      el.classList.toggle('is-active-frame', isCurrent);
      el.setAttribute('aria-current', isCurrent ? 'step' : 'false');
    });

    const pips = slideEl.querySelectorAll('.slide__frame-pip');
    pips.forEach((pip, idx) => {
      const isCurrent = idx === clampedFrame;
      pip.classList.toggle('is-active', isCurrent);
      pip.setAttribute('aria-current', isCurrent ? 'step' : 'false');
    });

    const cue = slideEl.querySelector('.slide__frame-cue');
    if (cue) {
      cue.hidden = clampedFrame >= frameEls.length - 1;
    }

    const activeFrameEl = frameEls[clampedFrame];
    activeFrameEl?.querySelectorAll('img[data-src]').forEach(loadLazyImage);
  }

  updateHud();
  refreshSpeakerNotes();
  if (isEditDrawerOpen && changed) {
    renderEditFormHook(getEditDrawerContextHook());
  }
  onSlideChangeHook(slideIndex, clampedFrame);
}

export function rebindActiveSlideFrames(slideEl, slideIndex, frameIndex = currentFrameIndex) {
  if (!slideEl) return;
  if (slideEl.classList.contains('slide--multiframe')) {
    const clamped = clampFrameIndex(slides[slideIndex], frameIndex);
    const track = slideEl.querySelector('.slide__frame-track');
    const targetFrameEl = slideEl.querySelector(`.slide__frame[data-frame-index="${clamped}"]`);
    if (track && targetFrameEl) {
      frameScrollSyncLockUntil = Date.now() + 260;
      track.scrollTop = targetFrameEl.offsetTop;
    }
    syncActiveFrameState(slideEl, slideIndex, clamped);
    attachFrameObserver(slideEl, slideIndex);
  } else {
    disconnectFrameObserver();
    setCurrentFrameIndex(0);
    slideFramePositions.set(slideIndex, 0);
  }
}

export function setActiveFrame(nextFrameIndex, { scroll = true } = {}) {
  const slideEl = slideElements[currentIndex];
  const slideData = slides[currentIndex];
  if (!slideEl || !slideData) return false;

  const frameCount = getFrameCount(slideData);
  const clamped = clampFrameIndex(slideData, nextFrameIndex);

  if (frameCount <= 1) {
    setCurrentFrameIndex(0);
    return false;
  }

  closeZLayer({ restoreFocus: false });

  if (isEditDrawerOpen && clamped !== currentFrameIndex) {
    flushEditDrawerHook(getEditDrawerContextHook());
  }

  const track = slideEl.querySelector('.slide__frame-track');
  const targetFrameEl = slideEl.querySelector(`.slide__frame[data-frame-index="${clamped}"]`);

  if (scroll && track && targetFrameEl) {
    frameScrollSyncLockUntil = Date.now() + 420;
    track.scrollTo({
      top: targetFrameEl.offsetTop,
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  }

  syncActiveFrameState(slideEl, currentIndex, clamped);
  vibrate('light');
  return true;
}

/**
 * Move vertically between frames within a multi-frame slide.
 * Respects internal overflow of the active frame before crossing a frame edge.
 * Returns `true` if a frame switch occurred.
 */
export function stepVertical(delta) {
  const slideData = slides[currentIndex];
  const slideEl = slideElements[currentIndex];
  if (!slideData || !slideEl) return false;

  const frameCount = getFrameCount(slideData);
  if (frameCount <= 1) return false;

  const activeFrameEl = slideEl.querySelector(`.slide__frame[data-frame-index="${currentFrameIndex}"]`);
  if (activeFrameEl && activeFrameEl.scrollHeight - activeFrameEl.clientHeight > 24) {
    const atTop = activeFrameEl.scrollTop <= 4;
    const atBottom = activeFrameEl.scrollTop + activeFrameEl.clientHeight >= activeFrameEl.scrollHeight - 8;
    if (delta > 0 && !atBottom) return false;
    if (delta < 0 && !atTop) return false;
  }

  const targetFrame = currentFrameIndex + delta;
  if (targetFrame < 0 || targetFrame >= frameCount) {
    return false;
  }
  return setActiveFrame(targetFrame, { scroll: true });
}

/**
 * Smart linear presenter advance: walks every frame of the active slide before
 * advancing to the next slide.
 */
export function stepNext() {
  const frameCount = getFrameCount(slides[currentIndex]);
  if (frameCount > 1 && currentFrameIndex < frameCount - 1) {
    setActiveFrame(currentFrameIndex + 1, { scroll: true });
    return;
  }
  if (currentIndex < slideElements.length - 1) {
    setActiveSlide(currentIndex + 1, 0);
  }
}

export function stepPrev() {
  const frameCount = getFrameCount(slides[currentIndex]);
  if (frameCount > 1 && currentFrameIndex > 0) {
    setActiveFrame(currentFrameIndex - 1, { scroll: true });
    return;
  }
  if (currentIndex > 0) {
    setActiveSlide(currentIndex - 1, 'last');
  }
}

export function registerNavigationHooks(hooks = {}) {
  if (typeof hooks.closeThemeDrawer === 'function') {
    closeThemeDrawerHook = hooks.closeThemeDrawer;
  }
  if (typeof hooks.getEditDrawerContext === 'function') {
    getEditDrawerContextHook = hooks.getEditDrawerContext;
  }
  if (typeof hooks.renderEditForm === 'function') {
    renderEditFormHook = hooks.renderEditForm;
  }
  if (typeof hooks.flushEditDrawer === 'function') {
    flushEditDrawerHook = hooks.flushEditDrawer;
  }
  if (typeof hooks.toggleSpeakerNotes === 'function') {
    toggleSpeakerNotesHook = hooks.toggleSpeakerNotes;
  }
  if (typeof hooks.onSlideChange === 'function') {
    onSlideChangeHook = hooks.onSlideChange;
  }
}

export function toggleOverview() {
  if (isOverview) {
    exitOverview();
    return;
  }
  enterOverview();
}

export function enterOverview() {
  closeSlideIndex();
  closeZLayer({ restoreFocus: false });
  closeThemeDrawerHook();
  disconnectFrameObserver();
  document.body.dataset.mode = 'overview';
  updateOverviewLayout();
  slideElements.forEach((slide) => {
    slide.classList.remove('is-leaving');
    slide.style.visibility = 'visible';
    slide.style.pointerEvents = 'auto';
    slide.setAttribute('aria-hidden', 'false');
    slide.tabIndex = 0;
  });
  hydrateOverviewSlides();
  setOverview(true);
  setOverviewCursor(clamp(currentIndex, 0, slideElements.length - 1));
  highlightOverviewSlide(overviewCursor, { scroll: true, focus: true });
  bindGlideInterruptions(true);
  updateOverviewButton();
}

export function exitOverview(targetIndex = currentIndex) {
  delete document.body.dataset.mode;
  setOverview(false);
  bindGlideInterruptions(false);
  slideElements.forEach((slide, index) => {
    if (index !== targetIndex) {
      slide.style.visibility = 'hidden';
      slide.style.pointerEvents = 'none';
      slide.setAttribute('aria-hidden', 'true');
    }
    slide.classList.remove('is-active');
    slide.tabIndex = -1;
  });
  setActiveSlide(targetIndex, 0);
  setOverviewCursor(currentIndex);
  setLastOverviewHighlight(overviewCursor);
  updateOverviewButton();
}

export function updateOverviewButton() {
  const overviewBtn = document.getElementById('overview-btn');
  if (!overviewBtn) return;
  const label = overviewBtn.querySelector('.hud__action-label');
  overviewBtn.classList.toggle('is-active', isOverview);
  overviewBtn.setAttribute('aria-pressed', isOverview ? 'true' : 'false');
  if (isOverview) {
    if (label) label.textContent = 'Slides';
    overviewBtn.setAttribute('aria-label', 'Exit overview (O)');
    overviewBtn.title = 'Return to active slide (O)';
  } else {
    if (label) label.textContent = 'Overview';
    overviewBtn.setAttribute('aria-label', 'View all slides (O)');
    overviewBtn.title = 'View all slides (O)';
  }
}

const OVERVIEW_NATIVE_WIDTH = 1920;
const OVERVIEW_MIN_CARD = 150;
const OVERVIEW_MAX_CARD = 520;

export function updateOverviewLayout() {
  const totalSlides = slideElements.length;
  if (!totalSlides) return;

  const viewportWidth = slidesRoot?.clientWidth || window.innerWidth;
  const isPhone = viewportWidth <= 640;
  const targetCard = isPhone ? 200 : viewportWidth <= 1024 ? 340 : 430;
  const padX = isPhone ? 14 : 40;
  const gap = isPhone ? 12 : 24;
  const available = viewportWidth - padX * 2;

  let columns = Math.max(1, Math.min(
    Math.round((available + gap) / (targetCard + gap)),
    totalSlides
  ));
  while (columns > 1 && (available - gap * (columns - 1)) / columns < OVERVIEW_MIN_CARD) {
    columns -= 1;
  }

  const cardWidth = Math.min(
    Math.floor((available - gap * (columns - 1)) / columns),
    OVERVIEW_MAX_CARD
  );

  setOverviewColumnCount(columns);
  setOverviewRowCount(Math.ceil(totalSlides / columns));
  if (slidesRoot) {
    slidesRoot.style.setProperty('--overview-column-count', overviewColumnCount);
    slidesRoot.style.setProperty('--overview-row-count', overviewRowCount);
    slidesRoot.style.setProperty('--overview-slide-width', `${cardWidth}px`);
    slidesRoot.style.setProperty('--overview-scale', String(cardWidth / OVERVIEW_NATIVE_WIDTH));
    slidesRoot.style.setProperty('--overview-gap', `${gap}px`);
    slidesRoot.style.setProperty('--overview-pad-x', `${padX}px`);
  }

  setOverviewCursor(clamp(overviewCursor, 0, totalSlides - 1));
  if (isOverview) {
    highlightOverviewSlide(overviewCursor, { scroll: false, focus: false });
  } else {
    setOverviewCursor(clamp(currentIndex, 0, totalSlides - 1));
    setLastOverviewHighlight(overviewCursor);
  }
}

export function highlightOverviewSlide(index, { scroll = true, focus = false } = {}) {
  const totalSlides = slideElements.length;
  if (!totalSlides) return;
  const clamped = clamp(index, 0, totalSlides - 1);
  const previous = slideElements[lastOverviewHighlight];
  if (previous) {
    previous.classList.remove('is-active');
    previous.tabIndex = -1;
  }

  setOverviewCursor(clamped);
  const current = slideElements[overviewCursor];
  if (current) {
    current.classList.add('is-active');
    current.tabIndex = 0;
    if (focus) {
      requestAnimationFrame(() => current.focus({ preventScroll: true }));
    }
    if (scroll) {
      glideToSlide(current);
    }
  }
  setLastOverviewHighlight(overviewCursor);
}

export function moveOverviewCursorBy(deltaColumn, deltaRow) {
  const totalSlides = slideElements.length;
  if (!totalSlides) return;
  const delta = deltaColumn + deltaRow * Math.max(1, overviewColumnCount);
  if (!delta) return;
  const nextIndex = clamp(overviewCursor + delta, 0, totalSlides - 1);
  if (nextIndex === overviewCursor) return;
  highlightOverviewSlide(nextIndex, { scroll: true, focus: true });
}

let resizeTimeout = null;
export const handleResize = () => {
  if (!slideElements.length) return;

  clearTimeout(resizeTimeout);
  resizeTimeout = setTimeout(() => {
    updateOverviewLayout();
    if (isOverview) {
      highlightOverviewSlide(overviewCursor, { scroll: false, focus: false });
    } else {
      updateScrollAffordance(currentIndex);
    }
  }, 150);
};

export function setActiveSlide(nextIndex, nextFrame = 0) {
  if (!slideElements.length) return;

  const clamped = clamp(nextIndex, 0, slideElements.length - 1);
  if (isOverview) {
    exitOverview(clamped);
    return;
  }

  closeZLayer({ restoreFocus: false });

  const targetSlideData = slides[clamped];
  const resolvedFrame = clampFrameIndex(targetSlideData, nextFrame);

  if (
    !isOverview &&
    clamped === currentIndex &&
    slideElements[currentIndex].classList.contains('is-active')
  ) {
    if (resolvedFrame !== currentFrameIndex) {
      setActiveFrame(resolvedFrame, { scroll: true });
    } else {
      updateHud();
    }
    return;
  }

  if (isEditDrawerOpen && clamped !== currentIndex) {
    flushEditDrawerHook(getEditDrawerContextHook());
  }

  const direction = clamped >= currentIndex ? 'next' : 'prev';
  const oldSlide = slideElements[currentIndex];
  if (oldSlide && oldSlide !== slideElements[clamped]) {
    slideScrollPositions.set(currentIndex, oldSlide.scrollTop);
    oldSlide.dataset.dir = direction;
    oldSlide.classList.remove('is-active');
    oldSlide.classList.add('is-leaving');
    oldSlide.style.pointerEvents = 'none';
    oldSlide.setAttribute('aria-hidden', 'true');
    oldSlide.removeAttribute('aria-current');
    setTimeout(() => {
      oldSlide.classList.remove('is-leaving');
      delete oldSlide.dataset.dir;
      if (!oldSlide.classList.contains('is-active') && !isOverview) {
        oldSlide.style.visibility = 'hidden';
      }
    }, 320);
  }

  setCurrentIndex(clamped);
  setCurrentFrameIndex(resolvedFrame);
  slideFramePositions.set(clamped, resolvedFrame);

  const newSlide = slideElements[currentIndex];
  newSlide.dataset.dir = direction;
  newSlide.style.visibility = 'visible';
  newSlide.style.pointerEvents = isOverview ? 'none' : 'auto';
  newSlide.setAttribute('aria-hidden', 'false');
  newSlide.setAttribute('aria-current', 'step');

  if (newSlide.classList.contains('slide--multiframe')) {
    const track = newSlide.querySelector('.slide__frame-track');
    const targetFrameEl = newSlide.querySelector(`.slide__frame[data-frame-index="${resolvedFrame}"]`);
    if (track) {
      frameScrollSyncLockUntil = Date.now() + 300;
      track.scrollTop = targetFrameEl ? targetFrameEl.offsetTop : 0;
    }
    syncActiveFrameState(newSlide, currentIndex, resolvedFrame);
    attachFrameObserver(newSlide, currentIndex);
  } else {
    disconnectFrameObserver();
    const previousScroll = slideScrollPositions.get(currentIndex) || 0;
    newSlide.scrollTop = previousScroll;
  }

  newSlide.querySelectorAll('img[data-src]').forEach(loadLazyImage);
  newSlide.classList.add('is-active');

  updateScrollAffordance(currentIndex);
  setOverviewCursor(currentIndex);
  setLastOverviewHighlight(currentIndex);
  updateOverviewButton();

  updateHud();
  updateSlideIndexHighlight(currentIndex);
  refreshSpeakerNotes();
  if (isEditDrawerOpen) {
    renderEditFormHook(getEditDrawerContextHook());
  }
  preloadSlideImages(currentIndex);
  preloadSlideImages(currentIndex + 1);
  preloadSlideImages(currentIndex + 2);
  onSlideChangeHook(currentIndex, resolvedFrame);
}

export function updateTotalCounter(total) {
  if (totalCounter) {
    totalCounter.textContent = total;
  }

  const progressEl = document.getElementById('hud-progress');
  if (progressEl) {
    const max = Math.max(1, total);
    progressEl.setAttribute('aria-valuemax', String(max));
    progressEl.setAttribute('aria-valuetext', `Slide ${Math.min(currentIndex + 1, max)} of ${max}`);
  }
}

export function updateHud() {
  const totalSlides = Math.max(1, slideElements.length);
  const currentSlide = slides[currentIndex];
  const frameCount = getFrameCount(currentSlide);
  const activeFrame = clampFrameIndex(currentSlide, currentFrameIndex);

  if (currentCounter) {
    const counterEl = currentCounter.parentElement;
    if (counterEl) {
      counterEl.classList.add('updating');
      setTimeout(() => counterEl.classList.remove('updating'), 220);
    }
    currentCounter.textContent = currentIndex + 1;
  }

  const frameBadge = document.querySelector('[data-counter-frame]');
  if (frameBadge) {
    if (frameCount > 1) {
      frameBadge.textContent = `${activeFrame + 1}/${frameCount}`;
      frameBadge.hidden = false;
    } else {
      frameBadge.textContent = '';
      frameBadge.hidden = true;
    }
  }

  const drawerCounter = document.getElementById('edit-drawer-counter');
  if (drawerCounter) {
    drawerCounter.textContent = frameCount > 1
      ? `${currentIndex + 1}/${totalSlides} · f${activeFrame + 1}`
      : `${currentIndex + 1} / ${totalSlides}`;
  }

  const prevDrawerBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('edit-nav-prev'));
  const nextDrawerBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('edit-nav-next'));
  if (prevDrawerBtn) prevDrawerBtn.disabled = currentIndex <= 0;
  if (nextDrawerBtn) nextDrawerBtn.disabled = currentIndex >= totalSlides - 1;

  if (progressBar) {
    const fraction = frameCount > 1 ? (activeFrame + 1) / frameCount : 1;
    const progress = ((currentIndex + fraction) / totalSlides) * 100;
    progressBar.style.width = `${progress}%`;
  }

  const progressEl = document.getElementById('hud-progress');
  if (progressEl) {
    const currentSlideNumber = Math.min(currentIndex + 1, totalSlides);
    progressEl.setAttribute('aria-valuemax', String(totalSlides));
    progressEl.setAttribute('aria-valuenow', String(currentSlideNumber));
    const valueText = frameCount > 1
      ? `Slide ${currentSlideNumber} of ${totalSlides}, frame ${activeFrame + 1} of ${frameCount}`
      : `Slide ${currentSlideNumber} of ${totalSlides}`;
    progressEl.setAttribute('aria-valuetext', valueText);
  }

  const notesIndicator = document.getElementById('notes-indicator');
  if (notesIndicator) {
    const activeFrameObj = frameCount > 1 ? currentSlide?.frames?.[activeFrame] : null;
    const hasNotes = Boolean(
      activeFrameObj?.notes ||
      activeFrameObj?.speaker_notes ||
      currentSlide?.notes ||
      currentSlide?.speaker_notes
    );
    if (hasNotes) {
      notesIndicator.removeAttribute('hidden');
      notesIndicator.setAttribute('aria-label', `Open speaker notes for slide ${currentIndex + 1}`);
      notesIndicator.onclick = toggleSpeakerNotesHook;
    } else {
      notesIndicator.setAttribute('hidden', '');
      notesIndicator.onclick = null;
    }
  }
}

export function handleSlideClick(event) {
  if (!isOverview) return;
  event.preventDefault?.();
  event.stopPropagation?.();
  const targetSlide = event.target.closest('.slide');
  if (!targetSlide) return;
  const targetIndex = Number.parseInt(targetSlide.dataset.index, 10);
  if (Number.isNaN(targetIndex)) return;
  exitOverview(targetIndex);
}

function preloadImage(src) {
  if (!src || hasPreloadedImage(src)) return;
  const img = new Image();
  img.decoding = 'async';
  img.src = src;
  addPreloadedImage(src);
}

function preloadSlideImages(index) {
  const slide = slideElements[index];
  if (!slide) return;
  const images = slide.querySelectorAll('img[data-modal-src]');
  images.forEach((img) => {
    if (img.dataset && img.dataset.src) {
      loadLazyImage(img);
    }
    const src = img.dataset.modalSrc || img.currentSrc || img.src;
    preloadImage(src);
  });
}

function hydrateOverviewSlides() {
  const totalSlides = slideElements.length;
  if (!totalSlides) return;
  let index = 0;
  const chunkSize = 4;

  const schedule = (fn) => {
    if (typeof window === 'undefined') {
      setTimeout(fn, 0);
      return;
    }
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(fn, { timeout: 200 });
      return;
    }
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(fn);
      return;
    }
    setTimeout(fn, 16);
  };

  const loadChunk = () => {
    if (!isOverview) return;
    const end = Math.min(index + chunkSize, totalSlides);
    for (; index < end; index += 1) {
      preloadSlideImages(index);
      const slide = slideElements[index];
      if (!slide) continue;
      slide.querySelectorAll('img[data-src]').forEach((img) => loadLazyImage(img));
    }
    if (index < totalSlides) schedule(loadChunk);
  };

  loadChunk();
}

export function navigateToDeckHome() {
  window.location.href = '/index.html';
}

export function updateScrollAffordance(index) {
  const slide = slideElements[index];
  if (!slide || slide.classList.contains('slide--multiframe')) {
    slide?.classList.remove('is-scrollable');
    return;
  }

  const apply = () => {
    const overflowing = slide.scrollHeight - slide.clientHeight > 24;
    const atBottom = slide.scrollTop + slide.clientHeight >= slide.scrollHeight - 8;
    slide.classList.toggle('is-scrollable', overflowing && !atBottom);
  };

  apply();

  if (slide.dataset.scrollBound === '1') return;
  slide.dataset.scrollBound = '1';
  slide.addEventListener('scroll', apply, { passive: true });
}

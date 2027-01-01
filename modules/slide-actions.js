// ═══════════════════════════════════════════════════════════════════════════
// Slide Actions Module (Mutations, Undo/Redo, Multi-Frame Safe Replacement)
// ═══════════════════════════════════════════════════════════════════════════

import {
  slides,
  slideElements,
  currentIndex,
  currentFrameIndex,
  isOverview,
  slideScrollPositions,
  slideFramePositions,
  overviewCursor,
  setSlides,
  setSlideElements,
  setCurrentIndex,
  setCurrentFrameIndex,
  setOverviewCursor,
  setActiveDeckId,
  setDeckStorageKey,
  activeDeckId,
} from './state.js';
import { persistSlides, generateDeckId } from './deck-persistence.js';
import {
  createPortableDeck,
  parsePortableDeck,
  readStoredDeckPortableMeta,
} from './deck-portable.js';
import { hydrateSlidesLocalAssets, resolvePortableSlides } from './local-assets.js';
import { clamp, deepClone } from './utils.js';
import {
  updateTotalCounter,
  updateOverviewLayout,
  highlightOverviewSlide,
  updateHud,
  setActiveSlide,
  rebindActiveSlideFrames,
} from './navigation.js';
import {
  refreshSlideIndex,
  updateSlideIndexHighlight,
} from './slide-index.js';
import { cancelPendingEditDrawerWork } from './edit-drawer.js';
import { closeZLayer } from './z-layers.js';
import { slidesRoot } from './dom-refs.js';

let showHudStatusHook = () => {};
let hideHudStatusHook = () => {};
let createSlideHook = () => {
  throw new Error('createSlide hook not registered');
};
let renderEmptyStateHook = () => {};
let cleanupSlideAssetsHook = () => {};
let getCurrentThemeHook = () => null;
let deriveDeckNameHook = () => 'Untitled Deck';
let applyThemeHook = () => {};
let setCurrentThemeHook = () => {};
let applyDeckAutoLinksHook = async () => {};
let onDeckRestoredHook = () => {};
let flushPendingEditsHook = () => ({ ok: true, invalidDraft: null });

function flushPendingEdits() {
  try {
    return flushPendingEditsHook() || { ok: true, invalidDraft: null };
  } catch (error) {
    console.warn('Could not flush pending edits before action:', error);
    return { ok: true, invalidDraft: null };
  }
}

// 30-step in-memory Undo/Redo stack
const MAX_UNDO_STEPS = 30;
const undoStack = [];
const redoStack = [];
let lastCoalescedAt = 0;
let lastCoalescedTag = '';

export function clearUndoHistory() {
  undoStack.length = 0;
  redoStack.length = 0;
  lastCoalescedAt = 0;
  lastCoalescedTag = '';
}

/**
 * Capture current slides snapshot before a mutation.
 * Pass `coalesceTag` (e.g. 'typing:2:0') to coalesce rapid keystroke autosaves.
 */
export function pushUndoSnapshot({ coalesceTag = '' } = {}) {
  const now = Date.now();
  if (coalesceTag && coalesceTag === lastCoalescedTag && now - lastCoalescedAt < 1800) {
    lastCoalescedAt = now;
    return;
  }
  undoStack.push({
    slides: deepClone(slides),
    index: currentIndex,
    frameIndex: currentFrameIndex,
  });
  if (undoStack.length > MAX_UNDO_STEPS) {
    undoStack.shift();
  }
  redoStack.length = 0;
  lastCoalescedTag = coalesceTag;
  lastCoalescedAt = now;
}

export function undoSlides() {
  if (!undoStack.length) {
    showHudStatusHook('Nothing to undo', 'info');
    setTimeout(hideHudStatusHook, 1200);
    return false;
  }
  flushPendingEdits();
  cancelPendingEditDrawerWork();
  redoStack.push({
    slides: deepClone(slides),
    index: currentIndex,
    frameIndex: currentFrameIndex,
  });
  const snapshot = undoStack.pop();
  lastCoalescedTag = '';
  setSlides(snapshot.slides);
  reloadDeck({ targetIndex: snapshot.index, targetFrame: snapshot.frameIndex, focus: true });
  persistSlides({ silent: true });
  onDeckRestoredHook();
  showHudStatusHook('Undone', 'info');
  setTimeout(hideHudStatusHook, 1200);
  return true;
}

export function redoSlides() {
  if (!redoStack.length) {
    showHudStatusHook('Nothing to redo', 'info');
    setTimeout(hideHudStatusHook, 1200);
    return false;
  }
  flushPendingEdits();
  cancelPendingEditDrawerWork();
  undoStack.push({
    slides: deepClone(slides),
    index: currentIndex,
    frameIndex: currentFrameIndex,
  });
  const snapshot = redoStack.pop();
  lastCoalescedTag = '';
  setSlides(snapshot.slides);
  reloadDeck({ targetIndex: snapshot.index, targetFrame: snapshot.frameIndex, focus: true });
  persistSlides({ silent: true });
  onDeckRestoredHook();
  showHudStatusHook('Redone', 'info');
  setTimeout(hideHudStatusHook, 1200);
  return true;
}

export function registerSlideActionHooks(hooks = {}) {
  if (typeof hooks.showHudStatus === 'function') showHudStatusHook = hooks.showHudStatus;
  if (typeof hooks.hideHudStatus === 'function') hideHudStatusHook = hooks.hideHudStatus;
  if (typeof hooks.flushPendingEdits === 'function') flushPendingEditsHook = hooks.flushPendingEdits;
  if (typeof hooks.createSlide === 'function') createSlideHook = hooks.createSlide;
  if (typeof hooks.renderEmptyState === 'function') renderEmptyStateHook = hooks.renderEmptyState;
  if (typeof hooks.cleanupSlideAssets === 'function') cleanupSlideAssetsHook = hooks.cleanupSlideAssets;
  if (typeof hooks.getCurrentTheme === 'function') getCurrentThemeHook = hooks.getCurrentTheme;
  if (typeof hooks.deriveDeckName === 'function') deriveDeckNameHook = hooks.deriveDeckName;
  if (typeof hooks.applyTheme === 'function') applyThemeHook = hooks.applyTheme;
  if (typeof hooks.setCurrentTheme === 'function') setCurrentThemeHook = hooks.setCurrentTheme;
  if (typeof hooks.applyDeckAutoLinks === 'function') applyDeckAutoLinksHook = hooks.applyDeckAutoLinks;
  if (typeof hooks.onDeckRestored === 'function') onDeckRestoredHook = hooks.onDeckRestored;
}

function shiftMapKeys(map, startIndex, delta) {
  if (!map.size || delta === 0) return;
  const updated = new Map();
  map.forEach((value, key) => {
    if (key >= startIndex) {
      const nextKey = key + delta;
      if (nextKey >= 0) updated.set(nextKey, value);
    } else {
      updated.set(key, value);
    }
  });
  map.clear();
  updated.forEach((value, key) => map.set(key, value));
}

function moveMapKey(map, fromIndex, toIndex) {
  if (!map.size || fromIndex === toIndex) return;
  const next = new Map();
  const minIdx = Math.min(fromIndex, toIndex);
  const maxIdx = Math.max(fromIndex, toIndex);
  map.forEach((val, idx) => {
    if (idx === fromIndex) {
      next.set(toIndex, val);
    } else if (fromIndex < toIndex && idx > fromIndex && idx <= toIndex) {
      next.set(idx - 1, val);
    } else if (fromIndex > toIndex && idx >= toIndex && idx < fromIndex) {
      next.set(idx + 1, val);
    } else if (idx < minIdx || idx > maxIdx) {
      next.set(idx, val);
    }
  });
  map.clear();
  next.forEach((val, key) => map.set(key, val));
}

function reindexSlides(startIndex = 0) {
  for (let index = Math.max(0, startIndex); index < slideElements.length; index += 1) {
    const slideElement = slideElements[index];
    if (!slideElement) continue;
    slideElement.dataset.index = index;
    const autoBadge = slideElement.querySelector(':scope > .badge[data-badge-auto="true"]');
    if (autoBadge) {
      autoBadge.textContent = `Slide ${index + 1}`;
    }
  }
}

export function insertSlideAt(index, slideData, options = {}) {
  const { activate = false, recordUndo = true, persist = true } = options;
  if (index < 0) index = 0;
  if (index > slides.length) index = slides.length;

  flushPendingEdits();
  if (recordUndo) {
    pushUndoSnapshot();
  }

  slides.splice(index, 0, slideData);
  shiftMapKeys(slideScrollPositions, index, 1);
  shiftMapKeys(slideFramePositions, index, 1);

  const newSlideElement = createSlideHook(slideData, index);
  if (isOverview) {
    newSlideElement.style.visibility = 'visible';
    newSlideElement.style.pointerEvents = 'auto';
    newSlideElement.setAttribute('aria-hidden', 'false');
    newSlideElement.tabIndex = 0;
  } else {
    newSlideElement.style.visibility = 'hidden';
    newSlideElement.style.pointerEvents = 'none';
    newSlideElement.setAttribute('aria-hidden', 'true');
    newSlideElement.tabIndex = -1;
  }

  const existingElement = slideElements[index];
  if (existingElement && existingElement.parentElement) {
    existingElement.parentElement.insertBefore(newSlideElement, existingElement);
  } else {
    slidesRoot?.appendChild(newSlideElement);
  }

  slideElements.splice(index, 0, newSlideElement);
  reindexSlides(index);

  updateTotalCounter(slideElements.length);
  updateOverviewLayout();
  refreshSlideIndex();

  if (!activate) {
    if (!isOverview && index <= currentIndex) {
      setCurrentIndex(clamp(currentIndex + 1, 0, slideElements.length - 1));
    }
    if (isOverview && index <= overviewCursor) {
      setOverviewCursor(clamp(overviewCursor + 1, 0, slideElements.length - 1));
    }
  }

  if (activate) {
    if (isOverview) {
      highlightOverviewSlide(index);
    } else {
      setActiveSlide(index, 0);
    }
  } else if (!isOverview) {
    updateHud();
  } else {
    setOverviewCursor(clamp(overviewCursor, 0, slideElements.length - 1));
    highlightOverviewSlide(overviewCursor, { scroll: false });
  }

  updateSlideIndexHighlight(isOverview ? overviewCursor : currentIndex);
  if (persist) {
    persistSlides();
  }

  return newSlideElement;
}

export function removeSlideAt(index, options = {}) {
  const { focus = true, recordUndo = true } = options;
  if (index < 0 || index >= slides.length) return;

  flushPendingEdits();
  if (recordUndo) {
    pushUndoSnapshot();
  }

  cancelPendingEditDrawerWork();
  cleanupSlideAssetsHook(slides[index]);

  slides.splice(index, 1);
  persistSlides();
  slideScrollPositions.delete(index);
  slideFramePositions.delete(index);
  shiftMapKeys(slideScrollPositions, index + 1, -1);
  shiftMapKeys(slideFramePositions, index + 1, -1);

  const [removedElement] = slideElements.splice(index, 1);
  if (removedElement && removedElement.parentElement) {
    removedElement.parentElement.removeChild(removedElement);
  }

  if (!slideElements.length) {
    slidesRoot.innerHTML = '';
    renderEmptyStateHook();
    updateTotalCounter(0);
    setCurrentIndex(0);
    setCurrentFrameIndex(0);
    updateHud();
    refreshSlideIndex();
    updateOverviewLayout();
    return;
  }

  reindexSlides(index);
  updateTotalCounter(slideElements.length);
  updateOverviewLayout();
  refreshSlideIndex();

  if (isOverview) {
    setOverviewCursor(clamp(overviewCursor, 0, slideElements.length - 1));
    highlightOverviewSlide(overviewCursor, { scroll: false });
    updateSlideIndexHighlight(overviewCursor);
    return;
  }

  const nextIndex = clamp(currentIndex >= index ? currentIndex - 1 : currentIndex, 0, slideElements.length - 1);

  if (focus) {
    setActiveSlide(nextIndex, 0);
  } else {
    setCurrentIndex(nextIndex);
    setCurrentFrameIndex(0);
    updateHud();
    updateSlideIndexHighlight(currentIndex);
  }
}

export function replaceSlideAt(index, options = {}) {
  const { focus = false, persist = true, frameIndex = null } = options;
  if (index < 0 || index >= slides.length) return;

  const existing = slideElements[index];
  if (!existing || !existing.parentElement) {
    reloadDeck({
      targetIndex: index,
      targetFrame: frameIndex ?? currentFrameIndex,
      focus,
    });
    if (persist) persistSlides();
    return;
  }

  const previousScroll = existing.scrollTop;
  slideScrollPositions.set(index, previousScroll);

  const oldPlaceholders = existing.querySelectorAll('.image-placeholder');
  oldPlaceholders.forEach((placeholder) => {
    delete placeholder._imageRef;
  });

  const slideData = slides[index];
  const newSlide = createSlideHook(slideData, index);
  newSlide.style.visibility = existing.style.visibility;
  newSlide.style.pointerEvents = existing.style.pointerEvents;
  newSlide.setAttribute('aria-hidden', existing.getAttribute('aria-hidden') ?? 'true');
  newSlide.tabIndex = existing.tabIndex;

  existing.replaceWith(newSlide);
  slideElements[index] = newSlide;

  const wasActive = index === currentIndex && !isOverview;
  const targetFrame = frameIndex !== null ? frameIndex : currentFrameIndex;

  if (wasActive) {
    newSlide.classList.add('is-active');
    newSlide.style.visibility = 'visible';
    newSlide.style.pointerEvents = 'auto';
    newSlide.setAttribute('aria-hidden', 'false');

    if (newSlide.classList.contains('slide--multiframe')) {
      rebindActiveSlideFrames(newSlide, index, targetFrame);
    } else {
      rebindActiveSlideFrames(newSlide, index, 0);
      const scrollOffset = slideScrollPositions.get(index) ?? previousScroll ?? 0;
      requestAnimationFrame(() => {
        newSlide.scrollTop = scrollOffset;
        if (focus) {
          newSlide.focus({ preventScroll: true });
        }
      });
    }
  } else if (isOverview) {
    newSlide.style.visibility = 'visible';
    newSlide.style.pointerEvents = 'auto';
    newSlide.setAttribute('aria-hidden', 'false');
  } else {
    newSlide.style.visibility = 'hidden';
    newSlide.style.pointerEvents = 'none';
    newSlide.setAttribute('aria-hidden', 'true');
  }

  updateOverviewLayout();
  refreshSlideIndex();
  updateSlideIndexHighlight(currentIndex);
  if (wasActive && !isOverview) {
    updateHud();
  }
  if (persist) {
    persistSlides();
  }
}

export function moveSlide(fromIndex, toIndex) {
  if (
    fromIndex < 0 ||
    fromIndex >= slides.length ||
    toIndex < 0 ||
    toIndex >= slides.length ||
    fromIndex === toIndex
  ) {
    return false;
  }

  flushPendingEdits();
  pushUndoSnapshot();
  moveMapKey(slideScrollPositions, fromIndex, toIndex);
  moveMapKey(slideFramePositions, fromIndex, toIndex);

  const [movedSlide] = slides.splice(fromIndex, 1);
  slides.splice(toIndex, 0, movedSlide);

  const [movedElement] = slideElements.splice(fromIndex, 1);
  slideElements.splice(toIndex, 0, movedElement);

  if (movedElement && slidesRoot) {
    const referenceElement = slideElements[toIndex + 1] || null;
    slidesRoot.insertBefore(movedElement, referenceElement);
  }

  reindexSlides(Math.min(fromIndex, toIndex));
  updateOverviewLayout();
  refreshSlideIndex();

  if (currentIndex === fromIndex) {
    setCurrentIndex(toIndex);
  } else if (fromIndex < toIndex && currentIndex > fromIndex && currentIndex <= toIndex) {
    setCurrentIndex(currentIndex - 1);
  } else if (fromIndex > toIndex && currentIndex >= toIndex && currentIndex < fromIndex) {
    setCurrentIndex(currentIndex + 1);
  }

  if (isOverview) {
    setOverviewCursor(toIndex);
    highlightOverviewSlide(toIndex, { scroll: false });
    updateSlideIndexHighlight(toIndex);
  } else {
    setActiveSlide(toIndex, slideFramePositions.get(toIndex) || 0);
    updateSlideIndexHighlight(toIndex);
  }

  persistSlides();
  return true;
}

export function normalizeDeckFilename(rawName, fallbackName = 'slides') {
  const source = typeof rawName === 'string' && rawName.trim() ? rawName.trim() : '';
  if (source) {
    const stripped = source.replace(/(?:\.(?:sld|som|deck|json))+$/i, '').trim();
    const cleaned = stripped.replace(/[\\/:*?"<>|]+/g, '-').replace(/^-+|-+$/g, '');
    return `${cleaned || fallbackName}.sld`;
  }
  const safeName = String(fallbackName || 'slides')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  return `${safeName || 'slides'}.sld`;
}

export async function downloadDeck(filename) {
  const flushResult = flushPendingEdits();
  if (flushResult && flushResult.ok === false) {
    showHudStatusHook('Fix JSON syntax before exporting — draft kept', 'warning');
    setTimeout(hideHudStatusHook, 2600);
    return false;
  }
  const currentTheme = getCurrentThemeHook();
  const storedMeta = readStoredDeckPortableMeta(activeDeckId);
  const deckName = storedMeta.name || deriveDeckNameHook(slides);

  let prepared;
  try {
    prepared = await resolvePortableSlides(slides);
  } catch (error) {
    console.warn('Could not prepare portable deck export:', error);
    showHudStatusHook('Could not prepare the deck export — try again', 'error');
    setTimeout(hideHudStatusHook, 3000);
    return false;
  }

  if (prepared.unresolved.length > 0) {
    const labels = prepared.unresolved.slice(0, 3).map((item) => item.src).join('\n');
    const more =
      prepared.unresolved.length > 3
        ? `\n…and ${prepared.unresolved.length - 3} more`
        : '';
    const proceed =
      typeof window !== 'undefined' && typeof window.confirm === 'function'
        ? window.confirm(
            `${prepared.unresolved.length} image${prepared.unresolved.length === 1 ? '' : 's'} could not be embedded and will stay as external links:\n${labels}${more}\n\nExport the deck anyway?`,
          )
        : true;
    if (!proceed) {
      showHudStatusHook('Export cancelled — remote images not embedded', 'info');
      setTimeout(hideHudStatusHook, 3000);
      return false;
    }
  }

  const payload = createPortableDeck({
    slides: prepared.slides,
    theme: currentTheme,
    name: deckName,
    customName: storedMeta.customName,
    autolinks: storedMeta.autolinks,
    exportedAt: Date.now(),
  });

  const json = JSON.stringify(payload, null, 2);
  // Use octet-stream so Safari/Chrome on macOS never auto-append ".json" onto ".sld"
  const blob = new Blob([json], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;

  const finalFilename = normalizeDeckFilename(filename, deckName);

  link.download = finalFilename;
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    URL.revokeObjectURL(url);
  }
  if (prepared.unresolved.length > 0) {
    showHudStatusHook(
      `Deck exported (.sld) — ${prepared.unresolved.length} external image link${prepared.unresolved.length === 1 ? '' : 's'} not embedded`,
      'warning',
    );
    setTimeout(hideHudStatusHook, 3200);
  } else {
    showHudStatusHook('Deck exported (.sld)', 'success');
    setTimeout(hideHudStatusHook, 1600);
  }
  return true;
}

export function loadDeckFile(file) {
  if (!file) return;

  const reader = new FileReader();
  reader.onload = async (e) => {
    try {
      const flushResult = flushPendingEdits();
      if (flushResult && flushResult.ok === false) {
        throw new Error('Fix the slide JSON draft before importing another deck.');
      }
      const parsedDeck = parsePortableDeck(e.target.result);
      const newSlides = parsedDeck.slides;
      const theme = parsedDeck.theme;
      const importedName = parsedDeck.meta.name || null;
      const importedCustomName = parsedDeck.meta.customName;
      const deckAutoLinks = parsedDeck.autolinks;

      cancelPendingEditDrawerWork();
      clearUndoHistory();
      await applyDeckAutoLinksHook(deckAutoLinks ?? null);
      const assetReport = await hydrateSlidesLocalAssets(newSlides);

      // Fork a fresh local deck ID so importing a JSON file never overwrites
      // the active saved deck or deletes its uploaded assets.
      const freshDeckId = generateDeckId();
      setActiveDeckId(freshDeckId);
      setDeckStorageKey(null);
      if (typeof window !== 'undefined' && window.history?.replaceState) {
        const nextUrl = `/deck.html?deck=${encodeURIComponent(freshDeckId)}`;
        window.history.replaceState({ slide: 0 }, '', nextUrl);
      }

      setSlides(newSlides);

      if (theme) {
        applyThemeHook(theme);
        setCurrentThemeHook(theme, { source: '__upload__' });
      }

      reloadDeck({ targetIndex: 0, targetFrame: 0 });
      const persisted = persistSlides({
        customName: importedCustomName && importedName ? importedName : undefined,
        autolinks: deckAutoLinks,
      });

      if (persisted) {
        const unresolvedCount =
          assetReport.unresolvedRemote.length + assetReport.manageFailed.length + assetReport.missing.length;
        if (unresolvedCount > 0) {
          showHudStatusHook(
            `Loaded ${newSlides.length} slides — ${unresolvedCount} remote image${unresolvedCount === 1 ? '' : 's'} still linked`,
            'warning',
          );
          setTimeout(hideHudStatusHook, 3200);
        } else {
          showHudStatusHook(`Loaded ${newSlides.length} slides`, 'success');
          setTimeout(hideHudStatusHook, 1800);
        }
      }
    } catch (error) {
      console.error('Failed to load deck:', error);
      showHudStatusHook(`Could not load deck: ${error.message}`, 'error');
      setTimeout(hideHudStatusHook, 3200);
    }
  };

  reader.onerror = () => {
    showHudStatusHook('Could not read that file — try again', 'error');
    setTimeout(hideHudStatusHook, 3000);
  };

  reader.readAsText(file);
}

export function handleDeckUpload(event) {
  const file = event.target?.files?.[0];
  if (!file) return;
  loadDeckFile(file);
  event.target.value = '';
}

export function reloadDeck(options = {}) {
  const { targetIndex = currentIndex, targetFrame = 0, focus = true } = options;
  closeZLayer({ restoreFocus: false });
  slidesRoot.innerHTML = '';
  slideScrollPositions.clear();
  slideFramePositions.clear();

  updateTotalCounter(slides.length);

  if (!Array.isArray(slides) || slides.length === 0) {
    renderEmptyStateHook();
    return;
  }

  const renderedElements = slides.map((slide, index) =>
    createSlideHook(slide, index)
  );
  setSlideElements(renderedElements);

  const fragment = document.createDocumentFragment();
  slideElements.forEach((slide) => {
    slide.style.visibility = 'hidden';
    slide.style.pointerEvents = 'none';
    fragment.appendChild(slide);
  });
  slidesRoot.appendChild(fragment);
  updateOverviewLayout();
  refreshSlideIndex();

  const clampedIndex = clamp(
    typeof targetIndex === 'number' ? targetIndex : 0,
    0,
    slides.length - 1
  );

  if (focus) {
    setActiveSlide(clampedIndex, targetFrame);
  } else {
    setCurrentIndex(clampedIndex);
    setCurrentFrameIndex(targetFrame);
  }
}

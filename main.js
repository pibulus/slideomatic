import {
  loadTheme,
  applyTheme,
  getCurrentTheme,
  setCurrentTheme,
  getCurrentThemePath,
  LOCAL_THEME_SOURCE,
} from './modules/theme-manager.js';
import { deriveDeckName } from './modules/utils.js';

import {
  cleanupSlideAssets,
  handleImageModalTrigger,
} from './modules/image-render.js';
import { handleGlobalPaste } from './modules/image-upload.js';
import { flushAssetDeletions } from './modules/image-utils.js';
import {
  renderers,
  createSlide,
  renderLoadError,
  renderEmptyState,
  compileAutoLinkConfigs,
} from './modules/slide-rendering.js';
import { initZLayers } from './modules/z-layers.js';
import { validateSlides } from './modules/validation.js';
import { showHudStatus, hideHudStatus } from './modules/hud.js';
import { initRadioDock, setRadioDockHidden } from './modules/radio-dock.js';
import {
  initDeckPanel,
  refreshAiStatus,
  syncDeckTitleInput,
  flushPendingDeckTitle,
} from './modules/deck-panel.js';

import {
  renderEditForm,
  renderDeckThemeControls,
  toggleAddSlidePopover,
  flushPendingEditDrawerWork,
  flushEditDrawerEdits,
  handleDownloadPdf,
  handleImageFile,
} from './modules/edit-drawer.js';
import {
  createDrawer,
  openDrawer,
  closeDrawer,
} from './modules/drawer-base.js';
import {
  initVoiceButtons,
  toggleVoiceRecording,
  startVoiceRecording,
  stopVoiceRecording,
  getGeminiApiKey,
  canRecordSpeech,
  isVoiceBusy,
} from './modules/voice-modes.js';
import { vibrate } from './modules/haptics.js';
import { initKeyboardNav } from './modules/keyboard-nav.js';
import {
  openSettingsModal,
  closeSettingsModal,
  showApiKeyStatus,
} from './modules/settings-modal.js';
import {
  initSlideIndex,
  toggleSlideIndex,
} from './modules/slide-index.js';
import { initCheatConsole, openCheatConsole } from './modules/cheat-codes.js';
import {
  loadSlides,
  persistSlides,
  generateDeckId,
  registerDeckPersistenceHooks,
  serializeDeckPayloadForStorage,
} from './modules/deck-persistence.js';
import { readStoredDeckPortableMeta } from './modules/deck-portable.js';
import { slidesRoot, initDomRefs } from './modules/dom-refs.js';
import {
  insertSlideAt,
  removeSlideAt,
  replaceSlideAt,
  moveSlide,
  reloadDeck,
  undoSlides,
  redoSlides,
  pushUndoSnapshot,
  downloadDeck,
  handleDeckUpload,
  loadDeckFile,
  registerSlideActionHooks,
} from './modules/slide-actions.js';
import {
  initThemeDrawer,
  syncThemeSelectUI,
  randomizeTheme,
} from './modules/theme-drawer.js';
import {
  slides,
  setSlides,
  slideElements,
  setSlideElements,
  currentIndex,
  currentFrameIndex,
  isOverview,
  setAutoLinkConfigs,
  overviewCursor,
  setOverviewCursor,
  DECK_STORAGE_PREFIX,
  setDeckStorageKey,
  activeDeckId,
  setActiveDeckId,
  setNewDeckRequest,
  setEditDrawerOpen,
  editDrawerInstance,
  setEditDrawerInstance,
} from './modules/state.js';
import {
  registerNavigationHooks,
  toggleOverview,
  exitOverview,
  updateOverviewButton,
  updateOverviewLayout,
  moveOverviewCursorBy,
  handleResize,
  setActiveSlide,
  setActiveFrame,
  stepVertical,
  stepNext,
  stepPrev,
  updateTotalCounter,
  handleSlideClick,
} from './modules/navigation.js';
import { initTouchNav } from './modules/touch-nav.js';
import { initShareModal, openShareModal } from './modules/share-modal.js';
import { initSharePasswordModal, requestSharePassword } from './modules/share-password-modal.js';
import {
  toggleKeyboardHelp,
  openKeyboardHelp,
  closeKeyboardHelp,
} from './modules/onboarding.js';
import { toggleSpeakerNotes, initSpeakerNotes } from './modules/speaker-notes.js';
import { getSlideTemplate } from './modules/slide-templates.js';

const urlParams = new URLSearchParams(window.location.search);
const hashParams = new URLSearchParams(window.location.hash.slice(1));

window.addEventListener('hashchange', () => {
  window.location.reload();
});

function getParam(name) {
  const value = urlParams.get(name) || hashParams.get(name);
  if (value) return value;
  if (name === 'share') {
    const match = window.location.pathname.match(/^\/s\/([^/]+)\/?$/);
    if (match) return decodeURIComponent(match[1]);
  }
  return null;
}

const requestedDeck = getParam('deck');

registerDeckPersistenceHooks({
  getParam,
  showHudStatus,
  hideHudStatus,
  showSaveStatus,
  updateDeckNameDisplay,
  getSlideTemplate,
  applySharedTheme: applySharedThemeFromShare,
  applyDeckAutoLinks,
  getCurrentTheme,
  requestSharePassword,
});

function flushPendingEditsBeforeSnapshot() {
  flushPendingDeckTitle();
  if (!editDrawerInstance?.isOpen) return { ok: true, invalidDraft: null };
  return flushEditDrawerEdits(getEditDrawerContext());
}

registerNavigationHooks({
  getEditDrawerContext,
  renderEditForm,
  flushEditDrawer: (ctx) => {
    flushPendingDeckTitle();
    return ctx ? flushEditDrawerEdits(ctx) : { ok: true, invalidDraft: null };
  },
  toggleSpeakerNotes,
  onSlideChange: (index) => pushSlideHistory(index),
});

registerSlideActionHooks({
  showHudStatus,
  hideHudStatus,
  flushPendingEdits: flushPendingEditsBeforeSnapshot,
  createSlide: (slide, index) => createSlide(slide, index, renderers),
  renderEmptyState,
  cleanupSlideAssets,
  getCurrentTheme,
  applyTheme,
  setCurrentTheme,
  applyDeckAutoLinks,
  deriveDeckName,
  onDeckRestored: () => {
    if (editDrawerInstance?.isOpen) {
      renderEditForm(getEditDrawerContext());
    }
  },
});

function applySharedThemeFromShare(themeData) {
  if (!themeData || typeof themeData !== 'object') return;
  // Precedence: an explicit ?theme= or #theme= URL param always wins over a deck's bundled theme.
  if (getParam('theme')) return;
  try {
    // Keep the shared/bundled deck's palette scoped to this session without overwriting
    // the visitor's global default theme preference in localStorage.
    setCurrentTheme(themeData, { source: LOCAL_THEME_SOURCE, persist: false });
    applyTheme(themeData);
    syncThemeSelectUI();
  } catch (error) {
    console.warn('Failed to apply shared theme payload', error);
  }
}

window.addEventListener('resize', handleResize);
document.addEventListener('paste', handleGlobalPaste);
window.addEventListener('beforeunload', () => {
  flushPendingEditsBeforeSnapshot();
  flushAssetDeletions();
});
window.addEventListener('pagehide', () => {
  flushPendingEditsBeforeSnapshot();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushPendingEditsBeforeSnapshot();
});

if (requestedDeck) {
  if (requestedDeck === 'new') {
    setNewDeckRequest(true);
    setActiveDeckId(generateDeckId());
    setDeckStorageKey(null);
    // Clean URL immediately so reloading never re-triggers ?deck=new
    const cleanParams = new URLSearchParams(window.location.search);
    cleanParams.set('deck', activeDeckId);
    cleanParams.delete('open');
    const nextUrl = `${window.location.pathname}?${cleanParams.toString()}`;
    if (window.history && typeof window.history.replaceState === 'function') {
      window.history.replaceState({}, '', nextUrl);
    }
  } else {
    setActiveDeckId(requestedDeck);
    setDeckStorageKey(null);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// DECK INITIALIZATION & LOADING
// ═══════════════════════════════════════════════════════════════════════════

initDeckWithTheme()
  .catch((error) => {
    console.error('Deck initialization failed', error);
    try {
      renderLoadError(error);
    } catch {
      // slidesRoot unavailable
    }
  })
  .finally(hideLoadingOverlay);

async function loadAndApplyTheme() {
  const themeParamProvided = Boolean(getParam('theme'));
  const storedTheme = getCurrentTheme();
  if (storedTheme && !themeParamProvided) {
    applyTheme(storedTheme);
    if (!getCurrentThemePath()) {
      setCurrentTheme(storedTheme, { source: LOCAL_THEME_SOURCE });
    }
    syncThemeSelectUI();
    return;
  }

  const themePath = resolveThemePath();
  try {
    const theme = await loadTheme(themePath);
    applyTheme(theme);
    setCurrentTheme(theme, { source: themePath, persist: !themeParamProvided });
    syncThemeSelectUI();
  } catch (error) {
    console.warn('Unable to load custom theme, using defaults.', error);
  }
}

function resolveThemePath() {
  const themeParam = getParam('theme');
  if (!themeParam) return '/theme.json';
  if (/^(https?:)?\/\//.test(themeParam) || themeParam.startsWith('/')) {
    return themeParam;
  }
  if (themeParam.endsWith('.json')) {
    return `/${themeParam.replace(/^\/+/, '')}`;
  }
  if (themeParam.includes('/')) {
    return `/${themeParam.replace(/^\/+/, '')}.json`;
  }
  return `/themes/${themeParam}.json`;
}

function getCurrentDeckDisplayName() {
  if (activeDeckId) {
    try {
      const key = `${DECK_STORAGE_PREFIX}${encodeURIComponent(activeDeckId)}`;
      const payload = JSON.parse(localStorage.getItem(key) || '{}');
      if (payload.meta?.name) return payload.meta.name;
    } catch {
      // fall through
    }
  }
  return deriveDeckName(slides);
}

function updateDeckNameDisplay() {
  const name = getCurrentDeckDisplayName();
  document.title = `${name} — Slide-o-Matic`;
  updateDeckPageMeta(name);
  syncDeckTitleInput(name === 'Untitled deck' ? '' : name);
}

function updateDeckPageMeta(name) {
  const deckName = name && name !== 'Untitled deck' ? name : 'Slide-o-Matic Deck';
  const description = `${deckName} made with Slide-o-Matic, the playful local-first slideshow builder.`;

  setMetaContent('meta[name="description"]', description);
  setMetaContent('meta[property="og:title"]', deckName);
  setMetaContent('meta[property="og:description"]', description);
  setMetaContent('meta[name="twitter:title"]', deckName);
  setMetaContent('meta[name="twitter:description"]', description);
}

function setMetaContent(selector, content) {
  const meta = document.querySelector(selector);
  if (meta) meta.setAttribute('content', content);
}

function renameActiveDeck(rawName) {
  const trimmed = (rawName || '').trim();
  const nextName = trimmed || deriveDeckName(slides);
  const saved = persistSlides({
    silent: true,
    customName: trimmed ? nextName : null,
  });
  if (saved) {
    updateDeckNameDisplay();
  }
}

let saveStatusTimeout = null;

function showSaveStatus(state = 'saved') {
  const saveStatus = document.getElementById('save-status');
  const saveText = saveStatus?.querySelector('.hud__save-text');
  if (!saveStatus || !saveText) return;

  clearTimeout(saveStatusTimeout);

  if (state === 'saving') {
    saveText.textContent = 'Saving…';
    saveStatus.setAttribute('data-state', 'saving');
    saveStatus.hidden = false;
  } else if (state === 'saved') {
    saveText.textContent = 'Saved';
    saveStatus.setAttribute('data-state', 'saved');
    saveStatus.hidden = false;

    saveStatusTimeout = setTimeout(() => {
      saveStatus.hidden = true;
      saveStatus.removeAttribute('data-state');
    }, 1800);
  } else if (state === 'error') {
    saveStatus.hidden = true;
    saveStatus.removeAttribute('data-state');
  }
}

let cachedDefaultAutoLinks = null;

async function fetchDefaultAutoLinks() {
  if (Array.isArray(cachedDefaultAutoLinks)) {
    return cachedDefaultAutoLinks;
  }
  try {
    const response = await fetch('/autolinks.json', { cache: 'no-store' });
    if (!response.ok) return [];
    const links = await response.json();
    cachedDefaultAutoLinks = Array.isArray(links) ? links : [];
    return cachedDefaultAutoLinks;
  } catch (error) {
    console.warn('Unable to load autolinks.json', error);
    return [];
  }
}

async function applyDeckAutoLinks(spec) {
  if (spec === true) {
    const links = await fetchDefaultAutoLinks();
    setAutoLinkConfigs(compileAutoLinkConfigs(links));
    return;
  }
  if (Array.isArray(spec) && spec.length > 0) {
    setAutoLinkConfigs(compileAutoLinkConfigs(spec));
    return;
  }
  setAutoLinkConfigs([]);
}

let activeDrawerTab = 'slide';

function toggleEditDrawer() {
  if (!editDrawerInstance) return false;
  if (editDrawerInstance.isOpen && activeDrawerTab === 'slide') {
    closeDrawer(editDrawerInstance);
  } else {
    openEditDrawer('slide');
  }
  return Boolean(editDrawerInstance?.isOpen);
}

function toggleDeckPanel() {
  if (!editDrawerInstance) return false;
  if (editDrawerInstance.isOpen && activeDrawerTab === 'deck') {
    closeDrawer(editDrawerInstance);
  } else {
    openEditDrawer('deck');
  }
  return Boolean(editDrawerInstance?.isOpen);
}

function setDrawerTab(tab = 'slide') {
  const isDeck = tab === 'deck';
  activeDrawerTab = isDeck ? 'deck' : 'slide';
  const slideTab = document.getElementById('drawer-tab-slide');
  const deckTab = document.getElementById('drawer-tab-deck');
  const content = document.getElementById('edit-drawer-content');
  const panel = document.getElementById('deck-panel');
  const slideActions = document.getElementById('edit-drawer-slide-actions');
  const title = document.getElementById('edit-drawer-title');

  if (!slideTab || !deckTab || !content || !panel) return;

  slideTab.classList.toggle('is-active', !isDeck);
  slideTab.setAttribute('aria-selected', String(!isDeck));
  slideTab.setAttribute('tabindex', isDeck ? '-1' : '0');
  deckTab.classList.toggle('is-active', isDeck);
  deckTab.setAttribute('aria-selected', String(isDeck));
  deckTab.setAttribute('tabindex', isDeck ? '0' : '-1');

  content.hidden = isDeck;
  panel.hidden = !isDeck;
  if (slideActions) slideActions.hidden = isDeck;
  if (title) title.textContent = isDeck ? 'Deck settings' : 'Edit Slide';

  if (isDeck) {
    renderDeckThemeControls(getEditDrawerContext());
    syncDeckTitleInput(getCurrentDeckDisplayName() === 'Untitled deck' ? '' : getCurrentDeckDisplayName());
    refreshAiStatus({ getApiKey: getGeminiApiKey });
  }
}

function openEditDrawer(tab = 'slide') {
  if (!editDrawerInstance) return;
  setDrawerTab(tab);
  renderEditForm(getEditDrawerContext());
  openDrawer(editDrawerInstance);
}

// Double-click any text on a slide (or specific frame) to edit that exact field
document.addEventListener('dblclick', (event) => {
  if (document.body.dataset.mode === 'overview') return;
  if (!(event.target instanceof Element)) return;
  if (!event.target.closest('.slide.is-active')) return;
  if (event.target.closest('.badge, a, img, button, input, textarea, .slide__frame-rail')) return;
  const textEl = event.target.closest('h1, h2, h3, blockquote, cite, p, li, figcaption');
  if (!textEl) return;

  const frameEl = event.target.closest('.slide__frame');
  if (frameEl) {
    const fIdx = Number.parseInt(frameEl.getAttribute('data-frame-index') || '0', 10);
    if (!Number.isNaN(fIdx) && fIdx !== currentFrameIndex) {
      setActiveFrame(fIdx, { scroll: false });
    }
  }

  const scopeEl = frameEl || event.target.closest('.slide');
  const isTitle = scopeEl.classList.contains('slide--title');
  const isQuote = scopeEl.classList.contains('slide--quote');
  const pillarEl = event.target.closest('.pillar');
  const splitLeftEl = event.target.closest('.slide__column--left');
  const splitRightEl = event.target.closest('.slide__column--right');
  let field = 'body';
  if (pillarEl) {
    const pillars = Array.from(scopeEl.querySelectorAll('.pillar'));
    const pIdx = Math.max(0, pillars.indexOf(pillarEl));
    field = textEl.matches('h3') ? `pillars.${pIdx}.title` : `pillars.${pIdx}.copy`;
  } else if (splitLeftEl) {
    field = textEl.matches('h3') ? 'left.headline' : 'left.body';
  } else if (splitRightEl) {
    field = textEl.matches('h3') ? 'right.headline' : 'right.body';
  } else if (textEl.matches('figcaption')) {
    field = 'caption';
  } else if (textEl.matches('h1')) {
    field = isTitle ? 'title' : 'headline';
  } else if (textEl.matches('h2')) {
    field = 'headline';
  } else if (textEl.matches('blockquote')) {
    field = 'quote';
  } else if (textEl.matches('cite')) {
    field = 'attribution';
  } else if (isTitle) {
    field = 'subtitle';
  } else if (isQuote) {
    field = 'attribution';
  }

  event.preventDefault();
  openEditDrawer('slide');
  setTimeout(() => {
    const target = document.getElementById(`quick-edit-${field}`)
      || document.querySelector('#edit-drawer-content input[type="text"], #edit-drawer-content textarea');
    target?.focus();
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
      target.select();
    }
  }, 260);
});

// ═══════════════════════════════════════════════════════════════════════
// VOICE FAB: tap to toggle OR hold (>350ms) to push-to-talk + keyboard
// ═══════════════════════════════════════════════════════════════════════

function syncVoiceFabVisibility() {
  const fab = document.getElementById('voice-fab');
  if (!fab) return;
  fab.hidden = !canRecordSpeech();
}

function handleApiKeyChanged() {
  syncVoiceFabVisibility();
  slides.forEach((_, idx) => replaceSlideAt(idx, { focus: false, persist: false }));
  if (editDrawerInstance?.isOpen) {
    renderEditForm(getEditDrawerContext());
  }
}

function initVoiceFab() {
  const fab = document.getElementById('voice-fab');
  if (!fab) return;

  syncVoiceFabVisibility();
  window.addEventListener('slideomatic:apikey-changed', handleApiKeyChanged);

  if (!canRecordSpeech()) return;

  let pointerDownAt = 0;
  let tapRecordingActive = false;
  let holdActive = false;
  let busyPoll = null;

  const settleWhenDone = () => {
    clearInterval(busyPoll);
    busyPoll = setInterval(() => {
      if (!isVoiceBusy()) {
        clearInterval(busyPoll);
        busyPoll = null;
        tapRecordingActive = false;
        fab.classList.remove('is-holding', 'is-recording', 'is-processing');
      }
    }, 350);
  };

  const stopTake = () => {
    holdActive = false;
    tapRecordingActive = false;
    fab.classList.remove('is-holding', 'is-recording');
    fab.classList.add('is-processing');
    vibrate('medium');
    stopVoiceRecording();
    settleWhenDone();
  };

  const onDown = (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();

    // Second tap stops an active tap-to-record take
    if (tapRecordingActive) {
      stopTake();
      return;
    }

    if (isVoiceBusy()) return;
    pointerDownAt = performance.now();
    holdActive = true;
    fab.classList.add('is-holding', 'is-recording');
    vibrate('light');
    fab.setPointerCapture?.(event.pointerId);
    startVoiceRecording('add');
  };

  const onUp = () => {
    if (!holdActive) return;
    const heldMs = performance.now() - pointerDownAt;
    holdActive = false;
    fab.classList.remove('is-holding');

    // Quick tap (<350ms): stay recording in hands-free toggle mode until tapped again
    if (heldMs < 350) {
      tapRecordingActive = true;
      return;
    }

    // Long press: release finishes and submits
    stopTake();
  };

  fab.addEventListener('pointerdown', onDown);
  fab.addEventListener('pointerup', onUp);
  fab.addEventListener('pointercancel', () => {
    if (holdActive || tapRecordingActive) stopTake();
  });
  fab.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (tapRecordingActive) {
        stopTake();
      } else if (!isVoiceBusy()) {
        tapRecordingActive = true;
        fab.classList.add('is-recording');
        vibrate('light');
        startVoiceRecording('add');
      }
    }
  });
}

initVoiceFab();

function getEditDrawerContext() {
  return {
    getSlides: () => slides,
    getCurrentIndex: () => currentIndex,
    getCurrentFrameIndex: () => currentFrameIndex,
    setActiveFrame,
    updateSlide: (index, slide) => {
      slides[index] = slide;
    },
    replaceSlideAt: (index, options) => replaceSlideAt(index, options),
    insertSlideAt: (index, slideData, options) => insertSlideAt(index, slideData, options),
    moveSlideAt: (fromIndex, toIndex) => moveSlide(fromIndex, toIndex),
    deleteSlideAt: (index) => {
      removeSlideAt(index, { focus: true });
      return true;
    },
    downloadDeck,
    getSlideTemplate,
    showHudStatus,
    hideHudStatus,
    closeDrawer: () => closeDrawer(editDrawerInstance),
  };
}

function getKeyboardContext() {
  return {
    isOverview: () => isOverview,
    moveOverviewCursorBy,
    exitOverview,
    getOverviewCursor: () => overviewCursor,
    toggleOverview,
    toggleSpeakerNotes,
    setActiveSlide,
    stepNext,
    stepPrev,
    stepVertical,
    getCurrentIndex: () => currentIndex,
    getSlideCount: () => slideElements.length,
    toggleEditDrawer,
    openDeckPanel: () => toggleDeckPanel(),
    toggleVoiceRecording,
    openSettingsModal,
    closeSettingsModal,
    toggleKeyboardHelp,
    toggleSlideIndex,
    toggleHud: () => toggleHudHidden(),
    toggleRadio: () => document.getElementById('hud-radio-btn')?.click(),
    randomizeTheme,
    undo: () => undoSlides(),
    redo: () => redoSlides(),
  };
}

const createdEditDrawer = createDrawer({
  id: 'edit-drawer',
  onOpen: () => {
    setEditDrawerOpen(true);
    const editBtn = document.getElementById('hud-edit-btn');
    if (editBtn) {
      editBtn.classList.add('is-active');
      editBtn.setAttribute('aria-pressed', 'true');
    }
    editDrawerInstance.element.querySelectorAll('.edit-drawer__close').forEach((closeBtn) => {
      if (closeBtn.dataset.listenerAttached) return;
      closeBtn.addEventListener('click', () => closeDrawer(editDrawerInstance));
      closeBtn.dataset.listenerAttached = 'true';
    });
  },
  onClose: () => {
    setEditDrawerOpen(false);
    const editBtn = document.getElementById('hud-edit-btn');
    if (editBtn) {
      editBtn.classList.remove('is-active');
      editBtn.setAttribute('aria-pressed', 'false');
    }
    flushPendingEditDrawerWork(getEditDrawerContext());
  },
});
setEditDrawerInstance(createdEditDrawer);

async function initDeckWithTheme() {
  initDomRefs();

  // Initialize password modal BEFORE loadSlides() so locked /s/:slug shares
  // show our warm custom modal instead of falling back to window.prompt().
  initSharePasswordModal();
  initZLayers();

  await loadAndApplyTheme();
  syncThemeSelectUI();

  let loadedSlides = null;
  let loadError = null;
  try {
    loadedSlides = await loadSlides();
  } catch (error) {
    loadError = error;
  }

  if (Array.isArray(loadedSlides)) {
    setSlides(loadedSlides);
  } else {
    const finalError = loadError || new Error('Unable to load slides');
    console.error('Failed to load slides', finalError);
    renderLoadError(finalError);
    return;
  }

  try {
    validateSlides(slides);
  } catch (validationError) {
    console.error('Failed to validate slides', validationError);
    renderLoadError(validationError);
    return;
  }

  updateTotalCounter(slides.length);

  if (slides.length === 0) {
    renderEmptyState();
  } else {
    const renderedElements = slides.map((slide, index) =>
      createSlide(slide, index, renderers)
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
  }

  initKeyboardNav(getKeyboardContext());
  initTouchNav({
    setActiveSlide,
    getCurrentIndex: () => currentIndex,
    isOverview: () => isOverview,
    toggleOverview,
  }, slidesRoot);
  slidesRoot.addEventListener('click', handleSlideClick);
  document.addEventListener('click', handleImageModalTrigger);

  const uploadInput = document.getElementById('deck-upload');
  if (uploadInput) {
    uploadInput.addEventListener('change', handleDeckUpload);
  }

  document.addEventListener('dragover', (event) => {
    if (event.dataTransfer?.types?.includes('Files')) {
      event.preventDefault();
    }
  });
  document.addEventListener('drop', (event) => {
    if (event.defaultPrevented) return;
    const files = Array.from(event.dataTransfer?.files || []);
    if (!files.length) return;
    event.preventDefault();
    const deckFile = files.find(
      (f) => /\.(sld|som|deck|json)$/i.test(f.name) || f.type === 'application/json'
    );
    if (deckFile) {
      loadDeckFile(deckFile);
      return;
    }
    const imageFile = files.find((f) => f.type.startsWith('image/'));
    if (imageFile) {
      handleImageFile(getEditDrawerContext(), imageFile, null);
    }
  });

  if ('launchQueue' in window && window.launchQueue && typeof window.launchQueue.setConsumer === 'function') {
    window.launchQueue.setConsumer(async (launchParams) => {
      const handle = launchParams?.files?.[0];
      if (handle && typeof handle.getFile === 'function') {
        try {
          const file = await handle.getFile();
          loadDeckFile(file);
        } catch (error) {
          console.warn('Unable to open launched deck file:', error);
        }
      }
    });
  }

  initVoiceButtons({
    openSettingsModal,
    showApiKeyStatus,
    showHudStatus,
    hideHudStatus,
    getCurrentIndex: () => currentIndex,
    getSlides: () => slides,
    insertSlideAt,
    replaceSlideAt,
    replaceAllSlides: (nextSlides) => {
      pushUndoSnapshot();
      setSlides(nextSlides);
      reloadDeck({ targetIndex: 0, targetFrame: 0 });
      persistSlides();
    },
    setActiveSlide,
    setOverviewCursor,
    updateSlide: (index, slide) => { slides[index] = slide; },
    validateSlides,
  });

  initCheatConsole();

  const drawerTabs = Array.from(document.querySelectorAll('[data-drawer-tab]'));
  drawerTabs.forEach((btn, idx) => {
    btn.addEventListener('click', () => setDrawerTab(btn.dataset.drawerTab));
    btn.addEventListener('keydown', (event) => {
      let targetIdx = null;
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
        targetIdx = (idx + 1) % drawerTabs.length;
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
        targetIdx = (idx - 1 + drawerTabs.length) % drawerTabs.length;
      } else if (event.key === 'Home') {
        targetIdx = 0;
      } else if (event.key === 'End') {
        targetIdx = drawerTabs.length - 1;
      }
      if (targetIdx !== null) {
        event.preventDefault();
        event.stopPropagation();
        const nextBtn = drawerTabs[targetIdx];
        if (nextBtn instanceof HTMLElement) {
          setDrawerTab(nextBtn.dataset.drawerTab);
          nextBtn.focus({ preventScroll: true });
        }
      }
    });
  });

  document.getElementById('help-btn')?.addEventListener('click', openKeyboardHelp);
  document.getElementById('overview-btn')?.addEventListener('click', toggleOverview);
  document.getElementById('hud-edit-btn')?.addEventListener('click', () => toggleEditDrawer());
  document.getElementById('hud-share-btn')?.addEventListener('click', () => openShareModal());

  document.getElementById('edit-nav-prev')?.addEventListener('click', () => {
    setActiveSlide(currentIndex - 1);
  });
  document.getElementById('edit-nav-next')?.addEventListener('click', () => {
    setActiveSlide(currentIndex + 1);
  });
  document.getElementById('edit-nav-add')?.addEventListener('click', () => {
    toggleAddSlidePopover(getEditDrawerContext());
  });

  const hintActions = {
    edit: () => toggleEditDrawer(),
    deck: () => openEditDrawer('deck'),
    overview: () => toggleOverview(),
    index: () => toggleSlideIndex(),
    radio: () => document.getElementById('hud-radio-btn')?.click(),
    hud: () => toggleHudHidden(),
    notes: () => toggleSpeakerNotes(),
    voice: () => toggleVoiceRecording('add'),
    shuffle: () => randomizeTheme(),
  };
  document.querySelectorAll('[data-hint-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const action = hintActions[btn.dataset.hintAction];
      closeKeyboardHelp();
      action?.();
    });
  });

  initHudControls();
  initRadioDock();
  initDeckPanel({
    duplicateDeck: duplicateActiveDeck,
    downloadDeck,
    downloadPdf: () => handleDownloadPdf(getEditDrawerContext()),
    triggerDeckUpload: () => document.getElementById('deck-upload')?.click(),
    randomizeTheme,
    onRenameDeck: renameActiveDeck,
    openStudioConsole: () => {
      if (editDrawerInstance?.isOpen) {
        closeDrawer(editDrawerInstance, { restoreFocus: false });
      }
      openCheatConsole();
    },
    openSettingsModal,
    getApiKey: getGeminiApiKey,
  });

  updateDeckNameDisplay();
  initThemeDrawer();
  renderDeckThemeControls(getEditDrawerContext());

  initSlideIndex({
    getSlides: () => slides,
    getCurrentIndex: () => currentIndex,
    setActiveSlide,
  });

  initShareModal({
    flushPendingEdits: flushPendingEditsBeforeSnapshot,
    downloadPdf: () => handleDownloadPdf(getEditDrawerContext()),
  });

  initSpeakerNotes({
    onStepSlide: (delta) => setActiveSlide(currentIndex + delta),
    onStepFrame: (delta) => stepVertical(delta),
  });

  if (slides.length > 0) {
    setActiveSlide(0, 0);
  }
  updateOverviewButton();
  setOverviewCursor(currentIndex);
  initBrowserHistory();
  handleInitialIntent();
}

function hideLoadingOverlay() {
  const loadingOverlay = document.getElementById('loading-overlay');
  if (loadingOverlay) {
    loadingOverlay.classList.add('is-loaded');
    setTimeout(() => {
      loadingOverlay.remove();
    }, 650);
  }
}

function handleInitialIntent() {
  const openIntent = getParam('open');
  if (!openIntent) return;

  requestAnimationFrame(() => {
    if (openIntent === 'theme' || openIntent === 'deck') {
      openEditDrawer('deck');
    } else if (openIntent === 'settings') {
      openSettingsModal();
    } else if (openIntent === 'voice') {
      openCheatConsole({ voiceFirst: true });
    } else if (openIntent === 'edit') {
      const isMobileViewport = window.matchMedia('(max-width: 768px)').matches;
      if (!isMobileViewport) {
        openEditDrawer('slide');
      }
    }
  });
}

function duplicateActiveDeck() {
  if (!Array.isArray(slides) || slides.length === 0) return;
  const flushed = flushPendingEditsBeforeSnapshot();
  if (flushed && flushed.ok === false) return;
  const newDeckId = generateDeckId();
  const storageKey = `${DECK_STORAGE_PREFIX}${encodeURIComponent(newDeckId)}`;
  const baseName = getCurrentDeckDisplayName();
  const nextName = baseName && baseName !== 'Untitled deck' ? `Copy of ${baseName}` : 'Untitled copy';
  const now = Date.now();
  const currentTheme = getCurrentTheme();
  const portableMeta = readStoredDeckPortableMeta(activeDeckId);
  const payload = {
    version: 1,
    rev: 1,
    updatedAt: now,
    source: `duplicate:${activeDeckId || 'current'}`,
    slides: JSON.parse(JSON.stringify(slides)),
    meta: {
      name: nextName,
      customName: true,
      updatedAt: now,
      deckId: newDeckId,
      starred: false,
      ...(portableMeta.autolinks !== undefined ? { autolinks: portableMeta.autolinks } : {}),
    },
    ...(currentTheme && typeof currentTheme === 'object' ? { theme: currentTheme } : {}),
  };

  try {
    localStorage.setItem(storageKey, serializeDeckPayloadForStorage(payload));
    localStorage.setItem('slideomatic:last-deck', newDeckId);
    setActiveDeckId(newDeckId);
    setDeckStorageKey(storageKey);
    if (window.history && typeof window.history.replaceState === 'function') {
      const target = new URL('/deck.html', window.location.origin);
      target.hash = `deck=${encodeURIComponent(newDeckId)}`;
      window.history.replaceState({}, '', target.toString());
    }
    updateDeckNameDisplay();
    showHudStatus(`Duplicated as "${nextName}"`, 'success');
    setTimeout(hideHudStatus, 1800);
  } catch (error) {
    console.warn('Unable to duplicate active deck:', error);
    showHudStatus('Could not duplicate deck — storage may be full', 'error');
    setTimeout(hideHudStatus, 2600);
  }
}

let toggleHudHidden = () => {};

function initHudControls() {
  const hud = document.querySelector('.hud');
  const restoreBtn = document.getElementById('hud-restore-btn');
  if (!hud) return;

  const autoHideQuery = window.matchMedia('(max-width: 1024px)');
  const HIDE_DELAY = 2800;
  let hideTimeout = null;
  let lastInteraction = 0;
  let manuallyHidden = false;

  const syncRestorePill = () => {
    if (restoreBtn) {
      restoreBtn.hidden = !manuallyHidden;
    }
  };

  const syncBodyHudState = () => {
    document.body.dataset.hud = hud.dataset.hidden === 'true' ? 'hidden' : 'visible';
  };

  const hideHud = () => {
    if (!autoHideQuery.matches) return;
    hud.dataset.hidden = 'true';
    syncBodyHudState();
  };

  const scheduleHide = () => {
    if (!autoHideQuery.matches) return;
    clearTimeout(hideTimeout);
    hideTimeout = setTimeout(hideHud, HIDE_DELAY);
  };

  const revealHud = () => {
    if (manuallyHidden) return;
    hud.dataset.hidden = 'false';
    syncBodyHudState();
    if (!autoHideQuery.matches) return;
    clearTimeout(hideTimeout);
    hideTimeout = setTimeout(hideHud, HIDE_DELAY);
  };

  toggleHudHidden = () => {
    manuallyHidden = !manuallyHidden;
    clearTimeout(hideTimeout);
    hud.dataset.hidden = manuallyHidden ? 'true' : 'false';
    syncBodyHudState();
    setRadioDockHidden(manuallyHidden);
    document.getElementById('voice-fab')?.setAttribute('data-hidden', manuallyHidden ? 'true' : 'false');
    syncRestorePill();
    if (!manuallyHidden && autoHideQuery.matches) scheduleHide();
  };

  restoreBtn?.addEventListener('click', () => {
    if (manuallyHidden) toggleHudHidden();
  });

  document.getElementById('hud-prev-btn')?.addEventListener('click', () => {
    stepPrev();
    revealHud();
  });

  document.getElementById('hud-next-btn')?.addEventListener('click', () => {
    stepNext();
    revealHud();
  });

  // Clicking the slide counter opens the Jump List (I)
  document.getElementById('hud-counter')?.addEventListener('click', () => {
    toggleSlideIndex();
  });

  document.getElementById('hud-hide-btn')?.addEventListener('click', () => toggleHudHidden());

  document.getElementById('edge-nav-prev')?.addEventListener('click', () => {
    stepPrev();
    revealHud();
  });

  document.getElementById('edge-nav-next')?.addEventListener('click', () => {
    stepNext();
    revealHud();
  });

  // Progress bar: click AND pointer-drag scrubbing + keyboard stepping
  const progressEl = document.getElementById('hud-progress');
  if (progressEl) {
    let scrubbing = false;
    const jumpToProgressPosition = (clientX) => {
      if (!slideElements.length) return;
      const rect = progressEl.getBoundingClientRect();
      if (!rect.width) return;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const targetIndex = Math.round(ratio * (slideElements.length - 1));
      if (targetIndex !== currentIndex) {
        setActiveSlide(targetIndex, 0);
      }
      revealHud();
    };

    progressEl.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      scrubbing = true;
      progressEl.setPointerCapture?.(e.pointerId);
      jumpToProgressPosition(e.clientX);
    });

    progressEl.addEventListener('pointermove', (e) => {
      if (!scrubbing) return;
      jumpToProgressPosition(e.clientX);
    });

    const endScrub = () => {
      scrubbing = false;
    };
    progressEl.addEventListener('pointerup', endScrub);
    progressEl.addEventListener('pointercancel', endScrub);

    progressEl.addEventListener('keydown', (event) => {
      if (!slideElements.length) return;

      let targetIndex = currentIndex;
      switch (event.key) {
        case 'ArrowLeft':
        case 'ArrowDown':
          targetIndex = currentIndex - 1;
          break;
        case 'ArrowRight':
        case 'ArrowUp':
          targetIndex = currentIndex + 1;
          break;
        case 'PageUp':
          targetIndex = currentIndex - 5;
          break;
        case 'PageDown':
          targetIndex = currentIndex + 5;
          break;
        case 'Home':
          targetIndex = 0;
          break;
        case 'End':
          targetIndex = slideElements.length - 1;
          break;
        default:
          return;
      }

      event.preventDefault();
      event.stopPropagation();
      setActiveSlide(targetIndex, 0);
      revealHud();
    });
  }

  const handleInteraction = () => {
    if (!autoHideQuery.matches) return;
    const now = Date.now();
    if (now - lastInteraction < 150) return;
    lastInteraction = now;
    revealHud();
  };

  window.addEventListener('wheel', handleInteraction, { passive: true });
  window.addEventListener('scroll', handleInteraction, { passive: true });
  document.addEventListener('scroll', handleInteraction, { passive: true });
  slidesRoot?.addEventListener('scroll', handleInteraction, { passive: true });
  window.addEventListener('pointerdown', handleInteraction, { passive: true });
  window.addEventListener('touchstart', handleInteraction, { passive: true });
  window.addEventListener('keydown', handleInteraction);

  const handleAutoHideChange = () => {
    if (manuallyHidden) return;
    clearTimeout(hideTimeout);
    hud.dataset.hidden = 'false';
    syncBodyHudState();
    if (autoHideQuery.matches) scheduleHide();
  };
  if (typeof autoHideQuery.addEventListener === 'function') {
    autoHideQuery.addEventListener('change', handleAutoHideChange);
  } else if (typeof autoHideQuery.addListener === 'function') {
    autoHideQuery.addListener(handleAutoHideChange);
  }

  hud.addEventListener('mouseenter', () => {
    if (manuallyHidden || !autoHideQuery.matches) return;
    hud.dataset.hidden = 'false';
    syncBodyHudState();
    clearTimeout(hideTimeout);
  });

  hud.addEventListener('mouseleave', scheduleHide);

  syncRestorePill();
  if (autoHideQuery.matches) {
    revealHud();
  } else {
    hud.dataset.hidden = 'false';
    syncBodyHudState();
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// BROWSER HISTORY SUPPORT
// ═══════════════════════════════════════════════════════════════════════════

let historyInitialized = false;

function initBrowserHistory() {
  if (historyInitialized) return;
  historyInitialized = true;

  window.history.replaceState({ slide: 0 }, '');

  window.addEventListener('popstate', (event) => {
    if (event.state && typeof event.state.slide === 'number') {
      setActiveSlide(event.state.slide, 0);
    }
  });
}

function pushSlideHistory(index) {
  if (!historyInitialized) return;
  const currentState = window.history.state;
  if (currentState && currentState.slide === index) return;
  window.history.pushState({ slide: index }, '');
}

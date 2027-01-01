// ═══════════════════════════════════════════════════════════════════════════
// Edit Drawer Module (Frame-Aware Live Editor, Unified Images, Add Popover)
// ═══════════════════════════════════════════════════════════════════════════

import { deepClone } from './utils.js';
import {
  prepareSlideForEditing,
  restoreBase64FromTokens,
} from './base64-tokens.js';
import {
  collectSlideImages,
  setupImageRemoveButtons,
  setupImageReplaceButtons,
  setupImageMoveButtons,
  setupImageSearchButtons,
  setupImageAiButtons,
  setupImageFitButtons,
  setupImageDragReorder,
  removeImageByIndex,
  reorderSlideImages,
  toggleImageFitByIndex,
  addImageToSlide,
  updateImageAltText,
} from './slide-image-ui.js';
import { updateSlideImageByIndex } from './image-utils.js';
import { processImageFile } from './image-upload.js';
import { openImageSearch } from './image-search-ui.js';
import { askAIForImage, generateGraphVisualization } from './image-ai.js';
import { setupAccordion } from './accordion.js';
import { setupCustomSelect } from './custom-select.js';
import {
  loadThemeLibrary,
  applyTheme,
  setCurrentTheme,
  getCurrentTheme,
  saveThemeToLibrary,
} from './theme-manager.js';
import {
  randomizeTheme,
  syncThemeSelectUI,
  populateThemeDropdown,
} from './theme-drawer.js';
import { persistSlides } from './deck-persistence.js';
import { exportDeckToPdf } from './pdf-export.js';
import { CONFIG, debug } from './constants.js';
import { deriveDeckName } from './utils.js';
import { pushUndoSnapshot } from './slide-actions.js';
import {
  isMultiFrame,
  getFrameAt,
  clampFrameIndex,
  addFrameToSlide,
  duplicateFrameStep,
  updateFrameInSlide,
  removeFrameFromSlide,
  moveFrameInSlide,
} from './slide-frames.js';
import {
  getLayoutMeta,
  buildMainSections,
  buildActionsSection,
  buildAdvancedSection,
  buildThemeControlsHtml,
  buildAddSlidePopoverHtml,
} from './edit-drawer-forms.js';
import { iconSvg } from './icons.js';

const AUTO_SAVE_DELAY_MS = CONFIG.AUTO_SAVE_DELAY_MS;

let activeFormListeners = [];
let activeThemeListeners = [];
let autoSaveTimeout = null;
let jsonAutoSaveTimeout = null;
let altSaveTimeout = null;
let pendingAltCommit = null;
let pendingInvalidDraft = null;
let moduleImagePicker = null;
let drawerDictationSession = null;
let renderedSlideIndex = -1;
let renderedFrameIndex = 0;
let renderedSlideRef = null;
let jsonSyncBroken = false;
let addPopoverEl = null;

function isRenderedSlideStillCurrent(ctx) {
  if (renderedSlideIndex < 0 || !renderedSlideRef) return false;
  const slides = ctx.getSlides();
  return slides[renderedSlideIndex] === renderedSlideRef;
}

function updateRenderedSlide(ctx, index, nextSlide) {
  ctx.updateSlide(index, nextSlide);
  if (index === renderedSlideIndex) {
    renderedSlideRef = ctx.getSlides()[index] || null;
  }
}

function getActiveFrameIndex(ctx, slide) {
  const raw = typeof ctx.getCurrentFrameIndex === 'function' ? ctx.getCurrentFrameIndex() : 0;
  return clampFrameIndex(slide, raw);
}

export function cancelPendingEditDrawerWork() {
  if (autoSaveTimeout) {
    clearTimeout(autoSaveTimeout);
    autoSaveTimeout = null;
  }
  if (jsonAutoSaveTimeout) {
    clearTimeout(jsonAutoSaveTimeout);
    jsonAutoSaveTimeout = null;
  }
  if (altSaveTimeout) {
    clearTimeout(altSaveTimeout);
    altSaveTimeout = null;
  }
  pendingAltCommit = null;
  renderedSlideIndex = -1;
  renderedFrameIndex = 0;
  renderedSlideRef = null;
  closeAddSlidePopover();
}

function cleanupFormListeners() {
  stopDrawerDictation();
  activeFormListeners.forEach(({ element, event, handler, options }) => {
    element?.removeEventListener(event, handler, options);
  });
  activeFormListeners = [];

  if (autoSaveTimeout) {
    clearTimeout(autoSaveTimeout);
    autoSaveTimeout = null;
  }
  if (jsonAutoSaveTimeout) {
    clearTimeout(jsonAutoSaveTimeout);
    jsonAutoSaveTimeout = null;
  }
  if (altSaveTimeout) {
    clearTimeout(altSaveTimeout);
    altSaveTimeout = null;
  }
  pendingAltCommit = null;
}

export function getPendingEditDraft() {
  return pendingInvalidDraft ? { ...pendingInvalidDraft } : null;
}

function runPendingAltCommit() {
  if (altSaveTimeout) {
    clearTimeout(altSaveTimeout);
    altSaveTimeout = null;
  }
  const run = pendingAltCommit;
  pendingAltCommit = null;
  if (!run) return;
  try {
    run();
  } catch (error) {
    console.warn('Failed to flush pending image alt edit:', error);
  }
}

/**
 * Commit valid pending drawer edits synchronously without tearing down listeners.
 * Invalid JSON drafts are retained separately and surfaced as unsaved.
 */
export function flushEditDrawerEdits(context) {
  runPendingAltCommit();
  if (autoSaveTimeout) {
    clearTimeout(autoSaveTimeout);
    autoSaveTimeout = null;
  }
  if (jsonAutoSaveTimeout) {
    clearTimeout(jsonAutoSaveTimeout);
    jsonAutoSaveTimeout = null;
  }
  if (!context) {
    return { ok: !pendingInvalidDraft, invalidDraft: getPendingEditDraft() };
  }
  const ctx = ensureContext(context);
  if (!isRenderedSlideStillCurrent(ctx)) {
    return { ok: !pendingInvalidDraft, invalidDraft: getPendingEditDraft() };
  }
  const textarea = document.getElementById('slide-json-editor');
  if (!(textarea instanceof HTMLTextAreaElement)) {
    return { ok: !pendingInvalidDraft, invalidDraft: getPendingEditDraft() };
  }
  const synced = syncQuickEditToJSON(ctx);
  const committed = synced
    ? commitJsonTextareaToSlide(ctx, { silent: true, replaceDom: false })
    : false;
  if (!synced || !committed) {
    pendingInvalidDraft = {
      slideIndex: renderedSlideIndex,
      frameIndex: renderedFrameIndex,
      raw: textarea.value,
      capturedAt: Date.now(),
    };
    try {
      ctx.showHudStatus('Draft kept — fix JSON syntax to save these changes', 'warning');
      setTimeout(() => ctx.hideHudStatus(), 2600);
    } catch {
      // HUD unavailable
    }
    return { ok: false, invalidDraft: getPendingEditDraft() };
  }
  pendingInvalidDraft = null;
  return { ok: true, invalidDraft: null };
}

export function flushPendingEditDrawerWork(context) {
  closeAddSlidePopover();
  try {
    flushEditDrawerEdits(context);
  } catch (error) {
    console.warn('Failed to flush pending edit on drawer close:', error);
  }
  cleanupFormListeners();
}

function addTrackedListener(element, event, handler, options) {
  if (!element) return;
  element.addEventListener(event, handler, options);
  activeFormListeners.push({ element, event, handler, options });
}

function ensureContext(context) {
  if (!context) {
    throw new Error('Edit drawer context missing');
  }
  const required = [
    'getSlides',
    'getCurrentIndex',
    'updateSlide',
    'replaceSlideAt',
    'insertSlideAt',
    'deleteSlideAt',
    'downloadDeck',
    'getSlideTemplate',
    'showHudStatus',
    'hideHudStatus',
    'closeDrawer',
  ];
  required.forEach((key) => {
    if (typeof context[key] !== 'function') {
      throw new Error(`Edit drawer context is missing required function "${key}"`);
    }
  });
  return context;
}

function commitCurrentDrawerEdits(ctx) {
  flushEditDrawerEdits(ctx);
}

function setJsonStatus(state, text) {
  const badge = document.getElementById('json-editor-status');
  if (!badge) return;
  badge.dataset.state = state;
  badge.textContent = text;
}

function commitJsonTextareaToSlide(context, { silent = false, replaceDom = true, coalesceTag = '' } = {}) {
  const ctx = ensureContext(context);
  if (!isRenderedSlideStillCurrent(ctx)) return false;

  const textarea = document.getElementById('slide-json-editor');
  if (!(textarea instanceof HTMLTextAreaElement)) return false;

  try {
    const editedSlide = JSON.parse(textarea.value);
    const slides = ctx.getSlides();
    const targetIndex = renderedSlideIndex;
    const originalSlide = slides[targetIndex];
    if (!originalSlide || originalSlide !== renderedSlideRef) return false;

    const restoredSlide = restoreBase64FromTokens(editedSlide, originalSlide);
    if (JSON.stringify(restoredSlide) === JSON.stringify(originalSlide)) {
      return true;
    }

    pushUndoSnapshot({ coalesceTag });
    updateRenderedSlide(ctx, targetIndex, restoredSlide);
    if (replaceDom) {
      ctx.replaceSlideAt(targetIndex, { focus: false, frameIndex: renderedFrameIndex });
    }
    textarea.classList.remove('edit-drawer__textarea--needs-fix');
    setJsonStatus('valid', 'Valid JSON');
    jsonSyncBroken = false;

    if (!silent) {
      ctx.showHudStatus('Saved', 'success');
      setTimeout(() => ctx.hideHudStatus(), 750);
    }
    return true;
  } catch {
    textarea.classList.add('edit-drawer__textarea--needs-fix');
    setJsonStatus('error', 'Syntax error');
    return false;
  }
}

/**
 * Preserves relative positions of inline code/chart/table/video objects inside `body`
 * while editing the text/callout lines in the textarea.
 */
function mergeBodyLinesWithObjects(rawText, existingBody) {
  const textLines = rawText
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  if (!Array.isArray(existingBody)) {
    return rawText.includes('\n') ? textLines : rawText;
  }

  const isInlineObject = (entry) =>
    Boolean(
      entry &&
      typeof entry === 'object' &&
      !(entry.callout && !entry.title && typeof entry.body === 'string')
    );

  const hasObjects = existingBody.some(isInlineObject);
  if (!hasObjects) {
    return textLines;
  }

  // Keep each inline object anchored in its original relative slot
  const result = [];
  let textCursor = 0;
  existingBody.forEach((entry) => {
    if (isInlineObject(entry)) {
      result.push(entry);
    } else if (textCursor < textLines.length) {
      result.push(textLines[textCursor]);
      textCursor += 1;
    }
  });
  while (textCursor < textLines.length) {
    result.push(textLines[textCursor]);
    textCursor += 1;
  }
  return result;
}

function applyFieldsToTarget(slideObj, frameIndex, inputs) {
  const multi = isMultiFrame(slideObj);
  const unit = multi ? slideObj.frames[clampFrameIndex(slideObj, frameIndex)] : slideObj;
  if (!unit) return;

  inputs.forEach((input) => {
    if (!(input instanceof HTMLInputElement) && !(input instanceof HTMLTextAreaElement)) return;

    // Slide-root fields (e.g. pinned badge)
    const rootField = input.dataset.rootField;
    if (rootField) {
      const val = input.value;
      if (val === '' || val == null) {
        delete slideObj[rootField];
        if (!multi) delete unit[rootField];
      } else {
        slideObj[rootField] = val;
      }
      return;
    }

    const field = input.dataset.field;
    if (!field) return;

    const rawValue = input.value;
    let finalValue = rawValue;

    if (field === 'body') {
      finalValue = mergeBodyLinesWithObjects(rawValue, unit.body);
    } else if (field === 'left.body') {
      finalValue = mergeBodyLinesWithObjects(rawValue, unit.left?.body);
    } else if (field === 'right.body') {
      finalValue = mergeBodyLinesWithObjects(rawValue, unit.right?.body);
    }

    if (field.startsWith('visual.')) {
      const [, blockKind, subField] = field.split('.');
      if (blockKind === 'code') {
        if (!unit.code || typeof unit.code !== 'object') {
          unit.code = { code: typeof unit.code === 'string' ? unit.code : '', lang: '', title: '' };
        }
        unit.code[subField] = rawValue;
      } else if (blockKind === 'chart') {
        if (!unit.chart || typeof unit.chart !== 'object') {
          unit.chart = { chart: typeof unit.chart === 'string' ? unit.chart : 'bar', title: '', items: [] };
        }
        if (subField === 'type') {
          unit.chart.chart = rawValue.trim() || 'bar';
        } else if (subField === 'title') {
          unit.chart.title = rawValue;
        } else if (subField === 'items') {
          unit.chart.items = rawValue
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
            .map((line) => {
              const idx = line.lastIndexOf(':');
              if (idx === -1) return { label: line, value: 0 };
              return {
                label: line.slice(0, idx).trim(),
                value: Number.parseFloat(line.slice(idx + 1).trim()) || 0,
              };
            });
        }
      } else if (blockKind === 'table') {
        if (!unit.table || typeof unit.table !== 'object') {
          unit.table = { title: '', headers: [], rows: [] };
        }
        if (subField === 'title') {
          unit.table.title = rawValue;
        } else if (subField === 'rows') {
          const parsedRows = rawValue
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
            .map((line) =>
              line
                .replace(/^\||\|$/g, '')
                .split('|')
                .map((c) => c.trim())
            );
          unit.table.headers = parsedRows[0] || [];
          unit.table.rows = parsedRows.slice(1);
        }
      } else if (blockKind === 'video') {
        if (!unit.video || typeof unit.video !== 'object') {
          unit.video = { src: typeof unit.video === 'string' ? unit.video : '', caption: '' };
        }
        unit.video[subField] = rawValue;
      }
      return;
    }

    if (field.includes('.')) {
      const parts = field.split('.');
      if (parts.length === 3 && ['pillars', 'items', 'samples', 'fonts'].includes(parts[0])) {
        const arrName = parts[0];
        const idx = Number.parseInt(parts[1], 10);
        const prop = parts[2];
        if (Array.isArray(unit[arrName]) && unit[arrName][idx]) {
          if (prop === 'copy') {
            delete unit[arrName][idx].body;
            delete unit[arrName][idx].text;
          }
          if (prop === 'copy' && Array.isArray(unit[arrName][idx].copy) && typeof finalValue === 'string') {
            const lines = finalValue.split('\n').map((l) => l.trim()).filter(Boolean);
            unit[arrName][idx].copy = lines.length ? lines : [''];
          } else if (finalValue === '' || finalValue == null) {
            delete unit[arrName][idx][prop];
          } else {
            unit[arrName][idx][prop] = finalValue;
          }
        }
      } else {
        const [parent, child] = parts;
        if (!unit[parent]) unit[parent] = {};
        if (finalValue === '' || finalValue == null) {
          delete unit[parent][child];
        } else {
          unit[parent][child] = finalValue;
        }
      }
      return;
    }

    if (field === 'notes') {
      delete unit.speaker_notes;
    }

    if (finalValue === '' || finalValue == null) {
      delete unit[field];
    } else {
      unit[field] = finalValue;
    }
  });
}

function syncQuickEditToJSON(context) {
  const textarea = document.getElementById('slide-json-editor');
  if (!(textarea instanceof HTMLTextAreaElement)) return true;

  try {
    const slideObj = JSON.parse(textarea.value);
    const content = document.getElementById('edit-drawer-content');
    const inputs = content ? content.querySelectorAll('[data-field], [data-root-field]') : [];
    applyFieldsToTarget(slideObj, renderedFrameIndex, inputs);

    textarea.value = JSON.stringify(slideObj, null, 2);
    setJsonStatus('valid', 'Valid JSON');

    if (jsonSyncBroken) {
      jsonSyncBroken = false;
      textarea.classList.remove('edit-drawer__textarea--needs-fix');
      if (context) {
        const ctx = ensureContext(context);
        ctx.showHudStatus('Back in sync', 'success');
        setTimeout(() => ctx.hideHudStatus(), 1100);
      }
    }
    return true;
  } catch {
    setJsonStatus('error', 'Syntax error');
    if (!jsonSyncBroken) {
      jsonSyncBroken = true;
      textarea.classList.add('edit-drawer__textarea--needs-fix');
      if (context) {
        const ctx = ensureContext(context);
        ctx.showHudStatus('Fix JSON syntax below to sync edits', 'info');
        setTimeout(() => ctx.hideHudStatus(), 2400);
      }
    }
    return false;
  }
}

function setupQuickEditSync(context) {
  const content = document.getElementById('edit-drawer-content');
  if (!content) return;

  const handleInput = (event) => {
    const input = event.target;
    if (!(input instanceof Element)) return;

    // Live raw JSON editing (previously unwired!)
    if (input.id === 'slide-json-editor' && input instanceof HTMLTextAreaElement) {
      try {
        JSON.parse(input.value);
        input.classList.remove('edit-drawer__textarea--needs-fix');
        setJsonStatus('valid', 'Valid JSON');
        clearTimeout(jsonAutoSaveTimeout);
        jsonAutoSaveTimeout = setTimeout(() => {
          commitJsonTextareaToSlide(context, {
            silent: false,
            coalesceTag: `json:${renderedSlideIndex}`,
          });
        }, 420);
      } catch {
        input.classList.add('edit-drawer__textarea--needs-fix');
        setJsonStatus('error', 'Syntax error');
        clearTimeout(jsonAutoSaveTimeout);
      }
      return;
    }

    if (!input.matches('[data-field], [data-root-field]')) return;

    syncQuickEditToJSON(context);

    clearTimeout(autoSaveTimeout);
    autoSaveTimeout = setTimeout(() => {
      commitJsonTextareaToSlide(context, {
        silent: false,
        coalesceTag: `typing:${renderedSlideIndex}:${renderedFrameIndex}`,
      });
    }, AUTO_SAVE_DELAY_MS);
  };

  addTrackedListener(content, 'input', handleInput);
}

const PRESERVED_FIELDS = [
  'headline',
  'body',
  'eyebrow',
  'badge',
  'title',
  'subtitle',
  'quote',
  'attribution',
  'notes',
  'speaker_notes',
  'cta',
  'description',
  'caption',
  'captionPosition',
  'footnote',
  'code',
  'chart',
  'table',
  'video',
  'embed',
];

function mergeUnitWithTemplate(template, currentUnit) {
  const merged = deepClone(template);
  const targetType = merged.type || 'standard';

  PRESERVED_FIELDS.forEach((key) => {
    const val = currentUnit[key];
    const hasVal = Array.isArray(val) ? val.length > 0 : (val !== undefined && val !== null && val !== '');
    if (hasVal && Object.prototype.hasOwnProperty.call(merged, key)) {
      merged[key] = deepClone(val);
    }
  });

  const existingHeading = currentUnit.headline || currentUnit.title || currentUnit.quote;
  if (existingHeading) {
    if (targetType === 'title' && !currentUnit.title) merged.title = existingHeading;
    else if (targetType === 'quote' && !currentUnit.quote) merged.quote = existingHeading;
    else if (Object.prototype.hasOwnProperty.call(merged, 'headline') && !currentUnit.headline) merged.headline = existingHeading;
  }

  const existingSub = currentUnit.subtitle || currentUnit.attribution;
  if (existingSub) {
    if (targetType === 'quote' && !currentUnit.attribution) merged.attribution = existingSub;
    else if (Object.prototype.hasOwnProperty.call(merged, 'subtitle') && !currentUnit.subtitle) merged.subtitle = existingSub;
  }

  if (currentUnit.image?.src && (targetType === 'standard' || targetType === 'image' || targetType === 'quote' || targetType === 'graph')) {
    merged.image = deepClone(currentUnit.image);
  }

  if (currentUnit.notes) merged.notes = currentUnit.notes;
  if (currentUnit.speaker_notes) merged.speaker_notes = currentUnit.speaker_notes;
  if (Array.isArray(currentUnit.layers) && currentUnit.layers.length > 0) {
    merged.layers = deepClone(currentUnit.layers);
  }
  if (Array.isArray(currentUnit.hotspots) && currentUnit.hotspots.length > 0) {
    merged.hotspots = deepClone(currentUnit.hotspots);
  }
  if (currentUnit.badge && targetType !== 'title') merged.badge = currentUnit.badge;

  return merged;
}

function applyLayoutToCurrentUnit(ctx, layout, variant = null) {
  const template = ctx.getSlideTemplate(layout);
  if (!template) {
    ctx.showHudStatus(`No template for "${layout}" yet`, 'info');
    setTimeout(() => ctx.hideHudStatus(), 2000);
    return;
  }

  commitCurrentDrawerEdits(ctx);

  const slides = ctx.getSlides();
  const idx = ctx.getCurrentIndex();
  const currentSlide = slides[idx];
  if (!currentSlide) return;

  const activeUnit = getFrameAt(currentSlide, renderedFrameIndex);
  const mergedUnit = mergeUnitWithTemplate(template, activeUnit);

  if (layout === 'standard' && variant) {
    mergedUnit.layout = variant;
    delete mergedUnit.variant;
  } else if ((layout === 'split' || layout === 'quote') && variant) {
    mergedUnit.variant = variant;
    delete mergedUnit.layout;
  } else {
    delete mergedUnit.layout;
    if (layout !== 'split' && layout !== 'quote') delete mergedUnit.variant;
  }

  pushUndoSnapshot();
  const nextSlide = updateFrameInSlide(currentSlide, renderedFrameIndex, mergedUnit);
  updateRenderedSlide(ctx, idx, nextSlide);
  ctx.replaceSlideAt(idx, { focus: false, frameIndex: renderedFrameIndex });
  renderEditForm(ctx);

  const label = getLayoutMeta(layout)?.label || layout;
  ctx.showHudStatus(`Switched to ${label}`, 'success');
  setTimeout(() => ctx.hideHudStatus(), 1400);
}

function applyVariantToCurrentUnit(ctx, variant) {
  commitCurrentDrawerEdits(ctx);
  const slides = ctx.getSlides();
  const idx = ctx.getCurrentIndex();
  const currentSlide = slides[idx];
  if (!currentSlide) return;

  const updatedUnit = deepClone(getFrameAt(currentSlide, renderedFrameIndex));
  const type = updatedUnit.type || 'standard';
  if (type === 'standard') {
    if (!variant || variant === 'default') delete updatedUnit.layout;
    else updatedUnit.layout = variant;
  } else if (type === 'split' || type === 'quote') {
    if (!variant || variant === 'default' || variant === 'simple') delete updatedUnit.variant;
    else updatedUnit.variant = variant;
  }

  pushUndoSnapshot();
  const nextSlide = updateFrameInSlide(currentSlide, renderedFrameIndex, updatedUnit);
  updateRenderedSlide(ctx, idx, nextSlide);
  ctx.replaceSlideAt(idx, { focus: false, frameIndex: renderedFrameIndex });
  renderEditForm(ctx);
  ctx.showHudStatus('Layout updated', 'success');
  setTimeout(() => ctx.hideHudStatus(), 1200);
}

function handleFrameAction(ctx, action) {
  commitCurrentDrawerEdits(ctx);
  const slides = ctx.getSlides();
  const idx = ctx.getCurrentIndex();
  const currentSlide = slides[idx];
  if (!currentSlide) return;

  let nextSlide = currentSlide;
  let nextFrame = renderedFrameIndex;
  let toastMsg = '';

  if (action === 'duplicate') {
    const res = duplicateFrameStep(currentSlide, renderedFrameIndex);
    nextSlide = res.slide;
    nextFrame = res.nextFrameIndex;
    toastMsg = `Added step frame ${nextFrame + 1}`;
  } else if (action === 'add-blank') {
    const res = addFrameToSlide(
      currentSlide,
      {
        type: 'standard',
        headline: 'Next frame',
        body: ['Add the next step, visual, or idea here.'],
      },
      renderedFrameIndex
    );
    nextSlide = res.slide;
    nextFrame = res.nextFrameIndex;
    toastMsg = `Added frame ${nextFrame + 1}`;
  } else if (action === 'move-up') {
    const res = moveFrameInSlide(currentSlide, renderedFrameIndex, -1);
    if (!res.moved) return;
    nextSlide = res.slide;
    nextFrame = res.nextFrameIndex;
    toastMsg = `Moved to frame ${nextFrame + 1}`;
  } else if (action === 'move-down') {
    const res = moveFrameInSlide(currentSlide, renderedFrameIndex, 1);
    if (!res.moved) return;
    nextSlide = res.slide;
    nextFrame = res.nextFrameIndex;
    toastMsg = `Moved to frame ${nextFrame + 1}`;
  } else if (action === 'remove') {
    const res = removeFrameFromSlide(currentSlide, renderedFrameIndex);
    nextSlide = res.slide;
    nextFrame = res.nextFrameIndex;
    toastMsg = isMultiFrame(nextSlide) ? 'Frame removed' : 'Returned to single frame';
  } else {
    return;
  }

  pushUndoSnapshot();
  updateRenderedSlide(ctx, idx, nextSlide);
  renderedFrameIndex = nextFrame;
  ctx.replaceSlideAt(idx, { focus: false, frameIndex: nextFrame });
  renderEditForm(ctx);
  if (toastMsg) {
    ctx.showHudStatus(toastMsg, 'success');
    setTimeout(() => ctx.hideHudStatus(), 1500);
  }
}

export async function handleDownloadPdf(context) {
  const ctx = ensureContext(context);
  const flushResult = flushEditDrawerEdits(ctx);
  if (flushResult && flushResult.ok === false) {
    ctx.showHudStatus('Fix JSON syntax before exporting PDF — draft kept', 'warning');
    setTimeout(() => ctx.hideHudStatus(), 2600);
    return;
  }
  const deckPdfBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('deck-pdf-btn'));
  const titleInput = /** @type {HTMLInputElement|null} */ (document.getElementById('deck-title-input'));
  const deckName = (titleInput?.value || deriveDeckName(ctx.getSlides()) || 'slideomatic').trim();

  try {
    if (deckPdfBtn) deckPdfBtn.disabled = true;
    ctx.showHudStatus('Checking images for PDF…', 'processing');
    let result;
    try {
      result = await exportDeckToPdf(deckName);
    } catch (error) {
      if (error?.code !== 'PDF_IMAGE_PREFLIGHT') throw error;
      const labels = Array.from(new Set(error.issues.map((issue) => issue.label)));
      const sample = error.issues
        .slice(0, 3)
        .map((issue) => `${issue.alt || issue.src}: ${issue.reason}`)
        .join('\n');
      const proceed =
        typeof window !== 'undefined' && typeof window.confirm === 'function'
          ? window.confirm(
              `${error.issues.length} image${error.issues.length === 1 ? '' : 's'} on page${labels.length === 1 ? '' : 's'} ${labels.join(', ')} failed the PDF preflight:\n${sample}\n\nExport a partial PDF of visible frames without the missing images? Cancel to fix or retry.`,
            )
          : false;
      if (!proceed) {
        ctx.showHudStatus(
          `PDF export cancelled — check image${error.issues.length === 1 ? '' : 's'} on page ${labels.join(', ')}`,
          'warning',
        );
        return;
      }
      ctx.showHudStatus('Rendering partial PDF…', 'processing');
      result = await exportDeckToPdf(deckName, { allowMissingImages: true });
    }

    const skipped = result?.failedSlides || [];
    const missingLabels = Array.from(
      new Set((result?.missingImagePages || []).map((entry) => entry.label)),
    );
    if (skipped.length || missingLabels.length || result?.partial) {
      const details = [
        missingLabels.length ? `missing images on page ${missingLabels.join(', ')}` : '',
        skipped.length ? `skipped ${skipped.join(', ')}` : '',
      ]
        .filter(Boolean)
        .join('; ');
      ctx.showHudStatus(
        `PDF ready — visible frames only (${result.rendered}/${result.total} pages${details ? `; ${details}` : ''})`,
        'warning',
      );
    } else {
      ctx.showHudStatus(
        `PDF ready — visible frames only (${result?.rendered || 0} pages)`,
        'success',
      );
    }
  } catch (error) {
    console.error('PDF export failed:', error);
    ctx.showHudStatus('PDF export hiccup — try again', 'error');
  } finally {
    if (deckPdfBtn) deckPdfBtn.disabled = false;
    setTimeout(() => ctx.hideHudStatus(), 3000);
  }
}

function mutateActiveUnit(ctx, mutator, toastText = '') {
  commitCurrentDrawerEdits(ctx);
  const slides = ctx.getSlides();
  const idx = ctx.getCurrentIndex();
  const currentSlide = slides[idx];
  if (!currentSlide) return;

  const activeUnit = getFrameAt(currentSlide, renderedFrameIndex);
  const nextUnit = mutator(activeUnit);
  if (!nextUnit) return;

  pushUndoSnapshot();
  const nextSlide = updateFrameInSlide(currentSlide, renderedFrameIndex, nextUnit);
  updateRenderedSlide(ctx, idx, nextSlide);
  ctx.replaceSlideAt(idx, { focus: false, frameIndex: renderedFrameIndex });
  renderEditForm(ctx);
  if (toastText) {
    ctx.showHudStatus(toastText, 'success');
    setTimeout(() => ctx.hideHudStatus(), 1500);
  }
}

function handleImageRemove(context, imageIndex) {
  mutateActiveUnit(ensureContext(context), (unit) => removeImageByIndex(imageIndex, unit), 'Image removed');
}

function handleImageReorder(context, fromIndex, toIndex) {
  mutateActiveUnit(ensureContext(context), (unit) => reorderSlideImages(fromIndex, toIndex, unit), 'Images reordered');
}

function handleImageFitToggle(context, imageIndex) {
  mutateActiveUnit(ensureContext(context), (unit) => toggleImageFitByIndex(imageIndex, unit), 'Image fit updated');
}

function handleImageAltUpdate(context, imageIndex, altText) {
  const ctx = ensureContext(context);
  clearTimeout(altSaveTimeout);
  pendingAltCommit = () => {
    const slides = ctx.getSlides();
    const idx = ctx.getCurrentIndex();
    const currentSlide = slides[idx];
    if (!currentSlide) return;

    const activeUnit = getFrameAt(currentSlide, renderedFrameIndex);
    const nextUnit = updateImageAltText(imageIndex, altText, activeUnit);
    const nextSlide = updateFrameInSlide(currentSlide, renderedFrameIndex, nextUnit);
    updateRenderedSlide(ctx, idx, nextSlide);

    // Sync JSON textarea without re-rendering form or stealing focus
    const textarea = document.getElementById('slide-json-editor');
    if (textarea instanceof HTMLTextAreaElement) {
      textarea.value = JSON.stringify(prepareSlideForEditing(nextSlide), null, 2);
    }
    ctx.replaceSlideAt(idx, { focus: false, frameIndex: renderedFrameIndex });
  };
  altSaveTimeout = setTimeout(() => {
    altSaveTimeout = null;
    runPendingAltCommit();
  }, 260);
}

export async function handleImageFile(context, file, replaceIndex = null) {
  if (!file || !file.type.startsWith('image/')) return;
  const ctx = ensureContext(context);

  try {
    ctx.showHudStatus('Optimizing image…', 'processing');
    const { imageData, sizeLabel } = await processImageFile(file);

    const slides = ctx.getSlides();
    const idx = ctx.getCurrentIndex();
    const currentSlide = slides[idx];
    if (!currentSlide) return;

    const frameIdx = getActiveFrameIndex(ctx, currentSlide);
    pushUndoSnapshot();

    if (typeof replaceIndex === 'number' && replaceIndex >= 0) {
      updateSlideImageByIndex(idx, replaceIndex, imageData, frameIdx);
      if (idx === renderedSlideIndex) {
        renderedSlideRef = ctx.getSlides()[idx] || null;
      }
    } else {
      const activeUnit = getFrameAt(currentSlide, frameIdx);
      const nextUnit = addImageToSlide(activeUnit, imageData);
      const nextSlide = updateFrameInSlide(currentSlide, frameIdx, nextUnit);
      updateRenderedSlide(ctx, idx, nextSlide);
    }

    ctx.replaceSlideAt(idx, { focus: false, frameIndex: frameIdx });
    if (document.getElementById('edit-drawer')?.classList.contains('is-open')) {
      renderEditForm(ctx);
    }

    ctx.showHudStatus(`Image added (${sizeLabel})`, 'success');
    setTimeout(() => ctx.hideHudStatus(), 1800);
  } catch (error) {
    console.warn('Image upload failed:', error);
    ctx.showHudStatus(error?.message || 'Image failed to load. Try another', 'error');
    setTimeout(() => ctx.hideHudStatus(), 2800);
  }
}

function setupTextareaExpansion() {
  const textareas = document.querySelectorAll('#edit-drawer-content .edit-drawer__textarea');
  textareas.forEach((textarea) => {
    if (!(textarea instanceof HTMLTextAreaElement)) return;
    if (textarea.id === 'slide-json-editor') return;

    const adjustHeight = () => {
      textarea.style.height = 'auto';
      textarea.style.height = `${Math.min(textarea.scrollHeight, 360)}px`;
    };

    if (textarea.value && textarea.offsetParent !== null) {
      requestAnimationFrame(adjustHeight);
    }
    addTrackedListener(textarea, 'input', adjustHeight);
    addTrackedListener(textarea, 'focus', adjustHeight);
  });
}

function setupDictationButtons(context) {
  const buttons = document.querySelectorAll('[data-dictate-target]');
  buttons.forEach((button) => {
    if (!(button instanceof HTMLButtonElement)) return;
    addTrackedListener(button, 'click', () => handleDrawerDictation(button, context));
  });
}

async function handleDrawerDictation(button, context) {
  const ctx = ensureContext(context);
  const targetId = button.dataset.dictateTarget;
  const target = targetId ? document.getElementById(targetId) : null;
  if (!(target instanceof HTMLTextAreaElement)) return;

  if (drawerDictationSession?.button === button) {
    const session = drawerDictationSession;
    drawerDictationSession = null;
    setDrawerDictationButton(button, 'processing');
    ctx.showHudStatus('Cleaning transcript…', 'processing');
    session.stop();
    return;
  }

  stopDrawerDictation();

  const token = { cancelled: false };
  drawerDictationSession = {
    button,
    stop: () => {
      token.cancelled = true;
    },
    token,
  };
  setDrawerDictationButton(button, 'recording');
  ctx.showHudStatus('Recording — tap Stop when finished', 'info');

  try {
    const { startSpeechCapture, transcribeSpeechToText } = await import('./voice-modes.js');
    if (token.cancelled) return;

    const recorder = await startSpeechCapture({
      onStop: async (audioBlob) => {
        if (token.cancelled) return;
        try {
          setDrawerDictationButton(button, 'processing');
          ctx.showHudStatus('Cleaning transcript…', 'processing');
          const transcript = await transcribeSpeechToText(audioBlob);
          appendTextToTextarea(target, transcript);
          ctx.showHudStatus('Transcript added', 'success');
          setTimeout(() => ctx.hideHudStatus(), 1600);
        } catch (error) {
          ctx.showHudStatus(`Dictation failed: ${error.message}`, 'error');
          setTimeout(() => ctx.hideHudStatus(), 3000);
        } finally {
          drawerDictationSession = null;
          setDrawerDictationButton(button, 'idle');
          target.focus({ preventScroll: true });
        }
      },
      onError: (error) => {
        if (token.cancelled) return;
        drawerDictationSession = null;
        setDrawerDictationButton(button, 'idle');
        ctx.showHudStatus(error?.message || 'Recording failed', 'error');
        setTimeout(() => ctx.hideHudStatus(), 3000);
      },
    });
    if (token.cancelled) {
      recorder.stop();
      return;
    }
    drawerDictationSession = { button, stop: recorder.stop, token };
  } catch (error) {
    drawerDictationSession = null;
    setDrawerDictationButton(button, 'idle');
    ctx.showHudStatus(error?.message || 'Could not start microphone', 'error');
    setTimeout(() => ctx.hideHudStatus(), 3000);
  }
}

function stopDrawerDictation() {
  if (!drawerDictationSession) return;
  const { button, stop, token } = drawerDictationSession;
  drawerDictationSession = null;
  token.cancelled = true;
  stop();
  setDrawerDictationButton(button, 'idle');
}

function setDrawerDictationButton(button, state) {
  button.classList.toggle('is-recording', state === 'recording');
  button.disabled = state === 'processing';
  button.innerHTML = state === 'recording'
    ? '<span>Stop</span>'
    : state === 'processing'
      ? '<span>Wait</span>'
      : `${iconSvg('mic', { size: 13 })}<span>Mic</span>`;
  button.setAttribute('aria-label', state === 'recording' ? 'Stop dictation' : 'Dictate text');
}

function appendTextToTextarea(textarea, text) {
  const clean = (text || '').trim();
  if (!clean) return;
  const current = textarea.value.trim();
  textarea.value = current ? `${current}\n${clean}` : clean;
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
  textarea.style.height = 'auto';
  textarea.style.height = `${Math.min(textarea.scrollHeight, 360)}px`;
}

/**
 * Mounts Theme selector + Shuffle + Save into `#deck-theme-slot` inside the Deck tab.
 */
export function renderDeckThemeControls(context) {
  const ctx = ensureContext(context);
  const slot = document.getElementById('deck-theme-slot');
  if (!slot) return;

  activeThemeListeners.forEach(({ element, event, handler, options }) => {
    element?.removeEventListener(event, handler, options);
  });
  activeThemeListeners = [];

  const track = (el, event, handler, options) => {
    if (!el) return;
    el.addEventListener(event, handler, options);
    activeThemeListeners.push({ element: el, event, handler, options });
  };

  slot.innerHTML = buildThemeControlsHtml();
  setupCustomSelect(slot, { addTrackedListener: track });

  const themeSelect = document.getElementById('edit-theme-select');
  if (themeSelect) {
    track(themeSelect, 'customSelectChange', async (e) => {
      const themePath = e.detail.value;
      try {
        if (themePath.startsWith('saved:')) {
          const savedName = themePath.replace('saved:', '');
          const library = loadThemeLibrary();
          const entry = library.find((item) => item.name === savedName);
          if (entry) {
            const normalizedTheme = applyTheme(entry.theme);
            setCurrentTheme(normalizedTheme, { source: themePath });
          }
        } else {
          const fetchPath = themePath.startsWith('/') ? themePath : `/${themePath}`;
          const response = await fetch(fetchPath, { cache: 'no-store' });
          if (!response.ok) throw new Error(`Failed to load theme: ${response.status}`);
          const theme = await response.json();
          const normalizedTheme = applyTheme(theme);
          setCurrentTheme(normalizedTheme, { source: themePath });
        }
        syncThemeSelectUI();
        persistSlides({ silent: true });
        ctx.showHudStatus('Theme applied', 'success');
        setTimeout(() => ctx.hideHudStatus(), 1400);
      } catch (error) {
        console.error('Failed to apply theme:', error);
        ctx.showHudStatus('Could not load that theme', 'error');
        setTimeout(() => ctx.hideHudStatus(), 2000);
      }
    });
  }

  track(document.getElementById('theme-random-btn-inline'), 'click', () => randomizeTheme());

  track(document.getElementById('theme-save-btn-inline'), 'click', () => {
    try {
      const theme = getCurrentTheme();
      const name = window.prompt('Name this theme:', '');
      if (!name || !name.trim()) return;
      const trimmedName = name.trim();
      const saved = saveThemeToLibrary(trimmedName, theme);
      if (!saved) {
        ctx.showHudStatus('Could not save theme (storage full)', 'error');
        setTimeout(() => ctx.hideHudStatus(), 2400);
        return;
      }
      setCurrentTheme(theme, { source: `saved:${trimmedName}` });
      populateThemeDropdown();
      renderDeckThemeControls(ctx);
      persistSlides({ silent: true });
      ctx.showHudStatus('Theme saved', 'success');
      setTimeout(() => ctx.hideHudStatus(), 1500);
    } catch (error) {
      console.error('Failed to save theme:', error);
    }
  });
}

/**
 * Visual `+ Add Slide` popover anchored inside the Edit Drawer.
 */
export function toggleAddSlidePopover(context) {
  const ctx = ensureContext(context);
  if (addPopoverEl && addPopoverEl.classList.contains('is-open')) {
    closeAddSlidePopover();
    return;
  }

  const drawer = document.getElementById('edit-drawer');
  if (!drawer) return;

  if (!addPopoverEl) {
    addPopoverEl = document.createElement('div');
    addPopoverEl.id = 'add-slide-popover';
    addPopoverEl.className = 'add-slide-popover';
    addPopoverEl.setAttribute('role', 'dialog');
    addPopoverEl.setAttribute('aria-label', 'Add a slide');
    drawer.appendChild(addPopoverEl);
  }

  addPopoverEl.innerHTML = buildAddSlidePopoverHtml();
  addPopoverEl.classList.add('is-open');

  const draftInput = /** @type {HTMLInputElement|null} */ (addPopoverEl.querySelector('#popover-draft-input'));
  const draftBtn = /** @type {HTMLButtonElement|null} */ (addPopoverEl.querySelector('#popover-draft-btn'));

  const runQuickDraft = async () => {
    const prompt = draftInput?.value.trim() || '';
    if (!prompt) {
      draftInput?.focus();
      return;
    }
    if (draftBtn) {
      draftBtn.disabled = true;
      draftBtn.textContent = 'Drafting…';
    }
    try {
      const { generateSlideFromPrompt } = await import('./voice-modes.js');
      await generateSlideFromPrompt(prompt, { insert: true });
      closeAddSlidePopover();
    } catch {
      // Toast already surfaced by generateSlideFromPrompt
    } finally {
      if (draftBtn) {
        draftBtn.disabled = false;
        draftBtn.innerHTML = `${iconSvg('sparkles', { size: 14 })} Draft`;
      }
    }
  };

  draftBtn?.addEventListener('click', runQuickDraft);
  draftInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      runQuickDraft();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeAddSlidePopover();
    }
  });

  addPopoverEl.querySelectorAll('[data-add-layout]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const layout = btn.getAttribute('data-add-layout');
      if (!layout) return;
      const template = ctx.getSlideTemplate(layout);
      if (!template) return;
      const newIndex = ctx.getCurrentIndex() + 1;
      ctx.insertSlideAt(newIndex, template, { activate: true });
      closeAddSlidePopover();
      const label = getLayoutMeta(layout)?.label || layout;
      ctx.showHudStatus(`Added ${label} slide`, 'success');
      setTimeout(() => ctx.hideHudStatus(), 1500);
    });
  });

  const onOutside = (event) => {
    const addBtn = document.getElementById('edit-nav-add');
    if (addPopoverEl?.contains(event.target) || addBtn?.contains(event.target)) return;
    closeAddSlidePopover();
  };
  const onEsc = (event) => {
    if (event.key === 'Escape' && addPopoverEl?.classList.contains('is-open')) {
      event.preventDefault();
      event.stopPropagation();
      closeAddSlidePopover();
    }
  };
  addPopoverEl._cleanup = () => {
    document.removeEventListener('mousedown', onOutside, true);
    document.removeEventListener('keydown', onEsc, true);
  };
  setTimeout(() => {
    document.addEventListener('mousedown', onOutside, true);
    document.addEventListener('keydown', onEsc, true);
  }, 0);

  requestAnimationFrame(() => draftInput?.focus({ preventScroll: true }));
}

export function closeAddSlidePopover() {
  if (!addPopoverEl) return;
  addPopoverEl._cleanup?.();
  addPopoverEl._cleanup = null;
  addPopoverEl.classList.remove('is-open');
}

export function renderEditForm(context) {
  const ctx = ensureContext(context);
  const content = document.getElementById('edit-drawer-content');
  if (!content) return;

  cleanupFormListeners();

  const existingAccordions = content.querySelectorAll('.accordion');
  const hadAccordions = existingAccordions.length > 0;
  const openTitles = new Set(
    Array.from(content.querySelectorAll('.accordion.is-open .accordion__title'))
      .map((el) => el.textContent.trim())
  );

  const slides = ctx.getSlides();
  const currentIndex = ctx.getCurrentIndex();
  const currentSlide = slides[currentIndex];
  if (!currentSlide) return;

  const activeFrame = getActiveFrameIndex(ctx, currentSlide);
  renderedSlideIndex = currentIndex;
  renderedFrameIndex = activeFrame;
  renderedSlideRef = currentSlide;

  const displaySlide = prepareSlideForEditing(currentSlide);
  const mainSections = buildMainSections(currentSlide, activeFrame);
  const actionsSection = buildActionsSection({ index: currentIndex, total: slides.length });
  const advancedSection = buildAdvancedSection(displaySlide);

  content.innerHTML = `
    <form class="edit-drawer__form">
      ${mainSections}
      ${actionsSection}
      ${advancedSection}
    </form>
  `;

  if (hadAccordions) {
    content.querySelectorAll('.accordion').forEach((acc) => {
      const title = acc.querySelector('.accordion__title')?.textContent.trim() || '';
      acc.classList.toggle('is-open', openTitles.has(title));
    });
  }

  setupTextareaExpansion();
  setupDictationButtons(ctx);
  setupAccordion(content, { allowMultiple: true, addTrackedListener });
  setupCustomSelect(content, { addTrackedListener });

  // Also ensure Deck tab theme slot stays synced
  renderDeckThemeControls(ctx);

  // Slide actions
  addTrackedListener(document.getElementById('move-slide-earlier-btn'), 'click', () => moveCurrentSlide(ctx, -1));
  addTrackedListener(document.getElementById('move-slide-later-btn'), 'click', () => moveCurrentSlide(ctx, 1));
  addTrackedListener(document.getElementById('duplicate-slide-btn'), 'click', () => duplicateCurrentSlide(ctx));
  addTrackedListener(document.getElementById('delete-slide-btn'), 'click', () => deleteCurrentSlide(ctx));

  // Layout variant selectors
  ['standard-layout-select-wrapper', 'split-layout-select-wrapper', 'quote-layout-select-wrapper'].forEach((id) => {
    const variantSelect = document.getElementById(id);
    if (variantSelect) {
      addTrackedListener(variantSelect, 'customSelectChange', (e) => {
        applyVariantToCurrentUnit(ctx, e.detail?.value);
      });
    }
  });

  // Add Pillar card
  addTrackedListener(document.getElementById('add-pillar-btn'), 'click', () => {
    mutateActiveUnit(ctx, (unit) => {
      const next = deepClone(unit);
      if (!Array.isArray(next.pillars)) next.pillars = [];
      next.pillars.push({ title: `Card ${next.pillars.length + 1}`, copy: ['Supporting detail'] });
      return next;
    });
  });

  // Add Grid / Gallery item
  addTrackedListener(document.getElementById('add-item-btn'), 'click', () => {
    mutateActiveUnit(ctx, (unit) => {
      const next = deepClone(unit);
      if (!Array.isArray(next.items)) next.items = [];
      next.items.push(
        next.type === 'gallery'
          ? { image: { src: '', alt: 'Image description' }, label: `Item ${next.items.length + 1}`, copy: '' }
          : { image: { src: '', alt: 'Image description' }, label: `Item ${next.items.length + 1}` }
      );
      return next;
    });
  });

  // Delegated click handler for Frame Bar, Layout tiles, Visual blocks, Pillars/Items removal, Graph gen
  addTrackedListener(content, 'click', async (event) => {
    const targetEl = event.target instanceof Element ? event.target : null;
    if (!targetEl) return;

    const frameSelectBtn = targetEl.closest('[data-frame-select]');
    if (frameSelectBtn) {
      event.preventDefault();
      const targetFrame = Number.parseInt(frameSelectBtn.getAttribute('data-frame-select') || '0', 10);
      if (!Number.isNaN(targetFrame)) {
        commitCurrentDrawerEdits(ctx);
        if (typeof ctx.setActiveFrame === 'function') {
          ctx.setActiveFrame(targetFrame, { scroll: true });
        } else {
          renderedFrameIndex = targetFrame;
          renderEditForm(ctx);
        }
      }
      return;
    }

    const frameActionBtn = targetEl.closest('[data-frame-action]');
    if (frameActionBtn && !frameActionBtn.disabled) {
      event.preventDefault();
      handleFrameAction(ctx, frameActionBtn.getAttribute('data-frame-action'));
      return;
    }

    const layoutTileBtn = targetEl.closest('[data-layout-type]');
    if (layoutTileBtn) {
      event.preventDefault();
      const nextType = layoutTileBtn.getAttribute('data-layout-type');
      if (nextType) {
        applyLayoutToCurrentUnit(ctx, nextType, null);
      }
      return;
    }

    const graphBtn = targetEl.closest('[data-generate-graph]');
    if (graphBtn instanceof HTMLButtonElement) {
      event.preventDefault();
      commitCurrentDrawerEdits(ctx);
      const slideIdx = ctx.getCurrentIndex();
      const slideObj = ctx.getSlides()[slideIdx];
      if (!slideObj) return;
      const activeUnit = getFrameAt(slideObj, renderedFrameIndex);
      graphBtn.disabled = true;
      ctx.showHudStatus('Rendering chart plate…', 'processing');
      try {
        const chartImage = await generateGraphVisualization(activeUnit);
        mutateActiveUnit(ctx, (unit) => {
          const next = deepClone(unit);
          next.image = chartImage;
          delete next.imageData;
          return next;
        }, 'Chart plate ready');
      } catch (err) {
        ctx.showHudStatus(err?.message || 'Could not generate chart', 'error');
        setTimeout(() => ctx.hideHudStatus(), 2800);
        graphBtn.disabled = false;
      }
      return;
    }

    const addBlockBtn = targetEl.closest('[data-add-block]');
    if (addBlockBtn) {
      event.preventDefault();
      const kind = addBlockBtn.getAttribute('data-add-block');
      mutateActiveUnit(ctx, (unit) => {
        const next = deepClone(unit);
        if (kind === 'code') {
          next.code = { title: 'terminal', lang: 'bash', code: 'curl -s https://slideomatic.app/version.json' };
        } else if (kind === 'chart') {
          next.chart = {
            chart: 'bar',
            title: 'Comparison',
            items: [
              { label: 'Before', value: 44 },
              { label: 'After', value: 7 },
            ],
          };
        } else if (kind === 'table') {
          next.table = {
            title: '',
            headers: ['Column A', 'Column B'],
            rows: [['First row', 'Detail']],
          };
        } else if (kind === 'video') {
          next.video = { src: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', caption: '' };
        }
        return next;
      });
      return;
    }

    const removeBlockBtn = targetEl.closest('[data-remove-block]');
    if (removeBlockBtn) {
      event.preventDefault();
      const kind = removeBlockBtn.getAttribute('data-remove-block');
      mutateActiveUnit(ctx, (unit) => {
        const next = deepClone(unit);
        if (kind === 'code') {
          delete next.code;
          delete next.lang;
          delete next.codeTitle;
        } else if (kind === 'chart') {
          delete next.chart;
          delete next.chartTitle;
        } else if (kind === 'table') {
          delete next.table;
        } else if (kind === 'video') {
          delete next.video;
          delete next.embed;
        }
        return next;
      });
      return;
    }

    const removePillarBtn = targetEl.closest('[data-remove-pillar]');
    if (removePillarBtn) {
      event.preventDefault();
      const pIdx = Number.parseInt(removePillarBtn.getAttribute('data-remove-pillar') || '', 10);
      if (Number.isNaN(pIdx)) return;
      mutateActiveUnit(ctx, (unit) => {
        if (!Array.isArray(unit.pillars) || unit.pillars.length <= 1) return null;
        const next = deepClone(unit);
        next.pillars.splice(pIdx, 1);
        return next;
      });
      return;
    }

    const removeItemBtn = targetEl.closest('[data-remove-item]');
    if (removeItemBtn) {
      event.preventDefault();
      const iIdx = Number.parseInt(removeItemBtn.getAttribute('data-remove-item') || '', 10);
      if (Number.isNaN(iIdx)) return;
      mutateActiveUnit(ctx, (unit) => {
        if (!Array.isArray(unit.items) || unit.items.length <= 1) return null;
        const next = deepClone(unit);
        next.items.splice(iIdx, 1);
        return next;
      });
    }
  });

  setupQuickEditSync(ctx);

  // Image manager wiring
  setupImageRemoveButtons({
    root: content,
    onRemove: (imageIndex) => handleImageRemove(ctx, imageIndex),
    addTrackedListener,
  });

  setupImageFitButtons({
    root: content,
    onToggleFit: (imageIndex) => handleImageFitToggle(ctx, imageIndex),
    addTrackedListener,
  });

  setupImageAiButtons({
    root: content,
    onAi: (imageIndex) => {
      const slideObj = ctx.getSlides()[ctx.getCurrentIndex()];
      if (!slideObj) return;
      const unit = getFrameAt(slideObj, renderedFrameIndex);
      const imgs = collectSlideImages(unit);
      const slot = imgs[imageIndex] || {};
      const bodyStr = Array.isArray(unit.body)
        ? unit.body.filter((x) => typeof x === 'string').join(' ')
        : (typeof unit.body === 'string' ? unit.body : '');
      askAIForImage(null, {
        slideIndex: ctx.getCurrentIndex(),
        frameIndex: renderedFrameIndex,
        imageIndex,
        alt: slot.alt || slot.label || slot.search || '',
        context: {
          slideIndex: ctx.getCurrentIndex(),
          frameIndex: renderedFrameIndex,
          headline: unit.headline || unit.title || unit.quote || '',
          body: bodyStr,
          slideType: unit.type || 'standard',
        },
        onSuccess: () => renderEditForm(ctx),
      });
    },
    addTrackedListener,
  });

  let pendingReplaceImageIndex = null;
  const dropzone = document.getElementById('image-manager-dropzone');
  if (dropzone) {
    const getImagePicker = () => {
      if (moduleImagePicker) return moduleImagePicker;
      moduleImagePicker = document.createElement('input');
      moduleImagePicker.type = 'file';
      moduleImagePicker.accept = 'image/*';
      moduleImagePicker.style.display = 'none';
      document.body.appendChild(moduleImagePicker);
      return moduleImagePicker;
    };

    const picker = getImagePicker();
    picker.onchange = () => {
      const file = picker.files?.[0];
      const replaceIdx = pendingReplaceImageIndex;
      pendingReplaceImageIndex = null;
      if (file) {
        handleImageFile(ctx, file, replaceIdx);
      }
      picker.value = '';
    };

    addTrackedListener(document.getElementById('add-image-btn'), 'click', (event) => {
      event.preventDefault();
      pendingReplaceImageIndex = null;
      picker.click();
    });

    setupImageReplaceButtons({
      root: content,
      onReplace: (imageIndex) => {
        pendingReplaceImageIndex = imageIndex;
        picker.click();
      },
      addTrackedListener,
    });

    const emptyDropzone = dropzone.querySelector('.edit-drawer__image-dropzone');
    if (emptyDropzone) {
      addTrackedListener(emptyDropzone, 'click', (event) => {
        event.preventDefault();
        pendingReplaceImageIndex = null;
        picker.click();
      });
    }

    addTrackedListener(dropzone, 'dragover', (event) => {
      if (!event.dataTransfer?.types?.includes('Files')) return;
      event.preventDefault();
      dropzone.classList.add('is-drag-over');
    });

    addTrackedListener(dropzone, 'dragleave', () => {
      dropzone.classList.remove('is-drag-over');
    });

    addTrackedListener(dropzone, 'drop', (event) => {
      if (!event.dataTransfer?.files?.length) return;
      event.preventDefault();
      dropzone.classList.remove('is-drag-over');
      const files = Array.from(event.dataTransfer.files);
      const imageFile = files.find((file) => file.type.startsWith('image/'));
      if (imageFile) {
        handleImageFile(ctx, imageFile, null);
      }
    });
  }

  addTrackedListener(document.getElementById('search-new-image-btn'), 'click', () => {
    const slideObj = ctx.getSlides()[ctx.getCurrentIndex()];
    if (!slideObj) return;
    const unit = getFrameAt(slideObj, renderedFrameIndex);
    const seedQuery = (unit.headline || unit.title || '')
      .replace(/[^\p{L}\p{N}\s]/gu, '')
      .trim()
      .slice(0, 60);
    openImageSearch({
      slideIndex: ctx.getCurrentIndex(),
      frameIndex: renderedFrameIndex,
      seedQuery,
      onPick: (imageData) => {
        mutateActiveUnit(ctx, (u) => addImageToSlide(u, imageData));
      },
      onSuccess: () => renderEditForm(ctx),
    });
  });

  const imageList = content.querySelector('.edit-drawer__image-list');
  if (imageList instanceof HTMLElement) {
    setupImageDragReorder({
      container: imageList,
      onReorder: (fromIndex, toIndex) => handleImageReorder(ctx, fromIndex, toIndex),
      addTrackedListener,
    });
  }

  setupImageMoveButtons({
    root: content,
    onMove: (fromIndex, toIndex) => handleImageReorder(ctx, fromIndex, toIndex),
    addTrackedListener,
  });

  setupImageSearchButtons({
    root: content,
    onSearch: (imageIndex) => {
      const slideObj = ctx.getSlides()[ctx.getCurrentIndex()];
      if (!slideObj) return;
      const unit = getFrameAt(slideObj, renderedFrameIndex);
      const slotAlt = collectSlideImages(unit)[imageIndex]?.alt || '';
      const seedQuery = (slotAlt || unit.headline || unit.title || '')
        .replace(/[^\p{L}\p{N}\s]/gu, '')
        .trim()
        .slice(0, 60);
      openImageSearch({
        slideIndex: ctx.getCurrentIndex(),
        frameIndex: renderedFrameIndex,
        imageIndex,
        seedQuery,
        onSuccess: () => renderEditForm(ctx),
      });
    },
    addTrackedListener,
  });

  addTrackedListener(content, 'input', (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || !input.matches('.edit-drawer__image-alt-input')) return;
    const imageIndex = Number.parseInt(input.dataset.imageIndex || '', 10);
    if (Number.isNaN(imageIndex)) return;
    handleImageAltUpdate(ctx, imageIndex, input.value);
  });
}

export function moveCurrentSlide(context, delta) {
  const ctx = ensureContext(context);
  if (typeof ctx.moveSlideAt !== 'function') return;
  commitCurrentDrawerEdits(ctx);
  const slides = ctx.getSlides();
  const currentIndex = ctx.getCurrentIndex();
  const targetIndex = currentIndex + delta;
  if (targetIndex < 0 || targetIndex >= slides.length) return;

  const moved = ctx.moveSlideAt(currentIndex, targetIndex);
  if (moved) {
    renderEditForm(ctx);
    const preferredBtnId = delta < 0 ? 'move-slide-earlier-btn' : 'move-slide-later-btn';
    const fallbackBtnId = delta < 0 ? 'move-slide-later-btn' : 'move-slide-earlier-btn';
    const preferredBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById(preferredBtnId));
    const fallbackBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById(fallbackBtnId));
    const focusTarget = preferredBtn && !preferredBtn.disabled ? preferredBtn : fallbackBtn;
    focusTarget?.focus({ preventScroll: true });
    ctx.showHudStatus(`Moved to slide ${targetIndex + 1}`, 'success');
    setTimeout(() => ctx.hideHudStatus(), 1400);
  }
}

export function duplicateCurrentSlide(context) {
  const ctx = ensureContext(context);
  commitCurrentDrawerEdits(ctx);
  const slides = ctx.getSlides();
  const currentIndex = ctx.getCurrentIndex();
  const currentSlide = slides[currentIndex];
  if (!currentSlide) return;

  const duplicatedSlide = deepClone(currentSlide);
  const newIndex = currentIndex + 1;
  ctx.insertSlideAt(newIndex, duplicatedSlide, { activate: true });
  ctx.showHudStatus('Slide duplicated', 'success');
  setTimeout(() => ctx.hideHudStatus(), 1500);
  debug('Slide duplicated');
}

export function deleteCurrentSlide(context) {
  const ctx = ensureContext(context);
  const slides = ctx.getSlides();
  const currentIndex = ctx.getCurrentIndex();

  if (slides.length <= 1) {
    ctx.showHudStatus('A deck needs at least one slide', 'info');
    setTimeout(() => ctx.hideHudStatus(), 1800);
    return;
  }

  const deleteBtn = document.getElementById('delete-slide-btn');
  if (deleteBtn && deleteBtn.dataset.armed !== 'true') {
    deleteBtn.dataset.armed = 'true';
    deleteBtn.textContent = 'Tap again to delete';
    deleteBtn.classList.add('is-armed');
    setTimeout(() => {
      if (deleteBtn.isConnected && deleteBtn.dataset.armed === 'true') {
        delete deleteBtn.dataset.armed;
        deleteBtn.innerHTML = `${iconSvg('trash', { size: 14 })} Delete`;
        deleteBtn.classList.remove('is-armed');
      }
    }, 3000);
    return;
  }
  if (deleteBtn) {
    delete deleteBtn.dataset.armed;
    deleteBtn.classList.remove('is-armed');
  }

  cancelPendingEditDrawerWork();

  const success = ctx.deleteSlideAt(currentIndex);
  if (success) {
    ctx.closeDrawer();
    ctx.showHudStatus('Slide deleted', 'success');
    setTimeout(() => ctx.hideHudStatus(), 1600);
    debug('Slide deleted');
  }
}

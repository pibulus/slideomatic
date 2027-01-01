// ═══════════════════════════════════════════════════════════════════════════
// Z-Axis Layer Modal Module ("Would You Like To Know More?")
// ═══════════════════════════════════════════════════════════════════════════
//
// Opens rich Soft Neo Toybrut depth cards floating above the active slide
// without losing X (slide) or Y (vertical frame) position.
//
// Triggers supported via click delegation:
//   - Inline markdown links:  [30+ tools](#layer:fleet-math)  -> .z-trigger
//   - Slide-level pill strip: layers: [{ id, label, ... }]    -> .z-layer-pill
//   - Image hotspots:         hotspots: [{ x, y, layer }]     -> .z-hotspot
//
// Reuses appendBody() + appendSlideVisualBlocks() + createImage() so any
// paragraph, bullet list, table, code card, vector chart, callout, image, or
// video embed works identically in Z-space.
//
// ═══════════════════════════════════════════════════════════════════════════

import { slides, currentIndex, currentFrameIndex, isOverview } from './state.js';
import {
  getFrameAt,
  getUnitLayers,
  getUnitHotspots,
  resolveLayerById,
  resolveHotspotLayer,
} from './slide-frames.js';
import { appendBody, appendSlideVisualBlocks, setRichContent } from './slide-rendering.js';
import { createImage } from './image-render.js';
import { loadLazyImage } from './lazy-images.js';
import { trapFocus, focusFirstElement } from './utils.js';
import { vibrate } from './haptics.js';

let modalEl = null;
let cardEl = null;
let eyebrowEl = null;
let titleEl = null;
let bodyEl = null;
let footerEl = null;
let tabsEl = null;

let initialized = false;
let isOpen = false;
let previousFocus = null;
let activeSlideIndex = -1;
let activeFrameIdx = 0;
let activeLayerList = [];
let activeLayerId = '';

export function isZLayerOpen() {
  return isOpen;
}

export function initZLayers() {
  if (initialized) return;
  modalEl = document.getElementById('z-layer-modal');
  if (!modalEl) return;

  cardEl = modalEl.querySelector('.z-layer-modal__card');
  eyebrowEl = document.getElementById('z-layer-eyebrow');
  titleEl = document.getElementById('z-layer-title');
  bodyEl = document.getElementById('z-layer-body');
  footerEl = document.getElementById('z-layer-footer');
  tabsEl = document.getElementById('z-layer-tabs');

  modalEl.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    if (target.closest('[data-z-layer-close]')) {
      event.preventDefault();
      closeZLayer();
      return;
    }

    const tabBtn = target.closest('.z-layer-modal__tab[data-layer-id]');
    if (tabBtn) {
      event.preventDefault();
      const targetId = tabBtn.getAttribute('data-layer-id');
      const nextLayer = activeLayerList.find((item) => item.id === targetId);
      if (nextLayer) {
        renderLayerIntoModal(nextLayer, { preserveFocusOnTab: true });
        vibrate('light');
      }
      return;
    }

    // Cross-links inside a Z-layer card jump cleanly to sibling layers
    const inlineTrigger = target.closest('.z-trigger[data-layer-id]');
    if (inlineTrigger) {
      event.preventDefault();
      event.stopPropagation();
      const targetId = inlineTrigger.getAttribute('data-layer-id');
      const slide = slides[activeSlideIndex];
      const unit = getFrameAt(slide, activeFrameIdx);
      const nextLayer = resolveLayerById(targetId, unit, slide);
      if (nextLayer) {
        renderLayerIntoModal(nextLayer);
        vibrate('light');
      }
    }
  });

  document.addEventListener('click', handleStageZClick);
  document.addEventListener('keydown', handleKeydown);

  initialized = true;
}

function handleStageZClick(event) {
  if (isOverview) return;
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  // Ignore clicks inside the open Z-layer modal (handled by modalEl listener)
  if (modalEl && modalEl.contains(target)) return;

  const hotspotBtn = target.closest('.z-hotspot');
  if (hotspotBtn) {
    event.preventDefault();
    event.stopPropagation();
    const { slideIdx, frameIdx, slide, unit } = resolveContextFromElement(hotspotBtn);
    if (!slide || !unit) return;
    const hotspotIdx = Number.parseInt(hotspotBtn.getAttribute('data-hotspot-index') || '-1', 10);
    const hotspots = getUnitHotspots(unit);
    const hotspot = hotspots[hotspotIdx];
    const layer = resolveHotspotLayer(hotspot, unit, slide);
    if (layer) {
      openZLayer(layer, {
        slideIndex: slideIdx,
        frameIndex: frameIdx,
        layers: getUnitLayers(unit, slide),
        triggerEl: hotspotBtn,
      });
    }
    return;
  }

  const triggerBtn = target.closest('.z-trigger[data-layer-id], .z-layer-pill[data-layer-id]');
  if (triggerBtn) {
    event.preventDefault();
    event.stopPropagation();
    const layerId = triggerBtn.getAttribute('data-layer-id');
    const { slideIdx, frameIdx, slide, unit } = resolveContextFromElement(triggerBtn);
    if (!slide || !unit || !layerId) return;
    const layer = resolveLayerById(layerId, unit, slide);
    if (layer) {
      openZLayer(layer, {
        slideIndex: slideIdx,
        frameIndex: frameIdx,
        layers: getUnitLayers(unit, slide),
        triggerEl: triggerBtn,
      });
    }
  }
}

function resolveContextFromElement(el) {
  const slideEl = el.closest('.slide');
  const frameEl = el.closest('.slide__frame');
  const parsedSlide = slideEl ? Number.parseInt(slideEl.dataset.index || '', 10) : Number.NaN;
  const slideIdx = Number.isNaN(parsedSlide) ? currentIndex : parsedSlide;
  const parsedFrame = frameEl ? Number.parseInt(frameEl.dataset.frameIndex || '', 10) : Number.NaN;
  const frameIdx = Number.isNaN(parsedFrame) ? (slideEl ? 0 : currentFrameIndex) : parsedFrame;
  const slide = slides[slideIdx] || null;
  const unit = slide ? getFrameAt(slide, frameIdx) : null;
  return { slideIdx, frameIdx, slide, unit };
}

export function openZLayer(layer, options = {}) {
  if (!modalEl || !cardEl || !bodyEl || !layer) return false;

  const {
    slideIndex = currentIndex,
    frameIndex = currentFrameIndex,
    layers = [],
    triggerEl = null,
  } = options;

  if (!isOpen) {
    previousFocus =
      triggerEl instanceof HTMLElement
        ? triggerEl
        : document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
  }

  activeSlideIndex = slideIndex;
  activeFrameIdx = frameIndex;
  activeLayerList = Array.isArray(layers) ? layers.slice() : [];

  // Ensure the currently opened layer is represented in the list if it came
  // from a named layer; standalone inline hotspots keep sibling tabs only if
  // the slide also has named layers.
  renderLayerIntoModal(layer);

  modalEl.removeAttribute('inert');
  modalEl.setAttribute('aria-hidden', 'false');
  modalEl.classList.add('is-open');
  document.body.classList.add('z-layer-open');
  isOpen = true;
  vibrate('light');

  requestAnimationFrame(() => {
    if (!isOpen || !cardEl) return;
    focusFirstElement(cardEl);
  });

  return true;
}

function renderLayerIntoModal(layer, { preserveFocusOnTab = false } = {}) {
  if (!cardEl || !bodyEl || !titleEl || !eyebrowEl) return;

  activeLayerId = layer.id || '';
  const listIdx = activeLayerList.findIndex((item) => item.id === activeLayerId);

  const eyebrowText =
    (typeof layer.eyebrow === 'string' && layer.eyebrow.trim()) ||
    (listIdx >= 0 && activeLayerList.length > 1
      ? `Layer ${listIdx + 1} / ${activeLayerList.length}`
      : 'Closer look');

  eyebrowEl.textContent = eyebrowText;
  titleEl.innerHTML = '';
  setRichContent(titleEl, layer.title || layer.label || 'Details');

  bodyEl.innerHTML = '';

  const hasVisualTop = Boolean(layer.image && (typeof layer.image === 'string' || layer.image.src));
  const imageFirst = layer.imagePosition === 'top' || (!layer.body && hasVisualTop);

  const appendLayerImage = () => {
    if (!hasVisualTop) return;
    const imgSpec = typeof layer.image === 'string'
      ? { src: layer.image, alt: layer.title || '' }
      : layer.image;
    const wrap = document.createElement('div');
    wrap.className = 'z-layer__media';
    const imgEl = createImage(imgSpec, 'z-layer__image');
    wrap.appendChild(imgEl);
    if (imgSpec.caption) {
      const cap = document.createElement('p');
      cap.className = 'z-layer__caption';
      setRichContent(cap, imgSpec.caption);
      wrap.appendChild(cap);
    }
    bodyEl.appendChild(wrap);
  };

  if (imageFirst) {
    appendLayerImage();
  }

  if (layer.body) {
    appendBody(bodyEl, layer.body);
  }

  appendSlideVisualBlocks(bodyEl, layer);

  if (!imageFirst) {
    appendLayerImage();
  }

  // Hydrate any lazy images immediately so layer visuals appear without waiting
  bodyEl.querySelectorAll('img[data-src]').forEach((img) => loadLazyImage(img));

  // Unwrap any inline #layer: links inside the modal body that don't match a layer
  const slide = slides[activeSlideIndex];
  const unit = slide ? getFrameAt(slide, activeFrameIdx) : null;
  bodyEl.querySelectorAll('button.z-trigger[data-layer-id]').forEach((btn) => {
    const id = btn.getAttribute('data-layer-id');
    const targetLayer = resolveLayerById(id, unit, slide);
    if (!targetLayer || targetLayer.id === activeLayerId) {
      const textWrap = btn.querySelector('.z-trigger__text');
      const frag = document.createDocumentFragment();
      if (textWrap) {
        while (textWrap.firstChild) frag.appendChild(textWrap.firstChild);
      } else {
        frag.appendChild(document.createTextNode(btn.textContent || ''));
      }
      btn.replaceWith(frag);
    } else {
      btn.setAttribute('aria-haspopup', 'dialog');
      btn.title = `Open layer: ${targetLayer.title || targetLayer.label}`;
    }
  });

  bodyEl.scrollTop = 0;

  renderSiblingTabs(preserveFocusOnTab);
}

function renderSiblingTabs(focusActiveTab = false) {
  if (!footerEl || !tabsEl) return;
  tabsEl.innerHTML = '';

  const showTabs = activeLayerList.length > 1;
  footerEl.hidden = !showTabs;
  if (!showTabs) return;

  let activeBtn = null;
  activeLayerList.forEach((item, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.role = 'tab';
    const selected = item.id === activeLayerId;
    btn.className = `z-layer-modal__tab${selected ? ' is-active' : ''}`;
    btn.dataset.layerId = item.id;
    btn.setAttribute('aria-selected', selected ? 'true' : 'false');
    btn.setAttribute('tabindex', selected ? '0' : '-1');
    btn.textContent = item.label || item.title || `Layer ${idx + 1}`;
    if (selected) activeBtn = btn;
    tabsEl.appendChild(btn);
  });

  if (activeBtn) {
    activeBtn.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
    if (focusActiveTab) {
      activeBtn.focus({ preventScroll: true });
    }
  }
}

export function closeZLayer({ restoreFocus = true } = {}) {
  if (!modalEl || !isOpen) return false;

  isOpen = false;
  modalEl.classList.remove('is-open');
  modalEl.setAttribute('aria-hidden', 'true');
  modalEl.setAttribute('inert', '');
  document.body.classList.remove('z-layer-open');

  const focusTarget = restoreFocus ? previousFocus : null;
  previousFocus = null;
  activeLayerId = '';

  if (focusTarget && document.contains(focusTarget)) {
    focusTarget.focus({ preventScroll: true });
  }

  return true;
}

function stepSiblingLayer(delta) {
  if (activeLayerList.length <= 1) return false;
  const idx = activeLayerList.findIndex((item) => item.id === activeLayerId);
  const currentPos = idx >= 0 ? idx : 0;
  const nextPos = (currentPos + delta + activeLayerList.length) % activeLayerList.length;
  const nextLayer = activeLayerList[nextPos];
  if (!nextLayer) return false;
  renderLayerIntoModal(nextLayer);
  vibrate('light');
  return true;
}

function handleKeydown(event) {
  if (!isOpen || !modalEl) return;

  // Let a full-screen image lightbox stacked above the Z-layer handle keys first
  if (document.querySelector('.image-modal.is-active')) {
    return;
  }

  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    closeZLayer();
    return;
  }

  if (event.key === 'Tab') {
    trapFocus(event, modalEl);
    return;
  }

  // Flip between sibling Z-layers with Left/Right arrows without touching X/Y slides
  if (
    (event.key === 'ArrowRight' || event.key === 'ArrowLeft') &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    activeLayerList.length > 1
  ) {
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target && target.closest('pre, table, .code-card, .slide-table-wrap, input, textarea')) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    stepSiblingLayer(event.key === 'ArrowRight' ? 1 : -1);
  }
}

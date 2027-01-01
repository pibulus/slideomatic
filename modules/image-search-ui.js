// ═══════════════════════════════════════════════════════════════════════════
// Image Search UI Module
// ═══════════════════════════════════════════════════════════════════════════

import { processImageFile } from './image-upload.js';
import { updateSlideImageByIndex } from './image-utils.js';
import { replaceSlideAt } from './slide-actions.js';
import { showHudStatus, hideHudStatus, hideToastById } from './hud.js';
import { escapeHtml, trapFocus } from './utils.js';
import { iconSvg } from './icons.js';

const SEARCH_ENDPOINT = '/.netlify/functions/image-search';

let modalEl = null;
let currentContext = null; // { slideIndex, imageIndex, frameIndex, onPick, onSuccess }
let isLoading = false;
let previousFocus = null;
let keydownHandler = null;

function buildModal() {
  const el = document.createElement('div');
  el.className = 'image-search modal-base';
  el.id = 'image-search-modal';
  el.setAttribute('aria-hidden', 'true');
  el.setAttribute('inert', '');
  el.innerHTML = `
    <div class="image-search__backdrop modal-backdrop" data-image-search-close></div>
    <div class="image-search__dialog modal-content" role="dialog" aria-modal="true" aria-labelledby="image-search-title">
      <div class="image-search__header">
        <h2 id="image-search-title">Search photos</h2>
        <button type="button" class="image-search__close chrome-close" aria-label="Close photo search" data-image-search-close>
          ${iconSvg('close', { size: 16, strokeWidth: 2.3 })}
        </button>
      </div>
      <form class="image-search__form" id="image-search-form">
        <input
          type="text"
          class="image-search__input"
          id="image-search-input"
          placeholder="Try &quot;volcano&quot;, &quot;retro terminal&quot;, &quot;pastel&quot;..."
          autocomplete="off"
          aria-label="Image search term"
        />
        <button type="submit" class="image-search__submit">Search</button>
      </form>
      <div class="image-search__results" id="image-search-results" aria-live="polite"></div>
      <p class="image-search__attribution">Photos from Pexels and Unsplash. Free to use, credit appreciated.</p>
    </div>
  `;
  document.body.appendChild(el);

  el.querySelectorAll('[data-image-search-close]').forEach((btn) => {
    btn.addEventListener('click', closeImageSearch);
  });

  const form = el.querySelector('#image-search-form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = el.querySelector('#image-search-input');
    runSearch(input.value.trim());
  });

  return el;
}

export function openImageSearch({ slideIndex, imageIndex, frameIndex = null, onPick, onSuccess, seedQuery = '' } = {}) {
  if (!modalEl) modalEl = buildModal();
  currentContext = { slideIndex, imageIndex, frameIndex, onPick, onSuccess };
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  modalEl.removeAttribute('inert');
  modalEl.setAttribute('aria-hidden', 'false');
  modalEl.classList.add('is-open');

  if (keydownHandler) document.removeEventListener('keydown', keydownHandler, true);
  keydownHandler = (e) => {
    if (!modalEl?.classList.contains('is-open')) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeImageSearch();
      return;
    }
    if (e.key === 'Tab') {
      trapFocus(e, modalEl);
    }
  };
  document.addEventListener('keydown', keydownHandler, true);

  const input = modalEl.querySelector('#image-search-input');
  const results = modalEl.querySelector('#image-search-results');
  results.innerHTML = '';
  input.value = seedQuery;
  requestAnimationFrame(() => input.focus({ preventScroll: true }));

  if (seedQuery) runSearch(seedQuery);
}

export function closeImageSearch() {
  if (!modalEl || !modalEl.classList.contains('is-open')) return;

  if (keydownHandler) {
    document.removeEventListener('keydown', keydownHandler, true);
    keydownHandler = null;
  }

  const target = previousFocus && typeof previousFocus.focus === 'function' ? previousFocus : null;
  previousFocus = null;
  target?.focus({ preventScroll: true });

  modalEl.setAttribute('aria-hidden', 'true');
  modalEl.setAttribute('inert', '');
  modalEl.classList.remove('is-open');
  currentContext = null;
}

async function runSearch(query) {
  if (!query || isLoading) return;
  const results = modalEl.querySelector('#image-search-results');
  results.innerHTML = '<p class="image-search__status">Searching…</p>';
  isLoading = true;

  try {
    let passportToken = '';
    try {
      passportToken = (localStorage.getItem('softstack_passport_token') || '').trim();
    } catch {
      passportToken = '';
    }
    const res = await fetch(SEARCH_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(passportToken ? { Authorization: `Bearer ${passportToken}` } : {}),
      },
      signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({ query, page: 1 }),
    });
    const data = await res.json().catch(() => null);

    if (!res.ok || !data) {
      const msg = data?.error?.message || data?.error || `Search failed (${res.status})`;
      results.innerHTML = `<p class="image-search__status image-search__status--error">${escapeHtml(String(msg))}</p>`;
      return;
    }

    if (!data.results.length) {
      results.innerHTML = `<p class="image-search__status">No photos found for "${escapeHtml(query)}".</p>`;
      return;
    }

    renderResults(data.results);
  } catch (err) {
    results.innerHTML = `<p class="image-search__status image-search__status--error">${escapeHtml(err.message || 'Search failed')}</p>`;
  } finally {
    isLoading = false;
  }
}

function renderResults(items) {
  const results = modalEl.querySelector('#image-search-results');
  const grid = document.createElement('div');
  grid.className = 'image-search__grid';

  items.forEach((item) => {
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = 'image-search__result';
    cell.title = `${item.alt}\n${item.credit} / ${item.source}`;
    cell.innerHTML = `
      <img src="${escapeHtml(item.thumb)}" alt="${escapeHtml(item.alt)}" loading="lazy" />
      <span class="image-search__credit">${escapeHtml(item.credit || item.source)}</span>
    `;
    cell.addEventListener('click', () => selectImage(item, cell));
    grid.appendChild(cell);
  });

  results.innerHTML = '';
  results.appendChild(grid);
}

async function selectImage(item, cell) {
  if (!currentContext) return;
  if (cell) cell.classList.add('is-loading');
  const toastId = showHudStatus('Adding photo…', 'processing');

  try {
    const resp = await fetch(item.full);
    if (!resp.ok) throw new Error(`Could not fetch photo (${resp.status})`);
    const blob = await resp.blob();
    const file = new File([blob], `${item.source.toLowerCase()}-${item.id}.jpg`, {
      type: blob.type || 'image/jpeg',
    });

    const { imageData: baseData, sizeLabel } = await processImageFile(file, {
      alt: item.alt,
    });

    const imageData = {
      ...baseData,
      credit: item.credit,
      creditUrl: item.creditUrl,
      source: item.source,
      addedAt: Date.now(),
    };

    const ctx = currentContext;
    if (typeof ctx.onPick === 'function') {
      await ctx.onPick(imageData);
    } else {
      const applied = updateSlideImageByIndex(
        ctx.slideIndex,
        ctx.imageIndex,
        imageData,
        ctx.frameIndex
      );
      if (!applied) throw new Error('Could not apply photo to slide');
      replaceSlideAt(ctx.slideIndex, { focus: false });
    }

    const onSuccess = ctx.onSuccess;
    closeImageSearch();
    onSuccess?.();

    hideToastById(toastId);
    showHudStatus(`Photo added (${sizeLabel})`, 'success');
    setTimeout(hideHudStatus, 2000);
  } catch (err) {
    if (cell) cell.classList.remove('is-loading');
    hideToastById(toastId);
    showHudStatus(err.message || 'That photo did not come through. Try another', 'error');
    setTimeout(hideHudStatus, 3600);
  }
}

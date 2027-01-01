import { slides, activeDeckId } from './state.js';
import { getCurrentTheme } from './theme-manager.js';
import { downloadDeck } from './slide-actions.js';
import {
  createPortableDeck,
  readStoredDeckPortableMeta,
} from './deck-portable.js';
import { deriveDeckName, trapFocus, focusFirstElement } from './utils.js';

let previousFocus = null;
let keydownHandler = null;
let statusHideTimer = null;
let activeShareController = null;
let openShareModalFn = () => {};
let flushPendingEditsHook = () => ({ ok: true, invalidDraft: null });
let downloadPdfHook = null;

export function openShareModal() {
  openShareModalFn();
}

export function initShareModal(options = {}) {
  if (typeof options.flushPendingEdits === 'function') {
    flushPendingEditsHook = options.flushPendingEdits;
  }
  if (typeof options.downloadPdf === 'function') {
    downloadPdfHook = options.downloadPdf;
  }
  const shareBtn = document.getElementById('share-deck-btn');
  const shareModal = document.getElementById('share-modal');
  const closeBtn = document.getElementById('share-modal-close');
  const backdrop = shareModal?.querySelector('.share-modal__backdrop');
  const copyBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('share-copy-btn'));
  const nativeBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('share-native-btn'));
  const urlInput = /** @type {HTMLInputElement|null} */ (document.getElementById('share-url-input'));
  const statusDiv = document.getElementById('share-status');
  const generateBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('share-generate-btn'));
  const exportJsonBtn = document.getElementById('share-export-json-btn');
  const exportPdfBtn = document.getElementById('share-export-pdf-btn');
  const details = document.getElementById('share-details');
  const preflightEl = document.getElementById('share-preflight');
  const resultEl = document.getElementById('share-result');
  const openViewLink = /** @type {HTMLAnchorElement|null} */ (document.getElementById('share-open-view'));
  const passwordField = document.getElementById('share-password-field');
  const audienceInputs = Array.from(document.querySelectorAll('input[name="share-audience"]'));
  const slugInput = /** @type {HTMLInputElement|null} */ (document.getElementById('share-slug-input'));
  const passwordInput = /** @type {HTMLInputElement|null} */ (document.getElementById('share-password-input'));

  if (!shareModal) return;

  if (nativeBtn) {
    nativeBtn.hidden = typeof navigator === 'undefined' || typeof navigator.share !== 'function';
  }

  const syncAudienceFields = () => {
    const audience = getSelectedAudience();
    if (passwordField) passwordField.hidden = audience !== 'locked';
  };
  syncAudienceFields();

  shareBtn?.addEventListener('click', () => openModal());
  closeBtn?.addEventListener('click', closeShareModal);
  backdrop?.addEventListener('click', closeShareModal);

  generateBtn?.addEventListener('click', async () => {
    await generateLink({ autoCopy: true });
  });

  audienceInputs.forEach((input) => input.addEventListener('change', syncAudienceFields));

  const handleOptionKeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      generateLink({ autoCopy: true });
    }
  };
  slugInput?.addEventListener('keydown', handleOptionKeydown);
  passwordInput?.addEventListener('keydown', handleOptionKeydown);

  const handleOptionInput = () => {
    if (urlInput && urlInput.value) {
      showShareStatus('Options edited — close and reopen Share to create a fresh link.', 'loading');
    }
  };
  slugInput?.addEventListener('input', handleOptionInput);
  passwordInput?.addEventListener('input', handleOptionInput);

  exportJsonBtn?.addEventListener('click', async () => {
    const exported = await downloadDeck();
    if (exported) showShareStatus('.sld deck downloaded.', 'success', 2000);
  });

  exportPdfBtn?.addEventListener('click', async () => {
    if (typeof downloadPdfHook !== 'function') return;
    showShareStatus('Rendering PDF of visible frames…', 'loading');
    await downloadPdfHook();
    showShareStatus('PDF export started — check your downloads.', 'success', 2400);
  });

  function getSelectedAudience() {
    const checked = audienceInputs.find((input) => input.checked);
    return checked?.value === 'locked' ? 'locked' : 'open';
  }

  copyBtn?.addEventListener('click', async () => {
    await copyShareUrl();
  });

  urlInput?.addEventListener('click', async () => {
    if (!urlInput.value) return;
    urlInput.select();
    urlInput.setSelectionRange(0, urlInput.value.length);
    await copyShareUrl();
  });

  nativeBtn?.addEventListener('click', async () => {
    if (!urlInput?.value || typeof navigator.share !== 'function') return;
    try {
      await navigator.share({
        title: deriveDeckName(slides),
        text: 'Slide-o-Matic deck',
        url: urlInput.value,
      });
    } catch (error) {
      if (error?.name !== 'AbortError') {
        await copyShareUrl();
      }
    }
  });

  function showShareStatus(message, type, autoHideMs = 0) {
    if (!statusDiv) return;
    if (statusHideTimer) {
      clearTimeout(statusHideTimer);
      statusHideTimer = null;
    }
    statusDiv.textContent = message;
    statusDiv.className = `share-modal__status is-visible is-${type}`;
    if (autoHideMs > 0) {
      statusHideTimer = window.setTimeout(() => hideShareStatus(), autoHideMs);
    }
  }

  function hideShareStatus() {
    if (statusHideTimer) {
      clearTimeout(statusHideTimer);
      statusHideTimer = null;
    }
    if (!statusDiv) return;
    statusDiv.className = 'share-modal__status';
    statusDiv.textContent = '';
  }

  function computeDeckSignature() {
    const slug = (slugInput?.value || '').trim();
    const pw = getSelectedAudience() === 'locked' ? (passwordInput?.value || '').trim() : '';
    const storedMeta = readStoredDeckPortableMeta(activeDeckId);
    return `${JSON.stringify(slides)}|${JSON.stringify(getCurrentTheme() || '')}|${slug}|${getSelectedAudience()}|${pw}|${storedMeta.name}|${storedMeta.customName}|${JSON.stringify(storedMeta.autolinks)}`;
  }

  function syncPassportSlugHint() {
    const slugField = document.getElementById('share-slug-field');
    if (!slugField) return;
    // A stored hint is not proof of a server-verified Passport capability.
    // Privileges are confirmed by the share service when a link is created.
    slugField.dataset.passport = 'false';
    const hint = document.getElementById('share-slug-hint');
    if (hint) {
      hint.textContent = '3–40 letters, numbers, hyphens (Passport eligibility is checked when creating the link)';
    }
  }

  function openModal() {
    previousFocus = document.activeElement;
    shareModal.removeAttribute('inert');
    shareModal.classList.add('is-open');
    shareModal.setAttribute('aria-hidden', 'false');

    if (keydownHandler) document.removeEventListener('keydown', keydownHandler);
    keydownHandler = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeShareModal();
      } else if (e.key === 'Tab') {
        trapFocus(e, shareModal);
      }
    };
    document.addEventListener('keydown', keydownHandler);

    syncPassportSlugHint();
    resetShareModalState();

    const flushResult = flushPendingEditsHook();
    if (flushResult && flushResult.ok === false) {
      showShareStatus('Fix the slide JSON draft before sharing.', 'error');
      focusFirstElement(shareModal);
      return;
    }

    // Share always opens on the preflight choices; creating a link is explicit.
    focusFirstElement(shareModal);
  }

  openShareModalFn = openModal;

  function closeShareModal() {
    if (activeShareController) {
      activeShareController.abort();
      activeShareController = null;
    }
    if (previousFocus && typeof previousFocus.focus === 'function') {
      previousFocus.focus({ preventScroll: true });
      previousFocus = null;
    }

    shareModal.classList.remove('is-open');
    shareModal.setAttribute('aria-hidden', 'true');
    shareModal.setAttribute('inert', '');
    hideShareStatus();

    if (keydownHandler) {
      document.removeEventListener('keydown', keydownHandler);
      keydownHandler = null;
    }
    generateBtn?.removeAttribute('data-loading');
  }

  function resetShareModalState() {
    if (urlInput) urlInput.value = '';
    if (slugInput) slugInput.value = '';
    if (passwordInput) passwordInput.value = '';
    if (preflightEl) preflightEl.hidden = false;
    if (resultEl) resultEl.hidden = true;
    if (openViewLink) {
      openViewLink.hidden = true;
      openViewLink.href = '#';
    }
    audienceInputs.forEach((input) => {
      input.checked = input.value === 'open';
    });
    if (passwordField) passwordField.hidden = true;
    const optionsDetails = /** @type {HTMLDetailsElement|null} */ (document.getElementById('share-options-details'));
    if (optionsDetails) optionsDetails.open = false;
    updateShareDetails(null);
    hideShareStatus();
    if (copyBtn) copyBtn.disabled = true;
    if (nativeBtn) nativeBtn.disabled = true;
    if (generateBtn) generateBtn.textContent = 'Create 90-day link';
  }

  async function generateLink({ autoCopy = false } = {}) {
    if (generateBtn?.getAttribute('data-loading') === 'true') return;
    const audience = getSelectedAudience();
    if (audience === 'locked' && !(passwordInput?.value || '').trim()) {
      showShareStatus('Add a passphrase, or choose Anyone with the link.', 'error');
      passwordInput?.focus();
      return;
    }
    generateBtn?.setAttribute('data-loading', 'true');
    showShareStatus('Creating link…', 'loading');
    try {
      const result = await buildShareUrl();
      if (!shareModal.classList.contains('is-open')) return;
      if (urlInput) urlInput.value = result.url;
      updateShareDetails(result);
      if (copyBtn) copyBtn.disabled = false;
      if (nativeBtn) nativeBtn.disabled = false;
      if (openViewLink) {
        openViewLink.href = result.url;
        openViewLink.hidden = false;
      }
      if (preflightEl) preflightEl.hidden = true;
      if (resultEl) resultEl.hidden = false;
      if (autoCopy) {
        const copied = await copyShareUrl({ silentFailure: true });
        if (!copied) {
          showShareStatus('Link ready — click Copy, or open the audience view.', 'success', 2600);
        }
      } else {
        showShareStatus('Link ready — open the audience view when you are.', 'success', 2600);
      }
    } catch (error) {
      if (!shareModal.classList.contains('is-open')) return;
      console.error('Share failed:', error);
      showShareStatus(error.message || 'Share link generation failed.', 'error');
    } finally {
      generateBtn?.removeAttribute('data-loading');
    }
  }

  async function copyShareUrl({ silentFailure = false } = {}) {
    if (!urlInput?.value) return false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(urlInput.value);
        showShareStatus('Copied to clipboard', 'success', 2200);
        if (copyBtn) {
          const prev = copyBtn.textContent;
          copyBtn.textContent = 'Copied!';
          window.setTimeout(() => {
            if (copyBtn.textContent === 'Copied!') copyBtn.textContent = prev || 'Copy';
          }, 1600);
        }
        return true;
      }
    } catch {
      // Fall through to legacy selection copy
    }
    if (silentFailure) return false;
    try {
      urlInput.focus();
      urlInput.select();
      urlInput.setSelectionRange(0, 99999);
      const ok = document.execCommand('copy');
      showShareStatus(
        ok ? 'Copied to clipboard' : 'Link selected — press Cmd/Ctrl+C to copy.',
        ok ? 'success' : 'error',
        ok ? 2000 : 0
      );
      return ok;
    } catch {
      showShareStatus('Select and copy the link above.', 'error');
      return false;
    }
  }

  function updateShareDetails(result) {
    if (!details) return;
    if (!result) {
      details.hidden = true;
      details.textContent = '';
      details.classList.remove('is-warning');
      return;
    }
    details.hidden = false;
    const failedImgs = result.optimization?.failedCount || 0;
    const hasWarn = failedImgs > 0 || (result.mode === 'client' && (result.strippedCount > 0 || result.fallbackReason));
    details.classList.toggle('is-warning', Boolean(hasWarn));

    if (result.mode === 'server') {
      const bytes = result.bytes ? ` · ${formatShareBytes(result.bytes)}` : '';
      const lockNote = result.passwordProtected
        ? ' · Passphrase locked'
        : ' · Open to anyone with the link';
      const permNote = result.permanent
        ? ' · Permanent Passport link'
        : result.expiresAt
          ? ` · Active until ${new Date(result.expiresAt).toLocaleDateString()}`
          : ' · Active 90 days';
      const imgWarn = failedImgs > 0
        ? ` · ${failedImgs} image${failedImgs === 1 ? '' : 's'} omitted (export .sld for full copy)`
        : '';
      details.textContent = `Viewers get their own copy${bytes}${lockNote}${permNote}${imgWarn}`;
      return;
    }
    if (result.strippedCount > 0) {
      const plural = result.strippedCount === 1 ? 'image was' : 'images were';
      details.textContent = `Deck-in-link fallback — ${result.strippedCount} inline ${plural} omitted. Anyone with this URL can read the deck; export a .sld file for a full copy with images.`;
      return;
    }
    details.textContent = 'Deck-in-link fallback ready. Anyone with this URL can read the deck; export a .sld file to keep a full archive.';
  }

  async function buildShareUrl() {
    const flushResult = flushPendingEditsHook();
    if (flushResult && flushResult.ok === false) {
      throw new Error('Fix the slide JSON draft before sharing.');
    }
    if (!Array.isArray(slides) || slides.length === 0) {
      throw new Error('No slides to share.');
    }

    const customSlug = (slugInput?.value || '').trim();
    const audience = getSelectedAudience();
    const password = audience === 'locked' ? (passwordInput?.value || '').trim() : '';
    if (audience === 'locked' && !password) {
      throw new Error('Add a passphrase, or choose Anyone with the link.');
    }
    let passportToken = '';
    try {
      passportToken = (localStorage.getItem('softstack_passport_token') || '').trim();
    } catch {
      passportToken = '';
    }

    const storedMeta = readStoredDeckPortableMeta(activeDeckId);
    const deckName = storedMeta.name || deriveDeckName(slides);
    const portable = createPortableDeck({
      slides: JSON.parse(JSON.stringify(slides)),
      theme: getCurrentTheme() || undefined,
      name: deckName,
      customName: storedMeta.customName,
      autolinks: storedMeta.autolinks,
    });
    const payload = {
      ...portable,
      ...(customSlug ? { customSlug } : {}),
      ...(passportToken ? { passportToken } : {}),
      meta: {
        ...portable.meta,
        title: deckName,
        audience,
        createdAt: Date.now(),
        ...(password ? { password } : {}),
      },
    };

    if (shouldAttemptHostedShare()) {
      try {
        return await buildServerShareUrl(payload, passportToken);
      } catch (error) {
        if (error?.slugTaken || error?.invalidSlug || password || customSlug) {
          throw error;
        }
        console.warn('Hosted share unavailable; falling back to URL share', error);
        return buildClientShareUrl(payload, error.message);
      }
    }

    if (password || customSlug) {
      throw new Error('Custom links and passphrase locks require hosted sharing.');
    }

    return buildClientShareUrl(payload, 'Hosted sharing unavailable on local static server');
  }

  function shouldAttemptHostedShare() {
    const host = window.location.hostname;
    const isLocalHost = host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0';
    if (!isLocalHost) return window.location.protocol === 'https:' || window.location.protocol === 'http:';

    const params = new URLSearchParams(window.location.search);
    return window.location.port === '8888' ||
      params.has('hostedShare') ||
      new URLSearchParams(window.location.hash.replace(/^#/, '')).has('hostedShare');
  }

  async function buildServerShareUrl(payload, passportToken = '') {
    if (activeShareController) activeShareController.abort();
    const controller = new AbortController();
    activeShareController = controller;
    const timeoutId = window.setTimeout(() => controller.abort(), 15000);
    let response;
    let body = null;

    const headers = {
      'Content-Type': 'application/json',
      ...(passportToken ? { Authorization: `Bearer ${passportToken}` } : {}),
    };

    try {
      response = await fetch('/.netlify/functions/share', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (error) {
      if (error?.name === 'AbortError') {
        throw new Error('Share request timed out');
      }
      throw new Error(error?.message || 'Share service unavailable');
    } finally {
      window.clearTimeout(timeoutId);
      if (activeShareController === controller) activeShareController = null;
    }

    try {
      body = await response.json();
    } catch {
      // Non-JSON body
    }

    if (!response.ok) {
      const err = new Error(body?.error || `Share service unavailable (${response.status})`);
      if (body?.slugTaken) err.slugTaken = true;
      if (body?.invalidSlug) err.invalidSlug = true;
      throw err;
    }

    if (!body?.shareUrl) {
      throw new Error('Share service returned no link');
    }

    return {
      url: new URL(body.shareUrl, window.location.origin).toString(),
      mode: 'server',
      strippedCount: 0,
      bytes: body.bytes || 0,
      permanent: Boolean(body.permanent),
      expiresAt: Number(body.expiresAt) || null,
      passwordProtected: Boolean(body.passwordProtected),
      optimization: body.optimization || null,
    };
  }

  async function buildClientShareUrl(payload, fallbackReason = '') {
    const { slides: cleanSlides, strippedCount } = stripDataUrls(payload.slides);
    const clientPayload = {
      format: payload.format || 'slideomatic/v1',
      version: payload.version || 1,
      slides: cleanSlides,
      ...(payload.theme ? { theme: payload.theme } : {}),
      ...(payload.autolinks !== undefined ? { autolinks: payload.autolinks } : {}),
      meta: {
        name: payload.meta?.name || payload.meta?.title || 'Untitled Deck',
        title: payload.meta?.title || payload.meta?.name || 'Untitled Deck',
        customName: Boolean(payload.meta?.customName),
        createdAt: payload.meta?.createdAt || Date.now(),
      },
    };

    const json = JSON.stringify(clientPayload);
    const encoded = await compressAndEncode(json);

    const url = new URL('/deck.html', window.location.origin);
    // Fragment transport keeps deck data out of HTTP request lines/logs;
    // legacy ?data= links still load through the same reader.
    url.hash = `data=${encoded}`;

    // Keep fallback URL links under 12KB so proxies, chat apps, and CDN edges never reject them
    if (url.toString().length > 12_000) {
      throw new Error('Deck is too large for a deck-in-link share — export a .sld file instead.');
    }

    return {
      url: url.toString(),
      mode: 'client',
      strippedCount,
      fallbackReason,
    };
  }

  function formatShareBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '';
    if (bytes < 1024) return `${bytes}B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)}KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
  }

  /**
   * Clear inline data: URLs to empty strings so recipient placeholders work cleanly
   * and re-sharing never trips server decodeDataUrl on svg+xml placeholders.
   */
  function stripDataUrls(slideArray) {
    let strippedCount = 0;
    const cleanSlides = JSON.parse(JSON.stringify(slideArray, (key, value) => {
      if ((key === 'src' || key === 'imageData') && typeof value === 'string' && value.startsWith('data:')) {
        strippedCount += 1;
        return '';
      }
      return value;
    }));
    return { slides: cleanSlides, strippedCount };
  }

  async function compressAndEncode(jsonString) {
    if (typeof CompressionStream !== 'undefined') {
      try {
        const stream = new Blob([jsonString])
          .stream()
          .pipeThrough(new CompressionStream('gzip'));
        const compressed = await new Response(stream).arrayBuffer();
        return 'gz.' + arrayBufferToBase64Url(compressed);
      } catch (err) {
        console.warn('CompressionStream failed, falling back to plain base64', err);
      }
    }

    return btoa(unescape(encodeURIComponent(jsonString)));
  }

  function arrayBufferToBase64Url(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
}

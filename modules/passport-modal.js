// ═══════════════════════════════════════════════════════════════════════════
// Slide-o-matic Passport Modal & Background Sync Controller
// ═══════════════════════════════════════════════════════════════════════════
// Canonical SoftStack Passport v2 modal:
// - Zero-QR holo preview specimen when unlinked
// - Mint free 4-word Passport or link existing 4-word SoftStack passkey
// - 3D-flippable card with live Cross-App Visa Stamp Book + encrypted Deck Vault sync

import {
  mountPassportCard,
  generatePassphrase,
  parseFourWordPasskey,
  cardSeedFor,
  generateMemberIdentity,
  buildPassportAvatar,
  readCustomPassportAvatar,
  saveCustomPassportAvatar,
  clearCustomPassportAvatar,
  compressAvatarImageFile,
  qrToDataUrl,
} from './vendor/passport-runtime.js';
import {
  PASSPORT_STORAGE_KEY,
  PASSPORT_LAST_SYNC_KEY,
  PASSPORT_AVATAR_KEY,
  readLocalDecksSnapshot,
  syncDeckVault,
} from './passport-vault.js';

let modalEl = null;
let cardStageEl = null;
let cardController = null;
let previousFocus = null;
let isSyncing = false;
let lastSyncError = '';
let lastSyncedAt = readLastSyncedAt();
let customAvatarUri = readCustomPassportAvatar(undefined, PASSPORT_AVATAR_KEY);
let qrSeq = 0;
let cachedQrPhrase = '';
let cachedQrUrl = '';
let confirmUnlink = false;
let syncDebounceTimer = null;
let onDecksChangedCallback = null;

function readStoredPhrase() {
  try {
    const raw = localStorage.getItem(PASSPORT_STORAGE_KEY);
    if (!raw) return '';
    const parsed = JSON.parse(raw);
    const valid = parseFourWordPasskey(parsed?.phrase || '');
    return valid ? valid.phrase : '';
  } catch {
    return '';
  }
}

function saveStoredPhrase(phrase) {
  try {
    if (phrase) {
      localStorage.setItem(
        PASSPORT_STORAGE_KEY,
        JSON.stringify({ phrase, linkedAt: new Date().toISOString() }),
      );
    } else {
      localStorage.removeItem(PASSPORT_STORAGE_KEY);
      localStorage.removeItem(PASSPORT_LAST_SYNC_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

function readLastSyncedAt() {
  try {
    return localStorage.getItem(PASSPORT_LAST_SYNC_KEY) || '';
  } catch {
    return '';
  }
}

function saveLastSyncedAt(iso) {
  lastSyncedAt = iso || '';
  try {
    if (iso) localStorage.setItem(PASSPORT_LAST_SYNC_KEY, iso);
    else localStorage.removeItem(PASSPORT_LAST_SYNC_KEY);
  } catch {
    // ignore
  }
}

function readFragmentPhrase() {
  try {
    const hashRaw = (window.location.hash || '').replace(/^#/, '');
    if (!hashRaw) return '';
    const params = new URLSearchParams(hashRaw);
    const raw = params.get('phrase') || params.get('unlock') || '';
    const parsed = raw ? parseFourWordPasskey(raw) : null;
    if (parsed) {
      if (window.history && window.history.replaceState) {
        window.history.replaceState({}, '', window.location.pathname + window.location.search);
      }
      return parsed.phrase;
    }
  } catch {
    // ignore
  }
  return '';
}

function formatMintedSyncLabel() {
  if (lastSyncError) return 'SYNC RETRY';
  if (isSyncing) return 'SYNCING…';
  if (lastSyncedAt) {
    const diffSec = Math.max(0, Math.round((Date.now() - new Date(lastSyncedAt).getTime()) / 1000));
    if (diffSec < 15) return 'SYNCED NOW';
    if (diffSec < 60) return `SYNCED ${diffSec}S AGO`;
    const mins = Math.round(diffSec / 60);
    if (mins < 60) return `SYNCED ${mins}M AGO`;
    const hrs = Math.round(mins / 60);
    if (hrs < 24) return `SYNCED ${hrs}H AGO`;
    return 'VAULT SYNCED';
  }
  const count = Object.keys(readLocalDecksSnapshot().decks).length;
  return `${count} ${count === 1 ? 'DECK' : 'DECKS'}`;
}

function updateTriggerButtons() {
  const phrase = readStoredPhrase();
  document.querySelectorAll('[data-passport-open]').forEach((btn) => {
    btn.classList.toggle('is-passport-linked', Boolean(phrase));
    if (btn.hasAttribute('data-passport-badge')) {
      btn.textContent = phrase ? 'Passport · synced' : 'Passport sync';
    }
  });
}

function buildCardProps(phrase, qrImageUrl) {
  if (!phrase) {
    return {
      isPreview: true,
      appName: 'Slide-o-matic',
      appSlug: 'slideomatic',
    };
  }
  const seed = cardSeedFor(phrase);
  const identity = generateMemberIdentity(seed, '', { phrase });
  const pairUrl = `${window.location.origin}/#phrase=${encodeURIComponent(phrase)}`;
  return {
    identity,
    cardSeed: seed,
    appName: 'Slide-o-matic',
    appSlug: 'slideomatic',
    isPreview: false,
    termLabel: 'FREE VAULT',
    statusLabel: formatMintedSyncLabel(),
    stamps: ['slideomatic'],
    avatarUri: customAvatarUri || '',
    customAvatar: Boolean(customAvatarUri),
    qrUrl: pairUrl,
    qrImageUrl: qrImageUrl || '',
  };
}

async function ensureQrForPhrase(phrase) {
  if (!phrase) return;
  if (cachedQrPhrase === phrase && cachedQrUrl) return;
  const seq = ++qrSeq;
  const pairUrl = `${window.location.origin}/#phrase=${encodeURIComponent(phrase)}`;
  const dataUrl = await qrToDataUrl(pairUrl);
  if (seq !== qrSeq || readStoredPhrase() !== phrase) return;
  cachedQrPhrase = phrase;
  cachedQrUrl = dataUrl;
  renderPassportCard();
}

function renderPassportCard() {
  if (!cardStageEl) return;
  const phrase = readStoredPhrase();
  const qr = phrase && cachedQrPhrase === phrase ? cachedQrUrl : '';
  const props = buildCardProps(phrase, qr);

  if (!cardController) {
    cardController = mountPassportCard(cardStageEl, props, {
      resolveAvatar(seed, avatarStyle) {
        if (customAvatarUri) return customAvatarUri;
        return buildPassportAvatar(seed, avatarStyle);
      },
      onAvatarFile(file) {
        return compressAvatarImageFile(file, 128)
          .then((dataUri) => {
            customAvatarUri = saveCustomPassportAvatar(dataUri, undefined, PASSPORT_AVATAR_KEY);
            renderPassportCard();
          })
          .catch(() => {});
      },
      onAvatarReset() {
        clearCustomPassportAvatar(undefined, PASSPORT_AVATAR_KEY);
        customAvatarUri = '';
        renderPassportCard();
      },
    });
  } else {
    cardController.update(props);
  }

  if (phrase && !qr) {
    void ensureQrForPhrase(phrase);
  }
}

function renderModalBody() {
  if (!modalEl) return;
  const phrase = readStoredPhrase();
  const unlinkedEl = modalEl.querySelector('#som-passport-unlinked');
  const linkedEl = modalEl.querySelector('#som-passport-linked');
  const errorEl = modalEl.querySelector('#som-passport-error');
  const syncBtn = modalEl.querySelector('#som-passport-sync-btn');
  const unlinkTrigger = modalEl.querySelector('#som-passport-unlink-btn');
  const unlinkConfirmRow = modalEl.querySelector('#som-passport-unlink-confirm');

  if (unlinkedEl) unlinkedEl.hidden = Boolean(phrase);
  if (linkedEl) linkedEl.hidden = !phrase;
  if (errorEl) {
    errorEl.textContent = lastSyncError || '';
    errorEl.hidden = !lastSyncError;
  }
  if (syncBtn) {
    syncBtn.disabled = isSyncing;
    syncBtn.textContent = isSyncing ? 'Syncing…' : 'Sync now';
  }
  if (unlinkTrigger && unlinkConfirmRow) {
    unlinkTrigger.hidden = confirmUnlink;
    unlinkConfirmRow.hidden = !confirmUnlink;
  }

  renderPassportCard();
  updateTriggerButtons();
}

export async function runPassportSync({ quiet = false } = {}) {
  const phrase = readStoredPhrase();
  if (!phrase || isSyncing) return null;
  isSyncing = true;
  lastSyncError = '';
  renderModalBody();
  try {
    const result = await syncDeckVault(phrase);
    saveLastSyncedAt(new Date().toISOString());
    if (result.receivedRemoteUpdates) {
      window.dispatchEvent(new CustomEvent('slideomatic:decks-synced'));
      if (typeof onDecksChangedCallback === 'function') onDecksChangedCallback();
    }
    return result;
  } catch (err) {
    if (!quiet) {
      lastSyncError = err instanceof Error ? err.message : 'Vault unreachable right now.';
    }
    return null;
  } finally {
    isSyncing = false;
    renderModalBody();
  }
}

export function schedulePassportDeckSync() {
  if (!readStoredPhrase()) return;
  clearTimeout(syncDebounceTimer);
  syncDebounceTimer = setTimeout(() => {
    void runPassportSync({ quiet: true });
  }, 2400);
}

function ensureModalDom() {
  if (modalEl) return modalEl;
  modalEl = document.createElement('div');
  modalEl.className = 'som-passport-modal';
  modalEl.id = 'passport-modal';
  modalEl.setAttribute('aria-hidden', 'true');
  modalEl.setAttribute('inert', '');

  modalEl.innerHTML = `
    <div class="som-passport-modal__backdrop" data-passport-close></div>
    <div class="som-passport-modal__dialog" role="dialog" aria-modal="true" aria-labelledby="som-passport-title" tabindex="-1">
      <button class="som-passport-modal__close" type="button" aria-label="Close Passport" data-passport-close>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>
      </button>
      <div class="som-passport-modal__head">
        <h2 class="som-passport-modal__title" id="som-passport-title">SoftStack Passport</h2>
        <p class="som-passport-modal__lede">
          Zero logins, zero snooping. Four words encrypt your Saved Decks across browsers and collect your Slide-o-matic Visa Stamp.
        </p>
      </div>
      <div class="som-passport-modal__stage" id="som-passport-stage"></div>

      <div class="som-passport-modal__panel" id="som-passport-unlinked">
        <button type="button" class="som-pass-btn som-pass-btn--primary" id="som-passport-mint-btn">
          Mint free 4-word Passport
        </button>
        <button type="button" class="som-pass-btn som-pass-btn--secondary" id="som-passport-link-toggle">
          Have a 4-word Passport?
        </button>
        <form class="som-passport-modal__drawer" id="som-passport-link-form" hidden>
          <input
            type="text"
            id="som-passport-phrase-input"
            class="som-pass-input"
            placeholder="word-word-word-word"
            autocomplete="off"
            autocapitalize="none"
            spellcheck="false"
            aria-label="4-word SoftStack Passport"
          />
          <button type="submit" class="som-pass-btn som-pass-btn--primary">Link Passport</button>
          <p class="som-pass-feedback" id="som-passport-link-feedback" role="status" aria-live="polite"></p>
        </form>
      </div>

      <div class="som-passport-modal__panel" id="som-passport-linked" hidden>
        <p class="som-pass-error" id="som-passport-error" role="alert" hidden></p>
        <div class="som-pass-actions">
          <button type="button" class="som-pass-btn som-pass-btn--primary" id="som-passport-sync-btn">Sync now</button>
        </div>
        <p class="som-pass-tip">Flip the card (QR ↻) to scan on another device, or tap the face to shuffle finishes.</p>
        <div class="som-pass-unlink">
          <button type="button" class="som-pass-link-btn" id="som-passport-unlink-btn">Unlink this device</button>
          <div class="som-pass-confirm" id="som-passport-unlink-confirm" hidden>
            <span>Forgets this browser only. Decks stay safe locally &amp; in the vault.</span>
            <div class="som-pass-confirm__btns">
              <button type="button" class="som-pass-btn som-pass-btn--danger" id="som-passport-unlink-yes">Unlink</button>
              <button type="button" class="som-pass-btn som-pass-btn--secondary" id="som-passport-unlink-no">Cancel</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(modalEl);
  cardStageEl = modalEl.querySelector('#som-passport-stage');

  modalEl.querySelectorAll('[data-passport-close]').forEach((el) => {
    el.addEventListener('click', closePassportModal);
  });

  modalEl.querySelector('#som-passport-mint-btn')?.addEventListener('click', async () => {
    const phrase = generatePassphrase();
    saveStoredPhrase(phrase);
    cachedQrPhrase = '';
    cachedQrUrl = '';
    lastSyncError = '';
    confirmUnlink = false;
    renderModalBody();
    await runPassportSync();
  });

  const linkToggle = modalEl.querySelector('#som-passport-link-toggle');
  const linkForm = modalEl.querySelector('#som-passport-link-form');
  const phraseInput = modalEl.querySelector('#som-passport-phrase-input');
  const linkFeedback = modalEl.querySelector('#som-passport-link-feedback');

  linkToggle?.addEventListener('click', () => {
    if (!linkForm) return;
    linkForm.hidden = !linkForm.hidden;
    if (!linkForm.hidden && phraseInput) {
      if (linkFeedback) linkFeedback.textContent = '';
      setTimeout(() => phraseInput.focus(), 20);
    }
  });

  phraseInput?.addEventListener('input', () => {
    if (linkFeedback && linkFeedback.textContent) linkFeedback.textContent = '';
  });

  linkForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const parsed = parseFourWordPasskey(phraseInput?.value || '');
    if (!parsed) {
      if (linkFeedback) {
        linkFeedback.textContent = 'Enter 4 valid SoftStack Passport words.';
      }
      phraseInput?.focus();
      return;
    }
    saveStoredPhrase(parsed.phrase);
    cachedQrPhrase = '';
    cachedQrUrl = '';
    lastSyncError = '';
    confirmUnlink = false;
    if (phraseInput) phraseInput.value = '';
    if (linkForm) linkForm.hidden = true;
    renderModalBody();
    await runPassportSync();
  });

  modalEl.querySelector('#som-passport-sync-btn')?.addEventListener('click', () => {
    void runPassportSync();
  });

  modalEl.querySelector('#som-passport-unlink-btn')?.addEventListener('click', () => {
    confirmUnlink = true;
    renderModalBody();
  });

  modalEl.querySelector('#som-passport-unlink-no')?.addEventListener('click', () => {
    confirmUnlink = false;
    renderModalBody();
  });

  modalEl.querySelector('#som-passport-unlink-yes')?.addEventListener('click', () => {
    saveStoredPhrase('');
    cachedQrPhrase = '';
    cachedQrUrl = '';
    lastSyncError = '';
    confirmUnlink = false;
    if (cardController) cardController.flip('front');
    renderModalBody();
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modalEl && modalEl.classList.contains('is-open')) {
      closePassportModal();
    }
  });

  return modalEl;
}

export function openPassportModal() {
  ensureModalDom();
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  confirmUnlink = false;
  modalEl.removeAttribute('inert');
  modalEl.setAttribute('aria-hidden', 'false');
  modalEl.classList.add('is-open');
  renderModalBody();
  if (cardController) cardController.flip('front');
  const dialog = modalEl.querySelector('.som-passport-modal__dialog');
  dialog?.focus?.();
}

export function closePassportModal() {
  if (!modalEl) return;
  modalEl.classList.remove('is-open');
  modalEl.setAttribute('aria-hidden', 'true');
  modalEl.setAttribute('inert', '');
  if (previousFocus) {
    previousFocus.focus();
    previousFocus = null;
  }
}

export function initSlideomaticPassport({ onDecksChanged } = {}) {
  if (typeof onDecksChanged === 'function') {
    onDecksChangedCallback = onDecksChanged;
  }

  document.querySelectorAll('[data-passport-open]').forEach((btn) => {
    btn.addEventListener('click', openPassportModal);
  });

  const fromHash = readFragmentPhrase();
  if (fromHash) {
    saveStoredPhrase(fromHash);
    openPassportModal();
    void runPassportSync();
  } else if (readStoredPhrase()) {
    void runPassportSync({ quiet: true });
  }

  updateTriggerButtons();
}

// ═══════════════════════════════════════════════════════════════════════════
// Slide-o-matic Passport Modal & Background Sync Controller
// ═══════════════════════════════════════════════════════════════════════════
// Canonical SoftStack Passport v2 modal:
// - Zero-QR holo preview specimen when unlinked (paid-gate pattern + "I have a passkey")
// - 3D-flippable card with live Cross-App Visa Stamp Book + encrypted Deck Vault sync

import {
  mountPassportCard,
  renderPassportChip,
  selectSkin,
  applyPasskeyInputEvent,
  normalizePasskeySubmit,
  parseFourWordPasskey,
  cardSeedFor,
  generateMemberIdentity,
  buildPassportAvatar,
  readCustomPassportAvatar,
  saveCustomPassportAvatar,
  clearCustomPassportAvatar,
  compressAvatarImageFile,
  qrToDataUrl,
} from './vendor/passport-runtime.js?v=20261230';
import {
  PASSPORT_STORAGE_KEY,
  PASSPORT_LAST_SYNC_KEY,
  PASSPORT_AVATAR_KEY,
  clearLegacyTombstones,
  readLocalDecksSnapshot,
  syncDeckVault,
} from './passport-vault.js';

const PUBLIC_STAMP_LEDGER_URL = 'https://passport-stamps.pibulus.workers.dev/v1/public/stamps';

function extractPasskeyCandidate(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (trimmed.includes('#')) {
    try {
      const params = new URLSearchParams(trimmed.slice(trimmed.indexOf('#') + 1));
      const candidate = params.get('phrase') || params.get('unlock') || '';
      if (candidate) return candidate.trim();
    } catch {
      // fall through
    }
  }
  if (/^https?:\/\//i.test(trimmed) || trimmed.includes('?')) {
    try {
      const url = new URL(trimmed.startsWith('http') ? trimmed : `https://slideomatic.app/${trimmed.replace(/^\/+/, '')}`);
      const candidate = url.searchParams.get('phrase') || url.searchParams.get('unlock') || '';
      if (candidate) return candidate.trim();
    } catch {
      // fall through
    }
  }
  return trimmed;
}

function notifyPublicStampMove(fromPhrase, toPhrase) {
  if (typeof fetch !== 'function' || !toPhrase) return;
  void fetch(PUBLIC_STAMP_LEDGER_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      phrase: toPhrase,
      app: 'slideomatic',
      ...(fromPhrase && fromPhrase !== toPhrase ? { fromPhrase } : {}),
    }),
  }).catch(() => {});
}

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
let showUnifyDrawer = false;
let lastSyncNotice = '';
let syncDebounceTimer = null;
let syncGen = 0;
let onDecksChangedCallback = null;

function renderChipPreview(containerEl, rawValue, { currentPhrase = '', caption = 'Matching Passport' } = {}) {
  if (!containerEl) return { valid: false, sameAsCurrent: false };
  const parsed = parseFourWordPasskey(rawValue);
  if (!parsed) {
    containerEl.innerHTML = '';
    containerEl.hidden = true;
    return { valid: false, sameAsCurrent: false };
  }
  if (currentPhrase && parsed.phrase === currentPhrase) {
    containerEl.innerHTML = '<p class="som-pass-hint">Already linked to this Passport.</p>';
    containerEl.hidden = false;
    return { valid: true, sameAsCurrent: true };
  }
  const seed = cardSeedFor(parsed.phrase);
  const identity = generateMemberIdentity(seed, '', { phrase: parsed.phrase });
  const skin = selectSkin(seed);
  const avatarUri = buildPassportAvatar(seed, skin.avatarStyle);
  containerEl.innerHTML = renderPassportChip({ identity, skin, avatarUri, caption });
  containerEl.hidden = false;
  return { valid: true, sameAsCurrent: false };
}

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
    termLabel: 'PASSPORT',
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
  const perksEl = modalEl.querySelector('#som-passport-perks');
  const unlinkedEl = modalEl.querySelector('#som-passport-unlinked');
  const linkedEl = modalEl.querySelector('#som-passport-linked');
  const errorEl = modalEl.querySelector('#som-passport-error');
  const noticeEl = modalEl.querySelector('#som-passport-notice');
  const syncBtn = modalEl.querySelector('#som-passport-sync-btn');
  const unifyToggle = modalEl.querySelector('#som-passport-unify-toggle');
  const unifyForm = modalEl.querySelector('#som-passport-unify-form');
  const unlinkTrigger = modalEl.querySelector('#som-passport-unlink-btn');
  const unlinkConfirmRow = modalEl.querySelector('#som-passport-unlink-confirm');

  if (perksEl) perksEl.hidden = Boolean(phrase);
  if (unlinkedEl) unlinkedEl.hidden = Boolean(phrase);
  if (linkedEl) linkedEl.hidden = !phrase;
  if (errorEl) {
    errorEl.textContent = lastSyncError || '';
    errorEl.hidden = !lastSyncError;
  }
  if (noticeEl) {
    noticeEl.textContent = lastSyncNotice || '';
    noticeEl.hidden = !lastSyncNotice;
  }
  if (syncBtn) {
    syncBtn.disabled = isSyncing;
    syncBtn.textContent = isSyncing ? 'Syncing…' : 'Sync now';
  }
  if (unifyToggle) {
    unifyToggle.disabled = isSyncing;
    unifyToggle.textContent = showUnifyDrawer ? 'Cancel unify' : 'Unify apps';
  }
  if (unifyForm) {
    unifyForm.hidden = !showUnifyDrawer;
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
  const gen = syncGen;
  isSyncing = true;
  lastSyncError = '';
  renderModalBody();
  try {
    const result = await syncDeckVault(phrase, {
      isStale: () => syncGen !== gen || readStoredPhrase() !== phrase,
    });
    if (result?.skipped || syncGen !== gen || readStoredPhrase() !== phrase) {
      return null;
    }
    if (result?.synced === false) {
      // Partial or failed local restore: never stamp a success time or pretend
      // every deck arrived. Surface what is incomplete and keep the error visible.
      if (!quiet) {
        const missing = Array.isArray(result.failed) ? result.failed.length : 0;
        lastSyncError = missing
          ? `Vault sync incomplete — ${missing} deck${missing === 1 ? '' : 's'} could not be saved locally.`
          : 'Vault sync incomplete — some decks could not be saved locally.';
      }
      if (result.receivedRemoteUpdates) {
        window.dispatchEvent(new CustomEvent('slideomatic:decks-synced'));
        if (typeof onDecksChangedCallback === 'function') onDecksChangedCallback();
      }
      return result;
    }
    saveLastSyncedAt(new Date().toISOString());
    if (result.receivedRemoteUpdates) {
      window.dispatchEvent(new CustomEvent('slideomatic:decks-synced'));
      if (typeof onDecksChangedCallback === 'function') onDecksChangedCallback();
    }
    return result;
  } catch (err) {
    if (syncGen === gen && !quiet) {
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
        <h2 class="som-passport-modal__title" id="som-passport-title">Slide-o-matic Passport</h2>
        <ul class="som-passport-modal__perks" id="som-passport-perks">
          <li>Sync Saved Decks across devices</li>
          <li>Permanent share links &amp; custom slugs</li>
          <li>Voice-to-slide &amp; custom theme tools</li>
        </ul>
      </div>
      <div class="som-passport-modal__stage" id="som-passport-stage"></div>

      <div class="som-passport-modal__panel" id="som-passport-unlinked">
        <p class="som-pass-soon">Checkout opens soon</p>
        <p class="som-pass-price">A$29 one-year pass &middot; never auto-renews</p>
        <button type="button" class="som-pass-link-btn som-pass-redeem-btn" id="som-passport-link-toggle">
          I have a passkey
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
            aria-label="4-word Passport passkey"
          />
          <div class="som-pass-preview" id="som-passport-link-preview" hidden></div>
          <button type="submit" class="som-pass-btn som-pass-btn--primary">Link Passport</button>
          <p class="som-pass-feedback" id="som-passport-link-feedback" role="status" aria-live="polite"></p>
        </form>
      </div>

      <div class="som-passport-modal__panel" id="som-passport-linked" hidden>
        <p class="som-pass-error" id="som-passport-error" role="alert" hidden></p>
        <p class="som-pass-notice" id="som-passport-notice" role="status" aria-live="polite" hidden></p>
        <div class="som-pass-actions">
          <button type="button" class="som-pass-btn som-pass-btn--primary" id="som-passport-sync-btn">Sync now</button>
          <button type="button" class="som-pass-btn som-pass-btn--secondary" id="som-passport-unify-toggle">Unify apps</button>
        </div>
        <form class="som-passport-modal__drawer" id="som-passport-unify-form" hidden>
          <p class="som-pass-unify-copy">
            Move saved decks onto a 4-word Passport from another SoftStack app. Local and vault decks merge safely.
          </p>
          <input
            type="text"
            id="som-passport-unify-input"
            class="som-pass-input"
            placeholder="word-word-word-word"
            autocomplete="off"
            autocapitalize="none"
            spellcheck="false"
            aria-label="Target 4-word Passport passkey"
          />
          <div class="som-pass-preview" id="som-passport-unify-preview" hidden></div>
          <button type="submit" class="som-pass-btn som-pass-btn--primary" id="som-passport-unify-submit">Unify onto this key</button>
          <p class="som-pass-feedback" id="som-passport-unify-feedback" role="status" aria-live="polite"></p>
        </form>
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

  const linkToggle = modalEl.querySelector('#som-passport-link-toggle');
  const linkForm = modalEl.querySelector('#som-passport-link-form');
  const phraseInput = modalEl.querySelector('#som-passport-phrase-input');
  const linkPreview = modalEl.querySelector('#som-passport-link-preview');
  const linkFeedback = modalEl.querySelector('#som-passport-link-feedback');

  const unifyToggle = modalEl.querySelector('#som-passport-unify-toggle');
  const unifyForm = modalEl.querySelector('#som-passport-unify-form');
  const unifyInput = modalEl.querySelector('#som-passport-unify-input');
  const unifyPreview = modalEl.querySelector('#som-passport-unify-preview');
  const unifySubmit = modalEl.querySelector('#som-passport-unify-submit');
  const unifyFeedback = modalEl.querySelector('#som-passport-unify-feedback');

  linkToggle?.addEventListener('click', () => {
    if (!linkForm) return;
    linkForm.hidden = !linkForm.hidden;
    if (!linkForm.hidden && phraseInput) {
      if (linkFeedback) linkFeedback.textContent = '';
      setTimeout(() => phraseInput.focus(), 20);
    }
  });

  phraseInput?.addEventListener('input', (e) => {
    const formatted = applyPasskeyInputEvent(e);
    renderChipPreview(linkPreview, formatted, { caption: 'Matching Passport' });
    if (linkFeedback && linkFeedback.textContent) linkFeedback.textContent = '';
  });

  linkForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isSyncing) return;
    const raw = extractPasskeyCandidate(normalizePasskeySubmit(phraseInput?.value || ''));
    if (/^SS[- ]/i.test(raw)) {
      if (linkFeedback) {
        linkFeedback.textContent = 'Enter the 4-word passkey (tap Reveal on the other card), not the SS- number.';
      }
      phraseInput?.focus();
      return;
    }
    const parsed = parseFourWordPasskey(raw);
    if (!parsed) {
      if (linkFeedback) {
        linkFeedback.textContent = 'Enter 4 valid SoftStack Passport words.';
      }
      phraseInput?.focus();
      return;
    }
    clearTimeout(syncDebounceTimer);
    syncGen += 1;
    clearLegacyTombstones();
    saveStoredPhrase(parsed.phrase);
    cachedQrPhrase = '';
    cachedQrUrl = '';
    lastSyncError = '';
    lastSyncNotice = '';
    confirmUnlink = false;
    if (phraseInput) phraseInput.value = '';
    if (linkPreview) {
      linkPreview.innerHTML = '';
      linkPreview.hidden = true;
    }
    if (linkForm) linkForm.hidden = true;
    renderModalBody();
    await runPassportSync();
  });

  unifyToggle?.addEventListener('click', () => {
    showUnifyDrawer = !showUnifyDrawer;
    confirmUnlink = false;
    lastSyncError = '';
    if (unifyFeedback) unifyFeedback.textContent = '';
    renderModalBody();
    if (showUnifyDrawer && unifyInput) {
      setTimeout(() => unifyInput.focus(), 20);
    }
  });

  unifyInput?.addEventListener('input', (e) => {
    const formatted = applyPasskeyInputEvent(e);
    const state = renderChipPreview(unifyPreview, formatted, {
      currentPhrase: readStoredPhrase(),
      caption: 'Unifies onto this Passport',
    });
    if (unifySubmit) unifySubmit.disabled = isSyncing || state.sameAsCurrent;
    if (unifyFeedback && unifyFeedback.textContent) unifyFeedback.textContent = '';
  });

  unifyForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isSyncing) return;
    const oldPhrase = readStoredPhrase();
    let oldStoredRaw = null;
    try {
      oldStoredRaw = localStorage.getItem(PASSPORT_STORAGE_KEY);
    } catch {
      // ignore
    }
    const prevNotice = lastSyncNotice;
    const raw = extractPasskeyCandidate(normalizePasskeySubmit(unifyInput?.value || ''));
    if (/^SS[- ]/i.test(raw)) {
      if (unifyFeedback) {
        unifyFeedback.textContent = 'Enter the 4-word passkey (tap Reveal on the other card), not the SS- number.';
      }
      unifyInput?.focus();
      return;
    }
    const parsed = parseFourWordPasskey(raw);
    if (!parsed) {
      if (unifyFeedback) unifyFeedback.textContent = 'Enter 4 valid SoftStack Passport words.';
      unifyInput?.focus();
      return;
    }
    if (oldPhrase && parsed.phrase === oldPhrase) {
      if (unifyFeedback) unifyFeedback.textContent = 'Already linked to this Passport.';
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      if (unifyFeedback) unifyFeedback.textContent = 'Go online to unify decks onto another Passport.';
      return;
    }

    clearTimeout(syncDebounceTimer);
    const gen = ++syncGen;
    isSyncing = true;
    lastSyncError = '';
    lastSyncNotice = '';
    if (unifyFeedback) unifyFeedback.textContent = '';
    if (unifySubmit) {
      unifySubmit.disabled = true;
      unifySubmit.textContent = 'Unifying & syncing…';
    }
    renderModalBody();

    try {
      // 1. Pull any remote decks from the current vault first so nothing gets stranded.
      if (oldPhrase) {
        const pull = await syncDeckVault(oldPhrase, { isStale: () => syncGen !== gen });
        if (pull?.skipped) return;
        if (pull && pull.synced === false) {
          throw new Error('Could not restore every deck from the current Vault.');
        }
      }
      if (syncGen !== gen) return;
      // 2. Switch to target passkey and push union-merged decks to the target vault.
      clearLegacyTombstones();
      saveStoredPhrase(parsed.phrase);
      cachedQrPhrase = '';
      cachedQrUrl = '';
      const result = await syncDeckVault(parsed.phrase, { isStale: () => syncGen !== gen });
      if (result?.skipped || syncGen !== gen) return;
      if (!result || result.synced === false) {
        throw new Error('Could not finish syncing decks under the new Passport.');
      }
      saveLastSyncedAt(new Date().toISOString());
      if (result.receivedRemoteUpdates) {
        window.dispatchEvent(new CustomEvent('slideomatic:decks-synced'));
        if (typeof onDecksChangedCallback === 'function') onDecksChangedCallback();
      }
      notifyPublicStampMove(oldPhrase, parsed.phrase);
      showUnifyDrawer = false;
      if (unifyInput) unifyInput.value = '';
      if (unifyPreview) {
        unifyPreview.innerHTML = '';
        unifyPreview.hidden = true;
      }
      lastSyncNotice = 'Unified — decks now sync under this Passport.';
    } catch (err) {
      // Roll back cleanly only if no newer action superseded this unify.
      if (syncGen === gen && oldPhrase) {
        try {
          if (oldStoredRaw) localStorage.setItem(PASSPORT_STORAGE_KEY, oldStoredRaw);
          else saveStoredPhrase(oldPhrase);
        } catch {
          saveStoredPhrase(oldPhrase);
        }
        cachedQrPhrase = '';
        cachedQrUrl = '';
        lastSyncNotice = prevNotice;
      }
      if (unifyFeedback) {
        unifyFeedback.textContent =
          err instanceof Error
            ? `${err.message} Kept your current passkey intact.`
            : 'Could not reach the vault — kept your current passkey intact.';
      }
    } finally {
      isSyncing = false;
      if (unifySubmit) {
        unifySubmit.disabled = false;
        unifySubmit.textContent = 'Unify onto this key';
      }
      renderModalBody();
    }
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
    clearTimeout(syncDebounceTimer);
    syncGen += 1;
    clearLegacyTombstones();
    saveStoredPhrase('');
    cachedQrPhrase = '';
    cachedQrUrl = '';
    lastSyncError = '';
    lastSyncNotice = '';
    confirmUnlink = false;
    showUnifyDrawer = false;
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
  showUnifyDrawer = false;
  lastSyncNotice = '';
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
  const current = readStoredPhrase();
  if (fromHash && (!current || current === fromHash)) {
    saveStoredPhrase(fromHash);
    openPassportModal();
    void runPassportSync();
  } else if (current) {
    void runPassportSync({ quiet: true });
  }

  updateTriggerButtons();
}

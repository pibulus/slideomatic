// ═══════════════════════════════════════════════════════════════════════════
// Settings Modal Module
// ═══════════════════════════════════════════════════════════════════════════
//
// Encapsulates logic for the Gemini API settings modal (open/close, listeners,
// save/test/clear actions, and status updates).
//
// ═══════════════════════════════════════════════════════════════════════════

import { STORAGE_KEY_API, getGeminiApiKey, callGemini } from './voice-modes.js';
import { trapFocus, focusFirstElement } from './utils.js';
import { iconSvg } from './icons.js';

let previousFocus = null;
let keydownHandler = null;

export function openSettingsModal() {
  const modal = document.getElementById('settings-modal');
  const input = /** @type {HTMLInputElement} */ (document.getElementById('gemini-api-key'));
  if (modal && input) {
    previousFocus = document.activeElement;
    input.value = getGeminiApiKey();
    input.type = 'password';
    syncApiKeyVisibilityToggle(false);
    modal.removeAttribute('inert');
    modal.classList.add('is-open');
    modal.setAttribute('aria-hidden', 'false');
    setupSettingsModalListeners();
    updateBillingSourceStatus();
    
    // Focus management
    focusFirstElement(modal);
    
    if (keydownHandler) document.removeEventListener('keydown', keydownHandler);
    keydownHandler = (e) => {
      if (e.key === 'Escape') {
        closeSettingsModal();
      } else if (e.key === 'Tab') {
        trapFocus(e, modal);
      }
    };
    document.addEventListener('keydown', keydownHandler);
  }
}

export function closeSettingsModal() {
  const modal = document.getElementById('settings-modal');
  if (!modal || !modal.classList.contains('is-open')) return;

  // Restore focus BEFORE hiding the modal
  if (previousFocus && typeof previousFocus.focus === 'function') {
    previousFocus.focus({ preventScroll: true });
    previousFocus = null;
  }

  modal.classList.remove('is-open');
  modal.setAttribute('aria-hidden', 'true');
  modal.setAttribute('inert', '');

  if (keydownHandler) {
    document.removeEventListener('keydown', keydownHandler);
    keydownHandler = null;
  }
}

export function setupSettingsModalListeners() {
  const closeBtn = /** @type {HTMLElement} */ (document.querySelector('.settings-modal__close'));
  if (closeBtn && !closeBtn.dataset.listenerAttached) {
    closeBtn.addEventListener('click', closeSettingsModal);
    closeBtn.dataset.listenerAttached = 'true';
  }

  const backdrop = /** @type {HTMLElement} */ (document.querySelector('.settings-modal__backdrop'));
  if (backdrop && !backdrop.dataset.listenerAttached) {
    backdrop.addEventListener('click', closeSettingsModal);
    backdrop.dataset.listenerAttached = 'true';
  }

  const saveBtn = /** @type {HTMLButtonElement} */ (document.getElementById('save-api-key'));
  if (saveBtn && !saveBtn.dataset.listenerAttached) {
    saveBtn.addEventListener('click', saveApiKey);
    saveBtn.dataset.listenerAttached = 'true';
  }

  const testBtn = /** @type {HTMLButtonElement} */ (document.getElementById('test-api-key'));
  if (testBtn && !testBtn.dataset.listenerAttached) {
    testBtn.addEventListener('click', testApiKey);
    testBtn.dataset.listenerAttached = 'true';
  }

  const clearBtn = /** @type {HTMLButtonElement} */ (document.getElementById('clear-api-key'));
  if (clearBtn && !clearBtn.dataset.listenerAttached) {
    clearBtn.addEventListener('click', clearApiKey);
    clearBtn.dataset.listenerAttached = 'true';
  }

  const toggleBtn = /** @type {HTMLButtonElement} */ (document.getElementById('toggle-api-key-visibility'));
  if (toggleBtn && !toggleBtn.dataset.listenerAttached) {
    toggleBtn.addEventListener('click', toggleApiKeyVisibility);
    toggleBtn.dataset.listenerAttached = 'true';
  }
}

function updateBillingSourceStatus() {
  const status = document.getElementById('ai-billing-source');
  if (!status) return;
  status.textContent = getGeminiApiKey()
    ? 'Billing source: personal Gemini key saved in this browser. Sent through Slide-o-Matic to Google when used; provider quotas and charges apply.'
    : 'Billing source: shared house quota (daily limit applies). Audio, prompts and selected images go through Slide-o-Matic to Google for processing.';
}

function saveApiKey() {
  const input = /** @type {HTMLInputElement} */ (document.getElementById('gemini-api-key'));
  const key = input.value.trim();

  if (key) {
    try {
      localStorage.setItem(STORAGE_KEY_API, key);
      window.dispatchEvent(new CustomEvent('slideomatic:apikey-changed'));
      updateBillingSourceStatus();
      showApiKeyStatus('success', '✓ API key saved in this browser');
    } catch (error) {
      console.warn('Failed to store API key:', error);
      showApiKeyStatus('error', 'Could not save key. Browser storage may be full or in private mode.');
    }
  } else {
    showApiKeyStatus('error', 'Paste a key first, then hit Save');
  }
}

async function testApiKey() {
  const key = getGeminiApiKey();
  const testBtn = /** @type {HTMLButtonElement} */ (document.getElementById('test-api-key'));

  if (!key) {
    showApiKeyStatus('error', 'Save a key first, then test it');
    return;
  }

  if (testBtn) {
    testBtn.disabled = true;
    testBtn.classList.add('is-loading');
    testBtn.innerHTML = '<span class="btn-spinner"></span> Testing...';
  }

  showApiKeyStatus('info', 'Testing connection...');

  try {
    // Route through our proxy like every other Gemini call — keeps the key off
    // the URL bar / direct-request path, honors the model allow-list, and uses
    // the rolling alias instead of a pinned model (anti-drift). The proxy uses
    // the visitor's pasted key (sent as userKey) since we only reach here when
    // getGeminiApiKey() is non-empty.
    const response = await callGemini(
      'gemini-flash-lite-latest',
      { contents: [{ parts: [{ text: 'test' }] }] },
      { signal: AbortSignal.timeout(15_000) }
    );

    if (response.ok) {
      showApiKeyStatus('success', '✓ Connection successful. Key is active.');
      if (testBtn) {
        testBtn.classList.add('is-success');
        testBtn.innerHTML = '✓ Connected!';
        setTimeout(() => {
          testBtn.classList.remove('is-success', 'is-loading');
          testBtn.innerHTML = 'Test Connection';
          testBtn.disabled = false;
        }, 2000);
      }
    } else {
      const error = await response.json().catch(() => null);
      const errMsg = error?.error?.message || (typeof error?.error === 'string' ? error.error : null) || `HTTP ${response.status}`;
      showApiKeyStatus('error', `Gemini rejected that key: ${errMsg}`);
      if (testBtn) {
        testBtn.classList.remove('is-loading');
        testBtn.innerHTML = 'Test Connection';
        testBtn.disabled = false;
      }
    }
  } catch {
    showApiKeyStatus('error', 'No reply from Gemini. Check the connection and try again');
    if (testBtn) {
      testBtn.classList.remove('is-loading');
      testBtn.innerHTML = 'Test Connection';
      testBtn.disabled = false;
    }
  }
}

function clearApiKey() {
  // Soft two-tap confirm instead of a native dialog: first tap arms the
  // button for 3s, second tap clears. Pain-free zone.
  const clearBtn = document.getElementById('clear-api-key');
  if (clearBtn && clearBtn.dataset.armed !== 'true') {
    clearBtn.dataset.armed = 'true';
    clearBtn.textContent = 'Tap again to clear';
    setTimeout(() => {
      if (clearBtn.isConnected && clearBtn.dataset.armed === 'true') {
        delete clearBtn.dataset.armed;
        clearBtn.textContent = 'Clear Key';
      }
    }, 3000);
    return;
  }
  if (clearBtn) {
    delete clearBtn.dataset.armed;
    clearBtn.textContent = 'Clear Key';
  }
  localStorage.removeItem(STORAGE_KEY_API);
  window.dispatchEvent(new CustomEvent('slideomatic:apikey-changed'));
  const input = /** @type {HTMLInputElement} */ (document.getElementById('gemini-api-key'));
  if (input) input.value = '';
  updateBillingSourceStatus();
  showApiKeyStatus('info', 'Key removed — using the shared house quota');
}

function toggleApiKeyVisibility() {
  const input = /** @type {HTMLInputElement} */ (document.getElementById('gemini-api-key'));
  if (input) {
    const willShow = input.type === 'password';
    input.type = willShow ? 'text' : 'password';
    syncApiKeyVisibilityToggle(willShow);
  }
}

function syncApiKeyVisibilityToggle(isVisible) {
  const toggleBtn = /** @type {HTMLButtonElement} */ (document.getElementById('toggle-api-key-visibility'));
  if (!toggleBtn) return;
  toggleBtn.setAttribute('aria-pressed', String(isVisible));
  toggleBtn.setAttribute('aria-label', isVisible ? 'Hide Gemini API key' : 'Show Gemini API key');
  toggleBtn.innerHTML = iconSvg(isVisible ? 'eyeOff' : 'eye', { size: 18 });
}

export function showApiKeyStatus(type, message) {
  const status = document.getElementById('api-key-status');
  if (!status) return;

  status.className = `settings-field__status is-visible is-${type}`;
  status.textContent = message;

  if (type !== 'error') {
    setTimeout(() => {
      status.classList.remove('is-visible');
    }, 3000);
  }
}

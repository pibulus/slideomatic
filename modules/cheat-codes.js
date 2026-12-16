import {
  generateSlideFromPrompt,
  generateDeckFromPrompt,
  getVoiceAssistantContext,
  startSpeechCapture,
  transcribeSpeechToText,
} from './voice-modes.js';
import { generateAIImage } from './image-ai.js';
import { collectImagePaths } from './image-utils.js';
import { trapFocus, stripMarkdownForPrompt } from './utils.js';
import { iconSvg } from './icons.js';
import { showHudStatus, hideHudStatus, hideToastById } from './hud.js';

const CHEAT_CODES = ['kazam', '666', '696969'];
const MAX_BUFFER = Math.max(...CHEAT_CODES.map((code) => code.length));

let buffer = '';
let initialized = false;
let root;
let promptInput;
let statusEl;
let slideBtn;
let deckBtn;
let dictateBtn;
let unlockedLabel;
let footerEl;
let optionsWrap;
let replaceBlankCheckbox;
let previousFocus = null;
let dictationSession = null;
let isGenerating = false;
let activeImageBatchId = 0;

export function initCheatConsole() {
  if (initialized) return;
  root = document.getElementById('cheat-console');
  if (!root) return;

  promptInput = /** @type {HTMLTextAreaElement|null} */ (root.querySelector('#cheat-console-prompt'));
  statusEl = root.querySelector('#cheat-console-status');
  slideBtn = /** @type {HTMLButtonElement|null} */ (root.querySelector('#cheat-console-slide'));
  deckBtn = /** @type {HTMLButtonElement|null} */ (root.querySelector('#cheat-console-deck'));
  dictateBtn = /** @type {HTMLButtonElement|null} */ (root.querySelector('#cheat-console-dictate'));
  unlockedLabel = root.querySelector('#cheat-console-unlocked');
  footerEl = root.querySelector('#cheat-console-footer');
  optionsWrap = root.querySelector('#cheat-console-options');
  replaceBlankCheckbox = /** @type {HTMLInputElement|null} */ (root.querySelector('#cheat-replace-blank'));
  const closeButtons = root.querySelectorAll('[data-cheat-close]');

  if (!promptInput || !slideBtn || !deckBtn || !dictateBtn || closeButtons.length === 0) return;

  document.addEventListener('keydown', handleGlobalKey, true);
  closeButtons.forEach((button) => button.addEventListener('click', hideConsole));

  slideBtn.addEventListener('click', () => handleCheatAction('slide'));
  deckBtn.addEventListener('click', () => handleCheatAction('deck'));
  dictateBtn.addEventListener('click', handleDictationToggle);

  initialized = true;
}

function handleGlobalKey(event) {
  if (event.key === 'Escape' && root?.classList.contains('is-open')) {
    event.preventDefault();
    event.stopPropagation();
    hideConsole();
    return;
  }

  if (event.key === 'Tab' && root?.classList.contains('is-open')) {
    trapFocus(event, root);
    return;
  }

  if (isEditableTarget(event.target) || hasBlockingModal()) {
    return;
  }

  if (!/^[a-z0-9]$/i.test(event.key)) {
    return;
  }

  const candidate = (buffer + event.key.toLowerCase()).slice(-MAX_BUFFER);
  const isPrefix = CHEAT_CODES.some((code) => code.startsWith(candidate));
  if (isPrefix) {
    event.preventDefault();
    event.stopPropagation();
  }

  buffer = candidate;
  const hit = CHEAT_CODES.find((code) => buffer.endsWith(code));
  if (hit) {
    showConsole({ secretCode: hit });
    buffer = '';
    event.preventDefault();
    event.stopPropagation();
    return;
  }

  if (!isPrefix) buffer = '';
}

function isEditableTarget(target) {
  return Boolean(
    target &&
      (target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target.isContentEditable)
  );
}

function hasBlockingModal() {
  return Boolean(
    !root?.classList.contains('is-open') &&
      document.querySelector('.modal-base.is-open, .slide-index.is-open, .image-modal.is-active')
  );
}

function isUntouchedBlankDeck() {
  const ctx = getVoiceAssistantContext();
  const slides = ctx.getSlides?.() || [];
  if (slides.length !== 1) return false;
  const s = slides[0];
  if (!s) return false;
  const heading = (s.title || s.headline || '').trim();
  const defaultHeadings = ['', 'Title Goes Here', 'Headline Goes Here', 'Your title here', 'Untitled Deck'];
  return defaultHeadings.includes(heading);
}

// Normal entry point from Deck settings or Home "Speak a deck" -> clean Draft Studio framing
export function openCheatConsole({ voiceFirst = false } = {}) {
  showConsole({ secretCode: null, voiceFirst });
}

function showConsole({ secretCode = null, voiceFirst = false } = {}) {
  if (!root || !promptInput) return;
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  root.removeAttribute('inert');
  root.classList.add('is-open');
  root.setAttribute('aria-hidden', 'false');
  document.body.classList.add('cheat-console-open');

  const titleEl = root.querySelector('#cheat-console-title');
  if (unlockedLabel) {
    unlockedLabel.textContent = secretCode
      ? `Cheat unlocked: ${secretCode.toUpperCase()}`
      : voiceFirst
        ? 'Voice to deck'
        : 'Draft studio';
  }
  if (titleEl) {
    titleEl.textContent = voiceFirst ? 'Speak a starter deck' : 'Draft a slide or deck';
  }
  if (footerEl) {
    footerEl.hidden = !secretCode;
  }
  if (optionsWrap) {
    optionsWrap.hidden = !isUntouchedBlankDeck();
  }
  setStatus(
    secretCode
      ? `Magic word "${secretCode.toUpperCase()}" unlocked. Describe an idea below.`
      : voiceFirst
        ? 'Tap the mic button to talk out an idea, or type a sentence below.'
        : '',
    'info'
  );
  if (voiceFirst && dictateBtn && !dictateBtn.hidden) {
    dictateBtn.focus();
  } else {
    promptInput.focus();
  }
}

function hideConsole() {
  if (!root) return;
  stopDictationSession();
  root.classList.remove('is-open');
  root.setAttribute('aria-hidden', 'true');
  root.setAttribute('inert', '');
  document.body.classList.remove('cheat-console-open');
  if (document.activeElement === promptInput) {
    promptInput.blur();
  }
  if (previousFocus && typeof previousFocus.focus === 'function' && !root.contains(previousFocus)) {
    requestAnimationFrame(() => previousFocus?.focus({ preventScroll: true }));
  }
  previousFocus = null;
}

async function handleDictationToggle() {
  if (!promptInput || !dictateBtn) return;

  if (dictationSession) {
    const session = dictationSession;
    dictationSession = null;
    setDictationButtonState('processing');
    setStatus('Cleaning up transcript…', 'info');
    session.stop();
    return;
  }

  const token = { cancelled: false };
  dictationSession = {
    stop: () => {
      token.cancelled = true;
    },
    token,
  };

  try {
    setDictationButtonState('recording');
    setStatus('Recording prompt — tap Stop when finished.', 'info');
    const recorder = await startSpeechCapture({
      onStop: async (audioBlob) => {
        if (token.cancelled) return;
        try {
          setDictationButtonState('processing');
          setStatus('Cleaning transcript…', 'info');
          const transcript = await transcribeSpeechToText(audioBlob);
          insertPromptText(transcript);
          setStatus('Transcript added.', 'success');
        } catch (error) {
          setStatus(error?.message || 'That take got lost — record it again', 'error');
        } finally {
          dictationSession = null;
          setDictationButtonState('idle');
          promptInput?.focus();
        }
      },
      onError: (error) => {
        if (token.cancelled) return;
        dictationSession = null;
        setDictationButtonState('idle');
        setStatus(error?.message || 'Recording hiccup — try again', 'error');
      },
    });
    if (token.cancelled) {
      recorder.stop();
      return;
    }
    dictationSession = { stop: recorder.stop, token };
  } catch (error) {
    dictationSession = null;
    setDictationButtonState('idle');
    setStatus(error?.message || 'The mic would not wake up. Check browser permissions', 'error');
  }
}

function stopDictationSession() {
  if (!dictationSession) return;
  const session = dictationSession;
  dictationSession = null;
  session.token.cancelled = true;
  session.stop();
  setDictationButtonState('idle');
}

function setDictationButtonState(state) {
  if (!dictateBtn) return;
  dictateBtn.classList.toggle('is-recording', state === 'recording');
  dictateBtn.disabled = state === 'processing';
  dictateBtn.innerHTML =
    state === 'recording'
      ? '<span>Stop</span>'
      : state === 'processing'
        ? '<span>…</span>'
        : iconSvg('mic', { size: 18 });
  dictateBtn.setAttribute(
    'aria-label',
    state === 'recording' ? 'Stop dictation' : 'Dictate prompt'
  );
}

function insertPromptText(text) {
  if (!promptInput) return;
  const clean = (text || '').trim();
  if (!clean) return;

  const current = promptInput.value.trim();
  promptInput.value = current ? `${current}\n${clean}` : clean;
  promptInput.dispatchEvent(new Event('input', { bubbles: true }));
}

async function handleCheatAction(mode) {
  if (!promptInput || !slideBtn || !deckBtn || isGenerating) return;
  const prompt = promptInput.value.trim();
  if (!prompt) {
    setStatus('Describe an idea first, then pick a draft mode.', 'info');
    promptInput.focus();
    return;
  }

  isGenerating = true;
  const triggerBtn = mode === 'slide' ? slideBtn : deckBtn;
  const otherBtn = mode === 'slide' ? deckBtn : slideBtn;
  triggerBtn.disabled = true;
  otherBtn.disabled = true;
  triggerBtn.textContent = mode === 'slide' ? 'Drafting slide…' : 'Drafting deck…';
  setStatus('', 'info');

  try {
    if (mode === 'slide') {
      await generateSlideFromPrompt(prompt, { insert: true });
      promptInput.value = '';
      hideConsole();
    } else {
      const replaceBlank = Boolean(
        optionsWrap && !optionsWrap.hidden && replaceBlankCheckbox?.checked
      );
      const { slides, firstIndex } = await generateDeckFromPrompt(prompt, {
        insert: true,
        slideCount: 8,
        replaceBlank,
      });
      promptInput.value = '';
      hideConsole();

      if (firstIndex != null) {
        generateImagesForNewSlides(slides, firstIndex);
      }
    }
  } catch (error) {
    setStatus(error?.message || 'That draft fizzled — give it another go', 'error');
  } finally {
    isGenerating = false;
    triggerBtn.disabled = false;
    otherBtn.disabled = false;
    slideBtn.textContent = 'Draft 1 slide';
    deckBtn.textContent = 'Draft starter deck';
  }
}

async function generateImagesForNewSlides(slidesData, firstSlideIndex) {
  const batchId = ++activeImageBatchId;
  const context = getVoiceAssistantContext();
  const allSlides = context.getSlides();

  const tasks = [];
  for (let i = 0; i < slidesData.length; i++) {
    const slideIndex = firstSlideIndex + i;
    if (slideIndex >= allSlides.length) break;

    const slide = allSlides[slideIndex];
    const imagePaths = collectImagePaths(slide);
    const bodyText = stripMarkdownForPrompt(
      Array.isArray(slide.body)
        ? slide.body
            .map((x) => (typeof x === 'string' ? x : x?.text || x?.body || x?.title || ''))
            .filter(Boolean)
            .join(' ')
        : (typeof slide.body === 'string' ? slide.body : '')
    );

    for (let imgIdx = 0; imgIdx < imagePaths.length; imgIdx++) {
      const { image, frameIndex } = imagePaths[imgIdx];
      if (image && !image.src && (image.alt || image.search)) {
        tasks.push({
          slideIndex,
          frameIndex: frameIndex ?? 0,
          imageIndex: imgIdx,
          image,
          slideHeadline: stripMarkdownForPrompt(slide.headline || slide.title || ''),
          slideBody: bodyText,
          slideType: slide.type || 'standard',
        });
      }
    }
  }

  if (!tasks.length) return;

  let completed = 0;
  let generated = 0;
  let progressToastId = showHudStatus(`Rendering artwork 0/${tasks.length}…`, 'processing');

  const updateProgressToast = () => {
    if (batchId !== activeImageBatchId) return;
    hideToastById(progressToastId);
    progressToastId = showHudStatus(`Rendering artwork ${completed}/${tasks.length}…`, 'processing');
  };

  // Run with concurrency = 2 so the deck fills in briskly without hammering rate limits
  let cursor = 0;
  const worker = async () => {
    while (cursor < tasks.length) {
      if (batchId !== activeImageBatchId) return;
      const task = tasks[cursor++];
      try {
        const ok = await generateAIImage(null, {
          slideIndex: task.slideIndex,
          frameIndex: task.frameIndex,
          imageIndex: task.imageIndex,
          keepCurrentSlide: true,
          silentToast: true,
          context: {
            slideIndex: task.slideIndex,
            frameIndex: task.frameIndex,
            headline: task.slideHeadline || task.image.alt || '',
            body: task.slideBody,
            slideType: task.slideType,
          },
          alt: task.image.alt || task.image.search || '',
        });
        if (ok) generated++;
      } catch (error) {
        console.warn(`Image generation failed for slide ${task.slideIndex}:`, error.message);
      }
      completed++;
      if (completed < tasks.length) {
        updateProgressToast();
      }
    }
  };

  await Promise.all([worker(), worker()]);
  hideToastById(progressToastId);

  if (batchId !== activeImageBatchId) return;

  if (generated === tasks.length) {
    showHudStatus(`Artwork ready (${generated} slide${generated !== 1 ? 's' : ''})`, 'success');
    setTimeout(hideHudStatus, 2200);
  } else if (generated > 0) {
    showHudStatus(`${generated}/${tasks.length} artworks ready — retry the rest in Edit`, 'info');
    setTimeout(hideHudStatus, 3200);
  }
}

function setStatus(message, type) {
  if (!statusEl) return;
  statusEl.textContent = message;
  statusEl.dataset.state = type;
}

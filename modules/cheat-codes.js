import {
  generateSlideFromPrompt,
  generateDeckFromPrompt,
  getVoiceAssistantContext,
  startSpeechCapture,
  transcribeSpeechToText,
  transcribeSpeechForHandoff,
  suggestDeckTitles,
  getRetainedVoiceTake,
  downloadRetainedVoiceTake,
} from './voice-modes.js';
import { generateAIImage } from './image-ai.js';
import { collectImagePaths } from './image-utils.js';
import { trapFocus, stripMarkdownForPrompt } from './utils.js';
import { iconSvg } from './icons.js';
import { showHudStatus, hideHudStatus, hideToastById } from './hud.js';

const CHEAT_CODES = ['kazam', '666', '696969'];
const MAX_BUFFER = Math.max(...CHEAT_CODES.map((code) => code.length));
const VOICE_HANDOFF_SAMPLE = {
  sentence:
    'so basically every suburb has that one terrible band that makes everyone feel like they can do it too, and then they get good and move away',
  titles: [
    'Every Suburb Deserves a Terrible Band',
    'The Garage Is Civic Infrastructure',
    'Good Bands Move Away',
  ],
};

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
let selectedVoiceTitle = '';
let voiceHandoffExample = false;
let skipNextPromptHandoff = false;
let voiceHandoffEl = null;
let voiceHandoffTitlesEl = null;
let voiceHandoffSaidLabel = null;
let voiceHandoffNote = null;
let voiceDownloadBtn = null;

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
  voiceHandoffEl = root.querySelector('#cheat-voice-handoff');
  voiceHandoffTitlesEl = root.querySelector('#cheat-voice-titles');
  voiceHandoffSaidLabel = root.querySelector('#cheat-voice-said-label');
  voiceHandoffNote = root.querySelector('#cheat-voice-note');
  voiceDownloadBtn = root.querySelector('#cheat-voice-download');
  const closeButtons = root.querySelectorAll('[data-cheat-close]');

  if (!promptInput || !slideBtn || !deckBtn || !dictateBtn || closeButtons.length === 0) return;

  document.addEventListener('keydown', handleGlobalKey, true);
  closeButtons.forEach((button) => button.addEventListener('click', hideConsole));

  slideBtn.addEventListener('click', () => handleCheatAction('slide'));
  deckBtn.addEventListener('click', () => handleCheatAction('deck'));
  dictateBtn.addEventListener('click', handleDictationToggle);
  promptInput.addEventListener('input', () => {
    if (skipNextPromptHandoff) return;
    if (!root.classList.contains('is-voice')) return;
    const text = promptInput.value.trim();
    if (text) {
      renderVoiceHandoffFromText(text);
    } else {
      voiceHandoffExample = false;
      renderVoiceHandoffTitles([]);
      if (voiceHandoffNote) {
        voiceHandoffNote.textContent =
          'Speak or type a sentence — three title options appear here. The take stays available to rescue your funny line.';
      }
    }
  });
  voiceDownloadBtn?.addEventListener('click', () => {
    const take = getRetainedVoiceTake();
    if (take) downloadRetainedVoiceTake(take);
  });

  initialized = true;
}

function renderVoiceHandoffTitles(titles) {
  if (!voiceHandoffTitlesEl) return;
  voiceHandoffTitlesEl.innerHTML = '';
  const cleanTitles = Array.isArray(titles) ? titles.filter((title) => typeof title === 'string' && title.trim()).slice(0, 3) : [];
  cleanTitles.forEach((title) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'voice-handoff__title-btn';
    button.textContent = title;
    button.dataset.title = title;
    button.setAttribute('role', 'listitem');
    button.setAttribute('aria-pressed', String(title === selectedVoiceTitle));
    if (title === selectedVoiceTitle) button.classList.add('is-selected');
    button.addEventListener('click', () => selectVoiceTitle(title));
    voiceHandoffTitlesEl.appendChild(button);
  });
}

function selectVoiceTitle(title) {
  selectedVoiceTitle = title === selectedVoiceTitle ? '' : title;
  if (voiceHandoffTitlesEl) {
    voiceHandoffTitlesEl.querySelectorAll('.voice-handoff__title-btn').forEach((button) => {
      const selected = button.dataset.title === selectedVoiceTitle;
      button.classList.toggle('is-selected', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
  }
  if (selectedVoiceTitle) {
    setStatus(`Title selected: ${selectedVoiceTitle}`, 'info');
  }
}

function renderVoiceHandoffSample() {
  voiceHandoffExample = true;
  if (voiceHandoffSaidLabel) voiceHandoffSaidLabel.textContent = 'What you said · example';
  renderVoiceHandoffTitles(VOICE_HANDOFF_SAMPLE.titles);
  if (voiceHandoffNote) {
    voiceHandoffNote.textContent =
      'Tap the mic to replace this scruffy example with your own sentence. The take stays downloadable so you can rescue your funny line.';
  }
  if (voiceDownloadBtn) voiceDownloadBtn.hidden = true;
}

function renderVoiceHandoffFromText(text) {
  voiceHandoffExample = false;
  if (voiceHandoffSaidLabel) voiceHandoffSaidLabel.textContent = 'What you said';
  renderVoiceHandoffTitles(suggestDeckTitles(text));
  if (voiceHandoffNote) {
    voiceHandoffNote.textContent =
      'Tap a title to draft the deck under that name. The take stays available to rescue your funny line.';
  }
  if (voiceDownloadBtn) voiceDownloadBtn.hidden = !getRetainedVoiceTake();
}

function renderVoiceHandoffResult(result) {
  voiceHandoffExample = false;
  if (voiceHandoffSaidLabel) voiceHandoffSaidLabel.textContent = 'What you said';
  renderVoiceHandoffTitles(result?.titles || []);
  if (voiceHandoffNote) {
    voiceHandoffNote.textContent =
      'Tap a title to draft the deck under that name. The raw take stays downloadable to rescue your funny line.';
  }
  if (voiceDownloadBtn) voiceDownloadBtn.hidden = !getRetainedVoiceTake();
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
  root.classList.toggle('is-voice', Boolean(voiceFirst));
  root.setAttribute('aria-hidden', 'false');
  document.body.classList.add('cheat-console-open');
  selectedVoiceTitle = '';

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
  if (voiceHandoffEl) voiceHandoffEl.hidden = !voiceFirst;
  if (voiceHandoffSaidLabel) voiceHandoffSaidLabel.hidden = !voiceFirst;
  if (voiceDownloadBtn) voiceDownloadBtn.hidden = !voiceFirst || !getRetainedVoiceTake();
  if (voiceFirst) {
    if (!promptInput.value.trim()) {
      promptInput.value = VOICE_HANDOFF_SAMPLE.sentence;
    }
    renderVoiceHandoffSample();
    if (promptInput.value.trim() && promptInput.value.trim() !== VOICE_HANDOFF_SAMPLE.sentence) {
      renderVoiceHandoffFromText(promptInput.value);
    }
  }
  setStatus(
    secretCode
      ? `Magic word "${secretCode.toUpperCase()}" unlocked. Describe an idea below.`
      : voiceFirst
        ? 'Tap the mic to replace the example with your own scrappy sentence — or edit the words and pick a title.'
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
          if (root.classList.contains('is-voice')) {
            const handoff = await transcribeSpeechForHandoff(audioBlob);
            insertPromptText(handoff.transcript, { replace: true, skipHandoff: true });
            renderVoiceHandoffResult(handoff);
            setStatus('Transcript ready — pick a title or edit the words.', 'success');
          } else {
            const transcript = await transcribeSpeechToText(audioBlob);
            insertPromptText(transcript);
            setStatus('Transcript added.', 'success');
          }
        } catch (error) {
          if (voiceDownloadBtn && getRetainedVoiceTake()) voiceDownloadBtn.hidden = false;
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

function insertPromptText(text, { replace = false, skipHandoff = false } = {}) {
  if (!promptInput) return;
  const clean = (text || '').trim();
  if (!clean) return;

  const current = promptInput.value.trim();
  promptInput.value = replace || !current ? clean : `${current}\n${clean}`;
  if (skipHandoff) skipNextPromptHandoff = true;
  promptInput.dispatchEvent(new Event('input', { bubbles: true }));
  skipNextPromptHandoff = false;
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
        title: selectedVoiceTitle || '',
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

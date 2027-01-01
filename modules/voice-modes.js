// ═══════════════════════════════════════════════════════════════════════════
// Voice Modes Module
// ═══════════════════════════════════════════════════════════════════════════
//
// Encapsulates all voice-driven features for Slide-o-Matic.
// - Voice-to-slide recording (V key) with toast feedback
// - Gemini proxy plumbing shared by slide/deck/dictation features
// - Speech capture + cleaned transcription for prompt mic buttons
//
// Used by: main.js, cheat-codes.js, edit-drawer.js, settings-modal.js
//
// ═══════════════════════════════════════════════════════════════════════════

import { debug } from './constants.js';
import { hideToastById } from './hud.js';

export const STORAGE_KEY_API = 'slideomatic_gemini_api_key';
export const GEMINI_TRANSCRIPTION_MODEL = 'gemini-flash-latest';
export const GEMINI_GENERATION_MODEL = 'gemini-flash-latest';
export const GEMINI_MAX_BODY_BYTES = 2 * 1024 * 1024;
// Leaves headroom under the proxy's 2 MiB JSON body cap after base64 + prompt envelope.
export const MAX_AUDIO_RAW_BYTES = 1_500_000;

const defaultContext = {
  getCurrentIndex: () => 0,
  getSlides: () => [],
  insertSlideAt: (_index, _slide, _options) => {},
  replaceSlideAt: (_index, _options) => {},
  setActiveSlide: (_index) => {},
  setOverviewCursor: (_index) => {},
  updateSlide: (_index, _slide) => {},
  validateSlides: (_slides) => {},
  showHudStatus: (_message, _type) => {},
  hideHudStatus: () => {},
  showApiKeyStatus: (_type, _message) => {},
  openSettingsModal: () => {},
};

let voiceContext = { ...defaultContext };

const voiceButtons = {};

let isRecording = false;
// Set synchronously before the getUserMedia await — isRecording alone left a
// window where a double-press spawned two recorders sharing module state and
// leaked a hot mic.
let isStartingRecording = false;
let stopRequestedWhileStarting = false;
let mediaRecorder = null;
let audioChunks = [];
let mediaStream = null;
let activeVoiceMode = null;
let voiceProcessing = false;
let recordingCapTimer = null;
let voiceFallbackToastId = null;
let recordingBytes = 0;
let recordingSizeLimited = false;
let retainedVoiceTake = null;

// Netlify function payloads cap at 2MB; ~5 minutes of Opus stays safely under
// typical bitrates, but chunk bytes are measured so high-bitrate devices stop
// with headroom instead of failing after recording.
const MAX_RECORDING_MS = 5 * 60 * 1000;
const MIN_RECORDING_BYTES = 1024;

function typedRequestError(message, code, retryable = false) {
  const error = new Error(message);
  error.code = code;
  error.retryable = retryable;
  return error;
}

export function assertVoiceTakeFits(audioBlob) {
  if (!audioBlob || typeof audioBlob.size !== 'number') return;
  if (audioBlob.size > MAX_AUDIO_RAW_BYTES) {
    throw typedRequestError(
      `This take is ${Math.round(audioBlob.size / 1024)} KB — over the ${Math.round(MAX_AUDIO_RAW_BYTES / 1024)} KB cap for the 2 MB request limit. Download it or record a shorter take.`,
      'VOICE_TAKE_TOO_LARGE',
      false
    );
  }
}

export function getRetainedVoiceTake() {
  return retainedVoiceTake;
}

function retainVoiceTake(blob) {
  retainedVoiceTake = blob || null;
  return retainedVoiceTake;
}

export function downloadRetainedVoiceTake(blob = retainedVoiceTake) {
  if (
    !blob ||
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return false;
  }
  try {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const type = String(blob.type || '');
    const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
    link.href = url;
    link.download = `slideomatic-voice-take.${ext}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}

function isConfiguredStaticHosting() {
  if (typeof window === 'undefined' || !window.location) return false;
  const { protocol, hostname, port } = window.location;
  if (typeof window.__SLIDEOMATIC_DIRECT_GEMINI__ === 'boolean') {
    return window.__SLIDEOMATIC_DIRECT_GEMINI__;
  }
  if (protocol === 'file:') return true;
  const local = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '0.0.0.0';
  return local && port !== '8888';
}

function setVoiceContext(partialContext = {}) {
  voiceContext = { ...defaultContext, ...partialContext };
}

function getVoiceContext() {
  return voiceContext;
}

export function getGeminiApiKey() {
  return localStorage.getItem(STORAGE_KEY_API) || '';
}

// Route Gemini calls through our Netlify proxy so the SHARED app key stays
// server-side. If a personal key is saved, it is sent as `userKey` (billing
// source stays fixed for this call). Direct calls happen ONLY on deliberately
// configured static hosting, use the header key (never a URL parameter), and
// ambiguous network failures are never auto-replayed.
const GEMINI_PROXY_URL = '/.netlify/functions/gemini';
export async function callGemini(model, payload, { signal } = {}) {
  const keySnapshot = getGeminiApiKey();
  let passportToken = '';
  try {
    passportToken = (localStorage.getItem('softstack_passport_token') || '').trim();
  } catch {
    passportToken = '';
  }
  const bodyString = JSON.stringify({
    model,
    payload,
    userKey: keySnapshot || undefined,
  });
  const bodyBytes = new TextEncoder().encode(bodyString).length;
  if (bodyBytes > GEMINI_MAX_BODY_BYTES) {
    throw typedRequestError(
      `Request is ${Math.round(bodyBytes / 1024)} KB — over the 2 MB limit. Use a shorter recording or smaller payload.`,
      'GEMINI_BODY_TOO_LARGE',
      false
    );
  }

  let response;
  try {
    response = await fetch(GEMINI_PROXY_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(passportToken ? { Authorization: `Bearer ${passportToken}` } : {}),
      },
      signal,
      body: bodyString,
    });
  } catch (error) {
    const aborted =
      error?.name === 'AbortError' || error?.name === 'TimeoutError' || Boolean(signal?.aborted);
    throw typedRequestError(
      aborted
        ? 'Request cancelled or timed out.'
        : 'Could not reach the AI proxy. The request may already have been received, so it will not retry automatically — try again yourself if needed.',
      aborted ? 'REQUEST_ABORTED' : 'PROXY_NETWORK_AMBIGUOUS',
      true
    );
  }

  if (response && response.status !== 404) return response;
  if (!isConfiguredStaticHosting()) return response;
  if (!keySnapshot) return response;

  try {
    return await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': keySnapshot,
        },
        signal,
        body: JSON.stringify(payload),
      }
    );
  } catch (error) {
    const aborted =
      error?.name === 'AbortError' || error?.name === 'TimeoutError' || Boolean(signal?.aborted);
    throw typedRequestError(
      aborted
        ? 'Request cancelled or timed out locally.'
        : 'Could not reach Google directly. The request may already have been received, so it will not retry automatically.',
      aborted ? 'REQUEST_ABORTED' : 'DIRECT_NETWORK_AMBIGUOUS',
      true
    );
  }
}

export function isVoiceBusy() {
  return isRecording || isStartingRecording || voiceProcessing;
}

export function getVoiceAssistantContext() {
  return getVoiceContext();
}

function getPreferredAudioMimeType() {
  const mimeTypes = ['audio/webm', 'audio/ogg', 'audio/mp4', ''];
  for (const type of mimeTypes) {
    if (!type || MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }
  return '';
}

export function canRecordSpeech() {
  return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
}

export async function startSpeechCapture({ onStop, onError } = {}) {
  if (!canRecordSpeech()) {
    throw new Error('Voice recording is not supported in this browser.');
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    }
  });

  const mimeType = getPreferredAudioMimeType();
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
  const chunks = [];
  let recordedBytes = 0;

  const stopTracks = () => {
    stream.getTracks().forEach((track) => track.stop());
  };

  recorder.ondataavailable = (event) => {
    if (!event.data || event.data.size <= 0) return;
    if (recordedBytes + event.data.size > MAX_AUDIO_RAW_BYTES) {
      if (recorder.state !== 'inactive') recorder.stop();
      return;
    }
    chunks.push(event.data);
    recordedBytes += event.data.size;
  };

  recorder.onstop = async () => {
    stopTracks();
    const audioBlob = new Blob(chunks, { type: mimeType || 'audio/webm' });
    retainVoiceTake(audioBlob);
    if (typeof onStop === 'function') {
      await onStop(audioBlob);
    }
  };

  recorder.onerror = (event) => {
    stopTracks();
    if (typeof onError === 'function') {
      onError(event.error || new Error('The recording did not come through. Try another take.'));
    }
  };

  recorder.start(1000);

  return {
    stop() {
      if (recorder.state !== 'inactive') {
        recorder.stop();
      } else {
        stopTracks();
      }
    },
  };
}

export async function transcribeSpeechToText(audioBlob, options = {}) {
  const context = getVoiceContext();
  ensureApiKeyOrThrow(context);
  retainVoiceTake(audioBlob);
  assertVoiceTakeFits(audioBlob);
  const base64Audio = await blobToBase64(audioBlob);
  const audioData = base64Audio.split(',')[1];
  const prompt = options.prompt || buildCleanTranscriptionPrompt();

  const response = await callGemini(
    GEMINI_TRANSCRIPTION_MODEL,
    {
      contents: [
        {
          parts: [
            { text: prompt },
            {
              inlineData: {
                mimeType: audioBlob.type || 'audio/webm',
                data: audioData,
              },
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: 1024,
        thinkingConfig: { thinkingBudget: 0 },
      },
    },
    { signal: AbortSignal.timeout(options.timeout || 30_000) }
  );

  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.error?.message || `Gemini could not hear that one (${response.status}). Try again`);
  }

  const data = await response.json();
  const parts = data.candidates?.[0]?.content?.parts;
  const text = parts?.map((part) => part.text).filter(Boolean).join('\n').trim();
  if (!text) {
    throw new Error('No transcript returned');
  }

  return cleanupTranscript(text);
}

const HANDOFF_TITLE_STOP_WORDS = new Set([
  'about', 'after', 'again', 'also', 'and', 'because', 'been', 'before', 'being',
  'between', 'both', 'but', 'can', 'could', 'does', 'doing', 'done', 'down',
  'each', 'every', 'feel', 'feels', 'from', 'just', 'like', 'literally',
  'makes', 'make', 'more', 'most', 'much', 'only', 'other', 'over', 'really',
  'right', 'should', 'some', 'such', 'than', 'that', 'their', 'them', 'then',
  'there', 'these', 'they', 'thing', 'things', 'this', 'those', 'through',
  'very', 'want', 'well', 'were', 'what', 'when', 'where', 'which', 'while',
  'with', 'would', 'your', 'you', 'basically', 'actually', 'maybe', 'stuff',
]);

function titleCasePhrase(phrase) {
  const smallWords = new Set(['a', 'an', 'the', 'and', 'but', 'or', 'of', 'to', 'in', 'on', 'for', 'with', 'at', 'by', 'from']);
  return String(phrase || '')
    .split(/\s+/)
    .filter(Boolean)
    .map((word, index) => {
      const lower = word.toLowerCase();
      if (index > 0 && smallWords.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

export function suggestDeckTitles(rawText) {
  const text = cleanupTranscript(String(rawText || ''));
  if (!text) return [];
  const clauses = text
    .replace(/[“”"']/g, '')
    .split(/(?:[.!?;]+|\s*,\s*|\s+(?:and then|and|but|because|so)\s+)/i)
    .map((part) => part.split(/\s+/).filter(Boolean))
    .map((words) => {
      while (
        words.length > 1 &&
        /^(so|like|um+|uh+|basically|literally|right|okay|ok|well|and|but|yeah|i mean)$/i.test(words[0])
      ) {
        words.shift();
      }
      return words;
    })
    .filter((words) => words.length >= 2);
  const toTitle = (words, max = 7) =>
    titleCasePhrase(words.slice(0, max).join(' ').replace(/[.,;:]+$/g, ''));

  const candidates = [];
  if (clauses.length > 0) candidates.push(toTitle(clauses[0]));
  if (clauses.length > 1) candidates.push(toTitle(clauses[clauses.length - 1]));
  if (clauses.length > 2) candidates.push(toTitle(clauses[Math.floor(clauses.length / 2)]));

  const significant = Array.from(
    new Set(
      text
        .split(/\s+/)
        .map((word) => word.replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, ''))
        .filter((word) => word.length > 3 && !HANDOFF_TITLE_STOP_WORDS.has(word.toLowerCase()))
        .map((word) => word.toLowerCase()),
    ),
  );
  if (candidates.length < 3 && significant.length >= 2) {
    candidates.push(titleCasePhrase(significant.slice(-2).join(' ')));
  }
  if (candidates.length < 3 && clauses.length === 0) {
    candidates.push(`Notes on ${titleCasePhrase(text.split(/\s+/).slice(0, 3).join(' '))}`);
  }
  const fallbacks = ['One Rough Idea', 'The Next Beat', 'Make It Yours'];
  const out = [];
  for (const candidate of [...candidates, ...fallbacks]) {
    const clean = String(candidate || '').trim();
    if (!clean) continue;
    if (!out.includes(clean)) out.push(clean);
    if (out.length === 3) break;
  }
  return out.slice(0, 3);
}

function parseVoiceHandoffPayload(text) {
  let parsed = null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = fenced ? fenced[1] : text;
  const objMatch = candidate.match(/\{[\s\S]*\}/);
  if (objMatch) {
    try {
      parsed = JSON.parse(objMatch[0]);
    } catch {
      parsed = null;
    }
  }
  const transcript =
    typeof parsed?.transcript === 'string' && parsed.transcript.trim()
      ? cleanupTranscript(parsed.transcript)
      : cleanupTranscript(text);
  const localTitles = suggestDeckTitles(transcript);
  const titles = [];
  if (Array.isArray(parsed?.titles)) {
    for (const rawTitle of parsed.titles) {
      if (typeof rawTitle !== 'string') continue;
      const clean = rawTitle.replace(/^["'“”\s]+|["'“”\s]+$/g, '').replace(/[.]+$/g, '').trim();
      if (clean && !titles.includes(clean)) titles.push(clean);
      if (titles.length === 3) break;
    }
  }
  for (const fallback of localTitles) {
    if (titles.length >= 3) break;
    if (!titles.includes(fallback)) titles.push(fallback);
  }
  return { transcript, titles: titles.slice(0, 3) };
}

export async function transcribeSpeechForHandoff(audioBlob, options = {}) {
  const context = getVoiceContext();
  ensureApiKeyOrThrow(context);
  retainVoiceTake(audioBlob);
  assertVoiceTakeFits(audioBlob);
  const base64Audio = await blobToBase64(audioBlob);
  const audioData = base64Audio.split(',')[1];
  const prompt = `Transcribe the recording and turn it into three deck title options.
Return STRICT JSON only, no markdown:
{"transcript":"...","titles":["...","...","..."]}

Rules:
- transcript: the speaker's spoken sentence cleaned of filler and stumbles, but keep their own jokes, slang and funny phrasing intact. Do not polish it into marketing copy.
- titles: exactly three short deck titles (2-7 words each), concrete and distinct: one plain claim, one turning point or contrast, and one memorable phrase.
- Stay faithful to what they actually said.`;
  const response = await callGemini(
    GEMINI_TRANSCRIPTION_MODEL,
    {
      contents: [
        {
          parts: [
            { text: prompt },
            {
              inlineData: {
                mimeType: audioBlob.type || 'audio/webm',
                data: audioData,
              },
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 512,
        thinkingConfig: { thinkingBudget: 0 },
      },
    },
    { signal: AbortSignal.timeout(options.timeout || 30_000) }
  );
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.error?.message || `Gemini could not hear that one (${response.status}). Try again`);
  }
  const data = await response.json();
  const parts = data.candidates?.[0]?.content?.parts;
  const text = parts?.map((part) => part.text).filter(Boolean).join('\n').trim();
  if (!text) {
    throw new Error('No transcript returned');
  }
  return parseVoiceHandoffPayload(text);
}

export function initVoiceButtons(partialContext = {}) {
  setVoiceContext(partialContext);

  const hasMediaRecorder = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
  if (!hasMediaRecorder) {
    debug('Voice features disabled: MediaRecorder API not supported');
  }
}

export function hasGeminiKey() {
  return !!getGeminiApiKey();
}

export function toggleVoiceRecording(mode = 'add') {
  if (!canRecordSpeech()) {
    return;
  }

  if (voiceProcessing || isStartingRecording) {
    return;
  }

  if (isRecording) {
    if (activeVoiceMode === mode) {
      stopVoiceRecording();
    }
    return;
  }

  startVoiceRecording(mode);
}

export async function startVoiceRecording(mode) {
  if (isStartingRecording || isRecording) return;
  isStartingRecording = true;
  stopRequestedWhileStarting = false;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      }
    });

    if (stopRequestedWhileStarting) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }

    const mimeType = getPreferredAudioMimeType();

    mediaRecorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    audioChunks = [];
    recordingBytes = 0;
    recordingSizeLimited = false;
    mediaStream = stream;
    activeVoiceMode = mode;

    mediaRecorder.ondataavailable = (event) => {
      if (!event.data || event.data.size <= 0) return;
      if (recordingBytes + event.data.size > MAX_AUDIO_RAW_BYTES) {
        recordingSizeLimited = true;
        if (mediaRecorder && mediaRecorder.state !== 'inactive') {
          mediaRecorder.stop();
        }
        return;
      }
      audioChunks.push(event.data);
      recordingBytes += event.data.size;
    };

    mediaRecorder.onstop = async () => {
      const currentMode = activeVoiceMode || mode;
      const audioBlob = new Blob(audioChunks, { type: mimeType || 'audio/webm' });
      retainVoiceTake(audioBlob);
      voiceProcessing = true;
      try {
        if (audioBlob.size < MIN_RECORDING_BYTES) {
          // Insta-taps produce empty blobs — don't burn an API call on them.
          const context = getVoiceContext();
          context.showHudStatus('Nothing recorded — hold the mic a moment longer', 'warning');
        } else {
          if (recordingSizeLimited) {
            getVoiceContext().showHudStatus(
              'Recording reached the 2 MB request cap — using the take that fits',
              'warning',
            );
          }
          await processVoiceToSlide(audioBlob);
        }
      } finally {
        cleanupVoiceRecording({ resetButton: false });
        updateVoiceUI(currentMode, 'idle');
        voiceProcessing = false;
        activeVoiceMode = null;
      }
    };

    mediaRecorder.start(1000);
    isRecording = true;
    // Hard cap: a forgotten hot mic would eventually exceed the function
    // payload limit anyway — stop and process what we have.
    recordingCapTimer = setTimeout(() => {
      if (isRecording) {
        getVoiceContext().showHudStatus('Recording capped at 5 minutes — processing…', 'warning');
        stopVoiceRecording();
      }
    }, MAX_RECORDING_MS);
    updateVoiceUI(mode, 'recording');
    debug('Recording started');
  } catch (error) {
    console.error('Error starting recording:', error);
    const context = getVoiceContext();
    context.showHudStatus('Microphone not reachable. Check browser permissions', 'error');
    setTimeout(context.hideHudStatus, 3000);
    cleanupVoiceRecording({ resetButton: false });
    updateVoiceUI(mode, 'idle');
    activeVoiceMode = null;
  } finally {
    isStartingRecording = false;
    stopRequestedWhileStarting = false;
  }
}

export function stopVoiceRecording() {
  if (isStartingRecording && !isRecording) {
    stopRequestedWhileStarting = true;
    return;
  }
  if (!mediaRecorder || !isRecording) return;

  isRecording = false;
  if (activeVoiceMode) {
    updateVoiceUI(activeVoiceMode, 'processing');
  }

  if (mediaRecorder.state !== 'inactive') {
    mediaRecorder.stop();
  }
}

function cleanupVoiceRecording({ resetButton = true } = {}) {
  if (recordingCapTimer) {
    clearTimeout(recordingCapTimer);
    recordingCapTimer = null;
  }
  if (mediaStream) {
    mediaStream.getTracks().forEach((track) => track.stop());
    mediaStream = null;
  }
  mediaRecorder = null;
  audioChunks = [];
  recordingBytes = 0;
  recordingSizeLimited = false;
  isRecording = false;
  if (resetButton && activeVoiceMode) {
    updateVoiceUI(activeVoiceMode, 'idle');
  }
}

function updateVoiceUI(mode, state) {
  const button = voiceButtons[mode];
  const hudStatus = document.getElementById('hud-status');
  if (!button) {
    // No voice button in the current HUD (the V-key flow): fall back to
    // sticky toasts so recording is never an invisible hot mic. Dismiss by
    // id — hideHudStatus() pops the newest toast, which by idle time is the
    // success/error message the user actually needs to see.
    const context = getVoiceContext();
    if (state === 'recording') {
      voiceFallbackToastId = context.showHudStatus('Recording… press V to finish', 'processing');
    } else if (state === 'processing') {
      hideToastById(voiceFallbackToastId);
      voiceFallbackToastId = context.showHudStatus('Turning speech into a slide…', 'processing');
    } else if (voiceFallbackToastId != null) {
      hideToastById(voiceFallbackToastId);
      voiceFallbackToastId = null;
    }
    return;
  }

  const baseLabel = mode === 'edit' ? 'Edit' : 'Add';
  const shortcutHint = mode === 'add' ? ' (shortcut V)' : '';

  if (state === 'recording') {
    button.classList.add('is-recording');
    button.classList.remove('is-processing');
    button.textContent = 'Stop';
    button.setAttribute('aria-label', 'Stop recording');
    if (hudStatus) {
      hudStatus.textContent = 'Recording...';
      hudStatus.className = 'hud__status hud__status--recording is-visible';
    }
    return;
  }

  if (state === 'processing') {
    button.classList.add('is-processing');
    button.classList.remove('is-recording');
    button.textContent = 'Processing...';
    button.setAttribute('aria-label', 'Processing voice input');
    if (hudStatus) {
      hudStatus.textContent = 'Thinking...';
      hudStatus.className = 'hud__status hud__status--processing is-visible';
    }
    return;
  }

  button.classList.remove('is-recording', 'is-processing');
  button.textContent = baseLabel;
  button.setAttribute('aria-label', `${baseLabel} slide from voice${shortcutHint}`);
}

export async function processVoiceToSlide(audioBlob) {
  const context = getVoiceContext();
  retainVoiceTake(audioBlob);
  try {
    assertVoiceTakeFits(audioBlob);
    debug('Processing audio with Gemini');
    const uiStart = performance.now();

    const base64Audio = await blobToBase64(audioBlob);
    const audioData = base64Audio.split(',')[1];

    const prompt = buildSlideDesignPrompt();

    const response = await callGemini(
      GEMINI_GENERATION_MODEL,
      {
        contents: [
          {
            parts: [
              { text: prompt },
              {
                inlineData: {
                  mimeType: audioBlob.type || 'audio/webm',
                  data: audioData,
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.7,
          maxOutputTokens: 2048,
          thinkingConfig: { thinkingBudget: 0 },
        },
      },
      { signal: AbortSignal.timeout(45_000) }
    );

    if (!response.ok) {
      // Non-JSON error bodies (e.g. a 404 from `npm run dev`, which has no
      // functions) shouldn't surface as "Unexpected token '<'".
      const error = await response.json().catch(() => null);
      throw new Error(error?.error?.message || `Gemini did not answer (${response.status}). Try again`);
    }

    const result = await response.json();
    // Safety-blocked responses come back with no candidates at all.
    const generatedText = result.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!generatedText) {
      throw new Error('No response from Gemini');
    }

    const jsonMatch = generatedText.match(/```(?:json)?\s*([\s\S]*?)\s*```/) ||
                      generatedText.match(/\{[\s\S]*\}/);

    const jsonText = jsonMatch ? (jsonMatch[1] || jsonMatch[0]) : generatedText;
    const slideData = normalizeGeneratedSlide(JSON.parse(jsonText));
    context.validateSlides([slideData]);

    const newIndex = insertSlideAfterCurrent(slideData);

    await ensureMinimumDelay(uiStart, 1000);
    context.showHudStatus('Slide added', 'success');
    context.setActiveSlide(newIndex);
    setTimeout(context.hideHudStatus, 1800);
    debug('Slide created and inserted');
  } catch (error) {
    console.error('Error processing voice:', error);
    const message = error?.message || 'Could not process that take — try again';
    const options = {
      actionLabel: 'Download take',
      duration: 9000,
      onAction: () => downloadRetainedVoiceTake(audioBlob),
    };
    context.showHudStatus(message, 'error', options);
    setTimeout(context.hideHudStatus, 5000);
  }
}

export async function generateSlideFromPrompt(promptText, { insert = false } = {}) {
  const context = getVoiceContext();
  const request = (promptText || '').trim();
  if (!request) {
    throw new Error('Describe the slide first.');
  }

  const apiKey = ensureApiKeyOrThrow(context);
  context.showHudStatus('Summoning a slide...', 'info');

  try {
    const prompt = buildSlideDesignPrompt(request);
    const slide = normalizeGeneratedSlide(await requestGeminiJson(apiKey, prompt, {
      temperature: 0.65,
      maxOutputTokens: 2048,
    }));

    context.validateSlides([slide]);

    if (insert) {
      const newIndex = insertSlideAfterCurrent(slide);
      context.setActiveSlide(newIndex);
      context.setOverviewCursor(newIndex);
    }

    context.showHudStatus('✓ Slide ready', 'success');
    setTimeout(context.hideHudStatus, 2000);
    return slide;
  } catch (error) {
    console.error('Gemini slide prompt failed:', error);
    context.showHudStatus(error.message, 'error');
    setTimeout(context.hideHudStatus, 3500);
    throw error;
  }
}

export async function generateDeckFromPrompt(
  promptText,
  { insert = false, slideCount = 5, replaceBlank = false, title = '' } = {}
) {
  const context = getVoiceContext();
  const request = (promptText || '').trim();
  if (!request) {
    throw new Error('Describe the deck first.');
  }

  const apiKey = ensureApiKeyOrThrow(context);
  context.showHudStatus('Drafting starter deck…', 'processing');

  try {
    const prompt = buildDeckDesignPrompt(request, slideCount);
    const payload = await requestGeminiJson(apiKey, prompt, {
      temperature: 0.75,
      maxOutputTokens: 8192,
      thinkingConfig: { thinkingBudget: 0 },
    }, { timeout: 60_000 });

    const slidesArray = extractSlidesArray(payload).map((slide) => normalizeGeneratedSlide(slide));
    if (!slidesArray.length) {
      throw new Error('No slides returned');
    }

    const chosenTitle = typeof title === 'string' ? title.trim() : '';
    if (chosenTitle && slidesArray[0] && typeof slidesArray[0] === 'object') {
      if ('title' in slidesArray[0] || slidesArray[0].type === 'title') {
        slidesArray[0].title = chosenTitle;
      } else if ('headline' in slidesArray[0]) {
        slidesArray[0].headline = chosenTitle;
      } else {
        slidesArray[0].title = chosenTitle;
      }
    }

    context.validateSlides(slidesArray);

    let firstInserted = null;
    if (insert) {
      if (replaceBlank && typeof context.replaceAllSlides === 'function') {
        context.replaceAllSlides(slidesArray);
        firstInserted = 0;
      } else {
        let insertIndex = context.getCurrentIndex();
        slidesArray.forEach((slide, idx) => {
          insertIndex += 1;
          const isLast = idx === slidesArray.length - 1;
          context.insertSlideAt(insertIndex, slide, {
            activate: false,
            persist: isLast,
            recordUndo: idx === 0,
          });
        });
        firstInserted = insertIndex - slidesArray.length + 1;
        context.setActiveSlide(firstInserted);
        context.setOverviewCursor(firstInserted);
      }
    }

    context.showHudStatus(`Added ${slidesArray.length} slides`, 'success');
    setTimeout(context.hideHudStatus, 2200);
    return { slides: slidesArray, firstIndex: firstInserted };
  } catch (error) {
    console.error('Gemini deck prompt failed:', error);
    context.showHudStatus(error.message, 'error');
    setTimeout(context.hideHudStatus, 3500);
    throw error;
  }
}

function insertSlideAfterCurrent(slideData) {
  const context = getVoiceContext();
  const newIndex = context.getCurrentIndex() + 1;
  context.insertSlideAt(newIndex, slideData, { activate: true });
  return newIndex;
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function ensureMinimumDelay(startTimestamp, minimumMs = 1200) {
  const elapsed = performance.now() - startTimestamp;
  if (elapsed >= minimumMs) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, minimumMs - elapsed));
}

/**
 * Gemini sometimes hands back "image": "some description" instead of the
 * {src, alt} object the renderer expects. Coerce every image field so a
 * model quirk never produces a broken slide.
 */
function normalizeGeneratedSlide(slide) {
  if (!slide || typeof slide !== 'object') return slide;
  const fixImage = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    if (typeof obj.image === 'string') {
      obj.image = { src: '', alt: obj.image };
    }
    if (obj.image && typeof obj.image === 'object' && obj.image.src) {
      obj.image.src = '';
    }
  };
  const normalizeUnit = (unit) => {
    if (!unit || typeof unit !== 'object') return;
    fixImage(unit);
    if (Array.isArray(unit.items)) unit.items.forEach(fixImage);
    if (Array.isArray(unit.pillars)) unit.pillars.forEach(fixImage);
    fixImage(unit.left);
    fixImage(unit.right);
  };
  normalizeUnit(slide);
  if (Array.isArray(slide.frames)) {
    slide.frames.forEach(normalizeUnit);
  }
  return slide;
}

// Shared design law for anything the model writes into a deck. Encoded once
// so the single-slide and whole-deck prompts cannot drift apart, and so the
// rules travel with the model instead of living in someone's head.
const HOUSE_DESIGN_RULES = `
HOUSE DESIGN RULES (a deck that breaks these reads as a document dump):
- ONE idea per slide. If a slide needs two headlines, it is two slides.
- Headline: seven words or fewer, no full stop, no "Introduction to" /
  "Overview of" filler. The badge already says where we are.
- If a headline names an explicit count ("Two models", "Three moves",
  "Four rules"), the pillar/item count MUST match that exact number.
- Body: at most 4 short lines. Each line is one complete thought, roughly
  twelve words. Bullets ("- " prefix) only for true lists, prose otherwise.
- If the material honestly needs more room than that, use the "scroll" type:
  a long-form page with a lead sentence, "## Section" lines, and body copy.
  At most one scroll page in five; it is a pacing device, not the default.
- Never address the reader as "you". Lead with the thing itself, a kinetic
  verb, or a two-word image. Software is atmosphere, not a lecturer.
- Never invent a quote or an attribution. A real quote from a real person, or
  no quote at all.
- Images are punctuation, not wallpaper: at most one per slide, and it must
  earn its place. Alt text is 2-4 plain words in language a stock library
  would use ("mountain sunrise landscape", "retro synthesizer").
- Vary the rhythm across a deck: statement, evidence, quote, image, question.
  Five standard slides in a row is a wall, whatever the words say.
- Visual representers inside "body" arrays (on "standard" or "scroll" slides):
  - Code card: {"code": "curl -s https://slideomatic.app/version.json", "lang": "bash", "title": "terminal"}
  - Instant vector chart: {"chart": "bar" | "hbar" | "donut", "title": "Monthly Burn", "unit": "", "items": [{"label": "Before", "value": 44}, {"label": "After", "value": 7}]}
  - Ruled table: {"table": {"headers": ["Free", "Passport"], "rows": [["90-day link", "Permanent"]]}}
`;

function buildSlideDesignPrompt(description = null) {
  let basePrompt = `You are a slide designer for Slideomatic, a presentation system. Your job is to create a single slide JSON object based on the user's request.

THE ONE-SLIDE PROMISE:
- You ALWAYS return exactly one good slide, whatever you receive. A two-minute
  ramble gets distilled to its single sharpest idea. One word becomes a bold
  statement slide. Never ask for more input, never apologize for thin material.
- Spoken input is thinking-out-loud: DISTILL it, do not transcribe it. Drop the
  filler, keep the spark.
- If the material is thin (one word, a vibe), have fun: a punchy statement
  slide, or a REAL quote from a famous person that fits the theme (type "quote"
  with a true attribution), or one surprising true fact. A little sass is
  welcome; nonsense is not.
- Slide copy is punchy: short headline, at most 3 short body lines. No
  corporate filler.
- Body lines may start with "- " to render as bullet points; use them for
  true lists, plain lines for prose.
${HOUSE_DESIGN_RULES}
RULES:
- Only respond with JSON (no markdown, no explanation)
- "image" is ALWAYS an object {"src": "", "alt": "findable description"}, never a bare string
- Match the requested slide type if the user mentions one
- Assume images should have descriptive alt text using FINDABLE language (see examples below)
- If the user does not mention type, pick the best default: "standard" for text slides, "gallery" for lists of visuals, "quote" for quotes, "pillars" for feature lists
- Always include "type" key
- For text arrays, return arrays of strings (or objects with the expected keys for items/pillars)
- If the user mentions notes/speaker notes, include "notes"
- If the user mentions fonts, add "font"
- Use proper punctuation and casing
- If the user mentions specific data or stats, include them in the body or list items

IMAGE ALT TEXT RULES:
- Alt text should describe the subject in a way that will retrieve good Google Images results (without being overly specific)
- Good examples: "mountain sunrise landscape", "retro synthesizer", "modern home office desk"
- Bad examples: "photo123", "image.png", "mount everest north face 1996"

AVAILABLE SLIDE TYPES:
1. "title" - Big hero slide with title, subtitle, optional media strip
2. "standard" - Headline + body + optional image
3. "scroll" - Long-form page: lead paragraph, body copy, and "## Section" headings
4. "quote" - Large quote with attribution
5. "split" - Two-column layout, one idea per column
6. "grid" - Image or color grid
7. "pillars" - Feature cards
8. "gallery" - Visual gallery
9. "image" - Full-bleed image
10. "graph" - AI-generated infographic/graph
11. "typeface" - Font showcase

`;

  if (description) {
    basePrompt += `\nUSER REQUEST:\n${description}\n`;
  } else {
    basePrompt += '\nThe request will be provided via audio input.';
  }

  basePrompt += '\nReturn ONLY valid JSON matching the schema. No markdown, no explanations.';
  return basePrompt;
}

function buildDeckDesignPrompt(description, desiredCount = 8) {
  const safeCount = Math.max(3, Math.min(desiredCount, 12));
  return `You are a presentation coach and researcher for Slideomatic. Create ${safeCount} slides that form a REAL, PRESENTABLE deck on this topic — not a skeleton or outline.
${HOUSE_DESIGN_RULES}
PHILOSOPHY:
This deck should be good enough to present TODAY, but obviously better once the person adds their own knowledge and examples. Think of it as a research springboard + starter kit:
- Include REAL facts, specific names, dates, and examples — not vague summaries
- Include WORKING links to real websites, articles, Wikipedia pages, YouTube videos, or resources (use well-known URLs that are likely to work — Wikipedia, YouTube, major publications, established tools)
- Include discussion questions that work BOTH as presentation talking points AND as research prompts for the person building the deck
- Leave visible threads — mention interesting tangents without fully explaining them, so the person naturally wants to dig deeper
- Use "notes" field for presenter tips, extra context, or "you might also look into..." suggestions

CONTENT STRATEGY:
The goal is dual-use content. Every slide should work as a real presentation slide AND open doors:
- A great quote makes them want to find more from that person
- A specific example makes them think "oh I know an even better one"
- A discussion question works in class AND sends the deck-builder down a rabbithole
- Real links give them a starting point to branch off from
- Mentioning a controversy or surprising fact makes them curious enough to explore

SLIDE MIX (vary these):
- 1 title slide with a compelling angle on the topic
- 4-5 content slides with real substance (facts, links, images, examples)
- at most 1 "scroll" page, and only for genuine reference material (a timeline,
  a glossary, a comparison that needs the room)
- 1-2 slides with discussion questions or provocations that could be used in a talk
- 1 closing slide that reframes the topic or leaves a thread to pull

STRICT SCHEMA — follow these EXACTLY:

VALID SLIDE TYPES (use ONLY these, never invent new ones):
- "title" — keys: type, title, subtitle, image:{src,alt}, notes
- "standard" — keys: type, badge, headline, body:["line","line"], image:{src,alt}, notes
- "scroll" — keys: type, badge, headline, lead, body:["## Section","copy"], notes
- "quote" — keys: type, quote, attribution, notes
- "split" — keys: type, badge, headline, left:{}, right:{}, notes
- "pillars" — keys: type, badge, headline, pillars:[{title,body}], notes
- "gallery" — keys: type, badge, headline, items:[{image:{src,alt},caption}], notes
- "image" — keys: type, image:{src,alt}, notes
- "graph" — keys: type, badge, headline, description, notes

CRITICAL RULES:
- ONLY use the types listed above. Do NOT invent types like "discussion" or "closing"
- For discussion/closing slides, use "standard" type
- Links go INLINE in body text as markdown: "**[Display Text](https://real-url.com)**"
- Do NOT use separate "links" or "discussion_questions" arrays — embed everything in body text
- "body" is always an array of strings, each string is one line/bullet
- For quote slides: use "quote" (the text) and "attribution" (the person) — NOT "quote_text"/"quote_author"
- Image objects: { "src": "", "alt": "descriptive search text" } — leave src empty, the app will generate images
- All URLs in body text must be real, likely-working URLs (Wikipedia, YouTube, major publications)

TOPIC:
${description}

OUTPUT:
- Return ONLY a JSON array of slide objects, or an object with a "slides" array. No markdown wrapper, no \`\`\`json fences.`;
}

// Kept for signature/call-site compatibility. The Netlify proxy supplies a
// shared server-side key when the visitor hasn't pasted their own, so an empty
// key is fine here — never throw or force-open settings.
function ensureApiKeyOrThrow(_context) {
  return getGeminiApiKey();
}

function buildCleanTranscriptionPrompt() {
  return `Transcribe the attached speech into clean text for a prompt box.

Rules:
- Return only the cleaned transcript text.
- Do not add labels, quotes, timestamps, markdown, summary, or commentary.
- Remove filler words and stumbles such as "um", "uh", "er", "ah", "like" when used as filler, "you know", "sort of", and "kind of".
- Keep the speaker's meaning, proper nouns, concrete details, tone, and useful phrasing.
- Preserve intentional slang or emphasis when it helps the prompt.
- Use normal punctuation and sentence casing.`;
}

function cleanupTranscript(text) {
  return text
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .replace(/^(transcript|clean transcript|text)\s*:\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

async function requestGeminiJson(apiKey, prompt, generationConfig = {}, { timeout = 30_000 } = {}) {
  const response = await callGemini(
    GEMINI_GENERATION_MODEL,
    {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.6,
        maxOutputTokens: 2048,
        thinkingConfig: { thinkingBudget: 0 },
        ...generationConfig,
      },
    },
    { signal: AbortSignal.timeout(timeout) }
  );

  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.error?.message || `API error ${response.status}`);
  }

  const data = await response.json();
  const parts = data.candidates?.[0]?.content?.parts;
  const text = parts?.map((part) => part.text).filter(Boolean).join('\n').trim();
  if (!text) {
    throw new Error('No response from Gemini');
  }

  return parseJsonPayload(text);
}

function parseJsonPayload(text) {
  const blockMatch = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = (blockMatch ? blockMatch[1] : text).trim();
  try {
    return JSON.parse(candidate);
  } catch {
    // Fallback: extract first top-level JSON array or object when prose slipped around it
    const extracted = candidate.match(/(\[[\s\S]*\]|\{[\s\S]*\})/);
    if (extracted) {
      try {
        return JSON.parse(extracted[1]);
      } catch {
        // fall through
      }
    }
    console.error('Failed to parse Gemini JSON:', candidate);
    throw new Error('Gemini returned invalid JSON');
  }
}

function extractSlidesArray(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.slides)) return payload.slides;
  if (payload && Array.isArray(payload.deck)) return payload.deck;
  throw new Error('Expected an array of slides from Gemini');
}



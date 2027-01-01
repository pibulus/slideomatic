// ═══════════════════════════════════════════════════════════════════════════
// Gemini proxy function
// ═══════════════════════════════════════════════════════════════════════════
//
// Proxies generateContent calls to Google's Gemini API so the SHARED app key
// (process.env.GEMINI_API_KEY) lives server-side and never ships in the client
// bundle. The client posts { model, payload, userKey? }:
//   - userKey present  → use the visitor's own pasted key (their quota, their risk)
//   - userKey absent   → fall back to the app's server-side key (works out of box)
//
// Mirrors the request shape the client used to send directly to Google, so the
// model output is returned verbatim for the existing parsers to consume.
// ═══════════════════════════════════════════════════════════════════════════

import { allowlistCorsHeaders } from './utils/common.js';
import { guardSpend } from './utils/spendGuard.js';

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const ALLOWED_MODELS = new Set([
  'gemini-flash-latest',      // text: voice, decisions, edit, theme
  'gemini-3.1-flash-image',   // image generation (responseModalities:['Image'])
  // legacy/fallback names kept allowed in case an older client or pasted config uses them
  'gemini-flash-lite-latest',
  'gemini-2.5-flash-image',
  'gemini-2.5-flash-lite',
  'gemini-2.5-flash',
]);

const IMAGE_MODELS = new Set(['gemini-3.1-flash-image', 'gemini-2.5-flash-image']);
const UPSTREAM_TIMEOUT_MS = (() => {
  const parsed = Number(process.env.GEMINI_TIMEOUT_MS);
  return Number.isFinite(parsed) && parsed >= 1000 ? parsed : 45_000;
})();
const RETRY_DELAY_MS = (() => {
  const parsed = Number(process.env.GEMINI_RETRY_DELAY_MS);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 600;
})();
const SAFE_RETRY_STATUSES = new Set([429, 503]);
const MAX_UPSTREAM_ATTEMPTS = 2;

function upstreamError(headers, statusCode, message, code, retryable) {
  return {
    statusCode,
    headers,
    body: JSON.stringify({ error: { message, code, retryable } }),
  };
}

function mapUpstreamFailure(headers, status) {
  if (status === 400) {
    return upstreamError(headers, status, 'Gemini rejected the request.', 'INVALID_REQUEST', false);
  }
  if (status === 401 || status === 403) {
    return upstreamError(headers, status, 'Gemini rejected the request or credential.', 'UPSTREAM_AUTH', false);
  }
  if (status === 429) {
    return upstreamError(headers, status, 'Gemini rate limit reached. Try again shortly.', 'RATE_LIMITED', true);
  }
  if (status >= 500) {
    return upstreamError(headers, status, 'Gemini is unavailable right now.', 'UPSTREAM_UNAVAILABLE', true);
  }
  return upstreamError(headers, status, 'Gemini request failed.', 'UPSTREAM_ERROR', false);
}

export async function handler(event) {
  const headers = allowlistCorsHeaders(event.headers || {});

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers };
  }
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: { message: 'Method not allowed' } }) };
  }
  if (event.body && Buffer.byteLength(event.body, 'utf8') > 2 * 1024 * 1024) {
    return { statusCode: 413, headers, body: JSON.stringify({ error: { message: 'Payload too large' } }) };
  }

  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return { statusCode: 400, headers, body: JSON.stringify({ error: { message: 'Invalid JSON' } }) };
  }

  const { model, payload, userKey } = body;
  if (!model || !ALLOWED_MODELS.has(model)) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: { message: 'Unsupported or missing model' } }) };
  }
  if (!payload || typeof payload !== 'object') {
    return { statusCode: 400, headers, body: JSON.stringify({ error: { message: 'Missing payload' } }) };
  }

  // visitor key wins; otherwise the app's server-side key
  const visitorKey = typeof userKey === 'string' && userKey.trim();
  const apiKey = visitorKey || process.env.GEMINI_API_KEY || '';

  // Check API key availability BEFORE consuming a daily spend-budget slot
  if (!apiKey) {
    return {
      statusCode: 503,
      headers,
      body: JSON.stringify({
        error: { message: 'No API key available — add a personal Gemini key in Deck settings (S).' },
      }),
    };
  }

  // Origin check + atomic weighted daily budgets, charged only when the HOUSE key is paying.
  const blocked = await guardSpend(event, headers, !visitorKey, {
    weight: IMAGE_MODELS.has(model) ? 4 : 1,
    operation: 'gemini',
  });
  if (blocked) return blocked;

  // Clamp expensive generation knobs when the shared house key is paying.
  const safePayload = visitorKey ? payload : (() => {
    const cloned = { ...payload };
    const gc = cloned.generationConfig && typeof cloned.generationConfig === 'object'
      ? { ...cloned.generationConfig }
      : {};
    if (gc.candidateCount !== undefined) gc.candidateCount = 1;
    if (typeof gc.maxOutputTokens === 'number') {
      gc.maxOutputTokens = Math.min(8192, Math.max(1, Math.floor(gc.maxOutputTokens)));
    }
    if (gc.thinkingConfig && typeof gc.thinkingConfig === 'object') {
      const tc = { ...gc.thinkingConfig };
      if (typeof tc.thinkingBudget === 'number') {
        tc.thinkingBudget = Math.min(2048, Math.max(0, Math.floor(tc.thinkingBudget)));
      }
      gc.thinkingConfig = tc;
    }
    cloned.generationConfig = gc;
    return cloned;
  })();

  const startedAt = Date.now();
  const deadline = startedAt + UPSTREAM_TIMEOUT_MS;
  let res = null;

  for (let attempt = 0; attempt < MAX_UPSTREAM_ATTEMPTS; attempt += 1) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      return upstreamError(
        headers,
        504,
        'Gemini timed out before answering — check before retrying to avoid a duplicate run.',
        'UPSTREAM_TIMEOUT',
        true
      );
    }
    try {
      res = await fetch(`${GEMINI_BASE}/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(safePayload),
        signal: AbortSignal.timeout(remaining),
      });
    } catch (err) {
      // A thrown fetch after dispatch is ambiguous: the provider may already
      // have accepted the generation. Never auto-replay it.
      const aborted = err?.name === 'TimeoutError' || err?.name === 'AbortError';
      return upstreamError(
        headers,
        aborted ? 504 : 502,
        aborted
          ? 'Gemini timed out before answering — check before retrying to avoid a duplicate run.'
          : 'Could not reach Gemini. The request was not retried automatically to avoid a duplicate run.',
        aborted ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_NETWORK',
        true
      );
    }

    if (res.ok) break;
    if (SAFE_RETRY_STATUSES.has(res.status) && attempt === MAX_UPSTREAM_ATTEMPTS - 1) {
      break;
    }
    if (SAFE_RETRY_STATUSES.has(res.status)) {
      // 429/503 are definitive non-acceptance; retry once within the deadline.
      try {
        await res.body?.cancel?.();
      } catch {
        // ignore body cancel failures
      }
      const wait = Math.min(RETRY_DELAY_MS, Math.max(0, deadline - Date.now() - 50));
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      continue;
    }
    break;
  }

  if (!res) {
    return upstreamError(headers, 502, 'Could not reach Gemini.', 'UPSTREAM_NETWORK', true);
  }

  if (res.ok) {
    try {
      const text = await res.text();
      return { statusCode: res.status, headers, body: text };
    } catch (err) {
      const aborted = err?.name === 'TimeoutError' || err?.name === 'AbortError';
      return upstreamError(
        headers,
        aborted ? 504 : 502,
        aborted
          ? 'Gemini timed out while answering — check before retrying to avoid a duplicate run.'
          : 'Gemini connection dropped while answering — check before retrying.',
        aborted ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_NETWORK',
        true
      );
    }
  }

  console.warn(`[gemini] upstream request failed with status ${res.status}`);
  return mapUpstreamFailure(headers, res.status);
}

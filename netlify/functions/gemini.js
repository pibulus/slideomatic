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

// transient 503/429 backoff so a busy model degrades to a slight delay
async function withRetry(fn, tries = 3, baseMs = 600) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fn();
      if (res.status === 503 || res.status === 429) {
        if (i === tries - 1) return res;
        await new Promise((r) => setTimeout(r, baseMs * 2 ** i));
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (i === tries - 1) throw err;
      await new Promise((r) => setTimeout(r, baseMs * 2 ** i));
    }
  }
  throw lastErr;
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

  // Origin check + daily budgets, charged only when the HOUSE key is paying.
  const blocked = await guardSpend(event, headers, !visitorKey);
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

  try {
    const res = await withRetry(() =>
      fetch(`${GEMINI_BASE}/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(safePayload),
      })
    );
    const text = await res.text();

    // On success, pass Gemini's native JSON straight through to the client parser.
    if (res.ok) {
      return { statusCode: res.status, headers, body: text };
    }

    // On failure Google sometimes returns an HTML error page. The client does
    // response.json().catch(() => null), so raw HTML becomes a silent null and
    // masks the real error. Guarantee a consistent JSON error shape instead.
    let message = text;
    try {
      const parsed = JSON.parse(text);
      const detail = parsed?.error?.message || parsed?.error || text;
      message = typeof detail === 'string' ? detail : JSON.stringify(detail);
    } catch {
      // non-JSON (e.g. HTML) — keep the raw text
      message = text;
    }
    message = String(message).slice(0, 500);
    // Nest under error.message so existing clients that read
    // `error.error?.message` surface the real reason instead of a generic fallback.
    return {
      statusCode: res.status,
      headers,
      body: JSON.stringify({
        error: { message: `Gemini request failed (${res.status}): ${message}` },
      }),
    };
  } catch (err) {
    // Same nested shape as the failure path above so clients reading
    // error.error?.message get a real reason on a 502 too.
    return {
      statusCode: 502,
      headers,
      body: JSON.stringify({ error: { message: 'Proxy failed: ' + String(err?.message || err) } }),
    };
  }
}

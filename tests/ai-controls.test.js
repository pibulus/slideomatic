// Launch-audit findings 17, 18 and 19: honest AI key/audio disclosures, voice
// byte caps, no URL keys, and no ambiguous automatic replays.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const storageMem = new Map();
globalThis.localStorage = {
  getItem: (key) => (storageMem.has(key) ? storageMem.get(key) : null),
  setItem: (key, value) => storageMem.set(key, String(value)),
  removeItem: (key) => storageMem.delete(key),
};
globalThis.window = {
  location: { protocol: 'https:', hostname: 'slideomatic.app', port: '', origin: 'https://slideomatic.app' },
};

const voiceModes = await import('../modules/voice-modes.js');
const { handler: geminiHandler } = await import('../netlify/functions/gemini.js');

async function withEnv(overrides, fn) {
  const saved = {};
  for (const [key, value] of Object.entries(overrides)) {
    saved[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return await fn();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function makeGeminiEvent(body) {
  return {
    httpMethod: 'POST',
    headers: { origin: 'https://slideomatic.app' },
    body: JSON.stringify(body),
  };
}

test('finding 17: disclosures match routing and key is never placed in a URL', () => {
  const deck = read('deck.html');
  assert.ok(!/unlimited/i.test(deck));
  assert.ok(!deck.includes('only talk to Gemini'));
  assert.ok(deck.includes('Saved in this browser. Sent through Slide-o-Matic to Google when used. Provider quotas and charges apply.'));
  assert.ok(deck.includes('ai-billing-source'));
  assert.ok(deck.includes('Remove the key at any time with Clear Key'));

  const voice = read('modules/voice-modes.js');
  assert.ok(!voice.includes('generateContent?key='));
  assert.ok(voice.includes("'x-goog-api-key': keySnapshot"));

  const docs = read('docs/VOICE_TO_SLIDE.md');
  assert.ok(!docs.includes('Not stored anywhere'));
  assert.ok(docs.includes('Provider retention terms apply'));

  const settings = read('modules/settings-modal.js');
  assert.ok(settings.includes('Billing source: personal Gemini key'));
  assert.ok(settings.includes('updateBillingSourceStatus'));
  const panel = read('modules/deck-panel.js');
  assert.ok(panel.includes('Personal key saved in this browser'));
  assert.ok(panel.includes('House quota'));
});

test('finding 18: voice byte cap stops before the 2 MiB request ceiling and retains the take', async () => {
  const tooBig = new Blob([new Uint8Array(voiceModes.MAX_AUDIO_RAW_BYTES + 1)], { type: 'audio/webm' });
  assert.throws(
    () => voiceModes.assertVoiceTakeFits(tooBig),
    (error) => error.code === 'VOICE_TAKE_TOO_LARGE',
  );
  const fits = new Blob([new Uint8Array(voiceModes.MAX_AUDIO_RAW_BYTES)], { type: 'audio/webm' });
  assert.doesNotThrow(() => voiceModes.assertVoiceTakeFits(fits));

  const realFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    return new Response('{}', { status: 200 });
  };
  try {
    await voiceModes.processVoiceToSlide(tooBig);
    assert.equal(fetchCalls, 0, 'oversized take never hits the provider');
    assert.equal(voiceModes.getRetainedVoiceTake(), tooBig);
  } finally {
    globalThis.fetch = realFetch;
  }

  const voice = read('modules/voice-modes.js');
  assert.ok(voice.includes('recordingBytes + event.data.size > MAX_AUDIO_RAW_BYTES'));
  assert.ok(voice.includes('Download take'));
  assert.ok(voice.includes('recordingSizeLimited'));

  // Client-side body guard also catches any oversized non-audio payload.
  storageMem.set(voiceModes.STORAGE_KEY_API, 'test-key');
  globalThis.fetch = async () => {
    fetchCalls += 1;
    return new Response('{}', { status: 200 });
  };
  try {
    await assert.rejects(
      () =>
        voiceModes.callGemini('gemini-flash-latest', {
          inlineData: { data: 'x'.repeat(2 * 1024 * 1024) },
        }),
      (error) => error.code === 'GEMINI_BODY_TOO_LARGE',
    );
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = realFetch;
    storageMem.clear();
  }
});

test('finding 19: client never auto-replays ambiguous proxy failures or falls back on production 404', async () => {
  storageMem.set(voiceModes.STORAGE_KEY_API, 'test-key');
  globalThis.window.location = {
    protocol: 'https:',
    hostname: 'slideomatic.app',
    port: '',
    origin: 'https://slideomatic.app',
  };
  const realFetch = globalThis.fetch;
  try {
    let urls = [];
    globalThis.fetch = async (url) => {
      urls.push(String(url));
      throw new TypeError('network down before response');
    };
    await assert.rejects(
      () => voiceModes.callGemini('gemini-flash-latest', { contents: [] }),
      (error) => error.code === 'PROXY_NETWORK_AMBIGUOUS',
    );
    assert.equal(urls.length, 1, 'no direct replay after ambiguous network error');
    assert.ok(!urls[0].includes('key='));

    urls = [];
    globalThis.fetch = async (url) => {
      urls.push(String(url));
      return new Response(JSON.stringify({ error: { message: 'missing route' } }), { status: 404 });
    };
    const response = await voiceModes.callGemini('gemini-flash-latest', { contents: [] });
    assert.equal(response.status, 404);
    assert.equal(urls.length, 1, 'production 404 does not trigger direct mode');
    assert.ok(!urls[0].includes('key='));
  } finally {
    globalThis.fetch = realFetch;
    storageMem.clear();
  }
});

test('finding 19: configured static hosting uses header key for direct mode', async () => {
  storageMem.set(voiceModes.STORAGE_KEY_API, 'test-key');
  globalThis.window.location = {
    protocol: 'http:',
    hostname: 'localhost',
    port: '3000',
    origin: 'http://localhost:3000',
  };
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url: String(url), opts });
    if (calls.length === 1) return new Response('no function', { status: 404 });
    return new Response(JSON.stringify({ candidates: [] }), { status: 200 });
  };
  try {
    const response = await voiceModes.callGemini('gemini-flash-latest', { contents: [] });
    assert.equal(response.status, 200);
    assert.equal(calls.length, 2);
    const proxyBody = JSON.parse(calls[0].opts.body);
    assert.equal(proxyBody.userKey, 'test-key');
    assert.ok(calls[1].url.startsWith('https://generativelanguage.googleapis.com/'));
    assert.ok(!calls[1].url.includes('key='), 'direct key stays in header');
    assert.equal(calls[1].opts.headers['x-goog-api-key'], 'test-key');
  } finally {
    globalThis.fetch = realFetch;
    storageMem.clear();
    globalThis.window.location = {
      protocol: 'https:',
      hostname: 'slideomatic.app',
      port: '',
      origin: 'https://slideomatic.app',
    };
  }
});

test('finding 19: server never retries ambiguous network errors and returns typed redacted errors', async () => {
  const realFetch = globalThis.fetch;
  const body = {
    model: 'gemini-flash-latest',
    payload: { contents: [{ parts: [{ text: 'hi' }] }] },
    userKey: 'visitor-test-key',
  };
  try {
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      throw new TypeError('SECRET upstream socket detail');
    };
    const networkRes = await geminiHandler(makeGeminiEvent(body));
    assert.equal(calls, 1, 'ambiguous throw is not retried');
    assert.equal(networkRes.statusCode, 502);
    const networkParsed = JSON.parse(networkRes.body);
    assert.equal(networkParsed.error.code, 'UPSTREAM_NETWORK');
    assert.ok(!networkRes.body.includes('SECRET upstream socket detail'));

    calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      throw new DOMException('timed out', 'TimeoutError');
    };
    const timeoutRes = await geminiHandler(makeGeminiEvent(body));
    assert.equal(calls, 1, 'timeout is not retried');
    assert.equal(timeoutRes.statusCode, 504);
    assert.equal(JSON.parse(timeoutRes.body).error.code, 'UPSTREAM_TIMEOUT');

    calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      return new Response('<html>SECRET UPSTREAM PAGE</html>', { status: 500 });
    };
    const upstreamRes = await geminiHandler(makeGeminiEvent(body));
    assert.equal(calls, 1, '500 is not blindly retried');
    assert.equal(upstreamRes.statusCode, 500);
    const upstreamParsed = JSON.parse(upstreamRes.body);
    assert.equal(upstreamParsed.error.code, 'UPSTREAM_UNAVAILABLE');
    assert.ok(!upstreamRes.body.includes('SECRET UPSTREAM PAGE'));

    await withEnv({ GEMINI_RETRY_DELAY_MS: '1' }, async () => {
      calls = 0;
      globalThis.fetch = async () => {
        calls += 1;
        if (calls === 1) return new Response('busy', { status: 503 });
        return new Response(JSON.stringify({ candidates: [] }), { status: 200 });
      };
      const retryRes = await geminiHandler(makeGeminiEvent(body));
      assert.equal(retryRes.statusCode, 200);
      assert.equal(calls, 2);
    });
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('spend weights are wired into both proxy handlers', () => {
  const gemini = read('netlify/functions/gemini.js');
  assert.ok(gemini.includes("weight: IMAGE_MODELS.has(model) ? 4 : 1"));
  assert.ok(gemini.includes("operation: 'gemini'"));
  const search = read('netlify/functions/image-search.js');
  assert.ok(search.includes('weight: activeProviders.length'));
  assert.ok(search.includes("operation: 'image-search'"));
  assert.ok(search.includes('AbortSignal.timeout(PROVIDER_TIMEOUT_MS)'));
  assert.ok(search.includes("code: 'SEARCH_UPSTREAM_FAILED'"));
});

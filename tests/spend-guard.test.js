// Launch-audit finding 06: atomic weighted spend reservations, fail-closed
// accounting outages and an operator stop switch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { guardSpend } from '../netlify/functions/utils/spendGuard.js';

function makeCasStore() {
  let entry = null;
  let etagCounter = 0;
  let getCalls = 0;
  return {
    get calls() {
      return getCalls;
    },
    get entry() {
      return entry;
    },
    async getWithMetadata(key, opts = {}) {
      getCalls += 1;
      void key;
      void opts;
      return entry
        ? { data: entry.value, metadata: entry.metadata || {}, etag: entry.etag }
        : null;
    },
    async set(key, value, opts = {}) {
      await new Promise((resolve) => setTimeout(resolve, 1));
      void key;
      if (opts.onlyIfNew && entry) return { modified: false };
      if (opts.onlyIfMatch && (!entry || entry.etag !== opts.onlyIfMatch)) {
        return { modified: false };
      }
      etagCounter += 1;
      entry = { value, metadata: opts.metadata || {}, etag: `e${etagCounter}` };
      return { modified: true, etag: entry.etag };
    },
  };
}

function makeEvent(extraHeaders = {}) {
  return {
    httpMethod: 'POST',
    headers: {
      origin: 'https://slideomatic.app',
      'x-nf-client-connection-ip': '203.0.113.9',
      ...extraHeaders,
    },
    body: '{}',
  };
}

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

test('finding 06: concurrent house requests cannot exceed weighted UTC reservations', async () => {
  await withEnv(
    {
      AI_DAILY_LIMIT_PER_IP: '5',
      AI_DAILY_LIMIT_PASSPORT: '5',
      AI_DAILY_LIMIT_GLOBAL: '1000',
      AI_HOUSE_DISABLED: undefined,
      AI_KILL_SWITCH: undefined,
      AI_HOUSE_KILL_SWITCH: undefined,
    },
    async () => {
      const store = makeCasStore();
      const deps = { getStore: () => store, connectLambda: () => {} };
      const results = await Promise.all(
        Array.from({ length: 20 }, () => guardSpend(makeEvent(), {}, true, deps)),
      );
      const allowed = results.filter((result) => result === null);
      const blocked = results.filter(Boolean);
      assert.equal(allowed.length, 5);
      assert.equal(blocked.length, 15);
      assert.ok(blocked.every((response) => response.statusCode === 429));
      const ledger = JSON.parse(store.entry.value);
      assert.equal(ledger.ip['203.0.113.9'], 5);
      assert.equal(ledger.global, 5);
      assert.ok(store.calls > 20, 'CAS retries re-read the ledger');
    },
  );
});

test('finding 06: weighted operations reserve whole units and fail when they exceed the cap', async () => {
  await withEnv(
    {
      AI_DAILY_LIMIT_PER_IP: '5',
      AI_DAILY_LIMIT_PASSPORT: '5',
      AI_DAILY_LIMIT_GLOBAL: '1000',
      AI_HOUSE_DISABLED: undefined,
    },
    async () => {
      const store = makeCasStore();
      const deps = { getStore: () => store, connectLambda: () => {} };
      const first = await guardSpend(makeEvent(), {}, true, { ...deps, weight: 3 });
      assert.equal(first, null);
      const second = await guardSpend(makeEvent(), {}, true, { ...deps, weight: 3 });
      assert.equal(second.statusCode, 429);
      const ledger = JSON.parse(store.entry.value);
      assert.equal(ledger.ip['203.0.113.9'], 3);
      assert.equal(ledger.global, 3);
    },
  );
});

test('finding 06: accounting outages fail closed with retryable 503 and BYO skips budgets', async () => {
  await withEnv(
    { AI_DAILY_LIMIT_PER_IP: '5', AI_DAILY_LIMIT_GLOBAL: '1000', AI_HOUSE_DISABLED: undefined },
    async () => {
      const outageStore = {
        async getWithMetadata() {
          throw new Error('blob store down');
        },
      };
      const deps = { getStore: () => outageStore, connectLambda: () => {} };
      const blocked = await guardSpend(makeEvent(), {}, true, deps);
      assert.equal(blocked.statusCode, 503);
      assert.equal(blocked.headers['Retry-After'], '2');
      const parsed = JSON.parse(blocked.body);
      assert.equal(parsed.code, 'SPEND_GUARD_UNAVAILABLE');
      assert.equal(parsed.retryable, true);

      let called = 0;
      const bypass = await guardSpend(makeEvent(), {}, false, {
        getStore: () => {
          called += 1;
          return outageStore;
        },
      });
      assert.equal(bypass, null);
      assert.equal(called, 0);
    },
  );
});

test('finding 06: operator stop switch refuses house work before accounting', async () => {
  await withEnv({ AI_HOUSE_DISABLED: 'true' }, async () => {
    let storeCalls = 0;
    const res = await guardSpend(makeEvent(), {}, true, {
      getStore: () => {
        storeCalls += 1;
        return makeCasStore();
      },
    });
    assert.equal(res.statusCode, 503);
    const parsed = JSON.parse(res.body);
    assert.equal(parsed.code, 'HOUSE_AI_PAUSED');
    assert.equal(storeCalls, 0);
  });
});

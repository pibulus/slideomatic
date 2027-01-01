// Launch-audit finding 27: bounded, resumable cleanup sweep with reference
// checks, fresh metadata recheck, quarantine and error reporting.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handler as cleanupHandler } from '../netlify/functions/cleanup-shares.js';
import { STORE_NAMES, TTL } from '../netlify/functions/utils/common.js';

const DAY = 24 * 60 * 60 * 1000;

function createPaginatedStores({ pageSize = 2 } = {}) {
  const stores = new Map();

  function getStore(name) {
    if (!stores.has(name)) {
      const items = new Map();
      const store = {
        items,
        failDeleteKeys: new Set(),
        async get(key, opts = {}) {
          const entry = items.get(key);
          if (!entry) return null;
          if (opts.type === 'json' && typeof entry.value === 'string') {
            return JSON.parse(entry.value);
          }
          return entry.value;
        },
        async getWithMetadata(key, opts = {}) {
          const entry = items.get(key);
          if (!entry) return null;
          const data = opts.type === 'json' && typeof entry.value === 'string'
            ? JSON.parse(entry.value)
            : entry.value;
          return { data, metadata: entry.metadata || {} };
        },
        async getMetadata(key) {
          const entry = items.get(key);
          if (!entry) return null;
          return { metadata: entry.metadata || {} };
        },
        async set(key, value, opts = {}) {
          items.set(key, { value, metadata: opts.metadata || {} });
          return { modified: true };
        },
        async delete(key) {
          if (store.failDeleteKeys.has(key)) {
            throw new Error(`delete failed for ${key}`);
          }
          items.delete(key);
          return true;
        },
        list(opts = {}) {
          const blobs = Array.from(items.entries())
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([key]) => ({ key }));
          if (opts.paginate) {
            return {
              async *[Symbol.asyncIterator]() {
                for (let i = 0; i < blobs.length; i += pageSize) {
                  yield { blobs: blobs.slice(i, i + pageSize), directories: [] };
                }
              },
            };
          }
          return Promise.resolve({ blobs, directories: [] });
        },
      };
      stores.set(name, store);
    }
    return stores.get(name);
  }

  return { getStore, stores };
}

function seedShare(store, key, metadata, record = { slides: [], meta: {} }) {
  store.items.set(key, { value: JSON.stringify(record), metadata });
}

function seedAsset(store, key, metadata) {
  store.items.set(key, { value: new Uint8Array([1, 2, 3]), metadata });
}

test('finding 27: paginated sweep pauses at page budget and resumes from checkpoint', async () => {
  const factory = createPaginatedStores({ pageSize: 2 });
  const now = Date.now();
  const sharesStore = factory.getStore(STORE_NAMES.SHARES);
  const assetsStore = factory.getStore(STORE_NAMES.ASSETS);
  const indexStore = factory.getStore(STORE_NAMES.ASSET_HASHES);
  for (let i = 0; i < 5; i += 1) {
    seedShare(sharesStore, `share-${i}`, {
      createdAt: now - 120 * DAY,
      expiresAt: now - 2 * DAY,
      bytes: 100,
    });
  }
  for (let i = 0; i < 3; i += 1) {
    seedAsset(assetsStore, `asset-${i}`, {
      createdAt: now - 130 * DAY,
      expiresAt: now - 3 * DAY,
      bytes: 50,
      hash: `hash-${i}`,
    });
    indexStore.items.set(`hash:hash-${i}`, { value: `asset-${i}`, metadata: {} });
  }

  const deps = { getStore: factory.getStore, connectLambda: () => {}, maxPages: 1, timeBudgetMs: 5000 };
  let completed = false;
  let runs = 0;
  let firstSummary = null;
  const summaries = [];
  while (!completed && runs < 12) {
    const res = await cleanupHandler({}, deps);
    assert.equal(res.statusCode, 200);
    const summary = JSON.parse(res.body);
    summaries.push(summary);
    if (!firstSummary) firstSummary = summary;
    completed = summary.complete;
    runs += 1;
  }
  assert.equal(completed, true, `sweep should complete across runs (ran ${runs})`);
  assert.equal(firstSummary.complete, false);
  assert.equal(firstSummary.resumeRequired, true);
  assert.equal(firstSummary.sharesDeleted, 2, 'first bounded run deletes one page only');
  assert.equal(firstSummary.assetsDeleted, 0, 'asset sweep waits for share sweep completion');
  assert.ok(firstSummary.cursors.shareCursor);
  assert.equal(sharesStore.items.size, 0);
  assert.equal(assetsStore.items.size, 0);
  assert.equal(indexStore.items.size, 0, 'hash index entries removed with assets');
  const finalSummary = summaries[summaries.length - 1];
  assert.equal(finalSummary.cursors.shareCursor, '');
  assert.equal(finalSummary.cursors.assetCursor, '');

  const checkpointStore = factory.stores.get('cleanup-state');
  const checkpoint = JSON.parse(checkpointStore.items.get('sweep').value);
  assert.equal(checkpoint.shareCursor, '');
  assert.equal(checkpoint.assetCursor, '');
});

test('finding 27: live references, fresh recheck, quarantine and errors are handled', async () => {
  const factory = createPaginatedStores({ pageSize: 10 });
  const now = Date.now();
  const sharesStore = factory.getStore(STORE_NAMES.SHARES);
  const assetsStore = factory.getStore(STORE_NAMES.ASSETS);
  const indexStore = factory.getStore(STORE_NAMES.ASSET_HASHES);
  const futureExpiry = now + 5 * DAY;

  seedShare(sharesStore, 'active', { permanent: true }, { slides: [], meta: {}, assets: ['asset-keep'] });
  seedShare(sharesStore, 'future', { expiresAt: futureExpiry, createdAt: now }, { slides: [], meta: {} });
  seedShare(sharesStore, 'undatable-share', {}, { slides: [], meta: {} });
  seedShare(
    sharesStore,
    'refreshed',
    { expiresAt: now - 1000, createdAt: now - 120 * DAY },
    { slides: [], meta: {} },
  );
  const realGetWithMetadata = sharesStore.getWithMetadata.bind(sharesStore);
  sharesStore.getWithMetadata = async (key, opts = {}) => {
    if (key === 'refreshed') {
      return {
        data: { slides: [], meta: {} },
        metadata: { expiresAt: now + TTL.SHARE_MS, createdAt: now - 120 * DAY },
      };
    }
    return realGetWithMetadata(key, opts);
  };

  seedAsset(assetsStore, 'asset-keep', { expiresAt: now - 1000, hash: 'hk', bytes: 50 });
  seedAsset(assetsStore, 'asset-orphan', { expiresAt: now - 1000, hash: 'ho', bytes: 50 });
  seedAsset(assetsStore, 'asset-staged', {
    expiresAt: now - 1000,
    leaseExpiresAt: now - 1000,
    pendingPublication: 'pub-1',
    hash: 'hs',
    bytes: 50,
  });
  seedAsset(assetsStore, 'asset-undatable', { bytes: 10 });
  seedAsset(assetsStore, 'asset-boom', { expiresAt: now - 1000, hash: 'hb', bytes: 25 });
  assetsStore.failDeleteKeys.add('asset-boom');
  for (const [key, hash] of [
    ['asset-keep', 'hk'],
    ['asset-orphan', 'ho'],
    ['asset-staged', 'hs'],
    ['asset-boom', 'hb'],
  ]) {
    indexStore.items.set(`hash:${hash}`, { value: key, metadata: {} });
  }

  const deps = { getStore: factory.getStore, connectLambda: () => {}, maxPages: 10, timeBudgetMs: 5000 };
  const res = await cleanupHandler({}, deps);
  assert.equal(res.statusCode, 200);
  const summary = JSON.parse(res.body);

  assert.equal(summary.sharesScanned, 4);
  assert.equal(summary.sharesDeleted, 0, 'nothing expired without a fresh recheck confirming it');
  assert.equal(summary.sharesUndatable, 1);
  assert.equal(summary.oldestRemainingExpiresAt, new Date(futureExpiry).toISOString());
  assert.ok(summary.complete);

  assert.ok(sharesStore.items.has('active'));
  assert.ok(sharesStore.items.has('future'));
  assert.ok(sharesStore.items.has('refreshed'), 'fresh metadata prevented stale deletion');
  assert.ok(sharesStore.items.has('undatable-share'), 'undatable share retained for review');

  assert.ok(assetsStore.items.has('asset-keep'), 'live-share asset retained');
  assert.equal(summary.assetsKeptReferenced, 1);
  assert.equal(assetsStore.items.has('asset-orphan'), false, 'unreferenced expired asset deleted');
  assert.equal(assetsStore.items.has('asset-staged'), false, 'uncommitted lease expired asset deleted');
  assert.ok(assetsStore.items.has('asset-undatable'));
  assert.ok(assetsStore.items.has('asset-boom'), 'failed delete reported, not silently dropped');
  assert.equal(summary.assetsUndatable, 1);
  assert.ok(summary.quarantined >= 2);
  assert.ok(summary.errors.some((entry) => entry.includes('asset-boom')));

  const quarantineStore = factory.stores.get('cleanup-quarantine');
  assert.ok(quarantineStore.items.has('share:undatable-share'));
  assert.ok(quarantineStore.items.has('asset:asset-undatable'));
  const quarantinedShare = JSON.parse(quarantineStore.items.get('share:undatable-share').value);
  assert.equal(quarantinedShare.reason, 'undatable');

  assert.equal(indexStore.items.has('hash:ho'), false, 'deleted asset hash index removed');
  assert.ok(indexStore.items.has('hash:hk'), 'referenced asset index preserved');
  assert.ok(indexStore.items.has('hash:hb'), 'failed delete index preserved');
});

// Launch-audit findings 14, 15, 16, 22 and 23: hosted sharing lifecycle.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  handleShareEvent,
  collectShareImageInventory,
} from '../netlify/functions/share.js';
import { STORE_NAMES, TTL } from '../netlify/functions/utils/common.js';

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const TINY_PNG_BUFFER = Buffer.from(TINY_PNG_BASE64, 'base64');

function createStores({ pageSize = 1000 } = {}) {
  const stores = new Map();
  const accessCounts = new Map();
  const calls = new Map();

  function bumpCall(name, method) {
    if (!calls.has(name)) calls.set(name, {});
    const map = calls.get(name);
    map[method] = (map[method] || 0) + 1;
  }

  function getStore(name) {
    accessCounts.set(name, (accessCounts.get(name) || 0) + 1);
    if (!stores.has(name)) {
      const items = new Map();
      const store = {
        items,
        async get(key, opts = {}) {
          bumpCall(name, 'get');
          const entry = items.get(key);
          if (!entry) return null;
          if (opts.type === 'json' && typeof entry.value === 'string') {
            return JSON.parse(entry.value);
          }
          return entry.value;
        },
        async getWithMetadata(key, opts = {}) {
          bumpCall(name, 'getWithMetadata');
          const entry = items.get(key);
          if (!entry) return null;
          const data = opts.type === 'json' && typeof entry.value === 'string'
            ? JSON.parse(entry.value)
            : entry.value;
          return { data, metadata: entry.metadata || {} };
        },
        async getMetadata(key) {
          bumpCall(name, 'getMetadata');
          const entry = items.get(key);
          if (!entry) return null;
          return { etag: '1', metadata: entry.metadata || {} };
        },
        async set(key, value, opts = {}) {
          bumpCall(name, 'set');
          if (opts.onlyIfNew && items.has(key)) {
            return { modified: false };
          }
          items.set(key, { value, metadata: opts.metadata || {} });
          return { modified: true };
        },
        async delete(key) {
          bumpCall(name, 'delete');
          items.delete(key);
          return true;
        },
        list(opts = {}) {
          bumpCall(name, 'list');
          const blobs = Array.from(items.entries())
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([key, entry]) => ({ key, metadata: entry.metadata || {} }));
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

  return { getStore, stores, calls, accessCounts };
}

function postEvent(body) {
  return {
    httpMethod: 'POST',
    headers: { host: 'slideomatic.app', 'x-forwarded-proto': 'https' },
    body: JSON.stringify(body),
  };
}

function makeUniquePngDataUrl(index) {
  const buffer = Buffer.concat([TINY_PNG_BUFFER, Buffer.from(`-${index}`)]);
  return `data:image/png;base64,${buffer.toString('base64')}`;
}

test('finding 14: generated share writes are create-only and retry on a competing insertion', async () => {
  const factory = createStores();
  const baseGetStore = factory.getStore;
  let collidedKey = '';
  let firstGeneratedSet = true;
  const deps = {
    connectLambda: () => {},
    getStore(name) {
      const store = baseGetStore(name);
      if (name !== STORE_NAMES.SHARES) return store;
      return {
        ...store,
        async set(key, value, opts = {}) {
          if (firstGeneratedSet && opts.onlyIfNew) {
            firstGeneratedSet = false;
            collidedKey = key;
            store.items.set(key, {
              value: JSON.stringify({ competitor: true }),
              metadata: { competitor: true },
            });
            return { modified: false };
          }
          return store.set(key, value, opts);
        },
      };
    },
  };

  const res = await handleShareEvent(
    postEvent({ slides: [{ type: 'title', headline: 'Slug race' }], meta: { title: 'Slug race' } }),
    deps,
  );
  assert.equal(res.statusCode, 200);
  const created = JSON.parse(res.body);
  assert.notEqual(created.id, collidedKey, 'must allocate a fresh slug after collision');
  const shareStore = factory.stores.get(STORE_NAMES.SHARES);
  assert.equal(shareStore.items.size, 2);
  assert.equal(JSON.parse(shareStore.items.get(collidedKey).value).competitor, true, 'competitor preserved');
  const stored = JSON.parse(shareStore.items.get(created.id).value);
  assert.equal(stored.slides[0].headline, 'Slug race');
});

test('finding 14: exhausted generated slug attempts fail explicitly', async () => {
  const factory = createStores();
  const baseGetStore = factory.getStore;
  let generatedSetAttempts = 0;
  const deps = {
    connectLambda: () => {},
    getStore(name) {
      const store = baseGetStore(name);
      if (name !== STORE_NAMES.SHARES) return store;
      return {
        ...store,
        async set(key, value, opts = {}) {
          if (opts.onlyIfNew) {
            generatedSetAttempts += 1;
            return { modified: false };
          }
          return store.set(key, value, opts);
        },
      };
    },
  };
  const res = await handleShareEvent(
    postEvent({ slides: [{ type: 'title', headline: 'No slug' }] }),
    deps,
  );
  assert.equal(res.statusCode, 503);
  assert.ok(generatedSetAttempts >= 2 && generatedSetAttempts <= 5);
  assert.equal(factory.stores.get(STORE_NAMES.SHARES).items.size, 0);
});

test('finding 15: failed publication rolls back staged assets; reused images remain', async () => {
  const factory = createStores();
  const baseGetStore = factory.getStore;
  let failShareWrite = true;
  const deps = {
    connectLambda: () => {},
    getStore(name) {
      const store = baseGetStore(name);
      if (name !== STORE_NAMES.SHARES) return store;
      return {
        ...store,
        async set(key, value, opts = {}) {
          if (failShareWrite && opts.onlyIfNew) {
            throw new Error('share store rejected write');
          }
          return store.set(key, value, opts);
        },
      };
    },
  };
  const imageSlide = {
    slides: [{ type: 'image', image: { src: `data:image/png;base64,${TINY_PNG_BASE64}`, alt: 'dot' } }],
  };
  const failed = await handleShareEvent(postEvent(imageSlide), deps);
  assert.equal(failed.statusCode, 500);
  const assetStore = factory.stores.get(STORE_NAMES.ASSETS);
  assert.equal(assetStore.items.size, 0, 'staged asset rolled back when publication fails');

  failShareWrite = false;
  const published = await handleShareEvent(postEvent(imageSlide), deps);
  assert.equal(published.statusCode, 200);
  assert.equal(assetStore.items.size, 1);
  const [assetId, entry] = Array.from(assetStore.items.entries())[0];
  assert.equal(entry.metadata.pendingPublication, undefined, 'finalized after commit');
  assert.equal(entry.metadata.leaseExpiresAt, undefined);
  assert.equal(entry.metadata.permanent, false);
  assert.ok(entry.metadata.expiresAt > Date.now());
  const indexed = factory.stores.get(STORE_NAMES.ASSET_HASHES).items.get(`hash:${entry.metadata.hash}`);
  assert.equal(indexed.value, assetId);

  // A failed second publication reusing the same image must not delete it.
  failShareWrite = true;
  const failedAgain = await handleShareEvent(postEvent(imageSlide), deps);
  assert.equal(failedAgain.statusCode, 500);
  assert.equal(assetStore.items.size, 1, 'reused committed asset remains');
  assert.ok(assetStore.items.has(assetId));
});

test('finding 16: rolling expiry refreshes on metadata and full views, then expires', async () => {
  const factory = createStores();
  const deps = { connectLambda: () => {}, getStore: factory.getStore };
  const realNow = Date.now;
  let clock = 1_700_000_000_000;
  const DAY = 24 * 60 * 60 * 1000;
  Date.now = () => clock;
  try {
    const post = await handleShareEvent(
      postEvent({ slides: [{ type: 'title', headline: 'Rolling' }], meta: { title: 'Rolling' } }),
      deps,
    );
    assert.equal(post.statusCode, 200);
    const created = JSON.parse(post.body);
    assert.equal(created.expiresAt, clock + TTL.SHARE_MS);
    const shareStore = factory.stores.get(STORE_NAMES.SHARES);
    const id = created.id;

    clock += 44 * DAY;
    const metaView = await handleShareEvent(
      { httpMethod: 'GET', headers: { host: 'slideomatic.app' }, queryStringParameters: { id, meta: '1' } },
      deps,
    );
    assert.equal(metaView.statusCode, 200);
    assert.equal(shareStore.items.get(id).metadata.expiresAt, clock + TTL.SHARE_MS);

    clock += 1 * DAY;
    const fullView = await handleShareEvent(
      { httpMethod: 'GET', headers: { host: 'slideomatic.app' }, queryStringParameters: { id } },
      deps,
    );
    assert.equal(fullView.statusCode, 200);
    assert.equal(shareStore.items.get(id).metadata.expiresAt, clock + TTL.SHARE_MS);

    clock = shareStore.items.get(id).metadata.expiresAt + 1;
    const expired = await handleShareEvent(
      { httpMethod: 'GET', headers: { host: 'slideomatic.app' }, queryStringParameters: { id } },
      deps,
    );
    assert.equal(expired.statusCode, 404);
    assert.equal(JSON.parse(expired.body).expired, true);
  } finally {
    Date.now = realNow;
  }
});

test('finding 16: asset renewal failure is flagged and retried on the next view', async () => {
  const factory = createStores();
  const deps = { connectLambda: () => {}, getStore: factory.getStore };
  const realNow = Date.now;
  let clock = 1_700_000_000_000;
  const DAY = 24 * 60 * 60 * 1000;
  Date.now = () => clock;
  try {
    const post = await handleShareEvent(
      postEvent({
        slides: [{ type: 'image', image: { src: `data:image/png;base64,${TINY_PNG_BASE64}` } }],
      }),
      deps,
    );
    assert.equal(post.statusCode, 200);
    const id = JSON.parse(post.body).id;
    const shareStore = factory.stores.get(STORE_NAMES.SHARES);
    const assetStore = factory.stores.get(STORE_NAMES.ASSETS);
    const assetId = JSON.parse(shareStore.items.get(id).value).assets[0];

    const realAssetSet = assetStore.set.bind(assetStore);
    let failRenewalOnce = true;
    assetStore.set = async (key, value, opts = {}) => {
      if (failRenewalOnce && key === assetId) {
        failRenewalOnce = false;
        throw new Error('asset store write failed');
      }
      return realAssetSet(key, value, opts);
    };

    clock += 44 * DAY;
    const view1 = await handleShareEvent(
      { httpMethod: 'GET', headers: { host: 'slideomatic.app' }, queryStringParameters: { id } },
      deps,
    );
    assert.equal(view1.statusCode, 200);
    assert.equal(shareStore.items.get(id).metadata.assetRenewalPending, true);

    const view2 = await handleShareEvent(
      { httpMethod: 'GET', headers: { host: 'slideomatic.app' }, queryStringParameters: { id } },
      deps,
    );
    assert.equal(view2.statusCode, 200);
    assert.equal(shareStore.items.get(id).metadata.assetRenewalPending, undefined);
  } finally {
    Date.now = realNow;
  }
});

test('finding 22: image inventory covers frames/layers and rejects 61 unique before writes', async () => {
  const inventory = collectShareImageInventory([
    {
      frames: [
        { image: { src: `data:image/png;base64,${TINY_PNG_BASE64}` } },
        { layers: [{ image: { src: `data:image/png;base64,${TINY_PNG_BASE64}` } }] },
      ],
    },
    { layers: [{ image: { src: makeUniquePngDataUrl('other') } }] },
  ]);
  assert.equal(inventory.refCount, 3);
  assert.equal(inventory.uniqueCount, 2, 'duplicate across frames/layers consumes one slot');

  const factory = createStores();
  const deps = { connectLambda: () => {}, getStore: factory.getStore };
  const slides = Array.from({ length: 61 }, (_, index) => ({
    type: 'image',
    image: { src: makeUniquePngDataUrl(index), alt: `image ${index}` },
  }));
  const rejected = await handleShareEvent(postEvent({ slides }), deps);
  assert.equal(rejected.statusCode, 400);
  const rejectedBody = JSON.parse(rejected.body);
  assert.equal(rejectedBody.imageLimitExceeded, true);
  assert.equal(rejectedBody.uniqueImages, 61);
  assert.equal(rejectedBody.maxImages, 60);
  assert.equal(factory.stores.get(STORE_NAMES.ASSETS)?.items?.size ?? 0, 0, 'no asset writes on rejection');

  // Repeated references of two unique images are accepted and tracked once each.
  const repeated = [];
  for (let i = 0; i < 80; i += 1) {
    repeated.push({ type: 'image', image: { src: makeUniquePngDataUrl(i % 2) } });
  }
  const accepted = await handleShareEvent(postEvent({ slides: repeated }), deps);
  assert.equal(accepted.statusCode, 200);
  const acceptedBody = JSON.parse(accepted.body);
  assert.equal(acceptedBody.optimization.imageCount, 80);
  const shareStore = factory.stores.get(STORE_NAMES.SHARES);
  const record = JSON.parse(shareStore.items.get(acceptedBody.id).value);
  assert.equal(record.assets.length, 2);
  assert.equal(factory.stores.get(STORE_NAMES.ASSETS).items.size, 2);
});

test('finding 23: text share makes zero asset-store calls; one image avoids global listing', async () => {
  const factory = createStores();
  const deps = { connectLambda: () => {}, getStore: factory.getStore };
  const textRes = await handleShareEvent(
    postEvent({ slides: [{ type: 'title', headline: 'Just text' }], meta: { title: 'Just text' } }),
    deps,
  );
  assert.equal(textRes.statusCode, 200);
  assert.equal(factory.accessCounts.get(STORE_NAMES.ASSETS) || 0, 0);
  assert.equal(factory.accessCounts.get(STORE_NAMES.ASSET_HASHES) || 0, 0);

  // Simulate a large unrelated asset inventory: operations stay bounded and
  // never call list() to discover it.
  const assetStore = factory.getStore(STORE_NAMES.ASSETS);
  for (let i = 0; i < 400; i += 1) {
    assetStore.items.set(`legacy-${i}`, {
      value: new Uint8Array([1, 2, 3]),
      metadata: { hash: `oldhash-${i}`, bytes: 3, createdAt: Date.now() - 1000 },
    });
  }
  const oneImage = await handleShareEvent(
    postEvent({
      slides: [{ type: 'image', image: { src: `data:image/png;base64,${TINY_PNG_BASE64}` } }],
    }),
    deps,
  );
  assert.equal(oneImage.statusCode, 200);
  const assetCalls = factory.calls.get(STORE_NAMES.ASSETS) || {};
  assert.equal(assetCalls.list || 0, 0, 'no whole-store scan');
  assert.ok((assetCalls.getMetadata || 0) <= 5);
  assert.ok((assetCalls.set || 0) <= 3);
});

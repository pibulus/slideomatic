// Launch-audit finding 10: one portable serializer/parser preserves title
// overrides, explicit autolink rules (including false), theme and notes across
// export, paste/import, hosted share and fallback envelopes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createPortableDeck,
  extractAutoLinksSpec,
  parsePortableDeck,
} from '../modules/deck-portable.js';
import { handleShareEvent } from '../netlify/functions/share.js';
import { STORE_NAMES } from '../netlify/functions/utils/common.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const slides = [
  { type: 'title', headline: 'Original title', notes: 'speaker notes stay' },
  {
    type: 'split',
    frames: [{ type: 'standard', headline: 'Frame' }],
  },
];

function createMemoryStores() {
  const stores = new Map();
  function getStore(name) {
    if (!stores.has(name)) {
      const items = new Map();
      stores.set(name, {
        items,
        async get(key) {
          const entry = items.get(key);
          return entry ? entry.value : null;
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
          return entry ? { metadata: entry.metadata || {} } : null;
        },
        async set(key, value, opts = {}) {
          items.set(key, { value, metadata: opts.metadata || {} });
        },
        async delete(key) {
          items.delete(key);
        },
        async list() {
          return {
            blobs: Array.from(items.entries(), ([key, entry]) => ({
              key,
              metadata: entry.metadata || {},
            })),
          };
        },
      });
    }
    return stores.get(name);
  }
  return { getStore, stores };
}

test('finding 10: portable serializer/parser round-trips explicit flags and metadata', () => {
  const cases = [
    { name: 'Disabled links', customName: true, autolinks: false },
    { name: 'Default links', customName: true, autolinks: true },
    {
      name: 'Custom links',
      customName: true,
      autolinks: [{ term: 'Slideomatic', url: 'https://slideomatic.app' }],
    },
    { name: 'Derived title', customName: false, autolinks: undefined },
  ];
  for (const entry of cases) {
    const payload = createPortableDeck({
      slides,
      theme: { accentColor: '#ff6688' },
      name: entry.name,
      customName: entry.customName,
      autolinks: entry.autolinks,
      exportedAt: 1234,
    });
    assert.equal(payload.format, 'slideomatic/v1');
    assert.equal(payload.version, 1);
    if (entry.autolinks === undefined) {
      assert.equal('autolinks' in payload, false);
    } else {
      assert.deepEqual(payload.autolinks, entry.autolinks);
    }
    const parsed = parsePortableDeck(JSON.stringify(payload));
    assert.equal(parsed.meta.name, entry.name);
    assert.equal(parsed.meta.customName, entry.customName);
    assert.deepEqual(parsed.theme, { accentColor: '#ff6688' });
    assert.equal(parsed.slides[0].notes, 'speaker notes stay');
    assert.deepEqual(parsed.slides, slides);
    assert.deepEqual(parsed.autolinks, entry.autolinks);
    assert.deepEqual(extractAutoLinksSpec({ meta: { autolinks: entry.autolinks } }), entry.autolinks);
  }
});

test('finding 10: legacy meta.autolinks and explicit false normalize consistently', () => {
  assert.equal(extractAutoLinksSpec({ meta: { autolinks: false } }), false);
  assert.equal(extractAutoLinksSpec({ autolinks: false, meta: { autolinks: true } }), false);
  assert.equal(extractAutoLinksSpec({}), undefined);
  const parsed = parsePortableDeck({
    slides,
    meta: { name: 'Legacy custom', title: 'Legacy custom' },
    autolinks: false,
  });
  assert.equal(parsed.meta.name, 'Legacy custom');
  assert.equal(parsed.meta.customName, true);
  assert.equal(parsed.autolinks, false);
});

test('finding 10: persistence keeps meta.autolinks=false instead of deleting it', () => {
  const persistence = read('modules/deck-persistence.js');
  assert.ok(persistence.includes('nextMeta.autolinks = false'));
  const slideActions = read('modules/slide-actions.js');
  assert.ok(slideActions.includes('createPortableDeck'));
  assert.ok(slideActions.includes('parsePortableDeck'));
  const index = read('index.html');
  assert.ok(index.includes('parsePortableDeck'));
  assert.ok(index.includes('serializeDeckPayloadForStorage'));
  assert.ok(!index.includes('name: deriveDeckName(slides),\n            updatedAt'));
});

test('finding 10: hosted share record keeps autolinks and custom title flag', async () => {
  const { getStore, stores } = createMemoryStores();
  const deps = { getStore, connectLambda: () => {} };
  const payload = createPortableDeck({
    slides,
    theme: { accentColor: '#112233' },
    name: 'Explicit title override',
    customName: true,
    autolinks: false,
  });
  const postRes = await handleShareEvent(
    {
      httpMethod: 'POST',
      headers: { host: 'slideomatic.app', 'x-forwarded-proto': 'https' },
      body: JSON.stringify({ ...payload, meta: { ...payload.meta, title: 'Explicit title override' } }),
    },
    deps,
  );
  assert.equal(postRes.statusCode, 200);
  const created = JSON.parse(postRes.body);
  const shareStore = stores.get(STORE_NAMES.SHARES);
  const stored = JSON.parse(shareStore.items.get(created.id).value);
  assert.equal(stored.autolinks, false);
  assert.equal(stored.meta.title, 'Explicit title override');
  assert.equal(stored.meta.customName, true);
  assert.equal(stored.slides[0].notes, 'speaker notes stay');

  const getRes = await handleShareEvent(
    {
      httpMethod: 'GET',
      headers: { host: 'slideomatic.app' },
      queryStringParameters: { id: created.id },
    },
    deps,
  );
  const fetched = JSON.parse(getRes.body);
  assert.equal(fetched.autolinks, false);
  assert.equal(fetched.meta.customName, true);
});

test('finding 10: share invalidation signature includes deck meta and link rules', () => {
  const modal = read('modules/share-modal.js');
  assert.ok(modal.includes('readStoredDeckPortableMeta(activeDeckId)'));
  assert.ok(modal.includes('storedMeta.autolinks'));
  assert.ok(modal.includes('storedMeta.customName'));
  assert.ok(modal.includes("...(payload.autolinks !== undefined ? { autolinks: payload.autolinks } : {})"));
});

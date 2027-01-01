// Launch-audit findings 12 and 13: PDF image preflight honesty and
// fail-closed service-worker installs that keep the known-good shell.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectPdfPageImageInventory } from '../modules/pdf-export.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('finding 12: PDF inventory flattens frames/layers and labels every page', () => {
  const slides = [
    {
      type: 'standard',
      headline: 'One',
      image: { src: 'a.png', alt: 'A' },
      layers: [{ image: { src: 'layer.png', alt: 'Layer' } }],
    },
    {
      type: 'split',
      frames: [
        { image: { src: 'f1.png', alt: 'F1' } },
        { layers: [{ image: { src: 'local-asset://missing', localAssetMissing: true, alt: 'Missing' } }] },
      ],
    },
    { type: 'title', headline: 'Notes stay in sld', notes: 'speaker note' },
  ];
  const inventory = collectPdfPageImageInventory(slides);
  assert.deepEqual(inventory.map((page) => page.label), ['1', '2.1', '2.2', '3']);
  assert.equal(inventory[0].images.length, 2);
  assert.equal(inventory[1].images[0].src, 'f1.png');
  assert.equal(inventory[2].images[0].missingLocal, true);
  assert.equal(inventory[3].images.length, 0);
});

test('finding 12: PDF export preflights images, reports partial pages, labels visible frames only', () => {
  const pdf = read('modules/pdf-export.js');
  assert.ok(pdf.includes('export async function preflightPdfImages'));
  assert.ok(pdf.includes("error.code = 'PDF_IMAGE_PREFLIGHT'"));
  assert.ok(pdf.includes('cross-origin image cannot be captured'));
  assert.ok(pdf.includes('image load timed out'));
  assert.ok(pdf.includes('exportDeckToPdf(filename, { allowMissingImages = false } = {})'));
  assert.ok(pdf.includes('visibleFramesOnly: true'));
  assert.ok(pdf.includes('missingImagePages'));
  assert.ok(pdf.includes("subject: 'Visible frames only"));

  const drawer = read('modules/edit-drawer.js');
  assert.ok(drawer.includes('PDF_IMAGE_PREFLIGHT'));
  assert.ok(drawer.includes('Export a partial PDF of visible frames without the missing images?'));
  assert.ok(drawer.includes('PDF ready — visible frames only'));

  const deck = read('deck.html');
  assert.ok(deck.includes('Raster PDF of visible frames only'));
});

function loadServiceWorker({ failAsset = null } = {}) {
  const listeners = {};
  const cacheStores = new Map();
  const deletedCaches = [];
  const fetchCalls = [];
  let skipWaitingCount = 0;

  globalThis.self = {
    addEventListener(type, handler) {
      listeners[type] = handler;
    },
    skipWaiting() {
      skipWaitingCount += 1;
      return Promise.resolve();
    },
    clients: { claim: () => Promise.resolve() },
    location: { origin: 'https://slideomatic.test' },
  };
  globalThis.caches = {
    async open(name) {
      if (!cacheStores.has(name)) cacheStores.set(name, new Map());
      const store = cacheStores.get(name);
      return {
        async put(key, response) {
          store.set(String(key), response);
        },
        async match(key) {
          return store.get(String(key));
        },
      };
    },
    async keys() {
      return Array.from(cacheStores.keys());
    },
    async delete(name) {
      deletedCaches.push(name);
      return cacheStores.delete(name);
    },
  };
  globalThis.fetch = async (asset) => {
    fetchCalls.push(asset);
    if (failAsset && asset === failAsset) {
      return new Response('missing', { status: 404 });
    }
    return new Response('ok', { status: 200 });
  };

  const swUrl = new URL('../sw.js', import.meta.url);
  swUrl.searchParams.set('test', `${Date.now()}-${Math.random()}`);
  const ready = import(swUrl.href);
  return {
    ready,
    listeners,
    cacheStores,
    deletedCaches,
    fetchCalls,
    getSkipWaitingCount: () => skipWaitingCount,
  };
}

test('finding 13: missing critical module fails install and keeps old cache', async () => {
  const sw = loadServiceWorker({ failAsset: '/modules/deck-persistence.js' });
  await sw.ready;
  const oldCacheName = 'slideomatic-old-shell';
  sw.cacheStores.set(oldCacheName, new Map([['/main.js', new Response('old')]]));
  const event = { waitUntil(promise) { this.promise = promise; } };
  sw.listeners.install(event);
  await assert.rejects(event.promise, /Critical shell asset was not stored|Shell asset failed/);
  assert.equal(sw.getSkipWaitingCount(), 0, 'must not skipWaiting on failed install');
  assert.ok(sw.cacheStores.has(oldCacheName), 'known-good cache retained');
  const newShellName = Array.from(sw.cacheStores.keys()).find((key) => key !== oldCacheName);
  assert.equal(newShellName, undefined, 'partial new shell cache deleted');
  assert.ok(sw.deletedCaches.length >= 1);
  assert.ok(sw.fetchCalls.includes('/modules/deck-persistence.js'));
});

test('finding 13: critical shell verifies and optional media failures do not poison install', async () => {
  const sw = loadServiceWorker({ failAsset: '/decks/demo-deck.json' });
  await sw.ready;
  const event = { waitUntil(promise) { this.promise = promise; } };
  sw.listeners.install(event);
  await event.promise;
  assert.equal(sw.getSkipWaitingCount(), 0, 'no skipWaiting while old tabs may be open');
  const shellCache = Array.from(sw.cacheStores.values()).find((store) => store.has('/main.js'));
  assert.ok(shellCache, 'shell cache exists');
  for (const critical of [
    '/main.js',
    '/modules/deck-portable.js',
    '/modules/local-assets.js',
    '/modules/vendor/passport-runtime.js',
    '/css/main.css',
  ]) {
    assert.ok(shellCache.has(critical), `${critical} cached`);
  }
  assert.equal(shellCache.has('/decks/demo-deck.json'), false, 'failed optional asset omitted');
  for (const call of sw.fetchCalls) {
    assert.ok(call.startsWith('/'), 'fetches run with cache reload');
  }

  const swSource = read('sw.js');
  assert.ok(swSource.includes("const response = await fetch(request, { cache: 'no-cache' })"));
  assert.ok(swSource.includes('sld|som|deck'));
  const pwa = read('modules/pwa.js');
  assert.ok(pwa.includes("updateViaCache: 'none'"));
  const toml = read('netlify.toml');
  assert.ok(toml.includes('Cache-Control = "public, max-age=0, must-revalidate"'));
  assert.equal((toml.match(/max-age=3600/g) || []).length, 0);
  const persistence = read('modules/deck-persistence.js');
  assert.ok(persistence.includes('this shared link has not been copied locally yet'));
  assert.ok(persistence.includes('Could not reach that shared link'));
});

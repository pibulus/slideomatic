// Vault sync integrity regressions for launch-audit findings 03 (and the
// sync-side failure reporting tied to 08).
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  encryptDeckVault,
  decryptDeckVault,
  syncDeckVault,
} from '../modules/passport-vault.js';

const PREFIX = 'slideomatic_deck_overrides:';

function makeStorage(initial = {}, opts = {}) {
  const mem = new Map(Object.entries(initial));
  return {
    get length() {
      return mem.size;
    },
    key(i) {
      return Array.from(mem.keys())[i] ?? null;
    },
    getItem(k) {
      return mem.has(k) ? mem.get(k) : null;
    },
    setItem(k, v) {
      if (opts.failSet && opts.failSet(k, v)) {
        throw new Error('QuotaExceededError');
      }
      mem.set(k, String(v));
    },
    removeItem(k) {
      mem.delete(k);
    },
  };
}

function storedDeck(deckId, headline, updatedAt) {
  return JSON.stringify({
    version: 1,
    updatedAt,
    source: `local:${deckId}`,
    slides: [{ type: 'title', headline }],
    meta: { deckId, updatedAt, name: headline, customName: true },
  });
}

function snapshotDeck(deckId, headline, updatedAt) {
  return {
    slides: [{ type: 'title', headline }],
    meta: { deckId, updatedAt, name: headline, customName: true },
  };
}

function makeVaultServer(phrase, initialSnapshot = null) {
  let remote = initialSnapshot;
  let etag = initialSnapshot ? '"e0"' : null;
  let counter = 0;
  let posts = 0;
  let onPut = null;

  const fetchImpl = async (_url, opts = {}) => {
    if ((opts.method || 'GET') === 'GET') {
      if (!remote) return new Response('Not found', { status: 404 });
      const env = await encryptDeckVault(remote, phrase);
      return new Response(JSON.stringify({ data: env }), {
        status: 200,
        headers: { ETag: etag },
      });
    }
    posts += 1;
    if (onPut) await onPut({ posts, opts });
    const body = JSON.parse(opts.body);
    const incoming = await decryptDeckVault(body.data, phrase);
    if (opts.headers['If-Match']) {
      if (opts.headers['If-Match'] !== etag) {
        return new Response('Conflict', { status: 412 });
      }
    } else if (opts.headers['If-None-Match'] === '*') {
      if (remote) return new Response('Conflict', { status: 412 });
    }
    remote = incoming;
    counter += 1;
    etag = `"e${counter}"`;
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { ETag: etag },
    });
  };

  return {
    fetchImpl,
    get posts() {
      return posts;
    },
    get remote() {
      return remote;
    },
    set onPut(fn) {
      onPut = fn;
    },
  };
}

function pauseFirstPut(server) {
  let firstSeen = false;
  let releaseFirst;
  let markStarted;
  const started = new Promise((resolve) => {
    markStarted = resolve;
  });
  server.onPut = async () => {
    if (firstSeen) return;
    firstSeen = true;
    markStarted();
    await new Promise((resolve) => {
      releaseFirst = resolve;
    });
  };
  return {
    started,
    release: () => releaseFirst?.(),
  };
}

test('finding 03: edits saved while Vault PUT is in flight are kept and then pushed', async () => {
  const phrase = 'alpha beta gamma delta';
  const storage = makeStorage({
    [`${PREFIX}deck-a`]: storedDeck('deck-a', 'A-old', 5),
    [`${PREFIX}deck-c`]: storedDeck('deck-c', 'C-local', 1),
  });
  const server = makeVaultServer(phrase, {
    v: 1,
    decks: {
      'deck-a': snapshotDeck('deck-a', 'A-remote', 10),
      'deck-b': snapshotDeck('deck-b', 'B-remote', 20),
    },
    deleted: {},
  });
  const put = pauseFirstPut(server);

  const syncPromise = syncDeckVault(phrase, { storage, fetchImpl: server.fetchImpl });
  await put.started;

  // User saves a newer edit to deck A locally while the PUT is awaiting.
  storage.setItem(`${PREFIX}deck-a`, storedDeck('deck-a', 'A-newer', 30));
  put.release();

  const result = await syncPromise;
  assert.equal(result.synced, true);
  const localA = JSON.parse(storage.getItem(`${PREFIX}deck-a`));
  assert.equal(localA.meta.updatedAt, 30, 'newer local edit must not be reverted');
  assert.equal(localA.slides[0].headline, 'A-newer');
  const localB = JSON.parse(storage.getItem(`${PREFIX}deck-b`));
  assert.equal(localB.slides[0].headline, 'B-remote');

  assert.ok(server.posts >= 2, `expected newer edit to re-push, got ${server.posts} posts`);
  assert.equal(server.remote.decks['deck-a'].meta.updatedAt, 30);
  assert.equal(server.remote.decks['deck-a'].slides[0].headline, 'A-newer');
  assert.equal(server.remote.decks['deck-b'].slides[0].headline, 'B-remote');
});

test('finding 03: overlapping local edit is forked before a remote tombstone applies', async () => {
  const phrase = 'alpha beta gamma delta';
  const storage = makeStorage({
    [`${PREFIX}deck-x`]: storedDeck('deck-x', 'X-old', 10),
    [`${PREFIX}deck-y`]: storedDeck('deck-y', 'Y-local', 5),
  });
  const server = makeVaultServer(phrase, {
    v: 1,
    decks: {
      'deck-z': snapshotDeck('deck-z', 'Z-remote', 30),
    },
    deleted: { 'deck-x': 20 },
  });
  const put = pauseFirstPut(server);

  const syncPromise = syncDeckVault(phrase, { storage, fetchImpl: server.fetchImpl });
  await put.started;

  // Edit lands during PUT with a clock-skewed timestamp still older than the tombstone.
  storage.setItem(`${PREFIX}deck-x`, storedDeck('deck-x', 'X-edited', 15));
  put.release();

  const result = await syncPromise;
  assert.equal(result.synced, true);
  assert.equal(storage.getItem(`${PREFIX}deck-x`), null, 'tombstoned original removed');

  const forked = result.forked || [];
  assert.equal(forked.length, 1, 'overlapping edit must be forked, not deleted');
  const forkId = forked[0].to;
  const forkRaw = storage.getItem(`${PREFIX}${forkId}`);
  assert.ok(forkRaw, 'forked copy exists locally');
  const fork = JSON.parse(forkRaw);
  assert.equal(fork.slides[0].headline, 'X-edited');
  assert.equal(fork.meta.recoveredFrom, 'deck-x');
  assert.ok(fork.meta.updatedAt > 20);

  // Next pass pushed the fork to the vault alongside the tombstone.
  assert.ok(server.posts >= 2, `expected fork re-push, got ${server.posts} posts`);
  assert.equal(server.remote.deleted['deck-x'], 20);
  const remoteFork = server.remote.decks[forkId];
  assert.ok(remoteFork, 'fork exists remotely');
  assert.equal(remoteFork.slides[0].headline, 'X-edited');
});

test('finding 08: failed local restore reports incomplete instead of synced success', async () => {
  const phrase = 'alpha beta gamma delta';
  const deckA = `${PREFIX}deck-a`;
  const deckB = `${PREFIX}deck-b`;
  const storage = makeStorage(
    {},
    {
      failSet: (key) => key === deckB,
    },
  );
  const server = makeVaultServer(phrase, {
    v: 1,
    decks: {
      'deck-a': snapshotDeck('deck-a', 'A-remote', 10),
      'deck-b': snapshotDeck('deck-b', 'B-remote', 20),
      'deck-c': snapshotDeck('deck-c', 'C-remote', 30),
    },
    deleted: {},
  });

  const result = await syncDeckVault(phrase, { storage, fetchImpl: server.fetchImpl });
  assert.equal(result.synced, false, 'partial restore must not report synced true');
  assert.equal(result.partial, true);
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0].deckId, 'deck-b');
  assert.ok(result.applied.includes('deck-a'));
  assert.ok(result.applied.includes('deck-c'));
  assert.ok(storage.getItem(deckA));
  assert.equal(storage.getItem(deckB), null);
  assert.ok(storage.getItem(`${PREFIX}deck-c`));
});

test('unmodified local deck is still deleted by a remote tombstone', async () => {
  const phrase = 'alpha beta gamma delta';
  const storage = makeStorage({
    [`${PREFIX}deck-x`]: storedDeck('deck-x', 'X-old', 10),
  });
  const server = makeVaultServer(phrase, {
    v: 1,
    decks: {},
    deleted: { 'deck-x': 20 },
  });

  const result = await syncDeckVault(phrase, { storage, fetchImpl: server.fetchImpl });
  assert.equal(result.synced, true);
  assert.equal(storage.getItem(`${PREFIX}deck-x`), null);
  assert.ok((result.removed || []).includes('deck-x'));
  assert.equal(result.forked.length, 0);
});

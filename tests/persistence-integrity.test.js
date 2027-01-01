// Persistence integrity regressions for launch-audit findings 01 and 02.
import test from 'node:test';
import assert from 'node:assert/strict';

const mem = new Map();
let failPrefixes = new Set();
const storage = {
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
    for (const prefix of failPrefixes) {
      if (k.startsWith(prefix)) throw new Error('QuotaExceededError');
    }
    mem.set(k, String(v));
  },
  removeItem(k) {
    mem.delete(k);
  },
  clear() {
    mem.clear();
  },
};

globalThis.localStorage = storage;
globalThis.window = {
  location: {
    origin: 'https://slideomatic.test',
    pathname: '/deck.html',
    search: '',
    hash: '',
    href: 'https://slideomatic.test/deck.html',
  },
  history: { replaceState() {} },
};

const state = await import('../modules/state.js');
const persistence = await import('../modules/deck-persistence.js');

const PREFIX = 'slideomatic_deck_overrides:';
const keyFor = (id) => `${PREFIX}${encodeURIComponent(id)}`;
const slide = (headline, extra = {}) => ({ type: 'title', headline, ...extra });

const hudEvents = [];
const saveEvents = [];
let themeFailures = 0;
let autoLinkFailures = 0;

persistence.registerDeckPersistenceHooks({
  getParam: () => null,
  showHudStatus: (message, type, options) => hudEvents.push({ message, type, options }),
  hideHudStatus: () => {},
  showSaveStatus: (status) => saveEvents.push(status),
  updateDeckNameDisplay: () => {},
  getSlideTemplate: () => ({ type: 'title', headline: 'Title Goes Here' }),
  applySharedTheme: () => {
    if (themeFailures > 0) {
      themeFailures -= 1;
      throw new Error('theme hook exploded');
    }
  },
  applyDeckAutoLinks: async () => {
    if (autoLinkFailures > 0) {
      autoLinkFailures -= 1;
      throw new Error('autolink hook exploded');
    }
  },
  getCurrentTheme: () => null,
});

function reset() {
  mem.clear();
  hudEvents.length = 0;
  saveEvents.length = 0;
  failPrefixes = new Set();
  themeFailures = 0;
  autoLinkFailures = 0;
}

function seedDeck(id, payload) {
  localStorage.setItem(keyFor(id), JSON.stringify(payload));
}

function deckPayload(id, rev, updatedAt, slides) {
  return {
    version: 1,
    rev,
    updatedAt,
    source: `local:${id}`,
    slides,
    meta: { deckId: id, updatedAt, name: 'Shared deck', customName: true },
  };
}

async function openDeck(id) {
  state.setActiveDeckId(id);
  state.setDeckStorageKey(null);
  state.setSlides(await persistence.loadSlides());
}

test('finding 01: stale editor forks instead of overwriting a newer saved deck', async () => {
  reset();
  const deckId = 'deck-shared';
  seedDeck(deckId, deckPayload(deckId, 1, 1000, [slide('A1'), slide('B1')]));
  await openDeck(deckId);
  assert.equal(state.slides[0].headline, 'A1');

  // Simulate another tab committing revision 2, editing slide 2.
  seedDeck(deckId, deckPayload(deckId, 2, 2000, [slide('A1'), slide('B2')]));

  // This already-open editor edits slide 1 and tries to persist.
  state.slides[0].headline = 'A-edited';
  const saved = persistence.persistSlides({ silent: true });
  assert.equal(saved, true);

  const original = JSON.parse(localStorage.getItem(keyFor(deckId)));
  assert.equal(original.rev, 2);
  assert.equal(original.slides[0].headline, 'A1');
  assert.equal(original.slides[1].headline, 'B2', 'newer saved edit must survive');

  const forkId = state.activeDeckId;
  assert.notEqual(forkId, deckId);
  const fork = JSON.parse(localStorage.getItem(keyFor(forkId)));
  assert.equal(fork.slides[0].headline, 'A-edited');
  assert.equal(fork.slides[1].headline, 'B1');
  assert.equal(fork.meta.recoveredFrom, deckId);
  assert.match(fork.meta.name, /\(recovered copy\)$/);
  assert.ok(hudEvents.some((e) => /separate copy/.test(e.message)));

  // Reload both records independently: both edits survive.
  await openDeck(forkId);
  const forkReloaded = state.slides.map((s) => s.headline);
  await openDeck(deckId);
  const originalReloaded = state.slides.map((s) => s.headline);
  assert.deepEqual(forkReloaded, ['A-edited', 'B1']);
  assert.deepEqual(originalReloaded, ['A1', 'B2']);
});

test('finding 01: normal same-tab saves bump revisions without forking', async () => {
  reset();
  const deckId = 'deck-sequential';
  seedDeck(deckId, deckPayload(deckId, 1, 1000, [slide('One')]));
  await openDeck(deckId);

  state.slides[0].headline = 'Two';
  assert.equal(persistence.persistSlides({ silent: true }), true);
  let stored = JSON.parse(localStorage.getItem(keyFor(deckId)));
  assert.equal(stored.rev, 2);
  assert.equal(stored.slides[0].headline, 'Two');
  assert.equal(state.activeDeckId, deckId);

  state.slides[0].headline = 'Three';
  assert.equal(persistence.persistSlides({ silent: true }), true);
  stored = JSON.parse(localStorage.getItem(keyFor(deckId)));
  assert.equal(stored.rev, 3);
  assert.equal(stored.slides[0].headline, 'Three');
  assert.equal(state.activeDeckId, deckId);
  assert.equal(hudEvents.some((e) => /separate copy/.test(e.message)), false);
});

test('finding 01: a deck deleted in another tab is not silently resurrected', async () => {
  reset();
  const deckId = 'deck-deleted-elsewhere';
  seedDeck(deckId, deckPayload(deckId, 1, 1000, [slide('Keep me')]));
  await openDeck(deckId);

  localStorage.removeItem(keyFor(deckId));
  state.slides[0].headline = 'Keep me edited';
  assert.equal(persistence.persistSlides({ silent: true }), true);

  assert.equal(localStorage.getItem(keyFor(deckId)), null, 'deleted record stays deleted');
  const forkId = state.activeDeckId;
  assert.notEqual(forkId, deckId);
  const fork = JSON.parse(localStorage.getItem(keyFor(forkId)));
  assert.equal(fork.slides[0].headline, 'Keep me edited');
  assert.equal(fork.meta.recoveredFrom, deckId);
});

test('finding 02: quota-failed backup leaves the corrupt source untouched and opens a new deck id', async () => {
  reset();
  const badId = 'deck-bad-json';
  const raw = '{"slides":[{"type":"title",';
  localStorage.setItem(keyFor(badId), raw);
  failPrefixes = new Set(['slideomatic_corrupt_backup:']);

  await openDeck(badId);

  assert.equal(localStorage.getItem(keyFor(badId)), raw, 'source bytes must be unchanged');
  assert.equal(
    localStorage.getItem(`slideomatic_corrupt_backup:${keyFor(badId)}`),
    null,
    'backup write failed as simulated',
  );
  assert.notEqual(state.activeDeckId, badId, 'blank recovery must allocate a new deck id');

  const recovery = persistence.getLastRecoveredDeck();
  assert.equal(recovery.raw, raw);
  assert.equal(recovery.backedUp, false);
  const actionToast = hudEvents.find((e) => e.options?.actionLabel === 'Download raw');
  assert.ok(actionToast, 'toast offers raw download');
  assert.equal(typeof actionToast.options.onAction, 'function');

  // Editing and saving after recovery must not overwrite the damaged record.
  state.slides[0].headline = 'Fresh start';
  assert.equal(persistence.persistSlides({ silent: true }), true);
  assert.equal(localStorage.getItem(keyFor(badId)), raw);
  const fresh = JSON.parse(localStorage.getItem(keyFor(state.activeDeckId)));
  assert.equal(fresh.slides[0].headline, 'Fresh start');
});

test('finding 02: verified backup is kept alongside the untouched original', async () => {
  reset();
  const badId = 'deck-bad-with-room';
  const raw = '{not valid json at all';
  localStorage.setItem(keyFor(badId), raw);

  await openDeck(badId);

  assert.equal(localStorage.getItem(keyFor(badId)), raw, 'source bytes unchanged');
  assert.equal(
    localStorage.getItem(`slideomatic_corrupt_backup:${keyFor(badId)}`),
    raw,
    'verified backup written',
  );
  const recovery = persistence.getLastRecoveredDeck();
  assert.equal(recovery.backedUp, true);
  assert.ok(hudEvents.some((e) => /backup kept/.test(e.message)));
  assert.notEqual(state.activeDeckId, badId);
});

test('finding 02: validation failure keeps original + backup and messages honestly', async () => {
  reset();
  const badId = 'deck-bad-shape';
  const payload = { version: 1, rev: 1, slides: [{ type: 'split', left: {} }] };
  const raw = JSON.stringify(payload);
  localStorage.setItem(keyFor(badId), raw);

  await openDeck(badId);

  assert.equal(localStorage.getItem(keyFor(badId)), raw);
  assert.equal(localStorage.getItem(`slideomatic_corrupt_backup:${keyFor(badId)}`), raw);
  assert.equal(persistence.getLastRecoveredDeck().reason, 'validation');
  assert.equal(persistence.getLastRecoveredDeck().backedUp, true);
  assert.ok(hudEvents.some((e) => /backup kept/.test(e.message)));
  assert.notEqual(state.activeDeckId, badId);
});

test('finding 02: throwing theme and autolink hooks do not discard a valid deck', async () => {
  reset();
  const deckId = 'deck-valid-with-flaky-hooks';
  const payload = {
    ...deckPayload(deckId, 3, 1500, [slide('Still here')]),
    theme: { '--accent': '#f00' },
  };
  const raw = JSON.stringify(payload);
  localStorage.setItem(keyFor(deckId), raw);
  themeFailures = 1;
  autoLinkFailures = 1;

  await openDeck(deckId);

  assert.equal(state.slides.length, 1);
  assert.equal(state.slides[0].headline, 'Still here');
  assert.equal(state.activeDeckId, deckId);
  assert.equal(localStorage.getItem(keyFor(deckId)), raw, 'stored deck untouched');
  assert.notEqual(persistence.getLastRecoveredDeck()?.key, keyFor(deckId));
});

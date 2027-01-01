// Launch-audit findings 07, 08, 09 and 21: honest identity UI, verified sync
// states, scoped shelf tombstones, and modal focus containment.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  getDeckVaultHash,
  mergeDeckVaultSnapshots,
  readLocalDecksSnapshot,
  recordDeckTombstone,
} from '../modules/passport-vault.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function makeStorage(initial = {}) {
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
      mem.set(k, String(v));
    },
    removeItem(k) {
      mem.delete(k);
    },
  };
}

test('finding 07: UI stops promising unavailable Passport privileges and pricing', () => {
  const modal = read('modules/passport-modal.js');
  assert.ok(!modal.includes('A$29'));
  assert.ok(!modal.includes('Checkout opens soon'));
  assert.ok(!modal.includes('Permanent share links'));
  assert.ok(!modal.includes('Voice-to-slide &amp; custom theme tools'));
  assert.ok(modal.includes('Sync saved decks'));
  assert.ok(modal.includes('Use my four words'));
  assert.ok(!modal.includes('passkey'));

  const shareModal = read('modules/share-modal.js');
  assert.ok(!shareModal.includes('unlocked'));
  assert.ok(!shareModal.includes('Passport active'));
  assert.ok(shareModal.includes('checked when creating the link'));

  const imageSearch = read('modules/image-search-ui.js');
  assert.ok(imageSearch.includes('Authorization'));
  assert.ok(imageSearch.includes('softstack_passport_token'));
});

test('finding 08: sync state is persisted separately from linking and cleared on unlink', () => {
  const modal = read('modules/passport-modal.js');
  assert.ok(modal.includes('slideomatic:passport-sync-state'));
  assert.ok(modal.includes("saveSyncState('incomplete'"));
  assert.ok(modal.includes("saveSyncState('verified')"));
  assert.ok(modal.includes("saveSyncState('pending')"));
  assert.ok(modal.includes("Passport · incomplete"));
  assert.ok(modal.includes("Passport · pending"));
  assert.ok(modal.includes('clearPassportCapabilityState'));
  assert.ok(modal.includes('localStorage.removeItem(PASSPORT_TOKEN_STORAGE_KEY)'));
  assert.ok(!modal.includes("phrase ? 'Passport · synced' : 'Passport sync'"));
});

test('finding 09: tombstones are scoped per vault and verified writes fail closed', async () => {
  const phraseA = 'alpha beta gamma delta';
  const phraseB = 'omega sigma theta zeta';
  const hashA = await getDeckVaultHash(phraseA);
  const hashB = await getDeckVaultHash(phraseB);
  const storage = makeStorage({
    'slideomatic_deck_overrides:deck-x': JSON.stringify({
      slides: [{ type: 'title', headline: 'X' }],
      meta: { deckId: 'deck-x', updatedAt: 100 },
    }),
  });

  const ok = recordDeckTombstone('deck-x', 200, storage, hashA);
  assert.equal(ok, true);
  const snapA = readLocalDecksSnapshot(storage, hashA);
  const snapB = readLocalDecksSnapshot(storage, hashB);
  assert.equal(snapA.deleted['deck-x'], 200);
  assert.equal(snapB.deleted['deck-x'], undefined, 'scope B must not inherit scope A deletes');

  const remoteDeck = { slides: [{ type: 'title', headline: 'Old' }], meta: { updatedAt: 100 } };
  const mergedA = mergeDeckVaultSnapshots(snapA, { decks: { 'deck-x': remoteDeck }, deleted: {} });
  assert.equal(mergedA.merged.decks['deck-x'], undefined, 'scoped delete wins in its vault');
  const mergedB = mergeDeckVaultSnapshots(snapB, { decks: { 'deck-x': remoteDeck }, deleted: {} });
  assert.ok(mergedB.merged.decks['deck-x'], 'other scope keeps the deck');

  const failingStorage = {
    getItem: () => null,
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  };
  assert.equal(recordDeckTombstone('deck-y', 300, failingStorage, hashA), false);

  const index = read('index.html');
  assert.ok(index.includes('getDeckVaultHash'));
  assert.ok(index.includes('recordDeckTombstone(deck.id, Date.now(), localStorage, vaultHash)'));
  assert.ok(index.includes('from this device and synced devices?'));
});

test('finding 21: modal traps focus both ways, inerts background, and restores focus', () => {
  const modal = read('modules/passport-modal.js');
  assert.ok(modal.includes('trapFocus'));
  assert.ok(modal.includes('getFocusableElements'));
  assert.ok(modal.includes('setBackgroundInert(true)'));
  assert.ok(modal.includes('setBackgroundInert(false)'));
  assert.ok(modal.includes("e.stopPropagation()"));
  assert.ok(modal.includes('shiftKey ? focusable[focusable.length - 1] : focusable[0]'));
});

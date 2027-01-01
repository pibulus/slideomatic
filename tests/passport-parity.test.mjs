import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  APPS,
  cardSeedFor,
  generateMemberIdentity,
  generatePassphrase,
  renderMembershipCard,
  renderVisaStamps,
  selectSkin,
  stampsFor,
} from '../modules/softstack-passport/index.js';
import {
  encryptDeckVault,
  decryptDeckVault,
  getDeckVaultHash,
  mergeDeckVaultSnapshots,
  syncDeckVault,
} from '../modules/passport-vault.js';

const EXPECTED_MANIFEST_SHA256 = '050dfe155705f8d1b9bb56ed8ce64208456bf25c38df0f0eaada791584b13806';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VENDORED_DIR = path.resolve(HERE, '../modules/softstack-passport');
const STATIC_CSS = path.resolve(HERE, '../css/passport-card.css');
const VECTORS = JSON.parse(fs.readFileSync(path.join(VENDORED_DIR, 'test-vectors.json'), 'utf8'));

test('Slide-o-matic vendored Passport v2 manifest & static CSS match pinned hash', () => {
  const manifestRaw = fs.readFileSync(path.join(VENDORED_DIR, 'manifest.json'));
  const manifestHash = crypto.createHash('sha256').update(manifestRaw).digest('hex');
  assert.equal(manifestHash, EXPECTED_MANIFEST_SHA256);

  const manifest = JSON.parse(manifestRaw.toString('utf8'));
  for (const [name, expected] of Object.entries(manifest.files)) {
    const actual = crypto.createHash('sha256').update(fs.readFileSync(path.join(VENDORED_DIR, name))).digest('hex');
    assert.equal(actual, expected, `${name} drifted from manifest.json`);
  }

  const staticCssHash = crypto.createHash('sha256').update(fs.readFileSync(STATIC_CSS)).digest('hex');
  assert.equal(staticCssHash, manifest.files['card.css']);
});

test('Slide-o-matic shares Phrase-First vectors and first-class Visa Stamp #8', () => {
  assert.ok(APPS.includes('slideomatic'));
  assert.deepEqual(stampsFor('slideomatic'), ['slideomatic']);
  const stampHtml = renderVisaStamps(['slideomatic']);
  assert.ok(stampHtml.includes('data-stamp="slideomatic"'));

  assert.deepEqual(APPS, VECTORS.apps);
  const seed = cardSeedFor(VECTORS.phrase);
  assert.equal(seed, VECTORS.cardSeed);
  const id = generateMemberIdentity(seed, VECTORS.code, { phrase: VECTORS.phrase });
  assert.equal(id.name, VECTORS.identity.name);
  const skin = selectSkin(seed);
  assert.equal(skin.palette.name, VECTORS.card.palette);

  const previewHtml = renderMembershipCard({
    identity: id,
    skin,
    isPreview: true,
    appName: 'Slide-o-matic',
    appSlug: 'slideomatic',
  });
  assert.ok(previewHtml.includes('Sample card · Shuffle look'));
  assert.ok(!previewHtml.includes('passport-flip-btn'));
  assert.ok(!previewHtml.includes('passport-card-back'));

  const unlockedHtml = renderMembershipCard({
    identity: id,
    skin,
    isPreview: false,
    appName: 'Slide-o-matic',
    appSlug: 'slideomatic',
    termLabel: 'FREE VAULT',
    statusLabel: 'SYNCED NOW',
    stamps: ['slideomatic'],
  });
  assert.ok(unlockedHtml.includes('passport-flip-btn'));
  assert.ok(unlockedHtml.includes('data-passport-pair-toggle'));
  assert.ok(unlockedHtml.includes('data-passport-pair-panel'));
  assert.ok(!unlockedHtml.includes(VECTORS.phrase));
  assert.ok(unlockedHtml.includes('data-stamp="slideomatic"'));
});

test('finding 05: recovery words never travel to the public stamp ledger', () => {
  const controller = fs.readFileSync(path.join(VENDORED_DIR, 'controller.js'), 'utf8');
  assert.ok(!controller.includes('PUBLIC_SELF_STAMP_APPS'));
  assert.ok(!/body:\s*JSON\.stringify\(\{\s*phrase:/.test(controller));
  assert.ok(controller.includes('isPublicPhraseLedgerUrl'));

  const modal = fs.readFileSync(path.resolve(HERE, '../modules/passport-modal.js'), 'utf8');
  assert.ok(!modal.includes('passport-stamps.pibulus.workers.dev'));
  assert.ok(!modal.includes('notifyPublicStampMove'));
  assert.ok(modal.includes('disableStampBook: true'));

  const bundle = fs.readFileSync(path.resolve(HERE, '../modules/vendor/passport-runtime.js'), 'utf8');
  assert.ok(!bundle.includes('passport-stamps.pibulus.workers.dev/v1/public/stamps'));
});

test('Deck Vault encrypts/decrypts round-trip, merges LWW + tombstones, and uses { data } CAS', async () => {
  const phrase = generatePassphrase();
  const hash = await getDeckVaultHash(phrase);
  assert.match(hash, /^[a-f0-9]{64}$/);

  const payload = { v: 1, decks: { d1: { slides: [{ type: 'title', title: 'Hi' }], meta: { updatedAt: 100 } } }, deleted: {} };
  const env = await encryptDeckVault(payload, phrase);
  const env2 = await encryptDeckVault(payload, phrase);
  const envObj1 = JSON.parse(env);
  const envObj2 = JSON.parse(env2);
  assert.equal(envObj1.v, 2);
  assert.equal(typeof envObj1.salt, 'string');
  assert.equal(Buffer.from(envObj1.salt, 'base64').length, 16);
  assert.notEqual(envObj1.salt, envObj2.salt);
  assert.notEqual(envObj1.iv, envObj2.iv);
  const decoded = await decryptDeckVault(env, phrase);
  assert.deepEqual(decoded, payload);
  assert.deepEqual(await decryptDeckVault(env2, phrase), payload);

  await assert.rejects(() => decryptDeckVault(env, generatePassphrase()));

  const merged = mergeDeckVaultSnapshots(
    {
      decks: {
        keepLocal: { slides: [], meta: { updatedAt: 200 } },
        overwritten: { slides: [{ type: 'title', title: 'old' }], meta: { updatedAt: 100 } },
        deletedRemotely: { slides: [], meta: { updatedAt: 100 } },
        deletedTie: { slides: [], meta: { updatedAt: 400 } },
      },
      deleted: {},
    },
    {
      decks: {
        overwritten: { slides: [{ type: 'title', title: 'new' }], meta: { updatedAt: 300 } },
        fromRemote: { slides: [], meta: { updatedAt: 150 } },
      },
      deleted: { deletedRemotely: 500, deletedTie: 400 },
    },
  );
  assert.ok(merged.merged.decks.keepLocal);
  assert.ok(merged.merged.decks.fromRemote);
  assert.equal(merged.merged.decks.overwritten.slides[0].title, 'new');
  assert.equal(merged.merged.decks.deletedRemotely, undefined);
  assert.equal(merged.merged.decks.deletedTie, undefined);

  // Mock CHONK vault enforcing `{ data: string }` + `If-None-Match: *` create + 412 CAS retry
  let remoteRaw = null;
  let remoteEtag = null;
  let posts = 0;
  const mem = new Map();
  const mockStorage = {
    get length() { return mem.size; },
    key(i) { return Array.from(mem.keys())[i] ?? null; },
    getItem(k) { return mem.has(k) ? mem.get(k) : null; },
    setItem(k, v) { mem.set(k, String(v)); },
    removeItem(k) { mem.delete(k); },
  };
  mockStorage.setItem(
    'slideomatic_deck_overrides:local-1',
    JSON.stringify({ slides: [{ type: 'title', title: 'Local' }], meta: { deckId: 'local-1', updatedAt: 100 } }),
  );

  const mockFetch = async (_url, opts = {}) => {
    if ((opts.method || 'GET') === 'GET') {
      if (!remoteRaw) return new Response('Not found', { status: 404 });
      return new Response(remoteRaw, { status: 200, headers: { ETag: remoteEtag } });
    }
    posts += 1;
    const body = JSON.parse(opts.body);
    assert.equal(typeof body.data, 'string');
    if (posts === 1) {
      assert.equal(opts.headers['If-None-Match'], '*');
      const remEnv = await encryptDeckVault(
        { v: 1, decks: { 'remote-1': { slides: [{ type: 'title', title: 'Phone' }], meta: { deckId: 'remote-1', updatedAt: 200 } } }, deleted: {} },
        phrase,
      );
      remoteRaw = JSON.stringify({ data: remEnv });
      remoteEtag = '"e1"';
      return new Response('Conflict', { status: 412 });
    }
    assert.equal(opts.headers['If-Match'], '"e1"');
    remoteRaw = JSON.stringify({ data: body.data });
    remoteEtag = '"e2"';
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { ETag: remoteEtag } });
  };

  const res = await syncDeckVault(phrase, { storage: mockStorage, fetchImpl: mockFetch });
  assert.equal(posts, 2);
  assert.equal(res.pushed, true);
  assert.equal(res.deckCount, 2);
  assert.ok(mockStorage.getItem('slideomatic_deck_overrides:remote-1'));
});

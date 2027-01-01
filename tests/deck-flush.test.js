// Launch-audit finding 11: synchronous lifecycle flush for pending editor,
// title and image-alt edits, with invalid drafts retained and surfaced.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('finding 11: drawer separates commit-only flush from teardown and retains invalid drafts', () => {
  const drawer = read('modules/edit-drawer.js');
  assert.ok(drawer.includes('export function flushEditDrawerEdits(context)'));
  assert.ok(drawer.includes('export function getPendingEditDraft()'));
  assert.ok(drawer.includes('pendingInvalidDraft = {'));
  assert.ok(drawer.includes('sliceIndex') === false);
  assert.ok(drawer.includes('slideIndex: renderedSlideIndex'));
  assert.ok(drawer.includes('runPendingAltCommit'));
  assert.ok(drawer.includes('Draft kept — fix JSON syntax'));
  const flushPendingBlock = drawer.slice(
    drawer.indexOf('export function flushPendingEditDrawerWork'),
    drawer.indexOf('function addTrackedListener'),
  );
  assert.ok(flushPendingBlock.includes('flushEditDrawerEdits(context)'));
  assert.ok(flushPendingBlock.includes('cleanupFormListeners()'));
});

test('finding 11: main installs lifecycle barriers and passes flush hooks to boundaries', () => {
  const main = read('main.js');
  assert.ok(main.includes('window.addEventListener(\'pagehide\''));
  assert.ok(main.includes("document.addEventListener('visibilitychange'"));
  assert.ok(main.includes('flushPendingEditsBeforeSnapshot()'));
  assert.ok(main.includes('flushPendingDeckTitle();'));
  assert.ok(main.includes('flushPendingEdits: flushPendingEditsBeforeSnapshot'));
  assert.ok(main.includes('initShareModal({'));
  assert.ok(main.includes('flushPendingEdits: flushPendingEditsBeforeSnapshot'));
  assert.ok(main.includes('flushEditDrawerEdits'));
});

test('finding 11: snapshot, import and movement boundaries flush pending edits first', () => {
  const actions = read('modules/slide-actions.js');
  assert.ok(actions.includes('flushPendingEditsHook'));
  const boundaries = [
    'export async function downloadDeck',
    'export function undoSlides',
    'export function redoSlides',
    'export function insertSlideAt',
    'export function removeSlideAt',
    'export function moveSlide',
  ];
  for (const marker of boundaries) {
    const start = actions.indexOf(marker);
    assert.ok(start >= 0, `${marker} exists`);
    const window = actions.slice(start, start + 900);
    assert.ok(window.includes('flushPendingEdits()'), `${marker} flushes pending edits`);
  }
  assert.ok(actions.includes('Fix JSON syntax before exporting'));
  assert.ok(actions.includes('Fix the slide JSON draft before importing another deck.'));

  const share = read('modules/share-modal.js');
  assert.ok(share.includes('flushPendingEditsHook'));
  assert.ok(share.includes('initShareModal(options = {})'));
  assert.ok(share.includes('Fix the slide JSON draft before sharing.'));

  const panel = read('modules/deck-panel.js');
  assert.ok(panel.includes('export function flushPendingDeckTitle()'));
  assert.ok(panel.includes('pendingTitleCommit = commitTitle'));

  const drawer = read('modules/edit-drawer.js');
  assert.ok(drawer.includes('Fix JSON syntax before exporting PDF'));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Pure filename normalization check against slide-actions.js source
const slideActionsSource = fs.readFileSync(path.resolve('modules/slide-actions.js'), 'utf8');
const deckHtml = fs.readFileSync(path.resolve('deck.html'), 'utf8');
const indexHtml = fs.readFileSync(path.resolve('index.html'), 'utf8');
const netlifyToml = fs.readFileSync(path.resolve('netlify.toml'), 'utf8');

// Extract and evaluate normalizeDeckFilename cleanly without DOM globals
const fnMatch = slideActionsSource.match(/export function normalizeDeckFilename\([\s\S]*?\n\}/);
assert.ok(fnMatch, 'normalizeDeckFilename should be exported from modules/slide-actions.js');
const normalizeDeckFilename = new Function(
  `${fnMatch[0].replace(/^export\s+/, '')}; return normalizeDeckFilename;`
)();

test('normalizeDeckFilename always produces a single .sld extension (never .json or .sld.json)', () => {
  assert.equal(normalizeDeckFilename(undefined, 'Price Is a Hallucination'), 'price-is-a-hallucination.sld');
  assert.equal(normalizeDeckFilename('my-deck.json'), 'my-deck.sld');
  assert.equal(normalizeDeckFilename('my-deck.sld.json'), 'my-deck.sld');
  assert.equal(normalizeDeckFilename('my-deck.sld'), 'my-deck.sld');
  assert.equal(normalizeDeckFilename('my-deck.sld.sld'), 'my-deck.sld');
  assert.equal(normalizeDeckFilename('my-deck.deck.json'), 'my-deck.sld');
  assert.equal(normalizeDeckFilename('My Talk!'), 'My Talk!.sld');
  assert.equal(normalizeDeckFilename('', ''), 'slides.sld');
});

test('downloadDeck uses application/octet-stream so macOS Safari/Chrome never append .json to .sld', () => {
  assert.match(slideActionsSource, /new Blob\(\[json\],\s*\{\s*type:\s*'application\/octet-stream'\s*\}\)/);
});

test('UI labels, file pickers, and Netlify headers treat .sld as canonical while still accepting .json', () => {
  assert.match(deckHtml, /id="deck-download-btn">Export \.sld</);
  assert.match(deckHtml, /id="share-export-json-btn">Export \.sld</);
  assert.match(deckHtml, /accept="\.sld,\.som,\.deck,\.json,application\/json"/);
  assert.match(indexHtml, /accept="\.sld,\.som,\.deck,\.json,application\/json"/);
  assert.match(indexHtml, /Import \.sld/);
  assert.match(netlifyToml, /for = "\/\*\.sld"/);
  assert.match(netlifyToml, /for = "\/decks\/\*\.sld"/);
});

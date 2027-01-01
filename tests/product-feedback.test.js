// Product-feel feedback: pacing-first voice, playable argument demo,
// believable voice handoff, and Passport clarity.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { renderMembershipCard } from '../modules/softstack-passport/card.html.js';
import { selectSkin } from '../modules/softstack-passport/skins.js';
import { generateMemberIdentity, cardSeedFor } from '../modules/softstack-passport/identity.js';
import { suggestDeckTitles } from '../modules/voice-modes.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('launcher sells pacing with the new voice and local-draft line', () => {
  const index = read('index.html');
  assert.ok(index.includes('Write the talk. Feel the room.'));
  assert.ok(index.includes('Drafts save in this browser. No account needed.'));
  for (const file of ['index.html', 'deck.html', 'collections.html', 'branding/index.html']) {
    const html = read(file);
    assert.ok(!html.includes("Slideshows that don't suck"), `${file} retired old tagline`);
    assert.ok(!html.includes('Everything stays in your browser'), `${file} retired overclaim`);
  }
});

test('The Weird One is a real six-beat argument and keeps UFO + The Management', () => {
  const slides = JSON.parse(read('templates/the-weird-one.json'));
  assert.equal(slides.length, 6);
  const text = JSON.stringify(slides);
  assert.ok(text.includes('Every suburb deserves a terrible band.'));
  assert.ok(text.includes('A bad band is civic infrastructure.'));
  assert.ok(text.includes('Good bands move away.'));
  assert.ok(text.includes('The Management'));
  assert.ok(text.includes('images/riso-weird-ufo.webp'));
  assert.ok(!text.includes('A Manifesto About Something'));
  assert.ok(!text.includes('Put your boldest sentence here'));
});

test('launcher puts the playable example next to Start blank / Speak a deck and keeps resume', () => {
  const index = read('index.html');
  assert.ok(index.includes('class="launch-stage"'));
  assert.ok(index.includes('Start blank'));
  assert.ok(index.includes('Speak a deck'));
  assert.ok(index.includes('id="talk-demo"'));
  assert.ok(index.includes('data-use-structure="templates/the-weird-one.json"'));
  assert.ok(index.includes('Use this structure'));
  assert.ok(index.includes('Every suburb deserves a terrible band.'));
  assert.ok(index.includes('Good bands move away.'));
  assert.ok(index.includes('id="resume-bar"'));
  assert.ok(index.includes('class="resume-card"'));
  assert.ok(index.includes("launchStage?.classList.add('has-last-deck')"));
  assert.ok(index.includes('Last deck · pick up where you left off'));
  const css = read('css/landing.css');
  assert.ok(css.includes('.launch-stage'));
  assert.ok(css.includes('.talk-demo'));
  assert.ok(css.includes('.launch-stage.has-last-deck .talk-demo'));
});

test('share opens preflight only; Create 90-day link is explicit beside exports and opens audience view', () => {
  const deck = read('deck.html');
  for (const snippet of [
    'id="share-preflight"',
    'name="share-audience"',
    'Anyone with the link',
    'Passphrase locked',
    '90 days after the last view',
    'Create 90-day link',
    'id="share-export-json-btn"',
    'id="share-export-pdf-btn"',
    'id="share-open-view"',
    'Open audience view',
    'Audio is sent for transcription.',
  ]) {
    assert.ok(deck.includes(snippet), `deck.html has ${snippet}`);
  }
  const modal = read('modules/share-modal.js');
  const openBody = modal.slice(modal.indexOf('function openModal()'), modal.indexOf('openShareModalFn = openModal'));
  assert.ok(!openBody.includes('generateLink('), 'opening Share never publishes or copies');
  assert.ok(openBody.includes('resetShareModalState();'));
  assert.ok(modal.includes('await generateLink({ autoCopy: true })'));
  assert.ok(modal.includes('preflightEl.hidden = true'));
  assert.ok(modal.includes('openViewLink.hidden = false'));
  const main = read('main.js');
  assert.ok(main.includes('downloadPdf: () => handleDownloadPdf(getEditDrawerContext())'));
  const forms = read('modules/edit-drawer-forms.js');
  assert.ok(forms.includes('audio is sent for transcription'));
});

test('voice handoff shows the scrappy sentence beside three titles and retains the take', () => {
  const deck = read('deck.html');
  assert.ok(deck.includes('id="cheat-voice-handoff"'));
  assert.ok(deck.includes('What you said'));
  assert.ok(deck.includes('Titles it becomes'));
  assert.ok(deck.includes('id="cheat-voice-download"'));
  const cheat = read('modules/cheat-codes.js');
  assert.ok(cheat.includes('transcribeSpeechForHandoff'));
  assert.ok(cheat.includes('VOICE_HANDOFF_SAMPLE'));
  assert.ok(cheat.includes('Every Suburb Deserves a Terrible Band'));
  assert.ok(cheat.includes('downloadRetainedVoiceTake'));
  assert.ok(cheat.includes('title: selectedVoiceTitle'));
  const voice = read('modules/voice-modes.js');
  assert.ok(voice.includes('export async function transcribeSpeechForHandoff'));
  assert.ok(voice.includes('export function suggestDeckTitles'));
  assert.ok(voice.includes('rescue the funny line') || voice.includes('funny phrasing intact'));

  const titles = suggestDeckTitles(
    'so basically every suburb has that one terrible band that makes everyone feel like they can do it too, and then they get good and move away',
  );
  assert.equal(titles.length, 3);
  assert.equal(new Set(titles).size, 3);
});

test('Passport sample copy, wording and collectible-face privacy', () => {
  const card = read('modules/softstack-passport/card.html.js');
  assert.ok(card.includes('Sample card · Shuffle look'));
  assert.ok(card.includes('data-passport-pair-panel'));
  assert.ok(card.includes('data-passport-pair-toggle'));
  assert.ok(!card.includes('4-word passkey'));
  assert.ok(!card.includes('4-WORD PASSKEY'));
  assert.ok(!card.includes('data-passport-phrase'));

  const modal = read('modules/passport-modal.js');
  assert.ok(modal.includes('<li>Sync saved decks</li>'));
  assert.ok(modal.includes('Use my four words'));
  assert.ok(modal.includes('Same key, separate collections. Keep these words private.'));
  assert.ok(!modal.includes('passkey'));

  const phrase = 'umbra-scanner-amplify-cosmos';
  const seed = cardSeedFor(phrase);
  const identity = generateMemberIdentity(seed, '', { phrase });
  const skin = selectSkin(seed);
  const html = renderMembershipCard({
    identity,
    skin,
    appName: 'Slide-o-matic',
    appSlug: 'slideomatic',
    isPreview: false,
    qrImageUrl: 'data:image/png;base64,AA==',
  });
  assert.ok(html.includes('data-passport-pair-toggle'));
  assert.ok(!html.includes(phrase), 'collectible face never prints the private four words');
  const preview = renderMembershipCard({
    skin,
    appName: 'Slide-o-matic',
    appSlug: 'slideomatic',
    isPreview: true,
  });
  assert.ok(preview.includes('Sample card · Shuffle look'));
  assert.ok(!preview.includes(phrase));
});

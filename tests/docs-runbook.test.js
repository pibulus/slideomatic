// Launch-audit findings 20 and 26: public data map, fragment fallback, current
// runbook and reconciled operator docs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('finding 20: data map page + just-in-time labels + fragment fallback', () => {
  const privacy = read('privacy.html');
  for (const phrase of [
    'IndexedDB',
    'Google',
    'Pexels',
    'Unsplash',
    'hits.madebypablo.app',
    'Google Fonts',
    'vault.talktype.app',
    'pibulus@gmail.com',
    'Deck-in-link fallback',
  ]) {
    assert.ok(privacy.includes(phrase), `privacy data map mentions ${phrase}`);
  }
  for (const file of ['index.html', 'deck.html', 'collections.html']) {
    assert.ok(read(file).includes('privacy.html'), `${file} links the data map`);
  }
  const share = read('modules/share-modal.js');
  assert.ok(share.includes('url.hash = `data=${encoded}`'));
  assert.ok(!share.includes("url.searchParams.set('data'"));
  assert.ok(share.includes('Deck-in-link fallback'));
  assert.ok(share.includes('Anyone with this URL can read the deck'));
  const persistence = read('modules/deck-persistence.js');
  assert.ok(persistence.includes("getParamHook('data')"), 'legacy ?data= + fragment #data= share reader stays supported');
  const main = read('main.js');
  assert.ok(main.includes('hashParams.get(name)'), 'hash fragment parameters are read by the deck shell');
  assert.ok(read('scripts/validate.mjs').includes("privacy.html"));
  assert.ok(read('sitemap.xml').includes('https://slideomatic.app/privacy.html'));
});

test('finding 26: one current runbook is linked and matches scripts, models and env names', () => {
  const runbook = read('docs/RUNBOOK.md');
  assert.ok(read('README.md').includes('docs/RUNBOOK.md'));
  assert.ok(read('docs/INDEX.md').includes('RUNBOOK.md'));
  const pkg = JSON.parse(read('package.json'));
  assert.ok(pkg.scripts.test.includes('tests/*.test.mjs'), 'default test gate includes parity .mjs');
  for (const script of ['check', 'lint', 'test', 'smoke']) {
    assert.ok(pkg.scripts[script], `package script ${script} exists`);
    const command = script === 'test' ? 'npm test' : `npm run ${script}`;
    assert.ok(runbook.includes(command), `runbook documents ${command}`);
  }
  const gemini = read('netlify/functions/gemini.js');
  const models = [...gemini.matchAll(/'(gemini-[a-z0-9.-]+)'/g)].map((match) => match[1]);
  for (const model of new Set(models)) {
    assert.ok(runbook.includes(model), `runbook lists allowed model ${model}`);
  }
  for (const envName of [
    'GEMINI_API_KEY',
    'PEXELS_API_KEY',
    'UNSPLASH_ACCESS_KEY',
    'SOFTSTACK_PASSPORT_SECRET',
    'CLEANUP_ADMIN_TOKEN',
    'AI_DAILY_LIMIT_PER_IP',
    'AI_DAILY_LIMIT_GLOBAL',
    'AI_HOUSE_DISABLED',
  ]) {
    assert.ok(runbook.includes(envName), `runbook documents env ${envName}`);
    assert.ok(read('docs/KEYS.md').includes(envName), `KEYS documents env ${envName}`);
  }
  assert.ok(runbook.includes('.sld') && runbook.includes('JSON container'));
  const guide = read('docs/GUIDE.md');
  assert.ok(!guide.includes('Download JSON'));
  assert.ok(guide.includes('Export .sld'));
  const archive = read('docs/archive/LAUNCH_AUDIT.md');
  assert.ok(archive.includes('Historical snapshot'));
  assert.ok(read('docs/RELEASE_NOTES.md').includes('Dated snapshots'));
  assert.ok(read('docs/TODO.md').includes('Dated note'));
});

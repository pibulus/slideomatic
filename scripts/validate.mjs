import { readFileSync, statSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');

const allowedTypes = new Set([
  'title',
  'standard',
  'scroll',
  'quote',
  'split',
  'grid',
  'pillars',
  'gallery',
  'graph',
  'image',
  'typeface',
  '_schema'  // Documentation slide type (ignored during render)
]);

const mandatoryFiles = ['slides.json', 'theme.json', 'catalog.json', 'robots.txt', 'sitemap.xml'];
const indexableHtmlPages = [
  { file: 'index.html', canonical: 'https://slideomatic.app/' },
  { file: 'collections.html', canonical: 'https://slideomatic.app/collections' },
  { file: 'branding/index.html', canonical: 'https://slideomatic.app/branding/' }
];

try {
  mandatoryFiles.forEach(assertFileExists);
  validateSlides('slides.json');
  validateOptional('guide.json', validateSlides);
  validateTheme('theme.json');
  validateCatalog('catalog.json');
  validateOptional('deck-collections.json', validateCollections);
  validateOptional('autolinks.json', validateAutolinks);
  validateTemplates();
  validateServiceWorker();
  validateSeoPortal();
  console.log('✔ Validation passed for slides, themes, catalog, templates, service worker, and SEO portal.');
} catch (error) {
  console.error('✖ Validation failed:', error.message);
  process.exitCode = 1;
}

function readJson(relativePath) {
  const absolutePath = join(root, relativePath);
  try {
    const contents = readFileSync(absolutePath, 'utf8');
    return JSON.parse(contents);
  } catch (error) {
    throw new Error(`Failed to parse ${relativePath}: ${error.message}`);
  }
}

function assertFileExists(relativePath) {
  try {
    statSync(join(root, relativePath));
  } catch {
    throw new Error(`Required file missing: ${relativePath}`);
  }
}

// Validate every starter template deck so they can't silently break.
function validateTemplates() {
  const dir = join(root, 'templates');
  if (!existsSync(dir)) return;
  const files = readdirSync(dir).filter((name) => name.endsWith('.json'));
  files.forEach((name) => validateSlides(join('templates', name)));
}

function validateSlideUnit(unit, relativePath, label) {
  if (!unit || typeof unit !== 'object') {
    throw new Error(`${relativePath}: ${label} is not an object`);
  }

  const type = unit.type ?? 'standard';
  if (!allowedTypes.has(type)) {
    throw new Error(`${relativePath}: ${label} has unsupported type "${type}"`);
  }

  if (type === 'split') {
    if (!unit.left || !unit.right) {
      throw new Error(`${relativePath}: ${label} requires both left and right columns`);
    }
  }

  if (type === 'gallery') {
    if (!Array.isArray(unit.items) || !unit.items.length) {
      throw new Error(`${relativePath}: ${label} requires a non-empty items array`);
    }
  }

  if (type === 'pillars') {
    if (!Array.isArray(unit.pillars) || !unit.pillars.length) {
      throw new Error(`${relativePath}: ${label} requires a non-empty pillars array`);
    }
  }

  if (type === 'image') {
    if (unit.image != null && typeof unit.image !== 'object') {
      throw new Error(`${relativePath}: ${label} has a malformed image field`);
    }
  }
}

function validateSlides(relativePath) {
  const raw = readJson(relativePath);
  const slides = Array.isArray(raw)
    ? raw
    : (raw && typeof raw === 'object' && Array.isArray(raw.slides) ? raw.slides : null);
  if (!Array.isArray(slides)) {
    throw new Error(`${relativePath} must export an array of slides (or an envelope with a slides array)`);
  }

  slides.forEach((slide, index) => {
    const label = `slide ${index + 1}`;
    if (!slide || typeof slide !== 'object') {
      throw new Error(`${relativePath}: ${label} is not an object`);
    }

    if (slide.frames !== undefined) {
      if (!Array.isArray(slide.frames) || !slide.frames.length) {
        throw new Error(`${relativePath}: ${label} requires a non-empty frames array`);
      }
      slide.frames.forEach((frame, frameIdx) => {
        validateSlideUnit(frame, relativePath, `${label} frame ${frameIdx + 1}`);
      });
      return;
    }

    validateSlideUnit(slide, relativePath, label);
  });
}

function validateCollections(relativePath) {
  const data = readJson(relativePath);
  const groups = Array.isArray(data?.collections) ? data.collections : [];
  groups.forEach((group) => {
    const items = Array.isArray(group?.decks) ? group.decks : [];
    items.forEach((item) => {
      if (item?.slides && !/^(https?:)?\/\//.test(item.slides)) {
        validateSlidesFile(item.slides.replace(/^\/+/, ''));
      }
      if (item?.theme && !/^(https?:)?\/\//.test(item.theme)) {
        validateThemeFile(item.theme.replace(/^\/+/, ''));
      }
    });
  });
}

function validateTheme(relativePath) {
  const theme = readJson(relativePath);
  if (!theme || typeof theme !== 'object' || Array.isArray(theme)) {
    throw new Error(`${relativePath} must export an object of CSS variables`);
  }
}

function validateCatalog(relativePath) {
  const catalog = readJson(relativePath);
  if (!Array.isArray(catalog) || !catalog.length) {
    throw new Error(`${relativePath} must export a non-empty array`);
  }

  catalog.forEach((entry, index) => {
    if (!entry || typeof entry !== 'object') {
      throw new Error(`${relativePath}: deck ${index + 1} is not an object`);
    }

    if (!entry.title) {
      throw new Error(`${relativePath}: deck ${index + 1} is missing a title`);
    }

    const slidesPath = entry.slides ?? 'slides.json';
    validateSlidesFile(slidesPath);

    if (entry.theme) {
      validateThemeFile(entry.theme);
    }
  });
}

function validateSlidesFile(relativePath) {
  assertFileExists(relativePath);
  validateSlides(relativePath);
}

function validateThemeFile(relativePath) {
  assertFileExists(relativePath);
  validateTheme(relativePath);
}

function validateOptional(relativePath, validator) {
  try {
    assertFileExists(relativePath);
  } catch {
    return;
  }
  validator(relativePath);
}

function validateAutolinks(relativePath) {
  const entries = readJson(relativePath);
  if (!Array.isArray(entries)) {
    throw new Error(`${relativePath} must export an array`);
  }
  entries.forEach((entry, index) => {
    if (!entry || typeof entry !== 'object') {
      throw new Error(`${relativePath}: entry ${index + 1} must be an object`);
    }
    if (!entry.term) {
      throw new Error(`${relativePath}: entry ${index + 1} missing "term"`);
    }
  });
}

function validateSeoPortal() {
  const sitemap = readFileSync(join(root, 'sitemap.xml'), 'utf8');
  if (!sitemap.includes('xmlns:xhtml="http://www.w3.org/1999/xhtml"')) {
    throw new Error('sitemap.xml is missing xmlns:xhtml namespace');
  }

  indexableHtmlPages.forEach(({ file, canonical }) => {
    assertFileExists(file);
    const html = readFileSync(join(root, file), 'utf8');

    if (!sitemap.includes(`<loc>${canonical}</loc>`)) {
      throw new Error(`sitemap.xml is missing <loc>${canonical}</loc> for ${file}`);
    }

    const canonicalPattern = new RegExp(
      `<link\\s+rel="canonical"\\s+href="${canonical.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`,
      'i'
    );
    if (!canonicalPattern.test(html)) {
      throw new Error(`${file}: missing self-referencing canonical ${canonical}`);
    }

    if (!html.includes('hreflang="en"') || !html.includes('hreflang="x-default"')) {
      throw new Error(`${file}: missing hreflang="en" or hreflang="x-default" link tags`);
    }

    const jsonLdMatches = [...html.matchAll(/<script\s+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)];
    if (jsonLdMatches.length === 0) {
      throw new Error(`${file}: missing <script type="application/ld+json"> structured data`);
    }

    jsonLdMatches.forEach((match, idx) => {
      try {
        const parsed = JSON.parse(match[1]);
        if (!parsed || typeof parsed !== 'object') {
          throw new Error('JSON-LD root must be an object');
        }
      } catch (err) {
        throw new Error(`${file}: invalid JSON-LD block #${idx + 1}: ${err.message}`);
      }
    });
  });
}

function validateServiceWorker() {
  const swContents = readFileSync(join(root, 'sw.js'), 'utf8');
  const match = swContents.match(/SHELL_ASSETS\s*=\s*\[([\s\S]*?)\]/);
  if (!match) {
    throw new Error('sw.js is missing SHELL_ASSETS array');
  }
  const assets = (match[1].match(/'([^']+)'/g) || []).map((s) => s.slice(1, -1));
  const assetSet = new Set(assets);

  assets.forEach((assetPath) => {
    if (assetPath === '/') return;
    assertFileExists(assetPath.replace(/^\/+/, ''));
  });

  const moduleFiles = readdirSync(join(root, 'modules')).filter((f) => f.endsWith('.js'));
  moduleFiles.forEach((file) => {
    const expected = `/modules/${file}`;
    if (!assetSet.has(expected)) {
      throw new Error(`sw.js SHELL_ASSETS is missing module ${expected}`);
    }
  });

  const cssFiles = readdirSync(join(root, 'css')).filter((f) => f.endsWith('.css'));
  cssFiles.forEach((file) => {
    const expected = `/css/${file}`;
    if (!assetSet.has(expected)) {
      throw new Error(`sw.js SHELL_ASSETS is missing stylesheet ${expected}`);
    }
  });
}

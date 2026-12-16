import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

function createMockDocument() {
  const props = new Map();
  const dataset = {};
  return {
    documentElement: {
      dataset,
      style: {
        setProperty(k, v) {
          props.set(k, String(v));
        },
        removeProperty(k) {
          props.delete(k);
        },
        getPropertyValue(k) {
          return props.get(k) || '';
        },
      },
    },
    createElement() {
      return { width: 1, height: 1, getContext: () => null };
    },
    _props: props,
  };
}

function assertThemePassesWcag(mockDoc, theme, checkContrast, resolveCanvasSamples, label) {
  const get = (prop) => mockDoc._props.get(prop);
  const canvasSamples = resolveCanvasSamples(theme);
  const minOnCanvas = (fg) => Math.min(...canvasSamples.map((bg) => checkContrast(fg, bg) || 0));

  const ink = get('--color-ink');
  const muted = get('--color-muted');
  const border = get('--slide-border-color');
  const rule = get('--color-rule');
  const subhead = get('--color-subhead');
  const linkAccent = get('--color-link-accent');

  const surface = get('--color-surface');
  const surfaceInk = get('--color-surface-ink');
  const surfaceMuted = get('--color-surface-muted');
  const photoCaptionInk = get('--photo-caption-ink');

  const surfaceAlt = get('--color-surface-alt');
  const surfaceAltInk = get('--color-surface-alt-ink');
  const surfaceAltMuted = get('--color-surface-alt-muted');

  const accent = get('--color-accent');
  const accentInk = get('--color-accent-ink');

  const badgeBg = get('--badge-bg');
  const badgeColor = get('--badge-color');

  assert.ok(minOnCanvas(ink) >= 4.5, `${label}: canvas ink ${ink} vs ${canvasSamples.join(',')} = ${minOnCanvas(ink)}`);
  assert.ok(minOnCanvas(muted) >= 4.5, `${label}: canvas muted ${muted} vs ${canvasSamples.join(',')} = ${minOnCanvas(muted)}`);
  assert.ok(minOnCanvas(subhead) >= 4.5, `${label}: subhead ${subhead} vs ${canvasSamples.join(',')} = ${minOnCanvas(subhead)}`);
  assert.ok(minOnCanvas(border) >= 3.0, `${label}: border ${border} vs ${canvasSamples.join(',')} = ${minOnCanvas(border)}`);
  assert.ok(minOnCanvas(rule) >= 3.0, `${label}: rule ${rule} vs ${canvasSamples.join(',')} = ${minOnCanvas(rule)}`);
  assert.ok(minOnCanvas(linkAccent) >= 3.0, `${label}: link accent ${linkAccent} vs ${canvasSamples.join(',')} = ${minOnCanvas(linkAccent)}`);

  const surfaceRatio = checkContrast(surfaceInk, surface) || 0;
  assert.ok(surfaceRatio >= 4.5, `${label}: surface ink ${surfaceInk} on ${surface} = ${surfaceRatio}`);
  const photoRatio = checkContrast(photoCaptionInk, surface) || 0;
  assert.ok(photoRatio >= 4.5, `${label}: photo caption ink ${photoCaptionInk} on ${surface} = ${photoRatio}`);
  const surfaceMutedRatio = checkContrast(surfaceMuted, surface) || 0;
  assert.ok(surfaceMutedRatio >= 4.5, `${label}: surface muted ${surfaceMuted} on ${surface} = ${surfaceMutedRatio}`);

  const surfaceAltRatio = checkContrast(surfaceAltInk, surfaceAlt) || 0;
  assert.ok(surfaceAltRatio >= 4.5, `${label}: pillar surface-alt ink ${surfaceAltInk} on ${surfaceAlt} = ${surfaceAltRatio}`);
  const surfaceAltMutedRatio = checkContrast(surfaceAltMuted, surfaceAlt) || 0;
  assert.ok(surfaceAltMutedRatio >= 4.5, `${label}: pillar muted ${surfaceAltMuted} on ${surfaceAlt} = ${surfaceAltMutedRatio}`);

  const accentRatio = checkContrast(accentInk, accent) || 0;
  assert.ok(accentRatio >= 4.5, `${label}: accent ink ${accentInk} on ${accent} = ${accentRatio}`);

  const badgeRatio = checkContrast(badgeColor, badgeBg) || 0;
  assert.ok(badgeRatio >= 4.5, `${label}: badge ink ${badgeColor} on ${badgeBg} = ${badgeRatio}`);
}

test('palette shuffler enforces WCAG contrast floor across 500 rolls of all theme families', async () => {
  const prevDoc = globalThis.document;
  const mockDoc = createMockDocument();
  globalThis.document = mockDoc;

  try {
    const { applyTheme, checkContrast, resolveCanvasSamples, normalizeThemeTokens } = await import('../modules/theme-manager.js');
    const { randomizeThemeForSource, themeFromAiPalette } = await import('../modules/theme-drawer.js');

    const families = [
      { source: 'theme.json', file: 'theme.json' },
      { source: 'themes/slack.json', file: 'themes/slack.json' },
      { source: 'themes/vaporwave.json', file: 'themes/vaporwave.json' },
      { source: 'themes/gameboy.json', file: 'themes/gameboy.json' },
      { source: '__local__', file: 'theme.json' },
    ];

    for (const family of families) {
      const baseTheme = normalizeThemeTokens(JSON.parse(fs.readFileSync(path.resolve(family.file), 'utf8')));
      for (let i = 0; i < 100; i += 1) {
        const shuffled = randomizeThemeForSource(family.source, baseTheme);
        applyTheme(shuffled);
        assertThemePassesWcag(
          mockDoc,
          shuffled,
          checkContrast,
          resolveCanvasSamples,
          `${family.source} roll #${i + 1}`
        );
      }
    }

    // Stress test saturated problem surfaces called out in review (violet, electric blue, deep indigo, mid-deadzone red)
    const trickyPalettes = [
      { name: 'violet canvas', background: '#6d28d9', primary: '#4c1d95', secondary: '#312e81', accent: '#facc15', text: '#1e1714' },
      { name: 'electric blue slack', background: '#2563eb', primary: '#1d4ed8', secondary: '#1e3a8a', accent: '#38bdf8', text: '#1e1714' },
      { name: 'wcag deadzone mid-blue', background: '#2e7cf6', primary: '#e53935', secondary: '#4f46e5', accent: '#ff9800', text: '#1e1714' },
      { name: 'deep indigo photo frames', background: '#1e1b4b', primary: '#312e81', secondary: '#3730a3', accent: '#f472b6', text: '#1e1714' },
    ];

    for (const palette of trickyPalettes) {
      const theme = themeFromAiPalette(palette);
      applyTheme(theme);
      assertThemePassesWcag(mockDoc, theme, checkContrast, resolveCanvasSamples, `AI palette: ${palette.name}`);
    }
  } finally {
    globalThis.document = prevDoc;
  }
});

test('all built-in themes pass runtime contrast derivation (including Slack accent ink)', async () => {
  const prevDoc = globalThis.document;
  const mockDoc = createMockDocument();
  globalThis.document = mockDoc;

  try {
    const { applyTheme, checkContrast, resolveCanvasSamples } = await import('../modules/theme-manager.js');
    const files = [
      'theme.json',
      'themes/slack.json',
      'themes/vaporwave.json',
      'themes/gameboy.json',
      'themes/case-2891982.json',
    ];

    for (const file of files) {
      const theme = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
      const applied = applyTheme(theme);
      assertThemePassesWcag(mockDoc, applied, checkContrast, resolveCanvasSamples, file);
    }
  } finally {
    globalThis.document = prevDoc;
  }
});

test('stripMarkdownForPrompt strips links, nested formatting, bare URLs, and callout markers', async () => {
  const { stripMarkdownForPrompt } = await import('../modules/utils.js');
  const { summarizeSlideForGraph } = await import('../modules/image-ai.js');

  assert.equal(
    stripMarkdownForPrompt('via [Theory Underground](https://theoryunderground.com/p/t2-models)'),
    'via Theory Underground'
  );

  assert.equal(
    stripMarkdownForPrompt('**[Photopea](https://photopea.com)** — browser editor with `PSD` support'),
    'Photopea — browser editor with PSD support'
  );

  assert.equal(
    stripMarkdownForPrompt('See [T-1000](https://en.wikipedia.org/wiki/T-1000_(Terminator)) and https://example.com/raw'),
    'See T-1000 and'
  );

  assert.equal(
    stripMarkdownForPrompt('!! **Note**: ![diagram icon](https://cdn.example.com/a.png) *clean* label'),
    'Note: diagram icon clean label'
  );

  const graphSummary = summarizeSlideForGraph({
    headline: '**Two Models** via [Theory Underground](https://theoryunderground.com)',
    description: 'Compare [Model A](https://a.example) and [Model B](https://b.example)',
    pillars: [
      { title: '**Model A**', text: 'See [Paper](https://example.org/paper.pdf)' },
      { title: '**Model B**', text: 'Read https://example.org/raw-link' },
    ],
  });

  assert.ok(!graphSummary.includes('https://'), `Summary leaked URL: ${graphSummary}`);
  assert.ok(!graphSummary.includes('[Theory Underground]'), `Summary leaked markdown link: ${graphSummary}`);
  assert.ok(graphSummary.includes('Theory Underground'), `Summary lost link label: ${graphSummary}`);
  assert.ok(graphSummary.includes('Model A'), `Summary lost pillar label: ${graphSummary}`);
});

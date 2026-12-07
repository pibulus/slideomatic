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

test('applyTheme switches font variables and sets/clears --theme-font-override across themes', async () => {
  const prevDoc = globalThis.document;
  const mockDoc = createMockDocument();
  globalThis.document = mockDoc;

  try {
    const { applyTheme } = await import('../modules/theme-manager.js');
    const defaultTheme = JSON.parse(fs.readFileSync(path.resolve('theme.json'), 'utf8'));
    const gameboyTheme = JSON.parse(fs.readFileSync(path.resolve('themes/gameboy.json'), 'utf8'));
    const slackTheme = JSON.parse(fs.readFileSync(path.resolve('themes/slack.json'), 'utf8'));

    // Default theme: no override lock, uses Inter + Space Mono
    applyTheme(defaultTheme);
    assert.ok(mockDoc._props.get('--font-sans').includes('Inter'));
    assert.ok(mockDoc._props.get('--font-mono').includes('Space Mono'));
    assert.equal(mockDoc._props.has('--theme-font-override'), false);

    // Switching to Gameboy: applies Press Start 2P and sets --theme-font-override
    applyTheme(gameboyTheme);
    assert.ok(mockDoc._props.get('--font-sans').includes('Press Start 2P'));
    assert.ok(mockDoc._props.get('--font-mono').includes('Press Start 2P'));
    assert.ok(mockDoc._props.get('--theme-font-override').includes('Press Start 2P'));
    assert.equal(mockDoc._props.get('--drawer-accent'), '#8bac0f');

    // Switching to Slack: applies Impact display & font override
    applyTheme(slackTheme);
    assert.ok(mockDoc._props.get('--font-sans').includes('Impact'));
    assert.ok(mockDoc._props.get('--font-display').includes('Impact'));
    assert.ok(mockDoc._props.get('--theme-font-override').includes('Impact'));

    // Switching back to Default: clears --theme-font-override & --font-display
    applyTheme(defaultTheme);
    assert.ok(mockDoc._props.get('--font-sans').includes('Inter'));
    assert.equal(mockDoc._props.has('--theme-font-override'), false);
    assert.equal(mockDoc._props.has('--font-display'), false);
  } finally {
    globalThis.document = prevDoc;
  }
});

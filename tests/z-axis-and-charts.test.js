import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeLayerEntry,
  getUnitLayers,
  resolveLayerById,
  getUnitHotspots,
  resolveHotspotLayer,
  walkSlideImages,
} from '../modules/slide-frames.js';
import { stripMarkdownForPrompt } from '../modules/utils.js';

function createMiniElement(tag) {
  const classes = new Set();
  const attrs = new Map();
  const el = {
    tagName: tag.toUpperCase(),
    children: [],
    childNodes: [],
    dataset: {},
    style: {},
    textContent: '',
    innerHTML: '',
    get className() {
      return Array.from(classes).join(' ');
    },
    set className(val) {
      classes.clear();
      String(val || '')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .forEach((c) => classes.add(c));
    },
    classList: {
      add(...names) {
        names.forEach((n) => classes.add(n));
      },
      remove(...names) {
        names.forEach((n) => classes.delete(n));
      },
      contains(name) {
        return classes.has(name);
      },
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    appendChild(child) {
      el.children.push(child);
      el.childNodes.push(child);
      return child;
    },
    append(...nodes) {
      nodes.forEach((node) => el.appendChild(node));
    },
    findAll(predicate) {
      const out = [];
      const walk = (node) => {
        if (predicate(node)) out.push(node);
        (node.children || []).forEach(walk);
      };
      walk(el);
      return out;
    },
  };
  return el;
}

test('Z-layer helpers normalize IDs, merge frame + root layers, and resolve hotspots', () => {
  const normalized = normalizeLayerEntry({ label: 'Show math', body: ['2 + 2 = 4'] }, 2);
  assert.equal(normalized.id, 'layer-3');
  assert.equal(normalized.label, 'Show math');
  assert.equal(normalized.title, 'Show math');

  const rootSlide = {
    badge: 'Chapter 1',
    layers: [
      { id: 'shared', label: 'Shared receipt', body: ['Root receipt'] },
      { id: 'override', label: 'Root copy', body: ['From root'] },
    ],
    frames: [
      {
        type: 'standard',
        headline: 'Frame 1',
        layers: [{ id: 'override', label: 'Frame copy', body: ['From frame'] }],
        hotspots: [
          { x: 120, y: -15, label: '1', layer: 'shared' },
          { x: 42, y: 68, title: 'Inline pin', body: ['Direct callout'] },
        ],
      },
    ],
  };

  const frame = rootSlide.frames[0];
  const merged = getUnitLayers(frame, rootSlide);
  assert.deepEqual(
    merged.map((l) => [l.id, l.label]),
    [
      ['override', 'Frame copy'],
      ['shared', 'Shared receipt'],
    ]
  );

  assert.equal(resolveLayerById('shared', frame, rootSlide)?.label, 'Shared receipt');
  assert.equal(resolveLayerById('override', frame, rootSlide)?.label, 'Frame copy');
  assert.equal(resolveLayerById('missing', frame, rootSlide), null);

  const hotspots = getUnitHotspots(frame);
  assert.equal(hotspots.length, 2);
  assert.equal(hotspots[0].x, 100);
  assert.equal(hotspots[0].y, 0);
  assert.equal(hotspots[1].label, '2');

  const fromRef = resolveHotspotLayer(hotspots[0], frame, rootSlide);
  assert.equal(fromRef?.id, 'shared');

  const fromInline = resolveHotspotLayer(hotspots[1], frame, rootSlide);
  assert.equal(fromInline?.title, 'Inline pin');
  assert.deepEqual(fromInline?.body, ['Direct callout']);
});

test('walkSlideImages discovers images inside layers and hotspots (flat and multi-frame)', () => {
  const flatSlide = {
    type: 'standard',
    image: { src: 'images/main.png' },
    layers: [{ id: 'a', image: { src: 'images/layer-a.png' } }],
    hotspots: [{ x: 50, y: 50, image: { src: 'images/pin-1.png' } }],
  };

  const foundFlat = [];
  walkSlideImages(flatSlide, ({ image, path }) => foundFlat.push([path.join('.'), image.src]));
  assert.deepEqual(foundFlat, [
    ['image', 'images/main.png'],
    ['layers.0.image', 'images/layer-a.png'],
    ['hotspots.0.image', 'images/pin-1.png'],
  ]);

  const multiSlide = {
    layers: [{ id: 'root', image: { src: 'images/root-layer.png' } }],
    frames: [
      {
        type: 'standard',
        layers: [{ id: 'f0', image: { src: 'images/frame-layer.png' } }],
      },
    ],
  };

  const foundMulti = [];
  walkSlideImages(multiSlide, ({ image, path }) => foundMulti.push([path.join('.'), image.src]));
  assert.deepEqual(foundMulti, [
    ['layers.0.image', 'images/root-layer.png'],
    ['frames.0.layers.0.image', 'images/frame-layer.png'],
  ]);
});

test('stripMarkdownForPrompt cleanly strips #layer: inline links to plain text', () => {
  assert.equal(
    stripMarkdownForPrompt('Built [30+ tools](#layer:fleet-math) without VC burn'),
    'Built 30+ tools without VC burn'
  );
  assert.equal(
    stripMarkdownForPrompt('**[Passport HMAC](#layer:passport-hmac)** verification'),
    'Passport HMAC verification'
  );
});

test('compileAutoLinkConfigs enforces whole-term boundaries', async () => {
  const { compileAutoLinkConfigs, setRichContent } = await import('../modules/slide-rendering.js');

  // Verify inline code protects `[phrase](#layer:id)` from becoming a trigger button
  const prevDoc = globalThis.document;
  globalThis.document = { createElement: createMiniElement };
  try {
    const el = createMiniElement('h2');
    setRichContent(el, 'Write `[phrase](#layer:id)` and tap [real trigger](#layer:real)');
    assert.ok(el.innerHTML.includes('<code>[phrase](#layer:id)</code>'), `Code span got mangled: ${el.innerHTML}`);
    assert.ok(el.innerHTML.includes('data-layer-id="real"'), `Real trigger missing: ${el.innerHTML}`);
    assert.equal((el.innerHTML.match(/class="z-trigger"/g) || []).length, 1);
  } finally {
    globalThis.document = prevDoc;
  }

  const configs = compileAutoLinkConfigs([
    { term: 'Nike', search: 'Nike brand' },
    { term: '100 Gecs', search: '100 Gecs band' },
    { term: 'C++', url: 'https://isocpp.org' },
  ]);

  const nike = configs.find((c) => c.term === 'Nike');
  assert.ok(nike.regex.test('Nike dropped a shoe'));
  nike.regex.lastIndex = 0;
  assert.ok(nike.regex.test("Nike's logo"));
  nike.regex.lastIndex = 0;
  assert.equal(nike.regex.test('Nikesh built it'), false);
  nike.regex.lastIndex = 0;
  assert.equal(nike.regex.test('Bernike smiled'), false);

  const gecs = configs.find((c) => c.term === '100 Gecs');
  assert.ok(gecs.regex.test('Listening to 100 Gecs now'));
  gecs.regex.lastIndex = 0;
  assert.equal(gecs.regex.test('2100 Gecs'), false);

  const cpp = configs.find((c) => c.term === 'C++');
  assert.ok(cpp.regex.test('Written in C++ today'));
});

test('formatChartValue and createVectorChart plot negative values on a diverging zero baseline', async () => {
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement: createMiniElement,
  };

  try {
    const { formatChartValue, createVectorChart } = await import('../modules/slide-rendering.js');

    assert.equal(formatChartValue(-40, '$', '%'), '-$40%');
    assert.equal(formatChartValue(-40, '', '%'), '-40%');
    assert.equal(formatChartValue(25, '$', ''), '$25');
    assert.equal(formatChartValue(0, '', '%'), '0%');

    // Positive-only hbar stays non-diverging
    const posChart = createVectorChart({
      chart: 'hbar',
      unit: '%',
      items: [
        { label: 'Alpha', value: 50 },
        { label: 'Beta', value: 100 },
      ],
    });
    assert.equal(posChart.classList.contains('vector-chart--diverging'), false);

    // Diverging hbar plots negative values left of zero and positive right of zero
    const divHbar = createVectorChart({
      chart: 'hbar',
      unit: '%',
      items: [
        { label: 'Cost', value: -40 },
        { label: 'Speed', value: 60 },
        { label: 'Flat', value: 0 },
      ],
    });
    assert.equal(divHbar.classList.contains('vector-chart--diverging'), true);

    const hZeroLines = divHbar.findAll((n) => n.classList.contains('vector-chart__zero-line--v'));
    assert.equal(hZeroLines.length, 3);
    assert.equal(hZeroLines[0].style.left, '40.00%');

    const hFills = divHbar.findAll((n) => n.classList.contains('vector-chart__hbar-fill'));
    assert.equal(hFills[0].dataset.sign, 'negative');
    assert.equal(hFills[0].classList.contains('vector-chart__hbar-fill--negative'), true);
    assert.equal(hFills[0].style.left, '0.00%');
    assert.equal(hFills[0].style.width, '40%');

    assert.equal(hFills[1].dataset.sign, 'positive');
    assert.equal(hFills[1].style.left, '40.00%');
    assert.equal(hFills[1].style.width, '60%');

    assert.equal(hFills[2].dataset.sign, 'zero');
    assert.equal(hFills[2].style.width, '0%');

    // Diverging vertical bar plots negative values downward from zero line
    const divBar = createVectorChart({
      chart: 'bar',
      prefix: '$',
      items: [
        { label: 'Savings', value: -40 },
        { label: 'Revenue', value: 60 },
      ],
    });
    assert.equal(divBar.classList.contains('vector-chart--diverging'), true);

    const vZeroLines = divBar.findAll((n) => n.classList.contains('vector-chart__zero-line--h'));
    assert.equal(vZeroLines.length, 2);
    assert.equal(vZeroLines[0].style.top, '60.00%');

    const vFills = divBar.findAll((n) => n.classList.contains('vector-chart__bar-fill'));
    assert.equal(vFills[0].dataset.sign, 'negative');
    assert.equal(vFills[0].classList.contains('vector-chart__bar-fill--negative'), true);
    assert.equal(vFills[0].style.top, '60.00%');
    assert.equal(vFills[0].style.height, '40%');

    assert.equal(vFills[1].dataset.sign, 'positive');
    assert.equal(vFills[1].style.bottom, '40.00%');
    assert.equal(vFills[1].style.height, '60%');

    const vVals = divBar.findAll((n) => n.classList.contains('vector-chart__bar-value'));
    assert.equal(vVals[0].textContent, '-$40');
    assert.equal(vVals[1].textContent, '$60');
  } finally {
    globalThis.document = prevDoc;
  }
});

test('Letter #002 regressions: quote image-bg stays direct child, split renders footnote, image supports captionPosition below', async () => {
  const prevDoc = globalThis.document;
  const prevNode = globalThis.Node;
  const prevIO = globalThis.IntersectionObserver;

  const createRichMiniElement = (tag) => {
    const el = createMiniElement(tag);
    el.nodeType = 1;
    el.parentNode = null;
    Object.defineProperty(el, 'firstChild', {
      get() {
        return el.childNodes[0] || null;
      },
    });
    const origAppendChild = el.appendChild;
    el.appendChild = (child) => {
      if (child.parentNode && child.parentNode !== el) {
        child.parentNode.removeChild(child);
      }
      child.parentNode = el;
      return origAppendChild(child);
    };
    el.insertBefore = (child, ref) => {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = el;
      const idx = ref ? el.childNodes.indexOf(ref) : -1;
      if (idx === -1) {
        el.children.push(child);
        el.childNodes.push(child);
      } else {
        el.children.splice(idx, 0, child);
        el.childNodes.splice(idx, 0, child);
      }
      return child;
    };
    el.removeChild = (child) => {
      const idx = el.childNodes.indexOf(child);
      if (idx >= 0) el.childNodes.splice(idx, 1);
      const cIdx = el.children.indexOf(child);
      if (cIdx >= 0) el.children.splice(cIdx, 1);
      child.parentNode = null;
      return child;
    };
    el.querySelectorAll = () => [];
    el.querySelector = () => null;
    el.addEventListener = () => {};
    return el;
  };

  globalThis.Node = { ELEMENT_NODE: 1 };
  globalThis.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  globalThis.document = {
    createElement: createRichMiniElement,
    createTreeWalker: () => ({ nextNode: () => null }),
  };

  try {
    const { createSlide } = await import('../modules/slide-rendering.js');

    // 1. Flat quote image-bg keeps .slide__quote-bg-img as direct child of <section>
    const quoteSlide = createSlide({
      type: 'quote',
      variant: 'image-bg',
      quote: 'Price is a hallucination.',
      attribution: 'Behavioral Economics 101',
      footnote: 'Source: Kahneman & Tversky',
      image: { src: 'images/lofi-blur.jpg' },
    }, 0);
    const directImg = quoteSlide.children.find((c) => c.classList.contains('slide__quote-bg-img'));
    const contentEl = quoteSlide.children.find((c) => c.classList.contains('slide__content'));
    assert.ok(directImg, 'Flat quote image-bg must keep .slide__quote-bg-img as direct child of section');
    assert.equal(
      contentEl.findAll((n) => n.classList.contains('slide__quote-bg-img')).length,
      0,
      '.slide__quote-bg-img must not be trapped inside .slide__content'
    );
    assert.equal(
      contentEl.findAll((n) => n.classList.contains('slide__footnote')).length,
      1,
      'Quote slide should render its footnote'
    );

    // 2. Multi-frame quote image-bg keeps .slide__quote-bg-img as direct child of .slide__frame
    const multiQuote = createSlide({
      badge: 'Chapter 9',
      frames: [
        {
          type: 'quote',
          variant: 'image-bg',
          quote: 'Every frame deserves full bleed.',
          image: { src: 'images/lofi-blur.jpg' },
        },
      ],
    }, 1);
    const frameEl = multiQuote.findAll((n) => n.classList.contains('slide__frame'))[0];
    assert.ok(
      frameEl.children.some((c) => c.classList.contains('slide__quote-bg-img')),
      'Multi-frame quote image-bg must keep .slide__quote-bg-img as direct child of .slide__frame'
    );

    // 3. Split slide renders root slide.footnote
    const splitSlide = createSlide({
      type: 'split',
      headline: 'Compare',
      left: { headline: 'A', body: 'Left side' },
      right: { headline: 'B', body: 'Right side' },
      footnote: 'FTC 2026 Report',
    }, 2);
    assert.equal(
      splitSlide.findAll((n) => n.classList.contains('slide__footnote')).length,
      1,
      'Split slide must render root slide.footnote'
    );

    // 4. Image slide with captionPosition: "below" appends caption outside .slide__image-wrapper
    const belowImgSlide = createSlide({
      type: 'image',
      caption: 'Pin 5 stays uncovered.',
      captionPosition: 'below',
      image: { src: 'images/risograph.webp', alt: 'Diagram' },
    }, 3);
    assert.equal(belowImgSlide.classList.contains('slide--image--caption-below'), true);
    const imgWrapper = belowImgSlide.findAll((n) => n.classList.contains('slide__image-wrapper'))[0];
    assert.equal(
      imgWrapper.findAll((n) => n.classList.contains('slide__image-caption')).length,
      0,
      'captionPosition: "below" must not overlay inside .slide__image-wrapper'
    );
    const belowCap = belowImgSlide.findAll((n) => n.classList.contains('slide__image-caption--below'))[0];
    assert.ok(belowCap, 'captionPosition: "below" must render .slide__image-caption--below');

    // 5. Image slide with hotspots defaults to caption below unless overlay is requested
    const hotspotImgSlide = createSlide({
      type: 'image',
      caption: 'Auto-below with hotspots',
      image: { src: 'images/risograph.webp', alt: 'Wireframe' },
      hotspots: [{ x: 50, y: 85, label: '5', title: 'Exit tax', body: ['No overlap!'] }],
    }, 4);
    assert.equal(hotspotImgSlide.classList.contains('slide--image--caption-below'), true);
  } finally {
    globalThis.document = prevDoc;
    globalThis.Node = prevNode;
    globalThis.IntersectionObserver = prevIO;
  }
});

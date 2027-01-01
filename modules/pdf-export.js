// ═══════════════════════════════════════════════════════════════════════════
// PDF Export Helper (Lazy-Image Hydration, Isolated 1920x1080 Stage, Multi-Frame)
// ═══════════════════════════════════════════════════════════════════════════

import { loadLazyImage } from './lazy-images.js';
import { slides as slidesState } from './state.js';
import { walkSlideImages } from './slide-frames.js';
import { deriveDeckName } from './utils.js';

const HTML2CANVAS_SRC = new URL('./vendor/html2canvas.esm.js', import.meta.url).href;
const JSPDF_SRC = new URL('./vendor/jspdf.umd.min.js', import.meta.url).href;
const EXPORT_WIDTH = 1920;
const EXPORT_HEIGHT = 1080;

let html2canvasPromise = null;
let jsPdfPromise = null;

function loadHtml2Canvas() {
  if (!html2canvasPromise) {
    html2canvasPromise = import(HTML2CANVAS_SRC).then((mod) => mod.default || mod);
  }
  return html2canvasPromise;
}

function loadJsPdf() {
  if (!jsPdfPromise) {
    jsPdfPromise = loadScript(JSPDF_SRC, () => window.jspdf?.jsPDF)
      .then((jsPDF) => ({ jsPDF }));
  }
  return jsPdfPromise;
}

function loadScript(src, getGlobal) {
  const existingGlobal = getGlobal();
  if (existingGlobal) return Promise.resolve(existingGlobal);

  return new Promise((resolve, reject) => {
    const existingScript = document.querySelector(`script[src="${src}"]`);
    const script = existingScript || document.createElement('script');

    const handleLoad = () => {
      const loadedGlobal = getGlobal();
      if (loadedGlobal) {
        resolve(loadedGlobal);
        return;
      }
      reject(new Error(`Loaded ${src}, but expected global was missing`));
    };

    script.addEventListener('load', handleLoad, { once: true });
    script.addEventListener('error', () => reject(new Error(`Failed to load ${src}`)), { once: true });

    if (!existingScript) {
      script.src = src;
      script.async = true;
      document.head.appendChild(script);
    } else {
      setTimeout(handleLoad, 0);
    }
  });
}

function sanitizeFileName(name = 'slideomatic') {
  return (
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/(^-|-$)/g, '') || 'slideomatic'
  );
}

function getDeckName() {
  const titleInput = /** @type {HTMLInputElement|null} */ (document.getElementById('deck-title-input'));
  if (titleInput?.value?.trim()) return titleInput.value.trim();
  return deriveDeckName(slidesState) || 'slideomatic';
}

async function hydrateImages(root) {
  const imgs = Array.from(root.querySelectorAll('img'));
  imgs.forEach((img) => {
    if (img.dataset?.src) {
      loadLazyImage(img);
    }
    img.loading = 'eager';
  });

  await Promise.all(
    imgs.map((img) => {
      if (img.complete && img.naturalWidth > 0) return Promise.resolve();
      return new Promise((resolve) => {
        const timer = setTimeout(resolve, 4000);
        const done = () => {
          clearTimeout(timer);
          resolve();
        };
        img.addEventListener('load', done, { once: true });
        img.addEventListener('error', done, { once: true });
      });
    })
  );

  return imgs
    .filter((img) => !img.complete || img.naturalWidth === 0)
    .map((img) => ({
      src: img.currentSrc || img.getAttribute?.('src') || img.dataset?.src || '',
      alt: img.alt || '',
    }));
}

/**
 * Pure page/image inventory used by PDF preflight and tests. Multi-frame slides
 * flatten to one visible raster page per frame (`1.1`, `1.2`, ...).
 */
export function collectPdfPageImageInventory(slideArray = slidesState) {
  const pages = [];
  const list = Array.isArray(slideArray) ? slideArray : [];
  list.forEach((slide, slideIdx) => {
    const frameCount = Array.isArray(slide?.frames) && slide.frames.length > 0
      ? slide.frames.length
      : 1;
    const byFrame = Array.from({ length: frameCount }, () => []);
    walkSlideImages(slide, ({ image, frameIndex, isLegacyGraphData }) => {
      const idx = Number.isInteger(frameIndex) && frameIndex >= 0 && frameIndex < frameCount
        ? frameIndex
        : 0;
      if (typeof image === 'string') {
        if (isLegacyGraphData && image) byFrame[idx].push({ src: image, alt: '', missingLocal: false });
        return;
      }
      if (!image || typeof image !== 'object') return;
      const src = typeof image.src === 'string' ? image.src : '';
      const missingLocal =
        image.localAssetMissing === true || src.startsWith('local-asset://');
      if (!src && !missingLocal) return;
      byFrame[idx].push({ src, alt: image.alt || '', missingLocal });
    });
    byFrame.forEach((images, frameIdx) => {
      const label = frameCount > 1 ? `${slideIdx + 1}.${frameIdx + 1}` : `${slideIdx + 1}`;
      pages.push({ label, images });
    });
  });
  return pages;
}

function checkImageSource(src, timeoutMs = 4000) {
  if (typeof Image === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve({ ok: true });
  }
  if (typeof src !== 'string' || !src) {
    return Promise.resolve({ ok: false, reason: 'image source is empty' });
  }
  if (src.startsWith('local-asset://')) {
    return Promise.resolve({ ok: false, reason: 'local image was not hydrated' });
  }
  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(result);
    };
    const timer = setTimeout(
      () => finish({ ok: false, reason: 'image load timed out' }),
      timeoutMs,
    );
    if (/^https?:/i.test(src)) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      if (!img.naturalWidth || !img.naturalHeight) {
        finish({ ok: false, reason: 'image decoded empty' });
        return;
      }
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 1;
        canvas.height = 1;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('No 2D canvas context');
        context.drawImage(img, 0, 0, 1, 1);
        context.getImageData(0, 0, 1, 1);
      } catch {
        finish({ ok: false, reason: 'cross-origin image cannot be captured' });
        return;
      }
      finish({ ok: true });
    };
    img.onerror = () => finish({ ok: false, reason: 'image could not load' });
    img.src = src;
  });
}

export async function preflightPdfImages(slideArray = slidesState) {
  const inventory = collectPdfPageImageInventory(slideArray);
  const sourceChecks = new Map();
  const issues = [];
  for (const page of inventory) {
    for (const image of page.images) {
      if (image.missingLocal) {
        issues.push({
          label: page.label,
          alt: image.alt,
          src: image.src || 'local-asset://missing',
          reason: 'local image is missing',
        });
        continue;
      }
      if (!sourceChecks.has(image.src)) {
        sourceChecks.set(image.src, checkImageSource(image.src));
      }
      const result = await sourceChecks.get(image.src);
      if (!result.ok) {
        issues.push({
          label: page.label,
          alt: image.alt,
          src: image.src,
          reason: result.reason,
        });
      }
    }
  }
  return { inventory, issues };
}

function pdfPreflightError(issues) {
  const labels = Array.from(new Set(issues.map((issue) => issue.label)));
  const error = new Error(
    `PDF preflight found ${issues.length} image issue${issues.length === 1 ? '' : 's'} on page${labels.length === 1 ? '' : 's'} ${labels.join(', ')}.`,
  );
  error.code = 'PDF_IMAGE_PREFLIGHT';
  error.issues = issues;
  return error;
}

function prepareClone(node) {
  node.style.position = 'relative';
  node.style.visibility = 'visible';
  node.style.opacity = '1';
  node.style.transform = 'none';
  node.style.left = 'auto';
  node.style.top = 'auto';
  node.style.right = 'auto';
  node.style.bottom = 'auto';
  node.style.width = `${EXPORT_WIDTH}px`;
  node.style.minHeight = `${EXPORT_HEIGHT}px`;
  node.style.height = 'auto';
  node.style.maxHeight = 'none';
  node.style.overflow = 'visible';
  node.style.webkitMaskImage = 'none';
  node.style.maskImage = 'none';
  node.style.setProperty('--hud-clearance', '0px');
  node.classList.remove('is-active', 'is-active-frame', 'is-leaving', 'is-scrollable');

  // Remove interactive overlays not meant for static PDF pages
  node
    .querySelectorAll('.slide__frame-rail, .slide__frame-cue, .image-placeholder__magic-btn, .z-layer-strip, .z-hotspots, .z-trigger__plus')
    .forEach((el) => el.remove());

  // Replace cross-origin iframes in the PDF clone with a clean static card
  node.querySelectorAll('iframe.video-card__iframe').forEach((iframe) => {
    const placeholder = document.createElement('div');
    placeholder.className = 'video-card__play';
    placeholder.textContent = iframe.title || 'Embedded Video';
    iframe.replaceWith(placeholder);
  });

  return node;
}

/**
 * Flatten DOM slides into PDF pages: single-frame slides produce 1 page;
 * multi-frame slides produce 1 page per vertical frame (inheriting the pinned badge).
 */
function buildExportPages(slideEls) {
  const pages = [];
  slideEls.forEach((slideEl, slideIdx) => {
    if (slideEl.classList.contains('slide--multiframe')) {
      const pinnedBadge = slideEl.querySelector(':scope > .badge--pinned');
      const frameEls = Array.from(slideEl.querySelectorAll('.slide__frame'));
      frameEls.forEach((frameEl, frameIdx) => {
        const wrapper = document.createElement('section');
        wrapper.className = frameEl.className.replace(/\bslide__frame\b/, 'slide');
        const frameFont = frameEl.style.fontFamily || slideEl.style.fontFamily;
        if (frameFont) wrapper.style.fontFamily = frameFont;
        if (pinnedBadge) {
          const badgeClone = pinnedBadge.cloneNode(true);
          badgeClone.classList.remove('badge--pinned');
          wrapper.appendChild(badgeClone);
        }
        Array.from(frameEl.childNodes).forEach((child) => {
          wrapper.appendChild(child.cloneNode(true));
        });
        pages.push({ label: `${slideIdx + 1}.${frameIdx + 1}`, node: wrapper });
      });
    } else {
      pages.push({ label: `${slideIdx + 1}`, node: slideEl.cloneNode(true) });
    }
  });
  return pages;
}

export async function exportDeckToPdf(filename, { allowMissingImages = false } = {}) {
  const slideEls = Array.from(document.querySelectorAll('#slides > .slide'));
  if (!slideEls.length) {
    throw new Error('No slides to export');
  }

  const preflight = await preflightPdfImages(slidesState);
  if (preflight.issues.length > 0 && !allowMissingImages) {
    throw pdfPreflightError(preflight.issues);
  }

  try {
    await document.fonts?.ready;
  } catch (error) {
    console.warn('Fonts did not finish loading before PDF render:', error);
  }

  const html2canvas = await loadHtml2Canvas();
  const { jsPDF } = await loadJsPdf();

  const pdf = new jsPDF({ orientation: 'landscape', unit: 'px', format: 'a4', compress: true });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();

  const rootStyle = getComputedStyle(document.documentElement);
  const bgColor = rootStyle.getPropertyValue('--color-bg').trim() || '#fffef7';
  const bgSurface = rootStyle.getPropertyValue('--background-surface').trim() || bgColor;

  // Isolated 1920x1080 offscreen host immune to Overview mode, Edit Drawer, or mobile width
  const tempHost = document.createElement('div');
  tempHost.style.position = 'fixed';
  tempHost.style.left = '-10000px';
  tempHost.style.top = '0';
  tempHost.style.width = `${EXPORT_WIDTH}px`;
  tempHost.style.minHeight = `${EXPORT_HEIGHT}px`;
  tempHost.style.background = bgSurface;
  tempHost.style.pointerEvents = 'none';
  tempHost.style.zIndex = '-1';
  document.body.appendChild(tempHost);

  const exportPages = buildExportPages(slideEls);
  let rendered = 0;
  const failedSlides = [];
  const missingImagePages = [];
  const unexpectedIssues = [];

  try {
    for (let i = 0; i < exportPages.length; i += 1) {
      const { label, node } = exportPages[i];
      try {
        prepareClone(node);
        tempHost.appendChild(node);
        try {
          const pageImageIssues = await hydrateImages(node);
          if (pageImageIssues.length > 0) {
            const entries = pageImageIssues.map((image) => ({
              label,
              alt: image.alt,
              src: image.src,
              reason: 'image failed during render',
            }));
            unexpectedIssues.push(...entries);
            if (!allowMissingImages) {
              failedSlides.push(label);
              continue;
            }
            missingImagePages.push({ label, images: pageImageIssues });
          }
          await new Promise((resolve) => requestAnimationFrame(resolve));
          const canvas = await html2canvas(node, {
            backgroundColor: bgColor,
            scale: 1.5,
            width: EXPORT_WIDTH,
            windowWidth: EXPORT_WIDTH,
            windowHeight: EXPORT_HEIGHT,
            useCORS: true,
          });

          const ratio = Math.min(pageWidth / canvas.width, pageHeight / canvas.height);
          const imgWidth = canvas.width * ratio;
          const imgHeight = canvas.height * ratio;
          const x = (pageWidth - imgWidth) / 2;
          const y = (pageHeight - imgHeight) / 2;

          if (rendered > 0) {
            pdf.addPage();
          }
          const imgData = canvas.toDataURL('image/png', 0.96);
          pdf.addImage(imgData, 'PNG', x, y, imgWidth, imgHeight, undefined, 'FAST');
          rendered += 1;
        } finally {
          if (node.parentNode === tempHost) {
            tempHost.removeChild(node);
          }
        }
      } catch (slideError) {
        console.warn(`PDF export: skipping page ${label}`, slideError);
        failedSlides.push(label);
      }
    }
  } finally {
    if (tempHost.parentNode) {
      tempHost.parentNode.removeChild(tempHost);
    }
  }

  if (unexpectedIssues.length > 0 && !allowMissingImages) {
    throw pdfPreflightError(unexpectedIssues);
  }
  if (rendered === 0) {
    throw new Error('PDF export failed: no slides could be rendered.');
  }

  const finalName = `${sanitizeFileName(filename || getDeckName())}.pdf`;
  pdf.setProperties?.({
    title: filename || getDeckName(),
    subject: 'Visible frames only — edit, notes and depth data stay in the .sld deck',
  });
  pdf.save(finalName);
  return {
    name: finalName,
    rendered,
    total: exportPages.length,
    failedSlides,
    missingImagePages,
    partial: missingImagePages.length > 0 || failedSlides.length > 0,
    visibleFramesOnly: true,
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// Base64 Tokens Module (Multi-Frame & Collision-Safe)
// ═══════════════════════════════════════════════════════════════════════════

import { formatBytes } from './utils.js';
import { walkSlideImages } from './slide-frames.js';

function shortFingerprint(str) {
  if (typeof str !== 'string' || !str) return '0000';
  let hash = 2166136261;
  const step = Math.max(1, Math.floor(str.length / 256));
  for (let i = 0; i < str.length; i += step) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).slice(0, 6);
}

function createBase64Token(imageData) {
  if (typeof imageData === 'string') {
    const approxBytes = Math.round((imageData.length * 3) / 4);
    return `{{BASE64_IMAGE: image, ${formatBytes(approxBytes)}, #${shortFingerprint(imageData)}}}`;
  }
  const filename = imageData?.originalFilename || 'image';
  const rawSize =
    imageData?.compressedSize ||
    (typeof imageData?.src === 'string' ? Math.round((imageData.src.length * 3) / 4) : 0);
  const size = rawSize ? formatBytes(rawSize) : 'unknown size';
  const sig = typeof imageData?.src === 'string' ? `, #${shortFingerprint(imageData.src)}` : '';
  return `{{BASE64_IMAGE: ${filename}, ${size}${sig}}}`;
}

function isBase64Token(str) {
  return typeof str === 'string' && str.startsWith('{{BASE64_IMAGE:');
}

function getAtPath(obj, path) {
  return path.reduce((node, key) => node?.[key], obj);
}

function collectEntries(slide) {
  const entries = [];
  walkSlideImages(slide, (entry) => entries.push(entry));
  return entries;
}

function prepareSlideForEditing(slide) {
  const clone = JSON.parse(JSON.stringify(slide));
  collectEntries(clone).forEach(({ container, key, image }) => {
    if (typeof image === 'string' && image.startsWith('data:image')) {
      container[key] = createBase64Token(image);
    } else if (image && typeof image === 'object' && typeof image.src === 'string' && image.src.startsWith('data:image')) {
      container[key] = { ...image, src: createBase64Token(image) };
    }
  });
  return clone;
}

function restoreBase64FromTokens(editedSlide, originalSlide) {
  const result = JSON.parse(JSON.stringify(editedSlide));
  const tokenMap = new Map();

  collectEntries(originalSlide).forEach(({ image }) => {
    if (typeof image === 'string' && image.startsWith('data:image')) {
      tokenMap.set(createBase64Token(image), image);
    } else if (image && typeof image === 'object' && typeof image.src === 'string' && image.src.startsWith('data:image')) {
      tokenMap.set(createBase64Token(image), image.src);
    }
  });

  collectEntries(result).forEach(({ container, key, image, path }) => {
    const orig = getAtPath(originalSlide, path);

    if (typeof image === 'string' && isBase64Token(image)) {
      const fromMap = tokenMap.get(image);
      const fromPos = typeof orig === 'string' && orig.startsWith('data:image') ? orig : null;
      container[key] = fromMap || fromPos || '';
      return;
    }

    if (image && typeof image === 'object' && isBase64Token(image.src)) {
      const fromMap = tokenMap.get(image.src);
      const fromPos =
        orig && typeof orig === 'object' && typeof orig.src === 'string' && orig.src.startsWith('data:image')
          ? orig.src
          : null;
      if (fromMap || fromPos) {
        image.src = fromMap || fromPos;
      } else {
        console.warn('Base64 token had no matching original image — blanking src');
        image.src = '';
      }
    }
  });

  return result;
}

export {
  createBase64Token,
  isBase64Token,
  prepareSlideForEditing,
  restoreBase64FromTokens,
  formatBytes,
};

// ═══════════════════════════════════════════════════════════════════════════
// Slide Frames Module
// ═══════════════════════════════════════════════════════════════════════════
//
// Canonical helpers for modular multi-frame slides (`slide.frames: [...]`)
// and recursive image walking across single-frame and multi-frame slides.
//
// Backward-compatible contract:
// - Single-frame slides remain flat objects (`{ type: 'standard', ... }`).
// - Multi-frame slides carry `frames: [ { type, ... }, ... ]` alongside
//   optional slide-level `badge`, `font`, `notes`, and `frameMode`.
//
// ═══════════════════════════════════════════════════════════════════════════

const ROOT_META_KEYS = new Set(['badge', 'font', 'notes', 'speaker_notes', 'frameMode']);

export function isMultiFrame(slide) {
  return Boolean(slide && Array.isArray(slide.frames) && slide.frames.length > 0);
}

export function getFrameCount(slide) {
  return isMultiFrame(slide) ? slide.frames.length : 1;
}

export function getFrames(slide) {
  if (!slide) return [];
  return isMultiFrame(slide) ? slide.frames : [slide];
}

export function clampFrameIndex(slide, frameIndex = 0) {
  const count = getFrameCount(slide);
  if (frameIndex === 'last') return Math.max(0, count - 1);
  const numeric = Number.isFinite(Number(frameIndex)) ? Math.floor(Number(frameIndex)) : 0;
  return Math.max(0, Math.min(numeric, count - 1));
}

export function getFrameAt(slide, frameIndex = 0) {
  if (!slide) return null;
  if (!isMultiFrame(slide)) return slide;
  return slide.frames[clampFrameIndex(slide, frameIndex)] || slide.frames[0];
}

function deepClone(obj) {
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(obj);
    } catch {
      // Fall back to JSON clone
    }
  }
  return JSON.parse(JSON.stringify(obj));
}

function extractFrameFields(slide) {
  const frame = {};
  for (const [key, value] of Object.entries(slide || {})) {
    if (key === 'frames' || key === 'frameMode') continue;
    // Keep per-frame badge/notes only if already inside a frame; root keeps slide-level badge/font
    if (key === 'badge' || key === 'font') continue;
    frame[key] = deepClone(value);
  }
  if (!frame.type) frame.type = 'standard';
  return frame;
}

/**
 * Promote a single-frame slide to multi-frame or insert a new frame into an
 * existing multi-frame slide. Returns `{ slide, nextFrameIndex }`.
 */
export function addFrameToSlide(slide, newFrame, insertAfterIndex = 0) {
  const frameToInsert = deepClone(newFrame || {
    type: 'standard',
    headline: 'Next step',
    body: ['Add the next idea, equation, or image here.'],
  });
  delete frameToInsert.frames;
  delete frameToInsert.badge;

  if (isMultiFrame(slide)) {
    const nextSlide = deepClone(slide);
    const idx = clampFrameIndex(nextSlide, insertAfterIndex);
    nextSlide.frames.splice(idx + 1, 0, frameToInsert);
    return { slide: nextSlide, nextFrameIndex: idx + 1 };
  }

  const baseFrame = extractFrameFields(slide);
  const promoted = {};
  if (slide?.badge !== undefined) promoted.badge = slide.badge;
  if (slide?.font) promoted.font = slide.font;
  if (slide?.frameMode) promoted.frameMode = slide.frameMode;
  promoted.frames = [baseFrame, frameToInsert];
  return { slide: promoted, nextFrameIndex: 1 };
}

/**
 * Duplicate the active frame immediately after itself — ideal for progressive
 * step-by-step reveals (append a bullet, code/equation block, chart, or image).
 */
export function duplicateFrameStep(slide, activeFrameIndex = 0) {
  const sourceFrame = getFrameAt(slide, activeFrameIndex);
  const clonedStep = isMultiFrame(slide)
    ? deepClone(sourceFrame)
    : extractFrameFields(slide);
  return addFrameToSlide(slide, clonedStep, activeFrameIndex);
}

/**
 * Update a single frame inside a slide (or return the updated slide if flat).
 */
export function updateFrameInSlide(slide, frameIndex, updatedFrame) {
  if (!isMultiFrame(slide)) {
    return updatedFrame;
  }
  const nextSlide = deepClone(slide);
  const idx = clampFrameIndex(nextSlide, frameIndex);
  const cleaned = deepClone(updatedFrame);
  delete cleaned.frames;
  nextSlide.frames[idx] = cleaned;
  return nextSlide;
}

/**
 * Remove a frame at `frameIndex`. If only one frame remains, unwraps cleanly
 * back into a standard single-frame slide while keeping root metadata.
 */
export function removeFrameFromSlide(slide, frameIndex) {
  if (!isMultiFrame(slide)) {
    return { slide, nextFrameIndex: 0 };
  }
  const nextSlide = deepClone(slide);
  const idx = clampFrameIndex(nextSlide, frameIndex);
  if (nextSlide.frames.length <= 1) {
    return { slide: unwrapSingleFrame(nextSlide), nextFrameIndex: 0 };
  }
  nextSlide.frames.splice(idx, 1);
  if (nextSlide.frames.length === 1) {
    return { slide: unwrapSingleFrame(nextSlide), nextFrameIndex: 0 };
  }
  return {
    slide: nextSlide,
    nextFrameIndex: Math.min(idx, nextSlide.frames.length - 1),
  };
}

export function unwrapSingleFrame(slide) {
  if (!isMultiFrame(slide) || slide.frames.length !== 1) return slide;
  const onlyFrame = deepClone(slide.frames[0]);
  const result = { ...onlyFrame };
  for (const key of ROOT_META_KEYS) {
    if (key === 'frameMode') continue;
    if (slide[key] !== undefined && result[key] === undefined) {
      result[key] = deepClone(slide[key]);
    }
  }
  delete result.frames;
  return result;
}

export function moveFrameInSlide(slide, frameIndex, delta) {
  if (!isMultiFrame(slide)) {
    return { slide, nextFrameIndex: 0, moved: false };
  }
  const from = clampFrameIndex(slide, frameIndex);
  const to = from + delta;
  if (to < 0 || to >= slide.frames.length) {
    return { slide, nextFrameIndex: from, moved: false };
  }
  const nextSlide = deepClone(slide);
  const [movedItem] = nextSlide.frames.splice(from, 1);
  nextSlide.frames.splice(to, 0, movedItem);
  return { slide: nextSlide, nextFrameIndex: to, moved: true };
}

/**
 * Derive a clean human title for any slide (flat or multi-frame).
 */
export function deriveSlideTitle(slide) {
  if (!slide || typeof slide !== 'object') return '';
  const first = getFrameAt(slide, 0);
  return (
    slide.title ||
    slide.headline ||
    slide.quote ||
    first?.title ||
    first?.headline ||
    first?.quote ||
    slide.badge ||
    first?.badge ||
    ''
  );
}

/**
 * Walk every image slot in a slide (both flat slides and multi-frame slides).
 * Calls `visitor({ container, key, image, path, frameIndex, isLegacyGraphData })`.
 */
export function walkSlideImages(slide, visitor) {
  if (!slide || typeof slide !== 'object' || typeof visitor !== 'function') return;

  const visitUnit = (unit, basePath, frameIndex) => {
    if (!unit || typeof unit !== 'object') return;

    if (unit.image !== undefined && unit.image !== null) {
      visitor({
        container: unit,
        key: 'image',
        image: unit.image,
        path: [...basePath, 'image'],
        frameIndex,
      });
    }

    if (typeof unit.imageData === 'string' && unit.imageData) {
      visitor({
        container: unit,
        key: 'imageData',
        image: unit.imageData,
        path: [...basePath, 'imageData'],
        frameIndex,
        isLegacyGraphData: true,
      });
    }

    if (Array.isArray(unit.media)) {
      unit.media.forEach((entry, idx) => {
        if (entry && entry.image !== undefined && entry.image !== null) {
          visitor({
            container: entry,
            key: 'image',
            image: entry.image,
            path: [...basePath, 'media', idx, 'image'],
            frameIndex,
          });
        }
      });
    }

    if (Array.isArray(unit.items)) {
      unit.items.forEach((entry, idx) => {
        if (entry && entry.image !== undefined && entry.image !== null) {
          visitor({
            container: entry,
            key: 'image',
            image: entry.image,
            path: [...basePath, 'items', idx, 'image'],
            frameIndex,
          });
        }
      });
    }

    if (unit.left && unit.left.image !== undefined && unit.left.image !== null) {
      visitor({
        container: unit.left,
        key: 'image',
        image: unit.left.image,
        path: [...basePath, 'left', 'image'],
        frameIndex,
      });
    }

    if (unit.right && unit.right.image !== undefined && unit.right.image !== null) {
      visitor({
        container: unit.right,
        key: 'image',
        image: unit.right.image,
        path: [...basePath, 'right', 'image'],
        frameIndex,
      });
    }

    if (Array.isArray(unit.pillars)) {
      unit.pillars.forEach((pillar, idx) => {
        if (pillar && pillar.image !== undefined && pillar.image !== null) {
          visitor({
            container: pillar,
            key: 'image',
            image: pillar.image,
            path: [...basePath, 'pillars', idx, 'image'],
            frameIndex,
          });
        }
      });
    }
  };

  if (isMultiFrame(slide)) {
    slide.frames.forEach((frame, fIdx) => {
      visitUnit(frame, ['frames', fIdx], fIdx);
    });
  } else {
    visitUnit(slide, [], 0);
  }
}

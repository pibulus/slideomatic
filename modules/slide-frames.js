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

const ROOT_META_KEYS = new Set(['badge', 'font', 'notes', 'speaker_notes', 'frameMode', 'layers']);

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

    if (Array.isArray(unit.layers)) {
      unit.layers.forEach((layer, idx) => {
        if (layer && layer.image !== undefined && layer.image !== null) {
          visitor({
            container: layer,
            key: 'image',
            image: layer.image,
            path: [...basePath, 'layers', idx, 'image'],
            frameIndex,
          });
        }
      });
    }

    if (Array.isArray(unit.hotspots)) {
      unit.hotspots.forEach((hotspot, idx) => {
        if (hotspot && hotspot.image !== undefined && hotspot.image !== null) {
          visitor({
            container: hotspot,
            key: 'image',
            image: hotspot.image,
            path: [...basePath, 'hotspots', idx, 'image'],
            frameIndex,
          });
        }
      });
    }
  };

  if (isMultiFrame(slide)) {
    if (Array.isArray(slide.layers)) {
      slide.layers.forEach((layer, idx) => {
        if (layer && layer.image !== undefined && layer.image !== null) {
          visitor({
            container: layer,
            key: 'image',
            image: layer.image,
            path: ['layers', idx, 'image'],
            frameIndex: 0,
          });
        }
      });
    }
    slide.frames.forEach((frame, fIdx) => {
      visitUnit(frame, ['frames', fIdx], fIdx);
    });
  } else {
    visitUnit(slide, [], 0);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// Z-Axis Layers & Image Hotspots Helpers (Pure Data)
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Normalize a single layer entry with a stable string `id` and display `label`.
 */
export function normalizeLayerEntry(rawLayer, fallbackIndex = 0) {
  if (!rawLayer || typeof rawLayer !== 'object') return null;
  const rawId = rawLayer.id != null ? String(rawLayer.id).trim() : '';
  const id = rawId || `layer-${fallbackIndex + 1}`;
  const label =
    (typeof rawLayer.label === 'string' && rawLayer.label.trim()) ||
    (typeof rawLayer.title === 'string' && rawLayer.title.trim()) ||
    `Detail ${fallbackIndex + 1}`;
  const title =
    (typeof rawLayer.title === 'string' && rawLayer.title.trim()) ||
    label;
  return {
    ...rawLayer,
    id,
    label,
    title,
  };
}

/**
 * Collect normalized layers for a slide or frame unit.
 * On multi-frame slides, frame-level layers come first and root `slide.layers`
 * append after (without duplicating an id already defined on the frame).
 */
export function getUnitLayers(unit, rootSlide = null) {
  const result = [];
  const seenIds = new Set();

  const pushList = (list) => {
    if (!Array.isArray(list)) return;
    list.forEach((entry) => {
      const normalized = normalizeLayerEntry(entry, result.length);
      if (!normalized || seenIds.has(normalized.id)) return;
      seenIds.add(normalized.id);
      result.push(normalized);
    });
  };

  pushList(unit?.layers);
  if (rootSlide && rootSlide !== unit) {
    pushList(rootSlide.layers);
  }
  return result;
}

/**
 * Look up a normalized layer by id for a slide or frame unit.
 */
export function resolveLayerById(layerId, unit, rootSlide = null) {
  const target = String(layerId ?? '').trim();
  if (!target) return null;
  const layers = getUnitLayers(unit, rootSlide);
  return layers.find((layer) => layer.id === target) || null;
}

/**
 * Return normalized hotspot definitions for a slide or frame unit.
 */
export function getUnitHotspots(unit) {
  if (!unit || !Array.isArray(unit.hotspots)) return [];
  return unit.hotspots
    .map((raw, index) => {
      if (!raw || typeof raw !== 'object') return null;
      const xNum = Number(raw.x);
      const yNum = Number(raw.y);
      const x = Number.isFinite(xNum) ? Math.min(Math.max(xNum, 0), 100) : 50;
      const y = Number.isFinite(yNum) ? Math.min(Math.max(yNum, 0), 100) : 50;
      const label =
        raw.label != null && String(raw.label).trim()
          ? String(raw.label).trim()
          : String(index + 1);
      const layer = raw.layer != null ? String(raw.layer).trim() : '';
      return {
        ...raw,
        index,
        x,
        y,
        label,
        layer,
      };
    })
    .filter(Boolean);
}

/**
 * Resolve the layer payload opened by a hotspot: either a matching entry in
 * `layers` (via `hotspot.layer`) or an inline layer synthesized directly from
 * the hotspot's own `title` / `body` / `image` / visual blocks.
 */
export function resolveHotspotLayer(hotspot, unit, rootSlide = null) {
  if (!hotspot || typeof hotspot !== 'object') return null;
  if (hotspot.layer) {
    const matched = resolveLayerById(hotspot.layer, unit, rootSlide);
    if (matched) return matched;
  }
  const hasInlineContent = Boolean(
    hotspot.title ||
    hotspot.body ||
    hotspot.image ||
    hotspot.code ||
    hotspot.chart ||
    hotspot.table ||
    hotspot.video ||
    hotspot.embed
  );
  if (!hasInlineContent) return null;
  return normalizeLayerEntry(
    {
      ...hotspot,
      id: hotspot.layer || `hotspot-${(hotspot.index ?? 0) + 1}`,
      eyebrow: hotspot.eyebrow || `Point ${hotspot.label ?? (hotspot.index ?? 0) + 1}`,
      label: hotspot.title || `Point ${hotspot.label ?? (hotspot.index ?? 0) + 1}`,
      title: hotspot.title || `Point ${hotspot.label ?? (hotspot.index ?? 0) + 1}`,
    },
    hotspot.index ?? 0
  );
}

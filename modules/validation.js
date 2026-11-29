const ALLOWED_TYPES = new Set([
  'title',
  'standard',
  'scroll',
  'quote',
  'split',
  'grid',
  'pillars',
  'gallery',
  'graph',
  'typeface',
  'image',
  '_schema',
]);

function validateSlideUnit(unit, label) {
  if (!unit || typeof unit !== 'object') {
    throw new Error(`${label} is not an object.`);
  }

  const originalType = unit.type;
  const normalizedType =
    typeof originalType === 'string' && originalType.trim()
      ? originalType.trim()
      : 'standard';

  if (!ALLOWED_TYPES.has(normalizedType)) {
    console.warn(`${label} has unsupported type "${normalizedType}". Falling back to "standard".`);
    unit.type = 'standard';
  } else {
    unit.type = normalizedType;
  }

  if (unit.type === 'split') {
    if (!unit.left || !unit.right) {
      throw new Error(`${label} (${unit.badge ?? unit.headline ?? 'Split slide'}) is missing left/right content.`);
    }
  }

  if (unit.type === 'pillars') {
    if (!Array.isArray(unit.pillars) || unit.pillars.length === 0) {
      throw new Error(`${label} (${unit.badge ?? unit.headline ?? 'Pillars slide'}) requires a non-empty pillars array.`);
    }
  }

  if (unit.type === 'gallery') {
    if (!Array.isArray(unit.items) || unit.items.length === 0) {
      throw new Error(`${label} (${unit.badge ?? unit.headline ?? 'Gallery slide'}) requires a non-empty items array.`);
    }
  }

  if (unit.type === 'image') {
    if (unit.image != null && typeof unit.image !== 'object') {
      throw new Error(`${label} (${unit.badge ?? unit.headline ?? 'Image slide'}) has a malformed image value.`);
    }
  }
}

export function validateSlides(data) {
  if (!Array.isArray(data)) {
    throw new Error('Slides data must be an array.');
  }

  data.forEach((slide, index) => {
    if (!slide || typeof slide !== 'object') {
      throw new Error(`Slide ${index} is not an object.`);
    }

    if (slide.frames !== undefined) {
      if (!Array.isArray(slide.frames) || slide.frames.length === 0) {
        throw new Error(`Slide ${index} has an empty or invalid frames array.`);
      }
      slide.frames.forEach((frame, frameIdx) => {
        validateSlideUnit(frame, `Slide ${index} frame ${frameIdx + 1}`);
      });
      return;
    }

    validateSlideUnit(slide, `Slide ${index}`);
  });
}

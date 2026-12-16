// ═══════════════════════════════════════════════════════════════════════════
// Theme Manager Module
// ═══════════════════════════════════════════════════════════════════════════
//
// Controls theme loading, normalization, validation, and persistence.
// - Loads theme JSON from paths or localStorage
// - Applies tokens to the document root
// - Manages user theme library in localStorage
// - Provides WCAG contrast checking utilities
//
// Dependencies: utils.js
// Used by: main.js, voice-modes.js
//
// ═══════════════════════════════════════════════════════════════════════════

import { debug } from './constants.js';

const THEME_LIBRARY_KEY = 'slideomatic_themes';
const CURRENT_THEME_KEY = 'slideomatic_current_theme';
const CURRENT_THEME_PATH_KEY = 'slideomatic_current_theme_path';
export const LOCAL_THEME_SOURCE = '__local__';

const REQUIRED_THEME_TOKENS = {
  'color-bg': '#fffbf3',
  'background-surface': 'radial-gradient(circle at 15% 20%, rgba(255, 159, 243, 0.35), transparent 55%), radial-gradient(circle at 85% 30%, rgba(136, 212, 255, 0.35), transparent 55%), radial-gradient(circle at 40% 70%, rgba(254, 202, 87, 0.25), transparent 60%), radial-gradient(circle at 80% 90%, rgba(255, 159, 243, 0.18), transparent 55%), #fffbf3',
  'background-overlay': 'radial-gradient(circle at 25% 25%, rgba(30, 23, 20, 0.15) 0.5px, transparent 1px), radial-gradient(circle at 75% 75%, rgba(30, 23, 20, 0.1) 0.5px, transparent 1px), radial-gradient(circle at 50% 50%, rgba(30, 23, 20, 0.08) 1px, transparent 2px)',
  'background-opacity': '0.5',
  'slide-bg': 'rgba(255, 251, 243, 0.82)',
  'slide-border-color': '#1e1714',
  'slide-border-width': '5px',
  'slide-shadow': '10px 10px 0 rgba(30, 23, 20, 0.3)',
  'color-surface': '#ff9ff3',
  'color-surface-alt': '#88d4ff',
  'color-accent': '#feca57',
  'color-accent-secondary': '#54a0ff',
  'color-accent-tertiary': '#feca57',
  'badge-bg': '#feca57',
  'badge-color': '#1e1714',
  'color-ink': '#1e1714',
  'color-muted': '#2b2522',
  'border-width': '5px',
  'gutter': 'clamp(32px, 5vw, 72px)',
  'radius': '12px',
  'radius-sm': '6px',
  'radius-lg': '24px',
  'font-sans': '"Inter", "Helvetica Neue", Arial, sans-serif',
  'font-mono': '"Space Mono", "IBM Plex Mono", monospace',
  'font-serif': '"Merriweather", "Georgia", serif',
  'shadow-sm': '6px 6px 0 rgba(30, 23, 20, 0.25)',
  'shadow-md': '10px 10px 0 rgba(30, 23, 20, 0.3)',
  'shadow-lg': '16px 16px 0 rgba(30, 23, 20, 0.35)',
  'shadow-xl': '24px 24px 0 rgba(30, 23, 20, 0.4)',
};

let currentTheme = null;
let currentThemePath = LOCAL_THEME_SOURCE;

const colorParserCanvas = typeof document !== 'undefined'
  ? document.createElement('canvas')
  : null;
const colorParserContext = colorParserCanvas ? colorParserCanvas.getContext('2d') : null;

if (colorParserCanvas && colorParserContext) {
  colorParserCanvas.width = 1;
  colorParserCanvas.height = 1;
}

function normalizeThemeTokens(theme) {
  const base = { ...REQUIRED_THEME_TOKENS };
  const extras = {};

  if (theme && typeof theme === 'object') {
    Object.entries(theme).forEach(([token, value]) => {
      if (value == null) return;
      const stringValue = typeof value === 'string' ? value : JSON.stringify(value);
      if (Object.prototype.hasOwnProperty.call(base, token)) {
        base[token] = stringValue;
      } else {
        extras[token] = stringValue;
      }
    });
  }

  const missingTokens = Object.keys(REQUIRED_THEME_TOKENS).filter(
    (key) => !theme || theme[key] == null
  );

  if (missingTokens.length) {
    console.warn(
      `Theme missing tokens: ${missingTokens.join(', ')}. Using defaults for them.`
    );
  }

  return { ...base, ...extras };
}

function validateTheme(theme) {
  if (!theme || typeof theme !== 'object') {
    return { isValid: false, missing: Object.keys(REQUIRED_THEME_TOKENS) };
  }

  const missing = Object.keys(REQUIRED_THEME_TOKENS).filter(
    (token) => theme[token] == null || `${theme[token]}`.trim() === ''
  );

  return { isValid: missing.length === 0, missing };
}

function loadThemeLibrary() {
  try {
    const stored = localStorage.getItem(THEME_LIBRARY_KEY);
    const parsed = stored ? JSON.parse(stored) : [];
    // Callers .map/.find over entries and read entry.name/entry.theme —
    // a corrupt (valid-JSON-but-wrong-shape) value would break the whole
    // edit drawer, so keep only well-formed entries.
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry) => entry && typeof entry === 'object' &&
        typeof entry.name === 'string' &&
        entry.theme && typeof entry.theme === 'object'
    );
  } catch (error) {
    console.warn('Failed to load theme library:', error);
    return [];
  }
}

function saveThemeToLibrary(name, theme) {
  const library = loadThemeLibrary();
  const existing = library.findIndex((entry) => entry.name === name);

  const normalizedTheme = normalizeThemeTokens(theme);

  const themeEntry = {
    name,
    theme: normalizedTheme,
    created: existing >= 0 ? library[existing].created : Date.now(),
    updated: Date.now(),
  };

  if (existing >= 0) {
    library[existing] = themeEntry;
  } else {
    library.push(themeEntry);
  }

  try {
    localStorage.setItem(THEME_LIBRARY_KEY, JSON.stringify(library));
  } catch (error) {
    // Callers toast "Theme saved" on a truthy return — don't lie on quota.
    console.warn('Failed to save theme library entry:', error);
    return null;
  }

  return themeEntry;
}

function deleteThemeFromLibrary(name) {
  const library = loadThemeLibrary();
  const filtered = library.filter((entry) => entry.name !== name);
  try {
    localStorage.setItem(THEME_LIBRARY_KEY, JSON.stringify(filtered));
  } catch (error) {
    console.warn('Failed to delete theme from library:', error);
  }
}

function getCurrentThemePath() {
  return currentThemePath;
}

function setCurrentTheme(theme, options = {}) {
  const normalized = normalizeThemeTokens(theme);
  const persist = options.persist !== false;
  currentTheme = normalized;
  if (persist) {
    try {
      localStorage.setItem(CURRENT_THEME_KEY, JSON.stringify(normalized));
    } catch (error) {
      console.warn('Failed to store current theme:', error);
    }
  }

  const source = options.source ?? currentThemePath ?? LOCAL_THEME_SOURCE;
  currentThemePath = source;
  if (persist) {
    try {
      localStorage.setItem(CURRENT_THEME_PATH_KEY, source);
    } catch (error) {
      console.warn('Failed to store theme path:', error);
    }
  }

  return normalized;
}

function getCurrentTheme() {
  if (currentTheme) return currentTheme;
  try {
    const stored = localStorage.getItem(CURRENT_THEME_KEY);
    if (!stored) return null;
    const parsed = JSON.parse(stored);
    currentTheme = normalizeThemeTokens(parsed);
    const storedPath = localStorage.getItem(CURRENT_THEME_PATH_KEY);
    currentThemePath = storedPath || LOCAL_THEME_SOURCE;
    if (!storedPath) {
      try {
        localStorage.setItem(CURRENT_THEME_PATH_KEY, currentThemePath);
      } catch (error) {
        console.warn('Failed to backfill theme path:', error);
      }
    }
    return currentTheme;
  } catch (error) {
    console.warn('Failed to load current theme:', error);
    try {
      localStorage.removeItem(CURRENT_THEME_KEY);
    } catch (_cleanupError) {
      // Ignore cleanup failure
    }
    return null;
  }
}

async function loadTheme(themePath) {
  const response = await fetch(themePath, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`Request failed with status ${response.status}`);
  }
  const theme = await response.json();
  return normalizeThemeTokens(theme);
}

const DARK_INK = '#1e1714';
const LIGHT_INK = '#fffef7';
const BODY_CONTRAST_FLOOR = 4.5;
const LARGE_CONTRAST_FLOOR = 3.0;

function extractHexesFromCss(value = '') {
  if (typeof value !== 'string') return [];
  const matches = value.match(/#(?:[0-9a-f]{3}|[0-9a-f]{6})\b/gi) || [];
  return matches.map((hex) => normalizeHex(hex)).filter(Boolean);
}

function normalizeHex(color) {
  if (typeof color !== 'string') return null;
  const trimmed = color.trim();
  if (!trimmed.startsWith('#')) return null;
  const raw = trimmed.slice(1);
  if (raw.length === 3 && /^[0-9a-f]{3}$/i.test(raw)) {
    return `#${raw.split('').map((c) => c + c).join('').toLowerCase()}`;
  }
  if (raw.length === 6 && /^[0-9a-f]{6}$/i.test(raw)) {
    return `#${raw.toLowerCase()}`;
  }
  return null;
}

function parseRgba(color) {
  if (!color || typeof color !== 'string') return null;
  const trimmed = color.trim();
  const hex = normalizeHex(trimmed);
  if (hex) {
    const value = Number.parseInt(hex.slice(1), 16);
    return {
      r: (value >> 16) & 255,
      g: (value >> 8) & 255,
      b: value & 255,
      a: 1,
    };
  }

  const rgbaMatch = trimmed.match(
    /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+%?))?\s*\)$/i
  );
  if (rgbaMatch) {
    const r = Math.max(0, Math.min(255, Math.round(Number.parseFloat(rgbaMatch[1]))));
    const g = Math.max(0, Math.min(255, Math.round(Number.parseFloat(rgbaMatch[2]))));
    const b = Math.max(0, Math.min(255, Math.round(Number.parseFloat(rgbaMatch[3]))));
    let a = 1;
    if (rgbaMatch[4] !== undefined) {
      a = rgbaMatch[4].endsWith('%')
        ? Number.parseFloat(rgbaMatch[4]) / 100
        : Number.parseFloat(rgbaMatch[4]);
      a = Number.isFinite(a) ? Math.max(0, Math.min(1, a)) : 1;
    }
    return { r, g, b, a };
  }

  if (colorParserContext) {
    try {
      colorParserContext.fillStyle = '#000';
      colorParserContext.fillStyle = trimmed;
      const computed = colorParserContext.fillStyle;
      const hexComputed = normalizeHex(computed);
      if (hexComputed) return parseRgba(hexComputed);
      const match = computed.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/i);
      if (match) {
        return {
          r: Number.parseInt(match[1], 10),
          g: Number.parseInt(match[2], 10),
          b: Number.parseInt(match[3], 10),
          a: match[4] !== undefined ? Number.parseFloat(match[4]) : 1,
        };
      }
    } catch (error) {
      console.warn('Unable to parse color value for contrast check:', color, error);
    }
  }

  return null;
}

function rgbToHex({ r, g, b }) {
  const clampByte = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return `#${[clampByte(r), clampByte(g), clampByte(b)]
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('')}`;
}

function compositeOver(fgColor, bgColor) {
  const fg = parseRgba(fgColor);
  const bg = parseRgba(bgColor);
  if (!fg) return bg ? rgbToHex(bg) : null;
  if (!bg || fg.a >= 0.999) return rgbToHex(fg);
  const a = fg.a;
  return rgbToHex({
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
  });
}

export function rgbToHsl(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rn) {
      h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
    } else if (max === gn) {
      h = ((bn - rn) / d + 2) * 60;
    } else {
      h = ((rn - gn) / d + 4) * 60;
    }
  }

  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
}

/**
 * Resolve effective rendered slide canvas colors (compositing translucent
 * `slide-bg` over `color-bg` and any `background-surface` backdrop stops).
 */
function resolveCanvasSamples(theme = {}) {
  const baseBg = normalizeHex(theme['color-bg']) || '#fffbf3';
  const slideBg = theme['slide-bg'] || baseBg;
  const parsedSlide = parseRgba(slideBg);
  if (!parsedSlide || parsedSlide.a >= 0.999) {
    return [parsedSlide ? rgbToHex(parsedSlide) : baseBg];
  }

  const backdropStops = [baseBg];
  const gradientHexes = extractHexesFromCss(theme['background-surface'] || '');
  gradientHexes.forEach((hex) => {
    if (!backdropStops.includes(hex)) backdropStops.push(hex);
  });

  // Also parse rgba(...) stops in radial/linear gradients
  const rgbaMatches = String(theme['background-surface'] || '').match(/rgba?\([^)]+\)/gi) || [];
  rgbaMatches.forEach((rgbaStr) => {
    const compositedStop = compositeOver(rgbaStr, baseBg);
    if (compositedStop && !backdropStops.includes(compositedStop)) {
      backdropStops.push(compositedStop);
    }
  });

  return backdropStops.map((stop) => compositeOver(slideBg, stop)).filter(Boolean);
}

function minContrastAcross(fgColor, backgrounds = []) {
  const bgs = Array.isArray(backgrounds) ? backgrounds : [backgrounds];
  let worst = Number.POSITIVE_INFINITY;
  bgs.forEach((bg) => {
    const ratio = checkContrast(fgColor, bg);
    if (ratio != null && ratio < worst) worst = ratio;
  });
  return Number.isFinite(worst) ? worst : null;
}

/**
 * Ensure a surface color + its foreground ink always meet WCAG contrast floor.
 * If the surface falls into the mid-luminance WCAG dead zone (~0.181..0.217)
 * where neither warm black nor warm cream reaches `minRatio`, minimally nudge
 * HSL lightness along the chosen polarity until contrast passes.
 */
export function ensureSurfaceContrast(
  surfaceColor,
  {
    minRatio = BODY_CONTRAST_FLOOR,
    prefer = 'auto',
    darkInk = DARK_INK,
    lightInk = LIGHT_INK,
  } = {}
) {
  const parsed = parseRgba(surfaceColor);
  if (!parsed) {
    return { background: surfaceColor, ink: darkInk, contrast: checkContrast(darkInk, '#fffef7') || 17 };
  }
  const initialHex = rgbToHex(parsed);
  const cDark = checkContrast(darkInk, initialHex) || 0;
  const cLight = checkContrast(lightInk, initialHex) || 0;

  let useDarkInk;
  if (prefer === 'dark-ink') {
    useDarkInk = true;
  } else if (prefer === 'light-ink') {
    useDarkInk = false;
  } else {
    useDarkInk = cDark >= cLight;
  }

  const chosenInk = useDarkInk ? darkInk : lightInk;
  const currentContrast = useDarkInk ? cDark : cLight;
  if (currentContrast >= minRatio) {
    return { background: initialHex, ink: chosenInk, contrast: currentContrast };
  }

  const { h, s, l } = rgbToHsl(parsed.r, parsed.g, parsed.b);
  // Nudge lightness upward for dark ink, downward for light ink (minimum delta)
  let low = useDarkInk ? l : 0;
  let high = useDarkInk ? 100 : l;
  let bestHex = initialHex;
  let bestContrast = currentContrast;

  for (let step = 0; step < 12; step += 1) {
    const mid = (low + high) / 2;
    const candidate = hslToHex(h, s, mid);
    const ratio = checkContrast(chosenInk, candidate) || 0;
    if (ratio >= minRatio) {
      bestHex = candidate;
      bestContrast = ratio;
      if (useDarkInk) {
        high = mid;
      } else {
        low = mid;
      }
    } else if (useDarkInk) {
      low = mid;
    } else {
      high = mid;
    }
  }

  if (bestContrast < minRatio) {
    // Fallback toward warm cream / near black if saturation prevented HSL convergence
    bestHex = hslToHex(h, Math.min(s, 65), useDarkInk ? 90 : 16);
    bestContrast = checkContrast(chosenInk, bestHex) || bestContrast;
  }

  return { background: bestHex, ink: chosenInk, contrast: bestContrast };
}

/**
 * Ensure an ink token meets `minRatio` against one or more background samples.
 * Preserves the candidate ink when it passes; otherwise blends toward the
 * highest-contrast pole (`darkInk` or `lightInk`) until compliant.
 */
export function ensureInkContrast(
  candidateInk,
  backgrounds,
  minRatio = BODY_CONTRAST_FLOOR,
  { darkInk = DARK_INK, lightInk = LIGHT_INK } = {}
) {
  const bgs = Array.isArray(backgrounds) ? backgrounds : [backgrounds];
  const candidateHex = parseRgba(candidateInk) ? rgbToHex(parseRgba(candidateInk)) : null;

  if (candidateHex) {
    const current = minContrastAcross(candidateHex, bgs);
    if (current != null && current >= minRatio) {
      return candidateHex;
    }
  }

  const darkMin = minContrastAcross(darkInk, bgs) || 0;
  const lightMin = minContrastAcross(lightInk, bgs) || 0;
  const pole = darkMin >= lightMin ? darkInk : lightInk;

  if (candidateHex) {
    // Keep themed hue if a gentle mix toward the accessible pole crosses minRatio
    const poleLum = relativeLuminance(parseRgba(pole));
    const candLum = relativeLuminance(parseRgba(candidateHex));
    const samePolarity = (poleLum < 0.2 && candLum < 0.45) || (poleLum > 0.7 && candLum > 0.35);
    if (samePolarity) {
      for (let t = 0.2; t <= 0.9; t += 0.1) {
        const mixed = mixHexColors(candidateHex, pole, t);
        const ratio = minContrastAcross(mixed, bgs) || 0;
        if (ratio >= minRatio) return mixed;
      }
    }
  }

  return pole;
}

/**
 * Ensure rules, borders, and accent underlines meet at least `minRatio` (3:1)
 * against the background while preserving the accent hue whenever possible.
 */
export function ensureRuleContrast(candidateColor, backgrounds, minRatio = LARGE_CONTRAST_FLOOR, fallbackInk = null) {
  const bgs = Array.isArray(backgrounds) ? backgrounds : [backgrounds];
  const parsed = parseRgba(candidateColor);
  const pole = fallbackInk || ensureInkContrast(DARK_INK, bgs, BODY_CONTRAST_FLOOR);
  if (!parsed) return pole;

  const hex = rgbToHex(parsed);
  if ((minContrastAcross(hex, bgs) || 0) >= minRatio) {
    return hex;
  }

  for (let t = 0.15; t <= 1.0; t += 0.1) {
    const mixed = mixHexColors(hex, pole, Math.min(1, t));
    if ((minContrastAcross(mixed, bgs) || 0) >= minRatio) {
      return mixed;
    }
  }
  return pole;
}

/**
 * Enforce WCAG contrast guardrails on a generated or shuffled theme object.
 * Guarantees:
 * - Slide canvas (`color-bg` / `slide-bg` over `background-surface`) vs `color-ink` >= 4.5:1
 * - `color-muted` vs slide canvas >= 4.5:1
 * - `slide-border-color` vs slide canvas >= 3:1
 * - `color-surface` (h1, pillar header, gallery photo frame) out of dead zone -> >= 4.5:1 ink
 * - `color-surface-alt` (pillar card body) out of dead zone -> >= 4.5:1 ink
 * - `badge-bg` / `badge-color` >= 4.5:1
 * - `color-accent` out of dead zone -> >= 4.5:1 ink
 */
export function enforceThemeContrast(themeData, options = {}) {
  const normalized = normalizeThemeTokens(themeData || {});
  const result = { ...normalized };
  const preferCanvasPolarity = options.preferCanvasPolarity || 'auto';

  // 1. Ensure base canvas background is outside the WCAG dead zone
  const bgCheck = ensureSurfaceContrast(result['color-bg'], {
    minRatio: BODY_CONTRAST_FLOOR,
    prefer: preferCanvasPolarity,
  });
  const bgChanged = bgCheck.background !== normalizeHex(result['color-bg']);
  result['color-bg'] = bgCheck.background;

  // Rebuild translucent slide-bg if color-bg was adjusted, and ensure slide-bg
  // opacity is strong enough that vibrant backdrop gradients don't crush contrast
  const parsedSlideBg = parseRgba(result['slide-bg']);
  if (parsedSlideBg) {
    const baseRgb = parseRgba(result['color-bg']);
    const slideAlpha = parsedSlideBg.a;
    if (bgChanged && baseRgb) {
      result['slide-bg'] = hexToRgbaString(result['color-bg'], Math.max(slideAlpha, 0.86));
    }
  } else {
    result['slide-bg'] = hexToRgbaString(result['color-bg'], 0.88);
  }

  // Check worst-case contrast across gradient backdrop stops; if translucent
  // slide-bg lets a dark/bright gradient stop undercut 4.5:1, raise opacity up to 0.94
  let canvasSamples = resolveCanvasSamples(result);
  const targetInk = ensureInkContrast(result['color-ink'], [result['color-bg']], BODY_CONTRAST_FLOOR);
  let worstCanvasContrast = minContrastAcross(targetInk, canvasSamples) || 0;
  if (worstCanvasContrast < BODY_CONTRAST_FLOOR) {
    for (const alpha of [0.88, 0.92, 0.95, 0.98, 1]) {
      result['slide-bg'] = alpha >= 1 ? result['color-bg'] : hexToRgbaString(result['color-bg'], alpha);
      canvasSamples = resolveCanvasSamples(result);
      worstCanvasContrast = minContrastAcross(targetInk, canvasSamples) || 0;
      if (worstCanvasContrast >= BODY_CONTRAST_FLOOR) break;
    }
  }

  // 2. Lock canvas foreground ink, muted ink, and border to compliant ratios
  result['color-ink'] = ensureInkContrast(result['color-ink'], canvasSamples, BODY_CONTRAST_FLOOR);
  result['color-muted'] = ensureInkContrast(result['color-muted'], canvasSamples, BODY_CONTRAST_FLOOR);
  result['slide-border-color'] = ensureRuleContrast(
    result['slide-border-color'],
    canvasSamples,
    LARGE_CONTRAST_FLOOR,
    result['color-ink']
  );

  // 3. Keep primary surface, alt surface, badge, and accent out of the WCAG dead zone
  const surfaceCheck = ensureSurfaceContrast(result['color-surface'], {
    minRatio: BODY_CONTRAST_FLOOR,
  });
  result['color-surface'] = surfaceCheck.background;

  const surfaceAltCheck = ensureSurfaceContrast(result['color-surface-alt'], {
    minRatio: BODY_CONTRAST_FLOOR,
  });
  result['color-surface-alt'] = surfaceAltCheck.background;

  const accentCheck = ensureSurfaceContrast(result['color-accent'], {
    minRatio: BODY_CONTRAST_FLOOR,
  });
  result['color-accent'] = accentCheck.background;

  const badgeCheck = ensureSurfaceContrast(result['badge-bg'], {
    minRatio: BODY_CONTRAST_FLOOR,
  });
  result['badge-bg'] = badgeCheck.background;
  result['badge-color'] = ensureInkContrast(
    result['badge-color'],
    [result['badge-bg']],
    BODY_CONTRAST_FLOOR
  );

  return result;
}

function applyTheme(themeData) {
  if (!themeData || typeof themeData !== 'object') return null;
  const normalized = normalizeThemeTokens(themeData);
  const root = document.documentElement;
  Object.entries(normalized).forEach(([token, value]) => {
    if (value == null) return;
    root.style.setProperty(`--${token}`, value);
  });

  // Ensure display headings follow theme font when theme does not specify font-display
  if (normalized['font-display']) {
    root.style.setProperty('--font-display', normalized['font-display']);
  } else {
    root.style.removeProperty('--font-display');
  }

  // When a non-default theme sets a distinctive font-sans (e.g. Game Boy pixel,
  // Vaporwave mono, Slack Impact), override boilerplate slide-level presets like
  // "grotesk" / "serif" so switching themes actually switches slide typography.
  const defaultSans = REQUIRED_THEME_TOKENS['font-sans'].toLowerCase();
  const activeSans = String(normalized['font-sans'] || '').trim();
  const usesCustomThemeFont = Boolean(activeSans) && activeSans.toLowerCase() !== defaultSans;
  if (usesCustomThemeFont) {
    root.style.setProperty('--theme-font-override', activeSans);
    root.dataset.themeFontLock = 'active';
  } else {
    root.style.removeProperty('--theme-font-override');
    delete root.dataset.themeFontLock;
  }

  const derivedColorTokens = [
    'color-accent',
    'color-surface',
    'color-surface-alt',
    'badge-bg',
  ];
  derivedColorTokens.forEach((token) => {
    const rgb = toRgb(normalized[token]);
    if (rgb) {
      root.style.setProperty(`--${token}-rgb`, `${rgb.r}, ${rgb.g}, ${rgb.b}`);
    }
  });

  // Compute runtime contrast-safe tokens for canvas, cards, photo frames, rules,
  // and links so every built-in, shuffled, shared, or custom theme stays legible.
  const canvasSamples = resolveCanvasSamples(normalized);
  const safeCanvasInk = ensureInkContrast(normalized['color-ink'], canvasSamples, BODY_CONTRAST_FLOOR);
  const safeCanvasMuted = ensureInkContrast(normalized['color-muted'], canvasSamples, BODY_CONTRAST_FLOOR);
  const safeBorder = ensureRuleContrast(normalized['slide-border-color'], canvasSamples, LARGE_CONTRAST_FLOOR, safeCanvasInk);
  const safeBadgeInk = ensureInkContrast(normalized['badge-color'], [normalized['badge-bg']], BODY_CONTRAST_FLOOR);

  root.style.setProperty('--color-ink', safeCanvasInk);
  root.style.setProperty('--color-muted', safeCanvasMuted);
  root.style.setProperty('--slide-border-color', safeBorder);
  root.style.setProperty('--badge-color', safeBadgeInk);

  const surfaceColor = normalized['color-surface'];
  const surfaceAltColor = normalized['color-surface-alt'];
  const accentColor = normalized['color-accent'];

  const surfaceInk = ensureInkContrast(safeCanvasInk, [surfaceColor], BODY_CONTRAST_FLOOR);
  const surfaceMutedCandidate = mixHexColors(
    surfaceInk,
    normalizeHex(surfaceColor) || surfaceInk,
    0.22
  );
  const surfaceMuted = ensureInkContrast(surfaceMutedCandidate, [surfaceColor], BODY_CONTRAST_FLOOR);

  const surfaceAltInk = ensureInkContrast(safeCanvasInk, [surfaceAltColor], BODY_CONTRAST_FLOOR);
  const surfaceAltMutedCandidate = mixHexColors(
    surfaceAltInk,
    normalizeHex(surfaceAltColor) || surfaceAltInk,
    0.22
  );
  const surfaceAltMuted = ensureInkContrast(surfaceAltMutedCandidate, [surfaceAltColor], BODY_CONTRAST_FLOOR);

  const accentInk = ensureInkContrast(safeCanvasInk, [accentColor], BODY_CONTRAST_FLOOR);
  const ruleColor = ensureRuleContrast(surfaceColor, canvasSamples, LARGE_CONTRAST_FLOOR, safeCanvasInk);
  const subheadCandidate = normalizeHex(surfaceColor)
    ? mixHexColors(normalizeHex(surfaceColor), safeCanvasInk, 0.6)
    : safeCanvasInk;
  const subheadColor = ensureInkContrast(subheadCandidate, canvasSamples, BODY_CONTRAST_FLOOR);
  const linkAccent = ensureRuleContrast(accentColor, canvasSamples, LARGE_CONTRAST_FLOOR, safeCanvasInk);

  root.style.setProperty('--color-surface-ink', surfaceInk);
  root.style.setProperty('--color-surface-muted', surfaceMuted);
  root.style.setProperty('--color-surface-alt-ink', surfaceAltInk);
  root.style.setProperty('--color-surface-alt-muted', surfaceAltMuted);
  root.style.setProperty('--color-accent-ink', accentInk);
  root.style.setProperty('--color-rule', ruleColor);
  root.style.setProperty('--color-subhead', subheadColor);
  root.style.setProperty('--color-link-accent', linkAccent);
  root.style.setProperty('--photo-caption-ink', surfaceInk);

  // Full-bleed image slide caption strip defaults (always high contrast)
  if (!normalized['image-caption-bg']) {
    root.style.setProperty('--image-caption-bg', LIGHT_INK);
  }
  if (!normalized['image-caption-color']) {
    root.style.setProperty('--image-caption-color', DARK_INK);
  }
  if (!normalized['image-caption-border-color']) {
    root.style.setProperty('--image-caption-border-color', DARK_INK);
  }
  if (!normalized['image-caption-shadow']) {
    root.style.setProperty('--image-caption-shadow', normalized['shadow-sm'] || '6px 6px 0 rgba(30, 23, 20, 0.25)');
  }

  // Derive contrast-safe drawer accents from the active deck theme so drawer
  // headers, active tabs, and primary buttons feel native to the active deck
  // without ever sacrificing legibility on dark or neon themes.
  const accentSource = normalized['badge-bg'] || normalized['color-accent'] || '#feca57';
  const surfaceSource = normalized['color-surface'] || accentSource;
  const drawerAccentInk = getAccessibleTextColor(accentSource);
  root.style.setProperty('--drawer-accent', accentSource);
  root.style.setProperty('--drawer-accent-ink', drawerAccentInk);
  root.style.setProperty('--drawer-surface', surfaceSource);
  root.style.setProperty('--drawer-surface-ink', getAccessibleTextColor(surfaceSource));
  root.style.setProperty('--drawer-header-tint', `color-mix(in srgb, ${surfaceSource} 22%, #fbf1e4)`);
  root.style.setProperty('--drawer-section-tint', `color-mix(in srgb, ${accentSource} 20%, #fbf1e4)`);

  currentTheme = {
    ...normalized,
    'color-ink': safeCanvasInk,
    'color-muted': safeCanvasMuted,
    'slide-border-color': safeBorder,
    'badge-color': safeBadgeInk,
  };
  return currentTheme;
}

function toRgb(color) {
  const parsed = parseRgba(color);
  if (!parsed) return null;
  return { r: parsed.r, g: parsed.g, b: parsed.b };
}

function relativeLuminance({ r, g, b }) {
  const channel = (value) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const [lr, lg, lb] = [channel(r), channel(g), channel(b)];
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

function checkContrast(fg, bg) {
  const fgRgb = toRgb(fg);
  const bgRgb = toRgb(bg);
  if (!fgRgb || !bgRgb) return null;

  const L1 = relativeLuminance(fgRgb);
  const L2 = relativeLuminance(bgRgb);
  const lighter = Math.max(L1, L2);
  const darker = Math.min(L1, L2);
  const ratio = (lighter + 0.05) / (darker + 0.05);
  return Number.isFinite(ratio) ? Number(ratio.toFixed(2)) : null;
}

export function downloadTheme(themeData) {
  const json = JSON.stringify(themeData, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'theme.json';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  debug('Theme downloaded as theme.json');
}

export function hslToHex(h, s, l) {
  const hue = ((h % 360) + 360) % 360;
  const saturation = Math.max(0, Math.min(100, s)) / 100;
  const lightness = Math.max(0, Math.min(100, l)) / 100;

  const c = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const x = c * (1 - Math.abs((hue / 60) % 2 - 1));
  const m = lightness - c / 2;

  let r = 0;
  let g = 0;
  let b = 0;

  if (hue < 60) {
    r = c; g = x; b = 0;
  } else if (hue < 120) {
    r = x; g = c; b = 0;
  } else if (hue < 180) {
    r = 0; g = c; b = x;
  } else if (hue < 240) {
    r = 0; g = x; b = c;
  } else if (hue < 300) {
    r = x; g = 0; b = c;
  } else {
    r = c; g = 0; b = x;
  }

  const toHex = (value) =>
    Math.round((value + m) * 255)
      .toString(16)
      .padStart(2, '0');

  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function hexToRgb(hex) {
  const sanitized = typeof hex === 'string' ? hex.replace('#', '') : '';
  if (sanitized.length !== 6 || Number.isNaN(Number.parseInt(sanitized, 16))) {
    return [255, 255, 255];
  }
  const intVal = Number.parseInt(sanitized, 16);
  const r = (intVal >> 16) & 255;
  const g = (intVal >> 8) & 255;
  const b = intVal & 255;
  return [r, g, b];
}

export function hexToRgbaString(hex, alpha = 1) {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}

export function mixHexColors(colorA, colorB, ratio = 0.5) {
  const [r1, g1, b1] = hexToRgb(colorA);
  const [r2, g2, b2] = hexToRgb(colorB);
  const blend = (a, b) => Math.round(a * (1 - ratio) + b * ratio);
  return `#${[blend(r1, r2), blend(g1, g2), blend(b1, b2)]
    .map((channel) => channel.toString(16).padStart(2, '0'))
    .join('')}`;
}

export function applyAlpha(hex, alpha) {
  return hexToRgbaString(hex, alpha);
}

export function shiftHex(hex, amount = 0) {
  const ratio = Math.max(0, Math.min(1, Math.abs(amount)));
  const target = amount >= 0 ? '#fffef7' : '#1e1714';
  return mixHexColors(hex, target, ratio);
}

export function getAccessibleTextColor(backgroundHex) {
  const blackContrast = checkContrast('#1e1714', backgroundHex) || 0;
  const whiteContrast = checkContrast('#fffef7', backgroundHex) || 0;
  return blackContrast >= whiteContrast ? '#1e1714' : '#fffef7';
}

export {
  loadTheme,
  applyTheme,
  validateTheme,
  saveThemeToLibrary,
  loadThemeLibrary,
  deleteThemeFromLibrary,
  getCurrentTheme,
  setCurrentTheme,
  getCurrentThemePath,
  checkContrast,
  relativeLuminance,
  parseRgba,
  compositeOver,
  resolveCanvasSamples,
  normalizeThemeTokens,
};

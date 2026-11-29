/**
 * Haptics Module
 * Centralizes crisp tactile vibration patterns.
 */

const PATTERNS = {
  light: [8],
  medium: [15],
  heavy: [25],
  success: [10, 40, 14],
  warning: [15, 45, 15, 45, 15],
};

let isHapticsEnabled = true;

/**
 * Trigger a haptic feedback pattern.
 * @param {'light'|'medium'|'heavy'|'success'|'warning'} type
 */
export function vibrate(type = 'light') {
  if (!isHapticsEnabled || typeof navigator.vibrate !== 'function') return;

  const pattern = PATTERNS[type] || PATTERNS.light;
  try {
    navigator.vibrate(pattern);
  } catch (_error) {
    // Ignore when user hasn't interacted yet
  }
}

export function setHapticsEnabled(enabled) {
  isHapticsEnabled = Boolean(enabled);
}

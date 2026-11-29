// ═══════════════════════════════════════════════════════════════════════════
// UNIFIED SVG ICON LIBRARY (Phosphor-inspired crisp 2px stroke glyphs)
// ═══════════════════════════════════════════════════════════════════════════
// One visual language across HUD, drawers, modals, image controls, and frames.

const PATHS = {
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h4.5v-6h3v6H18a1 1 0 0 0 1-1V9.5"/>',
  arrowLeft: '<path d="M19 12H5"/><path d="m11 18-6-6 6-6"/>',
  arrowRight: '<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>',
  arrowUp: '<path d="M12 19V5"/><path d="m6 11 6-6 6 6"/>',
  arrowDown: '<path d="M12 5v14"/><path d="m18 13-6 6-6-6"/>',
  chevronLeft: '<path d="m15 18-6-6 6-6"/>',
  chevronRight: '<path d="m9 18 6-6-6-6"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  chevronUp: '<path d="m18 15-6-6-6 6"/>',
  close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/>',
  share: '<path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/>',
  radio: '<rect x="3" y="9" width="18" height="12" rx="2.5"/><path d="M7 9 16 4"/><circle cx="8.5" cy="15" r="2.2"/><path d="M14 13.5h4"/><path d="M14 16.5h4"/>',
  notes: '<path d="M5 4h14a1 1 0 0 1 1 1v10.5L15.5 20H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z"/><path d="M15 20v-4.5a.5.5 0 0 1 .5-.5H20"/><path d="M8 9h8"/><path d="M8 13h5"/>',
  mic: '<rect x="9" y="2.5" width="6" height="11" rx="3"/><path d="M5.5 10.5a6.5 6.5 0 0 0 13 0"/><path d="M12 17v4.5"/><path d="M8.5 21.5h7"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.8-3.8"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 16-5-5-4.5 4.5-2.5-2.5L3 19"/>',
  sparkles: '<path d="M12 3 13.8 8.2 19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8Z"/><path d="M19 3v3"/><path d="M17.5 4.5h3"/><path d="M5 17v2.5"/><path d="M3.75 18.25h2.5"/>',
  chart: '<path d="M3 20h18"/><rect x="5" y="11" width="3.5" height="9" rx="1"/><rect x="10.25" y="6" width="3.5" height="14" rx="1"/><rect x="15.5" y="13.5" width="3.5" height="6.5" rx="1"/>',
  layers: '<polygon points="12 3 21 8 12 13 3 8 12 3"/><polyline points="3 12.5 12 17.5 21 12.5"/><polyline points="3 17 12 22 21 17"/>',
  eye: '<path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M3 3l18 18"/><path d="M10.6 10.6a2.5 2.5 0 0 0 3.4 3.4"/><path d="M9.5 5.6A10.7 10.7 0 0 1 12 5.5c6.5 0 10 6.5 10 6.5a17 17 0 0 1-3.3 4.2"/><path d="M6.4 6.4A17.2 17.2 0 0 0 2 12s3.5 6.5 10 6.5c1.5 0 2.9-.3 4.1-.9"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  trash: '<path d="M4 6h16"/><path d="M9 6V4h6v2"/><path d="M6 6l1 14a1.5 1.5 0 0 0 1.5 1.5h7A1.5 1.5 0 0 0 17 20l1-14"/>',
  undo: '<path d="M3 9h10a5.5 5.5 0 1 1 0 11H8"/><path d="m7 5-4 4 4 4"/>',
  redo: '<path d="M21 9H11a5.5 5.5 0 1 0 0 11h5"/><path d="m17 5 4 4-4 4"/>',
  fitCover: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h10v8H7z" fill="currentColor" opacity="0.22"/>',
  fitContain: '<rect x="3" y="4" width="18" height="16" rx="2"/><rect x="7" y="7" width="10" height="10" rx="1"/>',
};

/**
 * Returns an inline SVG string with consistent stroke craft.
 * @param {keyof typeof PATHS} name
 * @param {{ size?: number, strokeWidth?: number, className?: string }} [opts]
 */
export function iconSvg(name, { size = 18, strokeWidth = 2, className = '' } = {}) {
  const body = PATHS[name] || '';
  const cls = className ? ` class="ui-icon ${className}"` : ' class="ui-icon"';
  return `<svg${cls} width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
}

/**
 * Miniature layout wireframes for the visual Slide Type / + Add Slide picker.
 */
export const LAYOUT_WIREFRAMES = {
  title: '<svg viewBox="0 0 64 40" fill="none" aria-hidden="true"><rect x="10" y="12" width="44" height="6" rx="2" fill="currentColor"/><rect x="18" y="22" width="28" height="3" rx="1.5" fill="currentColor" opacity=".45"/></svg>',
  standard: '<svg viewBox="0 0 64 40" fill="none" aria-hidden="true"><rect x="6" y="7" width="32" height="5" rx="1.5" fill="currentColor"/><rect x="6" y="16" width="52" height="2.5" rx="1" fill="currentColor" opacity=".45"/><rect x="6" y="21" width="46" height="2.5" rx="1" fill="currentColor" opacity=".45"/><rect x="6" y="26" width="36" height="2.5" rx="1" fill="currentColor" opacity=".45"/></svg>',
  split: '<svg viewBox="0 0 64 40" fill="none" aria-hidden="true"><rect x="5" y="7" width="24" height="26" rx="3" stroke="currentColor" stroke-width="1.8"/><rect x="35" y="7" width="24" height="26" rx="3" fill="currentColor" opacity=".18" stroke="currentColor" stroke-width="1.8"/></svg>',
  grid: '<svg viewBox="0 0 64 40" fill="none" aria-hidden="true"><rect x="6" y="6" width="24" height="12" rx="2.5" stroke="currentColor" stroke-width="1.7"/><rect x="34" y="6" width="24" height="12" rx="2.5" stroke="currentColor" stroke-width="1.7"/><rect x="6" y="22" width="24" height="12" rx="2.5" stroke="currentColor" stroke-width="1.7"/><rect x="34" y="22" width="24" height="12" rx="2.5" stroke="currentColor" stroke-width="1.7"/></svg>',
  pillars: '<svg viewBox="0 0 64 40" fill="none" aria-hidden="true"><rect x="5" y="8" width="15" height="24" rx="2.5" stroke="currentColor" stroke-width="1.7"/><rect x="24.5" y="8" width="15" height="24" rx="2.5" stroke="currentColor" stroke-width="1.7"/><rect x="44" y="8" width="15" height="24" rx="2.5" stroke="currentColor" stroke-width="1.7"/></svg>',
  gallery: '<svg viewBox="0 0 64 40" fill="none" aria-hidden="true"><rect x="6" y="10" width="15" height="20" rx="2" fill="currentColor" opacity=".2" stroke="currentColor" stroke-width="1.7"/><rect x="24.5" y="10" width="15" height="20" rx="2" fill="currentColor" opacity=".2" stroke="currentColor" stroke-width="1.7"/><rect x="43" y="10" width="15" height="20" rx="2" fill="currentColor" opacity=".2" stroke="currentColor" stroke-width="1.7"/></svg>',
  image: '<svg viewBox="0 0 64 40" fill="none" aria-hidden="true"><rect x="6" y="6" width="52" height="28" rx="3" fill="currentColor" opacity=".16" stroke="currentColor" stroke-width="1.8"/><circle cx="17" cy="15" r="3" fill="currentColor" opacity=".55"/><path d="M10 30l14-12 10 9 7-6 13 9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  quote: '<svg viewBox="0 0 64 40" fill="none" aria-hidden="true"><path d="M14 14h6v6h-4v4h-2v-10Zm10 0h6v6h-4v4h-2v-10Z" fill="currentColor" opacity=".55"/><rect x="14" y="26" width="36" height="3.5" rx="1.5" fill="currentColor"/></svg>',
  typeface: '<svg viewBox="0 0 64 40" fill="none" aria-hidden="true"><text x="11" y="28" fill="currentColor" font-size="22" font-weight="900" font-family="system-ui,sans-serif">Aa</text><rect x="40" y="13" width="14" height="3" rx="1" fill="currentColor" opacity=".5"/><rect x="40" y="20" width="11" height="3" rx="1" fill="currentColor" opacity=".35"/></svg>',
  graph: '<svg viewBox="0 0 64 40" fill="none" aria-hidden="true"><path d="M10 32h44" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><rect x="14" y="20" width="7" height="12" rx="1.5" fill="currentColor" opacity=".45"/><rect x="26" y="13" width="7" height="19" rx="1.5" fill="currentColor" opacity=".75"/><rect x="38" y="8" width="7" height="24" rx="1.5" fill="currentColor"/></svg>',
};

// ═══════════════════════════════════════════════════════════════════════════
// Edit Drawer Form Builders (Frame-Aware + Visual Layout Wireframes)
// ═══════════════════════════════════════════════════════════════════════════

import { escapeHtml } from './utils.js';
import { buildImageManager } from './slide-image-ui.js';
import { loadThemeLibrary, getCurrentThemePath } from './theme-manager.js';
import { iconSvg, LAYOUT_WIREFRAMES } from './icons.js';
import { isMultiFrame, getFrameAt, getFrameCount, clampFrameIndex } from './slide-frames.js';

export const LAYOUT_OPTIONS = [
  { value: 'standard', label: 'Standard', description: 'Flexible content' },
  { value: 'title', label: 'Title', description: 'Hero intro' },
  { value: 'split', label: 'Split', description: 'Two-column' },
  { value: 'pillars', label: 'Pillars', description: 'Stacked cards' },
  { value: 'grid', label: 'Grid', description: 'Card grid' },
  { value: 'gallery', label: 'Gallery', description: 'Image strip' },
  { value: 'image', label: 'Image', description: 'Full-bleed visual' },
  { value: 'quote', label: 'Quote', description: 'Pull quote' },
  { value: 'graph', label: 'Graph', description: 'Visual data plate' },
  { value: 'scroll', label: 'Scroll', description: 'Long-form page' },
  { value: 'typeface', label: 'Typeface', description: 'Type specimen' },
];

export function getLayoutMeta(value) {
  return LAYOUT_OPTIONS.find((option) => option.value === value);
}

export function buildAccordion(title, content, options = {}) {
  if (!content) return '';

  const {
    icon = '',
    modifier = '',
    startOpen = false,
  } = options;

  const openClass = startOpen ? ' is-open' : '';
  const iconHTML = icon ? `<span class="accordion__icon">${icon}</span>` : '';

  return `
    <section class="accordion${modifier}${openClass}">
      <button type="button" class="accordion__header">
        <h3 class="accordion__title">
          ${iconHTML}
          ${escapeHtml(title)}
        </h3>
        <span class="accordion__chevron" aria-hidden="true">${iconSvg('chevronDown', { size: 14, strokeWidth: 2.3 })}</span>
      </button>
      <div class="accordion__body">
        <div class="accordion__content accordion__stack">
          ${content}
        </div>
      </div>
    </section>
  `;
}

function buildInputField(field, value, placeholder, { label = '', rootField = false } = {}) {
  const safeField = escapeHtml(field);
  const attr = rootField ? `data-root-field="${safeField}"` : `data-field="${safeField}"`;
  const id = `quick-edit-${safeField}`;
  const labelHtml = label
    ? `<label class="edit-drawer__field-label" for="${id}">${escapeHtml(label)}</label>`
    : '';
  return `
    <div class="edit-drawer__field-wrap">
      ${labelHtml}
      <input
        type="text"
        class="edit-drawer__input"
        id="${id}"
        ${attr}
        value="${escapeHtml(value ?? '')}"
        placeholder="${escapeHtml(placeholder)}"
        aria-label="${escapeHtml(label || placeholder)}"
      />
    </div>
  `;
}

function buildTextareaField(field, value, placeholder, { label = '', hint = '', rows = 4, rootField = false } = {}) {
  const safeField = escapeHtml(field);
  const targetId = `quick-edit-${safeField}`;
  const attr = rootField ? `data-root-field="${safeField}"` : `data-field="${safeField}"`;
  const canDictate = Boolean(
    typeof navigator !== 'undefined' &&
    navigator.mediaDevices &&
    typeof navigator.mediaDevices.getUserMedia === 'function' &&
    typeof window !== 'undefined' &&
    window.MediaRecorder
  );
  const dictateButton = canDictate
    ? `
      <button
        type="button"
        class="edit-drawer__dictate-btn"
        data-dictate-target="${targetId}"
        aria-label="Dictate ${escapeHtml(label || placeholder)} — audio is sent for transcription"
        title="Dictate ${escapeHtml(label || placeholder)} — audio is sent for transcription"
      >
        ${iconSvg('mic', { size: 13 })}
        <span>Mic</span>
      </button>`
    : '';
  const labelHtml = label
    ? `<label class="edit-drawer__field-label" for="${targetId}">${escapeHtml(label)}</label>`
    : '';
  const hintHtml = hint
    ? `<p class="edit-drawer__syntax-hint">${escapeHtml(hint)}</p>`
    : '';
  return `
    <div class="edit-drawer__field-wrap">
      ${labelHtml}
      <div class="edit-drawer__dictate-field">
        <textarea
          class="edit-drawer__textarea"
          id="${targetId}"
          ${attr}
          rows="${rows}"
          placeholder="${escapeHtml(placeholder)}"
          aria-label="${escapeHtml(label || placeholder)}"
        >${escapeHtml(value ?? '')}</textarea>${dictateButton}
      </div>
      ${hintHtml}
    </div>
  `;
}

function serializeBodyForTextarea(body) {
  if (!body) return '';
  if (typeof body === 'string') return body;
  if (!Array.isArray(body)) return '';

  const markerMap = {
    info: '!!',
    didyouknow: '?!',
    question: '??',
    pull: '>>',
  };

  return body
    .map((entry) => {
      if (typeof entry === 'string') return entry;
      if (entry && typeof entry === 'object' && entry.callout && !entry.title && typeof entry.body === 'string') {
        const prefix = markerMap[entry.callout] || '!!';
        return `${prefix} ${entry.body}`;
      }
      return null;
    })
    .filter((line) => line !== null)
    .join('\n');
}

/**
 * Modular Frame Bar: lets any slide become a vertical stack of step-by-step frames.
 */
export function buildFrameBar(slide, activeFrameIndex = 0) {
  const multi = isMultiFrame(slide);
  const count = getFrameCount(slide);
  const clamped = clampFrameIndex(slide, activeFrameIndex);

  if (!multi) {
    return `
      <div class="frame-bar frame-bar--single">
        <div class="frame-bar__intro">
          <span class="frame-bar__label">${iconSvg('layers', { size: 15 })} Vertical Frames</span>
          <span class="frame-bar__meta">1 frame</span>
        </div>
        <p class="frame-bar__explainer">Stack beats vertically inside this slide — press ↓ or scroll to reveal steps without leaving the topic.</p>
        <div class="frame-bar__actions">
          <button type="button" class="frame-bar__btn frame-bar__btn--primary" data-frame-action="duplicate" title="Clone this slide into Frame 2 for a progressive reveal">
            ${iconSvg('plus', { size: 13 })} Next step
          </button>
          <button type="button" class="frame-bar__btn" data-frame-action="add-blank" title="Append a fresh vertical frame below this one">
            ${iconSvg('plus', { size: 13 })} Blank frame
          </button>
        </div>
      </div>
    `;
  }

  const pills = slide.frames.map((frame, idx) => {
    const isActive = idx === clamped;
    const hint = (frame.headline || frame.title || frame.quote || frame.type || `Frame ${idx + 1}`).toString().slice(0, 26);
    return `
      <button
        type="button"
        class="frame-bar__pill${isActive ? ' is-active' : ''}"
        data-frame-select="${idx}"
        aria-pressed="${isActive ? 'true' : 'false'}"
        title="Frame ${idx + 1}: ${escapeHtml(hint)}"
      >
        ${idx + 1}
      </button>
    `;
  }).join('');

  return `
    <div class="frame-bar frame-bar--multi">
      <div class="frame-bar__top">
        <span class="frame-bar__label">${iconSvg('layers', { size: 15 })} Vertical Frame ${clamped + 1} of ${count}</span>
        <div class="frame-bar__order">
          <button type="button" class="frame-bar__icon-btn" data-frame-action="move-up" ${clamped <= 0 ? 'disabled' : ''} title="Move frame earlier" aria-label="Move frame earlier">
            ${iconSvg('arrowUp', { size: 13 })}
          </button>
          <button type="button" class="frame-bar__icon-btn" data-frame-action="move-down" ${clamped >= count - 1 ? 'disabled' : ''} title="Move frame later" aria-label="Move frame later">
            ${iconSvg('arrowDown', { size: 13 })}
          </button>
          <button type="button" class="frame-bar__icon-btn frame-bar__icon-btn--danger" data-frame-action="remove" title="Remove this frame" aria-label="Remove frame ${clamped + 1}">
            ${iconSvg('close', { size: 13 })}
          </button>
        </div>
      </div>
      <p class="frame-bar__explainer">Press ↑/↓ to jump frames, or Space to step through every beat in order.</p>
      <div class="frame-bar__pills" role="group" aria-label="Slide frames">
        ${pills}
      </div>
      <div class="frame-bar__actions">
        <button type="button" class="frame-bar__btn frame-bar__btn--primary" data-frame-action="duplicate" title="Clone current frame into the next step">
          ${iconSvg('plus', { size: 13 })} Next step
        </button>
        <button type="button" class="frame-bar__btn" data-frame-action="add-blank" title="Insert a blank frame after this one">
          ${iconSvg('plus', { size: 13 })} Blank frame
        </button>
      </div>
    </div>
  `;
}

function buildVisualBlockFields(unit, type) {
  if (type !== 'standard' && type !== 'scroll') return '';
  const blocks = [];

  const codeSpec = unit.code
    ? (typeof unit.code === 'string'
      ? { code: unit.code, lang: unit.lang || '', title: unit.codeTitle || '' }
      : unit.code)
    : null;
  if (codeSpec) {
    blocks.push(`
      <div class="accordion__group edit-drawer__subblock">
        <div class="edit-drawer__subblock-head">
          <span class="edit-drawer__sublabel">Code Block</span>
          <button type="button" class="edit-drawer__image-remove" data-remove-block="code" title="Remove code block" aria-label="Remove code block">${iconSvg('close', { size: 13 })}</button>
        </div>
        <div class="edit-drawer__row-pair">
          ${buildInputField('visual.code.title', codeSpec.title || '', 'Filename / title', { label: 'Title' })}
          ${buildInputField('visual.code.lang', codeSpec.lang || '', 'js, bash, tex…', { label: 'Language' })}
        </div>
        ${buildTextareaField('visual.code.code', codeSpec.code || '', 'Code or equation snippet', { label: 'Snippet', rows: 3 })}
      </div>
    `);
  }

  const chartSpec = unit.chart
    ? (typeof unit.chart === 'string'
      ? { chart: unit.chart, title: unit.chartTitle || '', items: unit.items || [] }
      : unit.chart)
    : null;
  if (chartSpec) {
    const itemsLines = Array.isArray(chartSpec.items)
      ? chartSpec.items.map((item) => `${item.label ?? ''}: ${item.value ?? 0}`).join('\n')
      : '';
    blocks.push(`
      <div class="accordion__group edit-drawer__subblock">
        <div class="edit-drawer__subblock-head">
          <span class="edit-drawer__sublabel">Vector Chart</span>
          <button type="button" class="edit-drawer__image-remove" data-remove-block="chart" title="Remove chart" aria-label="Remove chart">${iconSvg('close', { size: 13 })}</button>
        </div>
        <div class="edit-drawer__row-pair">
          ${buildInputField('visual.chart.title', chartSpec.title || '', 'Chart title', { label: 'Title' })}
          ${buildInputField('visual.chart.type', chartSpec.chart || 'bar', 'bar, hbar, donut', { label: 'Style' })}
        </div>
        ${buildTextareaField('visual.chart.items', itemsLines, 'Label: Value (one per line)', { label: 'Data rows', rows: 3 })}
      </div>
    `);
  }

  const tableSpec = unit.table && typeof unit.table === 'object' ? unit.table : null;
  if (tableSpec) {
    const lines = [];
    if (Array.isArray(tableSpec.headers) && tableSpec.headers.length) {
      lines.push(tableSpec.headers.join(' | '));
    }
    if (Array.isArray(tableSpec.rows)) {
      tableSpec.rows.forEach((row) => {
        if (Array.isArray(row)) lines.push(row.join(' | '));
      });
    }
    blocks.push(`
      <div class="accordion__group edit-drawer__subblock">
        <div class="edit-drawer__subblock-head">
          <span class="edit-drawer__sublabel">Data Table</span>
          <button type="button" class="edit-drawer__image-remove" data-remove-block="table" title="Remove table" aria-label="Remove table">${iconSvg('close', { size: 13 })}</button>
        </div>
        ${buildInputField('visual.table.title', tableSpec.title || '', 'Table title (optional)', { label: 'Title' })}
        ${buildTextareaField('visual.table.rows', lines.join('\n'), 'Col 1 | Col 2 (first line = headers)', { label: 'Rows', rows: 3 })}
      </div>
    `);
  }

  const rawVideo = unit.video || unit.embed;
  const videoSpec = rawVideo
    ? (typeof rawVideo === 'string' ? { src: rawVideo, caption: '' } : rawVideo)
    : null;
  if (videoSpec) {
    blocks.push(`
      <div class="accordion__group edit-drawer__subblock">
        <div class="edit-drawer__subblock-head">
          <span class="edit-drawer__sublabel">Video / Embed</span>
          <button type="button" class="edit-drawer__image-remove" data-remove-block="video" title="Remove video" aria-label="Remove video">${iconSvg('close', { size: 13 })}</button>
        </div>
        ${buildInputField('visual.video.src', videoSpec.src || videoSpec.video || videoSpec.embed || '', 'YouTube, Vimeo, Loom, or .mp4 URL', { label: 'Source URL' })}
        ${buildInputField('visual.video.caption', videoSpec.caption || '', 'Caption (optional)', { label: 'Caption' })}
      </div>
    `);
  }

  const addButtons = [];
  if (!codeSpec) addButtons.push('<button type="button" class="edit-drawer__chip-btn" data-add-block="code">+ Code</button>');
  if (!chartSpec) addButtons.push('<button type="button" class="edit-drawer__chip-btn" data-add-block="chart">+ Chart</button>');
  if (!tableSpec) addButtons.push('<button type="button" class="edit-drawer__chip-btn" data-add-block="table">+ Table</button>');
  if (!videoSpec) addButtons.push('<button type="button" class="edit-drawer__chip-btn" data-add-block="video">+ Video</button>');

  if (addButtons.length > 0) {
    blocks.push(`<div class="edit-drawer__chip-row">${addButtons.join('')}</div>`);
  }

  return blocks.join('');
}

function resolveField(unit, candidates) {
  for (const key of candidates) {
    if (Object.prototype.hasOwnProperty.call(unit, key)) {
      return { field: key, value: unit[key] ?? '' };
    }
  }
  return null;
}

const STANDARD_LAYOUT_OPTIONS = [
  { value: 'default', label: 'Default (Image Right)' },
  { value: 'image-left', label: 'Image Left' },
  { value: 'image-top', label: 'Image Top' },
  { value: 'image-bottom', label: 'Image Bottom' },
];

const SPLIT_LAYOUT_OPTIONS = [
  { value: 'default', label: '50/50 Split' },
  { value: 'feature', label: 'Feature Card' },
];

const QUOTE_LAYOUT_OPTIONS = [
  { value: 'simple', label: 'Simple (Default)' },
  { value: 'card', label: 'Card Style' },
  { value: 'image-bg', label: 'Image Background' },
];

export function buildMainSections(slide, activeFrameIndex = 0) {
  const unit = getFrameAt(slide, activeFrameIndex) || slide;
  const type = unit.type || 'standard';
  const sections = [
    buildFrameBar(slide, activeFrameIndex),
    type === 'split'
      ? buildSplitContentSection(slide, unit)
      : buildCombinedContentSection(slide, unit, type),
    buildNotesSection(slide, unit),
    buildLayoutControl(unit),
    buildImagesSection(unit),
  ].filter(Boolean);
  return sections.join('');
}

function buildNotesSection(slide, unit) {
  const notesVal = unit.notes ?? unit.speaker_notes ?? (!isMultiFrame(slide) ? (slide.notes ?? slide.speaker_notes ?? '') : '');
  const hasNotes = Boolean(notesVal && String(notesVal).trim());
  const content = buildTextareaField('notes', notesVal || '', 'Talking points, timings, or cues for the presenter', {
    label: isMultiFrame(slide) ? 'Notes for this frame' : 'Notes for this slide',
    rows: 3,
  });
  return buildAccordion('Speaker Notes', content, { startOpen: hasNotes });
}

function buildCombinedContentSection(slide, unit, type) {
  const fields = [];

  // Slide-level badge pill (stays pinned at top of slide/multi-frame stack)
  if (type !== 'title') {
    const badgeVal = slide.badge ?? unit.badge ?? '';
    fields.push(buildInputField('badge', badgeVal, 'Section pill (optional)', { label: 'Badge', rootField: true }));
  }

  // Eyebrow (title slides or explicit eyebrow)
  if (type === 'title' || Object.prototype.hasOwnProperty.call(unit, 'eyebrow')) {
    fields.push(buildInputField('eyebrow', unit.eyebrow || '', 'Short label above title', { label: 'Eyebrow' }));
  }

  if (type === 'image') {
    fields.push(buildInputField('headline', unit.headline || unit.title || '', 'Optional heading', { label: 'Headline' }));
    fields.push(buildTextareaField('caption', unit.caption || '', 'Image caption shown beneath the visual', { label: 'Caption', rows: 2 }));
    return buildAccordion('Content', fields.join(''), { startOpen: true });
  }

  if (type === 'graph') {
    const headingDescriptor = resolveField(unit, ['headline', 'title']) || { field: 'headline', value: '' };
    fields.push(buildInputField(headingDescriptor.field, headingDescriptor.value, 'Chart headline', { label: 'Headline' }));
    fields.push(buildTextareaField('description', unit.description || '', 'Describe the data, axes, or comparison to render', { label: 'Chart brief', rows: 3 }));
    fields.push(`
      <button type="button" class="edit-drawer__button edit-drawer__button--primary" data-generate-graph="true">
        ${iconSvg('sparkles', { size: 15 })} Generate chart plate
      </button>
    `);
    return buildAccordion('Content', fields.join(''), { startOpen: true });
  }

  // Headline / Title / Quote
  const headlineDescriptor = resolveField(
    unit,
    type === 'title'
      ? ['title', 'headline']
      : type === 'quote'
        ? ['quote', 'headline']
        : ['headline', 'title']
  );
  const fallbackHeadlineField =
    type === 'title' ? 'title' : type === 'quote' ? 'quote' : 'headline';
  const headlineData = headlineDescriptor ?? { field: fallbackHeadlineField, value: '' };
  const headlineLabel = type === 'title' ? 'Title' : type === 'quote' ? 'Quote' : 'Headline';
  if (type === 'quote') {
    fields.push(buildTextareaField(headlineData.field, headlineData.value, 'Add a memorable quote', { label: headlineLabel, rows: 3 }));
  } else {
    fields.push(buildInputField(headlineData.field, headlineData.value, headlineLabel, { label: headlineLabel }));
  }

  // Subtitle / Attribution
  let subtitleField = 'subtitle';
  let subtitleLabel = 'Subtitle';
  if (type === 'quote') {
    subtitleField = 'attribution';
    subtitleLabel = 'Attribution';
  }
  const subtitleDescriptor = resolveField(unit, [subtitleField]);
  const subtitleVal = subtitleDescriptor?.value ?? '';
  if (type === 'title' || type === 'quote' || subtitleVal || Object.prototype.hasOwnProperty.call(unit, 'subtitle')) {
    fields.push(buildInputField(subtitleField, subtitleVal, subtitleLabel, { label: subtitleLabel }));
  }

  // Lead paragraph (scroll pages)
  if (type === 'scroll' || Object.prototype.hasOwnProperty.call(unit, 'lead')) {
    fields.push(buildTextareaField('lead', unit.lead || '', 'Opening sentence that sets up the page', { label: 'Lead paragraph', rows: 2 }));
  }

  // Body
  const shouldShowBody =
    Object.prototype.hasOwnProperty.call(unit, 'body') ||
    ['standard', 'scroll', 'gallery', 'grid', 'pillars', 'typeface'].includes(type);

  if (shouldShowBody) {
    const bodyValue = serializeBodyForTextarea(unit.body);
    const bodyHint = type === 'scroll'
      ? '## Section · **bold** · - bullet · !! note · >> pull'
      : '**bold** · - bullet · !! note · >> pull';
    fields.push(buildTextareaField('body', bodyValue, 'One short thought per line', { label: 'Body copy', hint: bodyHint, rows: 4 }));
  }

  // Visual Representers (Code, Chart, Table, Video)
  const visualControls = buildVisualBlockFields(unit, type);
  if (visualControls) {
    fields.push(visualControls);
  }

  // Pillars cards
  if (type === 'pillars' && Array.isArray(unit.pillars)) {
    unit.pillars.forEach((pillar, idx) => {
      const copyVal = Array.isArray(pillar.copy) ? pillar.copy.join('\n') : (pillar.copy ?? pillar.text ?? pillar.body ?? '');
      const removeBtn = unit.pillars.length > 1
        ? `<button type="button" class="edit-drawer__image-remove" data-remove-pillar="${idx}" title="Remove card ${idx + 1}" aria-label="Remove card ${idx + 1}">${iconSvg('close', { size: 13 })}</button>`
        : '';
      fields.push(`
        <div class="accordion__group edit-drawer__subblock">
          <div class="edit-drawer__subblock-head">
            <span class="edit-drawer__sublabel">Card ${idx + 1}</span>
            ${removeBtn}
          </div>
          ${buildInputField(`pillars.${idx}.title`, pillar.title || '', `Card ${idx + 1} title`)}
          ${buildTextareaField(`pillars.${idx}.copy`, copyVal, `Card ${idx + 1} copy`, { rows: 2 })}
        </div>
      `);
    });
    fields.push(`
      <button type="button" class="edit-drawer__button edit-drawer__button--secondary" id="add-pillar-btn">
        ${iconSvg('plus', { size: 14 })} Add Card
      </button>
    `);
  }

  // Grid / Gallery items
  if (type === 'grid' || type === 'gallery') {
    const items = Array.isArray(unit.items) ? unit.items : [];
    items.forEach((item, idx) => {
      const copyVal = Array.isArray(item.copy) ? item.copy.join('\n') : (item.copy || item.caption || '');
      const removeBtn = items.length > 1
        ? `<button type="button" class="edit-drawer__image-remove" data-remove-item="${idx}" title="Remove item ${idx + 1}" aria-label="Remove item ${idx + 1}">${iconSvg('close', { size: 13 })}</button>`
        : '';
      fields.push(`
        <div class="accordion__group edit-drawer__subblock">
          <div class="edit-drawer__subblock-head">
            <span class="edit-drawer__sublabel">Item ${idx + 1}</span>
            ${removeBtn}
          </div>
          ${buildInputField(`items.${idx}.label`, item.label || '', `Item ${idx + 1} label`)}
          ${type === 'gallery' ? buildTextareaField(`items.${idx}.copy`, copyVal, `Item ${idx + 1} copy`, { rows: 2 }) : ''}
        </div>
      `);
    });
    fields.push(`
      <button type="button" class="edit-drawer__button edit-drawer__button--secondary" id="add-item-btn">
        ${iconSvg('plus', { size: 14 })} Add Item
      </button>
    `);
  }

  // Typeface specimens (supports both `samples` and `fonts` schema variants)
  if (type === 'typeface') {
    if (Array.isArray(unit.samples) && unit.samples.length > 0) {
      unit.samples.forEach((sample, idx) => {
        fields.push(`
          <div class="accordion__group edit-drawer__subblock">
            <span class="edit-drawer__sublabel">Specimen ${idx + 1}</span>
            ${buildInputField(`samples.${idx}.label`, sample.label || '', 'Label')}
            ${buildInputField(`samples.${idx}.text`, sample.text || '', 'Hero text')}
            ${buildInputField(`samples.${idx}.meta`, sample.meta || '', 'Note / metadata')}
          </div>
        `);
      });
    } else if (Array.isArray(unit.fonts) && unit.fonts.length > 0) {
      unit.fonts.forEach((fontObj, idx) => {
        fields.push(`
          <div class="accordion__group edit-drawer__subblock">
            <span class="edit-drawer__sublabel">Typeface ${idx + 1}</span>
            ${buildInputField(`fonts.${idx}.name`, fontObj.name || '', 'Font name')}
            ${buildInputField(`fonts.${idx}.sample`, fontObj.sample || '', 'Sample sentence')}
          </div>
        `);
      });
    }
  }

  if (fields.length === 0) return '';

  return buildAccordion('Content', fields.join(''), { startOpen: true });
}

function buildSplitContentSection(slide, unit) {
  const left = unit.left || {};
  const right = unit.right || {};

  const content = `
    ${buildInputField('badge', slide.badge ?? unit.badge ?? '', 'Section pill (optional)', { label: 'Badge', rootField: true })}
    ${buildInputField('headline', unit.headline || '', 'Slide headline', { label: 'Headline' })}
    <div class="accordion__group edit-drawer__subblock">
      <span class="edit-drawer__sublabel">Left Column</span>
      ${buildInputField('left.headline', left.headline || '', 'Left headline')}
      ${buildTextareaField('left.body', serializeBodyForTextarea(left.body), 'Left column copy', { rows: 3 })}
    </div>
    <div class="accordion__group edit-drawer__subblock">
      <span class="edit-drawer__sublabel">Right Column</span>
      ${buildInputField('right.headline', right.headline || '', 'Right headline')}
      ${buildTextareaField('right.body', serializeBodyForTextarea(right.body), 'Right column copy', { rows: 3 })}
    </div>
  `;

  return buildAccordion('Split Content', content, { startOpen: true });
}

function buildLayoutControl(unit) {
  const currentType = unit.type || 'standard';
  const currentVariant = currentType === 'standard' ? unit.layout : unit.variant;

  const tiles = LAYOUT_OPTIONS.map(({ value, label, description }) => {
    const isSelected = value === currentType;
    const svg = LAYOUT_WIREFRAMES[value] || LAYOUT_WIREFRAMES.standard;
    return `
      <button
        type="button"
        class="layout-tile${isSelected ? ' is-selected' : ''}"
        data-layout-type="${escapeHtml(value)}"
        aria-pressed="${isSelected ? 'true' : 'false'}"
        title="${escapeHtml(label)} — ${escapeHtml(description)}"
      >
        <span class="layout-tile__wire">${svg}</span>
        <span class="layout-tile__label">${escapeHtml(label)}</span>
      </button>
    `;
  }).join('');

  let variantSelector = '';
  const chevron = iconSvg('chevronDown', { size: 14, strokeWidth: 2.2 });

  if (currentType === 'standard') {
    const activeVal = currentVariant || 'default';
    const options = STANDARD_LAYOUT_OPTIONS.map(({ value, label }) => `
      <button type="button" class="custom-select__option ${activeVal === value ? 'is-selected' : ''}" data-value="${value}">
        <span class="custom-select__option-label">${escapeHtml(label)}</span>
      </button>
    `).join('');
    const currentLabel = STANDARD_LAYOUT_OPTIONS.find((opt) => opt.value === activeVal)?.label || 'Default (Image Right)';
    variantSelector = `
      <div class="accordion__group">
        <label class="edit-drawer__field-label">Image Placement</label>
        <div class="custom-select" id="standard-layout-select-wrapper" data-value="${escapeHtml(activeVal)}">
          <button type="button" class="custom-select__trigger">
            <span class="custom-select__value">${escapeHtml(currentLabel)}</span>
            <span class="custom-select__arrow" aria-hidden="true">${chevron}</span>
          </button>
          <div class="custom-select__dropdown">${options}</div>
        </div>
      </div>
    `;
  } else if (currentType === 'split') {
    const activeVal = (Array.isArray(currentVariant) ? currentVariant[0] : currentVariant) || 'default';
    const options = SPLIT_LAYOUT_OPTIONS.map(({ value, label }) => `
      <button type="button" class="custom-select__option ${activeVal === value ? 'is-selected' : ''}" data-value="${value}">
        <span class="custom-select__option-label">${escapeHtml(label)}</span>
      </button>
    `).join('');
    const currentLabel = SPLIT_LAYOUT_OPTIONS.find((opt) => opt.value === activeVal)?.label || '50/50 Split';
    variantSelector = `
      <div class="accordion__group">
        <label class="edit-drawer__field-label">Split Style</label>
        <div class="custom-select" id="split-layout-select-wrapper" data-value="${escapeHtml(activeVal)}">
          <button type="button" class="custom-select__trigger">
            <span class="custom-select__value">${escapeHtml(currentLabel)}</span>
            <span class="custom-select__arrow" aria-hidden="true">${chevron}</span>
          </button>
          <div class="custom-select__dropdown">${options}</div>
        </div>
      </div>
    `;
  } else if (currentType === 'quote') {
    const activeVal = currentVariant || 'simple';
    const options = QUOTE_LAYOUT_OPTIONS.map(({ value, label }) => `
      <button type="button" class="custom-select__option ${activeVal === value ? 'is-selected' : ''}" data-value="${value}">
        <span class="custom-select__option-label">${escapeHtml(label)}</span>
      </button>
    `).join('');
    const currentLabel = QUOTE_LAYOUT_OPTIONS.find((opt) => opt.value === activeVal)?.label || 'Simple (Default)';
    variantSelector = `
      <div class="accordion__group">
        <label class="edit-drawer__field-label">Quote Style</label>
        <div class="custom-select" id="quote-layout-select-wrapper" data-value="${escapeHtml(activeVal)}">
          <button type="button" class="custom-select__trigger">
            <span class="custom-select__value">${escapeHtml(currentLabel)}</span>
            <span class="custom-select__arrow" aria-hidden="true">${chevron}</span>
          </button>
          <div class="custom-select__dropdown">${options}</div>
        </div>
      </div>
    `;
  }

  const content = `
    <div class="layout-grid" role="group" aria-label="Slide layout type">
      ${tiles}
    </div>
    ${variantSelector}
  `;

  return buildAccordion('Layout', content, { startOpen: false });
}

function buildImagesSection(unit) {
  return buildAccordion(
    'Images',
    buildImageManager(unit),
    { modifier: ' accordion--images', startOpen: false }
  );
}

export function buildActionsSection({ index = 0, total = 1 } = {}) {
  const canMoveEarlier = index > 0;
  const canMoveLater = index < total - 1;
  const content = `
    <div class="edit-drawer__row-pair">
      <button type="button" class="edit-drawer__button edit-drawer__button--secondary" id="move-slide-earlier-btn" ${canMoveEarlier ? '' : 'disabled'} title="Move slide earlier in deck">
        ${iconSvg('arrowLeft', { size: 14 })} Move Earlier
      </button>
      <button type="button" class="edit-drawer__button edit-drawer__button--secondary" id="move-slide-later-btn" ${canMoveLater ? '' : 'disabled'} title="Move slide later in deck">
        Move Later ${iconSvg('arrowRight', { size: 14 })}
      </button>
    </div>
    <div class="edit-drawer__row-pair">
      <button type="button" class="edit-drawer__button edit-drawer__button--secondary" id="duplicate-slide-btn">
        ${iconSvg('copy', { size: 14 })} Duplicate
      </button>
      <button type="button" class="edit-drawer__button edit-drawer__button--delete" id="delete-slide-btn">
        ${iconSvg('trash', { size: 14 })} Delete
      </button>
    </div>
  `;

  return buildAccordion('Slide Actions', content, { modifier: ' accordion--actions', startOpen: false });
}

function resolveBaseThemeValue(source = '') {
  let value = (source || '').trim();
  while (value.startsWith('random:')) {
    value = value.slice(7).trim();
  }
  return value.replace(/^\/+/, '');
}

/**
 * Mounted into `#deck-theme-slot` inside the Deck tab so Deck settings live in one home.
 */
export function buildThemeControlsHtml() {
  const library = loadThemeLibrary();
  const rawPath = getCurrentThemePath() || 'theme.json';
  const basePath = resolveBaseThemeValue(rawPath);
  const isRandom = rawPath.startsWith('random:');

  const defaultThemes = [
    { value: 'theme.json', label: 'Default' },
    { value: 'themes/vaporwave.json', label: 'Vaporwave' },
    { value: 'themes/slack.json', label: 'Slack' },
    { value: 'themes/gameboy.json', label: 'Gameboy' },
  ];

  const savedThemes = library.map((entry) => ({
    value: `saved:${entry.name}`,
    label: `★ ${entry.name}`,
  }));

  const allThemes = [...defaultThemes, ...savedThemes];
  const matchedTheme = allThemes.find((t) => basePath === t.value || basePath.endsWith(t.value));
  const currentTheme = matchedTheme || {
    value: basePath || 'theme.json',
    label: isRandom ? 'Shuffled Theme' : 'Custom Theme',
  };
  const displayLabel = matchedTheme && isRandom ? `${currentTheme.label} (Shuffled)` : currentTheme.label;

  const themeOptions = allThemes.map(({ value, label }) => {
    const isSelected = matchedTheme?.value === value ? 'is-selected' : '';
    return `
      <button type="button" class="custom-select__option ${isSelected}" data-value="${escapeHtml(value)}">
        <span class="custom-select__option-label">${escapeHtml(label)}</span>
      </button>
    `;
  }).join('');

  return `
    <div class="deck-panel__theme-controls">
      <div class="custom-select" id="edit-theme-select" data-value="${escapeHtml(currentTheme.value)}">
        <button type="button" class="custom-select__trigger">
          <span class="custom-select__value">${escapeHtml(displayLabel)}</span>
          <span class="custom-select__arrow" aria-hidden="true">${iconSvg('chevronDown', { size: 14, strokeWidth: 2.2 })}</span>
        </button>
        <div class="custom-select__dropdown">
          ${themeOptions}
        </div>
      </div>
      <div class="edit-drawer__row-pair">
        <button type="button" class="deck-panel__btn deck-panel__btn--accent" id="theme-random-btn-inline" title="Shuffle colours within this style (T)">
          Shuffle (T)
        </button>
        <button type="button" class="deck-panel__btn" id="theme-save-btn-inline" title="Save current look locally">
          Save
        </button>
      </div>
    </div>
  `;
}

/**
 * Visual `+ Add Slide` popover anchored below `#edit-nav-add`.
 */
export function buildAddSlidePopoverHtml() {
  const tiles = LAYOUT_OPTIONS.map(({ value, label, description }) => {
    const svg = LAYOUT_WIREFRAMES[value] || LAYOUT_WIREFRAMES.standard;
    return `
      <button
        type="button"
        class="layout-tile"
        data-add-layout="${escapeHtml(value)}"
        title="Insert ${escapeHtml(label)} slide — ${escapeHtml(description)}"
      >
        <span class="layout-tile__wire">${svg}</span>
        <span class="layout-tile__label">${escapeHtml(label)}</span>
      </button>
    `;
  }).join('');

  return `
    <div class="add-slide-popover__draft">
      <input
        type="text"
        id="popover-draft-input"
        class="edit-drawer__input add-slide-popover__input"
        placeholder="Draft a slide from a sentence…"
        aria-label="Draft a slide from a sentence"
      />
      <button type="button" class="edit-drawer__button edit-drawer__button--primary add-slide-popover__draft-btn" id="popover-draft-btn">
        ${iconSvg('sparkles', { size: 14 })} Draft
      </button>
    </div>
    <p class="add-slide-popover__heading">Or insert a blank layout</p>
    <div class="layout-grid layout-grid--compact">
      ${tiles}
    </div>
  `;
}

export function buildAdvancedSection(slide) {
  const jsonString = escapeHtml(JSON.stringify(slide, null, 2));
  const content = `
    <div class="edit-drawer__json-head">
      <span class="edit-drawer__json-status" id="json-editor-status" data-state="valid">Valid JSON</span>
      <span class="edit-drawer__json-note">Edits save automatically</span>
    </div>
    <textarea
      class="edit-drawer__textarea edit-drawer__textarea--json"
      id="slide-json-editor"
      rows="18"
      spellcheck="false"
      aria-label="Raw slide JSON"
    >${jsonString}</textarea>
  `;
  return buildAccordion('Advanced JSON', content, { modifier: ' accordion--advanced', startOpen: false });
}

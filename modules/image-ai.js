import { showHudStatus, hideHudStatus, hideToastById } from './hud.js';
import { callGemini } from './voice-modes.js';
import { getCurrentThemePath, getCurrentTheme } from './theme-manager.js';
import { isOverview, currentFrameIndex } from './state.js';
import { replaceSlideAt } from './slide-actions.js';
import { setActiveSlide } from './navigation.js';
import { compressDataUrl } from './image-upload.js';
import { openImageSearch } from './image-search-ui.js';
import { stripMarkdownForPrompt } from './utils.js';
import {
    extractSlideContext,
    updateSlideImage,
    updateSlideImageByIndex
} from './image-utils.js';

// ═══════════════════════════════════════════════════════════════════════════
// Image AI Module (with automatic compression & stock search routing)
// ═══════════════════════════════════════════════════════════════════════════

function extractErrorMessage(payload, status) {
    if (!payload) return `API error: ${status}`;
    if (typeof payload.error === 'string') return payload.error;
    return payload.error?.message || `API error: ${status}`;
}

export async function askAIForImage(placeholderElement, imageConfig = {}) {
    let context;
    if (imageConfig.context) {
        context = imageConfig.context;
    } else if (placeholderElement) {
        context = extractSlideContext(placeholderElement);
    } else {
        console.warn('No context provided for image generation');
        return;
    }

    const { headline: rawHeadline, body: rawBody, slideType, slideIndex, frameIndex } = context;
    const headline = stripMarkdownForPrompt(rawHeadline);
    const body = stripMarkdownForPrompt(rawBody);
    const targetSlideIndex = imageConfig.slideIndex !== undefined ? imageConfig.slideIndex : slideIndex;
    const targetFrameIndex = imageConfig.frameIndex !== undefined ? imageConfig.frameIndex : (frameIndex ?? currentFrameIndex);

    const decidingToast = showHudStatus('Picking best visual approach…', 'processing');

    try {
        const decisionPrompt = `You're helping find the perfect image for a presentation slide.

Slide content:
- Type: ${slideType}
- Headline: ${headline}
- Body: ${body}

Decide whether this slide needs:
A) A real photograph/stock image (respond with "SEARCH: [refined query]")
B) A custom illustration (respond with "GENERATE")

Guidelines:
- Use SEARCH for: real people, specific places, products, concrete things
- Use GENERATE for: concepts, abstract ideas, data visualization, creative illustrations

Respond with ONLY one of these formats, nothing else:
SEARCH: [your refined query here]
or
GENERATE`;

        const response = await callGemini(
            'gemini-flash-latest',
            {
                contents: [{ parts: [{ text: decisionPrompt }] }],
                generationConfig: {
                    temperature: 0.5,
                    maxOutputTokens: 256,
                    thinkingConfig: { thinkingBudget: 0 },
                },
            },
            { signal: AbortSignal.timeout(30_000) }
        );

        if (!response.ok) {
            const error = await response.json().catch(() => null);
            throw new Error(extractErrorMessage(error, response.status));
        }

        const result = await response.json().catch(() => null);
        const decision = result?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();

        if (!decision) {
            throw new Error('No decision returned from image service');
        }

        hideToastById(decidingToast);

        if (decision.toUpperCase().startsWith('SEARCH:')) {
            const refinedQuery = decision.replace(/^SEARCH:\s*/i, '').trim().slice(0, 80);
            openImageSearch({
                slideIndex: targetSlideIndex,
                imageIndex: imageConfig.imageIndex,
                frameIndex: targetFrameIndex,
                seedQuery: refinedQuery || headline || '',
                onPick: placeholderElement
                    ? (imageData) => {
                        updateSlideImage(targetSlideIndex, imageData, placeholderElement);
                        replaceSlideAt(targetSlideIndex, { focus: false });
                        imageConfig.onSuccess?.();
                    }
                    : undefined,
                onSuccess: imageConfig.onSuccess,
            });
            showHudStatus('A real photo fits best — pick one below', 'info');
            setTimeout(hideHudStatus, 2600);
        } else if (decision.toUpperCase().includes('GENERATE')) {
            await generateAIImage(placeholderElement, {
                ...imageConfig,
                slideIndex: targetSlideIndex,
                frameIndex: targetFrameIndex,
            });
        } else {
            await generateAIImage(placeholderElement, {
                ...imageConfig,
                slideIndex: targetSlideIndex,
                frameIndex: targetFrameIndex,
            });
        }
    } catch (error) {
        hideToastById(decidingToast);
        console.error('Image decision failed:', error);
        showHudStatus(error.message || 'Image helper failed', 'error', {
            onRetry: () => askAIForImage(placeholderElement, imageConfig)
        });
        setTimeout(hideHudStatus, 6000);
    }
}

export async function generateAIImage(placeholderElement, imageConfig = {}) {
    let context;
    if (imageConfig.context) {
        context = imageConfig.context;
    } else if (placeholderElement) {
        context = extractSlideContext(placeholderElement);
    } else {
        return false;
    }

    const { slideIndex, frameIndex, headline: rawHeadline, body: rawBody } = context;
    const headline = stripMarkdownForPrompt(rawHeadline);
    const body = stripMarkdownForPrompt(rawBody);
    const targetSlideIndex = imageConfig.slideIndex !== undefined ? imageConfig.slideIndex : slideIndex;
    const targetFrameIndex = imageConfig.frameIndex !== undefined ? imageConfig.frameIndex : (frameIndex ?? currentFrameIndex);
    const imageContext = stripMarkdownForPrompt(imageConfig.alt || imageConfig.label || imageConfig.search || '');

    const rootStyles = getComputedStyle(document.documentElement);
    const colorSurface = rootStyles.getPropertyValue('--color-surface').trim();
    const colorSurfaceAlt = rootStyles.getPropertyValue('--color-surface-alt').trim();
    const colorAccent = rootStyles.getPropertyValue('--color-accent').trim();

    const themePath = getCurrentThemePath();
    const themeName = themePath?.split('/').pop()?.replace('.json', '') || 'default';
    const themeMoods = {
        vaporwave: 'dreamy, retro aesthetic, pink and cyan tones, nostalgic',
        slack: 'quirky, vibrant, playful, unconventional',
        gameboy: 'pixel art style, retro gaming, limited color palette',
        default: 'clean, editorial, tactile'
    };
    const themeMood = themeMoods[themeName] || themeMoods.default;

    const silentToast = Boolean(imageConfig.silentToast);
    const genToastId = silentToast ? null : showHudStatus('Rendering artwork…', 'processing');

    try {
        const prompt = `Create a dense, diagrammatic illustration for a presentation slide about: ${imageContext || headline}.

Slide context:
${headline ? `- Headline: ${headline}` : ''}
${body ? `- Content: ${body.substring(0, 300)}` : ''}

VISUAL LANGUAGE:
- Read as an INFORMATION RICH DIAGRAM or schematic, not decorative filler.
- Fill the frame with STRUCTURE: intersecting lines, nodal points, flow arrows, concentric rings, grids, axes, measurement ticks, exploded views, cross-sections, or engineering callouts.
- Include real GEOMETRY — circles, arcs, spirals, lattices, or orbital traces.
- If the slide references numbers, show them AS DATA: small printed digits, tabulated columns, axis labels, or coordinate pairs.
- Text and labels are welcome in a neat technical hand. Never print raw Markdown syntax, square brackets, or URLs in callouts.

STYLE:
- Risograph print aesthetic: bold flat colour, visible grain, slight ink misregistration, screen-printed texture.
- Vivid fluorescent inks at full intensity — never washed out.
- Palette drawn from: ${colorSurface}, ${colorSurfaceAlt}, ${colorAccent}.
- High contrast against warm cream paper. ${themeMood}.`;

        const response = await callGemini(
            'gemini-3.1-flash-image',
            {
                contents: [{ parts: [{ text: prompt }] }],
                generationConfig: {
                    responseModalities: ['Image'],
                    imageConfig: { aspectRatio: '16:9' }
                }
            },
            { signal: AbortSignal.timeout(60_000) }
        );

        if (!response.ok) {
            const error = await response.json().catch(() => null);
            throw new Error(extractErrorMessage(error, response.status));
        }

        const result = await response.json().catch(() => null);
        const imagePart = result?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData);

        if (!imagePart?.inlineData) {
            throw new Error('No image data returned');
        }

        const mimeType = imagePart.inlineData.mimeType || 'image/png';
        const rawDataUrl = `data:${mimeType};base64,${imagePart.inlineData.data}`;
        const slug = (imageContext || headline || 'plate')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '')
            .slice(0, 32) || 'plate';
        const compressed = await compressDataUrl(rawDataUrl, `${slug}-${Date.now().toString(36)}.png`);

        const imageData = {
            ...compressed,
            alt: imageContext || headline || 'Generated illustration',
            generatedAt: Date.now(),
        };

        if (targetSlideIndex >= 0) {
            if (imageConfig.imageIndex !== undefined) {
                updateSlideImageByIndex(targetSlideIndex, imageConfig.imageIndex, imageData, targetFrameIndex);
            } else {
                updateSlideImage(targetSlideIndex, imageData, placeholderElement);
            }

            replaceSlideAt(targetSlideIndex, { focus: false });
            if (!isOverview && !imageConfig.keepCurrentSlide) {
                setActiveSlide(targetSlideIndex, targetFrameIndex);
            }
            imageConfig.onSuccess?.();
        }

        if (genToastId) hideToastById(genToastId);
        if (!silentToast) {
            showHudStatus('Artwork ready', 'success');
            setTimeout(hideHudStatus, 2000);
        }
        return true;
    } catch (error) {
        if (genToastId) hideToastById(genToastId);
        console.error('Image generation failed:', error);
        if (!silentToast) {
            showHudStatus(error.message || 'Could not render artwork', 'error');
            setTimeout(hideHudStatus, 3200);
        }
        return false;
    }
}

export async function generateGraphVisualization(slide = {}, options = {}) {
    const theme = typeof getCurrentTheme === 'function' ? getCurrentTheme() : null;
    const palette = theme
        ? [
              theme['color-surface'],
              theme['color-surface-alt'],
              theme['color-accent'],
              theme['badge-bg'],
              theme['color-ink'],
          ].filter(Boolean)
        : [];

    const paletteLine = palette.length
        ? `Palette reference: ${palette.join(', ')}.`
        : 'Palette reference: riso magenta, cyan, mustard, ink black.';

    const headline = stripMarkdownForPrompt(slide.title || slide.headline || slide.badge || 'Untitled Graph');
    const description = stripMarkdownForPrompt(slide.description || slide.summary || '');
    const slideFacts = summarizeSlideForGraph(slide);

    const prompt = `
You are Slide-o-Matic's risograph data visualiser. Create a single 16:9 infographic image that feels screen-printed, textural, and dense with information.

Slide context:
Title: ${headline}
Description: ${description}
${slideFacts}

${paletteLine}

Build a REAL chart, not an abstract mood piece. Choose the form that actually fits the data: bar, line, scatter, radial, heatmap, network, stacked, timeline, or comparison cards.
- Draw proper axes with tick marks and numeric labels.
- Label the series, units, and key data points.
- Plot any named numbers accurately.
- Add small annotations, callout lines, and a legend where they help.
- Never print raw Markdown syntax, square brackets, or URLs inside the chart.
- Fill the frame cleanly.

Style: chunky ink lines, halftone fills, visible grain, vivid fluorescent riso inks. Technical, ordered — an observatory plate crossed with a modern data page. Include the title within the graphic. Avoid realistic photos and UI chrome. Output only an image.
`.trim();

    const response = await callGemini(
        'gemini-3.1-flash-image',
        {
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
                temperature: options.temperature ?? 0.65,
                responseModalities: ['Image'],
                imageConfig: { aspectRatio: options.aspectRatio ?? '16:9' },
            },
        },
        { signal: AbortSignal.timeout(60_000) }
    );

    if (!response.ok) {
        const error = await response.json().catch(() => null);
        throw new Error(extractErrorMessage(error, response.status));
    }

    const result = await response.json().catch(() => null);
    const imagePart = result?.candidates?.[0]?.content?.parts?.find((part) => part.inlineData);
    if (!imagePart?.inlineData) {
        throw new Error('No chart returned');
    }

    const mimeType = imagePart.inlineData.mimeType || 'image/png';
    const rawDataUrl = `data:${mimeType};base64,${imagePart.inlineData.data}`;
    const compressed = await compressDataUrl(rawDataUrl, `graph-${Date.now().toString(36)}.png`);

    return {
        ...compressed,
        alt: stripMarkdownForPrompt(slide.description || slide.title || slide.headline || '') || 'Generated chart',
        orientation: 'landscape',
    };
}

function sanitizeValueForPrompt(value) {
    if (typeof value === 'string') return stripMarkdownForPrompt(value);
    if (Array.isArray(value)) return value.map(sanitizeValueForPrompt);
    if (value && typeof value === 'object') {
        const cleaned = {};
        Object.entries(value).forEach(([k, v]) => {
            cleaned[k] = sanitizeValueForPrompt(v);
        });
        return cleaned;
    }
    return value;
}

export function summarizeSlideForGraph(slide) {
    if (!slide || typeof slide !== 'object') return 'No structured data provided.';
    const lines = [];
    const textKeys = ['headline', 'subtitle', 'description', 'notes', 'goal', 'audience'];
    textKeys.forEach((key) => {
        if (slide[key]) {
            const clean = stripMarkdownForPrompt(slide[key]);
            if (clean) lines.push(`${key}: ${truncateText(clean)}`);
        }
    });

    const listKeys = ['metrics', 'points', 'items', 'pillars', 'data', 'values', 'stats'];
    listKeys.forEach((key) => {
        const value = slide[key];
        if (Array.isArray(value) && value.length) {
            const formatted = value.slice(0, 6).map((item) => formatDataPoint(item)).filter(Boolean).join(' | ');
            if (formatted) lines.push(`${key}: ${formatted}`);
        } else if (value && typeof value === 'object') {
            lines.push(`${key}: ${safeJson(sanitizeValueForPrompt(value))}`);
        }
    });

    if (slide.comparison) lines.push(`comparison: ${safeJson(sanitizeValueForPrompt(slide.comparison))}`);

    if (!lines.length) {
        return 'No explicit data list. Create a conceptual infographic based on the description.';
    }
    return lines.join('\n');
}

function formatDataPoint(item) {
    if (typeof item === 'string') return truncateText(stripMarkdownForPrompt(item), 80);
    if (!item || typeof item !== 'object') return truncateText(stripMarkdownForPrompt(String(item)), 80);
    if (item.label && item.value) return `${stripMarkdownForPrompt(item.label)}: ${stripMarkdownForPrompt(item.value)}`;
    if (item.title && item.value) return `${stripMarkdownForPrompt(item.title)}: ${stripMarkdownForPrompt(item.value)}`;
    if (item.name && item.percent) return `${stripMarkdownForPrompt(item.name)} ${stripMarkdownForPrompt(item.percent)}`;
    return truncateText(JSON.stringify(sanitizeValueForPrompt(item)), 80);
}

function truncateText(text, length = 140) {
    const str = typeof text === 'string' ? text : String(text);
    return str.length > length ? `${str.slice(0, length - 3)}...` : str;
}

function safeJson(value) {
    try {
        return JSON.stringify(value);
    } catch {
        return String(value);
    }
}

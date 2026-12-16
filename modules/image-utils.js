import { debug } from './constants.js';
import { slides, slideElements, currentFrameIndex } from './state.js';
import { getFrameAt, walkSlideImages } from './slide-frames.js';
import { stripMarkdownForPrompt } from './utils.js';

// ═══════════════════════════════════════════════════════════════════════════
// Image Utilities Module (Single-Frame + Multi-Frame Safe)
// ═══════════════════════════════════════════════════════════════════════════

const assetDeletionQueue = new Map();
let assetCleanupTimer = null;

export function extractSlideContext(placeholderElement) {
    const slideElement = placeholderElement?.closest?.('.slide');
    const slideIndex = slideElement ? slideElements.indexOf(slideElement) : -1;
    const rawSlide = slideIndex >= 0 ? slides[slideIndex] : {};
    const frameEl = placeholderElement?.closest?.('.slide__frame');
    const frameIndex = frameEl
        ? Number.parseInt(frameEl.dataset.frameIndex || '0', 10) || 0
        : currentFrameIndex;
    const unit = getFrameAt(rawSlide, frameIndex) || rawSlide || {};

    const rawHeadline = unit.headline || unit.title || rawSlide.headline || rawSlide.title || '';
    const rawBody = Array.isArray(unit.body)
        ? unit.body
            .map((b) => (typeof b === 'string' ? b : b?.text || b?.body || b?.title || ''))
            .filter(Boolean)
            .join(' ')
        : (unit.body || '');

    return {
        slideIndex,
        frameIndex,
        slide: unit,
        headline: stripMarkdownForPrompt(rawHeadline),
        body: stripMarkdownForPrompt(rawBody),
        slideType: unit.type || 'standard',
    };
}

export function findSlideIndexForPlaceholder(placeholderElement) {
    const slideElement = placeholderElement?.closest?.('.slide');
    if (!slideElement) return -1;
    return slideElements.indexOf(slideElement);
}

export function updateSlideImage(slideIndex, imageData, placeholderElement) {
    if (slideIndex < 0 || slideIndex >= slides.length) return;

    const slide = slides[slideIndex];
    const targetImageRef = placeholderElement?._imageRef;

    if (targetImageRef) {
        const updated = findAndUpdateImageInSlide(slide, targetImageRef, imageData);
        if (updated) {
            debug('Updated image in nested structure');
            return;
        }
    }

    const frameEl = placeholderElement?.closest?.('.slide__frame');
    const frameIdx = frameEl ? Number.parseInt(frameEl.dataset.frameIndex || '0', 10) || 0 : currentFrameIndex;
    const unit = getFrameAt(slide, frameIdx) || slide;

    debug('Fallback to active unit image');
    if (!unit.image || typeof unit.image !== 'object') {
        unit.image = {};
    }
    handleImageReplacement(unit.image, imageData);
    Object.assign(unit.image, imageData);
}

function findAndUpdateImageInSlide(slide, targetImageRef, newImageData) {
    let matched = false;
    walkSlideImages(slide, ({ container, key, image }) => {
        if (matched) return;
        if (image === targetImageRef && typeof image === 'object') {
            handleImageReplacement(image, newImageData);
            Object.assign(container[key], newImageData);
            matched = true;
        }
    });
    return matched;
}

function handleImageReplacement(existingImage, nextImageData) {
    if (!existingImage || typeof existingImage !== 'object') return;
    maybeScheduleAssetCleanup(existingImage);
    if (!nextImageData.uploadedAt) {
        nextImageData.uploadedAt = Date.now();
    }
}

export function collectImagePaths(slideOrUnit) {
    if (!slideOrUnit || typeof slideOrUnit !== 'object') return [];
    const entries = [];
    walkSlideImages(slideOrUnit, ({ path, image, isLegacyGraphData }) => {
        if (isLegacyGraphData) return;
        if (image && typeof image === 'object') {
            entries.push({ path, image });
        }
    });
    return entries;
}

export function collectSlideImages(slideOrUnit) {
    return collectImagePaths(slideOrUnit).map((entry) => entry.image);
}

export function getContainerAtPath(slide, path) {
    if (!Array.isArray(path) || path.length === 0) return null;
    let current = slide;
    for (let index = 0; index < path.length - 1; index += 1) {
        const key = path[index];
        if (current == null) return null;
        current = current[key];
    }
    const key = path[path.length - 1];
    return { container: current, key };
}

export function updateSlideImageByIndex(slideIndex, imageIndex, imageData, frameIndex = null) {
    if (slideIndex < 0 || slideIndex >= slides.length) return false;
    const slide = slides[slideIndex];
    const targetUnit = frameIndex !== null ? getFrameAt(slide, frameIndex) : slide;
    const imagePaths = collectImagePaths(targetUnit);
    const target = imagePaths[imageIndex];

    if (!target || !target.image) {
        console.warn('Image index out of bounds');
        return false;
    }

    handleImageReplacement(target.image, imageData);
    Object.assign(target.image, imageData);
    return true;
}

export function showImageError(placeholderElement, message) {
    const text = placeholderElement?.querySelector?.('.image-placeholder__text');
    if (!text) return;

    const previousText = text.dataset.originalText || text.textContent;
    text.dataset.originalText = previousText;
    text.textContent = message;
    placeholderElement.classList.add('image-placeholder--error');

    setTimeout(() => {
        text.textContent = text.dataset.originalText || previousText;
        delete text.dataset.originalText;
        placeholderElement.classList.remove('image-placeholder--error');
    }, 3000);
}

export function maybeScheduleAssetCleanup(image) {
    if (!image || !image.assetId) return;
    debug('Scheduling asset cleanup for:', image.assetId);
    assetDeletionQueue.set(image.assetId, Date.now());
    scheduleFlush();
}

function scheduleFlush() {
    if (assetCleanupTimer) return;
    assetCleanupTimer = setTimeout(() => {
        flushAssetDeletions();
        assetCleanupTimer = null;
    }, 10000);
}

export async function flushAssetDeletions() {
    if (assetDeletionQueue.size === 0) return;

    const assetsToDelete = Array.from(assetDeletionQueue.keys());
    debug('Flushing asset deletions:', assetsToDelete);

    try {
        await fetch('/.netlify/functions/delete-asset', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids: assetsToDelete }),
            keepalive: true,
        });
        assetDeletionQueue.clear();
    } catch (error) {
        console.warn('Failed to flush asset deletions:', error);
    }
}

export function cleanupSlideAssets(slide) {
    if (!slide) return;
    walkSlideImages(slide, ({ image }) => {
        if (image && typeof image === 'object') {
            maybeScheduleAssetCleanup(image);
        }
    });
}

export function cleanupAllSlideAssets() {
    slides.forEach((slide) => cleanupSlideAssets(slide));
}

export function normalizeOrientation(val) {
    if (!val) return null;
    const lower = String(val).toLowerCase().trim();
    if (lower.startsWith('land')) return 'landscape';
    if (lower.startsWith('port')) return 'portrait';
    if (lower.startsWith('sq')) return 'square';
    return null;
}

export function deriveOrientationFromDimensions(width, height) {
    if (!width || !height) return null;
    const ratio = width / height;
    if (ratio > 1.2) return 'landscape';
    if (ratio < 0.85) return 'portrait';
    return 'square';
}

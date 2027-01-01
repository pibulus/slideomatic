import { CONFIG, debug } from './constants.js';
import { showHudStatus, hideHudStatus } from './hud.js';
import { formatBytes, fileToBase64 } from './utils.js';
import { slides, slideElements, isOverview, currentIndex, currentFrameIndex } from './state.js';
import { replaceSlideAt } from './slide-actions.js';
import { setActiveSlide } from './navigation.js';
import { getFrameAt, updateFrameInSlide } from './slide-frames.js';
import { addImageToSlide, canAddMoreImages } from './slide-image-ui.js';
import { putLocalAssetDataUrl } from './local-assets.js';
import {
    updateSlideImage,
    findSlideIndexForPlaceholder,
    showImageError
} from './image-utils.js';

// ═══════════════════════════════════════════════════════════════════════════
// Unified Image Compression & Ingestion Pipeline
// ═══════════════════════════════════════════════════════════════════════════

const MAX_IMAGE_BYTES = CONFIG.IMAGE.MAX_BYTES;
const TARGET_IMAGE_BYTES = CONFIG.IMAGE.TARGET_BYTES;

/**
 * Compress any File/Blob and keep durable local bytes in IndexedDB keyed by
 * content hash. Nothing is uploaded to a hosting service at ingestion time:
 * media stays local until an explicit publication (Share, export snapshot).
 * Used uniformly by stage drop/click, global paste, edit drawer, stock search,
 * and AI images.
 */
export async function processImageFile(file, { alt = '' } = {}) {
    if (!file || (file.type && !file.type.startsWith('image/'))) {
        throw new Error('Please choose an image file');
    }

    const { file: compressedFile, format: outputFormat, hitSoftLimit } = await compressImage(file);
    const resolvedFormat = compressedFile.type || outputFormat || file.type || 'image/webp';
    const sizeInBytes = compressedFile.size;
    const sizeLabel = formatBytes(sizeInBytes);

    if (sizeInBytes > MAX_IMAGE_BYTES) {
        throw new Error(`Image still too large (${sizeLabel}); try a smaller source.`);
    }

    const dataUrl = await fileToBase64(compressedFile);
    let localAsset = null;
    try {
        localAsset = await putLocalAssetDataUrl(dataUrl);
    } catch (storageError) {
        debug('Local image store unavailable, keeping inline data URL:', storageError?.message);
    }
    const usedInlineFallback = !localAsset;

    return {
        imageData: {
            src: dataUrl,
            alt: alt || (file.name || '').replace(/\.[^/.]+$/, ''),
            originalFilename: file.name || 'image.webp',
            compressedSize: sizeInBytes,
            compressedFormat: resolvedFormat,
            uploadedAt: Date.now(),
            localAssetId: localAsset?.id ?? null,
            assetId: null,
            storage: localAsset ? 'local-asset' : 'inline',
        },
        sizeLabel,
        hitSoftLimit,
        usedInlineFallback,
    };
}

/**
 * Compress a raw data:image/* string (such as Gemini PNG output) into a lean
 * <=500KB WebP/JPEG payload so AI art never blows localStorage or /share caps.
 */
export async function compressDataUrl(dataUrl, filename = 'generated-illustration.png') {
    try {
        const res = await fetch(dataUrl);
        const blob = await res.blob();
        const file = new File([blob], filename, { type: blob.type || 'image/png' });
        const processed = await processImageFile(file);
        return processed.imageData;
    } catch (error) {
        debug('compressDataUrl fallback to raw dataUrl:', error?.message);
        return {
            src: dataUrl,
            originalFilename: filename,
            compressedSize: Math.round((dataUrl.length * 3) / 4),
            storage: 'inline',
        };
    }
}

export async function handleImageUpload(file, placeholderElement, imageConfig = {}) {
    const buttonEl = placeholderElement?.classList?.contains('image-placeholder')
        ? placeholderElement
        : placeholderElement?.querySelector?.('.image-placeholder') || placeholderElement;

    if (!file.type.startsWith('image/')) {
        showImageError(buttonEl, 'Please drop an image file');
        return;
    }

    const text = buttonEl?.querySelector?.('.image-placeholder__text');
    const progressBar = buttonEl?.querySelector?.('.image-placeholder__progress');
    const progressFill = buttonEl?.querySelector?.('.image-placeholder__progress-fill');

    const originalText = text?.textContent || '';
    if (text) text.textContent = 'Compressing…';
    if (buttonEl) buttonEl.disabled = true;

    if (progressBar) progressBar.classList.add('is-visible');
    if (progressFill) progressFill.style.width = '25%';

    let hadError = false;

    try {
        const { imageData, sizeLabel, hitSoftLimit, usedInlineFallback } = await processImageFile(file, {
            alt: imageConfig.alt || '',
        });

        if (progressFill) progressFill.style.width = '100%';

        const slideIndex = findSlideIndexForPlaceholder(buttonEl);
        if (slideIndex !== -1) {
            updateSlideImage(slideIndex, imageData, buttonEl);
            debug('Image uploaded, re-rendering slide', slideIndex);
            replaceSlideAt(slideIndex, { focus: false });
            if (!isOverview) {
                setActiveSlide(slideIndex, currentFrameIndex);
            }
            const statusType = hitSoftLimit ? 'warning' : 'success';
            const statusMessage = hitSoftLimit
                ? `Image added (${sizeLabel}) — near size limit`
                : usedInlineFallback
                    ? `Image added locally (${sizeLabel})`
                    : `Image added (${sizeLabel})`;
            showHudStatus(statusMessage, statusType);
            setTimeout(hideHudStatus, hitSoftLimit ? 3000 : 2000);
        }
    } catch (error) {
        hadError = true;
        console.error('Image upload failed:', error);
        if (text) text.textContent = originalText;
        showImageError(buttonEl, error.message);
    } finally {
        if (buttonEl) buttonEl.disabled = false;
        if (!hadError && text) {
            text.textContent = originalText;
            delete text.dataset.originalText;
        }
        setTimeout(() => {
            if (progressBar) progressBar.classList.remove('is-visible');
            if (progressFill) progressFill.style.width = '0%';
        }, 400);
    }
}

export async function compressImage(file) {
    const imageCompression = window.imageCompression;
    if (typeof imageCompression !== 'function') {
        console.warn('Image compression library missing. Using original file.');
        if (file.size > MAX_IMAGE_BYTES) {
            throw new Error('Compression library unavailable and image is too large (>500KB).');
        }
        return { file, format: file.type || 'image/png', hitSoftLimit: file.size > TARGET_IMAGE_BYTES };
    }

    if (file.size <= TARGET_IMAGE_BYTES) {
        return { file, format: file.type || 'image/png', hitSoftLimit: false };
    }

    const preferredFormats = [];
    if (file.type !== 'image/webp') preferredFormats.push('image/webp');
    if (file.type && !preferredFormats.includes(file.type)) preferredFormats.push(file.type);
    if (!preferredFormats.includes('image/jpeg')) preferredFormats.push('image/jpeg');
    if (!preferredFormats.includes('image/png')) preferredFormats.push('image/png');

    const dimensionSteps = CONFIG.IMAGE.DIMENSION_STEPS;
    const qualitySteps = CONFIG.IMAGE.QUALITY_STEPS;
    let bestCandidate = null;

    for (const format of preferredFormats) {
        for (const dimension of dimensionSteps) {
            const qualities = format === 'image/png' ? [1] : qualitySteps;
            for (const quality of qualities) {
                const options = {
                    maxWidthOrHeight: dimension,
                    useWebWorker: true,
                    maxSizeMB: TARGET_IMAGE_BYTES / (1024 * 1024),
                    maxIteration: 12,
                    fileType: format,
                };
                if (format !== 'image/png') {
                    options.initialQuality = quality;
                }

                try {
                    const compressed = await imageCompression(file, options);
                    if (compressed.size <= TARGET_IMAGE_BYTES) {
                        return { file: compressed, format, hitSoftLimit: false };
                    }
                    if (compressed.size <= MAX_IMAGE_BYTES) {
                        if (!bestCandidate || compressed.size < bestCandidate.file.size) {
                            bestCandidate = { file: compressed, format, hitSoftLimit: true };
                        }
                    }
                } catch (error) {
                    console.warn(`Compression attempt failed (${format} @ ${dimension}px, q=${quality}):`, error);
                }
            }
        }
    }

    if (bestCandidate) {
        return bestCandidate;
    }

    throw new Error('Could not shrink image under 500KB. Try exporting a smaller source.');
}

export async function handleGlobalPaste(event) {
    const target = event.target;
    if (target && (target.matches('input, textarea') || target.isContentEditable)) {
        return;
    }

    const items = event.clipboardData?.items;
    if (!items) return;

    for (const item of items) {
        if (!item.type.startsWith('image/')) continue;
        event.preventDefault();
        const file = item.getAsFile();
        if (!file) continue;

        const currentSlideElement = slideElements[currentIndex];
        if (!currentSlideElement) return;

        // Scope placeholder search to active frame when multi-frame
        const searchRoot =
            currentSlideElement.querySelector(`.slide__frame[data-frame-index="${currentFrameIndex}"]`) ||
            currentSlideElement;
        const placeholderBtn = searchRoot.querySelector('.image-placeholder');

        if (placeholderBtn) {
            await handleImageUpload(file, placeholderBtn);
            return;
        }

        // Standard/split/gallery/grid/pillars/image slides can receive pasted images even without an existing empty slot
        const slide = slides[currentIndex];
        const activeUnit = getFrameAt(slide, currentFrameIndex);
        if (!activeUnit || !canAddMoreImages(activeUnit)) {
            showHudStatus('Slide image slots are full — remove one in Edit (E) first', 'info');
            setTimeout(hideHudStatus, 2600);
            return;
        }

        showHudStatus('Pasting image…', 'processing');
        try {
            const { imageData, sizeLabel } = await processImageFile(file);
            const nextUnit = addImageToSlide(activeUnit, imageData);
            slides[currentIndex] = updateFrameInSlide(slide, currentFrameIndex, nextUnit);
            replaceSlideAt(currentIndex, { focus: false });
            showHudStatus(`Image pasted (${sizeLabel})`, 'success');
            setTimeout(hideHudStatus, 2000);
        } catch (err) {
            showHudStatus(err?.message || 'Could not paste image', 'error');
            setTimeout(hideHudStatus, 3000);
        }
        return;
    }
}

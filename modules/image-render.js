import { debug } from './constants.js';
import { isOverview, slides } from './state.js';
import { registerLazyImage } from './lazy-images.js';
import { askAIForImage, generateGraphVisualization } from './image-ai.js';
import { handleImageUpload } from './image-upload.js';
import { showHudStatus, hideHudStatus } from './hud.js';
import { trapFocus, escapeHtml, stripMarkdownForPrompt } from './utils.js';
import { iconSvg } from './icons.js';
import {
    normalizeOrientation,
    deriveOrientationFromDimensions,
    cleanupSlideAssets,
    cleanupAllSlideAssets,
    findSlideIndexForPlaceholder,
    extractSlideContext,
    updateSlideImage,
} from './image-utils.js';
import { openImageSearch } from './image-search-ui.js';
import { replaceSlideAt } from './slide-actions.js';

// ═══════════════════════════════════════════════════════════════════════════
// Image Rendering Module
// ═══════════════════════════════════════════════════════════════════════════

export { cleanupSlideAssets, cleanupAllSlideAssets, normalizeOrientation, deriveOrientationFromDimensions };

export function createImage(image, className = 'slide__image', options = {}) {
    if (!image || !image.src) {
        debug('createImage - No src, creating placeholder');
        return createImagePlaceholder(image, className);
    }
    const img = document.createElement('img');
    img.className = className;
    if (image.extraClass) {
        String(image.extraClass)
            .split(/\s+/)
            .filter(Boolean)
            .forEach((token) => img.classList.add(token));
    }
    const actualSrc = image.src;
    const modalSrc = image.modalSrc ?? actualSrc;
    const shouldLazyLoad = typeof actualSrc === 'string' && !actualSrc.startsWith('data:');

    img.alt = image.alt ?? '';
    img.dataset.modalSrc = modalSrc;
    if (image.alt) {
        img.dataset.modalAlt = image.alt;
    }
    img.loading = image.loading || 'lazy';
    img.decoding = image.decoding ?? 'async';
    if (shouldLazyLoad) {
        registerLazyImage(img, actualSrc);
    } else {
        img.src = actualSrc;
    }
    if (image.aspectRatio) {
        img.style.aspectRatio = image.aspectRatio;
    }
    if (image.objectFit) {
        img.style.objectFit = image.objectFit;
        img.dataset.fit = image.objectFit;
    }
    if (image.objectPosition) {
        img.style.objectPosition = image.objectPosition;
    }
    if (image.fullBleed) {
        img.classList.add('slide__image--full');
    }
    if (image.border === false) {
        img.classList.add('slide__image--borderless');
    }

    img.addEventListener('error', () => {
        img.classList.add('is-broken');
        img.classList.remove('is-loading');
        img.title = 'Image could not load — replace it in Edit (E)';
    });

    const orientationTarget = options.orientationTarget;
    const rawOrientation =
        typeof image.orientation === 'string' ? image.orientation.trim() : image.orientation;
    const explicitOrientation = normalizeOrientation(rawOrientation);
    const orientationLocked =
        image.lockOrientation === true ||
        (typeof rawOrientation === 'string' && /!$/.test(rawOrientation));
    const applyOrientation = (orientation) => {
        if (!orientation) return;
        img.dataset.orientation = orientation;
        if (orientationTarget) {
            orientationTarget.dataset.orientation = orientation;
        }
    };
    if (explicitOrientation) {
        applyOrientation(explicitOrientation);
    }
    const updateOrientationFromNatural = () => {
        const orientation = deriveOrientationFromDimensions(
            img.naturalWidth,
            img.naturalHeight
        );
        if (!orientation) return;
        if (!explicitOrientation || (!orientationLocked && orientation !== explicitOrientation)) {
            applyOrientation(orientation);
        }
    };
    if (img.complete && img.naturalWidth && img.naturalHeight) {
        updateOrientationFromNatural();
    } else {
        img.addEventListener('load', updateOrientationFromNatural, { once: true });
    }

    img.style.cursor = 'pointer';
    img.tabIndex = 0;
    img.setAttribute('role', 'button');
    img.setAttribute(
        'aria-label',
        image.alt ? `Open image preview: ${image.alt}` : 'Open image preview'
    );
    img.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        img.click();
    });
    return img;
}

export function createImagePlaceholder(image = {}, className = 'slide__image', context = 'image') {
    const baseClasses = String(className)
        .split(/\s+/)
        .filter(Boolean);

    const wrapper = document.createElement('div');
    wrapper.className = [...baseClasses, 'image-placeholder-wrapper'].join(' ');

    const placeholder = document.createElement('button');
    placeholder.type = 'button';
    placeholder.className = 'image-placeholder';

    const query =
        image.alt ||
        image.search ||
        image.label ||
        image.caption ||
        image.query ||
        '';
    const trimmedQuery = query.trim();
    const isGraphContext = context === 'graph';
    const customMagicHandler = typeof image?.__magicHandler === 'function' ? image.__magicHandler : null;

    const defaultText = isGraphContext
        ? trimmedQuery
            ? `Generate chart for "${trimmedQuery}"`
            : 'Click to generate chart'
        : 'Drop, paste, or click to add image';

    const icon = document.createElement('span');
    icon.className = 'image-placeholder__icon';
    icon.innerHTML = iconSvg(isGraphContext ? 'chart' : 'image', { size: 30, strokeWidth: 1.8 });

    const text = document.createElement('span');
    text.className = 'image-placeholder__text';
    text.textContent = defaultText;

    const progressBar = document.createElement('div');
    progressBar.className = 'image-placeholder__progress';
    progressBar.setAttribute('aria-hidden', 'true');
    const progressFill = document.createElement('div');
    progressFill.className = 'image-placeholder__progress-fill';
    progressBar.appendChild(progressFill);

    placeholder.append(icon, text, progressBar);

    const listeners = [];

    if (!isGraphContext) {
        placeholder.setAttribute(
            'aria-label',
            'Add an image: drag and drop, paste, or click to browse'
        );
        const clickHandler = (event) => {
            event.preventDefault();
            event.stopPropagation();
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = 'image/*';
            input.addEventListener('change', async () => {
                const file = input.files?.[0];
                if (!file) return;
                try {
                    await handleImageUpload(file, placeholder, image);
                } catch (error) {
                    console.error('Image upload failed:', error);
                }
            });
            input.click();
        };
        placeholder.addEventListener('click', clickHandler);
        listeners.push({ element: placeholder, event: 'click', handler: clickHandler });
    } else {
        placeholder.setAttribute('aria-label', defaultText);
        if (customMagicHandler) {
            const graphClickHandler = async (event) => {
                event.preventDefault();
                event.stopPropagation();
                await customMagicHandler({ placeholder, image, button: placeholder });
            };
            placeholder.addEventListener('click', graphClickHandler);
            listeners.push({ element: placeholder, event: 'click', handler: graphClickHandler });
        }
    }

    const dragoverHandler = (event) => {
        event.preventDefault();
        event.stopPropagation();
        placeholder.classList.add('image-placeholder--dragover');
        text.textContent = 'Drop to add image';
    };
    placeholder.addEventListener('dragover', dragoverHandler);
    listeners.push({ element: placeholder, event: 'dragover', handler: dragoverHandler });

    const dragleaveHandler = (event) => {
        event.preventDefault();
        event.stopPropagation();
        placeholder.classList.remove('image-placeholder--dragover');
        text.textContent = defaultText;
    };
    placeholder.addEventListener('dragleave', dragleaveHandler);
    listeners.push({ element: placeholder, event: 'dragleave', handler: dragleaveHandler });

    const dropHandler = async (event) => {
        placeholder.classList.remove('image-placeholder--dragover');
        text.textContent = defaultText;

        const files = Array.from(event.dataTransfer?.files || []);
        const deckFile = files.find(
            (f) => /\.(sld|som|deck|json)$/i.test(f.name) || f.type === 'application/json'
        );
        if (deckFile && !files.some((f) => f.type.startsWith('image/'))) {
            return;
        }

        event.preventDefault();
        event.stopPropagation();

        const imageFile = files.find((f) => f.type.startsWith('image/'));
        if (imageFile) {
            try {
                await handleImageUpload(imageFile, placeholder, image);
            } catch (error) {
                console.error('Drop upload failed:', error);
            }
        }
    };
    placeholder.addEventListener('drop', dropHandler);
    listeners.push({ element: placeholder, event: 'drop', handler: dropHandler });

    /** @type {any} */ (placeholder)._imageRef = image;
    wrapper.appendChild(placeholder);

    // Both Stock Search and Render Artwork work via server proxy out of the box
    if (!isGraphContext) {
        const searchBtn = document.createElement('button');
        searchBtn.type = 'button';
        searchBtn.className = 'image-placeholder__magic-btn image-placeholder__search-btn';
        searchBtn.style.right = '46px';
        searchBtn.innerHTML = iconSvg('search', { size: 16 });
        searchBtn.title = 'Search stock photos';
        searchBtn.setAttribute('aria-label', 'Search stock photos');

        const searchClickHandler = (event) => {
            event.preventDefault();
            event.stopPropagation();
            const slideIdx = findSlideIndexForPlaceholder(placeholder);
            const slideCtx = extractSlideContext(placeholder);
            const seedQuery = stripMarkdownForPrompt(trimmedQuery || slideCtx.headline || '')
                .replace(/[^\p{L}\p{N}\s]/gu, '')
                .trim()
                .slice(0, 60);
            openImageSearch({
                slideIndex: slideIdx,
                frameIndex: slideCtx.frameIndex,
                seedQuery,
                onPick: (imageData) => {
                    const idx = findSlideIndexForPlaceholder(placeholder);
                    if (idx !== -1) {
                        updateSlideImage(idx, imageData, placeholder);
                        replaceSlideAt(idx, { focus: false });
                    }
                },
            });
        };
        searchBtn.addEventListener('click', searchClickHandler);
        listeners.push({ element: searchBtn, event: 'click', handler: searchClickHandler });
        wrapper.appendChild(searchBtn);
    }

    const aiBtn = document.createElement('button');
    aiBtn.type = 'button';
    aiBtn.className = 'image-placeholder__magic-btn';
    aiBtn.innerHTML = iconSvg(isGraphContext ? 'chart' : 'sparkles', { size: 16 });
    aiBtn.title = isGraphContext ? 'Generate chart' : 'Generate or match artwork';
    aiBtn.setAttribute('aria-label', aiBtn.title);

    const aiClickHandler = async (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (customMagicHandler) {
            await customMagicHandler({ placeholder, image, button: aiBtn });
            return;
        }
        await askAIForImage(placeholder, image);
    };
    aiBtn.addEventListener('click', aiClickHandler);
    listeners.push({ element: aiBtn, event: 'click', handler: aiClickHandler });
    wrapper.appendChild(aiBtn);

    /** @type {any} */ (wrapper)._imageRef = image;
    /** @type {any} */ (wrapper).cleanup = () => {
        listeners.forEach(({ element, event, handler }) => {
            element?.removeEventListener(event, handler);
        });
        listeners.length = 0;
    };

    return wrapper;
}

export function handleImageModalTrigger(event) {
    if (isOverview) return;

    const target = /** @type {HTMLElement} */ (event.target);
    if (target.closest('.edit-drawer')) return;

    const trigger = /** @type {HTMLElement} */ (target.closest('[data-modal-src]') || (target.tagName === 'IMG' && target.closest('.slide')));
    if (!trigger) return;
    if (trigger.closest('.image-placeholder-wrapper')) return;
    if (trigger.classList.contains('is-broken')) return;

    const src = trigger.dataset.modalSrc || /** @type {HTMLImageElement} */ (trigger).src;
    const alt = trigger.dataset.modalAlt || /** @type {HTMLImageElement} */ (trigger).alt || '';
    if (!src) return;

    event.preventDefault();
    event.stopPropagation();

    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const modal = document.createElement('div');
    modal.className = 'image-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', alt ? `Image preview: ${alt}` : 'Image preview');

    const content = document.createElement('div');
    content.className = 'image-modal__content';

    const modalImg = document.createElement('img');
    modalImg.src = src;
    modalImg.alt = alt;
    modalImg.className = 'image-modal__image';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'image-modal__close chrome-close';
    closeBtn.setAttribute('aria-label', 'Close image preview');
    closeBtn.innerHTML = iconSvg('close', { size: 16, strokeWidth: 2.3 });

    content.append(modalImg, closeBtn);
    if (alt.trim()) {
        const caption = document.createElement('p');
        caption.className = 'image-modal__caption';
        caption.textContent = alt.trim();
        content.appendChild(caption);
    }
    modal.appendChild(content);
    document.body.appendChild(modal);

    requestAnimationFrame(() => {
        modal.classList.add('is-active');
        closeBtn.focus({ preventScroll: true });
    });

    let isClosing = false;
    const handleClose = () => {
        if (isClosing) return;
        isClosing = true;
        document.removeEventListener('keydown', escHandler, true);
        modal.classList.remove('is-active');
        setTimeout(() => {
            modal.remove();
            previousFocus?.focus({ preventScroll: true });
        }, 200);
    };

    const escHandler = (e) => {
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            handleClose();
            return;
        }
        if (e.key === 'Tab') {
            trapFocus(e, modal);
        }
    };
    document.addEventListener('keydown', escHandler, true);

    modal.addEventListener('click', (e) => {
        const clickTarget = /** @type {HTMLElement} */ (e.target);
        if (clickTarget === modal || clickTarget.closest('.image-modal__close') || clickTarget.tagName === 'IMG') {
            handleClose();
        }
    });
}

export async function generateGraphImage(slide, container) {
    if (!slide || !container) return;
    try {
        container.classList.add('graph-container--loading');
        container.dataset.state = 'loading';
        showHudStatus('Generating chart…', 'processing');

        const graphImage = await generateGraphVisualization(slide);
        if (!graphImage?.src) {
            throw new Error('No chart returned');
        }

        // Normalize onto slide.image so sharing, base64 tokens, and persistence all work seamlessly
        slide.image = {
            ...graphImage,
            orientation: 'landscape',
        };
        delete slide.imageData;
        slide.orientation = 'landscape';

        const slideIdx = findSlideIndexForPlaceholder(container);
        if (slideIdx >= 0 && slides[slideIdx]) {
            replaceSlideAt(slideIdx, { focus: false });
        } else {
            container.innerHTML = '';
            const img = createImage(slide.image, 'graph-image');
            const regenerateBtn = document.createElement('button');
            regenerateBtn.type = 'button';
            regenerateBtn.className = 'graph-regenerate-btn';
            regenerateBtn.textContent = 'Regenerate chart';
            regenerateBtn.addEventListener('click', () => generateGraphImage(slide, container));
            container.append(img, regenerateBtn);
        }

        showHudStatus('Chart generated', 'success');
        setTimeout(hideHudStatus, 2000);
    } catch (error) {
        console.error('Graph generation failed:', error);
        const message = error instanceof Error ? error.message : 'Chart generation failed';
        showHudStatus(message, 'error');
        setTimeout(hideHudStatus, 3500);
        container.innerHTML = `
            <div class="graph-error">
                <p>${escapeHtml(message)}. Try again?</p>
                <button type="button" class="graph-regenerate-btn">Retry</button>
            </div>
        `;
        const retryBtn = container.querySelector('.graph-regenerate-btn');
        retryBtn?.addEventListener('click', () => generateGraphImage(slide, container));
    } finally {
        container.classList.remove('graph-container--loading');
        delete container.dataset.state;
    }
}

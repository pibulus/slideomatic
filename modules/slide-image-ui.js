// ═══════════════════════════════════════════════════════════════════════════
// Image Manager Module (Edit Drawer Image UI + Reorder + Fit + AI)
// ═══════════════════════════════════════════════════════════════════════════

import { formatBytes, escapeHtml, deepClone } from './utils.js';
import { collectImagePaths, collectSlideImages, getContainerAtPath } from './image-utils.js';
import { iconSvg } from './icons.js';

function cloneSlide(slide) {
  return deepClone(slide);
}

function removeImageByIndex(imageIndex, slide) {
  if (!slide) return slide;

  const updatedSlide = cloneSlide(slide);
  const imagePaths = collectImagePaths(updatedSlide);
  const target = imagePaths[imageIndex];
  if (!target) return updatedSlide;

  // If removing the image inside an otherwise empty gallery/grid/media item, splice out the orphan item
  if (
    target.path.length === 3 &&
    (target.path[0] === 'items' || target.path[0] === 'media') &&
    typeof target.path[1] === 'number' &&
    target.path[2] === 'image'
  ) {
    const arr = updatedSlide[target.path[0]];
    const item = arr?.[target.path[1]];
    if (item && !item.title && !item.label && !item.copy && !item.description && !item.body) {
      arr.splice(target.path[1], 1);
      return updatedSlide;
    }
  }

  const location = getContainerAtPath(updatedSlide, target.path);
  if (!location) return updatedSlide;

  if (Array.isArray(location.container) && typeof location.key === 'number') {
    location.container.splice(location.key, 1);
  } else {
    delete location.container[location.key];
  }

  return updatedSlide;
}

function replaceImageByIndex(imageIndex, slide) {
  if (!slide) return slide;
  const updatedSlide = cloneSlide(slide);
  const imagePaths = collectImagePaths(updatedSlide);
  const target = imagePaths[imageIndex];
  if (!target || !target.image) return updatedSlide;

  target.image.src = '';
  delete target.image.originalFilename;
  delete target.image.compressedSize;
  return updatedSlide;
}

function setImageAtPath(slide, path, image) {
  const location = getContainerAtPath(slide, path);
  if (!location) return;
  location.container[location.key] = image;
}

function reorderSlideImages(fromIndex, toIndex, slide) {
  if (!slide || fromIndex === toIndex) return slide;

  const updatedSlide = cloneSlide(slide);
  const imagePaths = collectImagePaths(updatedSlide);

  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= imagePaths.length ||
    toIndex >= imagePaths.length
  ) {
    return updatedSlide;
  }

  const fromEntry = imagePaths[fromIndex];
  const toEntry = imagePaths[toIndex];

  // When both images live in the same parent array (items / media / pillars),
  // swap the whole entries so captions/labels stay attached to their photo!
  if (
    fromEntry.path.length === 3 &&
    toEntry.path.length === 3 &&
    fromEntry.path[0] === toEntry.path[0] &&
    typeof fromEntry.path[1] === 'number' &&
    typeof toEntry.path[1] === 'number' &&
    Array.isArray(updatedSlide[fromEntry.path[0]])
  ) {
    const arr = updatedSlide[fromEntry.path[0]];
    const [moved] = arr.splice(fromEntry.path[1], 1);
    arr.splice(toEntry.path[1], 0, moved);
    return updatedSlide;
  }

  // Otherwise (e.g. split left/right), swap the image objects cleanly
  const fromImage = fromEntry.image;
  const toImage = toEntry.image;
  setImageAtPath(updatedSlide, fromEntry.path, toImage);
  setImageAtPath(updatedSlide, toEntry.path, fromImage);

  return updatedSlide;
}

function toggleImageFitByIndex(imageIndex, slide) {
  if (!slide) return slide;
  const updatedSlide = cloneSlide(slide);
  const imagePaths = collectImagePaths(updatedSlide);
  const target = imagePaths[imageIndex];
  if (!target || !target.image) return updatedSlide;

  const currentFit = target.image.objectFit || 'cover';
  target.image.objectFit = currentFit === 'contain' ? 'cover' : 'contain';
  return updatedSlide;
}

function canAddMoreImages(slide) {
  if (!slide) return true;
  const type = slide.type || 'standard';

  if (type === 'standard' || type === 'intro' || type === 'big-number' || type === 'quote' || type === 'image' || type === 'graph') {
    return !slide.image || !slide.image.src;
  }
  if (type === 'split') {
    const hasLeft = Boolean(slide.left?.image?.src);
    const hasRight = Boolean(slide.right?.image?.src);
    return !(hasLeft && hasRight);
  }
  return true;
}

function buildImageManager(slide) {
  const images = collectSlideImages(slide);
  const canAdd = canAddMoreImages(slide);
  let html = '';

  html += '<div class="edit-drawer__image-manager" id="image-manager-dropzone">';

  if (images.length > 0) {
    html += '<div class="edit-drawer__image-list">';

    images.forEach((img, index) => {
      const filename = img.originalFilename || img.src?.split('/').pop()?.split('?')[0] || 'image';
      const isBase64 = img.src?.startsWith('data:');
      const isEmpty = !img.src;
      const size = img.compressedSize ? ` (${formatBytes(img.compressedSize)})` : '';
      const displayName = isBase64 ? `${filename}${size}` : filename;
      const altText = img.alt || img.label || img.search || '';
      const currentFit = img.objectFit === 'contain' ? 'contain' : 'cover';

      html += `
        <div class="edit-drawer__image-item" draggable="true" data-image-index="${index}">
          <span class="edit-drawer__image-icon" aria-hidden="true">${iconSvg('image', { size: 16 })}</span>
          <div class="edit-drawer__image-details">
            <input
              type="text"
              class="edit-drawer__image-alt-input"
              data-image-index="${index}"
              value="${escapeHtml(altText)}"
              placeholder="${isEmpty ? 'Describe the image' : 'Alt text / description'}"
              aria-label="Image ${index + 1} description"
            />
            ${!isEmpty ? `<span class="edit-drawer__image-filename">${escapeHtml(displayName)} · ${currentFit}</span>` : ''}
          </div>
          <div class="edit-drawer__image-actions">
            ${images.length > 1 ? `<button type="button" class="edit-drawer__image-move" data-image-index="${index}" data-move="-1" title="Move image up" aria-label="Move image ${index + 1} up" ${index === 0 ? 'disabled' : ''}>${iconSvg('arrowUp', { size: 14 })}</button>
            <button type="button" class="edit-drawer__image-move" data-image-index="${index}" data-move="1" title="Move image down" aria-label="Move image ${index + 1} down" ${index === images.length - 1 ? 'disabled' : ''}>${iconSvg('arrowDown', { size: 14 })}</button>` : ''}
            ${!isEmpty ? `<button type="button" class="edit-drawer__image-fit" data-image-index="${index}" title="Toggle cover / contain fit (currently ${currentFit})" aria-label="Toggle fit for image ${index + 1}">${iconSvg(currentFit === 'contain' ? 'fitContain' : 'fitCover', { size: 14 })}</button>` : ''}
            <button type="button" class="edit-drawer__image-ai" data-image-index="${index}" title="Generate or match artwork" aria-label="Generate artwork for slot ${index + 1}">${iconSvg('sparkles', { size: 14 })}</button>
            <button type="button" class="edit-drawer__image-search" data-image-index="${index}" title="Search stock photos" aria-label="Search stock photos for slot ${index + 1}">${iconSvg('search', { size: 14 })}</button>
            <button type="button" class="edit-drawer__image-replace" data-image-index="${index}" title="Upload image file" aria-label="Upload image for slot ${index + 1}">${iconSvg('upload', { size: 14 })}</button>
            <button type="button" class="edit-drawer__image-remove" data-image-index="${index}" title="Remove image" aria-label="Remove image ${index + 1}">${iconSvg('close', { size: 14 })}</button>
          </div>
        </div>
      `;
    });

    html += '</div>';
  } else {
    html += `
      <div class="edit-drawer__image-dropzone">
        <span class="edit-drawer__image-dropzone-icon" aria-hidden="true">${iconSvg('image', { size: 24 })}</span>
        <p>Drop, paste, or pick an image below</p>
      </div>
    `;
  }

  if (canAdd) {
    html += `
      <div class="edit-drawer__image-add-actions">
        <button type="button" class="edit-drawer__button edit-drawer__button--secondary" id="add-image-btn">
          Upload File
        </button>
        <button type="button" class="edit-drawer__button edit-drawer__button--secondary" id="search-new-image-btn">
          Search Photos
        </button>
      </div>
    `;
  } else {
    html += `
      <div class="edit-drawer__empty-note">
        Image slot filled — replace or remove above to swap.
      </div>
    `;
  }

  html += '</div>';
  return html;
}

function setupImageRemoveButtons({ root, onRemove, addTrackedListener }) {
  if (!root || !addTrackedListener) return;
  addTrackedListener(root, 'click', (event) => {
    const button = event.target.closest('.edit-drawer__image-remove');
    if (!button) return;
    event.preventDefault();
    const index = Number.parseInt(button.dataset.imageIndex, 10);
    if (!Number.isNaN(index)) onRemove?.(index);
  });
}

function setupImageReplaceButtons({ root, onReplace, addTrackedListener }) {
  if (!root || !addTrackedListener) return;
  addTrackedListener(root, 'click', (event) => {
    const button = event.target.closest('.edit-drawer__image-replace');
    if (!button) return;
    event.preventDefault();
    const index = Number.parseInt(button.dataset.imageIndex, 10);
    if (!Number.isNaN(index)) onReplace?.(index);
  });
}

function setupImageMoveButtons({ root, onMove, addTrackedListener }) {
  if (!root || !addTrackedListener) return;
  addTrackedListener(root, 'click', (event) => {
    const button = event.target.closest('.edit-drawer__image-move');
    if (!button || button.disabled) return;
    event.preventDefault();
    const index = Number.parseInt(button.dataset.imageIndex, 10);
    const delta = Number.parseInt(button.dataset.move, 10);
    if (!Number.isNaN(index) && !Number.isNaN(delta)) onMove?.(index, index + delta);
  });
}

function setupImageSearchButtons({ root, onSearch, addTrackedListener }) {
  if (!root || !addTrackedListener) return;
  addTrackedListener(root, 'click', (event) => {
    const button = event.target.closest('.edit-drawer__image-search');
    if (!button) return;
    event.preventDefault();
    const index = Number.parseInt(button.dataset.imageIndex, 10);
    if (!Number.isNaN(index)) onSearch?.(index);
  });
}

function setupImageAiButtons({ root, onAi, addTrackedListener }) {
  if (!root || !addTrackedListener) return;
  addTrackedListener(root, 'click', (event) => {
    const button = event.target.closest('.edit-drawer__image-ai');
    if (!button) return;
    event.preventDefault();
    const index = Number.parseInt(button.dataset.imageIndex, 10);
    if (!Number.isNaN(index)) onAi?.(index);
  });
}

function setupImageFitButtons({ root, onToggleFit, addTrackedListener }) {
  if (!root || !addTrackedListener) return;
  addTrackedListener(root, 'click', (event) => {
    const button = event.target.closest('.edit-drawer__image-fit');
    if (!button) return;
    event.preventDefault();
    const index = Number.parseInt(button.dataset.imageIndex, 10);
    if (!Number.isNaN(index)) onToggleFit?.(index);
  });
}

function getDragAfterElement(container, y) {
  const draggableElements = [...container.querySelectorAll('.edit-drawer__image-item:not(.dragging)')];
  return draggableElements.reduce((closest, child) => {
    const box = child.getBoundingClientRect();
    const offset = y - box.top - box.height / 2;
    if (offset < 0 && offset > closest.offset) {
      return { offset, element: child };
    }
    return closest;
  }, { offset: Number.NEGATIVE_INFINITY }).element;
}

function setupImageDragReorder({ container, onReorder, addTrackedListener }) {
  if (!container || !addTrackedListener) return;

  let draggedItem = null;
  let draggedIndex = null;

  const handleDragStart = (event) => {
    const target = event.target;
    if (!target || !target.classList.contains('edit-drawer__image-item')) return;
    draggedItem = target;
    draggedIndex = Array.from(container.children).indexOf(draggedItem);
    target.classList.add('dragging');
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', String(draggedIndex));
  };

  let isDragOverScheduled = false;
  let lastClientY = 0;

  const handleDragOver = (event) => {
    if (!draggedItem) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    lastClientY = event.clientY;

    if (isDragOverScheduled) return;
    isDragOverScheduled = true;

    requestAnimationFrame(() => {
      const afterElement = getDragAfterElement(container, lastClientY);
      const draggable = container.querySelector('.dragging');
      if (draggable) {
        if (afterElement == null) {
          container.appendChild(draggable);
        } else {
          container.insertBefore(draggable, afterElement);
        }
      }
      isDragOverScheduled = false;
    });
  };

  const handleDragEnd = () => {
    if (!draggedItem) return;
    draggedItem.classList.remove('dragging');
    const newIndex = Array.from(container.children).indexOf(draggedItem);
    if (draggedIndex != null && newIndex !== draggedIndex) {
      onReorder?.(draggedIndex, newIndex);
    }
    draggedItem = null;
    draggedIndex = null;
  };

  addTrackedListener(container, 'dragstart', handleDragStart);
  addTrackedListener(container, 'dragover', handleDragOver);
  addTrackedListener(container, 'dragend', handleDragEnd);
}

function addImageToSlide(slide, imageData) {
  if (!slide) return slide;

  const updatedSlide = cloneSlide(slide);
  const type = updatedSlide.type || 'standard';

  if (type === 'title') {
    if (!Array.isArray(updatedSlide.media)) updatedSlide.media = [];
    updatedSlide.media.push({ image: imageData });
  } else if (type === 'gallery' || type === 'grid') {
    if (!Array.isArray(updatedSlide.items)) updatedSlide.items = [];
    updatedSlide.items.push({ image: imageData });
  } else if (type === 'pillars') {
    if (!Array.isArray(updatedSlide.pillars)) updatedSlide.pillars = [];
    updatedSlide.pillars.push({ title: 'New Pillar', copy: '', image: imageData });
  } else if (type === 'split') {
    if (!updatedSlide.left) updatedSlide.left = {};
    if (!updatedSlide.left.image?.src) {
      updatedSlide.left.image = imageData;
    } else {
      if (!updatedSlide.right) updatedSlide.right = {};
      updatedSlide.right.image = imageData;
    }
  } else {
    updatedSlide.image = imageData;
  }

  return updatedSlide;
}

function updateImageAltText(imageIndex, altText, slide) {
  if (!slide) return slide;
  const updatedSlide = cloneSlide(slide);
  const imagePaths = collectImagePaths(updatedSlide);
  const target = imagePaths[imageIndex];
  if (!target || !target.image) return updatedSlide;
  target.image.alt = altText;
  return updatedSlide;
}

export {
  collectSlideImages,
  collectImagePaths,
  removeImageByIndex,
  replaceImageByIndex,
  reorderSlideImages,
  toggleImageFitByIndex,
  canAddMoreImages,
  addImageToSlide,
  updateImageAltText,
  buildImageManager,
  setupImageRemoveButtons,
  setupImageReplaceButtons,
  setupImageSearchButtons,
  setupImageMoveButtons,
  setupImageAiButtons,
  setupImageFitButtons,
  setupImageDragReorder,
};

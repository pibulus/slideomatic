// ═══════════════════════════════════════════════════════════════════════════
// Custom Select Module
// ═══════════════════════════════════════════════════════════════════════════
//
// Beautiful custom dropdowns that replace ugly browser defaults.
// Spring animations and whimsical micro-interactions.
//
// Usage:
//   import { setupCustomSelect } from './custom-select.js';
//   setupCustomSelect(container, { addTrackedListener });
//
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Setup custom select behavior for all .custom-select elements
 * @param {HTMLElement} container - Parent element containing custom selects
 * @param {Object} options - Configuration options
 * @param {Function} options.addTrackedListener - Optional listener tracking function
 * @param {Function} options.onChange - Callback when selection changes
 */
let customSelectIdCounter = 0;

export function setupCustomSelect(container, options = {}) {
  const {
    addTrackedListener = null,
    onChange = null,
  } = options;

  const selects = container.querySelectorAll('.custom-select');
  if (!selects.length) return;

  selects.forEach((select) => {
    const trigger = select.querySelector('.custom-select__trigger');
    const dropdown = select.querySelector('.custom-select__dropdown');
    const valueDisplay = select.querySelector('.custom-select__value');
    const optionButtons = select.querySelectorAll('.custom-select__option');

    if (!trigger || !dropdown || !valueDisplay) return;

    ensurePopoverWiring(select, trigger, dropdown);
    alignDropdownPosition(trigger, dropdown);

    const supportsPopover = typeof dropdown.showPopover === 'function' && typeof dropdown.hidePopover === 'function';
    let isOpen = false;

    const setOpenState = (nextState) => {
      if (isOpen === nextState) return;
      isOpen = nextState;
      if (nextState) {
        alignDropdownPosition(trigger, dropdown);
      }
      trigger.classList.toggle('is-open', nextState);
      select.classList.toggle('is-dropdown-open', nextState);
      dropdown.classList.toggle('is-open', nextState);
      trigger.setAttribute('aria-expanded', nextState ? 'true' : 'false');
    };

    const repositionWhileOpen = () => {
      if (isOpen) {
        alignDropdownPosition(trigger, dropdown);
      }
    };

    // Setup listeners using tracked listener if available
    const addEventListener = addTrackedListener || ((el, event, handler, opts) => {
      if (el) el.addEventListener(event, handler, opts);
    });

    addEventListener(window, 'resize', repositionWhileOpen);
    addEventListener(window, 'scroll', repositionWhileOpen, true);

    const closeDropdown = () => {
      if (!isOpen) return;
      if (supportsPopover && typeof dropdown.hidePopover === 'function') {
        dropdown.hidePopover();
      } else {
        dropdown.classList.remove('is-open');
      }
      setOpenState(false);
    };

    const closeOtherDropdowns = () => {
      document.querySelectorAll('.custom-select.is-dropdown-open').forEach((openSelect) => {
        if (openSelect === select) return;
        openSelect.dispatchEvent(new CustomEvent('customSelectForceClose', { bubbles: false }));
      });
    };

    const openDropdown = () => {
      if (isOpen) return;
      closeOtherDropdowns();
      alignDropdownPosition(trigger, dropdown);
      if (supportsPopover && typeof dropdown.showPopover === 'function') {
        dropdown.showPopover();
      } else {
        dropdown.classList.add('is-open');
      }
      setOpenState(true);
      queueMicrotask(() => focusSelectedOption(dropdown));
    };

    const toggleDropdown = (event) => {
      event.preventDefault();
      event.stopPropagation();

      if (isOpen) {
        closeDropdown();
      } else {
        openDropdown();
      }
    };

    const handleOptionClick = (event) => {
      const option = event.target.closest('.custom-select__option');
      if (!option) return;

      const value = option.dataset.value;
      const label = option.querySelector('.custom-select__option-label')?.textContent || option.textContent;

      // Update visual selection
      optionButtons.forEach((opt) => opt.classList.remove('is-selected'));
      option.classList.add('is-selected');

      // Update displayed value
      valueDisplay.textContent = label;

      // Store value on the select element for retrieval
      select.dataset.value = value;

      closeDropdown();

      // Trigger change callback if provided
      if (onChange && typeof onChange === 'function') {
        onChange(value, label, select);
      }

      // Dispatch custom event
      const changeEvent = new CustomEvent('customSelectChange', {
        detail: { value, label },
        bubbles: true,
      });
      select.dispatchEvent(changeEvent);
    };

    const handleTriggerKeydown = (event) => {
      if (event.key === ' ' || event.key === 'Spacebar' || event.key === 'Enter') {
        toggleDropdown(event);
      } else if (event.key === 'ArrowDown') {
        if (!isOpen) {
          openDropdown();
        }
        queueMicrotask(() => focusSelectedOption(dropdown, 'next'));
        event.preventDefault();
      } else if (event.key === 'ArrowUp') {
        if (!isOpen) {
          openDropdown();
        }
        queueMicrotask(() => focusSelectedOption(dropdown, 'prev'));
        event.preventDefault();
      } else if (event.key === 'Escape') {
        closeDropdown();
        trigger.focus();
      }
    };

    addEventListener(trigger, 'click', toggleDropdown);
    addEventListener(trigger, 'keydown', handleTriggerKeydown);
    addEventListener(dropdown, 'click', handleOptionClick);
    select.addEventListener('customSelectForceClose', closeDropdown);

    if (supportsPopover) {
      dropdown.addEventListener('toggle', (event) => {
        const wasWithinDropdown = dropdown.contains(document.activeElement);
        const nextState = event.newState === 'open';
        setOpenState(nextState);
        if (!nextState && wasWithinDropdown) {
          trigger.focus();
        }
      });
    } else {
      const handleOutsideClick = (event) => {
        if (!select.contains(event.target)) {
          closeDropdown();
        }
      };

      const handleEscape = (event) => {
        if (event.key === 'Escape' && isOpen) {
          event.preventDefault();
          event.stopPropagation();
          closeDropdown();
          trigger.focus();
        }
      };

      addEventListener(document, 'click', handleOutsideClick);
      addEventListener(document, 'keydown', handleEscape);
    }
    setOpenState(false);
  });
}

/**
 * Get the current value of a custom select
 * @param {HTMLElement} select - The .custom-select element
 * @returns {string|null} The currently selected value
 */
export function getCustomSelectValue(select) {
  if (!select) return null;
  return select.dataset.value || null;
}

/**
 * Set the value of a custom select programmatically
 * @param {HTMLElement} select - The .custom-select element
 * @param {string} value - The value to select
 */
export function setCustomSelectValue(select, value) {
  if (!select || !value) return;

  const option = select.querySelector(`.custom-select__option[data-value="${value}"]`);
  if (!option) return;

  const valueDisplay = select.querySelector('.custom-select__value');
  const label = option.querySelector('.custom-select__option-label')?.textContent || option.textContent;

  // Update selection
  select.querySelectorAll('.custom-select__option').forEach((opt) => {
    opt.classList.remove('is-selected');
  });
  option.classList.add('is-selected');

  // Update display
  if (valueDisplay) {
    valueDisplay.textContent = label;
  }

  select.dataset.value = value;
}

/**
 * Build a custom select from a regular <select> element
 * @param {HTMLSelectElement} selectElement - The native select element
 * @param {Object} options - Configuration
 * @returns {HTMLElement} The custom select element
 */
export function buildCustomSelectFromNative(selectElement, options = {}) {
  const {
    placeholder = 'Select an option...',
    className = '',
  } = options;

  const selectedOption = selectElement.options[selectElement.selectedIndex];
  const selectedValue = selectedOption?.value || '';
  const selectedLabel = selectedOption?.text || placeholder;

  const optionsHTML = Array.from(selectElement.options).map((option) => {
    const value = option.value;
    const label = option.text;
    const description = option.title || '';
    const isSelected = option.selected ? 'is-selected' : '';

    return `
      <button
        type="button"
        class="custom-select__option ${isSelected}"
        data-value="${value}"
        ${description ? `title="${description}"` : ''}
      >
        <span class="custom-select__option-label">${label}</span>
        ${description ? `<span class="custom-select__option-desc">${description}</span>` : ''}
      </button>
    `;
  }).join('');

  const customSelect = document.createElement('div');
  customSelect.className = `custom-select ${className}`;
  customSelect.dataset.value = selectedValue;

  customSelect.innerHTML = `
    <button type="button" class="custom-select__trigger" aria-expanded="false" aria-haspopup="listbox">
      <span class="custom-select__value">${selectedLabel}</span>
      <span class="custom-select__arrow" aria-hidden="true"><svg class="ui-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></span>
    </button>
    <div class="custom-select__dropdown" popover="auto" role="listbox" tabindex="-1">
      ${optionsHTML}
    </div>
  `;

  return customSelect;
}

function ensurePopoverWiring(select, trigger, dropdown) {
  const existingId = dropdown.id;
  const popoverId = existingId || `custom-select-popover-${++customSelectIdCounter}`;
  dropdown.id = popoverId;
  dropdown.setAttribute('popover', dropdown.getAttribute('popover') || 'auto');
  dropdown.setAttribute('tabindex', dropdown.getAttribute('tabindex') || '-1');
  dropdown.setAttribute('role', dropdown.getAttribute('role') || 'listbox');
  trigger.setAttribute('aria-controls', popoverId);
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('data-popover-id', popoverId);
  select.classList.add('custom-select--hydrated');
}

function focusSelectedOption(dropdown, direction = 'current') {
  const options = Array.from(dropdown.querySelectorAll('.custom-select__option'));
  if (!options.length) return;

  const currentIndex = options.findIndex((option) => option.classList.contains('is-selected'));
  let target = options[currentIndex >= 0 ? currentIndex : 0];

  if (direction === 'next') {
    target = options[Math.min(options.length - 1, (currentIndex >= 0 ? currentIndex : -1) + 1)];
  } else if (direction === 'prev') {
    target = options[Math.max(0, (currentIndex >= 0 ? currentIndex : options.length) - 1)];
  }

  target?.focus({ preventScroll: true });
}

function alignDropdownPosition(trigger, dropdown) {
  if (typeof window === 'undefined' || !trigger || !dropdown) return;
  const rect = trigger.getBoundingClientRect();
  const margin = 12;
  const gap = 6;
  const width = Math.min(rect.width, window.innerWidth - margin * 2);
  const left = Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin));

  const spaceBelow = window.innerHeight - rect.bottom - margin - gap;
  const spaceAbove = rect.top - margin - gap;
  const openUpward = spaceBelow < 200 && spaceAbove > spaceBelow;
  const availableHeight = openUpward ? spaceAbove : spaceBelow;
  const maxHeight = Math.max(120, Math.min(340, Math.floor(availableHeight)));

  dropdown.style.setProperty('--custom-select-left', `${left}px`);
  dropdown.style.setProperty('--custom-select-width', `${width}px`);
  dropdown.style.setProperty('--custom-select-max-height', `${maxHeight}px`);

  dropdown.style.left = `${left}px`;
  dropdown.style.width = `${width}px`;
  dropdown.style.maxHeight = `${maxHeight}px`;
  dropdown.style.right = 'auto';

  if (openUpward) {
    const bottom = window.innerHeight - rect.top + gap;
    dropdown.style.top = 'auto';
    dropdown.style.bottom = `${bottom}px`;
    dropdown.style.setProperty('--custom-select-top', 'auto');
    dropdown.classList.add('is-flipped');
  } else {
    const top = rect.bottom + gap;
    dropdown.style.top = `${top}px`;
    dropdown.style.bottom = 'auto';
    dropdown.style.setProperty('--custom-select-top', `${top}px`);
    dropdown.classList.remove('is-flipped');
  }
}

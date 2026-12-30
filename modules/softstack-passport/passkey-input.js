// ═══════════════════════════════════════════════════════════════════════════
// SoftStack Passport — tactile auto-dash passkey input (`passkey-input.js`)
// ═══════════════════════════════════════════════════════════════════════════
// Pure zero-dependency helper shared across all 7 fleet apps:
// - Normalizes spaces, underscores, NBSP, and Unicode dashes (en/em-dash)
// - Preserves pasted pairing URLs (`https://`, `/`, `#`, `?`) and legacy codes
// - Caps trailing dash at < 4 words so typing feels crisp and predictable
// - Guards IME composition (`event.isComposing`) and preserves caret position

const SEPARATOR_RE = /[\s_\u00a0\u2010-\u2015-]+/;
const TRAILING_SEP_RE = /[\s_\u00a0\u2010-\u2015-]+$/;
const LEGACY_CODE_PREFIX_RE = /^(?:SS|TT|ZL|DS|QB|PM)-/i;

export function formatPasskeyInput(rawValue) {
	const value = String(rawValue ?? "");
	if (!value) return "";

	const trimmed = value.trim();
	if (
		/^https?:\/\//i.test(trimmed) ||
		trimmed.includes("://") ||
		trimmed.includes("/") ||
		trimmed.includes("#") ||
		trimmed.includes("?")
	) {
		return value;
	}

	if (LEGACY_CODE_PREFIX_RE.test(trimmed)) {
		return value;
	}

	const trailingSeparator = TRAILING_SEP_RE.test(value);
	const words = value
		.toLowerCase()
		.replace(/[\u00a0\u2010-\u2015]/g, "-")
		.replace(/[^a-z0-9\s_-]/g, "")
		.split(SEPARATOR_RE)
		.filter(Boolean)
		.slice(0, 4);

	if (words.length === 0) return "";
	const joined = words.join("-");
	if (trailingSeparator && words.length < 4) {
		return `${joined}-`;
	}
	return joined;
}

export function normalizePasskeySubmit(rawValue) {
	return formatPasskeyInput(rawValue).replace(/-+$/, "");
}

export function formatPasskeyInputWithCaret(rawValue, selectionStart = null) {
	const raw = String(rawValue ?? "");
	const value = formatPasskeyInput(raw);
	if (typeof selectionStart !== "number" || !Number.isFinite(selectionStart)) {
		return { value, caret: value.length };
	}
	const clampedStart = Math.max(0, Math.min(selectionStart, raw.length));
	if (value === raw) {
		return { value, caret: clampedStart };
	}
	const prefixFormatted = formatPasskeyInput(raw.slice(0, clampedStart));
	return {
		value,
		caret: Math.max(0, Math.min(prefixFormatted.length, value.length)),
	};
}

export function applyPasskeyInputFormat(inputEl) {
	if (!inputEl || typeof inputEl.value !== "string") return "";
	const raw = inputEl.value;
	const { value, caret } = formatPasskeyInputWithCaret(
		raw,
		inputEl.selectionStart,
	);
	if (value !== raw) {
		inputEl.value = value;
		if (typeof inputEl.setSelectionRange === "function") {
			try {
				inputEl.setSelectionRange(caret, caret);
			} catch {
				// Some non-text inputs disallow setSelectionRange.
			}
		}
	}
	return value;
}

export function applyPasskeyInputEvent(event) {
	const input = event?.currentTarget || event?.target;
	if (!input || typeof input.value !== "string") return "";
	if (event?.isComposing) return input.value;
	return applyPasskeyInputFormat(input);
}

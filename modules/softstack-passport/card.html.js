/**
 * SoftStack Passport v2 — the ONE canonical card markup builder.
 *
 * Pure function: identity + resolved skin + display options in, HTML string out.
 * Single-mode contract:
 *   - Preview (`isPreview: true`): front-only holo specimen. ZERO QR, ZERO flip,
 *     ZERO key material.
 *   - Unlocked (`isPreview: false`): two-faced 3D flippable card with a
 *     deliberate Pair device sheet.
 *     - Front (collectible, safe to photograph): Arcade craft (EMV gold chip,
 *       security hatch, foil seal, big avatar), name, current app + sync state,
 *       `Stamps ↻` and `Pair device` actions. Never prints the four words or QR.
 *     - Back (collectible, safe to photograph): the Visa Stamps own the whole
 *       back on the obsidian plate — earned-only mascot stamps, mag stripe,
 *       barcode hairline, `Front ↻`. Never prints the four words or QR.
 *     - Pair device (`[data-passport-pair-toggle]`): controller-opened sheet
 *       reveals the pairing QR and four words on demand, then closes back to
 *       the card. The static card HTML carries zero key material / QR.
 *   - Zero `SS-`/`TT-`/`ZL-`/`DS-` codes anywhere in the UI.
 *   - Zero legacy `revealed`, `showQr`, or `face` props.
 *
 * The matching stylesheet is `card.css` and interactive controller is `controller.js`.
 */

import { hexToRgba, mixHex } from "./palettes.js";
import { normalizeStamps, renderVisaStamps } from "./stamps.js";

function escapeHtml(value) {
	return String(value ?? "")
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

/**
 * Palette + skin axis custom properties for the card element.
 */
export function cardStyleFor(skin) {
	const palette = skin.palette;
	const isDarkSubstrate = skin.choices?.frame === "terminal";
	const ink = isDarkSubstrate ? "#e8fff0" : palette.ink;
	const inkSoft = isDarkSubstrate
		? "rgba(232, 255, 240, 0.72)"
		: palette.inkSoft;

	return [
		`--p-bg-1: ${palette.bg[0]}`,
		`--p-bg-2: ${palette.bg[1]}`,
		`--p-bg-3: ${palette.bg[2] || palette.bg[1]}`,
		`--p-accent: ${palette.accent}`,
		`--p-ink: ${ink}`,
		`--p-ink-soft: ${inkSoft}`,
		`--p-glow: ${palette.glow}`,
		`--p-glow-16: ${hexToRgba(palette.glow, 0.16)}`,
		`--p-glow-20: ${hexToRgba(palette.glow, 0.2)}`,
		`--p-glow-22: ${hexToRgba(palette.glow, 0.22)}`,
		`--p-glow-24: ${hexToRgba(palette.glow, 0.24)}`,
		`--p-glow-28: ${hexToRgba(palette.glow, 0.28)}`,
		`--p-glow-32: ${hexToRgba(palette.glow, 0.32)}`,
		`--p-glow-38: ${hexToRgba(palette.glow, 0.38)}`,
		`--p-accent-18: ${hexToRgba(palette.accent, 0.18)}`,
		`--p-accent-22: ${hexToRgba(palette.accent, 0.22)}`,
		`--p-accent-40: ${hexToRgba(palette.accent, 0.4)}`,
		`--p-accent-w22: ${mixHex(palette.accent, 0.22)}`,
		`--p-accent-w42: ${mixHex(palette.accent, 0.42)}`,
		`--p-accent-w45: ${mixHex(palette.accent, 0.45)}`,
		`--p-accent-w86: ${mixHex(palette.accent, 0.86)}`,
		`--f-glow-38: ${hexToRgba(palette.glow, 0.38)}`,
		`--f-glow-28: ${hexToRgba(palette.glow, 0.28)}`,
		`--f-glow-24: ${hexToRgba(palette.glow, 0.24)}`,
		`--f-glow-20: ${hexToRgba(palette.glow, 0.2)}`,
		`--f-glow-16: ${hexToRgba(palette.glow, 0.16)}`,
		skin.varString,
	].join("; ");
}

const EMV_CHIP_SVG = `<span class="passport-emv-chip" aria-hidden="true">
	<svg viewBox="0 0 28 20" focusable="false" aria-hidden="true">
		<rect x="0.75" y="0.75" width="26.5" height="18.5" rx="3.5" fill="none" stroke="currentColor" stroke-width="1.2" opacity="0.55"/>
		<path d="M9.5 1v18M18.5 1v18M1 7h8.5M18.5 7H27M1 13h8.5M18.5 13H27M9.5 10h9" stroke="currentColor" stroke-width="1.05" opacity="0.52"/>
	</svg>
</span>`;

const FOIL_SEAL_SVG = `<div class="passport-foil-seal" aria-hidden="true">
	<svg viewBox="0 0 40 40" focusable="false" aria-hidden="true">
		<circle cx="20" cy="20" r="17" fill="none" stroke="currentColor" stroke-width="1.15" stroke-dasharray="2.5 2"/>
		<circle cx="20" cy="20" r="12.5" fill="none" stroke="currentColor" stroke-width="0.9"/>
		<path d="M20 9.5l2.2 6.8 6.8 2.2-6.8 2.2L20 27.5l-2.2-6.8-6.8-2.2 6.8-2.2Z" fill="currentColor" opacity="0.55"/>
	</svg>
</div>`;

function buildMintedMeta({ isPreview, termLabel, statusLabel }) {
	const parts = [termLabel, statusLabel]
		.map((v) => String(v ?? "").trim())
		.filter(Boolean);
	if (parts.length > 0) return parts.join(" · ");
	return isPreview ? "Sample card · Shuffle look" : "SoftStack Passport";
}

/**
 * Render the canonical SoftStack Passport v2 card.
 *
 * @param {object} options
 * @param {object} options.identity        `{ name, phrase, initials, isFallback }`
 * @param {object} options.skin            Result of `selectSkin()` / `selectNamedSkin()` / `shuffleSkinSeed()`
 * @param {string} [options.appName]       App display name (e.g. "ZipList", "TalkType")
 * @param {string} [options.appSlug]       Canonical stamp slug (e.g. "ziplist", "talktype")
 * @param {boolean} [options.isPreview]    True ONLY before user owns a 4-word phrase (front-only, zero QR)
 * @param {string} [options.avatarUri]     DiceBear or custom avatar data-URI
 * @param {boolean} [options.customAvatar] Show avatar reset button when user uploaded custom image
 * @param {string} [options.qrImageUrl]    Data-URI QR image for the BACK face (ignored on preview)
 * @param {string} [options.termLabel]     Minted term stamp (e.g. "FOREVER", "GOOD TIL DEC 2027")
 * @param {string} [options.statusLabel]   Minted status micro-stamp (e.g. "LINKED · 2 DEVICES", "THIS DEVICE")
 * @param {string[]} [options.stamps]      Confirmed earned app stamp slugs for the back face (own-app stamp is never inferred from appSlug; pass it explicitly when earned)
 * @param {boolean} [options.flipped]      Initial flip state (always false on preview)
 * @param {boolean} [options.copied]       Transient copied badge state
 * @param {boolean} [options.squishing]    Transient tap-squish animation state
 * @param {boolean} [options.reducedMotion]
 * @returns {string}
 */
export function renderMembershipCard({
	identity,
	skin,
	appName = "SoftStack",
	appSlug = "",
	isPreview = false,
	avatarUri = "",
	customAvatar = false,
	qrImageUrl = "",
	termLabel = "",
	statusLabel = "",
	stamps = [],
	flipped = false,
	copied = false,
	squishing = false,
	reducedMotion = false,
}) {
	const name = identity?.name || (isPreview ? "Sample Passport" : "Passport Pending");
	const initials = identity?.initials || "SS";
	const isPlaceholder = Boolean(identity?.isFallback) && !isPreview;
	const kicker = isPreview ? "SoftStack Passport" : `${appName} Passport`;
	const metaText = buildMintedMeta({ isPreview, termLabel, statusLabel });
	const isFlipped = !isPreview && Boolean(flipped);

	const cardAria = isPlaceholder
		? `${escapeHtml(appName)} passport placeholder`
		: `${escapeHtml(appName)} passport${isPreview ? " preview" : ""} for ${escapeHtml(name)}`;

	const avatar = avatarUri
		? `<img src="${escapeHtml(avatarUri)}" alt="" class="avatar-img" draggable="false" />`
		: `<span class="avatar-initials">${escapeHtml(initials)}</span>`;

	const reset =
		customAvatar && !isPreview
			? `<button type="button" class="avatar-reset" title="Reset to default avatar" aria-label="Reset custom Passport avatar">&times;</button>`
			: "";

	// Collectible faces never print key material. The status chip is a quiet
	// read-only label on the unlocked front; previews reuse the same slot.
	const statusChip = `<div class="passport-id-chip ${
		isPreview ? "passport-id-chip--preview" : "passport-id-chip--status"
	}">
		<span class="passport-meta-row"><span class="passport-meta" data-slot="meta">${escapeHtml(metaText)}</span></span>
	</div>`;

	const flipBtn = isPreview
		? ""
		: `<button type="button" class="passport-flip-btn" data-passport-flip-toggle aria-label="Show stamp collection" aria-pressed="${
				isFlipped ? "true" : "false"
		  }"><span class="passport-flip-btn__text">Stamps</span><span class="passport-flip-btn__glyph" aria-hidden="true">↻</span></button>`;

	const pairBtn = isPreview
		? ""
		: `<button type="button" class="passport-pair-btn" data-passport-pair-toggle aria-label="Pair device: reveal QR code and four words" aria-expanded="false"><span class="passport-pair-btn__text">Pair device</span></button>`;

	const classes = [
		"passport-card",
		isPreview ? "is-preview" : "",
		isPlaceholder ? "is-placeholder" : "",
		copied ? "is-copied" : "",
		squishing ? "is-squishing" : "",
		reducedMotion ? "reduced-motion" : "",
	]
		.filter(Boolean)
		.join(" ");

	const frontHiddenAttrs = isFlipped ? ` aria-hidden="true" inert` : "";
	const styleAttr = escapeHtml(cardStyleFor(skin));

	const front = `<div class="${classes}" style="${styleAttr}" role="group" aria-label="${cardAria}"${frontHiddenAttrs} data-passport-card data-card-app="${escapeHtml(appName)}" data-passport-name="${escapeHtml(name)}" data-palette="${escapeHtml(skin.palette.name)}" data-holo="${escapeHtml(skin.choices.holo)}" data-frame="${escapeHtml(skin.choices.frame)}" data-texture="${escapeHtml(skin.choices.texture)}" data-type="${escapeHtml(skin.choices.type)}" data-avatar="${escapeHtml(skin.avatarStyle)}">
		<div class="passport-substrate" aria-hidden="true"></div>
		<div class="passport-glow" aria-hidden="true"></div>
		<div class="holofoil" aria-hidden="true"></div>
		<div class="passport-glare" aria-hidden="true"></div>
		<div class="passport-texture" aria-hidden="true"></div>
		<div class="passport-hatch" aria-hidden="true"></div>
		<div class="passport-laminate" aria-hidden="true"></div>
		<div class="passport-pattern" aria-hidden="true"></div>
		${FOIL_SEAL_SVG}
		<div class="passport-edge" aria-hidden="true"></div>

		<div class="passport-head">
			<div class="passport-head-text">
				<div class="passport-kicker-row">
					${EMV_CHIP_SVG}
					<h3 class="passport-kicker">${escapeHtml(kicker)}</h3>
				</div>
				<p class="passport-name">${escapeHtml(name)}</p>
			</div>

			<div class="avatar-chip-wrap">
				<input type="file" accept="image/*" class="avatar-input" tabindex="-1" aria-hidden="true" />
				<button type="button" class="avatar-chip"${
					isPreview ? " disabled" : ""
				} title="${
					isPreview ? "Passport preview avatar" : "Tap to upload custom avatar"
				}" aria-label="${
					isPreview ? "Passport preview avatar" : "Upload custom Passport avatar"
				}">${avatar}</button>
				${reset}
			</div>
		</div>

		<div class="passport-bottom">
			${statusChip}
			${isPreview ? "" : `<div class="passport-front-actions">${flipBtn}${pairBtn}</div>`}
		</div>
	</div>`;

	// Preview is strictly front-only: ZERO QR, ZERO flip button, ZERO key material.
	if (isPreview) return front;

	// Earned-only law: render ONLY confirmed stamps. Never infer the active app's
	// stamp from appSlug/appName — an empty list must stay empty.
	const earnedStamps = normalizeStamps(stamps);
	const stampsMarkup = renderVisaStamps(earnedStamps);
	const emptyStamps = `<span class="passport-back-empty-stamps">Stamps land here as the Passport travels.</span>`;
	const backHiddenAttrs = isFlipped
		? ` aria-hidden="false"`
		: ` aria-hidden="true" inert`;

	// Back face: the earned Visa Stamps own the whole collectible side. Safe to
	// photograph and share — zero key material, zero QR.
	const back = `<div class="passport-card-back" role="group" aria-label="${escapeHtml(appName)} passport back with earned Visa Stamps"${backHiddenAttrs} data-passport-card-back>
		<span class="passport-back-stripe" aria-hidden="true"></span>
		<div class="passport-back-copy">
			<span class="passport-back-eyebrow">${escapeHtml(appName)} · Visa Stamps</span>
			<span class="passport-back-name">${escapeHtml(name)}</span>
			<span class="passport-back-rule" aria-hidden="true"></span>
			<div class="passport-back-stamps-slot" data-slot="stamps-wrap">${stampsMarkup || emptyStamps}</div>
			<span class="passport-back-barcode" aria-hidden="true"></span>
		</div>
		<div class="passport-back-side">
			<button type="button" class="passport-back-btn" data-passport-flip-toggle aria-label="Show front of Passport" aria-pressed="${
				isFlipped ? "true" : "false"
			}"><span class="passport-flip-btn__text">Front</span><span class="passport-flip-btn__glyph" aria-hidden="true">↻</span></button>
		</div>
	</div>`;

	// Deliberate pairing sheet: empty + inert in static markup. The controller
	// injects the QR + four words only when Pair device is pressed and clears
	// them on close, so the collectible markup never carries secrets.
	const pairPanel = `<div class="passport-pair-panel" data-passport-pair-panel aria-hidden="true" inert>
		<div class="passport-pair-sheet" role="dialog" aria-label="Pair device with this Passport" aria-modal="false">
			<div class="passport-pair-head">
				<span class="passport-pair-eyebrow">Pair device</span>
				<button type="button" class="passport-pair-close" data-passport-pair-close aria-label="Close pairing and return to Passport">Close</button>
			</div>
			<div class="passport-pair-qr" data-slot="pair-qr"></div>
			<button type="button" class="passport-pair-phrase" data-passport-copy title="Tap to copy your four words" aria-label="Copy your four words" hidden>
				<span data-slot="pair-phrase"></span>
				<span class="passport-pair-copied" aria-live="polite">Copied</span>
			</button>
			<p class="passport-pair-note">Same key, separate collections. Keep these words private.</p>
		</div>
	</div>`;

	return `<div class="passport-flip${copied ? " is-copied" : ""}" data-passport-flip="${
		isFlipped ? "back" : "front"
	}" style="${styleAttr}">
	<div class="passport-flip__inner">
		${front}
		${back}
	</div>
	${pairPanel}
</div>`;
}

/**
 * Framework-agnostic live identity preview chip for Unify Apps & Bring Your 4 Words.
 * Pure HTML matching `.passport-identity-chip` in `card.css` — works in Svelte,
 * Preact/Fresh, and vanilla ESM with zero Tailwind dependency.
 */
export function renderPassportChip({
	identity,
	skin,
	caption = "Matched Passport",
	avatarUri = "",
} = {}) {
	if (!identity || !skin?.palette) return "";
	const name = escapeHtml(identity.name || "SoftStack Passport");
	const initials = escapeHtml(identity.initials || "SS");
	const safeCaption = escapeHtml(caption);
	const bg = Array.isArray(skin.palette.bg)
		? skin.palette.bg.join(", ")
		: "#fffef7, #fbf1e4";
	const ink = escapeHtml(skin.palette.ink || "#1e1714");
	const inkSoft = escapeHtml(skin.palette.inkSoft || skin.palette.ink || "#5c514a");
	const avatar = avatarUri
		? `<img src="${escapeHtml(avatarUri)}" alt="" class="passport-identity-chip__img" draggable="false" />`
		: `<span class="passport-identity-chip__initials">${initials}</span>`;

	return `<div class="passport-identity-chip" style="background: linear-gradient(135deg, ${escapeHtml(bg)}); color: ${ink};" aria-live="polite">
	<div class="passport-identity-chip__avatar">${avatar}</div>
	<div class="passport-identity-chip__copy">
		<p class="passport-identity-chip__name">${name}</p>
		<p class="passport-identity-chip__caption" style="color: ${inkSoft};">${safeCaption}</p>
	</div>
</div>`;
}

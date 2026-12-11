/**
 * SoftStack Passport — canonical Visa Stamp registry.
 *
 * Self-contained inline-SVG mascot/favicon glyphs for every fleet app.
 * Zero network fetches, zero SVG gradient-ID collisions across multiple cards,
 * works offline across all 7 apps and in server-rendered PNG emails.
 *
 * Display law (LOCKED): earned stamps only — never render ghosted upsell slots.
 */

export const VISA_STAMP_ORDER = [
	"ziplist",
	"talktype",
	"qrbuddy",
	"promapper",
	"daysay",
	"drshrink",
	"slideomatic",
	"arcade",
];

const STAMP_ALIASES = {
	ziplist: "ziplist",
	"ziplist.app": "ziplist",
	talktype: "talktype",
	"talktype.app": "talktype",
	qrbuddy: "qrbuddy",
	"qr-buddy": "qrbuddy",
	promapper: "promapper",
	"pro-mapper": "promapper",
	daysay: "daysay",
	"day-say": "daysay",
	drshrink: "drshrink",
	dr_shrink: "drshrink",
	"dr-shrink": "drshrink",
	slideomatic: "slideomatic",
	"slide-o-matic": "slideomatic",
	"slideomatic.app": "slideomatic",
	arcade: "arcade",
	quickcat: "arcade",
	"quickcat-arcade": "arcade",
};

/**
 * Each glyph uses a 24x24 viewBox with crisp pastel-punk ink (#1e1714) and
 * solid brand fills so it stays razor-sharp at 18–20px on the dark back plate.
 */
export const VISA_STAMPS = {
	ziplist: {
		id: "ziplist",
		label: "ZipList",
		accent: "#ffe86b",
		svg: `<svg viewBox="0 0 24 24" focusable="false" aria-hidden="true">
			<path d="M6.5 3.5h11a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-3.1l-1.9 3.1a.6.6 0 0 1-1 0L9.6 17.5H6.5a3 3 0 0 1-3-3v-8a3 3 0 0 1 3-3Z" fill="#ffe86b" stroke="#1e1714" stroke-width="1.8" stroke-linejoin="round"/>
			<ellipse cx="9.8" cy="8.7" rx="1.15" ry="1.65" fill="#1e1714"/>
			<ellipse cx="14.2" cy="8.7" rx="1.15" ry="1.65" fill="#1e1714"/>
			<rect x="7.4" y="12.4" width="2.1" height="2.1" rx="0.4" fill="none" stroke="#1e1714" stroke-width="1.3"/>
			<path d="M11.3 13.45h5.2" stroke="#1e1714" stroke-width="1.5" stroke-linecap="round"/>
		</svg>`,
	},
	talktype: {
		id: "talktype",
		label: "TalkType",
		accent: "#ff9a85",
		svg: `<svg viewBox="0 0 24 24" focusable="false" aria-hidden="true">
			<path d="M12.2 3.5c4.7 0 8.3 3.4 8.3 7.8 0 4.5-3.6 8.1-8.3 8.1-1.3 0-2.5-.2-3.6-.6L4.6 20c-.5.1-.9-.3-.7-.8l1.1-3.3a7.6 7.6 0 0 1-1.2-4.2c0-4.6 3.7-8.2 8.4-8.2Z" fill="#ff9a85" stroke="#1e1714" stroke-width="1.8" stroke-linejoin="round"/>
			<ellipse cx="9.8" cy="10.8" rx="1.1" ry="1.55" fill="#1e1714"/>
			<ellipse cx="14.4" cy="10.8" rx="1.1" ry="1.55" fill="#1e1714"/>
			<path d="M9.7 14.2c1.2.9 3.4.9 4.6 0" fill="none" stroke="#1e1714" stroke-width="1.45" stroke-linecap="round"/>
		</svg>`,
	},
	qrbuddy: {
		id: "qrbuddy",
		label: "QRBuddy",
		accent: "#ff85b3",
		svg: `<svg viewBox="0 0 24 24" focusable="false" aria-hidden="true">
			<rect x="3.5" y="3.5" width="7" height="7" rx="1.7" fill="#ff85b3" stroke="#1e1714" stroke-width="1.7"/>
			<rect x="5.9" y="5.9" width="2.2" height="2.2" rx="0.5" fill="#1e1714"/>
			<rect x="13.5" y="3.5" width="7" height="7" rx="1.7" fill="#ffb36b" stroke="#1e1714" stroke-width="1.7"/>
			<rect x="15.9" y="5.9" width="2.2" height="2.2" rx="0.5" fill="#1e1714"/>
			<rect x="3.5" y="13.5" width="7" height="7" rx="1.7" fill="#c084fc" stroke="#1e1714" stroke-width="1.7"/>
			<rect x="5.9" y="15.9" width="2.2" height="2.2" rx="0.5" fill="#1e1714"/>
			<path d="M14.5 14v5a1.5 1.5 0 0 0 1.5 1.5h4.5" fill="none" stroke="#ff85b3" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
			<rect x="17.8" y="13.8" width="2.6" height="2.6" rx="0.7" fill="#ffb36b"/>
		</svg>`,
	},
	promapper: {
		id: "promapper",
		label: "ProMapper",
		accent: "#ade8db",
		svg: `<svg viewBox="0 0 24 24" focusable="false" aria-hidden="true">
			<path d="M3.5 6.2 9 4.5l6 2.3 5.5-1.7v12.7L15 19.5l-6-2.3-5.5 1.7V6.2Z" fill="#ade8db" stroke="#1e1714" stroke-width="1.7" stroke-linejoin="round"/>
			<path d="M9 4.5v12.7M15 6.8v12.7" stroke="#1e1714" stroke-width="1.4"/>
			<circle cx="12" cy="11.6" r="1.9" fill="#f472b6" stroke="#1e1714" stroke-width="1.1"/>
		</svg>`,
	},
	daysay: {
		id: "daysay",
		label: "DaySay",
		accent: "#fde68a",
		svg: `<svg viewBox="0 0 24 24" focusable="false" aria-hidden="true">
			<circle cx="12" cy="12" r="7.5" fill="#fde68a" stroke="#1e1714" stroke-width="1.8"/>
			<path d="M12 4.5a7.5 7.5 0 0 1 0 15V4.5Z" fill="#fb923c" opacity="0.65"/>
			<circle cx="12" cy="12" r="3" fill="#fffef7" stroke="#1e1714" stroke-width="1.5"/>
		</svg>`,
	},
	drshrink: {
		id: "drshrink",
		label: "DrShrink",
		accent: "#d8b4fe",
		svg: `<svg viewBox="0 0 24 24" focusable="false" aria-hidden="true">
			<path d="M7.5 18.8h9a4.2 4.2 0 0 0 1.3-8.2A5.2 5.2 0 0 0 7.7 8.4 4.1 4.1 0 0 0 7.5 18.8Z" fill="#d8b4fe" stroke="#1e1714" stroke-width="1.7" stroke-linejoin="round"/>
			<circle cx="15.2" cy="8.2" r="2.6" fill="#f472b6" stroke="#1e1714" stroke-width="1.4"/>
			<circle cx="15.2" cy="8.2" r="0.9" fill="#1e1714"/>
			<circle cx="9.6" cy="13.4" r="1.05" fill="#1e1714"/>
			<circle cx="14.2" cy="13.4" r="1.05" fill="#1e1714"/>
		</svg>`,
	},
	slideomatic: {
		id: "slideomatic",
		label: "Slide-o-matic",
		accent: "#ff9ff3",
		svg: `<svg viewBox="0 0 24 24" focusable="false" aria-hidden="true">
			<rect x="3" y="4" width="18" height="3.2" rx="1.2" fill="#ff9ff3" stroke="#1e1714" stroke-width="1.6"/>
			<rect x="4.5" y="7.2" width="15" height="9.8" rx="1" fill="#67e8f9" stroke="#1e1714" stroke-width="1.6"/>
			<path d="M8 11h8M8 13.8h5.2" stroke="#1e1714" stroke-width="1.4" stroke-linecap="round"/>
			<path d="M12 17v2.4" stroke="#1e1714" stroke-width="1.6" stroke-linecap="round"/>
			<circle cx="12" cy="20.6" r="1.35" fill="#ff9ff3" stroke="#1e1714" stroke-width="1.3"/>
		</svg>`,
	},
	arcade: {
		id: "arcade",
		label: "Arcade",
		accent: "#2bffcc",
		svg: `<svg viewBox="0 0 24 24" focusable="false" aria-hidden="true">
			<rect x="3.5" y="7.5" width="17" height="10" rx="4.2" fill="#2bffcc" stroke="#1e1714" stroke-width="1.7"/>
			<path d="M8.5 10.5v4M6.5 12.5h4" stroke="#1e1714" stroke-width="1.7" stroke-linecap="round"/>
			<circle cx="15.3" cy="11.4" r="1.2" fill="#ffe066" stroke="#1e1714" stroke-width="0.9"/>
			<circle cx="17.5" cy="13.6" r="1.2" fill="#ff65a3" stroke="#1e1714" stroke-width="0.9"/>
		</svg>`,
	},
};

export function normalizeStampId(value) {
	const key = String(value ?? "")
		.trim()
		.toLowerCase();
	return STAMP_ALIASES[key] || "";
}

/**
 * Normalize an earned-stamps list into deduplicated canonical fleet order.
 * If `currentApp` is supplied, ensures the active app is included.
 * Earned-only law: never emits unearned or placeholder stamps.
 */
export function normalizeStamps(stamps = [], currentApp = "") {
	const set = new Set();
	if (Array.isArray(stamps)) {
		for (const raw of stamps) {
			const id = normalizeStampId(raw);
			if (id && VISA_STAMPS[id]) set.add(id);
		}
	}
	const active = normalizeStampId(currentApp);
	if (active && VISA_STAMPS[active]) set.add(active);
	return VISA_STAMP_ORDER.filter((id) => set.has(id));
}

function escapeAttr(value) {
	return String(value ?? "")
		.replace(/&/g, "&amp;")
		.replace(/"/g, "&quot;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;");
}

/**
 * Render the earned-only Visa Stamps strip for the back face.
 * Returns empty string when no earned stamps are present.
 */
export function renderVisaStamps(stamps = [], { currentApp = "" } = {}) {
	const ids = normalizeStamps(stamps, currentApp);
	if (!ids.length) return "";
	const items = ids
		.map((id) => {
			const spec = VISA_STAMPS[id];
			const label = escapeAttr(spec.label);
			return `<span class="passport-stamp" data-stamp="${id}" title="${label}" aria-label="${label} stamp">${spec.svg}</span>`;
		})
		.join("");
	return `<div class="passport-stamps" data-slot="stamps" aria-label="Unlocked app stamps">${items}</div>`;
}

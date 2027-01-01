/**
 * SoftStack Passport v2 — shared interactive card controller.
 *
 * Framework-agnostic, SSR-safe, zero-dependency controller that owns every
 * gesture and in-place DOM update:
 *   - Render-once + in-place slot patching (`update(nextProps)`) so Svelte,
 *     Preact/Fresh, and vanilla callers never destroy flip state or replay
 *     entrance animations on async QR/avatar/status updates.
 *   - Host-delegated listeners with full `destroy()` cleanup.
 *   - 180° 3D flip with `aria-hidden` + `inert` + `aria-pressed` synchronization.
 *   - Deliberate **Pair device** sheet: injects the QR + four words on open,
 *     closes with Escape / Close / backdrop and clears them on close.
 *   - Pointer-tracked holofoil tilt (rAF-throttled, desktop mouse only).
 *   - Tap-to-shuffle holo skin + spring squish + lazy avatar resolution.
 *   - Tap the four words inside the Pair device sheet to copy with `Copied` badge.
 */

import { cardSeedFor, parseFourWordPasskey, PREVIEW_SEED } from "./identity.js";
import { selectNamedSkin, selectSkin, shuffleSkinSeed } from "./skins.js";
import { cardStyleFor, renderMembershipCard } from "./card.html.js";

const ENTER_SETTLE_MS = 560;
const SQUISH_DURATION_MS = 370;
const COPY_FLASH_MS = 2200;
const SHUFFLE_MODULO = 50;

const FLEET_STAMPBOOK_HOST_RE =
	/(?:^|\.)(?:talktype|ziplist|daysay|drshrink|qrbuddy|promapper|slideomatic|madebypablo)\.app$|(?:^|\.)quickcat\.club$|^passport-stamps\.pibulus\.workers\.dev$/i;
const STAMPBOOK_PBKDF2_ITERATIONS = 100_000;
const STAMPBOOK_SALT = "softstack-stampbook-v2:";
const STAMPBOOK_TTL_MS = 5 * 60 * 1000;
const STAMPBOOK_TIMEOUT_MS = 8_000;
const CANONICAL_STAMP_SLUGS = new Set([
	"talktype",
	"ziplist",
	"daysay",
	"drshrink",
	"qrbuddy",
	"promapper",
	"slideomatic",
	"arcade",
]);
const STAMPBOOK_CACHE = new Map();
const STAMPBOOK_SYNCED_AT = new Map();

function isAllowedStampBookUrl(raw) {
	try {
		const parsed = new URL(raw);
		const isLocal = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
		if (isLocal && (parsed.protocol === "http:" || parsed.protocol === "https:")) {
			return true;
		}
		return parsed.protocol === "https:" && FLEET_STAMPBOOK_HOST_RE.test(parsed.hostname);
	} catch {
		return false;
	}
}

function isPublicPhraseLedgerUrl(raw) {
	// The unauthenticated public stamp bridge previously accepted plaintext
	// recovery phrases. Keep recovery words local: this controller never sends
	// phrases to it until a separate scoped authorization credential exists.
	try {
		const parsed = new URL(raw);
		return parsed.pathname.replace(/\/+$/, "").endsWith("/v1/public/stamps");
	} catch {
		return false;
	}
}

function resolveStampBookUrl(props) {
	if (props.disableStampBook) return "";
	if (typeof props.stampBookUrl === "string" && props.stampBookUrl.trim()) {
		const custom = props.stampBookUrl.trim().replace(/\/+$/, "");
		if (isPublicPhraseLedgerUrl(custom)) return "";
		return isAllowedStampBookUrl(custom) ? custom : "";
	}
	// Default public-ledger sync is disabled: no implicit phrase-bearing calls.
	return "";
}

async function stampBookKeyFor(phrase) {
	if (typeof crypto === "undefined" || !crypto.subtle || typeof TextEncoder === "undefined") {
		return "";
	}
	const enc = new TextEncoder();
	const baseKey = await crypto.subtle.importKey(
		"raw",
		enc.encode(phrase),
		"PBKDF2",
		false,
		["deriveBits"],
	);
	const bits = await crypto.subtle.deriveBits(
		{
			name: "PBKDF2",
			salt: enc.encode(STAMPBOOK_SALT),
			iterations: STAMPBOOK_PBKDF2_ITERATIONS,
			hash: "SHA-256",
		},
		baseKey,
		256,
	);
	const digest = new Uint8Array(bits);
	let hex = "";
	for (let i = 0; i < digest.length; i++) {
		hex += digest[i].toString(16).padStart(2, "0");
	}
	return hex;
}

function readCachedStamps(key) {
	const merged = new Set(STAMPBOOK_CACHE.get(key) || []);
	try {
		if (typeof localStorage !== "undefined") {
			const raw = localStorage.getItem(`softstack:stamps:${key.slice(0, 12)}`);
			if (raw) {
				const parsed = JSON.parse(raw);
				if (Array.isArray(parsed)) {
					for (const s of parsed) {
						if (typeof s === "string" && CANONICAL_STAMP_SLUGS.has(s)) merged.add(s);
					}
				}
			}
		}
	} catch {
		// Private browsing or blocked storage — ignore cleanly.
	}
	return Array.from(merged);
}

function writeCachedStamps(key, list) {
	const clean = Array.from(
		new Set(list.filter((s) => typeof s === "string" && CANONICAL_STAMP_SLUGS.has(s))),
	);
	STAMPBOOK_CACHE.set(key, new Set(clean));
	try {
		if (typeof localStorage !== "undefined") {
			localStorage.setItem(`softstack:stamps:${key.slice(0, 12)}`, JSON.stringify(clean));
		}
	} catch {
		// Ignore quota/privacy errors.
	}
	return clean;
}

function clamp(value, min = 0, max = 100) {
	return Math.min(max, Math.max(min, value));
}

function resolveCardSeed(props) {
	if (props.isPreview) return PREVIEW_SEED;
	return (
		cardSeedFor(props.cardSeed) ||
		cardSeedFor(props.identity?.phrase) ||
		cardSeedFor(props.identity?.cardSeed) ||
		cardSeedFor(props.identity?.syncRoomId) ||
		""
	);
}

function resolveSkin(props, shuffleSeed) {
	if (shuffleSeed > 0) return shuffleSkinSeed(shuffleSeed);
	const seed = resolveCardSeed(props);
	return props.skinName ? selectNamedSkin(props.skinName, seed) : selectSkin(seed);
}

/**
 * Mount the canonical Passport v2 controller onto `host`.
 *
 * @param {HTMLElement} host
 * @param {object} initialProps
 * @param {object} [callbacks]
 * @param {boolean} [callbacks.disableStampBook]
 * @param {(seed: string, avatarStyle: string) => (string | Promise<string>)} [callbacks.resolveAvatar]
 * @param {(phrase: string) => (boolean | void | Promise<boolean | void>)} [callbacks.onCopy]
 * @param {(info: { skin: object, shuffleSeed: number, cardEl: HTMLElement | null }) => void} [callbacks.onShuffle]
 * @param {(face: "front" | "back") => void} [callbacks.onFlip]
 * @param {(file: File) => (void | Promise<void>)} [callbacks.onAvatarFile]
 * @param {() => void} [callbacks.onAvatarReset]
 */
export function mountPassportCard(host, initialProps = {}, callbacks = {}) {
	if (!host || typeof document === "undefined") {
		return {
			update() {},
			flip() {
				return "front";
			},
			shuffleSkin() {},
			setCopied() {},
			getCardEl() {
				return null;
			},
			destroy() {},
		};
	}

	let props = { ...initialProps };
	let lastIdentitySeed = resolveCardSeed(props);
	let flipped = !props.isPreview && Boolean(props.flipped) ? "back" : "front";
	let pairing = false;
	let shuffleSeed = 0;
	let isSquishing = false;
	let isCopied = Boolean(props.copied);
	let hasEntered = false;
	let reducedMotion =
		typeof window !== "undefined" &&
		typeof window.matchMedia === "function" &&
		window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	let destroyed = false;
	let avatarReqSeq = 0;
	let lastAvatarKey = "";
	let resolvedAvatarUri = props.avatarUri || "";
	let stampReqSeq = 0;
	let stampAbortController = null;
	let syncedStamps = [];
	let syncedStampKey = "";

	function computeStampSig(p) {
		const slug = String(p.appSlug || "").trim().toLowerCase();
		const list = Array.isArray(p.stamps)
			? p.stamps
					.map((s) => (typeof s === "string" ? s.trim().toLowerCase() : ""))
					.filter(Boolean)
					.sort()
					.join(",")
			: "";
		return `${p.identity?.phrase || ""}|${slug}|${list}|${p.stampBookUrl || ""}`;
	}
	let lastStampSig = computeStampSig(props);

	function cancelStampRequest() {
		stampReqSeq += 1;
		if (stampAbortController) {
			try {
				stampAbortController.abort();
			} catch {
				// ignore
			}
			stampAbortController = null;
		}
	}

	function mergedStamps() {
		const out = [];
		const seen = new Set();
		const pushList = (list) => {
			if (!Array.isArray(list)) return;
			for (const item of list) {
				if (typeof item !== "string") continue;
				const slug = item.trim().toLowerCase();
				if (slug && !seen.has(slug)) {
					seen.add(slug);
					out.push(slug);
				}
			}
		};
		pushList(props.stamps);
		pushList(syncedStamps);
		return out;
	}

	function isStampBookDisabled() {
		return Boolean(props.disableStampBook || callbacks.disableStampBook);
	}

	function applySyncedStamps(nextList, key) {
		if (destroyed || props.isPreview || isStampBookDisabled()) return;
		const prev = mergedStamps().join(",");
		syncedStamps = Array.isArray(nextList) ? nextList : [];
		syncedStampKey = key || "";
		const after = mergedStamps().join(",");
		if (after !== prev) {
			patchInPlace(resolveSkin(props, shuffleSeed));
		}
	}

	async function requestStampBook() {
		cancelStampRequest();
		const seq = stampReqSeq;
		if (destroyed || props.isPreview || isStampBookDisabled()) return;
		const baseUrl = resolveStampBookUrl(props);
		if (!baseUrl || isPublicPhraseLedgerUrl(baseUrl)) return;
		const parsed = parseFourWordPasskey(props.identity?.phrase || "");
		if (!parsed) return;
		const appSlug = String(props.appSlug || "").trim().toLowerCase();
		const initialPropStamps = Array.isArray(props.stamps)
			? props.stamps
					.map((s) => (typeof s === "string" ? s.trim().toLowerCase() : ""))
					.filter((s) => CANONICAL_STAMP_SLUGS.has(s))
			: [];
		if (CANONICAL_STAMP_SLUGS.has(appSlug) && !initialPropStamps.includes(appSlug)) {
			initialPropStamps.push(appSlug);
		}
		initialPropStamps.sort();
		let timeoutId = null;
		try {
			const key = await stampBookKeyFor(parsed.phrase);
			if (!key || destroyed || seq !== stampReqSeq || props.isPreview || isStampBookDisabled()) {
				return;
			}
			const cached = readCachedStamps(key);
			if (cached.length) applySyncedStamps(cached, key);
			const syncToken = `${baseUrl}|${key}|${initialPropStamps.join(",")}`;
			const syncedAt = STAMPBOOK_SYNCED_AT.get(syncToken) || 0;
			if (syncedAt && Date.now() - syncedAt < STAMPBOOK_TTL_MS) return;
			const abortCtrl = typeof AbortController === "function" ? new AbortController() : null;
			stampAbortController = abortCtrl;
			if (abortCtrl) {
				timeoutId = setTimeout(() => abortCtrl.abort(), STAMPBOOK_TIMEOUT_MS);
			}
			const hasWrite = initialPropStamps.length > 0;
			const res = await fetch(`${baseUrl}/${key}`, {
				method: hasWrite ? "POST" : "GET",
				headers: hasWrite ? { "Content-Type": "application/json" } : undefined,
				body: hasWrite ? JSON.stringify({ apps: initialPropStamps }) : undefined,
				signal: abortCtrl ? abortCtrl.signal : undefined,
			});
			if (!res.ok || destroyed || seq !== stampReqSeq || props.isPreview || isStampBookDisabled()) {
				return;
			}
			const data = await res.json().catch(() => null);
			if (
				destroyed ||
				seq !== stampReqSeq ||
				props.isPreview ||
				isStampBookDisabled() ||
				!Array.isArray(data?.stamps)
			) {
				return;
			}
			STAMPBOOK_SYNCED_AT.set(syncToken, Date.now());
			const clean = writeCachedStamps(key, data.stamps);
			applySyncedStamps(clean, key);
		} catch {
			// Offline, aborted, or blocked — silent fallback to local/JWT stamps.
		} finally {
			if (timeoutId) clearTimeout(timeoutId);
			if (seq === stampReqSeq) stampAbortController = null;
		}
	}

	// Pointer holofoil state
	let mouseX = 50;
	let mouseY = 50;
	let pendingX = 50;
	let pendingY = 50;
	let isHovered = false;
	let rafId = null;

	// Timers
	let enterTimer = null;
	let squishTimer = null;
	let copyTimer = null;

	function getFlipEl() {
		return host.querySelector("[data-passport-flip]");
	}

	function getCardEl() {
		return host.querySelector("[data-passport-card]");
	}

	function getBackEl() {
		return host.querySelector("[data-passport-card-back]");
	}

	function getPairPanelEl() {
		return host.querySelector("[data-passport-pair-panel]");
	}

	// The four words + QR live only in controller props. They are injected into
	// the pairing sheet on demand and cleared again when it closes, so the
	// collectible faces (and static markup) never carry key material.
	function populatePairPanel() {
		const panel = getPairPanelEl();
		if (!panel || props.isPreview) return;
		const phrase = String(props.identity?.phrase || "").trim();
		const phraseEl = panel.querySelector('[data-slot="pair-phrase"]');
		const copyBtn = panel.querySelector("[data-passport-copy]");
		const qrEl = panel.querySelector('[data-slot="pair-qr"]');
		if (phraseEl) phraseEl.textContent = phrase || "—";
		if (copyBtn) copyBtn.hidden = !phrase;
		if (qrEl) {
			qrEl.replaceChildren();
			const src = String(props.qrImageUrl || "");
			if (src) {
				const img = document.createElement("img");
				img.src = src;
				img.alt = `Pairing QR code for ${props.appName || "SoftStack"}`;
				img.decoding = "async";
				img.referrerPolicy = "no-referrer";
				img.loading = "eager";
				qrEl.appendChild(img);
			} else {
				const empty = document.createElement("span");
				empty.className = "passport-pair-qr-empty";
				empty.setAttribute("aria-hidden", "true");
				empty.textContent = "QR";
				qrEl.appendChild(empty);
			}
		}
	}

	function clearPairPanel() {
		const panel = getPairPanelEl();
		if (!panel) return;
		const phraseEl = panel.querySelector('[data-slot="pair-phrase"]');
		const copyBtn = panel.querySelector("[data-passport-copy]");
		const qrEl = panel.querySelector('[data-slot="pair-qr"]');
		if (phraseEl) phraseEl.textContent = "";
		if (copyBtn) copyBtn.hidden = true;
		if (qrEl) qrEl.replaceChildren();
	}

	function writePointerVars(x, y) {
		const cardEl = getCardEl();
		if (!cardEl) return;
		const s = cardEl.style;
		s.setProperty("--mx", `${x}%`);
		s.setProperty("--my", `${y}%`);
		s.setProperty("--pointer-x", `${x}%`);
		s.setProperty("--pointer-y", `${y}%`);
		s.setProperty("--bg-x", `${50 + (x - 50) * 0.5}%`);
		s.setProperty("--bg-y", `${50 + (y - 50) * 0.5}%`);
		s.setProperty(
			"--from-center",
			`${clamp(Math.hypot(y - 50, x - 50) / 50, 0, 1)}`,
		);
	}

	function commitPointer() {
		rafId = null;
		mouseX = pendingX;
		mouseY = pendingY;
		writePointerVars(mouseX, mouseY);
	}

	function schedulePointer(x, y) {
		pendingX = clamp(x);
		pendingY = clamp(y);
		if (rafId === null && typeof requestAnimationFrame === "function") {
			rafId = requestAnimationFrame(commitPointer);
		}
	}

	function settleToCenter() {
		isHovered = false;
		const cardEl = getCardEl();
		if (cardEl) cardEl.style.setProperty("--hovered", "0");
		schedulePointer(50, 50);
	}

	function applyAvatarToDom(uri) {
		const cardEl = getCardEl();
		if (!cardEl) return;
		const chip = cardEl.querySelector(".avatar-chip");
		if (!chip) return;
		if (uri) {
			const existingImg = chip.querySelector(".avatar-img");
			if (existingImg) {
				if (existingImg.getAttribute("src") !== uri) {
					existingImg.setAttribute("src", uri);
				}
			} else {
				const img = document.createElement("img");
				img.src = uri;
				img.alt = "";
				img.className = "avatar-img";
				img.draggable = false;
				chip.replaceChildren(img);
			}
		} else {
			const initials = props.identity?.initials || "SS";
			const span = document.createElement("span");
			span.className = "avatar-initials";
			span.textContent = initials;
			chip.replaceChildren(span);
		}
	}

	function requestAvatar(skin) {
		const seed = resolveCardSeed(props) || props.appSlug || "passport";
		const custom = Boolean(props.customAvatar && props.avatarUri);
		const key = `${seed}|${skin.avatarStyle}|${custom ? "1" : "0"}|${props.avatarUri || ""}`;
		if (key === lastAvatarKey && getCardEl()?.querySelector(".avatar-img")) {
			return;
		}
		lastAvatarKey = key;

		// Explicit custom avatar always wins (even when shuffling holo skins).
		if (custom) {
			++avatarReqSeq;
			resolvedAvatarUri = props.avatarUri;
			applyAvatarToDom(resolvedAvatarUri);
			return;
		}
		if (typeof callbacks.resolveAvatar === "function") {
			const seq = ++avatarReqSeq;
			const result = callbacks.resolveAvatar(seed, skin.avatarStyle);
			if (typeof result === "string") {
				resolvedAvatarUri = result;
				applyAvatarToDom(resolvedAvatarUri);
			} else if (result && typeof result.then === "function") {
				result
					.then((uri) => {
						if (destroyed || seq !== avatarReqSeq) return;
						resolvedAvatarUri = typeof uri === "string" ? uri : "";
						applyAvatarToDom(resolvedAvatarUri);
					})
					.catch(() => {});
			}
			return;
		}
		++avatarReqSeq;
		resolvedAvatarUri = props.avatarUri || "";
		applyAvatarToDom(resolvedAvatarUri);
	}

	function applyFlipA11y() {
		const flipEl = getFlipEl();
		const cardEl = getCardEl();
		const backEl = getBackEl();
		const pairEl = getPairPanelEl();
		const isPairing = !props.isPreview && pairing;
		const isBack = !props.isPreview && !isPairing && flipped === "back";

		if (flipEl) {
			flipEl.dataset.passportFlip = isBack ? "back" : "front";
			flipEl.classList.toggle("is-pairing", isPairing);
		}
		if (cardEl) {
			if (isBack || isPairing) {
				cardEl.setAttribute("aria-hidden", "true");
				cardEl.setAttribute("inert", "");
			} else {
				cardEl.removeAttribute("aria-hidden");
				cardEl.removeAttribute("inert");
			}
		}
		if (backEl) {
			if (isBack) {
				backEl.setAttribute("aria-hidden", "false");
				backEl.removeAttribute("inert");
			} else {
				backEl.setAttribute("aria-hidden", "true");
				backEl.setAttribute("inert", "");
			}
		}
		if (pairEl) {
			if (isPairing) {
				pairEl.setAttribute("aria-hidden", "false");
				pairEl.removeAttribute("inert");
			} else {
				pairEl.setAttribute("aria-hidden", "true");
				pairEl.setAttribute("inert", "");
			}
		}
		host.querySelectorAll("[data-passport-flip-toggle]").forEach((btn) => {
			btn.setAttribute("aria-pressed", isBack ? "true" : "false");
		});
		host.querySelectorAll("[data-passport-pair-toggle]").forEach((btn) => {
			btn.setAttribute("aria-expanded", isPairing ? "true" : "false");
		});
	}

	function applySkin(skin) {
		const styleStr = cardStyleFor(skin);
		const flipEl = getFlipEl();
		const cardEl = getCardEl();
		if (flipEl) flipEl.setAttribute("style", styleStr);
		if (cardEl) {
			cardEl.setAttribute("style", styleStr);
			writePointerVars(mouseX, mouseY);
			cardEl.style.setProperty("--hovered", isHovered ? "1" : "0");
			cardEl.dataset.palette = skin.palette.name;
			cardEl.dataset.holo = skin.choices.holo;
			cardEl.dataset.frame = skin.choices.frame;
			cardEl.dataset.texture = skin.choices.texture;
			cardEl.dataset.type = skin.choices.type;
			cardEl.dataset.avatar = skin.avatarStyle;
		}
	}

	function applyTransientClasses() {
		const flipEl = getFlipEl();
		const cardEl = getCardEl();
		if (flipEl) flipEl.classList.toggle("is-copied", isCopied);
		if (cardEl) {
			cardEl.classList.toggle("is-copied", isCopied);
			cardEl.classList.toggle("is-squishing", isSquishing);
			cardEl.classList.toggle("has-entered", hasEntered);
			cardEl.classList.toggle("reduced-motion", reducedMotion);
		}
	}

	function buildRenderArgs(skin) {
		return {
			identity: props.identity,
			skin,
			appName: props.appName || "SoftStack",
			appSlug: props.appSlug || "",
			isPreview: Boolean(props.isPreview),
			avatarUri: resolvedAvatarUri || props.avatarUri || "",
			customAvatar: Boolean(props.customAvatar),
			qrImageUrl: props.isPreview ? "" : props.qrImageUrl || "",
			termLabel: props.termLabel || "",
			statusLabel: props.statusLabel || "",
			stamps: mergedStamps(),
			flipped: !props.isPreview && flipped === "back",
			copied: isCopied,
			squishing: isSquishing,
			reducedMotion,
		};
	}

	function patchInPlace(skin) {
		const cardEl = getCardEl();
		const flipEl = getFlipEl();
		const needsFlipShell = !props.isPreview;
		const hasFlipShell = Boolean(flipEl);

		// Mode changed (preview <-> unlocked) or host is empty: render cleanly once.
		if (!cardEl || needsFlipShell !== hasFlipShell) {
			host.innerHTML = renderMembershipCard(buildRenderArgs(skin));
			applySkin(skin);
			applyFlipA11y();
			applyTransientClasses();
			requestAvatar(skin);
			return;
		}

		// Scratch-diff individual slots so container nodes & CSS 3D state stay intact.
		const scratch = document.createElement("div");
		scratch.innerHTML = renderMembershipCard(buildRenderArgs(skin));
		const nextCard = scratch.querySelector("[data-passport-card]");
		const nextBack = scratch.querySelector("[data-passport-card-back]");

		if (nextCard) {
			cardEl.setAttribute("aria-label", nextCard.getAttribute("aria-label") || "");
			cardEl.setAttribute("data-card-app", nextCard.getAttribute("data-card-app") || "");
			cardEl.setAttribute("data-passport-name", nextCard.getAttribute("data-passport-name") || "");
			cardEl.removeAttribute("data-passport-phrase");
			cardEl.classList.toggle("is-placeholder", nextCard.classList.contains("is-placeholder"));
			cardEl.classList.toggle("is-preview", nextCard.classList.contains("is-preview"));

			const curHeadText = cardEl.querySelector(".passport-head-text");
			const nextHeadText = nextCard.querySelector(".passport-head-text");
			if (curHeadText && nextHeadText && curHeadText.innerHTML !== nextHeadText.innerHTML) {
				curHeadText.innerHTML = nextHeadText.innerHTML;
			}

			// Patch avatar button disabled/title/reset without flickering existing <img>
			const curAvatarChip = cardEl.querySelector(".avatar-chip");
			const nextAvatarChip = nextCard.querySelector(".avatar-chip");
			if (curAvatarChip && nextAvatarChip) {
				curAvatarChip.disabled = nextAvatarChip.disabled;
				curAvatarChip.setAttribute("title", nextAvatarChip.getAttribute("title") || "");
				curAvatarChip.setAttribute("aria-label", nextAvatarChip.getAttribute("aria-label") || "");
			}
			const curReset = cardEl.querySelector(".avatar-reset");
			const nextReset = nextCard.querySelector(".avatar-reset");
			const avatarWrap = cardEl.querySelector(".avatar-chip-wrap");
			if (avatarWrap) {
				if (curReset && !nextReset) curReset.remove();
				else if (!curReset && nextReset) avatarWrap.appendChild(nextReset);
			}

			const curMeta = cardEl.querySelector('[data-slot="meta"]');
			const nextMeta = nextCard.querySelector('[data-slot="meta"]');
			if (curMeta && nextMeta && curMeta.textContent !== nextMeta.textContent) {
				curMeta.textContent = nextMeta.textContent;
			}
		}

		const curBack = getBackEl();
		if (curBack && nextBack) {
			curBack.setAttribute("aria-label", nextBack.getAttribute("aria-label") || "");

			for (const selector of [".passport-back-eyebrow", ".passport-back-name"]) {
				const curNode = curBack.querySelector(selector);
				const nextNode = nextBack.querySelector(selector);
				if (curNode && nextNode && curNode.textContent !== nextNode.textContent) {
					curNode.textContent = nextNode.textContent;
				}
			}

			const curStamps = curBack.querySelector('[data-slot="stamps-wrap"]');
			const nextStamps = nextBack.querySelector('[data-slot="stamps-wrap"]');
			if (curStamps && nextStamps && curStamps.innerHTML !== nextStamps.innerHTML) {
				curStamps.innerHTML = nextStamps.innerHTML;
			}
		}

		// Keep the deliberate pairing sheet in sync while open (e.g. async QR
		// arrives after the user taps Pair device); never leave stale secrets behind.
		if (!props.isPreview && pairing) populatePairPanel();
		else clearPairPanel();

		applySkin(skin);
		applyFlipA11y();
		applyTransientClasses();
		requestAvatar(skin);
	}

	function setPairing(next, { restoreFocus = false } = {}) {
		if (props.isPreview) return false;
		const nextState = Boolean(next);
		if (nextState === pairing) return pairing;
		const hadFocus = Boolean(
			typeof document !== "undefined" &&
				document.activeElement &&
				host.contains(document.activeElement),
		);
		hasEntered = true;
		if (nextState) {
			pairing = true;
			flipped = "front";
			settleToCenter();
			populatePairPanel();
		} else {
			pairing = false;
			clearPairPanel();
		}
		applyFlipA11y();
		applyTransientClasses();
		if (nextState) {
			getPairPanelEl()
				?.querySelector("[data-passport-pair-close]")
				?.focus?.({ preventScroll: true });
		} else if (restoreFocus || hadFocus) {
			(host.querySelector("[data-passport-pair-toggle]") || host.querySelector("[data-passport-flip-toggle]"))
				?.focus?.({ preventScroll: true });
		}
		callbacks.onPair?.(pairing);
		return pairing;
	}

	function flip(targetFace) {
		if (props.isPreview) return "front";
		if (pairing) {
			pairing = false;
			clearPairPanel();
		}
		const next =
			targetFace === "front" || targetFace === "back"
				? targetFace
				: flipped === "back"
					? "front"
					: "back";
		if (next === flipped) {
			if (!pairing) {
				applyFlipA11y();
				applyTransientClasses();
			}
			return flipped;
		}
		const hadFocus = Boolean(
			typeof document !== "undefined" &&
				document.activeElement &&
				host.contains(document.activeElement),
		);
		hasEntered = true;
		flipped = next;
		if (flipped === "back") {
			settleToCenter();
		}
		applyFlipA11y();
		applyTransientClasses();
		if (hadFocus) {
			const visibleFace = flipped === "back" ? getBackEl() : getCardEl();
			const nextFocusTarget = visibleFace?.querySelector("[data-passport-flip-toggle]");
			nextFocusTarget?.focus?.({ preventScroll: true });
		}
		callbacks.onFlip?.(flipped);
		return flipped;
	}

	function shuffleSkin() {
		if (flipped === "back" || pairing) return;
		hasEntered = true;
		shuffleSeed = (shuffleSeed + 1) % SHUFFLE_MODULO || 1;
		const nextSkin = resolveSkin(props, shuffleSeed);
		applySkin(nextSkin);
		requestAvatar(nextSkin);

		const cardEl = getCardEl();
		if (squishTimer) clearTimeout(squishTimer);
		if (isSquishing && cardEl) {
			cardEl.classList.remove("is-squishing");
			void cardEl.offsetWidth;
		}
		isSquishing = true;
		applyTransientClasses();
		squishTimer = setTimeout(() => {
			isSquishing = false;
			applyTransientClasses();
		}, SQUISH_DURATION_MS);

		callbacks.onShuffle?.({ skin: nextSkin, shuffleSeed, cardEl });
	}

	function setCopied(value) {
		isCopied = Boolean(value);
		applyTransientClasses();
	}

	async function triggerCopy() {
		if (props.isPreview) return;
		const phrase = String(props.identity?.phrase || "").trim();
		if (!phrase) return;
		let copiedOk = false;
		if (typeof callbacks.onCopy === "function") {
			const res = await callbacks.onCopy(phrase);
			copiedOk = res !== false;
		} else if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
			try {
				await navigator.clipboard.writeText(phrase);
				copiedOk = true;
			} catch {
				copiedOk = false;
			}
		}
		if (copiedOk && !destroyed) {
			setCopied(true);
			if (copyTimer) clearTimeout(copyTimer);
			copyTimer = setTimeout(() => {
				if (!destroyed) setCopied(false);
			}, COPY_FLASH_MS);
		}
	}

	function handleClick(e) {
		const target = e.target;
		if (!(target instanceof Element)) return;

		if (target.closest(".avatar-reset")) {
			e.stopPropagation();
			callbacks.onAvatarReset?.();
			return;
		}
		if (target.closest(".avatar-chip")) {
			e.stopPropagation();
			if (!props.isPreview) {
				host.querySelector(".avatar-input")?.click();
			}
			return;
		}
		if (target.closest(".avatar-input")) return;

		if (target.closest("[data-passport-pair-toggle]")) {
			e.preventDefault();
			e.stopPropagation();
			setPairing(!pairing);
			return;
		}
		if (target.closest("[data-passport-pair-close]")) {
			e.preventDefault();
			e.stopPropagation();
			setPairing(false, { restoreFocus: true });
			return;
		}
		if (target.closest("[data-passport-pair-panel]")) {
			// Tapping the dimmed area outside the sheet closes pairing back to the card.
			e.preventDefault();
			e.stopPropagation();
			if (!target.closest(".passport-pair-sheet")) setPairing(false, { restoreFocus: true });
			return;
		}
		if (target.closest("[data-passport-flip-toggle]")) {
			e.preventDefault();
			e.stopPropagation();
			flip();
			return;
		}
		if (target.closest("[data-passport-copy]")) {
			e.stopPropagation();
			triggerCopy();
			return;
		}
		if (target.closest("[data-passport-card-back]")) {
			// Tapping empty back plate flips home; never shuffles skin from the back.
			e.stopPropagation();
			flip("front");
			return;
		}
		if (target.closest("[data-passport-card]")) {
			shuffleSkin();
		}
	}

	function handleKeydown(e) {
		if (e.key === "Escape" && pairing) {
			e.preventDefault();
			setPairing(false, { restoreFocus: true });
		}
	}

	function handleChange(e) {
		const target = e.target;
		if (!(target instanceof HTMLInputElement) || !target.matches(".avatar-input")) return;
		const file = target.files?.[0];
		target.value = "";
		if (file) callbacks.onAvatarFile?.(file);
	}

	function handlePointerMove(e) {
		if (reducedMotion || flipped === "back" || pairing || e.pointerType !== "mouse") return;
		const cardEl = getCardEl();
		if (!cardEl) return;
		const rect = cardEl.getBoundingClientRect();
		if (!rect.width || !rect.height) return;
		schedulePointer(
			((e.clientX - rect.left) / rect.width) * 100,
			((e.clientY - rect.top) / rect.height) * 100,
		);
	}

	function handlePointerEnter(e) {
		if (reducedMotion || flipped === "back" || pairing || e.pointerType !== "mouse") return;
		isHovered = true;
		const cardEl = getCardEl();
		if (cardEl) cardEl.style.setProperty("--hovered", "1");
	}

	function handlePointerLeave() {
		settleToCenter();
	}

	function handleAnimationEnd(e) {
		if (e.animationName === "passportReveal") {
			hasEntered = true;
			applyTransientClasses();
		}
	}

	// Initial mount
	const initialSkin = resolveSkin(props, shuffleSeed);
	patchInPlace(initialSkin);
	void requestStampBook();

	if (reducedMotion) {
		hasEntered = true;
		applyTransientClasses();
	} else {
		enterTimer = setTimeout(() => {
			if (!destroyed) {
				hasEntered = true;
				applyTransientClasses();
			}
		}, ENTER_SETTLE_MS);
	}

	host.addEventListener("click", handleClick);
	host.addEventListener("keydown", handleKeydown);
	host.addEventListener("change", handleChange);
	host.addEventListener("pointermove", handlePointerMove);
	host.addEventListener("pointerenter", handlePointerEnter);
	host.addEventListener("pointerleave", handlePointerLeave);
	host.addEventListener("animationend", handleAnimationEnd);

	return {
		update(nextProps = {}) {
			if (destroyed) return;
			const prevPreview = Boolean(props.isPreview);
			const prevDisabled = isStampBookDisabled();
			props = { ...props, ...nextProps };
			const nextSeed = resolveCardSeed(props);
			const nextStampSig = computeStampSig(props);
			const seedOrModeChanged =
				nextSeed !== lastIdentitySeed ||
				Boolean(props.isPreview) !== prevPreview ||
				isStampBookDisabled() !== prevDisabled;
			if (seedOrModeChanged) {
				lastIdentitySeed = nextSeed;
				shuffleSeed = 0;
				syncedStamps = [];
				syncedStampKey = "";
				if (props.isPreview) {
					flipped = "front";
					pairing = false;
					clearPairPanel();
				}
			}
			if (seedOrModeChanged || nextStampSig !== lastStampSig) {
				const prevPhrase = lastStampSig.split("|")[0];
				lastStampSig = nextStampSig;
				if (prevPhrase !== (props.identity?.phrase || "")) {
					syncedStamps = [];
					syncedStampKey = "";
				}
				void requestStampBook();
			}
			if (typeof nextProps.avatarUri === "string") {
				resolvedAvatarUri = nextProps.avatarUri;
			}
			const nextSkin = resolveSkin(props, shuffleSeed);
			patchInPlace(nextSkin);
		},
		flip,
		shuffleSkin,
		setCopied,
		getCardEl,
		destroy() {
			destroyed = true;
			cancelStampRequest();
			if (syncedStampKey) {
				STAMPBOOK_CACHE.delete(syncedStampKey);
				syncedStampKey = "";
			}
			if (rafId !== null && typeof cancelAnimationFrame === "function") {
				cancelAnimationFrame(rafId);
				rafId = null;
			}
			if (enterTimer) clearTimeout(enterTimer);
			if (squishTimer) clearTimeout(squishTimer);
			if (copyTimer) clearTimeout(copyTimer);
			host.removeEventListener("click", handleClick);
			host.removeEventListener("keydown", handleKeydown);
			host.removeEventListener("change", handleChange);
			host.removeEventListener("pointermove", handlePointerMove);
			host.removeEventListener("pointerenter", handlePointerEnter);
			host.removeEventListener("pointerleave", handlePointerLeave);
			host.removeEventListener("animationend", handleAnimationEnd);
		},
	};
}

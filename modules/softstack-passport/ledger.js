// ═══════════════════════════════════════════════════════════════════════════
// SoftStack Passport — Web Crypto Edge Stamp Ledger client (`ledger.js`)
// ═══════════════════════════════════════════════════════════════════════════
// Pure Web Crypto (`crypto.subtle`), zero Node/Deno/framework dependencies.
// Runs identically in Node 20+, Deno, Supabase Edge, and Cloudflare Workers.
// Intentionally NOT re-exported from `index.js` so browser bundles never pull it.

import { normalizeStamps } from "./stamps.js";

export const DEFAULT_LEDGER_URL = "https://passport-stamps.pibulus.workers.dev";
export const LEDGER_TIMEOUT_MS = 1500;
export const LEDGER_NAMESPACE = "softstack-stamp-ledger:";

const DISABLED_VALUES = new Set(["off", "none", "false", "0", "disabled"]);
const encoder = new TextEncoder();

function toHex(buffer) {
	return Array.from(new Uint8Array(buffer), (b) =>
		b.toString(16).padStart(2, "0"),
	).join("");
}

/**
 * Constant-time hex string equality (portable across Workers, Deno, Node).
 */
export function timingSafeEqualHex(a, b) {
	if (typeof a !== "string" || typeof b !== "string") return false;
	if (a.length !== b.length || a.length === 0) return false;
	let mismatch = 0;
	for (let i = 0; i < a.length; i++) {
		mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
	}
	return mismatch === 0;
}

async function hmacSha256Hex(secret, message) {
	const key = await globalThis.crypto.subtle.importKey(
		"raw",
		encoder.encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const sig = await globalThis.crypto.subtle.sign(
		"HMAC",
		key,
		encoder.encode(message),
	);
	return toHex(sig);
}

/**
 * Derive the 64-char hex Edge Stamp Ledger ID from a server `codeHash` and
 * `SOFTSTACK_PASSPORT_SECRET`. Byte-identical across Node, Deno, and Workers.
 */
export async function stampLedgerIdForCodeHash(codeHash, secret) {
	const cleanHash = String(codeHash ?? "").trim().toLowerCase();
	const cleanSecret = String(secret ?? "").trim();
	if (!cleanHash || cleanSecret.length < 32) return "";
	return hmacSha256Hex(cleanSecret, `${LEDGER_NAMESPACE}${cleanHash}`);
}

/**
 * HMAC-SHA256 signature for `passport-stamps` worker requests.
 * Shared verbatim between the Cloudflare Worker verifier and all fleet clients.
 */
export async function signLedgerRequest(
	secret,
	method,
	pathname,
	timestamp,
	rawBody = "",
) {
	const payload = `${String(method).toUpperCase()}\n${pathname}\n${timestamp}\n${rawBody}`;
	return hmacSha256Hex(secret, payload);
}

export function resolveLedgerBaseUrl({
	baseUrl,
	envUrl = "",
	isDisabled = false,
} = {}) {
	if (typeof baseUrl === "string") {
		const clean = baseUrl.trim();
		if (!clean || DISABLED_VALUES.has(clean.toLowerCase())) return "";
		return clean.replace(/\/+$/, "");
	}
	const configured = String(envUrl ?? "").trim();
	if (configured) {
		if (DISABLED_VALUES.has(configured.toLowerCase())) return "";
		return configured.replace(/\/+$/, "");
	}
	if (isDisabled) return "";
	return DEFAULT_LEDGER_URL;
}

/**
 * Build a strictly fail-open server client for one SoftStack app.
 *
 * @param {object} config
 * @param {string} config.app               Canonical app slug (e.g. "ziplist", "qrbuddy")
 * @param {() => string} config.getSecret   Returns SOFTSTACK_PASSPORT_SECRET (>= 32 chars)
 * @param {() => string} [config.getEnvUrl] Optional PASSPORT_STAMPS_URL override reader
 * @param {() => boolean} [config.isDisabled] Returns true in memory/unit-test sandboxes
 */
export function createStampLedgerClient({
	app,
	getSecret,
	getEnvUrl = () => "",
	isDisabled = () => false,
}) {
	async function callLedger({
		method,
		pathname,
		body,
		secret,
		baseUrl,
		fetchImpl = fetch,
	}) {
		const resolvedBase = resolveLedgerBaseUrl({
			baseUrl,
			envUrl: getEnvUrl(),
			isDisabled: Boolean(isDisabled()),
		});
		if (!resolvedBase || !secret || secret.length < 32) return null;

		const rawBody = body !== undefined ? JSON.stringify(body) : "";
		const ts = String(Date.now());
		const sig = await signLedgerRequest(secret, method, pathname, ts, rawBody);

		const signal =
			typeof AbortSignal !== "undefined" &&
			typeof AbortSignal.timeout === "function"
				? AbortSignal.timeout(LEDGER_TIMEOUT_MS)
				: undefined;

		try {
			const res = await fetchImpl(`${resolvedBase}${pathname}`, {
				method,
				headers: {
					"x-passport-ts": ts,
					"x-passport-sig": sig,
					...(rawBody ? { "Content-Type": "application/json" } : {}),
				},
				...(rawBody ? { body: rawBody } : {}),
				...(signal ? { signal } : {}),
			});
			if (!res.ok) return null;
			const data = await res.json().catch(() => null);
			if (data?.revokeOk === false) {
				console.warn(
					`[StampLedger:${app}] Destination stamp moved but source revoke is pending reconciliation.`,
				);
			}
			if (!Array.isArray(data?.stamps)) return null;
			return {
				stamps: data.stamps,
				revokeOk: data.revokeOk !== false,
				pendingMoves: Array.isArray(data?.pendingMoves) ? data.pendingMoves : [],
			};
		} catch {
			return null;
		}
	}

	function resolveSecret(override) {
		if (typeof override === "string" && override.trim()) return override.trim();
		try {
			return String(getSecret() ?? "").trim();
		} catch {
			return "";
		}
	}

	async function grant({
		codeHash,
		app: appOverride = app,
		fallbackStamps = [],
		secret,
		baseUrl,
		fetchImpl = fetch,
	} = {}) {
		const fallback = normalizeStamps([...fallbackStamps, appOverride], appOverride);
		if (!codeHash) return fallback;
		const signingSecret = resolveSecret(secret);
		const ledgerId = await stampLedgerIdForCodeHash(codeHash, signingSecret);
		if (!ledgerId) return fallback;

		const result = await callLedger({
			method: "POST",
			pathname: `/v1/stamps/${ledgerId}/grant`,
			body: { app: appOverride },
			secret: signingSecret,
			baseUrl,
			fetchImpl,
		});
		return normalizeStamps(result?.stamps || fallback, appOverride);
	}

	/**
	 * Move a stamp and report reconciliation completion separately from the
	 * entitlement stamps. `pending` means the destination stamp is recorded
	 * (or fallback entitlement preserved) while the source revoke is still
	 * outstanding; retry later / rely on the worker's durable reconciliation.
	 */
	async function moveDetailed({
		fromCodeHash,
		toCodeHash,
		app: appOverride = app,
		fallbackStamps = [],
		secret,
		baseUrl,
		fetchImpl = fetch,
	} = {}) {
		const fallback = normalizeStamps([...fallbackStamps, appOverride], appOverride);
		const pendingResult = (pendingMoves = []) => ({
			stamps: fallback,
			completed: false,
			pending: true,
			pendingMoves,
		});
		if (!toCodeHash) return pendingResult();
		const signingSecret = resolveSecret(secret);
		const toId = await stampLedgerIdForCodeHash(toCodeHash, signingSecret);
		if (!toId) return pendingResult();
		const fromId =
			fromCodeHash && fromCodeHash !== toCodeHash
				? await stampLedgerIdForCodeHash(fromCodeHash, signingSecret)
				: "";

		const result = await callLedger({
			method: "POST",
			pathname: `/v1/stamps/${toId}/move`,
			body: { app: appOverride, ...(fromId ? { fromId } : {}) },
			secret: signingSecret,
			baseUrl,
			fetchImpl,
		});
		if (!result) return pendingResult();
		const pending = !result.revokeOk || result.pendingMoves.length > 0;
		return {
			stamps: normalizeStamps(result.stamps, appOverride),
			completed: !pending,
			pending,
			pendingMoves: result.pendingMoves,
		};
	}

	async function move(options = {}) {
		const { stamps } = await moveDetailed(options);
		return stamps;
	}

	async function read({
		codeHash,
		app: appOverride = app,
		secret,
		baseUrl,
		fetchImpl = fetch,
	} = {}) {
		// Uses grant so pre-ledger holders automatically backfill on visit.
		return grant({ codeHash, app: appOverride, secret, baseUrl, fetchImpl });
	}

	return { grant, move, moveDetailed, read };
}

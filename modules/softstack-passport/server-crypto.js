// ═══════════════════════════════════════════════════════════════════════════
// SoftStack Passport — Web Crypto server primitives (`server-crypto.js`)
// ═══════════════════════════════════════════════════════════════════════════
// Pure Web Crypto (`crypto.subtle`), zero Node/Deno/framework dependencies.
// Wire-compatible byte-for-byte with Node `node:crypto` implementations across
// SvelteKit (Netlify/CHONK), Deno Fresh, Supabase Edge, and Cloudflare Workers.
// Intentionally NOT re-exported from `index.js` so browser bundles never pull it.

import {
	codeInput,
	formatCode,
	kdfInput,
	PASSKEY_INDEX_ITERATIONS,
	passkeyIndexSalt,
	phraseInput,
} from "./code.js";
import { parseFourWordPasskey, phraseFromHash } from "./identity.js";

export const SEAL_INFO_NAMESPACE = "softstack-checkout-phrase-seal-v1:";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const GCM_TAG_BYTES = 16;

function toHex(buffer) {
	return Array.from(new Uint8Array(buffer), (b) =>
		b.toString(16).padStart(2, "0"),
	).join("");
}

function bytesToBase64Url(bytes) {
	let binary = "";
	for (let i = 0; i < bytes.length; i++) {
		binary += String.fromCharCode(bytes[i]);
	}
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(value) {
	const normalized = String(value ?? "")
		.replace(/-/g, "+")
		.replace(/_/g, "/");
	const padLen = (4 - (normalized.length % 4)) % 4;
	const binary = atob(normalized + "=".repeat(padLen));
	const out = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) {
		out[i] = binary.charCodeAt(i);
	}
	return out;
}

export async function hmacSha256Hex(value, secret) {
	const cleanSecret = String(secret ?? "").trim();
	const key = await globalThis.crypto.subtle.importKey(
		"raw",
		encoder.encode(cleanSecret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const sig = await globalThis.crypto.subtle.sign(
		"HMAC",
		key,
		encoder.encode(String(value ?? "")),
	);
	return toHex(sig);
}

export async function sha256Hex(value) {
	const digest = await globalThis.crypto.subtle.digest(
		"SHA-256",
		encoder.encode(String(value ?? "")),
	);
	return toHex(digest);
}

/** Deterministic seed -> 4-word SoftStack passkey phrase. */
export async function derivePasskeyPhraseFromSeed(seed, secret) {
	const parsed = parseFourWordPasskey(seed);
	if (parsed) return parsed.phrase;
	const hex = await hmacSha256Hex(phraseInput(seed), secret);
	return phraseFromHash(hex);
}

/** Deterministic 4-word phrase (or seed) -> internal SS-XXXX-XXXX-XXXX code. */
export async function deriveLicenseCodeFromPhrase(phraseOrSeed, secret) {
	const phrase = await derivePasskeyPhraseFromSeed(phraseOrSeed, secret);
	const hex = await hmacSha256Hex(codeInput(phrase), secret);
	return formatCode(hex.slice(0, 12));
}

/** PBKDF2-SHA256 (100k iterations) passkey hash for indexing & lockouts. */
export async function hashPasskeyPhraseAsync(phrase, secret) {
	const parsed = parseFourWordPasskey(phrase);
	const cleanSecret = String(secret ?? "").trim();
	if (!parsed || cleanSecret.length < 32) return "";
	const keyMaterial = await globalThis.crypto.subtle.importKey(
		"raw",
		encoder.encode(kdfInput(parsed.phrase)),
		"PBKDF2",
		false,
		["deriveBits"],
	);
	const bits = await globalThis.crypto.subtle.deriveBits(
		{
			name: "PBKDF2",
			salt: encoder.encode(passkeyIndexSalt(cleanSecret)),
			iterations: PASSKEY_INDEX_ITERATIONS,
			hash: "SHA-256",
		},
		keyMaterial,
		256,
	);
	return toHex(bits);
}

/** Standard HMAC-SHA256 hash of a normalized license code (e.g. `SS-...`). */
export async function hashCodeAsync(code, secret) {
	const normalized = String(code ?? "").trim().toUpperCase();
	if (!normalized) return "";
	return hmacSha256Hex(normalized, secret);
}

async function importSealKey(secret, usages) {
	const keyBytes = await globalThis.crypto.subtle.digest(
		"SHA-256",
		encoder.encode(`${SEAL_INFO_NAMESPACE}${secret}`),
	);
	return globalThis.crypto.subtle.importKey(
		"raw",
		keyBytes,
		{ name: "AES-GCM" },
		false,
		usages,
	);
}

/**
 * Seal a target 4-word passkey with AES-256-GCM so pending checkout records
 * never persist plaintext E2EE passkeys at rest.
 * Wire format `{ v: 1, iv, tag, ct }` matches Node `crypto.createCipheriv` verbatim.
 */
export async function sealCheckoutPhraseAsync(phrase, secret) {
	const parsed = parseFourWordPasskey(phrase);
	const cleanSecret = String(secret ?? "").trim();
	if (!parsed || cleanSecret.length < 32) return null;

	const key = await importSealKey(cleanSecret, ["encrypt"]);
	const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
	const encrypted = new Uint8Array(
		await globalThis.crypto.subtle.encrypt(
			{ name: "AES-GCM", iv, tagLength: GCM_TAG_BYTES * 8 },
			key,
			encoder.encode(parsed.phrase),
		),
	);
	if (encrypted.length < GCM_TAG_BYTES) return null;

	const ct = encrypted.slice(0, encrypted.length - GCM_TAG_BYTES);
	const tag = encrypted.slice(encrypted.length - GCM_TAG_BYTES);
	return {
		v: 1,
		iv: bytesToBase64Url(iv),
		tag: bytesToBase64Url(tag),
		ct: bytesToBase64Url(ct),
	};
}

/**
 * Unseal a `{ v: 1, iv, tag, ct }` checkout passkey envelope.
 * Returns the canonical 4-word passkey or `""` on any tamper / wrong secret.
 */
export async function openCheckoutPhraseAsync(sealed, secret) {
	const cleanSecret = String(secret ?? "").trim();
	if (
		!sealed ||
		typeof sealed !== "object" ||
		sealed.v !== 1 ||
		typeof sealed.iv !== "string" ||
		typeof sealed.tag !== "string" ||
		typeof sealed.ct !== "string" ||
		sealed.iv.length > 32 ||
		sealed.tag.length > 64 ||
		sealed.ct.length > 512 ||
		cleanSecret.length < 32
	) {
		return "";
	}
	try {
		const iv = base64UrlToBytes(sealed.iv);
		const tag = base64UrlToBytes(sealed.tag);
		const ct = base64UrlToBytes(sealed.ct);
		if (iv.length !== 12 || tag.length !== GCM_TAG_BYTES) return "";

		const combined = new Uint8Array(ct.length + tag.length);
		combined.set(ct, 0);
		combined.set(tag, ct.length);

		const key = await importSealKey(cleanSecret, ["decrypt"]);
		const plainBytes = await globalThis.crypto.subtle.decrypt(
			{ name: "AES-GCM", iv, tagLength: GCM_TAG_BYTES * 8 },
			key,
			combined,
		);
		const plain = decoder.decode(plainBytes);
		return parseFourWordPasskey(plain)?.phrase || "";
	} catch {
		return "";
	}
}

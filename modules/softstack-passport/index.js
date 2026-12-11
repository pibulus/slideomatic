// SoftStack Passport v2 — canonical module.
// Vendored into fleet apps; test vectors live in test-vectors.json;
// scripts/check.mjs verifies file hashes and wrapper parity across every app.

export * from "./code.js";
export * from "./identity.js";
export * from "./palettes.js";
export * from "./skins.js";
export * from "./stamps.js";
export * from "./card.html.js";
export * from "./controller.js";
// `avatar.js` is intentionally not re-exported: it pulls `@dicebear/*`, and
// server-side callers of this index (edge functions, token verifiers) do not
// need DiceBear. Card wrappers and email PNG generators import `avatar.js` directly.

// SoftStack Passport v2 — canonical module.
// Vendored into fleet apps; test vectors live in test-vectors.json;
// scripts/check.mjs verifies file hashes and wrapper parity across every app.

export * from "./code.js";
export * from "./identity.js";
export * from "./passkey-input.js";
export * from "./palettes.js";
export * from "./skins.js";
export * from "./stamps.js";
export * from "./card.html.js";
export * from "./controller.js";
// `avatar.js`, `ledger.js`, and `server-crypto.js` are intentionally NOT
// re-exported here: `avatar.js` pulls `@dicebear/*` (keeps initial client
// bundles and server verifiers light), while `ledger.js` and `server-crypto.js`
// are server-only Web Crypto modules. Import them directly where needed.

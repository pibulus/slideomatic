# SoftStack Passport v2

One canonical Passport across the SoftStack fleet. One 4-word passkey mints the exact same person, DiceBear face, palette, and holofoil card in every app and every emailed PNG — online or offline, free or paid.

---

## The Four Non-Negotiable Laws

1. **The 4-Word Passkey IS the Passport.**
   - 4 words from the curated 4,096-word bank (`4096⁴ = 281 trillion` combos = 48 bits + 100k PBKDF2 + 5-miss lockout).
   - **Zero `SS-`, `TT-`, `ZL-`, or `DS-` codes anywhere in the UI** — never on the card front, never on the card back, never in modals or emails. Internal server/JWT `sub` IDs derived from the 4 words stay strictly invisible under the hood.
2. **Phrase-First Identity (`cardSeedFor(phrase) === getSyncRoomId(phrase)`).**
   - Animal moniker, DiceBear face, palette, and holofoil skin derive **purely from `getSyncRoomId(phrase)`** (`deriveHexHash(normalizedPhrase)`).
   - **`cardSeed` is strictly decoupled from `vaultSeed`:** each app's storage arm keeps its own storage/encryption key derivation without colliding with visual identity.
3. **One Single-Mode Card — Zero Legacy Props.**
   - Preview (`isPreview: true`, meaning **no owned 4-word phrase yet**): front-only holo specimen using canonical `PREVIEW_PHRASE` / `PREVIEW_SEED`. **Zero QR code, zero flip button.**
   - Unlocked (`isPreview: false`): two-faced 3D flippable card:
     - **Front:** Arcade craft (metallic EMV gold chip, diagonal security hatch, subtle foil seal, larger avatar), plain 4-word passkey right on front (tap to copy), minted-on-card `termLabel` / `statusLabel`, and bottom-right `QR ↻` (`≥44×44px`) flip pill.
     - **Back:** Dark charcoal ink plate with magnetic stripe, barcode hairline, scannable pairing QR on warm `#fffef7` quiet-zone tile, plain 4-word passkey, and shared bottom row with **earned-only inline-SVG mascot Visa Stamps** (`stamps.js`) + `Front ↻`.
   - Legacy `revealed`, `showQr`, `face`, masked dots, and ghost-seal modes are deleted.
4. **Enforce Wrappers & Pixels — Never Trust File Hashes Alone.**
   - `scripts/vendor.mjs` vendors all 12 canonical files + `manifest.json` and updates `EXPECTED_MANIFEST_SHA256` (failing loud on missing pin files).
   - `scripts/check.mjs` verifies manifest SHA-256 parity AND runs static wrapper/modal grep-bans against legacy props, hardcoded public-URL QR fallbacks, `:global(.passport-*)` layout overrides, `PREVIEW_VAULT_HASH`, `deriveLegacyPhrase`, and `SS-` UI leaks.

---

## Canonical Files

| File | Role |
|---|---|
| `identity.js` | 4,096-word bank, `cardSeedFor()`, `PREVIEW_PHRASE`, `PREVIEW_SEED`, `generateMemberIdentity()` |
| `code.js` | Internal server/JWT `SS-` derivation & PBKDF2 helpers ONLY (never rendered on UI) |
| `palettes.js` | Flexoki-warm pastel palettes |
| `skins.js` | Modular holo / frame / texture / type / avatar axes |
| `stamps.js` | Canonical inline-SVG mascot Visa Stamps (`ziplist`, `talktype`, `qrbuddy`, `promapper`, `daysay`, `drshrink`, `arcade`) — earned-only |
| `avatar.js` | DiceBear + custom avatar upload/compress (imported directly by wrappers, excluded from `index.js` so server callers stay lean) |
| `card.html.js` | Pure single-mode markup builder (`renderMembershipCard`, `cardStyleFor`) |
| `card.css` | Self-contained stylesheet (Arcade craft, Safari-safe 3D flip, canonical `<=430px` budget) |
| `controller.js` | Framework-safe `mountPassportCard(host, props, callbacks)` → `{ update, flip, shuffleSkin, setCopied, getCardEl, destroy }` |
| `index.js` | Barrel export (everything except `avatar.js`) |
| `test-vectors.json` | Pinned Phrase-First vectors (`Misty Ibis` / `Spearmint`), preview specimen (`Pastel Gecko`), and 43-char longest-phrase stress vector (`Tidy Meerkat`) |
| `manifest.json` | SHA-256 of every canonical file above |

---

## Fleet Consumers

### Card-Rendering Apps
- **Wave A (Active v2):** `talktype`, `ziplist`
- **Wave B (Scheduled):** `qrbuddy`, `promapper`, `daysay`, `drshrink`, `arcade` (CHONK `pibulus-os`)

### Token-Only / Entitlement Consumers (No Card UI)
- **Slideomatic** & **StageType** — consume signed SoftStack Passport JWT claims / route allowlists only; do not render the physical card.

---

## Commands

```bash
# Vendor into Wave A apps (leaves Wave B repos untouched):
node scripts/vendor.mjs --apps=talktype,ziplist

# Verify hash parity + wrapper/modal grep-bans for Wave A:
node scripts/check.mjs --apps=talktype,ziplist

# Full Wave A audit (check.mjs + TalkType & ZipList suites):
node scripts/audit.mjs --apps=talktype,ziplist

# Full fleet (once Wave B is migrated):
node scripts/vendor.mjs && node scripts/audit.mjs
```

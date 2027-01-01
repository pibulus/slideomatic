# SoftStack Passport v2

One canonical Passport across the SoftStack fleet. One 4-word passkey mints the exact same person, DiceBear face, palette, holofoil card, and cross-app Visa Stamp book in every app and every emailed PNG — online or offline, free or paid.

---

## The Five Non-Negotiable Laws

1. **The 4-Word Passkey IS the Passport.**
   - 4 words from the curated 4,096-word bank (`4096⁴ = 281 trillion` combos = 48 bits + 100k PBKDF2). Five-miss lockout is a per-operation paid-redemption policy implemented by TalkType, ZipList, ProMapper and QRBuddy license stores; DrShrink uses a request budget and free vault operations are different — it is not a universal canon guarantee.
   - **Zero `SS-`, `TT-`, `ZL-`, or `DS-` codes anywhere in the UI** — never on the card front, never on the card back, never in modals or emails. Internal server/JWT `sub` IDs derived from the 4 words stay strictly invisible under the hood.
2. **Phrase-First Identity (`cardSeedFor(phrase) === getSyncRoomId(phrase)`).**
   - Animal moniker, DiceBear face, palette, and holofoil skin derive **purely from `getSyncRoomId(phrase)`** (`deriveHexHash(normalizedPhrase)`).
   - **`cardSeed` is strictly decoupled from `vaultSeed`:** each app's storage arm keeps its own storage/encryption key derivation without colliding with visual identity.
3. **Cross-Fleet `codeHash` & Stamp Ledger Parity.**
   - Every server and Worker MUST derive the internal `codeHash` identically using `hashCodeAsync(code, secret)` (`HMAC-SHA256(secret, normalizedCode)`, minimum 32-char `SOFTSTACK_PASSPORT_SECRET`) — **never** bare SHA-256.
   - The Edge Stamp Ledger shard ID is `HMAC-SHA256(secret, "softstack-stamp-ledger:" + codeHash)` (`stampLedgerIdForCodeHash`), so paid backends (`ledger.js`), free vault apps, and the `madebypablo.app` showcase all converge on the exact same stamp book.
4. **One Single-Mode Card — Zero Legacy Props (v2.1 collectible split).**
   - Preview (`isPreview: true`, meaning **no owned 4-word phrase yet**): front-only holo specimen using canonical `PREVIEW_PHRASE` / `PREVIEW_SEED`, meta **"Sample card · Shuffle look"**. **Zero QR code, zero flip button, zero key material.**
   - Unlocked (`isPreview: false`): two-faced 3D flippable card + deliberate **Pair device** sheet:
     - **Front (safe to photograph):** Arcade craft (metallic EMV gold chip, diagonal security hatch, subtle foil seal, larger avatar), name, current app + sync state (`termLabel` / `statusLabel`), `Stamps ↻` and `Pair device` actions. Never prints the four words or QR.
     - **Back (safe to photograph):** Dark obsidian plate with magnetic stripe, barcode hairline, and the **earned-only inline-SVG mascot Visa Stamps** (`stamps.js`) across the whole back + `Front ↻`. The first earned stamp lands slightly crooked. Never prints the four words or QR.
     - **Pair device (`[data-passport-pair-toggle]`):** controller-opened sheet that injects the scannable pairing QR + plain four words on demand (tap to copy) with "Same key, separate collections. Keep these words private."; Close / Escape / backdrop closes back to the card and clears the secret nodes. Static card HTML carries zero phrase/QR.
   - Legacy `revealed`, `showQr`, `face`, masked dots, and ghost-seal modes are deleted.
5. **Enforce Wrappers & Pixels — Never Trust File Hashes Alone.**
   - `scripts/vendor.mjs` vendors all 15 canonical files + `manifest.json`, syncs `passport-card.css` where configured, and updates `EXPECTED_MANIFEST_SHA256` (failing loud on missing pin files).
   - `scripts/check.mjs` verifies manifest SHA-256 parity across all 7 registered apps AND runs static wrapper/modal grep-bans against legacy props, hardcoded public-URL QR fallbacks, `:global(.passport-*)` layout overrides, `PREVIEW_VAULT_HASH`, `deriveLegacyPhrase`, and `SS-` UI leaks.

---

## Canonical Files (15 + `manifest.json`)

| File | Role |
|---|---|
| `identity.js` | 4,096-word bank, `cardSeedFor()`, `PREVIEW_PHRASE`, `PREVIEW_SEED`, `generateMemberIdentity()` |
| `code.js` | Internal server/JWT `SS-` derivation & PBKDF2 helpers ONLY (never rendered on UI) |
| `palettes.js` | Flexoki-warm pastel palettes |
| `skins.js` | Modular holo / frame / texture / type / avatar axes |
| `stamps.js` | Canonical inline-SVG mascot Visa Stamps (`ziplist`, `talktype`, `qrbuddy`, `promapper`, `daysay`, `drshrink`, `slideomatic`, `arcade`) — earned-only |
| `avatar.js` | DiceBear + custom avatar upload/compress (imported directly by wrappers, excluded from `index.js` so server callers stay lean) |
| `card.html.js` | Pure single-mode markup builder (`renderMembershipCard`, `renderPassportChip`, `cardStyleFor`) |
| `card.css` | Self-contained stylesheet (Arcade craft, Safari-safe 3D flip, canonical `<=430px` budget, `.passport-chip`) |
| `controller.js` | Framework-safe `mountPassportCard(host, props, callbacks)` → `{ update, flip, shuffleSkin, setCopied, getCardEl, destroy }`, deliberate Pair device open/close (Escape/Close/backdrop; injects QR + four words on open, clears on close), plus opt-in Stamp Book sync via explicit allow-listed `stampBookUrl` — public phrase-ledger URLs are blocked and default sync is off (`isPublicPhraseLedgerUrl`) |
| `passkey-input.js` | Shared 4-word input formatter (`applyPasskeyInputEvent`, `normalizePasskeySubmit`) with live hyphenation, paste cleanup, and 4-word cap |
| `server-crypto.js` | Web Crypto HMAC-SHA256 `hashCodeAsync`, `hashPasskeyPhraseAsync`, `deriveLicenseCodeFromPhrase`, and AES-256-GCM `sealCheckoutPhraseAsync` / `openCheckoutPhraseAsync` for Bring Your 4 Words |
| `ledger.js` | Edge Stamp Ledger client (`stampLedgerIdForCodeHash`, `grantPassportStamp`, `movePassportStamp` / `movePassportStampDetailed` with `{ stamps, completed, pending }`, `readPassportStamps`) with HMAC-signed requests and 1.5s fail-open timeout |
| `index.js` | Barrel export (everything except `avatar.js`, `server-crypto.js`, and `ledger.js`) |
| `test-vectors.json` | Pinned Phrase-First vectors (`Misty Ibis` / `Spearmint`), preview specimen (`Pastel Gecko`), and 43-char longest-phrase stress vector (`Tidy Meerkat`) |
| `README.md` | This specification |
| `manifest.json` | SHA-256 of every canonical file above |

---

## Passport Unification & Edge Stamp Ledger

One Passport travels seamlessly across every app in the fleet:

- **Bring Your 4 Words (New Purchase):** Paid apps accept an optional existing 4-word passkey at checkout, seal it with `sealCheckoutPhraseAsync` (AES-256-GCM, 32+ char secret) into the pending checkout, and mint the paid pass under those exact 4 words on Square webhook completion. Decrypt failure fails closed (`conflict`), never silently minting random words.
- **Unify Apps (Rekey Existing Pass):** Paid apps expose atomic rekey endpoints (`POST /api/passport/rekey`, `POST /api/supporter/rekey`, `rekey-passport`) that move entitlements to another SoftStack app's 4 words, retire the old words/tokens, and call `movePassportStamp` on the Edge Stamp Ledger. Free vault apps (`daysay`, `slideomatic`) migrate encrypted vaults and clear tombstones locally; move notifications never send recovery words to the public stamp bridge.
- **Edge Stamp Ledger (`worker/` → `https://passport-stamps.pibulus.workers.dev`):**
  - **Signed backend routes:** `POST /v1/stamps/{id}/grant` (body `{ app }` or `{ apps: [...] }`), `POST /v1/stamps/{id}/move` (body `{ app, fromId? }`), `GET /v1/stamps/{id}` (HMAC-SHA256 authenticated with `SOFTSTACK_PASSPORT_SECRET`, ±5m/60s skew window; `{id}` is the 64-hex ledger id from `stampLedgerIdForCodeHash`). There is no list endpoint: the client's `read()` calls `grant` to backfill pre-ledger holders, so it is a read-with-backfill, not a pure list.
  - **Move reconciliation:** A move grants the destination first, then revokes the source. If the source revoke fails, the destination shard durably records the pending move and returns `revokeOk: false` + `pendingMoves`; any later signed touch of that destination retries the revoke and clears it. `movePassportStamp` keeps its legacy stamp-array return; `movePassportStampDetailed` returns `{ stamps, completed, pending, pendingMoves }` so entitlement success stays separate from stamp convergence.
  - **Build proof:** `GET /version.json` and the `X-Passport-Build` health header report the `BUILD_COMMIT` var set at deploy time.
  - **Origin-gated public bridge (`POST /v1/public/stamps`):** Serves client-only free apps (`daysay.app`, `slideomatic.app`, `arcade`) and `madebypablo.app` without exposing the shared secret. Enforces strict fleet `Origin` allowlist, per-IP rate limiting (60/15m), 512-byte body cap, and origin-bound free self-stamping (`daysay`, `slideomatic`, `arcade` only — paid stamps are strictly read-only on this endpoint).

---

## Fleet Consumers

### Registered Vendored Apps (7 Active v2)
- **Paid Supporter Apps:** `talktype`, `ziplist`, `dr_shrink`, `promapper`, `qrbuddy`
- **Free Vault Apps:** `daysay`, `slideomatic`

### Additional Fleet Consumers
- **`madebypablo.app`:** Public Passport showcase (`passport-showcase.js` + `passport-card.css`) — previews any 4-word passkey and displays its live cross-app Visa Stamps read-only via `/v1/public/stamps`.
- **`arcade` (CHONK `pibulus-os`):** Free stamp consumer.

---

## Commands

```bash
# Vendor all 15 canonical files + manifest.json across all 7 registered apps:
node scripts/vendor.mjs

# Vendor into a subset of apps:
node scripts/vendor.mjs --apps=talktype,ziplist

# Verify hash parity + 23 wrapper/modal grep-bans across the entire fleet:
node scripts/check.mjs

# Run distilled primitive + Worker unit tests:
node scripts/test-distilled.mjs && node --test worker/index.test.mjs

# Full fleet audit (check.mjs + app parity suites):
node scripts/audit.mjs
```

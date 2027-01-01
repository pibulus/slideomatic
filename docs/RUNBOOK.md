# Slide-o-Matic Operator Runbook

Current as of 2026-01-02. This is the single current runbook for development, verification and release. Older dated notes in `RELEASE_NOTES.md` and `archive/` are historical snapshots.

## What ships

- **Zero-build static app on Netlify:** `index.html` launcher, `deck.html` + `main.js` deck shell, `collections.html` public packs, `privacy.html` data map.
- **Local-first deck storage:** decks/preferences in `localStorage`; image bytes in browser IndexedDB (`slideomatic-local-assets`) keyed by SHA-256 content hash. Deck JSON stores compact `local-asset://<hash>` refs; rendering hydrates them in memory.
- **Portable `.sld` deck file:** `.sld` is a JSON container (slides, theme, title/custom-name flag, autolink rules including explicit `false`, notes). Use **Export .sld** in Share or Deck settings. Import via launcher file picker, drag-drop, launcher paste, or Import in Deck settings.
- **PDF export:** raster of **visible frames only** (multi-frame slides become `1.1`, `1.2`, … pages). Image preflight asks before a partial export; speaker notes and depth controls stay in `.sld`.
- **Hosted sharing:** `POST /.netlify/functions/share` stores records in Netlify Blobs (`shared-decks`) and externalized images in `deck-assets` with a content-hash index in `deck-asset-hashes`. Links live at `/s/:slug`; ordinary shares refresh to 90 days from each view (5-minute slack), permanent links require server-verified Passport privilege. Locked previews stay generic.
- **Deck-in-link fallback:** when functions are unavailable, Share encodes the deck in the URL fragment after `#data=` (decks in link are readable by anyone with the URL). Legacy `?data=` links still load. Inline images are omitted from the fallback.
- **Passport / Deck Vault:** optional encrypted sync to `https://vault.talktype.app/vault/slideomatic/<hash>`. Linking only enables Vault sync; paid share perks are not sold in this build. Recovery words stay local and are not sent to the public stamp ledger.
- **Service worker:** install fails if any critical shell asset fails; optional deck/media data may fail without poisoning the shell. It does not call `skipWaiting()` — the next launch activates the verified shell after old tabs close. Code fetches revalidate with `cache: 'no-cache'`; `.sld`/`.som`/`.deck` are supported.

## Commands

Run from the repo root with Node 22+ and installed dependencies:

```bash
npm run check     # validates decks/themes/templates/catalog/autolinks/SW assets/SEO portal
npm run lint      # ESLint (0 errors expected)
npm test          # node --test functions + tests/*.test.js + tests/*.test.mjs (includes Passport parity)
npm run smoke     # headless Chrome desktop + mobile smoke; expects the 2-card public collection fixture
```

Constrained environments without token-signing fixtures can run the filtered subset instead of `npm test`:

```bash
node --test --test-skip-pattern='[Pp]assport|[Tt]oken|HS256|[Pp]assword|[Oo]rigin|CORS|[Ss]anitize|[Ff]orwarded' netlify/functions/utils/*.test.js tests/*.test.js
node --test tests/passport-parity.test.mjs
```

All four gates must pass independently before release. `git status -sb` should be clean after checks; do not commit stamped `sw.js`/`version.json` changes from a local stamp run.

## Environment variables (names and ownership)

Secrets live in the Netlify project environment; fleet-managed apps use `~/.config/fleet/keys.env` → `apikey sync slideomatic` / `key-doctor`. `SLIDEOMATIC_GEMINI_KEY` is the provisioning alias; the runtime function reads `GEMINI_API_KEY`.

| Variable | Owner / purpose |
| --- | --- |
| `GEMINI_API_KEY` | Server-side house Gemini key for `/.netlify/functions/gemini` (raw REST, `x-goog-api-key`). Never expose to the browser or put `GOOGLE_API_KEY` in the environment. |
| `PEXELS_API_KEY`, `UNSPLASH_ACCESS_KEY` | Optional stock photo providers read by `/.netlify/functions/image-search`. |
| `SOFTSTACK_PASSPORT_SECRET` | Shared Passport verifier/ledger secret used by functions (`verifyPassportToken`). |
| `CLEANUP_ADMIN_TOKEN` | Optional bearer token for manual `cleanup-shares` invocations; scheduled calls are authorised by event headers. |
| `AI_DAILY_LIMIT_PER_IP` (60), `AI_DAILY_LIMIT_PASSPORT` (300), `AI_DAILY_LIMIT_GLOBAL` (2000) | Weighted UTC house budget units. Gemini image models cost 4 units; text/voice 1; stock search costs one unit per provider queried. |
| `AI_HOUSE_DISABLED` (also `AI_KILL_SWITCH` / `AI_HOUSE_KILL_SWITCH`) | Operator stop switch: `true`/`1` refuses house-funded AI work with HTTP 503 while personal-key callers continue. |
| `GEMINI_TIMEOUT_MS` (45000), `GEMINI_RETRY_DELAY_MS` (600), `IMAGE_SEARCH_TIMEOUT_MS` (15000) | Upstream deadlines and delay between the single safe 429/503 retry. |
| `SHARE_DAILY_LIMIT_PER_IP` (60), `UPLOAD_DAILY_LIMIT_PER_IP` (40) | Process-local daily creation/upload counters. Not a fleet-wide byte budget. |
| `CLEANUP_TIME_BUDGET_MS` (8000), `CLEANUP_MAX_PAGES` (4) | Bounded `cleanup-shares` sweep budget; resumable cursor checkpoint lives in the `cleanup-state` Blob store. |
| `NETLIFY_DEV` | Local Netlify dev only; enables local forwarded-IP handling. |
| `COMMIT_REF`, `STAMP_OUT`, `VERCEL_GIT_COMMIT_SHA` | Build stamp scripts (`stamp-sw-version.mjs`, `stamp-version.mjs`) writing `sw.js` CACHE_VERSION and `version.json`. |

House spend accounting uses one conditional-write ledger blob per UTC day (`spend-budgets/ledger-v1-YYYY-MM-DD`). If accounting cannot confirm a reservation, house requests fail closed with retryable HTTP 503; personal-key requests skip budgets after the origin check.

## Model allowlist

`netlify/functions/gemini.js` accepts only:

- `gemini-flash-latest` (text/voice/dictation default)
- `gemini-3.1-flash-image` (image/graph generation default)
- `gemini-flash-lite-latest`
- `gemini-2.5-flash-image`
- `gemini-2.5-flash-lite`
- `gemini-2.5-flash`

House requests clamp `candidateCount` to 1, `maxOutputTokens` to 8192 and numeric `thinkingBudget` to 2048. Upstream 429/503 receive one safe retry; thrown network/timeouts are never auto-replayed. Errors are typed/redacted (`UPSTREAM_NETWORK`, `UPSTREAM_TIMEOUT`, `RATE_LIMITED`, etc.).

## Data and Blob stores

- `shared-decks` — share records (`slides`, `theme`, `meta`, `assets`, optional `autolinks`, password hash/salt).
- `deck-assets` — image bytes with metadata (`hash`, `bytes`, `source`, `permanent`, `pendingPublication`, `leaseExpiresAt`, expiry).
- `deck-asset-hashes` — `hash:<contentHash>` → committed asset ID for bounded global dedupe.
- `spend-budgets` — daily weighted ledger; old day keys pruned by cleanup.
- `cleanup-state` — resumable sweep checkpoint.
- `cleanup-quarantine` — undatable share/asset records copied for review (never silently deleted).

Never run destructive cleanup against production outside the approved release workflow. Share publication uses staged asset leases, rolls back created assets on failed writes, finalizes after record commit, and cleanup checks live share references before deleting assets.

## Release checklist

1. `git status -sb` clean; run all four commands above; confirm the default suite includes `tests/passport-parity.test.mjs`.
2. Ensure Netlify build command `node scripts/stamp-sw-version.mjs && STAMP_OUT=version.json node scripts/stamp-version.mjs` receives the reviewed commit. Protected functions/edge/schedule: seven functions (`gemini`, `image-search`, `share`, `upload-asset`, `asset`, `delete-asset`, `cleanup-shares`), three edge entry points (`share-og`, `collection-og`, perimeter), daily cleanup schedule.
3. Confirm public artifact boundary: root publish excludes `.gitignore`/`.netlifyignore`/redirected docs, scripts, tests, functions, server modules, dotfiles, project state.
4. Deploy only through the approved Netlify lane; then verify stamps without using live share GET/writes or provider calls as probes:

```bash
base=https://slideomatic.app
curl -fsS "$base/version.json"
curl -fsS "$base/sw.js" | grep '^const CACHE_VERSION ='
git rev-parse --short=7 HEAD && git rev-parse --short=12 HEAD
for path in / /deck.html /collections /privacy.html /sw.js /version.json /robots.txt /sitemap.xml; do
  curl -fsSI "$base$path" | grep -Ei '^(HTTP/|content-type:|cache-control:|service-worker-allowed:|x-robots-tag:)'
done
for name in gemini image-search; do curl -sS -o /dev/null -w '%{http_code}\n' "$base/.netlify/functions/$name"; done
```

5. **Rollback:** on mismatched stamps, failed import, partial restore, disappearing image, privilege mismatch, runaway spend or mixed worker, halt promotion, preserve browser storage/Blob records/Vault versions, restore the last known-good deploy, verify stamps/functions/schedule, and test a returning installed profile plus a `.sld` import before reopening. Never advise clearing site data as recovery.

## Related docs

- `VOICE_TO_SLIDE.md` — voice/dictation behavior and privacy/cost wording.
- `LOCAL_TESTING.md` — local scenarios (dated; current commands above win).
- `SHARING_OPTIMIZATIONS.md` — share/asset design notes (dated; current lifecycle above wins).
- `KEYS.md` — key provisioning and rotation.
- `../privacy.html` — public data map.

# Slide-o-Matic Architecture

**Status:** Updated 2026-01-02 — current commands, release gates and env ownership live in [`RUNBOOK.md`](./RUNBOOK.md).
**Shape:** Zero-build vanilla ES modules, JSON decks, local-first storage (localStorage + IndexedDB image store), Netlify Functions/Blobs for hosted sharing, Passport Vault and AI proxies.

Slide-o-Matic is a browser-native slideshow builder. `main.js` boots the deck runtime, then delegates focused work to modules under `modules/`. The repo root is a static site; hosted sharing, asset serving, Passport/cleanup and AI proxies run as Netlify Functions with Blob storage.

---

## Entry Points

| Surface | Role |
| --- | --- |
| `index.html` | Public launcher, guide/blank entry, local deck shelf, JSON upload/paste, about modal. |
| `deck.html` + `main.js` | Presentation/runtime shell: load, render, edit, navigate, share, export, voice, and PWA behavior. |
| `collections.html` | Curated deck bundle surface using `deck-collections.json`, plus an optional gitignored `deck-collections.local.json` for private packs. |
| `privacy.html` | Public data map: local storage, Share publication, AI processors, Vault sync, counters/fonts, contact. |
| `branding/index.html` | Branded/static resource page. |
| `netlify/functions/*` | Hosted `/s/...` share records, staged Blob image assets, cleanup sweep, Gemini/image-search proxies, Passport verification, and optional-compat `?share=` loading. |

---

## Runtime Flow

1. `deck.html` loads CSS, modal/drawer shells, `main.js`, and vendor image compression.
2. `main.js` registers hooks with persistence, navigation, edit, theme, share, voice, and slide-action modules.
3. `deck-persistence.js` resolves the source:
   - `#deck=` local saved deck (hydrating `local-asset://` image refs from IndexedDB)
   - `#slides=guide`
   - `/s/:slug` / `?share=` hosted Netlify share record (managed images snapshotted locally)
   - `#data=` compressed deck-in-link fallback payload (legacy `?data=` still loads)
   - `?url=` sideloaded JSON
   - fallback `slides.json`
4. Slides are validated, rendered through `slide-rendering.js`, and activated by `navigation.js`.
5. User edits go through `edit-drawer.js` and `slide-actions.js`; local saves are written under `slideomatic_deck_overrides:*`, with pending field/JSON edits flushed synchronously before save/share/export/movement/pagehide.
6. Export/share paths use one portable deck serializer/parser (`deck-portable.js`) through `slide-actions.js` (`.sld`), `pdf-export.js` (visible frames raster PDF with image preflight) and `share-modal.js`/`share.js` (hosted or fragment fallback).

---

## Module Boundaries

| Module | Owns |
| --- | --- |
| `state.js` | Shared mutable runtime state and setters. |
| `dom-refs.js` | Cached references for slide root, HUD counters, and progress bar. |
| `navigation.js` | Slide activation, overview mode, HUD progress/counters, preloading. |
| `keyboard-nav.js` / `touch-nav.js` | Keyboard shortcuts and swipe/touch navigation. |
| `slide-rendering.js` | DOM construction for slide types, badges, graph/image hooks, slide ARIA labels. |
| `slide-actions.js` | Insert/replace/delete/reload/download deck operations. |
| `edit-drawer.js` | Main editor UI, debounced autosave with synchronous flush + retained invalid drafts, duplicate/delete, PDF export, dictation fields. |
| `edit-drawer-forms.js` | HTML builders for drawer sections and controls. |
| `deck-panel.js` | The drawer's Deck tab: body-weight preference, share/download/load/shuffle actions, AI key status. |
| `drawer-base.js` | Shared drawer lifecycle, focus trap, focus restore, `inert`/ARIA state. |
| `theme-manager.js` | Theme load/apply/save, token normalization, contrast helpers. |
| `theme-drawer.js` | Theme drawer/dropdown, random themes, AI theme prompts, saved theme library. |
| `share-modal.js` | Netlify hosted `/s/...` share links, fragment `#data=` deck-in-link fallback (legacy `?data=` supported), `.sld` backup action, server-confirmed expiry display. |
| `deck-portable.js` | One versioned portable deck serializer/parser preserving title/custom-name flag, autolinks (including explicit false), theme and notes. |
| `local-assets.js` | Content-addressed IndexedDB local image store, hydrate/capture/migrate helpers, portable export embedding, unresolved remote listing. |
| `share-password-modal.js` | Legacy locked-share prompt. |
| `voice-modes.js` | Gemini proxy plumbing, API key storage, voice-to-slide recording (V key), prompt dictation/transcription, measured audio byte cap, retained-take download. |
| `radio-dock.js` | Floating SomaFM dock (bottom-left pill + panel); hides with the HUD via the H key. |
| `cheat-codes.js` | Numeric cheat unlocks (`666`, `696969`) and AI starter deck console. |
| `image-render.js` | Slide images, placeholders, image preview modal, generated graph image rendering. |
| `image-upload.js` | Drop/paste/compress image pipeline that stores local bytes in IndexedDB (no automatic hosting upload). |
| `image-ai.js` | Gemini image search/generation decisions and graph visualization prompts. |
| `slide-image-ui.js` | Edit-drawer image list, alt fields, remove/replace/reorder/AI buttons. |
| `onboarding.js` / `settings-modal.js` / `speaker-notes.js` / `slide-index.js` | Focused modal/overlay features. |

---

## Data Model

Decks are JSON arrays or objects with `{ slides, theme, meta }`.

Common slide types:

- `title`
- `standard`
- `quote`
- `split`
- `grid`
- `pillars`
- `gallery`
- `image`
- `graph`
- `typeface`

Important data files:

- `slides.json` - tiny default deck.
- `guide.json` - v1 onboarding guide deck.
- `design-resources.json` / `demo-deck.json` - richer demo/reference decks.
- `theme.json`, `themes/*.json` - theme tokens.
- `catalog.json`, `deck-collections.json` - launcher and collection metadata. `deck-collections.local.json` (optional, gitignored) merges local-only packs into `/collections.html`.
- `autolinks.json` - optional phrase-to-link mappings.

See `SCHEMA_EXAMPLE.json` for a deck-format reference.

---

## Persistence, Sharing, Export

- **Autosave:** `localStorage` keys under `slideomatic_deck_overrides:*` with revision-checked save/conflict forks and damaged-save recovery (source untouched, verified backup, raw download). Compact images use `local-asset://<hash>` refs; bytes live in IndexedDB `slideomatic-local-assets`.
- **Last deck:** `slideomatic:last-deck`.
- **Saved themes:** localStorage theme library managed by `theme-manager.js`.
- **Hosted share:** `share-modal.js` posts portable slides/theme/title/autolinks to `netlify/functions/share.js`, which stages images under short leases, writes the share record create-only to Netlify Blobs (`shared-decks`), finalizes assets in `deck-assets` (hash index in `deck-asset-hashes`), and returns `/s/:slug`. Ordinary shares refresh to 90 days from each view (metadata/full view; 5-minute slack); expired records return 404 before sweep; asset renewal failures are flagged and retried. Daily `cleanup-shares` sweeps bounded pages with a resumable cursor, live-reference checks and quarantine.
- **Fallback share:** if functions are unavailable, `share-modal.js` compresses slides + theme into a `#data=` fragment URL (not sent in HTTP request lines; legacy `?data=` still loads); opening it creates a local `#deck=` copy. Inline images are replaced with placeholders and reported; `.sld` keeps full fidelity.
- **Local image durability:** adding/editing images never auto-uploads them. Hosted publication externalizes inline/managed images; shared local copies snapshot managed images into local IndexedDB; `.sld` export embeds local/managed bytes and lists unresolved remote links.
- **`.sld` export/import:** `.sld` is a JSON container (slides, theme, title/custom-name flag, autolink rules including explicit false, notes). Available from Deck settings, Share modal, launcher upload/drag-drop/paste, and Import. One portable serializer/parser is used across routes.
- **PDF export:** edit drawer uses `html2canvas` + `jsPDF` through `pdf-export.js`. Preflights required images, reports affected page labels, offers explicit partial export, and labels output as visible frames only (frames become separate pages; notes/depth stay in `.sld`).
- **Blob assets:** `upload-asset`, `asset`, and `delete-asset` endpoints remain available server-side (assets have immutable one-year cache headers). Client ingestion keeps media local; asset deletion is storage cleanup first and bounded cleanup never removes live-share references. DELETE REQUEST ACKS: client batches 25 IDs under 16 KB and clears only acknowledged IDs.

---

## AI + Voice

- All Gemini calls route through the server-side proxy (`netlify/functions/gemini.js`), which uses the shared app key (`GEMINI_API_KEY` env var) with atomic weighted UTC reservations in `spend-budgets`. Accounting failures fail closed (retryable 503); `AI_HOUSE_DISABLED`/`AI_KILL_SWITCH` pauses house-funded AI.
- A visitor's own key (Settings, stored in browser localStorage) is passed through the proxy as `userKey` and takes precedence — their quota, their bill. Direct requests use the `x-goog-api-key` header and only run on deliberately configured static hosting; the billing source is fixed for the call and ambiguous failures are never auto-replayed.
- Allowed models: `gemini-flash-latest`, `gemini-3.1-flash-image`, `gemini-flash-lite-latest`, `gemini-2.5-flash-image`, `gemini-2.5-flash-lite`, `gemini-2.5-flash`. Text/voice default is `gemini-flash-latest`; image/graph default is `gemini-3.1-flash-image`. House requests clamp output/thinking budgets. Upstream 429/503 retry once; thrown network/timeouts are not replayed and errors are typed/redacted.
- Stock photo search (`image-search.js`) uses configured `PEXELS_API_KEY`/`UNSPLASH_ACCESS_KEY`, weighted per provider queried, with a 15s provider timeout and sanitized errors.
- AI image and graph helpers use Gemini generation endpoints through `image-ai.js`. Images/prompts/audio are sent to Google through the proxy; see `privacy.html` and `VOICE_TO_SLIDE.md`.
- The cheat console opens with `666` or `696969`, then can generate a single slide or an 8-slide starter deck.
- Voice-to-slide is the V key; recording state surfaces as sticky toasts. Recordings cap at 5 minutes and measure chunk bytes against a 1.5 MB raw cap (headroom under the 2 MiB proxy JSON limit), stopping early and retaining the take for download. Client body guard rejects oversized requests; server timeouts are bounded.

---

## Accessibility + UX Contract

v1 expects these to stay true:

- Drawers/modals set `aria-hidden` and `inert` correctly when closed.
- Open dialogs trap focus and restore focus on close.
- HUD progress is keyboard-operable and exposes slider ARIA.
- Slide images and image preview are keyboard-operable.
- Status text that changes uses live regions.
- Touch targets in core controls stay at least 44px.

The current release was smoke-tested with axe across launcher, paste/about modals, guide deck, hints, share, and cheat console.

---

## Deployment Notes

No bundling or transpilation. Deploy the repo root.

Required host behavior:

- Serve JS modules with correct MIME type.
- Serve JSON and `manifest.webmanifest`.
- Serve `sw.js` from root with `Service-Worker-Allowed: /`.
- Preserve hash/query URLs for `deck.html`.

`netlify.toml` already sets the static publish root, no-build command, service worker headers, crawler headers, and `/s/:slug` legacy redirects.

---

## Release Checklist

See [`RUNBOOK.md`](./RUNBOOK.md) for the current gates:

```bash
npm run check
npm run lint
npm test          # includes tests/passport-parity.test.mjs
npm run smoke
```

Recommended human checks before production promotion remain in `RUNBOOK.md` (device/PWA, share lifecycle, privacy data map, rollback).

---

## Related Docs

- `RUNBOOK.md` - current build/verify/release single source of truth.
- `README.md` - product overview and user workflows.
- `archive/LAUNCH_AUDIT.md` - historical May 2026 v1 release audit.
- `RELEASE_NOTES.md` - dated release history.
- `VOICE_TO_SLIDE.md` - Gemini and voice details.
- `LOCAL_TESTING.md` - dated local scenarios.
- `SHARING_OPTIMIZATIONS.md` - dated share design notes.

**Contributors:** Pablo + Claude Code + Codex.

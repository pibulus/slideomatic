# Slide-o-Matic Release Notes

> Dated snapshots. Current commands, env names, model allowlist and release gates live in [`RUNBOOK.md`](./RUNBOOK.md).

## Unreleased — 2026-01-02

- Local decks use revision-checked saves with conflict forks; damaged saves stay untouched with verified backups/raw download and fresh recovery IDs.
- Vault sync uses changed-key CAS-style applies, re-merges in-flight edits, forks overlapping local edits ahead of tombstones, and reports partial restores honestly.
- Images are stored durably in IndexedDB keyed by content hash; ingestion no longer auto-uploads. `.sld` embeds local/managed bytes, shared copies snapshot managed images, and portable export lists unresolved remote links.
- Passport recovery words no longer go to the public stamp ledger; unavailable paid perks/price are hidden; shelf deletes use verified scoped tombstones when linked; modal traps focus.
- One portable deck serializer/parser preserves custom names, autolinks including explicit `false`, theme and notes across export/import/paste/share/fallback/duplicate.
- Synchronous edit-flush barrier before save/export/share/movement/pagehide with invalid drafts retained; PDF preflight + visible-frames-only label; service worker fails install on missing critical shell and skips skipWaiting.
- Share lifecycle: create-only slugs, staged asset leases + post-commit finalization, content-hash dedupe (no whole-store scans), rolling expiry refresh + asset retry tracking, deduped 60-image limit, acked delete batches, resumable reference-checked cleanup with quarantine.
- AI spend guard uses atomic weighted UTC ledger reservations, fails closed on accounting outages with an operator stop switch; voice byte cap + retained take download; no ambiguous auto-replays; header-only direct keys and honest disclosures; deck-in-link fallback uses `#data=` fragment; `privacy.html` data map added.
- Default `npm test` now includes `tests/passport-parity.test.mjs`; current gates: `npm run check`, `npm run lint`, `npm test`, `npm run smoke`.

## Unreleased — 2026-11-07

- Decks can carry their own theme: `?slides=`, `?url=`, and `?data=` all accept `{ slides, theme }`.
- Long slides scroll inside the frame; a bottom fade marks the overflow and lifts when the reader reaches the end.
- Body copy supports callouts in object form (`{ callout, title, body }`) and string form (`!!`, `?!`, `??`, `>>`).
- Split-column prose is sized to the column rather than the viewport, so dense two-column slides read at a proper measure.
- Divider slides can opt into a large plate with `media-strip__plate`, separate from the opening title banner.
- Generated image prompts ask for dense, diagrammatic plates with axes, labels, and plotted data instead of abstract mood.
- `/collections.html` merges an optional `deck-collections.local.json` (gitignored) after the public collections, so private packs stay local.
- New `scroll` slide type: a long-form document page with a lead paragraph and `##` section headings.
- Scroll pages take a `two-column` variant for dense reference pages.
- `## Heading` lines in any body copy render as section subheadings.
- The HUD gains a Hide button matching the existing `H` shortcut, so the nav bar is discoverable to hide on touch.
- The HUD is now a stage control: **Overview · Radio · Edit · Hide** plus navigation. Home, Share and Help moved into the drawer, and clicking the slide counter jumps to the first slide.
- The edit drawer has two tabs: **Slide** (the current slide) and **Deck** (whole-deck settings, or press `S`). Theme moved to the top of the Slide tab.
- The Deck tab carries body weight (**Light / Regular / Heavy**), share, download/load JSON, theme shuffle, shortcuts, and the Gemini key.
- Body copy defaults to weight 500 and the Vaporwave theme now sets Space Mono, so thin hairlines are readable at projector distance.
- The top badge is in the layout flow instead of floating above it. On tall slides the headline used to start inside the badge box; it now keeps a consistent 40px-plus gap on every slide type.
- Column subheadings use a mix of the theme surface and the ink colour instead of pure surface, roughly 1.3:1 contrast before.
- The shortcut sheet is grouped by purpose (Move / Present / Make) in aligned columns instead of a ragged two-column grid.
- Accordion headers carry the theme's surface as a tinted band, with a stronger band when open, so sections stop disappearing into the white drawer.
- The drawer header has one close button instead of two; **+** wears the theme's badge colour, and the tabs are chips that stay legible on any header colour.
- Standard slides give the headline 35px of air before the body (was 17px) and paragraphs a little more rhythm.
- The service worker serves CSS and JS network-first. A deploy that shipped new markup with last build's stylesheet is how the drawer once rendered unstyled, with two close buttons and a visible hidden title.
- Overview reads like a contact sheet: every card carries its slide number and section badge above the frame, the way a gallery labels a print, so nothing is printed over the copy.
- Overview is calmer: a paper wash behind the grid, larger thumbnails, and the active card lifts a few pixels.
- The AI slide and deck prompts now carry the house design rules: one idea per slide, headline length, body limits, scroll-page pacing, image punctuation, real quotes only, and the no-"you" voice.

## v1.0.1 - May 30, 2026

- Share modal now creates hosted Netlify `/s/...` links first, backed by Netlify Blobs.
- Static/local hosting still falls back to compressed client-side `?data=` links.
- Hosted shares preserve theme data and can externalize/recompress inline images through the existing asset pipeline.
- `/s/...` share URLs now hydrate from the path directly and load deck-shell assets from root-safe URLs.
- Service-worker cache bumped to `slideomatic-v1.0.1`.

## v1.0.0 - May 30, 2026

Slide-o-Matic v1 is the launch cut: a local-first, installable slide builder with fast editing, playful themes, Gemini-assisted creation, and practical export/share paths.

### What Ships

- Launcher with guide deck, blank deck, saved local deck shelf, upload, and paste import.
- Deck runtime with keyboard, touch, HUD, overview, slide index, speaker notes, and responsive mobile presentation flow.
- Edit drawer with slide content controls, layout switching, image manager, dictation, duplicate/delete, JSON export, and PDF export.
- Theme controls with presets, randomization, saved local themes, theme drawer, and AI theme generation.
- Gemini settings flow with direct Google AI Studio API key link and local-only key storage.
- Cheat console unlocked by `666` or `696969` for single-slide or starter-deck generation.
- AI image helpers for empty image slots, generated starter-deck imagery, and graph visualization.
- Client-side share links that encode slides + theme and create a local copy for the recipient.
- JSON backup/export/import as the reliable full-fidelity path for image-heavy decks.
- PWA manifest, service worker, icons, metadata, favicon, robots, sitemap, and Netlify headers/redirects.
- Split CSS files are root-absolute and pre-cached so the shell loads quietly and survives PWA/offline use.
- Accessibility pass for modal/drawer semantics, focus management, keyboard access, live regions, and contrast.

### Verification

- `npm run check`
- `npm run lint`
- `git diff --check`
- Local browser smoke for launcher, guide deck, blank deck/edit drawer, share, PDF/JSON export, PWA shell, metadata assets, and modal flows.
- Axe smoke with 0 violations across landing, paste/about modals, guide deck, hints, share modal, and cheat console.

### Known Post-Release Checks

- Real Gemini-key smoke on production: Settings test, `666` starter deck, image generation, graph generation, and voice/dictation.
- Real iPhone PWA install/reload/share pass on `https://slideomatic.app`.
- Optional Netlify Blob share flow remains in the repo for legacy/heavier asset paths, but the visible v1 Share UI uses client-side `?data=` links.

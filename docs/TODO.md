# Slide-o-Matic Post-v1 Roadmap

> Dated note (2026-01-02): launch-audit durability/spend/sharing fixes are implemented and verified — see `RUNBOOK.md` for current gates. Items below marked done/completed were closed in the 2027-01-02 pass; remaining ideas are non-blocking follow-ups.

v1 is the shipped baseline. This file is now for non-blocking follow-up ideas, not launch blockers.

## Highest-Value Follow-Ups

1. **Production Gemini smoke**
   - Settings test with a real key.
   - `666` starter deck generation.
   - AI image generation and graph generation.
   - Voice-to-slide and prompt dictation.

2. **Real-device PWA pass**
   - Install from `https://slideomatic.app` on iPhone.
   - Open from home screen.
   - Create/edit a blank deck.
   - Reload, share, export `.sld`/PDF where supported, and confirm the cached shell feels sane.

3. **Share polish**
   - Done (2026-01-02): deck-in-link fallback uses the `#data=` fragment (legacy `?data=` still loads); hosted `/s/:slug` remains the primary public share lane with rolling expiry, staged assets and reference-checked cleanup.
   - Done (2026-01-02): local images live in IndexedDB; `.sld` is the full-fidelity JSON backup and embeds local/managed bytes.
   - Keep locked previews generic and confirm hosted cache/deletion limits in operator docs.

4. **Templates and onboarding**
   - Add a small template picker beyond blank/guide.
   - Add 2-3 starter deck presets for common use cases.
   - Keep `guide.json` updated whenever a visible flow changes.

5. **Testing**
   - Add lightweight Playwright smoke scripts for launcher, deck, edit drawer, share, and accessibility checks.
   - Add unit tests around pure serialization helpers if share/import logic changes again.

## Deferred Ideas

- Better theme contrast preview inside the theme drawer.
- Optional account-free short-link storage for public sharing.
- Presenter mode with separate notes view.
- More graph/chart templates.
- Offline-first image handling improvements (local IndexedDB image store landed 2026-01-02; shared copy snapshots managed images).
- Public gallery/collection curation if people actually use the thing.

## Keep True

- No login required for core use.
- Local saves stay local.
- Export paths must remain obvious.
- Mobile must stay usable, not merely “responsive.”
- Accessibility is part of the product, not a cleanup phase.

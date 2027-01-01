# Slide-o-Matic Docs Index

Start here when the repo has been cold for a while. Root keeps `README.md`
(product + dev guide), `GLOSSARY.md` (fast vocabulary), and `AGENTS.md`
(agent working notes); everything else lives in this folder.

## Current Docs

- **`RUNBOOK.md` — START HERE for current build/verify/release:** commands, release gates, env names/ownership, model allowlist, Blob stores, rollback. Last verified 2026-01-02.
- `ARCHITECTURE.md` — runtime/module map and data flow (updated 2026-01-02).
- `VOICE_TO_SLIDE.md` — Gemini key setup, voice/dictation behavior, privacy/cost wording.
- `GUIDE.md` — user guide: `.sld` backups/import, sharing, `.sld`/PDF export, themes.
- `KEYS.md` — runtime/provisioning environment names, model list, budgets and stop switch.
- `LOCAL_TESTING.md` — local scenarios (dated; use current commands in `RUNBOOK.md`; static `npm run dev` uses `#data=` fallback).
- `SHARING_OPTIMIZATIONS.md` — dated share/asset design notes (current lifecycle lives in `RUNBOOK.md`).
- `RADIO_WIDGET.md` — SomaFM radio-dock extraction blueprint.
- `TODO.md` — dated post-v1 follow-up ideas (completed launch-audit items marked).
- `MARGO-LETTERS.md` — ongoing field letters from Margo (`deckwright`).

## Reference / Historical Docs

- `RELEASE_NOTES.md` — dated release history (top entry is current; older entries historical).
- `SCHEMA_EXAMPLE.json` — inline deck schema example.
- `archive/LAUNCH_AUDIT.md` — **historical** May 2026 v1 audit; superseded by the 2027-01-02 launch audit and `RUNBOOK.md`.
- `archive/FABLE-AUDIT.md` / `archive/NEXT-STEPS.md` — historical July 2026 audit and follow-ups.
- `archive/AUTOPRESO-RAID.md` — Autopreso feature raid notes.
- `archive/REFACTOR_PROMPT.md` — old refactor planning prompt, not current runtime truth.

## Core Data Files (repo root)

- `slides.json` — starter/welcome deck.
- `guide.json` — guide/how-to deck.
- `demo-deck.json` — brand/visual demo deck ("How to Get Got").
- `design-resources.json` — design resources deck.
- `sovereign-passport.json` — Sovereign Passport architecture deck.
- `templates/*.json` — the four starter templates.
- `theme.json`, `themes/*.json` — theme tokens.
- `catalog.json`, `deck-collections.json` — launcher and collection data. `deck-collections.local.json` (gitignored, loaded on localhost only) merges private packs from `decks/local/` into `/collections.html`.

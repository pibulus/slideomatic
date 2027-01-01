# 🔑 Keys, Models & Environment for slideomatic

Current as of 2026-01-02. Operator commands and release gates live in [`RUNBOOK.md`](./RUNBOOK.md).

## Provisioning

1. Edit `~/.config/fleet/keys.env` on the Mac (`SLIDEOMATIC_GEMINI_KEY=AQ...` — provisioning alias only).
2. Run `~/.claude/scripts/fleet/keys-sync slideomatic` (pushes the Netlify environment and redeploys).
3. Run `~/.claude/scripts/fleet/key-doctor` to prove the live function works.

Never hand-set keys only in the Netlify dashboard; `keys.env` is the source of truth. Never put `GOOGLE_API_KEY` in the shell or a systemd unit.

## Runtime environment names

| Name | Used by | Notes |
| --- | --- | --- |
| `GEMINI_API_KEY` | `netlify/functions/gemini.js` | Server-side house Gemini key (raw REST via `x-goog-api-key`). Not the provisioning alias `SLIDEOMATIC_GEMINI_KEY`. |
| `PEXELS_API_KEY` | `netlify/functions/image-search.js` | Optional stock provider. |
| `UNSPLASH_ACCESS_KEY` | `netlify/functions/image-search.js` | Optional stock provider. |
| `SOFTSTACK_PASSPORT_SECRET` | share/auth verification | Shared Passport verifier/ledger secret. |
| `CLEANUP_ADMIN_TOKEN` | `cleanup-shares` | Optional manual bearer token; scheduled invocations use event headers. |
| `AI_DAILY_LIMIT_PER_IP` (60) / `AI_DAILY_LIMIT_PASSPORT` (300) / `AI_DAILY_LIMIT_GLOBAL` (2000) | `spendGuard.js` | Weighted UTC house units (image Gemini = 4, text = 1, stock search = providers queried). Reserved atomically in one ledger blob per day; fails closed (retryable 503) if accounting is unavailable. |
| `AI_HOUSE_DISABLED` (also `AI_KILL_SWITCH` / `AI_HOUSE_KILL_SWITCH`) | `spendGuard.js` | Set `true`/`1` to pause house-funded AI; personal-key requests still work. |
| `GEMINI_TIMEOUT_MS` (45000), `GEMINI_RETRY_DELAY_MS` (600), `IMAGE_SEARCH_TIMEOUT_MS` (15000) | proxies | Deadlines and delay before the single safe 429/503 retry. |
| `SHARE_DAILY_LIMIT_PER_IP` (60), `UPLOAD_DAILY_LIMIT_PER_IP` (40) | share/upload | Process-local daily counters. |
| `CLEANUP_TIME_BUDGET_MS` (8000), `CLEANUP_MAX_PAGES` (4) | cleanup | Resumable sweep budget; checkpoint stored in `cleanup-state`. |

A visitor's own key is saved only in their browser (`slideomatic_gemini_api_key`), sent to the proxy as `userKey`, and takes precedence for that call (their Google quota/charges). Direct mode is limited to deliberately configured static hosting and uses `x-goog-api-key` in a header, never a URL parameter. Ambiguous network/timeout failures are never auto-replayed.

## Actual model allowlist

`netlify/functions/gemini.js` permits `gemini-flash-latest`, `gemini-3.1-flash-image`, `gemini-flash-lite-latest`, `gemini-2.5-flash-image`, `gemini-2.5-flash-lite`, and `gemini-2.5-flash`. Current client defaults: `gemini-flash-latest` for text/voice/dictation, `gemini-3.1-flash-image` for image/graph generation. House calls clamp `candidateCount` to 1, `maxOutputTokens` to 8192 and numeric `thinkingBudget` to 2048.

Full system: `~/.claude/scripts/fleet/README.md`.

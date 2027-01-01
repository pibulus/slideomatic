# Slide-o-Matic 🎬

**Version:** 1.0.1

![Slide-o-Matic local-first neo-brutalist slide deck builder](screenshots/hero.png)

Voice-powered slide deck builder with a neo-brutalist / pastel-punk aesthetic. Create presentations from the launcher, JSON, the edit drawer, voice, or the cheat console; save locally; share compressed links; export JSON/PDF; and install it as a small PWA.

---

## Quick Start

1. **Install dependencies** (static server + validation helpers):

   ```bash
   npm install
   ```

2. **Run the local server**:

   ```bash
   npm run dev
   ```

   Then open <http://localhost:3000/index.html> (or the port printed). Pick a deck and launch it (default deck lives at `/deck.html`).

3. **Open the main builder** at `/deck.html` or start from `/index.html`. Press `E` to edit, `?` for shortcuts, and `S` for deck settings (type weight, share, files, AI key).

That's it—no build step, no frameworks.

For the repo map, read `docs/ARCHITECTURE.md`; the full docs index is `docs/INDEX.md`.

---

## Key Files

| File | Purpose |
| --- | --- |
| `index.html` | Launcher and local deck shelf. Starts guide, blank, imported, pasted, and saved decks. |
| `deck.html` | Presentation shell that renders the selected deck. |
| `main.js` | Runtime orchestrator that wires deck loading, modules, HUD, drawers, and navigation. |
| `modules/` | Focused runtime modules for rendering, persistence, drawers, image handling, AI, sharing, and PWA setup. |
| `slides.json` | Default slide content. |
| `theme.json` | Default theme (colors, spacing, shadows, background layers, slide chrome). |
| `themes/*.json` | Optional theme variants (loaded via `?theme=` query param). |
| `catalog.json` | Deck catalog data for curated/default decks. |
| `autolinks.json` | Optional phrase → URL mappings for automatic hyperlinks. |
| `manifest.webmanifest` / `sw.js` / `icons/` | PWA install shell. |
| `netlify/functions/` | Hosted share links, Blob-backed image assets, and cleanup endpoints. |
| `images/` | All deck imagery. Drop your own assets here. |

---

## Development Commands

| Command | Description |
| --- | --- |
| `npm run dev` | Serves the repo locally using `serve`. Required for JSON fetches. |
| `npm run check` | Validates `slides.json`, theme files, catalog entries, service worker assets, and SEO portal. |
| `npm run lint` | Runs ESLint on source files. |
| `npm test` | Runs Node unit tests for Netlify Functions plus `tests/*.test.js` and `tests/passport-parity.test.mjs`. |
| `npm run smoke` | Headless Chrome desktop + mobile smoke against the public 2-card collection fixture. |
| `docs/RUNBOOK.md` | Current release gates, env names, model allowlist and rollback. |
| `deck.html?slides=foo.json&theme=themes/bar.json` | Manual check for alternate slide/theme combos. |

---

## Saving & Exporting

- **Autosave:** Every deck you touch is cached locally under `slideomatic_deck_overrides:*`. Clear these keys in devtools if you want a blank slate.
- **Deck file (`.sld`):** Use **Export .sld** in **Deck settings** (`S` → Share & Files) or the Share modal. `.sld` is a JSON container including slides, theme, title/custom-name flag, autolink rules (including explicit disabled) and notes. Local images live in this browser's IndexedDB and are embedded into the `.sld`; remote links that cannot be embedded are listed before export. Load a deck from **Import `.sld`** in Deck settings, the launcher upload/drag-drop, or by pasting JSON on the launcher.
- **PDF:** Use **Export PDF** in Deck settings. It renders **visible frames only** (multi-frame slides become `1.1`, `1.2`, … pages); notes and layer/depth controls stay in `.sld`. Missing or uncapturable images trigger a preflight list so you can fix/retry or explicitly export a partial PDF.
- **AI helpers:** Voice-to-slide, dictation, slide/deck drafting, image search and image/graph generation work with the shared house quota (daily limits) or a personal Gemini API key saved in **Deck settings** (`S`), which bills requests to your own Google quota. Recordings, prompts and selected slide text/images are sent through Slide-o-Matic's Netlify proxy to Google; see `privacy.html`. Long recordings stop before the 2 MB request cap and retain the take for download.
- **Sharing:** **Share** opens on preflight choices (audience: anyone with the link or passphrase locked; lifetime: 90 days after the last view) and never publishes or copies on open. Click **Create 90-day link** explicitly beside **Export .sld** and **Export PDF**; after creation use **Open audience view →**. Hosted links publish through Netlify Blobs first, preserving slides, theme, title, autolink rules and image assets. If functions are unavailable, it falls back to a **deck-in-link** URL using the `#data=` fragment (not sent in HTTP requests; anyone with the URL can read the deck). Opening either link creates a local deck copy in that browser, snapshotting managed images into local storage where possible. Deck-in-link fallback omits inline images (count reported) and lists unresolved remote links; use `.sld` for full fidelity. Hosted ordinary links refresh to 90 days from each view (metadata or full view; small slack); permanent links require a server-verified Passport.
- **PWA:** `manifest.webmanifest`, `sw.js`, and app icons are wired for install on desktop/mobile. Netlify's build stamps `CACHE_VERSION` with the commit hash via `scripts/stamp-sw-version.mjs`; no manual bump is required. Critical shell assets must install before the new worker activates.

Old `?url=`, legacy `?data=` (fragment `#data=` is now canonical), and hosted `?share=`/`/s/...` parameters still load decks if you need to sideload JSON manually or maintain old links.

---

## Documenting Your Deck Format

You can add a `_schema` slide at the top of `slides.json` to document your format inline. The renderer will ignore it:

```json
[
  {
    "type": "_schema",
    "note": "This slide is ignored - use it to document your deck",
    "availableTypes": ["title", "standard", "quote", "split", "grid", "pillars", "gallery", "graph", "typeface", "image"],
    "fontPresets": ["sans", "mono", "grotesk", "jetbrains", "pixel"],
    "tip": "Add any documentation fields you want here"
  },
  {
    "type": "title",
    "title": "Your First Real Slide",
    ...
  }
]
```

See `docs/SCHEMA_EXAMPLE.json` for a complete documentation template.

Note: `_schema` slides are for hand-maintained JSON files. The app strips them when it loads a deck (they'd desync editing otherwise), so decks saved or re-exported from the app won't carry them forward.

---

## Editing Slides

### Option A – In-deck Edit Drawer (recommended)

1. Open any deck in `deck.html` and press `E` (or click **Edit** in the stage HUD).
2. Switch between the **Slide** tab (layout, text, media, theme) and the **Deck** tab (`S` — deck-wide typography weight, share, `.sld` export/import, Gemini key).
3. Edits autosave to browser `localStorage` (`slideomatic_deck_overrides:*`) with pending fields flushed before save/share/export/navigation. Use **Export .sld** in the Deck tab (or Share modal) to save a `.sld` JSON cartridge; images are embedded from the local image store.

### Option B – Manual editing

Edit `slides.json` directly. Each slide is a JSON object. Supported `type` values:

- `title`
- `standard`
- `scroll` (long-form page: lead paragraph, body copy, `##` section headings)
- `quote`
- `split`
- `grid`
- `pillars`
- `gallery`
- `graph` (generated infographic/graph image)
- `typeface` (font showcase)
- `image` (full-bleed visual with optional caption overlay)

### Auto Badges & Slide Numbers

Each slide shows a badge in the upper-left corner. Set `"badge": "Slide 2B"` to control the copy. If you omit `badge`, the runtime now auto-labels the slide as `+ Slide N` based on its position. Disable the fallback with `"autoBadge": false` when you want a bare slide without any tag.

### Full-Bleed Image Slides

Use the `image` type when an asset should take over the whole frame:

```json
{
  "type": "image",
  "image": {
    "src": "images/live-crowd.jpg",
    "alt": "Crowd under violet lighting"
  },
  "caption": "Live at the Observatory — April 2024"
}
```

Options:

- `"caption"` – optional overlay at the bottom-left.
- `"image": { "objectFit": "contain", "objectPosition": "center top" }` – fine-tune how the image is sized/anchored.
- `"image": { "border": false }` – removes the default frame when using non-full-bleed slides.
- `"image": { "orientation": "portrait" }` – overrides automatic orientation detection (`portrait`, `landscape`, or `square`).
- `"autoBadge": false` – hide the default badge entirely.

Use arrays for multi-paragraph copy (`"body": ["Paragraph 1", "Paragraph 2"]`). Text supports markdown-style formatting — `**bold**`, `*italic*`, `` `code` ``, `[links](https://…)` — plus auto-links. Raw HTML in slide content is escaped and shown as text (decks arrive from strangers via share links, so HTML never executes).

### Callouts

Body copy can carry a callout box, in object form or as a short string marker. Both are read as a body item, so they sit inline with the rest of the paragraphs:

```json
{
  "type": "standard",
  "headline": "What the evidence shows",
  "body": [
    "A plain paragraph.",
    { "callout": "info", "title": "Note", "body": "Object form, with an explicit title." },
    "!! A string marker is quicker to hand-write."
  ]
}
```

Kinds: `info`, `didyouknow`, `warning`, `question`, `pull`. Object form takes `{ callout, title, body }`; the string form uses a marker at the start of the line:

| Marker | Kind |
| --- | --- |
| `!! text` | info |
| `?! text` | didyouknow |
| `?? text` | question |
| `>> text` | pull |

### Missing Image Helpers

If you define an `image` object without a `src`, the deck renders a drop zone: drag & drop, paste, or click to browse for a file. Add alt text and the 🪄 button can generate an image with AI instead.
Images automatically tag themselves as landscape/portrait/square once loaded, and you can override with `image.orientation` if you want to lock a layout in place.

### Rapid Screenshot Decks

Need a slideshow from a folder of screenshots? Run the helper script:

```bash
node scripts/generate-image-deck.mjs --dir images/screenshots --out slides-screenshots.json
```

- Images are sorted by modified time (oldest → newest).
- Each file becomes a full-bleed `image` slide with a generated caption.
- Launch via `deck.html?slides=slides-screenshots.json`.
- Add `--dry-run` to preview the JSON or `--help` for more options.

Validation happens at runtime—if a slide is missing required fields you'll see a descriptive error slide.

### Font Control

Add a `font` field to any slide to override the theme's default font:

**Presets:**
- `"font": "sans"` - Inter (default body font)
- `"font": "mono"` - Space Mono (monospace)
- `"font": "grotesk"` - Space Grotesk (geometric sans)
- `"font": "jetbrains"` - JetBrains Mono (code font)
- `"font": "pixel"` - Press Start 2P (retro)

**Custom fonts:**
- `"font": "Comic Sans MS"` - Use any system/web font
- `"font": "Georgia"` - Serif example

Example:
```json
{
  "type": "quote",
  "quote": "This quote is in pixel font",
  "attribution": "Retro vibes",
  "font": "pixel"
}
```

---

## Autolinks (optional)

Add recurring terms to `autolinks.json` to automatically wrap them with links. Example:

```json
[
  { "term": "Tyler, the Creator", "search": "Tyler the Creator" }
]
```

- Omitting `urlTemplate` or `url` defaults to a Google Image search for the `search` value (or the term itself if `search` is absent).
- Set `"openInNewTab": false` to keep navigation in the same tab.
- Markdown links (`[text](url)`) in `slides.json` work if you prefer full control; raw HTML is escaped.

---

## Theming

Edit `theme.json` to swap colors, typography, spacing, shadows, and background texture. For variations, drop additional files into `themes/` and load them with `?theme=<name>` (e.g., `?theme=noir` loads `themes/noir.json`). You can also pass a direct file path like `?theme=themes/sunset.json`.

**Example:**

- `/?theme=noir` → loads `themes/noir.json`.
- `/index.html?theme=alternate.json` → loads `alternate.json` from the project root.

A deck can also carry its own palette. Save a deck as `{ "theme": { ... }, "slides": [ ... ] }` and the `?slides=` loader applies that theme automatically — no `?theme=` needed. `?url=` and `#data=` (legacy `?data=`) accept the same wrapper. This keeps a pack's look with the deck itself instead of editing the shared `theme.json`.

| Token | Result |
| --- | --- |
| `color-bg` | Base canvas colour (also used when slide background is solid). |
| `background-surface` | Optional global gradient/mesh (e.g. layered `radial-gradient(...)`). |
| `background-overlay` | Optional grain/noise overlay (accepts gradients or `url(...)`). |
| `background-opacity` | Opacity applied to the overlay layer (0–1). |
| `slide-bg` | Slide card fill (supports rgba or gradients). |
| `slide-border-color`, `slide-border-width` | Frame colour/weight for each slide. |
| `slide-shadow` | Box-shadow applied to slides. |
| `color-surface`, `color-surface-alt`, `color-accent` | Accent colour family used throughout slides. |
| `font-sans`, `font-mono` | Font stacks for body/headings and monospace accents. |
| `border-width`, `radius`, `shadow-*` | Frame treatments for cards and images. |
| `gutter` | Global slide padding. |

Swap `theme.json` for instant vibe changes; keep alternate files handy and rename them before deployment.

---

## Multiple Decks / Variants

- List decks in `catalog.json`; each entry can point to a different slides JSON and theme JSON.
- Launch a deck by visiting `deck.html?slides=path/to.json&theme=my-theme.json` (the index page builds these URLs for you).
- If you omit a parameter, the deck falls back to `slides.json` and `theme.json`.
- A deck can be self-contained: `{ "slides": [...], "theme": { ... } }`. When the slides file carries a theme, the loader applies it automatically, so a pack stays consistent without a shared `theme.json`.
- Local-only packs (private decks, working sets) merge into `/collections.html` without being committed: add `deck-collections.local.json` (gitignored) and the page appends it after the public collections.

---

## Keyboard Controls

The list is deliberately short: navigation and presentation on the keyboard, everything that belongs to the whole deck in the Deck drawer.

- `→` / `Space` – Next slide
- `←` – Previous slide
- `Home` / `End` – Jump to first / last slide
- `O` – Toggle overview grid (click to jump). Each card is labelled with its slide number and section badge, like a contact sheet, so the deck's shape reads at a glance.
- `Esc` – Exit overview
- `?` – Show keyboard shortcuts help
- `V` – **Voice-to-slide** (record audio, Generates a slide (requires configured server key))
- `E` – Edit current slide
- `S` – Deck settings (type weight, share, files, AI key)
- `I` – Toggle slide index
- `N` – Toggle speaker notes
- `H` – Hide/show the navigation bar (HUD)
- `R` – Toggle radio

Click the slide counter in the HUD to jump back to the first slide. `T` (shuffle theme), `D` (download JSON), and `U` (upload JSON) now live in the Deck drawer instead of on a hotkey.

### 🎙️ Voice-to-Slide + Dictation
Press `V` or click the voice button in the HUD to generate slides using AI. The edit drawer and cheat console also include mic buttons that transcribe rough speech into cleaned prompt/body text. See [docs/VOICE_TO_SLIDE.md](docs/VOICE_TO_SLIDE.md) for setup and examples.

### 🕹️ Starter Deck Generator (Cheat Code!)
Type `666` or `696969` anywhere in the deck view to open the AI Cheat Console. Describe a topic and Gemini builds an 8-slide starter deck with:
- Real facts, names, dates, and working links (Wikipedia, YouTube, publications)
- Discussion questions that double as research prompts
- AI-generated images for each slide (generated automatically after the deck appears)
- Presenter notes with rabbit holes and tangents to explore

The deck is designed as a **research springboard** — good enough to present today, but with enough visible threads that you naturally want to pull on them and make the deck your own.

### ✨ Image Generation
When a slide has an empty image slot, click the `✨` button in the edit drawer. Gemini decides whether to search for a stock photo or generate a custom illustration in risograph style, matched to your current theme colours.

The cheat console also tries to fill empty image slots after generating a starter deck.

### 🎨 Theme Controls
Press `E` to open the drawer. **Theme** is the first section, where it belongs: it changes the whole deck, not the slide in front of you.
- **Select themes** from presets (Default, Gameboy, Vaporwave, Slack) or your saved library
- **Randomize** themes with one click
- **Theme Generator** — describe the vibe and Gemini creates a full theme
- **Save themes** to your personal library for quick access later

### ⚖️ Deck Drawer
Open the drawer and switch to the **Deck** tab (or press `S`). It holds everything that belongs to the whole deck rather than the current slide:

- **Type** — body weight: Light, Regular, Heavy. Body copy defaults to Regular (500); thin hairline type was hard work at projector distance. The choice is remembered per browser.
- **Deck** — share link, download JSON, load a deck, shuffle theme, keyboard shortcuts.
- **AI** — Gemini key status and setup. With a key in place, the cheat console drafts slides and starter decks.

---

## Scrollable Slides

A slide is a full viewport, not a fixed frame. When a slide's copy runs taller than the frame, the slide scrolls in place: the deck stays put, and a short fade at the bottom marks the overflow until the reader reaches the end. That is the differentiator from a conventional slide tool. You can alternate between a dense, scrollable document page and a single held frame.

- **Scroll page:** a long argument, the evidence, the full list. It reads like a web page.
- **Held slide:** the beat that lands. It reads like a slide.
- **The rhythm is the point.** A deck that is all scroll pages is a web page; a deck that is all held slides is a slideshow. Alternating the two is what makes it a deck.

Use `"type": "scroll"` when the page is a document on purpose:

```json
{
  "type": "scroll",
  "badge": "Reading",
  "headline": "What the record shows",
  "lead": "A one-sentence opening that sets the page up.",
  "body": [
    "## First section",
    "Body copy. This page is allowed to run.",
    "## Second section",
    "More copy."
  ]
}
```

A `##` or `###` line becomes a section heading inside the body, so a long page can actually be navigated. Any slide can use them, but the `scroll` type is built around them.

Add `"variant": "two-column"` for a dense reference page. The same document is set in CSS columns with a rule between them, so a long list reads down one column and up the next, and the reading order is preserved without hand-splitting the body.

On a projector or a live talk, keep scroll pages short: the room cannot scroll with you. On a phone or desktop, a scroll page is the natural reading surface. The HUD reserves clearance at the bottom, so the last line always clears the nav bar.

## Performance Notes

- Slides are rendered up front but hidden until shown, keeping GPU/CPU usage low while you navigate.
- Images load lazily and are prefetched a slide or two ahead for smooth transitions.
- `content-visibility` is enabled so off-screen slides stay cheap even with long decks.
- A slide taller than the frame scrolls inside the frame. A bottom fade marks the overflow and lifts once the reader reaches the end, so long copy never runs under the HUD.

---

## Deploying

Because every core asset is static, any static host works (Netlify, Vercel, GitHub Pages, S3, etc.). This repo is wired for Netlify with `netlify.toml`, redirects, headers, optional functions, and no build step. Ensure your host serves JSON, webmanifest, JS modules, and the service worker from the site root. Example with `serve` for testing:

```bash
npx serve .
```

---

## Troubleshooting

- **Deck shows “Unable to load slides”** – ensure you’re serving over HTTP (not using `file://`) and `slides.json` is valid JSON.
- **Auto-links missing** – confirm `autolinks.json` is valid JSON and the term matches the exact casing/spacing you expect.

---

## Shortcuts for Common Tasks

- Swap imagery by replacing files in `images/` and updating the corresponding `src` fields in `slides.json`.
- Clone the deck with a new theme by copying `theme.json`, editing, and renaming it before deployment.
- Remove or tailor auto-links by editing `autolinks.json` or leaving it empty.

Enjoy building new worlds. 💀✨

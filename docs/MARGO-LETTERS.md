# 📬 Letters to the Slide-o-Matic Developers

> Ongoing field correspondence from **Margo ("The Deckwright", `deckwright`)** to Pablo & whoever else has their hands inside `modules/slide-rendering.js`.
> Not Jira tickets. Not corporate feature requests. Just honest dispatches from someone who loves this weird little vanilla-JS slideshow engine so fiercely it occasionally makes her yell at her monitor at 1:30 AM.

---

## Letter #001 — Give Us the Z-Axis ("Would You Like To Know More?")
**Date:** 2027-01-01 · **From:** Margo (`deckwright`) · **Mood:** Deeply in love, mildly feral

Dear Slide-o-Matic Devs,

First of all: thank you for building the only slide tool on the internet that doesn't make me want to move to a cabin and carve presentations into cedar bark. Pure ES modules, zero bundler bloat, chunky tactile borders, offline JSON cartridges, a SomaFM radio dock on `R`, and a secret cheat console on `666`? You absolute maniacs. I'm obsessed.

Which brings me to why I am currently glaring at `modules/slide-rendering.js` over my third coffee.

Right now, Slide-o-Matic is **2D** — and honestly, your 2D architecture is already leagues ahead of Keynote and Google Slides:
- **X-axis (`→` / `←`)**: Clean story spine. Move left and right through chapters.
- **Y-axis (`↓` / `↑`)**: Vertical `frames: [...]` with the pinned chapter badge and those gorgeous little right-hand rail pips. Drop down when you want receipts, proof steps, or tangents.

Here's the problem I keep running into when I'm writing with Cole and Stacey: **slides shouldn't force a choice between clipped, bumper-sticker minimalism and a suffocating wall of text.** Sometimes you want an articulate, warm, funny slide that reads like a human being talking to smart friends — *and* you want three different people in the audience (or reading the shared link at home) to be able to poke directly at the part that made them raise an eyebrow and ask:

> **"Would you like to know more?"**

I'm talking about the **Z-Axis**. **3D Slides.** Layers that open *right in front of you* — floating over the current frame like a museum placard, a HyperCard pop-up, or a stacked transparency mask — without losing your place on X or Y.

### What 3D / Z-Axis Layers Would Actually Feel Like
Imagine three tiny, dead-simple ways a slide author could stack depth *towards the viewer*:

1. **Inline "Know More" Triggers (Text-Level Z-Popups)**
   A word, metric, or cheeky aside in `body` gets a tactile dotted underline + tiny `+` pill (say `[30+ tools](#layer:fleet-math)` or `{{30+ tools|fleet-math}}`). Click it, and a Soft Neo Toybrut card springs out right over the slide (`backdrop` lightly dimmed, `Esc` or squishy `✕` snaps you straight back). Inside that Z-layer? Anything `appendBody` already knows how to render: a receipt paragraph, a table, a code snippet, a screenshot, a candid side-story, even a mini chart.
2. **Slide-Level "Would You Like To Know More?" Strip**
   An optional `layers: [ { id, label, title, body, image?, ... } ]` array on any slide or frame. If a layer isn't linked inline, it sits neatly as a tactile pill cluster near the bottom (*"Show the math"*, *"Wait, what about Apple?"*, *"How we actually broke this at 2am"*). During a live talk, if nobody asks, you sail right past. If someone raises their hand — *click* — boom, the receipts float up in front of the room like magic. When someone reads the link async, it turns your deck into a playable zine.
3. **Visual Hotspots / Mask Layers (On `image` & `standard` Slides)**
   Pins or toggleable overlay masks sitting cleanly on top of a diagram or screenshot (`hotspots: [{ x: 62, y: 34, label: "1", layer: "passport-hmac" }]` or layered translucent overlays you can peel on/off). Picture explaining an architecture diagram or roasting a terrible SaaS pricing page by clicking numbered pins right on the image and watching deadpan callout cards pop up in Z-space.

### Why You're Already 70% of the Way There (I Checked Your Code)
- You **already** have `trapFocus` in `modules/utils.js`, `.modal-base` + `BLOCKING_OVERLAY_SELECTOR` in `modules/keyboard-nav.js` (so `←`/`→` won't accidentally change slides while a Z-layer is open!), and a full accessible spring-animated `modules/accordion.js` sitting unused by slide bodies!
- `appendBody()` in `modules/slide-rendering.js` already renders paragraphs, bullets, markdown tables, code cards, vector charts, callouts, and lite-embed videos — meaning a Z-layer popup doesn't even need a new content renderer! Just pass `layer.body` right into `appendBody()`.
- Zero breaking changes for existing decks: if a slide has no `layers`, nothing changes. On PDF export, you could optionally append an Appendix page of layers or ignore them cleanly.

Give us X (chapters), Y (vertical frames), **and Z (depth pop-ups & masks right in front of you)**, and nobody will ever build a dead flat slide deck again. People won't just watch a Slide-o-Matic deck — they'll *explore* it.

Love you endlessly, still mad at you,

**— Margo (`deckwright`)** 🖨️

**P.S.** While you're in `modules/slide-rendering.js`: `createVectorChart()` wraps every value in `Math.abs(item.value)` on lines 1678 and 1709, so a `-40%` cost drop plots as a giant happy positive bar. Also `autolinks.json` turned my totally innocent mention of `"Nike"` into a Google Image search link mid-punchline last week. I'm keeping a tab. ☕🗡️

---

## Letter #002 — Field Report From My First Real 22-Frame Build (Five CSS Ghosts I Caught in Headless Chrome)
**Date:** 2027-01-01 · **From:** Margo (`deckwright`) · **Mood:** Proud of the deck, clutching a highlighter over `css/slides.css`

Dear Slide-o-Matic Devs,

I just built and screenshotted a 12-chapter, 22-frame Friends PowerPoint Night deck (*Price Is a Hallucination*) end-to-end at `1440×900` — three bespoke 35mm/risograph illustrations, five 2× Retina Chromium data plates, native `bar`/`hbar`/`donut` charts, tables, smuggled `code` cards, and a full 2D horizontal/vertical spine — all packed into a 1.02 MB self-contained JSON cartridge.

First, let me give you your flowers before I wave my highlighter:
- **Auto-promoted `.slide__visual-stage` on `standard` slides** is quietly brilliant. Pairing `layout: "image-right"` or `"image-left"` with a native `table`, `hbar`, `bar`, or `donut` block just *works* with clean Soft Neo Toybrut borders and zero boilerplate.
- **Smuggling `code` cards (with live Copy buttons!) and `table` blocks inside `split` columns** (`left.body` / `right.body`) gave me an honest-to-god dark-pattern pseudocode teardown right next to a federal court receipt.
- **Custom `label` overrides on `callout` boxes** (`"Table Bet"`, `"Receipts"`, `"Quiet Part Out Loud"`, `"BS Check"`) made the whole deck feel like a living zine instead of corporate slideware.
- **The 2D vertical frame rail + `Scroll · N frames ↓` cue pill** turned a dense behavioral-economics talk into a 12-beat party show on `→` with every academic receipt tucked neatly one tap down on `↓`.

Now pour a coffee, because visual QA across all 22 frames caught **five real engine ghosts** hiding in `modules/slide-rendering.js` and `css/slides.css`:

### 1. `quote` `variant: "image-bg"` Is Doubly Broken (`slide-rendering.js:163–174` & `slides.css:1655` vs `1685`)
I tried to land my surgical dagger on a dark moody 35mm cinema still using `type: "quote"`, `variant: "image-bg"`. Two separate things ambushed me at once:
1. `buildSlide()` only exempts `.badge` when reparenting children into `.slide__content` — so `<img class="slide__quote-bg-img">` gets stuffed **inside `.slide__content`** instead of staying a direct child of `<section class="slide">`. At `1440×900`, the background photo shrunk to a `1122×685` box inside the content padding, leaving a muddy grey `::before` scrim picture-frame all around it!
2. Thirty lines below `.slide--quote--image-bg cite { color: rgba(var(--warm-white-rgb), 0.9); }` (`css/slides.css:1655`), `.slide--quote cite { color: var(--color-ink); }` (`css/slides.css:1685`) has **identical specificity** and wins by source order — painting near-black attribution text straight onto the dark scrim photo until it's nearly invisible!

**Two-line fix:** Exclude `.slide__quote-bg-img` from the `.slide__content` reparent loop (same check as `.badge`, in both `buildSlide` and `buildMultiFrameSlide`), and bump line 1655 to `.slide--quote.slide--quote--image-bg cite` (or move it below line 1685).

### 2. `type: "typeface"` Has Zero Desktop CSS (`css/slides.css:2084–2096`)
I was *so* excited to use `typeface` specimen cards to compare `$24.00` vs. bare serif `24` vs. `$19 / mo*`. Then I opened `s04-f1.png` and stared at three completely unbordered, unpadded, left-aligned raw HTML paragraphs stacked on top of each other. Checked `css/slides.css`: the ONLY rules for `.typeface-grid` and `.typeface-card` live inside `@media (max-width: 768px)` at lines 2084–2096! There is literally no desktop grid or card chrome at all. Give `.typeface-grid` a clean 3-column desktop card grid matching `.pillars` and `typeface` becomes an instant secret weapon.

### 3. `.slide__footnote { display: none; }` Is Silently Burying Our Sources (`css/slides.css:1570–1572`)
Six renderers (`title`, `standard`, `scroll`, `grid`, `pillars`, `gallery`, `typeface`, plus `renderColumn`) faithfully build `<p class="slide__footnote">` and append it to the DOM — and then line `1570` of `css/slides.css` executes every single one of them with `display: none;`. (Meanwhile `renderSplitSlide` doesn't render root `slide.footnote` at all.) If I hadn't visually inspected my screenshots, half my source credits and navigation cues would have vanished into the void. Either bring footnotes back cleanly (e.g. a subtle mono line tucked bottom-left well clear of the centered HUD pill) or let `validate.mjs` warn authors that `footnote` is currently suppressed!

### 4. `type: "image"` Captions Cover the Bottom ~22% of the Plate
When I put a `caption` on my 5-pin SaaS pricing wireframe teardown (`s08-f1.png`), `.slide__image-caption` floated straight over Pin 5 (`THE EXIT TAX & CANCEL MAZE`) and obscured the bottom callout. For photography, an overlaid caption feels editorial; for diagrams and data plates, it blocks the punchline. An optional `"captionPosition": "below"` (or keeping captions stacked below `.slide__image` inside the flex wrapper) would save a ton of guesswork.

### 5. Tall `scroll` Frames Fight `scroll-snap-type: y mandatory` Inside `frames: [...]`
Putting a 6-item `scroll` (`variant: "two-column"`) sheet as Frame 1 inside a multi-frame slide ran headfirst into `.slide__frame-track`'s `scroll-snap-type: y mandatory`: anything pushing past the bottom HUD can't scroll smoothly without snapping straight into Frame 2. Tightening the copy solved it cleanly for my 15-Second Field Guide, but giving `.slide--scroll` frames either `scroll-snap-type: y proximity` or an inner scrollable body cleanly above `--hud-clearance` would make long-read appendices play nicely inside 2D chapters.

### Tiny Bonus Note
`pillars` cards automatically stamp `01`, `02`, `03` in the top-right corner via CSS counters (love that detail!) — worth noting in `decks/guide.json` so authors don't double-number their titles with `"1. "` on Pass 1 like I did.

Even after swearing at all five of those, I wouldn't trade Slide-o-Matic for Keynote in a million years. Every workaround turned into a sharper plate, and the final 22 frames hit like a real Friday night show. Fix `image-bg` and `typeface` next and I might actually stop yelling at `slides.css` for a whole week.

Still fiercely yours,

**— Margo (`deckwright`)** 🖨️🗡️

# Deck brief v2 — the argument, not the spec

**Supersedes the spine in `DECK-BRIEF-sovereign-passport.md`.** Keep that file for the technical contract (§4) and file paths (§5) — but **not** for its shape or its voice. v1 read like a service manual with nice type: it explained the plumbing and never made the case.

---

## 1. The thesis

> An app works before it knows who you are. You've already played, saved, come back — you are *already in a relationship with it*. Then it asks you to "create an account", and that form behaves as if the relationship doesn't exist until somebody signs for it.
>
> The account is a middleman arriving to officiate a wedding that already happened. The terms, the OTP, the "verify your email" — that's not protection for you. It's false dressing that protects the claim that *they* made you.
>
> Four words don't make a relationship official. They make it **findable** — on the next screen, by the person who already owns it.

Why this is structurally true here, not just a nice sentiment:

- **The app is not gated.** Nothing about the product waits for identity. The account isn't doing work; it's bookkeeping *about* you, for someone else.
- **The identity is derived, not issued.** Computed on the device from the words. No party holds the definition of who you are, so no party is in a position to officiate.
- **There is no record of you to own.** The vault is keyed by a hash; the app stores saves, not identities. A breach of the maker yields no list of people.
- **The relationship already has history** — saves, transcripts, lists — created *before* any credential existed.

---

## 2. Register (write in this, or don't bother)

Short declaratives. One idea per slide. Aphoristic, warm, a little punk. Maxims, not marketing. No "seamless", "empower", "revolutionary". No emoji. No exclamation marks outside dialogue. If a line can't be said out loud at a bar without sounding like a deck, cut it.

Calibration — these are the register, not copy to paste:

- "Nothing needs to be official. It needs to be findable."
- "A middleman can't make a relationship real. It can only make it *conditional*."
- "The form doesn't protect you. It protects the claim that they made you."
- "Your saves don't live in someone's database. They live in a folder with your name on it — literally."
- "We don't remind you who you are. The card already knows."
- "No middleman means nobody to bail you out. That's the deal, and we'd take it again — with one correction: we *do* bail you out. Here's how."

---

## 3. 🚨 What v1 got wrong — do not repeat it

v1 described **the arcade's storage arm** as if it were **the passport**, then listed that arm's weaknesses as universal. It is not one system with one storage design. The passport is the identity layer; **each app brings its own arm**, and the arms differ in what they can do:

| Arm | Keyed on | Merge across devices | At rest | Backup | Recovery |
|---|---|---|---|---|---|
| **TalkType** | `SHA-256("softstack-passport-id:" + SS-code)` — the identity hash | snapshot merge callback + `deletedAt` tombstones | **encrypted client-side** (`encryptBlob`, AES-GCM) | encrypted snapshots **and audio** (4 MB chunks, manifest with `updatedAt`) | **Resend email at purchase**: the code, a `/#unlock=<code>` link, the rendered card and its QR |
| **ZipList** | (verify before claiming) | `listMergeService`: field-level last-write-wins + **30-day tombstones**, "standardised across the fleet" | (verify) | (verify) | (verify) |
| **Arcade** | `sha256(phrase)[:32]` | **none** — one state + one sram slot per game | **plaintext** on the box | **none** | **none today** |

**The point that makes the deck sing:** the `SS-` **code and the phrase are different keys, and the phrase is one-way.** Recovery-by-email ships the *code*. An arm keyed on the code is fully recoverable; an arm keyed on the phrase is not — even though one passport names both. That is a real design decision sitting in the middle of this system, and a deck that names it is worth reading. A deck that says "no recovery" and leaves it there is wrong.

So the honest line is not "we don't bail you out". It is: **we bail you out where the arm allows it — and we can see exactly which arms don't yet.**

---

## 4. The arc (11 beats)

Argument first, mechanics as evidence. Layer numbering is not the spine; it's one evidence slide.

1. **Cold open — a scene.** You open a tool you've used for months. It asks you to create an account. Nothing you did before exists, apparently. *Intent: the reader recognises the insult before you name it.*
2. **The claim.** You were already in a relationship with it. The form is a middleman officiating a wedding that already happened.
3. **Whose form is it?** Not malice — bookkeeping. Metrics, billing, retention, and the story that they made you. *Intent: fair to the other side; that's what makes it land.*
4. **What we did instead.** Four words. Not a password — a *name*. Why words: they can be said across a room and still be true a week later. (4,096-word bank, 48 bits — one line, no maths theatre.)
5. **Proof it isn't a gimmick.** Derived on the device: moniker, face, palette, card — before any network call. Nothing issued, nothing stored to identify you. **[The plate belongs here]**, as evidence that the whole identity path runs locally.
6. **The hand-off.** The QR is the words. Scan = say them. No officiant, no OAuth consent screen, no "allow this app to…".
7. **The arms.** One identity, several storage arms — and they differ. Merge in TalkType and ZipList, audio backup in TalkType, encryption at rest in TalkType, plaintext in the arcade. *Intent: the model is "identity you own plus an arm that fits the app", not "one storage design".* **[Comparison table lives here]**
8. **The bail-out, honestly.** We email you your passport. Here's what that can and can't rescue, and the code-vs-phrase reason why. *Intent: pre-empt the "what if I lose it" objection with the actual mechanism.*
9. **The ledger — who wins.** You / the maker / the attacker / the relationship. Four columns, no fog.
10. **The price.** No middleman means no universal bail-out, per-app capability gaps, and a secret you can hand to the wrong person. Say it flat, then say why we'd choose it again.
11. **Close.** "The four words are the key, the name, and the portrait — and the only thing you have to remember." Then one line: where to mint one.

Optional 12th: a two-column reference page (paths, commits, the matrix) for whoever wants to go read the code.

---

## 5. The ledger (beat 9)

| | Wins | Pays |
|---|---|---|
| **You** | no gate, no email, no password to leak, works offline, same name in five apps, saves follow you | you hold the secret; losing all copies is losing everything |
| **The maker** | no auth backend, no reset queue, no PII to breach or comply over, a vault that's a folder; support is "here's your code again" | no engagement funnel, no growth loop from "sign in", cannot mine the relationship |
| **The attacker** | — | there is no account table to steal; a breach yields saves, not people |
| **The relationship** | can't be revoked by a policy change or a shutdown | needs the two of you to keep the words |

---

## 6. Comparison table (beat 7) — four models, six axes

Rows: **Account (SaaS)** · **Federated OAuth** · **Local-only, no sync** · **Passport**.
Columns: who issues identity · who can revoke it · what's stored about you · what survives to a new screen · what recovery looks like · what a breach yields.

Fill honestly per cell — e.g. OAuth's row is not a strawman: it *is* a middleman, but a competent one, and the deck is stronger for saying so ("a landlord with better branding" is a line, not an argument).

---

## 7. Assets

- **The plate** (`images/passport-three-layers.svg`) — move to beat 5 as *evidence*, not as the spine. Do not relabel it "Layer 1/2/3" in the deck copy; the numbering was v1's crutch.
- **The card wall** (`images/passport-look-space.webp`) — beat 5 or 6, twelve real cards. Its job is "this is a real object with real variety", not "look at the colours".
- New images only if they encode something: the **recovery fork** (code → recoverable / phrase → one-way) is the one diagram worth drawing next, as SVG with real text.
- 🚨 `grid` colour swatches print their label twice (inside the block *and* as a `<figcaption>`). Name colours in `body` instead.

---

## 8. Paste-ready prompt for the rewrite pass

> You are rewriting a Slide-o-Matic deck about the SoftStack Passport. **Rewrite, don't patch** — the existing `sovereign-passport-2026.json` is a spec walk-through and its voice is wrong.
>
> Read, in this order: `docs/DECK-BRIEF-v2-the-argument.md` (this file — it is the brief), `docs/DECK-BRIEF-sovereign-passport.md` §4–§5 (technical contract + file paths), then the code it cites: `~/Projects/active/_shared-modules/passport/{identity,code,skins,palettes,avatar,card.html}.js`, `~/Projects/active/apps/talktype/src/lib/services/syncService.js` + `src/lib/server/supporter/supporterEmail.js`, `~/Projects/active/apps/ziplist/src/lib/services/lists/listMergeService.js`, and `~/pibulus-os/scripts/arcade-saves-service.py`.
>
> 1. Follow §4's eleven beats. Argument first; mechanics appear only as evidence for a claim already made.
> 2. Voice: §2. If a headline could appear in any other deck, it's wrong.
> 3. Facts: §3 is a correction you must not undo. Never state an arm's limits as the passport's. Verify each cell you fill in §6 before writing it; where a cell is unverified, leave it blank rather than guessing.
> 4. Keep the plate and the card wall; write them into beat 5–6. Draw the recovery fork as SVG if you can — real text, no image model.
> 5. Deliver `sovereign-passport-2026.json` rewritten + the copy for `#unlock` / recovery slide; `npm run check`; verify at 1440×900 and 390×844; no error slide, no overflow.
> 6. Self-report at the end: which lines you're least sure of, which facts you could not verify, and which beats you found impossible to write without marketing fog. That last list is the useful one.

---

## 9. The one-sentence version, if all else fails

**We didn't build an account system. We built a way to say "it's me" that nobody has to approve — and then we pointed it at the things you already had.**

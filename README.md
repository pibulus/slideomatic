# Slide-o-Matic

Turn voice notes or plain text into bold, shareable slide decks right in your browser.

No login, nothing to install, and decks save locally on your device. Share a finished deck with a single link or export it to PDF.

**[Try it live at slideomatic.app](https://slideomatic.app)**

![Slide-o-Matic risograph slide deck studio](screenshots/hero.png)

## What it does
- **Talk or paste to build:** Start from a voice note, a rough outline, or a ready-made starter template.
- **Bold switchable themes:** Swap risograph palettes, typography, layouts, and slide templates without fighting layout boxes.
- **Share & export anywhere:** Publish a clean share link, print to PDF, or download a portable JSON deck file.

## Run it locally
```bash
git clone https://github.com/pibulus/slideomatic.git
cd slideomatic
npm install
npm run dev
```

No build step required for local editing. Run checks and tests with:

```bash
npm run check
npm run lint
npm test
npm run smoke
```

`npm test` includes the Passport parity `.mjs` suite. Current release gates, environment variable names/ownership, model allowlist, Blob stores and rollback steps live in [`docs/RUNBOOK.md`](./docs/RUNBOOK.md).

## Deep dive
- Current operator runbook: [`docs/RUNBOOK.md`](./docs/RUNBOOK.md).
- Slide JSON schema, keyboard shortcuts, custom themes, autolinks, `.sld` backups, and PDF export live in [`docs/GUIDE.md`](./docs/GUIDE.md).
- Data map (what stays in the browser vs what leaves on Share or AI): [`privacy.html`](./privacy.html).

## License
[MIT](LICENSE). Built by [Pablo](https://madebypablo.app) in Melbourne and Bangkok.

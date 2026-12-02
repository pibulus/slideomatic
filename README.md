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
```

## Deep dive
- Slide JSON schema, keyboard shortcuts, custom themes, autolinks, and PDF export live in [`docs/GUIDE.md`](./docs/GUIDE.md).

## License
[MIT](LICENSE). Built by [Pablo](https://madebypablo.app) in Melbourne and Bangkok.

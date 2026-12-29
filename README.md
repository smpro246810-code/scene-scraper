# Data18 Scene Scraper

This project is a from-scratch Playwright scraper for Data18 scene pages.
It uses a visible Chromium browser and is intended for supervised extraction:
the operator can observe the browser and guide DOM-field mapping.

The current milestone:

1. opens a Data18 performer page;
2. handles the Data18 age-confirmation button;
3. paginates the performer scene results until `Next` disappears;
4. prints the unique scene count;
5. does not write to a database or download media.

Use `--single-scene` to run the earlier one-scene discovery mode.

## Requirements

- Windows PowerShell
- Node.js 22+
- npm
- Playwright Chromium

## Installation

```powershell
npm install
npx playwright install chromium
copy .env.example .env
```

If `npm.ps1` execution is disabled, use `npm.cmd` or invoke npm through
`cmd.exe`.

## Run

The browser is intentionally not headless.

```powershell
npm start
```

Count scenes across pagination:

```powershell
npm start -- --close-browser
```

Open and inspect the first scene:

```powershell
npm start -- --single-scene
```

Use another performer page:

```powershell
npm start -- --performer-url "https://www.data18.com/name/ellie-nova"
```

For automated validation, close Chromium instead of waiting for Enter:

```powershell
npm start -- --close-browser
```

By default the process keeps Chromium open until Enter is pressed so the
operator can inspect the performer and scene pages.

## Current scope

The default run is count-only. It visits performer-page pagination, counts
unique `/scenes/<id>` links, and stops after `Next` is absent. The
`--single-scene` run prints raw observations before mapping to PostgreSQL
columns. Database save and `ScenePerformers` linking are deliberately not
implemented until the scene field mapping is reviewed.

The scene link selector is intentionally broad and may require tuning for the
actual Data18 DOM. `--close-browser` is for development/validation; normal
operator use should keep the browser open.

## Responsible use

Use the scraper in accordance with Data18's terms and applicable law. The
project does not include stealth-browser behavior or anti-bot bypasses.
The operator is expected to complete normal age confirmation and resolve any
site challenge manually.

# Data18 Scene Scraper

A Node.js and Playwright scraper that discovers Data18 scenes, extracts scene
and cast metadata, formats a database label, and saves scenes to Supabase.

The browser is visible by default so an operator can complete Data18 age
confirmation or any other manual challenge. The scraper does not download or
upload media.

## Table of Contents

- [Requirements](#requirements)
- [Installation](#installation)
- [Environment Setup](#environment-setup)
- [Running the Scraper](#running-the-scraper)
- [How Scraping Works](#how-scraping-works)
- [Scene Field Extraction](#scene-field-extraction)
- [Cast Classification](#cast-classification)
- [Network and Site Mapping](#network-and-site-mapping)
- [TeleLabel Generation](#telelabel-generation)
- [Title Formatting](#title-formatting)
- [Database Behavior](#database-behavior)
- [Validation and Troubleshooting](#validation-and-troubleshooting)
- [Project Structure](#project-structure)
- [Responsible Use](#responsible-use)

## Requirements

- Windows with PowerShell
- Node.js 22 or newer
- npm
- Playwright Chromium
- A Supabase project containing the required tables and columns

## Installation

```powershell
npm install
npx playwright install chromium
Copy-Item .env.example .env
```

On systems where PowerShell blocks `npm.ps1`, run npm through `npm.cmd` or
`cmd.exe`:

```powershell
npm.cmd install
npm.cmd run check
```

## Environment Setup

Create `.env` from `.env.example`, then set the desired URL and database
credentials:

```dotenv
DATA18_PERFORMER_URL=https://www.data18.com/name/ellie-nova
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SECRET_KEY=your-secret-key
# SUPABASE_SERVICE_ROLE_KEY=or-this-key
# SUPABASE_KEY=or-this-key
```

Configuration is loaded from `src/config.js`:

- `DATA18_PERFORMER_URL` controls the default performer page.
- `SUPABASE_URL` is required for Supabase access.
- `SUPABASE_SECRET_KEY` is the preferred database key.
- If `SUPABASE_SECRET_KEY` is absent, `SUPABASE_SERVICE_ROLE_KEY` is used.
- If both are absent, `SUPABASE_KEY` is used.

The scraper validates Supabase credentials before scene saving. Database
operations require a key with access to:

- `Performers`
- `Scenes`
- `ScenePerformers`
- `Distributor Options`
- `Network Studio Options`

## Running the Scraper

The browser is visible and Chromium starts maximized.

### Package script shortcuts

The scripts below include a `no-stills` or `with-stills` version for every
workflow:

```powershell
# Scrape one exact scene URL
npm run scrape:scene:no-stills -- "https://www.data18.com/scenes/1355464-bratty-bitches"
npm run scrape:scene:with-stills -- "https://www.data18.com/scenes/1355464-bratty-bitches"

# Scrape all scenes for a performer name entered in the terminal
npm run scrape:performer:no-stills -- "Ellie Nova"
npm run scrape:performer:with-stills -- "Ellie Nova"

# Scrape only 10 scenes for a performer name
npm run scrape:performer-limit:no-stills -- 10 "Ellie Nova"
npm run scrape:performer-limit:with-stills -- 10 "Ellie Nova"

# Scrape every performer listed in data\performers.txt
npm run scrape:all-performers:no-stills
npm run scrape:all-performers:with-stills
```

Put one performer name on each line in `data\performers.txt`:

```text
Ellie Nova
Stella Nash
Luna Star
```

Available scripts:

| Script                               | Prompted input                   |
| ------------------------------------ | -------------------------------- |
| `scrape:scene:no-stills`             | Scene URL                        |
| `scrape:scene:with-stills`           | Scene URL                        |
| `scrape:performer:no-stills`         | Performer name                   |
| `scrape:performer:with-stills`       | Performer name                   |
| `scrape:performer-limit:no-stills`   | Scene limit, then performer name |
| `scrape:performer-limit:with-stills` | Scene limit, then performer name |
| `scrape:all-performers:no-stills`    | Names from `data\performers.txt` |
| `scrape:all-performers:with-stills`  | Names from `data\performers.txt` |

### Scrape reports

Every run automatically creates both a readable text report and a CSV report
in the project-level `reports` directory:

```text
reports\scrape-2026-12-30T12-00-00-000Z.txt
reports\scrape-2026-12-30T12-00-00-000Z.csv
reports\scrape-2026-12-30T12-00-00-000Z.log
```

The text report provides a human-readable status for each scene, including:

- Saved, skipped, or error status
- Data18 scene ID and source URL
- Database insert or update action
- Missing scene fields
- Scene-detail scraping errors
- Supabase save or performer-link errors

The CSV report contains one row per scene and can be opened in Excel or
imported by other tools.

To view CSV reports as a spreadsheet in VS Code:

1. Install the recommended **Rainbow CSV** extension.
2. Open a file from `reports\`.
3. Confirm the VS Code status bar shows `CSV` (or run **Change Language Mode**
   and select `CSV`).
4. Click **Align** in the status bar or run **Rainbow CSV: Align** from the
   Command Palette for a spreadsheet-like view.

The `.log` report contains all browser and scraper console output captured
during the run. Normal runs do not print scrape activity to the terminal.

Use another log directory with `--log-dir`:

```powershell
npm start -- "Ellie Nova" --log-dir "C:\scene-scraper-logs"
```

### Scrape one default performer

```powershell
npm start -- --close-browser
```

The browser closes automatically after the run.

### Keep the browser open for inspection

```powershell
npm start
```

Press Enter in the terminal to close Chromium after the browser remains open.

### Count scenes without saving

```powershell
npm start -- --count-only --close-browser
```

### Open a performer and first scene in the inspection mode

```powershell
npm start -- --single-scene --close-browser
```

### Scrape and save one exact scene

```powershell
npm start -- --scene-url "https://www.data18.com/scenes/1408590" --close-browser
```

### Override the performer URL

```powershell
npm start -- --performer-url "https://www.data18.com/name/stella-nash" --close-browser
```

### CLI help

```powershell
npm start -- --help
```

## How Scraping Works

### Browser startup

`src/data18/browser.js` launches visible Playwright Chromium and creates a
browser context with `viewport: null`.

Data18 age-confirmation buttons containing `I AGREE` are clicked when present.
The scraper then waits for normal page loading. It does not use stealth
options or bypass protection.

### Performer scene discovery

The default run:

1. Opens the configured performer page.
2. Detects cards with IDs beginning with `item`.
3. Extracts the scene number, card title, URL, release date, thumbnail, VR
   label, and `With` performer links.
4. Visits each scene detail page.
5. Extracts detail-only fields.
6. Classifies cast performers.
7. Resolves network and site mappings.
8. Builds `TeleLabel`.
9. Inserts or updates the scene in Supabase.
10. Links existing confirmed performers in `ScenePerformers`.
11. Paginates until `Next` disappears or 100 pages are reached.

Duplicate card IDs are deduplicated during pagination.

### Scene-detail discovery

The `--scene-url` path opens the supplied URL directly, reads the full scene
detail, classifies cast, resolves network/site values, saves the scene, and
links existing confirmed performers.

### Skipped scenes

A bulk scrape skips a card when it has no Data18 scene number or no title.

## Scene Field Extraction

The following sections describe the source and fallback behavior for every
saved scene field.

### `Name`

The main performer name comes from:

1. The female cast name on the supplied performer page, in `--scene-url` mode
   when it can be identified.
2. The performer slug in `--performer-url`.
3. The default configured performer URL.

The `Name` field is never treated as a `Tag Partner` field.

### `Title`

The card title is the primary title.

For exact scene inspection, title fallback is:

1. `inspection.card.title`
2. The browser document title cleaned by removing Data18 suffixes and year text
3. `Untitled Scene`

Bulk scraping uses the scene-card title.

`Scenes.Title` is saved exactly as extracted. It is not cleaned or title-cased.
Only the title copy inside `Scenes.TeleLabel` is formatted.

### `Release Date`

The scraper reads the visible month-name date from Data18:

```text
December 25, 2026
```

It converts the value to ISO text without JavaScript `Date` timezone conversion:

```text
2026-12-25
```

Order:

1. Scene-detail date in single-scene mode.
2. Card date in bulk mode.
3. Scene-detail date when a card does not expose it.

No date is inferred from navigation order or page position.

### `Duration`

Duration is read from scene text and converted to whole seconds.

Accepted examples include:

- `00:35:42`
- `35:42`
- `35 minutes`
- `1 hour 20 minutes`
- `90 seconds`

An unrecognized duration is stored as `null`.

### `Story`

The scraper finds the `<b>Story</b>` block in Porn Scene Information.

It removes the `Story` label, normalizes whitespace and NBSP characters, and
stops before the following scene-description footer text.

### `Scene Type`

The scraper searches only within the `Porn Scene Information` section.

It reads bold text inside red `span` elements, for example:

```html
<span style="color: red;"><b>Family Roleplay</b></span>
```

Multiple matching labels are deduplicated and joined with commas.

If no matching label exists, `Scene Type` is `null`/empty.

### `Categories`

Categories are stored in `Scenes.Categories` as a JSON object.

Data18 category labels become JSON keys:

- The first unlabeled category values use `Category`.
- `Hair:` values use `Hair`.
- `Wearing:` values use `Wearing`.
- `Where:` values use `Where`.
- Unknown Data18 labels become dynamic JSON keys.

Example:

```json
{
  "Category": "Hardcore",
  "Hair": "Black Hair, Redheads",
  "Wearing": "Glasses, Heels",
  "Where": "Living Room"
}
```

Multiple values for one key are comma-separated. A missing category group is
not created as an empty JSON key.
Category links are read from both `div` and `p` category blocks, including
paragraph markup where `<b>Categories:</b>` is followed by one or more tag links.

### `Thumbnail URLs`

The primary thumbnail is read from `#playpriimage[src]` on the scene-detail
page.

It is stored as a one-item array:

```json
["https://example.com/thumbnail.jpg"]
```

A card thumbnail is not written to `Thumbnail URLs`.

### `Video Stills URLs`

Video still extraction opens `#photosview`, waits for `#photoview img`, and
builds still URLs from the first image and thumbnail count.

If the photo viewer cannot be opened or no image exists, an empty array is
stored as `null` in the scene object.

### `Source URL`

The scraper uses the first anchor inside `#moviewrap` as `Scenes.Source URL`.

### `Data18/IAFD URL`

The exact Data18 scene page URL is stored as a one-item array:

```json
["https://www.data18.com/scenes/1408590"]
```

This array is also the primary scene deduplication key.

### `Data18 Scene Id`

The numeric Data18 scene ID is read from the URL or scene card. It is stored
as text-compatible scene data, for example `1408590`.

### `Is VR Video?`

The bulk card checks for `VR video` text.

The exact-scene path also detects `VR` in the detail title. No VR field is
inferred from an unrelated category or performer name.

## Cast Classification

Cast classification is handled by `src/data18/cast-classifier.js`.

The male and trans lists are loaded from:

- `data/male-pornstars.json`
- `data/ts-pornstars.json`

### Performer-name normalization

The classifier uses:

- Unicode NFKC normalization
- NBSP replacement
- punctuation removal
- whitespace collapsing
- lowercase comparison

The original recognized name is retained in the output partner arrays.

### Priority 1: Data18 explicit cast counts

When a scene detail contains text such as:

```text
performed by 2 female and 2 male pornstar/s
```

the Data18 cast-list order is used:

1. The first female count becomes female partners.
2. The next male count becomes male partners.
3. Remaining recognized male or trans names are handled by JSON lists.
4. The main performer is excluded from all tag-partner arrays.

Names in both male and trans lists are classified as male because male-list
priority is applied first.

### Priority 2: Male/trans JSON fallback

When no explicit Data18 summary exists:

1. A male-list match becomes `Male Tag Partners`.
2. A trans-list match becomes `Trans Tag Partners`.
3. An unmatched cast name becomes `Female Tag Partners`.

Male-list matches take priority if a name exists in both lists.

### Result columns

- `Female Tag Partners`: array or `null`
- `Male Tag Partners`: array or `null`
- `Trans Tag Partners`: array or `null`

No performer is inserted into `Performers` by this process. Only existing
performers in the database are linked to the scene.

## Network and Site Mapping

Mapping is loaded from Supabase:

- `Distributor Options`
- `Network Studio Options`

Relevant columns:

- `Distributor`: parent network or distributor
- `Studio`: child studio or site

### Name normalization

Names are normalized with:

1. Unicode NFKC normalization
2. NBSP replacement
3. whitespace collapsing
4. lowercase comparison

Original Data18 or database names are retained in output values.

### `Network/Studio` precedence

The mapper applies these rules in order:

1. Data18 group name
2. Data18 network name
3. A uniquely resolved Data18 studio name
4. A uniquely resolved Data18 site name
5. A directly extracted studio or fallback site name
6. `null` when no value is available

Ambiguous mappings are not guessed.

### `Site/Webserie` precedence

The mapper applies these rules:

1. When group and studio both exist, use the studio.
2. When the studio is a uniquely mapped child, use the studio.
3. When a resolved site is mapped uniquely, use it.
4. Use a resolved webserie name when available.
5. Use `null` for network-only or unresolved standalone values.

### Mapping examples

POVD:

```text
Network/Studio = Porn Pros Sites
Site/Webserie = POVD
```

5K Teens:

```text
Network/Studio = 5K Sites
Site/Webserie = 5K Teens
```

Standalone studio:

```text
Network/Studio = New Sensations
Site/Webserie = null
```

Standalone network:

```text
Network/Studio = Mofos
Site/Webserie = null
```

## TeleLabel Generation

`Scenes.TeleLabel` is generated in `src/cli.js`.

Format:

```text
Main Performer & Female Partners & Trans Partners
(# Network/Studio - Site/Webserie)
(~ Formatted Scene Title)
```

Actual example:

```text
Lacee Rose & Stella Nash (# TeamSkeet - Daughter Swap) (~ Caught Under The Mistletoe, So Our Step-Dads Swapped Us)
```

Generation rules:

- The main performer is always first.
- Female tag partners follow in cast-list order.
- Trans tag partners follow female partners.
- Male tag partners are excluded.
- Names are whitespace-normalized.
- Duplicate names are removed case-insensitively while preserving order.
- Network and site are written as `Network - Site` when both exist.
- Only the network or only the site is used when that is all that is available.
- The `(# ...)` segment is omitted if neither network nor site exists.
- The `(~ ...)` segment is omitted if no title exists.
- The label is `null` if no name, network, site, or title is available.

## Title Formatting

`Scenes.TeleLabel` formats a copy of the scene title through
`src/title-formatter.js`.

`Scenes.Title` remains unformatted.

The formatter loads rules from:

```text
data/title-formatter-configurations.json
```

### Invalid-character cleaning

The TeleLabel title formatter:

- Replaces NBSP with a normal space.
- Replaces `/` with `&`.
- Replaces `:` with ` -`.
- Removes `\`, `*`, `?`, `"`, `<`, `>`, `|`, and `:`.
- Collapses repeated whitespace.
- Trims leading and trailing whitespace.

### Title casing

Formatting includes:

- First-word capitalization
- Ordinary word title casing
- Configured exact-word overrides
- Configured small-word lowercase handling
- Configured always-uppercase acronyms
- Roman numerals
- Ordinals
- Hyphenated words
- Possessives
- Alphanumeric tokens
- Parenthesized text
- `Ft.` normalization

For example:

```text
caught under the mistletoe, so our step-dads swapped us
```

becomes:

```text
Caught Under The Mistletoe, So Our Step-Dads Swapped Us
```

The configuration currently provides `always_uppercase`,
`exact_words`, and `small_words` lists.

## Database Behavior

### Scene matching

`SupabaseRepository.saveScene()` first searches for an exact Data18 URL in:

```text
Scenes."Data18/IAFD URL"
```

If no URL match exists, it falls back to `Scenes."Data18 Scene Id"`.

Matching rules:

- More than one matching row throws an error.
- No match inserts a new scene.
- One match updates the existing scene.

### Insert behavior

All generated scene fields are sent in the `Scenes.insert(scene)` object.

### Update behavior

For updates, only these scraped fields are eligible to change:

- `Name`
- `Release Date`
- `Duration`
- `Female Tag Partners`
- `Male Tag Partners`
- `Network/Studio`
- `Site/Webserie`
- `Title`
- `Video Stills URLs`
- `TeleLabel`
- `Is VR Video?`
- `Trans Tag Partners`
- `Story`
- `Categories`
- `Scene Type`

All other columns—including `Name`, `Thumbnail URLs`, `Source URL`, the Data18
identity fields, and user-managed fields such as `Favorite`, `TeleSave?`, and
`Telegram Link`—are left unchanged on an existing row. For eligible fields,
every rescrape sends a value: explicit nulls remain null, and undefined scrape
values are converted to null. This replaces or clears every field in the
update allowlist above on each rescrape.

### Performer linking

After a scene is inserted or updated:

1. Main performer names and tag partners are collected.
2. Existing names are looked up in `Performers`.
3. Existing performer IDs are linked through `ScenePerformers`.
4. Missing performers are ignored.
5. Duplicate scene/performer links use an upsert.

The scraper does not create new performer records.

## Validation and Troubleshooting

### Prettier and ESLint

Format JavaScript, JSON, and Markdown files:

```powershell
npm.cmd run format
```

Check formatting without modifying files:

```powershell
npm.cmd run format:check
```

Run ESLint:

```powershell
npm.cmd run lint
```

Apply ESLint fixes:

```powershell
npm.cmd run lint:fix
```

Run syntax checks, ESLint, and the Prettier check together:

```powershell
npm.cmd run validate
```

### Syntax validation

Run all configured JavaScript syntax checks:

```powershell
npm.cmd run check
```

If npm scripts are unavailable in PowerShell, run the underlying checks
directly:

```powershell
node --check src\cli.js
node --check src\config.js
node --check src\data18\browser.js
node --check src\data18\cast-classifier.js
node --check src\db\supabase-repository.js
node --check src\title-formatter.js
```

### Validate title formatting

Import the formatter from Node:

```powershell
node -e "import('./src/title-formatter.js').then(({ formatTitle }) => console.log(formatTitle('caught under the mistletoe, so our step-dads swapped us')))"`
```

Expected result:

```text
Caught Under The Mistletoe, So Our Step-Dads Swapped Us
```

### Validate one scene

```powershell
npm start -- --scene-url "https://www.data18.com/scenes/1408590" --close-browser
```

Confirm the terminal output and saved Supabase values for:

- `Title`
- `TeleLabel`
- `Scene Type`
- `Categories`
- `Network/Studio`
- `Site/Webserie`
- `Female Tag Partners`
- `Male Tag Partners`
- `Trans Tag Partners`

### Common issues

**Supabase credentials are missing**

Set `SUPABASE_URL` and one supported key in `.env`.

**Chromium does not open**

Install it with:

```powershell
npx playwright install chromium
```

**No scene cards are found**

- Confirm the performer URL.
- Complete age confirmation manually.
- Inspect the DOM when the browser remains open.
- Confirm that Data18 card elements still have IDs beginning with `item`.

**Cast partners are wrong**

- Confirm the Data18 `performed by X female and Y male` text.
- Verify male/trans names in the JSON lists.
- Verify the name normalization and main performer slug.

**Network or site is wrong**

- Verify `Distributor Options`.
- Verify child mappings in `Network Studio Options`.
- Confirm that the child name is unique.
- Ambiguous names intentionally remain unresolved rather than guessed.

**A title is unchanged in `Scenes.Title`**

This is expected. Formatting is intentionally limited to the
`(~ Formatted Scene Title)` portion of `Scenes.TeleLabel`.

**npm scripts do not run in PowerShell**

Use `npm.cmd` or execute the Node commands directly.

## Project Structure

```text
src/
  cli.js                    CLI parsing and scene save assembly
  config.js                 Environment configuration
  data18/
    browser.js              Playwright and Data18 DOM extraction
    cast-classifier.js      Female/male/trans cast classification
  db/
    supabase-repository.js  Supabase reads, writes, and mapping
  title-formatter.js        TeleLabel-only title formatting

data/
  male-pornstars.json       Male performer lookup list
  ts-pornstars.json         Trans performer lookup list
  title-formatter-configurations.json
                             Acronym, exact-word, and small-word rules

.env.example
package.json
README.md
```

## Responsible Use

Use the scraper in accordance with Data18 terms and applicable law.

The project:

- Uses the normal visible Chromium browser.
- Requires manual completion of age confirmation or challenges.
- Does not include stealth behavior or anti-bot bypasses.
- Does not download or upload media files.

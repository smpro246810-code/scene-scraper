# Data18 Scene Scraper

This project is a from-scratch Playwright scraper for Data18 scene pages.
It uses a visible Chromium browser and is intended for supervised extraction:
the operator can observe the browser and guide DOM-field mapping.

The current milestone:

1. opens a Data18 performer page;
2. handles the Data18 age-confirmation button;
3. paginates the performer scene results until `Next` disappears;
4. extracts scene card and scene-detail fields;
5. saves scenes and confirmed performer links to Supabase;
6. does not download or upload media files.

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

Inspect and save one exact scene:

```powershell
npm start -- --scene-url "https://www.data18.com/scenes/1345949-two-girls-are-better-than-one" --close-browser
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

## Scene extraction

Scene cards provide:

- `#<number>` for `Scenes.Data18 Scene Id`;
- release date for `Scenes.Release Date`;
- card title for `Scenes.Title`;
- “With” performer links;
- studio/site label;
- VR label;
- scene URL;
- card thumbnail.

The primary thumbnail is read only from `#playpriimage[src]` on the scene
detail page. Card thumbnail URLs are not written to `Thumbnail URLs`.

`Scenes.Source URL` is read from the first anchor inside `#moviewrap`.
`Scenes.Data18/IAFD URL` stores the Data18 scene page URL.
`Scenes.Story` is read from the `<b>Story</b> - ...` block in the Porn Scene
Information section. The `Story` label is removed and whitespace is
normalized. Text after the story body, such as “Scene description provided by
site owner,” is not included.

`Scenes.Scene Type` is read from the bold red label in the Porn Scene
Information footer (for example, `BDSM`). Multiple labels are comma-separated.

`Scenes.Categories` is stored as a JSON object. It is parsed dynamically from
the `<b>Categories:</b>` section:

- Values with no label, including the first category anchors, are stored under
  `Category`;
- Labeled groups become JSON keys, such as `Ethnicity`, `Hair`, `Wearing`,
  and `Where`;
- Multiple values for a key are comma-separated in one string;
- New Data18 labels are added as new keys automatically;
- A missing category group is omitted instead of creating an empty key.
`Scenes.Story` is read from the `<b>Story</b> - ...` block in the Porn Scene
Information section. The `Story` label is removed; performer links and other
inline markup do not alter the normalized text.

Scene-detail cast HTML is used to split the card’s “With” performers.
Cast classification follows this priority exactly:

1. **Data18 `performed by` summary — highest priority**
   - If the scene detail contains `performed by X female and Y male`, use the
     Data18 counts instead of the JSON lists.
   - Cast links are read in Data18 cast-list order.
   - The first `X` names become `Female Tag Partners`.
   - The next `Y` names become `Male Tag Partners`.
   - The main performer is excluded from both tag arrays.
   - Male-list and trans-list matches are still checked for trans/male output
     handling.
   - Male-list names take priority if a name appears in both JSON lists.

2. **Male/trans JSON lists — fallback when `performed by` is missing**
   - Load `data/male-pornstars.json`.
   - Load `data/ts-pornstars.json`.
   - Match names using Unicode NFKC normalization, lowercase comparison,
     whitespace normalization, and punctuation removal.
   - Male-list matches become `Male Tag Partners`.
   - Trans-list matches become `Trans Tag Partners`.
   - Male-list priority wins if a name appears in both lists.
   - Names found in neither list become `Female Tag Partners`.

3. **Female fallback**
   - When no `performed by` summary exists and no JSON list identifies the
     person, the name is considered female.
   - This fallback does not apply to names matched in the male or trans lists.

Example: if a scene summary says `2 female and 2 male pornstar/s`, and the
cast DOM order is Lacee Rose, Stella Nash, Alex Charger, Juan Largo:

- Female Tag Partners contains Lacee Rose and Stella Nash;
- Male Tag Partners contains Alex Charger and Juan Largo;
- When Lacee Rose is the main performer page, Lacee Rose is removed from
  Female Tag Partners and remains represented by the scene's `Name` field.

No-summary fallback example:

```text
Cast: Britt Blair, Lacee Rose
Main performer: Lacee Rose
Male list: no match
Trans list: no match
```

Result:

- `Female Tag Partners`: `Britt Blair`;
- `Male Tag Partners`: null;
- `Trans Tag Partners`: null.

Female/male cast blocks are not matched by following arbitrary performer-profile
URLs. The scene-detail page is the only source used for cast gender.

Release dates are parsed as the literal date shown by Data18 and written as
`YYYY-MM-DD`. JavaScript `Date` timezone conversion is not used, preventing
timezone-based date reduction.

When a performer-page card does not expose a release date, the scene-detail
page is used as the fallback. `Release Date` is taken only from Data18 scene
date text, not from card position or navigation data.

## Network, studio, and site mapping

Network/site mapping uses the existing Supabase tables:

- `public."Distributor Options"` contains parent distributors/networks.
- `public."Network Studio Options"` contains child-studio-to-parent mappings.

`Network Studio Options` has two relevant columns:

- `Distributor`: parent network name;
- `Studio`: child studio/site name.

No JSON mapping file or new mapping table is used.

### Name normalization

Before matching, names are normalized by:

1. Unicode NFKC normalization;
2. whitespace replacement and trimming;
3. case folding to lowercase;
4. collapsing repeated whitespace.

The original Data18 or database name is retained in the output value.

### `Network/Studio` precedence

The mapper applies the following precedence exactly:

1. `group.name`;
2. `network.name`;
3. Look up `studio.name` and `site.name` in `Network Studio Options`;
   - if the name is a uniquely mapped child site, use its parent
     `Distributor` name;
4. Use `studio.name` if no parent mapping exists;
5. null.

For a fallback-only `site.name`, the site name is also used for G unless it
has a unique parent-child mapping.

Matching is case-insensitive and whitespace-normalized. Ambiguous child names
are not guessed. The two mapping tables are:

- `Distributor Options`: parent network names;
- `Network Studio Options`: child studio/site names and their parent
  distributor.

There is no separate `site_to_network` JSON or database table.

### `Site/Webserie` precedence

The mapper applies the following precedence exactly:

1. If group and studio both exist: studio name;
2. Else, if studio name is a uniquely mapped child site:
   `studio.name`;
3. Else, if site or webserie exists and resolves to a uniquely mapped child:
   resolved child name;
4. Else: null.

This means a standalone studio or standalone site is written to G, but not
automatically copied into H.

For a POVD child site, for example:

- `Network/Studio` = `Porn Pros Sites`;
- `Site/Webserie` = `POVD`.

For a 5K child site:

- `5K Teens` maps to `5K Sites`;
- `Network/Studio` = `5K Sites`;
- `Site/Webserie` = `5K Teens`.

For a standalone studio:

- Example: `3138000`, where Data18 has only `Studio: New Sensations`;
- `Network/Studio` = `New Sensations`;
- `Site/Webserie` = `null`.

For a standalone site:

- Example: `21398368`, where Data18 has only `Site: BJ World`;
- `Network/Studio` = `BJ World`;
- `Site/Webserie` = `null`.

For a network-only scene:

- Example: `Network: Mofos`;
- `Network/Studio` = `Mofos`;
- `Site/Webserie` = `null`.

The mapper returns the branch-selected text values. Pair URL hyperlink targets still need to be available in the destination schema and supplied from the Data18 group/network/studio/site/webserie anchors; the current `Scenes` write path only writes text to these two columns.

### Ambiguity and fallback

Ambiguous or unmapped child names are not guessed. The scraper uses the
extracted Data18 studio/site name as the fallback and logs or reports the
mapping result.

### Database updates

Scenes are matched primarily by the exact Data18 URL in
`Data18/IAFD URL`. `Data18 Scene Id` is used only as a fallback.

- An existing scene is updated.
- A new scene is inserted.
- `Network/Studio` and `Site/Webserie` are updated from the mapping result.
- Unresolved non-network values do not replace existing database values.
- `Network/Studio` and `Site/Webserie` can explicitly clear stale values
  when Data18 proves the mapping is now null.

The same scene save must also create `ScenePerformers` links only for existing
confirmed performers. Missing performers are ignored rather than inserted.

## Current scope

The default run counts and saves performer-page scenes, using the existing
database mapping tables. The `--single-scene` run prints raw observations.

The scene link selector is intentionally broad and may require tuning for the
actual Data18 DOM. `--close-browser` is for development/validation; normal
operator use should keep the browser open.

## Responsible use

Use the scraper in accordance with Data18's terms and applicable law. The
project does not include stealth-browser behavior or anti-bot bypasses.
The operator is expected to complete normal age confirmation and resolve any
site challenge manually.

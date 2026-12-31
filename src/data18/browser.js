import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { chromium } from "playwright";

const DEFAULT_TIMEOUT_MS = 45_000;

function durationToSeconds(value) {
  if (!value) return null;
  const text = value.trim();
  const clock = text.match(/^(?:(\d+):)?(\d{1,2}):(\d{2})$/);
  if (clock) return Number(clock[1] ?? 0) * 3600 + Number(clock[2]) * 60 + Number(clock[3]);

  let seconds = 0;
  let matched = false;
  const unitPattern = /(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b/gi;
  for (const match of text.matchAll(unitPattern)) {
    matched = true;
    const amount = Number(match[1]);
    const unit = match[2].toLowerCase();
    seconds += amount * (unit.startsWith("h") ? 3600 : unit.startsWith("m") ? 60 : 1);
  }
  return matched ? Math.round(seconds) : null;
}

async function collectVideoStills(page, timeoutMs) {
  const photoViewButton = page.locator("#photosview");
  if ((await photoViewButton.count()) === 0) {
    console.warn(`No #photosview control found on ${page.url()}`);
    return [];
  }

  const viewerHasImage = () => {
    const image = document.querySelector("#photoview img");
    return Boolean(image && (image.currentSrc || image.getAttribute("src")));
  };
  const waitForViewer = () =>
    page.waitForFunction(viewerHasImage, undefined, { timeout: Math.min(timeoutMs, 10_000) });

  try {
    await photoViewButton.first().scrollIntoViewIfNeeded({ timeout: 5_000 });
    await photoViewButton.first().click({ force: true, timeout: 5_000 });
    try {
      await waitForViewer();
    } catch {
      // Some Data18 pages bind the handler to the div and ignore synthetic mouse input.
      await photoViewButton.first().evaluate((element) => element.click());
      await waitForViewer();
    }
  } catch (error) {
    console.warn(`Could not open #photosview on ${page.url()}: ${error.message}`);
    return [];
  }

  const { imageUrl, thumbnailCount } = await page.evaluate(() => {
    const image = document.querySelector("#photoview img");
    const imageUrl = image?.currentSrc || image?.src || image?.getAttribute("src") || null;
    const thumbnails = document.querySelector("#th8thumbs");
    const imageCount = thumbnails?.querySelectorAll("img").length ?? 0;
    const thumbnailCount = imageCount || thumbnails?.querySelectorAll("a").length || 0;
    return { imageUrl, thumbnailCount };
  });
  if (!imageUrl) return [];

  const sequence = imageUrl.match(/^(.*?)(\d+)(\.[^./?#]+)([?#].*)?$/);
  if (!sequence) return [imageUrl];
  const start = Number(sequence[2]);
  const count = Math.max(1, thumbnailCount);
  return Array.from(
    { length: count },
    (_, offset) =>
      `${sequence[1]}${String(start + offset).padStart(sequence[2].length, "0")}${sequence[3]}${sequence[4] ?? ""}`,
  );
}

function printableText(value, limit = 1_600) {
  const text = (value ?? "").replace(/\s+/g, " ").trim();
  return text.length > limit ? `${text.slice(0, limit)}...` : text;
}

export async function launchVisibleBrowser() {
  const browser = await chromium.launch({
    headless: false,
    args: ["--start-maximized"],
  });

  const context = await browser.newContext({
    viewport: null,
  });

  return { browser, context };
}

async function countSceneUrlsAcrossPagination(page) {
  const seen = new Set();
  let pageNumber = 1;

  while (true) {
    const pageUrls = await page.evaluate(() => {
      const urls = new Set();
      for (const anchor of document.querySelectorAll("a[href]")) {
        const url = new URL(anchor.href);
        if (!/\/scenes\/\d+(?:-|\/|$)/.test(url.pathname)) continue;
        url.hash = "";
        urls.add(url.href);
      }
      return [...urls];
    });

    for (const url of pageUrls) seen.add(url);
    const next = page.locator("#pagination_bar").getByText("Next", { exact: true });
    if ((await next.count()) === 0) break;

    try {
      await next.first().click({ timeout: 5_000 });
      await page.waitForTimeout(2_500);
      pageNumber += 1;
    } catch (error) {
      console.log(`Could not click Next: ${error.message}`);
      break;
    }

    if (pageNumber > 100) {
      console.log("Safety limit reached: stopped after 100 pagination pages.");
      break;
    }
  }

  return { count: seen.size, pageCount: pageNumber };
}

async function collectSceneCards(page, timeoutMs, sceneLimit = null) {
  const cardsById = new Map();
  let pageNumber = 1;

  while (true) {
    await page.waitForSelector('[id^="item"]', { timeout: timeoutMs }).catch(() => {});
    const cards = await page.evaluate(() => {
      const parseDate = (text) => {
        const match = text.match(
          /(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4}/i,
        );
        return match?.[0] ?? null;
      };

      return [...document.querySelectorAll('[id^="item"]')].map((card) => {
        const text = (card.innerText ?? "")
          .replace(/\u00a0/g, " ")
          .replace(/\s+/g, " ")
          .trim();
        const numberMatch = text.match(/#(\d+)/);
        const titleLink = card.querySelector(".gen12.bold");
        const sceneLink =
          titleLink?.closest("a") ?? card.querySelector('a[href*="/scenes/"]:not([href*="#"])');
        const image = card.querySelector("img.yborder");
        const withParagraph = [...card.querySelectorAll("p")].find((paragraph) =>
          /^With:\s*/i.test((paragraph.textContent ?? "").trim()),
        );
        const studioParagraph = [...card.querySelectorAll("p")].find((paragraph) =>
          /^(Studio|Site):\s*/i.test((paragraph.textContent ?? "").trim()),
        );
        const withLinks = withParagraph
          ? [...withParagraph.querySelectorAll('a[href*="/name/"]')]
              .map((link) => ({
                name: (link.textContent ?? "")
                  .replace(/\u00a0/g, " ")
                  .replace(/\s+/g, " ")
                  .trim(),
                url: link.href,
              }))
              .filter((partner) => partner.name)
          : [];
        const studioLink = studioParagraph?.querySelector(
          'a[href*="/studios/"], a[href*="/sites/"]',
        );

        return {
          cardId: card.id,
          data18SceneNumber: numberMatch?.[1] ?? null,
          releaseDate: parseDate(text),
          title: (titleLink?.textContent ?? "").replace(/\s+/g, " ").trim() || null,
          sourceUrl: sceneLink?.href ? new URL(sceneLink.href).href : null,
          thumbnailUrl: image?.src ? new URL(image.src, location.href).href : null,
          isVr: /VR video/i.test(card.innerText ?? ""),
          label: studioParagraph
            ? (studioParagraph.textContent ?? "")
                .replace(/\u00a0/g, " ")
                .replace(/\s+/g, " ")
                .trim()
            : null,
          studioName: (studioLink?.textContent ?? "").replace(/\s+/g, " ").trim() || null,
          studioUrl: studioLink?.href ?? null,
          withPartners: withLinks,
        };
      });
    });

    for (const card of cards) {
      if (card.data18SceneNumber) cardsById.set(card.data18SceneNumber, card);
    }
    console.log(`Card page ${pageNumber}: ${cards.length} cards (${cardsById.size} unique so far)`);
    if (sceneLimit && cardsById.size >= sceneLimit) {
      console.log(`Scene limit reached: stopped after ${cardsById.size} unique scenes.`);
      break;
    }

    const next = page.locator("#pagination_bar").getByText("Next", { exact: true });
    if ((await next.count()) === 0) break;

    try {
      await next.first().click({ timeout: 5_000 });
      await page.waitForTimeout(2_500);
      pageNumber += 1;
    } catch (error) {
      console.log(`Could not click Next: ${error.message}`);
      break;
    }
    if (pageNumber > 100) break;
  }

  return [...cardsById.values()];
}

export async function inspectOneScene({
  context,
  sceneUrl,
  performerUrl,
  includeVideoStills = false,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}) {
  const detailPage = await context.newPage();
  detailPage.setDefaultTimeout(timeoutMs);
  await detailPage.goto(sceneUrl, { waitUntil: "domcontentloaded", timeout: timeoutMs });
  const detailAgree = detailPage.locator("button").filter({ hasText: /I\s*AGREE/i });
  if ((await detailAgree.count()) > 0) {
    await detailAgree.first().click({ timeout: 5_000 });
    await detailPage.waitForLoadState("domcontentloaded", { timeout: timeoutMs }).catch(() => {});
    await detailPage.waitForTimeout(2_000);
  }

  const detail = await detailPage.evaluate(() => {
    const body = (document.body?.innerText ?? "")
      .replace(/\u00a0/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const heading = [...document.querySelectorAll("h1,h2,h3,h4")].find((element) =>
      /Pornstars\s*\/\s*Cast/i.test(element.textContent ?? ""),
    );
    const container = heading?.parentElement ?? heading;
    const containerText = container ? (container.innerText ?? "").replace(/\s+/g, " ").trim() : "";
    const femaleMatch = containerText.match(/performed by\s+(\d+)\s+female/i);
    const maleMatch = containerText.match(/and\s+(\d+)\s+male/i);
    const names = [];
    const castBlocks = container
      ? [...container.querySelectorAll("div")]
          .filter((block) => block.querySelector(":scope > div a.bold.gen, a.bold.gen"))
          .filter((block) => {
            const text = block.querySelector("a.bold.gen")?.textContent ?? "";
            return text.trim().length > 0;
          })
      : [];
    if (container) {
      const seen = new Set();
      const castLinks = castBlocks.length
        ? castBlocks.map((block) => block.querySelector("a.bold.gen")).filter(Boolean)
        : [...container.querySelectorAll('a[href*="/name/"].bold.gen')];
      for (const link of castLinks) {
        const url = new URL(link.href);
        if (!/^\/name\/[^/]+\/?$/.test(url.pathname)) continue;
        const name = (link.textContent ?? "")
          .replace(/\u00a0/g, " ")
          .replace(/\s+/g, " ")
          .trim();
        const key = name.toLowerCase();
        if (name && !seen.has(key)) {
          seen.add(key);
          names.push(name);
        }
      }
    }
    const femaleCount = femaleMatch ? Number(femaleMatch[1]) : null;
    const maleCount = maleMatch ? Number(maleMatch[1]) : 0;
    const labeledValue = (label) => {
      const lowerBody = body.toLowerCase();
      const lowerLabel = `${label.toLowerCase()}:`;
      let start = lowerBody.indexOf(lowerLabel);
      if (start < 0) return null;
      start += lowerLabel.length;
      while (body[start] === " ") start += 1;
      const endMarkers = [" - ", " | ", " [Nav]", " Categories:", " Pornstars / Cast"];
      let end = body.length;
      for (const marker of endMarkers) {
        const markerIndex = body.indexOf(marker, start);
        if (markerIndex >= 0) end = Math.min(end, markerIndex);
      }
      return body.slice(start, end).replace(/\s+/g, " ").trim() || null;
    };
    const webserieName = labeledValue("Webserie");
    const releaseDateMatch = body.match(
      /(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4}/i,
    );
    const storyBold = [...document.querySelectorAll("b")].find((bold) =>
      /^Story$/i.test((bold.textContent ?? "").trim()),
    );
    const storyElement = storyBold?.closest("div, p") ?? null;
    let story = null;
    if (storyElement) {
      story = storyElement.cloneNode(true);
      const storyLabel = [...story.querySelectorAll("b")].find((bold) =>
        /^Story$/i.test((bold.textContent ?? "").trim()),
      );
      if (storyLabel) storyLabel.remove();
      story = (story.textContent ?? "")
        .replace(/\u00a0/g, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/^[\s]*[-–—]\s*/, "")
        .replace(/\s+/g, " ")
        .trim();
      if (!story) story = null;
    }
    const sceneHeading = [...document.querySelectorAll("h2")].find((heading) =>
      /^Porn Scene Information$/i.test((heading.textContent ?? "").trim()),
    );
    const sceneInfo = sceneHeading?.parentElement?.closest("div.gen12") ?? null;
    const sceneType = sceneInfo
      ? (() => {
          const labels = [...sceneInfo.querySelectorAll("span, font, b, strong")]
            .filter((element) => {
              const color = getComputedStyle(element).color;
              const red =
                color === "rgb(255, 0, 0)" ||
                /(?:^|;)\s*color\s*:\s*red\b/i.test(element.getAttribute("style") ?? "");
              return red && element.getClientRects().length > 0;
            })
            .flatMap((element) => {
              const boldLabels = [...element.querySelectorAll("b, strong")];
              return boldLabels.length ? boldLabels : [element];
            })
            .map((label) =>
              (label.textContent ?? "")
                .replace(/\u00a0/g, " ")
                .replace(/\s+/g, " ")
                .trim(),
            )
            .filter((value) => value && !/^x$/i.test(value));
          const explicitLabel = sceneInfo.textContent
            ?.match(/\bScene\s*Type\s*:\s*([^\n|]+)/i)?.[1]
            ?.trim();
          const values = explicitLabel ? [...labels, explicitLabel] : labels;
          return [...new Set(values)].join(", ") || null;
        })()
      : null;
    const categoriesElement = [...document.querySelectorAll("div, p")].find(
      (element) =>
        [...element.children].some((child) =>
          /^Categories:$/i.test((child.textContent ?? "").replace(/\u00a0/g, " ").trim()),
        ) && element.querySelectorAll('a[href*="/tags/"]').length > 0,
    );
    const categories = {};
    if (categoriesElement) {
      let currentKey = "Category";
      const append = (key, value) => {
        if (!key || !value) return;
        const name = key.trim();
        const values = value
          .replace(/\u00a0/g, " ")
          .replace(/\s+/g, " ")
          .replace(/[,;]+$/g, "")
          .trim();
        if (!values) return;
        categories[name] = categories[name] ? `${categories[name]}, ${values}` : values;
      };

      for (const node of categoriesElement.childNodes) {
        if (node.nodeType === Node.TEXT_NODE) {
          const text = (node.textContent ?? "")
            .replace(/\u00a0/g, " ")
            .replace(/\s+/g, " ")
            .replace(/^\s*,?\s*/, "")
            .replace(/,?\s*$/, "")
            .trim();
          if (text) append(currentKey, text);
          continue;
        }
        if (!(node instanceof HTMLElement)) continue;
        if (node.matches("b")) {
          const label = (node.textContent ?? "").replace(/:$/, "").trim();
          if (/^Categories$/i.test(label)) currentKey = "Category";
          else if (label) currentKey = label;
          continue;
        }
        if (node.matches("a")) {
          append(currentKey, node.textContent);
          continue;
        }
        if (node.matches("span")) {
          const label = (node.textContent ?? "")
            .replace(/\u00a0/g, " ")
            .replace(/:$/, "")
            .replace(/\s+/g, " ")
            .trim();
          if (label) currentKey = label;
        }
      }
    }
    const primaryImage = document.querySelector("#playpriimage");
    const primaryImageSrc = primaryImage
      ? primaryImage.getAttribute("src") || primaryImage.currentSrc || primaryImage.src
      : null;
    const movieWrap = document.querySelector("#moviewrap");
    const sourceLink = movieWrap?.querySelector("a[href]");
    const sceneTitle =
      document
        .querySelector("#topmedia #h1div h1 a")
        ?.textContent?.replace(/\u00a0/g, " ")
        .replace(/\s+/g, " ")
        .trim() ||
      document
        .querySelector("#topmedia #h1div h1")
        ?.textContent?.replace(/\u00a0/g, " ")
        .replace(/\s+/g, " ")
        .trim() ||
      null;
    return {
      title: sceneTitle || document.title,
      url: location.href,
      bodyPreview: body.slice(0, 3_500),
      releaseDate: releaseDateMatch?.[0] ?? null,
      story,
      sceneType,
      categories,
      durationText:
        body
          .match(
            /\bDuration\s*:\s*([^*|]+?)(?=\s*(?:\*|\||Movie Segment:|Site:|Categories:|$))/i,
          )?.[1]
          ?.trim() ?? null,
      thumbnailUrl: primaryImageSrc ? new URL(primaryImageSrc, location.href).href : null,
      sourceUrl: sourceLink?.href ? new URL(sourceLink.href, location.href).href : null,
      femaleCount,
      maleCount,
      groupName: labeledValue("Group"),
      networkName: labeledValue("Network"),
      studioName: labeledValue("Studio"),
      siteName: labeledValue("Site"),
      webserieName,
      castNames: names,
      femaleCastNames: femaleCount === null ? [] : names.slice(0, femaleCount),
      maleCastNames:
        maleCount === null ? [] : names.slice(femaleCount ?? 0, (femaleCount ?? 0) + maleCount),
    };
  });
  detail.durationSeconds = durationToSeconds(detail.durationText);
  detail.videoStillsUrls = includeVideoStills
    ? await collectVideoStills(detailPage, timeoutMs)
    : [];
  await detailPage.close();

  const card = null;

  console.log("\nSCENE INSPECTION");
  console.log(
    JSON.stringify(
      {
        card: card ?? null,
        detail,
      },
      null,
      2,
    ),
  );
  return { card: card ?? null, detail };
}

export async function scrapeSceneCards(
  context,
  performerUrl,
  repository,
  mainPerformerName,
  sceneLimit = null,
  includeVideoStills = false,
  timeoutMs = DEFAULT_TIMEOUT_MS,
) {
  const page = await context.newPage();
  page.setDefaultTimeout(timeoutMs);
  await page.goto(performerUrl, { waitUntil: "domcontentloaded", timeout: timeoutMs });
  const agreeButtons = page.locator("button").filter({ hasText: /I\s*AGREE/i });
  if ((await agreeButtons.count()) > 0) {
    await agreeButtons.first().click({ timeout: 5_000 });
    await page.waitForLoadState("domcontentloaded", { timeout: timeoutMs }).catch(() => {});
    await page.waitForTimeout(3_000);
  }

  const cards = await collectSceneCards(page, timeoutMs, sceneLimit);
  if (sceneLimit) {
    cards.splice(sceneLimit);
  }
  const partnerNames = cards.flatMap((card) => card.withPartners.map((partner) => partner.name));
  const allNames = [...new Set([mainPerformerName, ...partnerNames])];
  const performerMatches = await repository.getPerformerMatches(allNames);

  for (const card of cards) {
    card.femaleTagPartners = [];
    card.maleTagPartners = [];
  }

  const normalizeName = (name) =>
    name
      .replace(/\u00a0/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();

  for (const card of cards) {
    if (!card.sourceUrl) continue;
    const detailPage = await context.newPage();
    try {
      await detailPage.goto(card.sourceUrl, { waitUntil: "domcontentloaded", timeout: timeoutMs });
      const detailAgree = detailPage.locator("button").filter({ hasText: /I\s*AGREE/i });
      if ((await detailAgree.count()) > 0) {
        await detailAgree.first().click({ timeout: 5_000 });
        await detailPage
          .waitForLoadState("domcontentloaded", { timeout: timeoutMs })
          .catch(() => {});
        await detailPage.waitForTimeout(2_000);
      }

      const cast = await detailPage.evaluate(() => {
        const sceneHeading = [...document.querySelectorAll("h2")].find((heading) =>
          /^Porn Scene Information$/i.test((heading.textContent ?? "").trim()),
        );
        const sceneInfo = sceneHeading?.parentElement?.closest("div.gen12") ?? null;
        const sceneType = sceneInfo
          ? (() => {
              const labels = [...sceneInfo.querySelectorAll("span, font, b, strong")]
                .filter((element) => {
                  const color = getComputedStyle(element).color;
                  const red =
                    color === "rgb(255, 0, 0)" ||
                    /(?:^|;)\s*color\s*:\s*red\b/i.test(element.getAttribute("style") ?? "");
                  return red && element.getClientRects().length > 0;
                })
                .flatMap((element) => {
                  const boldLabels = [...element.querySelectorAll("b, strong")];
                  return boldLabels.length ? boldLabels : [element];
                })
                .map((label) =>
                  (label.textContent ?? "")
                    .replace(/\u00a0/g, " ")
                    .replace(/\s+/g, " ")
                    .trim(),
                )
                .filter((value) => value && !/^x$/i.test(value));
              const explicitLabel = sceneInfo.textContent
                ?.match(/\bScene\s*Type\s*:\s*([^\n|]+)/i)?.[1]
                ?.trim();
              const values = explicitLabel ? [...labels, explicitLabel] : labels;
              return [...new Set(values)].join(", ") || null;
            })()
          : null;
        const headings = [...document.querySelectorAll("h1,h2,h3,h4")].filter((heading) =>
          /Pornstars\s*\/\s*Cast/i.test(heading.textContent ?? ""),
        );
        const heading = headings[0];
        if (!heading) return { femaleCount: null, maleCount: null, names: [], sceneType };

        const container = heading.parentElement ?? heading;
        const text = (container.innerText ?? "").replace(/\s+/g, " ").trim();
        const femaleMatch = text.match(/performed by\s+(\d+)\s+female/i);
        const maleMatch = text.match(/and\s+(\d+)\s+male/i);
        const names = [];
        const seen = new Set();
        for (const link of container.querySelectorAll('a[href*="/name/"].bold.gen')) {
          const url = new URL(link.href);
          if (!/^\/name\/[^/]+\/?$/.test(url.pathname)) continue;
          const name = (link.textContent ?? "")
            .replace(/\u00a0/g, " ")
            .replace(/\s+/g, " ")
            .trim();
          const key = name.toLowerCase();
          if (name && !seen.has(key)) {
            seen.add(key);
            names.push(name);
          }
        }
        const primaryImage = document.querySelector("#playpriimage");
        const primaryImageSrc = primaryImage
          ? primaryImage.getAttribute("src") || primaryImage.currentSrc || primaryImage.src
          : null;
        const sourceLink = document.querySelector("#moviewrap a[href]");
        const labeledValue = (label) => {
          const bodyText = (document.body?.innerText ?? "")
            .replace(/\u00a0/g, " ")
            .replace(/\s+/g, " ")
            .trim();
          const lowerBody = bodyText.toLowerCase();
          const lowerLabel = `${label.toLowerCase()}:`;
          let start = lowerBody.indexOf(lowerLabel);
          if (start < 0) return null;
          start += lowerLabel.length;
          while (bodyText[start] === " ") start += 1;
          const endMarkers = [" - ", " | ", " [Nav]", " Categories:", " Pornstars / Cast"];
          let end = bodyText.length;
          for (const marker of endMarkers) {
            const markerIndex = bodyText.indexOf(marker, start);
            if (markerIndex >= 0) end = Math.min(end, markerIndex);
          }
          return bodyText.slice(start, end).replace(/\s+/g, " ").trim() || null;
        };
        const bodyText = (document.body?.innerText ?? "")
          .replace(/\u00a0/g, " ")
          .replace(/\s+/g, " ")
          .trim();
        const releaseDateMatch = bodyText.match(
          /(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4}/i,
        );
        const storyBold = [...document.querySelectorAll("b")].find((bold) =>
          /^Story$/i.test((bold.textContent ?? "").trim()),
        );
        const storyElement = storyBold?.closest("div, p") ?? null;
        let story = null;
        if (storyElement) {
          const clone = storyElement.cloneNode(true);
          const label = [...clone.querySelectorAll("b")].find((bold) =>
            /^Story$/i.test((bold.textContent ?? "").trim()),
          );
          if (label) label.remove();
          story =
            (clone.textContent ?? "")
              .replace(/\u00a0/g, " ")
              .replace(/^[\s]*[-–—]\s*/, "")
              .replace(/\s+/g, " ")
              .trim() || null;
        }
        const categoriesElement = [...document.querySelectorAll("div, p")].find(
          (element) =>
            [...element.children].some((child) =>
              /^Categories:$/i.test((child.textContent ?? "").replace(/\u00a0/g, " ").trim()),
            ) && element.querySelectorAll('a[href*="/tags/"]').length > 0,
        );
        const categories = {};
        if (categoriesElement) {
          let currentKey = "Category";
          for (const node of categoriesElement.childNodes) {
            if (node.nodeType === Node.TEXT_NODE) {
              const text = (node.textContent ?? "")
                .replace(/\u00a0/g, " ")
                .replace(/\s+/g, " ")
                .replace(/^\s*,?\s*/, "")
                .replace(/,?\s*$/, "")
                .trim();
              if (text)
                categories[currentKey] = categories[currentKey]
                  ? `${categories[currentKey]}, ${text}`
                  : text;
              continue;
            }
            if (!(node instanceof HTMLElement)) continue;
            if (node.matches("b")) {
              const label = (node.textContent ?? "").replace(/:$/, "").trim();
              if (/^Categories$/i.test(label)) currentKey = "Category";
              else if (label) currentKey = label;
              continue;
            }
            if (node.matches("a")) {
              const value = (node.textContent ?? "")
                .replace(/\u00a0/g, " ")
                .replace(/\s+/g, " ")
                .trim();
              if (value)
                categories[currentKey] = categories[currentKey]
                  ? `${categories[currentKey]}, ${value}`
                  : value;
              continue;
            }
            if (node.matches("span")) {
              const label = (node.textContent ?? "")
                .replace(/\u00a0/g, " ")
                .replace(/:$/, "")
                .replace(/\s+/g, " ")
                .trim();
              if (label) currentKey = label;
            }
          }
        }
        return {
          femaleCount: femaleMatch ? Number(femaleMatch[1]) : null,
          maleCount: maleMatch ? Number(maleMatch[1]) : 0,
          names,
          groupName: labeledValue("Group"),
          networkName: labeledValue("Network"),
          studioName: labeledValue("Studio"),
          siteName: labeledValue("Site"),
          webserieName: labeledValue("Webserie"),
          releaseDate: releaseDateMatch?.[0] ?? null,
          story,
          sceneType,
          categories,
          durationText:
            bodyText
              .match(
                /\bDuration\s*:\s*([^*|]+?)(?=\s*(?:\*|\||Movie Segment:|Site:|Categories:|$))/i,
              )?.[1]
              ?.trim() ?? null,
          thumbnailUrl: primaryImageSrc ? new URL(primaryImageSrc, location.href).href : null,
          sourceUrl: sourceLink?.href ? new URL(sourceLink.href, location.href).href : null,
        };
      });
      card.videoStillsUrls = includeVideoStills
        ? await collectVideoStills(detailPage, timeoutMs)
        : [];

      if (cast.thumbnailUrl) card.thumbnailUrl = cast.thumbnailUrl;
      if (cast.sourceUrl) card.externalSourceUrl = cast.sourceUrl;
      if (cast.releaseDate) card.releaseDate = cast.releaseDate;
      card.durationSeconds = durationToSeconds(cast.durationText);
      card.story = cast.story ?? null;
      card.categories = cast.categories ?? null;
      card.sceneType = cast.sceneType ?? null;
      card.groupName = cast.groupName ?? null;
      card.networkName = cast.networkName ?? null;
      card.detailStudioName = cast.studioName ?? null;
      card.detailSiteName = cast.siteName ?? null;
      card.detailWebserieName = cast.webserieName ?? null;
      card.castNames = cast.names ?? [];
      card.castFemaleCount = cast.femaleCount;
      card.castMaleCount = cast.maleCount;

      if (cast.femaleCount !== null && cast.names.length) {
        const femaleNames = cast.names.slice(0, cast.femaleCount).map(normalizeName);
        const maleCount = cast.maleCount ?? 0;
        const maleNames = cast.names
          .slice(cast.femaleCount, cast.femaleCount + maleCount)
          .map(normalizeName);
        for (const partner of card.withPartners) {
          const key = normalizeName(partner.name);
          if (key === normalizeName(mainPerformerName)) continue;
          if (femaleNames.includes(key)) card.femaleTagPartners.push(partner.name);
          if (maleNames.includes(key)) card.maleTagPartners.push(partner.name);
        }
      }
    } catch (error) {
      console.log(`Could not inspect scene cast ${card.sourceUrl}: ${error.message}`);
      card.scrapeError = error.message;
    } finally {
      await detailPage.close();
    }
  }

  await page.close();
  return { cards, performerMatches };
}

export async function openPerformerAndFirstScene({
  context,
  performerUrl,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  keepOpen = true,
  countOnly = false,
}) {
  const page = await context.newPage();
  page.setDefaultTimeout(timeoutMs);

  if (!countOnly) console.log(`\nOpening performer page: ${performerUrl}`);
  const performerResponse = await page.goto(performerUrl, {
    waitUntil: "domcontentloaded",
    timeout: timeoutMs,
  });
  if (!countOnly) console.log(`Performer HTTP status: ${performerResponse?.status() ?? "unknown"}`);

  await page.waitForLoadState("domcontentloaded", { timeout: timeoutMs }).catch(() => {});

  let ageGateAccepted = false;
  const agreeButtons = page.locator("button").filter({ hasText: /I\s*AGREE/i });
  if ((await agreeButtons.count()) > 0) {
    try {
      await agreeButtons.first().click({ timeout: 5_000 });
      ageGateAccepted = true;
      await page.waitForLoadState("domcontentloaded", { timeout: timeoutMs }).catch(() => {});
      await page.waitForTimeout(3_000);
    } catch (error) {
      console.log(`Could not click age-gate button: ${error.message}`);
    }
  }

  if (ageGateAccepted && !countOnly) {
    console.log("Age-confirmation button clicked.");
  }

  await page.waitForTimeout(2_000);

  if (countOnly) {
    const result = await countSceneUrlsAcrossPagination(page);
    console.log(`SCENE COUNT: ${result.count}`);

    if (keepOpen) {
      const rl = readline.createInterface({ input, output });
      console.log("\nThe browser will remain open. Inspect it, then press Enter to close.");
      await rl.question("");
      rl.close();
    }

    return {
      performerUrl: page.url(),
      sceneCount: result.count,
      pageCount: result.pageCount,
    };
  }

  const performerSnapshot = await page.evaluate(() => ({
    title: document.title,
    url: location.href,
    bodyText: document.body?.innerText?.replace(/\s+/g, " ").trim().slice(0, 2_500) ?? "",
    ageGateElements: [...document.querySelectorAll("*")]
      .filter((element) =>
        /^I\s*AGREE$|^ENTER$/i.test((element.textContent ?? "").replace(/\s+/g, " ").trim()),
      )
      .slice(0, 20)
      .map((element) => ({
        tag: element.tagName,
        text: (element.textContent ?? "").replace(/\s+/g, " ").trim(),
        id: element.id,
        className: typeof element.className === "string" ? element.className : "",
        href: element.href ?? "",
        outerHTML: element.outerHTML?.slice(0, 800) ?? "",
        parentOuterHTML: element.parentElement?.outerHTML?.slice(0, 1_200) ?? "",
      })),
    anchors: [...document.querySelectorAll("a[href]")]
      .map((anchor) => ({
        text: (anchor.textContent ?? "").replace(/\s+/g, " ").trim(),
        href: anchor.href,
      }))
      .filter((anchor) => anchor.href && anchor.text)
      .slice(0, 300),
  }));

  console.log("\nPERFORMER PAGE");
  console.log(`Title: ${performerSnapshot.title}`);
  console.log(`Final URL: ${performerSnapshot.url}`);
  console.log(`Body preview: ${printableText(performerSnapshot.bodyText, 2_500)}`);
  console.log("Age-gate elements:");
  for (const element of performerSnapshot.ageGateElements) {
    console.log(JSON.stringify(element));
  }

  const sceneAnchors = await page.evaluate(() => {
    const isLikelyScene = (anchor) => {
      const href = anchor.href.toLowerCase();
      const text = (anchor.textContent ?? "").replace(/\s+/g, " ").trim();
      if (!href.includes("data18.com")) return false;

      return (
        /\/(scene|scenes|video|videos)\//.test(href) ||
        /\/(scene|scenes|video|videos)\b/.test(href) ||
        /(?:scene|video)\s*#/i.test(text)
      );
    };

    const unique = new Map();
    for (const anchor of document.querySelectorAll("a[href]")) {
      if (!isLikelyScene(anchor)) continue;
      const url = new URL(anchor.href);
      url.hash = "";
      const href = url.href;
      if (/\/name\/[^/?#]+(?:\/[^/?#]+)?\/?$/.test(url.pathname)) continue;
      if (/\/scenes\/?$/.test(url.pathname)) continue;
      const text = (anchor.textContent ?? "").replace(/\s+/g, " ").trim();
      if (!unique.has(href)) unique.set(href, { text, href });
    }
    return [...unique.values()].slice(0, 100);
  });

  console.log(`\nLikely scene links found: ${sceneAnchors.length}`);
  for (const [index, anchor] of sceneAnchors.entries()) {
    console.log(`[${index + 1}] ${anchor.text || "(no text)"} -> ${anchor.href}`);
  }

  if (!sceneAnchors.length) {
    console.log(
      "\nNo likely scene link was identified. The browser remains available for manual inspection.",
    );
  } else {
    const scene = sceneAnchors[0];
    console.log(`\nOpening first likely scene: ${scene.text || "(no text)"} -> ${scene.href}`);

    const sceneResponse = await page.goto(scene.href, {
      waitUntil: "domcontentloaded",
      timeout: timeoutMs,
    });
    await page.waitForTimeout(3_000);

    const sceneSnapshot = await page.evaluate(() => {
      const bodyText = document.body?.innerText?.replace(/\s+/g, " ").trim().slice(0, 12_000) ?? "";
      const textAfter = (label, followingLabel) => {
        const lowerText = bodyText.toLowerCase();
        const lowerLabel = label.toLowerCase();
        const token = label === "Story" ? "story -" : `${lowerLabel}:`;
        const start = lowerText.indexOf(token);
        if (start < 0) return null;
        let valueStart = start + token.length;
        while (/[\s:]/.test(bodyText[valueStart] ?? "")) valueStart += 1;
        const followingStart = followingLabel
          ? lowerText.indexOf(followingLabel.toLowerCase(), valueStart)
          : -1;
        const valueEnd = followingStart >= 0 ? followingStart : bodyText.length;
        return (
          bodyText
            .slice(valueStart, valueEnd)
            .replace(/^[^\w]+/, "")
            .trim() || null
        );
      };

      return {
        title: document.title,
        url: location.href,
        bodyText,
        html: document.documentElement?.outerHTML?.slice(0, 35_000) ?? "",
        candidateFields: {
          sceneId: location.pathname.match(/\/scenes\/(\d+)/)?.[1] ?? null,
          releaseDate: textAfter("Movie Release date", "[Nav] Duration"),
          duration: textAfter("Duration", "Movie Segment"),
          site: textAfter("Site", "Movie"),
          movie: textAfter("Movie", "Categories"),
          categories: textAfter("Categories", "Ethnicity"),
          description: textAfter("Story", "Scene description"),
        },
        anchors: [...document.querySelectorAll("a[href]")]
          .map((anchor) => ({
            text: (anchor.textContent ?? "").replace(/\s+/g, " ").trim(),
            href: anchor.href,
          }))
          .filter((anchor) => anchor.href && anchor.text)
          .slice(0, 250),
        images: [...document.querySelectorAll("img[src]")]
          .map((image) => ({
            alt: image.alt ?? "",
            src: image.src,
          }))
          .slice(0, 100),
      };
    });

    console.log("\nSCENE PAGE");
    console.log(`HTTP status: ${sceneResponse?.status() ?? "unknown"}`);
    console.log(`Title: ${sceneSnapshot.title}`);
    console.log(`Final URL: ${sceneSnapshot.url}`);
    console.log(`Candidate fields:\n${JSON.stringify(sceneSnapshot.candidateFields, null, 2)}`);
    console.log(`Body preview:\n${printableText(sceneSnapshot.bodyText, 12_000)}`);
    console.log("\nScene links:");
    for (const [index, anchor] of sceneSnapshot.anchors.entries()) {
      console.log(`[${index + 1}] ${anchor.text} -> ${anchor.href}`);
    }
    console.log("\nScene images:");
    for (const [index, image] of sceneSnapshot.images.entries()) {
      console.log(`[${index + 1}] ${image.alt || "(no alt)"} -> ${image.src}`);
    }
  }

  if (keepOpen) {
    const rl = readline.createInterface({ input, output });
    console.log("\nThe browser will remain open. Inspect it, then press Enter to close.");
    await rl.question("");
    rl.close();
  }

  return {
    performerUrl: performerSnapshot.url,
    sceneLinks: sceneAnchors,
  };
}

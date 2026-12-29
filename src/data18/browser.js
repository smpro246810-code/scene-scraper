import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { chromium } from "playwright";

const DEFAULT_TIMEOUT_MS = 45_000;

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
    console.log(`Pagination page ${pageNumber}: ${pageUrls.length} unique scene links (${seen.size} unique so far)`);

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

export async function openPerformerAndFirstScene({
  context,
  performerUrl,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  keepOpen = true,
  countOnly = false,
}) {
  const page = await context.newPage();
  page.setDefaultTimeout(timeoutMs);

  console.log(`\nOpening performer page: ${performerUrl}`);
  const performerResponse = await page.goto(performerUrl, {
    waitUntil: "domcontentloaded",
    timeout: timeoutMs,
  });
  console.log(`Performer HTTP status: ${performerResponse?.status() ?? "unknown"}`);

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

  if (ageGateAccepted) {
    console.log("Age-confirmation button clicked.");
  }

  await page.waitForTimeout(2_000);

  const performerSnapshot = await page.evaluate(() => ({
    title: document.title,
    url: location.href,
    bodyText: document.body?.innerText?.replace(/\s+/g, " ").trim().slice(0, 2_500) ?? "",
    ageGateElements: [...document.querySelectorAll("*")]
      .filter((element) => /^I\s*AGREE$|^ENTER$/i.test((element.textContent ?? "").replace(/\s+/g, " ").trim()))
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

  if (countOnly) {
    const result = await countSceneUrlsAcrossPagination(page);
    console.log(`\nSCENE COUNT: ${result.count}`);
    console.log(`PAGINATION PAGES VISITED: ${result.pageCount}`);

    if (keepOpen) {
      const rl = readline.createInterface({ input, output });
      console.log("\nThe browser will remain open. Inspect it, then press Enter to close.");
      await rl.question("");
      rl.close();
    }

    return {
      performerUrl: performerSnapshot.url,
      sceneCount: result.count,
      pageCount: result.pageCount,
    };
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
        return bodyText.slice(valueStart, valueEnd).replace(/^[^\w]+/, "").trim() || null;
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

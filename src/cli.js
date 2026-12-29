import { config } from "./config.js";
import {
  launchVisibleBrowser,
  openPerformerAndFirstScene,
  scrapeSceneCards,
} from "./data18/browser.js";
import { createCastClassifier } from "./data18/cast-classifier.js";
import { SupabaseRepository } from "./db/supabase-repository.js";
import { formatTitle } from "./title-formatter.js";

function mainPerformerNameFromUrl(url) {
  const slug = new URL(url).pathname.split("/").filter(Boolean).at(-1) ?? "";
  return slug
    .split("-")
    .map((part) => (part ? `${part[0].toUpperCase()}${part.slice(1)}` : ""))
    .join(" ");
}

function toIsoDate(value) {
  if (!value) return null;
  const match = value.match(
    /(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s+(\d{4})/i,
  );
  if (!match) return null;
  const monthNames = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ];
  const month = monthNames.findIndex((name) => name.toLowerCase() === match[1].toLowerCase()) + 1;
  if (month <= 0) return null;
  return `${match[3]}-${String(month).padStart(2, "0")}-${String(Number(match[2])).padStart(2, "0")}`;
}

function normalizeName(value) {
  return String(value ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildTeleLabel({
  mainPerformerName,
  femaleTagPartners,
  transTagPartners,
  networkStudio,
  siteWebserie,
  title,
}) {
  const names = [
    normalizeName(mainPerformerName),
    ...(femaleTagPartners ?? []).map(normalizeName),
    ...(transTagPartners ?? []).map(normalizeName),
  ].filter(Boolean);
  const uniqueNames = [...new Map(names.map((name) => [name.toLowerCase(), name])).values()];
  const network = normalizeName(networkStudio);
  const site = normalizeName(siteWebserie);
  const sceneTitle = normalizeName(title);

  const parts = [];
  if (uniqueNames.length) parts.push(uniqueNames.join(" & "));
  if (network || site) {
    const networkAndSite = network && site ? `${network} - ${site}` : network || site;
    parts.push(`(# ${networkAndSite})`);
  }
  if (sceneTitle) parts.push(`(~ ${formatTitle(sceneTitle)})`);
  return parts.join(" ") || null;
}

function readArgs(argv) {
  const args = {
    performerUrl: config.performerUrl,
    keepOpen: true,
    countOnly: false,
    singleScene: false,
    sceneUrl: null,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--performer-url") {
      args.performerUrl = argv[++index];
    } else if (argument === "--close-browser") {
      args.keepOpen = false;
    } else if (argument === "--count-only") {
      args.countOnly = true;
    } else if (argument === "--single-scene") {
      args.singleScene = true;
    } else if (argument === "--scene-url") {
      args.sceneUrl = argv[++index];
    } else if (argument === "--help") {
      args.help = true;
    } else {
      throw new Error(`Unknown argument: ${argument}`);
    }
  }

  if (!args.performerUrl) {
    throw new Error("--performer-url requires a value");
  }

  return args;
}

function printHelp() {
  console.log(`
Data18 visible-browser scene discovery

Usage:
  npm start -- [options]

Options:
  --performer-url <url>  Data18 performer page (default: Ellie Nova)
  --close-browser        Close Chromium instead of waiting for Enter
  --count-only           Only count unique scene URLs
  --single-scene         Run the previous scene-discovery/scene-opening mode
  --scene-url <url>      Inspect one Data18 scene URL and print extracted card/cast data
  --help                 Show this help

By default this command extracts Data18 performer scene cards, saves scenes,
and links existing confirmed performers. It does not download media.
`);
}

try {
  const args = readArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
  } else {
    const { browser, context } = await launchVisibleBrowser();
    try {
      if (args.sceneUrl) {
        const { inspectOneScene } = await import("./data18/browser.js");
        const inspection = await inspectOneScene({
          context,
          sceneUrl: args.sceneUrl,
          performerUrl: args.performerUrl,
        });
        const repository = new SupabaseRepository({
          url: config.supabaseUrl,
          key: config.supabaseSecretKey,
        });
        const networkMappings = await repository.loadNetworkMappings();
        const classifyCast = createCastClassifier();
        const mainPerformerName =
          inspection.detail.femaleCastNames?.find((name) => name && name !== "") ??
          mainPerformerNameFromUrl(args.performerUrl);
        const castResult = classifyCast({
          castNames: inspection.detail.castNames ?? [],
          femaleCount: inspection.detail.femaleCount,
          maleCount: inspection.detail.maleCount,
          mainPerformerName,
        });
        const femaleTagPartners = castResult.femaleTagPartners;
        const maleTagPartners = castResult.maleTagPartners;
        const transTagPartners = castResult.transTagPartners;

        const sceneIdMatch = args.sceneUrl.match(/\/scenes\/(\d+)/);
        const detailTitle = (inspection.detail.title ?? "")
          .replace(/\s*,?\s*w\/\s+.+?\s+\(\d{4}\).*$/i, "")
          .replace(/\s*\(\d{4}\).*$/i, "")
          .replace(/\s*\|\s*DATA18.*$/i, "")
          .trim();
        const sceneId = inspection.card?.data18SceneNumber ?? sceneIdMatch?.[1] ?? null;
        const sceneTitle = inspection.card?.title ?? (detailTitle || "Untitled Scene");
        if (!sceneId) {
          throw new Error("Could not determine Data18 Scene Id from scene URL");
        }
        const networkAndSite = repository.mapNetworkAndSite(networkMappings, {
          groupName: inspection.detail.groupName,
          networkName: inspection.detail.networkName,
          studioName: inspection.detail.studioName,
          siteName: inspection.detail.siteName,
          webserieName: inspection.detail.webserieName,
        });

        const scene = {
          Name: mainPerformerName,
          "Release Date": toIsoDate(inspection.detail.releaseDate ?? inspection.card.releaseDate),
          Duration: inspection.detail.durationSeconds,
          Story: inspection.detail.story,
          "Scene Type": inspection.detail.sceneType ?? null,
          Categories: Object.keys(inspection.detail.categories ?? {}).length
            ? inspection.detail.categories
            : null,
          "Video Stills URLs": inspection.detail.videoStillsUrls?.length
            ? inspection.detail.videoStillsUrls
            : null,
          "Female Tag Partners": femaleTagPartners.length ? femaleTagPartners : null,
          "Male Tag Partners": maleTagPartners.length ? maleTagPartners : null,
          "Trans Tag Partners": transTagPartners.length ? transTagPartners : null,
          ...networkAndSite,
          Title: sceneTitle,
          TeleLabel: buildTeleLabel({
            mainPerformerName,
            femaleTagPartners,
            transTagPartners,
            networkStudio: networkAndSite["Network/Studio"],
            siteWebserie: networkAndSite["Site/Webserie"],
            title: sceneTitle,
          }),
          "Thumbnail URLs": inspection.detail.thumbnailUrl
            ? [inspection.detail.thumbnailUrl]
            : null,
          "Source URL": inspection.detail.sourceUrl,
          "Data18/IAFD URL": [args.sceneUrl],
          "Is VR Video?": inspection.card?.isVr ?? /\bVR\b/i.test(inspection.detail.title ?? ""),
          "Data18 Scene Id": sceneId,
        };
        const result = await repository.saveScene(scene);
        const performerNames = [
          mainPerformerName,
          ...femaleTagPartners,
          ...maleTagPartners,
          ...transTagPartners,
        ];
        const matches = await repository.getPerformerMatches(performerNames);
        const linkedIds = performerNames
          .map(
            (name) =>
              matches.get(
                name
                  .replace(/\u00a0/g, " ")
                  .replace(/\s+/g, " ")
                  .trim()
                  .toLowerCase(),
              )?.id,
          )
          .filter(Boolean);
        await repository.linkPerformers(result.id, linkedIds);
        console.log(`SAVED SCENE: #${sceneId} (${result.action})`);
      } else if (args.countOnly) {
        await openPerformerAndFirstScene({
          context,
          performerUrl: args.performerUrl,
          keepOpen: args.keepOpen,
          countOnly: true,
        });
      } else if (args.singleScene) {
        await openPerformerAndFirstScene({
          context,
          performerUrl: args.performerUrl,
          keepOpen: args.keepOpen,
          countOnly: false,
        });
      } else {
        const repository = new SupabaseRepository({
          url: config.supabaseUrl,
          key: config.supabaseSecretKey,
        });
        const networkMappings = await repository.loadNetworkMappings();
        const classifyCast = createCastClassifier();
        const mainPerformerName = mainPerformerNameFromUrl(args.performerUrl);
        const { cards, performerMatches } = await scrapeSceneCards(
          context,
          args.performerUrl,
          repository,
          mainPerformerName,
        );

        let saved = 0;
        for (const card of cards) {
          if (!card.data18SceneNumber || !card.title) {
            console.log(`Skipping incomplete card ${card.cardId ?? "(unknown)"}`);
            continue;
          }

          const networkAndSite = repository.mapNetworkAndSite(networkMappings, {
            groupName: card.groupName,
            networkName: card.networkName,
            studioName: card.detailStudioName,
            siteName: card.detailSiteName,
            webserieName: card.detailWebserieName,
          });
          const castResult = classifyCast({
            castNames: card.castNames ?? [],
            femaleCount: card.castFemaleCount,
            maleCount: card.castMaleCount,
            mainPerformerName,
          });
          const scene = {
            Name: mainPerformerName,
            "Release Date": toIsoDate(card.releaseDate),
            Duration: card.durationSeconds,
            Story: card.story,
            "Scene Type": card.sceneType ?? null,
            Categories:
              card.categories && Object.keys(card.categories).length ? card.categories : null,
            "Video Stills URLs": card.videoStillsUrls?.length ? card.videoStillsUrls : null,
            "Female Tag Partners": castResult.femaleTagPartners.length
              ? castResult.femaleTagPartners
              : null,
            "Male Tag Partners": castResult.maleTagPartners.length
              ? castResult.maleTagPartners
              : null,
            "Trans Tag Partners": castResult.transTagPartners.length
              ? castResult.transTagPartners
              : null,
            "Network/Studio": networkAndSite["Network/Studio"],
            "Site/Webserie": networkAndSite["Site/Webserie"],
            Title: card.title,
            TeleLabel: buildTeleLabel({
              mainPerformerName,
              femaleTagPartners: castResult.femaleTagPartners,
              transTagPartners: castResult.transTagPartners,
              networkStudio: networkAndSite["Network/Studio"],
              siteWebserie: networkAndSite["Site/Webserie"],
              title: card.title,
            }),
            "Thumbnail URLs": card.thumbnailUrl ? [card.thumbnailUrl] : null,
            "Source URL": card.externalSourceUrl ?? null,
            "Data18/IAFD URL": [card.sourceUrl],
            "Is VR Video?": card.isVr,
            "Data18 Scene Id": card.data18SceneNumber,
          };
          const result = await repository.saveScene(scene);

          const normalize = (name) =>
            name
              .replace(/\u00a0/g, " ")
              .replace(/\s+/g, " ")
              .trim()
              .toLowerCase();
          const linkedNames = [
            mainPerformerName,
            ...castResult.femaleTagPartners,
            ...castResult.maleTagPartners,
            ...castResult.transTagPartners,
          ];
          const performerIds = linkedNames
            .map((name) => performerMatches.get(normalize(name))?.id)
            .filter(Boolean);
          await repository.linkPerformers(result.id, performerIds);
          saved += 1;
          console.log(`Saved scene #${card.data18SceneNumber}: ${card.title} (${result.action})`);
        }
        console.log(`SCENES SAVED: ${saved}`);
        if (args.keepOpen) {
          const readline = await import("node:readline/promises");
          const rl = readline.createInterface({
            input: process.stdin,
            output: process.stdout,
          });
          await rl.question("\nBrowser and extraction complete. Press Enter to close.");
          rl.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
} catch (error) {
  console.error(`Fatal error: ${error.message}`);
  process.exitCode = 1;
}

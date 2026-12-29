import { config } from "./config.js";
import { launchVisibleBrowser, openPerformerAndFirstScene } from "./data18/browser.js";

function readArgs(argv) {
  const args = {
    performerUrl: config.performerUrl,
    keepOpen: true,
    countOnly: true,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--performer-url") {
      args.performerUrl = argv[++index];
    } else if (argument === "--close-browser") {
      args.keepOpen = false;
    } else if (argument === "--single-scene") {
      args.countOnly = false;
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
  --single-scene         Run the previous scene-discovery/scene-opening mode
  --help                 Show this help

By default this command counts unique scene links across performer-page
pagination and stops when Next disappears. It does not write to the database
or download media.
`);
}

try {
  const args = readArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
  } else {
    const { browser, context } = await launchVisibleBrowser();
    try {
      await openPerformerAndFirstScene({
        context,
        performerUrl: args.performerUrl,
        keepOpen: args.keepOpen,
        countOnly: args.countOnly,
      });
    } finally {
      await browser.close();
    }
  }
} catch (error) {
  console.error(`Fatal error: ${error.message}`);
  process.exitCode = 1;
}

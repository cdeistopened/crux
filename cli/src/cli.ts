#!/usr/bin/env bun

/**
 * crux — Content triage CLI powered by AI skills
 * Any URL → clean markdown with frontmatter
 */

import { ingest } from "./ingest.ts";
import { watch } from "./watch.ts";
import { digest } from "./digest.ts";
import { setup } from "./setup.ts";
import { configExists } from "./config-user.ts";
import {
  loadTracking,
  saveTracking,
  updateStatus,
  resolveId,
  loadLastRunIndex,
} from "./tracking.ts";

const VERSION = "1.0.0";

const HELP = `crux - Content triage powered by AI skills

Usage:
  crux setup                          First-run setup wizard
  crux ingest <url>                   Auto-detect source and ingest
  crux ingest --type <type> <url>     Explicit source type

  crux watch add <url>                Add a feed to watch
  crux watch list                     Show watched feeds
  crux watch remove <url>             Remove a feed
  crux watch import <opml-file>       Import feeds from OPML
  crux watch run [--digest]           Check all feeds for new items

  crux digest                         Synthesize recent output into a digest
  crux digest --hours 48              Digest items from last N hours
  crux digest --all                   Digest all items

  crux star <id>                      Star an item (by number or URL)
  crux dismiss <id>                   Dismiss an item

Types:  youtube, podcast, rss, web, pdf

Options:
  --output <dir>    Output directory (default: ./output/)
  --limit <n>       Max items to process
  --summarize       Add AI summary (web only)
  --list            List items without processing
  --raw             Raw article list, no AI digest (rss only)
  --analyze         Cost estimate without processing (pdf only)

Pass-through:
  crux ingest <url> -- <flags>        Forward flags to underlying script

Environment:
  GEMINI_API_KEY    Required for AI features. Get one at ai.google.dev
`;

function starItem(args: string[]): void {
  const id = args[0];
  if (!id) {
    console.error("Usage: crux star <number-or-url>");
    process.exit(1);
  }

  const url = resolveId(id);
  if (!url) {
    console.error(`Could not resolve "${id}" to a tracked item.`);
    console.log("Use a number from the last `crux watch run` output, or a URL substring.");
    process.exit(1);
  }

  const data = loadTracking();
  if (updateStatus(data, url, "starred")) {
    saveTracking(data);
    const item = data.items[url];
    console.log(`Starred: ${item.title}`);
    console.log(`  ${url}`);
  } else {
    console.error(`Not found in tracking: ${url}`);
  }
}

function dismissItem(args: string[]): void {
  const id = args[0];
  if (!id) {
    console.error("Usage: crux dismiss <number-or-url>");
    process.exit(1);
  }

  const url = resolveId(id);
  if (!url) {
    console.error(`Could not resolve "${id}" to a tracked item.`);
    process.exit(1);
  }

  const data = loadTracking();
  if (updateStatus(data, url, "dismissed")) {
    saveTracking(data);
    const item = data.items[url];
    console.log(`Dismissed: ${item.title}`);
  } else {
    console.error(`Not found in tracking: ${url}`);
  }
}

// Nudge to run setup if not configured
const command = process.argv[2];
if (!configExists() && command && !["setup", "help", "--help", "-h", "version", "--version", "-v"].includes(command)) {
  console.log("  Tip: Run `crux setup` to configure your interests and data directory.\n");
}

switch (command) {
  case "help":
  case "--help":
  case "-h":
  case undefined:
    console.log(HELP);
    process.exit(command === undefined ? 1 : 0);
    break;

  case "version":
  case "--version":
  case "-v":
    console.log(`crux v${VERSION}`);
    break;

  case "setup":
    await setup();
    break;

  case "ingest":
    await ingest(process.argv.slice(3));
    break;

  case "watch":
    await watch(process.argv.slice(3));
    break;

  case "digest":
    await digest(process.argv.slice(3));
    break;

  case "star":
    starItem(process.argv.slice(3));
    break;

  case "dismiss":
    dismissItem(process.argv.slice(3));
    break;

  default:
    console.error(`Unknown command: ${command}`);
    console.log(HELP);
    process.exit(1);
}

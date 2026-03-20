/**
 * crux watch — monitor feeds for new content
 *
 * Commands:
 *   crux watch add <url> [--name "..."] [--keywords "ai,llm"]
 *   crux watch list
 *   crux watch remove <url>
 *   crux watch run [--digest]
 *   crux watch <url>             (shorthand for add)
 */

import { readFileSync, writeFileSync, existsSync } from "fs";
import { resolve, extname, join } from "path";
import { XMLParser } from "fast-xml-parser";
import { fetchArticles, matchesKeywords, type FeedArticle } from "../shared/rss";
import { scrapeUrl } from "../shared/scrape";
import { detectType, type SourceType } from "./detect";
import { getDataDir } from "./config-user";
import {
  loadTracking,
  saveTracking,
  isKnown,
  addItem,
  saveLastRunIndex,
  getLastRunForStream,
  setLastRun,
  type TrackedItem,
} from "./tracking";
import { generateText, cleanOutput } from "../shared/ai";
import { ensureOutputDir, slugify, frontmatter, fmtDate } from "../shared/config";

// --- Watchlist types ---

interface WatchedFeed {
  url: string;
  name: string;
  type: "rss" | "podcast" | "youtube";
  stream?: string;
  keywords?: string[];
  addedDate: string;
}

interface Watchlist {
  feeds: WatchedFeed[];
  defaults: { checkEvery: string };
}

// --- Watchlist path ---

function getWatchlistPath(): string {
  return join(getDataDir(), "watchlist.json");
}

export function loadWatchlist(): Watchlist {
  const path = getWatchlistPath();
  if (!existsSync(path)) {
    return { feeds: [], defaults: { checkEvery: "daily" } };
  }
  return JSON.parse(readFileSync(path, "utf-8"));
}

function saveWatchlist(wl: Watchlist): void {
  writeFileSync(getWatchlistPath(), JSON.stringify(wl, null, 2));
}

// --- OPML Parser (exported for dashboard use) ---

export function parseOPML(xml: string): WatchedFeed[] {
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_" });
  const doc = parser.parse(xml);
  const feeds: WatchedFeed[] = [];

  function walkOutlines(node: any, category: string) {
    if (!node) return;
    const items = Array.isArray(node) ? node : [node];
    for (const item of items) {
      const feedUrl = item["@_xmlUrl"];
      const name = item["@_text"] || item["@_title"] || "";

      if (feedUrl) {
        // Skip Feedly email proxy URLs
        if (feedUrl.startsWith("https://feedly.com/email/") || feedUrl.startsWith("https://feedly.com/web/")) {
          continue;
        }

        let type: "rss" | "podcast" | "youtube" = "rss";
        if (feedUrl.includes("youtube.com/feeds/")) type = "youtube";

        feeds.push({
          url: feedUrl,
          name: name || new URL(feedUrl).hostname,
          type,
          addedDate: new Date().toISOString().split("T")[0],
        });
      }

      if (item.outline) {
        const childCategory = item["@_text"] || item["@_title"] || category;
        walkOutlines(item.outline, childCategory);
      }
    }
  }

  walkOutlines(doc.opml?.body?.outline, "root");
  return feeds;
}

// --- Exported: fetch all feeds (used by dashboard /api/fetch) ---

export async function fetchAllFeeds(options?: { stream?: string; scrape?: boolean; digest?: boolean }): Promise<{
  newItems: { url: string; title: string; source: string }[];
  totalFetched: number;
  totalDupes: number;
}> {
  const streamFilter = options?.stream;
  const wl = loadWatchlist();

  if (wl.feeds.length === 0) {
    return { newItems: [], totalFetched: 0, totalDupes: 0 };
  }

  const feedsToCheck = streamFilter && streamFilter !== "all"
    ? wl.feeds.filter((f) => f.stream === streamFilter)
    : wl.feeds;

  const tracking = loadTracking();
  const lastRunStr = getLastRunForStream(tracking, streamFilter);
  const sinceDate = lastRunStr ? new Date(lastRunStr) : undefined;

  const newItems: { url: string; title: string; source: string }[] = [];
  let totalFetched = 0;
  let totalDupes = 0;

  for (const feed of feedsToCheck) {
    if (feed.type === "youtube") continue;

    const articles = await fetchArticles(feed.url, sinceDate);
    if (articles.length === 0) continue;

    const filtered = feed.keywords
      ? articles.filter((a) => matchesKeywords(a, feed.keywords))
      : articles;

    for (const article of filtered) {
      if (!article.url) continue;
      totalFetched++;

      if (isKnown(tracking, article.url)) {
        totalDupes++;
        continue;
      }

      const trackedItem: TrackedItem = {
        title: article.title,
        source: feed.name,
        type: feed.type === "podcast" ? "podcast" : "rss",
        firstSeen: new Date().toISOString().split("T")[0],
        pubDate: article.pubDate || undefined,
        status: "new",
        snippet: article.snippet,
      };
      addItem(tracking, article.url, trackedItem);
      newItems.push({ url: article.url, title: article.title, source: feed.name });
    }
  }

  setLastRun(tracking, streamFilter);
  saveTracking(tracking);

  return { newItems, totalFetched, totalDupes };
}

// --- Subcommands ---

async function addFeed(args: string[]): Promise<void> {
  const url = args.find((a) => !a.startsWith("--"));
  if (!url) {
    console.error("Usage: crux watch add <url> [--name \"...\"] [--keywords \"ai,llm\"]");
    process.exit(1);
  }

  let name = "";
  let stream: string | undefined;
  let keywords: string[] | undefined;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--name" && args[i + 1]) name = args[++i];
    if (args[i] === "--stream" && args[i + 1]) stream = args[++i];
    if (args[i] === "--keywords" && args[i + 1]) keywords = args[++i].split(",").map((k) => k.trim());
  }

  const wl = loadWatchlist();

  if (wl.feeds.some((f) => f.url === url)) {
    console.log(`Already watching: ${url}`);
    return;
  }

  const detected = await detectType(url);
  const feedType = (detected === "podcast" || detected === "youtube") ? detected : "rss";

  if (!name) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "crux/1.0" },
        signal: AbortSignal.timeout(5000),
      });
      const text = await res.text();
      const titleMatch = text.match(/<title[^>]*>([^<]+)<\/title>/);
      name = titleMatch?.[1] || new URL(url).hostname;
    } catch {
      name = new URL(url).hostname;
    }
  }

  const feed: WatchedFeed = {
    url,
    name,
    type: feedType,
    stream,
    keywords,
    addedDate: new Date().toISOString().split("T")[0],
  };

  wl.feeds.push(feed);
  saveWatchlist(wl);
  console.log(`Added: ${name} (${feedType})`);
  console.log(`  URL: ${url}`);
  if (keywords) console.log(`  Keywords: ${keywords.join(", ")}`);
  console.log(`\n${wl.feeds.length} feeds watched. Run \`crux watch run\` to fetch.`);
}

function listFeeds(): void {
  const wl = loadWatchlist();
  if (wl.feeds.length === 0) {
    console.log("No feeds watched yet. Add one:\n  crux watch add <url>");
    return;
  }

  const grouped: Record<string, WatchedFeed[]> = {};
  for (const feed of wl.feeds) {
    const stream = feed.stream || "uncategorized";
    if (!grouped[stream]) grouped[stream] = [];
    grouped[stream].push(feed);
  }

  console.log(`\n  Watched Feeds (${wl.feeds.length})\n`);
  for (const [stream, feeds] of Object.entries(grouped)) {
    console.log(`  --- ${stream} (${feeds.length}) ---`);
    for (const feed of feeds) {
      const kw = feed.keywords ? ` [${feed.keywords.join(", ")}]` : "";
      console.log(`    ${feed.name} (${feed.type})${kw}`);
      console.log(`      ${feed.url}`);
    }
    console.log("");
  }
}

function removeFeed(args: string[]): void {
  const target = args.find((a) => !a.startsWith("--"));
  if (!target) {
    console.error("Usage: crux watch remove <url-or-name>");
    process.exit(1);
  }

  const wl = loadWatchlist();
  const before = wl.feeds.length;
  wl.feeds = wl.feeds.filter(
    (f) => f.url !== target && !f.name.toLowerCase().includes(target.toLowerCase())
  );

  if (wl.feeds.length === before) {
    console.error(`Not found: ${target}`);
    process.exit(1);
  }

  saveWatchlist(wl);
  console.log(`Removed. ${wl.feeds.length} feeds remaining.`);
}

async function importOPML(args: string[]): Promise<void> {
  const filePath = args.find((a) => !a.startsWith("--"));
  if (!filePath || !existsSync(filePath)) {
    console.error("Usage: crux watch import <path-to-opml-file>");
    if (filePath) console.error(`File not found: ${filePath}`);
    process.exit(1);
  }

  const xml = readFileSync(filePath, "utf-8");
  const parsedFeeds = parseOPML(xml);

  const wl = loadWatchlist();
  const existingUrls = new Set(wl.feeds.map((f) => f.url));

  let added = 0;
  let skipped = 0;

  for (const feed of parsedFeeds) {
    if (existingUrls.has(feed.url)) {
      skipped++;
      continue;
    }
    wl.feeds.push(feed);
    existingUrls.add(feed.url);
    added++;
  }

  saveWatchlist(wl);

  console.log(`\nImported from: ${filePath}\n`);
  console.log(`  Added: ${added} feeds`);
  if (skipped > 0) console.log(`  Skipped (duplicate): ${skipped}`);
  console.log(`\nTotal watched: ${wl.feeds.length} feeds`);
  console.log(`Run \`crux watch run\` to fetch.`);
}

/** Check if a URL is a YouTube link */
function isYouTubeUrl(url: string): boolean {
  return /youtube\.com|youtu\.be/i.test(url);
}

async function runWatch(args: string[]): Promise<void> {
  const doDigest = args.includes("--digest");
  const doScrape = args.includes("--scrape");

  let streamFilter: string | undefined;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--stream" && args[i + 1]) streamFilter = args[++i];
  }
  if (doScrape && !streamFilter) streamFilter = "ai";

  const wl = loadWatchlist();

  if (wl.feeds.length === 0) {
    console.log("No feeds to check. Add one:\n  crux watch add <url>");
    return;
  }

  const feedsToCheck = streamFilter && streamFilter !== "all"
    ? wl.feeds.filter((f) => f.stream === streamFilter)
    : wl.feeds;

  const tracking = loadTracking();
  const lastRunStr = getLastRunForStream(tracking, streamFilter);
  const sinceDate = lastRunStr ? new Date(lastRunStr) : undefined;

  if (sinceDate) {
    const hoursAgo = ((Date.now() - sinceDate.getTime()) / 3600000).toFixed(1);
    console.log(`Checking since: ${lastRunStr} (${hoursAgo}h ago)${streamFilter ? ` [stream: ${streamFilter}]` : ""}`);
  } else {
    console.log("First run — fetching recent items from all feeds");
  }

  if (streamFilter) console.log(`Stream filter: ${streamFilter}`);
  if (doScrape) console.log("Auto-scrape: ON");
  console.log(`\nFetching ${feedsToCheck.length} feeds...\n`);

  const newItems: { url: string; article: FeedArticle; feedConfig: WatchedFeed }[] = [];
  let totalFetched = 0;
  let totalDupes = 0;

  for (const feed of feedsToCheck) {
    if (feed.type === "youtube") {
      console.log(`  - ${feed.name}: YouTube watch not implemented yet`);
      continue;
    }

    const articles = await fetchArticles(feed.url, sinceDate);
    if (articles.length === 0) continue;

    const filtered = feed.keywords
      ? articles.filter((a) => matchesKeywords(a, feed.keywords))
      : articles;

    let newCount = 0;
    for (const article of filtered) {
      if (!article.url) continue;
      totalFetched++;

      if (isKnown(tracking, article.url)) {
        totalDupes++;
        continue;
      }

      const trackedItem: TrackedItem = {
        title: article.title,
        source: feed.name,
        type: feed.type === "podcast" ? "podcast" : "rss",
        firstSeen: new Date().toISOString().split("T")[0],
        pubDate: article.pubDate || undefined,
        status: "new",
        snippet: article.snippet,
      };
      addItem(tracking, article.url, trackedItem);
      newItems.push({ url: article.url, article, feedConfig: feed });
      newCount++;
    }

    if (newCount > 0) {
      console.log(`  + ${feed.name}: ${newCount} new (${filtered.length} total)`);
    } else {
      console.log(`  - ${feed.name}: 0 new (${filtered.length} total, all seen)`);
    }
  }

  setLastRun(tracking, streamFilter);
  saveTracking(tracking);

  const indexMap: Record<string, string> = {};
  newItems.forEach((item, i) => {
    indexMap[String(i + 1)] = item.url;
  });
  saveLastRunIndex(indexMap);

  console.log(`\n--- Summary ---`);
  console.log(`Fetched: ${totalFetched} items from ${feedsToCheck.length} feeds`);
  console.log(`New: ${newItems.length} | Duplicates skipped: ${totalDupes}`);
  console.log(`Tracking: ${tracking.stats.totalTracked} total items\n`);

  if (newItems.length > 0) {
    console.log("New items:\n");
    for (const [i, item] of newItems.entries()) {
      const date = item.article.pubDate
        ? new Date(item.article.pubDate).toLocaleDateString()
        : "?";
      console.log(`  ${i + 1}. ${item.article.title}`);
      console.log(`     ${item.feedConfig.name} | ${date}`);
      if (item.article.snippet) {
        console.log(`     ${item.article.snippet.substring(0, 120)}...`);
      }
      console.log("");
    }

    console.log(`Star: crux star <number>  |  Dismiss: crux dismiss <number>`);
  }

  // Auto-scrape
  if (doScrape && newItems.length > 0) {
    console.log("\n--- Scraping full articles ---\n");
    const outDir = ensureOutputDir("scraped");
    let scraped = 0;
    let skipped = 0;
    let failed = 0;

    for (const item of newItems) {
      if (isYouTubeUrl(item.url)) {
        console.log(`  - ${item.article.title} (YouTube — skipped)`);
        skipped++;
        continue;
      }

      try {
        console.log(`  Scraping: ${item.article.title}`);
        const result = await scrapeUrl(item.url);

        const filename = `${slugify(result.title)}-${fmtDate(new Date())}.md`;
        const md = frontmatter({
          title: result.title,
          author: result.author || undefined,
          description: result.description || undefined,
          source: item.url,
          domain: result.domain,
          date: result.publishedDate || undefined,
          scraped: fmtDate(new Date()),
          words: result.wordCount,
          feed: item.feedConfig.name,
          stream: item.feedConfig.stream || "uncategorized",
          type: "web-scrape",
        }) + result.markdown;

        const outPath = join(outDir, filename);
        writeFileSync(outPath, md);
        console.log(`  + ${result.title} (${result.wordCount} words) -> ${filename}`);
        scraped++;
      } catch (e: any) {
        console.error(`  x ${item.article.title}: ${e.message}`);
        failed++;
      }
    }

    console.log(`\nScrape results: ${scraped} saved, ${skipped} skipped, ${failed} failed`);
  }

  // Optional digest
  if (doDigest && newItems.length > 0) {
    console.log("\nGenerating digest...\n");
    const articles = newItems.map((i) => i.article);
    const digestText = await generateWatchDigest(articles);

    const outDir = ensureOutputDir("digests");
    const today = fmtDate(new Date());
    const md =
      frontmatter({
        title: `Watch Digest ${today}`,
        articles: articles.length,
        feeds: feedsToCheck.length,
        generated: today,
        type: "watch-digest",
      }) + digestText;

    const outPath = join(outDir, `watch-digest-${today}.md`);
    writeFileSync(outPath, md);
    console.log(`Digest saved: ${outPath}`);
  }
}

async function generateWatchDigest(articles: FeedArticle[]): Promise<string> {
  if (articles.length === 0) return "*No new articles.*";

  const articleList = articles
    .map(
      (a, i) =>
        `${i + 1}. **${a.title}** (${a.feed})\n   ${a.snippet}\n   URL: ${a.url}`
    )
    .join("\n\n");

  const prompt = `You are a personal research assistant. Synthesize these ${articles.length} new items from my watched feeds into a brief daily digest.

${articleList}

Create:
1. **Top 3** - The most important/interesting items with one-sentence summaries and [links](url)
2. **Also New** - Remaining items, one line each with [link](url)

Be concise. This is a quick scan, not a deep read. Skip any items that seem like noise or SEO filler.`;

  return cleanOutput(await generateText(prompt, { maxTokens: 4096, temperature: 0.3 }));
}

// --- Router ---

export async function watch(args: string[]): Promise<void> {
  const subcommand = args[0];

  if (!subcommand) {
    console.log(`
  crux watch — monitor feeds for new content

  Commands:
    crux watch add <url>              Add a feed to watch
    crux watch import <opml-file>     Import feeds from OPML (Feedly, etc.)
    crux watch list                   Show watched feeds
    crux watch remove <url|name>      Remove a feed
    crux watch run                    Check all feeds for new items
    crux watch run --scrape           Check feeds + scrape full articles
    crux watch run --digest           Check feeds + generate AI digest
    crux watch run --scrape --digest  Full pipeline: fetch -> scrape -> digest

  Options for run:
    --stream <name>                   Filter by stream (default: "ai" with --scrape)
    --stream all                      All streams

  Options for add:
    --name "Feed Name"                Custom name (auto-detected if omitted)
    --keywords "ai,llm,agents"        Only track items matching keywords
    `);
    return;
  }

  switch (subcommand) {
    case "add":
      await addFeed(args.slice(1));
      break;
    case "list":
    case "ls":
      listFeeds();
      break;
    case "import":
      await importOPML(args.slice(1));
      break;
    case "remove":
    case "rm":
      removeFeed(args.slice(1));
      break;
    case "run":
      await runWatch(args.slice(1));
      break;
    default:
      if (subcommand.startsWith("http") || subcommand.includes(".")) {
        await addFeed(args);
      } else {
        console.error(`Unknown watch command: ${subcommand}`);
        console.log('Run "crux watch" for help.');
        process.exit(1);
      }
  }
}

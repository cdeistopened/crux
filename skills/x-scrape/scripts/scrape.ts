#!/usr/bin/env bun
/**
 * X Scrape — Extract content from X/Twitter posts and articles
 *
 * Uses Playwright to render JS-heavy X.com pages (especially X Articles,
 * which are long-form content that cannot be fetched with simple HTTP).
 *
 * Falls back to fxtwitter API for regular tweets (faster, no browser needed).
 *
 * Usage:
 *   bun run x-scrape/scripts/scrape.ts --url <x-url> [--output dir]
 *   bun run x-scrape/scripts/scrape.ts --url <x-url> --summarize
 *   bun run x-scrape/scripts/scrape.ts --login          # One-time: save X session
 */

import { parseArgs } from "util";
import { writeFileSync, existsSync } from "fs";
import { join, dirname } from "path";
import { generateText, cleanOutput } from "../../shared/ai";
import { ensureOutputDir, slugify, frontmatter, fmtDate } from "../../shared/config";

const STORAGE_PATH = join(dirname(import.meta.dir), "x-auth.json");

// --- Types ---

interface XContent {
  text: string;
  author: string;
  handle: string;
  title: string;
  type: "tweet" | "article" | "thread";
  url: string;
  date: string;
  wordCount: number;
  engagement?: {
    likes?: number;
    retweets?: number;
    replies?: number;
    views?: number;
    bookmarks?: number;
  };
}

// --- Login (one-time) ---

async function login() {
  const { chromium } = await import("playwright");

  console.log("\n  Opening browser — log into X, then press Enter here when done.\n");
  const browser = await chromium.launch({
    headless: false,
    args: ["--disable-blink-features=AutomationControlled"],
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  await page.goto("https://x.com/login", { waitUntil: "domcontentloaded" });

  // Wait for user to press Enter in terminal
  process.stdout.write("  Press Enter after logging in... ");
  for await (const _ of console) {
    break; // First line of input = Enter pressed
  }

  // Save storage state (cookies + localStorage)
  await context.storageState({ path: STORAGE_PATH });
  console.log(`  ✓ Session saved to ${STORAGE_PATH}\n`);

  await browser.close();
}

// --- fxtwitter API (fast path for regular tweets) ---

async function tryFxTwitter(url: string): Promise<XContent | null> {
  try {
    const match = url.match(/(?:x\.com|twitter\.com)\/([^/]+)\/status\/(\d+)/);
    if (!match) return null;
    const [, handle, tweetId] = match;

    const res = await fetch(`https://api.fxtwitter.com/${handle}/status/${tweetId}`, {
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;

    const data = await res.json();
    const tweet = data.tweet;
    if (!tweet) return null;

    const text = tweet.text || "";
    const rawText = tweet.raw_text?.text || "";
    const textWithoutLinks = text.replace(/https?:\/\/t\.co\/\S+/g, "").trim();
    const rawWithoutLinks = rawText.replace(/https?:\/\/t\.co\/\S+/g, "").trim();

    // If the tweet is basically empty or just a link, it's likely an X Article
    if (textWithoutLinks.length === 0 && rawWithoutLinks.length === 0) {
      return null; // Signal to use browser
    }

    return {
      text,
      author: tweet.author?.name || handle,
      handle: tweet.author?.screen_name || handle,
      title: `${tweet.author?.name || handle} on X`,
      type: "tweet",
      url,
      date: tweet.created_at || "",
      wordCount: text.split(/\s+/).filter(Boolean).length,
      engagement: {
        likes: tweet.likes,
        retweets: tweet.retweets,
        replies: tweet.replies,
        views: tweet.views,
        bookmarks: tweet.bookmarks,
      },
    };
  } catch {
    return null;
  }
}

// --- Resolve tweet → article URL ---

async function resolveArticleUrl(tweetUrl: string): Promise<string | null> {
  try {
    const match = tweetUrl.match(/(?:x\.com|twitter\.com)\/([^/]+)\/status\/(\d+)/);
    if (!match) return null;
    const [, handle, tweetId] = match;

    const res = await fetch(`https://api.fxtwitter.com/${handle}/status/${tweetId}`, {
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const rawText = data.tweet?.raw_text?.text || data.tweet?.text || "";

    const links = rawText.match(/https?:\/\/t\.co\/\S+/g) || [];
    for (const link of links) {
      try {
        const linkRes = await fetch(link, { redirect: "manual", signal: AbortSignal.timeout(5000) });
        const location = linkRes.headers.get("location") || "";
        if (location.includes("/i/article/")) return location;
      } catch { /* continue */ }
    }
  } catch { /* fall through */ }
  return null;
}

// --- Playwright scraper ---

async function scrapeWithPlaywright(url: string): Promise<XContent> {
  const { chromium } = await import("playwright");

  // Resolve article URL if this is a tweet linking to one
  let targetUrl = url;
  if (url.match(/\/status\/\d+/)) {
    console.log("  Checking for linked X Article...");
    const articleUrl = await resolveArticleUrl(url);
    if (articleUrl) {
      console.log(`  Found article: ${articleUrl}`);
      targetUrl = articleUrl;
    }
  }

  // Check for saved auth
  const hasAuth = existsSync(STORAGE_PATH);
  if (!hasAuth && targetUrl.includes("/i/article")) {
    console.log("  ⚠ No saved X session — articles require auth.");
    console.log("  Run with --login first to save your X session.\n");
  }

  console.log("  Launching browser...");
  const browser = await chromium.launch({
    headless: true,
    args: ["--disable-blink-features=AutomationControlled"],
  });
  const context = await browser.newContext({
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    viewport: { width: 1280, height: 900 },
    ...(hasAuth ? { storageState: STORAGE_PATH } : {}),
  });

  // Anti-detection
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "webdriver", { get: () => false });
  });

  const page = await context.newPage();

  try {
    console.log("  Navigating to X...");
    await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 30000 });

    // Wait for content
    try {
      await page.waitForSelector("[data-testid='tweetText'], article, [role='article']", { timeout: 15000 });
    } catch { /* timeout ok */ }
    await page.waitForTimeout(3000);

    const isArticle = targetUrl.includes("/i/article") || page.url().includes("/i/article");

    if (isArticle) {
      return await extractArticle(page, url);
    } else {
      return await extractTweet(page, url);
    }
  } finally {
    await browser.close();
  }
}

async function extractArticle(page: any, originalUrl: string): Promise<XContent> {
  console.log("  Extracting article content...");

  // Try multiple selectors for article content
  const selectors = [
    "article[data-testid='article']",
    "[data-testid='article-content']",
    "article",
    "[role='article']",
    "main",
    "[role='main']",
    "#react-root",
  ];

  let articleText = "";
  for (const selector of selectors) {
    const el = page.locator(selector).first();
    if (await el.count() > 0) {
      articleText = await el.innerText();
      if (articleText.length > 500) break; // Good content found
    }
  }

  // Get author info
  const authorEl = page.locator("[data-testid='User-Name']").first();
  let author = "";
  let handle = "";
  if (await authorEl.count() > 0) {
    const authorText = await authorEl.innerText();
    const parts = authorText.split("\n");
    author = parts[0] || "";
    handle = (parts.find((p: string) => p.startsWith("@")) || "").replace("@", "");
  }

  let title = await page.title();
  title = title.replace(/ \/ X$/, "").replace(/ on X:.*/, "").trim() || "X Article";

  articleText = cleanArticleText(articleText);

  return {
    text: articleText,
    author: author || "Unknown",
    handle: handle || "",
    title,
    type: "article",
    url: originalUrl,
    date: fmtDate(new Date()),
    wordCount: articleText.split(/\s+/).filter(Boolean).length,
  };
}

async function extractTweet(page: any, url: string): Promise<XContent> {
  console.log("  Extracting tweet...");

  const tweetEl = page.locator("[data-testid='tweetText']").first();
  let text = "";
  if (await tweetEl.count() > 0) {
    text = await tweetEl.innerText();
  }

  const authorEl = page.locator("[data-testid='User-Name']").first();
  let author = "";
  let handle = "";
  if (await authorEl.count() > 0) {
    const authorText = await authorEl.innerText();
    const parts = authorText.split("\n");
    author = parts[0] || "";
    handle = (parts.find((p: string) => p.startsWith("@")) || "").replace("@", "");
  }

  return {
    text,
    author,
    handle,
    title: `${author || "Unknown"} on X`,
    type: "tweet",
    url,
    date: fmtDate(new Date()),
    wordCount: text.split(/\s+/).filter(Boolean).length,
  };
}

function cleanArticleText(text: string): string {
  const lines = text.split("\n");
  const cleaned = lines.filter((line) => {
    const t = line.trim();
    if (!t) return false;
    if (/^\d+(\.\d+)?[KMB]?\s*(Views?|Likes?|Retweets?|Replies|Bookmarks?|Reposts?)$/i.test(t)) return false;
    if (/^(Home|Explore|Notifications|Messages|Grok|Communities|Premium|Profile|More|Post|Sign up|Log in)$/i.test(t)) return false;
    if (/^(Show more|Read more|Show this thread|See new posts|Conversation|Article|Don't miss what's happening|People on X are the first to know)$/i.test(t)) return false;
    if (/^\d{1,2}:\d{2}\s*(AM|PM)\s*·/.test(t)) return false;
    if (/^(Relevant|Latest|View quotes|Quote)$/i.test(t)) return false;
    return true;
  });
  return cleaned.join("\n\n").replace(/\n{3,}/g, "\n\n").trim();
}

// --- AI Summary ---

async function summarize(text: string, title: string, author: string): Promise<string> {
  const prompt = `Summarize this X post/article in 3-5 bullet points, then provide 3-5 topic tags.

Title: ${title}
Author: ${author || "Unknown"}

Content:
${text.substring(0, 15000)}

Format:
## Summary
- bullet 1
- bullet 2
...

**Topics:** tag1, tag2, tag3`;

  return cleanOutput(await generateText(prompt, { maxTokens: 2048, temperature: 0.2 }));
}

// --- Main ---

async function main() {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      url: { type: "string" },
      output: { type: "string" },
      summarize: { type: "boolean", default: false },
      browser: { type: "boolean", default: false },
      login: { type: "boolean", default: false },
    },
    strict: true,
  });

  if (values.login) {
    await login();
    return;
  }

  if (!values.url) {
    console.log(`Usage:
  bun run x-scrape/scripts/scrape.ts --url <x-url>
  bun run x-scrape/scripts/scrape.ts --login          # Save X session (one-time)

Options:
  --summarize  Add AI summary at the top
  --browser    Force Playwright (skip fxtwitter fast path)
  --output     Output directory (default: output/x/)`);
    process.exit(1);
  }

  const url = values.url;
  console.log(`\nScraping: ${url}\n`);

  let content: XContent;

  if (!values.browser) {
    console.log("  Trying fxtwitter API...");
    const fxResult = await tryFxTwitter(url);
    if (fxResult) {
      console.log(`  ✓ Got tweet via fxtwitter (${fxResult.wordCount} words)`);
      content = fxResult;
    } else {
      console.log("  fxtwitter: no content (likely an X Article) — falling back to browser");
      content = await scrapeWithPlaywright(url);
    }
  } else {
    content = await scrapeWithPlaywright(url);
  }

  console.log(`  ✓ ${content.title} (${content.wordCount} words, ${content.type})`);

  let body = content.text;
  if (values.summarize) {
    console.log("  Summarizing...");
    const summary = await summarize(content.text, content.title, content.author);
    body = summary + "\n\n---\n\n" + content.text;
  }

  const outDir = ensureOutputDir(values.output || "x");
  const filename = `${slugify(content.handle ? `${content.handle}-${content.title}` : content.title)}-${fmtDate(new Date())}.md`;

  const engagementBlock = content.engagement
    ? Object.entries(content.engagement)
        .filter(([, v]) => v != null)
        .map(([k, v]) => `${k}: ${v}`)
        .join(", ")
    : undefined;

  const md =
    frontmatter({
      title: content.title,
      author: content.author || undefined,
      handle: content.handle ? `@${content.handle}` : undefined,
      source: url,
      date: content.date || undefined,
      scraped: fmtDate(new Date()),
      words: content.wordCount,
      type: `x-${content.type}`,
      engagement: engagementBlock || undefined,
    }) + body;

  const outPath = join(outDir, filename);
  writeFileSync(outPath, md);
  console.log(`  → ${outPath}\n`);
  console.log("Done.");
}

main().catch((e) => {
  console.error("Fatal:", e.message);
  process.exit(1);
});

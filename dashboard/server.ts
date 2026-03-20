/**
 * Crux Dashboard — local triage UI
 *
 * Reads tracking.json + output/ from the CLI data directory.
 * Run: bun run server.ts
 * Open: http://localhost:8003
 */

import { readdir, readFile, stat, writeFile } from "fs/promises";
import { join, resolve } from "path";
import { loadConfig, configExists, getDataDir, type CruxConfig } from "../cli/src/config-user";

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";
const GEMINI_MODEL = "gemini-2.5-flash";
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

// Resolve paths from config
const config = loadConfig();
const DATA_DIR = getDataDir();
const PORT = config?.port || 8003;
const TRACKING_PATH = join(DATA_DIR, "tracking.json");
const WATCHLIST_PATH = join(DATA_DIR, "watchlist.json");
const OUTPUT_DIR = join(DATA_DIR, "output");
const CLI_DIR = resolve(import.meta.dir, "..", "cli");
const HTML_FILE = join(import.meta.dir, "index.html");

// --- Prompt builders (use config for personalization) ---

function buildTriagePrompt(itemList: string): string {
  const user = config?.user;
  const highInterests = user?.interests?.high?.join(", ") || "technology, AI, programming";
  const lowInterests = user?.interests?.low?.join(", ") || "crypto, gaming, celebrity gossip";
  const name = user?.name || "the user";

  return `You are a content triage assistant for ${name}.

HIGH INTEREST topics:
${user?.interests?.high?.map(t => `- ${t}`).join("\n") || "- technology\n- AI\n- programming"}

LOW INTEREST (dismiss these):
${user?.interests?.low?.map(t => `- ${t}`).join("\n") || "- crypto\n- gaming\n- celebrity gossip"}

Score each item: STAR (definitely read), KEEP (might be useful), or DISMISS (noise/irrelevant).

Items to triage:
${itemList}

Respond with ONLY a JSON array of objects, one per item:
[{"idx": 1, "score": "STAR"}, {"idx": 2, "score": "DISMISS"}, ...]

Be aggressive — DISMISS at least 40% of items. Only STAR things ${name} would genuinely want to read today.`;
}

function buildSummarizePrompt(title: string, markdown: string): string {
  const user = config?.user;
  const name = user?.name || "the reader";
  const interests = user?.interests?.high?.join(", ") || "their interests";

  return `Summarize this article for ${name}, who cares about ${interests}.

1. **TL;DR** — One sentence. What happened and why it matters.
2. **The Angle** — How is this relevant to ${name}'s interests? What's the non-obvious take?
3. **Key Points** — 3-4 bullets, only what's genuinely new or surprising.
4. **Quotable** — The one line worth pulling out.
5. **Connected To** — What else does this relate to?

Skip fluff. If the article is mostly noise, say "Skip — here's why" instead of forcing a summary.

Article: "${title}"

${markdown.substring(0, 12000)}`;
}

function buildDraftPrompt(itemSummaries: string): string {
  const user = config?.user;
  const newsletter = user?.newsletter;
  const name = newsletter?.name || `${user?.name || "My"}'s Newsletter`;
  const voice = newsletter?.voice || "direct, curious, no corporate-speak";

  return `You are a newsletter writing assistant. Draft an edition of "${name}".

Here are the starred items with annotations and highlights:

${itemSummaries}

Draft a newsletter edition. Structure:
1. **Opening** — One compelling sentence that sets the theme
2. **The Big Story** — The most important item, 2-3 paragraphs with analysis
3. **Quick Hits** — Remaining items as punchy 2-3 sentence blurbs
4. **One More Thing** — A closing thought or question

Voice: ${voice}. First person. Short sentences. Lead with insights, not summaries.`;
}

// --- Data loading ---

interface TrackedItem {
  title: string;
  source: string;
  type: string;
  firstSeen: string;
  pubDate?: string;
  status: "new" | "starred" | "dismissed";
  snippet?: string;
  stream?: string;
}

interface TrackingData {
  lastRun: string | null;
  lastRunByStream?: Record<string, string>;
  items: Record<string, TrackedItem>;
  stats: { totalTracked: number; duplicatesPrevented: number };
}

interface WatchedFeed {
  url: string;
  name: string;
  type: string;
  stream?: string;
  keywords?: string[];
}

async function loadTracking(): Promise<TrackingData> {
  try {
    const raw = await readFile(TRACKING_PATH, "utf-8");
    return JSON.parse(raw);
  } catch {
    return { lastRun: null, items: {}, stats: { totalTracked: 0, duplicatesPrevented: 0 } };
  }
}

async function saveTracking(data: TrackingData): Promise<void> {
  await writeFile(TRACKING_PATH, JSON.stringify(data, null, 2));
}

async function loadWatchlist(): Promise<{ feeds: WatchedFeed[] }> {
  try {
    const raw = await readFile(WATCHLIST_PATH, "utf-8");
    return JSON.parse(raw);
  } catch {
    return { feeds: [] };
  }
}

async function enrichWithStreams(items: Record<string, TrackedItem>): Promise<void> {
  const wl = await loadWatchlist();
  const feedNameToStream: Record<string, string> = {};
  for (const feed of wl.feeds) {
    feedNameToStream[feed.name] = feed.stream || "uncategorized";
  }
  for (const item of Object.values(items)) {
    if (!item.stream) {
      item.stream = feedNameToStream[item.source] || "uncategorized";
    }
  }
}

async function scanOutputFiles(): Promise<any[]> {
  const files: any[] = [];
  const typeDirs = ["scraped", "podcasts", "youtube", "ocr", "x", "x-bookmarks", "ai-and-i-base"];

  for (const typeDir of typeDirs) {
    const dir = join(OUTPUT_DIR, typeDir);
    try {
      const entries = await readdir(dir);
      for (const entry of entries) {
        if (!entry.endsWith(".md")) continue;
        const filePath = join(dir, entry);
        const s = await stat(filePath);
        const content = await readFile(filePath, "utf-8");

        const fmMatch = content.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
        let meta: Record<string, any> = {};
        let body = content;
        if (fmMatch) {
          for (const line of fmMatch[1].split("\n")) {
            const idx = line.indexOf(":");
            if (idx > -1) meta[line.slice(0, idx).trim()] = line.slice(idx + 1).trim().replace(/^["']|["']$/g, "");
          }
          body = fmMatch[2];
        }

        files.push({
          filename: entry,
          typeDir,
          title: meta.title || entry.replace(".md", ""),
          source: meta.source || meta.feed || "",
          stream: meta.stream || typeDir,
          words: parseInt(meta.words) || body.split(/\s+/).length,
          date: meta.date || meta.scraped || s.mtime.toISOString().split("T")[0],
          modifiedAt: s.mtime.toISOString(),
          bodyPreview: body.replace(/^#+\s+.*/gm, "").trim().slice(0, 300),
        });
      }
    } catch {}
  }

  files.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  return files;
}

async function scanDigests(): Promise<any[]> {
  const dir = join(OUTPUT_DIR, "digests");
  const digests: any[] = [];
  try {
    const entries = await readdir(dir);
    for (const entry of entries) {
      if (!entry.endsWith(".md")) continue;
      const filePath = join(dir, entry);
      const content = await readFile(filePath, "utf-8");
      const s = await stat(filePath);

      const fmMatch = content.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
      const body = fmMatch ? fmMatch[2] : content;

      digests.push({
        filename: entry,
        date: s.mtime.toISOString().split("T")[0],
        content: body.trim(),
      });
    }
  } catch {}
  digests.sort((a, b) => b.date.localeCompare(a.date));
  return digests;
}

async function readOutputFile(typeDir: string, filename: string): Promise<string> {
  const filePath = join(OUTPUT_DIR, typeDir, filename);
  const resolved = resolve(filePath);
  if (!resolved.startsWith(OUTPUT_DIR)) throw new Error("Invalid path");
  return readFile(filePath, "utf-8");
}

// --- Server ---

const server = Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);

    // Serve HTML
    if (url.pathname === "/" || url.pathname === "/dashboard") {
      return new Response(Bun.file(HTML_FILE), { headers: { "Content-Type": "text/html" } });
    }

    // API: Capabilities — what features are available
    if (url.pathname === "/api/capabilities" && req.method === "GET") {
      const hasGmail = config?.features?.gmail?.enabled || false;
      const hasXBookmarks = config?.features?.x_bookmarks?.enabled || false;
      const hasAI = !!GEMINI_API_KEY;
      const isConfigured = configExists();

      return Response.json({
        ai: hasAI,
        gmail: hasGmail,
        x_bookmarks: hasXBookmarks,
        newsletter: hasAI && isConfigured,
        configured: isConfigured,
      });
    }

    // API: Get all tracked items (with stream enrichment)
    if (url.pathname === "/api/items" && req.method === "GET") {
      const data = await loadTracking();
      await enrichWithStreams(data.items);

      const statusFilter = url.searchParams.get("status");
      const streamFilter = url.searchParams.get("stream");

      let entries = Object.entries(data.items);
      if (statusFilter) entries = entries.filter(([, item]) => item.status === statusFilter);
      if (streamFilter) entries = entries.filter(([, item]) => item.stream === streamFilter);

      entries.sort((a, b) => {
        const dateA = a[1].pubDate ? new Date(a[1].pubDate).toISOString() : a[1].firstSeen || "";
        const dateB = b[1].pubDate ? new Date(b[1].pubDate).toISOString() : b[1].firstSeen || "";
        return dateB.localeCompare(dateA);
      });

      const items = entries.map(([itemUrl, item]) => ({ url: itemUrl, ...item }));
      return Response.json({
        items,
        total: data.stats.totalTracked,
        lastRun: data.lastRun,
        lastRunByStream: data.lastRunByStream || {},
      });
    }

    // API: Update item status (star/dismiss/reset)
    if (url.pathname === "/api/items/update" && req.method === "POST") {
      const body = await req.json();
      const { url: itemUrl, status } = body;
      if (!itemUrl || !status) return Response.json({ error: "url and status required" }, { status: 400 });

      const data = await loadTracking();
      if (data.items[itemUrl]) {
        data.items[itemUrl].status = status;
        await saveTracking(data);
        return Response.json({ ok: true });
      }
      return Response.json({ error: "Item not found" }, { status: 404 });
    }

    // API: Bulk update (star/dismiss multiple)
    if (url.pathname === "/api/items/bulk" && req.method === "POST") {
      const body = await req.json();
      const { urls, status } = body;
      if (!urls || !status) return Response.json({ error: "urls and status required" }, { status: 400 });

      const data = await loadTracking();
      let updated = 0;
      for (const itemUrl of urls) {
        if (data.items[itemUrl]) {
          data.items[itemUrl].status = status;
          updated++;
        }
      }
      await saveTracking(data);
      return Response.json({ ok: true, updated });
    }

    // API: Get stats
    if (url.pathname === "/api/stats" && req.method === "GET") {
      const data = await loadTracking();
      await enrichWithStreams(data.items);

      const byStatus: Record<string, number> = { new: 0, starred: 0, dismissed: 0 };
      const byStream: Record<string, number> = {};
      const bySource: Record<string, number> = {};

      for (const item of Object.values(data.items)) {
        byStatus[item.status] = (byStatus[item.status] || 0) + 1;
        const stream = item.stream || "uncategorized";
        byStream[stream] = (byStream[stream] || 0) + 1;
        bySource[item.source] = (bySource[item.source] || 0) + 1;
      }

      return Response.json({
        total: data.stats.totalTracked,
        lastRun: data.lastRun,
        lastRunByStream: data.lastRunByStream || {},
        byStatus,
        byStream,
        bySource,
      });
    }

    // API: Get output files
    if (url.pathname === "/api/output" && req.method === "GET") {
      const files = await scanOutputFiles();
      return Response.json(files);
    }

    // API: Get digests
    if (url.pathname === "/api/digests" && req.method === "GET") {
      const digests = await scanDigests();
      return Response.json(digests);
    }

    // API: Read full output file
    if (url.pathname === "/api/file" && req.method === "GET") {
      const typeDir = url.searchParams.get("type");
      const filename = url.searchParams.get("name");
      if (!typeDir || !filename) return Response.json({ error: "type and name required" }, { status: 400 });
      try {
        const content = await readOutputFile(typeDir, filename);
        return Response.json({ content });
      } catch (err: any) {
        return Response.json({ error: err.message }, { status: 400 });
      }
    }

    // API: AI Triage — score items for relevance using Gemini Flash
    if (url.pathname === "/api/triage" && req.method === "POST") {
      if (!GEMINI_API_KEY) return Response.json({ error: "GEMINI_API_KEY not set" }, { status: 500 });

      const body = await req.json();
      const stream = body.stream || null;
      const data = await loadTracking();
      await enrichWithStreams(data.items);

      let newItems = Object.entries(data.items).filter(([, item]) => item.status === "new");
      if (stream) newItems = newItems.filter(([, item]) => item.stream === stream);

      if (newItems.length === 0) return Response.json({ triaged: 0, starred: 0, dismissed: 0 });

      const BATCH_SIZE = 80;
      let totalStarred = 0;
      let totalDismissed = 0;

      for (let i = 0; i < newItems.length; i += BATCH_SIZE) {
        const batch = newItems.slice(i, i + BATCH_SIZE);
        const itemList = batch.map(([url, item], idx) =>
          `${idx + 1}. [${item.source}] ${item.title}`
        ).join("\n");

        const prompt = buildTriagePrompt(itemList);

        try {
          const res = await fetch(GEMINI_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_API_KEY },
            body: JSON.stringify({
              contents: [{ parts: [{ text: prompt }] }],
              generationConfig: { temperature: 0.1, maxOutputTokens: 16384 },
            }),
          });

          const result = await res.json();
          const text = result.candidates?.[0]?.content?.parts?.[0]?.text || "";

          const jsonMatch = text.match(/\[[\s\S]*\]/);
          if (jsonMatch) {
            const scores: { idx: number; score: string }[] = JSON.parse(jsonMatch[0]);

            for (const s of scores) {
              const batchIdx = s.idx - 1;
              if (batchIdx < 0 || batchIdx >= batch.length) continue;
              const [itemUrl] = batch[batchIdx];

              if (s.score === "STAR") {
                data.items[itemUrl].status = "starred";
                totalStarred++;
              } else if (s.score === "DISMISS") {
                data.items[itemUrl].status = "dismissed";
                totalDismissed++;
              }
            }
          }
        } catch (err: any) {
          console.error(`Triage batch error: ${err.message}`);
        }

        if (i + BATCH_SIZE < newItems.length) await new Promise(r => setTimeout(r, 1000));
      }

      await saveTracking(data);
      return Response.json({
        triaged: newItems.length,
        starred: totalStarred,
        dismissed: totalDismissed,
        kept: newItems.length - totalStarred - totalDismissed,
      });
    }

    // API: On-demand scrape — fetch full article content via Defuddle
    if (url.pathname === "/api/scrape" && req.method === "POST") {
      const body = await req.json();
      const targetUrl = body.url;
      if (!targetUrl) return Response.json({ error: "url required" }, { status: 400 });

      try {
        const { scrapeUrl } = await import(join(CLI_DIR, "shared", "scrape.ts"));
        const result = await scrapeUrl(targetUrl);

        const outDir = join(OUTPUT_DIR, "scraped");
        try { const fs = await import("fs"); fs.mkdirSync(outDir, { recursive: true }); } catch {}

        const slug = result.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").substring(0, 60);
        const dateStr = new Date().toISOString().split("T")[0];
        const filename = `${slug}-${dateStr}.md`;
        const fm = `---\ntitle: "${result.title.replace(/"/g, '\\"')}"\nauthor: "${result.author}"\nsource: "${targetUrl}"\ndomain: "${result.domain}"\ndate: "${result.publishedDate || dateStr}"\nscraped: "${dateStr}"\nwords: ${result.wordCount}\ntype: web-scrape\n---\n\n`;
        await writeFile(join(outDir, filename), fm + result.markdown);

        return Response.json({
          title: result.title,
          author: result.author,
          markdown: result.markdown,
          wordCount: result.wordCount,
          domain: result.domain,
          filename,
        });
      } catch (err: any) {
        return Response.json({ error: err.message }, { status: 500 });
      }
    }

    // API: Get watchlist
    if (url.pathname === "/api/feeds" && req.method === "GET") {
      const wl = await loadWatchlist();
      return Response.json(wl.feeds);
    }

    // API: Fetch RSS feeds (triggers actual fetch)
    if (url.pathname === "/api/fetch" && req.method === "POST") {
      try {
        const { fetchAllFeeds } = await import(join(CLI_DIR, "src", "watch.ts"));
        const body = await req.json().catch(() => ({}));
        const result = await fetchAllFeeds({ stream: body.stream });
        return Response.json(result);
      } catch (err: any) {
        return Response.json({ error: err.message }, { status: 500 });
      }
    }

    // API: Add single feed
    if (url.pathname === "/api/feeds/add" && req.method === "POST") {
      const body = await req.json();
      const { url: feedUrl, name, stream } = body;
      if (!feedUrl) return Response.json({ error: "url required" }, { status: 400 });

      try {
        const raw = await readFile(WATCHLIST_PATH, "utf-8").catch(() => '{"feeds":[],"defaults":{"checkEvery":"daily"}}');
        const wl = JSON.parse(raw);
        if (wl.feeds.some((f: any) => f.url === feedUrl)) {
          return Response.json({ error: "Feed already exists" }, { status: 409 });
        }
        wl.feeds.push({
          url: feedUrl,
          name: name || new URL(feedUrl).hostname,
          type: "rss",
          stream: stream || undefined,
          addedDate: new Date().toISOString().split("T")[0],
        });
        await writeFile(WATCHLIST_PATH, JSON.stringify(wl, null, 2));
        return Response.json({ ok: true, total: wl.feeds.length });
      } catch (err: any) {
        return Response.json({ error: err.message }, { status: 500 });
      }
    }

    // API: Remove feed
    if (url.pathname === "/api/feeds/remove" && req.method === "DELETE") {
      const body = await req.json();
      const { url: feedUrl } = body;
      if (!feedUrl) return Response.json({ error: "url required" }, { status: 400 });

      try {
        const raw = await readFile(WATCHLIST_PATH, "utf-8");
        const wl = JSON.parse(raw);
        const before = wl.feeds.length;
        wl.feeds = wl.feeds.filter((f: any) => f.url !== feedUrl);
        if (wl.feeds.length === before) {
          return Response.json({ error: "Feed not found" }, { status: 404 });
        }
        await writeFile(WATCHLIST_PATH, JSON.stringify(wl, null, 2));
        return Response.json({ ok: true, total: wl.feeds.length });
      } catch (err: any) {
        return Response.json({ error: err.message }, { status: 500 });
      }
    }

    // API: Import OPML
    if (url.pathname === "/api/feeds/import" && req.method === "POST") {
      try {
        const body = await req.json();
        const { opml } = body;
        if (!opml) return Response.json({ error: "opml (XML string) required" }, { status: 400 });

        const { parseOPML } = await import(join(CLI_DIR, "src", "watch.ts"));
        const parsedFeeds = parseOPML(opml);

        const raw = await readFile(WATCHLIST_PATH, "utf-8").catch(() => '{"feeds":[],"defaults":{"checkEvery":"daily"}}');
        const wl = JSON.parse(raw);
        const existingUrls = new Set(wl.feeds.map((f: any) => f.url));

        let added = 0;
        for (const feed of parsedFeeds) {
          if (!existingUrls.has(feed.url)) {
            wl.feeds.push(feed);
            existingUrls.add(feed.url);
            added++;
          }
        }

        await writeFile(WATCHLIST_PATH, JSON.stringify(wl, null, 2));
        return Response.json({ ok: true, added, total: wl.feeds.length });
      } catch (err: any) {
        return Response.json({ error: err.message }, { status: 500 });
      }
    }

    // API: Pull X bookmarks via bird CLI
    if (url.pathname === "/api/bookmarks/pull" && req.method === "POST") {
      try {
        const result = await pullXBookmarks();
        return Response.json(result);
      } catch (err: any) {
        return Response.json({ error: err.message }, { status: 500 });
      }
    }

    // API: Summarize a single item via Gemini Flash
    if (url.pathname === "/api/summarize" && req.method === "POST") {
      if (!GEMINI_API_KEY) return Response.json({ error: "GEMINI_API_KEY not set" }, { status: 500 });
      const body = await req.json();
      const { markdown, title } = body;
      if (!markdown) return Response.json({ error: "markdown required" }, { status: 400 });

      try {
        const prompt = buildSummarizePrompt(title || "Untitled", markdown);

        const res = await fetch(GEMINI_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_API_KEY },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.2, maxOutputTokens: 8192 },
          }),
        });
        const result = await res.json();
        const summary = result.candidates?.[0]?.content?.parts?.[0]?.text || "";
        return Response.json({ summary });
      } catch (err: any) {
        return Response.json({ error: err.message }, { status: 500 });
      }
    }

    // API: Save annotation for an item
    if (url.pathname === "/api/annotate" && req.method === "POST") {
      const body = await req.json();
      const { url: itemUrl, highlights, notes } = body;
      if (!itemUrl) return Response.json({ error: "url required" }, { status: 400 });

      const annotationsPath = join(DATA_DIR, "annotations.json");
      let annotations: Record<string, any> = {};
      try { annotations = JSON.parse(await readFile(annotationsPath, "utf-8")); } catch {}

      annotations[itemUrl] = {
        highlights: highlights || [],
        notes: notes || "",
        updatedAt: new Date().toISOString(),
      };

      await writeFile(annotationsPath, JSON.stringify(annotations, null, 2));
      return Response.json({ ok: true });
    }

    // API: Get annotations
    if (url.pathname === "/api/annotations" && req.method === "GET") {
      const annotationsPath = join(DATA_DIR, "annotations.json");
      try {
        const data = JSON.parse(await readFile(annotationsPath, "utf-8"));
        return Response.json(data);
      } catch {
        return Response.json({});
      }
    }

    // API: Export starred + annotated items as newsletter draft
    if (url.pathname === "/api/newsletter/draft" && req.method === "POST") {
      if (!GEMINI_API_KEY) return Response.json({ error: "GEMINI_API_KEY not set" }, { status: 500 });

      const data = await loadTracking();
      const starred = Object.entries(data.items).filter(([, item]) => item.status === "starred");

      const annotationsPath = join(DATA_DIR, "annotations.json");
      let annotationsData: Record<string, any> = {};
      try { annotationsData = JSON.parse(await readFile(annotationsPath, "utf-8")); } catch {}

      if (starred.length === 0) return Response.json({ error: "No starred items" }, { status: 400 });

      const itemSummaries = starred.map(([url, item]) => {
        const ann = annotationsData[url];
        let entry = `- **${item.title}** (${item.source})\n  URL: ${url}`;
        if (ann?.notes) entry += `\n  Notes: ${ann.notes}`;
        if (ann?.highlights?.length) entry += `\n  Highlights: ${ann.highlights.join(" | ")}`;
        if (item.snippet) entry += `\n  Snippet: ${item.snippet}`;
        return entry;
      }).join("\n\n");

      const prompt = buildDraftPrompt(itemSummaries);

      try {
        const res = await fetch(GEMINI_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_API_KEY },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.4, maxOutputTokens: 16384 },
          }),
        });
        const result = await res.json();
        const draft = result.candidates?.[0]?.content?.parts?.[0]?.text || "";

        const outDir = join(OUTPUT_DIR, "newsletters");
        try { const fs = await import("fs"); fs.mkdirSync(outDir, { recursive: true }); } catch {}
        const dateStr = new Date().toISOString().split("T")[0];
        const nlName = config?.user?.newsletter?.name || "Newsletter";
        const slug = nlName.toLowerCase().replace(/[^a-z0-9]+/g, "-").substring(0, 40);
        const filename = `${slug}-draft-${dateStr}.md`;
        await writeFile(join(outDir, filename), `---\ntitle: "${nlName} Draft"\ndate: "${dateStr}"\nitems: ${starred.length}\ntype: newsletter-draft\n---\n\n${draft}`);

        return Response.json({ draft, filename, items: starred.length });
      } catch (err: any) {
        return Response.json({ error: err.message }, { status: 500 });
      }
    }

    // API: Poll newsletters from Gmail crux-feeds label
    if (url.pathname === "/api/newsletters/poll" && req.method === "POST") {
      try {
        const result = await pollNewsletters();
        return Response.json(result);
      } catch (err: any) {
        return Response.json({ error: err.message }, { status: 500 });
      }
    }

    return new Response("Not found", { status: 404 });
  },
});

// --- X Bookmarks Pull ---

async function pullXBookmarks(): Promise<{ fetched: number; new: number; scraped: number; errors: string[] }> {
  const { execSync } = await import("child_process");
  const errors: string[] = [];

  let bookmarks: any[] = [];
  try {
    const raw = execSync("bird bookmarks --json", { encoding: "utf-8", timeout: 20000 });
    bookmarks = JSON.parse(raw);
  } catch (err: any) {
    return { fetched: 0, new: 0, scraped: 0, errors: [`bird failed: ${err.message}`] };
  }

  const data = await loadTracking();
  let newCount = 0;
  let scrapedCount = 0;

  for (const bm of bookmarks) {
    const tweetUrl = `https://x.com/i/status/${bm.id}`;
    if (data.items[tweetUrl]) continue;

    const linkedUrls = (bm.urls || []).map((u: any) => u.expandedUrl || u.url).filter((u: string) => u && !u.includes("t.co"));
    const text = (bm.text || "").replace(/\n/g, " ").substring(0, 200);

    data.items[tweetUrl] = {
      title: text || "(Bookmark)",
      source: bm.username ? `@${bm.username}` : "X Bookmark",
      type: "web" as any,
      firstSeen: new Date().toISOString().split("T")[0],
      pubDate: bm.createdAt || undefined,
      status: "new",
      snippet: linkedUrls.length > 0 ? `Links: ${linkedUrls.join(", ")}` : text,
      stream: "x-bookmarks",
    };
    data.stats.totalTracked++;
    newCount++;

    if (linkedUrls.length > 0) {
      for (const linkedUrl of linkedUrls.slice(0, 1)) {
        try {
          const { scrapeUrl } = await import(join(CLI_DIR, "shared", "scrape.ts"));
          const result = await scrapeUrl(linkedUrl);

          const outDir = join(OUTPUT_DIR, "x-bookmarks");
          try { const fs = await import("fs"); fs.mkdirSync(outDir, { recursive: true }); } catch {}

          const slug = result.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").substring(0, 60);
          const dateStr = new Date().toISOString().split("T")[0];
          const filename = `${slug}-${dateStr}.md`;
          const fm = `---\ntitle: "${result.title.replace(/"/g, '\\"')}"\nauthor: "${result.author}"\nsource: "${linkedUrl}"\ntweet: "${tweetUrl}"\nwords: ${result.wordCount}\ntype: x-bookmark\nstream: x-bookmarks\nscraped: "${dateStr}"\n---\n\n${result.markdown}`;
          await writeFile(join(outDir, filename), fm);

          data.items[tweetUrl].title = result.title || text;
          data.items[tweetUrl].snippet = result.markdown.substring(0, 200).replace(/\n/g, " ");
          scrapedCount++;
        } catch (err: any) {
          errors.push(`Scrape ${linkedUrl}: ${err.message}`);
        }
      }
    }
  }

  if (newCount > 0) await saveTracking(data);
  return { fetched: bookmarks.length, new: newCount, scraped: scrapedCount, errors };
}

// --- Newsletter Polling ---

async function pollNewsletters(): Promise<{ fetched: number; new: number; errors: string[] }> {
  const { execSync } = await import("child_process");
  const errors: string[] = [];
  const label = config?.features?.gmail?.label || "crux-feeds";

  let messages: { id: string }[] = [];
  try {
    const listRaw = execSync(
      `gws gmail users messages list --params '{"userId":"me","q":"label:${label} is:unread","maxResults":20}'`,
      { encoding: "utf-8", timeout: 15000 }
    );
    const listData = JSON.parse(listRaw);
    messages = listData.messages || [];
  } catch (err: any) {
    return { fetched: 0, new: 0, errors: [`List failed: ${err.message}`] };
  }

  if (messages.length === 0) return { fetched: 0, new: 0, errors: [] };

  const data = await loadTracking();
  const outDir = join(OUTPUT_DIR, "newsletters");
  try { await import("fs").then(fs => fs.mkdirSync(outDir, { recursive: true })); } catch {}

  let newCount = 0;

  for (const msg of messages) {
    try {
      const msgRaw = execSync(
        `gws gmail users messages get --params '{"userId":"me","id":"${msg.id}","format":"full"}'`,
        { encoding: "utf-8", timeout: 15000 }
      );
      const msgData = JSON.parse(msgRaw);

      const headers = msgData.payload?.headers || [];
      const subject = headers.find((h: any) => h.name === "Subject")?.value || "No Subject";
      const from = headers.find((h: any) => h.name === "From")?.value || "Unknown";
      const date = headers.find((h: any) => h.name === "Date")?.value || "";

      const senderMatch = from.match(/^"?([^"<]+)"?\s*</);
      const senderName = senderMatch ? senderMatch[1].trim() : from.split("@")[0];

      const trackingKey = `newsletter://${msg.id}`;
      if (data.items[trackingKey]) continue;

      let htmlBody = "";
      function findHtml(part: any) {
        if (part.mimeType === "text/html" && part.body?.data) {
          htmlBody = Buffer.from(part.body.data, "base64url").toString("utf-8");
        }
        if (part.parts) part.parts.forEach(findHtml);
      }
      findHtml(msgData.payload);

      let plainBody = "";
      function findPlain(part: any) {
        if (part.mimeType === "text/plain" && part.body?.data) {
          plainBody = Buffer.from(part.body.data, "base64url").toString("utf-8");
        }
        if (part.parts) part.parts.forEach(findPlain);
      }
      if (!htmlBody) findPlain(msgData.payload);

      let content = htmlBody || plainBody;
      if (htmlBody) {
        content = htmlBody
          .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
          .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
          .replace(/<br\s*\/?>/gi, "\n")
          .replace(/<\/p>/gi, "\n\n")
          .replace(/<\/h[1-6]>/gi, "\n\n")
          .replace(/<li>/gi, "- ")
          .replace(/<\/li>/gi, "\n")
          .replace(/<a[^>]+href="([^"]*)"[^>]*>([^<]*)<\/a>/gi, "[$2]($1)")
          .replace(/<[^>]+>/g, "")
          .replace(/&nbsp;/g, " ")
          .replace(/&amp;/g, "&")
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">")
          .replace(/&#\d+;/g, "")
          .replace(/\n{3,}/g, "\n\n")
          .trim();
      }

      const snippet = content.substring(0, 200).replace(/\n/g, " ").trim();

      data.items[trackingKey] = {
        title: subject,
        source: senderName,
        type: "web" as any,
        firstSeen: new Date().toISOString().split("T")[0],
        pubDate: date,
        status: "new",
        snippet,
        stream: "newsletters",
      };
      data.stats.totalTracked++;
      newCount++;

      const slug = subject.toLowerCase().replace(/[^a-z0-9]+/g, "-").substring(0, 60);
      const dateStr = date ? new Date(date).toISOString().split("T")[0] : new Date().toISOString().split("T")[0];
      const filename = `${slug}-${dateStr}.md`;
      const frontmatter = `---\ntitle: "${subject.replace(/"/g, '\\"')}"\nsource: "${senderName}"\ndate: "${dateStr}"\ntype: newsletter\nstream: newsletters\nmessage_id: "${msg.id}"\n---\n\n`;
      await writeFile(join(outDir, filename), frontmatter + content);

      try {
        execSync(
          `gws gmail users messages modify --params '{"userId":"me","id":"${msg.id}"}' --json '{"removeLabelIds":["UNREAD"]}'`,
          { encoding: "utf-8", timeout: 10000 }
        );
      } catch {}

    } catch (err: any) {
      errors.push(`Message ${msg.id}: ${err.message}`);
    }
  }

  if (newCount > 0) {
    await saveTracking(data);
  }

  return { fetched: messages.length, new: newCount, errors };
}

console.log(`Crux Dashboard running at http://localhost:${server.port}`);
console.log(`Data directory: ${DATA_DIR}`);

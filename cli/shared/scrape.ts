/**
 * Shared web scraping module — Defuddle-based URL → clean markdown
 * Extracted from web-scrape/scripts/scrape.ts for reuse by watch command
 */

import { Defuddle } from "defuddle/node";

export interface ScrapeResult {
  markdown: string;
  title: string;
  author: string;
  description: string;
  publishedDate: string;
  domain: string;
  wordCount: number;
  url: string;
}

/** Scrape a URL and return clean markdown + metadata via Defuddle */
export async function scrapeUrl(url: string): Promise<ScrapeResult> {
  const res = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
      Accept: "text/html,application/xhtml+xml",
    },
    redirect: "follow",
    signal: AbortSignal.timeout(20000),
  });

  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();

  const result = await Defuddle(html, url, { markdown: true });

  const markdown = result.content || "";
  const wordCount = result.wordCount || markdown.split(/\s+/).length;

  return {
    markdown,
    title: result.title || url,
    author: result.author || "",
    description: result.description || "",
    publishedDate: result.published || "",
    domain: result.domain || new URL(url).hostname,
    wordCount,
    url,
  };
}

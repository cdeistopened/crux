/**
 * Shared RSS fetching and filtering utilities
 * Extracted from rss-digest/scripts/digest.ts for reuse by watch command
 */

import { XMLParser } from "fast-xml-parser";

export interface FeedArticle {
  title: string;
  url: string;
  feed: string;
  pubDate: string;
  snippet: string;
  author?: string;
}

/** Fetch articles from an RSS/Atom feed, optionally filtering by date */
export async function fetchArticles(feedUrl: string, sinceDate?: Date): Promise<FeedArticle[]> {
  try {
    const res = await fetch(feedUrl, {
      headers: { "User-Agent": "DoodleSkills/1.0" },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      console.error(`  ✗ ${feedUrl}: HTTP ${res.status}`);
      return [];
    }
    const xml = await res.text();
    const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_" });
    const doc = parser.parse(xml);

    // RSS 2.0
    const channel = doc.rss?.channel;
    // Atom
    const atomFeed = doc.feed;

    const feedTitle = channel?.title || atomFeed?.title || feedUrl;
    let rawItems: any[] = [];

    if (channel?.item) {
      rawItems = Array.isArray(channel.item) ? channel.item : [channel.item];
    } else if (atomFeed?.entry) {
      rawItems = Array.isArray(atomFeed.entry) ? atomFeed.entry : [atomFeed.entry];
    }

    return rawItems
      .map((item: any) => {
        const title = item.title || "(No Title)";
        const link = item.link?.["@_href"] || item.link || "";
        const pubDate = item.pubDate || item.updated || item["dc:date"] || "";
        const rawDesc = item.description || item["content:encoded"] || item.summary || item.content || "";
        // Atom content can be an object with #text; coerce to string
        const desc = typeof rawDesc === "string" ? rawDesc : (rawDesc?.["#text"] || String(rawDesc));
        const author = item["dc:creator"] || item.author?.name || item.author || "";

        // Strip HTML from snippet
        const snippet = desc
          .replace(/<[^>]+>/g, " ")
          .replace(/\s+/g, " ")
          .trim()
          .substring(0, 200);

        return { title, url: link, feed: feedTitle, pubDate, snippet, author } as FeedArticle;
      })
      .filter((a) => {
        if (!sinceDate) return true;
        try {
          return new Date(a.pubDate).getTime() > sinceDate.getTime();
        } catch {
          return true; // Include if date unparseable
        }
      });
  } catch (e: any) {
    console.error(`  ✗ ${feedUrl}: ${e.message}`);
    return [];
  }
}

/** Check if article matches keyword filters */
export function matchesKeywords(article: FeedArticle, keywords?: string[], noKeywords?: string[]): boolean {
  const text = `${article.title} ${article.snippet}`.toLowerCase();
  if (noKeywords?.length) {
    if (noKeywords.some((kw) => text.includes(kw.toLowerCase()))) return false;
  }
  if (keywords?.length) {
    return keywords.some((kw) => text.includes(kw.toLowerCase()));
  }
  return true; // No keyword filter = include all
}

/**
 * URL type detection for doodle CLI
 * Pure function: inspects URL/path and returns the appropriate ingestion type
 */

export type SourceType = "podcast" | "youtube" | "rss" | "web" | "pdf" | "x";

const RSS_PATTERNS = [/\.xml$/i, /\/feed\/?$/i, /\/rss\/?$/i, /\/atom\.xml$/i, /\/atom\//i, /\/feeds\//i];

/** Probe a feed URL for <enclosure> with audio MIME → podcast, else rss */
async function probeForPodcast(url: string): Promise<"podcast" | "rss"> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "doodle-reader/0.1" },
    });
    // Read first 50KB only
    const reader = res.body?.getReader();
    if (!reader) return "rss";

    let chunk = "";
    while (chunk.length < 50_000) {
      const { done, value } = await reader.read();
      if (done) break;
      chunk += new TextDecoder().decode(value);
    }
    reader.cancel();

    // Check for audio enclosures (podcast signature)
    if (/<enclosure[^>]+type\s*=\s*["']audio\//i.test(chunk)) {
      return "podcast";
    }
    return "rss";
  } catch {
    return "rss"; // Network error → assume plain RSS
  } finally {
    clearTimeout(timeout);
  }
}

export async function detectType(input: string): Promise<SourceType> {
  // 1. Local PDF file
  if (input.endsWith(".pdf") || input.endsWith(".PDF")) {
    return "pdf";
  }

  // 2. X/Twitter
  if (/(?:x\.com|twitter\.com)\/\w+\/status\/|(?:x\.com|twitter\.com)\/i\/article\//i.test(input)) {
    return "x";
  }

  // 3. YouTube
  if (/youtube\.com|youtu\.be/i.test(input)) {
    return "youtube";
  }

  // 4. RSS/Podcast feed patterns
  try {
    const url = new URL(input);
    const path = url.pathname + url.search;
    if (RSS_PATTERNS.some((p) => p.test(path))) {
      return probeForPodcast(input);
    }
  } catch {
    // Not a valid URL — fall through to web
  }

  // 5. Probe content-type for XML feeds that don't have obvious URL patterns
  //    (e.g., Megaphone, Libsyn, Anchor podcast feeds)
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(input, {
      method: "HEAD",
      signal: controller.signal,
      headers: { "User-Agent": "doodle-reader/0.1" },
    });
    clearTimeout(timeout);
    const ct = res.headers.get("content-type") || "";
    if (ct.includes("xml") || ct.includes("rss") || ct.includes("atom")) {
      return probeForPodcast(input);
    }
  } catch {
    // Network error — fall through to web
  }

  // 6. Default: web
  return "web";
}

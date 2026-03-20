---
name: web-scrape
description: Scrape web pages to clean markdown with optional AI summaries
version: 0.1.0
tools: [Bash]
---

# Web Scrape

Fetches web pages, converts HTML to clean markdown, with optional AI summarization.

## When to Use

- User wants to save a web article as markdown
- Batch scraping a list of URLs
- Building a research corpus from web sources

## Commands

```bash
# Scrape a single URL
bun run web-scrape/scripts/scrape.ts --url "https://example.com/article"

# Scrape with AI summary
bun run web-scrape/scripts/scrape.ts --url "https://example.com/article" --summarize

# Batch scrape from file (one URL per line)
bun run web-scrape/scripts/scrape.ts --file urls.txt

# Batch scrape with summaries
bun run web-scrape/scripts/scrape.ts --file urls.txt --summarize
```

## Requirements

- `GEMINI_API_KEY` environment variable (only for --summarize)
- Output goes to `output/scraped/` by default

## Output

Markdown file with YAML frontmatter (title, author, source, word count) and clean article content. The `--summarize` flag prepends bullet-point summary + topic tags.

## Features

- Extracts `<article>` or `<main>` content when available
- Strips nav, footer, scripts, ads
- Preserves headings, links, code blocks, lists
- Extracts metadata from Open Graph and meta tags

## Cloudflare Bypass — Escalation Ladder

Many sites (especially WordPress blogs) use Cloudflare JS challenges that block direct HTTP. When scraping fails, escalate through these methods in order:

### 1. Direct fetch (default)
The script's built-in fetch. Works on ~80% of sites. If you get a Cloudflare challenge page (HTML with "Just a moment..." or a 403), move to step 2.

### 2. WordPress REST API
If the site runs WordPress, try the REST API — it sometimes bypasses Cloudflare even when the frontend is blocked:
```bash
# List posts (100 per page, paginate with &page=N)
curl -s "https://example.com/wp-json/wp/v2/posts?per_page=100&page=1" | jq '.[].link'

# Get a single post by slug
curl -s "https://example.com/wp-json/wp/v2/posts?slug=my-article"
```
The JSON response includes `content.rendered` (HTML) and `title.rendered`. Convert HTML to markdown after fetching.

### 3. Apify website-content-crawler (nuclear option)
When both direct fetch and WP REST API are blocked, use Apify's headless browser crawler with residential proxy:

```bash
# Via Apify MCP or API — these settings bypass aggressive Cloudflare
{
  "startUrls": [{ "url": "https://example.com/blog/specific-post" }],
  "crawlerType": "playwright:firefox",    # NOT Chromium — Cloudflare fingerprints it
  "proxyConfiguration": {
    "useApifyProxy": true,
    "apifyProxyGroups": ["RESIDENTIAL"]    # Residential IPs bypass bot detection
  },
  "maxCrawlPages": 50,
  "outputFormat": "markdown"
}
```

**Key details:**
- Point start URLs at specific blog post URLs, not the homepage (more reliable)
- `playwright:firefox` is essential — Chromium gets detected
- `RESIDENTIAL` proxy group costs more Apify credits but is the only thing that works against aggressive Cloudflare
- The crawler can discover pages via link-following if you don't have a URL list, but a curated URL list is more targeted

### Building a Blog Index When Sitemap Is Blocked

When `/sitemap.xml` is blocked by Cloudflare, use this discovery ladder:

1. **Sitemap first:** Try `/sitemap.xml` and `/sitemap_index.xml`
2. **WP REST API:** `GET /wp-json/wp/v2/posts?per_page=100&page=N` — paginate until empty
3. **Web search fallback:** `site:example.com` to build a URL list from search results (incomplete but workable)
4. **Apify link-following:** Give the crawler a start URL + `maxCrawlPages` and let it discover pages organically

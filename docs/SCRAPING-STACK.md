# Crux Scraping Stack

Canonical reference for all ingestion tools, APIs, and their locations. Updated 2026-03-18.

---

## Free Tier (No API Key Needed)

| Tool | What | Canonical Location | Notes |
|------|------|-------------------|-------|
| **yt-dlp** | YouTube/video download | `doodle-skills/youtube-ingest/` | $0, handles age-gated, playlists, formats |
| **Turndown** | HTML → Markdown | `doodle-skills/web-scrape/` | JS library, fast, reliable for static HTML |
| **WebFetch** | Simple web pages | Built into Claude Code | HTML→MD with dynamic filtering. No JS-rendered, no anti-bot |
| **fxtwitter API** | X/Twitter tweets | `cli/x-scrape/` | Free, no auth, returns tweet text + metadata. No X Articles |
| **Trafilatura** | Article extraction | `OpenEd Vault/agents/scrape_starred.py` | Python, best for news/blog article body extraction |

## Cheap Tier (~$0.005/task)

| Tool | What | Canonical Location | Cost | Notes |
|------|------|-------------------|------|-------|
| **Gemini Flash** | Transcription, OCR, enrichment | `doodle-skills/shared/ai.ts` | ~$0.005/hr audio, ~$0.01/100 pages PDF | Auth: `GEMINI_API_KEY` in ~/.zshrc |

## Metered Tier (Per-Actor/Per-Query)

| Tool | What | Canonical Location | Auth | Notes |
|------|------|-------------------|------|-------|
| **Apify** | Social media scraping | Multiple skills (see below) | `APIFY_TOKEN` in ~/.zshrc | Platform with pre-built actors |
| **DataForSEO** | Amazon keyword volume | `niche-scout/scripts/keyword-volume.py` | Credentials in ~/.zshrc | Per-query pricing |
| **Firecrawl** | JS-rendered / anti-bot sites | Planned (Crux Phase 2) | TBD | Not yet integrated |

### Apify Actors in Use

| Actor | Skill | Purpose |
|-------|-------|---------|
| `apify~instagram-scraper` | instagram-scout | IG profile + post data |
| `apify~instagram-reel-scraper` | instagram-scout | IG Reels |
| `clockworks~free-tiktok-scraper` | instagram-scout | TikTok trending |
| `emastra~google-trends-scraper` | instagram-scout | Google Trends data |
| `curious_coder~amazon-scraper` | niche-scout | Amazon search + BSR |
| Apify YouTube scraper | yt-outlier | YouTube channel videos (via MCP) |

## Expensive Tier ($2-5/run)

| Tool | What | Canonical Location | Notes |
|------|------|-------------------|-------|
| **Gemini Deep Research** | Multi-step web research | `.claude/skills/deep-research/` | Interactions API, built-in search, 2-15 min |

---

## Built CLI Tools (cli/)

All at `doodle-reader/cli/`. Bun-based, Gemini 3 Flash via `shared/ai.ts`.

| Tool | Input | Output | Status |
|------|-------|--------|--------|
| **podcast-ingest** | RSS feed URL | `output/podcasts/*.md` | Working |
| **youtube-ingest** | YouTube URL/playlist | `output/youtube/*.md` | Working |
| **rss-digest** | RSS/Atom/OPML | `output/digests/*.md` | Working |
| **web-scrape** | URLs | `output/scraped/*.md` | Working (but WebFetch covers most cases) |
| **pdf-ocr** | PDF file | `output/ocr/*.md` | Working |
| **x-scrape** | X/Twitter URL | `output/x/*.md` | Working (tweets via fxtwitter; articles need auth) |

## Specialized Tools

| Tool | What | Location | Status |
|------|------|----------|--------|
| **PageSnap / Doodle Scanner** | OCR web app (Flask + Gemini Flash + camera) | `doodle-reader/pagesnap/` + live at Railway | Working well |
| **pdf-vision** | 7-phase OCR pipeline (96.2% eval) | `doodle-reader/pdf-vision/` | Working |
| **pdf-filler** | PDF form filling | `doodle-reader/pdf-filler-skill/` | Working |
| **ocr-tool** | Latin manuscript OCR | `doodle-reader/ocr-tool/` | Working |

## Project-Specific Scrapers (One-Off)

| Script | Project | Keep? |
|--------|---------|-------|
| `rss_curation.py` | OpenEd (64 feeds) | Yes — production |
| `scrape_starred.py` | OpenEd (article extraction) | Yes — production |
| `naval_transcript_scraper.py` | Naval | Yes — active client |
| RLM `scrape.ts` | RLM (IG competitors) | Merge into instagram-scout config |
| `scrape-channel.py` | Beekeeping Wiki | Archive — wiki project parked |
| `scrape_wp.py` | Kellblog Wiki | Archive — wiki project parked |
| `scrape-ssj.py` | Hamerton-Kelly | Archive — wiki project parked |

---

## Not Yet Built (Crux Phase 2)

| Source | Planned Engine | Notes |
|--------|---------------|-------|
| X/Twitter Articles | Playwright + auth OR `/agent-browser` | x-scrape handles tweets; articles require JS + login. `/agent-browser` works now using your browser session |
| X Bookmarks | Apify or API | Personal bookmark export |
| Instagram | Apify IG actor | instagram-scout already does this for analysis; need raw ingestion |
| TikTok | yt-dlp + Apify | |
| Reddit | old.reddit.com or API | |
| Newsletter | IMAP fetch | |
| Video Vision | Gemini Vision | Frame extraction + analysis |

---

## Known Duplication (To Resolve)

| Skill | Copies | Action |
|-------|--------|--------|
| youtube-downloader | 3 (skill-stack, OpenEd, content-os) | Dedupe → 1 canonical |
| transcript-polisher | 3 | Dedupe → 1 canonical |
| youtube-clip-extractor | 2 | Dedupe → 1 canonical |
| RLM instagram-scraper | Fork of instagram-scout | Merge back |

---

## Decision Log

- **2026-02**: WebFetch (Claude Code native) covers static web scraping → `web-scrape` plugin deprioritized
- **2026-02**: Gemini Flash is the default transcription/OCR engine (not Whisper, not AssemblyAI)
- **2026-03**: Apify is the social media scraping platform (bundle under one `APIFY_TOKEN`)
- **2026-03**: Firecrawl for JS-rendered/anti-bot sites (not yet integrated)
- **2026-03**: yt-dlp stays as YouTube download layer ($0, reliable)
- **2026-03**: X/Twitter tweets via fxtwitter API (free, no auth). X Articles require auth + JS rendering — use `/agent-browser` (inherits your browser session) or Playwright with `--login` saved cookies. Headless Playwright without auth gets blocked by X.

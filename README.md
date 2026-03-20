# Crux

Personal content triage — 9 AI skills that turn any URL into clean markdown, plus a dashboard to score, read, and draft from your reading.

Crux is not another RSS reader. It's a **skill-based content toolkit**: each ingestion type and document tool is a standalone, reusable skill. The CLI + dashboard tie them together into a daily triage workflow.

## Skills

| Skill | What it does | Language |
|-------|-------------|----------|
| **podcast-ingest** | Transcribe any podcast episode via Gemini Flash | TypeScript |
| **youtube-ingest** | Transcribe YouTube videos and playlists | TypeScript |
| **rss-digest** | Fetch RSS feeds, AI-ranked daily digests | TypeScript |
| **web-scrape** | Any web page to clean markdown (Defuddle) | TypeScript |
| **pdf-ocr** | PDF to markdown via Gemini Flash OCR | TypeScript |
| **x-scrape** | X/Twitter threads to markdown | TypeScript |
| **pdf-vision** | 7-phase Gemini vision pipeline for scanned docs (96.2% accuracy) | Python |
| **pdf-maestro** | Adaptive PDF parsing with Gemini + Mistral | Python |
| **pdf-filler** | Fill PDF forms programmatically (AcroForm + flat annotation) | TypeScript |

Each skill has a `SKILL.md` (installable in Claude Code) and works standalone or through the CLI.

## Quick Start

```bash
git clone https://github.com/cdeistopened/crux.git
cd crux/cli
bun install
bun link

# Configure your interests
crux setup

# Import your feeds (OPML from Feedly, etc.)
crux watch import ~/feeds.opml
# Or use the starter feeds:
cp ../watchlist.example.json ~/.crux/data/watchlist.json

# Fetch new items
crux watch run

# Open the triage dashboard
bun run ../dashboard/server.ts
# → http://localhost:8003
```

## Dashboard

Keyboard-driven triage UI at `localhost:8003`:

- **`j`/`k`** — navigate items
- **`s`** — star (keep for reading)
- **`d`** — dismiss (noise)
- **`Enter`** — open full-screen reader
- **`t`** — AI summary (TL;DR)
- **`Escape`** — back to list
- **`n`/`p`** — next/prev in reader

Features: AI triage (scores items against your interest profile via Gemini Flash), full-screen reader with Georgia typography, article notes, newsletter draft generation from starred items.

## How It Works

```
Feeds (RSS, podcasts, newsletters, X bookmarks)
  → crux watch run → tracking.json
    → Dashboard reads + triages (AI or manual)
      → Star what matters, dismiss the rest
        → Draft a newsletter from starred items
```

Skills do the heavy lifting: transcription, OCR, scraping, parsing. Gemini Flash scores relevance and generates summaries. All data stays local in `~/.crux/data/`.

## CLI Reference

```bash
crux setup                          # First-run configuration wizard
crux ingest <url>                   # Auto-detect and ingest any URL
crux ingest --type podcast <url>    # Explicit type (youtube, podcast, rss, web, pdf)

crux watch add <url>                # Add a feed
crux watch import <file.opml>       # Import OPML (Feedly, etc.)
crux watch list                     # Show all feeds
crux watch remove <url>             # Remove a feed
crux watch run                      # Fetch new items from all feeds
crux watch run --scrape             # Fetch + scrape full articles
crux watch run --digest             # Fetch + generate AI digest
crux watch run --stream ai          # Filter by stream

crux digest                         # Synthesize recent output
crux star <id>                      # Star item (number or URL)
crux dismiss <id>                   # Dismiss item
```

## Configuration

Run `crux setup` to create `~/.crux/config.json`:

```json
{
  "user": {
    "name": "Jane",
    "interests": {
      "high": ["machine learning", "Rust", "indie hacking"],
      "low": ["crypto", "gaming"]
    },
    "newsletter": {
      "name": "Jane's Digest",
      "voice": "direct, technical, no fluff"
    }
  },
  "data_dir": "~/.crux/data",
  "port": 8003
}
```

Your interest profile powers the AI triage — items matching your high interests get starred, low interests get dismissed.

## Optional Features

### Gmail Newsletters

If you use Gmail labels to collect newsletters:

1. Set up a filter that labels newsletters with `crux-feeds`
2. Install [`gws`](https://github.com/nichochar/gws-cli) and authenticate
3. Enable in config: `"features": { "gmail": { "enabled": true, "label": "crux-feeds" } }`

### X Bookmarks

Pull bookmarked tweets into your triage queue:

1. Install [`bird`](https://github.com/nichochar/bird-cli)
2. Enable in config: `"features": { "x_bookmarks": { "enabled": true } }`

## Requirements

- [Bun](https://bun.sh) (runtime + package manager)
- [Gemini API key](https://ai.google.dev) (free, for AI features — triage, summaries, OCR, transcription)
- Python 3.10+ (only for pdf-vision and pdf-maestro skills)

Without a Gemini API key, everything still works — you just won't get AI triage, summaries, or transcription. Manual triage with keyboard shortcuts is fast.

## Project Structure

```
crux/
├── cli/                    # The crux CLI
│   ├── src/                # Core: cli.ts, watch.ts, tracking.ts, config, setup
│   ├── shared/             # Shared: ai.ts, config.ts, rss.ts, scrape.ts
│   └── package.json
├── skills/                 # 9 standalone skills
│   ├── podcast-ingest/     # Each has SKILL.md + scripts/
│   ├── youtube-ingest/
│   ├── rss-digest/
│   ├── web-scrape/
│   ├── pdf-ocr/
│   ├── x-scrape/
│   ├── pdf-vision/         # Python
│   ├── pdf-maestro/        # Python
│   └── pdf-filler/
├── dashboard/              # Triage UI (server.ts + index.html)
├── docs/                   # Architecture docs
├── watchlist.example.json  # Starter feeds
└── LICENSE                 # MIT
```

## License

MIT

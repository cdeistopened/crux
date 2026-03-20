---
name: x-scrape
description: Extract X/Twitter threads and tweets into clean markdown
version: 0.1.0
tools: [Bash]
---

# x-scrape

Extract X/Twitter threads into clean markdown with metadata.

## When to Use

- Capturing Twitter/X threads for archival or reference
- Converting tweet threads into readable markdown documents
- Ingesting bookmarked tweets into the Crux pipeline

## Commands

```bash
# Scrape a single tweet or thread
bun run scripts/scrape.ts <tweet-url>

# Via the CLI
crux ingest <tweet-url>
```

## Requirements

- **Playwright** — used for rendering tweet content
- Outputs to `output/x/` with YAML frontmatter

## Output Format

```yaml
---
title: "Thread by @username"
author: "@username"
source: "https://x.com/..."
date: "2026-03-19"
type: "x-thread"
tweets: 5
---
```

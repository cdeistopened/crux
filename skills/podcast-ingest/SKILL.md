---
name: podcast-ingest
description: Transcribe podcast episodes from RSS feeds using Gemini Flash
version: 0.1.0
tools: [Bash]
---

# Podcast Ingest

Fetches podcast RSS feeds, downloads audio, and produces polished markdown transcripts via Gemini Flash.

## When to Use

- User wants to transcribe a podcast episode or batch of episodes
- User provides an RSS feed URL, podcast name, or direct audio URL
- Building a markdown knowledge base from podcast content

## Commands

```bash
# List episodes from a feed
bun run podcast-ingest/scripts/ingest.ts --feed <rss-url> --list

# Transcribe the latest episode
bun run podcast-ingest/scripts/ingest.ts --feed <rss-url> --limit 1

# Transcribe latest 5 episodes
bun run podcast-ingest/scripts/ingest.ts --feed <rss-url> --limit 5

# Transcribe from direct audio URL
bun run podcast-ingest/scripts/ingest.ts --audio <audio-url> --title "Episode Title"
```

## Requirements

- `GEMINI_API_KEY` environment variable
- Output goes to `output/podcasts/` by default

## Output Format

Each episode produces a markdown file with YAML frontmatter:
```yaml
---
title: "Episode Title"
podcast: "Podcast Name"
author: "Host Name"
date: "2026-02-18"
source: "https://..."
type: "podcast-transcript"
---
```

Followed by: Summary, Topics, Speakers list, and full sectioned transcript.

## Download Validation

After downloading an MP3, **always validate before transcribing.** Some hosts (especially Libsyn) return HTML redirect pages instead of audio. The file gets saved as `.mp3` but contains HTML.

```bash
# Check 1: file type (should say "Audio" or "MPEG", not "HTML document")
file downloaded.mp3

# Check 2: content-type header before downloading
curl -sI "$URL" | grep -i content-type
# Expected: audio/mpeg  |  Bad: text/html

# Check 3: file size (HTML redirects are typically <100KB)
ls -la downloaded.mp3
# A real 1-hour MP3 is 30-90MB. Anything under 100KB is suspect.
```

**Always use `curl -L`** (follow redirects) when downloading — Libsyn and other hosts frequently redirect.

## Podcast Source Discovery Ladder

When ingesting a creator's podcast appearances (guest spots across many shows), use this priority order:

1. **YouTube first** — Most interviews are also on YouTube. Searchable, captioned (free VTT), downloadable via yt-dlp. Always check here before hunting for audio.
2. **RSS feed / direct MP3** — Use Listen Notes, Podcast Index, or the show's website to find the RSS feed. RSS entries have direct MP3 enclosure URLs.
3. **PDF transcript** — Some professional shows (e.g., Fat Emperor) publish PDF transcripts. Download with `curl`, then use Claude's `Read` tool with `pages` parameter to extract text. WebFetch cannot read binary PDFs.
4. **Skip Spotify** — Spotify links are not downloadable and have no public transcript API. Note them in your source index but don't count on them for ingestion.

**Standard artifact:** Create a `podcast_sources.json` during discovery with URL, platform, and status for each appearance. This prevents re-searching and documents what's available vs. what's Spotify-only.

## Cost

~$0.005 per hour of audio (Gemini Flash). A typical 1-hour episode costs less than a penny.

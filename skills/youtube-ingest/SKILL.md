---
name: youtube-ingest
description: Transcribe YouTube videos and playlists using Gemini Flash
version: 0.1.0
tools: [Bash]
---

# YouTube Ingest

Downloads YouTube audio via yt-dlp and produces polished markdown transcripts via Gemini Flash.

## When to Use

- User wants to transcribe a YouTube video or playlist
- Building a knowledge base from YouTube content
- Extracting insights from video lectures, interviews, talks

## Commands

```bash
# Transcribe a single video
bun run youtube-ingest/scripts/ingest.ts --url "https://youtube.com/watch?v=..."

# List videos in a playlist
bun run youtube-ingest/scripts/ingest.ts --playlist "https://youtube.com/playlist?list=..." --list

# Transcribe first 5 videos from playlist
bun run youtube-ingest/scripts/ingest.ts --playlist "https://youtube.com/playlist?list=..." --limit 5
```

## Requirements

- `GEMINI_API_KEY` environment variable
- `yt-dlp` installed (`brew install yt-dlp`)
- Output goes to `output/youtube/` by default

## Output Format

Each video produces a markdown file with YAML frontmatter containing title, channel, videoId, source URL, and full transcript with sections.

## VTT Caption Extraction (Alternative to Gemini Transcription)

For bulk ingestion where Gemini transcription cost or speed is a concern, you can extract YouTube's auto-captions as VTT and convert to markdown. This is free and instant but lower quality than Gemini transcription.

```bash
# Download auto-captions only (no video/audio)
yt-dlp --write-auto-sub --sub-lang en --skip-download -o "%(id)s" "https://youtube.com/watch?v=VIDEO_ID"
# Produces: VIDEO_ID.en.vtt
```

### VTT-to-Markdown Conversion

VTT files have overlapping caption windows that produce duplicate text. The conversion pipeline:

1. **Strip VTT headers and timing codes** — Remove `WEBVTT`, `Kind: captions`, and all `00:00:00.000 --> 00:00:03.000` timestamp lines
2. **Deduplicate overlapping lines** — Adjacent VTT windows repeat the previous line plus add a new one. Collapse identical or near-identical consecutive lines into one occurrence
3. **Paragraphize** — Join single-line captions into paragraphs. Use timing gaps (>2 seconds between caption blocks) as paragraph break signals
4. **Proper noun correction dictionary** — Auto-captions consistently misspell names. Build a per-project corrections dictionary and run find-replace before any polishing:
   ```json
   {
     "jake steiner": "Jake Steiner",
     "end myopia": "EndMyopia",
     "huberman": "Huberman",
     "lex friedman": "Lex Fridman"
   }
   ```
   Apply with a simple script or sed before the polishing pass.

### When to Use VTT vs. Gemini Transcription

| Approach | Cost | Quality | Speed | Best for |
|----------|------|---------|-------|----------|
| VTT extraction | Free | Good (with cleanup) | Instant | Bulk ingestion (30+ videos), wiki corpus building |
| Gemini transcription | ~$0.005/hr | Excellent | Minutes per video | Individual videos, published transcripts, high-accuracy needs |

For wiki projects, the VTT path is usually better — you're processing dozens of videos and the content goes through further polishing anyway.

## Cost

~$0.005 per hour of audio (Gemini Flash).

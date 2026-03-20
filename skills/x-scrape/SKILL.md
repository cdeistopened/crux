---
name: x-video-transcribe
description: Download video from X/Twitter tweets and transcribe via Gemini Flash
version: 0.1.0
tools: [Bash]
---

# x-video-transcribe

Download video from any X/Twitter tweet and produce a polished transcript using Gemini Flash.

## When to Use

- Transcribing video clips shared on X/Twitter
- Capturing interview snippets, keynote clips, or commentary from tweets
- Archiving video content as searchable markdown
- Ingesting tweet videos into the Crux content pipeline

## Commands

```bash
# Transcribe a tweet video
bun run x-scrape/scripts/transcribe-tweet.ts <tweet-url>

# Via the CLI (when integrated)
crux ingest --type x-video <tweet-url>
```

## Pipeline

```
Tweet URL
  → yt-dlp (download + extract audio as mp3)
    → Gemini File API (upload audio)
      → Gemini Flash (transcribe with speaker labels)
        → Polished markdown with YAML frontmatter
          → output/x/<slug>-<date>.md
```

## Requirements

- **yt-dlp** — `brew install yt-dlp` (handles X/Twitter video extraction)
- **ffmpeg** — `brew install ffmpeg` (audio conversion)
- **GEMINI_API_KEY** — for transcription via Gemini Flash
- Works with public tweets. Private/protected tweets require authentication.

## Output Format

```yaml
---
title: "Tweet text or video title"
source: "https://x.com/user/status/123456"
date: "2026-03-20"
type: "x-video-transcript"
duration: "131s"
words: 444
---

**Speaker 1:** Transcript text here...

**Speaker 2:** Response text...
```

## Cost

- ~$0.01-0.05 per transcription (Gemini Flash audio processing)
- Duration: 10-20 seconds for a 2-minute clip

## Notes

- Speaker labels are best-effort — Gemini identifies speakers by voice but may not always get names right. Add names manually for important transcripts.
- Filler words (um, uh, like) are cleaned up automatically while preserving meaning.
- For tweets without video, use the standard `x-scrape` skill instead.

#!/usr/bin/env bun

/**
 * transcribe-tweet — Download video from a tweet and transcribe via Gemini
 *
 * Usage:
 *   bun run x-scrape/scripts/transcribe-tweet.ts <tweet-url>
 *   doodle ingest --type x-video <tweet-url>
 *
 * Pipeline: yt-dlp → ffmpeg (extract audio) → Gemini File API → polished transcript
 * Outputs markdown with frontmatter to output/x/
 */

import { execSync } from "child_process";
import { readFileSync, writeFileSync, mkdirSync, existsSync, unlinkSync } from "fs";
import { join } from "path";
import { getDataDir } from "../../src/config-user";
import { ensureOutputDir, slugify, fmtDate } from "../../shared/config";
import { getGeminiApiKey } from "../../shared/config";

const GEMINI_MODEL = "gemini-2.5-flash";
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

async function main() {
  const tweetUrl = process.argv[2];
  if (!tweetUrl) {
    console.error("Usage: bun run transcribe-tweet.ts <tweet-url>");
    process.exit(1);
  }

  const apiKey = getGeminiApiKey();
  const tmpDir = "/tmp/crux-video";
  if (!existsSync(tmpDir)) mkdirSync(tmpDir, { recursive: true });

  // 1. Get tweet metadata
  console.log("Fetching tweet metadata...");
  let title = "";
  let duration = 0;
  try {
    title = execSync(`yt-dlp --print title "${tweetUrl}"`, { encoding: "utf-8", timeout: 15000 }).trim();
    const durStr = execSync(`yt-dlp --print duration "${tweetUrl}"`, { encoding: "utf-8", timeout: 15000 }).trim();
    duration = parseFloat(durStr) || 0;
  } catch (e: any) {
    console.error(`Failed to fetch tweet: ${e.message}`);
    process.exit(1);
  }

  const slug = slugify(title).substring(0, 60);
  const audioPath = join(tmpDir, `${slug}.mp3`);

  console.log(`Title: ${title}`);
  console.log(`Duration: ${Math.round(duration)}s`);

  // 2. Download + extract audio
  console.log("Downloading audio...");
  try {
    execSync(
      `yt-dlp -f "bestaudio/best" -x --audio-format mp3 --audio-quality 128K -o "${audioPath.replace('.mp3', '.%(ext)s')}" "${tweetUrl}"`,
      { encoding: "utf-8", timeout: 120000, stdio: "pipe" }
    );
  } catch (e: any) {
    console.error(`Download failed: ${e.message}`);
    process.exit(1);
  }

  if (!existsSync(audioPath)) {
    console.error("Audio file not created");
    process.exit(1);
  }

  const fileSize = readFileSync(audioPath).length;
  console.log(`Audio: ${(fileSize / 1024 / 1024).toFixed(1)}MB`);

  // 3. Upload to Gemini File API
  console.log("Uploading to Gemini...");
  const uploadUrlRes = await fetch(
    `https://generativelanguage.googleapis.com/upload/v1beta/files?key=${apiKey}`,
    {
      method: "POST",
      headers: {
        "X-Goog-Upload-Protocol": "resumable",
        "X-Goog-Upload-Command": "start",
        "X-Goog-Upload-Header-Content-Length": String(fileSize),
        "X-Goog-Upload-Header-Content-Type": "audio/mp3",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ file: { display_name: slug } }),
    }
  );

  const uploadUrl = uploadUrlRes.headers.get("x-goog-upload-url");
  if (!uploadUrl) {
    console.error("Failed to get upload URL");
    process.exit(1);
  }

  const uploadResult = await fetch(uploadUrl, {
    method: "PUT",
    headers: {
      "X-Goog-Upload-Command": "upload, finalize",
      "X-Goog-Upload-Offset": "0",
      "Content-Type": "audio/mp3",
    },
    body: readFileSync(audioPath),
  });

  const uploadData = await uploadResult.json() as any;
  const fileUri = uploadData.file?.uri;
  if (!fileUri) {
    console.error("Upload failed:", JSON.stringify(uploadData).slice(0, 300));
    process.exit(1);
  }

  console.log("Transcribing...");

  // 4. Transcribe
  const res = await fetch(GEMINI_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({
      contents: [{
        parts: [
          { file_data: { mime_type: "audio/mp3", file_uri: fileUri } },
          { text: `Transcribe this audio as a polished transcript. Include speaker labels where possible (e.g., **Speaker Name:**). Clean up filler words (um, uh, like) but preserve exact meaning and phrasing. Format as readable paragraphs. Output only the transcript.` },
        ],
      }],
      generationConfig: { temperature: 0.0, maxOutputTokens: 16384 },
    }),
  });

  const result = await res.json() as any;
  const transcript = result.candidates?.[0]?.content?.parts?.[0]?.text || "";

  if (!transcript) {
    console.error("Transcription failed:", JSON.stringify(result).slice(0, 300));
    process.exit(1);
  }

  // 5. Save output
  const outDir = ensureOutputDir("x");
  const dateStr = fmtDate(new Date());
  const filename = `${slug}-${dateStr}.md`;

  const wordCount = transcript.split(/\s+/).length;
  const md = `---
title: "${title.replace(/"/g, '\\"')}"
source: "${tweetUrl}"
date: "${dateStr}"
type: "x-video-transcript"
duration: "${Math.round(duration)}s"
words: ${wordCount}
---

${transcript}
`;

  const outPath = join(outDir, filename);
  writeFileSync(outPath, md);

  // Cleanup
  try { unlinkSync(audioPath); } catch {}

  console.log(`\nDone! ${wordCount} words, ${Math.round(duration)}s`);
  console.log(`Saved: ${filename}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

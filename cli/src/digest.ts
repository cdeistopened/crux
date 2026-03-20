/**
 * doodle digest — synthesize recently ingested content into a daily digest
 *
 * Reads markdown files from output/ subdirectories, groups by source type,
 * and generates an AI synthesis via Gemini Flash.
 *
 * Usage:
 *   doodle digest                    Digest items from last 24 hours
 *   doodle digest --hours 48         Digest items from last 48 hours
 *   doodle digest --all              Digest all items in output/
 */

import { readdirSync, readFileSync, statSync } from "fs";
import { writeFileSync } from "fs";
import { join, resolve } from "path";
import { generateText, cleanOutput } from "../shared/ai";
import { ensureOutputDir, frontmatter, fmtDate, parseFrontmatter } from "../shared/config";

interface DigestItem {
  title: string;
  type: string;
  source?: string;
  file: string;
  snippet: string;
  modifiedAt: Date;
}

/** Scan output directories for markdown files */
function scanOutput(baseDir: string, cutoffDate?: Date): DigestItem[] {
  const items: DigestItem[] = [];
  const typeDirs = ["youtube", "podcasts", "scraped", "digests", "ai-and-i-base", "ocr"];

  for (const typeDir of typeDirs) {
    const dir = join(baseDir, typeDir);
    try {
      const files = readdirSync(dir).filter((f) => f.endsWith(".md"));
      for (const file of files) {
        const filePath = join(dir, file);
        const stat = statSync(filePath);

        // Skip files older than cutoff
        if (cutoffDate && stat.mtime < cutoffDate) continue;

        // Skip existing digest files to avoid self-reference
        if (typeDir === "digests") continue;

        const content = readFileSync(filePath, "utf-8");
        const { meta } = parseFrontmatter(content);

        // Extract a snippet from the content (first non-empty, non-heading line)
        const bodyLines = content
          .split("---")
          .slice(2)
          .join("---")
          .split("\n")
          .filter((l) => l.trim() && !l.startsWith("#"))
          .slice(0, 3);
        const snippet = bodyLines.join(" ").substring(0, 200).trim();

        items.push({
          title: meta.title || file.replace(".md", ""),
          type: typeDir,
          source: meta.source || meta.feed || meta.channel || typeDir,
          file: filePath,
          snippet,
          modifiedAt: stat.mtime,
        });
      }
    } catch {
      // Directory doesn't exist, skip
    }
  }

  // Sort newest first
  items.sort((a, b) => b.modifiedAt.getTime() - a.modifiedAt.getTime());
  return items;
}

async function generateSynthesis(items: DigestItem[]): Promise<string> {
  if (items.length === 0) return "*No recent content to digest.*";

  // Group by type
  const grouped: Record<string, DigestItem[]> = {};
  for (const item of items) {
    if (!grouped[item.type]) grouped[item.type] = [];
    grouped[item.type].push(item);
  }

  let listing = "";
  for (const [type, typeItems] of Object.entries(grouped)) {
    listing += `\n### ${type} (${typeItems.length} items)\n`;
    for (const item of typeItems) {
      listing += `- **${item.title}** (${item.source}): ${item.snippet}\n`;
    }
  }

  const prompt = `You are a personal research assistant. I have ${items.length} recently ingested content items across multiple source types.

${listing}

Create a daily digest:
1. **Key Themes** - 2-3 sentences on what's notable across all sources
2. **Highlights** - The 3-5 most interesting/useful items with one-line summaries
3. **By Source Type** - Brief section for each type with remaining items

Be concise and opinionated. Flag what's worth reading carefully vs. skimming.`;

  return cleanOutput(await generateText(prompt, { maxTokens: 4096, temperature: 0.3 }));
}

/** Parse duration strings like "7d", "2w", "1m" into hours */
function parseDuration(str: string): number | null {
  const match = str.match(/^(\d+(?:\.\d+)?)\s*(d|w|m|h)$/i);
  if (!match) return null;
  const value = parseFloat(match[1]);
  const unit = match[2].toLowerCase();
  switch (unit) {
    case "h": return value;
    case "d": return value * 24;
    case "w": return value * 24 * 7;
    case "m": return value * 24 * 30;
    default: return null;
  }
}

export async function digest(argv: string[]): Promise<void> {
  let hours = 24;
  let all = false;
  let label = "";

  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--hours" && argv[i + 1]) hours = parseFloat(argv[++i]);
    if (argv[i] === "--all") all = true;
    if (argv[i] === "--last" && argv[i + 1]) {
      const parsed = parseDuration(argv[++i]);
      if (parsed === null) {
        console.error(`Invalid duration: "${argv[i]}". Use: 7d, 2w, 1m, 48h`);
        process.exit(1);
      }
      hours = parsed;
      label = argv[i];
    }
  }

  const baseDir = ensureOutputDir();
  const cutoffDate = all ? undefined : new Date(Date.now() - hours * 3600000);

  if (!all) {
    const display = label || `${hours}h`;
    console.log(`Scanning output/ for items from last ${display}...`);
  } else {
    console.log("Scanning all items in output/...");
  }

  const items = scanOutput(baseDir, cutoffDate);

  if (items.length === 0) {
    console.log("No items found. Nothing to digest.");
    return;
  }

  console.log(`Found ${items.length} items. Generating digest...\n`);
  const synthesis = await generateSynthesis(items);

  const outDir = ensureOutputDir("digests");
  const today = fmtDate(new Date());
  const md =
    frontmatter({
      title: `Daily Digest ${today}`,
      items: items.length,
      generated: today,
      type: "daily-digest",
    }) + synthesis;

  const outPath = join(outDir, `daily-digest-${today}.md`);
  writeFileSync(outPath, md);
  console.log(synthesis);
  console.log(`\nSaved: ${outPath}`);
}

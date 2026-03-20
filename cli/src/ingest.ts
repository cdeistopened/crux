/**
 * doodle ingest — detect source type and dispatch to the right skill
 */

import { parseArgs } from "util";
import { resolve, join } from "path";
import { detectType, type SourceType } from "./detect.ts";

const SKILLS_ROOT = resolve(import.meta.dir, "..");

const scriptMap: Record<SourceType, string> = {
  podcast: "podcast-ingest/scripts/ingest.ts",
  youtube: "youtube-ingest/scripts/ingest.ts",
  rss: "rss-digest/scripts/digest.ts",
  web: "web-scrape/scripts/scrape.ts",
  pdf: "pdf-ocr/scripts/ocr.ts",
  x: "x-scrape/scripts/scrape.ts",
};

/** Map from source type to the flag name the underlying script expects for the URL/path */
const urlFlag: Record<SourceType, string> = {
  podcast: "--feed",
  youtube: "--url",
  rss: "--url",
  web: "--url",
  pdf: "--file",
  x: "--url",
};

export async function ingest(argv: string[]): Promise<void> {
  // Separate our flags from pass-through args (after --)
  const dashDashIdx = argv.indexOf("--");
  const ownArgs = dashDashIdx >= 0 ? argv.slice(0, dashDashIdx) : argv;
  const passThrough = dashDashIdx >= 0 ? argv.slice(dashDashIdx + 1) : [];

  const { values, positionals } = parseArgs({
    args: ownArgs,
    options: {
      type: { type: "string", short: "t" },
      output: { type: "string", short: "o" },
      limit: { type: "string", short: "n" },
      summarize: { type: "boolean" },
      list: { type: "boolean" },
      raw: { type: "boolean" },
      analyze: { type: "boolean" },
    },
    allowPositionals: true,
    strict: false,
  });

  const target = positionals[0];
  if (!target) {
    console.error("Error: No URL or file path provided.\n");
    console.error("Usage: doodle ingest <url-or-path>");
    console.error("       doodle ingest --type <type> <url-or-path>");
    console.error("\nRun `doodle help` for full usage.");
    process.exit(1);
  }

  // Detect or use explicit type
  const sourceType: SourceType = (values.type as SourceType) || (await detectType(target));
  console.log(`Detected type: ${sourceType}`);

  const scriptPath = join(SKILLS_ROOT, scriptMap[sourceType]);

  // Build translated args for the underlying script
  const childArgs: string[] = [urlFlag[sourceType], target];

  if (values.output) {
    childArgs.push("--output", values.output);
  }
  if (values.limit && (sourceType === "podcast" || sourceType === "youtube" || sourceType === "rss")) {
    childArgs.push("--limit", values.limit);
  }
  if (values.summarize && (sourceType === "web" || sourceType === "x")) {
    childArgs.push("--summarize");
  }
  if (values.list && (sourceType === "podcast" || sourceType === "rss")) {
    childArgs.push("--list");
  }
  if (values.raw && sourceType === "rss") {
    childArgs.push("--raw");
  }
  if (values.analyze && sourceType === "pdf") {
    childArgs.push("--analyze");
  }

  // Append any pass-through args
  childArgs.push(...passThrough);

  const proc = Bun.spawn(["bun", "run", scriptPath, ...childArgs], {
    cwd: SKILLS_ROOT,
    stdout: "inherit",
    stderr: "inherit",
    env: { ...process.env },
  });

  const exitCode = await proc.exited;
  process.exit(exitCode);
}

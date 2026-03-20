/**
 * Shared config for crux
 * API keys from environment, output paths, defaults
 */

import { mkdirSync, existsSync } from "fs";
import { join, resolve } from "path";
import { getDataDir } from "../src/config-user";

export function getGeminiApiKey(): string {
  const key = process.env.GEMINI_API_KEY || process.env.VITE_GEMINI_API_KEY;
  if (!key) {
    throw new Error(
      "GEMINI_API_KEY not set. Export it in your shell or .env file."
    );
  }
  return key;
}

/** Resolve output directory, creating it if needed */
export function ensureOutputDir(subdir?: string): string {
  const base = resolve(
    process.env.DOODLE_OUTPUT || join(getDataDir(), "output")
  );
  const dir = subdir ? join(base, subdir) : base;
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  return dir;
}

/** Slugify a string for filenames */
export function slugify(str: string): string {
  return str
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .substring(0, 80);
}

/** Build YAML frontmatter for markdown output */
export function frontmatter(meta: Record<string, string | number | string[] | undefined>): string {
  const lines = ["---"];
  for (const [k, v] of Object.entries(meta)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) {
      lines.push(`${k}: [${v.map((s) => `"${s}"`).join(", ")}]`);
    } else if (typeof v === "string" && v.includes("\n")) {
      lines.push(`${k}: |`);
      for (const line of v.split("\n")) {
        lines.push(`  ${line}`);
      }
    } else {
      lines.push(`${k}: "${v}"`);
    }
  }
  lines.push("---", "");
  return lines.join("\n");
}

/** Format date as YYYY-MM-DD */
export function fmtDate(d: Date | number | string): string {
  const date = new Date(d);
  return date.toISOString().split("T")[0];
}

/** Parse YAML frontmatter from a markdown string. Returns { meta, content }. */
export function parseFrontmatter(text: string): { meta: Record<string, string>; content: string } {
  const meta: Record<string, string> = {};
  if (!text.startsWith("---")) return { meta, content: text };

  const end = text.indexOf("---", 3);
  if (end === -1) return { meta, content: text };

  const yamlBlock = text.slice(3, end).trim();
  const content = text.slice(end + 3).trim();

  for (const line of yamlBlock.split("\n")) {
    const match = line.match(/^(\w[\w-]*)\s*:\s*"?(.+?)"?\s*$/);
    if (match) meta[match[1]] = match[2];
  }

  return { meta, content };
}

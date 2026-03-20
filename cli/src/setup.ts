/**
 * crux setup — interactive first-run wizard
 *
 * Creates ~/.crux/config.json with user preferences.
 */

import { configExists, loadConfig, saveConfig, defaultConfig, getConfigDir } from "./config-user";
import { createInterface } from "readline";

const rl = createInterface({ input: process.stdin, output: process.stdout });

function ask(question: string): Promise<string> {
  return new Promise((resolve) => {
    rl.question(question, (answer) => resolve(answer.trim()));
  });
}

export async function setup(): Promise<void> {
  console.log(`
  Welcome to Crux — content triage powered by AI skills.
`);

  if (configExists()) {
    const existing = loadConfig();
    const overwrite = await ask(`  Config already exists for ${existing?.user.name || "unknown"}. Overwrite? (y/N) > `);
    if (overwrite.toLowerCase() !== "y") {
      console.log("  Keeping existing config.");
      rl.close();
      return;
    }
  }

  const name = await ask("  What's your name? > ");
  if (!name) {
    console.error("  Name is required.");
    rl.close();
    process.exit(1);
  }

  const highRaw = await ask("  Topics you care about (comma-separated): > ");
  const highInterests = highRaw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const lowRaw = await ask("  Topics to auto-dismiss (comma-separated, or skip): > ");
  const lowInterests = lowRaw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  // Check for Gemini API key
  const hasKey = !!process.env.GEMINI_API_KEY;
  if (!hasKey) {
    console.log(`
  Note: GEMINI_API_KEY not found in environment.
  AI features (triage, summaries, digests) require a Gemini API key.
  Get one free at https://ai.google.dev and add to your shell profile:
    export GEMINI_API_KEY="your-key-here"
`);
  }

  const config = defaultConfig(name, highInterests, lowInterests);
  saveConfig(config);

  console.log(`
  Config saved to ${getConfigDir()}/config.json
  Data directory: ${config.data_dir}
  ${hasKey ? "Gemini API key: detected" : "Gemini API key: not set (AI features disabled)"}

  Next steps:
    crux watch import <your-feeds.opml>    Import feeds from Feedly/etc.
    crux watch add <feed-url>              Add individual feeds
    crux watch run                         Fetch new items
    bun run dashboard/server.ts            Open the triage dashboard
`);

  rl.close();
}

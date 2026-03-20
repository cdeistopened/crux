/**
 * Crux user configuration — ~/.crux/config.json
 *
 * Manages user preferences, interest profiles, and data paths.
 * Falls back to CLI directory when no config exists (backward compat).
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";
import { resolve, join } from "path";
import { homedir } from "os";

// --- Types ---

export interface CruxConfig {
  user: {
    name: string;
    interests: {
      high: string[];
      low: string[];
    };
    newsletter: {
      name: string;
      voice: string;
    };
  };
  features: {
    gmail: { enabled: boolean; label: string };
    x_bookmarks: { enabled: boolean };
  };
  data_dir: string;
  port: number;
}

// --- Paths ---

const CRUX_DIR = join(homedir(), ".crux");
const CONFIG_PATH = join(CRUX_DIR, "config.json");

// --- Core ---

export function configExists(): boolean {
  return existsSync(CONFIG_PATH);
}

export function loadConfig(): CruxConfig | null {
  if (!existsSync(CONFIG_PATH)) return null;
  try {
    return JSON.parse(readFileSync(CONFIG_PATH, "utf-8"));
  } catch {
    return null;
  }
}

export function saveConfig(config: CruxConfig): void {
  if (!existsSync(CRUX_DIR)) {
    mkdirSync(CRUX_DIR, { recursive: true });
  }
  writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2));
}

/**
 * Get the data directory for tracking.json, watchlist.json, output/, etc.
 * If config exists, uses config.data_dir. Otherwise falls back to cli/ directory.
 */
export function getDataDir(): string {
  const config = loadConfig();
  if (config?.data_dir) {
    const dir = config.data_dir.replace(/^~/, homedir());
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
    return dir;
  }
  // Fallback: cli/ directory (backward compat for Charlie's install)
  return resolve(import.meta.dir, "..");
}

export function getConfigDir(): string {
  return CRUX_DIR;
}

export function defaultConfig(name: string, highInterests: string[], lowInterests: string[]): CruxConfig {
  return {
    user: {
      name,
      interests: {
        high: highInterests,
        low: lowInterests,
      },
      newsletter: {
        name: `${name}'s Digest`,
        voice: "direct, curious, no corporate-speak",
      },
    },
    features: {
      gmail: { enabled: false, label: "crux-feeds" },
      x_bookmarks: { enabled: false },
    },
    data_dir: join(CRUX_DIR, "data"),
    port: 8003,
  };
}

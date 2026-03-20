/**
 * Tracking system for crux — URL dedup, status flow, starred items
 *
 * Status flow: new → starred | dismissed
 * Data path resolves via config (getDataDir) with fallback to cli/ directory.
 */

import { readFileSync, writeFileSync, existsSync } from "fs";
import { join } from "path";
import { getDataDir } from "./config-user";

// --- Types ---

export interface TrackedItem {
  title: string;
  source: string;
  type: "rss" | "podcast" | "youtube" | "web";
  firstSeen: string;
  /** Original publish date from the feed (ISO or RFC 2822) */
  pubDate?: string;
  status: "new" | "starred" | "dismissed";
  snippet?: string;
}

export interface TrackingData {
  lastRun: string | null;
  /** Per-stream lastRun timestamps — used when --stream filter is active */
  lastRunByStream?: Record<string, string>;
  items: Record<string, TrackedItem>;
  stats: {
    totalTracked: number;
    duplicatesPrevented: number;
  };
}

export interface LastRunIndex {
  /** Maps display index (1, 2, 3...) to URL */
  map: Record<string, string>;
  timestamp: string;
}

// --- Paths ---

function getTrackingPath(): string {
  return join(getDataDir(), "tracking.json");
}

function getLastRunPath(): string {
  return join(getDataDir(), ".last-run.json");
}

// --- Core CRUD ---

export function loadTracking(): TrackingData {
  const path = getTrackingPath();
  if (!existsSync(path)) {
    return { lastRun: null, lastRunByStream: {}, items: {}, stats: { totalTracked: 0, duplicatesPrevented: 0 } };
  }
  const data = JSON.parse(readFileSync(path, "utf-8"));
  if (!data.lastRunByStream) data.lastRunByStream = {};
  return data;
}

/** Get the appropriate lastRun date for a given stream (or global fallback) */
export function getLastRunForStream(data: TrackingData, stream?: string): string | null {
  if (stream && data.lastRunByStream?.[stream]) {
    return data.lastRunByStream[stream];
  }
  return data.lastRun;
}

/** Update lastRun for a specific stream (and global) */
export function setLastRun(data: TrackingData, stream?: string): void {
  const now = new Date().toISOString();
  data.lastRun = now;
  if (stream) {
    if (!data.lastRunByStream) data.lastRunByStream = {};
    data.lastRunByStream[stream] = now;
  }
}

export function saveTracking(data: TrackingData): void {
  writeFileSync(getTrackingPath(), JSON.stringify(data, null, 2));
}

export function isKnown(data: TrackingData, url: string): boolean {
  return url in data.items;
}

export function addItem(data: TrackingData, url: string, item: TrackedItem): void {
  if (data.items[url]) {
    data.stats.duplicatesPrevented++;
    return;
  }
  data.items[url] = item;
  data.stats.totalTracked++;
}

export function updateStatus(data: TrackingData, url: string, status: TrackedItem["status"]): boolean {
  if (!data.items[url]) return false;
  data.items[url].status = status;
  return true;
}

/** Get all items with a given status */
export function getByStatus(data: TrackingData, status: TrackedItem["status"]): [string, TrackedItem][] {
  return Object.entries(data.items).filter(([, item]) => item.status === status);
}

// --- Last Run Index (ephemeral index-to-URL mapping) ---

export function saveLastRunIndex(map: Record<string, string>): void {
  const index: LastRunIndex = { map, timestamp: new Date().toISOString() };
  writeFileSync(getLastRunPath(), JSON.stringify(index, null, 2));
}

export function loadLastRunIndex(): LastRunIndex | null {
  const path = getLastRunPath();
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf-8"));
}

/**
 * Resolve a user-provided ID to a full URL.
 * Accepts: numeric index from last run, or URL substring.
 */
export function resolveId(idOrUrl: string): string | null {
  // Try numeric index first
  const index = loadLastRunIndex();
  if (index && index.map[idOrUrl]) {
    return index.map[idOrUrl];
  }

  // Try URL substring match against tracking data
  const data = loadTracking();
  const matches = Object.keys(data.items).filter((url) => url.includes(idOrUrl));
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    console.error(`Ambiguous: "${idOrUrl}" matches ${matches.length} items. Be more specific.`);
    return null;
  }

  return null;
}

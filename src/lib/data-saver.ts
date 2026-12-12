import type { DailyReceiveSettingsUpdates } from "@daily-co/daily-js";

/**
 * Data saver for live classes — for students on mobile data.
 *
 * What it does, in plain terms:
 *   • asks the video service for the smallest video size each person sends (layer 0),
 *   • starts the student's own camera OFF and caps what it uploads if they turn it on,
 *   • leaves shared screens alone, so slides stay readable.
 * It never touches the lecturer's room or the other students; it is purely a choice on one device.
 *
 * Everything here is plain functions so it can be tested without a video call. The choice is kept
 * on the student's own device (localStorage) — nothing about it is sent to our servers.
 */

export const DATA_SAVER_KEY = "kominimo:data-saver";

/** Layer 0 is the smallest video the sender offers. "base" covers people who join later, "*" everyone already in. */
export const SAVER_RECEIVE: DailyReceiveSettingsUpdates = {
  base: { video: { layer: 0 } },
  "*": { video: { layer: 0 } },
};

/** Puts video back to the service's normal automatic quality. */
export const STANDARD_RECEIVE: DailyReceiveSettingsUpdates = {
  base: { video: { layer: "inherit" } },
  "*": "inherit",
};

/** If a student does turn their camera on while saving data, keep it small. */
export const SAVER_SEND: { kbs: number; trackConstraints: MediaTrackConstraints } = {
  kbs: 150,
  trackConstraints: { width: { ideal: 320 }, height: { ideal: 180 }, frameRate: { ideal: 15 } },
};

/* ── The student's saved choice ─────────────────────────────────────────────────────────── */

type ReadStore = Pick<Storage, "getItem">;
type WriteStore = Pick<Storage, "setItem">;

function deviceStorage(): Storage | undefined {
  try {
    return typeof window === "undefined" ? undefined : window.localStorage;
  } catch {
    return undefined; // storage can be blocked (private mode, strict settings)
  }
}

/** true / false if the student has chosen before, null if they never have. */
export function readSavedChoice(store: ReadStore | undefined = deviceStorage()): boolean | null {
  try {
    const value = store?.getItem(DATA_SAVER_KEY);
    return value === "on" ? true : value === "off" ? false : null;
  } catch {
    return null;
  }
}

export function saveChoice(on: boolean, store: WriteStore | undefined = deviceStorage()): void {
  try {
    store?.setItem(DATA_SAVER_KEY, on ? "on" : "off");
  } catch {
    /* a choice that can't be remembered still works for this visit */
  }
}

/* ── Should we switch it on by ourselves? ───────────────────────────────────────────────── */

export type ConnectionHint = { saveData?: boolean; effectiveType?: string } | undefined;

/** The browser's own estimate of the connection (Chrome/Android). Missing in some browsers. */
export function connectionHint(): ConnectionHint {
  if (typeof navigator === "undefined") return undefined;
  return (navigator as Navigator & { connection?: ConnectionHint }).connection;
}

/** The phone's Data Saver is on, or the connection is rated 3G or slower. */
export function looksSlow(hint: ConnectionHint): boolean {
  if (!hint) return false;
  return hint.saveData === true || ["slow-2g", "2g", "3g"].includes(hint.effectiveType ?? "");
}

export const SUGGEST_COOLDOWN_MS = 10 * 60_000;

/** When the connection turns bad mid-class, offer the saver — but never nag. */
export function shouldSuggestSaver(s: {
  saverOn: boolean;
  lastSuggestedAt: number | null;
  now: number;
}): boolean {
  if (s.saverOn) return false;
  return s.lastSuggestedAt === null || s.now - s.lastSuggestedAt >= SUGGEST_COOLDOWN_MS;
}

/* ── The data counter ───────────────────────────────────────────────────────────────────── */

export const USAGE_POLL_MS = 5000;

/** Adds `seconds` of traffic (downloaded + uploaded) at the given speeds to a running total of bytes. */
export function addUsage(
  totalBytes: number,
  recvBitsPerSecond: number | null | undefined,
  sendBitsPerSecond: number | null | undefined,
  seconds: number,
): number {
  const bits =
    (Number.isFinite(recvBitsPerSecond) ? (recvBitsPerSecond as number) : 0) +
    (Number.isFinite(sendBitsPerSecond) ? (sendBitsPerSecond as number) : 0);
  if (bits <= 0 || seconds <= 0) return totalBytes;
  return totalBytes + (bits * seconds) / 8;
}

/** Mobile data is sold in decimal MB/GB, so that is what we show. */
export function formatUsage(bytes: number): string {
  if (!(bytes > 0)) return "0 MB";
  const mb = bytes / 1_000_000;
  if (mb < 1) return "<1 MB";
  if (mb < 10) return `${mb.toFixed(1)} MB`;
  if (mb < 1000) return `${Math.round(mb)} MB`;
  return `${(mb / 1000).toFixed(2)} GB`;
}

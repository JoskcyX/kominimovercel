import { describe, expect, it } from "vitest";
import {
  DATA_SAVER_KEY,
  SAVER_RECEIVE,
  STANDARD_RECEIVE,
  SUGGEST_COOLDOWN_MS,
  addUsage,
  formatUsage,
  looksSlow,
  readSavedChoice,
  saveChoice,
  shouldSuggestSaver,
} from "./data-saver";

const memory = () => {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
};

describe("what Data saver asks the video service for", () => {
  it("asks for the smallest video for people already in the room and for anyone who joins later", () => {
    expect(SAVER_RECEIVE).toEqual({
      base: { video: { layer: 0 } },
      "*": { video: { layer: 0 } },
    });
  });
  it("can put quality back to the normal automatic setting", () => {
    expect(STANDARD_RECEIVE["*"]).toBe("inherit");
  });
  it("never lowers the quality of shared screens, so slides stay readable", () => {
    expect(JSON.stringify(SAVER_RECEIVE)).not.toContain("screenVideo");
  });
});

describe("the student's saved choice", () => {
  it("is empty until they choose, then remembers on and off", () => {
    const store = memory();
    expect(readSavedChoice(store)).toBeNull();
    saveChoice(true, store);
    expect(readSavedChoice(store)).toBe(true);
    saveChoice(false, store);
    expect(readSavedChoice(store)).toBe(false);
  });
  it("ignores unexpected stored values", () => {
    const store = memory();
    store.setItem(DATA_SAVER_KEY, "banana");
    expect(readSavedChoice(store)).toBeNull();
  });
  it("copes with storage that is blocked or missing", () => {
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readSavedChoice(blocked)).toBeNull();
    expect(() => saveChoice(true, blocked)).not.toThrow();
    expect(readSavedChoice(undefined)).toBeNull();
    expect(() => saveChoice(true, undefined)).not.toThrow();
  });
});

describe("switching on by itself", () => {
  it("does so for the phone's Data Saver and for 3G or slower, not for fast or unknown connections", () => {
    expect(looksSlow({ saveData: true })).toBe(true);
    expect(looksSlow({ effectiveType: "slow-2g" })).toBe(true);
    expect(looksSlow({ effectiveType: "2g" })).toBe(true);
    expect(looksSlow({ effectiveType: "3g" })).toBe(true);
    expect(looksSlow({ effectiveType: "4g" })).toBe(false);
    expect(looksSlow({})).toBe(false);
    expect(looksSlow(undefined)).toBe(false);
  });
  it("offers Data saver at most once every ten minutes, and never when it is already on", () => {
    const now = 1_000_000;
    expect(shouldSuggestSaver({ saverOn: false, lastSuggestedAt: null, now })).toBe(true);
    expect(shouldSuggestSaver({ saverOn: true, lastSuggestedAt: null, now })).toBe(false);
    expect(shouldSuggestSaver({ saverOn: false, lastSuggestedAt: now - 1000, now })).toBe(false);
    expect(
      shouldSuggestSaver({ saverOn: false, lastSuggestedAt: now - SUGGEST_COOLDOWN_MS, now }),
    ).toBe(true);
  });
});

describe("the data counter", () => {
  it("adds downloaded and uploaded traffic over the time that passed", () => {
    // 800 kbit/s down + 200 kbit/s up for 5 s = 1,000,000 bits * 5 / 8 = 625,000 bytes
    expect(addUsage(0, 800_000, 200_000, 5)).toBe(625_000);
    expect(addUsage(625_000, 800_000, 200_000, 5)).toBe(1_250_000);
  });
  it("ignores missing or nonsense readings instead of breaking the total", () => {
    expect(addUsage(100, null, null, 5)).toBe(100);
    expect(addUsage(100, undefined, Number.NaN, 5)).toBe(100);
    expect(addUsage(100, 1000, 0, 0)).toBe(100);
    expect(addUsage(100, null, 8000, 1)).toBe(1100);
  });
  it("shows sizes the way mobile data is sold", () => {
    expect(formatUsage(0)).toBe("0 MB");
    expect(formatUsage(Number.NaN)).toBe("0 MB");
    expect(formatUsage(400_000)).toBe("<1 MB");
    expect(formatUsage(2_340_000)).toBe("2.3 MB");
    expect(formatUsage(48_600_000)).toBe("49 MB");
    expect(formatUsage(1_250_000_000)).toBe("1.25 GB");
  });
});

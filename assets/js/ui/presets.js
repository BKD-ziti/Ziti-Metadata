// Suggestions and platform guidance. Device lists are suggestions for the Model
// field; the most accurate source is always the original clip.

export const DEVICES = {
  Apple: [
    "iPhone 17 Pro Max", "iPhone 17 Pro", "iPhone Air", "iPhone 17", "iPhone 16 Pro Max", "iPhone 16 Pro",
    "iPhone 16 Plus", "iPhone 16", "iPhone 16e", "iPhone 15 Pro Max", "iPhone 15 Pro", "iPhone 15",
    "iPhone 14 Pro", "iPhone 14", "iPhone 13 Pro", "iPhone 13",
  ],
  Google: ["Pixel 10 Pro XL", "Pixel 10 Pro", "Pixel 10", "Pixel 9 Pro", "Pixel 9", "Pixel 8 Pro", "Pixel 8"],
  samsung: [
    ["SM-S938U", "Galaxy S25 Ultra"], ["SM-S936U", "Galaxy S25+"], ["SM-S931U", "Galaxy S25"],
    ["SM-S928U", "Galaxy S24 Ultra"], ["SM-S921U", "Galaxy S24"],
  ],
  DJI: ["Osmo Pocket 3", "Osmo Action 5 Pro", "Osmo 360", "Mini 4 Pro"],
  GoPro: ["HERO13 Black", "HERO12 Black"],
  Sony: [["ILCE-7M4", "Alpha 7 IV"], ["ZV-E10M2", "ZV-E10 II"], ["ILME-FX30", "FX30"]],
};

export const SOFTWARE_HINT = {
  Apple: "The iOS version, e.g. 26.1 (Settings › General › About)",
  Google: "The Android version, e.g. 16",
  samsung: "The Android version, e.g. 15",
};

// Common UTC offsets in minutes.
export const OFFSETS = [
  -720, -660, -600, -570, -540, -480, -420, -360, -300, -240, -210, -180, -120, -60, 0,
  60, 120, 180, 210, 240, 270, 300, 330, 345, 360, 390, 420, 480, 525, 540, 570, 600, 630, 660, 720, 765, 780, 840,
];

export function offsetLabel(min) {
  const sign = min < 0 ? "−" : "+";
  const a = Math.abs(min);
  return `UTC${sign}${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`;
}

// Platform guidance gathered in RESEARCH.md. Treat bitrate as a rule of thumb, not a spec.
export const PLATFORMS = [
  {
    id: "reels",
    name: "Reels",
    full: "Instagram Reels",
    maxSec: 180,
    lengthNote: "Reels run up to 3 minutes.",
    minShort: 720,
    minFps: 30,
    landscape: "warn",
  },
  {
    id: "tiktok",
    name: "TikTok",
    full: "TikTok",
    maxSec: 60 * 60,
    lengthNote: "Uploads can run up to 60 minutes.",
    minShort: 720,
    minFps: 24,
    landscape: "warn",
  },
  {
    id: "shorts",
    name: "Shorts",
    full: "YouTube Shorts",
    maxSec: 180,
    lengthNote: "Shorts run up to 3 minutes; longer uploads become regular videos.",
    minShort: 720,
    minFps: 24,
    landscape: "fail",
  },
];

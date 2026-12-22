// Upload readiness: what the file's own structure says about how each platform will treat it.

import { PLATFORMS } from "./presets.js";

const SAFE_CODECS = new Set(["H.264", "HEVC", "HEVC (Dolby Vision)", "H.264 (Dolby Vision)"]);

const fmtDur = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

// Returns rows: { id, label, cells: { [platformId]: { status, text } } }
// status: pass | warn | fail | info
export function platformChecks(v) {
  const rows = [];
  const video = v.video;
  const row = (id, label, fn) => {
    const cells = {};
    for (const p of PLATFORMS) cells[p.id] = fn(p);
    rows.push({ id, label, cells });
  };

  if (!video) {
    row("video", "Video track", () => ({ status: "fail", text: "No video track found." }));
    return rows;
  }
  const w = video.displayWidth || 0;
  const h = video.displayHeight || 0;
  const ratio = h ? w / h : 0;
  const short = Math.min(w, h);

  row("shape", "Shape", (p) => {
    if (Math.abs(ratio - 9 / 16) < 0.01) return { status: "pass", text: "9:16 vertical, full screen." };
    if (ratio < 1) return { status: "warn", text: `Vertical but not 9:16 (${w}×${h}). It will be cropped or padded in the full-screen feed.` };
    if (Math.abs(ratio - 1) < 0.01) return { status: p.id === "shorts" ? "pass" : "warn", text: "Square. It will be padded in the full-screen feed." };
    return p.landscape === "fail"
      ? { status: "fail", text: "Landscape uploads are not treated as Shorts." }
      : { status: "warn", text: "Landscape. It will be letterboxed in the full-screen feed." };
  });

  row("resolution", "Resolution", (p) => {
    if (short >= 1080) return { status: "pass", text: short > 1080 ? `${w}×${h}. The platform scales it to 1080p.` : `${w}×${h}.` };
    if (short >= p.minShort) return { status: "warn", text: `${w}×${h}. Under the 1080×1920 recommendation; it will look softer.` };
    return { status: "fail", text: `${w}×${h}. Below the ${p.minShort}px minimum.` };
  });

  row("fps", "Frame rate", (p) => {
    const fps = video.fps || 0;
    const shown = fps ? (Math.round(fps * 100) / 100).toString() : "?";
    if (video.vfr) return { status: "warn", text: `Variable (${shown} fps average). Export at a constant 30 or 60 fps.` };
    if (!fps) return { status: "info", text: "Frame rate unknown." };
    if (fps < p.minFps - 0.1) return { status: "warn", text: `${shown} fps. Below the ${p.minFps} fps this platform asks for.` };
    if (fps > 60.5) return { status: "warn", text: `${shown} fps. Converted down to 60 fps or lower.` };
    return { status: "pass", text: `${shown} fps.` };
  });

  row("length", "Length", (p) => {
    const d = v.durationSec || video.durationSec || 0;
    if (!d) return { status: "info", text: "Length unknown." };
    if (d <= p.maxSec) return { status: "pass", text: `${fmtDur(d)}. ${p.lengthNote}` };
    return { status: p.id === "tiktok" ? "warn" : "fail", text: `${fmtDur(d)}. ${p.lengthNote}` };
  });

  row("codec", "Video codec", () => {
    const c = video.codecLabel;
    if (c === "H.264") return { status: "pass", text: `H.264${video.sample && video.sample.profile ? " " + video.sample.profile : ""}. The safest choice.` };
    if (SAFE_CODECS.has(c)) return { status: "pass", text: `${c}. Supported; H.264 is the most predictable.` };
    return { status: "fail", text: `${c || "Unknown codec"}. Convert to H.264 before uploading.` };
  });

  row("color", "Colour", () => {
    if (video.hdr) return { status: "warn", text: `${video.hdr}. HDR handling varies by app and phone. If it looks washed out or blown out, export SDR (Rec. 709).` };
    return { status: "pass", text: video.colorLabel ? `SDR (${video.colorLabel}).` : "SDR." };
  });

  row("audio", "Audio", () => {
    const a = v.audio;
    if (!a) return { status: "info", text: "No audio track. Fine if you plan to add sound in the app." };
    const rate = a.sample && a.sample.sampleRate ? `${Math.round(a.sample.sampleRate / 100) / 10} kHz` : "";
    if (a.codecLabel === "AAC") return { status: "pass", text: `AAC ${rate}.`.replace(" .", ".") };
    if (a.codecLabel === "PCM") return { status: "warn", text: "Uncompressed audio makes the file much larger. AAC is the norm." };
    return { status: "warn", text: `${a.codecLabel}. AAC is the most compatible.` };
  });

  row("bitrate", "Bitrate", () => {
    const mbps = (video.bitrate || 0) / 1e6;
    if (!mbps) return { status: "info", text: "Bitrate unknown." };
    const shown = `${mbps.toFixed(1)} Mbps`;
    const low = short >= 1080 ? 6 : 3;
    if (mbps < low) return { status: "warn", text: `${shown}. The platform compresses again on upload, so start higher (10–15 Mbps for 1080p is a common rule of thumb).` };
    return { status: "pass", text: `${shown}.` };
  });

  return rows;
}

// Inspect a video file: structure, tracks, every metadata entry, and anything that
// identifies the editing pipeline. Reads only box headers, `moov`, and small boxes.

import { fourcc, u16, u32, u64, i32, readRange, qtToDate, decodeUtf8, printable, QT_EPOCH_OFFSET } from "./bytes.js";
import { scanTopLevel, parseBox, parseChildren, child, childrenOf, path, walk } from "./boxes.js";
import { entriesFromMeta, entriesFromUdta, parseDate, parseIso6709, detectApp } from "./metadata.js";

export const UUID_XMP = "be7acfcb97a942e89c71999491e3afac";
export const UUID_C2PA = "d8fec3d61b0e483c92975828877ec481";
const UUID_SPHERICAL = "ffcc8263f8554a938814587a02521fdd";

const MAX_MOOV = 512 * 1024 * 1024;
const MAX_SMALL_BOX = 8 * 1024 * 1024;

// ---------- per-box parsers ----------

function parseTimes(p) {
  const v1 = p[0] === 1;
  return v1
    ? { v1, creation: u64(p, 4), modification: u64(p, 12), next: 20 }
    : { v1, creation: u32(p, 4), modification: u32(p, 8), next: 12 };
}

function parseMvhd(p) {
  const t = parseTimes(p);
  const timescale = u32(p, t.next);
  const duration = t.v1 ? u64(p, t.next + 4) : u32(p, t.next + 4);
  return { ...t, timescale, duration };
}

function parseTkhd(p) {
  const t = parseTimes(p);
  const base = t.v1 ? 36 : 24;
  const trackId = u32(p, t.next);
  const m = (i) => i32(p, base + 16 + i * 4) / 65536;
  const a = m(0), b = m(1), c = m(3), d = m(4);
  let rotation = Math.round((Math.atan2(b, a) * 180) / Math.PI);
  rotation = ((rotation % 360) + 360) % 360;
  const width = u32(p, base + 52) / 65536;
  const height = u32(p, base + 56) / 65536;
  const flags = (p[1] << 16) | (p[2] << 8) | p[3];
  return { ...t, trackId, rotation, width, height, enabled: !!(flags & 1), matrix: [a, b, c, d] };
}

function parseMdhd(p) {
  const t = parseTimes(p);
  const timescale = u32(p, t.next);
  const duration = t.v1 ? u64(p, t.next + 4) : u32(p, t.next + 4);
  const langCode = u16(p, t.next + (t.v1 ? 12 : 8));
  let language = "";
  if (langCode >= 0x400) {
    language = String.fromCharCode(((langCode >> 10) & 31) + 0x60, ((langCode >> 5) & 31) + 0x60, (langCode & 31) + 0x60);
  }
  return { ...t, timescale, duration, language };
}

// Handler names are C strings in MP4 and Pascal (counted) strings in QuickTime.
export function readHandlerName(p) {
  const raw = p.subarray(24);
  if (!raw.length) return { name: "", pascal: false };
  if (raw[0] > 0 && raw[0] === raw.length - 1 && raw[0] >= 1) {
    return { name: decodeUtf8(raw.subarray(1)), pascal: true };
  }
  if (raw[0] > 0 && raw[0] < raw.length - 1 && raw[raw.length - 1] === 0 && raw[0] < 32) {
    return { name: decodeUtf8(raw.subarray(1, 1 + raw[0])), pascal: true };
  }
  const end = raw.indexOf(0);
  return { name: decodeUtf8(end >= 0 ? raw.subarray(0, end) : raw), pascal: false };
}

const VIDEO_CODECS = {
  avc1: "H.264", avc3: "H.264", hvc1: "HEVC", hev1: "HEVC", dvh1: "HEVC (Dolby Vision)", dvhe: "HEVC (Dolby Vision)",
  dva1: "H.264 (Dolby Vision)", dvav: "H.264 (Dolby Vision)", av01: "AV1", vp09: "VP9", vp08: "VP8",
  apch: "ProRes 422 HQ", apcn: "ProRes 422", apcs: "ProRes 422 LT", apco: "ProRes 422 Proxy",
  ap4h: "ProRes 4444", ap4x: "ProRes 4444 XQ", mp4v: "MPEG-4 Part 2", jpeg: "Motion JPEG", mjpa: "Motion JPEG",
};
const AUDIO_CODECS = {
  mp4a: "AAC", "ac-3": "Dolby Digital (AC-3)", "ec-3": "Dolby Digital Plus", Opus: "Opus", alac: "Apple Lossless",
  lpcm: "PCM", sowt: "PCM", twos: "PCM", in24: "PCM", in32: "PCM", fl32: "PCM", fl64: "PCM", samr: "AMR", ".mp3": "MP3",
};
const AVC_PROFILES = { 66: "Baseline", 77: "Main", 88: "Extended", 100: "High", 110: "High 10", 122: "High 4:2:2", 244: "High 4:4:4" };
const HEVC_PROFILES = { 1: "Main", 2: "Main 10", 3: "Main Still", 4: "Range Extensions" };
const TRANSFER = { 1: "BT.709", 13: "sRGB", 14: "BT.2020", 15: "BT.2020", 16: "PQ (HDR10)", 18: "HLG" };
const PRIMARIES = { 1: "BT.709", 9: "BT.2020", 12: "Display P3", 11: "DCI-P3" };

function parseStsd(p, handler) {
  if (!p || p.length < 16) return null;
  const entrySize = u32(p, 8);
  const codec = fourcc(p, 12);
  const e = p.subarray(16, Math.min(p.length, 8 + entrySize));
  const out = { codec, vendor: e.length >= 16 ? fourcc(e, 12) : "", entryOffset: 16 };
  if (handler === "vide" && e.length >= 78) {
    out.codedWidth = u16(e, 24);
    out.codedHeight = u16(e, 26);
    const nameLen = Math.min(e[42], 31);
    out.compressorName = decodeUtf8(e.subarray(43, 43 + nameLen)).replace(/\0+$/, "");
    const { nodes } = parseChildren(e, 78, e.length);
    out.boxes = nodes.map((n) => n.type);
    for (const n of nodes) {
      const b = n.payload;
      if (!b) continue;
      if (n.type === "avcC" && b.length >= 5) {
        out.profile = AVC_PROFILES[b[1]] || `Profile ${b[1]}`;
        out.level = (b[3] / 10).toFixed(1);
        out.nalLengthSize = (b[4] & 3) + 1;
        out.configBox = n;
      } else if (n.type === "hvcC" && b.length >= 23) {
        out.profile = HEVC_PROFILES[b[1] & 0x1f] || `Profile ${b[1] & 0x1f}`;
        out.level = (b[12] / 30).toFixed(1);
        out.nalLengthSize = (b[21] & 3) + 1;
        out.configBox = n;
      } else if (n.type === "colr" && b.length >= 10) {
        const kind = fourcc(b, 0);
        if (kind === "nclx" || kind === "nclc") {
          out.color = {
            primaries: u16(b, 4), transfer: u16(b, 6), matrix: u16(b, 8),
            fullRange: kind === "nclx" && b.length > 10 ? !!(b[10] & 0x80) : null,
          };
        } else if (kind === "prof" || kind === "rICC") {
          out.iccProfile = true;
        }
      } else if (n.type === "dvcC" || n.type === "dvvC" || n.type === "dvwC") {
        out.dolbyVision = b.length >= 4 ? { profile: b[2] >> 1, level: ((b[2] & 1) << 5) | (b[3] >> 3) } : {};
      } else if (n.type === "pasp" && b.length >= 8) {
        out.pixelAspect = u32(b, 0) / Math.max(1, u32(b, 4));
      } else if (n.type === "st3d" || n.type === "sv3d") {
        out.spherical = true;
      }
    }
    if (["dvh1", "dvhe", "dva1", "dvav"].includes(codec)) out.dolbyVision = out.dolbyVision || {};
  } else if (handler === "soun" && e.length >= 28) {
    const version = u16(e, 8);
    if (version === 2 && e.length >= 44) {
      out.sampleRate = new DataView(e.buffer, e.byteOffset + 32, 8).getFloat64(0);
      out.channels = u32(e, 40);
    } else {
      out.channels = u16(e, 16);
      out.sampleRate = u32(e, 24) / 65536;
    }
  }
  return out;
}

function sumStsz(p) {
  if (!p || p.length < 12) return { count: 0, total: 0, first: 0 };
  const constant = u32(p, 4);
  const count = u32(p, 8);
  if (constant) return { count, total: constant * count, first: constant };
  let total = 0;
  const n = Math.min(count, (p.length - 12) >> 2);
  for (let i = 0; i < n; i++) total += u32(p, 12 + i * 4);
  return { count, total, first: n ? u32(p, 12) : 0 };
}

function sttsInfo(p) {
  if (!p || p.length < 8) return { samples: 0, duration: 0, vfr: false };
  const n = u32(p, 4);
  let samples = 0, duration = 0, minD = Infinity, maxD = 0;
  for (let i = 0; i < n && 16 + i * 8 <= p.length + 8; i++) {
    const count = u32(p, 8 + i * 8);
    const delta = u32(p, 12 + i * 8);
    samples += count;
    duration += count * delta;
    // Ignore a lone trailing sample: muxers often give the last frame an odd duration.
    if (!(i === n - 1 && count === 1 && n > 1) && delta > 0) {
      minD = Math.min(minD, delta);
      maxD = Math.max(maxD, delta);
    }
  }
  const vfr = maxD > 0 && minD < Infinity && (maxD - minD) / maxD > 0.02;
  return { samples, duration, vfr };
}

export function readChunkOffsets(node) {
  const p = node.payload;
  const n = u32(p, 4);
  const out = new Array(n);
  if (node.type === "co64") for (let i = 0; i < n; i++) out[i] = u64(p, 8 + i * 8);
  else for (let i = 0; i < n; i++) out[i] = u32(p, 8 + i * 4);
  return out;
}

// ---------- provenance ----------

export function parseXmp(text) {
  if (!text) return null;
  const pick = (name) => {
    const attr = text.match(new RegExp(`${name}\\s*=\\s*"([^"]*)"`));
    if (attr) return attr[1];
    const el = text.match(new RegExp(`<${name}[^>]*>([^<]*)<`));
    if (el) return el[1].trim();
    const res = text.match(new RegExp(`<${name}[^>]*rdf:resource="([^"]*)"`));
    return res ? res[1] : null;
  };
  const dst = pick("Iptc4xmpExt:DigitalSourceType");
  const creatorTool = pick("xmp:CreatorTool");
  const ai = /trainedAlgorithmicMedia|compositeSynthetic|algorithmicMedia/i.test(dst || "") ||
    /trainedAlgorithmicMedia/i.test(text);
  return { digitalSourceType: dst, creatorTool, ai, length: text.length };
}

// Read a CBOR text string starting at byte i (major type 3).
function cborText(bytes, i) {
  const h = bytes[i];
  if (h == null || h >> 5 !== 3) return null;
  let len = h & 31;
  let start = i + 1;
  if (len === 24) { len = bytes[i + 1]; start = i + 2; }
  else if (len === 25) { len = (bytes[i + 1] << 8) | bytes[i + 2]; start = i + 3; }
  else if (len > 25) return null;
  if (start + len > bytes.length) return null;
  return decodeUtf8(bytes.subarray(start, start + len));
}

function indexOfBytes(bytes, text, from = 0) {
  const needle = Array.from(text, (c) => c.charCodeAt(0));
  outer: for (let i = from; i <= bytes.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (bytes[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

function c2paSummary(bytes) {
  let generator = null;
  const plain = indexOfBytes(bytes, "claim_generator");
  if (plain >= 0 && bytes[plain + 15] !== 0x5f /* "_" */) generator = cborText(bytes, plain + 15);
  if (!generator) {
    const info = indexOfBytes(bytes, "claim_generator_info");
    const name = info >= 0 ? indexOfBytes(bytes, "name", info) : -1;
    if (name >= 0 && name - info < 64) generator = cborText(bytes, name + 4);
  }
  const text = decodeUtf8(bytes);
  return {
    generator: generator ? generator.slice(0, 120) : null,
    ai: /trainedAlgorithmicMedia|compositeWithTrainedAlgorithmicMedia|algorithmicMedia/.test(text),
  };
}

// ---------- encoder SEI (x264 / x265 settings text inside the bitstream) ----------

const SEI_PATTERNS = [/x264 - core/, /x265 \(build/, /Lavc\d/, /x265 - H\.265/];

function findSeiText(bytes, nalLengthSize, isHevc, baseOffset) {
  const found = [];
  let p = 0;
  let guard = 0;
  while (p + nalLengthSize < bytes.length && guard++ < 64) {
    let len = 0;
    for (let i = 0; i < nalLengthSize; i++) len = len * 256 + bytes[p + i];
    const start = p + nalLengthSize;
    const end = Math.min(bytes.length, start + len);
    if (len <= 0) break;
    const type = isHevc ? (bytes[start] >> 1) & 0x3f : bytes[start] & 0x1f;
    if ((!isHevc && type === 6) || (isHevc && (type === 39 || type === 40))) {
      found.push(...scanText(bytes, start, end, baseOffset));
    }
    p = end;
  }
  return found;
}

function scanText(bytes, start, end, baseOffset) {
  const out = [];
  // Decode as Latin-1 so string offsets equal byte offsets.
  let s = "";
  for (let i = start; i < end; i++) s += String.fromCharCode(bytes[i]);
  for (const re of SEI_PATTERNS) {
    const m = re.exec(s);
    if (!m) continue;
    let a = start + m.index;
    let b = a;
    while (b < end && bytes[b] >= 0x20 && bytes[b] <= 0x7e) b++;
    out.push({ offset: baseOffset + a, length: b - a, text: s.slice(m.index, m.index + (b - a)) });
    break;
  }
  return out;
}

// Config boxes (avcC/hvcC) can also carry SEI arrays — scan their raw bytes.
function scanConfigBox(configBox) {
  if (!configBox || !configBox.payload) return [];
  return scanText(configBox.payload, 0, configBox.payload.length, 0);
}

// ---------- fragmented files: timing lives in moof › traf › trun ----------

async function analyzeFragments(v) {
  const defaults = new Map();
  for (const trex of childrenOf(child(v.moov, "mvex"), "trex")) {
    const p = trex.payload;
    defaults.set(u32(p, 4), { duration: u32(p, 12), size: u32(p, 16) });
  }
  const acc = new Map();
  const moofs = v.top.filter((b) => b.type === "moof").slice(0, 20000);
  for (const b of moofs) {
    if (b.size > MAX_SMALL_BOX) continue;
    const node = parseBox(await readRange(v.blob, b.start, b.start + b.size));
    for (const traf of childrenOf(node, "traf")) {
      const tfhd = child(traf, "tfhd");
      if (!tfhd) continue;
      const hp = tfhd.payload;
      const hf = u32(hp, 0) & 0xffffff;
      const id = u32(hp, 4);
      let o = 8;
      if (hf & 0x01) o += 8;
      if (hf & 0x02) o += 4;
      const d = defaults.get(id) || { duration: 0, size: 0 };
      let defDur = d.duration, defSize = d.size;
      if (hf & 0x08) { defDur = u32(hp, o); o += 4; }
      if (hf & 0x10) { defSize = u32(hp, o); o += 4; }
      const a = acc.get(id) || { samples: 0, duration: 0, bytes: 0 };
      for (const trun of childrenOf(traf, "trun")) {
        const p = trun.payload;
        const f = u32(p, 0) & 0xffffff;
        const n = u32(p, 4);
        let q = 8 + (f & 0x01 ? 4 : 0) + (f & 0x04 ? 4 : 0);
        const step = (f & 0x100 ? 4 : 0) + (f & 0x200 ? 4 : 0) + (f & 0x400 ? 4 : 0) + (f & 0x800 ? 4 : 0);
        for (let i = 0; i < n && q + step <= p.length; i++, q += step) {
          let r = q;
          a.duration += f & 0x100 ? u32(p, r) : defDur;
          if (f & 0x100) r += 4;
          a.bytes += f & 0x200 ? u32(p, r) : defSize;
        }
        a.samples += n;
      }
      acc.set(id, a);
    }
  }
  let longest = 0;
  for (const t of v.tracks) {
    const a = acc.get(t.id);
    if (!a || !t.media.timescale) continue;
    t.sampleCount = (t.sampleCount || 0) + a.samples;
    t.bytes = (t.bytes || 0) + a.bytes;
    t.durationSec = a.duration / t.media.timescale;
    t.bitrate = t.durationSec ? (t.bytes * 8) / t.durationSec : 0;
    if (t.handler === "vide") t.fps = t.durationSec ? t.sampleCount / t.durationSec : 0;
    longest = Math.max(longest, t.durationSec);
  }
  if (!v.durationSec) v.durationSec = longest;
}

// ---------- main entry ----------

export async function openVideo(blob, name = blob.name || "video") {
  const { boxes: top, malformed } = await scanTopLevel(blob);
  const ftypBox = top.find((b) => b.type === "ftyp");
  const moovBox = top.find((b) => b.type === "moov");
  if (!moovBox) {
    throw new Error(
      top.some((b) => b.type === "mdat")
        ? "This file has no movie header (moov). It may be an unfinished recording."
        : "This doesn't look like an MP4 or MOV file.",
    );
  }
  if (moovBox.size > MAX_MOOV) throw new Error("The movie header is unusually large; refusing to load it.");
  if (moovBox.truncated) throw new Error("The file is truncated (the movie header is cut off).");

  const moovBytes = await readRange(blob, moovBox.start, moovBox.start + moovBox.size);
  const moov = parseBox(moovBytes);

  let brand = { major: "", minor: 0, compatible: [] };
  if (ftypBox) {
    const fb = await readRange(blob, ftypBox.start, ftypBox.start + Math.min(ftypBox.size, 256));
    brand.major = fourcc(fb, 8);
    brand.minor = u32(fb, 12);
    for (let o = 16; o + 4 <= fb.length; o += 4) brand.compatible.push(fourcc(fb, o));
  }

  const v = {
    blob, name, size: blob.size, lastModified: blob.lastModified || null,
    top, malformed, moovBox, moovBytes, moov, brand,
    isQuickTime: brand.major === "qt  ",
    fragmented: top.some((b) => b.type === "moof"),
    tracks: [], entries: [], uuids: [], xmp: null, c2pa: null, sei: [], fingerprints: [],
  };
  const firstMdat = top.find((b) => b.type === "mdat");
  v.moovFirst = !firstMdat || moovBox.start < firstMdat.start;

  // Movie header
  const mvhdNode = child(moov, "mvhd");
  v.movie = mvhdNode ? parseMvhd(mvhdNode.payload) : { timescale: 1, duration: 0, creation: 0, modification: 0 };
  v.durationSec = v.movie.timescale ? v.movie.duration / v.movie.timescale : 0;
  // Fragmented files keep the real duration in mvex › mehd.
  const mehd = path(moov, "mvex", "mehd");
  if (!v.durationSec && mehd && mehd.payload && v.movie.timescale) {
    const d = mehd.payload[0] === 1 ? u64(mehd.payload, 4) : u32(mehd.payload, 4);
    v.durationSec = d / v.movie.timescale;
  }

  // Tracks
  for (const trak of childrenOf(moov, "trak")) {
    const tkhd = child(trak, "tkhd");
    const mdhd = path(trak, "mdia", "mdhd");
    const hdlr = path(trak, "mdia", "hdlr");
    const stbl = path(trak, "mdia", "minf", "stbl");
    const t = {
      node: trak,
      header: tkhd ? parseTkhd(tkhd.payload) : {},
      media: mdhd ? parseMdhd(mdhd.payload) : { timescale: 1, duration: 0 },
      handler: hdlr ? fourcc(hdlr.payload, 8) : "",
      handlerName: hdlr ? readHandlerName(hdlr.payload).name : "",
    };
    const minfHdlr = path(trak, "mdia", "minf", "hdlr");
    t.dataHandlerName = minfHdlr ? readHandlerName(minfHdlr.payload).name : null;
    t.id = t.header.trackId;
    if (stbl) {
      const stsd = child(stbl, "stsd");
      t.sample = parseStsd(stsd && stsd.payload, t.handler);
      const sz = sumStsz((child(stbl, "stsz") || {}).payload);
      const tt = sttsInfo((child(stbl, "stts") || {}).payload);
      t.sampleCount = sz.count || tt.samples;
      t.bytes = sz.total;
      t.firstSampleSize = sz.first;
      const dur = t.media.timescale ? (tt.duration || t.media.duration) / t.media.timescale : 0;
      t.durationSec = dur;
      t.bitrate = dur ? (sz.total * 8) / dur : 0;
      if (t.handler === "vide") {
        t.fps = dur ? t.sampleCount / dur : 0;
        t.vfr = tt.vfr;
        const stss = child(stbl, "stss");
        t.keyframes = stss ? u32(stss.payload, 4) : t.sampleCount;
      }
      const co = child(stbl, "stco") || child(stbl, "co64");
      t.chunkOffsets = co ? readChunkOffsets(co) : [];
    }
    if (t.handler === "vide" && t.sample) {
      const w = t.header.width || t.sample.codedWidth || 0;
      const h = t.header.height || t.sample.codedHeight || 0;
      const swap = t.header.rotation === 90 || t.header.rotation === 270;
      t.displayWidth = Math.round(swap ? h : w);
      t.displayHeight = Math.round(swap ? w : h);
      const c = t.sample.color;
      t.hdr = t.sample.dolbyVision ? "Dolby Vision" : c && c.transfer === 18 ? "HLG" : c && c.transfer === 16 ? "HDR10 (PQ)" : null;
      t.colorLabel = c ? `${PRIMARIES[c.primaries] || "primaries " + c.primaries} · ${TRANSFER[c.transfer] || "transfer " + c.transfer}` : null;
    }
    t.codecLabel = t.sample
      ? (t.handler === "vide" ? VIDEO_CODECS : AUDIO_CODECS)[t.sample.codec] || t.sample.codec
      : "";
    // Track-level metadata
    const tudta = child(trak, "udta");
    if (tudta) v.entries.push(...entriesFromUdta(tudta, `track ${t.id}`).map((e) => ({ ...e, scope: "track" })));
    const tmeta = child(trak, "meta");
    if (tmeta) v.entries.push(...entriesFromMeta(tmeta, `track ${t.id}`).map((e) => ({ ...e, scope: "track" })));
    for (const u of childrenOf(trak, "uuid")) {
      const id = Array.from(u.payload.subarray(0, 16), (x) => x.toString(16).padStart(2, "0")).join("");
      if (id === UUID_SPHERICAL) t.spherical = true;
    }
    v.tracks.push(t);
  }
  if (v.fragmented) await analyzeFragments(v);
  v.video = v.tracks.find((t) => t.handler === "vide") || null;
  v.audio = v.tracks.find((t) => t.handler === "soun") || null;

  // Movie-level metadata
  for (const c of moov.children) {
    if (c.type === "udta") v.entries.push(...entriesFromUdta(c, "movie").map((e) => ({ ...e, scope: "movie" })));
    else if (c.type === "meta") v.entries.push(...entriesFromMeta(c, "movie").map((e) => ({ ...e, scope: "movie" })));
  }

  // Top-level extras: uuid (XMP / C2PA), stray udta/meta, text in free boxes
  for (const b of top) {
    if (b.type === "uuid") {
      const kind = b.uuid === UUID_XMP ? "xmp" : b.uuid === UUID_C2PA ? "c2pa" : "other";
      const info = { ...b, kind };
      if (kind === "xmp" && b.size < MAX_SMALL_BOX) {
        const bytes = await readRange(blob, b.start + b.header + 16, b.start + b.size);
        info.xmp = parseXmp(decodeUtf8(bytes));
        v.xmp = v.xmp || info.xmp;
      } else if (kind === "c2pa") {
        const bytes = await readRange(blob, b.start + b.header + 16, b.start + Math.min(b.size, 512 * 1024));
        info.c2pa = c2paSummary(bytes);
        v.c2pa = info.c2pa;
      }
      v.uuids.push(info);
    } else if ((b.type === "udta" || b.type === "meta") && b.size < MAX_SMALL_BOX) {
      const bytes = await readRange(blob, b.start, b.start + b.size);
      const node = parseBox(bytes);
      const list = b.type === "udta" ? entriesFromUdta(node, "file") : entriesFromMeta(node, "file");
      v.entries.push(...list.map((e) => ({ ...e, scope: "file" })));
    } else if ((b.type === "free" || b.type === "skip") && b.size > 8 && b.size < 64 * 1024) {
      const bytes = await readRange(blob, b.start + b.header, b.start + b.size);
      const p = printable(bytes, 200);
      if (p && p.length > 3) v.entries.push({ key: b.type, label: "Padding text", value: p, where: "file", group: "Other", kind: "encoder", app: detectApp(p) || "Unknown", scope: "file" });
    }
  }
  // XMP inside udta
  const udtaXmp = v.entries.find((e) => e.key === "XMP_");
  if (udtaXmp && !v.xmp) v.xmp = parseXmp(udtaXmp.value);

  // Encoder text in the bitstream
  if (v.video && v.video.sample && ["avc1", "avc3", "hvc1", "hev1", "dvh1", "dvhe"].includes(v.video.sample.codec)) {
    const isHevc = !v.video.sample.codec.startsWith("avc");
    for (const hit of scanConfigBox(v.video.sample.configBox)) v.sei.push({ ...hit, inConfig: true, offset: null });
    const first = v.video.chunkOffsets[0];
    const size = Math.min(v.video.firstSampleSize || 0, 4 * 1024 * 1024);
    if (first != null && size > 0 && v.video.sample.nalLengthSize) {
      const bytes = await readRange(blob, first, first + size);
      v.sei.push(...findSeiText(bytes, v.video.sample.nalLengthSize, isHevc, first));
    }
  }

  summarize(v);
  return v;
}

// ---------- derived summary + fingerprint report ----------

function bestEntry(v, keys) {
  for (const k of keys) {
    const e = v.entries.find((x) => x.key === k && x.value);
    if (e) return e.value;
  }
  return null;
}

function summarize(v) {
  v.current = {
    make: bestEntry(v, ["com.apple.quicktime.make", "\xa9mak", "com.android.manufacturer"]),
    model: bestEntry(v, ["com.apple.quicktime.model", "\xa9mod", "com.android.model"]),
    software: bestEntry(v, ["com.apple.quicktime.software", "\xa9swr", "com.android.version"]),
    title: bestEntry(v, ["com.apple.quicktime.title", "\xa9nam", "titl", "title"]),
    artist: bestEntry(v, ["com.apple.quicktime.author", "com.apple.quicktime.artist", "\xa9ART", "\xa9aut", "auth"]),
    description: bestEntry(v, ["com.apple.quicktime.description", "\xa9des", "desc", "dscp"]),
    comment: bestEntry(v, ["com.apple.quicktime.comment", "\xa9cmt"]),
    copyright: bestEntry(v, ["com.apple.quicktime.copyright", "\xa9cpy", "cprt"]),
    keywords: bestEntry(v, ["com.apple.quicktime.keywords", "kywd", "keyw"]),
  };
  const dateText = bestEntry(v, ["com.apple.quicktime.creationdate", "\xa9day"]);
  const parsed = parseDate(dateText);
  const mvhdDate = qtToDate(v.movie.creation);
  v.current.date = parsed ? parsed.date : mvhdDate;
  v.current.dateOffset = parsed && parsed.hasOffset ? parsed.offset : null;
  v.current.dateSource = parsed ? "metadata" : mvhdDate ? "container" : null;
  const locText = bestEntry(v, ["com.apple.quicktime.location.ISO6709", "\xa9xyz"]);
  const loci = v.entries.find((e) => e.gps);
  v.current.location = parseIso6709(locText) || (loci ? loci.gps : null);

  const fp = [];
  const add = (severity, title, detail, extra = {}) => fp.push({ severity, title, detail, ...extra });

  // CapCut / ByteDance
  const bd = v.entries.filter((e) => e.kind === "editor");
  const capcutJson = bd.find((e) => e.key === "com.apple.quicktime.artwork" || /^\s*\{/.test(e.value || ""));
  if (capcutJson) {
    let d = {};
    try {
      const j = JSON.parse(capcutJson.value);
      d = { source: j.source_type || (j.data && j.data.product), ...(j.data || {}) };
    } catch { /* not JSON */ }
    const bits = [d.source && `source "${d.source}"`, d.appVersion && `app ${d.appVersion}`, (d.os || d.source_platform) && `on ${d.os || d.source_platform}`, d.videoId && "a unique export ID"].filter(Boolean);
    add("high", "CapCut export record", `CapCut stored a JSON export record${bits.length ? " (" + bits.join(", ") + ")" : ""}. TikTok reads it to attach the "CapCut" template link. It identifies the editing app and this specific export.`, { kind: "editor" });
  }
  const otherBd = bd.filter((e) => e !== capcutJson);
  if (otherBd.length) {
    const tiktok = otherBd.find((e) => /TikTok/.test(e.app || ""));
    if (tiktok) add("high", "TikTok download tag", `"${tiktok.value.slice(0, 60)}" marks this as a copy downloaded from TikTok. Re-uploading downloaded copies is the kind of thing originality systems look for.`, { kind: "editor" });
    const rest = otherBd.filter((e) => e !== tiktok);
    if (rest.length) add("high", "ByteDance editor tags", `${rest.map((e) => e.key).join(", ")}: tags written by the CapCut / ByteDance export pipeline.`, { kind: "editor" });
  }

  // Encoder / app signatures
  const enc = v.entries.filter((e) => e.kind === "encoder");
  const apps = [...new Set(enc.map((e) => e.app).filter(Boolean))];
  if (enc.length) add("medium", "Editing software signature", `${apps.join(", ") || "Unknown"} (${enc.map((e) => `${e.label}: ${String(e.value).slice(0, 40)}`).join("; ")}).`, { kind: "encoder" });
  for (const s of v.sei) {
    add("medium", "Encoder settings inside the video stream", `${s.text.slice(0, 90)}${s.text.length > 90 ? "…" : ""} — the encoder wrote its name and every setting into the first frame.`, { kind: "sei" });
  }
  const platform = v.entries.filter((e) => e.kind === "platform");
  if (platform.length) add("info", "Instagram / Edits signature", "Mosseri has said Reels made in Edits get a small reach boost on Instagram. If this file came from Edits and is going to Instagram, consider keeping these tags.", { kind: "platform" });

  // Muxer tells
  const ffHandlers = v.tracks.filter((t) => /^(Video|Sound|Data|Subtitle|Timecode)Handler$/.test(t.handlerName) || /^(Data|Alias Data)Handler$/.test(t.dataHandlerName || ""));
  if (ffHandlers.length) add("low", "FFmpeg handler names", `Tracks are named "${ffHandlers[0].handlerName}", the default label FFmpeg (libavformat) writes. Phones write their own labels (e.g. "Core Media Video" on iPhone).`, { kind: "handler" });
  const otherHandlers = v.tracks.filter((t) => /L-SMASH|GPAC|Mainconcept|Google/i.test(t.handlerName));
  if (otherHandlers.length) add("low", "Muxer handler names", `Track named "${otherHandlers[0].handlerName}".`, { kind: "handler" });
  const ffVendor = v.tracks.find((t) => t.sample && t.sample.vendor === "FFMP");
  if (ffVendor) add("low", "FFmpeg vendor code", `The ${ffVendor.handler === "vide" ? "video" : "audio"} description carries the vendor code "FFMP".`, { kind: "vendor" });
  const comp = v.video && v.video.sample && v.video.sample.compressorName;
  if (comp && detectApp(comp)) add("low", "Compressor name", `The video description names its compressor "${comp}".`, { kind: "compressor" });

  // Dates
  if (!v.movie.creation) add("medium", "No creation date", "The container date is zero, so apps read it as 1 January 1904 (or fall back to upload time). Camera rolls will sort it by import date, not when it was made.", { kind: "date" });
  else if (Math.abs(v.movie.creation - QT_EPOCH_OFFSET) < 86400 * 2) add("medium", "Broken creation date", "The container date is 1 January 1970, a common export bug.", { kind: "date" });
  if (parsed && mvhdDate && Math.abs(parsed.date - mvhdDate) > 36 * 3600 * 1000) add("low", "Dates disagree", `The metadata says ${parsed.date.toISOString().slice(0, 10)} but the container says ${mvhdDate.toISOString().slice(0, 10)}.`, { kind: "date" });

  // Device
  if (!v.current.make && !v.current.model) add("info", "No device information", "Nothing in the file says what it was filmed on. That is normal for edited exports.", { kind: "device" });

  // Privacy + provenance
  if (v.current.location) add("privacy", "GPS location embedded", `${v.current.location.lat.toFixed(4)}, ${v.current.location.lon.toFixed(4)}. Anyone with the original file can see where this was filmed.`, { kind: "location" });
  if (v.c2pa) add("provenance", "Content Credentials (C2PA)", `A signed provenance manifest${v.c2pa.generator ? ` from ${v.c2pa.generator}` : ""} is attached${v.c2pa.ai ? " and it records AI generation" : ""}. TikTok, YouTube and LinkedIn read these.`, { kind: "c2pa" });
  if (v.xmp && (v.xmp.ai || v.xmp.digitalSourceType)) add("provenance", "AI source type in XMP", `IPTC DigitalSourceType: ${v.xmp.digitalSourceType || "AI"}. Instagram and Facebook read this to apply the "AI info" label.`, { kind: "xmp" });
  else if (v.xmp) add("low", "XMP packet", `Adobe-style XMP metadata${v.xmp.creatorTool ? ` (created with ${v.xmp.creatorTool})` : ""}.`, { kind: "xmp" });

  // Technical
  if (v.video && v.video.hdr) add("info", `${v.video.hdr} video`, "Platforms handle HDR inconsistently. If uploads look washed out or blown out, export SDR (Rec. 709) instead.", { kind: "hdr" });
  if (v.video && v.video.vfr) add("info", "Variable frame rate", "Frame timing varies. Some platforms re-time VFR uploads, which can cause stutter or audio drift. Export at a constant 30 or 60 fps.", { kind: "vfr" });
  const vendorData = v.entries.filter((e) => e.group === "Vendor data");
  if (vendorData.length) add("low", "Vendor data atoms", `${vendorData.map((e) => e.key).join(", ")}.`, { kind: "vendor" });

  const order = { high: 0, privacy: 1, provenance: 2, medium: 3, low: 4, info: 5 };
  fp.sort((a, b) => order[a.severity] - order[b.severity]);
  v.fingerprints = fp;
  v.sourceApp = capcutJson || otherBd.length ? "CapCut" : apps[0] || null;
}

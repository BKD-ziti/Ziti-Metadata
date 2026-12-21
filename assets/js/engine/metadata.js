// Metadata atoms: read, classify and build.
//  - Apple QuickTime keys   (meta › hdlr 'mdta' › keys + ilst)   what iPhones write
//  - Classic QuickTime udta (udta › ©mak, ©mod, ©xyz …)           what Android + older tools read
//  - iTunes-style tags      (udta › meta › hdlr 'mdir' › ilst)    what ffmpeg and most editors write

import {
  EMPTY, utf8, decodeUtf8, fourcc, fourccBytes, u16, u32, i32, w16, w32, concat, printable, uint32Bytes,
} from "./bytes.js";
import { child, leaf, container } from "./boxes.js";

// ---------- labels ----------

export const KEY_LABELS = {
  "com.apple.quicktime.make": "Make",
  "com.apple.quicktime.model": "Model",
  "com.apple.quicktime.software": "Software",
  "com.apple.quicktime.creationdate": "Creation date",
  "com.apple.quicktime.location.ISO6709": "GPS location",
  "com.apple.quicktime.location.accuracy.horizontal": "GPS accuracy (m)",
  "com.apple.quicktime.title": "Title",
  "com.apple.quicktime.displayname": "Title",
  "com.apple.quicktime.description": "Description",
  "com.apple.quicktime.author": "Author",
  "com.apple.quicktime.artist": "Artist",
  "com.apple.quicktime.comment": "Comment",
  "com.apple.quicktime.copyright": "Copyright",
  "com.apple.quicktime.keywords": "Keywords",
  "com.apple.quicktime.artwork": "Artwork",
  "com.android.version": "Android version",
  "com.android.capture.fps": "Capture frame rate",
  "com.android.manufacturer": "Make",
  "com.android.model": "Model",
  "\xa9mak": "Make",
  "\xa9mod": "Model",
  "\xa9swr": "Software",
  "\xa9day": "Date",
  "\xa9xyz": "GPS location",
  "\xa9nam": "Title",
  "\xa9ART": "Artist",
  "\xa9aut": "Author",
  "\xa9cmt": "Comment",
  "\xa9des": "Description",
  "\xa9cpy": "Copyright",
  "\xa9too": "Encoder",
  "\xa9enc": "Encoded by",
  "\xa9gen": "Genre",
  "\xa9alb": "Album",
  "\xa9inf": "Information",
  "\xa9req": "Requirements",
  desc: "Description",
  ldes: "Long description",
  cprt: "Copyright",
  keyw: "Keywords",
  titl: "Title",
  auth: "Author",
  dscp: "Description",
  perf: "Performer",
  gnre: "Genre",
  kywd: "Keywords",
  loci: "Location",
  yrrc: "Year",
  XMP_: "XMP packet",
  encoder: "Encoder",
  comment: "Comment",
  title: "Title",
};

export function labelFor(key) {
  return KEY_LABELS[key] || key;
}

// ---------- classification ----------

// Identifiers that only appear in files that went through CapCut / ByteDance pipelines.
const BYTEDANCE_MARKERS = [
  "capcut", "bytedance", "dreamina", "vicut", "lvoverseas", "com.lemon", "jianying",
  "te_is_reencode", "douyin", "musical.ly", "vid_md5", "aigc_info", "dreaminametainfo",
];
const META_MARKERS = ["instagram", "com.burbn"];

const APP_SIGNATURES = [
  [/\blav[fc]\d|libavformat|libavcodec|\bffmpeg\b/i, "FFmpeg (libavformat)"],
  [/\bx264\b/i, "x264 encoder"],
  [/\bx265\b/i, "x265 encoder"],
  [/handbrake/i, "HandBrake"],
  [/premiere|after effects|adobe|mainconcept/i, "Adobe"],
  [/davinci|resolve|blackmagic/i, "DaVinci Resolve"],
  [/final cut|\bfcp\b|compressor/i, "Final Cut / Compressor"],
  [/imovie/i, "iMovie"],
  [/inshot/i, "InShot"],
  [/kinemaster/i, "KineMaster"],
  [/filmora|wondershare/i, "Filmora"],
  [/\bcanva\b/i, "Canva"],
  [/clipchamp/i, "Clipchamp"],
  [/\bvn video|vlognow/i, "VN"],
  [/\bsplice\b/i, "Splice"],
  [/\bobs\b|obs studio/i, "OBS"],
  [/shotcut/i, "Shotcut"],
  [/kdenlive/i, "Kdenlive"],
  [/vegas pro/i, "Vegas"],
  [/movavi/i, "Movavi"],
  [/powerdirector|cyberlink/i, "PowerDirector"],
  [/snapchat/i, "Snapchat"],
  [/whatsapp/i, "WhatsApp"],
  [/l-smash/i, "L-SMASH muxer"],
  [/\bgpac\b|mp4box/i, "GPAC / MP4Box"],
  [/produced by google|youtube/i, "Google / YouTube processing"],
];

export function detectApp(text) {
  if (!text) return null;
  const low = String(text).toLowerCase();
  if (BYTEDANCE_MARKERS.some((m) => low.includes(m))) return "CapCut / ByteDance";
  if (META_MARKERS.some((m) => low.includes(m))) return "Instagram / Edits";
  for (const [re, name] of APP_SIGNATURES) if (re.test(text)) return name;
  return null;
}

const DEVICE_KEYS = new Set([
  "com.apple.quicktime.make", "com.apple.quicktime.model", "com.apple.quicktime.software",
  "com.android.manufacturer", "com.android.model", "com.android.version", "com.android.capture.fps",
  "\xa9mak", "\xa9mod", "\xa9swr",
]);
const DATE_KEYS = new Set(["com.apple.quicktime.creationdate", "\xa9day", "yrrc", "creation_time", "date"]);
const LOCATION_KEYS = new Set([
  "com.apple.quicktime.location.ISO6709", "com.apple.quicktime.location.accuracy.horizontal",
  "\xa9xyz", "loci", "location",
]);
const ENCODER_KEYS = new Set(["\xa9too", "\xa9enc", "encoder", "encoded_by"]);
const TECHNICAL_KEYS = new Set(["major_brand", "minor_version", "compatible_brands", "moov_pos", "mdat_pos", "bitrate", "maxrate", "Hw", "hw"]);

// kind: device | date | location | descriptive | editor | encoder | platform | provenance | technical | other
export function classify(key, value) {
  const k = String(key || "");
  const low = k.toLowerCase();
  const v = value == null ? "" : String(value);
  const app = detectApp(k) || detectApp(v);
  if (app === "CapCut / ByteDance") return { kind: "editor", app };
  if (low === "comment" || k === "\xa9cmt" || low.endsWith(".comment")) {
    if (/^vid:/i.test(v.trim())) return { kind: "editor", app: "TikTok (downloaded copy)" };
  }
  if (app === "Instagram / Edits") return { kind: "platform", app };
  if (k === "XMP_") return { kind: "provenance", app };
  if (TECHNICAL_KEYS.has(k)) return { kind: "technical", app };
  if (LOCATION_KEYS.has(k) || low.includes("location") || low.includes("gps")) return { kind: "location", app };
  if (DATE_KEYS.has(k) || low.endsWith("creationdate")) return { kind: "date", app };
  if (ENCODER_KEYS.has(k)) return { kind: "encoder", app: app || "Unknown encoder" };
  if (DEVICE_KEYS.has(k)) {
    // ffmpeg writes its "encoder" tag into ©swr for .mov — that is an app, not a device.
    if (app) return { kind: "encoder", app };
    return { kind: "device", app: null };
  }
  if (app) return { kind: "encoder", app };
  if (k === "com.apple.quicktime.artwork") return { kind: "other", app };
  return { kind: "descriptive", app: null };
}

// ---------- value decoding ----------

const WELL_KNOWN = { 1: "utf8", 2: "utf16", 13: "jpeg", 14: "png", 27: "bmp", 21: "int", 22: "uint", 23: "f32", 24: "f64" };

export function decodeDataBox(payload) {
  if (!payload || payload.length < 8) return { text: "", type: "empty", bytes: EMPTY };
  const typeCode = u32(payload, 0) & 0xffffff;
  const bytes = payload.subarray(8);
  const kind = WELL_KNOWN[typeCode] || "binary";
  let text;
  switch (kind) {
    case "utf8":
      text = decodeUtf8(bytes).replace(/\u0000+$/, "");
      break;
    case "utf16":
      text = new TextDecoder("utf-16be").decode(bytes);
      break;
    case "int":
    case "uint": {
      let n = 0;
      for (const x of bytes) n = n * 256 + x;
      if (kind === "int" && bytes.length && bytes[0] & 0x80) n -= 2 ** (8 * bytes.length);
      text = String(n);
      break;
    }
    case "f32":
      text = bytes.length >= 4 ? String(new DataView(bytes.buffer, bytes.byteOffset, 4).getFloat32(0)) : "";
      break;
    case "f64":
      text = bytes.length >= 8 ? String(new DataView(bytes.buffer, bytes.byteOffset, 8).getFloat64(0)) : "";
      break;
    case "jpeg":
    case "png":
    case "bmp": {
      // CapCut abuses the artwork slot to store a JSON export record — show it if so.
      const p = printable(bytes, 2000);
      text = p && p.startsWith("{") ? p : `[${kind.toUpperCase()} image, ${bytes.length.toLocaleString()} bytes]`;
      break;
    }
    default: {
      const p = printable(bytes, 2000);
      text = p != null ? p : `[binary, ${bytes.length.toLocaleString()} bytes]`;
    }
  }
  return { text, type: kind, bytes };
}

// QuickTime "international text" atoms: repeated [u16 size][u16 language][text].
function decodeQtText(payload) {
  const out = [];
  let p = 0;
  while (p + 4 <= payload.length) {
    const len = u16(payload, p);
    if (len === 0 || p + 4 + len > payload.length) break;
    out.push(decodeUtf8(payload.subarray(p + 4, p + 4 + len)).replace(/\u0000+$/, ""));
    p += 4 + len;
  }
  if (out.length && p === payload.length) return out.join(" / ");
  // Some writers put an iTunes-style `data` box inside instead.
  if (payload.length >= 16 && fourcc(payload, 4) === "data") {
    const size = u32(payload, 0);
    return decodeDataBox(payload.subarray(8, Math.min(size, payload.length))).text;
  }
  return printable(payload) ?? `[binary, ${payload.length} bytes]`;
}

// 3GPP asset atoms: FullBox + packed language + string (UTF-8 or UTF-16 with BOM).
function decode3gppString(payload, offset = 6) {
  const b = payload.subarray(offset);
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) {
    let end = 2;
    while (end + 1 < b.length && (b[end] || b[end + 1])) end += 2;
    return new TextDecoder("utf-16be").decode(b.subarray(2, end));
  }
  const end = b.indexOf(0);
  return decodeUtf8(end >= 0 ? b.subarray(0, end) : b);
}

function decodeLoci(payload) {
  try {
    let p = 6;
    const nameEnd = payload.indexOf(0, p);
    const name = decodeUtf8(payload.subarray(p, nameEnd));
    p = nameEnd + 2; // skip terminator + role byte
    const lon = i32(payload, p) / 65536;
    const lat = i32(payload, p + 4) / 65536;
    const alt = i32(payload, p + 8) / 65536;
    return { text: `${lat.toFixed(5)}, ${lon.toFixed(5)}${name ? " (" + name + ")" : ""}`, gps: { lat, lon, alt } };
  } catch {
    return { text: "[location]", gps: null };
  }
}

const THREEGPP = new Set(["titl", "auth", "perf", "gnre", "dscp", "cprt", "albm", "kywd", "clsf", "rtng"]);

// ---------- extraction ----------

export function handlerOf(meta) {
  const h = child(meta, "hdlr");
  return h && h.payload && h.payload.length >= 12 ? fourcc(h.payload, 8) : "";
}

export function readKeys(keysNode) {
  const p = keysNode.payload;
  const keys = [];
  if (!p || p.length < 8) return keys;
  const count = u32(p, 4);
  let pos = 8;
  for (let i = 0; i < count && pos + 8 <= p.length; i++) {
    const size = u32(p, pos);
    if (size < 8 || pos + size > p.length) break;
    keys.push({ ns: fourcc(p, pos + 4), name: decodeUtf8(p.subarray(pos + 8, pos + size)) });
    pos += size;
  }
  return keys;
}

function itemIndex(type) {
  return ((type.charCodeAt(0) << 24) >>> 0) + (type.charCodeAt(1) << 16) + (type.charCodeAt(2) << 8) + type.charCodeAt(3);
}

function indexType(n) {
  return String.fromCharCode((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
}

function itemValue(item) {
  const data = (item.children || []).filter((c) => c.type === "data");
  if (!data.length) return { text: printable(item.payload || EMPTY) ?? "", type: "binary" };
  const decoded = data.map((d) => decodeDataBox(d.payload));
  return { text: decoded.map((d) => d.text).join(" / "), type: decoded[0].type };
}

// Returns a flat list of entries for one `meta` box.
export function entriesFromMeta(meta, where) {
  const handler = handlerOf(meta);
  const ilst = child(meta, "ilst");
  const out = [];
  if (handler === "mdta") {
    const keysNode = child(meta, "keys");
    const keys = keysNode ? readKeys(keysNode) : [];
    for (const item of ilst ? ilst.children : []) {
      const idx = itemIndex(item.type);
      const key = keys[idx - 1] ? keys[idx - 1].name : `#${idx}`;
      const { text, type } = itemValue(item);
      out.push(entry(key, text, `${where}/meta[mdta]`, "Apple keys", { valueType: type }));
    }
  } else if (handler === "mdir" || ilst) {
    for (const item of ilst ? ilst.children : []) {
      let key = item.type;
      if (key === "----") {
        const name = (item.children || []).find((c) => c.type === "name");
        if (name && name.payload) key = decodeUtf8(name.payload.subarray(4));
      }
      const { text, type } = itemValue(item);
      out.push(entry(key, text, `${where}/meta/ilst`, "iTunes tags", { valueType: type }));
    }
  } else if (handler) {
    out.push(entry(`meta (${handler})`, "[metadata block]", `${where}/meta`, "Other"));
  }
  return out;
}

export function entriesFromUdta(udta, where) {
  const out = [];
  for (const c of udta.children || []) {
    const t = c.type;
    if (t === "meta") {
      out.push(...entriesFromMeta(c, `${where}/udta`));
    } else if (t === "free" || t === "skip") {
      const p = c.payload && printable(c.payload);
      if (p) out.push(entry(t, p, `${where}/udta`, "Other"));
    } else if (t.charCodeAt(0) === 0xa9) {
      out.push(entry(t, decodeQtText(c.payload || EMPTY), `${where}/udta`, "QuickTime user data"));
    } else if (t === "loci") {
      const { text, gps } = decodeLoci(c.payload || EMPTY);
      out.push(entry(t, text, `${where}/udta`, "3GPP", { gps }));
    } else if (THREEGPP.has(t)) {
      out.push(entry(t, decode3gppString(c.payload || EMPTY), `${where}/udta`, "3GPP"));
    } else if (t === "yrrc") {
      out.push(entry(t, String(u16(c.payload || new Uint8Array(6), 4)), `${where}/udta`, "3GPP"));
    } else if (t === "XMP_") {
      out.push(entry(t, decodeUtf8(c.payload || EMPTY), `${where}/udta`, "XMP", { xmp: true }));
    } else {
      const bytes = c.payload || EMPTY;
      const p = c.children ? `[${c.children.length} sub-atoms]` : printable(bytes);
      out.push(entry(t, p != null ? p : `[binary, ${bytes.length} bytes]`, `${where}/udta`, "Vendor data"));
    }
  }
  return out;
}

function entry(key, value, where, group, extra = {}) {
  const c = classify(key, value);
  return { key, label: labelFor(key), value, where, group, kind: c.kind, app: c.app, ...extra };
}

// ---------- building ----------

const LANG_ENG = 0x15c7; // packed ISO-639-2 "eng", as Android writes it

export function qtTextAtom(type, text) {
  const t = utf8.encode(text);
  const p = new Uint8Array(4 + t.length);
  w16(p, 0, t.length);
  w16(p, 2, LANG_ENG);
  p.set(t, 4);
  return leaf(type, p);
}

function dataBox(text) {
  const t = utf8.encode(text);
  const p = new Uint8Array(8 + t.length);
  w32(p, 0, 1); // UTF-8
  w32(p, 4, 0); // default locale
  p.set(t, 8);
  return leaf("data", p);
}

function hdlrPayload(handler, reserved = "\0\0\0\0") {
  const p = new Uint8Array(4 + 4 + 4 + 12 + 1);
  p.set(fourccBytes(handler), 8);
  p.set(fourccBytes(reserved), 12);
  return p;
}

// Rebuild an Apple-style mdta meta from an ordered list of { key, children } items.
export function buildMdtaMeta(items, qtStyle = true) {
  const keyIndex = new Map();
  const keyRecords = [];
  const ilstItems = [];
  for (const it of items) {
    if (!keyIndex.has(it.key)) {
      keyIndex.set(it.key, keyIndex.size + 1);
      const name = utf8.encode(it.key);
      const rec = new Uint8Array(8 + name.length);
      w32(rec, 0, 8 + name.length);
      rec.set(fourccBytes(it.ns || "mdta"), 4);
      rec.set(name, 8);
      keyRecords.push(rec);
    }
    ilstItems.push(container(indexType(keyIndex.get(it.key)), it.children));
  }
  const keysPayload = concat([new Uint8Array(4), uint32Bytes(keyRecords.length), ...keyRecords]);
  return container(
    "meta",
    [leaf("hdlr", hdlrPayload("mdta")), leaf("keys", keysPayload), container("ilst", ilstItems)],
    qtStyle ? EMPTY : new Uint8Array(4),
  );
}

export function mdtaItem(key, text) {
  return { key, ns: "mdta", children: [dataBox(text)] };
}

// Existing mdta items as { key, ns, children } so they can be filtered and rebuilt.
export function mdtaItems(meta) {
  const keysNode = child(meta, "keys");
  const keys = keysNode ? readKeys(keysNode) : [];
  const ilst = child(meta, "ilst");
  const out = [];
  for (const item of ilst ? ilst.children : []) {
    const k = keys[itemIndex(item.type) - 1];
    if (!k) continue;
    const children = item.children || [leaf("data", item.payload || EMPTY)];
    const { text } = itemValue(item);
    out.push({ key: k.name, ns: k.ns, children, text });
  }
  return out;
}

export function itunesItem(type, text) {
  return container(type, [dataBox(text)]);
}

export function buildItunesMeta(itemNodes) {
  return container(
    "meta",
    [leaf("hdlr", hdlrPayload("mdir", "appl")), container("ilst", itemNodes)],
    new Uint8Array(4),
  );
}

// ---------- formats ----------

function pad(n, w = 2) {
  return String(Math.trunc(Math.abs(n))).padStart(w, "0");
}

// "2024-04-12T14:33:21-0700" — the format iPhones use for creationdate.
export function appleDate(date, offsetMinutes) {
  const local = new Date(date.getTime() + offsetMinutes * 60000);
  const sign = offsetMinutes < 0 ? "-" : "+";
  const off = Math.abs(offsetMinutes);
  return (
    `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}` +
    `T${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())}` +
    `${sign}${pad(off / 60)}${pad(off % 60)}`
  );
}

// Parse Apple / ISO 8601 dates including "-0700" and "-07:00" offsets.
export function parseDate(text) {
  if (!text) return null;
  const m = String(text).trim().match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?/);
  if (!m) {
    const y = String(text).match(/^(\d{4})$/);
    return y ? { date: new Date(Date.UTC(+y[1], 0, 1)), offset: 0, hasOffset: false } : null;
  }
  const [, Y, Mo, D, H, Mi, S = "0", tz] = m;
  let offset = 0;
  if (tz && tz !== "Z") {
    const t = tz.replace(":", "");
    offset = (t[0] === "-" ? -1 : 1) * (parseInt(t.slice(1, 3), 10) * 60 + parseInt(t.slice(3, 5), 10));
  }
  const utc = Date.UTC(+Y, +Mo - 1, +D, +H, +Mi, +S) - offset * 60000;
  return { date: new Date(utc), offset, hasOffset: !!tz };
}

function fmtCoord(v, intDigits, decimals) {
  const sign = v < 0 ? "-" : "+";
  const [i, d] = Math.abs(v).toFixed(decimals).split(".");
  return `${sign}${i.padStart(intDigits, "0")}.${d}`;
}

export function iso6709(lat, lon, alt) {
  let s = fmtCoord(lat, 2, 4) + fmtCoord(lon, 3, 4);
  if (alt != null && Number.isFinite(alt)) s += fmtCoord(alt, 3, 3);
  return s + "/";
}

export function parseIso6709(text) {
  const m = String(text || "").match(/([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)?/);
  if (!m) return null;
  const lat = parseFloat(m[1]);
  const lon = parseFloat(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon, alt: m[3] != null ? parseFloat(m[3]) : null };
}

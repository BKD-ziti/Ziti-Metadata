// Rewrite a video's metadata without touching its encoded audio or video.
// The new `moov` is rebuilt in memory; everything else is passed through as Blob
// slices, so even multi-gigabyte files never have to fit in memory.

import { EMPTY, utf8, fourcc, u32, w32, w64, concat, readRange, dateToQt } from "./bytes.js";
import { parseBox, serialize, child, childrenOf, walk, path, container, leaf } from "./boxes.js";
import {
  classify, entriesFromUdta, entriesFromMeta, handlerOf, mdtaItems, mdtaItem, buildMdtaMeta,
  itunesItem, buildItunesMeta, qtTextAtom, appleDate, iso6709, labelFor,
} from "./metadata.js";
import { readHandlerName, readChunkOffsets, openVideo, UUID_XMP, UUID_C2PA } from "./inspect.js";

export const DEFAULT_OPTIONS = {
  wipe: true, // start clean: drop existing descriptive, device, date and location tags
  removeEditorTags: true, // CapCut / ByteDance / TikTok tags and editing-app signatures
  removeLocation: true, // drop existing GPS unless a new location is set
  keepProvenance: true, // keep XMP and C2PA Content Credentials
  keepPlatformTags: true, // keep Instagram / Edits tags
  scrubEncoderSei: true, // blank x264/x265 settings text inside the bitstream (lossless)
  handlerNames: "auto", // auto | apple | android | keep
  compressorName: "auto", // auto | keep
  fixDates: true, // also write the date into the container clocks
  faststart: false, // move the movie header to the front
  styles: { apple: true, udta: true, itunes: true },
  set: {},
};

// Every key a field can live under, so setting a field replaces it everywhere.
const FIELD_KEYS = {
  make: ["com.apple.quicktime.make", "\xa9mak", "com.android.manufacturer", "make"],
  model: ["com.apple.quicktime.model", "\xa9mod", "com.android.model", "model"],
  software: ["com.apple.quicktime.software", "\xa9swr", "software"],
  date: ["com.apple.quicktime.creationdate", "\xa9day", "date", "creation_time"],
  location: ["com.apple.quicktime.location.ISO6709", "com.apple.quicktime.location.accuracy.horizontal", "\xa9xyz", "loci", "location"],
  title: ["com.apple.quicktime.title", "com.apple.quicktime.displayname", "\xa9nam", "titl", "title"],
  artist: ["com.apple.quicktime.author", "com.apple.quicktime.artist", "\xa9ART", "\xa9aut", "auth", "artist"],
  description: ["com.apple.quicktime.description", "\xa9des", "desc", "dscp", "description"],
  comment: ["com.apple.quicktime.comment", "\xa9cmt", "comment"],
  copyright: ["com.apple.quicktime.copyright", "\xa9cpy", "cprt", "copyright"],
  keywords: ["com.apple.quicktime.keywords", "kywd", "keyw", "keywords"],
  encoder: ["\xa9too", "encoder"],
};

const APPLE_KEY = {
  make: "com.apple.quicktime.make",
  model: "com.apple.quicktime.model",
  software: "com.apple.quicktime.software",
  date: "com.apple.quicktime.creationdate",
  location: "com.apple.quicktime.location.ISO6709",
  title: "com.apple.quicktime.title",
  artist: "com.apple.quicktime.author",
  description: "com.apple.quicktime.description",
  comment: "com.apple.quicktime.comment",
  copyright: "com.apple.quicktime.copyright",
  keywords: "com.apple.quicktime.keywords",
};
const UDTA_ATOM = {
  make: "\xa9mak", model: "\xa9mod", software: "\xa9swr", date: "\xa9day", location: "\xa9xyz",
  title: "\xa9nam", artist: "\xa9ART", description: "\xa9des", comment: "\xa9cmt", copyright: "\xa9cpy",
};
const ITUNES_ATOM = {
  title: "\xa9nam", artist: "\xa9ART", comment: "\xa9cmt", description: "desc", copyright: "cprt", date: "\xa9day", encoder: "\xa9too",
};

const APPLE_HANDLERS = { vide: "Core Media Video", soun: "Core Media Audio", meta: "Core Media Metadata" };
const ANDROID_HANDLERS = { vide: "VideoHandle", soun: "SoundHandle", meta: "MetaHandle" };
const ANDROID_MAKES = /google|samsung|pixel|oneplus|xiaomi|redmi|motorola|sony|oppo|vivo|huawei|honor|nothing|realme|asus|lg/i;

function resolveDeviceStyle(opts) {
  if (opts.handlerNames === "apple" || opts.handlerNames === "android" || opts.handlerNames === "keep") return opts.handlerNames;
  const make = opts.set.make || "";
  if (/apple/i.test(make)) return "apple";
  if (ANDROID_MAKES.test(make)) return "android";
  return "keep";
}

// Values to write, in display order, as [field, text].
export function plannedValues(set) {
  const out = [];
  const s = set || {};
  const str = (k) => (s[k] != null && String(s[k]).trim() !== "" ? String(s[k]).trim() : null);
  for (const k of ["make", "model", "software"]) if (str(k)) out.push([k, str(k)]);
  if (s.date instanceof Date && !isNaN(s.date)) out.push(["date", appleDate(s.date, s.dateOffset || 0)]);
  if (s.location && Number.isFinite(s.location.lat) && Number.isFinite(s.location.lon)) {
    out.push(["location", iso6709(s.location.lat, s.location.lon, Number.isFinite(s.location.alt) ? s.location.alt : null)]);
  }
  for (const k of ["title", "artist", "description", "comment", "copyright", "keywords", "encoder"]) if (str(k)) out.push([k, str(k)]);
  return out;
}

function mergeOptions(o) {
  return { ...DEFAULT_OPTIONS, ...o, styles: { ...DEFAULT_OPTIONS.styles, ...(o && o.styles) }, set: { ...(o && o.set) } };
}

function setTimes(node, qt) {
  const p = node.payload;
  if (p[0] === 1) {
    w64(p, 4, qt);
    w64(p, 12, qt);
  } else if (qt <= 0xffffffff) {
    w32(p, 4, qt);
    w32(p, 8, qt);
  }
}

function renameHandler(node, name, preferPascal) {
  const p = node.payload;
  const raw = p.subarray(24);
  const pascal = raw.length <= 1 ? preferPascal : readHandlerName(p).pascal;
  const nb = utf8.encode(name);
  const tail = pascal ? concat([Uint8Array.of(nb.length), nb]) : concat([nb, Uint8Array.of(0)]);
  node.payload = concat([p.subarray(0, 24), tail]);
}

function blankText(bytes, start, length) {
  for (let i = start; i < start + length; i++) bytes[i] = 0x20;
}

export async function rewrite(v, options = {}) {
  const opts = mergeOptions(options);
  const planned = plannedValues(opts.set);
  const overriddenKeys = new Set();
  for (const [field] of planned) for (const k of FIELD_KEYS[field] || []) overriddenKeys.add(k);
  const settingLocation = planned.some(([f]) => f === "location");
  const removed = [];
  const changes = [];

  // Work on a private copy so the inspected file stays untouched.
  const moov = parseBox(v.moovBytes.slice());

  const decide = (e, scope) => {
    const kind = e.kind;
    if (e.key === "XMP_" || kind === "provenance") return opts.keepProvenance;
    if (kind === "platform") return opts.keepPlatformTags;
    if (opts.removeEditorTags && (kind === "editor" || kind === "encoder")) return false;
    if (kind === "location" && (opts.removeLocation || settingLocation)) return false;
    if (overriddenKeys.has(e.key)) return false;
    if (opts.wipe) {
      if (scope !== "track") return false;
      // At track level keep structural atoms (track names, selection groups); drop text tags.
      return e.group === "Vendor data" && kind !== "device" && kind !== "date" && kind !== "location";
    }
    return true;
  };

  const note = (e, where) => removed.push({ key: e.key, label: e.label || labelFor(e.key), value: e.value, where, kind: e.kind });

  function filterMeta(meta, scope, where) {
    const h = handlerOf(meta);
    if (h === "mdta") {
      const kept = [];
      for (const it of mdtaItems(meta)) {
        const c = classify(it.key, it.text);
        const e = { key: it.key, value: it.text, kind: c.kind, group: "Apple keys", label: labelFor(it.key) };
        if (decide(e, scope)) kept.push(it);
        else note(e, where);
      }
      return kept.length ? buildMdtaMeta(kept, !meta.isoMeta) : null;
    }
    const ilst = child(meta, "ilst");
    if (ilst) {
      const entries = entriesFromMeta(meta, where);
      const keptItems = ilst.children.filter((item, i) => {
        const e = entries[i];
        if (!e || decide(e, scope)) return true;
        note(e, where);
        return false;
      });
      const others = meta.children.filter((c) => c.type !== "ilst" && c.type !== "free" && c.type !== "hdlr");
      if (!keptItems.length && !others.length) return null;
      const hdlr = child(meta, "hdlr");
      return container("meta", [...(hdlr ? [hdlr] : []), container("ilst", keptItems), ...others], meta.prefix);
    }
    const e = { key: `meta (${h || "unknown"})`, value: "", kind: "other", group: "Other" };
    if (decide(e, scope)) return meta;
    note(e, where);
    return null;
  }

  function filterUdta(udta, scope, where) {
    const kids = [];
    for (const c of udta.children) {
      if (c.type === "meta") {
        const m = filterMeta(c, scope, where);
        if (m) kids.push(m);
        continue;
      }
      if (c.type === "free" || c.type === "skip") continue;
      const e = entriesFromUdta({ children: [c] }, where)[0];
      if (!e || decide(e, scope)) kids.push(c);
      else note(e, where);
    }
    return kids.length ? { ...udta, children: kids } : null;
  }

  // 1. Filter existing metadata at movie and track level.
  moov.children = moov.children.flatMap((c) => {
    if (c.type === "udta") {
      const u = filterUdta(c, "movie", "movie");
      return u ? [u] : [];
    }
    if (c.type === "meta") {
      const m = filterMeta(c, "movie", "movie");
      return m ? [m] : [];
    }
    if (c.type === "trak") {
      const tkhd = child(c, "tkhd");
      const where = `track ${tkhd ? u32(tkhd.payload, tkhd.payload[0] === 1 ? 20 : 12) : "?"}`;
      c.children = c.children.flatMap((tc) => {
        if (tc.type === "udta") {
          const u = filterUdta(tc, "track", where);
          return u ? [u] : [];
        }
        if (tc.type === "meta") {
          const m = filterMeta(tc, "track", where);
          return m ? [m] : [];
        }
        return [tc];
      });
    }
    return [c];
  });

  // 2. Write the new values.
  const written = [];
  const appleNew = [];
  const udtaNew = [];
  const itunesNew = [];
  for (const [field, text] of planned) {
    if (opts.styles.apple && APPLE_KEY[field]) {
      appleNew.push(mdtaItem(APPLE_KEY[field], text));
      written.push({ field, key: APPLE_KEY[field], value: text, style: "Apple keys" });
      if (field === "location" && Number.isFinite(opts.set.locationAccuracy)) {
        appleNew.push(mdtaItem("com.apple.quicktime.location.accuracy.horizontal", opts.set.locationAccuracy.toFixed(6)));
      }
    }
    if (opts.styles.udta && UDTA_ATOM[field]) {
      udtaNew.push(qtTextAtom(UDTA_ATOM[field], text));
      written.push({ field, key: UDTA_ATOM[field], value: text, style: "QuickTime user data" });
    }
    if ((opts.styles.itunes || field === "encoder") && ITUNES_ATOM[field]) {
      itunesNew.push(itunesItem(ITUNES_ATOM[field], text));
      written.push({ field, key: ITUNES_ATOM[field], value: text, style: "iTunes tags" });
    }
  }
  if (appleNew.length) {
    const idx = moov.children.findIndex((c) => c.type === "meta" && handlerOf(c) === "mdta");
    if (idx >= 0) moov.children[idx] = buildMdtaMeta([...mdtaItems(moov.children[idx]), ...appleNew]);
    else moov.children.push(buildMdtaMeta(appleNew));
  }
  if (udtaNew.length || itunesNew.length) {
    let udta = child(moov, "udta");
    if (!udta) {
      udta = container("udta", []);
      const metaIdx = moov.children.findIndex((c) => c.type === "meta");
      if (metaIdx >= 0) moov.children.splice(metaIdx, 0, udta);
      else moov.children.push(udta);
    }
    udta.children.push(...udtaNew);
    if (itunesNew.length) {
      let im = udta.children.find((c) => c.type === "meta" && handlerOf(c) === "mdir");
      if (im) child(im, "ilst").children.push(...itunesNew);
      else udta.children.push(buildItunesMeta(itunesNew));
    }
  }

  // 3. Container clocks.
  const dateValue = opts.set.date instanceof Date && !isNaN(opts.set.date) ? opts.set.date : null;
  if (opts.fixDates && dateValue) {
    const qt = dateToQt(dateValue);
    const mvhd = child(moov, "mvhd");
    if (mvhd) setTimes(mvhd, qt);
    for (const trak of childrenOf(moov, "trak")) {
      const tkhd = child(trak, "tkhd");
      if (tkhd) setTimes(tkhd, qt);
      const mdhd = path(trak, "mdia", "mdhd");
      if (mdhd) setTimes(mdhd, qt);
    }
    changes.push(`Container dates set to ${dateValue.toISOString().replace(".000Z", "Z")}`);
  }

  // 4. Handler names, compressor names, vendor codes.
  const style = resolveDeviceStyle(opts);
  for (const trak of childrenOf(moov, "trak")) {
    const hdlr = path(trak, "mdia", "hdlr");
    const handler = hdlr ? fourcc(hdlr.payload, 8) : "";
    const names = style === "apple" ? APPLE_HANDLERS : style === "android" ? ANDROID_HANDLERS : null;
    if (hdlr && names && names[handler]) {
      const before = readHandlerName(hdlr.payload).name;
      if (before !== names[handler]) {
        renameHandler(hdlr, names[handler], v.isQuickTime);
        changes.push(`Track handler "${before}" → "${names[handler]}"`);
      }
    }
    const minfHdlr = path(trak, "mdia", "minf", "hdlr");
    if (minfHdlr && style === "apple") renameHandler(minfHdlr, "Core Media Data Handler", v.isQuickTime);

    const stsd = path(trak, "mdia", "minf", "stbl", "stsd");
    if (!stsd || !stsd.payload || stsd.payload.length < 16 + 16) continue;
    const p = stsd.payload;
    const codec = fourcc(p, 12);
    if (opts.removeEditorTags && fourcc(p, 28) === "FFMP") {
      w32(p, 28, 0);
      changes.push(`Cleared "FFMP" vendor code (${handler === "vide" ? "video" : "audio"})`);
    }
    if (handler === "vide" && opts.compressorName !== "keep" && p.length >= 16 + 78) {
      const len = Math.min(p[16 + 42], 31);
      const current = new TextDecoder().decode(p.subarray(16 + 43, 16 + 43 + len));
      let target = null;
      if (style === "apple") target = /^(avc|dva)/.test(codec) ? "H.264" : /^(hvc|hev|dvh)/.test(codec) ? "HEVC" : null;
      else if (style === "android") target = "";
      else if (opts.removeEditorTags && /lav|x26|ffmpeg|handbrake/i.test(current)) target = "";
      if (target != null && target !== current) {
        p.fill(0, 16 + 42, 16 + 74);
        const nb = utf8.encode(target);
        p[16 + 42] = nb.length;
        p.set(nb, 16 + 43);
        changes.push(`Compressor name "${current}" → "${target || "(blank)"}"`);
      }
    }
  }

  // 5. Encoder settings text inside the bitstream (user-data SEI). Decoders ignore it.
  const patches = [];
  if (opts.scrubEncoderSei && v.sei.length) {
    for (const s of v.sei) {
      if (s.offset != null) {
        patches.push({ offset: s.offset, bytes: new Uint8Array(s.length).fill(0x20) });
      } else if (s.inConfig) {
        walk(moov, (n) => {
          if ((n.type === "stsd") && n.payload) {
            const t = new TextDecoder("latin1").decode(n.payload);
            const i = t.indexOf(s.text.slice(0, 24));
            if (i >= 0) blankText(n.payload, i, s.length);
          }
        });
      }
    }
    changes.push("Blanked encoder settings text in the video stream");
  }

  // 6. Top-level boxes to drop.
  const removedTop = new Set();
  for (const b of v.top) {
    if (b.type === "uuid" && (b.uuid === UUID_XMP || b.uuid === UUID_C2PA) && !opts.keepProvenance) {
      removedTop.add(b);
      changes.push(b.uuid === UUID_XMP ? "Removed XMP packet" : "Removed Content Credentials (C2PA) manifest");
    }
    if ((b.type === "udta" || b.type === "meta") && opts.wipe) removedTop.add(b);
    if ((b.type === "free" || b.type === "skip") && opts.removeEditorTags && b.size > 8 && b.size < 64 * 1024) {
      const bytes = await readRange(v.blob, b.start + b.header, b.start + b.size);
      if (bytes.some((x) => x !== 0)) {
        removedTop.add(b);
        changes.push(`Removed text in a "${b.type}" padding box`);
      }
    }
  }

  // 7. Layout + chunk offsets.
  const kept = v.top.filter((b) => !removedTop.has(b));
  let order = kept;
  if (opts.faststart && !v.fragmented) {
    const ftyp = kept.filter((b) => b.type === "ftyp");
    const rest = kept.filter((b) => b.type !== "ftyp" && b !== v.moovBox);
    order = [...ftyp, v.moovBox, ...rest];
  }
  const sortedTop = [...v.top].sort((a, b) => a.start - b.start);
  const locate = (o) => {
    let lo = 0, hi = sortedTop.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const b = sortedTop[mid];
      if (o < b.start) hi = mid - 1;
      else if (o >= b.start + b.size) lo = mid + 1;
      else return b;
    }
    return null;
  };

  const coNodes = [];
  walk(moov, (n) => {
    if ((n.type === "stco" || n.type === "co64") && n.payload) {
      n.orig = readChunkOffsets(n);
      coNodes.push(n);
    }
  });

  // 32-bit chunk offsets overflow past 4 GiB; such tables are upgraded to co64.
  // (`_offsetLimit` exists only so tests can exercise the upgrade on small files.)
  const offsetLimit = Number.isFinite(opts._offsetLimit) ? opts._offsetLimit : 0xffffffff;
  let newStart;
  let moovOut;
  for (let pass = 0; pass < 4; pass++) {
    const moovSize = serialize(moov).length;
    newStart = new Map();
    let pos = 0;
    for (const b of order) {
      newStart.set(b, pos);
      pos += b === v.moovBox ? moovSize : b.size;
    }
    const map = (o) => {
      const b = locate(o);
      if (!b || !newStart.has(b)) throw new Error("A chunk offset points outside the media data; refusing to rewrite.");
      return newStart.get(b) + (o - b.start);
    };
    let grew = false;
    for (const n of coNodes) {
      const next = n.orig.map(map);
      if (n.type === "stco" && next.some((x) => x > offsetLimit)) {
        n.type = "co64";
        n.payload = concat([n.payload.subarray(0, 8), new Uint8Array(next.length * 8)]);
        grew = true;
      }
      n.next = next;
    }
    if (grew) continue;
    for (const n of coNodes) {
      const p = n.payload;
      if (n.type === "co64") n.next.forEach((x, i) => w64(p, 8 + i * 8, x));
      else n.next.forEach((x, i) => w32(p, 8 + i * 4, x));
    }
    moovOut = serialize(moov);
    if (moovOut.length !== moovSize) throw new Error("Internal layout error");
    break;
  }
  if (!moovOut) throw new Error("Could not settle the file layout");

  // 8. Fragmented files: absolute offsets in tfhd / tfra must follow their boxes.
  const replaced = new Map();
  if (v.fragmented) {
    const shifted = order.some((b) => b.type === "moof" && newStart.get(b) !== b.start);
    if (shifted) {
      const mapAbs = (o) => {
        const b = locate(o);
        return b && newStart.has(b) ? newStart.get(b) + (o - b.start) : o;
      };
      for (const b of order) {
        if (b.type !== "moof" && b.type !== "mfra") continue;
        const bytes = await readRange(v.blob, b.start, b.start + b.size);
        const node = parseBox(bytes);
        let touched = false;
        walk(node, (n) => {
          if (n.type === "tfhd" && n.payload && (u32(n.payload, 0) & 1)) {
            const p = n.payload;
            const o = u32(p, 8) * 4294967296 + u32(p, 12);
            w64(p, 8, mapAbs(o));
            touched = true;
          } else if (n.type === "tfra" && n.payload) {
            const p = n.payload;
            const ver = p[0];
            const sizes = u32(p, 8);
            const lenT = ((sizes >> 4) & 3) + 1, lenR = ((sizes >> 2) & 3) + 1, lenS = (sizes & 3) + 1;
            const count = u32(p, 12);
            let q = 16;
            for (let i = 0; i < count; i++) {
              q += ver === 1 ? 8 : 4; // time
              if (ver === 1) w64(p, q, mapAbs(u32(p, q) * 4294967296 + u32(p, q + 4)));
              else w32(p, q, mapAbs(u32(p, q)));
              q += (ver === 1 ? 8 : 4) + lenT + lenR + lenS;
            }
            touched = true;
          }
        });
        if (touched) replaced.set(b, serialize(node));
      }
    }
  }

  // 9. Assemble the output from in-memory boxes and untouched Blob slices.
  patches.sort((a, b) => a.offset - b.offset);
  const parts = [];
  const pushRange = (start, end) => {
    let pos = start;
    for (const pt of patches) {
      if (pt.offset + pt.bytes.length <= pos || pt.offset >= end) continue;
      if (pt.offset > pos) parts.push(v.blob.slice(pos, pt.offset));
      parts.push(pt.bytes);
      pos = pt.offset + pt.bytes.length;
    }
    if (pos < end) parts.push(v.blob.slice(pos, end));
  };
  for (const b of order) {
    if (b === v.moovBox) parts.push(moovOut);
    else if (replaced.has(b)) parts.push(replaced.get(b));
    else pushRange(b.start, b.start + b.size);
  }
  if (opts.faststart && !v.moovFirst) changes.push("Moved the movie header to the front (fast start)");

  const type = v.isQuickTime ? "video/quicktime" : "video/mp4";
  const blob = new Blob(parts, { type });
  return { blob, written, removed, changes, options: opts };
}

// Re-open the output and compare media bytes against the input at sample points.
export async function verify(input, outBlob) {
  const out = await openVideo(outBlob, "output");
  const problems = [];
  if (out.tracks.length !== input.tracks.length) problems.push("Track count changed");
  let checked = 0;
  const seiRanges = input.sei.filter((s) => s.offset != null).map((s) => [s.offset, s.offset + s.length]);
  for (let i = 0; i < Math.min(out.tracks.length, input.tracks.length); i++) {
    const a = input.tracks[i];
    const b = out.tracks[i];
    if (a.sampleCount !== b.sampleCount) problems.push(`Track ${a.id}: sample count changed`);
    if (a.bytes !== b.bytes) problems.push(`Track ${a.id}: media size changed`);
    const n = a.chunkOffsets.length;
    if (n !== b.chunkOffsets.length) {
      problems.push(`Track ${a.id}: chunk count changed`);
      continue;
    }
    const picks = [...new Set([0, Math.floor(n / 2), n - 1])].filter((x) => x >= 0 && x < n);
    for (const k of picks) {
      const ao = a.chunkOffsets[k];
      // Stay inside the box holding the chunk: whatever follows it may legitimately move.
      const box = input.top.find((t) => ao >= t.start && ao < t.start + t.size);
      const len = Math.min(256, box ? box.start + box.size - ao : 0);
      if (len <= 0) continue;
      if (seiRanges.some(([s, e]) => ao < e && ao + len > s)) continue;
      const [x, y] = await Promise.all([readRange(input.blob, ao, ao + len), readRange(outBlob, b.chunkOffsets[k], b.chunkOffsets[k] + len)]);
      checked++;
      if (x.length !== y.length || x.some((val, j) => val !== y[j])) problems.push(`Track ${a.id}: media bytes differ at chunk ${k}`);
    }
  }
  // Raw media boxes must survive byte-for-byte (fragmented files have no chunk tables).
  const mdatIn = input.top.filter((b) => b.type === "mdat");
  const mdatOut = out.top.filter((b) => b.type === "mdat");
  if (mdatIn.length !== mdatOut.length) problems.push("Number of media data boxes changed");
  else {
    const picks = [...new Set([0, Math.floor(mdatIn.length / 2), mdatIn.length - 1])].filter((i) => i >= 0);
    for (const i of picks) {
      const a = mdatIn[i], b = mdatOut[i];
      if (a.size !== b.size) { problems.push(`Media data box ${i} changed size`); continue; }
      const len = Math.min(256, a.size);
      const start = a.size > 512 ? a.size - len : 0; // compare the tail: the head may hold blanked SEI text
      const [x, y] = await Promise.all([readRange(input.blob, a.start + start, a.start + start + len), readRange(outBlob, b.start + start, b.start + start + len)]);
      checked++;
      if (x.some((val, j) => val !== y[j])) problems.push(`Media data box ${i} bytes differ`);
    }
  }
  return { ok: problems.length === 0, problems, checked, output: out };
}

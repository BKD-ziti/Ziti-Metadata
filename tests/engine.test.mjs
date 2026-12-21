// Engine tests. Run with: npm test   (Node 20+)
// Fixtures are tiny videos made by tests/make-fixtures.sh. If ffmpeg is installed,
// extra checks decode every output and compare frame hashes with the input.

import { test } from "node:test";
import assert from "node:assert/strict";
import { openAsBlob } from "node:fs";
import { writeFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { openVideo, rewrite, verify } from "../assets/js/engine/index.js";
import { parseBox, child } from "../assets/js/engine/boxes.js";
import { u32, readRange } from "../assets/js/engine/bytes.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name) => join(here, "fixtures", name);
const open = async (name) => openVideo(await openAsBlob(fixture(name)), name);

let ffmpeg = false;
try {
  execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
  ffmpeg = true;
} catch { /* optional */ }
const work = await mkdtemp(join(tmpdir(), "ziti-meta-"));

async function save(blob, name) {
  const p = join(work, name);
  await writeFile(p, Buffer.from(await blob.arrayBuffer()));
  return p;
}
function md5(file) {
  return execFileSync("ffmpeg", ["-v", "error", "-i", file, "-f", "md5", "-"]).toString().trim();
}

const SET = {
  make: "Apple",
  model: "iPhone 16 Pro",
  software: "18.1",
  date: new Date("2024-11-02T18:45:10Z"),
  dateOffset: -420,
  location: { lat: 34.0522, lon: -118.2437, alt: 89.5 },
  title: "Taco night",
  artist: "BKDziti",
  copyright: "© 2024 BKDziti LLC",
};

async function roundTrip(name, options) {
  const input = await open(name);
  const result = await rewrite(input, options);
  const check = await verify(input, result.blob);
  assert.ok(check.ok, `${name}: ${check.problems.join("; ")}`);
  assert.ok(check.checked > 0, `${name}: verify compared nothing`);
  const out = check.output;
  if (ffmpeg) {
    const path = await save(result.blob, `out-${name}`);
    assert.equal(md5(path), md5(fixture(name)), `${name}: decoded media changed`);
  }
  return { input, result, out };
}

test("detects CapCut, TikTok and encoder fingerprints", async () => {
  const v = await open("capcut-like.mp4");
  const titles = v.fingerprints.map((f) => f.title);
  for (const t of ["CapCut export record", "TikTok download tag", "ByteDance editor tags", "Editing software signature", "Encoder settings inside the video stream", "No creation date", "FFmpeg handler names"]) {
    assert.ok(titles.includes(t), `missing fingerprint: ${t}`);
  }
  assert.equal(v.sourceApp, "CapCut");
  assert.equal(v.video.displayWidth, 180);
  assert.equal(v.video.displayHeight, 320);
  assert.equal(Math.round(v.video.fps), 30);
  assert.equal(v.video.codecLabel, "H.264");
  assert.equal(v.audio.codecLabel, "AAC");
  assert.equal(v.audio.sample.sampleRate, 48000);
});

test("clean rewrite removes fingerprints and writes the new metadata everywhere", async () => {
  const { out, result } = await roundTrip("capcut-like.mp4", { set: SET });
  assert.deepEqual(out.entries.filter((e) => e.kind === "editor" || e.kind === "encoder"), []);
  assert.deepEqual(out.sei, []);
  assert.equal(out.current.make, "Apple");
  assert.equal(out.current.model, "iPhone 16 Pro");
  assert.equal(out.current.software, "18.1");
  assert.equal(out.current.title, "Taco night");
  assert.equal(out.current.artist, "BKDziti");
  assert.equal(out.current.copyright, "© 2024 BKDziti LLC");
  assert.equal(out.current.date.toISOString(), "2024-11-02T18:45:10.000Z");
  assert.equal(out.current.dateOffset, -420);
  assert.ok(Math.abs(out.current.location.lat - 34.0522) < 1e-6);
  assert.ok(Math.abs(out.current.location.lon + 118.2437) < 1e-6);
  assert.equal(out.tracks[0].handlerName, "Core Media Video");
  assert.equal(out.tracks[1].handlerName, "Core Media Audio");
  assert.equal(out.video.sample.compressorName, "H.264");
  assert.ok(result.removed.some((r) => r.key === "com.apple.quicktime.artwork"));
  const keys = out.entries.map((e) => e.key);
  for (const k of ["com.apple.quicktime.make", "\xa9mak", "\xa9nam"]) assert.ok(keys.includes(k), `missing ${k}`);
  assert.ok(!out.fingerprints.some((f) => f.title === "No creation date"));
  assert.equal(out.movie.creation, Math.round(SET.date.getTime() / 1000) + 2082844800);
});

test("keep mode only strips fingerprints and leaves other tags", async () => {
  const { out } = await roundTrip("capcut-like.mp4", { wipe: false, set: {} });
  assert.equal(out.current.title, "test");
  assert.ok(!out.entries.some((e) => e.kind === "editor"));
});

test("Apple-only style writes no classic or iTunes atoms", async () => {
  const { out } = await roundTrip("capcut-like.mp4", { set: SET, styles: { apple: true, udta: false, itunes: false } });
  const groups = new Set(out.entries.map((e) => e.group));
  assert.deepEqual([...groups], ["Apple keys"]);
  assert.equal(out.current.model, "iPhone 16 Pro");
});

test("moov-at-end MOV: in place and with fast start", async () => {
  const kept = await roundTrip("moov-end.mov", { set: { title: "x" } });
  assert.equal(kept.out.moovFirst, false);
  const fast = await roundTrip("moov-end.mov", { set: { title: "x" }, faststart: true });
  assert.equal(fast.out.moovFirst, true);
  assert.equal(fast.out.top[0].type, "ftyp");
  assert.equal(fast.out.top[1].type, "moov");
  assert.equal(fast.out.tracks[0].sample.vendor, "\0\0\0\0", "FFMP vendor code cleared");
  assert.equal(fast.out.current.title, "x");
  assert.equal(fast.out.current.description, null, "old description wiped");
});

test("HEVC HLG: detects HDR and blanks x265 settings in hvcC", async () => {
  const v = await open("hevc-hlg.mp4");
  assert.equal(v.video.hdr, "HLG");
  assert.equal(v.video.codecLabel, "HEVC");
  assert.ok(v.sei.some((s) => s.inConfig && s.text.startsWith("x265")));
  const { out } = await roundTrip("hevc-hlg.mp4", { set: { make: "Apple", model: "iPhone 16 Pro" } });
  assert.deepEqual(out.sei, []);
  assert.equal(out.video.hdr, "HLG", "colour signalling survives");
  assert.equal(out.video.sample.compressorName, "HEVC");
});

test("fragmented MP4: base offsets follow the moved fragments", async () => {
  const { input, out, result } = await roundTrip("fragmented.mp4", { set: SET });
  assert.ok(Math.abs(input.durationSec - 2) < 0.1, `duration ${input.durationSec}`);
  assert.ok(out.moovBox.size !== input.moovBox.size, "moov grew, so fragments moved");
  for (const b of out.top.filter((x) => x.type === "moof")) {
    const node = parseBox(await readRange(result.blob, b.start, b.start + b.size));
    const tfhd = child(child(node, "traf"), "tfhd");
    if (u32(tfhd.payload, 0) & 1) {
      const base = u32(tfhd.payload, 8) * 4294967296 + u32(tfhd.payload, 12);
      assert.equal(base, b.start, "tfhd base_data_offset points at its moof");
    }
  }
});

test("variable frame rate is flagged", async () => {
  const v = await open("vfr.mp4");
  assert.equal(v.video.vfr, true);
  assert.ok(v.fingerprints.some((f) => f.title === "Variable frame rate"));
});

test("reads iPhone-style keys from an original clip", async () => {
  const v = await open("original-iphone.mov");
  assert.equal(v.current.make, "Apple");
  assert.equal(v.current.model, "iPhone 15 Pro");
  assert.equal(v.current.software, "17.4.1");
  assert.equal(v.current.date.toISOString(), "2024-04-12T21:33:21.000Z");
  assert.equal(v.current.dateOffset, -420);
  assert.ok(Math.abs(v.current.location.lat - 37.7749) < 1e-6);
  assert.ok(v.fingerprints.some((f) => f.severity === "privacy"));
});

test("GPS is removed by default and kept when asked", async () => {
  const gone = await roundTrip("original-iphone.mov", {});
  assert.equal(gone.out.current.location, null);
  const kept = await roundTrip("original-iphone.mov", { wipe: false, removeLocation: false });
  assert.ok(kept.out.current.location);
  assert.equal(kept.out.current.model, "iPhone 15 Pro");
});

test("provenance (XMP + C2PA) is kept by default and removable", async () => {
  const v = await open("provenance.mov");
  assert.equal(v.c2pa.generator, "Example_Generator/1.0");
  assert.equal(v.c2pa.ai, true);
  assert.equal(v.xmp.ai, true);
  assert.equal(v.xmp.creatorTool, "Example AI Studio 2.0");
  const kept = await roundTrip("provenance.mov", { set: { title: "x" } });
  assert.ok(kept.out.c2pa && kept.out.xmp, "kept by default");
  const removed = await roundTrip("provenance.mov", { set: { title: "x" }, keepProvenance: false });
  assert.equal(removed.out.c2pa, null);
  assert.equal(removed.out.xmp, null);
});

test("32-bit chunk offsets are upgraded to co64 when they would overflow", async () => {
  const { out } = await roundTrip("moov-end.mov", { faststart: true, set: { title: "big" }, _offsetLimit: 50000 });
  const tables = [];
  const walkAll = (n) => { if (n.type === "stco" || n.type === "co64") tables.push(n.type); (n.children || []).forEach(walkAll); };
  walkAll(out.moov);
  assert.ok(tables.includes("co64"), `tables: ${tables}`);
  assert.equal(out.current.title, "big");
});

test("rewriting is idempotent", async () => {
  const first = await rewrite(await open("capcut-like.mp4"), { set: SET });
  const again = await openVideo(first.blob, "again.mp4");
  const second = await rewrite(again, { set: SET });
  assert.equal(second.blob.size, first.blob.size);
  const a = new Uint8Array(await first.blob.arrayBuffer());
  const b = new Uint8Array(await second.blob.arrayBuffer());
  assert.ok(a.every((x, i) => x === b[i]), "second pass changes nothing");
});

test("rejects files that are not videos", async () => {
  const junk = new Blob([new Uint8Array(64).fill(7)]);
  await assert.rejects(openVideo(junk, "junk.bin"), /MP4 or MOV/);
});

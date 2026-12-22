// Ziti Metadata — page controller.
// Everything happens in this tab: files are read with Blob slices and the output
// is assembled from untouched slices plus a rebuilt movie header.

import { openVideo, rewrite, verify, detectApp } from "./engine/index.js";
import { DEVICES, SOFTWARE_HINT, OFFSETS, offsetLabel, PLATFORMS } from "./ui/presets.js";
import { platformChecks } from "./ui/checks.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const PREFS_KEY = "ziti-metadata/prefs/v1";
const ANDROID = /google|samsung|pixel|oneplus|xiaomi|redmi|motorola|sony|oppo|vivo|huawei|honor|nothing|realme|asus|lg/i;

const state = { video: null, file: null, preview: null, token: 0, timer: 0, filenameTouched: false, sharing: false };

// ---------- formatting ----------

function fmtBytes(n) {
  if (!Number.isFinite(n)) return "";
  const u = ["bytes", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (n >= 1000 && i < u.length - 1) { n /= 1000; i++; }
  return `${i ? n.toFixed(n < 10 ? 2 : 1) : n} ${u[i]}`;
}
const fmtDur = (s) => (s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}` : "—");
const fmtFps = (f) => (f ? `${Math.round(f * 100) / 100} fps` : "—");
const pad = (n) => String(n).padStart(2, "0");

function wallTime(date, offset) {
  const d = new Date(date.getTime() + offset * 60000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}
function fromWallTime(text, offset) {
  const m = String(text || "").match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) - offset * 60000);
}
const localOffset = (date) => -(date || new Date()).getTimezoneOffset();
function fmtWhen(date, offset) {
  if (!date) return null;
  const o = offset ?? localOffset(date);
  return `${wallTime(date, o).replace("T", " ").slice(0, 16)} ${offsetLabel(o).replace("UTC", "")}`;
}
const appish = (s) => !!(s && detectApp(s));

// ---------- form access ----------

const val = (id) => ($(id).value || "").trim();
const setVal = (id, v) => { $(id).value = v ?? ""; };
const on = (id) => $(id).checked;
const num = (id) => {
  const t = val(id).replace(",", ".");
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};

function deviceFamily(make) {
  if (/apple/i.test(make)) return "apple";
  if (ANDROID.test(make)) return "android";
  return "other";
}

function readLocation() {
  const lat = num("f-lat"), lon = num("f-lon"), alt = num("f-alt");
  if (lat == null && lon == null) return { location: null, error: null };
  if (lat == null || lon == null || Number.isNaN(lat) || Number.isNaN(lon)) return { location: null, error: "Enter both a latitude and a longitude, as decimal numbers." };
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return { location: null, error: "Latitude runs from −90 to 90 and longitude from −180 to 180." };
  return { location: { lat, lon, alt: Number.isFinite(alt) ? alt : null }, error: null };
}

function readDate() {
  const offset = Number($("f-tz").value || 0);
  const date = fromWallTime(val("f-date"), offset);
  return { date, offset };
}

function buildOptions() {
  const make = val("f-make");
  const layout = $("o-layout").value;
  const family = deviceFamily(make);
  let styles;
  if (layout === "apple" || (layout === "match" && family === "apple")) styles = { apple: true, udta: false, itunes: false };
  else if (layout === "android" || (layout === "match" && family === "android")) styles = { apple: false, udta: true, itunes: true };
  else styles = { apple: true, udta: true, itunes: true };
  const handlers = $("o-handlers").value === "keep" ? "keep" : layout === "apple" ? "apple" : layout === "android" ? "android" : "auto";
  const { date, offset } = readDate();
  const { location } = readLocation();
  return {
    wipe: on("o-wipe"),
    removeEditorTags: on("o-editor"),
    scrubEncoderSei: on("o-editor"),
    removeLocation: on("o-gps"),
    keepProvenance: on("o-provenance"),
    keepPlatformTags: on("o-platform"),
    fixDates: on("o-dates"),
    faststart: on("o-faststart"),
    handlerNames: handlers,
    compressorName: handlers === "keep" ? "keep" : "auto",
    styles,
    set: {
      make, model: val("f-model"), software: val("f-software"),
      date, dateOffset: offset,
      location, locationAccuracy: state.accuracy && location ? state.accuracy : undefined,
      title: val("f-title"), artist: val("f-artist"), description: val("f-description"),
      copyright: val("f-copyright"), keywords: val("f-keywords"), comment: val("f-comment"), encoder: val("f-encoder"),
    },
  };
}

// ---------- setup ----------

function init() {
  $("makes").innerHTML = Object.keys(DEVICES).map((m) => `<option value="${esc(m)}"></option>`).join("");
  updateModels();
  buildTimezones(localOffset());
  applyPrefs(loadPrefs(), true);

  $("file").addEventListener("change", (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = "";
    if (f) loadFile(f);
  });
  $("original").addEventListener("change", (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = "";
    if (f) loadOriginal(f);
  });

  const drop = $("drop");
  ["dragenter", "dragover"].forEach((t) => document.addEventListener(t, (e) => {
    if (!e.dataTransfer || ![...e.dataTransfer.types].includes("Files")) return;
    e.preventDefault();
    drop.classList.add("is-over");
  }));
  ["dragleave", "drop"].forEach((t) => document.addEventListener(t, () => drop.classList.remove("is-over")));
  document.addEventListener("drop", (e) => {
    if (!e.dataTransfer || !e.dataTransfer.files.length) return;
    e.preventDefault();
    loadFile(e.dataTransfer.files[0]);
  });

  $("form").addEventListener("input", (e) => {
    if (e.target.id === "f-make") updateModels();
    if (e.target.id === "f-filename") state.filenameTouched = true;
    if (e.target.id === "f-lat" || e.target.id === "f-lon") state.accuracy = null;
    if (["f-title", "f-date", "f-tz"].includes(e.target.id)) suggestFilename();
    schedulePreview();
  });
  $("form").addEventListener("change", schedulePreview);
  $("form").addEventListener("submit", (e) => e.preventDefault());

  document.querySelectorAll("[data-date]").forEach((b) => b.addEventListener("click", () => {
    const kind = b.dataset.date;
    if (kind === "clear") setVal("f-date", "");
    else {
      const d = kind === "now" ? new Date() : new Date((state.file && state.file.lastModified) || Date.now());
      setDate(d, localOffset(d));
    }
    suggestFilename();
    schedulePreview();
  }));

  if (navigator.geolocation) $("use-location").addEventListener("click", useMyLocation);
  else $("use-location").hidden = true;
  $("clear-location").addEventListener("click", () => {
    ["f-lat", "f-lon", "f-alt"].forEach((id) => setVal(id, ""));
    state.accuracy = null;
    schedulePreview();
  });

  $("remember").addEventListener("click", rememberPrefs);
  $("forget").addEventListener("click", forgetPrefs);
  $("save").addEventListener("click", () => save(false));
  $("share").addEventListener("click", () => save(true));

  try {
    const probe = new File([new Uint8Array(1)], "probe.mp4", { type: "video/mp4" });
    state.canShare = !!(navigator.canShare && navigator.canShare({ files: [probe] }) && matchMedia("(pointer: coarse)").matches);
  } catch { state.canShare = false; }

  if ("serviceWorker" in navigator && location.protocol === "https:") {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
}

function updateModels() {
  const make = val("f-make").toLowerCase();
  const key = Object.keys(DEVICES).find((k) => k.toLowerCase() === make);
  const list = key ? DEVICES[key] : Object.values(DEVICES).flat();
  $("models").innerHTML = list.map((m) => Array.isArray(m)
    ? `<option value="${esc(m[0])}" label="${esc(m[1])}"></option>`
    : `<option value="${esc(m)}"></option>`).join("");
  $("f-software").placeholder = key === "Apple" ? "26.1" : key ? "16" : "";
  $("software-hint").textContent = (key && SOFTWARE_HINT[key] ? SOFTWARE_HINT[key] + ". " : "") + "Leave a field empty to leave it out.";
}

function buildTimezones(selected) {
  const set = new Set(OFFSETS);
  set.add(selected);
  const here = localOffset();
  $("f-tz").innerHTML = [...set].sort((a, b) => a - b).map((o) =>
    `<option value="${o}"${o === selected ? " selected" : ""}>${offsetLabel(o)}${o === here ? " (this device)" : ""}</option>`).join("");
}

function setDate(date, offset) {
  buildTimezones(offset);
  setVal("f-date", wallTime(date, offset));
}

// ---------- loading ----------

async function loadFile(file) {
  const err = $("load-error");
  err.hidden = true;
  document.body.classList.add("is-busy");
  try {
    const v = await openVideo(file, file.name);
    state.video = v;
    state.file = file;
    state.filenameTouched = false;
    state.accuracy = null;
    prefill(v);
    $("file-name").textContent = file.name;
    $("file-size").textContent = fmtBytes(file.size);
    $("filebar").hidden = false;
    $("workspace").hidden = false;
    $("savebar").hidden = false;
    $("strip-after").hidden = false;
    $("share").hidden = !state.canShare;
    setStatus("");
    $("original-result").textContent = "";
    document.body.classList.add("is-loaded");
    renderRead(v);
    renderChecks(v);
    await updatePreview();
    $("read-title").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  } catch (e) {
    resetView();
    err.textContent = `Couldn't read "${file.name}". ${e.message} Choose an MP4 or MOV exported from your editor.`;
    err.hidden = false;
    $("load").scrollIntoView({ block: "center" });
  } finally {
    document.body.classList.remove("is-busy");
  }
}

function resetView() {
  state.video = null;
  state.file = null;
  state.preview = null;
  state.token++;
  ["filebar", "workspace", "savebar", "strip-after"].forEach((id) => ($(id).hidden = true));
  document.body.classList.remove("is-loaded");
  $("print-before").textContent = "Load a video · its label prints here · nothing leaves this device ·";
}

function prefill(v) {
  const c = v.current;
  const prefs = loadPrefs();
  ["f-make", "f-model", "f-software", "f-date", "f-lat", "f-lon", "f-alt", "f-title", "f-description", "f-comment", "f-encoder", "f-artist", "f-copyright", "f-keywords"].forEach((id) => setVal(id, ""));
  if (c.make && !appish(c.make)) setVal("f-make", c.make);
  if (c.model && !appish(c.model)) setVal("f-model", c.model);
  if (c.software && !appish(c.software)) setVal("f-software", c.software);
  updateModels();
  if (c.date && c.date.getUTCFullYear() > 1971) setDate(c.date, c.dateOffset ?? localOffset(c.date));
  else buildTimezones(localOffset());
  for (const [field, id] of [["title", "f-title"], ["description", "f-description"], ["comment", "f-comment"], ["artist", "f-artist"], ["copyright", "f-copyright"], ["keywords", "f-keywords"]]) {
    const value = c[field];
    if (value && !appish(value) && !/^vid:/i.test(value)) setVal(id, value);
  }
  applyPrefs(prefs, false);
  $("platform-toggle").hidden = !v.entries.some((e) => e.kind === "platform");

  const note = $("location-note");
  if (c.location) {
    note.innerHTML = `This file already has a location (${c.location.lat.toFixed(4)}, ${c.location.lon.toFixed(4)}). It's removed on save unless you put it back. <button type="button" class="chip" id="keep-location">Keep it</button>`;
    $("keep-location").addEventListener("click", () => {
      setVal("f-lat", String(c.location.lat));
      setVal("f-lon", String(c.location.lon));
      setVal("f-alt", c.location.alt != null ? String(c.location.alt) : "");
      schedulePreview();
    });
  } else {
    note.textContent = "Leave empty to keep the place private. Anyone with the file can read it.";
  }
  suggestFilename(true);
}

async function loadOriginal(file) {
  const out = $("original-result");
  out.classList.remove("is-error");
  out.textContent = `Reading ${file.name}…`;
  try {
    const o = await openVideo(file, file.name);
    const c = o.current;
    const got = [];
    if (c.make && !appish(c.make)) { setVal("f-make", c.make); got.push(c.make); }
    if (c.model && !appish(c.model)) { setVal("f-model", c.model); got.push(c.model); }
    if (c.software && !appish(c.software)) setVal("f-software", c.software);
    updateModels();
    let when = null;
    if (c.date && c.date.getUTCFullYear() > 1971) {
      const off = c.dateOffset ?? localOffset(c.date);
      setDate(c.date, off);
      when = fmtWhen(c.date, off);
    }
    let where = "";
    if (c.location && on("copy-location")) {
      setVal("f-lat", String(c.location.lat));
      setVal("f-lon", String(c.location.lon));
      setVal("f-alt", c.location.alt != null ? String(c.location.alt) : "");
      where = " · location copied";
    } else if (c.location) {
      where = " · location left out";
    }
    if (!got.length && !when) {
      out.classList.add("is-error");
      out.textContent = `${file.name} has no camera details to copy. Some apps strip them on export or when sharing; try the file straight from the camera.`;
    } else {
      out.textContent = `Copied from ${file.name}: ${[got.join(" "), when].filter(Boolean).join(" · ")}${where}`;
    }
    suggestFilename();
    schedulePreview();
  } catch (e) {
    out.classList.add("is-error");
    out.textContent = `Couldn't read ${file.name}. ${e.message}`;
  }
}

// ---------- preferences ----------

const PREF_TOGGLES = ["o-wipe", "o-editor", "o-gps", "o-dates", "o-provenance", "o-faststart"];

function loadPrefs() {
  try { return JSON.parse(localStorage.getItem(PREFS_KEY) || "null"); } catch { return null; }
}
function applyPrefs(p, toggles) {
  $("forget").hidden = !p;
  if (!p) return;
  if (toggles) {
    for (const id of PREF_TOGGLES) if (typeof p.toggles?.[id] === "boolean") $(id).checked = p.toggles[id];
    if (p.layout) $("o-layout").value = p.layout;
    if (p.handlers) $("o-handlers").value = p.handlers;
  }
  for (const [k, id] of [["artist", "f-artist"], ["copyright", "f-copyright"], ["keywords", "f-keywords"]]) {
    if (p[k] && !val(id)) setVal(id, p[k]);
  }
}
function rememberPrefs() {
  const p = {
    artist: val("f-artist"), copyright: val("f-copyright"), keywords: val("f-keywords"),
    toggles: Object.fromEntries(PREF_TOGGLES.map((id) => [id, on(id)])),
    layout: $("o-layout").value, handlers: $("o-handlers").value,
  };
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
    $("prefs-status").textContent = "Remembered on this device.";
    $("forget").hidden = false;
  } catch {
    $("prefs-status").textContent = "This browser isn't letting the page store settings.";
  }
}
function forgetPrefs() {
  try { localStorage.removeItem(PREFS_KEY); } catch { /* ignore */ }
  $("forget").hidden = true;
  $("prefs-status").textContent = "Forgotten.";
}

// ---------- location ----------

function useMyLocation() {
  const note = $("location-note");
  note.textContent = "Finding your location…";
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const { latitude, longitude, altitude, accuracy } = pos.coords;
      setVal("f-lat", latitude.toFixed(6));
      setVal("f-lon", longitude.toFixed(6));
      setVal("f-alt", altitude != null ? altitude.toFixed(1) : "");
      state.accuracy = accuracy;
      note.textContent = `Set to where this device is now (within about ${Math.round(accuracy)} m). Anyone with the file can read it.`;
      schedulePreview();
    },
    (err) => {
      note.textContent = err.code === 1
        ? "Location permission was declined. You can type coordinates instead."
        : "Couldn't get a location fix. You can type coordinates instead.";
    },
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
  );
}

// ---------- file name ----------

function extFor(v) {
  const m = (state.file && state.file.name.match(/\.(mp4|mov|m4v)$/i)) || null;
  if (m) return m[1].toLowerCase() === "m4v" ? "m4v" : v.isQuickTime ? "mov" : m[1].toLowerCase();
  return v.isQuickTime ? "mov" : "mp4";
}

function suggestFilename(force) {
  if (!state.video || (state.filenameTouched && !force)) return;
  const v = state.video;
  const ext = extFor(v);
  const original = state.file.name.replace(/\.[^.]+$/, "");
  const title = val("f-title");
  const { date, offset } = readDate();
  let base;
  if (title) base = title;
  else if (!appish(original) && !/^[0-9a-f-]{20,}$/i.test(original)) base = original;
  else if (date) base = `VID_${wallTime(date, offset).replace(/[-:]/g, "").replace("T", "_")}`;
  else base = "video";
  setVal("f-filename", `${base}.${ext}`);
}

function outputName() {
  const v = state.video;
  let name = val("f-filename").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim();
  if (!name) name = "video";
  if (!/\.(mp4|mov|m4v)$/i.test(name)) name += `.${extFor(v)}`;
  return name;
}

// ---------- rendering: read ----------

const SEVERITY = {
  high: "Editor record", privacy: "Privacy", provenance: "Provenance", medium: "Editor trace", low: "Minor trace", info: "Note",
};

function renderRead(v) {
  const vid = v.video, aud = v.audio;
  const facts = [
    ["Container", `${v.isQuickTime ? "MOV" : "MP4"} · ${v.brand.major.trim() || "?"}`],
    ["Length", fmtDur(v.durationSec)],
    ["Size", fmtBytes(v.size)],
    ["Picture", vid ? `${vid.displayWidth}×${vid.displayHeight}${vid.header.rotation ? ` (rotated ${vid.header.rotation}°)` : ""}` : "None"],
    ["Frame rate", vid ? `${fmtFps(vid.fps)}${vid.vfr ? " (variable)" : ""}` : "—"],
    ["Video", vid ? `${vid.codecLabel}${vid.sample && vid.sample.profile ? " " + vid.sample.profile : ""}` : "—"],
    ["Bitrate", vid && vid.bitrate ? `${(vid.bitrate / 1e6).toFixed(1)} Mbps` : "—"],
    ["Audio", aud ? `${aud.codecLabel}${aud.sample && aud.sample.sampleRate ? " " + Math.round(aud.sample.sampleRate / 100) / 10 + " kHz" : ""}${aud.sample && aud.sample.channels ? " · " + (aud.sample.channels === 1 ? "mono" : aud.sample.channels === 2 ? "stereo" : aud.sample.channels + " ch") : ""}` : "None"],
    ["Colour", vid ? vid.hdr || "SDR" : "—"],
    ["Device", [v.current.make, v.current.model].filter((x) => x && !appish(x)).join(" ") || "Not recorded"],
    ["Date", fmtWhen(v.current.date && v.current.date.getUTCFullYear() > 1971 ? v.current.date : null, v.current.dateOffset) || "Not recorded"],
    ["Index", v.fragmented ? "Fragmented" : v.moovFirst ? "At the front" : "At the end"],
  ];
  $("facts").innerHTML = facts.map(([k, x]) => `<div><dt>${esc(k)}</dt><dd>${esc(x)}</dd></div>`).join("");

  $("tells").innerHTML = v.fingerprints.length
    ? v.fingerprints.map((f, i) => `
      <li class="tell" data-i="${i}">
        <div class="tell__top">
          <span class="tag tag--${esc(f.severity)}">${esc(SEVERITY[f.severity] || f.severity)}</span>
          <span class="tell__title">${esc(f.title)}</span>
          <span class="fate" data-fate></span>
        </div>
        <p class="tell__detail">${esc(f.detail)}</p>
      </li>`).join("")
    : `<li class="tells__empty">Nothing here points back to an editing app.</li>`;

  renderAllTags(v);
}

function renderAllTags(v) {
  const groups = new Map();
  const add = (g, label, key, value) => {
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push({ label, key, value });
  };
  for (const e of v.entries) add(`${e.group}${e.scope === "track" ? " (track)" : ""}`, e.label, e.key, e.value);
  add("Container", "Brand", "ftyp", `${v.brand.major} ${v.brand.compatible.join(" ")}`.trim());
  add("Container", "Created", "mvhd", v.movie.creation ? new Date((v.movie.creation - 2082844800) * 1000).toISOString() : "0 (none)");
  for (const t of v.tracks) {
    add("Container", `Track ${t.id} label`, "hdlr", `${t.handler} · "${t.handlerName}"`);
    if (t.sample && t.sample.compressorName) add("Container", `Track ${t.id} compressor`, "stsd", t.sample.compressorName);
    if (t.sample && t.sample.vendor && /[A-Za-z]/.test(t.sample.vendor)) add("Container", `Track ${t.id} vendor`, "stsd", t.sample.vendor);
  }
  for (const u of v.uuids) add("Provenance", u.kind === "xmp" ? "XMP packet" : u.kind === "c2pa" ? "Content Credentials" : "UUID box", "uuid", u.kind === "c2pa" ? (u.c2pa && u.c2pa.generator) || "present" : u.kind === "xmp" ? (u.xmp && (u.xmp.creatorTool || u.xmp.digitalSourceType)) || "present" : u.uuid);
  for (const s of v.sei) add("Video stream", "Encoder text", s.inConfig ? "hvcC/avcC" : "SEI", s.text);

  $("all-tags").innerHTML = [...groups].map(([g, rows]) => `
    <table class="tagtable">
      <caption>${esc(g)}</caption>
      <tbody>${rows.map((r) => `<tr><th scope="row">${esc(r.label)}<span class="key">${esc(r.key)}</span></th><td>${esc(String(r.value ?? "").slice(0, 400))}</td></tr>`).join("")}</tbody>
    </table>`).join("");
}

// ---------- rendering: strips ----------

function stripItems(v) {
  const items = [];
  const device = [v.current.make, v.current.model].filter((x) => x && !appish(x)).join(" ");
  items.push({ text: device || "No device", id: "device", value: device });
  if (v.current.software && !appish(v.current.software)) items.push({ text: v.current.software, id: "software", value: v.current.software });
  const date = v.current.date && v.current.date.getUTCFullYear() > 1971 ? fmtWhen(v.current.date, v.current.dateOffset) : null;
  items.push({ text: date || "No date", id: "date", value: date });
  if (v.current.location) {
    const l = `${v.current.location.lat.toFixed(4)} ${v.current.location.lon.toFixed(4)}`;
    items.push({ text: l, id: "location", value: l });
  }
  if (v.current.title) items.push({ text: v.current.title, id: "title", value: v.current.title });
  if (v.current.artist) items.push({ text: v.current.artist, id: "artist", value: v.current.artist });
  for (const f of v.fingerprints) {
    if (["editor", "encoder", "sei", "c2pa", "xmp", "platform"].includes(f.kind)) items.push({ text: f.title, id: `tell:${f.title}`, tell: true });
  }
  const vid = v.video;
  if (vid) items.push({ text: `${vid.displayWidth}×${vid.displayHeight} · ${fmtFps(vid.fps)} · ${vid.codecLabel}${vid.hdr ? " · " + vid.hdr : ""}`, id: "tech", tech: true });
  return items;
}

function printHtml(items, mark) {
  return "▸ " + items.map((it) => {
    const t = esc(it.text);
    const m = mark(it);
    return m === "strike" ? `<s>${t}</s>` : m === "new" ? `<span class="new">${t}</span>` : t;
  }).join(" · ") + " ◂";
}

function renderStrips(v, out) {
  const before = stripItems(v);
  if (!out) {
    $("print-before").innerHTML = printHtml(before, () => null);
    return;
  }
  const after = stripItems(out);
  const afterById = new Map(after.map((i) => [i.id, i]));
  const beforeById = new Map(before.map((i) => [i.id, i]));
  $("print-before").innerHTML = printHtml(before, (it) => {
    if (it.tech) return null;
    const a = afterById.get(it.id);
    if (!a) return "strike";
    if (!it.tell && a.value !== it.value) return "strike";
    return null;
  });
  $("print-after").innerHTML = printHtml(after, (it) => {
    if (it.tech || it.tell) return null;
    const b = beforeById.get(it.id);
    return !b || b.value !== it.value ? (it.value ? "new" : null) : null;
  });
}

// ---------- rendering: preview, changes, checks ----------

function schedulePreview() {
  clearTimeout(state.timer);
  state.timer = setTimeout(updatePreview, 220);
}

async function updatePreview() {
  if (!state.video) return;
  const token = ++state.token;
  const opts = buildOptions();
  const loc = readLocation();
  const note = $("location-note");
  if (loc.error) note.textContent = loc.error;
  const mapLink = $("map-link");
  if (loc.location) {
    const { lat, lon } = loc.location;
    mapLink.href = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=16/${lat}/${lon}`;
    mapLink.hidden = false;
  } else mapLink.hidden = true;
  try {
    const result = await rewrite(state.video, opts);
    const out = await openVideo(result.blob, "preview");
    if (token !== state.token) return;
    state.preview = { result, out };
    renderStrips(state.video, out);
    renderFates(state.video, out, opts);
    renderChanges(result);
  } catch (e) {
    if (token !== state.token) return;
    setStatus(`This combination can't be written: ${e.message}`, "error");
  }
}

function renderFates(v, out, opts) {
  const remaining = new Set(out.fingerprints.map((f) => f.title));
  document.querySelectorAll(".tell").forEach((li) => {
    const f = v.fingerprints[Number(li.dataset.i)];
    const el = li.querySelector("[data-fate]");
    if (!f || !el) return;
    let text, cls;
    // Gaps (no date, no device, broken or mismatched dates) get filled in, not cleared.
    const gap = f.kind === "date" || f.kind === "device";
    if (!remaining.has(f.title)) { text = gap ? "Fixed on save" : "Cleared on save"; cls = "fate--cleared"; }
    else if (gap && f.title.startsWith("No ")) { text = "Still empty"; cls = "fate--stays"; }
    else if (f.kind === "hdr" || f.kind === "vfr") { text = "Fix in your export"; cls = "fate--stays"; }
    else if ((f.kind === "c2pa" || f.kind === "xmp") && opts.keepProvenance) { text = "Kept"; cls = "fate--stays"; }
    else if (f.kind === "platform" && opts.keepPlatformTags) { text = "Kept"; cls = "fate--stays"; }
    else { text = "Stays"; cls = "fate--stays"; }
    el.textContent = text;
    el.className = `fate ${cls}`;
  });
}

function renderChanges(r) {
  const rows = [];
  const byField = new Map();
  for (const w of r.written) {
    if (!byField.has(w.field)) byField.set(w.field, { value: w.value, styles: [] });
    byField.get(w.field).styles.push(w.style);
  }
  const FIELD = { make: "Make", model: "Model", software: "Software", date: "Date", location: "Location", title: "Title", artist: "Creator", description: "Description", comment: "Comment", copyright: "Copyright", keywords: "Keywords", encoder: "Encoder" };
  for (const [field, w] of byField) rows.push(`<li class="w"><b>Writes</b><span>${esc(FIELD[field] || field)}: <code>${esc(w.value)}</code></span></li>`);
  const seen = new Set();
  for (const x of r.removed) {
    const k = `${x.label}|${x.value}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const value = String(x.value ?? "");
    rows.push(`<li class="r"><b>Removes</b><span>${esc(x.label)}${x.label !== x.key ? ` <code>${esc(x.key)}</code>` : ""}${value ? `: ${esc(value.slice(0, 80))}${value.length > 80 ? "…" : ""}` : ""}</span></li>`);
  }
  for (const c of r.changes) rows.push(`<li class="f"><b>Fixes</b><span>${esc(c)}</span></li>`);
  rows.push(`<li class="f"><b>Keeps</b><span>Audio and video data, copied byte for byte.</span></li>`);
  $("changes").innerHTML = `<ul class="changelist">${rows.join("")}</ul>`;

  const writes = byField.size, removes = seen.size;
  $("save-summary").innerHTML = writes || removes || r.changes.length
    ? `<strong>Writes ${writes} · removes ${removes}</strong> · media copied byte for byte`
    : `<strong>No changes yet.</strong> Saving makes an identical copy.`;
}

function renderChecks(v) {
  const rows = platformChecks(v);
  const glyph = { pass: "✓", warn: "!", fail: "✕", info: "i" };
  const word = { pass: "Ready", warn: "Check", fail: "Problem", info: "Note" };
  const head = `<thead><tr><th scope="col"><span class="visually-hidden">Check</span></th>${PLATFORMS.map((p) => `<th scope="col" title="${esc(p.full)}">${esc(p.name)}</th>`).join("")}</tr></thead>`;
  const body = rows.map((r) => `<tr><th scope="row">${esc(r.label)}</th>${PLATFORMS.map((p) => {
    const c = r.cells[p.id];
    return `<td title="${esc(c.text)}"><span class="st st--${c.status}" aria-hidden="true">${glyph[c.status]}</span><span class="visually-hidden">${word[c.status]}: ${esc(c.text)}</span></td>`;
  }).join("")}</tr>`).join("");
  const notes = [];
  for (const r of rows) {
    const bad = PLATFORMS.filter((p) => r.cells[p.id].status === "warn" || r.cells[p.id].status === "fail");
    if (!bad.length) continue;
    const texts = [...new Set(bad.map((p) => r.cells[p.id].text))];
    for (const t of texts) {
      const who = bad.filter((p) => r.cells[p.id].text === t).map((p) => p.name).join(", ");
      notes.push(`<li><span class="who">${esc(r.label)} · ${esc(who)}</span><span>${esc(t)}</span></li>`);
    }
  }
  $("checks").innerHTML = `<table class="matrix"><caption class="visually-hidden">Upload readiness by platform</caption>${head}<tbody>${body}</tbody></table>` +
    (notes.length ? `<ul class="checknotes">${notes.join("")}</ul>` : `<p class="checks__ok">Ready for all three.</p>`);
}

// ---------- saving ----------

function setStatus(text, kind) {
  const el = $("save-status");
  el.textContent = text;
  el.className = `savebar__status${kind ? " is-" + kind : ""}`;
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 120000);
}

async function save(share) {
  if (!state.video) return;
  const loc = readLocation();
  if (loc.error) {
    setStatus(loc.error, "error");
    $("f-lat").focus();
    return;
  }
  const buttons = [$("save"), $("share")];
  buttons.forEach((b) => (b.disabled = true));
  setStatus("Writing and checking…");
  try {
    const result = await rewrite(state.video, buildOptions());
    const check = await verify(state.video, result.blob);
    if (!check.ok) {
      setStatus(`Stopped before saving: ${check.problems[0]}. Nothing was written.`, "error");
      return;
    }
    const name = outputName();
    if (share) {
      const file = new File([result.blob], name, { type: result.blob.type });
      try {
        await navigator.share({ files: [file] });
      } catch (e) {
        if (e && e.name === "AbortError") { setStatus("Share cancelled."); return; }
        throw e;
      }
    } else {
      download(result.blob, name);
    }
    setStatus(`${share ? "Shared" : "Saved"} ${name} · ${fmtBytes(result.blob.size)} · media checked unchanged`, "ok");
    const strip = $("strip-after");
    strip.classList.remove("is-exposing");
    void strip.offsetWidth;
    strip.classList.add("is-exposing");
  } catch (e) {
    setStatus(`Couldn't save: ${e.message}`, "error");
  } finally {
    buttons.forEach((b) => (b.disabled = false));
  }
}

init();

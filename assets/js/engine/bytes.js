// Low-level byte helpers shared by the MP4/MOV engine.
// Everything is big-endian, as ISO-BMFF / QuickTime require.

export const EMPTY = new Uint8Array(0);
export const utf8 = new TextEncoder();
const utf8Dec = new TextDecoder("utf-8", { fatal: false });

export function decodeUtf8(bytes) {
  return utf8Dec.decode(bytes);
}

// Four-character codes are Latin-1 (so 0xA9 reads as ©).
export function fourcc(b, o) {
  return String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
}

export function fourccBytes(s) {
  const out = new Uint8Array(4);
  for (let i = 0; i < 4; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

export const u8 = (b, o) => b[o];
export const u16 = (b, o) => (b[o] << 8) | b[o + 1];
export const i16 = (b, o) => {
  const v = u16(b, o);
  return v & 0x8000 ? v - 0x10000 : v;
};
export const u32 = (b, o) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
export const i32 = (b, o) => u32(b, o) | 0;
export const u64 = (b, o) => u32(b, o) * 4294967296 + u32(b, o + 4);

export function w16(b, o, v) {
  b[o] = (v >>> 8) & 0xff;
  b[o + 1] = v & 0xff;
}
export function w32(b, o, v) {
  b[o] = (v >>> 24) & 0xff;
  b[o + 1] = (v >>> 16) & 0xff;
  b[o + 2] = (v >>> 8) & 0xff;
  b[o + 3] = v & 0xff;
}
export function w64(b, o, v) {
  w32(b, o, Math.floor(v / 4294967296));
  w32(b, o + 4, v >>> 0);
}

export function concat(parts) {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

// Build a box: 8-byte header, or 16-byte header when it would overflow 32 bits.
export function makeBox(type, ...payloads) {
  const body = payloads.length === 1 ? payloads[0] : concat(payloads);
  const small = body.length + 8 <= 0xffffffff;
  const head = new Uint8Array(small ? 8 : 16);
  if (small) {
    w32(head, 0, body.length + 8);
    head.set(fourccBytes(type), 4);
  } else {
    w32(head, 0, 1);
    head.set(fourccBytes(type), 4);
    w64(head, 8, body.length + 16);
  }
  return concat([head, body]);
}

export function uint32Bytes(v) {
  const b = new Uint8Array(4);
  w32(b, 0, v);
  return b;
}

export function hex(bytes) {
  return Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join("");
}

// Printable preview for unknown binary atoms. Returns null when the bytes are mostly binary.
export function printable(bytes, max = 400) {
  if (!bytes || !bytes.length) return "";
  const text = decodeUtf8(bytes.subarray(0, Math.min(bytes.length, max * 4)));
  let good = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0);
    if (c === 0xfffd) continue;
    if (c >= 32 || c === 9 || c === 10 || c === 13) good++;
  }
  const clean = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffd]+/g, " ").trim();
  if (!clean || good / Math.max(1, text.length) < 0.75) return null;
  return clean.length > max ? clean.slice(0, max) + "…" : clean;
}

export async function readRange(blob, start, end) {
  return new Uint8Array(await blob.slice(start, end).arrayBuffer());
}

// QuickTime epoch is 1904-01-01T00:00:00Z.
export const QT_EPOCH_OFFSET = 2082844800; // seconds between 1904 and 1970

export function qtToDate(secs) {
  if (!secs) return null;
  return new Date((secs - QT_EPOCH_OFFSET) * 1000);
}

export function dateToQt(date) {
  return Math.max(0, Math.round(date.getTime() / 1000) + QT_EPOCH_OFFSET);
}

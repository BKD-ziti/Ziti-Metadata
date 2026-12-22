// Box tree: parse and serialize ISO-BMFF / QuickTime atoms.
// Only the `moov` box (and other small boxes) are held in memory.
// Media data (`mdat`) is never read in full: it stays a Blob slice.

import { EMPTY, fourcc, u32, u64, concat, makeBox, readRange, hex } from "./bytes.js";

// Boxes whose payload is a plain list of child boxes.
const CONTAINERS = new Set([
  "moov", "trak", "mdia", "minf", "stbl", "udta", "edts", "dinf",
  "mvex", "moof", "traf", "mfra", "tref", "sinf", "schi", "gmhd", "ilst",
]);

const VALID_4CC = /^[\x20-\x7e\xa9]{4}$/;

export function isValidType(t) {
  return VALID_4CC.test(t);
}

// QuickTime `meta` has no version/flags; ISO `meta` is a FullBox. Detect which.
function metaPrefixLength(b, start, end) {
  if (end - start >= 8 && fourcc(b, start + 4) === "hdlr") return 0;
  if (end - start >= 12 && fourcc(b, start + 8) === "hdlr") return 4;
  if (end - start >= 8) {
    const sz = u32(b, start);
    if (sz >= 8 && start + sz <= end && isValidType(fourcc(b, start + 4)) && u32(b, start) !== 0) return 0;
  }
  return 4;
}

function readHeader(b, pos, end, anyType = false) {
  if (pos + 8 > end) return null;
  let size = u32(b, pos);
  const type = fourcc(b, pos + 4);
  let header = 8;
  if (size === 1) {
    if (pos + 16 > end) return null;
    size = u64(b, pos + 8);
    header = 16;
  } else if (size === 0) {
    size = end - pos;
  }
  if (size < header || pos + size > end || (!anyType && !isValidType(type))) return null;
  return { size, type, header };
}

// Parse children of a container payload into nodes. Unparseable tails are preserved.
export function parseChildren(b, start, end, depth = 0, anyType = false) {
  const nodes = [];
  let pos = start;
  while (pos < end) {
    const h = readHeader(b, pos, end, anyType);
    if (!h) break;
    nodes.push(parseNode(b, pos, h, depth));
    pos += h.size;
  }
  const trailer = pos < end ? b.subarray(pos, end) : EMPTY;
  return { nodes, trailer };
}

function parseNode(b, pos, h, depth) {
  const payloadStart = pos + h.header;
  const payloadEnd = pos + h.size;
  const node = { type: h.type, offset: pos, size: h.size, children: null, payload: null, prefix: EMPTY, trailer: EMPTY };
  if (depth < 12 && (CONTAINERS.has(h.type) || h.type === "meta")) {
    let cStart = payloadStart;
    if (h.type === "meta") {
      const pl = metaPrefixLength(b, payloadStart, payloadEnd);
      node.prefix = b.subarray(payloadStart, payloadStart + pl);
      node.isoMeta = pl === 4;
      cStart += pl;
    }
    // `ilst` children in iTunes/mdta metadata are themselves containers of `data` boxes.
    // Items inside `ilst` may be named by a binary key index rather than a 4CC.
    const { nodes, trailer } = parseChildren(b, cStart, payloadEnd, depth + 1, h.type === "ilst");
    if (h.type === "ilst") {
      for (const item of nodes) {
        if (!item.children) {
          const sub = parseChildren(item.payload, 0, item.payload.length, depth + 2);
          if (sub.nodes.length && !sub.trailer.length) {
            item.children = sub.nodes;
            item.payload = null;
          }
        }
      }
    }
    node.children = nodes;
    node.trailer = trailer;
  } else {
    node.payload = b.subarray(payloadStart, payloadEnd);
  }
  return node;
}

export function parseBox(bytes) {
  const h = readHeader(bytes, 0, bytes.length);
  if (!h) throw new Error("Not a valid box");
  return parseNode(bytes, 0, h, 0);
}

export function serialize(node) {
  if (node.children) {
    return makeBox(node.type, concat([node.prefix || EMPTY, ...node.children.map(serialize), node.trailer || EMPTY]));
  }
  return makeBox(node.type, node.payload || EMPTY);
}

export function leaf(type, payload) {
  return { type, children: null, payload, prefix: EMPTY, trailer: EMPTY };
}

export function container(type, children, prefix = EMPTY) {
  return { type, children, payload: null, prefix, trailer: EMPTY };
}

export function child(node, type) {
  return node && node.children ? node.children.find((c) => c.type === type) || null : null;
}

export function childrenOf(node, type) {
  return node && node.children ? node.children.filter((c) => c.type === type) : [];
}

export function path(node, ...types) {
  let n = node;
  for (const t of types) {
    n = child(n, t);
    if (!n) return null;
  }
  return n;
}

export function walk(node, fn, trail = []) {
  fn(node, trail);
  if (node.children) for (const c of node.children) walk(c, fn, [...trail, node]);
}

// Scan top-level boxes by reading only their headers from the Blob.
export async function scanTopLevel(blob) {
  const boxes = [];
  const total = blob.size;
  let pos = 0;
  let malformed = null;
  while (pos + 8 <= total) {
    const h = await readRange(blob, pos, Math.min(pos + 32, total));
    let size = u32(h, 0);
    const type = fourcc(h, 4);
    let header = 8;
    if (!isValidType(type)) {
      malformed = `Unrecognised data at byte ${pos}`;
      break;
    }
    if (size === 1) {
      if (h.length < 16) break;
      size = u64(h, 8);
      header = 16;
    } else if (size === 0) {
      size = total - pos;
    }
    if (size < header) {
      malformed = `Invalid box size at byte ${pos}`;
      break;
    }
    let truncated = false;
    if (pos + size > total) {
      truncated = true;
      size = total - pos;
    }
    const box = { type, start: pos, size, header, truncated };
    if (type === "uuid" && h.length >= header + 16) box.uuid = hex(h.subarray(header, header + 16));
    boxes.push(box);
    pos += size;
    if (boxes.length > 200000) {
      malformed = "Too many top-level boxes";
      break;
    }
  }
  if (pos < total) boxes.push({ type: "(trailing)", start: pos, size: total - pos, header: 0, truncated: false });
  return { boxes, malformed };
}

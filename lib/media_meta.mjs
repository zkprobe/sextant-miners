// Byte-level metadata reader for the media provenance miner. No dependencies.
// Reads JPEG segments, PNG chunks, WebP RIFF chunks and ISO BMFF boxes, then decodes what matters for provenance:
// EXIF (TIFF IFDs), XMP packets, C2PA manifest stores (JUMBF boxes with CBOR claims and assertions) and PNG text
// chunks written by image generators. A generic scan of the bytes backs up every format-specific parser.
import { inflateSync } from "node:zlib";

const TAGS = {
  0x010e: "ImageDescription", 0x010f: "Make", 0x0110: "Model", 0x0131: "Software", 0x0132: "DateTime", 0x013b: "Artist",
  0x8298: "Copyright", 0x8769: "ExifIFD", 0x8825: "GPSIFD", 0x9003: "DateTimeOriginal", 0x9004: "DateTimeDigitized",
  0x9286: "UserComment", 0xa431: "BodySerialNumber", 0xa433: "LensMake", 0xa434: "LensModel", 0x829a: "ExposureTime",
  0x829d: "FNumber", 0x8827: "ISO", 0x920a: "FocalLength", 0xa420: "ImageUniqueID", 0x9c9c: "XPComment", 0x9c9b: "XPTitle",
};
const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };

// EXIF: a TIFF header followed by IFD0, the Exif sub-IFD and the GPS sub-IFD.
export function parseTiff(buf) {
  if (!buf || buf.length < 8) return null;
  const le = buf[0] === 0x49 && buf[1] === 0x49;
  if (!le && !(buf[0] === 0x4d && buf[1] === 0x4d)) return null;
  const u16 = (o) => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
  const u32 = (o) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
  if (u16(2) !== 42) return null;
  const out = {};
  const seen = new Set();
  const readIfd = (off, depth) => {
    if (depth > 3 || off <= 0 || off + 2 > buf.length || seen.has(off)) return;
    seen.add(off);
    const n = u16(off);
    for (let i = 0; i < n && i < 400; i++) {
      const e = off + 2 + i * 12;
      if (e + 12 > buf.length) break;
      const tag = u16(e), type = u16(e + 2), count = u32(e + 4);
      const name = TAGS[tag];
      if (!name) continue;
      const size = (TYPE_SIZE[type] || 1) * count;
      const vo = size <= 4 ? e + 8 : u32(e + 8);
      if (vo + Math.min(size, 4) > buf.length) continue;
      if (name === "ExifIFD" || name === "GPSIFD") {
        if (name === "GPSIFD") out.GPS = true;
        readIfd(u32(e + 8), depth + 1);
        continue;
      }
      let v;
      if (type === 2) v = buf.subarray(vo, Math.min(vo + count, buf.length)).toString("latin1").replace(/\0+$/, "").trim();
      else if (type === 3) v = u16(vo);
      else if (type === 4) v = u32(vo);
      else if (type === 5 || type === 10) { const a = u32(vo), b = u32(vo + 4); v = b ? Number((a / b).toPrecision(6)) : a; }
      else if (type === 7 || type === 1) {
        const raw = buf.subarray(vo, Math.min(vo + Math.min(count, 2000), buf.length));
        if (name === "UserComment") v = raw.subarray(8).toString(/^UNICODE/.test(raw.toString("latin1", 0, 8)) ? "utf16le" : "latin1").replace(/\0+/g, "").trim();
        else if (name.startsWith("XP")) v = raw.toString("utf16le").replace(/\0+/g, "").trim();
        else v = raw.toString("latin1").replace(/\0+/g, "").trim();
      } else continue;
      if (v !== "" && v != null) out[name] = typeof v === "string" ? v.slice(0, 600) : v;
    }
    const next = off + 2 + n * 12;
    if (depth === 0 && next + 4 <= buf.length) { const nx = u32(next); if (nx && nx < buf.length) readIfd(nx, depth + 3); }
  };
  try { readIfd(u32(4), 0); } catch { /* truncated */ }
  return Object.keys(out).length ? out : null;
}

// XMP: pull the fields that matter for provenance with regular expressions over the packet text.
const XMP_FIELDS = [
  "Iptc4xmpExt:DigitalSourceType", "Iptc4xmpExt:AISystemUsed", "Iptc4xmpExt:AISystemVersionUsed", "Iptc4xmpExt:AIPromptInformation",
  "xmp:CreatorTool", "tiff:Make", "tiff:Model", "exifEX:LensModel", "aux:Lens", "photoshop:Credit", "photoshop:Source",
  "dc:creator", "dc:description", "dc:title", "dc:rights", "xmp:CreateDate", "photoshop:DateCreated", "exif:DateTimeOriginal",
  "stEvt:softwareAgent", "stEvt:action", "stEvt:changed", "xmpMM:DerivedFrom", "crs:ProcessVersion", "plus:DataMining",
  "GCamera:SpecialTypeID", "Item:Semantic",
];
function xmpValues(xml, name) {
  const vals = [];
  const esc = name.replace(":", "\\:");
  for (const m of xml.matchAll(new RegExp(`${esc}="([^"]*)"`, "g"))) vals.push(m[1]);
  for (const m of xml.matchAll(new RegExp(`<${esc}[^>]*?rdf:resource="([^"]*)"`, "g"))) vals.push(m[1]);
  for (const m of xml.matchAll(new RegExp(`<${esc}(?:\\s[^>]*)?>([\\s\\S]*?)</${esc}>`, "g"))) {
    const inner = m[1];
    const lis = [...inner.matchAll(/<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/g)].map((x) => x[1]);
    for (const v of lis.length ? lis : [inner]) { const t = v.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(); if (t) vals.push(t); }
  }
  return [...new Set(vals.map(decodeXml))].slice(0, 20);
}
const decodeXml = (s) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, "&");

export function parseXmp(text) {
  const xml = String(text || "");
  if (!/x:xmpmeta|rdf:RDF/.test(xml)) return null;
  const out = {};
  for (const f of XMP_FIELDS) { const v = xmpValues(xml, f); if (v.length) out[f] = v.length === 1 ? v[0] : v; }
  out._length = xml.length;
  return out;
}

// Minimal CBOR decoder for C2PA claims and assertions. Byte strings are summarised by length.
function decodeCbor(buf, start = 0, depthLimit = 12) {
  let p = start;
  const readLen = (ai) => {
    if (ai < 24) return ai;
    if (ai === 24) return buf[p++];
    if (ai === 25) { const v = buf.readUInt16BE(p); p += 2; return v; }
    if (ai === 26) { const v = buf.readUInt32BE(p); p += 4; return v; }
    if (ai === 27) { const v = Number(buf.readBigUInt64BE(p)); p += 8; return v; }
    if (ai === 31) return -1;
    throw new Error("cbor length");
  };
  const item = (depth) => {
    if (p >= buf.length) throw new Error("cbor eof");
    if (depth > depthLimit) throw new Error("cbor depth");
    const ib = buf[p++], mt = ib >> 5, ai = ib & 31;
    if (mt === 7) {
      if (ai === 20) return false; if (ai === 21) return true; if (ai === 22 || ai === 23) return null;
      if (ai === 25) { p += 2; return 0; }
      if (ai === 26) { const v = buf.readFloatBE(p); p += 4; return v; }
      if (ai === 27) { const v = buf.readDoubleBE(p); p += 8; return v; }
      if (ai === 31) return Symbol.for("break");
      return null;
    }
    const len = readLen(ai);
    if (mt === 0) return len;
    if (mt === 1) return -1 - len;
    if (mt === 2 || mt === 3) {
      if (len < 0) { const parts = []; for (;;) { const x = item(depth + 1); if (x === Symbol.for("break")) break; parts.push(x); } return mt === 3 ? parts.join("") : { bytes: parts.length }; }
      const s = buf.subarray(p, p + len); p += len;
      return mt === 3 ? s.toString("utf8") : { bytes: len };
    }
    if (mt === 4) {
      const arr = [];
      for (let i = 0; len < 0 || i < len; i++) { const x = item(depth + 1); if (x === Symbol.for("break")) break; if (arr.length < 200) arr.push(x); }
      return arr;
    }
    if (mt === 5) {
      const obj = {};
      for (let i = 0; len < 0 || i < len; i++) { const k = item(depth + 1); if (k === Symbol.for("break")) break; const v = item(depth + 1); obj[String(k)] = v; }
      return obj;
    }
    if (mt === 6) return item(depth + 1); // tag: keep the tagged value
    return null;
  };
  return item(0);
}

// JUMBF superboxes: 'jumb' holds a 'jumd' description (type UUID, toggles, label) and content boxes.
function readBoxes(buf, start, end, depth, out, path) {
  let p = start;
  while (p + 8 <= end && depth < 8) {
    let size = buf.readUInt32BE(p);
    const type = buf.toString("latin1", p + 4, p + 8);
    let head = 8;
    if (size === 1 && p + 16 <= end) { size = Number(buf.readBigUInt64BE(p + 8)); head = 16; }
    if (size === 0) size = end - p;
    if (size < head || p + size > end) break;
    const ds = p + head, de = p + size;
    if (type === "jumb") {
      let label = "";
      let q = ds;
      if (buf.toString("latin1", ds + 4, ds + 8) === "jumd") {
        const dsz = buf.readUInt32BE(ds);
        const toggles = buf[ds + 8 + 16];
        if (toggles & 0x02) { let z = ds + 8 + 17; while (z < ds + dsz && buf[z] !== 0) z++; label = buf.toString("utf8", ds + 8 + 17, z); }
        q = ds + dsz;
      }
      const node = { label, path: [...path, label].join("/"), children: [] };
      out.push(node);
      readBoxes(buf, q, de, depth + 1, node.children, [...path, label]);
    } else if (type === "cbor" || type === "json") {
      let value = null;
      try { value = type === "cbor" ? decodeCbor(buf.subarray(ds, de)) : JSON.parse(buf.toString("utf8", ds, de)); } catch { value = null; }
      out.push({ content: type, value, start: ds, end: de });
    } else {
      out.push({ content: type, start: ds, end: de });
    }
    p += size;
  }
  return out;
}

function x509Names(buf) {
  // Organization (2.5.4.10) and common name (2.5.4.3) strings inside DER certificates.
  const names = [];
  for (let i = 0; i + 7 < buf.length; i++) {
    if (buf[i] === 0x06 && buf[i + 1] === 0x03 && buf[i + 2] === 0x55 && buf[i + 3] === 0x04 && (buf[i + 4] === 0x0a || buf[i + 4] === 0x03)) {
      const tag = buf[i + 5], len = buf[i + 6];
      if ([0x0c, 0x13, 0x14, 0x16].includes(tag) && len > 0 && len < 128) names.push({ kind: buf[i + 4] === 0x0a ? "O" : "CN", value: buf.toString("utf8", i + 7, i + 7 + len) });
    }
  }
  return names;
}

export function parseC2pa(jumbf) {
  if (!jumbf || jumbf.length < 16) return null;
  const tree = readBoxes(jumbf, 0, jumbf.length, 0, [], []);
  const store = tree.find((n) => n.label === "c2pa") || tree[0];
  if (!store || !store.children) return null;
  const manifests = store.children.filter((n) => n.children);
  const result = { present: true, manifests: manifests.length, claimGenerators: [], actions: [], digitalSourceTypes: [], softwareAgents: [], signers: [], titles: [], ingredients: 0, labels: [] };
  const sigBoxes = [];
  for (const m of manifests) {
    for (const part of m.children || []) {
      if (!part.children) continue;
      const label = part.label || "";
      const content = part.children.find((c) => c.content === "cbor" || c.content === "json");
      if (/^c2pa\.claim/.test(label) && content?.value) {
        const c = content.value;
        if (typeof c.claim_generator === "string") result.claimGenerators.push(c.claim_generator);
        const info = c.claim_generator_info;
        for (const g of Array.isArray(info) ? info : info ? [info] : []) if (g && g.name) result.claimGenerators.push(`${g.name}${g.version ? " " + g.version : ""}`);
        if (c["dc:title"]) result.titles.push(String(c["dc:title"]));
      }
      if (/^c2pa\.signature/.test(label)) sigBoxes.push(...part.children.filter((c) => c.start != null));
      if (label === "c2pa.assertions") {
        for (const a of part.children || []) {
          const al = a.label || "";
          result.labels.push(al);
          const v = (a.children || []).find((c) => c.content === "cbor" || c.content === "json")?.value;
          if (/^c2pa\.actions/.test(al) && v && Array.isArray(v.actions)) {
            for (const act of v.actions) {
              if (!act) continue;
              if (act.action) result.actions.push(act.action);
              if (act.digitalSourceType) result.digitalSourceTypes.push(String(act.digitalSourceType));
              const sa = act.softwareAgent;
              if (sa) result.softwareAgents.push(typeof sa === "string" ? sa : sa.name ? `${sa.name}${sa.version ? " " + sa.version : ""}` : "");
              const ps = act.parameters || {};
              if (ps.description) result.titles.push(String(ps.description).slice(0, 120));
            }
          }
          if (/^c2pa\.ingredient/.test(al)) result.ingredients++;
          if (/^c2pa\.created|^c2pa\.digital/.test(al) && v?.digitalSourceType) result.digitalSourceTypes.push(v.digitalSourceType);
        }
      }
    }
  }
  for (const s of sigBoxes) for (const n of x509Names(jumbf.subarray(s.start, s.end))) result.signers.push(`${n.kind}=${n.value}`);
  for (const k of ["claimGenerators", "actions", "digitalSourceTypes", "softwareAgents", "signers", "titles", "labels"]) result[k] = [...new Set(result[k].filter(Boolean))].slice(0, 20);
  return result;
}

// PNG text chunks: tEXt (latin1), zTXt (zlib) and iTXt (utf8, maybe zlib).
function pngText(type, data) {
  const z = data.indexOf(0);
  if (z < 0) return null;
  const key = data.toString("latin1", 0, z);
  try {
    if (type === "tEXt") return { key, text: data.toString("latin1", z + 1) };
    if (type === "zTXt") return { key, text: inflateSync(data.subarray(z + 2)).toString("latin1") };
    if (type === "iTXt") {
      const comp = data[z + 1];
      let p = z + 3;
      const l1 = data.indexOf(0, p); p = l1 + 1;
      const l2 = data.indexOf(0, p); p = l2 + 1;
      const body = data.subarray(p);
      return { key, text: (comp ? inflateSync(body) : body).toString("utf8") };
    }
  } catch { return { key, text: "" }; }
  return null;
}

function detectFormat(b) {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length >= 8 && b.readUInt32BE(0) === 0x89504e47) return "png";
  if (b.length >= 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "webp";
  if (b.length >= 6 && /^GIF8[79]a/.test(b.toString("latin1", 0, 6))) return "gif";
  if (b.length >= 4 && (b.toString("latin1", 0, 4) === "II*\0" || b.toString("latin1", 0, 4) === "MM\0*")) return "tiff";
  if (b.length >= 12 && b.toString("latin1", 4, 8) === "ftyp") {
    const brand = b.toString("latin1", 8, 12);
    if (/heic|heix|mif1|msf1|heim|heis/.test(brand)) return "heic";
    if (/avif|avis/.test(brand)) return "avif";
    return "mp4";
  }
  if (b.length >= 4 && b.readUInt32BE(0) === 0x1a45dfa3) return "webm";
  if (/^\s*(<\?xml|<svg)/i.test(b.toString("latin1", 0, 100))) return "svg";
  if (/^\s*<(!doctype html|html)/i.test(b.toString("latin1", 0, 100))) return "html";
  return "unknown";
}

// Parse whatever metadata the first bytes of a file carry.
export function parseMedia(buf) {
  const meta = { format: detectFormat(buf), bytes: buf.length, exif: null, xmp: null, c2pa: null, pngText: {}, comments: [], width: null, height: null, notes: [] };
  const xmpTexts = [];
  const jumbfParts = [];
  try {
    if (meta.format === "jpeg") {
      let p = 2;
      const app11 = new Map();
      while (p + 4 <= buf.length) {
        if (buf[p] !== 0xff) { p++; continue; }
        const marker = buf[p + 1];
        if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01 || marker === 0xff) { p += marker === 0xff ? 1 : 2; continue; }
        if (marker === 0xd9) break;
        const len = buf.readUInt16BE(p + 2);
        const seg = buf.subarray(p + 4, Math.min(p + 2 + len, buf.length));
        if ((marker >= 0xc0 && marker <= 0xc3) && seg.length > 5) { meta.height = seg.readUInt16BE(1); meta.width = seg.readUInt16BE(3); }
        if (marker === 0xe1 && seg.toString("latin1", 0, 6) === "Exif\0\0") meta.exif = parseTiff(seg.subarray(6));
        else if (marker === 0xe1 && seg.toString("latin1", 0, 29) === "http://ns.adobe.com/xap/1.0/\0") xmpTexts.push(seg.toString("utf8", 29));
        else if (marker === 0xe1 && seg.toString("latin1", 0, 35) === "http://ns.adobe.com/xmp/extension/\0") xmpTexts.push(seg.toString("utf8", 35 + 40));
        else if (marker === 0xeb && seg.toString("latin1", 0, 2) === "JP") {
          const en = seg.readUInt16BE(2), z = seg.readUInt32BE(4);
          const list = app11.get(en) || [];
          list.push({ z, data: z === 1 ? seg.subarray(8) : seg.subarray(16) });
          app11.set(en, list);
        } else if (marker === 0xfe) meta.comments.push(seg.toString("latin1").slice(0, 500));
        if (marker === 0xda) break; // image data starts: no more metadata segments
        p += 2 + len;
      }
      for (const list of app11.values()) jumbfParts.push(Buffer.concat(list.sort((a, b) => a.z - b.z).map((x) => x.data)));
    } else if (meta.format === "png") {
      let p = 8;
      while (p + 12 <= buf.length) {
        const len = buf.readUInt32BE(p), type = buf.toString("latin1", p + 4, p + 8);
        const data = buf.subarray(p + 8, Math.min(p + 8 + len, buf.length));
        if (type === "IHDR" && data.length >= 8) { meta.width = data.readUInt32BE(0); meta.height = data.readUInt32BE(4); }
        if (type === "tEXt" || type === "zTXt" || type === "iTXt") {
          const t = pngText(type, data);
          if (t) { if (/^XML:com\.adobe\.xmp$/.test(t.key)) xmpTexts.push(t.text); else meta.pngText[t.key] = (t.text || "").slice(0, 6000); }
        } else if (type === "eXIf") meta.exif = parseTiff(data);
        else if (type === "caBX") jumbfParts.push(data);
        if (type === "IEND") break;
        p += 12 + len;
      }
    } else if (meta.format === "webp") {
      let p = 12;
      while (p + 8 <= buf.length) {
        const type = buf.toString("latin1", p, p + 4), len = buf.readUInt32LE(p + 4);
        const data = buf.subarray(p + 8, Math.min(p + 8 + len, buf.length));
        if (type === "EXIF") meta.exif = parseTiff(data.toString("latin1", 0, 6) === "Exif\0\0" ? data.subarray(6) : data);
        else if (type === "XMP ") xmpTexts.push(data.toString("utf8"));
        else if (type === "C2PA") jumbfParts.push(data);
        else if (type === "VP8X" && data.length >= 10) { meta.width = 1 + data.readUIntLE(4, 3); meta.height = 1 + data.readUIntLE(7, 3); }
        p += 8 + len + (len % 2);
      }
    } else if (meta.format === "tiff") {
      meta.exif = parseTiff(buf);
    } else if (["mp4", "heic", "avif"].includes(meta.format)) {
      let p = 0;
      while (p + 8 <= buf.length) {
        let size = buf.readUInt32BE(p);
        const type = buf.toString("latin1", p + 4, p + 8);
        let head = 8;
        if (size === 1 && p + 16 <= buf.length) { size = Number(buf.readBigUInt64BE(p + 8)); head = 16; }
        if (size < 8) break;
        if (type === "uuid" && buf.subarray(p + head, p + head + 16).toString("hex") === "d8fec3d61b0e483c92975828877ec481") {
          let q = p + head + 16 + 4;
          while (q < buf.length && buf[q] !== 0) q++;
          const purpose = buf.toString("latin1", p + head + 20, q);
          q += 1;
          if (purpose === "manifest") q += 8;
          jumbfParts.push(buf.subarray(q, Math.min(p + size, buf.length)));
        }
        p += size;
      }
    }
  } catch (e) {
    meta.notes.push(`parse stopped early: ${String(e.message || e).slice(0, 80)}`);
  }
  // Generic scan backs up the format parsers (and covers GIF, HEIC items, video and unusual layouts).
  if (!meta.exif) { const i = buf.indexOf("Exif\0\0", 0, "latin1"); if (i >= 0) meta.exif = parseTiff(buf.subarray(i + 6)); }
  if (!xmpTexts.length) {
    const i = buf.indexOf("<x:xmpmeta", 0, "latin1");
    if (i >= 0) { const j = buf.indexOf("</x:xmpmeta>", i, "latin1"); xmpTexts.push(buf.toString("utf8", i, j > i ? j + 12 : Math.min(buf.length, i + 200000))); }
  }
  if (!jumbfParts.length) {
    let i = buf.indexOf("jumb", 0, "latin1");
    while (i >= 4 && i < buf.length) {
      if (buf.indexOf("c2pa", i, "latin1") - i < 40 && buf.indexOf("c2pa", i, "latin1") > i) { const size = buf.readUInt32BE(i - 4); jumbfParts.push(buf.subarray(i - 4, Math.min(buf.length, i - 4 + Math.max(size, 8)))); break; }
      i = buf.indexOf("jumb", i + 4, "latin1");
    }
  }
  if (xmpTexts.length) meta.xmp = parseXmp(xmpTexts.join("\n"));
  for (const part of jumbfParts) {
    try {
      const c = parseC2pa(part);
      if (c) { meta.c2pa = c; break; }
    } catch (e) { meta.notes.push(`C2PA parse failed: ${String(e.message || e).slice(0, 60)}`); }
  }
  if (!meta.c2pa && jumbfParts.length) meta.c2pa = { present: true, manifests: 0, claimGenerators: [], actions: [], digitalSourceTypes: [], softwareAgents: [], signers: [], titles: [], ingredients: 0, labels: [], undecoded: true };
  if (!meta.c2pa && buf.indexOf("c2pa", 0, "latin1") >= 0 && buf.indexOf("jumd", 0, "latin1") >= 0) meta.c2pa = { present: true, manifests: 0, claimGenerators: [], actions: [], digitalSourceTypes: [], softwareAgents: [], signers: [], titles: [], ingredients: 0, labels: [], undecoded: true };
  if (!Object.keys(meta.pngText).length) delete meta.pngText;
  return meta;
}

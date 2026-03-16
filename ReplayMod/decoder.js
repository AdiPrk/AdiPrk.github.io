'use strict';

// ── BinaryReader ─────────────────────────────────────────────
class BinaryReader {
  constructor(u8arr) {
    // Always work from a stable ArrayBuffer copy
    const ab = new ArrayBuffer(u8arr.length);
    new Uint8Array(ab).set(u8arr);
    this.dv  = new DataView(ab);
    this.pos = 0;
  }
  u8()     { return this.dv.getUint8(this.pos++); }
  u16()    { const v = this.dv.getUint16(this.pos, true); this.pos += 2; return v; }
  i16()    { const v = this.dv.getInt16(this.pos,  true); this.pos += 2; return v; }
  i32()    { const v = this.dv.getInt32(this.pos,  true); this.pos += 4; return v; }
  f32()    { const v = this.dv.getFloat32(this.pos,true); this.pos += 4; return v; }
  bytes(n) {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = this.dv.getUint8(this.pos + i);
    this.pos += n;
    return out;
  }
  str() {
    return new TextDecoder().decode(this.bytes(this.u16()));
  }
}

// ── SVLQ: ZigZag(n) -> ULEB128  (mirrors FrameCodec.cs) ──────
function readSVLQ(r) {
  let u = 0, shift = 0, b;
  do { b = r.u8(); u |= (b & 0x7F) << shift; shift += 7; } while (b & 0x80);
  return (u & 1) ? -((u >> 1) + 1) : (u >> 1);
}

// ── 2nd-order DPCM decode  (mirrors FrameCodec.cs) ──────────
function decode2ndOrder(bytes, n) {
  if (n === 0) return new Int16Array(0);
  const r   = new BinaryReader(bytes);
  const out = new Int16Array(n);
  out[0] = r.i16();
  if (n === 1) return out;
  let v = out[0] + readSVLQ(r);
  out[1] = v > 32767 ? v - 65536 : v < -32768 ? v + 65536 : v;
  for (let i = 2; i < n; i++) {
    v = readSVLQ(r) + 2 * out[i-1] - out[i-2];
    out[i] = v > 32767 ? v - 65536 : v < -32768 ? v + 65536 : v;
  }
  return out;
}

// ── Magics & versions ────────────────────────────────────────
const MAGIC_RTM3    = [82, 84, 77, 51];   // 'R','T','M','3'
const MAGIC_RTMC    = [82, 84, 77, 67];   // 'R','T','M','C'
const VER_RTM3      = 0x02;
const VER_RTMC      = 0x01;
const POS_SCALE     = 100.0;

function matchMagic(bytes, magic) {
  return magic.every((b, i) => bytes[i] === b);
}

// ── Decode a single RTM3 binary blob ─────────────────────────
function decodeRTM3Binary(u8arr) {
  const r = new BinaryReader(u8arr);

  if (!matchMagic(r.bytes(4), MAGIC_RTM3))
    throw new Error('Bad RTM3 magic - is this a valid replay?');
  const ver = r.u8();
  if (ver !== VER_RTM3)
    throw new Error(`Unsupported RTM3 version 0x${ver.toString(16)} (expected 0x02)`);

  const sceneName      = r.str();
  const entryFromScene = r.str();
  const exitToScene    = r.str();
  const totalTime      = r.f32();
  const n              = r.i32();
  if (n < 0 || n > 200_000) throw new Error(`Implausible frame count: ${n}`);

  const xs = decode2ndOrder(r.bytes(r.u16()), n);
  const ys = decode2ndOrder(r.bytes(r.u16()), n);
  const fb = r.bytes(Math.ceil(n / 8));

  const C = r.u8();
  let clipNames = null, clipIdx = null, animFrames = null;
  if (C > 0) {
    clipNames  = Array.from({ length: C }, () => r.str());
    clipIdx    = r.bytes(n);
    animFrames = r.bytes(n);
  }

  const frames = Array.from({ length: n }, (_, i) => {
    let clip = '', animFrame = 0;
    if (clipNames && clipIdx[i] !== 0xFF) {
      const ci = clipIdx[i];
      if (ci < clipNames.length) clip = clipNames[ci];
      animFrame = animFrames[i];
    }
    return {
      x:           xs[i] / POS_SCALE,
      y:           ys[i] / POS_SCALE,
      facingRight: (fb[i >> 3] & (0x80 >> (i & 7))) !== 0,
      animClip:    clip,
      animFrame,
    };
  });

  return { sceneName, entryFromScene, exitToScene, totalTime, frames, hasAnim: C > 0 };
}

// ── Base64 -> Uint8Array ───────────────────────────────────────
function b64ToU8(str) {
  const raw = atob(str);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

// ── Inflate and parse one base64 blob ────────────────────────
function decodeBlob(b64) {
  const decompressed = pako.inflateRaw(b64ToU8(b64));

  if (matchMagic(decompressed, MAGIC_RTMC)) {
    const r = new BinaryReader(decompressed);
    r.bytes(4);
    const ver = r.u8();
    if (ver !== VER_RTMC)
      throw new Error(`Unsupported RTMC version 0x${ver.toString(16)}`);
    const count = r.i32();
    if (count < 0 || count > 100_000) throw new Error(`Implausible count: ${count}`);
    return Array.from({ length: count }, () => {
      const blobLen = r.i32();
      const blob    = r.bytes(blobLen);
      const room    = decodeRTM3Binary(blob);
      room._blob    = blob.slice();
      return room;
    });
  }

  if (matchMagic(decompressed, MAGIC_RTM3)) {
    const room = decodeRTM3Binary(decompressed);
    room._blob = decompressed.slice();
    return [room];
  }

  throw new Error('Unknown format — expected RTM3 or RTMC');
}

// ── Decode a share string or .rtmc.txt file contents ─────────
// Works for:
//   • A single share string (clipboard, URL hash)
//   • A pasted or file-loaded .rtmc.txt (multiple blobs, any line format)
//
// .rtmc.txt files contain one independently-padded base64 blob per room.
// Stripping whitespace concatenates them, putting '=' mid-string which atob()
// rejects. The split on '='→data-char isolates blobs without caring about
// line separators (blank lines, single newlines, or none).
function decodeShareString(str) {
  const raw    = str.replace(/\s+/g, '');
  const chunks = raw.split(/(?<==)(?=[A-Za-z0-9+/])/).filter(s => s.length > 0);
  return chunks.flatMap(chunk => decodeBlob(chunk));
}
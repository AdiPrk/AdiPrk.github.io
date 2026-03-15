'use strict';

// Re-encodes rooms using their stored ._blob (the original RTM3 binary).
// We never need to re-serialise frame data from scratch on the JS side, since
// the blob captured at decode time is the authoritative binary.

// ── Single entry -> Base64 RTM3 string ─────────────────────────
// (Small enough for a URL hash: ~100–250 chars for a typical run)
function encodeSingle(room) {
  return btoa(String.fromCharCode(...pako.deflateRaw(room._blob)));
}

// ── Collection -> RTMC binary -> Base64 ─────────────────────────
// Used only for file download; never put in a URL.
function encodeCollection(rooms) {
  const blobs = rooms.map(r => r._blob);

  // RTMC header: magic(4) + ver(1) + count(4) = 9 bytes
  let totalLen = 9;
  for (const b of blobs) totalLen += 4 + b.length;

  const buf = new Uint8Array(totalLen);
  const dv  = new DataView(buf.buffer);
  let p = 0;

  buf[p++] = 82; buf[p++] = 84; buf[p++] = 77; buf[p++] = 67; // RTMC
  buf[p++] = 0x01;
  dv.setInt32(p, blobs.length, true); p += 4;

  for (const b of blobs) {
    dv.setInt32(p, b.length, true); p += 4;
    buf.set(b, p); p += b.length;
  }

  return btoa(String.fromCharCode(...pako.deflateRaw(buf)));
}

// ── Download a .rtmc file ──────────────────────────────────────
function downloadRtmc(rooms, filename) {
  const str  = encodeCollection(rooms);
  const blob = new Blob([str], { type: 'application/octet-stream' });
  const url  = URL.createObjectURL(blob);
  const a    = Object.assign(document.createElement('a'), {
    href: url, download: filename
  });
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
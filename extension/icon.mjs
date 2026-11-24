// PhishGuard logo, drawn in code so no image tools are needed.
// Used by build.mjs (extension icons) and logo.mjs (large PNGs).
import { deflateSync } from "node:zlib";

// Icon: white shield with a check mark on a blue rounded square, rendered with 4x4 supersampling.

export function drawIcon(size) {
  const px = Buffer.alloc(size * size * 4);
  const S = 4;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let bg = 0, shield = 0, check = 0;
      for (let sy = 0; sy < S; sy++)
        for (let sx = 0; sx < S; sx++) {
          const u = (x + (sx + 0.5) / S) / size, v = (y + (sy + 0.5) / S) / size;
          if (inRoundedSquare(u, v)) bg++;
          if (inShield(u, v)) shield++;
          if (onCheck(u, v)) check++;
        }
      const n = S * S, a = bg / n, sh = shield / n, ck = Math.min(check, shield) / n;
      // blue -> white (shield) -> blue (check)
      const mix = (blue, white) => Math.round(blue * (1 - sh) + white * sh - (white - blue) * ck);
      const i = (y * size + x) * 4;
      px[i] = mix(9, 255); px[i + 1] = mix(105, 255); px[i + 2] = mix(218, 255); px[i + 3] = Math.round(a * 255);
    }
  return png(size, px);
}

function inRoundedSquare(u, v) {
  const r = 0.2, cx = Math.min(Math.max(u, r), 1 - r), cy = Math.min(Math.max(v, r), 1 - r);
  return (u - cx) ** 2 + (v - cy) ** 2 <= r * r;
}

function inShield(u, v) {
  const top = 0.17, mid = 0.5, bottom = 0.86, half = 0.31;
  if (v < top || v > bottom) return false;
  const w = v < mid ? half : half * Math.sqrt(1 - ((v - mid) / (bottom - mid)) ** 2);
  return Math.abs(u - 0.5) <= w;
}

function onCheck(u, v) {
  const t = 0.055;
  const seg = (ax, ay, bx, by) => {
    const dx = bx - ax, dy = by - ay;
    const k = Math.max(0, Math.min(1, ((u - ax) * dx + (v - ay) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(u - ax - k * dx, v - ay - k * dy) <= t;
  };
  return seg(0.36, 0.5, 0.46, 0.61) || seg(0.46, 0.61, 0.65, 0.39);
}

function png(size, rgba) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0)),
  ]);
}

function crc32(buf) {
  let c = ~0;
  for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
  return ~c >>> 0;
}

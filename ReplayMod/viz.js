'use strict';

function lerp(a, b, t) { return a + (b - a) * t; }

function lerpColor(t) {
  // start #6aad84 -> end #c9a46b
  const r = Math.round(lerp(0x6a, 0xc9, t));
  const g = Math.round(lerp(0xad, 0xa4, t));
  const b = Math.round(lerp(0x84, 0x6b, t));
  return [r, g, b];
}

function drawViz(frames, canvas) {
  const W = canvas.width, H = canvas.height;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#111019';
  ctx.fillRect(0, 0, W, H);

  const n = frames.length;
  if (n < 2) return;

  const PAD = 48;
  let [mnX, mxX, mnY, mxY] = [frames[0].x, frames[0].x, frames[0].y, frames[0].y];
  for (const f of frames) {
    if (f.x < mnX) mnX = f.x; if (f.x > mxX) mxX = f.x;
    if (f.y < mnY) mnY = f.y; if (f.y > mxY) mxY = f.y;
  }

  const rX = Math.max(mxX - mnX, 0.1);
  const rY = Math.max(mxY - mnY, 0.1);
  const sc = Math.min((W - PAD * 2) / rX, (H - PAD * 2) / rY);
  const ox = PAD + ((W - PAD * 2) - rX * sc) / 2;
  const oy = PAD + ((H - PAD * 2) - rY * sc) / 2;

  // Game Y is up, canvas Y is down - flip
  const cx = x => ox + (x - mnX) * sc;
  const cy = y => H - (oy + (y - mnY) * sc);

  // Subtle grid (1 world-unit spacing)
  ctx.strokeStyle = 'rgba(255,255,255,.025)';
  ctx.lineWidth = 1;
  for (let gx = Math.ceil(mnX); gx <= mxX; gx++) {
    ctx.beginPath(); ctx.moveTo(cx(gx), 0); ctx.lineTo(cx(gx), H); ctx.stroke();
  }
  for (let gy = Math.ceil(mnY); gy <= mxY; gy++) {
    ctx.beginPath(); ctx.moveTo(0, cy(gy)); ctx.lineTo(W, cy(gy)); ctx.stroke();
  }

  const lw = Math.max(1.5, Math.min(2.5, 500 / n));
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Glow pass
  ctx.lineWidth = lw + 5;
  for (let i = 1; i < n; i++) {
    const [r, g, b] = lerpColor(i / (n - 1));
    ctx.strokeStyle = `rgba(${r},${g},${b},0.14)`;
    ctx.beginPath();
    ctx.moveTo(cx(frames[i-1].x), cy(frames[i-1].y));
    ctx.lineTo(cx(frames[i].x),   cy(frames[i].y));
    ctx.stroke();
  }

  // Solid pass
  ctx.lineWidth = lw;
  for (let i = 1; i < n; i++) {
    const [r, g, b] = lerpColor(i / (n - 1));
    ctx.strokeStyle = `rgb(${r},${g},${b})`;
    ctx.beginPath();
    ctx.moveTo(cx(frames[i-1].x), cy(frames[i-1].y));
    ctx.lineTo(cx(frames[i].x),   cy(frames[i].y));
    ctx.stroke();
  }

  // Direction ticks (~every 6% of frames)
  const step = Math.max(1, Math.floor(n * 0.06));
  ctx.lineWidth = 1.2;
  for (let i = 0; i < n; i += step) {
    const f = frames[i];
    const [r, g, b] = lerpColor(i / (n - 1));
    ctx.strokeStyle = `rgba(${r},${g},${b},0.45)`;
    const d = f.facingRight ? 1 : -1;
    ctx.beginPath();
    ctx.moveTo(cx(f.x), cy(f.y));
    ctx.lineTo(cx(f.x) + d * 5, cy(f.y));
    ctx.stroke();
  }

  // Start / end markers
  const marker = (f, hex, label) => {
    const px = cx(f.x), py = cy(f.y);
    ctx.beginPath(); ctx.arc(px, py, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = hex; ctx.fill();
    ctx.strokeStyle = '#111019'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = hex;
    ctx.font = '600 9px "Space Mono"';
    ctx.textAlign = 'center';
    ctx.fillText(label, px, py - 10);
  };
  marker(frames[0],   '#6aad84', 'S');
  marker(frames[n-1], '#c9a46b', 'E');
}
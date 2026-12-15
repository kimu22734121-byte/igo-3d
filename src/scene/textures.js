// テクスチャはすべて canvas でプログラム生成（外部画像なし＝著作権の心配なし・オフライン可）
import * as THREE from 'three';
import { starPoints, colLabel, rowLabel } from '../rules/go.js';

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

// 擬似乱数（毎回同じ木目にする）
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function toTex(c, { repeat = null, srgb = true, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
  }
  return t;
}

// 榧（かや）風の明るい木目。vertical=true で木目が縦（奥行き方向）
export function drawWood(ctx, w, h, { seed = 7, base = '#e9c47c', vertical = true, contrast = 1 } = {}) {
  const r = rng(seed);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);
  // 柔らかなムラ
  for (let i = 0; i < 40; i++) {
    const x = r() * w, y = r() * h, rad = (0.2 + r() * 0.5) * Math.max(w, h);
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    const a = 0.05 * contrast;
    g.addColorStop(0, r() < 0.5 ? `rgba(255,236,190,${a})` : `rgba(170,110,40,${a})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }
  // 柾目（まっすぐ平行な木目）
  const L = vertical ? w : h;
  const len = vertical ? h : w;
  let pos = 0;
  while (pos < L) {
    const gap = 2 + r() * 9;
    pos += gap;
    const dark = r();
    const alpha = (0.04 + dark * 0.12) * contrast;
    const lw = 0.6 + r() * (dark > 0.85 ? 3.5 : 1.6);
    ctx.strokeStyle = dark > 0.85 ? `rgba(150,90,30,${alpha * 1.4})` : `rgba(160,105,45,${alpha})`;
    ctx.lineWidth = lw;
    ctx.beginPath();
    const amp = 1 + r() * 3, freq = 0.002 + r() * 0.004, ph = r() * 10;
    for (let t = 0; t <= len; t += 16) {
      const off = Math.sin(t * freq + ph) * amp + Math.sin(t * freq * 3.1 + ph) * amp * 0.3;
      if (vertical) t === 0 ? ctx.moveTo(pos + off, t) : ctx.lineTo(pos + off, t);
      else t === 0 ? ctx.moveTo(t, pos + off) : ctx.lineTo(t, pos + off);
    }
    ctx.stroke();
  }
  // 細かいノイズ
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (r() - 0.5) * 10 * contrast;
    d[i] += n;
    d[i + 1] += n;
    d[i + 2] += n * 0.8;
  }
  ctx.putImageData(img, 0, 0);
}

// 盤面（線・星）テクスチャ
export function boardTopTexture(size, geom) {
  const { W, D, margin, marginZ } = geom;
  const px = 2048;
  const scale = px / W;
  const c = canvas(px, Math.round(D * scale));
  const ctx = c.getContext('2d');
  drawWood(ctx, c.width, c.height, { seed: 11 });
  const x0 = margin * scale, z0 = marginZ * scale;
  const gw = (W - margin * 2) * scale, gd = (D - marginZ * 2) * scale;
  const sx = gw / (size - 1), sz = gd / (size - 1);
  ctx.strokeStyle = 'rgba(25,18,10,0.88)';
  ctx.lineCap = 'square';
  for (let i = 0; i < size; i++) {
    const edge = i === 0 || i === size - 1;
    ctx.lineWidth = edge ? 4.2 : 2.6;
    ctx.beginPath();
    ctx.moveTo(x0 + i * sx, z0);
    ctx.lineTo(x0 + i * sx, z0 + gd);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x0, z0 + i * sz);
    ctx.lineTo(x0 + gw, z0 + i * sz);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(25,18,10,0.92)';
  for (const p of starPoints(size)) {
    const x = p % size, y = (p / size) | 0;
    ctx.beginPath();
    ctx.arc(x0 + x * sx, z0 + y * sz, Math.max(7, sx * 0.09), 0, Math.PI * 2);
    ctx.fill();
  }
  return toTex(c, { aniso: 16 });
}

export function boardSideTexture(seed = 3, vertical = false) {
  const c = canvas(1024, 512);
  const ctx = c.getContext('2d');
  drawWood(ctx, c.width, c.height, { seed, base: '#e2b96f', vertical, contrast: 1.4 });
  return toTex(c);
}

// 座標ラベル（白い文字・影付き）
export function labelTexture(text, { w = 128, h = 128, font = 'bold 84px', color = '#ffffff', vertical = false } = {}) {
  const c = canvas(w, h);
  const ctx = c.getContext('2d');
  ctx.font = `${font} "Yu Gothic","Hiragino Sans","Noto Sans JP","IPAGothic",sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.65)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetX = 2;
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = color;
  if (vertical && text.length > 1) {
    // 十九 などは縦に詰めずに横書きで小さめに
    ctx.font = `${font.replace(/\d+px/, (m) => Math.round(parseInt(m) * 0.62) + 'px')} "Yu Gothic","Hiragino Sans","Noto Sans JP","IPAGothic",sans-serif`;
  }
  ctx.fillText(text, w / 2, h / 2 + 4);
  return toTex(c);
}

export function coordLabels(size) {
  const cols = [], rows = [];
  for (let x = 0; x < size; x++) cols.push(colLabel(size, x));
  for (let y = 0; y < size; y++) rows.push(rowLabel(size, y));
  return { cols, rows };
}

// 畳
export function tatamiTexture(seed = 1) {
  const c = canvas(512, 1024);
  const ctx = c.getContext('2d');
  const r = rng(seed);
  const g = ctx.createLinearGradient(0, 0, 512, 1024);
  g.addColorStop(0, '#c9c28a');
  g.addColorStop(1, '#bdb57a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 1024);
  // い草の目（短辺方向に細い線）
  for (let y = 0; y < 1024; y += 3) {
    const a = 0.08 + r() * 0.1;
    ctx.fillStyle = r() < 0.5 ? `rgba(120,110,50,${a})` : `rgba(240,235,190,${a})`;
    ctx.fillRect(0, y, 512, 1.3);
  }
  // 縦の経糸
  for (let x = 0; x < 512; x += 16) {
    ctx.fillStyle = 'rgba(90,85,40,0.10)';
    ctx.fillRect(x, 0, 1.2, 1024);
  }
  // ムラ
  for (let i = 0; i < 18; i++) {
    const x = r() * 512, y = r() * 1024, rad = 100 + r() * 300;
    const gg = ctx.createRadialGradient(x, y, 0, x, y, rad);
    gg.addColorStop(0, r() < 0.5 ? 'rgba(255,250,210,0.08)' : 'rgba(110,100,40,0.08)');
    gg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gg;
    ctx.fillRect(0, 0, 512, 1024);
  }
  // 畳縁（長辺の両側、紺の布）
  const hw = 22;
  for (const x of [0, 512 - hw]) {
    const hg = ctx.createLinearGradient(x, 0, x + hw, 0);
    hg.addColorStop(0, '#1f2838');
    hg.addColorStop(0.5, '#34405a');
    hg.addColorStop(1, '#1f2838');
    ctx.fillStyle = hg;
    ctx.fillRect(x, 0, hw, 1024);
    ctx.fillStyle = 'rgba(160,170,200,0.12)';
    for (let y = 0; y < 1024; y += 6) ctx.fillRect(x + 4, y, hw - 8, 1);
  }
  // 短辺の継ぎ目
  ctx.fillStyle = 'rgba(70,60,30,0.35)';
  ctx.fillRect(0, 0, 512, 2);
  ctx.fillRect(0, 1022, 512, 2);
  return toTex(c);
}

// 白石の貝の縞模様
export function clamTexture() {
  const c = canvas(256, 256);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 256, 256);
  const r = rng(5);
  for (let y = -40; y < 300; y += 3 + r() * 4) {
    ctx.strokeStyle = `rgba(190,185,170,${0.08 + r() * 0.12})`;
    ctx.lineWidth = 0.8 + r() * 1.4;
    ctx.beginPath();
    for (let x = 0; x <= 256; x += 8) {
      const yy = y + Math.pow((x - 128) / 128, 2) * 26;
      x === 0 ? ctx.moveTo(x, yy) : ctx.lineTo(x, yy);
    }
    ctx.stroke();
  }
  return toTex(c);
}

// 柔らかい影（放射グラデーション）
export function blobShadowTexture() {
  const c = canvas(128, 128);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(0,0,0,0.55)');
  g.addColorStop(0.45, 'rgba(0,0,0,0.35)');
  g.addColorStop(0.75, 'rgba(0,0,0,0.1)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return toTex(c, { srgb: false });
}

// 座布団の布地
export function clothTexture(base = '#2c3346', pattern = true) {
  const c = canvas(256, 256);
  const ctx = c.getContext('2d');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 256, 256);
  const r = rng(9);
  for (let i = 0; i < 6000; i++) {
    ctx.fillStyle = `rgba(255,255,255,${r() * 0.05})`;
    ctx.fillRect(r() * 256, r() * 256, 1, 1);
  }
  if (pattern) {
    // 亀甲（六角形）模様をうっすら
    ctx.strokeStyle = 'rgba(200,205,220,0.10)';
    ctx.lineWidth = 2;
    const s = 22;
    for (let y = 0; y < 300; y += s * 1.5)
      for (let x = 0; x < 300; x += s * Math.sqrt(3)) {
        const ox = (Math.round(y / (s * 1.5)) % 2) * s * Math.sqrt(3) * 0.5;
        ctx.beginPath();
        for (let k = 0; k <= 6; k++) {
          const a = Math.PI / 3 * k + Math.PI / 6;
          const px = x + ox + Math.cos(a) * s * 0.92, py = y + Math.sin(a) * s * 0.92;
          k ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
        }
        ctx.stroke();
      }
  }
  return toTex(c, { repeat: [2, 2] });
}

export function darkWoodTexture(seed = 21) {
  const c = canvas(512, 512);
  const ctx = c.getContext('2d');
  drawWood(ctx, 512, 512, { seed, base: '#5a3a22', vertical: false, contrast: 1.6 });
  return toTex(c);
}

export function paperTexture() {
  const c = canvas(256, 256);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f6ead0';
  ctx.fillRect(0, 0, 256, 256);
  const r = rng(4);
  for (let i = 0; i < 400; i++) {
    ctx.strokeStyle = `rgba(200,180,140,${r() * 0.25})`;
    ctx.lineWidth = 0.5 + r();
    ctx.beginPath();
    const x = r() * 256, y = r() * 256;
    ctx.moveTo(x, y);
    ctx.lineTo(x + (r() - 0.5) * 30, y + (r() - 0.5) * 30);
    ctx.stroke();
  }
  return toTex(c);
}

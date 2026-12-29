import { deflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'resources', 'sprites');

const TAU = Math.PI * 2;
const hyp = Math.hypot;
const rad = (deg) => (deg * Math.PI) / 180;
const C = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

const INK = C('#0a0f1e');
const WHT = C('#ffffff');

const circle = (cx, cy, r) => (x, y) => hyp(x - cx, y - cy) - r;
const box = (cx, cy, hw, hh, r = 0) => (x, y) => {
  const dx = Math.abs(x - cx) - hw + r;
  const dy = Math.abs(y - cy) - hh + r;
  return hyp(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
};
const seg = (ax, ay, bx, by, hw) => (x, y) => {
  const ex = bx - ax;
  const ey = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey || 1)));
  return hyp(x - ax - ex * t, y - ay - ey * t) - hw;
};
const ring = (cx, cy, r, hw) => (x, y) => Math.abs(hyp(x - cx, y - cy) - r) - hw;
const poly = (pts) => (x, y) => {
  const n = pts.length;
  let d = (x - pts[0][0]) ** 2 + (y - pts[0][1]) ** 2;
  let s = 1;
  for (let i = 0, j = n - 1; i < n; j = i, i++) {
    const ex = pts[j][0] - pts[i][0];
    const ey = pts[j][1] - pts[i][1];
    const wx = x - pts[i][0];
    const wy = y - pts[i][1];
    const t = Math.max(0, Math.min(1, (wx * ex + wy * ey) / (ex * ex + ey * ey || 1)));
    d = Math.min(d, (wx - ex * t) ** 2 + (wy - ey * t) ** 2);
    const c1 = y >= pts[i][1];
    const c2 = y < pts[j][1];
    const c3 = ex * wy > ey * wx;
    if ((c1 && c2 && c3) || (!c1 && !c2 && !c3)) s = -s;
  }
  return s * Math.sqrt(d);
};
const u = (...fs) => (x, y) => {
  let d = fs[0](x, y);
  for (let i = 1; i < fs.length; i++) {
    const v = fs[i](x, y);
    if (v < d) d = v;
  }
  return d;
};
const sub = (a, b) => (x, y) => Math.max(a(x, y), -b(x, y));
const both = (f) => u(f, (x, y) => f(-x, y));
const ngon = (r, n, off = -Math.PI / 2) =>
  poly(Array.from({ length: n }, (_, i) => {
    const a = off + (i * TAU) / n;
    return [Math.cos(a) * r, Math.sin(a) * r];
  }));
const star = (n, ri, ro, off = -Math.PI / 2) =>
  poly(Array.from({ length: n * 2 }, (_, i) => {
    const a = off + (i * Math.PI) / n;
    const r = i % 2 ? ri : ro;
    return [Math.cos(a) * r, Math.sin(a) * r];
  }));

// ---- png ----

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePNG(size, rgba) {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0;
    Buffer.from(rgba.buffer, y * size * 4, size * 4).copy(raw, y * stride + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---- raster ----

// 稳定噪声：给材质加细微颗粒，避免大面积纯色发“塑料”
function hash2(x, y) {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function vnoise(x, y) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const uu = xf * xf * (3 - 2 * xf);
  const vv = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi);
  const b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1);
  const d = hash2(xi + 1, yi + 1);
  return a + (b - a) * uu + (c - a) * vv + (a - b - c + d) * uu * vv;
}

// 两次横向 + 两次纵向盒式模糊，近似高斯，用于求法线与边缘带宽
function blurMask(src, size, r) {
  const tmp = new Float32Array(size * size);
  const out = new Float32Array(size * size);
  const pass = (from, to, horiz) => {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let s = 0;
        let n = 0;
        for (let t = -r; t <= r; t++) {
          const xx = horiz ? x + t : x;
          const yy = horiz ? y : y + t;
          if (xx < 0 || yy < 0 || xx >= size || yy >= size) continue;
          s += from[yy * size + xx];
          n++;
        }
        to[y * size + x] = s / n;
      }
    }
  };
  pass(src, tmp, true);
  pass(tmp, out, false);
  pass(out, tmp, true);
  pass(tmp, out, false);
  return out;
}

// 统一光照后处理：方向光边缘光、背面压暗、内阴影、形体明暗、高光与颗粒
function polish(buf, size, o) {
  if (o.lit === false) return;
  const n = size * size;
  const alpha = new Float32Array(n);
  for (let i = 0; i < n; i++) alpha[i] = buf[i * 4 + 3];
  // 三层带宽：thin 只贴边，mid 是倒角，wide 决定内阴影深度
  const thin = blurMask(alpha, size, Math.max(1, Math.round(size / 70)));
  const mid = blurMask(alpha, size, Math.max(2, Math.round(size / 22)));
  const wide = blurMask(alpha, size, Math.max(3, Math.round(size / 9)));
  const Lx = -0.46;
  const Ly = 0.7;
  const rimAmt = o.rim ?? 0.8;
  const darkAmt = o.dark ?? 0.7;
  const specAmt = o.spec ?? 0.5;
  const aoAmt = o.ao ?? 0.75;
  const grain = o.noise ?? 0.05;
  const rimC = [0.78, 0.93, 1];
  const aoC = [0.035, 0.06, 0.13];
  const bounceC = [0.42, 0.6, 1];
  for (let y = 0; y < size; y++) {
    const fy = 1 - (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const a = alpha[i];
      if (a <= 0.004) continue;
      // 抗锯齿边缘只做提亮，不做压暗，否则会留下脏灰描边
      const w = Math.max(0, Math.min(1, (a - 0.12) / 0.5));
      const xm = mid[i - (x > 0 ? 1 : 0)];
      const xp = mid[i + (x < size - 1 ? 1 : 0)];
      const ym = mid[i - (y > 0 ? size : 0)];
      const yp = mid[i + (y < size - 1 ? size : 0)];
      const gx = xp - xm;
      const gy = yp - ym;
      const gl = hyp(gx, gy) || 1e-4;
      const ox = -gx / gl;
      const oy = -gy / gl;
      const ndl = ox * Lx + oy * Ly;
      const lit = Math.max(0, ndl);
      const away = Math.max(0, -ndl);
      // 倒角带宽：mid 在轮廓内侧约 1/22 边长处过渡到 1
      const inner = Math.max(0, 1 - mid[i]);
      const shade = Math.pow(away, 1.2) * inner * darkAmt * w;
      // 内阴影：越靠底边越暗
      const ao = Math.max(0, 1 - wide[i]) * (0.45 + 0.55 * (1 - fy)) * aoAmt * 0.6 * w;
      let r = buf[i * 4] / a;
      let g = buf[i * 4 + 1] / a;
      let b = buf[i * 4 + 2] / a;
      // 暗部保护：纯黑描边不参与打光，避免被抬成脏灰
      const lum = 0.3 * r + 0.59 * g + 0.11 * b;
      const dk = Math.max(0, Math.min(1, (lum - 0.03) / 0.13));
      const rim = Math.pow(lit, 1.4) * inner * rimAmt * dk;
      const spec = Math.pow(lit, 9) * Math.max(0, 1 - thin[i]) * specAmt * dk;
      const bounce = Math.pow(Math.max(0, oy * -1), 2) * inner * 0.3 * w * dk;
      // 形体明暗：上方略亮，下方略沉
      const form = 1 + (fy - 0.5) * 0.24 * w;
      r *= form;
      g *= form;
      b *= form;
      // 内阴影
      r = r * (1 - ao) + aoC[0] * ao;
      g = g * (1 - ao) + aoC[1] * ao;
      b = b * (1 - ao) + aoC[2] * ao;
      // 背光面压暗，偏冷
      r *= 1 - shade * 0.55;
      g *= 1 - shade * 0.5;
      b *= 1 - shade * 0.32;
      // 环境反弹光（下方）
      r += (bounceC[0] - r) * bounce * 0.28;
      g += (bounceC[1] - g) * bounce * 0.28;
      b += (bounceC[2] - b) * bounce * 0.28;
      // 边缘光与高光
      r += (rimC[0] - r) * rim;
      g += (rimC[1] - g) * rim;
      b += (rimC[2] - b) * rim;
      r += (1 - r) * spec;
      g += (1 - g) * spec;
      b += (1 - b) * spec;
      if (grain > 0) {
        const gv = (vnoise(x * 0.85, y * 0.85) - 0.5) * grain * w;
        r += gv;
        g += gv;
        b += gv;
      }
      buf[i * 4] = Math.max(0, Math.min(1, r)) * a;
      buf[i * 4 + 1] = Math.max(0, Math.min(1, g)) * a;
      buf[i * 4 + 2] = Math.max(0, Math.min(1, b)) * a;
    }
  }
  // 发光溢出：高亮像素做一次模糊后叠加回原图，并向外扩一点 alpha 形成辉光
  const bloomAmt = o.bloom ?? 0;
  if (bloomAmt > 0) {
    const bright = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = buf[i * 4 + 3];
      if (a <= 0.004) continue;
      const r = buf[i * 4] / a;
      const g = buf[i * 4 + 1] / a;
      const b = buf[i * 4 + 2] / a;
      const lum = 0.3 * r + 0.59 * g + 0.11 * b;
      bright[i] = Math.max(0, Math.min(1, (lum - 0.6) / 0.4)) * a;
    }
    const bl = blurMask(bright, size, Math.max(2, Math.round(size / 22)));
    const bc = o.bloomC ?? [0.55, 0.86, 1.0];
    for (let i = 0; i < n; i++) {
      const gv = bl[i];
      if (gv <= 0.003) continue;
      const a = buf[i * 4 + 3];
      const add = gv * bloomAmt;
      const na = Math.min(1, Math.max(a, add * 0.85));
      buf[i * 4] = Math.min(na, buf[i * 4] + add * bc[0]);
      buf[i * 4 + 1] = Math.min(na, buf[i * 4 + 1] + add * bc[1]);
      buf[i * 4 + 2] = Math.min(na, buf[i * 4 + 2] + add * bc[2]);
      buf[i * 4 + 3] = na;
    }
  }
}

function render(size, layers, opts = {}) {
  const ss = opts.ss ?? (size >= 200 ? 2 : 3);
  const k = opts.k ?? 1;
  const S = Math.round(size * ss);
  const half = S / 2;
  const buf = new Float32Array(S * S * 4);
  const ground = layers.find((l) => l.ground);
  if (ground) {
    const [r, g, b] = ground.col;
    for (let i = 0; i < S * S; i++) {
      buf[i * 4] = r;
      buf[i * 4 + 1] = g;
      buf[i * 4 + 2] = b;
      buf[i * 4 + 3] = 1;
    }
  }
  const aa = ss * k;
  const toGeom = 1 / (k * ss);
  for (const L of layers) {
    if (L.ground) continue;
    const [r, g, b] = L.col;
    const grow = L.grow ?? 0;
    const mul = L.a ?? 1;
    for (let py = 0; py < S; py++) {
      const y = (py + 0.5 - half) * toGeom;
      for (let px = 0; px < S; px++) {
        const x = (px + 0.5 - half) * toGeom;
        let cov;
        if (L.f) cov = L.f(x, y) * mul;
        else {
          const d = L.d(x, y) - grow;
          if (d > 1 / aa) continue;
          cov = Math.max(0, Math.min(1, 0.5 - d * aa)) * mul;
        }
        cov = Math.max(0, Math.min(1, cov));
        if (cov <= 0) continue;
        const i = (py * S + px) * 4;
        const inv = 1 - cov;
        buf[i] = r * cov + buf[i] * inv;
        buf[i + 1] = g * cov + buf[i + 1] * inv;
        buf[i + 2] = b * cov + buf[i + 2] * inv;
        buf[i + 3] = cov + buf[i + 3] * inv;
      }
    }
  }
  // 超采样盒式降采样（预乘 alpha 空间，边缘与细节更平滑）
  const down = new Float32Array(size * size * 4);
  const inv2 = 1 / (ss * ss);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < ss; sy++) {
        const row = (y * ss + sy) * S + x * ss;
        for (let sx = 0; sx < ss; sx++) {
          const i = (row + sx) * 4;
          r += buf[i];
          g += buf[i + 1];
          b += buf[i + 2];
          a += buf[i + 3];
        }
      }
      const o = (y * size + x) * 4;
      down[o] = r * inv2;
      down[o + 1] = g * inv2;
      down[o + 2] = b * inv2;
      down[o + 3] = a * inv2;
    }
  }
  polish(down, size, opts);
  const out = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const a = down[i * 4 + 3];
    if (a <= 0.0008) continue;
    out[i * 4] = Math.round(Math.min(1, down[i * 4] / a) * 255);
    out[i * 4 + 1] = Math.round(Math.min(1, down[i * 4 + 1] / a) * 255);
    out[i * 4 + 2] = Math.round(Math.min(1, down[i * 4 + 2] / a) * 255);
    out[i * 4 + 3] = Math.round(Math.min(1, a) * 255);
  }
  return out;
}

// ---- helpers ----

const eyes = (g, ey, er, pr, pupil = C('#22101f')) => [
  { d: u(circle(-g, ey, er), circle(g, ey, er)), col: WHT },
  { d: u(circle(-g + pr * 0.4, ey + 1, pr), circle(g - pr * 0.4, ey + 1, pr)), col: pupil },
];

// ---- sprites ----

const SHAPES = {};

// 玩家：朝上的重装机甲（分层装甲 + 推进器 + 面罩反光 + 能量核心）
{
  const hull = u(box(0, 4, 21, 22, 10), circle(0, -14, 17));
  const visor = box(0, -16, 11, 4.4, 2.4);
  const pauldron = poly([[10, -13], [33, -7], [39, 8], [21, 16], [10, 6]]);
  const pod = box(31, 22, 7, 13, 4.5);
  const nozzle = box(31, 37, 4.6, 4, 2);
  const flame = poly([[27.4, 40], [31, 49], [34.6, 40]]);
  const ant = seg(9, -28, 13, -40, 2.2);
  const antTip = circle(13.6, -41.6, 3.4);
  SHAPES.player = [144, [
    // 推进器尾焰
    { d: both(flame), grow: 2.4, col: C('#1c5f80'), a: 0.9 },
    { d: both(flame), col: C('#7df9ff'), a: 0.95 },
    { d: both(circle(31, 42, 7)), col: C('#4fd8ff'), a: 0.32 },
    // 天线
    { d: ant, grow: 2.6, col: INK },
    { d: ant, col: C('#9fdcf2') },
    { d: antTip, grow: 2.4, col: INK },
    { d: antTip, col: C('#35d6ff') },
    { d: circle(13, -42.6, 1.3), col: WHT },
    // 背部推进舱
    { d: both(pod), grow: 3.6, col: INK },
    { d: both(pod), col: C('#7d95b8') },
    { d: both(box(31, 24, 3.4, 8, 1.6)), col: C('#c9dcee') },
    { d: both(box(31, 17, 4.4, 1.6, 0.8)), col: C('#1fa8d8') },
    { d: both(nozzle), grow: 2.8, col: INK },
    { d: both(nozzle), col: C('#4a5f85') },
    // 肩甲
    { d: both(pauldron), grow: 4, col: INK },
    { d: both(pauldron), col: C('#2fc9ee') },
    { d: both(poly([[13, -8], [31, -3], [34, 7], [22, 11], [14, 4]])), col: C('#7be6ff') },
    { d: both(seg(14, -2, 32, 3, 1.2)), col: C('#0f6f96'), a: 0.85 },
    { d: both(circle(24, 8, 1.5)), col: WHT, a: 0.85 },
    // 躯干
    { d: hull, grow: 4.5, col: INK },
    { d: hull, col: C('#eef5fb') },
    { d: circle(0, -14, 16), col: C('#d7e6f2') },
    { d: box(0, 23, 15, 3.4, 1.7), col: C('#9fb8cf') },
    // 面罩：深色底 + 发光横条 + 反光斜纹
    { d: visor, grow: 2.6, col: INK },
    { d: visor, col: C('#123a55') },
    { d: box(0, -15, 9.6, 2.4, 1.2), col: C('#35d6ff') },
    { d: box(0, -15, 6.2, 1.3, 0.65), col: WHT, a: 0.95 },
    { d: both(seg(-7, -20, -1, -13, 1.1)), col: WHT, a: 0.55 },
    // 胸甲分缝与铆钉
    { d: seg(-13, 6, 13, 6, 0.9), col: C('#a9c0d6'), a: 0.9 },
    { d: seg(0, 6, 0, 24, 0.9), col: C('#a9c0d6'), a: 0.8 },
    { d: both(circle(14, 20, 1.5)), col: C('#7d95b8'), a: 0.95 },
    { d: both(circle(14, 2, 1.5)), col: C('#7d95b8'), a: 0.95 },
    // 能量核心
    { d: circle(0, 13, 7.4), col: INK },
    { d: circle(0, 13, 6), col: C('#0f6f96') },
    { d: circle(0, 13, 4.4), col: C('#35d6ff') },
    { d: circle(-1, 14, 1.8), col: WHT },
    // 胸口能量导流线
    { d: both(seg(-6, 13, -18, 13, 1.2)), col: C('#35d6ff'), a: 0.75 },
    // 头盔前冠 + 膝部喷口 + 肩徽
    { d: box(0, -24, 5.2, 2.6, 1.3), grow: 2, col: INK },
    { d: box(0, -24, 5.2, 2.6, 1.3), col: C('#9fb8cf') },
    { d: box(0, -24, 2.2, 1.4, 0.7), col: C('#35d6ff') },
    { d: both(box(-15, 15, 2.6, 5, 1.3)), col: C('#7d95b8') },
    { d: both(box(-15, 15, 1.2, 3.4, 0.6)), col: C('#35d6ff'), a: 0.9 },
    { d: both(circle(-24, 0, 1.6)), col: C('#ffd166'), a: 0.95 },
  ], { bloom: 0.3 }];
}

// mite：带甲壳与钳子的粉色小虫（重做：分节甲壳 + 发光眼 + 钳 + 三对足）
{
  const body = circle(0, 2, 22);
  const plateTop = circle(0, 9, 14);
  const mand = poly([[-15, 16], [-9, 28], [-3, 16]]);
  const leg = box(-23, 10, 6, 4, 2);
  const leg2 = box(-19, 21, 5, 3.6, 1.8);
  const ant = seg(-8, -16, -14, -30, 2.6);
  const antTip = circle(-15, -32, 4);
  SHAPES.mite = [96, [
    // 触角
    { d: both(ant), grow: 3, col: INK },
    { d: both(ant), col: C('#e83e5e') },
    { d: both(antTip), grow: 2.6, col: INK },
    { d: both(antTip), col: C('#ff7a8c') },
    { d: both(circle(-15.5, -33, 1.5)), col: WHT },
    // 三对足
    { d: both(leg), grow: 3, col: INK },
    { d: both(leg), col: C('#d2324f') },
    { d: both(leg2), grow: 3, col: INK },
    { d: both(leg2), col: C('#d2324f') },
    // 钳
    { d: both(mand), grow: 2.8, col: INK },
    { d: both(mand), col: C('#ffe0e6') },
    // 甲壳
    { d: body, grow: 4.2, col: INK },
    { d: body, col: C('#ff5d73') },
    { d: plateTop, col: C('#e83e5e') },
    { d: circle(0, 13, 7.5), col: C('#ff8b9c') },
    // 甲壳分节缝
    { d: both(seg(-19, 4, -6, 12, 1.1)), col: C('#a81f3c'), a: 0.85 },
    { d: both(seg(-18, 15, -8, 21, 1.1)), col: C('#a81f3c'), a: 0.85 },
    // 发光眼
    { d: both(circle(-9, -2, 5.4)), col: C('#2a0d18') },
    { d: both(circle(-9, -2, 4.1)), col: C('#ffe14d') },
    { d: both(circle(-8, -3, 1.6)), col: WHT },
    // 怒眉
    { d: both(seg(-16, -9, -3, -5, 2.2)), col: INK },
    // 背部发光点
    { d: both(circle(-7, 14, 2.1)), col: C('#ffd23f'), a: 0.95 },
    { d: circle(0, 19, 2.4), col: C('#ffd23f'), a: 0.9 },
    // 高光
    { d: circle(-10, 6, 3), col: C('#ffb3c0'), a: 0.6 },
    // 背刺 + 甲壳呼吸光
    { d: both(poly([[-12, 18], [-9, 27], [-6, 18]])), grow: 2.2, col: INK },
    { d: both(poly([[-12, 18], [-9, 27], [-6, 18]])), col: C('#ff8b9c') },
    { d: circle(0, 2, 16), col: C('#ffd23f'), a: 0.1 },
  ], { bloom: 0.25 }];
}

// shard：橙色晶簇飞镖（重做：四切面 + 发光核心 + 尾翼）
{
  const body = poly([[0, -25], [11, -2], [0, 20], [-11, -2]]);
  const fin = poly([[-11, -4], [-23, -13], [-10, -17]]);
  const core = poly([[0, -13], [4.8, -2], [0, 9], [-4.8, -2]]);
  SHAPES.shard = [72, [
    { d: both(fin), grow: 2.8, col: INK },
    { d: both(fin), col: C('#e07a22') },
    { d: both(seg(-20, -11, -13, -15, 0.9)), col: C('#ffd88a'), a: 0.75 },
    { d: body, grow: 3.2, col: INK },
    { d: body, col: C('#ffb347') },
    // 四切面
    { d: poly([[0, -25], [11, -2], [0, -2]]), col: C('#ffd88a') },
    { d: poly([[0, -2], [11, -2], [0, 20]]), col: C('#e07a22') },
    { d: poly([[0, -2], [-11, -2], [0, 20]]), col: C('#ff9a3c') },
    { d: poly([[0, -25], [0, -2], [-11, -2]]), col: C('#ffc25e') },
    // 发光核心
    { d: core, col: C('#fff6d6') },
    { d: circle(0, -2, 2.8), col: WHT },
    { d: both(seg(-7, -16, -3, -8, 1)), col: WHT, a: 0.6 },
    { d: circle(0, -1, 9), col: C('#ffd166'), a: 0.25 },
  ], { bloom: 0.35 }];
}

// shell：六边形重甲（重做：外缘尖刺 + 三层甲板 + 发光接缝 + 眼缝）
{
  const outer = ngon(30, 6, rad(30));
  const p1 = ngon(21, 6, rad(30));
  const p2 = ngon(13, 6, rad(30));
  const spikes = u(...Array.from({ length: 6 }, (_, i) => {
    const a = rad(30 + i * 60);
    return circle(Math.cos(a) * 31, Math.sin(a) * 31, 5.6);
  }));
  const footL = box(-12, 27, 6, 4.6, 2.3);
  const seam = sub(ngon(16.5, 6, rad(30)), ngon(14.5, 6, rad(30)));
  SHAPES.shell = [128, [
    // 足
    { d: both(footL), grow: 3, col: INK },
    { d: both(footL), col: C('#8a3659') },
    // 外缘尖刺
    { d: spikes, grow: 3.4, col: INK },
    { d: spikes, col: C('#e86a9a') },
    // 外甲
    { d: outer, grow: 4.5, col: INK },
    { d: outer, col: C('#b04a78') },
    { d: p1, col: C('#d96a93') },
    { d: p2, col: C('#ef8fb4') },
    // 甲板接缝与发光缝
    { d: seam, col: C('#ff9ec4'), a: 0.9 },
    { d: sub(ngon(21, 6, rad(30)), ngon(19.4, 6, rad(30))), col: C('#7a2547'), a: 0.9 },
    // 六角顶点铆钉
    ...Array.from({ length: 6 }, (_, i) => {
      const a = rad(30 + i * 60);
      return { d: circle(Math.cos(a) * 24, Math.sin(a) * 24, 1.9), col: C('#6d2040') };
    }),
    // 分面明暗
    { d: poly([[0, 0], [0, 30], [26, 15]]), col: C('#ffb0cf'), a: 0.42 },
    { d: poly([[0, 0], [-26, -15], [0, -30]]), col: C('#7a2547'), a: 0.38 },
    { d: u(seg(0, 0, 0, 30, 0.8), seg(0, 0, 26, 15, 0.8), seg(0, 0, -26, -15, 0.8)), col: C('#8a3659'), a: 0.55 },
    // 眼缝
    { d: both(box(-7.5, 4, 4.6, 2.4, 1.2)), col: C('#2a0d18') },
    { d: both(box(-7.5, 4, 3.4, 1.3, 0.65)), col: C('#ffe14d') },
    { d: both(circle(-8.5, 4.6, 0.9)), col: WHT },
    // 中央能量槽
    { d: box(0, -6, 2.2, 6.5, 1.1), col: C('#ffd166') },
    { d: box(0, -6, 1, 5, 0.5), col: WHT, a: 0.85 },
    // 裂纹 + 高光
    { d: u(seg(-14, -18, -8, -10, 0.9), seg(-8, -10, -12, -3, 0.9)), col: C('#6d2040'), a: 0.85 },
    { d: u(seg(16, 8, 20, 2, 0.9)), col: C('#6d2040'), a: 0.8 },
    { d: circle(-8, 14, 3), col: C('#ffd6e6'), a: 0.5 },
  ], { bloom: 0.22 }];
}

// spitter：独眼吐弹怪（重做：虹膜分层 + 发光毒囊 + 触足 + 口器）
{
  const body = circle(0, 2, 23);
  const sac = circle(0, 16, 8);
  const legL = seg(-20, 14, -28, 26, 3.4);
  const legL2 = seg(-24, 2, -32, 8, 2.8);
  const browL = seg(-15, -10, -4, -6, 3);
  SHAPES.spitter = [128, [
    // 触足
    { d: both(legL), grow: 3, col: INK },
    { d: both(legL), col: C('#c9441c') },
    { d: both(legL2), grow: 2.8, col: INK },
    { d: both(legL2), col: C('#c9441c') },
    // 主体
    { d: body, grow: 4.5, col: INK },
    { d: body, col: C('#ff7a45') },
    { d: circle(0, 10, 14), col: C('#e8562a') },
    // 毒囊
    { d: sac, grow: 2.8, col: INK },
    { d: sac, col: C('#ffcf3f') },
    { d: circle(-2, 18, 3), col: C('#fff3c4') },
    { d: circle(2.4, 15, 1.8), col: C('#fff3c4'), a: 0.8 },
    // 大眼
    { d: circle(0, -4, 12.5), col: INK },
    { d: circle(0, -4, 11.2), col: WHT },
    { d: circle(0, -4, 7.4), col: C('#ff9a2e') },
    { d: circle(0, -4, 4.6), col: C('#2a0d18') },
    { d: circle(-2, -6, 1.8), col: WHT },
    { d: ring(0, -4, 9.4, 0.9), col: C('#c93a1c'), a: 0.7 },
    // 怒眉
    { d: both(browL), col: INK },
    // 口器
    { d: box(0, -22, 6, 3.4, 1.6), col: INK },
    { d: box(0, -22, 3.4, 1.4, 0.7), col: C('#ff9a3c') },
    // 表面斑
    { d: both(circle(-15, 2, 2.8)), col: C('#c9441c') },
    { d: circle(-9, -14, 2.2), col: C('#c9441c'), a: 0.9 },
    // 体表毒腺
    { d: both(circle(-16, 12, 2.4)), col: C('#ffd23f'), a: 0.9 },
    { d: both(circle(-16, 12, 4.8)), col: C('#ffd23f'), a: 0.16 },
    { d: both(circle(17, -8, 1.8)), col: C('#c9441c'), a: 0.9 },
  ], { bloom: 0.25 }];
}

// splitter：三瓣怒目细胞（重做：三叶体 + 细胞核 + 滴落触须 + 齿口）
{
  const body = u(circle(0, 0, 20), circle(-15, 9, 13), circle(15, 9, 13));
  const horn = poly([[-12, -12], [-20, -26], [-7, -18]]);
  const drop = poly([[-20, 22], [-17, 30], [-14, 22]]);
  const browL = seg(-14, -7, -5, -3, 3);
  const footL = box(-11, 21, 5, 4.5, 2.2);
  SHAPES.splitter = [128, [
    { d: both(horn), grow: 3.4, col: INK },
    { d: both(horn), col: C('#9532c4') },
    { d: both(drop), grow: 2.6, col: INK },
    { d: both(drop), col: C('#d98bff') },
    { d: both(footL), grow: 3, col: INK },
    { d: both(footL), col: C('#9532c4') },
    { d: body, grow: 4.5, col: INK },
    { d: body, col: C('#c95bff') },
    // 两瓣顶部的细胞核
    { d: circle(-14, 10, 7.4), col: C('#9532c4') },
    { d: circle(-16, 12, 3), col: C('#e8b8ff'), a: 0.9 },
    { d: circle(14, 10, 7.4), col: C('#9532c4') },
    { d: circle(12, 12, 3), col: C('#e8b8ff'), a: 0.9 },
    // 侧斑
    { d: both(circle(-17, -3, 2.6)), col: C('#9532c4') },
    // 怒眉
    { d: both(browL), col: INK },
    // 眼
    { d: both(circle(-8, -1, 6.2)), col: C('#2a0d18') },
    { d: both(circle(-8, -1, 4.6)), col: WHT },
    { d: both(circle(-8.6, -0.4, 2.2)), col: C('#2a0d18') },
    // 齿口
    { d: box(0, 11, 8, 3.6, 1.6), col: C('#2a0d18') },
    { d: poly([[-5, 11], [-3, 11], [-4, 15.5]]), col: WHT },
    { d: poly([[5, 11], [3, 11], [4, 15.5]]), col: WHT },
    // 高光
    { d: circle(-9, -11, 3), col: C('#f0d2ff'), a: 0.55 },
    // 膜泡 + 核高光
    { d: both(circle(-13, 16, 2)), col: C('#f0d2ff'), a: 0.75 },
    { d: circle(0, 17, 2.4), col: C('#f0d2ff'), a: 0.6 },
    { d: both(circle(-18, 4, 1.4)), col: C('#9532c4'), a: 0.9 },
  ], { bloom: 0.22 }];
}

// charger：重甲冲撞兽（正面双撞角 + 肩刺 + 怒目 + 蓄能核心）
{
  const body = u(box(0, 6, 20, 18, 9), circle(0, -10, 17));
  const hornL = poly([[-18, -14], [-13, -34], [-5, -18]]);
  const tusk = poly([[-10, -22], [-6, -36], [-1, -24]]);
  const spike = poly([[20, -2], [34, -10], [24, 8]]);
  const brow = seg(-14, -12, -4, -8, 2.6);
  const foot = box(-17, 20, 6, 4.6, 2.3);
  SHAPES.charger = [96, [
    // 足
    { d: both(foot), grow: 2.8, col: INK },
    { d: both(foot), col: C('#b8651f') },
    // 肩刺
    { d: both(spike), grow: 2.8, col: INK },
    { d: both(spike), col: C('#ffb347') },
    { d: both(poly([[22, -1], [30, -7], [24, 5]])), col: C('#ffe2a8'), a: 0.85 },
    // 撞角
    { d: both(hornL), grow: 2.8, col: INK },
    { d: both(hornL), col: C('#fff0c8') },
    { d: both(tusk), grow: 2.2, col: INK },
    { d: both(tusk), col: C('#ffd98a') },
    // 主体
    { d: body, grow: 4.2, col: INK },
    { d: body, col: C('#d9822b') },
    { d: circle(0, -10, 15), col: C('#f2a03d') },
    // 背甲条纹
    { d: both(seg(-14, 2, 0, -2, 1.2)), col: C('#8f4f16'), a: 0.85 },
    { d: both(seg(-13, 10, 0, 6, 1.2)), col: C('#8f4f16'), a: 0.85 },
    { d: both(seg(-10, 18, 0, 14, 1.2)), col: C('#8f4f16'), a: 0.85 },
    // 怒目
    { d: both(circle(-8, -16, 3.6)), col: INK },
    { d: both(circle(-8, -16, 2.4)), col: C('#ffe14d') },
    { d: both(circle(-8.6, -16.6, 0.9)), col: WHT },
    { d: both(brow), col: INK },
    // 蓄能核心
    { d: circle(0, 6, 7), col: INK },
    { d: circle(0, 6, 5.4), col: C('#7a3d0c') },
    { d: circle(0, 6, 3.8), col: C('#ffd166') },
    { d: circle(-1, 7, 1.5), col: WHT },
    // 高光
    { d: circle(-10, -4, 2.6), col: C('#ffe2b0'), a: 0.5 },
  ], { bloom: 0.24 }];
}

// bomber：自爆孢子虫（鼓胀毒囊 + 顶部引信火花 + 三对细足 + 怒目）
{
  const body = circle(0, 2, 21);
  const sac = circle(0, -3, 10.5);
  const vent = box(0, -22, 6.5, 4.5, 2);
  const leg = seg(-18, 12, -28, 22, 3);
  const leg2 = seg(-20, 0, -31, 4, 2.6);
  const leg3 = seg(-14, 20, -20, 30, 2.6);
  SHAPES.bomber = [96, [
    // 足
    { d: both(leg), grow: 2.8, col: INK },
    { d: both(leg), col: C('#5f9e2a') },
    { d: both(leg2), grow: 2.6, col: INK },
    { d: both(leg2), col: C('#5f9e2a') },
    { d: both(leg3), grow: 2.4, col: INK },
    { d: both(leg3), col: C('#5f9e2a') },
    // 引信与火花
    { d: seg(0, -24, 4, -32, 2), col: INK },
    { d: star(4, 3, 9, rad(20)), col: C('#fff6a8') },
    { d: circle(4, -33, 3), col: WHT },
    // 顶部排气口
    { d: vent, grow: 2.8, col: INK },
    { d: vent, col: C('#3f7a1c') },
    { d: box(0, -22, 3.4, 1.6, 0.8), col: C('#b6ff5a') },
    // 主体
    { d: body, grow: 4.2, col: INK },
    { d: body, col: C('#7fc93a') },
    { d: circle(0, 4, 15), col: C('#a6e04a') },
    // 毒囊（鼓胀发光）
    { d: sac, col: INK },
    { d: circle(0, -2, 9.2), col: C('#eaff9a') },
    { d: circle(-3, -4, 3.4), col: WHT, a: 0.9 },
    { d: ring(0, -3, 10.5, 1.2), col: C('#5f9e2a'), a: 0.85 },
    // 怒目（在毒囊两侧，不被光晕盖住）
    { d: both(circle(-9, -15, 3.6)), col: INK },
    { d: both(circle(-9, -15, 2.4)), col: C('#ffe14d') },
    { d: both(circle(-9.6, -15.6, 0.9)), col: WHT },
    { d: both(seg(-15, -20, -5, -17, 2.4)), col: INK },
    // 斑
    { d: both(circle(-14, 8, 2.6)), col: C('#5f9e2a'), a: 0.9 },
    { d: circle(12, -2, 2.2), col: C('#5f9e2a'), a: 0.9 },
  ], { bloom: 0.3 }];
}

// elite：母体（重做：双环尖刺王冠 + 三层甲壳 + 巨眼虹膜 + 巨螯 + 发光脉络）
{
  const corona = star(10, 42, 62);
  const corona2 = star(10, 34, 52, rad(18));
  const horn = poly([[-32, -12], [-22, -44], [-9, -20]]);
  const mand = poly([[-16, 22], [-6, 22], [-11, 38]]);
  const browL = seg(-17, -14, -5, -10, 3.6);
  const vein = u(...Array.from({ length: 6 }, (_, i) => {
    const a = rad(-90 + i * 30);
    return seg(Math.cos(a) * 20, Math.sin(a) * 20, Math.cos(a) * 36, Math.sin(a) * 36, 1.1);
  }));
  SHAPES.elite = [176, [
    // 王冠外环
    { d: corona, grow: 4.6, col: INK },
    { d: corona, col: C('#ff7a95') },
    { d: corona2, col: C('#ff9db2') },
    // 巨螯
    { d: both(mand), grow: 3.4, col: INK },
    { d: both(mand), col: C('#ffe0e6') },
    // 角
    { d: both(horn), grow: 4, col: INK },
    { d: both(horn), col: C('#a81744') },
    // 主体
    { d: circle(0, 0, 36), grow: 4.4, col: INK },
    { d: circle(0, 0, 36), col: C('#d92b5c') },
    { d: circle(0, 0, 27), col: C('#a81744') },
    { d: circle(0, 0, 19), col: C('#7a0f30') },
    // 甲壳分块
    { d: u(...Array.from({ length: 8 }, (_, i) => {
      const a = rad(i * 45);
      return seg(Math.cos(a) * 20, Math.sin(a) * 20, Math.cos(a) * 34, Math.sin(a) * 34, 0.9);
    })), col: C('#5c0a24'), a: 0.85 },
    // 发光脉络
    { d: vein, col: C('#ff9db2'), a: 0.55 },
    // 怒眉
    { d: both(browL), col: INK },
    // 巨眼
    { d: circle(0, -2, 17.5), col: INK },
    { d: circle(0, -2, 16), col: WHT },
    { d: circle(0, -2, 11), col: C('#ffd23f') },
    { d: circle(0, -2, 6.2), col: C('#2a0d18') },
    { d: circle(-4, -6, 2.4), col: WHT },
    { d: ring(0, -2, 13, 1), col: C('#ff9db2'), a: 0.85 },
    { d: ring(0, -2, 8.4, 0.8), col: C('#ffb01f'), a: 0.7 },
    // 口
    { d: box(0, 18, 10, 3, 1.5), col: INK },
    // 王冠宝石 + 瞳孔高光
    { d: u(...Array.from({ length: 10 }, (_, i) => {
      const a = rad(-90 + i * 36);
      return circle(Math.cos(a) * 58, Math.sin(a) * 58, 2.4);
    })), col: C('#ffe0e6') },
    { d: circle(-1, -1, 1.4), col: WHT },
  ], { bloom: 0.35 }];
}

// pulse：玩家脉冲弹（重做：白色弹芯 + 青色鞘 + 尾翼 + 拖尾辉光）
{
  const body = box(0, 0, 6.2, 18, 6.2);
  const fin = poly([[-6, 8], [-11, 20], [-4, 16]]);
  SHAPES.pulse = [72, [
    { d: both(fin), grow: 2.4, col: INK },
    { d: both(fin), col: C('#2fa8d8') },
    { d: body, grow: 3, col: INK },
    { d: body, col: C('#35d6ff') },
    { d: box(0, -1, 3.2, 13, 3), col: C('#d9fbff') },
    { d: box(0, -1, 1.4, 10, 1.4), col: WHT },
    { d: circle(0, 15, 3.2), col: C('#9ff0ff') },
    { d: circle(0, 0, 9), col: C('#35d6ff'), a: 0.28 },
    { d: box(0, 18, 2.4, 7, 2.4), col: C('#35d6ff'), a: 0.5 },
  ], { bloom: 0.45 }];
}

// missile：追踪导弹（重做：分段弹体 + 四片尾翼 + 喷口火焰 + 导引头）
{
  const body = box(0, -2, 9, 17, 7);
  const nose = poly([[0, -25], [9.4, -6], [-9.4, -6]]);
  const fin = poly([[7, 4], [18, 16], [7, 13]]);
  const fin2 = poly([[-7, 6], [-15, 15], [-7, 12]]);
  const flame = poly([[-5, 12], [0, 25], [5, 12]]);
  SHAPES.missile = [80, [
    { d: flame, grow: 2.2, col: C('#7a2d0a'), a: 0.9 },
    { d: flame, col: C('#ff9f43') },
    { d: poly([[-2.2, 13], [0, 20], [2.2, 13]]), col: C('#fff3c4') },
    { d: circle(0, 16, 7), col: C('#ff9f43'), a: 0.3 },
    { d: both(fin), grow: 3, col: INK },
    { d: both(fin), col: C('#ff9f43') },
    { d: both(fin2), grow: 2.6, col: INK },
    { d: both(fin2), col: C('#e07a22') },
    { d: body, grow: 3.4, col: INK },
    { d: body, col: C('#ffe08a') },
    { d: nose, col: C('#fff7dc') },
    { d: box(0, -1, 9.4, 1.4, 0.7), col: C('#e0a33c'), a: 0.9 },
    { d: box(0, 6, 9.4, 1.4, 0.7), col: C('#e0a33c'), a: 0.9 },
    { d: circle(0, -2, 3.6), col: INK },
    { d: circle(0, -2, 2.4), col: C('#35d6ff') },
    { d: box(-4.5, -2, 2.4, 13, 2.6), col: C('#fff3c4'), a: 0.5 },
  ], { bloom: 0.3 }];
}

// ebullet：敌方等离子球（重做：外圈辉光 + 环 + 亮核）
SHAPES.ebullet = [64, [
  { d: circle(0, 0, 16), col: C('#ff7a59'), a: 0.22 },
  { d: circle(0, 0, 13), grow: 2.4, col: C('#3a0f0a') },
  { d: circle(0, 0, 13), col: C('#ff7a59') },
  { d: ring(0, 0, 9.4, 1.1), col: C('#ffd23f'), a: 0.8 },
  { d: circle(0, 0, 8.4), col: C('#ffb08a') },
  { d: circle(-2, -2, 4.4), col: WHT },
], { bloom: 0.4 }];

// blade：回旋锯刃（重做：10 齿 + 轮毂 + 高光弧 + 转速线）
{
  const disc = u(circle(0, 0, 16), star(10, 13, 21));
  const hub = circle(0, 0, 8.5);
  SHAPES.blade = [88, [
    { d: disc, grow: 3.4, col: INK },
    { d: disc, col: C('#c7f9ff') },
    { d: circle(0, 0, 11.5), col: C('#8fd8e8') },
    { d: hub, grow: 1.6, col: INK },
    { d: hub, col: C('#5fa8bc') },
    { d: circle(0, 0, 3.6), col: INK },
    { d: circle(-1.4, -1.4, 1.4), col: WHT, a: 0.9 },
    { d: u(...Array.from({ length: 10 }, (_, i) => {
      const a = rad(i * 36);
      return seg(Math.cos(a) * 13, Math.sin(a) * 13, Math.cos(a) * 19, Math.sin(a) * 19, 0.7);
    })), col: C('#5fa8bc'), a: 0.75 },
    { d: ring(0, 0, 13.4, 0.8), col: C('#e8ffff'), a: 0.42 },
    { d: circle(-6, 6, 5), col: WHT, a: 0.18 },
  ], { bloom: 0.22 }];
}

// gem / gem_big / heart（重做：多切面 + 内发光 + 星芒）
{
  const gem = poly([[0, -13], [11, 0], [0, 13], [-11, 0]]);
  SHAPES.gem = [56, [
    { d: gem, grow: 2.6, col: INK },
    { d: gem, col: C('#4fe8d6') },
    { d: poly([[0, -13], [11, 0], [0, 0]]), col: C('#9ff5e6') },
    { d: poly([[0, 0], [11, 0], [0, 13]]), col: C('#1fb8a6') },
    { d: poly([[0, -13], [0, 0], [-11, 0]]), col: C('#6ff2e0') },
    { d: poly([[0, 0], [-11, 0], [0, 13]]), col: C('#2fd0bd') },
    { d: poly([[0, -7], [4.4, 0], [0, 7], [-4.4, 0]]), col: C('#e8fffb'), a: 0.9 },
    { d: seg(0, -12, 0, 12, 0.5), col: WHT, a: 0.35 },
    { d: circle(-3.6, -5.4, 1.5), col: WHT, a: 0.95 },
  ], { bloom: 0.35 }];
  const big = poly([[0, -20], [16, 0], [0, 20], [-16, 0]]);
  SHAPES.gem_big = [72, [
    { d: big, grow: 3, col: INK },
    { d: big, col: C('#b388ff') },
    { d: poly([[0, -20], [16, 0], [0, 0]]), col: C('#dcc7ff') },
    { d: poly([[0, 0], [16, 0], [0, 20]]), col: C('#7a4fd0') },
    { d: poly([[0, -20], [0, 0], [-16, 0]]), col: C('#c9a8ff') },
    { d: poly([[0, 0], [-16, 0], [0, 20]]), col: C('#9a6ee8') },
    { d: poly([[0, -11], [7, 0], [0, 11], [-7, 0]]), col: C('#f6efff'), a: 0.95 },
    { d: seg(0, -19, 0, 19, 0.7), col: WHT, a: 0.35 },
    { d: circle(-5, -8, 2), col: WHT, a: 0.95 },
    { d: circle(5.5, 6.5, 1.3), col: WHT, a: 0.8 },
    { d: u(seg(-3, 11, 3, 11, 0.6), seg(0, 8, 0, 14, 0.6)), col: WHT, a: 0.9 },
  ], { bloom: 0.4 }];
  const heart = u(circle(-8, -5, 9), circle(8, -5, 9), poly([[-16.5, 0], [16.5, 0], [0, 19]]));
  SHAPES.heart = [72, [
    { d: heart, grow: 3, col: INK },
    { d: heart, col: C('#64f59b') },
    { d: poly([[-13, 3], [13, 3], [0, 17]]), col: C('#2fbf74'), a: 0.55 },
    { d: box(0, -3, 3.2, 9, 1.4), col: WHT, a: 0.9 },
    { d: box(0, -3, 9, 3.2, 1.4), col: WHT, a: 0.9 },
    { d: circle(-7, -8, 2.6), col: WHT, a: 0.8 },
  ], { bloom: 0.3 }];
}

// fx: 力场环 / 冲击波环
SHAPES.aura = [256, [
  {
    col: C('#7df9ff'),
    f: (x, y) => {
      const r = hyp(x, y);
      if (r > 128) return 0;
      const edge = Math.exp(-(((r - 116) / 3.5) ** 2)) * 0.9;
      const inner = r < 116 ? 0.06 + 0.1 * Math.exp(-(116 - r) / 7) : 0;
      return edge + inner;
    },
  },
]];
SHAPES.shock = [256, [
  {
    col: [1, 1, 1],
    f: (x, y) => {
      const r = hyp(x, y);
      const d = Math.abs(r - 106);
      const band = Math.exp(-((d / 4.5) ** 2));
      const soft = r < 106 ? Math.exp(-(106 - r) / 18) * 0.22 : 0;
      return Math.min(1, band + soft) * (r < 124 ? 1 : 0);
    },
  },
]];

// bg_tile: 无缝科技地板（512：128 面板 + 暗槽/倒角 + 六边形/电路嵌纹 + 能量节点 + 导线）
{
  const S = 512;
  const cell = 128;
  const ux = (v) => (((v + 256) % S) + S) % S;
  const hex = ngon(34, 6, rad(30));
  SHAPES.bg_tile = [S, [
    { ground: true, col: C('#0b1226') },
    // 大面板明暗变化（周期函数，保证无缝）
    {
      col: C('#0e1830'),
      f: (x, y) => {
        const px = ux(x);
        const py = ux(y);
        const t = 0.5 + 0.5 * Math.sin((px / S) * TAU) * Math.sin((py / S) * TAU);
        return 0.3 + 0.4 * t;
      },
    },
    // 面板内嵌纹：棋盘格交替六边形与电路
    {
      col: C('#20315c'),
      f: (x, y) => {
        const px = ux(x);
        const py = ux(y);
        const cx = Math.floor(px / cell);
        const cy = Math.floor(py / cell);
        const lx = px - cx * cell - cell / 2;
        const ly = py - cy * cell - cell / 2;
        if ((cx + cy) % 2 === 0) {
          const d = Math.abs(hex(lx, ly));
          return Math.max(0, 1 - Math.abs(d - 1.2) / 0.9) * 0.6;
        }
        const hline = Math.max(0, 1 - Math.abs(ly) / 1.1) * 0.5;
        const pad1 = Math.max(0, 1 - Math.max(Math.abs(lx + 30) - 2.4, Math.abs(ly) - 2.4));
        const pad2 = Math.max(0, 1 - Math.max(Math.abs(lx - 30) - 2.4, Math.abs(ly) - 2.4));
        const vstub = Math.max(0, 1 - Math.abs(lx) / 1.1) * (ly > -32 && ly < 0 ? 0.42 : 0);
        return Math.min(1, Math.max(hline, pad1, pad2, vstub));
      },
    },
    // 面板接缝暗槽
    {
      col: C('#050915'),
      f: (x, y) => {
        const px = ux(x);
        const py = ux(y);
        const gx = Math.min(px % cell, cell - (px % cell));
        const gy = Math.min(py % cell, cell - (py % cell));
        return Math.max(0, 1 - Math.min(gx, gy) / 1.3) * 0.95;
      },
    },
    // 接缝倒角亮边（右侧 / 下侧）
    {
      col: C('#1f3059'),
      f: (x, y) => {
        const px = ux(x);
        const py = ux(y);
        const gx = Math.min(px % cell, cell - (px % cell));
        const gy = Math.min(py % cell, cell - (py % cell));
        const m = Math.min(gx, gy);
        const bevel = Math.max(0, 1 - Math.abs(m - 2.8) / 1.0);
        const side = Math.min(px % cell < 3 ? 0 : 1, py % cell < 3 ? 0 : 1);
        return bevel * 0.6 * side;
      },
    },
    // 64 次网格细线
    {
      col: C('#141f3e'),
      f: (x, y) => {
        const px = ux(x);
        const py = ux(y);
        const gx = Math.min(px % 64, 64 - (px % 64));
        const gy = Math.min(py % 64, 64 - (py % 64));
        return Math.max(0, 1 - Math.min(gx, gy) / 1.0) * 0.32;
      },
    },
    // 交叉点能量节点（128 交点）
    {
      col: C('#8ea6ff'),
      f: (x, y) => {
        const px = ux(x);
        const py = ux(y);
        const cx = Math.min(px % cell, cell - (px % cell));
        const cy = Math.min(py % cell, cell - (py % cell));
        const d = hyp(cx, cy);
        const core = Math.max(0, 1 - d / 2.0);
        const halo = Math.exp(-((d / 7) ** 2)) * 0.2;
        return Math.max(core * 0.75, halo);
      },
    },
    // 青色能量导线：每 256 的接缝上画虚线
    {
      col: C('#2a8fb8'),
      f: (x, y) => {
        const px = ux(x);
        const py = ux(y);
        const vline = Math.max(0, 1 - Math.abs(px - 0) / 1.5) * (Math.sin(py * 0.09) > 0.4 ? 0.55 : 0);
        const vline2 = Math.max(0, 1 - Math.abs(px - 256) / 1.5) * (Math.sin(py * 0.09 + 1.7) > 0.4 ? 0.55 : 0);
        const hline = Math.max(0, 1 - Math.abs(py - 0) / 1.5) * (Math.sin(px * 0.09 + 0.8) > 0.4 ? 0.55 : 0);
        const hline2 = Math.max(0, 1 - Math.abs(py - 256) / 1.5) * (Math.sin(px * 0.09 + 2.5) > 0.4 ? 0.55 : 0);
        return Math.max(vline, vline2, hline, hline2);
      },
    },
    // 颗粒
    {
      col: C('#22355f'),
      f: (x, y) => {
        const nx = ((x + 256) / S) * 40;
        const ny = ((y + 256) / S) * 40;
        const n = vnoise(nx, ny) * 0.7 + vnoise(nx * 2.7 + 11, ny * 2.7 + 7) * 0.3;
        return Math.max(0, n - 0.48) * 0.2;
      },
    },
  ], { lit: false, ss: 2 }];
}

// ---- 特效贴图（运行时光晕/拖尾/火花/阴影/枪口闪光） ----

const FX = { lit: false, ss: 3 };

// 通用径向光晕，运行时用 Sprite.color 着色
SHAPES.glow = [128, [
  { col: WHT, f: (x, y) => Math.pow(Math.max(0, 1 - hyp(x, y) / 62), 2.4) },
], { ...FX, ss: 2 }];

// 软阴影椭圆
SHAPES.shadow = [96, [
  { col: [0, 0, 0], f: (x, y) => Math.pow(Math.max(0, 1 - (x / 43) ** 2 - (y / 20) ** 2), 2) * 0.5 },
], { ...FX, ss: 2 }];

// 弹道拖尾：+x 为头部，向 -x 渐隐，横向高斯
SHAPES.trail = [128, [
  {
    col: WHT,
    f: (x, y) => {
      const t = (x + 64) / 128;
      if (t <= 0) return 0;
      // 头部做圆角收口，避免在弹体后面出现一条硬直边
      const cap = t > 0.86 ? Math.sqrt(Math.max(0, 1 - ((t - 0.86) / 0.14) ** 2)) : 1;
      const head = Math.pow(t, 1.5) * cap;
      const thick = 9 + 13 * t;
      const yy = Math.exp(-((y / thick) ** 2) * 2.4);
      return head * yy;
    },
  },
], { ...FX, ss: 2 }];

// 命中火花：四角星 + 核心光斑
SHAPES.spark = [96, [
  { col: WHT, f: (x, y) => Math.exp(-((hyp(x, y) / 24) ** 2)) * 0.7 },
  { col: WHT, d: u(star(4, 3, 32, 0), circle(0, 0, 4.2)) },
], FX];

// 枪口闪光：短促四角爆闪
SHAPES.muzzle = [96, [
  { col: WHT, f: (x, y) => Math.exp(-((hyp(x, y) / 27) ** 2)) * 0.95 },
  { col: WHT, d: u(star(4, 6, 30, 0), circle(0, 0, 7)) },
], FX];

// 实体分辨率整体上调：几何按 k 等比放大，视觉尺寸保持不变
const RESIZE = {
  player: 192, mite: 144, shard: 96, shell: 168, spitter: 168, splitter: 168, elite: 240,
  charger: 128, bomber: 112,
  pulse: 96, missile: 120, ebullet: 96, blade: 120, gem: 84, gem_big: 108, heart: 108,
};
for (const [key, size] of Object.entries(RESIZE)) {
  const s = SHAPES[key];
  if (!s) continue;
  s[2] = { ...(s[2] || {}), k: size / s[0] };
  s[0] = size;
}

// ---- icons ----

const ICON_PLATE = (layers) => [
  { d: box(0, 0, 37, 37, 17), grow: 2.5, col: C('#050b18') },
  { d: box(0, 0, 37, 37, 17), col: C('#16224a') },
  ...layers,
];

const hexPts = (r) => Array.from({ length: 6 }, (_, i) => {
  const a = rad(30 + i * 60);
  return [Math.cos(a) * r, Math.sin(a) * r];
});

SHAPES.ic_pulse = [128, ICON_PLATE([
  { d: ring(0, 0, 17, 2.6), col: C('#8ff4ff') },
  { d: circle(0, 0, 4.4), col: C('#8ff4ff') },
  { d: u(box(0, -24, 2.4, 5, 2), box(0, 24, 2.4, 5, 2), box(-24, 0, 5, 2.4, 2), box(24, 0, 5, 2.4, 2)), col: C('#8ff4ff') },
])];

{
  const disc = u(circle(0, 0, 15), star(8, 13, 20));
  SHAPES.ic_blade = [128, ICON_PLATE([
    { d: disc, col: C('#c7f9ff') },
    { d: ring(0, 0, 9, 2.2), col: C('#6fbfd6') },
    { d: circle(0, 0, 4.4), col: INK },
  ])];
}

SHAPES.ic_aura = [128, ICON_PLATE([
  { d: ring(0, 0, 24, 2.2), col: C('#8f7bff') },
  { d: ring(0, 0, 15, 2.2), col: C('#b9a6ff') },
  { d: circle(0, 0, 5.6), col: C('#d9ccff') },
])];

SHAPES.ic_missile = [128, ICON_PLATE([
  { d: poly([[-4.5, 12], [0, 23], [4.5, 12]]), col: C('#ff9f43') },
  { d: both(poly([[7, 4], [17, 16], [7, 13]])), col: C('#ff9f43') },
  { d: box(0, -2, 7.5, 16, 7), col: C('#ffd06b') },
  { d: poly([[0, -27], [7.5, -8], [-7.5, -8]]), col: C('#fff3cf') },
  { d: circle(0, -2, 3.4), col: C('#35d6ff') },
])];

SHAPES.ic_bolt = [128, ICON_PLATE([
  { d: poly([[5, -26], [-13, 2], [-2, 2], [-6, 26], [14, -5], [2, -5]]), col: C('#ffe066') },
])];

SHAPES.ic_warhead = [128, ICON_PLATE([
  { d: circle(0, 4, 18), grow: 3, col: INK },
  { d: circle(0, 4, 18), col: C('#e8562a') },
  { d: circle(0, 6, 12), col: C('#c93a1c') },
  { d: seg(9, -10, 16, -18, 2.2), col: INK },
  { d: poly([[16, -23], [18, -19], [22, -18], [18, -16], [16, -12], [14, -16], [10, -18], [14, -19]]), col: C('#ffd23f') },
  { d: circle(-6, -2, 3), col: C('#ffb08a') },
])];

SHAPES.ic_overclock = [128, ICON_PLATE([
  { d: sub(box(0, 0, 18, 18, 5), box(0, 0, 12.5, 12.5, 3.5)), col: C('#7df9ff') },
  { d: circle(0, 0, 4.6), col: C('#7df9ff') },
  { d: u(box(-9, -22, 2, 4, 1.5), box(0, -22, 2, 4, 1.5), box(9, -22, 2, 4, 1.5),
    box(-9, 22, 2, 4, 1.5), box(0, 22, 2, 4, 1.5), box(9, 22, 2, 4, 1.5),
    box(-22, -9, 4, 2, 1.5), box(-22, 0, 4, 2, 1.5), box(-22, 9, 4, 2, 1.5),
    box(22, -9, 4, 2, 1.5), box(22, 0, 4, 2, 1.5), box(22, 9, 4, 2, 1.5)), col: C('#7df9ff') },
])];

SHAPES.ic_thruster = [128, ICON_PLATE([
  { d: poly([[0, -22], [17, -3], [8.5, -3], [0, -12], [-8.5, -3], [-17, -3]]), col: C('#6ef0a8') },
  { d: poly([[0, 0], [17, 19], [8.5, 19], [0, 10], [-8.5, 19], [-17, 19]]), col: C('#6ef0a8') },
])];

SHAPES.ic_magnet = [128, ICON_PLATE([
  { d: u(sub(ring(0, -2, 17, 6.5), box(0, 10, 30, 12)), box(-17, 8, 6.5, 8, 2), box(17, 8, 6.5, 8, 2)), col: C('#ff6b7f') },
  { d: u(box(-17, 17, 6.5, 4, 1.5), box(17, 17, 6.5, 4, 1.5)), col: C('#ffe9ec') },
])];

SHAPES.ic_plating = [128, ICON_PLATE([
  { d: poly([[0, -25], [19, -15], [19, 1], [0, 25], [-19, 1], [-19, -15]]), col: C('#7fb2ff') },
  { d: poly([[0, -16], [11, -10], [11, -1], [0, 14], [-11, -1], [-11, -10]]), col: C('#173466') },
  { d: poly([[0, -9], [5.5, -6], [5.5, -1.5], [0, 6], [-5.5, -1.5], [-5.5, -6]]), col: C('#dbe9ff') },
])];

{
  const dots = [];
  for (let i = 0; i < 6; i++) {
    const a = rad(i * 60);
    dots.push(circle(Math.cos(a) * 16, Math.sin(a) * 16, 3.2));
  }
  SHAPES.ic_nanite = [128, ICON_PLATE([
    { d: ring(0, 0, 23, 1.6), col: C('#3f8f7a') },
    { d: circle(0, 0, 6.6), col: C('#6ef0c9') },
    { d: u(...dots), col: C('#6ef0c9') },
  ])];
}

SHAPES.ic_battery = [128, ICON_PLATE([
  { d: box(0, -21, 5.5, 4, 2), col: C('#9df06e') },
  { d: sub(box(0, 3, 15, 21, 6), box(0, 3, 11, 17, 4)), col: C('#9df06e') },
  { d: u(box(0, -6, 7, 2.6, 1.2), box(0, 2, 7, 2.6, 1.2), box(0, 10, 7, 2.6, 1.2)), col: C('#9df06e') },
])];

SHAPES.ic_crit = [128, ICON_PLATE([
  { d: ring(0, 0, 17, 2.8), col: C('#ff6b6b') },
  { d: circle(0, 0, 4.6), col: C('#ff6b6b') },
  { d: u(seg(0, -28, 0, -17, 2.4), seg(0, 28, 0, 17, 2.4), seg(-28, 0, -17, 0, 2.4), seg(28, 0, 17, 0, 2.4)), col: C('#ff6b6b') },
])];

SHAPES.ic_phase = [128, ICON_PLATE([
  { d: sub(poly(hexPts(23)), poly(hexPts(16))), col: C('#b388ff') },
  { d: circle(0, 0, 5.6), col: C('#b388ff') },
])];

SHAPES.ic_patch = [128, ICON_PLATE([
  { d: u(box(0, 0, 7, 22, 4), box(0, 0, 22, 7, 4)), col: C('#6ef0a8') },
])];

SHAPES.ic_tune = [128, ICON_PLATE([
  { d: u(box(0, -15, 22, 2.5, 2), box(0, 0, 22, 2.5, 2), box(0, 15, 22, 2.5, 2)), col: C('#ffd06b') },
  { d: u(circle(8, -15, 4.8), circle(-10, 0, 4.8), circle(4, 15, 4.8)), col: C('#fff2cf') },
])];

// 融合武器图标
SHAPES.ic_nova = [128, ICON_PLATE([
  { d: ring(0, 0, 27, 1.4), col: C('#ff7a45'), a: 0.55 },
  { d: ring(0, 0, 21, 1.8), col: C('#ff9f43'), a: 0.8 },
  { d: u(star(4, 5, 21, 0), circle(0, 0, 7.5)), col: C('#ffd166') },
  { d: circle(0, 0, 4.2), col: C('#fff6d6') },
  { d: u(circle(-9, -9, 2.2), circle(10, -6, 1.6), circle(7, 10, 1.8)), col: C('#ffe9a8'), a: 0.85 },
])];

{
  // 双段折线近似螺旋臂，比直线更像漩涡
  const arm = (a0) => u(
    seg(Math.cos(a0) * 6.5, Math.sin(a0) * 6.5, Math.cos(a0 + 0.75) * 14, Math.sin(a0 + 0.75) * 14, 2.3),
    seg(Math.cos(a0 + 0.75) * 14, Math.sin(a0 + 0.75) * 14, Math.cos(a0 + 1.55) * 22, Math.sin(a0 + 1.55) * 22, 1.5),
  );
  SHAPES.ic_vortex = [128, ICON_PLATE([
    { d: sub(ring(0, 0, 25, 2), box(0, 0, 44, 9)), col: C('#8f7bff'), a: 0.75 },
    { d: u(arm(0), arm(2.09), arm(4.19)), col: C('#c9b3ff') },
    { d: circle(0, 0, 4.6), col: C('#efe6ff') },
    { d: u(circle(-15, 13, 1.6), circle(16, -11, 1.4)), col: C('#b9a6ff'), a: 0.8 },
  ])];
}

SHAPES.ic_storm = [128, ICON_PLATE([
  { d: ring(0, 0, 26, 1.4), col: C('#7fd4ff'), a: 0.55 },
  { d: poly([[5, -27], [-13, 1], [-2, 1], [-7, 27], [15, -6], [2, -6]]), col: C('#ffe066') },
  { d: u(seg(16, -20, 24, -12, 1.4), seg(-18, 12, -25, 20, 1.3)), col: C('#9fe8ff'), a: 0.85 },
  { d: circle(0, -2, 2.6), col: WHT },
])];

// ---- output ----

function uuidFor(key) {
  const h = createHash('md5').update('douyin-game:sprite:' + key).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function meta(key, size, repeat) {
  const uuid = uuidFor(key);
  const half = size / 2;
  const wrap = repeat ? 'repeat' : 'clamp-to-edge';
  return {
    ver: '1.0.24',
    importer: 'image',
    imported: true,
    uuid,
    files: ['.json', '.png'],
    subMetas: {
      '6c48a': {
        importer: 'texture',
        uuid: uuid + '@6c48a',
        displayName: key,
        id: '6c48a',
        name: 'texture',
        ver: '1.0.22',
        imported: true,
        files: ['.json'],
        subMetas: {},
        userData: {
          wrapModeS: wrap,
          wrapModeT: wrap,
          minfilter: 'linear',
          magfilter: 'linear',
          mipfilter: 'none',
          anisotropy: 0,
          isUuid: true,
          imageUuidOrDatabaseUri: uuid,
          visible: false,
        },
      },
      f9941: {
        importer: 'sprite-frame',
        uuid: uuid + '@f9941',
        displayName: key,
        id: 'f9941',
        name: 'spriteFrame',
        ver: '1.0.11',
        imported: true,
        files: ['.json'],
        subMetas: {},
        userData: {
          trimType: 'auto',
          trimThreshold: 1,
          rotated: false,
          offsetX: 0,
          offsetY: 0,
          trimX: 0,
          trimY: 0,
          width: size,
          height: size,
          rawWidth: size,
          rawHeight: size,
          borderTop: 0,
          borderBottom: 0,
          borderLeft: 0,
          borderRight: 0,
          isUuid: true,
          imageUuidOrDatabaseUri: uuid + '@6c48a',
          atlasUuid: '',
          packable: key !== 'bg_tile',
          pixelsToUnit: 100,
          pivotX: 0.5,
          pivotY: 0.5,
          meshType: 0,
          vertices: {
            rawPosition: [-half, -half, 0, half, -half, 0, -half, half, 0, half, half, 0],
            indexes: [0, 1, 2, 2, 1, 3],
            uv: [0, size, size, size, 0, 0, size, 0],
            nuv: [0, 1, 1, 1, 0, 0, 1, 0],
            minPos: [-half, -half, 0],
            maxPos: [half, half, 0],
          },
        },
      },
    },
    userData: {
      hasAlpha: true,
      type: 'sprite-frame',
      redirect: uuid + '@f9941',
      fixAlphaTransparencyArtifacts: true,
    },
  };
}

mkdirSync(OUT, { recursive: true });
const keys = Object.keys(SHAPES);
for (const key of keys) {
  const [size, layers, opts] = SHAPES[key];
  const rgba = render(size, layers, opts);
  writeFileSync(join(OUT, key + '.png'), encodePNG(size, rgba));
  writeFileSync(join(OUT, key + '.png.meta'), JSON.stringify(meta(key, size, key === 'bg_tile'), null, 2) + '\n');
}
console.log(`wrote ${keys.length} sprites to ${OUT}`);

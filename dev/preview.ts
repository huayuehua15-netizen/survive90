import { DURATION, ENEMIES, Sim, getBlades } from '../assets/scripts/core/index';
import type { SimEvent, UpgradeOption } from '../assets/scripts/core/index';
import { COLOR, DEATH_COLOR, JOY_KNOB, JOY_RADIUS, RARITY_COLOR, RARITY_NAME } from '../assets/scripts/view/theme';
import { botPickUpgrade, botSteer } from './bot';

const SPRITE_KEYS = [
  'player', 'mite', 'shard', 'shell', 'spitter', 'splitter', 'elite',
  'pulse', 'missile', 'ebullet', 'blade', 'gem', 'gem_big', 'heart', 'aura', 'shock', 'bg_tile',
  'ic_pulse', 'ic_blade', 'ic_aura', 'ic_missile', 'ic_bolt',
  'ic_warhead', 'ic_overclock', 'ic_thruster', 'ic_magnet', 'ic_plating', 'ic_nanite', 'ic_battery', 'ic_crit', 'ic_phase',
  'ic_patch', 'ic_tune',
];

const params = new URLSearchParams(location.search);
const W = 720;
const H = Number(params.get('h') || 1280);
const STEP = 1 / 60;

const canvas = document.createElement('canvas');
document.body.appendChild(canvas);
const ctx = canvas.getContext('2d')!;
let dpr = 1;

const cx = W / 2;
const cy = H / 2;
const top = H / 2;
const Y = (y: number) => cy - y;

const images: Record<string, HTMLImageElement> = {};

async function loadImages(): Promise<void> {
  await Promise.all(SPRITE_KEYS.map((k) => new Promise<void>((resolve) => {
    const im = new Image();
    im.onload = () => { images[k] = im; resolve(); };
    im.onerror = () => { console.warn('missing sprite', k); resolve(); };
    im.src = '/assets/resources/sprites/' + k + '.png';
  })));
}

function fit(): void {
  dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  const s = Math.min(window.innerWidth / W, window.innerHeight / H);
  canvas.style.width = Math.round(W * s) + 'px';
  canvas.style.height = Math.round(H * s) + 'px';
}

function hexA(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
}

const ringCache = new Map<string, HTMLCanvasElement>();

function ringImg(color: string): HTMLCanvasElement {
  let c = ringCache.get(color);
  if (!c) {
    c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const g = c.getContext('2d')!;
    g.drawImage(images.shock, 0, 0, 128, 128);
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = color;
    g.fillRect(0, 0, 128, 128);
    ringCache.set(color, c);
  }
  return c;
}

function sprite(img: string | HTMLCanvasElement, x: number, y: number, size: number, rotDeg = 0, alpha = 1, scale = 1): void {
  const im = typeof img === 'string' ? images[img] : img;
  if (!im) return;
  const s = size * scale;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(cx + x, cy - y);
  if (rotDeg) ctx.rotate(-rotDeg * Math.PI / 180);
  ctx.drawImage(im, -s / 2, -s / 2, s, s);
  ctx.restore();
}

interface BoxStyle {
  fill?: string;
  fillA?: number;
  stroke?: string;
  strokeA?: number;
  lw?: number;
}

function rectC(x: number, y: number, w: number, h: number, r: number, st: BoxStyle): void {
  ctx.beginPath();
  ctx.roundRect(cx + x - w / 2, cy - y - h / 2, w, h, r);
  if (st.fill) {
    ctx.fillStyle = hexA(st.fill, st.fillA ?? 1);
    ctx.fill();
  }
  if (st.stroke) {
    ctx.lineWidth = st.lw ?? 2;
    ctx.strokeStyle = hexA(st.stroke, st.strokeA ?? 1);
    ctx.stroke();
  }
}

function circleC(x: number, y: number, r: number, fill: string, a = 1): void {
  ctx.beginPath();
  ctx.arc(cx + x, cy - y, r, 0, Math.PI * 2);
  ctx.fillStyle = hexA(fill, a);
  ctx.fill();
}

interface TextOpts {
  bold?: boolean;
  align?: 'left' | 'center' | 'right';
  width?: number;
  alpha?: number;
  stroke?: string;
  strokeW?: number;
}

function textC(s: string, x: number, y: number, size: number, color: string, o: TextOpts = {}): void {
  const align = o.align ?? 'center';
  let tx = cx + x;
  if (o.width) {
    if (align === 'left') tx = cx + x - o.width / 2;
    else if (align === 'right') tx = cx + x + o.width / 2;
  }
  ctx.save();
  ctx.globalAlpha = o.alpha ?? 1;
  ctx.font = (o.bold ? '700 ' : '') + size + 'px "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif';
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  if (o.stroke) {
    ctx.lineJoin = 'round';
    ctx.lineWidth = o.strokeW ?? 6;
    ctx.strokeStyle = o.stroke;
    ctx.strokeText(s, tx, cy - y);
  }
  ctx.fillStyle = color;
  ctx.fillText(s, tx, cy - y);
  ctx.restore();
}

type Mode = 'menu' | 'play' | 'pick' | 'over';

let mode: Mode = 'menu';
let sim = new Sim({ width: W, height: H });
let clock = 0;
let acc = 0;
let alertText = '';
let alertLife = 0;
let flashT = 0;
let flashCol = COLOR.danger;
let shakeT = 0;
let best = Number(localStorage.getItem('survive90.best') || 0) || 0;
let newBest = false;
let overSum = sim.summary;
let bgPattern: CanvasPattern | null = null;

interface RingFx { x: number; y: number; life: number; max: number; r0: number; r1: number; color: string }
interface ZapFx { pts: number[]; life: number; max: number }

const rings: RingFx[] = [];
const zaps: ZapFx[] = [];

const joy = { active: false, ox: 0, oy: 0, kx: 0, ky: 0 };
const kb = { x: 0, y: 0 };

function addRing(x: number, y: number, r0: number, r1: number, life: number, color: string): void {
  if (rings.length > 60) rings.shift();
  rings.push({ x, y, r0, r1, life, max: life, color });
}

function releaseJoy(): void {
  joy.active = false;
  joy.kx = 0;
  joy.ky = 0;
  if (mode === 'play') sim.setMove(0, 0);
}

function consume(events: SimEvent[]): void {
  for (const ev of events) {
    switch (ev.type) {
      case 'death':
        addRing(ev.x, ev.y, ENEMIES[ev.kind].size * 0.35, ENEMIES[ev.kind].size * 1.25, 0.24, DEATH_COLOR[ev.kind]);
        break;
      case 'boom':
        addRing(ev.x, ev.y, ev.r * 0.35, ev.r * 1.18, 0.32, '#ffd166');
        addRing(ev.x, ev.y, ev.r * 0.2, ev.r * 0.8, 0.22, '#ffffff');
        break;
      case 'block':
        addRing(ev.x, ev.y, 34, 64, 0.28, '#b388ff');
        flashT = 0.3;
        flashCol = COLOR.accent;
        break;
      case 'pickup':
        if (ev.kind === 'heal') addRing(ev.x, ev.y, 18, 48, 0.3, '#64f59b');
        break;
      case 'levelup':
        addRing(sim.player.x, sim.player.y, 40, 150, 0.45, '#4fd8ff');
        break;
      case 'hurt':
        shakeT = 0.22;
        flashT = 0.3;
        flashCol = COLOR.danger;
        break;
      case 'zap':
        zaps.push({ pts: ev.pts, life: 0.16, max: 0.16 });
        break;
      case 'alert':
        alertText = ev.text;
        alertLife = 1.6;
        break;
    }
  }
}

function startRun(seed?: number): void {
  sim = new Sim({ width: W, height: H });
  sim.start(seed ?? ((Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0));
  mode = 'play';
  acc = 0;
  alertLife = 0;
  alertText = '';
  flashT = 0;
  shakeT = 0;
  newBest = false;
  rings.length = 0;
  zaps.length = 0;
  overSum = sim.summary;
  releaseJoy();
}

function toMenu(): void {
  mode = 'menu';
  releaseJoy();
}

function toOver(): void {
  mode = 'over';
  alertLife = 0;
  releaseJoy();
  overSum = sim.summary;
  newBest = overSum.score > best;
  if (newBest) {
    best = overSum.score;
    localStorage.setItem('survive90.best', String(best));
  }
}

function pick(i: number): void {
  if (mode !== 'pick') return;
  sim.choose(i);
  if (sim.phase === 'playing') mode = 'play';
}

function stepPlay(dt: number): void {
  acc += dt;
  let steps = 0;
  while (acc >= STEP && steps < 5 && sim.phase === 'playing') {
    sim.step(STEP);
    acc -= STEP;
    steps++;
    consume(sim.drainEvents());
  }
  if (acc > STEP) acc = 0;
  if (sim.phase === 'levelup') {
    mode = 'pick';
    releaseJoy();
  } else if ((sim.phase as string) === 'over') {
    toOver();
  }
}

function drawBg(): void {
  ctx.save();
  ctx.translate(cx - 128, cy - 128);
  ctx.fillStyle = bgPattern ?? COLOR.bg;
  ctx.fillRect(-cx - 256, -cy - 256, W + 512, H + 512);
  ctx.restore();
}

function drawWorld(clockT: number): void {
  const p = sim.player;
  const auraR = sim.auraRadius;
  if (auraR > 0) {
    const a = (215 + 30 * Math.sin(clockT * 5)) / 255;
    sprite('aura', p.x, p.y, auraR * (256 / 116), (clockT * 14) % 360, a);
  }

  for (const g of sim.gems) {
    const key = g.kind === 'heal' ? 'heart' : g.kind === 'big' ? 'gem_big' : 'gem';
    const base = g.kind === 'heal' ? 42 : g.kind === 'big' ? 40 : 27;
    const bob = 1 + 0.09 * Math.sin(clockT * 6 + g.x * 0.05 + g.y * 0.04);
    sprite(key, g.x, g.y, base, 0, 1, bob);
  }

  for (const e of sim.enemies) {
    if (e.hp <= 0) continue;
    const def = ENEMIES[e.kind];
    const rot = e.kind === 'shard' || e.kind === 'spitter' || e.kind === 'elite' ? e.ang * 180 / Math.PI - 90 : 0;
    const pop = 1 + e.flash * 1.6 + (e.kind === 'elite' ? 0.03 * Math.sin(clockT * 4) : 0);
    sprite(def.sprite, e.x, e.y, def.size, rot, 1, pop);
  }

  const phaseLv = p.passives.phase ?? 0;
  if (phaseLv > 0) {
    const ready = p.shieldTimer <= 0;
    sprite(ringImg(ready ? '#7de8ff' : '#6c7fb8'), p.x, p.y, ready ? 78 : 58, ready ? (clockT * 60) % 360 : 0, ready ? 235 / 255 : 90 / 255);
  }

  const blink = p.invuln > 0 && Math.floor(clockT * 22) % 2 === 0 ? 90 / 255 : 1;
  sprite('player', p.x, p.y, 70, p.aim * 180 / Math.PI - 90, blink);

  for (const b of getBlades(sim)) sprite('blade', b.x, b.y, 56, (clockT * 520) % 360);
  for (const b of sim.bullets) sprite('pulse', b.x, b.y, 48, Math.atan2(b.vy, b.vx) * 180 / Math.PI - 90);
  for (const m of sim.missiles) sprite('missile', m.x, m.y, 56, m.ang * 180 / Math.PI - 90);
  for (const b of sim.ebullets) sprite('ebullet', b.x, b.y, b.r * 4.4);

  for (const fx of rings) {
    if (fx.life <= 0) continue;
    const k = 1 - fx.life / fx.max;
    const ease = 1 - (1 - k) * (1 - k);
    const size = (fx.r0 + (fx.r1 - fx.r0) * ease) * (256 / 106);
    sprite(ringImg(fx.color), fx.x, fx.y, size, 0, (1 - k) * (1 - k));
  }

  for (const z of zaps) {
    const alpha = Math.min(1, z.life / (z.max * 0.6));
    drawZap(z.pts, alpha);
  }
}

function drawZap(pts: number[], alpha: number): void {
  const n = pts.length / 2;
  if (n < 2) return;
  const passes: [number, string][] = [[7, 'rgba(63,198,255,0.5)'], [2.6, 'rgba(255,255,255,1)']];
  for (const [width, col] of passes) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineWidth = width;
    ctx.strokeStyle = col;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx + pts[0], cy - pts[1]);
    for (let i = 1; i < n; i++) {
      const ax = pts[(i - 1) * 2];
      const ay = pts[(i - 1) * 2 + 1];
      const bx = pts[i * 2];
      const by = pts[i * 2 + 1];
      const dx = bx - ax;
      const dy = by - ay;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const j1 = (Math.random() * 2 - 1) * 13;
      const j2 = (Math.random() * 2 - 1) * 13;
      ctx.lineTo(cx + ax + dx * 0.33 + nx * j1, cy - (ay + dy * 0.33 + ny * j1));
      ctx.lineTo(cx + ax + dx * 0.66 - nx * j2, cy - (ay + dy * 0.66 - ny * j2));
      ctx.lineTo(cx + bx, cy - by);
    }
    ctx.stroke();
    ctx.restore();
  }
}

function drawHud(): void {
  const p = sim.player;

  ctx.fillStyle = hexA('#060b1a', 0.72);
  ctx.fillRect(0, 0, W, 104);
  ctx.strokeStyle = hexA(COLOR.line, 0.7);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, 104);
  ctx.lineTo(W, 104);
  ctx.stroke();

  rectC(-220, top - 36, 240, 24, 12, { fill: '#16223f', fillA: 0.95, stroke: '#3a4f86', strokeA: 0.9, lw: 2 });
  const hp = Math.max(0, Math.ceil(p.hp));
  const k = Math.max(0, Math.min(1, hp / p.maxHp));
  if (k > 0) {
    const w = Math.max(16, 232 * k);
    const col = k > 0.5 ? COLOR.hp : k > 0.25 ? COLOR.gold : COLOR.hpLow;
    rectC(-220 - 116 + w / 2, top - 36, w, 16, 8, { fill: col });
  }
  textC(hp + '/' + p.maxHp, -220, top - 36, 20, COLOR.text, { bold: true, width: 230 });

  const left = Math.max(0, Math.ceil(sim.timeLeft));
  const mm = Math.floor(left / 60);
  const ss = left % 60;
  textC((mm < 10 ? '0' : '') + mm + ':' + (ss < 10 ? '0' : '') + ss, 0, top - 36, 44, left <= 10 ? COLOR.gold : COLOR.text, { bold: true, width: 170 });
  const sc = sim.killScore + Math.floor(Math.min(sim.t, DURATION)) * 8 + p.level * 40 + Math.round(p.hp) * 2;
  textC('分数 ' + sc, 228, top - 36, 28, COLOR.text, { bold: true, align: 'right', width: 230 });

  textC('Lv.' + p.level, -306, top - 80, 22, COLOR.xp, { bold: true, align: 'left', width: 80 });
  rectC(-262 + 606 / 2, top - 80, 606, 10, 5, { fill: '#16223f', fillA: 0.95 });
  const xpK = Math.max(0, Math.min(1, p.xp / p.xpNext));
  if (xpK > 0) {
    const w = Math.max(10, 606 * xpK);
    rectC(-262 + w / 2, top - 80, w, 10, 5, { fill: COLOR.xp });
  }

  const phaseLv = p.passives.phase ?? 0;
  if (phaseLv > 0) {
    const ready = p.shieldTimer <= 0;
    textC(ready ? '相位护盾 就绪' : '相位护盾 ' + p.shieldTimer.toFixed(1) + 's', -224, top - 122, 20, ready ? COLOR.shield : COLOR.dim, { bold: true, align: 'left', width: 240 });
  }

  if (alertLife > 0) {
    const ak = Math.max(0, alertLife) / 1.6;
    const a = Math.min(1, ak * 5);
    const pop = 1 + 0.22 * Math.max(0, (ak - 0.82) * 5);
    ctx.save();
    ctx.translate(cx, cy - (top - 200));
    ctx.scale(pop, pop);
    ctx.translate(-cx, -(cy - (top - 200)));
    textC(alertText, 0, top - 200, 46, COLOR.gold, { bold: true, width: 620, alpha: a, stroke: '#04101f', strokeW: 6 });
    ctx.restore();
  }

  if (sim.t < 6 && mode === 'play') {
    const a = Math.max(0, Math.min(1, (6 - sim.t) / 1.2));
    textC('按住屏幕拖动移动，武器会自动开火', 0, -H / 2 + 150, 28, COLOR.dim, { width: 560, alpha: a });
  }

  if (joy.active) {
    circleC(joy.ox, joy.oy, JOY_RADIUS, '#12224a', 0.45);
    ctx.beginPath();
    ctx.arc(cx + joy.ox, cy - joy.oy, JOY_RADIUS, 0, Math.PI * 2);
    ctx.lineWidth = 3;
    ctx.strokeStyle = hexA(COLOR.accent, 0.55);
    ctx.stroke();
    circleC(joy.ox + joy.kx * JOY_RADIUS, joy.oy + joy.ky * JOY_RADIUS, JOY_KNOB, COLOR.accent, 0.85);
  }

  if (flashT > 0) {
    const a = Math.max(0, flashT / 0.3) * 0.22;
    ctx.fillStyle = hexA(flashCol, a);
    ctx.fillRect(0, 0, W, H);
  }
}

function drawMask(): void {
  ctx.fillStyle = hexA('#070c1c', 0.84);
  ctx.fillRect(0, 0, W, H);
}

function drawMenu(): void {
  drawMask();
  textC('90秒生存', 0, 210, 88, COLOR.text, { bold: true, width: 620 });
  rectC(0, 140, 110, 8, 4, { fill: COLOR.accent });
  textC('活下来，活得久一点', 0, 92, 30, COLOR.dim, { width: 600 });
  textC('最高分 ' + best, 0, 8, 32, COLOR.gold, { bold: true, width: 420 });
  rectC(0, -130, 320, 100, 50, { fill: COLOR.accent });
  textC('开始', 0, -130, 46, '#06101f', { bold: true, width: 300 });
  textC('按住屏幕拖动移动，武器自动开火', 0, -262, 24, COLOR.dim, { width: 620 });
  textC('每升一级三选一，撑满 90 秒', 0, -302, 24, COLOR.dim, { width: 620 });
}

function drawPick(choices: UpgradeOption[], level: number): void {
  drawMask();
  textC('升级！', 0, 356, 64, COLOR.text, { bold: true, width: 500 });
  textC('Lv.' + level + ' · 选择一项强化', 0, 292, 28, COLOR.dim, { width: 560 });
  for (let i = 0; i < choices.length && i < 3; i++) {
    const opt = choices[i];
    const y = 150 - i * 192;
    const rar = RARITY_COLOR[opt.rarity];
    rectC(0, y, 620, 172, 24, { fill: COLOR.card, fillA: 0.97, stroke: rar, lw: 3 });
    circleC(-222, y, 56, '#0d1730', 0.9);
    sprite(opt.icon, -222, y, 96);
    rectC(-294, y, 10, 116, 5, { fill: rar });
    textC(opt.name, -10, y + 36, 36, COLOR.text, { bold: true, align: 'left', width: 300 });
    textC(opt.text, 65, y - 28, 25, COLOR.dim, { align: 'left', width: 450 });
    const lvStr = opt.kind === 'bonus' ? '补给' : (opt.level === 1 ? '新 ' : '') + 'Lv.' + opt.level + '/' + opt.max;
    textC(lvStr, 232, y + 32, 26, opt.level === 1 && opt.kind !== 'bonus' ? COLOR.gold : COLOR.text, { bold: true, align: 'right', width: 116 });
    textC(opt.kind === 'bonus' ? '临时' : RARITY_NAME[opt.rarity], 232, y - 4, 22, rar, { align: 'right', width: 116 });
  }
  if (sim.rerolls > 0) {
    rectC(0, -436, 300, 78, 39, { fill: COLOR.panel, fillA: 0.95, stroke: COLOR.line, strokeA: 0.9, lw: 2 });
    textC('重置选项 (' + sim.rerolls + ')', 0, -436, 28, COLOR.text, { bold: true, width: 280 });
  }
}

function drawOver(): void {
  drawMask();
  const s = overSum;
  textC(s.victory ? '撑住了！' : '倒下了', 0, 330, 72, s.victory ? COLOR.gold : COLOR.danger, { bold: true, width: 560 });
  textC(s.victory ? '你活过了 90 秒' : '坚持了 ' + s.time.toFixed(1) + ' 秒', 0, 258, 30, COLOR.dim, { width: 560 });
  textC(String(s.score), 0, 150, 96, COLOR.text, { bold: true, width: 560 });
  if (newBest) textC('新纪录！', 0, 74, 32, COLOR.gold, { bold: true, width: 300 });
  rectC(0, -70, 560, 268, 24, { fill: COLOR.panel, fillA: 0.94, stroke: COLOR.line, strokeA: 0.85, lw: 2 });
  const labels = ['击杀 ' + s.kills + ' 只', '等级 ' + s.level, '剩余生命 ' + s.hp, '存活 ' + Math.floor(s.time) + ' 秒', '通关奖励'];
  const vals = [s.killScore, s.levelScore, s.hpScore, s.timeScore, s.clearScore];
  for (let i = 0; i < 5; i++) {
    const y = -70 + 86 - i * 43;
    textC(labels[i], -130, y, 26, COLOR.dim, { align: 'left', width: 250 });
    textC(vals[i] > 0 ? '+' + vals[i] : '—', 166, y, 26, COLOR.text, { bold: true, align: 'right', width: 170 });
  }
  textC('最高分 ' + best, 0, -250, 28, COLOR.gold, { bold: true, width: 400 });
  rectC(0, -344, 320, 96, 48, { fill: COLOR.accent });
  textC('再来一局', 0, -344, 42, '#06101f', { bold: true, width: 300 });
  textC('返回主页', 0, -428, 26, COLOR.dim, { width: 220 });
}

function draw(): void {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = COLOR.bg;
  ctx.fillRect(0, 0, W, H);

  let shx = 0;
  let shy = 0;
  if (shakeT > 0) {
    const k = shakeT / 0.22;
    shx = (Math.random() * 2 - 1) * 9 * k;
    shy = (Math.random() * 2 - 1) * 9 * k;
  }
  ctx.save();
  ctx.translate(shx, -shy);
  drawBg();
  if (mode !== 'menu') {
    drawWorld(clock);
    ctx.restore();
    drawHud();
  } else {
    ctx.restore();
  }

  if (mode === 'menu') drawMenu();
  else if (mode === 'pick' && sim.phase === 'levelup') drawPick(sim.choices, sim.player.level);
  else if (mode === 'over') drawOver();
}

function advanceFx(dt: number): void {
  if (alertLife > 0) alertLife -= dt;
  if (flashT > 0) flashT -= dt;
  if (shakeT > 0) shakeT -= dt;
  for (let i = rings.length - 1; i >= 0; i--) {
    rings[i].life -= dt;
    if (rings[i].life <= 0) rings.splice(i, 1);
  }
  for (let i = zaps.length - 1; i >= 0; i--) {
    zaps[i].life -= dt;
    if (zaps[i].life <= 0) zaps.splice(i, 1);
  }
}

function update(dt: number): void {
  clock += dt;
  advanceFx(dt);

  if (mode === 'pick' && auto) pick(botPickUpgrade(sim));
  if (mode !== 'play') return;
  if (auto && !joy.active) botSteer(sim);
  else if (!joy.active && (kb.x || kb.y)) {
    const len = Math.hypot(kb.x, kb.y);
    sim.setMove(kb.x / len, kb.y / len);
  }
  stepPlay(dt);
}

function hit(x: number, y: number, bx: number, by: number, bw: number, bh: number): boolean {
  return Math.abs(x - bx) <= bw / 2 && Math.abs(y - by) <= bh / 2;
}

function toLogical(e: PointerEvent): { x: number; y: number } {
  const r = canvas.getBoundingClientRect();
  return {
    x: ((e.clientX - r.left) / r.width) * W - cx,
    y: cy - ((e.clientY - r.top) / r.height) * H,
  };
}

function pointJoy(p: { x: number; y: number }): void {
  const dx = p.x - joy.ox;
  const dy = p.y - joy.oy;
  const d = Math.hypot(dx, dy);
  if (d < 6) {
    joy.kx = 0;
    joy.ky = 0;
    sim.setMove(0, 0);
    return;
  }
  const k = Math.min(1, JOY_RADIUS / d);
  joy.kx = (dx * k) / JOY_RADIUS;
  joy.ky = (dy * k) / JOY_RADIUS;
  sim.setMove(joy.kx, joy.ky);
}

canvas.addEventListener('pointerdown', (e) => {
  const p = toLogical(e);
  if (mode === 'menu') {
    if (hit(p.x, p.y, 0, -130, 320, 100)) startRun();
    return;
  }
  if (mode === 'pick') {
    for (let i = 0; i < 3; i++) {
      if (hit(p.x, p.y, 0, 150 - i * 192, 620, 172)) {
        pick(i);
        return;
      }
    }
    if (sim.rerolls > 0 && hit(p.x, p.y, 0, -436, 300, 78)) sim.reroll();
    return;
  }
  if (mode === 'over') {
    if (hit(p.x, p.y, 0, -344, 320, 96)) startRun();
    else if (hit(p.x, p.y, 0, -428, 220, 64)) toMenu();
    return;
  }
  joy.active = true;
  joy.ox = p.x;
  joy.oy = p.y;
  joy.kx = 0;
  joy.ky = 0;
  canvas.setPointerCapture(e.pointerId);
});

canvas.addEventListener('pointermove', (e) => {
  if (mode !== 'play' || !joy.active) return;
  pointJoy(toLogical(e));
});

function up(): void {
  releaseJoy();
}
canvas.addEventListener('pointerup', up);
canvas.addEventListener('pointercancel', up);

window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (k === 'a' || k === 'arrowleft') kb.x = -1;
  else if (k === 'd' || k === 'arrowright') kb.x = 1;
  else if (k === 'w' || k === 'arrowup') kb.y = 1;
  else if (k === 's' || k === 'arrowdown') kb.y = -1;
  if (k === 'r' && (mode as string) === 'over') startRun();
  if (k === 'r' && mode === 'pick' && sim.rerolls > 0) sim.reroll();
});
window.addEventListener('keyup', (e) => {
  const k = e.key.toLowerCase();
  if (k === 'a' || k === 'arrowleft') kb.x = 0;
  if (k === 'd' || k === 'arrowright') kb.x = 0;
  if (k === 'w' || k === 'arrowup') kb.y = 0;
  if (k === 's' || k === 'arrowdown') kb.y = 0;
});

const auto = params.get('auto') === '1';
const freeze = params.get('freeze') === '1';
const ff = Number(params.get('ff') || 0);
const want = params.get('state') || '';
const seedParam = params.get('seed');
const seed = seedParam ? Number(seedParam) >>> 0 : undefined;

await loadImages();
if (images.bg_tile) bgPattern = ctx.createPattern(images.bg_tile, 'repeat');
window.addEventListener('resize', () => {
  fit();
  if (freeze) draw();
});
fit();

if (auto || ff > 0 || want === 'pick' || want === 'over' || want === 'play') {
  startRun(seed);
  if (want === 'pick' || want === 'over') {
    let guard = 0;
    while (guard++ < 60 * 200) {
      if (mode === 'pick') {
        if (want === 'pick') break;
        pick(botPickUpgrade(sim));
        if ((sim.phase as string) === 'over') toOver();
        continue;
      }
      if (sim.phase === 'over') break;
      botSteer(sim);
      sim.step(STEP);
      consume(sim.drainEvents());
      advanceFx(STEP);
      if (sim.phase === 'levelup') {
        mode = 'pick';
        releaseJoy();
      } else if ((sim.phase as string) === 'over') {
        toOver();
      }
    }
  } else if (ff > 0) {
    let guard = 0;
    while (guard++ < 60 * 300 && sim.phase !== 'over' && sim.t < ff) {
      if (mode === 'pick') {
        pick(botPickUpgrade(sim));
        if ((sim.phase as string) === 'over') toOver();
        continue;
      }
      botSteer(sim);
      sim.step(STEP);
      consume(sim.drainEvents());
      advanceFx(STEP);
      if (sim.phase === 'levelup') mode = 'pick';
      else if ((sim.phase as string) === 'over') toOver();
    }
    while (sim.phase === 'levelup') pick(botPickUpgrade(sim));
  }
}

let last = performance.now();
function frame(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  update(dt);
  draw();
  if (!freeze) requestAnimationFrame(frame);
}

if (freeze) {
  draw();
} else {
  requestAnimationFrame(frame);
}
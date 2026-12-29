import { WEAPONS } from './config';
import type { WeaponLevel, WeaponId } from './config';
import type { Sim, Enemy } from './sim';

const PULSE_SPEED = 760;
const PULSE_LIFE = 0.85;
const PULSE_RANGE = 640;
const BLADE_HIT_CD = 0.45;
const BLADE_SIZE = 22;
const MISSILE_SPEED = 380;
const MISSILE_TURN = 5.2;
const BOLT_RANGE = 440;
const BOLT_JUMP_RANGE = 210;

const TIMED_WEAPONS: WeaponId[] = ['pulse', 'aura', 'missile', 'bolt', 'nova', 'vortex', 'storm'];

// 回旋刃与融合后的湮灭漩涡共用一套环绕逻辑
function bladeLevel(p: { weapons: Partial<Record<WeaponId, { lv: number }>> }): { def: typeof WEAPONS.blade; lv: number } | null {
  const b = p.weapons.blade;
  if (b) return { def: WEAPONS.blade, lv: b.lv };
  const v = p.weapons.vortex;
  if (v) return { def: WEAPONS.vortex, lv: v.lv };
  return null;
}

export function updateWeapons(s: Sim, dt: number): void {
  // 逐帧轮换处理顺序：子弹是后加的先生效，固定顺序会让某一边总是“后发先至”，造成先后手偏置
  const n = s.players.length;
  const flip = s.tick & 1;
  for (let k = 0; k < n; k++) {
    const slot = flip ? n - 1 - k : k;
    const p = s.players[slot];
    if (p.downed || p.eliminated || p.hp <= 0) continue;
    updateWeaponsFor(s, slot, dt);
  }
  // 已发射的导弹在发射者倒地后仍继续飞行结算
  for (let k = 0; k < n; k++) {
    updateMissiles(s, flip ? n - 1 - k : k, dt);
  }
}

function updateWeaponsFor(s: Sim, slot: number, dt: number): void {
  const p = s.players[slot];
  const blade = bladeLevel(p);
  if (blade) {
    const lvl = blade.def.levels[blade.lv - 1];
    p.bladeAngle += (lvl.spin ?? 3) * p.rateMul * dt;
  }

  for (const id of TIMED_WEAPONS) {
    const w = p.weapons[id];
    if (!w) continue;
    w.t -= dt * p.rateMul;
    if (w.t > 0) continue;
    const lvl = WEAPONS[id].levels[w.lv - 1];
    let fired = false;
    if (id === 'pulse') fired = firePulse(s, slot, lvl);
    else if (id === 'aura') fired = tickAura(s, slot, lvl);
    else if (id === 'missile') fired = fireMissiles(s, slot, lvl);
    else if (id === 'bolt') fired = fireBolt(s, slot, lvl);
    else if (id === 'nova') fired = fireNova(s, slot, lvl);
    else if (id === 'vortex') fired = tickVortex(s, slot, lvl);
    else fired = fireBolt(s, slot, lvl, 'storm');
    // 没有目标就空着，等敌人进范围再出手
    if (fired) w.t = lvl.cd;
  }

  updateBlades(s, slot);
}

function firePulse(s: Sim, slot: number, lvl: WeaponLevel): boolean {
  const p = s.players[slot];
  const target = s.nearestEnemy(p.x, p.y, PULSE_RANGE, undefined, slot);
  if (!target) return false;

  const base = Math.atan2(target.y - p.y, target.x - p.x);
  p.aim = base;
  p.aimT = 0.5;

  const count = lvl.count ?? 1;
  for (let i = 0; i < count; i++) {
    const a = base + (i - (count - 1) / 2) * 0.15;
    const c = Math.cos(a);
    const sn = Math.sin(a);
    s.bullets.push({
      id: s.allocEntityId(),
      owner: slot,
      x: p.x + c * 24,
      y: p.y + sn * 24,
      vx: c * PULSE_SPEED,
      vy: sn * PULSE_SPEED,
      r: 8,
      dmg: lvl.dmg,
      pierce: lvl.pierce ?? 0,
      life: PULSE_LIFE,
      hits: [],
    });
  }
  s.events.push({ type: 'shoot', weapon: 'pulse', slot });
  return true;
}

function tickAura(s: Sim, slot: number, lvl: WeaponLevel): boolean {
  const p = s.players[slot];
  const radius = lvl.radius ?? 100;
  let touched = false;

  for (const e of s.enemies) {
    if (e.hp <= 0 || e.ghost === slot) continue;
    const dx = e.x - p.x;
    const dy = e.y - p.y;
    const rr = radius + e.r;
    if (dx * dx + dy * dy > rr * rr) continue;
    s.hit(e, lvl.dmg, 'aura', dx, dy, 12, slot);
    touched = true;
  }

  return touched;
}

function fireMissiles(s: Sim, slot: number, lvl: WeaponLevel): boolean {
  const p = s.players[slot];
  const count = lvl.count ?? 1;
  const targets = s.pickEnemies(p.x, p.y, PULSE_RANGE, count);
  if (targets.length === 0) return false;

  for (let i = 0; i < count; i++) {
    const t = targets[i % targets.length];
    const a = Math.atan2(t.y - p.y, t.x - p.x) + s.rng.range(-0.45, 0.45);
    s.missiles.push({
      id: s.allocEntityId(),
      owner: slot,
      x: p.x,
      y: p.y,
      ang: a,
      target: t.id,
      dmg: lvl.dmg,
      radius: lvl.radius ?? 60,
      life: 3.2,
    });
  }
  s.events.push({ type: 'shoot', weapon: 'missile', slot });
  return true;
}

function updateMissiles(s: Sim, slot: number, dt: number): void {
  const ms = s.missiles;
  for (let i = ms.length - 1; i >= 0; i--) {
    const m = ms[i];
    if (m.owner !== slot) continue;
    m.life -= dt;

    let target: Enemy | null = s.enemyById(m.target);
    if (!target) {
      target = s.nearestEnemy(m.x, m.y, 340, undefined, slot);
      m.target = target ? target.id : 0;
    }

    if (target) {
      const want = Math.atan2(target.y - m.y, target.x - m.x);
      let diff = want - m.ang;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      const turn = MISSILE_TURN * dt;
      m.ang += Math.max(-turn, Math.min(turn, diff));
    }

    m.x += Math.cos(m.ang) * MISSILE_SPEED * dt;
    m.y += Math.sin(m.ang) * MISSILE_SPEED * dt;

    const reached = target != null && Math.hypot(target.x - m.x, target.y - m.y) < target.r + 16;
    if (reached || m.life <= 0) {
      explode(s, m.x, m.y, m.radius, m.dmg, m.owner);
      ms.splice(i, 1);
    }
  }
}

function explode(s: Sim, x: number, y: number, radius: number, dmg: number, owner: number): void {
  for (const e of s.enemies) {
    if (e.hp <= 0 || e.ghost === owner) continue;
    const dx = e.x - x;
    const dy = e.y - y;
    const rr = radius + e.r;
    if (dx * dx + dy * dy > rr * rr) continue;
    s.hit(e, dmg, 'missile', dx, dy, 150, owner);
  }
  s.events.push({ type: 'boom', x, y, r: radius });
}

function fireBolt(s: Sim, slot: number, lvl: WeaponLevel, src: WeaponId = 'bolt'): boolean {
  const p = s.players[slot];
  const first = s.nearestEnemy(p.x, p.y, BOLT_RANGE, undefined, slot);
  if (!first) return false;

  const jumps = lvl.jumps ?? 2;
  const visited: number[] = [];
  const pts: number[] = [p.x, p.y];
  let dmg = lvl.dmg;
  let node: Enemy | null = first;

  while (node) {
    visited.push(node.id);
    pts.push(node.x, node.y);
    s.hit(node, dmg, src, node.x - p.x, node.y - p.y, 30, slot);
    dmg *= 0.85;
    node = visited.length > jumps ? null : s.nearestEnemy(node.x, node.y, BOLT_JUMP_RANGE, visited, slot);
  }

  s.events.push({ type: 'zap', pts, slot });
  return true;
}

// 崩解脉冲：脉冲枪 + 追踪导弹的融合产物，弹体命中后爆炸
function fireNova(s: Sim, slot: number, lvl: WeaponLevel): boolean {
  const p = s.players[slot];
  const target = s.nearestEnemy(p.x, p.y, PULSE_RANGE, undefined, slot);
  if (!target) return false;

  const base = Math.atan2(target.y - p.y, target.x - p.x);
  p.aim = base;
  p.aimT = 0.5;

  const count = lvl.count ?? 1;
  for (let i = 0; i < count; i++) {
    const a = base + (i - (count - 1) / 2) * 0.16;
    const c = Math.cos(a);
    const sn = Math.sin(a);
    s.bullets.push({
      id: s.allocEntityId(),
      owner: slot,
      x: p.x + c * 24,
      y: p.y + sn * 24,
      vx: c * PULSE_SPEED,
      vy: sn * PULSE_SPEED,
      r: 9,
      dmg: lvl.dmg,
      pierce: lvl.pierce ?? 0,
      life: PULSE_LIFE,
      hits: [],
      boom: lvl.radius ?? 56,
    });
  }
  s.events.push({ type: 'shoot', weapon: 'nova', slot });
  return true;
}

// 湮灭漩涡：持续灼烧并把敌人往中心拖
function tickVortex(s: Sim, slot: number, lvl: WeaponLevel): boolean {
  const p = s.players[slot];
  const radius = lvl.radius ?? 150;
  let touched = false;
  for (const e of s.enemies) {
    if (e.hp <= 0 || e.ghost === slot) continue;
    const dx = e.x - p.x;
    const dy = e.y - p.y;
    const rr = radius + e.r;
    const d2 = dx * dx + dy * dy;
    if (d2 > rr * rr) continue;
    const d = Math.sqrt(d2) || 1;
    const pull = e.kind === 'elite' ? 0.2 : 1;
    e.kx -= (dx / d) * 150 * pull;
    e.ky -= (dy / d) * 150 * pull;
    s.hit(e, lvl.dmg, 'vortex', -dx / d, -dy / d, 8, slot);
    touched = true;
  }
  return touched;
}

function updateBlades(s: Sim, slot: number): void {
  const p = s.players[slot];
  const bl = bladeLevel(p);
  if (!bl) return;
  const lvl = bl.def.levels[bl.lv - 1];
  const src: WeaponId = p.weapons.blade ? 'blade' : 'vortex';
  const count = lvl.count ?? 1;
  const radius = lvl.radius ?? 84;

  for (const e of s.enemies) {
    if (e.hp <= 0 || e.bladeT > 0 || e.ghost === slot) continue;
    for (let i = 0; i < count; i++) {
      const a = p.bladeAngle + (i * Math.PI * 2) / count;
      const bx = p.x + Math.cos(a) * radius;
      const by = p.y + Math.sin(a) * radius;
      const dx = e.x - bx;
      const dy = e.y - by;
      const rr = e.r + BLADE_SIZE;
      if (dx * dx + dy * dy > rr * rr) continue;
      e.bladeT = BLADE_HIT_CD;
      s.hit(e, lvl.dmg, src, -Math.sin(a), Math.cos(a), 70, slot);
      break;
    }
  }
}

export interface BladePos {
  x: number;
  y: number;
  ang: number;
}

export function getBlades(s: Sim, slot = 0): BladePos[] {
  const p = s.players[slot] || s.player;
  if (p.downed || p.eliminated) return [];
  const bl = bladeLevel(p);
  if (!bl) return [];
  const lvl = bl.def.levels[bl.lv - 1];
  const count = lvl.count ?? 1;
  const radius = lvl.radius ?? 84;
  const out: BladePos[] = [];
  for (let i = 0; i < count; i++) {
    const a = p.bladeAngle + (i * Math.PI * 2) / count;
    out.push({ x: p.x + Math.cos(a) * radius, y: p.y + Math.sin(a) * radius, ang: a });
  }
  return out;
}

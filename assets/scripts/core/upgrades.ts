import { WEAPONS, WEAPON_ORDER, PASSIVES, PASSIVE_FLAVOR, PASSIVE_ORDER, BONUSES, FUSIONS, FUSED_WEAPONS, DEALS, DEAL_ORDER, MAX_SLOTS, SHIELD_CD, passiveText } from './config';
import type { WeaponDef, WeaponId, PassiveId, BonusId, DealId, Rarity } from './config';
import type { PlayerState, Sim } from './sim';

// 按被动 id 施加一级效果（升级卡与决斗开局补给共用）
export function applyPassive(p: PlayerState, id: PassiveId): void {
  switch (id) {
    case 'warhead':
      p.dmgMul += 0.14;
      break;
    case 'overclock':
      p.rateMul += 0.12;
      break;
    case 'thruster':
      p.speedMul += 0.08;
      break;
    case 'magnet':
      p.pickupMul += 0.28;
      break;
    case 'plating':
      p.maxHp += 20;
      p.hp = Math.min(p.maxHp, p.hp + 20);
      p.armor += 1;
      break;
    case 'nanite':
      p.regen += 0.7;
      break;
    case 'battery':
      p.xpMul += 0.15;
      break;
    case 'crit':
      p.crit += 0.07;
      p.critMul += 0.15;
      break;
    case 'phase':
      p.shieldTimer = 0;
      break;
  }
}

export interface UpgradeOption {
  id: WeaponId | PassiveId | BonusId | DealId;
  kind: 'weapon' | 'passive' | 'bonus' | 'fusion' | 'deal';
  name: string;
  icon: string;
  rarity: Rarity;
  level: number;
  max: number;
  text: string;
  // 这一级的具体数值变化（如「伤害 17 → 24 · 间隔 0.30 → 0.24s」），没有变化时为空
  delta?: string;
  // 与已有装备的搭配提示（如「与『脉冲枪』凑满级可融合 → 崩解脉冲」）
  hint?: string;
}

const CD = (v: number): string => (v > 0 ? v.toFixed(2) + 's' : '常驻');

function weaponStats(def: WeaponDef, lv: number): string {
  const l = def.levels[Math.min(def.levels.length, Math.max(1, lv)) - 1];
  const parts = ['伤害 ' + l.dmg];
  if (l.cd > 0) parts.push('间隔 ' + CD(l.cd));
  if ((l.count ?? 1) > 1) parts.push((l.count ?? 1) + ' 发');
  if (l.pierce) parts.push('穿透 ' + l.pierce);
  if (l.jumps) parts.push('弹跳 ' + l.jumps);
  if (l.radius) parts.push('范围 ' + l.radius);
  return parts.join(' · ');
}

// 当前等级 → 下一等级，只列出真正变化的字段
function weaponDelta(def: WeaponDef, cur: number): string {
  const a = def.levels[cur - 1];
  const b = def.levels[cur];
  if (!a || !b) return '';
  const parts: string[] = [];
  if (b.dmg !== a.dmg) parts.push('伤害 ' + a.dmg + ' → ' + b.dmg);
  if (b.cd !== a.cd) parts.push('间隔 ' + CD(a.cd) + ' → ' + CD(b.cd));
  if ((b.count ?? 1) !== (a.count ?? 1)) parts.push('数量 ' + (a.count ?? 1) + ' → ' + (b.count ?? 1));
  if ((b.pierce ?? 0) !== (a.pierce ?? 0)) parts.push('穿透 ' + (a.pierce ?? 0) + ' → ' + (b.pierce ?? 0));
  if ((b.jumps ?? 0) !== (a.jumps ?? 0)) parts.push('弹跳 ' + (a.jumps ?? 0) + ' → ' + (b.jumps ?? 0));
  if ((b.radius ?? 0) !== (a.radius ?? 0)) parts.push('范围 ' + (a.radius ?? 0) + ' → ' + (b.radius ?? 0));
  if ((b.spin ?? 0) !== (a.spin ?? 0)) parts.push('转速 ' + (a.spin ?? 0).toFixed(1) + ' → ' + (b.spin ?? 0).toFixed(1));
  return parts.join(' · ');
}

// 被动没有逐级描述，用累计值拼出「当前 → 下一级」
function passiveDelta(id: PassiveId, cur: number): string {
  const next = cur + 1;
  // 新拿的被动直接给 Lv.1 的累计值，不要写成 "+0% → +28%"
  if (cur === 0) return passiveText(id, 1);
  switch (id) {
    case 'warhead':
      return '伤害 +' + 14 * cur + '% → +' + 14 * next + '%';
    case 'overclock':
      return '攻速 +' + 12 * cur + '% → +' + 12 * next + '%';
    case 'thruster':
      return '移速 +' + 8 * cur + '% → +' + 8 * next + '%';
    case 'magnet':
      return '拾取 +' + 28 * cur + '% → +' + 28 * next + '%';
    case 'plating':
      return '生命 +' + 20 * cur + ' → +' + 20 * next + '，减伤 ' + cur + ' → ' + next;
    case 'nanite':
      return '回血 ' + (0.7 * cur).toFixed(1) + ' → ' + (0.7 * next).toFixed(1) + '/秒';
    case 'battery':
      return '经验 +' + 15 * cur + '% → +' + 15 * next + '%';
    case 'crit':
      return '暴击 ' + 7 * cur + '% → ' + 7 * next + '%，暴伤 +' + 15 * cur + '% → +' + 15 * next + '%';
    case 'phase': {
      const b = SHIELD_CD[Math.min(SHIELD_CD.length - 1, next)];
      return cur > 0 ? '冷却 ' + SHIELD_CD[Math.min(SHIELD_CD.length - 1, cur)] + ' → ' + b + ' 秒' : '抵挡一次伤害，冷却 ' + b + ' 秒';
    }
  }
  return '';
}

// 装备搭配提示：这张卡和已有的哪个技能能凑成融合武器
export function fusionHintFor(
  p: { weapons: Record<string, { lv: number } | undefined> },
  id: string,
): string {
  if (!(WEAPONS as Record<string, unknown>)[id]) return '';
  for (const f of FUSIONS) {
    if (p.weapons[f.out]) continue;
    if (id !== f.a && id !== f.b) continue;
    const other = id === f.a ? f.b : f.a;
    const own = p.weapons[other];
    if (!own) return '再拿「' + WEAPONS[other].name + '」可融合 → ' + WEAPONS[f.out].name;
    const maxed = own.lv >= WEAPONS[other].max;
    const selfMaxed = (p.weapons[id]?.lv ?? 0) >= WEAPONS[id as WeaponId].max;
    if (maxed && selfMaxed) return '已可融合 → ' + WEAPONS[f.out].name;
    if (maxed) return '升满后与「' + WEAPONS[other].name + '」融合 → ' + WEAPONS[f.out].name;
    return '与「' + WEAPONS[other].name + '」都满级可融合 → ' + WEAPONS[f.out].name;
  }
  return '';
}

const RARITY_WEIGHT: Record<Rarity, number> = { common: 100, rare: 46, epic: 22 };

// 已占用的技能槽：武器与被动都算一个，融合武器只占一个
export function ownedSlots(p: { weapons: Record<string, { lv: number } | undefined>; passives: Record<string, number | undefined> }): number {
  let n = 0;
  for (const id of Object.keys(p.weapons)) {
    const w = p.weapons[id];
    if (w && w.lv > 0) n++;
  }
  for (const id of Object.keys(p.passives)) {
    if ((p.passives[id] ?? 0) > 0) n++;
  }
  return n;
}

export function rollUpgrades(s: Sim, slot = 0): UpgradeOption[] {
  const p = s.players[slot] || s.player;
  const pool: UpgradeOption[] = [];
  const used = ownedSlots(p);
  const full = used >= MAX_SLOTS;
  const out: UpgradeOption[] = [];
  // 已完成的融合：组件不再单独出现，避免融合后立刻又被拆回去
  const consumed = FUSIONS.filter((f) => !!p.weapons[f.out]);

  // 满级组件可以融合：不占额外槽位，还会空出一个
  for (const f of FUSIONS) {
    const a = p.weapons[f.a];
    const b = p.weapons[f.b];
    if (!a || !b) continue;
    if (a.lv < WEAPONS[f.a].max || b.lv < WEAPONS[f.b].max) continue;
    if (p.weapons[f.out]) continue;
    out.push({
      id: f.out,
      kind: 'fusion',
      name: WEAPONS[f.out].name,
      icon: WEAPONS[f.out].icon,
      rarity: 'epic',
      level: 1,
      max: WEAPONS[f.out].max,
      text: f.text,
      delta: '',
      hint: '合成后两个组件消失，只占 1 个槽位',
    });
  }

  for (const id of WEAPON_ORDER) {
    const def = WEAPONS[id];
    if (consumed.some((f) => f.a === id || f.b === id)) continue;
    const cur = p.weapons[id]?.lv ?? 0;
    if (cur >= def.max) continue;
    if (cur === 0 && full) continue;
    pool.push({
      id,
      kind: 'weapon',
      name: def.name,
      icon: def.icon,
      rarity: def.rarity,
      level: cur + 1,
      max: def.max,
      text: def.desc,
      delta: cur === 0 ? weaponStats(def, 1) : weaponDelta(def, cur),
      hint: fusionHintFor(p, id),
    });
  }

  for (const id of PASSIVE_ORDER) {
    const def = PASSIVES[id];
    const cur = p.passives[id] ?? 0;
    if (cur >= def.max) continue;
    if (cur === 0 && full) continue;
    pool.push({
      id,
      kind: 'passive',
      name: def.name,
      icon: def.icon,
      rarity: def.rarity,
      level: cur + 1,
      max: def.max,
      text: PASSIVE_FLAVOR[id],
      delta: passiveDelta(id, cur),
      hint: '',
    });
  }

  // 取舍卡：不占槽位、每张只能拿一次，权重比普通卡低一些
  for (const id of DEAL_ORDER) {
    if (p.deals[id]) continue;
    const def = DEALS[id];
    pool.push({
      id,
      kind: 'deal',
      name: def.name,
      icon: def.icon,
      rarity: def.rarity,
      level: 1,
      max: 1,
      text: def.text,
      delta: '代价：' + def.cost,
      hint: '不占技能槽',
    });
  }

  while (out.length < 3 && pool.length > 0) {
    let total = 0;
    for (const o of pool) total += o.kind === 'deal' ? 26 : RARITY_WEIGHT[o.rarity];
    let r = s.rng.next() * total;
    let idx = 0;
    for (; idx < pool.length - 1; idx++) {
      r -= pool[idx].kind === 'deal' ? 26 : RARITY_WEIGHT[pool[idx].rarity];
      if (r <= 0) break;
    }
    out.push(pool[idx]);
    pool.splice(idx, 1);
  }

  // 可升级项不足三张时用临时增益补位
  for (const b of BONUSES) {
    if (out.length >= 3) break;
    out.push({ ...b, kind: 'bonus', level: 0, max: 0, text: b.desc });
  }

  return out;
}

export function applyUpgrade(s: Sim, o: UpgradeOption, slot = 0): void {
  const p = s.players[slot] || s.player;

  if (o.kind === 'fusion') {
    const f = FUSIONS.find((x) => x.out === o.id);
    if (!f) return;
    delete p.weapons[f.a];
    delete p.weapons[f.b];
    p.weapons[f.out] = { lv: 1, t: 0.2 };
    s.events.push({ type: 'fuse', x: p.x, y: p.y, out: f.out, slot });
    return;
  }

  if (o.kind === 'weapon') {
    const id = o.id as WeaponId;
    const cur = p.weapons[id];
    if (cur) cur.lv = Math.min(cur.lv + 1, WEAPONS[id].max);
    else {
      if (ownedSlots(p) >= MAX_SLOTS) return;
      p.weapons[id] = { lv: 1, t: 0.3 };
    }
    return;
  }

  if (o.kind === 'passive') {
    const id = o.id as PassiveId;
    if ((p.passives[id] ?? 0) === 0 && ownedSlots(p) >= MAX_SLOTS) return;
    const lv = (p.passives[id] ?? 0) + 1;
    p.passives[id] = lv;
    applyPassive(p, id);
    return;
  }

  if (o.kind === 'deal') {
    const id = o.id as DealId;
    if (p.deals[id]) return;
    p.deals[id] = true;
    switch (id) {
      case 'overload':
        p.dmgMul += 0.3;
        p.maxHp = Math.max(20, p.maxHp - 15);
        p.hp = Math.max(1, Math.min(p.hp, p.maxHp));
        break;
      case 'glass':
        p.crit += 0.18;
        p.dmgTakenMul += 0.2;
        break;
      case 'berserk':
        p.rateMul += 0.25;
        p.drain += 0.6;
        break;
      case 'greed':
        p.pickupMul += 0.6;
        p.speedMul -= 0.1;
        break;
    }
    return;
  }

  if (o.id === 'patch') p.hp = Math.min(p.maxHp, p.hp + p.maxHp * 0.3);
  else if (o.id === 'tune') p.dmgMul += 0.05;
  else if (o.id === 'cool') p.rateMul += 0.05;
}
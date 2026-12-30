import { Color, Graphics, Label, LabelOutline, Node, Sprite, SpriteFrame, tween, Tween, UIOpacity, UITransform, Vec3 } from 'cc';
import { BOMBER, CHARGER, ENEMIES, EVENTS, getBlades } from '../core/index';
import type { Sim, SimEvent } from '../core/index';
import { hexColor, labelNode, spriteNode, uiNode } from './kit';
import type { Frames } from './frames';
import { COLOR, DEATH_COLOR } from './theme';

const DEG = 180 / Math.PI;
const SHOCK_TO_RADIUS = 256 / 106;
const AURA_TO_RADIUS = 256 / 116;

const colorCache = new Map<string, Color>();

function tint(hex: string): Color {
  let c = colorCache.get(hex);
  if (!c) {
    c = hexColor(hex);
    colorCache.set(hex, c);
  }
  return c;
}

class SpritePool {
  private nodes: Node[] = [];
  private used = 0;

  constructor(private parent: Node) {}

  begin(): void {
    this.used = 0;
  }

  next(frame: SpriteFrame, w: number, h: number, x: number, y: number, rot = 0, scale = 1): Node {
    let node = this.nodes[this.used];
    if (!node) {
      node = spriteNode('s', this.parent, frame, w, h);
      node.addComponent(UIOpacity);
      this.nodes.push(node);
    }
    const sp = node.getComponent(Sprite)!;
    if (sp.spriteFrame !== frame) sp.spriteFrame = frame;
    node.getComponent(UITransform)!.setContentSize(w, h);
    if (!node.active) node.active = true;
    node.setPosition(x, y, 0);
    node.setRotationFromEuler(0, 0, rot);
    node.setScale(scale, scale, 1);
    this.used++;
    return node;
  }

  end(): void {
    for (let i = this.used; i < this.nodes.length; i++) {
      if (this.nodes[i].active) this.nodes[i].active = false;
    }
  }
}

interface RingFx {
  x: number;
  y: number;
  life: number;
  max: number;
  r0: number;
  r1: number;
  color: string;
}

interface ZapFx {
  node: Node;
  op: UIOpacity;
  life: number;
  max: number;
}

interface SparkFx {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: string;
}

interface PlayerVisual {
  root: Node;
  sprite: Sprite;
  op: UIOpacity;
  shield: Node;
  shieldSp: Sprite;
  shieldOp: UIOpacity;
  tag: Label;
  tagOp: UIOpacity;
}

export class WorldView {
  readonly root: Node;

  private cam: Node;
  private viewW: number;
  private viewH: number;
  private camX = 0;
  private camY = 0;
  private frames: Frames;
  private groundG: Graphics;
  private auraPool: SpritePool;
  private shadows: SpritePool;
  private gemGlow: SpritePool;
  private gems: SpritePool;
  private enemies: SpritePool;
  private blades: SpritePool;
  private bullets: SpritePool;
  private missiles: SpritePool;
  private ebullets: SpritePool;
  private rings: SpritePool;
  private ringFx: RingFx[] = [];
  private fx: SpritePool;
  private sparks: SparkFx[] = [];
  private duelG: Graphics;
  private zapLayer: Node;
  private zapFree: Node[] = [];
  private zaps: ZapFx[] = [];
  private floatLayer: Node;
  private floatPool: Label[] = [];
  private floatActive = 0;
  private pvs: PlayerVisual[] = [];
  private t = 0;
  private shakeT = 0;
  private shakeAmp = 0;
  private px = 0;
  private py = 0;
  private posBySlot: { x: number; y: number }[] = [{ x: 0, y: 0 }, { x: 0, y: 0 }];
  private mateMark: Node;
  private mateArrow: Graphics;
  private mateLabel: Label;
  private mateText = '';

  constructor(parent: Node, frames: Frames, viewW = 720, viewH = 1280) {
    this.frames = frames;
    this.viewW = viewW;
    this.viewH = viewH;
    this.root = uiNode('world', parent);
    this.cam = uiNode('cam', this.root);

    this.groundG = uiNode('ground', this.cam).addComponent(Graphics);

    this.shadows = new SpritePool(this.layer('shadows'));
    this.auraPool = new SpritePool(this.layer('auras'));
    this.gemGlow = new SpritePool(this.layer('gemGlow'));
    this.gems = new SpritePool(this.layer('gems'));
    this.enemies = new SpritePool(this.layer('enemies'));

    for (let i = 0; i < 2; i++) this.pvs.push(this.makePlayerVisual(i));

    this.blades = new SpritePool(this.layer('blades'));
    this.bullets = new SpritePool(this.layer('bullets'));
    this.missiles = new SpritePool(this.layer('missiles'));
    this.ebullets = new SpritePool(this.layer('ebullets'));
    this.zapLayer = this.layer('zaps');
    this.fx = new SpritePool(this.layer('fx'));
    this.rings = new SpritePool(this.layer('rings'));
    // 伤害飘字层：数字要盖在敌人与特效之上、决斗记分板之下
    this.floatLayer = this.layer('floats');
    // 决斗：双方头顶血条（画在最上层）
    this.duelG = uiNode('duelBars', this.cam).addComponent(Graphics);

    // 队友出屏指示：画在屏幕空间（不进镜头），队友跑出视野时在边缘指路
    this.mateMark = uiNode('mateMark', this.root);
    this.mateArrow = this.mateMark.addComponent(Graphics);
    this.mateLabel = labelNode('mateDist', this.mateMark, '', 20, COLOR.gold, { bold: true, width: 120 });
    this.mateLabel.node.setPosition(0, -32, 0);
    this.mateMark.active = false;
  }

  private makePlayerVisual(slot: number): PlayerVisual {
    // 玩家视觉必须挂在镜头节点下，否则大地图时不会跟随镜头
    const root = uiNode('playerRoot' + slot, this.cam);
    const shield = spriteNode('shield', root, this.frames.shock, 72, 72);
    const shieldSp = shield.getComponent(Sprite)!;
    const shieldOp = shield.addComponent(UIOpacity);
    shield.active = false;

    const body = spriteNode('player', root, this.frames.player, 70, 70);
    const sprite = body.getComponent(Sprite)!;
    const op = body.addComponent(UIOpacity);
    if (slot === 1) sprite.color = tint('#ffcf70');

    const tag = labelNode('tag', root, '', 22, slot === 1 ? COLOR.gold : COLOR.accent, { bold: true, width: 200 });
    tag.node.setPosition(0, 50, 0);
    const outline = tag.node.addComponent(LabelOutline);
    outline.color = hexColor('#04101f');
    outline.width = 5;
    const tagOp = tag.node.addComponent(UIOpacity);

    root.active = false;
    return { root, sprite, op, shield, shieldSp, shieldOp, tag, tagOp };
  }

  private layer(name: string): Node {
    return uiNode(name, this.cam);
  }

  reset(): void {
    this.camX = 0;
    this.camY = 0;
    this.cam.setPosition(0, 0, 0);
    this.ringFx.length = 0;
    this.sparks.length = 0;
    for (const z of this.zaps) {
      z.node.active = false;
      this.zapFree.push(z.node);
    }
    this.zaps.length = 0;
    this.shakeT = 0;
    this.root.setPosition(0, 0, 0);
    this.mateMark.active = false;
    this.mateText = '';
  }

  onEvent(ev: SimEvent): void {
    switch (ev.type) {
      case 'death': {
        const size = ENEMIES[ev.kind].size;
        this.ring(ev.x, ev.y, size * 0.35, size * 1.25, 0.24, DEATH_COLOR[ev.kind]);
        this.burst(ev.x, ev.y, DEATH_COLOR[ev.kind], 6, 200, 24);
        break;
      }
      case 'boom':
        this.ring(ev.x, ev.y, ev.r * 0.35, ev.r * 1.18, 0.32, '#ffd166');
        this.ring(ev.x, ev.y, ev.r * 0.2, ev.r * 0.8, 0.22, '#ffffff');
        this.burst(ev.x, ev.y, '#ffd166', 12, 270, 30);
        break;
      case 'blast':
        this.ring(ev.x, ev.y, ev.r * 0.4, ev.r * 1.2, 0.34, '#c8ff6a');
        this.ring(ev.x, ev.y, ev.r * 0.2, ev.r * 0.75, 0.24, '#ff5d73');
        this.burst(ev.x, ev.y, '#d8ff7a', 14, 280, 30);
        this.shakeT = 0.24;
        this.shakeAmp = 9;
        break;
      case 'podopen':
        this.ring(ev.x, ev.y, 30, 170, 0.45, '#4fe8d6');
        this.ring(ev.x, ev.y, 20, 120, 0.36, '#ffffff');
        this.burst(ev.x, ev.y, '#8ff4ff', 16, 260, 26);
        break;
      case 'enrage':
        this.ring(ev.x, ev.y, 40, 210, 0.5, '#ff5d73');
        this.ring(ev.x, ev.y, 26, 150, 0.42, '#ffffff');
        this.burst(ev.x, ev.y, '#ff8fa0', 14, 300, 28);
        this.shakeT = 0.26;
        this.shakeAmp = 10;
        break;
      case 'roundEnd': {
        const pos = this.posBySlot[ev.winner >= 0 ? ev.winner : 0] || this.posBySlot[0];
        const col = ev.winner < 0 ? '#ffffff' : ev.winner === 0 ? '#4fd8ff' : '#ffd166';
        this.ring(pos.x, pos.y, 40, 260, 0.6, col);
        this.ring(pos.x, pos.y, 30, 170, 0.5, '#ffffff');
        this.burst(pos.x, pos.y, '#ffffff', 18, 320, 30);
        this.shakeT = 0.3;
        this.shakeAmp = 12;
        break;
      }
      case 'block':
        this.ring(ev.x, ev.y, 34, 64, 0.28, '#b388ff');
        this.burst(ev.x, ev.y, '#c9a6ff', 5, 150, 22);
        break;
      case 'pickup':
        if (ev.kind === 'heal') {
          this.ring(ev.x, ev.y, 18, 48, 0.3, '#64f59b');
          this.burst(ev.x, ev.y, '#64f59b', 4, 120, 18);
        }
        break;
      case 'levelup': {
        const pos = this.posBySlot[ev.slot ?? 0] || this.posBySlot[0];
        this.ring(pos.x, pos.y, 40, 150, 0.45, '#4fd8ff');
        break;
      }
      case 'down':
        this.ring(ev.x, ev.y, 30, 120, 0.5, '#ff5d73');
        this.burst(ev.x, ev.y, '#ff5d73', 10, 230, 26);
        this.shakeT = 0.25;
        this.shakeAmp = 10;
        break;
      case 'revive':
        this.ring(ev.x, ev.y, 30, 150, 0.5, '#64f59b');
        this.ring(ev.x, ev.y, 20, 110, 0.4, '#ffd166');
        break;
      case 'hurt':
        this.shakeT = 0.22;
        this.shakeAmp = 9;
        break;
      case 'zap':
        this.fireZap(ev.pts);
        break;
      case 'fuse':
        this.ring(ev.x, ev.y, 40, 200, 0.5, '#ffd166');
        this.ring(ev.x, ev.y, 24, 140, 0.42, '#ffffff');
        this.burst(ev.x, ev.y, '#ffe9a8', 18, 320, 30);
        this.shakeT = 0.24;
        this.shakeAmp = 8;
        break;
      case 'hit':
        // 打出的每一跳都有数字反馈：暴击更大更金
        this.spawnFloatText(ev.x, ev.y, String(ev.amount), ev.crit ? COLOR.gold : '#eef4ff', ev.crit);
        break;
    }
  }

  private spawnFloatText(x: number, y: number, text: string, hex: string, big = false): void {
    // 高射速下 hit 事件很密：并发飘字封顶，避免数字糊成一团
    if (this.floatActive >= 30) return;
    let label = this.floatPool.pop();
    if (!label) {
      label = labelNode('dmgFloat', this.floatLayer, '', 24, hex, { bold: true, width: 140 });
      const outline = label.node.addComponent(LabelOutline);
      outline.color = hexColor('#05102a');
      outline.width = 4;
      label.node.addComponent(UIOpacity);
    }
    label.string = text;
    label.color = hexColor(hex);
    label.fontSize = big ? 32 : 24;
    label.lineHeight = big ? 42 : 32;
    const node = label.node;
    const op = node.getComponent(UIOpacity)!;
    Tween.stopAllByTarget(node);
    Tween.stopAllByTarget(op);
    node.active = true;
    node.setScale(big ? 1.25 : 1, big ? 1.25 : 1, 1);
    node.setPosition(x + (Math.random() * 22 - 11), y + 14, 0);
    op.opacity = 255;
    this.floatActive++;
    tween(node).by(0.5, { position: new Vec3(0, 52, 0) }, { easing: 'sineOut' }).start();
    tween(op).delay(0.16).to(0.34, { opacity: 0 }).call(() => {
      node.active = false;
      this.floatActive--;
      this.floatPool.push(label!);
    }).start();
  }

  ring(x: number, y: number, r0: number, r1: number, life: number, color: string): void {
    if (this.ringFx.length > 60) this.ringFx.shift();
    this.ringFx.push({ x, y, r0, r1, life, max: life, color });
  }

  get cameraX(): number {
    return this.camX;
  }

  get cameraY(): number {
    return this.camY;
  }

  // 只渲染镜头附近的东西：大地图同屏敌人多，屏幕外的不必再占精灵
  private inView(x: number, y: number, pad = 110): boolean {
    return Math.abs(x - this.camX) <= this.viewW / 2 + pad && Math.abs(y - this.camY) <= this.viewH / 2 + pad;
  }

  // 大地图：镜头跟随本地玩家，并夹在场地边界内
  private updateCamera(sim: Sim, p: { x: number; y: number }, dt: number): void {
    const halfW = Math.max(0, (sim.w - this.viewW) / 2);
    const halfH = Math.max(0, (sim.h - this.viewH) / 2);
    const tx = Math.max(-halfW, Math.min(halfW, p.x));
    // 顶部留出 HUD 的高度：玩家贴场地顶边时不会被顶部信息条挡住
    const topPad = sim.h > this.viewH + 2 ? 200 : 0;
    const ty = Math.max(-halfH, Math.min(halfH + topPad, p.y));
    const k = dt > 0 ? 1 - Math.exp(-9 * dt) : 1;
    this.camX += (tx - this.camX) * k;
    this.camY += (ty - this.camY) * k;
    this.cam.setPosition(-this.camX, -this.camY, 0);
  }

  // 双人合作：队友在屏幕外时，屏幕边缘给一个箭头和距离，避免大地图上互相找不到
  private updateMateMark(sim: Sim, localSlot: number): void {
    const me = sim.players[localSlot];
    const mate = sim.players[localSlot === 0 ? 1 : 0];
    if (sim.playerCount < 2 || !me || !mate || mate.eliminated) {
      this.mateMark.active = false;
      return;
    }
    const dx = mate.x - this.camX;
    const dy = mate.y - this.camY;
    const halfW = this.viewW / 2;
    const halfH = this.viewH / 2;
    if (Math.abs(dx) < halfW - 6 && Math.abs(dy) < halfH - 6) {
      this.mateMark.active = false;
      return;
    }
    // 夹到屏幕边缘内侧：按比例缩到最近的一条边；上下多让出顶栏与底部摇杆的高度
    const padX = halfW - 60;
    const padY = dy > 0 ? halfH - 200 : halfH - 130;
    const k = Math.min(padX / Math.max(1, Math.abs(dx)), padY / Math.max(1, Math.abs(dy)));
    const px = dx * k;
    const py = dy * k;
    const a = Math.atan2(dy, dx);
    const c = Math.cos(a);
    const s = Math.sin(a);
    const col = mate.downed ? COLOR.danger : COLOR.gold;
    const g = this.mateArrow;
    const tip = 20;
    const back = 9;
    const half = 12;
    g.clear();
    g.fillColor = hexColor(col, 0.92);
    // 节点本身已经移动到边缘点，这里按局部坐标画箭头
    g.moveTo(c * tip, s * tip);
    g.lineTo(-c * back - s * half, -s * back + c * half);
    g.lineTo(-c * back + s * half, -s * back - c * half);
    g.close();
    g.fill();
    g.lineWidth = 2;
    g.strokeColor = hexColor('#04101f', 0.75);
    g.moveTo(c * tip, s * tip);
    g.lineTo(-c * back - s * half, -s * back + c * half);
    g.lineTo(-c * back + s * half, -s * back - c * half);
    g.close();
    g.stroke();
    this.mateMark.setPosition(px, py, 0);
    this.mateMark.active = true;
    const dist = Math.round(Math.hypot(mate.x - me.x, mate.y - me.y) / 10);
    const txt = mate.downed ? `救援 ${dist}m` : `队友 ${dist}m`;
    if (txt !== this.mateText) {
      this.mateText = txt;
      this.mateLabel.string = txt;
      this.mateLabel.color = hexColor(col);
    }
    this.mateLabel.node.setPosition(-c * 44, -s * 44 - 8, 0);
  }

  private burst(x: number, y: number, color: string, n: number, speed: number, size: number): void {
    if (this.sparks.length > 150) this.sparks.splice(0, this.sparks.length - 150);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.45 + Math.random() * 0.8);
      const life = 0.2 + Math.random() * 0.28;
      this.sparks.push({
        x, y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        life, max: life,
        size: size * (0.6 + Math.random() * 0.75),
        color,
      });
    }
  }

  private fireZap(pts: number[]): void {
    let node = this.zapFree.pop();
    if (!node) {
      node = uiNode('zap', this.zapLayer);
      node.addComponent(UIOpacity);
    }
    const g = node.getComponent(Graphics) || node.addComponent(Graphics);
    drawZap(g, pts);
    node.active = true;
    const op = node.getComponent(UIOpacity)!;
    op.opacity = 255;
    this.zaps.push({ node, op, life: 0.16, max: 0.16 });
  }

  render(sim: Sim, dt: number, localSlot = 0, names: string[] = []): void {
    this.t += dt;
    const p = sim.players[localSlot] || sim.player;
    const f = this.frames;
    this.updateCamera(sim, p, dt);
    this.px = p.x;
    this.py = p.y;

    for (let i = 0; i < sim.players.length; i++) {
      this.posBySlot[i] = { x: sim.players[i].x, y: sim.players[i].y };
    }
    this.updateMateMark(sim, localSlot);

    // 场地边界与角色脚下光环、救援圈
    this.drawGround(sim, localSlot);

    // 落地阴影：给所有实体一个统一的“压地”关系
    if (f.shadow) {
      this.shadows.begin();
      for (const e of sim.enemies) {
        if (e.hp <= 0) continue;
        if (e.ghost !== undefined) continue;
        if (!this.inView(e.x, e.y, 140)) continue;
        const def = ENEMIES[e.kind];
        const node = this.shadows.next(f.shadow, def.size, def.size * 0.44, e.x, e.y - def.size * 0.3);
        node.getComponent(UIOpacity)!.opacity = e.kind === 'elite' ? 190 : 160;
      }
      for (let slot = 0; slot < this.pvs.length; slot++) {
        const pl = sim.players[slot];
        if (sim.playerCount <= slot || !pl || pl.eliminated) continue;
        this.shadows.next(f.shadow, 68, 26, pl.x, pl.y - 29).getComponent(UIOpacity)!.opacity = 145;
      }
      for (const m of sim.missiles) {
        if (!this.inView(m.x, m.y, 80)) continue;
        this.shadows.next(f.shadow, 32, 13, m.x, m.y - 11).getComponent(UIOpacity)!.opacity = 110;
      }
      this.shadows.end();
    }

    // 光环（每个存活且有力场武器的角色各画一个）
    this.auraPool.begin();
    const auras = sim.activeAuras();
    for (const a of auras) {
      const size = a.r * AURA_TO_RADIUS;
      const node = this.auraPool.next(f.aura, size, size, a.x, a.y, (this.t * 14) % 360);
      node.getComponent(UIOpacity)!.opacity = 205 + Math.round(25 * Math.sin(this.t * 5));
    }
    this.auraPool.end();

    if (f.glow) {
      this.gemGlow.begin();
      for (const g of sim.gems) {
        if (!this.inView(g.x, g.y, 90)) continue;
        const col = g.kind === 'heal' ? '#64f59b' : g.kind === 'big' ? '#c9a6ff' : '#4fe8d6';
        const size = (g.kind === 'big' ? 64 : 48) * (1 + 0.06 * Math.sin(this.t * 5 + g.x * 0.05));
        const node = this.gemGlow.next(f.glow, size, size, g.x, g.y);
        node.getComponent(Sprite)!.color = tint(col);
        node.getComponent(UIOpacity)!.opacity = 105;
      }
      this.gemGlow.end();
    }

    this.gems.begin();
    for (const g of sim.gems) {
      if (!this.inView(g.x, g.y, 90)) continue;
      const frame = g.kind === 'heal' ? f.heart : g.kind === 'big' ? f.gem_big : f.gem;
      const base = g.kind === 'heal' ? 42 : g.kind === 'big' ? 40 : 27;
      const bob = 1 + 0.09 * Math.sin(this.t * 6 + g.x * 0.05 + g.y * 0.04);
      this.gems.next(frame, base, base, g.x, g.y, 0, bob);
    }
    this.gems.end();

    this.enemies.begin();
    for (const e of sim.enemies) {
      if (e.hp <= 0) continue;
      if (e.ghost !== undefined) continue;
      if (!this.inView(e.x, e.y, 140)) continue;
      const def = ENEMIES[e.kind];
      let rot = 0;
      if (e.kind === 'shard' || e.kind === 'spitter' || e.kind === 'elite' || e.kind === 'charger' || e.kind === 'bomber') rot = e.ang * DEG - 90;
      const pop = 1 + e.flash * 1.6 + (e.kind === 'elite' ? 0.03 * Math.sin(this.t * 4) : 0);
      // 蓄力/引线时轻微抖动，让玩家一眼看出"它要动了"
      let jx = 0;
      let jy = 0;
      if ((e.kind === 'charger' && e.state === 1) || (e.kind === 'bomber' && e.state === 1)) {
        jx = (Math.random() * 2 - 1) * 2;
        jy = (Math.random() * 2 - 1) * 2;
      }
      const node = this.enemies.next(f[def.sprite], def.size, def.size, e.x + jx, e.y + jy, rot, pop);
      const spr = node.getComponent(Sprite)!;
      if (e.kind === 'elite' && e.state === 1) spr.color = tint('#ffb3bf');
      else if (e.kind === 'bomber' && e.state === 1) spr.color = tint('#ffd0d0');
      else if (e.kind === 'charger' && e.state === 1) spr.color = tint('#ffd9a0');
      else spr.color = tint('#ffffff');
      // 受击白热闪：命中瞬间在敌人身上叠一层高亮光斑，打击感更实
      if (e.flash > 0 && f.glow) {
        const fl = this.enemies.next(f.glow, def.size * 1.6, def.size * 1.6, e.x, e.y);
        fl.getComponent(UIOpacity)!.opacity = Math.round((e.flash / 0.09) * 190);
      }
    }
    this.enemies.end();

    for (let slot = 0; slot < this.pvs.length; slot++) {
      const pv = this.pvs[slot];
      const pl = sim.players[slot];
      const show = sim.playerCount > slot && !!pl && !pl.eliminated;
      pv.root.active = show;
      if (!show) continue;

      const phaseLv = pl.passives.phase ?? 0;
      if (phaseLv > 0 && !pl.downed) {
        const ready = pl.shieldTimer <= 0;
        pv.shield.active = true;
        pv.shield.setPosition(0, 0, 0);
        pv.shield.getComponent(UITransform)!.setContentSize(ready ? 78 : 58, ready ? 78 : 58);
        pv.shield.setRotationFromEuler(0, 0, ready ? (this.t * 60) % 360 : 0);
        pv.shieldSp.color = ready ? tint('#7de8ff') : tint('#6c7fb8');
        pv.shieldOp.opacity = ready ? 235 : 90;
      } else {
        pv.shield.active = false;
      }

      pv.root.setPosition(pl.x, pl.y, 0);
      if (pl.downed) {
        pv.sprite.node.setRotationFromEuler(0, 0, pl.aim * DEG - 90 + 62);
        pv.op.opacity = Math.floor(this.t * 5) % 2 === 0 ? 175 : 125;
      } else {
        pv.sprite.node.setRotationFromEuler(0, 0, pl.aim * DEG - 90);
        pv.op.opacity = pl.invuln > 0 && Math.floor(this.t * 22) % 2 === 0 ? 90 : 255;
      }

      if (sim.playerCount > 1) {
        pv.tag.node.active = true;
        if (pl.downed) {
          pv.tag.string = pl.reviveProgress > 0 ? `救援 ${Math.round(pl.reviveProgress * 100)}%` : `倒地 ${Math.ceil(pl.bleedOut)}s`;
          pv.tag.color = hexColor(pl.reviveProgress > 0 ? COLOR.good : COLOR.danger);
        } else if (slot === localSlot) {
          pv.tag.string = pl.ai ? '我(AI)' : '我';
          pv.tag.color = hexColor(COLOR.accent);
        } else {
          const raw = names[slot] || (sim.duel ? '对手' : '队友');
          pv.tag.string = pl.ai ? `${raw}(AI)` : raw;
          pv.tag.color = hexColor(COLOR.gold);
        }
        pv.tagOp.opacity = 255;
      } else {
        pv.tag.node.active = false;
      }
    }

    this.blades.begin();
    for (let slot = 0; slot < sim.players.length; slot++) {
      const pl = sim.players[slot];
      if (!pl || pl.downed || pl.eliminated) continue;
      for (const b of getBlades(sim, slot)) {
        const ghost = this.blades.next(f.blade, 56, 56, b.x, b.y, (this.t * 520 - 22) % 360);
        ghost.getComponent(UIOpacity)!.opacity = 85;
        this.blades.next(f.blade, 56, 56, b.x, b.y, (this.t * 520) % 360);
      }
    }
    this.blades.end();

    this.bullets.begin();
    for (const b of sim.bullets) {
      if (!this.inView(b.x, b.y, 90)) continue;
      const ang = Math.atan2(b.vy, b.vx);
      const spd = Math.hypot(b.vx, b.vy) || 1;
      const len = Math.min(44, 16 + spd * 0.02);
      const isNova = !!b.boom;
      if (f.trail) {
        const tr = this.bullets.next(f.trail, len, isNova ? 19 : 15, b.x - (b.vx / spd) * len * 0.4, b.y - (b.vy / spd) * len * 0.4, ang * DEG);
        tr.getComponent(Sprite)!.color = tint(isNova ? '#ffb066' : '#8ff4ff');
        tr.getComponent(UIOpacity)!.opacity = 135;
      }
      const bnode = this.bullets.next(f.pulse, isNova ? 56 : 48, isNova ? 56 : 48, b.x, b.y, ang * DEG - 90);
      bnode.getComponent(Sprite)!.color = isNova ? tint('#ffcf8a') : tint('#ffffff');
    }
    this.bullets.end();

    this.missiles.begin();
    for (const m of sim.missiles) {
      if (!this.inView(m.x, m.y, 90)) continue;
      const dx = Math.cos(m.ang);
      const dy = Math.sin(m.ang);
      if (f.trail) {
        const tr = this.missiles.next(f.trail, 58, 22, m.x - dx * 22, m.y - dy * 22, m.ang * DEG);
        tr.getComponent(Sprite)!.color = tint('#ffcf8a');
        tr.getComponent(UIOpacity)!.opacity = 175;
      }
      this.missiles.next(f.missile, 56, 56, m.x, m.y, m.ang * DEG - 90);
    }
    this.missiles.end();

    this.ebullets.begin();
    for (const b of sim.ebullets) {
      if (!this.inView(b.x, b.y, 90)) continue;
      const size = b.r * 4.4;
      if (f.glow) {
        const gl = this.ebullets.next(f.glow, size * 1.9, size * 1.9, b.x, b.y);
        gl.getComponent(Sprite)!.color = tint('#ff7a59');
        gl.getComponent(UIOpacity)!.opacity = 105;
      }
      this.ebullets.next(f.ebullet, size, size, b.x, b.y);
    }
    this.ebullets.end();

    if (f.spark) {
      this.fx.begin();
      for (let i = this.sparks.length - 1; i >= 0; i--) {
        const s = this.sparks[i];
        s.life -= dt;
        if (s.life <= 0) {
          this.sparks.splice(i, 1);
          continue;
        }
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        const drag = Math.max(0, 1 - 4.5 * dt);
        s.vx *= drag;
        s.vy *= drag;
        const k = s.life / s.max;
        const size = s.size * (0.55 + 0.65 * k);
        const node = this.fx.next(f.spark, size, size, s.x, s.y, Math.atan2(s.vy, s.vx) * DEG);
        node.getComponent(Sprite)!.color = tint(s.color);
        node.getComponent(UIOpacity)!.opacity = Math.round(255 * k * k);
      }
      this.fx.end();
    }

    for (let i = this.ringFx.length - 1; i >= 0; i--) {
      this.ringFx[i].life -= dt;
      if (this.ringFx[i].life <= 0) this.ringFx.splice(i, 1);
    }
    this.rings.begin();
    for (const fx of this.ringFx) {
      const k = 1 - fx.life / fx.max;
      const ease = 1 - (1 - k) * (1 - k);
      const size = (fx.r0 + (fx.r1 - fx.r0) * ease) * SHOCK_TO_RADIUS;
      const node = this.rings.next(f.shock, size, size, fx.x, fx.y);
      const sp = node.getComponent(Sprite)!;
      sp.color = tint(fx.color);
      node.getComponent(UIOpacity)!.opacity = Math.round(255 * (1 - k) * (1 - k));
    }
    this.rings.end();
    this.drawDuelBars(sim, localSlot);

    for (let i = this.zaps.length - 1; i >= 0; i--) {
      const z = this.zaps[i];
      z.life -= dt;
      if (z.life <= 0) {
        z.node.active = false;
        this.zapFree.push(z.node);
        this.zaps.splice(i, 1);
      } else {
        z.op.opacity = Math.round(255 * Math.min(1, z.life / (z.max * 0.6)));
      }
    }

    if (this.shakeT > 0) {
      this.shakeT -= dt;
      const k = Math.max(0, this.shakeT) / 0.22;
      this.root.setPosition((Math.random() * 2 - 1) * this.shakeAmp * k, (Math.random() * 2 - 1) * this.shakeAmp * k, 0);
    } else if (this.root.position.x !== 0 || this.root.position.y !== 0) {
      this.root.setPosition(0, 0, 0);
    }
  }

  // 决斗：双方头顶血条（自己青色、对手红色）
  private drawDuelBars(sim: Sim, localSlot: number): void {
    const g = this.duelG;
    g.clear();
    if (!sim.duel || sim.playerCount < 2) return;
    for (let i = 0; i < sim.players.length; i++) {
      const p = sim.players[i];
      if (!p || p.eliminated) continue;
      const frac = Math.max(0, Math.min(1, p.hp / p.maxHp));
      const w = 64;
      const h = 8;
      const x = p.x - w / 2;
      const y = p.y + 30;
      g.fillColor = hexColor('#0a1430', 0.88);
      g.roundRect(x - 2, y - 2, w + 4, h + 4, 5);
      g.fill();
      if (frac > 0) {
        g.fillColor = hexColor(i === localSlot ? '#4fd8ff' : '#ff5d73', 0.96);
        g.roundRect(x, y, Math.max(3, w * frac), h, 4);
        g.fill();
      }
    }
  }

  private drawGround(sim: Sim, localSlot: number): void {
    const g = this.groundG;
    g.clear();
    if (sim.playerCount === 2 || sim.w > this.viewW + 2 || sim.h > this.viewH + 2) {
      const hw = sim.w / 2;
      const hh = sim.h / 2;
      // 场地之外填深色虚空：镜头在顶部多留 200px 时，场外露出的部分不会是一片同色地板
      const M = 800;
      g.fillColor = hexColor('#04060d', 0.94);
      g.rect(-hw - M, -hh - M, sim.w + M * 2, M);
      g.rect(-hw - M, hh, sim.w + M * 2, M);
      g.rect(-hw - M, -hh, M, sim.h);
      g.rect(hw, -hh, M, sim.h);
      g.fill();
      // 场地边框：镜头贴边时边界正好在屏幕边缘，所以画成「向内渐隐的能量墙」才看得见
      for (let k = 0; k < 5; k++) {
        const inset = 8 + k * 9;
        g.lineWidth = 9;
        g.strokeColor = hexColor(COLOR.accent, 0.16 - k * 0.028);
        g.rect(-hw + inset, -hh + inset, sim.w - inset * 2, sim.h - inset * 2);
        g.stroke();
      }
      // 主线
      g.lineWidth = 3;
      g.strokeColor = hexColor(COLOR.accent, 0.85);
      g.rect(-hw + 3, -hh + 3, sim.w - 6, sim.h - 6);
      g.stroke();
      // 四角金色括号（向场内收）
      const L = 88;
      const o = 12;
      g.lineWidth = 7;
      g.strokeColor = hexColor(COLOR.gold, 0.95);
      const corner = (cx: number, cy: number, sx: number, sy: number): void => {
        g.moveTo(cx + sx * L, cy);
        g.lineTo(cx, cy);
        g.lineTo(cx, cy + sy * L);
      };
      corner(-hw + o, -hh + o, 1, 1);
      corner(hw - o, -hh + o, -1, 1);
      corner(-hw + o, hh - o, 1, -1);
      corner(hw - o, hh - o, -1, -1);
      g.stroke();
      // 边线上每 256 一个小刻度
      g.lineWidth = 4;
      g.strokeColor = hexColor(COLOR.accent, 0.55);
      for (let sx = -hw + 256; sx < hw - 64; sx += 256) {
        g.moveTo(sx, -hh + 6);
        g.lineTo(sx, -hh + 26);
        g.moveTo(sx, hh - 6);
        g.lineTo(sx, hh - 26);
      }
      for (let sy = -hh + 256; sy < hh - 64; sy += 256) {
        g.moveTo(-hw + 6, sy);
        g.lineTo(-hw + 26, sy);
        g.moveTo(hw - 6, sy);
        g.lineTo(hw - 26, sy);
      }
      g.stroke();
    }
    // 危险区：红圈 + 内环 + 剩余时间弧
    for (const hz of sim.hazards) {
      if (!this.inView(hz.x, hz.y, hz.r + 60)) continue;
      const alpha = Math.max(0, Math.min(1, Math.min(hz.life / 0.8, (hz.maxLife - hz.life) / 0.6)));
      const pulse = 0.5 + 0.5 * Math.sin(this.t * 6);
      g.fillColor = hexColor(COLOR.danger, (0.1 + 0.06 * pulse) * alpha);
      g.circle(hz.x, hz.y, hz.r);
      g.fill();
      g.lineWidth = 4;
      g.strokeColor = hexColor(COLOR.danger, (0.55 + 0.3 * pulse) * alpha);
      g.circle(hz.x, hz.y, hz.r);
      g.stroke();
      g.lineWidth = 2;
      g.strokeColor = hexColor(COLOR.danger, 0.4 * alpha);
      g.circle(hz.x, hz.y, hz.r * 0.62);
      g.stroke();
      // 斜向警戒纹
      g.lineWidth = 3;
      g.strokeColor = hexColor(COLOR.danger, 0.3 * alpha);
      const n = 8;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + this.t * 0.6;
        g.moveTo(hz.x + Math.cos(a) * hz.r * 0.66, hz.y + Math.sin(a) * hz.r * 0.66);
        g.lineTo(hz.x + Math.cos(a + 0.22) * hz.r * 0.94, hz.y + Math.sin(a + 0.22) * hz.r * 0.94);
      }
      g.stroke();
      drawProgressArc(g, hz.x, hz.y, hz.r + 12, hz.life / hz.maxLife, hexColor(COLOR.gold, 0.85 * alpha));
    }
    // 补给舱：六边形舱体 + 开启范围圈 + 读条弧 + 剩余时间弧
    for (const pod of sim.pods) {
      if (!this.inView(pod.x, pod.y, 200)) continue;
      const pulse = 0.5 + 0.5 * Math.sin(this.t * 5);
      const col = '#4fe8d6';
      g.lineWidth = 3;
      g.strokeColor = hexColor(col, 0.3 + 0.22 * pulse);
      g.circle(pod.x, pod.y, EVENTS.POD_RADIUS);
      g.stroke();
      // 舱体：旋转六边形外框 + 内六边形 + 中心光点
      hexPath(g, pod.x, pod.y, 28, this.t * 0.5);
      g.fillColor = hexColor('#0d2a3a', 0.95);
      g.fill();
      g.lineWidth = 4;
      g.strokeColor = hexColor(col, 0.95);
      g.stroke();
      hexPath(g, pod.x, pod.y, 17, -this.t * 0.8);
      g.lineWidth = 2.5;
      g.strokeColor = hexColor('#8ff4ff', 0.8);
      g.stroke();
      g.fillColor = hexColor('#eaffff', 0.7 + 0.3 * pulse);
      g.circle(pod.x, pod.y, 6 + 1.5 * pulse);
      g.fill();
      // 开启进度（内圈）与剩余时间（外圈）
      if (pod.progress > 0) drawProgressArc(g, pod.x, pod.y, EVENTS.POD_RADIUS - 8, pod.progress, hexColor(col));
      drawProgressArc(g, pod.x, pod.y, EVENTS.POD_RADIUS + 10, pod.life / EVENTS.POD_LIFE, hexColor(COLOR.gold, 0.7));
    }
    // 敌人预警：冲锋线 / 引爆圈 / 母体狂暴环
    for (const e of sim.enemies) {
      if (e.hp <= 0) continue;
      if (e.ghost !== undefined) continue;
      if (e.kind === 'charger' && e.state === 1) {
        if (!this.inView(e.x, e.y, 380)) continue;
        const k = 1 - e.timer / CHARGER.WINDUP;
        const len = CHARGER.DASH_SPEED * CHARGER.DASH * (0.35 + 0.65 * k);
        const ex = e.x + Math.cos(e.ang) * len;
        const ey = e.y + Math.sin(e.ang) * len;
        const pulse = 0.45 + 0.35 * Math.abs(Math.sin(this.t * 24));
        g.lineWidth = 30;
        g.strokeColor = hexColor(COLOR.danger, 0.08 + 0.1 * k);
        g.moveTo(e.x, e.y);
        g.lineTo(ex, ey);
        g.stroke();
        g.lineWidth = 4;
        g.strokeColor = hexColor(COLOR.danger, pulse);
        g.moveTo(e.x, e.y);
        g.lineTo(ex, ey);
        g.stroke();
        // 箭头
        g.fillColor = hexColor(COLOR.danger, 0.7 * pulse + 0.15);
        g.moveTo(ex + Math.cos(e.ang) * 16, ey + Math.sin(e.ang) * 16);
        g.lineTo(ex + Math.cos(e.ang + 2.4) * 16, ey + Math.sin(e.ang + 2.4) * 16);
        g.lineTo(ex + Math.cos(e.ang - 2.4) * 16, ey + Math.sin(e.ang - 2.4) * 16);
        g.close();
        g.fill();
      } else if (e.kind === 'bomber' && e.state === 1) {
        if (!this.inView(e.x, e.y, 220)) continue;
        const k = 1 - e.timer / BOMBER.FUSE;
        const rr = BOMBER.BLAST * (0.55 + 0.45 * k);
        g.fillColor = hexColor(COLOR.danger, 0.1 + 0.16 * k);
        g.circle(e.x, e.y, rr);
        g.fill();
        g.lineWidth = 3.5;
        g.strokeColor = hexColor(COLOR.danger, 0.5 + 0.45 * k);
        g.circle(e.x, e.y, rr);
        g.stroke();
      } else if (e.kind === 'elite' && e.state === 1) {
        if (!this.inView(e.x, e.y, 200)) continue;
        g.lineWidth = 4;
        g.strokeColor = hexColor(COLOR.danger, 0.28 + 0.22 * Math.sin(this.t * 8));
        g.circle(e.x, e.y, e.r + 20 + 5 * Math.sin(this.t * 6));
        g.stroke();
      }
    }
    for (let i = 0; i < sim.players.length; i++) {
      const pl = sim.players[i];
      if (pl.eliminated) continue;
      if (pl.downed) {
        g.lineWidth = 3;
        g.strokeColor = hexColor(COLOR.danger, 0.8);
        g.circle(pl.x, pl.y, 44);
        g.stroke();
        if (pl.reviveProgress > 0) drawProgressArc(g, pl.x, pl.y, 46, pl.reviveProgress, hexColor(COLOR.good));
      } else {
        g.lineWidth = 2.5;
        g.strokeColor = hexColor(i === localSlot ? COLOR.accent : COLOR.gold, 0.55);
        g.circle(pl.x, pl.y, 27);
        g.stroke();
      }
    }
  }
}

function drawProgressArc(g: Graphics, cx: number, cy: number, r: number, frac: number, color: Color): void {
  const f = Math.max(0, Math.min(1, frac));
  if (f <= 0.005) return;
  const steps = Math.max(2, Math.ceil(48 * f));
  g.lineWidth = 5;
  g.strokeColor = color;
  const a0 = Math.PI / 2;
  g.moveTo(cx + Math.cos(a0) * r, cy + Math.sin(a0) * r);
  for (let i = 1; i <= steps; i++) {
    const a = a0 - (i / steps) * Math.PI * 2 * f;
    g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  }
  g.stroke();
}

function hexPath(g: Graphics, cx: number, cy: number, r: number, rot: number): void {
  for (let i = 0; i < 6; i++) {
    const a = rot + (i / 6) * Math.PI * 2;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.close();
}

function drawZap(g: Graphics, pts: number[]): void {
  g.clear();
  const n = pts.length / 2;
  if (n < 2) return;
  const passes: [number, string, number][] = [
    [7, '#3fc6ff', 0.5],
    [2.6, '#ffffff', 1],
  ];
  for (const [width, col, alpha] of passes) {
    g.lineWidth = width;
    g.strokeColor = hexColor(col, alpha);
    g.moveTo(pts[0], pts[1]);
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
      g.lineTo(ax + dx * 0.33 + nx * j1, ay + dy * 0.33 + ny * j1);
      g.lineTo(ax + dx * 0.66 - nx * j2, ay + dy * 0.66 - ny * j2);
      g.lineTo(bx, by);
    }
    g.stroke();
  }
}

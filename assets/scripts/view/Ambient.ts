import { _decorator, Color, Component, Node, Sprite, SpriteFrame } from 'cc';
import { hexColor, spriteNode } from './kit';

const { ccclass } = _decorator;

interface Part {
  node: Node;
  sprite: Sprite;
  x0: number;
  y: number;
  vy: number;
  sway: number;
  swSpeed: number;
  phase: number;
  baseAlpha: number;
  twSpeed: number;
  pulse: number;
  col: Color;
}

// 可复现的小随机数（不依赖 core/rng，避免视图层反向依赖）
function makeRand(seed: number): () => number {
  let a = seed >>> 0;
  return (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BOKEH_COLORS = ['#4fd8ff', '#ffd166', '#b388ff', '#4fe8d6'];
const DUST_COLORS = ['#bfe9ff', '#ffe6a8', '#d9c4ff', '#a9fff2'];

/**
 * 界面环境层：缓慢上浮的柔光斑 + 细小尘埃，带轻微左右摇摆与明暗呼吸。
 * 挂在面板遮罩节点下、内容之前，只做氛围，不拦截任何触摸。
 */
@ccclass('AmbientFx')
export class AmbientFx extends Component {
  private parts: Part[] = [];
  private t = 0;
  private w = 720;
  private h = 1280;

  init(w: number, h: number, frame: SpriteFrame | null, seed = 7): void {
    this.w = w;
    this.h = h;
    const rand = makeRand(seed);
    const rnd = (a: number, b: number): number => a + (b - a) * rand();

    // 大光斑：慢速漂移、低透明度，负责「层次」
    for (let i = 0; i < 6; i++) {
      const size = rnd(150, 260);
      this.parts.push(this.makePart(frame, rnd(-w / 2, w / 2), rnd(-h / 2, h / 2), size, rnd(0.05, 0.10), rnd(-5, -2), rnd(10, 26), rnd(0.25, 0.55), rnd(0.5, 1.1), BOKEH_COLORS[i % BOKEH_COLORS.length], rand));
    }
    // 小尘埃：稍快、稍亮，负责「动」
    for (let i = 0; i < 20; i++) {
      const size = rnd(8, 26);
      this.parts.push(this.makePart(frame, rnd(-w / 2, w / 2), rnd(-h / 2, h / 2), size, rnd(0.22, 0.5), rnd(-22, -8), rnd(6, 16), rnd(0.6, 1.5), rnd(0.8, 2.0), DUST_COLORS[i % DUST_COLORS.length], rand));
    }
  }

  private makePart(frame: SpriteFrame | null, x: number, y: number, size: number, baseAlpha: number, vy: number, sway: number, swSpeed: number, twSpeed: number, hex: string, rand: () => number): Part {
    const node = spriteNode('p', this.node, frame, size, size);
    const sprite = node.getComponent(Sprite)!;
    sprite.color = hexColor(hex, 0);
    const col = hexColor(hex, 1);
    const phase = rand() * Math.PI * 2;
    node.setPosition(x, y, 0);
    return {
      node,
      sprite,
      x0: x,
      y,
      vy,
      sway,
      swSpeed,
      phase,
      baseAlpha,
      twSpeed,
      pulse: rand() * Math.PI * 2,
      col,
    };
  }

  update(dt: number): void {
    // 切后台回来 dt 可能很大，钳一下避免粒子瞬移
    const d = Math.min(dt, 0.05);
    this.t += d;
    const top = this.h / 2 + 140;
    const bottom = -this.h / 2 - 140;
    for (const p of this.parts) {
      p.y += p.vy * d;
      if (p.y < bottom) {
        p.y = top;
        p.x0 = -this.w / 2 + ((p.x0 * 7 + 1337) % this.w + this.w) % this.w;
      }
      const x = p.x0 + Math.sin(this.t * p.swSpeed + p.phase) * p.sway;
      p.node.setPosition(x, p.y, 0);
      // 明暗呼吸
      const tw = 0.68 + 0.32 * Math.sin(this.t * p.twSpeed + p.phase);
      p.col.a = Math.round(Math.max(0, Math.min(1, p.baseAlpha * tw)) * 255);
      p.sprite.color = p.col;
      const s = 1 + 0.07 * Math.sin(this.t * p.twSpeed * 0.7 + p.pulse);
      p.node.setScale(s, s, 1);
    }
  }
}

/** 在面板遮罩节点下挂一层环境粒子（渲染在遮罩之上、内容之下） */
export function attachAmbient(parent: Node, w: number, h: number, frame: SpriteFrame | null, seed = 7): Node {
  const node = new Node('ambient');
  parent.addChild(node);
  const fx = node.addComponent(AmbientFx);
  fx.init(w, h, frame, seed);
  return node;
}

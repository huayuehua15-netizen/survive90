import { Color, EventTouch, Graphics, Label, Layers, Node, Sprite, SpriteFrame, UITransform } from 'cc';
import type { Rect } from './uiLayout';
import { COLOR } from './theme';

export function hexColor(hex: string, alpha = 1): Color {
  const c = new Color();
  c.fromHEX(hex);
  c.a = Math.round(alpha * 255);
  return c;
}

// 颜色明暗调整：amt > 0 提亮、< 0 压暗，返回 #rrggbb
export function shade(hex: string, amt: number): string {
  const c = new Color();
  c.fromHEX(hex);
  const f = (v: number): number => Math.max(0, Math.min(255, Math.round(amt >= 0 ? v + (255 - v) * amt : v * (1 + amt))));
  const to2 = (v: number): string => v.toString(16).padStart(2, '0');
  return '#' + to2(f(c.r)) + to2(f(c.g)) + to2(f(c.b));
}

export function uiNode(name: string, parent: Node | null, w = 0, h = 0): Node {
  const node = new Node(name);
  node.layer = Layers.Enum.UI_2D;
  const t = node.addComponent(UITransform);
  t.setAnchorPoint(0.5, 0.5);
  t.setContentSize(w, h);
  if (parent) parent.addChild(node);
  return node;
}

export function spriteNode(name: string, parent: Node, frame: SpriteFrame | null, w: number, h: number): Node {
  const node = uiNode(name, parent, w, h);
  const sp = node.addComponent(Sprite);
  sp.sizeMode = Sprite.SizeMode.CUSTOM;
  sp.type = Sprite.Type.SIMPLE;
  if (frame) sp.spriteFrame = frame;
  node.getComponent(UITransform)!.setContentSize(w, h);
  return node;
}

export function graphicsNode(name: string, parent: Node, w = 0, h = 0): Graphics {
  return uiNode(name, parent, w, h).addComponent(Graphics);
}

export interface LabelOpts {
  bold?: boolean;
  width?: number;
  height?: number;
  align?: 'left' | 'center' | 'right';
  wrap?: boolean;
  lineHeight?: number;
}

export function labelNode(name: string, parent: Node, text: string, fontSize: number, hex: string, opts: LabelOpts = {}): Label {
  const lh = opts.lineHeight ?? Math.round(fontSize * 1.3);
  const node = uiNode(name, parent, opts.width ?? 100, opts.height ?? lh);
  const lb = node.addComponent(Label);
  lb.fontSize = fontSize;
  lb.lineHeight = lh;
  lb.isBold = !!opts.bold;
  lb.color = hexColor(hex);
  lb.horizontalAlign = opts.align === 'left'
    ? Label.HorizontalAlign.LEFT
    : opts.align === 'right'
      ? Label.HorizontalAlign.RIGHT
      : Label.HorizontalAlign.CENTER;
  lb.verticalAlign = Label.VerticalAlign.CENTER;
  if (opts.wrap) {
    lb.overflow = Label.Overflow.RESIZE_HEIGHT;
    lb.enableWrapText = true;
  } else if (opts.width) {
    lb.overflow = Label.Overflow.SHRINK;
    lb.enableWrapText = false;
  } else {
    lb.overflow = Label.Overflow.NONE;
    lb.enableWrapText = false;
  }
  lb.string = text;
  return lb;
}

// 以 (cx, cy) 为中心画圆角矩形，中心是 Graphics 节点的局部原点
export function roundRect(g: Graphics, cx: number, cy: number, w: number, h: number, r: number, fill: Color, stroke?: Color, lineW = 2): void {
  g.fillColor = fill;
  g.roundRect(cx - w / 2, cy - h / 2, w, h, Math.min(r, w / 2, h / 2));
  g.fill();
  if (stroke) {
    g.lineWidth = lineW;
    g.strokeColor = stroke;
    g.roundRect(cx - w / 2, cy - h / 2, w, h, Math.min(r, w / 2, h / 2));
    g.stroke();
  }
}

export interface ButtonRefs {
  node: Node;
  bg: Graphics;
  label: Label;
  w: number;
  h: number;
}

// 只描边、不填充
export function strokeRound(g: Graphics, cx: number, cy: number, w: number, h: number, r: number, hex: string, lineW = 2, alpha = 1): void {
  g.lineWidth = lineW;
  g.strokeColor = hexColor(hex, alpha);
  g.roundRect(cx - w / 2, cy - h / 2, w, h, Math.min(r, w / 2, h / 2));
  g.stroke();
}

// 机甲风切角矩形路径（右上与左下切角）：不写死圆角胶囊，给卡片更硬朗的科技轮廓
export function traceChamfer(g: Graphics, cx: number, cy: number, w: number, h: number, cut: number): void {
  const x0 = cx - w / 2;
  const x1 = cx + w / 2;
  const y0 = cy - h / 2;
  const y1 = cy + h / 2;
  const c = Math.min(cut, w * 0.25, h * 0.45);
  g.moveTo(x0, y0);
  g.lineTo(x1 - c, y0);
  g.lineTo(x1, y0 + c);
  g.lineTo(x1, y1);
  g.lineTo(x0 + c, y1);
  g.lineTo(x0, y1 - c);
  g.close();
}

export function fillStrokeChamfer(g: Graphics, cx: number, cy: number, w: number, h: number, cut: number, fill: Color, stroke?: Color, lineW = 2): void {
  g.fillColor = fill;
  traceChamfer(g, cx, cy, w, h, cut);
  g.fill();
  if (stroke) {
    g.lineWidth = lineW;
    g.strokeColor = stroke;
    traceChamfer(g, cx, cy, w, h, cut);
    g.stroke();
  }
}

export function strokeChamfer(g: Graphics, cx: number, cy: number, w: number, h: number, cut: number, hex: string, lineW = 2, alpha = 1): void {
  g.lineWidth = lineW;
  g.strokeColor = hexColor(hex, alpha);
  traceChamfer(g, cx, cy, w, h, cut);
  g.stroke();
}

export interface PanelOpts {
  r?: number;
  alpha?: number;
  accent?: string;
  stroke?: string;
  shadow?: boolean;
  gloss?: boolean;
}

// 圆角面板：投影 + 竖直渐变 + 顶部玻璃高光 + 细描边 + 可选四角括号。
// 用来替代原来「一块纯色圆角矩形」的平铺观感。
export function drawPanel(g: Graphics, w: number, h: number, opts: PanelOpts = {}): void {
  const r = opts.r ?? 28;
  const a = opts.alpha ?? 0.98;
  if (opts.shadow !== false) roundRect(g, 0, -8, w + 6, h + 6, r + 4, hexColor(COLOR.shadow, 0.55 * a));
  roundRect(g, 0, 0, w, h, r, hexColor(COLOR.panelBot, a));
  const bands = 5;
  for (let k = bands; k >= 1; k--) {
    const bh = (h * k) / bands;
    roundRect(g, 0, -h / 2 + bh / 2, w, bh, r, hexColor(COLOR.panelTop, 0.17 * a));
  }
  if (opts.gloss !== false) {
    // 顶部柔光：6 层高度递减的细带模拟渐变，避免单块高光矩形留下硬边「灰补丁」
    for (let i = 0; i < 6; i++) {
      const gh = (h * 0.42 * (6 - i)) / 6;
      roundRect(g, 0, h / 2 - gh / 2 - 4, w - 20, gh, Math.max(8, r - 6), hexColor(COLOR.gloss, 0.008 * a));
    }
  }
  strokeRound(g, 0, 0, w, h, r, opts.stroke ?? COLOR.line, 2, a);
  strokeRound(g, 0, 0, w - 10, h - 10, Math.max(4, r - 5), COLOR.gloss, 1, 0.05 * a);
  if (opts.accent) drawCornerTicks(g, w, h, r, opts.accent);
}

// 四角小括号（L 形），给面板一点「仪器」感
export function drawCornerTicks(g: Graphics, w: number, h: number, r: number, hex: string, len = 22, lineW = 3): void {
  void r;
  const x0 = -w / 2 + 6;
  const x1 = w / 2 - 6;
  const y0 = -h / 2 + 6;
  const y1 = h / 2 - 6;
  g.lineWidth = lineW;
  g.strokeColor = hexColor(hex, 0.85);
  const L = (cx: number, cy: number, sx: number, sy: number): void => {
    g.moveTo(cx + sx * len, cy);
    g.lineTo(cx, cy);
    g.lineTo(cx, cy + sy * len);
  };
  L(x0, y0, 1, 1);
  L(x1, y0, -1, 1);
  L(x0, y1, 1, -1);
  L(x1, y1, -1, -1);
  g.stroke();
}

// 胶囊标签：小圆角底 + 居中文字，用于最高分 / 昵称 / 服务器状态
export function pillNode(parent: Node, name: string, w: number, h: number, text: string, fontSize: number, hex: string, fillHex = COLOR.panel, strokeHex = COLOR.line, bold = true): Label {
  const node = uiNode(name, parent, w, h);
  const g = node.addComponent(Graphics);
  roundRect(g, 0, -3, w, h, h / 2, hexColor(COLOR.shadow, 0.45));
  roundRect(g, 0, 0, w, h, h / 2, hexColor(fillHex, 0.92));
  roundRect(g, 0, h * 0.22, w - 10, h * 0.34, h * 0.2, hexColor(COLOR.gloss, 0.07));
  strokeRound(g, 0, 0, w, h, h / 2, strokeHex, 2, 0.9);
  return labelNode('label', node, text, fontSize, hex, { bold, width: w - 16 });
}

// 全屏遮罩底：深色底 + 中心光晕 + 上下压暗，替代原来的纯色半透明矩形
export function drawBackdrop(g: Graphics, w: number, h: number, glowHex = COLOR.accent, alpha = 0.88): void {
  g.fillColor = hexColor('#070c1c', alpha);
  g.rect(-w / 2, -h / 2, w, h);
  g.fill();
  const R = Math.min(w, h) * 0.62;
  // 用更多层、更低透明度叠出柔和光晕，避免出现明显的同心圆台阶
  for (let i = 16; i >= 1; i--) {
    g.fillColor = hexColor(glowHex, 0.011);
    g.circle(0, h * 0.16, (R * i) / 16);
    g.fill();
  }
  // 顶部 / 底部渐变压暗（分 5 条模拟渐变）
  const bh = h * 0.16;
  for (let k = 0; k < 5; k++) {
    const a = 0.16 - k * 0.03;
    g.fillColor = hexColor('#02040a', a);
    g.rect(-w / 2, h / 2 - bh + (bh * k) / 5, w, bh / 5);
    g.fill();
    g.fillColor = hexColor('#02040a', a);
    g.rect(-w / 2, -h / 2 + (bh * k) / 5, w, bh / 5);
    g.fill();
  }
}

export function drawButtonBg(g: Graphics, w: number, h: number, fillHex: string, strokeHex?: string, fillAlpha = 1): void {
  g.clear();
  const r = Math.min(h / 2, 26);
  // 外发光（亮色主按钮）
  roundRect(g, 0, 0, w + 12, h + 12, r + 6, hexColor(fillHex, 0.10 * fillAlpha));
  // 投影
  roundRect(g, 0, -5, w, h, r, hexColor(COLOR.shadow, 0.55 * fillAlpha));
  // 竖直渐变体
  const top = shade(fillHex, 0.26);
  const bot = shade(fillHex, -0.24);
  roundRect(g, 0, 0, w, h, r, hexColor(bot, fillAlpha));
  const bands = 5;
  for (let k = bands; k >= 1; k--) {
    const bh = (h * k) / bands;
    roundRect(g, 0, -h / 2 + bh / 2, w, bh, r, hexColor(top, 0.2 * fillAlpha));
  }
  // 顶部玻璃高光
  roundRect(g, 0, h * 0.25, w - 14, h * 0.3, r * 0.7, hexColor(COLOR.gloss, 0.10 * fillAlpha));
  // 描边：外部描边优先，否则用同色系亮边
  strokeRound(g, 0, 0, w, h, r, strokeHex ?? shade(fillHex, 0.35), 2, fillAlpha * (strokeHex ? 1 : 0.6));
}

export function setButtonVisual(b: ButtonRefs, fillHex: string, textHex: string, strokeHex?: string): void {
  drawButtonBg(b.bg, b.w, b.h, fillHex, strokeHex);
  b.label.color = hexColor(textHex);
}

// 统一拦截事件冒泡的按钮：点击面板按钮不会误触下面的摇杆
export function buttonNode(parent: Node, name: string, r: Rect, text: string, fontSize: number, fillHex: string, textHex: string, onTap: () => void, strokeHex?: string): ButtonRefs {
  const node = uiNode(name, parent, r.w, r.h);
  node.setPosition(r.x, r.y, 0);
  const bg = node.addComponent(Graphics);
  drawButtonBg(bg, r.w, r.h, fillHex, strokeHex);
  const label = labelNode('label', node, text, fontSize, textHex, { bold: true, width: r.w - 16 });
  label.node.setPosition(0, 0, 0);

  node.on(Node.EventType.TOUCH_START, (e: EventTouch) => {
    e.propagationStopped = true;
    node.setScale(0.96, 0.96, 1);
  });
  node.on(Node.EventType.TOUCH_CANCEL, (e: EventTouch) => {
    e.propagationStopped = true;
    node.setScale(1, 1, 1);
  });
  node.on(Node.EventType.TOUCH_END, (e: EventTouch) => {
    e.propagationStopped = true;
    node.setScale(1, 1, 1);
    onTap();
  });

  return { node, bg, label, w: r.w, h: r.h };
}
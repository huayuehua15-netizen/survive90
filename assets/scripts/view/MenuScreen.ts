import { Graphics, Label, Node, Sprite, UITransform, UIOpacity, Vec3, tween } from 'cc';
import type { BrandFrames, BrandKey, Frames } from './frames';
import { loadBrandFrames } from './frames';
import { drawBackdrop, drawPanel, graphicsNode, hexColor, labelNode, roundRect, shade, spriteNode, strokeRound, uiNode } from './kit';
import { COLOR } from './theme';
import { MENU } from './uiLayout';
import type { Rect } from './uiLayout';
import { attachAmbient } from './Ambient';

export interface MenuHooks {
  onStart: () => void;
  onStartEndless: () => void;
  onStartDuel: () => void;
  onStartCoop: () => void;
  onRank: () => void;
  onToggleMute: () => void;
  onRerollName: () => void;
}

// 设计坐标纵向跨度约 1220，矮屏时整体等比微缩，保证不与屏幕顶底裁切
export class MenuScreen {
  readonly root: Node;
  private visW: number;
  private visH: number;
  private bestLabel: Label;
  private nickLabel: Label;
  private muteLabel: Label;
  private muteBg: Graphics;
  private serverLabel: Label;
  private serverDot: Graphics;
  private emblemNode: Node;
  private haloOp: UIOpacity;
  private brandSprites: { node: Node; sprite: Sprite; key: BrandKey; w: number; h: number }[] = [];

  constructor(parent: Node, visW: number, visH: number, frames: Frames, hooks: MenuHooks) {
    this.visW = visW;
    this.visH = visH;
    this.root = uiNode('menu', parent);

    // 1. 背景：深空渐变 + 弱聚光 + 细同心仪环（极克制，不抢前景文字）
    const bgG = graphicsNode('bg', this.root);
    drawBackdrop(bgG, visW, visH, COLOR.accent, 0.94);
    bgG.fillColor = hexColor('#020611', 0.34);
    bgG.rect(-visW / 2, -visH / 2, visW, visH);
    bgG.fill();

    // 内容层：负责整体缩放与入场动画
    const content = uiNode('content', this.root);

    // 顶部状态行：状态点 + 短文案（不再用大胶囊底框）
    const topY = Math.min(visH / 2 - 36, 594);
    this.serverDot = graphicsNode('serverDot', content);
    this.serverLabel = labelNode('server', content, '', 19, COLOR.dim, { width: 220 });
    this.serverLabel.node.setPosition(18, topY, 0);
    this.serverDot.node.setPosition(-76, topY, 0);

    // 品牌小字眉题：拉字距显高级
    const brow = labelNode('brow', content, 'L A S T   T I C K', 19, COLOR.accent, { width: 480 });
    brow.node.setPosition(0, 560, 0);

    // 徽章 + 柔光背环
    this.emblemNode = uiNode('emblemWrap', content, 124, 124);
    this.emblemNode.setPosition(0, 466, 0);
    const haloNode = spriteNode('halo', this.emblemNode, frames.glow ?? null, 260, 260);
    this.haloOp = haloNode.addComponent(UIOpacity);
    this.haloOp.opacity = 105;
    haloNode.getComponent(Sprite)!.color = hexColor(COLOR.accent);
    this.regBrand(this.emblemNode, 'emblem', 116, 116);
    // 徽章轻微悬浮呼吸（不旋转表盘刻度，避免读时方向乱）
    tween(this.emblemNode)
      .repeatForever(tween(this.emblemNode).to(2.2, { position: new Vec3(0, 474, 0) }).to(2.2, { position: new Vec3(0, 466, 0) }))
      .start();

    // 主字标：预渲染金属渐变 PNG（绝不用文字叠影伪造光效）
    this.regBrand(content, 'title', 256, 256 * (258 / 428), 0, 338);

    // 副标语：高对比冰灰，不用横线穿过
    const sub = labelNode('sub', content, '一人独撑，或并肩到最后', 24, '#b9cbe8', { width: 540 });
    sub.node.setPosition(0, 236, 0);

    // 信息卡：最高纪录 | 作战代号 + 换一个（一整张卡片收口，拒绝漂浮胶囊）
    const info = uiNode('infoCard', content, 580, 88);
    info.setPosition(0, 156, 0);
    const ig = info.addComponent(Graphics);
    drawPanel(ig, 580, 88, { r: 22, alpha: 0.94, accent: undefined, gloss: true });
    ig.lineWidth = 2;
    ig.strokeColor = hexColor(COLOR.line, 0.7);
    ig.moveTo(10, 26);
    ig.lineTo(10, -26);
    ig.stroke();

    const capBest = labelNode('capBest', info, '最高纪录', 17, COLOR.dim, { width: 200 });
    capBest.node.setPosition(-148, 19, 0);
    this.bestLabel = labelNode('bestVal', info, '0', 32, COLOR.gold, { bold: true, width: 230 });
    this.bestLabel.node.setPosition(-148, -16, 0);

    const capNick = labelNode('capNick', info, '作战代号', 17, COLOR.dim, { width: 126 });
    capNick.node.setPosition(88, 19, 0);
    this.nickLabel = labelNode('nickVal', info, '', 22, COLOR.text, { bold: true, width: 126 });
    this.nickLabel.node.setPosition(88, -16, 0);
    const rerollBtn = this.softButton(info, { x: 208, y: -16, w: 100, h: 38 }, '换一个', 18, () => hooks.onRerollName(), true);
    rerollBtn.label.node.setPosition(0, -2, 0);

    // 2. 主模式大卡：单人 90 秒（唯一高亮主色块，视觉重心）
    const solo = this.modeCard(content, MENU.solo, {
      title: '单人 90 秒',
      sub: '活满 90 秒即通关 · 三选一构筑',
      icon: 'ic_solo',
      iconW: 72,
      iconH: 72,
      accent: COLOR.accent,
      primary: true,
      tag: '标准局',
      cta: '开始',
      onTap: hooks.onStart,
    });

    // 3. 次级模式卡：深色卡片 + 专属图标 + 右侧指示箭头（不再四根彩条）
    this.modeCard(content, MENU.endless, {
      title: '无尽模式',
      sub: '不限时生存 · 难度持续攀升',
      icon: 'ic_endless',
      iconW: 54,
      iconH: 35,
      accent: '#ff9b66',
      primary: false,
      onTap: hooks.onStartEndless,
    });
    this.modeCard(content, MENU.duel, {
      title: '1v1 决斗',
      sub: '三局两胜 · 单屏真人对决',
      icon: 'ic_duel',
      iconW: 52,
      iconH: 52,
      accent: '#ff6b82',
      primary: false,
      onTap: hooks.onStartDuel,
    });
    this.modeCard(content, MENU.coop, {
      title: '双人联机',
      sub: '好友房 / 快速匹配 · 倒地互救',
      icon: 'ic_coop',
      iconW: 54,
      iconH: 39,
      accent: '#ffd166',
      primary: false,
      onTap: hooks.onStartCoop,
    });

    // 4. 底部工具条：排行榜 / 音效（同宽对称，收口干净）
    this.softButton(content, MENU.rank, '排行榜', 23, hooks.onRank, true);
    const mb = this.softButton(content, MENU.mute, '音效：开', 23, hooks.onToggleMute, true);
    this.muteBg = mb.bg;
    this.muteLabel = mb.label;

    // 5. 底部操作提示一行小字（与工具条拉开间距，不做胶囊框）
    const hint = labelNode('hint', content, '按住屏幕拖动移动 · 武器自动开火', 19, COLOR.dim, { width: 560 });
    hint.node.setPosition(0, -598, 0);

    // 矮屏等比保护
    const fit = Math.min(1, (visH - 16) / 1230);
    if (fit < 1) content.setScale(fit, fit, 1);

    // 环境微光粒子（置于遮罩之上、内容之下）
    attachAmbient(this.root, visW, visH, frames.glow ?? null, 37).setSiblingIndex(1);
    void solo;

    // 品牌贴图异步装载：首帧即可见，贴图到了自动挂上
    loadBrandFrames((b) => this.applyBrand(b));
  }

  private regBrand(parent: Node, key: BrandKey, w: number, h: number, x = 0, y = 0): Sprite {
    const n = spriteNode(key, parent, null, w, h);
    n.setPosition(x, y, 0);
    this.brandSprites.push({ node: n, sprite: n.getComponent(Sprite)!, key, w, h });
    return n.getComponent(Sprite)!;
  }

  private applyBrand(b: BrandFrames): void {
    for (const item of this.brandSprites) {
      const f = b[item.key];
      if (f) {
        item.sprite.spriteFrame = f;
        item.node.getComponent(UITransform)!.setContentSize(item.w, item.h);
      }
    }
  }

  private modeCard(
    parent: Node,
    r: Rect,
    o: { title: string; sub: string; icon: BrandKey; iconW: number; iconH: number; accent: string; primary: boolean; tag?: string; cta?: string; onTap: () => void },
  ): Node {
    const node = uiNode('card_' + o.title, parent, r.w, r.h);
    node.setPosition(r.x, r.y, 0);
    const g = node.addComponent(Graphics);
    this.drawModeCardBg(g, r.w, r.h, o.accent, o.primary);

    // 左侧图标底座（深色圆角方板 + 主题色细环）
    const plateX = -r.w / 2 + 64;
    roundRect(g, plateX, 0, o.primary ? 96 : 76, o.primary ? 96 : 76, o.primary ? 26 : 20, hexColor('#08152c', 0.9), hexColor(o.accent, o.primary ? 0.55 : 0.38), 2);
    const iconNode = spriteNode('icon', node, null, o.iconW, o.iconH);
    iconNode.setPosition(plateX, 0, 0);
    this.brandSprites.push({ node: iconNode, sprite: iconNode.getComponent(Sprite)!, key: o.icon, w: o.iconW, h: o.iconH });

    // 文字区（左对齐，统一的 x 网格）
    const textX = plateX + (o.primary ? 72 : 60);
    const textW = r.w - 64 - (o.primary ? 190 : 110);
    const title = labelNode('title', node, o.title, o.primary ? 38 : 29, o.primary ? '#061a2e' : COLOR.text, { bold: true, width: textW, align: 'left' });
    title.node.setPosition(textX + textW / 2, o.primary ? 20 : 18, 0);
    const sub = labelNode('sub', node, o.sub, o.primary ? 20 : 19, o.primary ? '#0e3b59' : '#95a9d4', { width: textW, align: 'left' });
    sub.node.setPosition(textX + textW / 2, o.primary ? -24 : -20, 0);

    if (o.primary) {
      // 右侧高对比 CTA 胶囊：深色底衬 + 亮色「开始」
      roundRect(g, r.w / 2 - 76, 0, 104, 56, 28, hexColor('#061a2e', 0.92));
      const cta = labelNode('cta', node, o.cta ?? '开始', 25, COLOR.accent, { bold: true, width: 96 });
      cta.node.setPosition(r.w / 2 - 76, 1, 0);
    } else {
      // 右侧 Chevron 箭头
      g.lineWidth = 3.5;
      g.strokeColor = hexColor(o.accent, 0.85);
      const cx = r.w / 2 - 34;
      g.moveTo(cx - 6, 9);
      g.lineTo(cx + 3, 0);
      g.lineTo(cx - 6, -9);
      g.stroke();
    }

    this.bindTap(node, o.onTap);
    return node;
  }

  private drawModeCardBg(g: Graphics, w: number, h: number, accent: string, primary: boolean): void {
    g.clear();
    const r = primary ? 30 : 24;
    // 投影
    roundRect(g, 0, -6, w + 2, h + 4, r + 2, hexColor('#02050e', 0.6));
    if (primary) {
      // 柔和外发光（一层极淡青色外扩）
      roundRect(g, 0, 0, w + 14, h + 14, r + 8, hexColor(accent, 0.10));
      // 冰青金属渐变体：顶部近白青、底部青蓝
      roundRect(g, 0, 0, w, h, r, hexColor('#39b6e8'));
      for (let k = 6; k >= 1; k--) {
        const bh = (h * k) / 6;
        roundRect(g, 0, -h / 2 + bh / 2, w, bh, r, hexColor('#a8f0ff', 0.16 * k));
      }
      roundRect(g, 0, h * 0.3, w - 28, h * 0.28, r * 0.7, hexColor('#ffffff', 0.22));
      strokeRound(g, 0, 0, w, h, r, '#c8f7ff', 2.5, 0.95);
      // 左侧细金线点缀：最高等级主入口的专属识别
      roundRect(g, -w / 2 + 14, 0, 4, h - 44, 2, hexColor('#ffd166', 0.95));
    } else {
      roundRect(g, 0, 0, w, h, r, hexColor('#0c1730', 0.95));
      for (let k = 4; k >= 1; k--) {
        const bh = (h * k) / 4;
        roundRect(g, 0, -h / 2 + bh / 2, w, bh, r, hexColor('#1d325e', 0.22));
      }
      strokeRound(g, 0, 0, w, h, r, shade(accent, -0.25), 2, 0.5);
    }
  }

  private softButton(parent: Node, r: Rect, text: string, fontSize: number, onTap: () => void, subtle: boolean): { node: Node; bg: Graphics; label: Label } {
    const node = uiNode('btn_' + text, parent, r.w, r.h);
    node.setPosition(r.x, r.y, 0);
    const bg = node.addComponent(Graphics);
    const rr = subtle ? r.h / 2 : 16;
    roundRect(bg, 0, -3, r.w, r.h, rr, hexColor('#030814', 0.5));
    roundRect(bg, 0, 0, r.w, r.h, rr, hexColor(subtle ? '#101d3a' : '#0e1a36', 0.94));
    strokeRound(bg, 0, 0, r.w, r.h, rr, COLOR.lineSoft, 1.8, subtle ? 0.7 : 0.8);
    const label = labelNode('label', node, text, fontSize, subtle ? '#d4e2fb' : COLOR.text, { bold: subtle, width: r.w - 14 });
    this.bindTap(node, onTap, bg, r.w, r.h, rr, subtle);
    return { node, bg, label };
  }

  private bindTap(node: Node, onTap: () => void, bg?: Graphics, w = 0, h = 0, r = 0, subtle = false): void {
    const redraw = (press: boolean): void => {
      if (!bg || w <= 0) return;
      bg.clear();
      const rr = r;
      roundRect(bg, 0, press ? -1 : -3, w, h, rr, hexColor('#030814', press ? 0.3 : 0.5));
      roundRect(bg, 0, 0, w, h, rr, hexColor(press ? '#1b315e' : subtle ? '#101d3a' : '#0e1a36', 0.95));
      strokeRound(bg, 0, 0, w, h, rr, press ? COLOR.accent : COLOR.lineSoft, 1.8, press ? 0.9 : 0.75);
    };
    node.on(Node.EventType.TOUCH_START, (e: any) => {
      e.propagationStopped = true;
      node.setScale(0.97, 0.97, 1);
      redraw(true);
    });
    node.on(Node.EventType.TOUCH_CANCEL, (e: any) => {
      e.propagationStopped = true;
      node.setScale(1, 1, 1);
      redraw(false);
    });
    node.on(Node.EventType.TOUCH_END, (e: any) => {
      e.propagationStopped = true;
      node.setScale(1, 1, 1);
      redraw(false);
      onTap();
    });
  }

  refresh(best: number, name: string, muted: boolean, serverText = ''): void {
    this.bestLabel.string = String(best);
    this.nickLabel.string = name;
    this.muteLabel.string = muted ? '音效：关' : '音效：开';
    this.muteLabel.color = hexColor(muted ? COLOR.dim : '#d4e2fb');

    // 把冗长的「联机服务器：就绪（进入联机自动连接）」收敛成简短状态
    let short = '离线版 · 仅本机';
    let dotCol = COLOR.dim;
    if (serverText.indexOf('在线') >= 0) {
      short = '联机服务器 · 在线';
      dotCol = COLOR.good;
    } else if (serverText.indexOf('连接中') >= 0) {
      short = '联机服务器 · 连接中';
      dotCol = COLOR.gold;
    } else if (serverText.indexOf('就绪') >= 0) {
      short = '联机服务器 · 就绪';
      dotCol = COLOR.accent;
    } else if (serverText.indexOf('未配置') < 0) {
      short = serverText || short;
    }
    this.serverLabel.string = short;
    this.serverLabel.node.getComponent(UITransform)!.setContentSize(220, 26);
    this.serverLabel.node.setPosition(18, this.serverLabel.node.position.y, 0);
    this.serverDot.clear();
    this.serverDot.fillColor = hexColor(dotCol);
    this.serverDot.circle(0, 0, 4.5);
    this.serverDot.fill();
    this.serverDot.node.setPosition(-76, this.serverLabel.node.position.y, 0);
  }

  setActive(v: boolean): void {
    this.root.active = v;
  }

  get active(): boolean {
    return this.root.active;
  }
}

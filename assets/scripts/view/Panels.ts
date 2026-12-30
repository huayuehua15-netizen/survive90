import { EventTouch, Graphics, Label, LabelOutline, Node, Sprite, tween, Tween, UITransform, UIOpacity, Vec3 } from 'cc';
import type { RunSummary, UpgradeOption } from '../core/index';
import { buttonNode, drawBackdrop, drawButtonBg, drawPanel, fillStrokeChamfer, graphicsNode, hexColor, labelNode, pillNode, roundRect, setButtonVisual, shade, spriteNode, strokeChamfer, strokeRound, uiNode } from './kit';
import type { ButtonRefs } from './kit';
import type { Frames } from './frames';
import { COLOR, RARITY_COLOR, RARITY_NAME } from './theme';
import { CARD_RECTS, MENU, OVER, OVER_HOME_RECT, OVER_RETRY_RECT, REROLL_RECT } from './uiLayout';
import type { Rect } from './uiLayout';
import { attachAmbient } from './Ambient';
import { MenuScreen } from './MenuScreen';

export interface PanelHooks {
  onStart: () => void;
  onStartEndless: () => void;
  onStartDuel: () => void;
  onStartDuelSolo: () => void;
  onStartCoop: () => void;
  onRank: () => void;
  onToggleMute: () => void;
  onRerollName: () => void;
  onPick: (index: number) => void;
  onReroll: () => void;
  onHome: () => void;
  onRevive: () => void;
}

interface CardRefs {
  node: Node;
  bg: Graphics;
  icon: Sprite;
  name: Label;
  lv: Label;
  tag: Label;
  desc: Label;
  delta: Label;
  hint: Label;
}

// 选卡时顶部的装备槽一览
export interface PickSlotView {
  icon: string;
  lv: number;
  max: number;
  kind: 'weapon' | 'passive' | 'fusion';
}

export interface OverExtra {
  canRevive?: boolean;
  reviveLabel?: string;
  rankText?: string;
  rematchText?: string;
  coopLine?: string;
  // 决斗等自定义结算：标题 / 副标题 / 大号比分 / 明细行
  title?: string;
  sub?: string;
  bigScore?: string;
  rows?: [string, string][];
}

function tapScale(node: Node): void {
  node.on(Node.EventType.TOUCH_START, (e: EventTouch) => {
    e.propagationStopped = true;
    node.setScale(0.96, 0.96, 1);
  });
  node.on(Node.EventType.TOUCH_CANCEL, (e: EventTouch) => {
    e.propagationStopped = true;
    node.setScale(1, 1, 1);
  });
}

export class Panels {
  readonly root: Node;

  private frames: Frames;
  private visW: number;
  private visH: number;
  private hooks: PanelHooks;

  private menuScreen: MenuScreen;
  private pick: Node;
  private pickTitle: Label;
  private pickLvNum: Label;
  private pickSub: Label;
  private pickWait: Label;
  private slotStrip: Node;
  private slotTrayG: Graphics;
  private slotChips: { node: Node; icon: Sprite; lv: Label }[] = [];
  private rerollBtn: Node;
  private rerollLabel: Label;
  private cards: CardRefs[] = [];
  private over: Node;
  private overTitle: Label;
  private overSub: Label;
  private overScore: Label;
  private overNew: Label;
  private overTeam: Label;
  private overLabels: Label[] = [];
  private overVals: Label[] = [];
  private overBest: Label;
  private overCard: Node;
  private overHeadG: Graphics;
  private overBestPill: Node;
  private overReviveBtn: ButtonRefs;
  private overRetryBtn: ButtonRefs;
  private overHomeBtn: ButtonRefs;
  private lastCanRevive = false;

  constructor(parent: Node, visW: number, visH: number, frames: Frames, hooks: PanelHooks) {
    this.frames = frames;
    this.visW = visW;
    this.visH = visH;
    this.hooks = hooks;
    this.root = uiNode('panels', parent);

    this.menuScreen = new MenuScreen(this.root, visW, visH, frames, {
      onStart: () => hooks.onStart(),
      onStartEndless: () => hooks.onStartEndless(),
      onStartDuel: () => hooks.onStartDuel(),
      onStartCoop: () => hooks.onStartCoop(),
      onRank: () => hooks.onRank(),
      onToggleMute: () => hooks.onToggleMute(),
      onRerollName: () => hooks.onRerollName(),
    });
    this.menuScreen.setActive(false);

    this.pick = this.makeMask('pick', COLOR.accent, 1);
    // 升级标题区：居中光环（纯背景装饰，不抢文字层级）+ 大标题 + 副标，严格在卡1顶边 236 之上
    const lvBadge = graphicsNode('lvBadge', this.pick);
    for (let i = 8; i >= 1; i--) {
      lvBadge.fillColor = hexColor(COLOR.gold, 0.018);
      lvBadge.circle(0, 374, 24 + i * 12);
      lvBadge.fill();
    }
    lvBadge.lineWidth = 1.5;
    lvBadge.strokeColor = hexColor(COLOR.gold, 0.28);
    lvBadge.circle(0, 374, 82);
    lvBadge.stroke();
    // 左右对称菱形饰片 + 细线（呼应主菜单科技徽章语言，不碰卡面）
    roundRect(lvBadge, -188, 374, 76, 2, 1, hexColor(COLOR.accent, 0.45));
    roundRect(lvBadge, 188, 374, 76, 2, 1, hexColor(COLOR.accent, 0.45));

    this.pickTitle = labelNode('pickTitle', this.pick, '升级！', 50, COLOR.text, { bold: true, width: 500 });
    this.pickTitle.node.setPosition(0, 374, 0);
    const pickOutline = this.pickTitle.node.addComponent(LabelOutline);
    pickOutline.color = hexColor('#0a1838');
    pickOutline.width = 4;
    this.pickLvNum = labelNode('lvTag', this.pick, '', 22, COLOR.gold, { bold: true, width: 620 });
    this.pickLvNum.node.setPosition(0, 322, 0);
    this.pickSub = labelNode('pickSub', this.pick, '', 19, '#9fb2d9', { width: 620 });
    this.pickSub.node.setPosition(0, 290, 0);
    this.pickWait = labelNode('pickWait', this.pick, '已选好！\n等待队友选择强化…', 40, COLOR.gold, { bold: true, width: 620, wrap: true, lineHeight: 64 });
    this.pickWait.node.setPosition(0, 40, 0);
    for (let i = 0; i < 3; i++) this.cards.push(this.makeCard(i));

    // 装备槽托盘：放在卡3底边(-320)与重置按钮顶边(-397)之间的间隙(y=-358, 高60)
    this.slotStrip = uiNode('slotStrip', this.pick, 656, 60);
    this.slotStrip.setPosition(0, -358, 0);
    this.slotStrip.getComponent(UITransform)!.setContentSize(656, 60);
    this.slotTrayG = graphicsNode('slotTrayBg', this.slotStrip);
    roundRect(this.slotTrayG, 0, 0, 652, 58, 18, hexColor('#081226', 0.9), hexColor(COLOR.line, 0.6), 1.8);
    for (let i = 0; i < 10; i++) {
      // 10 格底框常显，已装备的格子只在底框上叠图标与角标，不再只显示有装备的几格
      const sx = -260 + i * 57.8;
      roundRect(this.slotTrayG, sx, 0, 42, 42, 10, hexColor('#101f40', 0.98), hexColor(COLOR.lineSoft, 0.7), 1.5);
      const n = uiNode('slot' + i, this.slotStrip, 42, 42);
      n.setPosition(sx, 0, 0);
      const ic = spriteNode('ic', n, null, 30, 30);
      ic.setPosition(0, -2, 0);
      const lv = labelNode('lv', n, '', 12, COLOR.gold, { bold: true, width: 30 });
      lv.node.setPosition(12, 11, 0);
      n.active = false;
      this.slotChips.push({ node: n, icon: ic.getComponent(Sprite)!, lv });
    }

    this.rerollBtn = uiNode('reroll', this.pick, REROLL_RECT.w, REROLL_RECT.h);
    this.rerollBtn.setPosition(REROLL_RECT.x, REROLL_RECT.y, 0);
    const rerollBg = this.rerollBtn.addComponent(Graphics);
    drawButtonBg(rerollBg, REROLL_RECT.w, REROLL_RECT.h, '#1b2c54', COLOR.accent, 0.95);
    this.rerollLabel = labelNode('rerollLabel', this.rerollBtn, '', 26, '#d9f4ff', { bold: true, width: 280 });
    tapScale(this.rerollBtn);
    this.rerollBtn.on(Node.EventType.TOUCH_END, (e: EventTouch) => {
      e.propagationStopped = true;
      this.rerollBtn.setScale(1, 1, 1);
      this.hooks.onReroll();
    });

    this.over = this.makeMask('over', COLOR.gold, 1);
    // 结算面板整体外壳：把标题、分数、明细、按钮收进一块大卡片，消除「散落文字」感
    const shell = graphicsNode('overShell', this.over);
    drawPanel(shell, 644, 968, { r: 34, alpha: 0.94, accent: COLOR.gold });
    this.overHeadG = graphicsNode('overHead', this.over);
    this.overHeadG.node.setPosition(0, 444, 0);

    this.overTitle = labelNode('overTitle', this.over, '', 66, COLOR.text, { bold: true, width: 560 });
    this.overTitle.node.setPosition(0, 366, 0);
    const overOutline = this.overTitle.node.addComponent(LabelOutline);
    overOutline.color = hexColor('#0a1838');
    overOutline.width = 4;
    this.overSub = labelNode('overSub', this.over, '', 26, '#aebfdf', { width: 600 });
    this.overSub.node.setPosition(0, 292, 0);
    // 大号分数后的放射金光盘衬底（静态矢量光晕）
    const overGlow = graphicsNode('overGlow', this.over);
    for (let i = 10; i >= 1; i--) {
      overGlow.fillColor = hexColor(COLOR.gold, 0.012);
      overGlow.circle(0, 204, 60 + i * 24);
      overGlow.fill();
    }
    this.overScore = labelNode('overScore', this.over, '0', 90, COLOR.text, { bold: true, width: 560 });
    overGlow.node.setSiblingIndex(this.overScore.node.getSiblingIndex());
    this.overScore.node.setPosition(0, 204, 0);
    this.overNew = labelNode('overNew', this.over, '新纪录！', 32, COLOR.gold, { bold: true, width: 300 });
    this.overNew.node.setPosition(0, 122, 0);
    this.overTeam = labelNode('overTeam', this.over, '', 24, COLOR.accent, { width: 640 });
    this.overTeam.node.setPosition(0, 80, 0);

    const card = uiNode('breakdown', this.over, 560, 248);
    card.setPosition(0, -72, 0);
    this.overCard = card;
    const cardBg = card.addComponent(Graphics);
    drawPanel(cardBg, 560, 248, { r: 24, alpha: 0.96, accent: COLOR.accent });
    // 行分隔线
    cardBg.lineWidth = 1;
    cardBg.strokeColor = hexColor(COLOR.line, 0.5);
    for (let i = 0; i < 4; i++) {
      const y = 60 - i * 40;
      cardBg.moveTo(-250, y);
      cardBg.lineTo(250, y);
    }
    cardBg.stroke();
    for (let i = 0; i < 5; i++) {
      const y = 80 - i * 40;
      const l = labelNode('k' + i, card, '', 25, COLOR.dim, { width: 260, align: 'left' });
      l.node.setPosition(-126, y, 0);
      const v = labelNode('v' + i, card, '', 25, COLOR.text, { bold: true, width: 160, align: 'right' });
      v.node.setPosition(166, y, 0);
      this.overLabels.push(l);
      this.overVals.push(v);
    }
    const bestWrap = pillNode(this.over, 'bestWrap', 440, 44, '', 21, COLOR.gold, '#101b33', COLOR.goldDeep, true);
    bestWrap.node.parent!.setPosition(0, -232, 0);
    this.overBestPill = bestWrap.node.parent!;
    this.overBest = bestWrap;

    this.overReviveBtn = buttonNode(this.over, 'reviveBtn', OVER.revive, '看广告复活', 32, COLOR.good, '#04200f', () => hooks.onRevive());
    this.overRetryBtn = buttonNode(this.over, 'retryBtn', OVER.retryPlain, '再来一局', 40, COLOR.accent, '#06101f', () => hooks.onStart());
    this.overHomeBtn = buttonNode(this.over, 'homeBtn', OVER.homePlain, '返回主页', 28, COLOR.panel, COLOR.text, () => hooks.onHome(), COLOR.line);

    this.hideAll();
  }

  private makeMask(name: string, glowHex: string = COLOR.accent, alpha = 0.92): Node {
    const node = uiNode(name, this.root);
    const g = node.addComponent(Graphics);
    drawBackdrop(g, this.visW, this.visH, glowHex, alpha);
    // 环境粒子层：渲染在遮罩之上、面板内容之下
    attachAmbient(node, this.visW, this.visH, this.frames.glow ?? null, name.length * 13 + 5);
    node.active = false;
    return node;
  }

  private makeCard(index: number): CardRefs {
    const r = CARD_RECTS[index];
    const node = uiNode('card' + index, this.pick, r.w, r.h);
    node.setPosition(r.x, r.y, 0);
    const bg = node.addComponent(Graphics);
    const iconNode = spriteNode('icon', node, null, 96, 96);
    iconNode.setPosition(-222, 0, 0);
    const name = labelNode('name', node, '', 34, COLOR.text, { bold: true, width: 280, align: 'left' });
    name.node.setPosition(-20, 52, 0);
    const desc = labelNode('desc', node, '', 22, COLOR.dim, { width: 450, align: 'left' });
    desc.node.setPosition(65, 6, 0);
    // 数值变化单独一行：升级后到底强多少要一眼看见
    const delta = labelNode('delta', node, '', 24, COLOR.gold, { bold: true, width: 450, align: 'left' });
    delta.node.setPosition(65, -30, 0);
    // 搭配提示：和已有装备能凑成融合武器时给一行提示
    const hint = labelNode('hint', node, '', 20, COLOR.accent, { width: 450, align: 'left' });
    hint.node.setPosition(65, -62, 0);
    // 右上角统一右对齐到 x=290（卡右边缘 310 内收 20）：lv 与稀有度胶囊上下错开、右边缘成一条竖线
    const lv = labelNode('lv', node, '', 22, COLOR.text, { bold: true, width: 160, align: 'right' });
    lv.node.setPosition(210, 52, 0);
    const tag = labelNode('tag', node, '', 21, COLOR.dim, { width: 88 });
    tag.node.setPosition(246, 8, 0);

    tapScale(node);
    node.on(Node.EventType.TOUCH_END, (e: EventTouch) => {
      e.propagationStopped = true;
      node.setScale(1, 1, 1);
      this.hooks.onPick(index);
    });

    return { node, bg, icon: iconNode.getComponent(Sprite)!, name, lv, tag, desc, delta, hint };
  }

  hideAll(): void {
    this.menuScreen.setActive(false);
    this.pick.active = false;
    this.over.active = false;
  }

  // 入场动画：内容元素依次上滑淡入（跳过 titleGlow，它有自己的呼吸循环）
  private playEnter(items: Node[], dur = 0.28, stagger = 0.04): void {
    let idx = 0;
    for (const n of items) {
      if (!n || !n.active || n.name === 'titleGlow') continue;
      const op = n.getComponent(UIOpacity) ?? n.addComponent(UIOpacity);
      Tween.stopAllByTarget(op);
      Tween.stopAllByTarget(n);
      op.opacity = 0;
      const ox = n.position.x;
      const oy = n.position.y;
      n.setPosition(ox, oy + 26, 0);
      tween(op).delay(idx * stagger).to(dur, { opacity: 255 }).start();
      tween(n).delay(idx * stagger).to(dur, { position: new Vec3(ox, oy, 0) }, { easing: 'backOut' }).start();
      idx++;
    }
  }

  refreshMenuChrome(best: number, name: string, muted: boolean, serverText = ''): void {
    this.menuScreen.refresh(best, name, muted, serverText);
  }

  showMenu(best: number, name = '', muted = false, serverText = ''): void {
    this.hideAll();
    this.refreshMenuChrome(best, name, muted, serverText);
    this.menuScreen.setActive(true);
  }

  get showingMenu(): boolean {
    return this.menuScreen.active;
  }

  showPick(choices: UpgradeOption[], level: number, rerolls: number, subText?: string, slots: PickSlotView[] = [], maxSlots = 10): void {
    this.hideAll();
    this.pickTitle.string = '升级！';
    const count = slots.length
      ? ' · 装备 ' + slots.length + '/' + maxSlots + (slots.length >= maxSlots ? ' 已满' : '')
      : '';
    this.pickLvNum.string = 'LEVEL  ' + level;
    this.pickSub.string = (subText ?? '选择一项强化') + count;
    this.pickWait.node.active = false;
    const showReroll = rerolls > 0 && choices.length > 0;
    this.rerollBtn.active = showReroll;
    this.rerollLabel.string = '重置选项 (' + rerolls + ')';
    this.slotTrayG.node.parent!.active = slots.length > 0;
    for (let i = 0; i < this.slotChips.length; i++) {
      const chip = this.slotChips[i];
      const v = slots[i];
      chip.node.active = !!v;
      if (!v) continue;
      chip.icon.spriteFrame = this.frames[v.icon] ?? null;
      chip.lv.string = v.lv > 0 ? String(v.lv) : '';
      chip.lv.color = hexColor(v.kind === 'fusion' ? COLOR.gold : '#d6e6ff');
    }
    for (let i = 0; i < this.cards.length; i++) {
      const c = this.cards[i];
      const opt = choices[i];
      if (!opt) {
        c.node.active = false;
        continue;
      }
      c.node.active = true;
      c.node.setScale(1, 1, 1);
      c.icon.spriteFrame = this.frames[opt.icon] ?? null;
      c.name.string = opt.name;
      if (opt.kind === 'bonus') {
        c.lv.string = '补给';
        c.tag.string = '临时';
      } else if (opt.kind === 'fusion') {
        c.lv.string = '融合';
        c.tag.string = RARITY_NAME[opt.rarity] ?? '合成';
      } else if (opt.kind === 'deal') {
        c.lv.string = '取舍';
        c.tag.string = '高风险';
      } else {
        c.lv.string = (opt.level === 1 ? '新 ' : '') + 'Lv.' + opt.level + '/' + opt.max;
        c.tag.string = RARITY_NAME[opt.rarity];
      }
      const rar = opt.kind === 'deal' ? COLOR.danger : RARITY_COLOR[opt.rarity];
      c.tag.color = hexColor(rar);
      c.lv.color = hexColor(opt.kind === 'fusion' || (opt.level === 1 && opt.kind !== 'bonus') ? COLOR.gold : COLOR.text);
      c.desc.string = opt.text;
      c.delta.string = opt.delta ?? '';
      c.delta.color = hexColor(opt.kind === 'bonus' ? COLOR.dim : opt.kind === 'deal' ? COLOR.danger : COLOR.gold);
      c.hint.string = opt.hint ?? '';
      c.hint.color = hexColor(opt.hint && opt.hint.indexOf('已可融合') >= 0 ? COLOR.gold : COLOR.accent);
      // 融合卡没有数值行，把提示挪到数值行位置，避免中间空一截
      c.hint.node.setPosition(65, opt.delta ? -62 : -30, 0);
      const g = c.bg;
      g.clear();
      const isHigh = opt.kind === 'fusion' || opt.kind === 'deal' || opt.rarity !== 'common';
      const cardBot = opt.kind === 'fusion' ? '#2b2110' : opt.kind === 'deal' ? '#2a0e1a' : opt.rarity === 'epic' ? '#24153d' : opt.rarity === 'rare' ? '#112845' : '#111d3a';
      const cardTop = opt.kind === 'fusion' ? '#4a3815' : opt.kind === 'deal' ? '#4a1728' : opt.rarity === 'epic' ? '#43246b' : opt.rarity === 'rare' ? '#1d4774' : '#1c2d56';
      // 外发光 + 投影 + 切角卡体（机甲卡面轮廓，区别于普通圆角原型框）
      if (opt.kind === 'fusion' || opt.kind === 'deal') {
        fillStrokeChamfer(g, 0, 0, 630, 180, 24, hexColor(rar, 0.12));
      } else if (opt.rarity === 'epic') {
        fillStrokeChamfer(g, 0, 0, 628, 178, 22, hexColor(rar, 0.11));
      }
      fillStrokeChamfer(g, 0, -7, 620, 172, 22, hexColor('#040917', 0.65));
      g.fillColor = hexColor(cardBot, 0.98);
      fillStrokeChamfer(g, 0, 0, 620, 172, 22, hexColor(cardBot, 0.98));
      // 顶亮底暗：6 层渐隐色带叠加（圆角内缩，落在切角轮廓内部）
      for (let k = 0; k < 6; k++) {
        const bh = (172 * 0.62 * (6 - k)) / 6;
        g.fillColor = hexColor(cardTop, 0.14);
        roundRect(g, 0, -86 + bh / 2 + 2, 596, bh, 10, hexColor(cardTop, 0.14));
      }
      // 左侧稀有度能量柱（比普通卡更醒目）
      roundRect(g, -298, 0, 9, 122, 4, hexColor(rar));
      // 图标底座：稀有度方盘 + 外发光圈 + 内环
      fillStrokeChamfer(g, -220, 0, 114, 114, 18, hexColor('#091329', 0.96), hexColor(rar, 0.9), 2.5);
      g.fillColor = hexColor(rar, 0.16);
      g.circle(-220, 0, 52);
      g.fill();
      strokeRound(g, -220, 0, 96, 96, 48, rar, 1.5, 0.45);
      // 右上角稀有度色标胶囊底 + 细外框（史诗/融合/取舍用实色粗金边）
      const tagW = opt.kind === 'weapon' || opt.kind === 'passive' ? 88 : 76;
      const tagX = 290 - tagW / 2;
      roundRect(g, tagX, 8, tagW, 32, 16, hexColor(rar, 0.18), hexColor(rar, 0.8), 1.5);
      c.tag.node.getComponent(UITransform)!.setContentSize(tagW, 32);
      c.tag.node.setPosition(tagX, 8, 0);
      // 等级信息右对齐到与胶囊相同的右边界，放在名字同一行右侧
      c.lv.node.getComponent(UITransform)!.setContentSize(160, 32);
      c.lv.node.setPosition(210, 52, 0);
      c.lv.fontSize = 22;
      strokeChamfer(g, 0, 0, 620, 172, 22, rar, isHigh ? 3.2 : 2, isHigh ? 0.98 : 0.8);
      // 底部右侧角标细线装饰（提升精密仪器感）
      g.lineWidth = 2;
      g.strokeColor = hexColor(rar, 0.5);
      g.moveTo(210, -70);
      g.lineTo(276, -70);
      g.stroke();
    }
    this.playEnter([
      this.pickTitle.node,
      this.pickSub.node,
      ...this.cards.filter((c, i) => !!choices[i]).map((c) => c.node),
      this.slotStrip,
      this.rerollBtn,
    ], 0.26, 0.05);
    this.pick.active = true;
  }

  showWaitingChoice(level: number, mateDone: boolean, duel = false): void {
    this.hideAll();
    this.pickTitle.string = duel ? '对手在选强化' : '已选好！';
    this.pickSub.string = 'Lv.' + level + (mateDone ? ' · 即将继续' : duel ? ' · 回合暂停中' : ' · 双人同步暂停中');
    this.pickWait.string = duel ? '对手正在选择强化…\n回合已暂停，稍等片刻' : '等待队友选择强化…';
    this.pickWait.node.active = true;
    this.rerollBtn.active = false;
    for (const c of this.cards) c.node.active = false;
    this.pick.active = true;
  }

  // 供预览或外部命中判断复用
  overCanRevive(): boolean {
    return this.lastCanRevive;
  }

  overHitRegions(): { revive: boolean; retry: boolean; home: boolean } {
    return { revive: this.lastCanRevive, retry: true, home: true };
  }

  showOver(sum: RunSummary, best: number, isNew: boolean, extra: OverExtra = {}): void {
    this.hideAll();
    const coop = sum.mode === 'coop';
    const endless = sum.mode === 'endless';
    const duel = sum.mode === 'duel';
    this.overTitle.string = extra.title ?? (endless ? '无尽模式结束' : sum.victory ? '撑住了！' : '倒下了');
    this.overTitle.color = hexColor(extra.title ? (sum.victory ? COLOR.gold : COLOR.danger) : endless ? COLOR.accent : sum.victory ? COLOR.gold : COLOR.danger);
    this.overSub.string = extra.sub ?? (endless
      ? '生存 ' + Math.floor(sum.time) + ' 秒 · 击杀 ' + sum.kills + ' 只 · 等级 ' + sum.level
      : sum.victory
        ? (coop ? '你们一起活过了 90 秒' : '你活过了 90 秒')
        : (coop ? '队伍坚持了 ' + sum.time.toFixed(1) + ' 秒' : '坚持了 ' + sum.time.toFixed(1) + ' 秒'));
    if (extra.bigScore) {
      this.overScore.string = extra.bigScore;
    } else {
      // 分数滚动：从 0 数到最终分，结算更有「结算感」
      const target = sum.score;
      const proxy = { v: 0 };
      Tween.stopAllByTarget(proxy);
      this.overScore.string = '0';
      tween(proxy).to(0.7, { v: target }, { onUpdate: () => { this.overScore.string = String(Math.round(proxy.v)); } }).start();
    }
    this.overNew.node.active = isNew;
    this.overNew.string = isNew ? '新纪录！' : '';
    this.overTeam.string = extra.coopLine || '';
      this.overBest.node.parent!.active = !(duel && !extra.rankText);
    this.overBest.string = duel && extra.rankText ? extra.rankText : '最高纪录 ' + best + (extra.rankText ? '   ·   ' + extra.rankText : '');
    // 结算徽记：胜利金色翼形绶带，失败红灰心形裂纹感（矢量图形，不用 emoji）
    const hg = this.overHeadG;
    hg.clear();
    const hc = sum.victory ? COLOR.gold : duel ? COLOR.danger : COLOR.accent;
    hg.lineWidth = 2.5;
    hg.strokeColor = hexColor(hc, 0.8);
    hg.fillColor = hexColor(hc, 0.12);
    hg.circle(0, 0, 24);
    hg.fill();
    hg.circle(0, 0, 24);
    hg.stroke();
    // 中心小菱形
    hg.fillColor = hexColor(hc, 0.95);
    hg.moveTo(0, 10);
    hg.lineTo(8, 0);
    hg.lineTo(0, -10);
    hg.lineTo(-8, 0);
    hg.close();
    hg.fill();
    // 左右翼线
    hg.lineWidth = 3;
    hg.moveTo(-24, 6); hg.lineTo(-58, 14); hg.lineTo(-94, 4);
    hg.moveTo(-24, -2); hg.lineTo(-52, 2); hg.lineTo(-80, -6);
    hg.moveTo(24, 6); hg.lineTo(58, 14); hg.lineTo(94, 4);
    hg.moveTo(24, -2); hg.lineTo(52, 2); hg.lineTo(80, -6);
    hg.stroke();

    const labels: string[] = [
      (coop ? '队伍击杀 ' : '击杀 ') + sum.kills + ' 只',
      '等级 ' + sum.level,
      (coop ? '存活生命合计 ' : '剩余生命 ') + sum.hp,
      '存活 ' + Math.floor(sum.time) + ' 秒',
      endless ? '无尽模式奖励' : coop ? '合作通关奖励' : '通关奖励',
    ];
    const vals: (number | string)[] = [sum.killScore, sum.levelScore, sum.hpScore, sum.timeScore, sum.clearScore];
    if (extra.rows) {
      for (let i = 0; i < 5; i++) {
        if (i < extra.rows.length) {
          labels[i] = extra.rows[i][0];
          vals[i] = extra.rows[i][1];
        } else {
          labels[i] = '';
          vals[i] = '';
        }
      }
    }
    for (let i = 0; i < 5; i++) {
      this.overLabels[i].string = labels[i];
      const v = vals[i];
      this.overVals[i].string = typeof v === 'string' ? v : v > 0 ? '+' + v : '—';
    }

    const canRevive = !!extra.canRevive && !sum.victory;
    this.lastCanRevive = canRevive;
    this.overReviveBtn.node.active = canRevive;
    if (canRevive) this.overReviveBtn.label.string = extra.reviveLabel ?? '看广告复活';

    const retryRect = OVER_RETRY_RECT(canRevive);
    this.overRetryBtn.node.setPosition(retryRect.x, retryRect.y, 0);
    if (extra.rematchText) this.overRetryBtn.label.string = extra.rematchText;
    else this.overRetryBtn.label.string = coop ? '组队再来一局' : '再来一局';
    drawButtonBg(this.overRetryBtn.bg, retryRect.w, retryRect.h, COLOR.accent);

    const homeRect = OVER_HOME_RECT(canRevive);
    this.overHomeBtn.node.setPosition(homeRect.x, homeRect.y, 0);
    drawButtonBg(this.overHomeBtn.bg, homeRect.w, homeRect.h, COLOR.panel, COLOR.line);
    // 新纪录徽标呼吸
    if (isNew) {
      const op = this.overNew.node.getComponent(UIOpacity) ?? this.overNew.node.addComponent(UIOpacity);
      Tween.stopAllByTarget(op);
      op.opacity = 255;
      tween(op).repeatForever(tween(op).to(0.5, { opacity: 110 }).to(0.5, { opacity: 255 })).start();
    }
    this.playEnter([
      this.overHeadG.node,
      this.overTitle.node,
      this.overSub.node,
      this.overScore.node,
      this.overCard,
      this.overBestPill,
      this.overRetryBtn.node,
      this.overHomeBtn.node,
      this.overReviveBtn.node,
    ]);
    this.over.active = true;
  }

  setRematchLabel(text: string): void {
    this.overRetryBtn.label.string = text;
  }
}

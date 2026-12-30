import { EventTouch, Graphics, Label, LabelOutline, Node, Sprite, tween, Tween, UIOpacity, Vec3 } from 'cc';
import type { RunSummary, UpgradeOption } from '../core/index';
import { buttonNode, drawBackdrop, drawButtonBg, drawPanel, graphicsNode, hexColor, labelNode, pillNode, roundRect, setButtonVisual, shade, spriteNode, strokeRound, uiNode } from './kit';
import type { ButtonRefs } from './kit';
import type { Frames } from './frames';
import { COLOR, RARITY_COLOR, RARITY_NAME } from './theme';
import { CARD_RECTS, MENU, OVER, OVER_HOME_RECT, OVER_RETRY_RECT, REROLL_RECT } from './uiLayout';
import type { Rect } from './uiLayout';
import { attachAmbient } from './Ambient';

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

  private menu: Node;
  private menuBest: Label;
  private menuNick: Label;
  private menuServer: Label;
  private menuMuteBtn: ButtonRefs;
  private menuGlowOp: UIOpacity;
  private pick: Node;
  private pickTitle: Label;
  private pickSub: Label;
  private pickWait: Label;
  private slotStrip: Node;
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

    this.menu = this.makeMask('menu', COLOR.accent);
    // 顶部小标签：给标题区一个「游戏名片」的层次
    pillNode(this.menu, 'tag', 310, 44, 'LAST TICK · 肉鸽生存', 20, COLOR.accent, '#0e1a38', COLOR.accent).node.parent!.setPosition(0, 436, 0);
    const title = labelNode('title', this.menu, '末刻', 92, COLOR.text, { bold: true, width: 620 });
    title.node.setPosition(0, 338, 0);
    const outline = title.node.addComponent(LabelOutline);
    outline.color = hexColor('#0a1838');
    outline.width = 5;
    // 霓虹呼吸光：accent 色的标题副本垫在主标题后面，透明度循环呼吸
    const glow = labelNode('titleGlow', this.menu, '末刻', 92, COLOR.accent, { bold: true, width: 620 });
    glow.node.setPosition(0, 338, 0);
    glow.node.setSiblingIndex(title.node.getSiblingIndex());
    this.menuGlowOp = glow.node.addComponent(UIOpacity);
    this.menuGlowOp.opacity = 130;
    tween(this.menuGlowOp).repeatForever(tween(this.menuGlowOp).to(1.2, { opacity: 70 }).to(1.2, { opacity: 150 })).start();
    // 标题下装饰：光晕 + 主亮条 + 两侧细线
    const deco = graphicsNode('deco', this.menu);
    deco.fillColor = hexColor(COLOR.accent, 0.14);
    deco.roundRect(-170, 252, 340, 40, 20);
    deco.fill();
    roundRect(deco, 0, 272, 140, 8, 4, hexColor(COLOR.accent));
    deco.fillColor = hexColor(COLOR.accent, 0.5);
    deco.rect(-290, 271, 130, 2);
    deco.fill();
    deco.rect(160, 271, 130, 2);
    deco.fill();
    const sub = labelNode('sub', this.menu, '活下来，一个人或两个人', 28, COLOR.dim, { width: 600 });
    sub.node.setPosition(0, 220, 0);
    // 最高分胶囊
    this.menuBest = pillNode(this.menu, 'best', 320, 48, '最高分 0', 30, COLOR.gold, '#1a1530', COLOR.goldDeep);
    this.menuBest.node.parent!.setPosition(0, 172, 0);
    // 昵称胶囊 + 换一个
    this.menuNick = pillNode(this.menu, 'nickPill', 300, 50, '幸存者', 24, COLOR.text, '#0f1a38', COLOR.line, false);
    this.menuNick.node.parent!.setPosition(-52, 122, 0);
    buttonNode(this.menu, 'nickReroll', MENU.nickReroll, '换一个', 22, COLOR.panel, COLOR.text, () => hooks.onRerollName(), COLOR.line);

    this.menuButton('soloBtn', MENU.solo, '单人 90 秒', '活满 90 秒即通关', 38, COLOR.accent, '#06101f', () => hooks.onStart());
    this.menuButton('endlessBtn', MENU.endless, '无尽模式', '不限时 · 难度持续爬升', 38, '#ff7a45', '#2a0d04', () => hooks.onStartEndless());
    this.menuButton('duelBtn', MENU.duel, '1v1 决斗', '三局两胜 · 单屏对射', 38, COLOR.danger, '#2a0612', () => hooks.onStartDuel());
    this.menuButton('coopBtn', MENU.coop, '双人联机', '好友房 / 快速匹配 · 倒地救援', 38, COLOR.gold, '#1d1500', () => hooks.onStartCoop());
    buttonNode(this.menu, 'rankBtn', MENU.rank, '排行榜', 30, COLOR.panel, COLOR.text, () => hooks.onRank(), COLOR.line);
    this.menuMuteBtn = buttonNode(this.menu, 'muteBtn', MENU.mute, '音效：开', 28, COLOR.panel, COLOR.text, () => hooks.onToggleMute(), COLOR.line);

    const hint1 = labelNode('hint1', this.menu, '按住屏幕拖动移动，武器自动开火', 24, COLOR.dim, { width: 640 });
    hint1.node.setPosition(0, -356, 0);
    const hint2 = labelNode('hint2', this.menu, '双人合作倒地可救起 · 1v1 决斗先赢 2 回合', 22, COLOR.dim, { width: 660 });
    hint2.node.setPosition(0, -392, 0);
    this.menuServer = pillNode(this.menu, 'serverPill', 540, 44, '', 19, COLOR.dim, '#0d1730', COLOR.line, false);
    this.menuServer.node.parent!.setPosition(0, -440, 0);

    this.pick = this.makeMask('pick', COLOR.accent, 1);
    this.pickTitle = labelNode('pickTitle', this.pick, '升级！', 68, COLOR.text, { bold: true, width: 500 });
    this.pickTitle.node.setPosition(0, 356, 0);
    const pickOutline = this.pickTitle.node.addComponent(LabelOutline);
    pickOutline.color = hexColor('#0a1838');
    pickOutline.width = 4;
    this.pickSub = labelNode('pickSub', this.pick, '', 28, COLOR.dim, { width: 620 });
    this.pickSub.node.setPosition(0, 292, 0);
    this.pickWait = labelNode('pickWait', this.pick, '已选好！\n等待队友选择强化…', 40, COLOR.gold, { bold: true, width: 620, wrap: true, lineHeight: 64 });
    this.pickWait.node.setPosition(0, 40, 0);
    for (let i = 0; i < 3; i++) this.cards.push(this.makeCard(i));

    // 装备槽一览：选卡时能看到自己现在有什么、几级，避免盲选
    this.slotStrip = uiNode('slotStrip', this.pick, 700, 52);
    this.slotStrip.setPosition(0, -348, 0);
    for (let i = 0; i < 10; i++) {
      const n = uiNode('slot' + i, this.slotStrip, 48, 48);
      n.setPosition(-261 + i * 58, 0, 0);
      const g = n.addComponent(Graphics);
      roundRect(g, 0, -3, 48, 48, 13, hexColor(COLOR.shadow, 0.5));
      roundRect(g, 0, 0, 48, 48, 12, hexColor('#0e1a38', 0.98));
      roundRect(g, 0, 10, 40, 20, 8, hexColor(COLOR.gloss, 0.05));
      strokeRound(g, 0, 0, 48, 48, 12, COLOR.line, 2, 0.85);
      const ic = spriteNode('ic', n, null, 38, 38);
      const lv = labelNode('lv', n, '', 16, COLOR.gold, { bold: true, width: 46 });
      lv.node.setPosition(0, -36, 0);
      n.active = false;
      this.slotChips.push({ node: n, icon: ic.getComponent(Sprite)!, lv });
    }

    this.rerollBtn = uiNode('reroll', this.pick, REROLL_RECT.w, REROLL_RECT.h);
    this.rerollBtn.setPosition(REROLL_RECT.x, REROLL_RECT.y, 0);
    const rerollBg = this.rerollBtn.addComponent(Graphics);
    drawButtonBg(rerollBg, REROLL_RECT.w, REROLL_RECT.h, COLOR.panel, COLOR.line, 0.95);
    this.rerollLabel = labelNode('rerollLabel', this.rerollBtn, '', 28, COLOR.text, { bold: true, width: 280 });
    tapScale(this.rerollBtn);
    this.rerollBtn.on(Node.EventType.TOUCH_END, (e: EventTouch) => {
      e.propagationStopped = true;
      this.rerollBtn.setScale(1, 1, 1);
      this.hooks.onReroll();
    });

    this.over = this.makeMask('over', COLOR.gold, 1);
    this.overTitle = labelNode('overTitle', this.over, '', 76, COLOR.text, { bold: true, width: 560 });
    this.overTitle.node.setPosition(0, 366, 0);
    const overOutline = this.overTitle.node.addComponent(LabelOutline);
    overOutline.color = hexColor('#0a1838');
    overOutline.width = 4;
    this.overSub = labelNode('overSub', this.over, '', 28, COLOR.dim, { width: 600 });
    this.overSub.node.setPosition(0, 292, 0);
    this.overScore = labelNode('overScore', this.over, '0', 90, COLOR.text, { bold: true, width: 560 });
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
    this.overBest = labelNode('overBest', this.over, '最高分 0', 24, COLOR.gold, { bold: true, width: 420 });
    this.overBest.node.setPosition(0, -218, 0);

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

  // 主菜单大按钮：主标题 + 副标题两行，比单行按钮更有层次
  private menuButton(name: string, r: Rect, text: string, subText: string, fontSize: number, fillHex: string, textHex: string, onTap: () => void): ButtonRefs {
    const b = buttonNode(this.menu, name, r, text, fontSize, fillHex, textHex, onTap);
    b.label.node.setPosition(0, 12, 0);
    const sub = labelNode('sub', b.node, subText, 19, textHex, { width: r.w - 48 });
    sub.color = hexColor(textHex, 0.78);
    sub.node.setPosition(0, -22, 0);
    // 左侧竖向高光条：给一排模式按钮一个统一的视觉锚点
    const bar = graphicsNode('accentBar', b.node);
    roundRect(bar, -r.w / 2 + 20, 0, 5, r.h - 30, 2.5, hexColor('#ffffff', 0.22));
    return b;
  }

  private makeCard(index: number): CardRefs {
    const r = CARD_RECTS[index];
    const node = uiNode('card' + index, this.pick, r.w, r.h);
    node.setPosition(r.x, r.y, 0);
    const bg = node.addComponent(Graphics);
    const iconNode = spriteNode('icon', node, null, 96, 96);
    iconNode.setPosition(-222, 0, 0);
    const name = labelNode('name', node, '', 34, COLOR.text, { bold: true, width: 300, align: 'left' });
    name.node.setPosition(-10, 52, 0);
    const desc = labelNode('desc', node, '', 22, COLOR.dim, { width: 450, align: 'left' });
    desc.node.setPosition(65, 6, 0);
    // 数值变化单独一行：升级后到底强多少要一眼看见
    const delta = labelNode('delta', node, '', 24, COLOR.gold, { bold: true, width: 450, align: 'left' });
    delta.node.setPosition(65, -30, 0);
    // 搭配提示：和已有装备能凑成融合武器时给一行提示
    const hint = labelNode('hint', node, '', 20, COLOR.accent, { width: 450, align: 'left' });
    hint.node.setPosition(65, -62, 0);
    const lv = labelNode('lv', node, '', 26, COLOR.text, { bold: true, width: 116, align: 'right' });
    lv.node.setPosition(232, 44, 0);
    const tag = labelNode('tag', node, '', 22, COLOR.dim, { width: 116, align: 'right' });
    tag.node.setPosition(232, 8, 0);

    tapScale(node);
    node.on(Node.EventType.TOUCH_END, (e: EventTouch) => {
      e.propagationStopped = true;
      node.setScale(1, 1, 1);
      this.hooks.onPick(index);
    });

    return { node, bg, icon: iconNode.getComponent(Sprite)!, name, lv, tag, desc, delta, hint };
  }

  hideAll(): void {
    this.menu.active = false;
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
    this.menuBest.string = '最高分 ' + best;
    this.menuNick.string = name;
    this.menuMuteBtn.label.string = muted ? '音效：关' : '音效：开';
    setButtonVisual(this.menuMuteBtn, muted ? '#182036' : COLOR.panel, muted ? COLOR.dim : COLOR.text, COLOR.line);
    this.menuServer.string = serverText;
  }

  showMenu(best: number, name = '', muted = false, serverText = ''): void {
    this.hideAll();
    this.refreshMenuChrome(best, name, muted, serverText);
    this.playEnter(this.menu.children.slice());
    this.menu.active = true;
  }

  get showingMenu(): boolean {
    return this.menu.active;
  }

  showPick(choices: UpgradeOption[], level: number, rerolls: number, subText?: string, slots: PickSlotView[] = [], maxSlots = 10): void {
    this.hideAll();
    this.pickTitle.string = '升级！';
    const count = slots.length
      ? ' · 装备 ' + slots.length + '/' + maxSlots + (slots.length >= maxSlots ? ' 已满' : '')
      : '';
    this.pickSub.string = (subText ?? ('Lv.' + level + ' · 选择一项强化')) + count;
    this.pickWait.node.active = false;
    const showReroll = rerolls > 0 && choices.length > 0;
    this.rerollBtn.active = showReroll;
    this.rerollLabel.string = '重置选项 (' + rerolls + ')';
    // 槽位少时按实际数量居中，不然 6 个会贴在左边
    const gap = 58;
    const x0 = slots.length > 1 ? -((slots.length - 1) * gap) / 2 : 0;
    for (let i = 0; i < this.slotChips.length; i++) {
      const chip = this.slotChips[i];
      const v = slots[i];
      chip.node.active = !!v;
      if (!v) continue;
      chip.node.setPosition(x0 + i * gap, 0, 0);
      chip.icon.spriteFrame = this.frames[v.icon] ?? null;
      chip.lv.string = v.lv > 0 ? String(v.lv) : '';
      chip.lv.color = hexColor(v.kind === 'fusion' ? COLOR.gold : COLOR.dim);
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
        c.tag.string = '合成';
      } else if (opt.kind === 'deal') {
        c.lv.string = '取舍';
        c.tag.string = '代价';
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
      if (opt.kind === 'fusion') roundRect(g, 0, 0, 640, 192, 32, hexColor(COLOR.gold, 0.13));
      else if (opt.kind === 'deal') roundRect(g, 0, 0, 640, 192, 32, hexColor(COLOR.danger, 0.12));
      // 投影 + 竖直渐变底
      roundRect(g, 0, -8, 624, 176, 28, hexColor(COLOR.shadow, 0.55));
      roundRect(g, 0, 0, 620, 172, 24, hexColor(COLOR.cardBot, 0.98));
      for (let k = 5; k >= 1; k--) {
        const bh = (172 * k) / 5;
        roundRect(g, 0, -86 + bh / 2, 620, bh, 24, hexColor(shade(COLOR.cardTop, 0.05), 0.18));
      }
      // 稀有度光带 + 左色条 + 描边
      g.fillColor = hexColor(rar, 0.13);
      g.circle(-300, 0, 90);
      g.fill();
      roundRect(g, -296, 0, 12, 128, 6, hexColor(rar));
      strokeRound(g, 0, 0, 620, 172, 24, rar, 3, 0.95);
      // 图标底盘：深色圆 + 稀有度环 + 内高光
      g.fillColor = hexColor('#0a1430', 0.95);
      g.circle(-222, 0, 58);
      g.fill();
      strokeRound(g, -222, 0, 116, 116, 58, rar, 3, 0.9);
      strokeRound(g, -222, 0, 100, 100, 50, COLOR.gloss, 1, 0.08);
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
    // 决斗不计分，只显示说明文字，不显示“最高分”
    this.overBest.string = duel && extra.rankText ? extra.rankText : '最高分 ' + best + (extra.rankText ? '   ·   ' + extra.rankText : '');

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
      this.overTitle.node,
      this.overSub.node,
      this.overScore.node,
      this.overCard,
      this.overBest.node,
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

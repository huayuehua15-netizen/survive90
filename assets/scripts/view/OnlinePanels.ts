import { Graphics, Label, Node } from 'cc';
import type { RankEntry, RankTab, RoomInfo } from '../net/protocol';
import { buttonNode, drawBackdrop, drawButtonBg, drawPanel, fillStrokeChamfer, graphicsNode, hexColor, labelNode, roundRect, setButtonVisual, shade, strokeRound, uiNode } from './kit';
import type { ButtonRefs } from './kit';
import { COLOR } from './theme';
import { JOIN, JOIN_BOX_X, KEYPAD_KEYS, RANK, ROOM, ROOM_CARDS } from './uiLayout';
import type { Frames } from './frames';
import { attachAmbient } from './Ambient';

export interface OnlinePanelHooks {
  onCreateRoom: (endless: boolean) => void;
  onStartDuelSolo: () => void;   // 决斗面板里的人机练习（本地离线对 AI）
  onOpenJoin: () => void;
  onQuickMatch: () => void;
  onInvite: () => void;
  onCopyCode: () => void;
  onToggleReady: () => void;
  onRoomBack: () => void;     // 在房内 = 离开房间回联机面板；不在房 = 返回主菜单
  onKeypad: (kind: 'digit' | 'clear' | 'back', digit?: string) => void;
  onJoinSubmit: () => void;
  onJoinBack: () => void;
  onRankTab: (tab: RankTab) => void;
  onRankRefresh: () => void;
  onRankBack: () => void;
}

interface RoomCardRefs {
  bg: Graphics;
  title: Label;
  state: Label;
  hint: Label;
  badge: Graphics;
  w: number;
  h: number;
}

export type OnlineView = 'none' | 'room' | 'join' | 'rank';

// 小工具：绘制统一风格的深色次按钮（带细描边与按压反馈）
function darkBtn(parent: Node, name: string, r: { x: number; y: number; w: number; h: number }, text: string, fontSize: number, onTap: () => void, accent = false, solidFill = false): ButtonRefs {
  const b = buttonNode(parent, name, r, text, fontSize, solidFill ? (accent ? COLOR.accent : '#0f1d3a') : (accent ? '#122944' : '#101c37'), solidFill ? '#06101f' : (accent ? '#d6f4ff' : COLOR.text), onTap, accent ? COLOR.accent : COLOR.lineSoft);
  return b;
}

export class OnlinePanels {
  readonly root: Node;
  private visW: number;
  private visH: number;
  private hooks: OnlinePanelHooks;
  private frames: Frames;

  private roomRoot: Node;
  private roomIdle: Node;
  private roomLobby: Node;
  private roomTitle: Label;
  private roomTag: Label;
  private roomShellG: Graphics;
  private createBtn: ButtonRefs;
  private endlessBtn: ButtonRefs;
  private quickBtn: ButtonRefs;
  private joinEntryBtn: ButtonRefs;
  private roomTip1: Label;
  private roomTip2: Label;
  private duelHubNow = false;
  private roomStatus: Label;
  private roomCode: Label;
  private roomCodeHint: Label;
  private roomReadyBtn: ButtonRefs;
  private roomBackBtn: ButtonRefs;
  private roomInviteBtn: ButtonRefs;
  private roomCopyBtn: ButtonRefs;
  private roomCards: RoomCardRefs[] = [];
  private roomWaitHint: Label;

  private joinRoot: Node;
  private joinBoxes: { bg: Graphics; label: Label }[] = [];
  private joinSubmitBtn: ButtonRefs;

  private rankRoot: Node;
  private rankStatus: Label;
  private rankTabs: Record<RankTab, ButtonRefs>;
  private rankRows: { root: Node; bg: Graphics; rank: Label; name: Label; tag: Label; score: Label; medal: Graphics }[] = [];
  private rankTab: RankTab = 'all';

  constructor(parent: Node, visW: number, visH: number, hooks: OnlinePanelHooks, frames: Frames) {
    this.visW = visW;
    this.visH = visH;
    this.hooks = hooks;
    this.frames = frames;
    this.root = uiNode('onlinePanels', parent);

    // ================= 联机大厅 / 房间 =================
    this.roomRoot = this.makeMask('room');

    // 主外壳：一张大深色科技面板收口所有内容，不再元素散落裸漂
    const roomShell = uiNode('roomShell', this.roomRoot, 652, 792);
    roomShell.setPosition(0, -16, 0);
    this.roomShellG = roomShell.addComponent(Graphics);

    this.roomTitle = labelNode('roomTitle', this.roomRoot, '双人联机', 46, COLOR.text, { bold: true, width: 560 });
    this.roomTitle.node.setPosition(0, 322, 0);
    this.roomTag = labelNode('roomTag', this.roomRoot, 'CO-OP SURVIVAL', 18, COLOR.accent, { width: 560 });
    this.roomTag.node.setPosition(0, 278, 0);
    this.roomStatus = labelNode('roomStatus', this.roomRoot, '', 22, COLOR.accent, { width: 560 });
    this.roomStatus.node.setPosition(0, 234, 0);

    // 未进房：模式选择（深色面板卡 + 主色仅用于最核心动作）
    this.roomIdle = uiNode('roomIdle', this.roomRoot);
    const idleBg = graphicsNode('idleGroupBg', this.roomIdle);
    roundRect(idleBg, 0, -68, 588, 480, 26, hexColor('#09152c', 0.62), hexColor(COLOR.line, 0.55), 1.8);

    this.createBtn = darkBtn(this.roomIdle, 'createBtn', ROOM.create, '创建好友房 · 90 秒', 32, () => hooks.onCreateRoom(false), true, true);
    const createSub = labelNode('createSub', this.createBtn.node, '4 位房间码邀请好友 · 倒地互救', 19, '#123049', { width: 420 });
    createSub.node.setPosition(0, -22, 0);
    this.createBtn.label.node.setPosition(0, 14, 0);

    this.quickBtn = darkBtn(this.roomIdle, 'quickBtn', ROOM.quick, '快速匹配', 30, () => hooks.onQuickMatch(), true, false);
    this.endlessBtn = darkBtn(this.roomIdle, 'endlessBtn', ROOM.createEndless, '创建无尽房 · 不限时', 27, () => (this.duelHubNow ? hooks.onStartDuelSolo() : hooks.onCreateRoom(true)), false, false);

    this.joinEntryBtn = darkBtn(this.roomIdle, 'joinBtn', ROOM.join, '输入房间码加入', 27, () => hooks.onOpenJoin(), false, false);

    this.roomTip1 = labelNode('roomTip1', this.roomIdle, '好友房把 4 位房号发给搭档，两人准备后开局', 20, COLOR.dim, { width: 540 });
    this.roomTip1.node.setPosition(0, -256, 0);
    this.roomTip2 = labelNode('roomTip2', this.roomIdle, '快速匹配两人到齐自动开局 · 无需等待', 20, COLOR.accent, { width: 540 });
    this.roomTip2.node.setPosition(0, -288, 0);

    // 进房后：房间卡 + 席位卡
    this.roomLobby = uiNode('roomLobby', this.roomRoot);
    const codeCard = graphicsNode('codeCard', this.roomLobby);
    roundRect(codeCard, 0, 230, 588, 136, 24, hexColor('#0a1730', 0.92), hexColor(COLOR.gold, 0.38), 2);
    roundRect(codeCard, 0, 294, 200, 3, 1.5, hexColor(COLOR.gold, 0.9));
    this.roomCode = labelNode('roomCode', this.roomLobby, '房间码 ----', 46, COLOR.gold, { bold: true, width: 540 });
    this.roomCode.node.setPosition(0, 242, 0);
    this.roomCodeHint = labelNode('codeHint', this.roomLobby, '', 19, COLOR.dim, { width: 520 });
    this.roomCodeHint.node.setPosition(0, 202, 0);

    this.roomInviteBtn = darkBtn(this.roomLobby, 'inviteBtn', ROOM.invite, '邀请好友', 26, () => hooks.onInvite(), true, false);
    this.roomCopyBtn = darkBtn(this.roomLobby, 'copyBtn', ROOM.copyCode, '复制房号', 26, () => hooks.onCopyCode(), false, false);

    for (let i = 0; i < 2; i++) this.roomCards.push(this.makeRoomCard(i));

    this.roomReadyBtn = darkBtn(this.roomLobby, 'readyBtn', ROOM.ready, '准备', 34, () => hooks.onToggleReady(), true, true);
    this.roomWaitHint = labelNode('roomWaitHint', this.roomLobby, '', 21, COLOR.dim, { width: 560 });
    this.roomWaitHint.node.setPosition(0, -262, 0);

    // 底部返回按钮：统一深色细框（离开房间不抢主色）
    this.roomBackBtn = darkBtn(this.roomRoot, 'roomBackBtn', ROOM.back, '返回主页', 28, () => hooks.onRoomBack(), false, false);

    // ================= 房间码键盘 =================
    this.joinRoot = this.makeMask('join');
    const joinShell = graphicsNode('joinShell', this.joinRoot);
    roundRect(joinShell, 0, 20, 636, 960, 30, hexColor('#09152c', 0.94), hexColor(COLOR.line, 0.8), 2);
    labelNode('joinTitle', this.joinRoot, '输入房间码', 48, COLOR.text, { bold: true, width: 560 }).node.setPosition(0, 414, 0);
    labelNode('joinSub', this.joinRoot, '输入好友分享的 4 位数字房间码', 23, COLOR.dim, { width: 560 }).node.setPosition(0, 362, 0);
    for (let i = 0; i < 4; i++) {
      const node = uiNode('digitBox' + i, this.joinRoot, 76, 92);
      node.setPosition(JOIN_BOX_X[i], 238, 0);
      const bg = node.addComponent(Graphics);
      const label = labelNode('digit' + i, node, '', 48, COLOR.text, { bold: true, width: 70 });
      this.joinBoxes.push({ bg, label });
    }
    for (const k of KEYPAD_KEYS) {
      const isDigit = k.kind === 'digit';
      darkBtn(this.joinRoot, 'key_' + k.label, k.rect, k.label, isDigit ? 36 : 24, () => hooks.onKeypad(k.kind, k.digit), false, false);
    }
    this.joinSubmitBtn = darkBtn(this.joinRoot, 'joinSubmit', JOIN.submit, '加入房间', 32, () => hooks.onJoinSubmit(), true, true);
    this.roomBackStyleBottom(this.joinRoot, JOIN.back, '返回', () => hooks.onJoinBack());

    // ================= 排行榜 =================
    this.rankRoot = this.makeMask('rank');
    labelNode('rankEyebrow', this.rankRoot, 'LEADERBOARD', 18, COLOR.gold, { width: 500 }).node.setPosition(0, 462, 0);
    labelNode('rankTitle', this.rankRoot, '排行榜', 50, COLOR.text, { bold: true, width: 500 }).node.setPosition(0, 416, 0);

    // 三段式切换底板（segmented control，不再三个散按钮）
    const tabBar = graphicsNode('tabBarBg', this.rankRoot);
    roundRect(tabBar, 0, 324, 568, 76, 22, hexColor('#09142a', 0.96), hexColor(COLOR.line, 0.75), 2);
    const tabAll = darkBtn(this.rankRoot, 'tabAll', RANK.tabAll, '总榜', 26, () => hooks.onRankTab('all'));
    const tabWeek = darkBtn(this.rankRoot, 'tabWeek', RANK.tabWeek, '周榜', 26, () => hooks.onRankTab('week'));
    const tabCoop = darkBtn(this.rankRoot, 'tabCoop', RANK.tabCoop, '双人榜', 26, () => hooks.onRankTab('coop'));
    this.rankTabs = { all: tabAll, week: tabWeek, coop: tabCoop };

    this.rankStatus = labelNode('rankStatus', this.rankRoot, '', 21, COLOR.dim, { width: 600 });
    this.rankStatus.node.setPosition(0, 264, 0);

    // 主列表底板（空数据时也有一块干净的容器）
    const listFrame = graphicsNode('rankListFrame', this.rankRoot);
    roundRect(listFrame, 0, -69, 656, 642, 26, hexColor('#081226', 0.86), hexColor(COLOR.line, 0.65), 2);
    labelNode('colRank', this.rankRoot, '名次', 17, COLOR.dim, { width: 70 }).node.setPosition(-272, 232, 0);
    labelNode('colName', this.rankRoot, '玩家', 17, COLOR.dim, { width: 200, align: 'left' }).node.setPosition(-140, 232, 0);
    labelNode('colTag', this.rankRoot, '战绩', 17, COLOR.dim, { width: 90 }).node.setPosition(164, 232, 0);
    labelNode('colScore', this.rankRoot, '分数', 17, COLOR.dim, { width: 110, align: 'right' }).node.setPosition(242, 232, 0);

    for (let i = 0; i < RANK.rowCount; i++) {
      const row = uiNode('rankRow' + i, this.rankRoot, RANK.rowW, RANK.rowH);
      row.setPosition(RANK.rowX, RANK.rowY(i), 0);
      const bg = row.addComponent(Graphics);
      const medal = graphicsNode('medal', row);
      medal.node.setPosition(-282, 0, 0);
      const rank = labelNode('rank', row, '', 24, COLOR.dim, { bold: true, width: 56 });
      rank.node.setPosition(-282, 0, 0);
      const name = labelNode('name', row, '', 25, COLOR.text, { bold: true, width: 310, align: 'left' });
      name.node.setPosition(-44, 0, 0);
      const tag = labelNode('tag', row, '', 20, COLOR.dim, { width: 90 });
      tag.node.setPosition(164, 0, 0);
      const score = labelNode('score', row, '', 27, COLOR.gold, { bold: true, width: 126, align: 'right' });
      score.node.setPosition(238, 0, 0);
      this.rankRows.push({ root: row, bg, rank, name, tag, score, medal });
    }

    darkBtn(this.rankRoot, 'rankRefresh', RANK.refresh, '刷新榜单', 26, () => hooks.onRankRefresh(), true, false);
    this.roomBackStyleBottom(this.rankRoot, RANK.back, '返回', () => hooks.onRankBack());
    labelNode('rankFoot', this.rankRoot, '分数由联机服务器结算保存 · 双人合作与无尽分开记录', 19, COLOR.dim, { width: 640 }).node.setPosition(0, -404, 0);

    this.hideAll();
  }

  private roomBackStyleBottom(parent: Node, r: { x: number; y: number; w: number; h: number }, text: string, cb: () => void): void {
    darkBtn(parent, 'back_' + text, r, text, 26, cb, false, false);
  }

  private makeMask(name: string): Node {
    const node = uiNode(name, this.root);
    const g = node.addComponent(Graphics);
    drawBackdrop(g, this.visW, this.visH, COLOR.accent, 0.94);
    attachAmbient(node, this.visW, this.visH, this.frames.glow ?? null, name.length * 17 + 3);
    node.active = false;
    return node;
  }

  private makeRoomCard(i: number): RoomCardRefs {
    const r = ROOM_CARDS[i];
    const node = uiNode('playerCard' + i, this.roomLobby, r.w, r.h);
    node.setPosition(r.x, r.y, 0);
    const bg = node.addComponent(Graphics);
    const badge = graphicsNode('badge', node);
    badge.node.setPosition(0, 48, 0);
    const title = labelNode('cardTitle', node, '', 27, COLOR.text, { bold: true, width: r.w - 20 });
    title.node.setPosition(0, 8, 0);
    const state = labelNode('cardState', node, '', 23, COLOR.gold, { bold: true, width: r.w - 24 });
    state.node.setPosition(0, -30, 0);
    const hint = labelNode('cardHint', node, '', 18, COLOR.dim, { width: r.w - 16 });
    hint.node.setPosition(0, -60, 0);
    return { bg, title, state, hint, badge, w: r.w, h: r.h };
  }

  hideAll(): void {
    this.roomRoot.active = false;
    this.joinRoot.active = false;
    this.rankRoot.active = false;
  }

  get current(): OnlineView {
    if (this.roomRoot.active) return 'room';
    if (this.joinRoot.active) return 'join';
    if (this.rankRoot.active) return 'rank';
    return 'none';
  }

  showRoom(room: RoomInfo | null, connText: string, ready: boolean, duelHub = false): void {
    this.hideAll();
    const duel = duelHub || !!room?.duel;
    const endless = !!room?.endless;
    this.duelHubNow = duel;
    const accent = duel ? COLOR.danger : COLOR.accent;
    // 主外壳每帧按当前模式重绘（决斗/无尽/合作配色不同）
    this.roomShellG.clear();
    drawPanel(this.roomShellG, 652, 792, { r: 34, alpha: 0.92, accent });

    this.roomTitle.string = duel ? '1v1 决斗' : endless ? '双人无尽' : '双人联机';
    this.roomTag.string = duel ? '1v1 DUEL · BEST OF 3' : endless ? 'CO-OP ENDLESS' : 'CO-OP SURVIVAL';
    this.roomTag.color = hexColor(accent);
    this.roomStatus.string = connText;
    const badConn = connText.includes('失败') || connText.includes('未连接') || connText.includes('中断') || connText.includes('离线');
    this.roomStatus.color = hexColor(badConn ? COLOR.gold : COLOR.accent);

    const inRoom = !!room;
    this.roomIdle.active = !inRoom;
    this.roomLobby.active = inRoom;
    this.roomBackBtn.label.string = inRoom ? '离开房间' : '返回主页';
    setButtonVisual(this.roomBackBtn, '#101c37', COLOR.text, COLOR.lineSoft);

    // 大厅模式入口文案与配色收敛：主色只给「创建/开始」
    this.createBtn.label.string = duel ? '创建决斗房 · 三局两胜' : '创建好友房 · 90 秒';
    setButtonVisual(this.createBtn, accent, '#06101f', accent);
    this.endlessBtn.label.string = duel ? '人机练习 · 对战 AI' : '创建无尽房 · 不限时';
    setButtonVisual(this.endlessBtn, '#101c37', COLOR.text, duel ? COLOR.danger : COLOR.lineSoft);
    this.quickBtn.label.string = duel ? '快速匹配 · 决斗' : '快速匹配 · 90 秒';
    setButtonVisual(this.quickBtn, '#122944', '#d6f4ff', COLOR.accent);
    this.roomTip1.string = duel ? '把 4 位房号发给对手，双方准备后开局' : '好友房把 4 位房号发给搭档，两人准备后开局';
    this.roomTip2.string = duel ? '三局两胜 · 每回合 45 秒 · 先赢 2 回合获胜' : '快速匹配两人到齐自动开局 · 无尽房不限时';

    if (room) {
      const isMatch = room.isPublic;
      // 房间码主标题（匹配房不强调房号）
      this.roomCode.string = isMatch ? (duel ? '快速匹配 · 决斗' : '快速匹配 · 双人合作') : '房号  ' + room.code;
      this.roomCode.color = hexColor(isMatch ? accent : COLOR.gold);
      this.roomCodeHint.string = isMatch ? '匹配房间 · 两人到齐自动开始' : (duel ? '把房号发给对手 · 三局两胜' : endless ? '无尽合作 · 成绩仅本地记录' : '把房号发给搭档 · 90 秒合作');

      // 匹配房不显示「邀请好友 / 复制房号」（匹配到陌生人后拉好友无意义，且避免误导）
      this.roomInviteBtn.node.active = !isMatch;
      this.roomCopyBtn.node.active = !isMatch;
      this.roomReadyBtn.node.active = !isMatch;
      this.roomWaitHint.node.setPosition(0, isMatch ? ROOM.ready.y : -262, 0);

      for (let i = 0; i < 2; i++) {
        const p = room.players[i];
        const c = this.roomCards[i];
        const g = c.bg;
        g.clear();
        c.badge.clear();
        const slotCol = i === 0 ? COLOR.accent : '#ffd166';
        roundRect(g, 0, -5, c.w, c.h, 22, hexColor('#030915', 0.55));
        roundRect(g, 0, 0, c.w, c.h, 20, hexColor(p ? '#10213f' : '#0a1429', 0.96), hexColor(p ? slotCol : COLOR.line, p ? 0.7 : 0.5), 2);

        // 顶部身份徽章胶囊：P1 / P2 / 我
        roundRect(c.badge, 0, 0, 58, 26, 13, hexColor(p ? slotCol : COLOR.line, p ? 0.22 : 0.4));
        if (!c.badge.node.getChildByName('tag')) {
          labelNode('tag', c.badge.node, '', 16, p ? slotCol : COLOR.dim, { bold: true, width: 56 });
        }
        const tagLb = c.badge.node.getChildByName('tag')!.getComponent(Label)!;
        tagLb.string = i === 0 ? 'P1' : 'P2';
        tagLb.color = hexColor(p ? slotCol : COLOR.dim);

        if (!p) {
          c.title.string = '等待加入…';
          c.title.color = hexColor(COLOR.dim);
          c.state.string = '空席位';
          c.state.color = hexColor(COLOR.dim);
          c.hint.string = duel ? '等对手进场' : (isMatch ? '正在匹配对手…' : '分享房号给好友');
          continue;
        }
        c.title.string = (p.slot === room.you ? '我 · ' : '') + p.name;
        c.title.color = hexColor(p.slot === room.you ? COLOR.accent : COLOR.text);

        if (isMatch) {
          // 匹配房两人都是自动准备、等人到齐开局，文案如实说明
          const other = p.slot !== room.you;
          c.state.string = p.connected ? (other ? '已就位' : '匹配中') : '连接中断…';
          c.state.color = hexColor(p.connected ? COLOR.good : COLOR.gold);
          c.hint.string = other ? '对手已连接，即将开局' : '正在寻找另一位玩家…';
        } else {
          const stateText = p.ready ? '已准备' : p.connected ? '未准备' : '连接中断';
          c.state.string = stateText;
          c.state.color = hexColor(p.ready ? COLOR.good : p.connected ? COLOR.gold : COLOR.danger);
          c.hint.string = p.bot ? '电脑搭档' : p.ai ? 'AI 托管中' : p.connected ? (duel ? '对手席' : (i === 0 ? '先手 · 脉冲' : '搭档 · 金衣')) : '60 秒内可重连';
        }
      }

      this.roomReadyBtn.label.string = ready ? '取消准备' : '准备';
      setButtonVisual(this.roomReadyBtn, ready ? '#173b2c' : accent, ready ? COLOR.good : '#06101f', ready ? COLOR.good : accent);

      const p2 = room.players.find(p => p && p.slot !== room.you);
      if (isMatch) {
        this.roomWaitHint.string = p2 ? '对手已就位，即将进入战场…' : '正在匹配玩家 · 两人到齐自动开局';
      } else if (!p2) {
        this.roomWaitHint.string = duel ? '把房号发给对手，对手加入后开局' : '把房号发给好友，好友加入后一起准备';
      } else {
        this.roomWaitHint.string = duel ? '双方点击「准备」后开始决斗' : '两人都点「准备」后自动开局';
      }
    }
    this.roomRoot.active = true;
  }

  showJoin(digits: string): void {
    this.hideAll();
    for (let i = 0; i < 4; i++) {
      const b = this.joinBoxes[i];
      const activeCursor = i === digits.length;
      b.bg.clear();
      if (activeCursor) roundRect(b.bg, 0, 0, 88, 104, 20, hexColor(COLOR.accent, 0.13));
      fillStrokeChamfer(b.bg, 0, 0, 82, 96, 14, hexColor('#0e1c38', 0.97), hexColor(activeCursor ? COLOR.accent : COLOR.lineSoft, activeCursor ? 1 : 0.7), activeCursor ? 3 : 2);
      b.label.string = digits[i] ?? '';
    }
    const full = digits.length === 4;
    setButtonVisual(this.joinSubmitBtn, full ? COLOR.accent : '#1a2848', full ? '#06101f' : COLOR.dim, full ? COLOR.accent : COLOR.lineSoft);
    this.joinRoot.active = true;
  }

  showRank(tab: RankTab, entries: RankEntry[] | null, statusText: string): void {
    this.hideAll();
    this.rankTab = tab;
    const tabs: RankTab[] = ['all', 'week', 'coop'];
    for (const t of tabs) {
      const active = t === tab;
      const b = this.rankTabs[t];
      if (active) drawButtonBg(b.bg, b.w, b.h, COLOR.accent);
      else drawButtonBg(b.bg, b.w, b.h, '#12203e', COLOR.line, 0.6);
      b.label.color = hexColor(active ? '#06101f' : COLOR.text);
    }
    this.rankStatus.string = statusText;
    const list = entries ?? [];
    const MEDAL_COL = ['#ffd166', '#c9d6f2', '#e6a878'];
    for (let i = 0; i < this.rankRows.length; i++) {
      const r = this.rankRows[i];
      const e = list[i];
      r.root.active = !!e;
      if (!e) continue;
      const top3 = i < 3;
      const col = top3 ? MEDAL_COL[i] : COLOR.line;
      const fill = i === 0 ? '#1c2442' : top3 ? '#111f3d' : '#0d1830';
      r.bg.clear();
      roundRect(r.bg, 0, 0, RANK.rowW, RANK.rowH, 14, hexColor(fill, 0.95), hexColor(col, top3 ? 0.75 : 0.45), i === 0 ? 2.2 : 1.5);

      // 名次徽章：前三名实心奖牌圆牌，其余纯文字
      const m = r.medal;
      m.clear();
      if (top3) {
        m.fillColor = hexColor(col);
        m.circle(0, 0, 17);
        m.fill();
      }
      r.rank.string = String(i + 1);
      r.rank.color = hexColor(top3 ? '#121a30' : COLOR.dim);
      r.name.string = e.name;
      r.tag.string = e.mode === 'coop' ? '双人' : e.victory ? '通关' : `${Math.floor(e.time)}s`;
      r.tag.color = hexColor(e.mode === 'coop' ? '#ffd166' : e.victory ? COLOR.good : COLOR.dim);
      r.score.string = String(e.score);
    }
    this.rankRoot.active = true;
  }
}

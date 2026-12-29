import { Graphics, Label, Node } from 'cc';
import type { RankEntry, RankTab, RoomInfo } from '../net/protocol';
import { buttonNode, drawBackdrop, drawButtonBg, hexColor, labelNode, roundRect, setButtonVisual, shade, strokeRound, uiNode } from './kit';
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
  w: number;
  h: number;
}

export type OnlineView = 'none' | 'room' | 'join' | 'rank';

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
  private createBtn: ButtonRefs;
  private endlessBtn: ButtonRefs;
  private quickBtn: ButtonRefs;
  private roomTip1: Label;
  private roomTip2: Label;
  // 当前房间面板是不是 1v1 决斗入口（复用“无尽房”按钮位做人机练习）
  private duelHubNow = false;
  private roomStatus: Label;
  private roomCode: Label;
  private roomReadyBtn: ButtonRefs;
  private roomBackBtn: ButtonRefs;
  private roomCards: RoomCardRefs[] = [];
  private roomWaitHint: Label;

  private joinRoot: Node;
  private joinBoxes: { bg: Graphics; label: Label }[] = [];
  private joinSubmitBtn: ButtonRefs;

  private rankRoot: Node;
  private rankStatus: Label;
  private rankTabs: Record<RankTab, ButtonRefs>;
  private rankRows: { root: Node; bg: Graphics; rank: Label; name: Label; tag: Label; score: Label }[] = [];
  private rankTab: RankTab = 'all';

  constructor(parent: Node, visW: number, visH: number, hooks: OnlinePanelHooks, frames: Frames) {
    this.visW = visW;
    this.visH = visH;
    this.hooks = hooks;
    this.frames = frames;
    this.root = uiNode('onlinePanels', parent);

    // ---- 联机大厅 ----
    this.roomRoot = this.makeMask('room');
    this.roomTitle = labelNode('roomTitle', this.roomRoot, '双人联机', 56, COLOR.text, { bold: true, width: 600 });
    this.roomTitle.node.setPosition(0, 404, 0);
    this.roomStatus = labelNode('roomStatus', this.roomRoot, '', 24, COLOR.accent, { width: 660 });
    this.roomStatus.node.setPosition(0, 344, 0);

    this.roomIdle = uiNode('roomIdle', this.roomRoot);
    this.createBtn = buttonNode(this.roomIdle, 'createBtn', ROOM.create, '创建好友房 · 90 秒', 36, COLOR.accent, '#06101f', () => hooks.onCreateRoom(false));
    this.endlessBtn = buttonNode(this.roomIdle, 'endlessBtn', ROOM.createEndless, '创建无尽房 · 不限时', 30, '#ff7a45', '#2a0d04', () => (this.duelHubNow ? hooks.onStartDuelSolo() : hooks.onCreateRoom(true)));
    buttonNode(this.roomIdle, 'joinBtn', ROOM.join, '输入房间码加入', 34, COLOR.panel, COLOR.text, () => hooks.onOpenJoin(), COLOR.accent);
    this.quickBtn = buttonNode(this.roomIdle, 'quickBtn', ROOM.quick, '快速匹配（90 秒房）', 34, COLOR.gold, '#1d1500', () => hooks.onQuickMatch());
    this.roomTip1 = labelNode('roomTip1', this.roomIdle, '好友房：把 4 位房间码发给好友，两人都点「准备」开局', 22, COLOR.dim, { width: 680 });
    this.roomTip1.node.setPosition(0, -160, 0);
    this.roomTip2 = labelNode('roomTip2', this.roomIdle, '无尽房：不限时，难度持续爬升；成绩只记本地', 22, COLOR.dim, { width: 680 });
    this.roomTip2.node.setPosition(0, -196, 0);

    this.roomLobby = uiNode('roomLobby', this.roomRoot);
    this.roomCode = labelNode('roomCode', this.roomLobby, '房间码 ----', 48, COLOR.gold, { bold: true, width: 600 });
    this.roomCode.node.setPosition(0, 262, 0);
    buttonNode(this.roomLobby, 'inviteBtn', ROOM.invite, '邀请好友', 28, COLOR.gold, '#1d1500', () => hooks.onInvite());
    buttonNode(this.roomLobby, 'copyBtn', ROOM.copyCode, '复制房号', 28, COLOR.panel, COLOR.text, () => hooks.onCopyCode(), COLOR.line);

    for (let i = 0; i < 2; i++) this.roomCards.push(this.makeRoomCard(i));

    this.roomReadyBtn = buttonNode(this.roomLobby, 'readyBtn', ROOM.ready, '准备', 38, COLOR.accent, '#06101f', () => hooks.onToggleReady());
    this.roomWaitHint = labelNode('roomWaitHint', this.roomLobby, '两人都准备后自动开局', 22, COLOR.dim, { width: 620 });
    this.roomWaitHint.node.setPosition(0, -194, 0);

    this.roomBackBtn = buttonNode(this.roomRoot, 'roomBackBtn', ROOM.back, '返回主页', 30, COLOR.panel, COLOR.text, () => hooks.onRoomBack(), COLOR.line);

    // ---- 房间码键盘 ----
    this.joinRoot = this.makeMask('join');
    labelNode('joinTitle', this.joinRoot, '输入房间码', 52, COLOR.text, { bold: true, width: 600 }).node.setPosition(0, 392, 0);
    labelNode('joinSub', this.joinRoot, '输入好友分享的 4 位数字房间码', 24, COLOR.dim, { width: 600 }).node.setPosition(0, 332, 0);
    for (let i = 0; i < 4; i++) {
      const node = uiNode('digitBox' + i, this.joinRoot, 76, 92);
      node.setPosition(JOIN_BOX_X[i], 238, 0);
      const bg = node.addComponent(Graphics);
      const label = labelNode('digit' + i, node, '', 48, COLOR.text, { bold: true, width: 70 });
      this.joinBoxes.push({ bg, label });
    }
    for (const k of KEYPAD_KEYS) {
      const fill = k.kind === 'digit' ? COLOR.panel : '#18233f';
      buttonNode(this.joinRoot, 'key_' + k.label, k.rect, k.label, k.kind === 'digit' ? 38 : 25, fill, COLOR.text, () => hooks.onKeypad(k.kind, k.digit), COLOR.line);
    }
    this.joinSubmitBtn = buttonNode(this.joinRoot, 'joinSubmit', JOIN.submit, '加入房间', 34, COLOR.accent, '#06101f', () => hooks.onJoinSubmit());
    buttonNode(this.joinRoot, 'joinBack', JOIN.back, '返回', 28, COLOR.panel, COLOR.text, () => hooks.onJoinBack(), COLOR.line);

    // ---- 排行榜 ----
    this.rankRoot = this.makeMask('rank');
    labelNode('rankTitle', this.rankRoot, '排行榜', 56, COLOR.text, { bold: true, width: 500 }).node.setPosition(0, 406, 0);
    const tabAll = buttonNode(this.rankRoot, 'tabAll', RANK.tabAll, '总榜', 28, COLOR.panel, COLOR.text, () => hooks.onRankTab('all'), COLOR.line);
    const tabWeek = buttonNode(this.rankRoot, 'tabWeek', RANK.tabWeek, '周榜', 28, COLOR.panel, COLOR.text, () => hooks.onRankTab('week'), COLOR.line);
    const tabCoop = buttonNode(this.rankRoot, 'tabCoop', RANK.tabCoop, '双人榜', 28, COLOR.panel, COLOR.text, () => hooks.onRankTab('coop'), COLOR.line);
    this.rankTabs = { all: tabAll, week: tabWeek, coop: tabCoop };

    this.rankStatus = labelNode('rankStatus', this.rankRoot, '', 22, COLOR.dim, { width: 660 });
    this.rankStatus.node.setPosition(0, 272, 0);

    for (let i = 0; i < RANK.rowCount; i++) {
      const row = uiNode('rankRow' + i, this.rankRoot, RANK.rowW, RANK.rowH);
      row.setPosition(RANK.rowX, RANK.rowY(i), 0);
      const bg = row.addComponent(Graphics);
      roundRect(bg, 0, 0, RANK.rowW, RANK.rowH, 14, hexColor(COLOR.panel, 0.92));
      const rank = labelNode('rank', row, '', 26, COLOR.gold, { bold: true, width: 64, align: 'left' });
      rank.node.setPosition(-296, 0, 0);
      const name = labelNode('name', row, '', 26, COLOR.text, { bold: true, width: 340, align: 'left' });
      name.node.setPosition(-50, 0, 0);
      const tag = labelNode('tag', row, '', 22, COLOR.dim, { width: 96, align: 'center' });
      tag.node.setPosition(164, 0, 0);
      const score = labelNode('score', row, '', 28, COLOR.gold, { bold: true, width: 120, align: 'right' });
      score.node.setPosition(238, 0, 0);
      this.rankRows.push({ root: row, bg, rank, name, tag, score });
    }

    buttonNode(this.rankRoot, 'rankRefresh', RANK.refresh, '刷新', 28, COLOR.panel, COLOR.text, () => hooks.onRankRefresh(), COLOR.line);
    buttonNode(this.rankRoot, 'rankBack', RANK.back, '返回', 28, COLOR.panel, COLOR.text, () => hooks.onRankBack(), COLOR.line);
    labelNode('rankFoot', this.rankRoot, '双人榜为服务端权威结算分数；排行榜保存在联机服务器', 20, COLOR.dim, { width: 680 }).node.setPosition(0, -404, 0);

    this.hideAll();
  }

  private makeMask(name: string): Node {
    const node = uiNode(name, this.root);
    const g = node.addComponent(Graphics);
    drawBackdrop(g, this.visW, this.visH, COLOR.accent, 0.92);
    // 环境粒子层：渲染在遮罩之上、面板内容之下
    attachAmbient(node, this.visW, this.visH, this.frames.glow ?? null, name.length * 17 + 3);
    node.active = false;
    return node;
  }

  private makeRoomCard(i: number): RoomCardRefs {
    const r = ROOM_CARDS[i];
    const node = uiNode('playerCard' + i, this.roomLobby, r.w, r.h);
    node.setPosition(r.x, r.y, 0);
    const bg = node.addComponent(Graphics);
    const title = labelNode('cardTitle', node, '', 28, COLOR.text, { bold: true, width: r.w - 24 });
    title.node.setPosition(0, 38, 0);
    const state = labelNode('cardState', node, '', 26, COLOR.gold, { bold: true, width: r.w - 24 });
    state.node.setPosition(0, -8, 0);
    const hint = labelNode('cardHint', node, '', 20, COLOR.dim, { width: r.w - 20 });
    hint.node.setPosition(0, -46, 0);
    return { bg, title, state, hint, w: r.w, h: r.h };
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
    this.duelHubNow = duel;
    this.roomTitle.string = duel ? '1v1 决斗' : '双人联机';
    this.endlessBtn.node.active = true;
    this.endlessBtn.label.string = duel ? '人机练习（离线）· 对战 AI' : '创建无尽房 · 不限时';
    this.createBtn.label.string = duel ? '创建决斗房 · 三局两胜' : '创建好友房 · 90 秒';
    this.quickBtn.label.string = duel ? '快速匹配（决斗）' : '快速匹配（90 秒房）';
    this.roomTip1.string = duel ? '决斗房：把 4 位房间码发给对手，两人都点「准备」开局' : '好友房：把 4 位房间码发给好友，两人都点「准备」开局';
    this.roomTip2.string = duel ? '三局两胜 · 每回合 45 秒 · 先赢 2 回合者获胜' : '无尽房：不限时，难度持续爬升；成绩只记本地';
    this.roomStatus.string = connText;
    this.roomStatus.color = hexColor(connText.includes('失败') || connText.includes('未连接') || connText.includes('中断') ? COLOR.gold : COLOR.accent);

    const inRoom = !!room;
    this.roomIdle.active = !inRoom;
    this.roomLobby.active = inRoom;
    this.roomBackBtn.label.string = inRoom ? '离开房间' : '返回主页';

    if (room) {
      this.roomCode.string = (room.isPublic ? '快速匹配 · 已匹配' : '房间码 ' + room.code) + (room.duel ? ' · 1v1 决斗' : room.endless ? ' · 无尽' : '');
      for (let i = 0; i < 2; i++) {
        const p = room.players[i];
        const c = this.roomCards[i];
        c.bg.clear();
        roundRect(c.bg, 0, -6, c.w, c.h, 26, hexColor(COLOR.shadow, 0.5));
        roundRect(c.bg, 0, 0, c.w, c.h, 22, hexColor(COLOR.panelBot, 0.97));
        for (let k = 4; k >= 1; k--) {
          const bh = (c.h * k) / 4;
          roundRect(c.bg, 0, -c.h / 2 + bh / 2, c.w, bh, 22, hexColor(COLOR.panelTop, 0.18));
        }
        strokeRound(c.bg, 0, 0, c.w, c.h, 22, p ? COLOR.accent : COLOR.line, 2, 0.95);
        if (!p) {
          c.title.string = i === 0 ? '玩家 1' : '玩家 2';
          c.title.color = hexColor(COLOR.dim);
          c.state.string = '虚位以待';
          c.state.color = hexColor(COLOR.dim);
          c.hint.string = '点「邀请好友」发给搭档';
          continue;
        }
        c.title.string = (p.slot === room.you ? '我 · ' : '') + p.name;
        c.title.color = hexColor(p.slot === room.you ? COLOR.accent : COLOR.text);
        const stateText = p.ready ? '已准备' : p.connected ? '未准备' : '连接中断…';
        c.state.string = stateText;
        c.state.color = hexColor(p.ready ? COLOR.good : COLOR.gold);
        c.hint.string = p.bot ? '电脑搭档' : p.ai ? 'AI 托管中' : p.connected ? (p.slot === 0 ? 'P1 脉冲先手' : 'P2 金色战衣') : '60 秒内可重连恢复';
      }
      this.roomReadyBtn.label.string = ready ? '取消准备' : '准备';
      setButtonVisual(this.roomReadyBtn, ready ? COLOR.good : COLOR.accent, '#06101f');
      const p2 = room.players.find(p => p && p.slot !== room.you);
      this.roomWaitHint.string = !p2
        ? '好友加入并都点准备后开局'
        : room.isPublic ? '快速匹配将在两人到齐后自动开始' : room.duel ? '两人都准备后开始决斗' : '两人都准备后自动开局';
    }
    this.roomRoot.active = true;
  }

  showJoin(digits: string): void {
    this.hideAll();
    for (let i = 0; i < 4; i++) {
      const b = this.joinBoxes[i];
      const activeCursor = i === digits.length;
      b.bg.clear();
      if (activeCursor) roundRect(b.bg, 0, 0, 88, 104, 20, hexColor(COLOR.accent, 0.14));
      roundRect(b.bg, 0, -4, 76, 92, 18, hexColor(COLOR.shadow, 0.5));
      roundRect(b.bg, 0, 0, 76, 92, 16, hexColor(COLOR.panelBot, 0.97));
      for (let k = 4; k >= 1; k--) {
        const bh = (92 * k) / 4;
        roundRect(b.bg, 0, -46 + bh / 2, 76, bh, 16, hexColor(COLOR.panelTop, 0.18));
      }
      strokeRound(b.bg, 0, 0, 76, 92, 16, activeCursor ? COLOR.accent : COLOR.line, activeCursor ? 3 : 2, 0.95);
      b.label.string = digits[i] ?? '';
    }
    const full = digits.length === 4;
    setButtonVisual(this.joinSubmitBtn, full ? COLOR.accent : '#243252', full ? '#06101f' : COLOR.dim);
    this.joinRoot.active = true;
  }

  showRank(tab: RankTab, entries: RankEntry[] | null, statusText: string): void {
    this.hideAll();
    this.rankTab = tab;
    const tabs: RankTab[] = ['all', 'week', 'coop'];
    for (const t of tabs) {
      const active = t === tab;
      setButtonVisual(this.rankTabs[t], active ? COLOR.accent : COLOR.panel, active ? '#06101f' : COLOR.text, active ? undefined : COLOR.line);
    }
    this.rankStatus.string = statusText;
    const list = entries ?? [];
    for (let i = 0; i < this.rankRows.length; i++) {
      const r = this.rankRows[i];
      const e = list[i];
      r.root.active = !!e;
      if (!e) continue;
      drawButtonBg(r.bg, RANK.rowW, RANK.rowH, COLOR.panel, i === 0 ? COLOR.gold : undefined, 0.92);
      if (i < 3) roundRect(r.bg, -RANK.rowW / 2 + 16, 0, 6, 34, 3, hexColor(i === 0 ? COLOR.gold : COLOR.accent));
      r.rank.string = String(i + 1);
      r.rank.color = hexColor(i === 0 ? COLOR.gold : i < 3 ? COLOR.accent : COLOR.dim);
      r.name.string = e.name;
      r.tag.string = e.mode === 'coop' ? '双人' : e.victory ? '通关' : `${Math.floor(e.time)}s`;
      r.tag.color = hexColor(e.mode === 'coop' ? COLOR.gold : e.victory ? COLOR.good : COLOR.dim);
      r.score.string = String(e.score);
    }
    this.rankRoot.active = true;
  }
}

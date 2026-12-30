import { _decorator, Component, EventKeyboard, EventTouch, Game, Graphics, Input, KeyCode, Label, LabelOutline, Node, ResolutionPolicy, Sprite, UITransform, director, game, input, profiler, view } from 'cc';
import { COOP, DUEL, FUSED_WEAPONS, MAX_SLOTS, PASSIVES, PASSIVE_ORDER, PLAYER_BASE, SOLO_MAP, WEAPONS, WEAPON_ORDER, Sim, computeSteer, ownedSlots, pickAutopilotChoice, rollUpgrades } from '../core/index';
import type { EnemyKind, PlayerState, RunSummary, SimEvent } from '../core/index';
import { loadSprites } from './frames';
import type { Frames } from './frames';
import { WorldView } from './WorldView';
import { Hud } from './Hud';
import { Panels } from './Panels';
import { OnlinePanels } from './OnlinePanels';
import type { OverExtra, PickSlotView } from './Panels';
import { sound } from '../audio/Sound';
import { Platform } from '../platform/Platform';
import { NetClient } from '../net/NetClient';
import type { NetConnectionState } from '../net/NetClient';
import { resolveServerUrls } from '../net/config';
import { applySnapshotToSim } from '../net/interpolate';
import type { RankEntry, RankTab, RoomInfo, ServerMsg, SnapshotData } from '../net/protocol';
import { fetchLeaderboard, submitSoloScore } from '../net/leaderboardApi';
import { drawButtonBg, graphicsNode, hexColor, labelNode, roundRect, spriteNode, uiNode } from './kit';
import { COLOR, JOY_RADIUS } from './theme';
import { CARD_RECTS, MENU, REROLL_RECT, hitRect } from './uiLayout';

const { ccclass } = _decorator;

// 启动后画布尺寸若又变了，允许按新尺寸重载场景的次数（避免反复重载）
let sizeReloads = 0;

type State = 'boot' | 'menu' | 'room' | 'join' | 'rank' | 'play' | 'pick' | 'over';

interface OverCtx {
  sum: RunSummary;
  best: number;
  isNew: boolean;
  extra: OverExtra;
}

const MOCK_AD_SECONDS = 1.2;
const PREDICT_SNAP_DIST = 150;

@ccclass('GameRoot')
export class GameRoot extends Component {
  private state: State = 'boot';
  private endless = false;
  private coopEndless = false;
  // 1v1 决斗：大厅/房间是否处于决斗入口；当前对局是否是决斗
  private duelHub = false;
  private duelMode = false;
  private bgNode: Node | null = null;
  private visW = 720;
  private visH = 1280;
  private designW = 0;
  private designPolicy: number | null = null;
  private frames: Frames | null = null;

  private sim: Sim | null = null;
  private renderSim: Sim | null = null;
  private world: WorldView | null = null;
  private hud: Hud | null = null;
  private panels: Panels | null = null;
  private onlinePanels: OnlinePanels | null = null;

  private best = 0;
  private coopBest = 0;
  private nickname = '';
  private muted = false;
  private joinDigits = '';
  private acc = 0;

  // 摇杆与键盘输入
  private joyId = -1;
  private joyX = 0;
  private joyY = 0;
  private joyOn = false;
  private moveX = 0;
  private moveY = 0;
  private keys = new Set<number>();

  // 单人结算与复活
  private mode: 'solo' | 'coop' = 'solo';
  private online = false;
  private soloDone = false;
  private pendingSoloSubmit: { name: string; summary: RunSummary } | null = null;
  private overCtx: OverCtx | null = null;

  // 联机状态
  private net!: NetClient;
  private netState: NetConnectionState = 'offline';
  private room: RoomInfo | null = null;
  private pendingOnlinePlay = false;
  private playerNames: [string, string] = ['', ''];
  private waitingChoice = false;
  private pickMsg: Extract<ServerMsg, { t: 'choices' }> | null = null;
  private rematchSent = false;
  private bootResuming = false;
  private lastHudNetTag = '';
  private stalePickMs = 0;

  // 联机本地预测
  private predReady = false;
  // 已套用过的最后一份快照，避免同一份数据在一帧内被重复 apply
  private lastSnap: SnapshotData | null = null;
  private predX = 0;
  private predY = 0;
  private predSlot = -1;

  // 排行榜
  private rankTab: RankTab = 'all';
  private rankBackTo: 'menu' | 'over' = 'menu';

  // Toast 与模拟广告
  private toastRoot!: Node;
  private toastLabel!: Label;
  private toastLife = 0;
  private mockAdRoot!: Node;
  private mockAdLabel!: Label;
  private mockAdLife = 0;
  private mockAdDone: ((ok: boolean) => void) | null = null;

  private debug: any = null;

  onLoad(): void {
    // 让画布跟随窗口尺寸，避免窗口变化后画布与可见区域不一致（HUD/点击偏移）
    view.resizeWithBrowserSize(true);
    // 宽屏用 SHOW_ALL 会在两侧留边：页面底色改成游戏底色，画布水平/垂直居中，
    // 避免浏览器里出现灰白边条或画布贴左上角。
    try {
      const g = globalThis as {
        document?: { body?: { style?: { background?: string; justifyContent?: string; alignItems?: string } } };
      };
      const body = g.document?.body;
      if (body && body.style) {
        body.style.background = '#0b1226';
        body.style.justifyContent = 'center';
        body.style.alignItems = 'center';
      }
      const cv = game.canvas as HTMLCanvasElement | null;
      if (cv && cv.style) cv.style.margin = '0 auto';
    } catch {
      // 小游戏容器没有 document，忽略
    }
    this.applyDesign();

    this.best = Platform.loadBest();
    this.coopBest = Number(Platform.storageGet('survive90.coopBest') || '0') || 0;
    this.nickname = Platform.loadName();
    this.muted = Platform.loadMuted();
    sound.init(this.node, this.muted);

    input.on(Input.EventType.KEY_DOWN, this.onKeyDown, this);
    input.on(Input.EventType.KEY_UP, this.onKeyUp, this);
    input.on(Input.EventType.TOUCH_START, this.onTouchStart, this);
    input.on(Input.EventType.TOUCH_MOVE, this.onTouchMove, this);
    input.on(Input.EventType.TOUCH_END, this.onTouchEnd, this);
    input.on(Input.EventType.TOUCH_CANCEL, this.onTouchEnd, this);
    game.on(Game.EVENT_HIDE, this.onAppHide, this);
    game.on(Game.EVENT_SHOW, this.onAppShow, this);

    Platform.initShare(() => this.room?.code ?? null);
    loadSprites((frames) => this.bootWhenSized(frames));
  }

  // 分辨率策略：竖屏按宽度铺满（FIXED_WIDTH）；桌面浏览器/横屏窗口改用 SHOW_ALL，
  // 把整块 720×1280 的竖屏画面按比例装进窗口（两侧留黑）。
  // 之前一律 FIXED_WIDTH 会把 720 宽的设计稿放大到窗口宽度，只剩中间 400 多像素高的一条，
  // 既显得"界面特别大"，又让可视野变得很窄。
  private applyDesign(): { w: number; h: number } {
    const iw = (globalThis as { innerWidth?: number }).innerWidth || 0;
    const ih = (globalThis as { innerHeight?: number }).innerHeight || 0;
    const winAspect = iw > 0 && ih > 0 ? iw / ih : 720 / 1280;
    const wide = winAspect > 720 / 1280 + 0.02;
    const designW = 720;
    const policy: number = wide ? ResolutionPolicy.SHOW_ALL : ResolutionPolicy.FIXED_WIDTH;
    if (designW !== this.designW || policy !== this.designPolicy) {
      this.designW = designW;
      this.designPolicy = policy;
      view.setDesignResolutionSize(designW, 1280, policy);
    }
    const vs = view.getVisibleSize();
    return { w: vs.width > 0 ? vs.width : designW, h: vs.height > 0 ? Math.max(400, vs.height) : 1280 };
  }

  // 顶部安全区换算成设计稿单位：FIXED_WIDTH 竖屏 / SHOW_ALL 宽屏都按「设计稿 720×1280 装进画布」求缩放。
  // 只用于把 HUD 顶栏往下挪，避免被 TapTap 容器右上角胶囊和状态栏盖住；普通浏览器为 0。
  private safeTopDesign(): number {
    const css = Platform.safeTopInset();
    if (css <= 0) return 0;
    const cv = game.canvas as HTMLCanvasElement | null;
    const cw = cv?.clientWidth || 0;
    const ch = cv?.clientHeight || 0;
    if (cw <= 0 || ch <= 0) return 0;
    const unitsPerPx = 1 / Math.min(cw / 720, ch / 1280);
    return Math.min(Math.round(css * unitsPerPx), Math.round(this.visH * 0.2));
  }

  // 画布尺寸在首帧后才稳定。以引擎可见尺寸为准（点击/渲染都按它映射），
  // 连续几次读数一致或等满 2.5s 再启动，避免按中间态布局。
  // 用 setTimeout 而非 scheduleOnce：后台标签页会暂停渲染帧，但仍要能完成启动。
  private bootWhenSized(frames: Frames): void {
    let last = '';
    let stable = 0;
    let waited = 0;
    const tick = (): void => {
      if (!this.isValid) return;
      const size = this.applyDesign();
      const key = Math.round(size.w) + 'x' + Math.round(size.h);
      if (key === last) stable++;
      else stable = 0;
      last = key;
      waited += 0.05;
      const cv = game.canvas as HTMLCanvasElement | null;
      const ready = !!cv && cv.clientWidth > 0 && cv.clientHeight > 0;
      if ((stable >= 4 && ready) || waited >= 2.5) {
        this.visW = size.w;
        this.visH = Math.round(size.h * 100) / 100;
        this.boot(frames);
        return;
      }
      setTimeout(tick, 50);
    };
    tick();
  }

  onDestroy(): void {
    input.off(Input.EventType.KEY_DOWN, this.onKeyDown, this);
    input.off(Input.EventType.KEY_UP, this.onKeyUp, this);
    input.off(Input.EventType.TOUCH_START, this.onTouchStart, this);
    input.off(Input.EventType.TOUCH_MOVE, this.onTouchMove, this);
    input.off(Input.EventType.TOUCH_END, this.onTouchEnd, this);
    input.off(Input.EventType.TOUCH_CANCEL, this.onTouchEnd, this);
    game.off(Game.EVENT_HIDE, this.onAppHide, this);
    game.off(Game.EVENT_SHOW, this.onAppShow, this);
    if (this.net) this.net.disconnect();
    Platform.setMockAdRunner(null);
  }

  private boot(frames: Frames): void {
    this.frames = frames;
    // 调试统计面板会挡住底部提示文字；仅显式 ?stats=1 时显示
    let wantStats = false;
    try {
      wantStats = /[?&]stats=1/.test((globalThis as any).location?.search ?? '');
    } catch {
      wantStats = false;
    }
    if (!wantStats) profiler.hideStats();
    // 底纹尺寸要盖住「贴图取模偏移（最大 512）+ 视口半宽」，否则镜头贴边时会露黑边
    const bg = spriteNode('bg', this.node, frames.bg_tile ?? null, this.visW + 1100, this.visH + 1500);
    this.bgNode = bg;
    bg.getComponent(Sprite)!.type = Sprite.Type.TILED;

    this.world = new WorldView(this.node, frames, this.visW, this.visH);
    this.hud = new Hud(this.node, this.visW, this.visH, () => this.onHudExit(), this.safeTopDesign());
    this.panels = new Panels(this.node, this.visW, this.visH, frames, {
      onStart: () => this.onPrimaryAction(),
      onStartEndless: () => this.startSolo(true),
      onStartDuel: () => this.openCoopHub(true),
      onStartDuelSolo: () => this.startDuelSolo(),
      onStartCoop: () => this.openCoopHub(),
      onRank: () => this.openRank('all', 'menu'),
      onToggleMute: () => this.toggleMute(),
      onRerollName: () => this.rerollName(),
      onPick: (i) => this.onPickTap(i),
      onReroll: () => this.onRerollTap(),
      onHome: () => this.onOverHome(),
      onRevive: () => this.onReviveTap(),
    });
    this.onlinePanels = new OnlinePanels(this.node, this.visW, this.visH, {
      onCreateRoom: (endless: boolean) => this.onCreateRoom(endless),
      onStartDuelSolo: () => this.startDuelSolo(),
      onOpenJoin: () => { this.joinDigits = ''; this.openJoin(); },
      onQuickMatch: () => this.onQuickMatch(),
      onInvite: () => this.onInvite(),
      onCopyCode: () => this.onCopyCode(),
      onToggleReady: () => this.onToggleReady(),
      onRoomBack: () => this.onRoomBack(),
      onKeypad: (kind, digit) => this.onKeypad(kind, digit),
      onJoinSubmit: () => this.onJoinSubmit(),
      onJoinBack: () => this.onJoinBack(),
      onRankTab: (tab) => this.onRankTab(tab),
      onRankRefresh: () => this.refreshRank(),
      onRankBack: () => this.onRankBack(),
    }, frames);

    this.buildOverlays();
    this.setupNet();
    Platform.setMockAdRunner((done) => this.startMockAd(done));

    this.enterMenu();

    const launchRoom = Platform.getLaunchRoomCode();
    if (/^\d{4}$/.test(launchRoom)) {
      this.joinDigits = launchRoom;
      this.openJoin();
    } else if (this.net.resumeSession()) {
      this.bootResuming = true;
    }

    if (Platform.isE2E()) this.setupDebugHooks();

    // 首帧之后画布尺寸仍可能再变（慢加载/浏览器套壳时尤其明显）：布局已按旧尺寸铺好，
    // 800ms 后再比对一次引擎可见尺寸，偏差超过 4px 就按新尺寸重载一次场景（最多 2 次）。
    if (sizeReloads < 2) {
      setTimeout(() => {
        if (!this.isValid) return;
        const size = this.applyDesign();
        const off = Math.abs(size.w - this.visW) > 4 || Math.abs(size.h - this.visH) > 4;
        if (off) {
          sizeReloads++;
          director.loadScene('Game');
        }
      }, 800);
    }
  }

  private buildOverlays(): void {
    this.toastRoot = uiNode('toast', this.node);
    const tg = this.toastRoot.addComponent(Label);
    tg.fontSize = 26;
    tg.lineHeight = 36;
    tg.color = hexColor(COLOR.text);
    tg.isBold = true;
    tg.horizontalAlign = Label.HorizontalAlign.CENTER;
    tg.verticalAlign = Label.VerticalAlign.CENTER;
    this.toastRoot.getComponent(UITransform)!.setContentSize(640, 80);
    const outline = this.toastRoot.addComponent(LabelOutline);
    outline.color = hexColor('#04101f');
    outline.width = 6;
    this.toastLabel = tg;
    this.toastRoot.setPosition(0, 486, 0);
    this.toastRoot.active = false;

    this.mockAdRoot = uiNode('mockAd', this.node, this.visW, this.visH);
    const g = this.mockAdRoot.addComponent(Graphics);
    g.fillColor = hexColor('#020611', 0.9);
    g.rect(-this.visW / 2, -this.visH / 2, this.visW, this.visH);
    g.fill();
    const box = uiNode('box', this.mockAdRoot, 560, 280);
    const bgG = box.addComponent(Graphics);
    roundRect(bgG, 0, 0, 560, 280, 28, hexColor(COLOR.panel, 0.98), hexColor(COLOR.gold), 3);
    const title = labelNode('t', box, '模拟广告播放中', 38, COLOR.gold, { bold: true, width: 480 });
    title.node.setPosition(0, 56, 0);
    this.mockAdLabel = labelNode('c', box, '这是浏览器预览的占位广告\n倒计时结束后自动复活', 26, COLOR.dim, { width: 480, wrap: true, lineHeight: 36 });
    this.mockAdLabel.node.setPosition(0, -48, 0);
    this.mockAdRoot.on(Node.EventType.TOUCH_START, (e: EventTouch) => { e.propagationStopped = true; });
    this.mockAdRoot.on(Node.EventType.TOUCH_END, (e: EventTouch) => { e.propagationStopped = true; });
    this.mockAdRoot.active = false;
    this.mockAdRoot.setSiblingIndex(this.node.children.length - 1);
  }

  private setupNet(): void {
    this.net = new NetClient({
      createSocket: (url) => Platform.createSocket(url),
      getServer: () => resolveServerUrls(),
      getToken: () => Platform.loadNetToken(),
      setToken: (t) => Platform.saveNetToken(t),
      getName: () => this.nickname,
      onStateChange: (s) => this.onNetState(s),
      onRoom: (r) => this.onNetRoom(r),
      onStart: (m) => this.onNetStart(m),
      onEvents: (evs) => this.onNetEvents(evs),
      onChoices: (m) => this.onNetChoices(m),
      onPlay: () => this.onNetPlay(),
      onOver: (m) => this.onNetOver(m),
      onLeft: () => this.onNetLeft(),
      onToast: (t) => {
        if (this.bootResuming && this.state === 'menu') return;
        this.showToast(t);
      },
    });
  }

  private serverText(): string {
    const urls = resolveServerUrls();
    if (!urls.wsUrl) return Platform.isTap() ? '联机服务器：未配置（离线版）' : '联机服务器：未配置';
    if (this.netState === 'connected') return '联机服务器：在线';
    if (this.netState === 'connecting' || this.netState === 'reconnecting') return '联机服务器：连接中…';
    return '联机服务器：就绪（进入联机自动连接）';
  }

  private enterMenu(): void {
    this.state = 'menu';
    this.online = false;
    this.mode = 'solo';
    this.duelMode = false;
    this.bootResuming = false;
    this.pendingOnlinePlay = false;
    this.waitingChoice = false;
    this.pickMsg = null;
    this.rematchSent = false;
    this.room = this.net?.room ?? null;
    this.releaseJoy();
    this.cancelMockAd();
    this.world?.reset();
    if (this.world) this.world.root.active = false;
    if (this.hud) {
      this.hud.root.active = false;
      this.hud.reset();
    }
    this.onlinePanels?.hideAll();
    this.panels?.showMenu(this.best, this.nickname, this.muted, this.serverText());
    sound.setBgmWanted(true);
  }

  private refreshMenuChrome(): void {
    if (this.state !== 'menu') return;
    this.panels?.refreshMenuChrome(this.best, this.nickname, this.muted, this.serverText());
  }

  // ===== 联机面板入口 =====
  private openCoopHub(duel = false): void {
    sound.unlock();
    this.releaseJoy();
    this.state = 'room';
    this.duelHub = duel;
    this.room = this.net.room;
    if (this.world) this.world.root.active = false;
    if (this.hud) this.hud.root.active = false;
    this.panels?.hideAll();
    sound.setBgmWanted(true);
    this.refreshOnlinePanels();
    this.net.warmConnect();
  }

  private joinFromHub = true;

  private openJoin(): void {
    sound.unlock();
    this.releaseJoy();
    this.state = 'join';
    if (this.world) this.world.root.active = false;
    if (this.hud) this.hud.root.active = false;
    this.panels?.hideAll();
    sound.setBgmWanted(true);
    this.onlinePanels?.showJoin(this.joinDigits);
  }

  private connText(): string {
    const urls = resolveServerUrls();
    if (!urls.wsUrl) {
      return Platform.isTap()
        ? '未配置联机服务器：当前为离线版，可直接玩单人与 1v1 人机练习'
        : '未配置联机服务器地址（开发预览请先启动后端）';
    }
    switch (this.netState) {
      case 'connected':
        if (this.room) return this.room.phase === 'playing' ? '对局进行中' : '已连接服务器 · 等待开局';
        return '已连接服务器';
      case 'connecting':
        return '正在连接服务器…';
      case 'reconnecting':
        return '连接中断，正在重连…';
      default:
        return '未连接 · 点击下方按钮自动连接';
    }
  }

  private refreshOnlinePanels(): void {
    if (this.state === 'room') {
      const me = this.room?.players[this.net.you];
      this.onlinePanels?.showRoom(this.room, this.connText(), !!me?.ready, this.duelHub);
    } else if (this.state === 'join') {
      this.onlinePanels?.showJoin(this.joinDigits);
    }
  }

  private onCreateRoom(endless = false): void {
    sound.unlock();
    this.room = null;
    this.coopEndless = endless;
    this.net.requestAction({ t: 'create', name: this.nickname, endless: this.duelHub ? false : endless, duel: this.duelHub });
    this.refreshOnlinePanels();
  }

  private onQuickMatch(): void {
    sound.unlock();
    this.room = null;
    this.net.requestAction({ t: 'quick', name: this.nickname, duel: this.duelHub });
    this.refreshOnlinePanels();
  }

  private onJoinSubmit(): void {
    if (this.joinDigits.length !== 4) {
      this.showToast('请输入完整的 4 位房间码');
      return;
    }
    sound.unlock();
    this.net.requestAction({ t: 'join', code: this.joinDigits, name: this.nickname });
  }

  private onJoinBack(): void {
    if (this.state !== 'join') return;
    if (this.joinFromHub) this.openCoopHub();
    else this.enterMenu();
  }

  private onRoomBack(): void {
    if (this.room) {
      this.net.leaveRoom();
      this.room = null;
      this.rematchSent = false;
      this.openCoopHub();
      this.showToast('已离开房间');
      return;
    }
    this.enterMenu();
  }

  private onInvite(): void {
    const code = this.room?.code;
    if (!code) return;
    Platform.shareRoom(code).then((res) => {
      if (res === 'copied') this.showToast(`邀请链接已复制（房间码 ${code}）`);
      else if (res === 'code') this.showToast(`房间码 ${code}，发给好友吧`);
      else this.showToast('已调起分享面板');
    });
  }

  private onCopyCode(): void {
    const code = this.room?.code;
    if (!code) return;
    Platform.copyText(code).then((ok) => this.showToast(ok ? `房间码 ${code} 已复制` : `房间码 ${code}`));
  }

  private onToggleReady(): void {
    const me = this.room?.players[this.net.you];
    this.net.setReady(!me?.ready);
  }

  private onKeypad(kind: 'digit' | 'clear' | 'back', digit?: string): void {
    if (kind === 'digit' && digit && this.joinDigits.length < 4) this.joinDigits += digit;
    else if (kind === 'clear') this.joinDigits = '';
    else if (kind === 'back') this.joinDigits = this.joinDigits.slice(0, -1);
    this.onlinePanels?.showJoin(this.joinDigits);
  }

  // ===== NetClient 回调 =====
  private onNetState(s: NetConnectionState): void {
    this.netState = s;
    if (this.state === 'menu') this.refreshMenuChrome();
    else if (this.state === 'room') this.refreshOnlinePanels();
    else if (this.online && (this.state === 'play' || this.state === 'pick')) {
      if (s === 'reconnecting') this.hud?.setNetTag('连接中断，重连中…');
      else if (s === 'connected') {
        this.hud?.alert('已重新连接');
        this.lastHudNetTag = '';
        this.updateHudNetTag();
      }
    }
  }

  private onNetRoom(room: RoomInfo): void {
    this.room = room;
    if (this.state === 'rank') return;
    if (this.state === 'play' || this.state === 'pick') return;
    if (this.state === 'over') {
      this.applyRematchLabelFromRoom();
      return;
    }
    if (this.bootResuming || room.phase === 'playing') {
      this.pendingOnlinePlay = true;
      return;
    }
    this.state = 'room';
    this.joinFromHub = true;
    this.refreshOnlinePanels();
  }

  private onNetStart(msg: Extract<ServerMsg, { t: 'start' }>): void {
    this.mode = 'coop';
    this.online = true;
    this.bootResuming = false;
    this.pendingOnlinePlay = false;
    this.soloDone = false;
    this.rematchSent = false;
    this.waitingChoice = false;
    this.pickMsg = null;
    this.overCtx = null;
    this.room = this.net.room;
    this.playerNames = [msg.names?.[0] || '玩家1', msg.names?.[1] || '玩家2'];

    this.coopEndless = !!msg.endless;
    this.duelMode = !!msg.duel;
    this.renderSim = new Sim({
      width: msg.arenaW,
      height: msg.arenaH,
      players: 2,
      mode: this.duelMode ? 'duel' : this.coopEndless ? 'endless' : 'coop',
    });
    this.renderSim.start(msg.seed, 2);
    this.predReady = false;
    this.lastSnap = null;
    this.predSlot = -1;

    this.state = 'play';
    this.releaseJoy();
    this.cancelMockAd();
    this.panels?.hideAll();
    this.onlinePanels?.hideAll();
    if (this.world) {
      this.world.reset();
      this.world.root.active = true;
    }
    if (this.hud) {
      this.hud.reset();
      this.hud.root.active = true;
      this.hud.setExitVisible(true);
      this.hud.setHint(this.duelMode ? '1v1 决斗：先赢 2 回合，把对手打空血' : '按住屏幕拖动移动，武器会自动开火');
    }
    this.lastHudNetTag = '';
    this.updateHudNetTag();
    sound.setBgmWanted(true);
  }

  private onNetEvents(events: SimEvent[]): void {
    for (const ev of events) this.consumeEvent(ev, true);
  }

  private onNetChoices(msg: Extract<ServerMsg, { t: 'choices' }>): void {
    this.pickMsg = msg;
    if (!this.online || (this.state !== 'play' && this.state !== 'pick')) return;
    if (msg.pending > 0 && msg.choices.length > 0) {
      this.state = 'pick';
      this.waitingChoice = false;
      this.releaseJoy();
      this.panels?.showPick(
        msg.choices,
        msg.level,
        msg.rerolls,
        (this.duelMode ? '决斗暂停 · ' : '双人同步暂停 · ') + (msg.mateDone ? (this.duelMode ? '对手已选好' : '队友已选好') : (this.duelMode ? '对手选择中…' : '队友选择中…')),
        this.pickSlotsFor(this.renderSim?.players[this.net.you]),
        MAX_SLOTS,
      );
    } else if (msg.waiting) {
      this.state = 'pick';
      this.waitingChoice = true;
      this.releaseJoy();
      this.panels?.showWaitingChoice(msg.level, msg.mateDone, this.duelMode);
    } else if (this.state === 'pick') {
      this.state = 'play';
      this.panels?.hideAll();
    }
  }

  private onNetPlay(): void {
    this.waitingChoice = false;
    this.pickMsg = null;
    if (this.online && this.state === 'pick') {
      this.state = 'play';
      this.panels?.hideAll();
    }
  }

  private onNetOver(msg: Extract<ServerMsg, { t: 'over' }>): void {
    this.state = 'over';
    this.online = true;
    this.mode = 'coop';
    this.soloDone = true;
    this.rematchSent = false;
    this.waitingChoice = false;
    this.pickMsg = null;
    this.releaseJoy();
    this.cancelMockAd();

    const sum = msg.summary;
    const prevBest = this.coopBest;
    const isNew = sum.score > prevBest;
    if (isNew) {
      this.coopBest = sum.score;
      Platform.storageSet('survive90.coopBest', String(this.coopBest));
    } else {
      this.coopBest = Math.max(this.coopBest, sum.score);
    }

    if (this.room) {
      this.room = {
        ...this.room,
        phase: 'over',
        players: this.room.players.map((p) => (p ? { ...p, ready: false } : null)),
      };
    }
    const a = msg.players[0];
    const b = msg.players[1];
    const short = (s: string) => Array.from(s).slice(0, 6).join('') || '玩家';
    let extra: OverExtra;
    let won = sum.victory;
    if (msg.mode === 'duel') {
      const me = this.net.you;
      const his = me === 0 ? 1 : 0;
      // 以结算包里的最终比分为准（renderSim 走插值，可能还停在倒数第二帧）
      const score = msg.duelScore ?? this.renderSim?.score ?? [0, 0];
      const myScore = me === 0 ? score[0] : score[1];
      const hisScore = me === 0 ? score[1] : score[0];
      won = sum.victory === (me === 0);
      const mine = msg.players[me] ?? a;
      const other = msg.players[his] ?? b;
      extra = {
        canRevive: false,
        rankText: '1v1 决斗 · 不计入排行榜',
        coopLine: `${short(mine?.name || this.playerNames[me])} 击杀 ${mine?.kills ?? 0}  ·  ${short(other?.name || this.playerNames[his])} 击杀 ${other?.kills ?? 0}`,
        rematchText: '再战一局',
        title: won ? '你赢了！' : '你输了',
        sub: `三局两胜 · ${short(this.playerNames[me] || '你')} ${myScore} : ${hisScore} ${short(this.playerNames[his] || '对手')}`,
        bigScore: `${myScore} : ${hisScore}`,
        rows: this.duelRows(mine, other),
      };
    } else {
      const coopLine = `${short(a?.name || this.playerNames[0])} 击杀 ${a?.kills ?? 0}  ·  ${short(b?.name || this.playerNames[1])} 击杀 ${b?.kills ?? 0}`;
      const rankText = this.coopEndless ? '无尽模式 · 仅本地记录' : msg.rank > 0 ? `双人榜 #${msg.rank}` : '本局未上榜';
      extra = { canRevive: false, rankText, coopLine, rematchText: '再来一局' };
    }
    this.overCtx = { sum, best: this.coopBest, isNew, extra };
    this.panels?.showOver(sum, this.coopBest, isNew, extra);
    this.hud?.clearAlert();
    sound.setBgmWanted(false);
    sound.play(won ? 'win' : 'lose', 1);
  }

  // 决斗结算面板的数据行（在线对局与人机练习共用）
  private duelRows(
    mine: { damage: number; kills: number; level: number; hp: number } | undefined,
    other: { damage: number; kills: number; level: number; hp: number } | undefined,
  ): [string, string][] {
    return [
      ['你对对手造成伤害', String(Math.round(mine?.damage ?? 0))],
      ['对手对你造成伤害', String(Math.round(other?.damage ?? 0))],
      ['你的击杀 / 对手击杀', `${mine?.kills ?? 0} / ${other?.kills ?? 0}`],
      ['你的等级 / 对手等级', `${mine?.level ?? 0} / ${other?.level ?? 0}`],
      ['剩余生命 / 对手剩余', `${Math.round(mine?.hp ?? 0)} / ${Math.round(other?.hp ?? 0)}`],
    ];
  }

  private applyRematchLabelFromRoom(): void {
    if (!this.overCtx || !this.room || this.room.phase !== 'over') return;
    if (!this.rematchSent) return;
    const me = this.room.players[this.net.you];
    if (!me || !me.ready) {
      this.rematchSent = false;
      this.panels?.setRematchLabel('再来一局');
      return;
    }
    const mate = this.room.players.find((p) => p && p.slot !== this.net.you);
    if (mate && mate.connected && !mate.ready) this.panels?.setRematchLabel('等待队友…');
    else this.panels?.setRematchLabel('即将开始…');
  }

  private onNetLeft(): void {
    this.room = null;
    this.pendingOnlinePlay = false;
    // 单机对局/选卡进行中时，联机层的迟到 left 推送或断线重连超时不应打断单机局
    if (!this.online) {
      if (this.state === 'menu') this.refreshMenuChrome();
      return;
    }
    if (this.bootResuming) {
      this.bootResuming = false;
      if (this.state === 'menu') {
        this.refreshMenuChrome();
        return;
      }
    }
    if (this.state !== 'menu') this.enterMenu();
  }

  private consumeEvent(ev: SimEvent, fromNet: boolean): void {
    const w = this.world;
    const h = this.hud;
    if (!w) return;
    const mySlot = fromNet ? this.net.you : 0;
    switch (ev.type) {
      case 'alert':
        h?.alert(ev.text);
        break;
      case 'hurt':
        if (!fromNet || ev.slot === mySlot) {
          h?.flash('hurt');
          Platform.vibrate();
          w.onEvent(ev);
          sound.play('hurt', 0.9);
        }
        break;
      case 'block':
        if (!fromNet || ev.slot === mySlot) {
          h?.flash('block');
          w.onEvent(ev);
          sound.play('block', 0.8);
        }
        break;
      case 'shoot':
        sound.play('shoot', fromNet ? 0.38 : 0.55);
        break;
      case 'pickup': {
        const mine = !fromNet || ev.slot === undefined || ev.slot === mySlot;
        if (mine) {
          w.onEvent(ev);
          sound.play(ev.kind === 'heal' ? 'heal' : 'pickup', fromNet ? 0.75 : 0.9);
        }
        break;
      }
      case 'death':
        w.onEvent(ev);
        sound.play('kill', fromNet ? 0.42 : 0.72);
        break;
      case 'boom':
        w.onEvent(ev);
        sound.play('boom', 0.8);
        break;
      case 'roundEnd': {
        w.onEvent(ev);
        if (ev.winner < 0) h?.alert('平局，重赛本回合');
        else h?.alert(ev.winner === mySlot ? '你赢下本回合！' : '对手赢下本回合');
        sound.play(ev.winner === mySlot ? 'win' : 'lose', 0.9);
        break;
      }
      case 'zap':
        w.onEvent(ev);
        sound.play('zap', 0.6);
        break;
      case 'levelup':
        w.onEvent(ev);
        sound.play('levelup', 0.9);
        break;
      case 'down':
        w.onEvent(ev);
        sound.play('down', 1);
        if (fromNet) {
          if (ev.slot === mySlot) {
            h?.alert('你倒下了！等队友靠近扶你起来');
            Platform.vibrateHeavy();
          } else {
            h?.alert('队友倒地了！快靠近救援');
            Platform.vibrate();
          }
        } else {
          h?.alert('你倒下了');
        }
        break;
      case 'revive':
        w.onEvent(ev);
        sound.play('revive', 1);
        if (fromNet) h?.alert(ev.slot === mySlot ? '队友把你救起来了！' : '你把队友救起来了！');
        else h?.alert('复活成功！');
        break;
      case 'eliminated':
        if (fromNet) h?.alert(ev.slot === mySlot ? '你已出局，为队友加油吧' : '队友出局了，带着他的份活下去！');
        break;
      default:
        w.onEvent(ev);
        break;
    }
  }

  // ===== 单人流程 =====
  private startSolo(endless = false): void {
    sound.unlock();
    this.releaseJoy();
    this.cancelMockAd();
    if (this.net.room || this.net.connected) {
      this.net.leaveRoom();
      this.room = null;
      this.net.disconnect();
    }
    this.mode = 'solo';
    this.endless = endless;
    this.duelMode = false;
    this.online = false;
    this.pendingSoloSubmit = null;
    this.soloDone = false;
    this.overCtx = null;
    this.rematchSent = false;
    const seed = (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;
    this.sim = new Sim({
      width: SOLO_MAP.W,
      height: SOLO_MAP.H,
      mode: endless ? 'endless' : 'solo',
    });
    this.sim.start(seed);
    this.state = 'play';
    this.acc = 0;
    if (this.world) {
      this.world.reset();
      this.world.root.active = true;
    }
    if (this.hud) {
      this.hud.reset();
      this.hud.root.active = true;
      this.hud.setExitVisible(true);
      this.hud.setNetTag('');
    }
    this.panels?.hideAll();
    this.onlinePanels?.hideAll();
    sound.setBgmWanted(true);
  }

  // 1v1 决斗 · 人机练习：本地双人场，1 号位由 AI 走位 + 自动选卡
  private startDuelSolo(): void {
    sound.unlock();
    this.releaseJoy();
    this.cancelMockAd();
    if (this.net.room || this.net.connected) {
      this.net.leaveRoom();
      this.room = null;
      this.net.disconnect();
    }
    this.mode = 'solo';
    this.endless = false;
    this.duelMode = true;
    this.online = false;
    this.pendingSoloSubmit = null;
    this.soloDone = false;
    this.overCtx = null;
    this.rematchSent = false;
    const seed = (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;
    this.sim = new Sim({ width: DUEL.W, height: DUEL.H, players: 2, mode: 'duel' });
    this.sim.start(seed, 2);
    this.state = 'play';
    this.acc = 0;
    if (this.world) {
      this.world.reset();
      this.world.root.active = true;
    }
    if (this.hud) {
      this.hud.reset();
      this.hud.root.active = true;
      this.hud.setExitVisible(true);
      this.hud.setNetTag('人机练习');
    }
    this.panels?.hideAll();
    this.onlinePanels?.hideAll();
    sound.setBgmWanted(true);
  }

  private updateSoloPlay(d: number, dt: number): void {
    const sim = this.sim!;
    sim.setMove(this.moveX, this.moveY, 0);
    if (sim.duel) {
      // 对手 AI：自动走位
      const v = computeSteer(sim, 1);
      sim.setMove(v.mx, v.my, 1);
      this.resolveDuelAiPicks();
    }
    this.acc += d;
    const step = 1 / 60;
    let steps = 0;
    while (this.acc >= step && steps < 5 && sim.phase === 'playing') {
      sim.step(step);
      this.acc -= step;
      steps++;
      this.consumeSoloEvents();
    }
    if (this.acc > step) this.acc = 0;
    if (sim.phase === 'levelup') {
      // 这一帧里对手也可能刚升级：先把它的卡选掉，剩下的才是玩家自己的卡
      this.resolveDuelAiPicks();
      this.toSoloPick();
      return;
    }
    if (sim.phase === 'over') {
      this.toSoloOver();
      return;
    }
    this.world!.render(sim, dt, 0);
    this.scrollBg();
    this.hud!.update(sim, dt, 0);
  }

  // 大地图时让底纹跟着镜头滚动（按贴图尺寸取模，保持无缝）
  private scrollBg(): void {
    if (!this.bgNode || !this.world) return;
    const t = 512;
    const x = ((-this.world.cameraX % t) + t) % t;
    const y = ((-this.world.cameraY % t) + t) % t;
    this.bgNode.setPosition(x, y, 0);
  }

  private consumeSoloEvents(): void {
    if (!this.sim) return;
    const evs = this.sim.drainEvents();
    for (const ev of evs) this.consumeEvent(ev, false);
  }

  private toSoloPick(): void {
    if (!this.sim) return;
    const sim = this.sim;
    // 只有对手升级（玩家自己没有待选卡）时不要弹空面板，直接继续对局
    if (sim.phase !== 'levelup' || sim.pendingFor(0) <= 0) {
      this.state = 'play';
      return;
    }
    this.state = 'pick';
    this.releaseJoy();
    this.panels?.showPick(sim.choices, sim.player.level, sim.rerolls, this.soloPickSub(), this.pickSlotsFor(sim.player), MAX_SLOTS);
    this.world?.render(sim, 0, 0);
    this.hud?.update(sim, 0, 0);
  }

  // 人机练习：替对手 AI 按优先级选掉所有待选的卡
  private resolveDuelAiPicks(): void {
    const sim = this.sim;
    if (!sim || !sim.duel) return;
    while (sim.phase === 'levelup' && sim.pendingFor(1) > 0) {
      if (!sim.choose(pickAutopilotChoice(sim.choicesFor(1)), 1)) sim.autoPick(1);
    }
  }

  private soloPickSub(): string {
    return 'Lv.' + (this.sim?.player.level ?? 1) + ' · 选择一项强化';
  }

  // 选卡面板顶部的装备槽一览（武器 + 被动，融合武器单独标出来）
  private pickSlotsFor(p: PlayerState | undefined | null): PickSlotView[] {
    const out: PickSlotView[] = [];
    if (!p) return out;
    for (const id of WEAPON_ORDER) {
      const w = p.weapons[id];
      if (!w || w.lv <= 0) continue;
      out.push({ icon: WEAPONS[id].icon, lv: w.lv, max: WEAPONS[id].max, kind: FUSED_WEAPONS.indexOf(id) >= 0 ? 'fusion' : 'weapon' });
    }
    for (const id of PASSIVE_ORDER) {
      const lv = p.passives[id] ?? 0;
      if (lv <= 0) continue;
      out.push({ icon: PASSIVES[id].icon, lv, max: PASSIVES[id].max, kind: 'passive' });
    }
    return out;
  }

  private toSoloOver(): void {
    if (this.soloDone || !this.sim) return;
    this.soloDone = true;
    this.state = 'over';
    this.releaseJoy();
    const sim = this.sim;
    this.consumeSoloEvents();
    const sum = sim.summary;
    if (sim.duel) {
      // 人机练习：不计分不上传，只展示三局两胜的对局数据
      const s = sim.score;
      const a = sim.players[0];
      const b = sim.players[1];
      const won = sim.duelWinner === 0;
      const extra: OverExtra = {
        canRevive: false,
        rankText: '1v1 决斗 · 人机练习不计分',
        rematchText: '再战一局',
        title: won ? '你赢了！' : '你输了',
        sub: `三局两胜 · 你 ${s[0]} : ${s[1]} AI`,
        bigScore: `${s[0]} : ${s[1]}`,
        rows: this.duelRows(
          { damage: a.damageDealt, kills: a.kills, level: a.level, hp: a.hp },
          { damage: b.damageDealt, kills: b.kills, level: b.level, hp: b.hp },
        ),
      };
      this.overCtx = { sum, best: 0, isNew: false, extra };
      this.panels?.showOver(sum, 0, false, extra);
      this.world?.render(sim, 0, 0);
      this.hud?.clearAlert();
      this.hud?.update(sim, 0, 0);
      sound.setBgmWanted(false);
      sound.play(won ? 'win' : 'lose', 1);
      this.pendingSoloSubmit = null;
      return;
    }
    const prevBest = this.best;
    const isNew = sum.score > prevBest;
    if (isNew) {
      this.best = sum.score;
      Platform.saveBest(this.best);
    }
    const canRevive = !sum.victory && !sim.reviveUsed && Platform.rewardedAdAvailable();
    const reviveLabel = Platform.isMockAd() ? (Platform.isTap() ? '免费复活' : '免费复活（预览）') : '看广告复活';
    const endless = sum.mode === 'endless';
    // 离线包（如未配置联机服务器的 TapTap 上架包）没有可上传的后端，直接提示离线
    const hasServer = !!resolveServerUrls().wsUrl;
    const extra: OverExtra = {
      canRevive,
      reviveLabel,
      rematchText: '再来一局',
      rankText: endless ? '无尽模式 · 仅本地记录' : hasServer ? '正在上传云端…' : '离线模式 · 仅保存本地',
    };
    this.overCtx = { sum, best: Math.max(prevBest, sum.score), isNew, extra };
    this.panels?.showOver(sum, this.overCtx.best, isNew, extra);
    this.world?.render(sim, 0, 0);
    this.hud?.clearAlert();
    this.hud?.update(sim, 0, 0);
    sound.setBgmWanted(false);
    sound.play(sum.victory ? 'win' : 'lose', 1);

    // 有复活机会时暂缓上传中途死亡成绩；彻底结束或复活后再上传最终成绩
    if (endless) {
      // 无尽模式分数不计入限时排行榜，避免和 90 秒成绩混排
      this.pendingSoloSubmit = null;
    } else if (canRevive) {
      if (hasServer) this.pendingSoloSubmit = { name: this.nickname, summary: sum };
    } else if (sum.time < 1) {
      this.updateSoloRankText(sum, '本局时间太短，未上传排行');
    } else if (!hasServer) {
      this.updateSoloRankText(sum, '离线模式 · 仅保存本地');
    } else {
      submitSoloScore(Platform.requestJson, this.nickname, sum)
        .then((res) => this.updateSoloRankText(sum, `云端排名 #${res.rank}`))
        .catch(() => this.updateSoloRankText(sum, '离线模式 · 仅保存本地'));
    }
  }

  private updateSoloRankText(sum: RunSummary, text: string): void {
    if (this.state !== 'over' || this.online || !this.overCtx || this.overCtx.sum !== sum) return;
    this.overCtx.extra = { ...this.overCtx.extra, rankText: text };
    this.panels?.showOver(sum, this.overCtx.best, this.overCtx.isNew, this.overCtx.extra);
  }

  private flushPendingSoloSubmit(): void {
    const p = this.pendingSoloSubmit;
    this.pendingSoloSubmit = null;
    if (!p) return;
    submitSoloScore(Platform.requestJson, p.name, p.summary).catch(() => {});
  }

  // ===== 选卡 / 复活 / 结算按钮 =====
  private onPrimaryAction(): void {
    if (this.mockAdLife > 0) return;
    if (this.state === 'over') {
      this.onRetryTap();
      return;
    }
    if (this.state === 'menu') this.startSolo();
  }

  private onPickTap(index: number): void {
    if (this.state !== 'pick') return;
    sound.unlock();
    if (this.online) {
      if (this.waitingChoice || !this.pickMsg || this.pickMsg.pending <= 0) return;
      sound.play('click', 0.8);
      const msg = this.pickMsg;
      this.waitingChoice = true;
      this.panels?.showWaitingChoice(msg.level, msg.mateDone, this.duelMode);
      this.net.choose(index);
      return;
    }
    const sim = this.sim;
    if (!sim || !sim.choose(index)) return;
    sound.play('click', 0.8);
    this.resolveDuelAiPicks();
    if (sim.phase === 'levelup' && sim.pendingFor(0) > 0) {
      this.panels?.showPick(sim.choices, sim.player.level, sim.rerolls, this.soloPickSub(), this.pickSlotsFor(sim.player), MAX_SLOTS);
    } else {
      this.panels?.hideAll();
      this.state = 'play';
    }
  }

  private onRerollTap(): void {
    if (this.state !== 'pick') return;
    if (this.online) {
      if (this.waitingChoice || !this.pickMsg || this.pickMsg.pending <= 0) return;
      sound.play('click', 0.8);
      this.net.reroll();
      return;
    }
    const sim = this.sim;
    if (!sim || !sim.reroll()) return;
    sound.play('click', 0.8);
    this.panels?.showPick(sim.choices, sim.player.level, sim.rerolls, this.soloPickSub(), this.pickSlotsFor(sim.player), MAX_SLOTS);
  }

  private onReviveTap(): void {
    if (this.state !== 'over' || this.online || !this.sim) return;
    const sim = this.sim;
    if (!this.overCtx || !this.overCtx.extra.canRevive || sim.victory || sim.reviveUsed) return;
    if (!Platform.rewardedAdAvailable()) {
      this.showToast('广告暂不可用');
      return;
    }
    // 复活则丢弃这次中途死亡成绩，等本局真正结束后只上传一次最终成绩
    this.pendingSoloSubmit = null;
    Platform.showRewardedAd((ok, reason) => {
      if (!ok) {
        this.showToast(reason || '需看完完整视频才能复活');
        return;
      }
      if (this.state !== 'over' || this.online || this.sim !== sim) return;
      if (!sim.revive()) {
        this.showToast('当前无法复活');
        return;
      }
      this.soloDone = false;
      this.overCtx = null;
      this.panels?.hideAll();
      this.state = 'play';
      this.acc = 0;
      this.hud?.alert('复活成功！');
      sound.setBgmWanted(true);
      this.world?.onEvent({ type: 'revive', x: sim.player.x, y: sim.player.y, slot: 0 });
      sound.play('revive', 1);
    });
  }

  private onRetryTap(): void {
    if (this.state !== 'over') return;
    sound.unlock();
    if (this.online) {
      if (this.rematchSent) return;
      this.rematchSent = true;
      this.net.setReady(true);
      this.panels?.setRematchLabel('等待队友…');
      return;
    }
    this.flushPendingSoloSubmit();
    if (this.duelMode) {
      this.startDuelSolo();
      return;
    }
    this.startSolo(this.endless);
  }

  private onOverHome(): void {
    if (this.state !== 'over') return;
    if (this.online) {
      this.net.leaveRoom();
      this.room = null;
      this.enterMenu();
      return;
    }
    this.flushPendingSoloSubmit();
    this.enterMenu();
  }

  private onHudExit(): void {
    if (this.state !== 'play' && this.state !== 'pick') return;
    if (this.online) {
      this.net.leaveRoom();
      this.room = null;
      this.enterMenu();
      this.showToast('已退出对局，角色由电脑托管至本局结束');
      return;
    }
    this.enterMenu();
  }

  // ===== 联机对局更新与渲染 =====
  private updateOnlinePlay(d: number, dt: number): void {
    const rs = this.renderSim;
    if (!rs) return;
    const you = this.net.you;
    const snap = this.net.buffer.sample(Date.now());
    if (snap) {
      // 同一份快照（16ms 缓存）不必重复套用，省掉一半的数组/对象分配
      if (snap !== this.lastSnap) {
        this.lastSnap = snap;
        applySnapshotToSim(rs, snap);
      }
      const sp = rs.players[you];
      if (sp) {
        if (!this.predReady || this.predSlot !== you) {
          this.predX = sp.x;
          this.predY = sp.y;
          this.predReady = true;
          this.predSlot = you;
        }
        if (rs.phase === 'playing' && !sp.eliminated) {
          const speed = PLAYER_BASE.speed * sp.speedMul * (sp.downed ? COOP.CRAWL_MUL : 1);
          this.predX += this.moveX * speed * d;
          this.predY += this.moveY * speed * d;
          const bx = rs.w / 2 - 26;
          const by = rs.h / 2 - 26;
          this.predX = Math.max(-bx, Math.min(bx, this.predX));
          this.predY = Math.max(-by, Math.min(by, this.predY));
          const errX = sp.x - this.predX;
          const errY = sp.y - this.predY;
          const err = Math.hypot(errX, errY);
          if (err > PREDICT_SNAP_DIST) {
            this.predX = sp.x;
            this.predY = sp.y;
          } else {
            const k = Math.min(1, d * 9);
            this.predX += errX * k;
            this.predY += errY * k;
          }
          sp.x = this.predX;
          sp.y = this.predY;
        }
      }
    }
    this.net.sendMove(this.moveX, this.moveY);
    this.updateHudNetTag();
    this.world?.render(rs, dt, you, this.playerNames);
    this.scrollBg();
    this.hud?.update(rs, dt, you);
  }

  private renderFrozen(dt: number): void {
    if (this.online) {
      const rs = this.renderSim;
      if (!rs) return;
      this.world?.render(rs, dt, this.net.you, this.playerNames);
      this.scrollBg();
      this.hud?.update(rs, dt, this.net.you);
    } else if (this.sim) {
      this.world?.render(this.sim, dt, 0);
      this.hud?.update(this.sim, dt, 0);
    }
  }

  private updateHudNetTag(): void {
    const code = this.room?.code ?? '----';
    let tag: string;
    if (this.netState === 'reconnecting') tag = `房号 ${code} · 重连中…`;
    else if (this.net.state === 'offline') tag = `房号 ${code} · 掉线`;
    else tag = `房号 ${code} · ${this.net.rtt > 0 ? this.net.rtt + 'ms' : '同步中'}`;
    if (tag !== this.lastHudNetTag) {
      this.lastHudNetTag = tag;
      this.hud?.setNetTag(tag);
    }
  }

  // ===== 排行榜 =====
  private openRank(tab: RankTab, backTo: 'menu' | 'over'): void {
    sound.unlock();
    this.rankBackTo = backTo;
    this.rankTab = tab;
    this.state = 'rank';
    this.releaseJoy();
    if (backTo === 'menu') this.panels?.hideAll();
    this.refreshRank();
  }

  private refreshRank(): void {
    const tab = this.rankTab;
    if (!resolveServerUrls().wsUrl) {
      this.onlinePanels?.showRank(tab, [], '排行榜需要配置联机服务器后可用');
      return;
    }
    this.onlinePanels?.showRank(tab, null, '加载中…');
    fetchLeaderboard(Platform.requestJson, tab, 20)
      .then((entries) => {
        if (this.state === 'rank' && this.rankTab === tab) {
          this.onlinePanels?.showRank(tab, entries, entries.length ? '' : '还没有上榜记录，快来打第一局！');
        }
      })
      .catch(() => {
        if (this.state === 'rank' && this.rankTab === tab) {
          this.onlinePanels?.showRank(tab, [], '排行榜加载失败，点击刷新重试');
        }
      });
  }

  private onRankTab(tab: RankTab): void {
    if (tab === this.rankTab) return;
    this.rankTab = tab;
    this.refreshRank();
  }

  private onRankBack(): void {
    if (this.state !== 'rank') return;
    if (this.rankBackTo === 'over' && this.overCtx) {
      this.state = 'over';
      this.onlinePanels?.hideAll();
      return;
    }
    this.enterMenu();
  }

  // ===== 静音 / 昵称 / Toast / 模拟广告 =====
  private toggleMute(): void {
    this.muted = !this.muted;
    Platform.saveMuted(this.muted);
    sound.setMuted(this.muted);
    if (this.state === 'menu') this.refreshMenuChrome();
  }

  private rerollName(): void {
    const fresh = '幸存者' + String(1000 + Math.floor(Math.random() * 9000));
    Platform.saveName(fresh);
    this.nickname = fresh;
    this.refreshMenuChrome();
  }

  private showToast(text: string, life = 2.4): void {
    if (!this.toastLabel) return;
    this.toastLabel.string = text;
    this.toastLife = life;
    this.toastRoot.active = true;
    this.toastRoot.setSiblingIndex(this.node.children.length - 1);
    this.mockAdRoot?.setSiblingIndex(this.node.children.length - 1);
  }

  private startMockAd(done: (ok: boolean) => void): void {
    this.mockAdDone = done;
    this.mockAdLife = MOCK_AD_SECONDS;
    this.mockAdRoot.active = true;
    this.mockAdRoot.setSiblingIndex(this.node.children.length - 1);
  }

  private cancelMockAd(): void {
    this.mockAdDone = null;
    this.mockAdLife = 0;
    if (this.mockAdRoot) this.mockAdRoot.active = false;
  }

  // ===== 主循环 =====
  update(deltaTime: number): void {
    const d = Math.min(Math.max(deltaTime, 0), 0.05);
    sound.update(deltaTime);
    this.net?.update(deltaTime);

    if (this.toastLife > 0) {
      this.toastLife -= deltaTime;
      if (this.toastLife <= 0 && this.toastRoot) this.toastRoot.active = false;
    }
    if (this.mockAdLife > 0) {
      this.mockAdLife -= deltaTime;
      if (this.mockAdLabel) this.mockAdLabel.string = this.mockAdLife > 0.35 ? '这是浏览器预览的占位广告\n倒计时结束后自动复活' : '复活中…';
      if (this.mockAdLife <= 0) {
        const done = this.mockAdDone;
        this.mockAdDone = null;
        if (this.mockAdRoot) this.mockAdRoot.active = false;
        if (done) done(true);
      }
    }

    this.healStalePick(deltaTime);

    if (this.state === 'play') {
      this.readMovement();
      if (this.online) this.updateOnlinePlay(d, deltaTime);
      else this.updateSoloPlay(d, deltaTime);
    } else if (this.state === 'pick' || this.state === 'over') {
      this.renderFrozen(deltaTime);
    }
  }

  // 兜底：服务端已恢复 playing（以快照相位为准），但客户端仍停在选卡遮罩时自动收起，
  // 避免丢失 play 消息后一直卡在暂停界面。
  private healStalePick(dt: number): void {
    if (!this.online || this.state !== 'pick') {
      this.stalePickMs = 0;
      return;
    }
    const snap = this.net.buffer.sample(Date.now());
    if (!snap || snap.phase !== 0) {
      this.stalePickMs = 0;
      return;
    }
    this.stalePickMs += dt * 1000;
    if (this.stalePickMs < 400) return;
    this.stalePickMs = 0;
    this.waitingChoice = false;
    this.pickMsg = null;
    this.state = 'play';
    this.panels?.hideAll();
    this.showToast('已同步队友进度');
  }

  // ===== 输入：摇杆在触摸点起摇，键盘支持 WASD / 方向键 =====
  private readMovement(): void {
    if (this.joyOn) return;
    let mx = 0;
    let my = 0;
    if (this.keys.has(KeyCode.KEY_A) || this.keys.has(KeyCode.ARROW_LEFT)) mx -= 1;
    if (this.keys.has(KeyCode.KEY_D) || this.keys.has(KeyCode.ARROW_RIGHT)) mx += 1;
    if (this.keys.has(KeyCode.KEY_W) || this.keys.has(KeyCode.ARROW_UP)) my += 1;
    if (this.keys.has(KeyCode.KEY_S) || this.keys.has(KeyCode.ARROW_DOWN)) my -= 1;
    const len = Math.hypot(mx, my);
    if (len > 1) {
      mx /= len;
      my /= len;
    }
    this.moveX = mx;
    this.moveY = my;
  }

  private onTouchStart(e: EventTouch): void {
    sound.unlock();
    if (this.state !== 'play' || this.joyId !== -1) return;
    const id = e.getID();
    if (id === null) return;
    const loc = e.getUILocation();
    const x = loc.x - this.visW / 2;
    const y = loc.y - this.visH / 2;
    if (this.hud?.isExitTouch(x, y)) return;
    this.joyId = id;
    this.joyX = x;
    this.joyY = y;
    this.joyOn = true;
    this.applyJoy(0, 0);
  }

  private onTouchMove(e: EventTouch): void {
    if (this.state !== 'play' || e.getID() !== this.joyId) return;
    const loc = e.getUILocation();
    const dx = loc.x - this.visW / 2 - this.joyX;
    const dy = loc.y - this.visH / 2 - this.joyY;
    const d = Math.hypot(dx, dy);
    if (d < 6) {
      this.applyJoy(0, 0);
      return;
    }
    const k = d > JOY_RADIUS ? JOY_RADIUS / d : 1;
    this.applyJoy((dx * k) / JOY_RADIUS, (dy * k) / JOY_RADIUS);
  }

  private onTouchEnd(e: EventTouch): void {
    if (e.getID() === this.joyId) this.releaseJoy();
  }

  private applyJoy(mx: number, my: number): void {
    this.moveX = mx;
    this.moveY = my;
    if (!this.online && this.sim) this.sim.setMove(mx, my);
    if (this.online && this.net) this.net.sendMove(mx, my);
    this.hud?.setJoy(true, this.joyX, this.joyY, mx, my);
  }

  private releaseJoy(): void {
    this.joyId = -1;
    this.joyOn = false;
    this.moveX = 0;
    this.moveY = 0;
    if (!this.online && this.sim) this.sim.setMove(0, 0);
    if (this.online && this.net && this.net.state === 'connected') this.net.sendMove(0, 0);
    this.hud?.setJoy(false, 0, 0, 0, 0);
  }

  private onKeyDown(e: EventKeyboard): void {
    const kc = e.keyCode;
    sound.unlock();
    if (kc === KeyCode.KEY_M) {
      this.toggleMute();
      return;
    }
    if (this.state === 'join') {
      if (kc >= KeyCode.DIGIT_0 && kc <= KeyCode.DIGIT_9) this.onKeypad('digit', String(kc - KeyCode.DIGIT_0));
      else if (kc >= 96 && kc <= 105) this.onKeypad('digit', String(kc - 96));
      else if (kc === KeyCode.BACKSPACE) this.onKeypad('back');
      else if (kc === KeyCode.ENTER) this.onJoinSubmit();
      else if (kc === KeyCode.ESCAPE) this.onJoinBack();
      return;
    }
    if (this.state === 'room') {
      if (kc === KeyCode.ESCAPE) this.onRoomBack();
      else if (kc === KeyCode.ENTER && this.room && this.room.phase === 'lobby') this.onToggleReady();
      return;
    }
    if (this.state === 'rank') {
      if (kc === KeyCode.ESCAPE) this.onRankBack();
      return;
    }
    if (this.state === 'over') {
      if (this.mockAdLife > 0) return;
      if (kc === KeyCode.ENTER || kc === KeyCode.KEY_R) this.onPrimaryAction();
      else if (kc === KeyCode.ESCAPE) this.onOverHome();
      else if (kc === KeyCode.KEY_A && !this.online) this.onReviveTap();
      return;
    }
    if (this.state === 'menu') {
      if (kc === KeyCode.ENTER) this.startSolo();
      return;
    }
    if (this.state === 'play' || this.state === 'pick') {
      this.keys.add(kc);
      if (kc === KeyCode.ESCAPE) this.onHudExit();
    }
  }

  private onKeyUp(e: EventKeyboard): void {
    this.keys.delete(e.keyCode);
  }

  private onAppHide(): void {
    this.releaseJoy();
    sound.onHide();
  }

  private onAppShow(): void {
    sound.onShow();
    if (this.online && (this.state === 'play' || this.state === 'pick')) {
      if (this.net.state === 'offline' || this.net.state === 'reconnecting') this.net.reconnectNow();
    }
  }

  // ===== 自动化测试只读/调试钩子（仅在 URL 带 ?e2e=1 时启用） =====
  private setupDebugHooks(): void {
    const g: any = globalThis;
    g.__gameDebug = {
      state: () => this.state,
      mode: () => this.mode,
      online: () => this.online,
      name: () => this.nickname,
      net: () => ({ state: this.net.state, rtt: this.net.rtt, you: this.net.you, room: this.room, connected: this.net.connected }),
      roomCode: () => this.room?.code ?? '',
      serverUrls: () => resolveServerUrls(),
      sound: () => sound.stats(),
      netMsgs: () => this.net.msgCounts,
      ui: () => ({ w: this.visW, h: this.visH }),
      simState: () => {
        const s = this.online ? this.renderSim : this.sim;
        if (!s) return null;
        return {
          phase: s.phase,
          t: s.t,
          timeLeft: s.timeLeft,
          score: s.liveScore,
          kills: s.kills,
          victory: s.victory,
          playerCount: s.playerCount,
          reviveUsed: s.reviveUsed,
          players: s.players.map((p) => ({
            slot: p.slot,
            x: p.x,
            y: p.y,
            hp: p.hp,
            maxHp: p.maxHp,
            downed: p.downed,
            eliminated: p.eliminated,
            ai: p.ai,
            bleedOut: p.bleedOut,
            reviveProgress: p.reviveProgress,
            kills: p.kills,
            level: p.level,
            speedMul: p.speedMul,
          })),
          enemyCount: s.enemies.length,
          gemCount: s.gems.length,
        };
      },
      debug: (msg: any) => this.net?.sendDebug(msg),
      setMove: (mx: number, my: number) => {
        this.joyOn = true;
        this.moveX = mx;
        this.moveY = my;
      },
      soloXp: (v: number) => {
        if (!this.online && this.sim) this.sim.addXp(v);
      },
      soloHurt: (amount: number) => {
        if (!this.online && this.sim) {
          this.sim.hurt(amount, 0);
          this.consumeSoloEvents();
        }
      },
      soloTime: (t: number) => {
        if (!this.online && this.sim) this.sim.t = t;
      },
      // e2e 用：直接发放技能，便于验证融合与满槽
      grant: (id: string, lv = 1) => {
        if (this.online || !this.sim) return false;
        const p = this.sim.player;
        if ((WEAPONS as Record<string, unknown>)[id]) p.weapons[id as keyof typeof p.weapons] = { lv, t: 0.2 };
        else p.passives[id as keyof typeof p.passives] = lv;
        return true;
      },
      slots: () => {
        if (!this.sim) return null;
        const p = this.sim.player;
        const w: string[] = [];
        for (const k of Object.keys(p.weapons)) w.push(k + ':' + p.weapons[k as keyof typeof p.weapons]!.lv);
        const ps: string[] = [];
        for (const k of Object.keys(p.passives)) ps.push(k + ':' + p.passives[k as keyof typeof p.passives]);
        return { used: ownedSlots(p), weapons: w, passives: ps };
      },
      canRevive: () => this.panels?.overCanRevive() ?? false,
      // e2e 用：在玩家周围直接刷指定敌人 / 触发事件 / 强制弹出带取舍卡的升级面板
      soloSpawn: (kind: string, dx = 0, dy = 0, hpFrac = 1) => {
        if (this.online || !this.sim) return null;
        const e = this.sim.spawnEnemy(kind as EnemyKind, this.sim.player.x + dx, this.sim.player.y + dy);
        if (hpFrac < 1) e.hp = e.maxHp * hpFrac;
        return e.id;
      },
      soloEvent: (kind: 'pod' | 'hazard') => {
        if (this.online || !this.sim) return false;
        const s = this.sim as unknown as { spawnPod(): void; spawnHazard(): void };
        if (kind === 'pod') s.spawnPod();
        else s.spawnHazard();
        return true;
      },
      soloForceDeal: () => {
        if (this.online || !this.sim) return false;
        const s = this.sim;
        s.pendingBy[0] = Math.max(1, s.pendingBy[0]);
        for (let i = 0; i < 60; i++) {
          s.choicesBy[0] = rollUpgrades(s, 0);
          if (s.choicesBy[0].some((o) => o.kind === 'deal')) break;
        }
        s.phase = 'levelup';
        // 面板可能已经开着（自然升级），重新刷一次才能显示新掷出的卡
        this.toSoloPick();
        return s.choicesBy[0].some((o) => o.kind === 'deal');
      },
      // e2e 用：1v1 决斗人机练习
      duelStart: () => {
        this.startDuelSolo();
        return true;
      },
      duelState: () => {
        const s = this.online ? this.renderSim : this.sim;
        if (!s || !s.duel) return null;
        return {
          round: s.round,
          score: [s.score[0], s.score[1]],
          roundPhase: s.roundPhase,
          breakT: s.breakT,
          t: s.t,
          winner: s.duelWinner,
          phase: s.phase,
          hp: s.players.map((p) => Math.round(p.hp)),
          maxHp: s.players.map((p) => p.maxHp),
          dmg: [Math.round(s.duelDamage[0]), Math.round(s.duelDamage[1])],
          level: s.players.map((p) => p.level),
        };
      },
      // 让指定一方赢下本回合：0 = 玩家赢，1 = AI 赢
      duelKill: (loser: number) => {
        if (this.online || !this.sim || !this.sim.duel) return false;
        const s = this.sim;
        if (s.phase !== 'playing' || s.roundPhase !== 'fight') return false;
        const w = loser === 0 ? 1 : 0;
        s.players[loser].invuln = 0;
        // 绕过相位护盾，保证补刀一定生效（仅调试接口）
        s.players[loser].passives.phase = 0;
        s.players[loser].shieldTimer = 0;
        s.players[loser].hp = 1;
        const g = s.enemies.find((e) => e.ghost === loser);
        if (!g) return false;
        s.hit(g, 999, 'pulse', 0, 0, 0, w);
        return true;
      },
      // 截图/联调用：给某一方一段无敌时间（秒），0 表示立刻取消
      duelInvuln: (slot: number, t: number) => {
        if (this.online || !this.sim || !this.sim.duel) return false;
        const p = this.sim.players[slot];
        if (!p) return false;
        p.invuln = t;
        return true;
      },
    };
  }
}


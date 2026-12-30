import type { GameSocket } from '../net/NetClient';
import { resolveServerUrls } from '../net/config';

declare const tt: any;
declare const tap: any;

const BEST_KEY = 'survive90.best';
const NAME_KEY = 'survive90.name';
const MUTE_KEY = 'survive90.muted';
const NET_TOKEN_KEY = 'survive90.netToken';
const AD_UNIT_KEY = 'survive90.adUnitId';

// 抖音激励视频广告位 ID：上线前填入或运行时 localStorage 设置 survive90.adUnitId
export const AD_UNIT_ID = '';

type MockAdRunner = (done: (ok: boolean) => void) => void;

let mockAdRunner: MockAdRunner | null = null;
let netTokenMem = '';
let rewardedAd: any = null;
let adInFlight = false;

function ttApi(): any {
  return typeof tt !== 'undefined' && tt ? tt : null;
}

// TapTap H5 容器会在页面加载阶段注入全局 tap；官方推荐的判定方式见 H5 引擎适配文档
function tapApi(): any {
  return typeof tap !== 'undefined' && tap && typeof tap.login === 'function' ? tap : null;
}

// 小游戏平台接口：抖音 tt 优先，其次 TapTap tap；普通浏览器返回 null
function miniApi(): any {
  return ttApi() || tapApi();
}

// 是否配置了真实激励视频（平台接口 + 广告位 ID）。抖音上线前必须填；TapTap 可留空走免费复活
function hasRealAd(): boolean {
  const api = miniApi();
  return !!api && typeof api.createRewardedVideoAd === 'function' && !!adUnitId();
}

function localStore(): any {
  try {
    return (globalThis as any).localStorage ?? null;
  } catch (e) {
    return null;
  }
}

function sessionStore(): any {
  try {
    return (globalThis as any).sessionStorage ?? null;
  } catch (e) {
    return null;
  }
}

function storageGet(key: string): string {
  try {
    const api = miniApi();
    if (api) {
      const v = api.getStorageSync(key);
      return v === '' || v === null || v === undefined ? '' : String(v);
    }
    return localStore()?.getItem(key) ?? '';
  } catch (e) {
    return '';
  }
}

function storageSet(key: string, value: string): void {
  try {
    const api = miniApi();
    if (api) api.setStorageSync(key, value);
    else localStore()?.setItem(key, value);
  } catch (e) {
    // 存储失败不影响本局
  }
}

function adUnitId(): string {
  return AD_UNIT_ID || storageGet(AD_UNIT_KEY);
}

export const Platform = {
  storageGet,
  storageSet,

  loadBest(): number {
    const v = Number(storageGet(BEST_KEY));
    return Number.isFinite(v) && v > 0 ? v : 0;
  },

  saveBest(score: number): void {
    storageSet(BEST_KEY, String(Math.round(score)));
    const api = ttApi();
    if (api && typeof api.setUserCloudStorage === 'function') {
      try {
        api.setUserCloudStorage({
          KVDataList: [{ key: 'survive90_best', value: String(Math.round(score)) }],
          fail: () => {},
        });
      } catch (e) {
        // 未开通云存储权限时静默跳过，云端排行榜仍由自有后端提供
      }
    }
  },

  loadName(): string {
    const cur = storageGet(NAME_KEY);
    if (cur) return cur;
    const fresh = '幸存者' + String(1000 + Math.floor(Math.random() * 9000));
    storageSet(NAME_KEY, fresh);
    return fresh;
  },

  saveName(name: string): void {
    const clean = name.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 12) || '幸存者';
    storageSet(NAME_KEY, clean);
  },

  loadMuted(): boolean {
    return storageGet(MUTE_KEY) === '1';
  },

  saveMuted(muted: boolean): void {
    storageSet(MUTE_KEY, muted ? '1' : '0');
  },

  loadNetToken(): string {
    if (netTokenMem) return netTokenMem;
    try {
      const api = miniApi();
      const v = api ? api.getStorageSync(NET_TOKEN_KEY) : sessionStore()?.getItem(NET_TOKEN_KEY);
      return v ? String(v) : '';
    } catch (e) {
      return '';
    }
  },

  saveNetToken(token: string): void {
    netTokenMem = token;
    try {
      const api = miniApi();
      if (api) api.setStorageSync(NET_TOKEN_KEY, token);
      else sessionStore()?.setItem(NET_TOKEN_KEY, token);
    } catch (e) {
      // sessionStorage 不可用时内存仍然有效
    }
  },

  vibrate(): void {
    const api = miniApi();
    if (api && typeof api.vibrateShort === 'function') {
      try {
        api.vibrateShort({ type: 'light' });
      } catch (e) {
        // 部分机型不支持震动
      }
    }
  },

  vibrateHeavy(): void {
    const api = miniApi();
    if (api && typeof api.vibrateShort === 'function') {
      try {
        api.vibrateShort({ type: 'medium' });
      } catch (e) {
        // ignore
      }
    }
  },

  initShare(getRoomCode?: () => string | null): void {
    const api = ttApi();
    if (!api || typeof api.onShareAppMessage !== 'function') return;
    try {
      if (typeof api.showShareMenu === 'function') api.showShareMenu();
      api.onShareAppMessage(() => {
        const code = getRoomCode ? getRoomCode() : null;
        if (code) return { title: `来组队打 90 秒！房间码 ${code}`, query: 'room=' + code };
        return { title: '90 秒生存挑战，来试试你能撑多久' };
      });
    } catch (e) {
      // 分享接口缺失就静默跳过
    }
  },

  getLaunchRoomCode(): string {
    try {
      const loc = (globalThis as any).location;
      if (loc && typeof loc.search === 'string') {
        const r = new URLSearchParams(loc.search).get('room');
        if (r) {
          const digits = r.replace(/\D/g, '');
          if (digits.length === 4) return digits;
        }
      }
      const api = miniApi();
      if (api) {
        const opts = (typeof api.getEnterOptionsSync === 'function' ? api.getEnterOptionsSync() : null)
          ?? (typeof api.getLaunchOptionsSync === 'function' ? api.getLaunchOptionsSync() : null);
        const raw = opts?.query?.room;
        if (raw) {
          const digits = String(raw).replace(/\D/g, '');
          if (digits.length === 4) return digits;
        }
      }
    } catch (e) {
      // ignore
    }
    return '';
  },

  // 复制文本：抖音 setClipboardData 或浏览器 clipboard，失败返回 false
  async copyText(text: string): Promise<boolean> {
    const api = miniApi();
    if (api && typeof api.setClipboardData === 'function') {
      return new Promise<boolean>((resolve) => {
        try {
          api.setClipboardData({
            data: text,
            success: () => resolve(true),
            fail: () => resolve(false),
          });
        } catch (e) {
          resolve(false);
        }
      });
    }
    try {
      const nav = (globalThis as any).navigator;
      if (nav?.clipboard?.writeText) {
        await nav.clipboard.writeText(text);
        return true;
      }
    } catch (e) {
      // 走降级方案
    }
    try {
      const doc = (globalThis as any).document;
      if (doc) {
        const ta = doc.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        doc.body.appendChild(ta);
        ta.select();
        const ok = doc.execCommand('copy');
        doc.body.removeChild(ta);
        return !!ok;
      }
    } catch (e) {
      // ignore
    }
    return false;
  },

  // 邀请好友进房：抖音发分享卡片（带 query.room），浏览器复制邀请链接
  async shareRoom(code: string): Promise<'shared' | 'copied' | 'code'> {
    const api = ttApi();
    if (api && typeof api.shareAppMessage === 'function') {
      try {
        api.shareAppMessage({
          title: `来《90秒生存》和我组队！房间码 ${code}`,
          query: 'room=' + code,
        });
        return 'shared';
      } catch (e) {
        // 走复制兜底
      }
    }
    let url = '';
    try {
      const loc = (globalThis as any).location;
      if (loc && loc.origin && loc.origin !== 'null') url = `${loc.origin}${loc.pathname}?room=${code}`;
    } catch (e) {
      // ignore
    }
    if (url && (await this.copyText(url))) return 'copied';
    if (await this.copyText(code)) return 'copied';
    return 'code';
  },

  isTt(): boolean {
    return !!ttApi();
  },

  // 运行在 TapTap H5 容器里（tap.login 可用）
  isTap(): boolean {
    return !!tapApi();
  },

  // TapTap H5 容器顶部安全区（CSS 像素）：容器已把系统安全区与右上角胶囊底部合并进 env(safe-area-inset-top)，
  // 老容器再用 tap.getMenuButtonBoundingClientRect().bottom 兜底（二者取最大，绝不叠加）；普通浏览器为 0
  safeTopInset(): number {
    try {
      let css = 0;
      const doc = (globalThis as any).document;
      if (doc && doc.body && typeof doc.createElement === 'function') {
        const probe = doc.createElement('div');
        probe.style.cssText = 'position:fixed;top:0;left:0;width:0;height:env(safe-area-inset-top,0px);visibility:hidden;pointer-events:none;';
        doc.body.appendChild(probe);
        const h = typeof probe.getBoundingClientRect === 'function' ? probe.getBoundingClientRect().height : 0;
        doc.body.removeChild(probe);
        if (Number.isFinite(h) && h > 0) css = h;
      }
      const api = tapApi();
      if (api && typeof api.getMenuButtonBoundingClientRect === 'function') {
        const bottom = Number(api.getMenuButtonBoundingClientRect()?.bottom);
        if (Number.isFinite(bottom) && bottom > css) css = bottom;
      }
      return css;
    } catch (e) {
      return 0;
    }
  },

  // 浏览器预览 / 未配置广告位的 TapTap 上架包：复活不播广告，直接免费复活
  isMockAd(): boolean {
    return !ttApi() && !hasRealAd();
  },

  rewardedAdAvailable(): boolean {
    // 抖音：必须配置广告位才给复活入口；TapTap / 浏览器：有广告位走激励视频，没有就免费复活
    if (ttApi()) return hasRealAd();
    return true;
  },

  setMockAdRunner(fn: MockAdRunner | null): void {
    mockAdRunner = fn;
  },

  // 只在完整播放（isEnded）后回调 true；任何关闭中途/加载失败都不发奖励
  showRewardedAd(onResult: (ok: boolean, reason?: string) => void): void {
    const tt = ttApi();
    const api = tt || tapApi();
    if (!api) {
      if (mockAdRunner) mockAdRunner((ok) => onResult(ok));
      else setTimeout(() => onResult(true), 50);
      return;
    }
    const unit = adUnitId();
    if (typeof api.createRewardedVideoAd !== 'function' || !unit) {
      if (tt) {
        onResult(false, '广告位 ID 未配置');
        return;
      }
      // TapTap 上架包未配置广告位：免费复活，不弹占位广告
      setTimeout(() => onResult(true), 50);
      return;
    }
    if (adInFlight) {
      onResult(false, '广告正在播放中');
      return;
    }
    adInFlight = true;

    let ad = rewardedAd;
    if (!ad) {
      try {
        ad = api.createRewardedVideoAd({ adUnitId: unit });
        rewardedAd = ad;
      } catch (e) {
        adInFlight = false;
        onResult(false, '广告初始化失败');
        return;
      }
    }

    let finished = false;
    const finish = (ok: boolean, reason?: string) => {
      if (finished) return;
      finished = true;
      adInFlight = false;
      try {
        if (typeof ad.offClose === 'function') ad.offClose(onClose);
        if (typeof ad.offError === 'function') ad.offError(onError);
      } catch (e) {
        // ignore
      }
      onResult(ok, reason);
    };
    const onClose = (res: any) => {
      if (res && res.isEnded) finish(true);
      else finish(false, '需看完完整视频才能复活');
    };
    const onError = () => finish(false, '广告加载失败，请稍后再试');

    try {
      ad.onClose(onClose);
      ad.onError(onError);
      const p = ad.show();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          const lp = ad.load();
          if (lp && typeof lp.then === 'function') {
            lp.then(() => ad.show()).catch(() => finish(false, '广告暂未准备好'));
          } else {
            finish(false, '广告暂未准备好');
          }
        });
      }
    } catch (e) {
      finish(false, '广告播放异常');
    }
  },

  // 自动化测试开关：URL ?e2e=1 或抖音启动参数 e2e=1
  isE2E(): boolean {
    const loc = (globalThis as any).location;
    if (loc && typeof loc.search === 'string' && /[?&]e2e=1\b/.test(loc.search)) return true;
    const api = miniApi();
    if (api) {
      const opts =
        (typeof api.getEnterOptionsSync === 'function' ? api.getEnterOptionsSync() : null) ||
        (typeof api.getLaunchOptionsSync === 'function' ? api.getLaunchOptionsSync() : null);
      if (String(opts?.query?.e2e ?? '') === '1') return true;
    }
    return false;
  },

  // 统一 WebSocket：抖音用 tt.connectSocket 的 SocketTask，浏览器/Cocos Web 用原生 WebSocket
  createSocket(url: string): GameSocket {
    const api = ttApi();
    if (api && typeof api.connectSocket === 'function') {
      const task = api.connectSocket({ url, tcpNoDelay: true });
      try {
        task.binaryType = 'arraybuffer';
      } catch (e) {
        // ignore
      }
      let opened = false;
      const sock: GameSocket = {
        binaryType: 'arraybuffer',
        get readyState() {
          return opened ? 1 : 0;
        },
        onopen: null,
        onmessage: null,
        onclose: null,
        onerror: null,
        send(data: string | ArrayBuffer) {
          task.send({ data });
        },
        close() {
          opened = false;
          task.close({});
        },
      };
      task.onOpen(() => {
        opened = true;
        sock.onopen?.();
      });
      task.onMessage((ev: any) => {
        sock.onmessage?.({ data: ev?.data });
      });
      task.onClose(() => {
        opened = false;
        sock.onclose?.({});
      });
      task.onError((ev: any) => {
        sock.onerror?.(ev);
      });
      return sock;
    }

    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    return ws as unknown as GameSocket;
  },

  // 统一 HTTP JSON：抖音 tt.request 或浏览器 fetch，自动拼接联机服务器地址
  requestJson(method: 'GET' | 'POST', path: string, body?: unknown): Promise<any> {
    const base = resolveServerUrls().httpBase;
    const url = base ? base.replace(/\/+$/, '') + path : path;
    const api = ttApi();
    if (!base && !api) return Promise.reject(new Error('未配置联机服务器地址'));
    if (api && typeof api.request === 'function') {
      return new Promise<any>((resolve, reject) => {
        try {
          api.request({
            url,
            method,
            data: body ?? {},
            header: { 'content-type': 'application/json' },
            timeout: 8000,
            success: (res: any) => {
              const d = res?.data;
              if (res.statusCode >= 200 && res.statusCode < 300 && !(d && d.ok === false)) resolve(d);
              else reject(new Error(d?.message || '服务器返回 ' + res.statusCode));
            },
            fail: (err: any) => reject(new Error(err?.errMsg || '网络连接失败')),
          });
        } catch (e: any) {
          reject(e);
        }
      });
    }

    return new Promise<any>((resolve, reject) => {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = setTimeout(() => {
        try {
          ctrl?.abort();
        } catch (e) {
          // ignore
        }
      }, 8000);
      fetch(url, {
        method,
        headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: ctrl?.signal,
      })
        .then(async (res) => {
          clearTimeout(timer);
          const data = await res.json().catch(() => ({}));
          if (res.ok && data?.ok !== false) resolve(data);
          else reject(new Error(data?.message || '服务器返回 ' + res.status));
        })
        .catch((err) => {
          clearTimeout(timer);
          reject(new Error(err?.message || '无法连接排行榜服务器'));
        });
    });
  },
};

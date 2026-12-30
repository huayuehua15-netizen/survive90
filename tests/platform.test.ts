// TapTap H5 上架包的平台适配测试：tap 注入后的存储、复活广告、安全区，以及联机服务器地址推导
import test from 'node:test';
import assert from 'node:assert/strict';
import { Platform } from '../assets/scripts/platform/Platform';
import { resolveServerUrls } from '../assets/scripts/net/config';

const g = globalThis as any;

function makeAd() {
  return {
    shown: 0,
    loaded: 0,
    closeResult: { isEnded: true } as any,
    onCloseCb: null as any,
    onErrorCb: null as any,
    load() {
      this.loaded++;
      return Promise.resolve();
    },
    show() {
      this.shown++;
      const cb = this.onCloseCb;
      if (cb) cb(this.closeResult);
      return Promise.resolve();
    },
    onClose(cb: any) {
      this.onCloseCb = cb;
    },
    offClose() {
      this.onCloseCb = null;
    },
    onError(cb: any) {
      this.onErrorCb = cb;
    },
    offError() {
      this.onErrorCb = null;
    },
  };
}

// 模拟 TapTap H5 容器注入的全局 tap（官方判定：typeof tap.login === 'function'）
function installTap(ad: ReturnType<typeof makeAd>, extra: Record<string, any> = {}) {
  const store = new Map<string, any>();
  const tap: any = {
    login() {},
    getStorageSync: (k: string) => (store.has(k) ? store.get(k) : ''),
    setStorageSync: (k: string, v: any) => {
      store.set(k, v);
    },
    vibrateShort: () => {},
    setClipboardData: (p: any) => p.success && p.success(),
    createRewardedVideoAd: () => ad,
    getLaunchOptionsSync: () => ({ query: {} }),
    ...extra,
  };
  g.tap = tap;
  return { tap, store };
}

function waitAd(): Promise<{ ok: boolean; reason?: string }> {
  return new Promise((resolve) => Platform.showRewardedAd((ok, reason) => resolve({ ok, reason })));
}

const realAd = makeAd();

test('TapTap H5：注入 tap 后被识别，存储与平台接口走 tap', () => {
  const { store } = installTap(realAd);
  assert.equal(Platform.isTap(), true);
  assert.equal(Platform.isTt(), false);

  Platform.storageSet('survive90.probe', 'ok');
  assert.equal(Platform.storageGet('survive90.probe'), 'ok');
  assert.equal(store.get('survive90.probe'), 'ok');

  const name = Platform.loadName();
  assert.match(name, /^幸存者\d{4}$/);
  assert.equal(Platform.storageGet('survive90.name'), name);
});

test('TapTap H5：未配置广告位时免费复活，不弹占位广告、不调激励视频', async () => {
  installTap(realAd);
  assert.equal(Platform.isMockAd(), true);
  assert.equal(Platform.rewardedAdAvailable(), true);
  const before = realAd.shown;
  const res = await waitAd();
  assert.equal(res.ok, true);
  assert.equal(realAd.shown, before);
});

test('TapTap H5：配置广告位后走 TapTap 激励视频，看完才给奖励', async () => {
  installTap(realAd);
  Platform.storageSet('survive90.adUnitId', 'unit-tap-1');
  assert.equal(Platform.isMockAd(), false);
  assert.equal(Platform.rewardedAdAvailable(), true);

  realAd.closeResult = { isEnded: false };
  const half = await waitAd();
  assert.equal(half.ok, false);
  assert.equal(half.reason, '需看完完整视频才能复活');

  realAd.closeResult = { isEnded: true };
  const full = await waitAd();
  assert.equal(full.ok, true);
  assert.equal(realAd.shown, 2);
});

test('抖音 tt 优先于 tap：tt 存在时按抖音规则（无广告位不给复活）', async () => {
  installTap(realAd);
  g.tt = {
    getStorageSync: () => '',
    setStorageSync: () => {},
    createRewardedVideoAd: () => realAd,
  };
  assert.equal(Platform.isTt(), true);
  assert.equal(Platform.rewardedAdAvailable(), false);
  assert.equal(Platform.isMockAd(), false);
  const res = await waitAd();
  assert.equal(res.ok, false);
  assert.equal(res.reason, '广告位 ID 未配置');
  delete g.tt;
});

test('safeTopInset：env 安全区与胶囊底部取最大，不叠加', () => {
  installTap(realAd, { getMenuButtonBoundingClientRect: () => ({ bottom: 60 }) });
  g.document = {
    body: { appendChild() {}, removeChild() {} },
    createElement: () => ({ style: { cssText: '' }, getBoundingClientRect: () => ({ height: 44 }) }),
  };
  assert.equal(Platform.safeTopInset(), 60);

  // 胶囊比 env 矮时取 env
  installTap(realAd, { getMenuButtonBoundingClientRect: () => ({ bottom: 20 }) });
  assert.equal(Platform.safeTopInset(), 44);

  // 普通浏览器：没有 tap、没有 document → 0
  delete g.document;
  delete g.tap;
  assert.equal(Platform.safeTopInset(), 0);
});

test('resolveServerUrls：TapTap 容器不推导同源地址，可被注入地址 / 启动参数覆盖', () => {
  const loc = {
    protocol: 'https:',
    hostname: 'h5.taptap.cn',
    host: 'h5.taptap.cn',
    port: '',
    origin: 'https://h5.taptap.cn',
    pathname: '/',
    search: '',
  };
  g.location = loc;

  // 普通浏览器托管在 https 域名：保持同源推导
  assert.deepEqual(resolveServerUrls(), { wsUrl: 'wss://h5.taptap.cn/ws', httpBase: 'https://h5.taptap.cn' });

  // TapTap 容器：同源是 TapTap 的域名，不能当后端
  installTap(realAd);
  assert.deepEqual(resolveServerUrls(), { wsUrl: '', httpBase: '' });

  // 构建时注入的联机服务器
  g.__SURVIVE90_ONLINE_SERVER__ = 'wss://game.example.com';
  assert.deepEqual(resolveServerUrls(), { wsUrl: 'wss://game.example.com/ws', httpBase: 'https://game.example.com' });

  // 启动参数 ?server= 优先于注入地址
  g.location = { ...loc, search: '?server=https://alt.example.com' };
  assert.deepEqual(resolveServerUrls(), { wsUrl: 'wss://alt.example.com/ws', httpBase: 'https://alt.example.com' });

  delete g.__SURVIVE90_ONLINE_SERVER__;
  delete g.location;
  delete g.tap;
  assert.deepEqual(resolveServerUrls(), { wsUrl: '', httpBase: '' });
});

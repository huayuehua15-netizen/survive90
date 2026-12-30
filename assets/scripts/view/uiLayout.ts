// 纯 TS 布局常量：Cocos Panels 与浏览器 dev/preview.ts 共用同一套坐标绘制与命中测试。
// 坐标原点为屏幕中心，y 向上为正（与 Cocos UI 坐标一致）。

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function hitRect(px: number, py: number, r: Rect): boolean {
  return Math.abs(px - r.x) <= r.w / 2 && Math.abs(py - r.y) <= r.h / 2;
}

export const MENU = {
  solo: { x: 0, y: -40, w: 580, h: 136 } as Rect,
  endless: { x: 0, y: -180, w: 580, h: 108 } as Rect,
  duel: { x: 0, y: -304, w: 580, h: 108 } as Rect,
  coop: { x: 0, y: -428, w: 580, h: 108 } as Rect,
  rank: { x: -151, y: -538, w: 278, h: 56 } as Rect,
  mute: { x: 151, y: -538, w: 278, h: 56 } as Rect,
  // 全局坐标（与 MenuScreen 中 infoCard 中心 y=156 内的局部 (222, -16) 一致）
  nickReroll: { x: 208, y: 140, w: 100, h: 38 } as Rect,
};

export const ROOM = {
  create: { x: 0, y: 106, w: 540, h: 88 } as Rect,
  quick: { x: 0, y: 4, w: 540, h: 78 } as Rect,
  createEndless: { x: 0, y: -88, w: 540, h: 78 } as Rect,
  join: { x: 0, y: -180, w: 540, h: 78 } as Rect,
  invite: { x: -130, y: 116, w: 240, h: 64 } as Rect,
  copyCode: { x: 130, y: 116, w: 240, h: 64 } as Rect,
  ready: { x: 0, y: -176, w: 380, h: 84 } as Rect,
  back: { x: 0, y: -362, w: 260, h: 68 } as Rect,
};

export const ROOM_CARDS = [
  { x: -146, y: -26, w: 276, h: 172 } as Rect,
  { x: 146, y: -26, w: 276, h: 172 } as Rect,
];

export const JOIN = {
  submit: { x: 0, y: -292, w: 300, h: 84 } as Rect,
  back: { x: 0, y: -392, w: 220, h: 72 } as Rect,
};

export const JOIN_BOX_X = [-135, -45, 45, 135];

export interface KeypadKey {
  label: string;
  rect: Rect;
  kind: 'digit' | 'clear' | 'back';
  digit?: string;
}

export const KEYPAD_KEYS: KeypadKey[] = (() => {
  const out: KeypadKey[] = [];
  const xs = [-164, 0, 164];
  const ys = [110, 14, -82];
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      const d = String(row * 3 + col + 1);
      out.push({ label: d, digit: d, kind: 'digit', rect: { x: xs[col], y: ys[row], w: 140, h: 82 } });
    }
  }
  out.push({ label: '清空', kind: 'clear', rect: { x: -164, y: -178, w: 140, h: 82 } });
  out.push({ label: '0', digit: '0', kind: 'digit', rect: { x: 0, y: -178, w: 140, h: 82 } });
  out.push({ label: '删除', kind: 'back', rect: { x: 164, y: -178, w: 140, h: 82 } });
  return out;
})();

export const RANK = {
  tabAll: { x: -190, y: 324, w: 176, h: 72 } as Rect,
  tabWeek: { x: 0, y: 324, w: 176, h: 72 } as Rect,
  tabCoop: { x: 190, y: 324, w: 176, h: 72 } as Rect,
  refresh: { x: -118, y: -336, w: 200, h: 76 } as Rect,
  back: { x: 118, y: -336, w: 200, h: 76 } as Rect,
  rowCount: 8,
  rowX: 0,
  rowW: 640,
  rowH: 56,
  rowY: (i: number) => 190 - i * 64,
};

export const CARD_RECTS: Rect[] = [
  { x: 0, y: 150, w: 620, h: 172 },
  { x: 0, y: -42, w: 620, h: 172 },
  { x: 0, y: -234, w: 620, h: 172 },
];

export const REROLL_RECT: Rect = { x: 0, y: -436, w: 300, h: 78 };

export const OVER = {
  revive: { x: 0, y: -288, w: 340, h: 80 } as Rect,
  retryAfterRevive: { x: 0, y: -382, w: 340, h: 86 } as Rect,
  retryPlain: { x: 0, y: -308, w: 340, h: 86 } as Rect,
  homeAfterRevive: { x: 0, y: -476, w: 240, h: 76 } as Rect,
  homePlain: { x: 0, y: -398, w: 240, h: 76 } as Rect,
};

export const OVER_RETRY_RECT = (canRevive: boolean): Rect => (canRevive ? OVER.retryAfterRevive : OVER.retryPlain);
export const OVER_HOME_RECT = (canRevive: boolean): Rect => (canRevive ? OVER.homeAfterRevive : OVER.homePlain);

export const HUD_EXIT_Y_OFFSET = -126;
export const HUD_EXIT_RECT: Rect = { x: 0, y: 0, w: 108, h: 56 };

export function hudExitRect(top: number): Rect {
  return { x: HUD_EXIT_RECT.x, y: top + HUD_EXIT_Y_OFFSET, w: HUD_EXIT_RECT.w, h: HUD_EXIT_RECT.h };
}

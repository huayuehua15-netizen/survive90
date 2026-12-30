// server/src/index.ts
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { WebSocketServer, WebSocket } from "ws";

// server/src/leaderboard.ts
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { randomBytes } from "node:crypto";
var WEEK_MS = 7 * 24 * 3600 * 1e3;
function sanitizeName(raw, fallback = "\u5E78\u5B58\u8005", maxChars = 12) {
  if (typeof raw !== "string") return fallback;
  const cleaned = raw.replace(/[\u0000-\u001f\u007f<>]/g, "").trim();
  const chars = Array.from(cleaned).slice(0, maxChars);
  const out = chars.join("").trim();
  return out || fallback;
}
function defaultPlayerName() {
  return "\u5E78\u5B58\u8005" + String(1e3 + Math.floor(Math.random() * 9e3));
}
function validateSoloSummary(raw) {
  if (!raw || typeof raw !== "object") return { ok: false, reason: "\u53C2\u6570\u683C\u5F0F\u9519\u8BEF" };
  const nums = ["score", "kills", "level", "time", "hp", "killScore", "levelScore", "hpScore", "timeScore", "clearScore"];
  for (const k of nums) {
    if (typeof raw[k] !== "number" || !Number.isFinite(raw[k])) return { ok: false, reason: `\u5B57\u6BB5 ${k} \u65E0\u6548` };
  }
  const time = Number(raw.time);
  const kills = Math.round(raw.kills);
  const level = Math.round(raw.level);
  const hp = Number(raw.hp);
  const victory = raw.victory === true;
  if (raw.victory !== true && raw.victory !== false) return { ok: false, reason: "victory \u7C7B\u578B\u9519\u8BEF" };
  if (time < 0.5 || time > 90.01) return { ok: false, reason: "\u5B58\u6D3B\u65F6\u95F4\u8D85\u51FA\u5408\u7406\u8303\u56F4" };
  if (!Number.isInteger(kills) || kills < 0 || kills > 3e3) return { ok: false, reason: "\u51FB\u6740\u6570\u65E0\u6548" };
  if (!Number.isInteger(level) || level < 1 || level > 60) return { ok: false, reason: "\u7B49\u7EA7\u65E0\u6548" };
  if (hp < 0 || hp > 600) return { ok: false, reason: "\u5269\u4F59\u751F\u547D\u65E0\u6548" };
  if (victory && time < 89.5) return { ok: false, reason: "\u901A\u5173\u65F6\u95F4\u4E0D\u4E00\u81F4" };
  const timeScore = Math.floor(Math.min(time, 90)) * 8;
  const levelScore = level * 40;
  const hpScore = Math.round(hp) * 2;
  const clearScore = victory ? 500 : 0;
  const killScore = Math.round(raw.killScore);
  if (killScore < 0 || killScore < 5 * kills - 1 || killScore > 300 * kills + 1) return { ok: false, reason: "\u51FB\u6740\u5206\u4E0E\u51FB\u6740\u6570\u4E0D\u5339\u914D" };
  if (Math.abs(raw.timeScore - timeScore) > 1 || Math.abs(raw.levelScore - levelScore) > 1 || Math.abs(raw.hpScore - hpScore) > 1 || raw.clearScore !== clearScore) {
    return { ok: false, reason: "\u5206\u9879\u5F97\u5206\u6821\u9A8C\u672A\u901A\u8FC7" };
  }
  const score = killScore + timeScore + levelScore + hpScore + clearScore;
  if (Math.abs(raw.score - score) > 1) return { ok: false, reason: "\u603B\u5206\u6821\u9A8C\u672A\u901A\u8FC7" };
  return {
    ok: true,
    value: {
      score,
      kills,
      level,
      time: Math.min(time, 90),
      hp: Math.round(hp),
      victory,
      killScore,
      levelScore,
      hpScore,
      timeScore,
      clearScore,
      mode: "solo"
    }
  };
}
var LeaderboardStore = class {
  constructor(opts = {}) {
    this.entries = [];
    this.saveTimer = null;
    this.file = opts.file === void 0 ? null : opts.file;
    this.maxEntries = opts.maxEntries ?? 2e3;
    this.nowFn = opts.now ?? (() => Date.now());
    this.load();
  }
  load() {
    if (!this.file || !existsSync(this.file)) return;
    try {
      const raw = JSON.parse(readFileSync(this.file, "utf8"));
      if (Array.isArray(raw)) {
        this.entries = raw.filter((e) => e && typeof e.score === "number" && typeof e.name === "string");
      }
    } catch {
      this.entries = [];
    }
  }
  list(tab = "all", limit = 50) {
    const now = this.nowFn();
    let filtered = this.entries;
    if (tab === "week") filtered = filtered.filter((e) => now - e.at <= WEEK_MS);
    else if (tab === "coop") filtered = filtered.filter((e) => e.mode === "coop");
    const sorted = [...filtered].sort((a, b) => b.score - a.score || b.at - a.at);
    return sorted.slice(0, Math.max(1, Math.min(200, limit)));
  }
  rankOf(id, tab = "all") {
    const all = this.list(tab, 1e5);
    const idx = all.findIndex((e) => e.id === id);
    return idx >= 0 ? idx + 1 : 0;
  }
  add(input) {
    const entry = {
      ...input,
      name: sanitizeName(input.name, "\u5E78\u5B58\u8005", input.mode === "coop" ? 40 : 12),
      id: randomBytes(8).toString("hex"),
      at: input.at ?? this.nowFn()
    };
    this.entries.push(entry);
    this.prune();
    this.scheduleSave();
    return { entry, rank: this.rankOf(entry.id, entry.mode === "coop" ? "coop" : "all") };
  }
  bestFor(name, mode) {
    let best = 0;
    for (const e of this.entries) {
      if (e.name !== name) continue;
      if (mode && e.mode !== mode) continue;
      if (e.score > best) best = e.score;
    }
    return best;
  }
  get size() {
    return this.entries.length;
  }
  prune() {
    if (this.entries.length <= this.maxEntries) return;
    this.entries.sort((a, b) => b.score - a.score || b.at - a.at);
    this.entries.length = this.maxEntries;
  }
  scheduleSave() {
    if (!this.file || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveNow();
    }, 250);
    this.saveTimer.unref?.();
  }
  saveNow() {
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = this.file + ".tmp";
      writeFileSync(tmp, JSON.stringify(this.entries), "utf8");
      renameSync(tmp, this.file);
    } catch (err) {
      console.error("leaderboard save failed:", err);
    }
  }
  close() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.saveNow();
  }
};

// server/src/peer.ts
import { randomBytes as randomBytes2 } from "node:crypto";
var Peer = class {
  constructor(socket, remoteIp = "") {
    this.socket = socket;
    this.room = null;
    this.slot = -1;
    this.isAlive = true;
    this.welcomed = false;
    this.remoteIp = "";
    this.inputWindowAt = Date.now();
    this.inputCount = 0;
    this.lastSoloSubmitAt = 0;
    this.id = randomBytes2(8).toString("hex");
    this.token = randomBytes2(16).toString("hex");
    this.name = defaultPlayerName();
    this.remoteIp = remoteIp;
  }
  get open() {
    return this.socket.readyState === 1;
  }
  sendJson(msg) {
    if (!this.open) return;
    try {
      this.socket.send(JSON.stringify(msg));
    } catch {
    }
  }
  sendBinary(data) {
    if (!this.open) return;
    try {
      this.socket.send(data, { binary: true });
    } catch {
    }
  }
  close() {
    try {
      this.socket.close();
    } catch {
    }
  }
  allowInput() {
    const now = Date.now();
    if (now - this.inputWindowAt >= 1e3) {
      this.inputWindowAt = now;
      this.inputCount = 0;
    }
    this.inputCount++;
    return this.inputCount <= 90;
  }
};

// server/src/manager.ts
import { randomBytes as randomBytes3 } from "node:crypto";

// assets/scripts/core/config.ts
var DURATION = 90;
var MAX_ENEMIES = 120;
var REROLLS = 2;
var MAX_SLOTS = 10;
var ENDLESS_CAP = 3600;
var ENDLESS_SPAWN_R = 780;
var SOLO_MAP = { W: 1440, H: 2560 };
var COOP = {
  ARENA_W: SOLO_MAP.W,
  ARENA_H: SOLO_MAP.H,
  BLEED_OUT: 20,
  RESCUE_RADIUS: 86,
  RESCUE_TIME: 2.4,
  REVIVE_HP_RATIO: 0.45,
  CRAWL_MUL: 0.38,
  SPAWN_MARGIN: 120,
  // 双人火力翻倍、场地更大：敌人上限与刷怪密度同步上调，避免两边都空场
  MAX_ENEMIES: 170,
  SPAWN_MUL: 1.9
};
var PLAYER_BASE = {
  hp: 100,
  speed: 255,
  r: 17,
  pickup: 105,
  crit: 0.05,
  critMul: 2
};
var SHIELD_CD = [99, 16, 13, 10];
function xpForLevel(level) {
  const n = level - 1;
  return Math.round(5 + 4 * n + 0.55 * n * n);
}
var WEAPON_ORDER = ["pulse", "blade", "aura", "missile", "bolt"];
var WEAPONS = {
  pulse: {
    id: "pulse",
    name: "\u8109\u51B2\u67AA",
    icon: "ic_pulse",
    rarity: "common",
    max: 5,
    desc: "\u81EA\u52A8\u9501\u5B9A\u6700\u8FD1\u7684\u654C\u4EBA\u5F00\u706B",
    levels: [
      { dmg: 17, cd: 0.3, count: 1, pierce: 0, note: "\u57FA\u7840\u6B66\u5668" },
      { dmg: 24, cd: 0.3, count: 1, pierce: 0, note: "\u4F24\u5BB3 17 \u2192 24" },
      { dmg: 24, cd: 0.24, count: 1, pierce: 0, note: "\u5C04\u51FB\u95F4\u9694 0.30s \u2192 0.24s" },
      { dmg: 28, cd: 0.24, count: 2, pierce: 0, note: "\u53CC\u53D1\u9F50\u5C04" },
      { dmg: 30, cd: 0.2, count: 2, pierce: 1, note: "\u4F24\u5BB3\u63D0\u5347\uFF0C\u5B50\u5F39\u7A7F\u900F 1 \u4E2A\u654C\u4EBA" }
    ]
  },
  blade: {
    id: "blade",
    name: "\u56DE\u65CB\u5203",
    icon: "ic_blade",
    rarity: "rare",
    max: 5,
    desc: "\u98DE\u5203\u73AF\u7ED5\u8EAB\u4F53\uFF0C\u6301\u7EED\u5207\u5272",
    levels: [
      { dmg: 14, cd: 0, count: 1, radius: 88, spin: 3.4, note: "\u98DE\u5203\u73AF\u7ED5\u8EAB\u4F53\uFF0C\u6301\u7EED\u5207\u5272" },
      { dmg: 18, cd: 0, count: 2, radius: 92, spin: 3.6, note: "\u98DE\u5203 +1\uFF0C\u4F24\u5BB3 14 \u2192 18" },
      { dmg: 18, cd: 0, count: 2, radius: 100, spin: 4, note: "\u8F68\u9053\u6269\u5927\uFF0C\u8F6C\u901F\u63D0\u5347" },
      { dmg: 24, cd: 0, count: 3, radius: 108, spin: 4.2, note: "\u98DE\u5203 +1\uFF0C\u4F24\u5BB3 18 \u2192 24" },
      { dmg: 32, cd: 0, count: 4, radius: 116, spin: 4.6, note: "\u98DE\u5203 +1\uFF0C\u4F24\u5BB3 24 \u2192 32" }
    ]
  },
  aura: {
    id: "aura",
    name: "\u6E6E\u706D\u529B\u573A",
    icon: "ic_aura",
    rarity: "epic",
    max: 5,
    desc: "\u529B\u573A\u6301\u7EED\u707C\u70E7\u5E76\u51CF\u901F\u8303\u56F4\u5185\u7684\u654C\u4EBA",
    levels: [
      { dmg: 9, cd: 0.5, radius: 106, note: "\u529B\u573A\u6301\u7EED\u707C\u70E7\u5E76\u51CF\u901F\u8303\u56F4\u5185\u7684\u654C\u4EBA" },
      { dmg: 12, cd: 0.5, radius: 118, note: "\u8303\u56F4\u6269\u5927\uFF0C\u4F24\u5BB3 9 \u2192 12" },
      { dmg: 15, cd: 0.5, radius: 132, note: "\u8303\u56F4\u6269\u5927\uFF0C\u4F24\u5BB3 12 \u2192 15" },
      { dmg: 19, cd: 0.5, radius: 146, note: "\u8303\u56F4\u6269\u5927\uFF0C\u4F24\u5BB3 15 \u2192 19" },
      { dmg: 24, cd: 0.5, radius: 162, note: "\u8303\u56F4\u6269\u5927\uFF0C\u4F24\u5BB3 19 \u2192 24" }
    ]
  },
  missile: {
    id: "missile",
    name: "\u8FFD\u8E2A\u5BFC\u5F39",
    icon: "ic_missile",
    rarity: "rare",
    max: 5,
    desc: "\u8FFD\u8E2A\u76EE\u6807\uFF0C\u547D\u4E2D\u540E\u7206\u70B8",
    levels: [
      { dmg: 38, cd: 1.6, count: 1, radius: 60, note: "\u8FFD\u8E2A\u76EE\u6807\uFF0C\u547D\u4E2D\u540E\u7206\u70B8" },
      { dmg: 54, cd: 1.6, count: 1, radius: 64, note: "\u4F24\u5BB3 38 \u2192 54" },
      { dmg: 54, cd: 1.4, count: 2, radius: 64, note: "\u5BFC\u5F39 +1\uFF0C\u88C5\u586B\u52A0\u5FEB" },
      { dmg: 72, cd: 1.4, count: 2, radius: 74, note: "\u7206\u70B8\u8303\u56F4\u6269\u5927\uFF0C\u4F24\u5BB3 54 \u2192 72" },
      { dmg: 88, cd: 1.2, count: 3, radius: 82, note: "\u5BFC\u5F39 +1\uFF0C\u4F24\u5BB3 72 \u2192 88" }
    ]
  },
  bolt: {
    id: "bolt",
    name: "\u94FE\u5F0F\u95EA\u7535",
    icon: "ic_bolt",
    rarity: "epic",
    max: 5,
    desc: "\u95EA\u7535\u5728\u654C\u4EBA\u4E4B\u95F4\u5F39\u8DF3",
    levels: [
      { dmg: 30, cd: 1.3, jumps: 2, note: "\u95EA\u7535\u5728\u654C\u4EBA\u4E4B\u95F4\u5F39\u8DF3" },
      { dmg: 44, cd: 1.3, jumps: 2, note: "\u4F24\u5BB3 30 \u2192 44" },
      { dmg: 44, cd: 1.15, jumps: 3, note: "\u5F39\u8DF3 +1\uFF0C\u95F4\u9694\u7F29\u77ED" },
      { dmg: 60, cd: 1.15, jumps: 4, note: "\u5F39\u8DF3 +1\uFF0C\u4F24\u5BB3 44 \u2192 60" },
      { dmg: 76, cd: 1, jumps: 5, note: "\u5F39\u8DF3 +1\uFF0C\u4F24\u5BB3 60 \u2192 76" }
    ]
  },
  nova: {
    id: "nova",
    name: "\u5D29\u89E3\u8109\u51B2",
    icon: "ic_nova",
    rarity: "epic",
    max: 3,
    desc: "\u8109\u51B2\u67AA\u4E0E\u8FFD\u8E2A\u5BFC\u5F39\u878D\u5408\uFF1A\u547D\u4E2D\u5373\u7206\u70B8",
    levels: [
      { dmg: 34, cd: 0.42, count: 2, pierce: 1, radius: 56, note: "\u8109\u51B2\u5F39\u547D\u4E2D\u540E\u7206\u70B8" },
      { dmg: 46, cd: 0.36, count: 2, pierce: 2, radius: 66, note: "\u4F24\u5BB3 34 \u2192 46\uFF0C\u7A7F\u900F +1" },
      { dmg: 58, cd: 0.3, count: 3, pierce: 2, radius: 78, note: "\u4E09\u8FDE\u53D1\uFF0C\u7206\u70B8\u8303\u56F4\u6269\u5927" }
    ]
  },
  vortex: {
    id: "vortex",
    name: "\u6E6E\u706D\u6F29\u6DA1",
    icon: "ic_vortex",
    rarity: "epic",
    max: 3,
    desc: "\u56DE\u65CB\u5203\u4E0E\u529B\u573A\u878D\u5408\uFF1A\u7275\u5F15\u5E76\u6301\u7EED\u5207\u5272",
    levels: [
      { dmg: 16, cd: 0.4, count: 2, radius: 150, spin: 4.2, note: "\u529B\u573A\u7275\u5F15\u654C\u4EBA\uFF0C\u98DE\u5203\u73AF\u7ED5\u5207\u5272" },
      { dmg: 22, cd: 0.35, count: 3, radius: 172, spin: 4.6, note: "\u8303\u56F4\u6269\u5927\uFF0C\u98DE\u5203 +1" },
      { dmg: 30, cd: 0.3, count: 4, radius: 196, spin: 5, note: "\u4F24\u5BB3\u4E0E\u8303\u56F4\u518D\u63D0\u5347" }
    ]
  },
  storm: {
    id: "storm",
    name: "\u96F7\u9706\u98CE\u66B4",
    icon: "ic_storm",
    rarity: "epic",
    max: 3,
    desc: "\u94FE\u5F0F\u95EA\u7535\u4E0E\u8109\u51B2\u878D\u5408\uFF1A\u9AD8\u9891\u591A\u6BB5\u8FDE\u9501",
    levels: [
      { dmg: 42, cd: 1, jumps: 4, note: "\u95EA\u7535\u5F39\u8DF3 4 \u6B21" },
      { dmg: 58, cd: 0.85, jumps: 6, note: "\u4F24\u5BB3 42 \u2192 58\uFF0C\u5F39\u8DF3 +2" },
      { dmg: 76, cd: 0.7, jumps: 8, note: "\u5F39\u8DF3 +2\uFF0C\u95F4\u9694\u7F29\u77ED" }
    ]
  }
};
var FUSIONS = [
  { a: "pulse", b: "missile", out: "nova", text: "\u8109\u51B2\u67AA + \u8FFD\u8E2A\u5BFC\u5F39 \u2192 \u5D29\u89E3\u8109\u51B2" },
  { a: "blade", b: "aura", out: "vortex", text: "\u56DE\u65CB\u5203 + \u6E6E\u706D\u529B\u573A \u2192 \u6E6E\u706D\u6F29\u6DA1" },
  { a: "bolt", b: "pulse", out: "storm", text: "\u94FE\u5F0F\u95EA\u7535 + \u8109\u51B2\u67AA \u2192 \u96F7\u9706\u98CE\u66B4" }
];
var PASSIVE_ORDER = ["warhead", "overclock", "thruster", "magnet", "plating", "nanite", "battery", "crit", "phase"];
var PASSIVE_FLAVOR = {
  warhead: "\u6240\u6709\u6B66\u5668\u4F24\u5BB3\u63D0\u5347",
  overclock: "\u5F00\u706B\u66F4\u5FEB",
  thruster: "\u79FB\u52A8\u66F4\u5FEB",
  magnet: "\u62FE\u53D6\u8303\u56F4\u66F4\u5927",
  plating: "\u66F4\u539A\u7684\u88C5\u7532\uFF0C\u53D7\u51FB\u66F4\u5C11",
  nanite: "\u6301\u7EED\u56DE\u590D\u751F\u547D",
  battery: "\u83B7\u5F97\u66F4\u591A\u7ECF\u9A8C",
  crit: "\u66B4\u51FB\u7387\u4E0E\u66B4\u51FB\u4F24\u5BB3\u63D0\u5347",
  phase: "\u5468\u671F\u6027\u62B5\u6321\u4E00\u6B21\u4F24\u5BB3"
};
var PASSIVES = {
  warhead: { id: "warhead", name: "\u9AD8\u80FD\u5F39\u5934", icon: "ic_warhead", rarity: "common", max: 5, desc: "\u5168\u90E8\u4F24\u5BB3 +14%" },
  overclock: { id: "overclock", name: "\u8D85\u9891\u82AF\u7247", icon: "ic_overclock", rarity: "common", max: 5, desc: "\u653B\u51FB\u9891\u7387 +12%" },
  thruster: { id: "thruster", name: "\u63A8\u8FDB\u5668", icon: "ic_thruster", rarity: "common", max: 5, desc: "\u79FB\u52A8\u901F\u5EA6 +8%" },
  magnet: { id: "magnet", name: "\u78C1\u529B\u7EBF\u5708", icon: "ic_magnet", rarity: "common", max: 4, desc: "\u62FE\u53D6\u8303\u56F4 +28%" },
  plating: { id: "plating", name: "\u590D\u5408\u88C5\u7532", icon: "ic_plating", rarity: "rare", max: 5, desc: "\u751F\u547D\u4E0A\u9650 +20\uFF0C\u6BCF\u6B21\u53D7\u51FB -1 \u4F24\u5BB3" },
  nanite: { id: "nanite", name: "\u7EB3\u7C73\u4FEE\u590D", icon: "ic_nanite", rarity: "rare", max: 4, desc: "\u6BCF\u79D2\u56DE\u590D 0.7 \u751F\u547D" },
  battery: { id: "battery", name: "\u80FD\u91CF\u7535\u6C60", icon: "ic_battery", rarity: "rare", max: 4, desc: "\u7ECF\u9A8C\u83B7\u53D6 +15%" },
  crit: { id: "crit", name: "\u7784\u51C6\u82AF\u7247", icon: "ic_crit", rarity: "rare", max: 5, desc: "\u66B4\u51FB\u7387 +7%\uFF0C\u66B4\u51FB\u4F24\u5BB3 +15%" },
  phase: { id: "phase", name: "\u76F8\u4F4D\u62A4\u76FE", icon: "ic_phase", rarity: "epic", max: 3, desc: "\u62B5\u6321\u4E00\u6B21\u4F24\u5BB3\uFF0C\u51B7\u5374 16 / 13 / 10 \u79D2" }
};
var BONUSES = [
  { id: "patch", name: "\u5E94\u6025\u4FEE\u590D", icon: "ic_patch", rarity: "common", desc: "\u7ACB\u523B\u56DE\u590D 30% \u751F\u547D" },
  { id: "tune", name: "\u4E34\u65F6\u8C03\u6821", icon: "ic_tune", rarity: "common", desc: "\u4F24\u5BB3 +5%" },
  { id: "cool", name: "\u4E34\u65F6\u8C03\u6821", icon: "ic_overclock", rarity: "common", desc: "\u653B\u51FB\u9891\u7387 +5%" }
];
var DEAL_ORDER = ["overload", "glass", "berserk", "greed"];
var DEALS = {
  overload: { id: "overload", name: "\u8FC7\u8F7D\u534F\u8BAE", icon: "ic_overclock", rarity: "epic", text: "\u5168\u90E8\u4F24\u5BB3 +30%", cost: "\u751F\u547D\u4E0A\u9650 -15" },
  glass: { id: "glass", name: "\u73BB\u7483\u5927\u70AE", icon: "ic_crit", rarity: "epic", text: "\u66B4\u51FB\u7387 +18%", cost: "\u53D7\u5230\u7684\u4F24\u5BB3 +20%" },
  berserk: { id: "berserk", name: "\u72C2\u6218\u56DE\u8DEF", icon: "ic_bolt", rarity: "epic", text: "\u653B\u51FB\u9891\u7387 +25%", cost: "\u6BCF\u79D2\u6D41\u5931 0.6 \u751F\u547D" },
  greed: { id: "greed", name: "\u8D2A\u5A6A\u78C1\u82AF", icon: "ic_magnet", rarity: "epic", text: "\u62FE\u53D6\u8303\u56F4 +60%", cost: "\u79FB\u52A8\u901F\u5EA6 -10%" }
};
var CHARGER = {
  RANGE: 360,
  WINDUP: 0.72,
  DASH: 0.46,
  DASH_SPEED: 620,
  REST: 0.95,
  CD: 2.4
};
var BOMBER = {
  TRIGGER: 104,
  FUSE: 0.62,
  BLAST: 112,
  KNOCK: 260
};
var ELITE_RAGE = {
  HP_RATIO: 0.5,
  SPEED: 1.35,
  FIRST_DELAY: 1.1,
  RING_CD: 3.8,
  RING_N: 12,
  RING_SPEED: 190,
  SUMMON_CD: 7.5,
  SUMMON_N: 3
};
var DUEL = {
  W: 720,
  H: 1280,
  DURATION: 45,
  // 每回合秒数
  WINS: 2,
  // 先赢 2 回合
  BREAK: 3.2,
  // 回合之间休息
  START_INVULN: 1.2,
  // 开局保护
  HIT_INVULN: 0.28,
  // 受击无敌时间（比 PvE 短，否则对射打不出伤害）
  SPAWN_X: 230,
  // 出生点左右间距
  LEVEL_HEAL: 8,
  // 升级回血
  HP_MUL: 1,
  // 决斗血量倍率（调高 = 回合更久、更少被秒）
  MAX_ENEMIES: 30,
  // 野怪上限
  SPAWN_MUL: 0.85,
  // 野怪刷新倍率
  SPAWN_RAMP: 0.18,
  // 每回合刷怪 +18%
  EDGE_MARGIN: 26
  // 野怪从场地边缘出生时的内缩
};
var DUEL_OPENING_WEAPONS = ["blade", "aura", "missile", "bolt"];
var DUEL_OPENING_PASSIVES = ["warhead", "overclock", "thruster", "plating", "crit", "phase"];
var EVENTS = {
  POD_LIFE: 15,
  POD_RADIUS: 66,
  POD_OPEN_TIME: 1.15,
  POD_DIST_MIN: 150,
  POD_DIST_MAX: 280,
  HAZARD_R: 150,
  HAZARD_LIFE: 7.5,
  HAZARD_DPS: 9,
  HAZARD_TICK: 0.5,
  HAZARD_DIST_MIN: 130,
  HAZARD_DIST_MAX: 300
};
function passiveText(id, lv) {
  const n = Math.max(0, Math.round(lv));
  switch (id) {
    case "warhead":
      return `\u5168\u90E8\u4F24\u5BB3 +${14 * n}%`;
    case "overclock":
      return `\u653B\u51FB\u9891\u7387 +${12 * n}%`;
    case "thruster":
      return `\u79FB\u52A8\u901F\u5EA6 +${8 * n}%`;
    case "magnet":
      return `\u62FE\u53D6\u8303\u56F4 +${28 * n}%`;
    case "plating":
      return `\u751F\u547D\u4E0A\u9650 +${20 * n}\uFF0C\u6BCF\u6B21\u53D7\u51FB -${n} \u4F24\u5BB3`;
    case "nanite":
      return `\u6BCF\u79D2\u56DE\u590D ${(0.7 * n).toFixed(1)} \u751F\u547D`;
    case "battery":
      return `\u7ECF\u9A8C\u83B7\u53D6 +${15 * n}%`;
    case "crit":
      return `\u66B4\u51FB\u7387 +${7 * n}%\uFF0C\u66B4\u51FB\u4F24\u5BB3 +${15 * n}%`;
    case "phase":
      return `\u62B5\u6321\u4E00\u6B21\u4F24\u5BB3\uFF0C\u51B7\u5374 ${SHIELD_CD[Math.min(SHIELD_CD.length - 1, Math.max(1, n))]} \u79D2`;
  }
  return "";
}
var ENEMIES = {
  mite: { hp: 13, speed: 92, r: 15, dmg: 7, xp: 1, score: 10, sprite: "mite", size: 52, knock: 1 },
  shard: { hp: 8, speed: 135, r: 11, dmg: 5, xp: 1, score: 5, sprite: "shard", size: 32, knock: 1 },
  shell: { hp: 60, speed: 52, r: 26, dmg: 12, xp: 4, score: 25, sprite: "shell", size: 72, knock: 0.45 },
  spitter: { hp: 34, speed: 74, r: 19, dmg: 10, xp: 3, score: 30, sprite: "spitter", size: 54, knock: 0.8 },
  splitter: { hp: 50, speed: 70, r: 22, dmg: 9, xp: 3, score: 30, sprite: "splitter", size: 62, knock: 0.8 },
  charger: { hp: 44, speed: 60, r: 20, dmg: 13, xp: 3, score: 35, sprite: "charger", size: 64, knock: 0.7 },
  bomber: { hp: 26, speed: 88, r: 17, dmg: 14, xp: 2, score: 25, sprite: "bomber", size: 54, knock: 1 },
  elite: { hp: 560, speed: 44, r: 40, dmg: 18, xp: 0, score: 300, sprite: "elite", size: 118, knock: 0.12 },
  // 1v1 决斗的「幻影对手」：不进 AI、不渲染、不进快照，只作为武器可锁定的目标
  duelist: { hp: 100, speed: 0, r: 18, dmg: 0, xp: 0, score: 0, sprite: "player", size: 56, knock: 0 }
};
function hpScale(t) {
  return 1 + 1 * Math.pow(t / DURATION, 1.6);
}
function dmgScale(t) {
  return 1 + 0.4 * (t / DURATION);
}
function speedScale(t) {
  return 1 + 0.15 * (t / DURATION);
}
function spawnRate(t) {
  return 1.28 + 0.057 * t;
}

// assets/scripts/core/rng.ts
var Rng = class {
  constructor(seed) {
    this.s = seed >>> 0 || 2654435769;
  }
  next() {
    let t = this.s += 1831565813;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  }
  range(a, b) {
    return a + (b - a) * this.next();
  }
  int(n) {
    return Math.floor(this.next() * n);
  }
  chance(p) {
    return this.next() < p;
  }
};

// assets/scripts/core/upgrades.ts
function applyPassive(p, id) {
  switch (id) {
    case "warhead":
      p.dmgMul += 0.14;
      break;
    case "overclock":
      p.rateMul += 0.12;
      break;
    case "thruster":
      p.speedMul += 0.08;
      break;
    case "magnet":
      p.pickupMul += 0.28;
      break;
    case "plating":
      p.maxHp += 20;
      p.hp = Math.min(p.maxHp, p.hp + 20);
      p.armor += 1;
      break;
    case "nanite":
      p.regen += 0.7;
      break;
    case "battery":
      p.xpMul += 0.15;
      break;
    case "crit":
      p.crit += 0.07;
      p.critMul += 0.15;
      break;
    case "phase":
      p.shieldTimer = 0;
      break;
  }
}
var CD = (v) => v > 0 ? v.toFixed(2) + "s" : "\u5E38\u9A7B";
function weaponStats(def, lv) {
  const l = def.levels[Math.min(def.levels.length, Math.max(1, lv)) - 1];
  const parts = ["\u4F24\u5BB3 " + l.dmg];
  if (l.cd > 0) parts.push("\u95F4\u9694 " + CD(l.cd));
  if ((l.count ?? 1) > 1) parts.push((l.count ?? 1) + " \u53D1");
  if (l.pierce) parts.push("\u7A7F\u900F " + l.pierce);
  if (l.jumps) parts.push("\u5F39\u8DF3 " + l.jumps);
  if (l.radius) parts.push("\u8303\u56F4 " + l.radius);
  return parts.join(" \xB7 ");
}
function weaponDelta(def, cur) {
  const a = def.levels[cur - 1];
  const b = def.levels[cur];
  if (!a || !b) return "";
  const parts = [];
  if (b.dmg !== a.dmg) parts.push("\u4F24\u5BB3 " + a.dmg + " \u2192 " + b.dmg);
  if (b.cd !== a.cd) parts.push("\u95F4\u9694 " + CD(a.cd) + " \u2192 " + CD(b.cd));
  if ((b.count ?? 1) !== (a.count ?? 1)) parts.push("\u6570\u91CF " + (a.count ?? 1) + " \u2192 " + (b.count ?? 1));
  if ((b.pierce ?? 0) !== (a.pierce ?? 0)) parts.push("\u7A7F\u900F " + (a.pierce ?? 0) + " \u2192 " + (b.pierce ?? 0));
  if ((b.jumps ?? 0) !== (a.jumps ?? 0)) parts.push("\u5F39\u8DF3 " + (a.jumps ?? 0) + " \u2192 " + (b.jumps ?? 0));
  if ((b.radius ?? 0) !== (a.radius ?? 0)) parts.push("\u8303\u56F4 " + (a.radius ?? 0) + " \u2192 " + (b.radius ?? 0));
  if ((b.spin ?? 0) !== (a.spin ?? 0)) parts.push("\u8F6C\u901F " + (a.spin ?? 0).toFixed(1) + " \u2192 " + (b.spin ?? 0).toFixed(1));
  return parts.join(" \xB7 ");
}
function passiveDelta(id, cur) {
  const next = cur + 1;
  if (cur === 0) return passiveText(id, 1);
  switch (id) {
    case "warhead":
      return "\u4F24\u5BB3 +" + 14 * cur + "% \u2192 +" + 14 * next + "%";
    case "overclock":
      return "\u653B\u901F +" + 12 * cur + "% \u2192 +" + 12 * next + "%";
    case "thruster":
      return "\u79FB\u901F +" + 8 * cur + "% \u2192 +" + 8 * next + "%";
    case "magnet":
      return "\u62FE\u53D6 +" + 28 * cur + "% \u2192 +" + 28 * next + "%";
    case "plating":
      return "\u751F\u547D +" + 20 * cur + " \u2192 +" + 20 * next + "\uFF0C\u51CF\u4F24 " + cur + " \u2192 " + next;
    case "nanite":
      return "\u56DE\u8840 " + (0.7 * cur).toFixed(1) + " \u2192 " + (0.7 * next).toFixed(1) + "/\u79D2";
    case "battery":
      return "\u7ECF\u9A8C +" + 15 * cur + "% \u2192 +" + 15 * next + "%";
    case "crit":
      return "\u66B4\u51FB " + 7 * cur + "% \u2192 " + 7 * next + "%\uFF0C\u66B4\u4F24 +" + 15 * cur + "% \u2192 +" + 15 * next + "%";
    case "phase": {
      const b = SHIELD_CD[Math.min(SHIELD_CD.length - 1, next)];
      return cur > 0 ? "\u51B7\u5374 " + SHIELD_CD[Math.min(SHIELD_CD.length - 1, cur)] + " \u2192 " + b + " \u79D2" : "\u62B5\u6321\u4E00\u6B21\u4F24\u5BB3\uFF0C\u51B7\u5374 " + b + " \u79D2";
    }
  }
  return "";
}
function fusionHintFor(p, id) {
  if (!WEAPONS[id]) return "";
  for (const f of FUSIONS) {
    if (p.weapons[f.out]) continue;
    if (id !== f.a && id !== f.b) continue;
    const other = id === f.a ? f.b : f.a;
    const own = p.weapons[other];
    if (!own) return "\u518D\u62FF\u300C" + WEAPONS[other].name + "\u300D\u53EF\u878D\u5408 \u2192 " + WEAPONS[f.out].name;
    const maxed = own.lv >= WEAPONS[other].max;
    const selfMaxed = (p.weapons[id]?.lv ?? 0) >= WEAPONS[id].max;
    if (maxed && selfMaxed) return "\u5DF2\u53EF\u878D\u5408 \u2192 " + WEAPONS[f.out].name;
    if (maxed) return "\u5347\u6EE1\u540E\u4E0E\u300C" + WEAPONS[other].name + "\u300D\u878D\u5408 \u2192 " + WEAPONS[f.out].name;
    return "\u4E0E\u300C" + WEAPONS[other].name + "\u300D\u90FD\u6EE1\u7EA7\u53EF\u878D\u5408 \u2192 " + WEAPONS[f.out].name;
  }
  return "";
}
var RARITY_WEIGHT = { common: 100, rare: 46, epic: 22 };
function ownedSlots(p) {
  let n = 0;
  for (const id of Object.keys(p.weapons)) {
    const w = p.weapons[id];
    if (w && w.lv > 0) n++;
  }
  for (const id of Object.keys(p.passives)) {
    if ((p.passives[id] ?? 0) > 0) n++;
  }
  return n;
}
function rollUpgrades(s, slot = 0) {
  const p = s.players[slot] || s.player;
  const pool = [];
  const used = ownedSlots(p);
  const full = used >= MAX_SLOTS;
  const out = [];
  const consumed = FUSIONS.filter((f) => !!p.weapons[f.out]);
  for (const f of FUSIONS) {
    const a = p.weapons[f.a];
    const b = p.weapons[f.b];
    if (!a || !b) continue;
    if (a.lv < WEAPONS[f.a].max || b.lv < WEAPONS[f.b].max) continue;
    if (p.weapons[f.out]) continue;
    out.push({
      id: f.out,
      kind: "fusion",
      name: WEAPONS[f.out].name,
      icon: WEAPONS[f.out].icon,
      rarity: "epic",
      level: 1,
      max: WEAPONS[f.out].max,
      text: f.text,
      delta: "",
      hint: "\u5408\u6210\u540E\u4E24\u4E2A\u7EC4\u4EF6\u6D88\u5931\uFF0C\u53EA\u5360 1 \u4E2A\u69FD\u4F4D"
    });
  }
  for (const id of WEAPON_ORDER) {
    const def = WEAPONS[id];
    if (consumed.some((f) => f.a === id || f.b === id)) continue;
    const cur = p.weapons[id]?.lv ?? 0;
    if (cur >= def.max) continue;
    if (cur === 0 && full) continue;
    pool.push({
      id,
      kind: "weapon",
      name: def.name,
      icon: def.icon,
      rarity: def.rarity,
      level: cur + 1,
      max: def.max,
      text: def.desc,
      delta: cur === 0 ? weaponStats(def, 1) : weaponDelta(def, cur),
      hint: fusionHintFor(p, id)
    });
  }
  for (const id of PASSIVE_ORDER) {
    const def = PASSIVES[id];
    const cur = p.passives[id] ?? 0;
    if (cur >= def.max) continue;
    if (cur === 0 && full) continue;
    pool.push({
      id,
      kind: "passive",
      name: def.name,
      icon: def.icon,
      rarity: def.rarity,
      level: cur + 1,
      max: def.max,
      text: PASSIVE_FLAVOR[id],
      delta: passiveDelta(id, cur),
      hint: ""
    });
  }
  for (const id of DEAL_ORDER) {
    if (p.deals[id]) continue;
    const def = DEALS[id];
    pool.push({
      id,
      kind: "deal",
      name: def.name,
      icon: def.icon,
      rarity: def.rarity,
      level: 1,
      max: 1,
      text: def.text,
      delta: "\u4EE3\u4EF7\uFF1A" + def.cost,
      hint: "\u4E0D\u5360\u6280\u80FD\u69FD"
    });
  }
  while (out.length < 3 && pool.length > 0) {
    let total = 0;
    for (const o of pool) total += o.kind === "deal" ? 26 : RARITY_WEIGHT[o.rarity];
    let r = s.rng.next() * total;
    let idx = 0;
    for (; idx < pool.length - 1; idx++) {
      r -= pool[idx].kind === "deal" ? 26 : RARITY_WEIGHT[pool[idx].rarity];
      if (r <= 0) break;
    }
    out.push(pool[idx]);
    pool.splice(idx, 1);
  }
  for (const b of BONUSES) {
    if (out.length >= 3) break;
    out.push({ ...b, kind: "bonus", level: 0, max: 0, text: b.desc });
  }
  return out;
}
function applyUpgrade(s, o, slot = 0) {
  const p = s.players[slot] || s.player;
  if (o.kind === "fusion") {
    const f = FUSIONS.find((x) => x.out === o.id);
    if (!f) return;
    delete p.weapons[f.a];
    delete p.weapons[f.b];
    p.weapons[f.out] = { lv: 1, t: 0.2 };
    s.events.push({ type: "fuse", x: p.x, y: p.y, out: f.out, slot });
    return;
  }
  if (o.kind === "weapon") {
    const id = o.id;
    const cur = p.weapons[id];
    if (cur) cur.lv = Math.min(cur.lv + 1, WEAPONS[id].max);
    else {
      if (ownedSlots(p) >= MAX_SLOTS) return;
      p.weapons[id] = { lv: 1, t: 0.3 };
    }
    return;
  }
  if (o.kind === "passive") {
    const id = o.id;
    if ((p.passives[id] ?? 0) === 0 && ownedSlots(p) >= MAX_SLOTS) return;
    const lv = (p.passives[id] ?? 0) + 1;
    p.passives[id] = lv;
    applyPassive(p, id);
    return;
  }
  if (o.kind === "deal") {
    const id = o.id;
    if (p.deals[id]) return;
    p.deals[id] = true;
    switch (id) {
      case "overload":
        p.dmgMul += 0.3;
        p.maxHp = Math.max(20, p.maxHp - 15);
        p.hp = Math.max(1, Math.min(p.hp, p.maxHp));
        break;
      case "glass":
        p.crit += 0.18;
        p.dmgTakenMul += 0.2;
        break;
      case "berserk":
        p.rateMul += 0.25;
        p.drain += 0.6;
        break;
      case "greed":
        p.pickupMul += 0.6;
        p.speedMul -= 0.1;
        break;
    }
    return;
  }
  if (o.id === "patch") p.hp = Math.min(p.maxHp, p.hp + p.maxHp * 0.3);
  else if (o.id === "tune") p.dmgMul += 0.05;
  else if (o.id === "cool") p.rateMul += 0.05;
}

// assets/scripts/core/weapons.ts
var PULSE_SPEED = 760;
var PULSE_LIFE = 0.85;
var PULSE_RANGE = 640;
var BLADE_HIT_CD = 0.45;
var BLADE_SIZE = 22;
var MISSILE_SPEED = 380;
var MISSILE_TURN = 5.2;
var BOLT_RANGE = 440;
var BOLT_JUMP_RANGE = 210;
var TIMED_WEAPONS = ["pulse", "aura", "missile", "bolt", "nova", "vortex", "storm"];
function bladeLevel(p) {
  const b = p.weapons.blade;
  if (b) return { def: WEAPONS.blade, lv: b.lv };
  const v = p.weapons.vortex;
  if (v) return { def: WEAPONS.vortex, lv: v.lv };
  return null;
}
function updateWeapons(s, dt) {
  const n = s.players.length;
  const flip = s.tick & 1;
  for (let k = 0; k < n; k++) {
    const slot = flip ? n - 1 - k : k;
    const p = s.players[slot];
    if (p.downed || p.eliminated || p.hp <= 0) continue;
    updateWeaponsFor(s, slot, dt);
  }
  for (let k = 0; k < n; k++) {
    updateMissiles(s, flip ? n - 1 - k : k, dt);
  }
}
function updateWeaponsFor(s, slot, dt) {
  const p = s.players[slot];
  const blade = bladeLevel(p);
  if (blade) {
    const lvl = blade.def.levels[blade.lv - 1];
    p.bladeAngle += (lvl.spin ?? 3) * p.rateMul * dt;
  }
  for (const id of TIMED_WEAPONS) {
    const w = p.weapons[id];
    if (!w) continue;
    w.t -= dt * p.rateMul;
    if (w.t > 0) continue;
    const lvl = WEAPONS[id].levels[w.lv - 1];
    let fired = false;
    if (id === "pulse") fired = firePulse(s, slot, lvl);
    else if (id === "aura") fired = tickAura(s, slot, lvl);
    else if (id === "missile") fired = fireMissiles(s, slot, lvl);
    else if (id === "bolt") fired = fireBolt(s, slot, lvl);
    else if (id === "nova") fired = fireNova(s, slot, lvl);
    else if (id === "vortex") fired = tickVortex(s, slot, lvl);
    else fired = fireBolt(s, slot, lvl, "storm");
    if (fired) w.t = lvl.cd;
  }
  updateBlades(s, slot);
}
function firePulse(s, slot, lvl) {
  const p = s.players[slot];
  const target = s.nearestEnemy(p.x, p.y, PULSE_RANGE, void 0, slot);
  if (!target) return false;
  const base = Math.atan2(target.y - p.y, target.x - p.x);
  p.aim = base;
  p.aimT = 0.5;
  const count = lvl.count ?? 1;
  for (let i = 0; i < count; i++) {
    const a = base + (i - (count - 1) / 2) * 0.15;
    const c = Math.cos(a);
    const sn = Math.sin(a);
    s.bullets.push({
      id: s.allocEntityId(),
      owner: slot,
      x: p.x + c * 24,
      y: p.y + sn * 24,
      vx: c * PULSE_SPEED,
      vy: sn * PULSE_SPEED,
      r: 8,
      dmg: lvl.dmg,
      pierce: lvl.pierce ?? 0,
      life: PULSE_LIFE,
      hits: []
    });
  }
  s.events.push({ type: "shoot", weapon: "pulse", slot });
  return true;
}
function tickAura(s, slot, lvl) {
  const p = s.players[slot];
  const radius = lvl.radius ?? 100;
  let touched = false;
  for (const e of s.enemies) {
    if (e.hp <= 0 || e.ghost === slot) continue;
    const dx = e.x - p.x;
    const dy = e.y - p.y;
    const rr = radius + e.r;
    if (dx * dx + dy * dy > rr * rr) continue;
    s.hit(e, lvl.dmg, "aura", dx, dy, 12, slot);
    touched = true;
  }
  return touched;
}
function fireMissiles(s, slot, lvl) {
  const p = s.players[slot];
  const count = lvl.count ?? 1;
  const targets = s.pickEnemies(p.x, p.y, PULSE_RANGE, count);
  if (targets.length === 0) return false;
  for (let i = 0; i < count; i++) {
    const t = targets[i % targets.length];
    const a = Math.atan2(t.y - p.y, t.x - p.x) + s.rng.range(-0.45, 0.45);
    s.missiles.push({
      id: s.allocEntityId(),
      owner: slot,
      x: p.x,
      y: p.y,
      ang: a,
      target: t.id,
      dmg: lvl.dmg,
      radius: lvl.radius ?? 60,
      life: 3.2
    });
  }
  s.events.push({ type: "shoot", weapon: "missile", slot });
  return true;
}
function updateMissiles(s, slot, dt) {
  const ms = s.missiles;
  for (let i = ms.length - 1; i >= 0; i--) {
    const m = ms[i];
    if (m.owner !== slot) continue;
    m.life -= dt;
    let target = s.enemyById(m.target);
    if (!target) {
      target = s.nearestEnemy(m.x, m.y, 340, void 0, slot);
      m.target = target ? target.id : 0;
    }
    if (target) {
      const want = Math.atan2(target.y - m.y, target.x - m.x);
      let diff = want - m.ang;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      const turn = MISSILE_TURN * dt;
      m.ang += Math.max(-turn, Math.min(turn, diff));
    }
    m.x += Math.cos(m.ang) * MISSILE_SPEED * dt;
    m.y += Math.sin(m.ang) * MISSILE_SPEED * dt;
    const reached = target != null && Math.hypot(target.x - m.x, target.y - m.y) < target.r + 16;
    if (reached || m.life <= 0) {
      explode(s, m.x, m.y, m.radius, m.dmg, m.owner);
      ms.splice(i, 1);
    }
  }
}
function explode(s, x, y, radius, dmg, owner) {
  for (const e of s.enemies) {
    if (e.hp <= 0 || e.ghost === owner) continue;
    const dx = e.x - x;
    const dy = e.y - y;
    const rr = radius + e.r;
    if (dx * dx + dy * dy > rr * rr) continue;
    s.hit(e, dmg, "missile", dx, dy, 150, owner);
  }
  s.events.push({ type: "boom", x, y, r: radius });
}
function fireBolt(s, slot, lvl, src = "bolt") {
  const p = s.players[slot];
  const first = s.nearestEnemy(p.x, p.y, BOLT_RANGE, void 0, slot);
  if (!first) return false;
  const jumps = lvl.jumps ?? 2;
  const visited = [];
  const pts = [p.x, p.y];
  let dmg = lvl.dmg;
  let node = first;
  while (node) {
    visited.push(node.id);
    pts.push(node.x, node.y);
    s.hit(node, dmg, src, node.x - p.x, node.y - p.y, 30, slot);
    dmg *= 0.85;
    node = visited.length > jumps ? null : s.nearestEnemy(node.x, node.y, BOLT_JUMP_RANGE, visited, slot);
  }
  s.events.push({ type: "zap", pts, slot });
  return true;
}
function fireNova(s, slot, lvl) {
  const p = s.players[slot];
  const target = s.nearestEnemy(p.x, p.y, PULSE_RANGE, void 0, slot);
  if (!target) return false;
  const base = Math.atan2(target.y - p.y, target.x - p.x);
  p.aim = base;
  p.aimT = 0.5;
  const count = lvl.count ?? 1;
  for (let i = 0; i < count; i++) {
    const a = base + (i - (count - 1) / 2) * 0.16;
    const c = Math.cos(a);
    const sn = Math.sin(a);
    s.bullets.push({
      id: s.allocEntityId(),
      owner: slot,
      x: p.x + c * 24,
      y: p.y + sn * 24,
      vx: c * PULSE_SPEED,
      vy: sn * PULSE_SPEED,
      r: 9,
      dmg: lvl.dmg,
      pierce: lvl.pierce ?? 0,
      life: PULSE_LIFE,
      hits: [],
      boom: lvl.radius ?? 56
    });
  }
  s.events.push({ type: "shoot", weapon: "nova", slot });
  return true;
}
function tickVortex(s, slot, lvl) {
  const p = s.players[slot];
  const radius = lvl.radius ?? 150;
  let touched = false;
  for (const e of s.enemies) {
    if (e.hp <= 0 || e.ghost === slot) continue;
    const dx = e.x - p.x;
    const dy = e.y - p.y;
    const rr = radius + e.r;
    const d2 = dx * dx + dy * dy;
    if (d2 > rr * rr) continue;
    const d = Math.sqrt(d2) || 1;
    const pull = e.kind === "elite" ? 0.2 : 1;
    e.kx -= dx / d * 150 * pull;
    e.ky -= dy / d * 150 * pull;
    s.hit(e, lvl.dmg, "vortex", -dx / d, -dy / d, 8, slot);
    touched = true;
  }
  return touched;
}
function updateBlades(s, slot) {
  const p = s.players[slot];
  const bl = bladeLevel(p);
  if (!bl) return;
  const lvl = bl.def.levels[bl.lv - 1];
  const src = p.weapons.blade ? "blade" : "vortex";
  const count = lvl.count ?? 1;
  const radius = lvl.radius ?? 84;
  for (const e of s.enemies) {
    if (e.hp <= 0 || e.bladeT > 0 || e.ghost === slot) continue;
    for (let i = 0; i < count; i++) {
      const a = p.bladeAngle + i * Math.PI * 2 / count;
      const bx = p.x + Math.cos(a) * radius;
      const by = p.y + Math.sin(a) * radius;
      const dx = e.x - bx;
      const dy = e.y - by;
      const rr = e.r + BLADE_SIZE;
      if (dx * dx + dy * dy > rr * rr) continue;
      e.bladeT = BLADE_HIT_CD;
      s.hit(e, lvl.dmg, src, -Math.sin(a), Math.cos(a), 70, slot);
      break;
    }
  }
}

// assets/scripts/core/sim.ts
function freshPlayer(slot = 0) {
  return {
    slot,
    x: 0,
    y: 0,
    hp: PLAYER_BASE.hp,
    maxHp: PLAYER_BASE.hp,
    r: PLAYER_BASE.r,
    level: 1,
    xp: 0,
    xpNext: xpForLevel(1),
    invuln: 0,
    regen: 0,
    speedMul: 1,
    dmgMul: 1,
    rateMul: 1,
    pickupMul: 1,
    xpMul: 1,
    crit: PLAYER_BASE.crit,
    critMul: PLAYER_BASE.critMul,
    armor: 0,
    shieldTimer: 0,
    dmgTakenMul: 1,
    drain: 0,
    moveX: 0,
    moveY: 0,
    aim: -Math.PI / 2,
    aimT: 0,
    bladeAngle: 0,
    weapons: {},
    passives: {},
    deals: {},
    downed: false,
    eliminated: false,
    bleedOut: 0,
    reviveProgress: 0,
    kills: 0,
    damageDealt: 0,
    ai: false
  };
}
var Sim = class {
  constructor(opts) {
    // 1v1 决斗状态：回合、比分、回合阶段（fight / break）、胜者
    this.round = 1;
    this.roundPhase = "fight";
    this.breakT = 0;
    this.score = [0, 0];
    this.duelWinner = -1;
    this.duelDamage = [0, 0];
    this.roundTime = 0;
    this.tick = 0;
    this.phase = "over";
    this.t = 0;
    this.enemies = [];
    this.bullets = [];
    this.missiles = [];
    this.ebullets = [];
    this.gems = [];
    this.pods = [];
    this.hazards = [];
    this.choicesBy = [[]];
    this.pendingBy = [0];
    this.rerollsBy = [REROLLS];
    this.kills = 0;
    this.killScore = 0;
    this.victory = false;
    this.reviveUsed = false;
    this.events = [];
    this.spawnAcc = 0;
    this.scriptIdx = 0;
    this.eventQueue = [];
    this.nextSurge = 105;
    this.nextElite = 120;
    this.wave = 0;
    this.nextId = 1;
    this.nextEntityId = 1;
    this.w = opts.width;
    this.h = opts.height;
    this.duration = opts.duration ?? DURATION;
    this.playerCount = opts.players === 2 ? 2 : 1;
    this.mode = opts.mode ?? (this.playerCount === 2 ? "coop" : "solo");
    this.endless = this.mode === "endless";
    this.duel = this.mode === "duel";
    if (this.endless) this.duration = opts.duration ?? ENDLESS_CAP;
    if (this.duel) this.duration = opts.duration ?? DUEL.DURATION;
    this.spawnR = this.playerCount === 2 ? Math.min(Math.hypot(this.w, this.h) / 2 + COOP.SPAWN_MARGIN, 900) : Math.min(Math.hypot(this.w, this.h) / 2 + 70, ENDLESS_SPAWN_R);
    this.maxEnemies = this.playerCount === 2 ? COOP.MAX_ENEMIES : MAX_ENEMIES;
    this.spawnMul = this.playerCount === 2 ? COOP.SPAWN_MUL : 1;
    if (this.duel) {
      this.maxEnemies = DUEL.MAX_ENEMIES;
      this.spawnMul = DUEL.SPAWN_MUL;
    }
    this.rng = new Rng(opts.seed ?? 1);
    this.players = this.makePlayers(this.playerCount);
  }
  // 单人兼容入口：永远指向 0 号玩家
  get player() {
    return this.players[0];
  }
  get choices() {
    return this.choicesBy[0] || [];
  }
  get pending() {
    return this.pendingBy[0] || 0;
  }
  get rerolls() {
    return this.rerollsBy[0] || 0;
  }
  makePlayers(count) {
    const arr = [];
    for (let i = 0; i < count; i++) arr.push(freshPlayer(i));
    return arr;
  }
  allocEntityId() {
    return this.nextEntityId++;
  }
  start(seed = Math.floor(Math.random() * 2147483647), playerCount) {
    if (playerCount !== void 0) this.playerCount = playerCount === 2 ? 2 : 1;
    this.maxEnemies = this.playerCount === 2 ? COOP.MAX_ENEMIES : MAX_ENEMIES;
    this.spawnMul = this.playerCount === 2 ? COOP.SPAWN_MUL : 1;
    if (this.duel) {
      this.maxEnemies = DUEL.MAX_ENEMIES;
      this.spawnMul = DUEL.SPAWN_MUL;
    }
    this.rng = new Rng(seed);
    this.phase = "playing";
    this.t = 0;
    this.players = this.makePlayers(this.playerCount);
    for (const p of this.players) {
      p.weapons.pulse = { lv: 1, t: 0.2 };
      if (this.playerCount === 2) {
        p.x = p.slot === 0 ? -80 : 80;
        p.y = 0;
      }
    }
    this.enemies = [];
    this.bullets = [];
    this.missiles = [];
    this.ebullets = [];
    this.gems = [];
    this.pods = [];
    this.hazards = [];
    this.eventQueue = this.planEvents();
    this.choicesBy = this.players.map(() => []);
    this.pendingBy = this.players.map(() => 0);
    this.rerollsBy = this.players.map(() => REROLLS);
    this.kills = 0;
    this.killScore = 0;
    this.victory = false;
    this.reviveUsed = false;
    this.events = [];
    this.spawnAcc = 0;
    this.scriptIdx = 0;
    this.nextSurge = 105;
    this.nextElite = 120;
    this.wave = 0;
    this.nextId = 1;
    this.nextEntityId = 1;
    if (this.duel) {
      this.score = [0, 0];
      this.duelWinner = -1;
      this.duelDamage = [0, 0];
      this.round = 1;
      this.roundPhase = "fight";
      this.breakT = 0;
      this.roundTime = 0;
      this.scriptIdx = SCRIPT.length;
      this.beginRound();
    }
  }
  setMove(x, y, slot = 0) {
    const p = this.players[slot];
    if (!p) return;
    p.moveX = Number.isFinite(x) ? x : 0;
    p.moveY = Number.isFinite(y) ? y : 0;
  }
  drainEvents() {
    const out = this.events;
    this.events = [];
    return out;
  }
  get timeLeft() {
    return Math.max(0, this.duration - this.t);
  }
  // HUD 计时：限时模式显示剩余时间，无尽模式显示已生存时间
  get clock() {
    return this.endless ? Math.floor(this.t) : this.timeLeft;
  }
  get auraRadius() {
    return this.auraRadiusFor(0);
  }
  auraRadiusFor(slot) {
    const p = this.players[slot];
    if (!p || p.downed || p.eliminated) return 0;
    const w = p.weapons.aura;
    const v = p.weapons.vortex;
    const auraR = w ? WEAPONS.aura.levels[w.lv - 1].radius ?? 0 : 0;
    const vortexR = v ? WEAPONS.vortex.levels[v.lv - 1].radius ?? 0 : 0;
    return Math.max(auraR, vortexR);
  }
  activeAuras() {
    const out = [];
    for (let i = 0; i < this.players.length; i++) {
      const r = this.auraRadiusFor(i);
      if (r > 0) out.push({ x: this.players[i].x, y: this.players[i].y, r });
    }
    return out;
  }
  get liveScore() {
    const timeScore = Math.floor(Math.min(this.t, this.duration)) * 8;
    const levelScore = this.players[0].level * 40;
    let hpSum = 0;
    for (const p of this.players) {
      if (!p.eliminated && !p.downed) hpSum += Math.round(p.hp);
    }
    const hpScore = this.playerCount === 1 ? Math.round(this.player.hp) * 2 : hpSum * 2;
    const clearScore = this.victory ? 500 : 0;
    return this.killScore + timeScore + levelScore + hpScore + clearScore;
  }
  get summary() {
    const time = Math.min(this.t, this.duration);
    const timeScore = Math.floor(time) * 8;
    const levelScore = this.players[0].level * 40;
    let hpSum = 0;
    for (const p of this.players) {
      if (!p.eliminated && !p.downed) hpSum += Math.round(p.hp);
    }
    const hpScore = this.playerCount === 1 ? Math.round(this.player.hp) * 2 : hpSum * 2;
    const clearScore = this.victory ? 500 : 0;
    return {
      score: this.liveScore,
      kills: this.kills,
      level: this.players[0].level,
      time,
      // 双人结算的「存活生命合计」要和 hpScore 用的是同一个数，否则面板上 104 却 +328
      hp: this.playerCount === 1 ? Math.round(this.player.hp) : hpSum,
      victory: this.victory,
      killScore: this.killScore,
      levelScore,
      hpScore,
      timeScore,
      clearScore,
      mode: this.mode
    };
  }
  step(dt) {
    if (this.phase !== "playing") return;
    this.tick++;
    if (this.duel) {
      this.roundTime += dt;
      if (this.roundPhase === "break") {
        this.clearField();
        this.breakT -= dt;
        if (this.breakT <= 0) this.beginRound();
        return;
      }
    }
    this.t = Math.min(this.t + dt, this.duration);
    this.updatePlayers(dt);
    updateWeapons(this, dt);
    this.updateSpawn(dt);
    this.updateEvents(dt);
    this.updateEnemies(dt);
    this.updateBullets(dt);
    this.updateEBullets(dt);
    this.updateGems(dt);
    if (this.enemies.some((e) => e.hp <= 0)) this.enemies = this.enemies.filter((e) => e.hp > 0);
    if (this.duel && this.roundPhase === "fight") {
      const a = this.players[0].hp <= 0;
      const b = this.players[1].hp <= 0;
      if (a || b) this.finishRound(a && b ? -1 : a ? 1 : 0);
    }
    if (this.duel && this.roundPhase === "break") this.clearField();
    if (this.phase === "playing" && this.playerCount === 2 && !this.hasActivePlayer()) this.finish(false);
    if (this.phase === "playing" && this.t >= this.duration) {
      if (this.duel) this.finishRound(this.duelTimeWinner());
      else this.finish(!this.endless);
    }
  }
  choose(index, slot = 0) {
    if (this.phase !== "levelup") return false;
    const choices = this.choicesBy[slot];
    const o = choices ? choices[index] : void 0;
    if (!o || (this.pendingBy[slot] ?? 0) <= 0) return false;
    const p = this.players[slot] || this.player;
    const isNew = o.kind === "weapon" ? !p.weapons[o.id] : o.kind === "passive" ? !(p.passives[o.id] ?? 0) : false;
    if (isNew && ownedSlots(p) >= MAX_SLOTS) return false;
    applyUpgrade(this, o, slot);
    this.pendingBy[slot]--;
    if (this.pendingBy[slot] > 0) {
      this.choicesBy[slot] = rollUpgrades(this, slot);
    } else {
      this.choicesBy[slot] = [];
    }
    if (!this.anyPending()) {
      this.choicesBy = this.choicesBy.map(() => []);
      this.phase = "playing";
    }
    return true;
  }
  reroll(slot = 0) {
    if (this.phase !== "levelup" || (this.rerollsBy[slot] ?? 0) <= 0 || (this.pendingBy[slot] ?? 0) <= 0) return false;
    this.rerollsBy[slot]--;
    this.choicesBy[slot] = rollUpgrades(this, slot);
    this.events.push({ type: "reroll", left: this.rerollsBy[slot], slot });
    return true;
  }
  // 兜底：替某位玩家自动选掉一次升级（断线托管 / 超时 / 脚本用），保证不会卡在选卡阶段
  autoPick(slot = 0) {
    if (this.phase !== "levelup" || (this.pendingBy[slot] ?? 0) <= 0) return false;
    if (!this.choicesBy[slot] || this.choicesBy[slot].length === 0) this.choicesBy[slot] = rollUpgrades(this, slot);
    const n = this.choicesBy[slot].length;
    for (let i = 0; i < n; i++) {
      if (this.choose(i, slot)) return true;
    }
    this.pendingBy[slot]--;
    this.choicesBy[slot] = [];
    if (!this.anyPending()) {
      this.choicesBy = this.choicesBy.map(() => []);
      this.phase = "playing";
    }
    return true;
  }
  // 激励广告复活：每局一次，回到 playing、回 50% 血、清弹幕并震开周围敌人
  revive() {
    if (this.phase !== "over" || this.victory || this.reviveUsed || this.playerCount !== 1) return false;
    const p = this.player;
    this.reviveUsed = true;
    p.hp = Math.max(1, Math.round(p.maxHp * 0.5));
    p.invuln = 2.5;
    p.downed = false;
    p.eliminated = false;
    p.bleedOut = 0;
    p.reviveProgress = 0;
    p.moveX = 0;
    p.moveY = 0;
    this.pendingBy[0] = 0;
    this.choicesBy[0] = [];
    this.victory = false;
    this.phase = "playing";
    for (const e of this.enemies) {
      const dx = e.x - p.x;
      const dy = e.y - p.y;
      const d = Math.hypot(dx, dy) || 1;
      if (d < 420) {
        const push = (420 - d) * 1.2;
        e.kx += dx / d * push * 6;
        e.ky += dy / d * push * 6;
        if (d < 220) {
          e.hp -= Math.max(60, p.maxHp);
          if (e.hp <= 0) this.kill(e, 0);
        }
      }
    }
    if (this.enemies.some((e) => e.hp <= 0)) this.enemies = this.enemies.filter((e) => e.hp > 0);
    this.ebullets = [];
    this.events.push({ type: "revive", x: p.x, y: p.y, slot: 0 });
    this.alert("\u7EED\u547D\u6210\u529F\uFF0C\u518D\u6218\u5230\u5E95");
    return true;
  }
  choicesFor(slot) {
    return this.choicesBy[slot] || [];
  }
  pendingFor(slot) {
    return this.pendingBy[slot] || 0;
  }
  rerollsFor(slot) {
    return this.rerollsBy[slot] || 0;
  }
  // slot：索敌方。决斗里会跳过自己的幻影对手（它就在自己脚下），但会把对手的幻影当目标
  nearestEnemy(x, y, maxDist, skip, slot = -1) {
    let best = null;
    let bestD = maxDist * maxDist;
    for (const e of this.enemies) {
      if (e.hp <= 0) continue;
      if (e.ghost !== void 0 && e.ghost === slot) continue;
      if (skip && skip.indexOf(e.id) >= 0) continue;
      const dx = e.x - x;
      const dy = e.y - y;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    return best;
  }
  enemyById(id) {
    if (!id) return null;
    for (const e of this.enemies) if (e.id === id && e.hp > 0) return e;
    return null;
  }
  pickEnemies(x, y, maxDist, count) {
    const pool = [];
    const max2 = maxDist * maxDist;
    for (const e of this.enemies) {
      if (e.hp <= 0) continue;
      const dx = e.x - x;
      const dy = e.y - y;
      if (dx * dx + dy * dy <= max2) pool.push(e);
    }
    const out = [];
    while (out.length < count && pool.length > 0) {
      const i = this.rng.int(pool.length);
      out.push(pool[i]);
      pool.splice(i, 1);
    }
    return out;
  }
  hit(e, base, src, kx = 0, ky = 0, knock = 0, owner = 0) {
    if (e.hp <= 0) return;
    const p = this.players[owner] || this.player;
    const crit = this.rng.next() < p.crit;
    const dmg = Math.max(1, Math.round(base * p.dmgMul * (crit ? p.critMul : 1)));
    if (e.ghost !== void 0) {
      this.duelHit(e.ghost, owner, dmg, src, crit);
      e.hp = this.players[e.ghost].hp;
      return;
    }
    p.damageDealt += Math.min(Math.max(0, e.hp), dmg);
    e.hp -= dmg;
    e.flash = 0.09;
    if (knock) {
      const k = knock * ENEMIES[e.kind].knock;
      e.kx += kx * k;
      e.ky += ky * k;
    }
    this.events.push({
      type: "hit",
      x: e.x + this.rng.range(-6, 6),
      y: e.y - e.r * 0.6,
      amount: dmg,
      crit,
      src,
      slot: owner
    });
    if (e.hp <= 0) this.kill(e, owner);
  }
  hurt(amount, slot = 0, from = -1) {
    const p = this.players[slot];
    if (!p || this.phase !== "playing" || p.invuln > 0 || p.downed || p.eliminated || p.hp <= 0) return;
    if (this.duel && this.roundPhase !== "fight") return;
    const phaseLv = p.passives.phase ?? 0;
    if (phaseLv > 0 && p.shieldTimer <= 0) {
      p.shieldTimer = SHIELD_CD[phaseLv];
      p.invuln = 0.4;
      this.events.push({ type: "block", x: p.x, y: p.y, slot });
      return;
    }
    const dmg = Math.max(1, Math.round(amount * p.dmgTakenMul - p.armor));
    p.hp -= dmg;
    p.invuln = this.duel ? DUEL.HIT_INVULN : 0.55;
    this.events.push({ type: "hurt", amount: dmg, slot, from });
    if (p.hp <= 0) {
      p.hp = 0;
      if (this.duel) return;
      if (this.playerCount === 1) {
        this.phase = "over";
        this.victory = false;
        this.events.push({ type: "die", slot });
      } else {
        this.enterDowned(p);
      }
    }
  }
  alert(text) {
    this.events.push({ type: "alert", text });
  }
  spawnEnemy(kind, x, y, hpMul = 1) {
    const def = ENEMIES[kind];
    const hp = def.hp * hpScale(this.t) * hpMul;
    const tgt = this.playerCount === 1 ? this.player : this.nearestTarget(x, y);
    const tx = tgt.x;
    const ty = tgt.y;
    const e = {
      id: this.nextId++,
      kind,
      x,
      y,
      hp,
      maxHp: hp,
      r: def.r,
      speed: def.speed * speedScale(this.t) * this.rng.range(0.92, 1.08),
      dmg: def.dmg * dmgScale(this.t),
      score: def.score,
      kx: 0,
      ky: 0,
      flash: 0,
      atkCd: 0,
      bladeT: 0,
      shootCd: this.rng.range(0.8, 2.4),
      ang: Math.atan2(ty - y, tx - x),
      wob: this.rng.range(0, Math.PI * 2),
      state: 0,
      timer: 0
    };
    this.enemies.push(e);
    return e;
  }
  // 出怪中心：单人就是玩家；双人在大地图上随机挑一个存活玩家，
  // 这样两人跑散后各自身边都有压力，不会都往中间挤
  spawnAnchor() {
    if (this.playerCount === 1) return { x: this.player.x, y: this.player.y };
    const active = this.players.filter((p) => !p.eliminated);
    if (!active.length) return { x: 0, y: 0 };
    const i = Math.min(active.length - 1, Math.floor(this.rng.next() * active.length));
    return { x: active[i].x, y: active[i].y };
  }
  spawnAt(kind, angle, distMul = 1) {
    if (this.duel) {
      const pt = this.duelEdgePoint();
      return this.spawnEnemy(kind, pt.x, pt.y);
    }
    const r = this.spawnR * distMul + this.rng.range(-24, 24);
    const a = this.spawnAnchor();
    return this.spawnEnemy(kind, a.x + Math.cos(angle) * r, a.y + Math.sin(angle) * r);
  }
  spawnArc(kind, n, angle, spread, distMul = 1) {
    for (let i = 0; i < n; i++) this.spawnAt(kind, angle + this.rng.range(-spread, spread), distMul);
  }
  spawnRing(kind, n, distMul) {
    if (this.duel) {
      for (let i = 0; i < n; i++) this.spawnAt(kind, 0);
      return;
    }
    const a0 = this.rng.range(0, Math.PI * 2);
    const r = this.spawnR * distMul;
    const c = this.spawnAnchor();
    const cx = c.x;
    const cy = c.y;
    for (let i = 0; i < n; i++) {
      const a = a0 + i / n * Math.PI * 2 + this.rng.range(-0.05, 0.05);
      this.spawnEnemy(kind, cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
  }
  addXp(v, slot = 0) {
    const collector = this.players[slot] || this.player;
    if (this.duel) {
      if (this.roundPhase !== "fight" || collector.hp <= 0) return;
      collector.xp += v * collector.xpMul;
      let up = 0;
      while (collector.xp >= collector.xpNext) {
        collector.xp -= collector.xpNext;
        collector.level++;
        collector.xpNext = xpForLevel(collector.level);
        up++;
      }
      if (up > 0) {
        collector.hp = Math.min(collector.maxHp, collector.hp + DUEL.LEVEL_HEAL * up);
        this.pendingBy[slot] += up;
      }
      if (this.anyPending()) {
        if (this.phase === "playing") this.phase = "levelup";
        for (let i = 0; i < this.players.length; i++) {
          if (this.pendingBy[i] > 0 && this.choicesBy[i].length === 0) this.choicesBy[i] = rollUpgrades(this, i);
        }
        this.events.push({ type: "levelup", level: collector.level, slot });
      }
      return;
    }
    const lead = this.players[0];
    lead.xp += v * collector.xpMul;
    let gained = 0;
    while (lead.xp >= lead.xpNext) {
      lead.xp -= lead.xpNext;
      lead.level++;
      lead.xpNext = xpForLevel(lead.level);
      gained++;
    }
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i];
      p.xp = lead.xp;
      p.xpNext = lead.xpNext;
      p.level = lead.level;
      if (gained > 0 && !p.eliminated) {
        p.hp = Math.min(p.maxHp, p.hp + 10 * gained);
        this.pendingBy[i] += gained;
      }
    }
    if (this.anyPending() && this.phase === "playing") {
      this.phase = "levelup";
      this.rollChoicesForPending();
      this.events.push({ type: "levelup", level: lead.level, slot: 0 });
    }
  }
  finish(victory) {
    if (this.phase === "over") return;
    this.phase = "over";
    this.victory = victory;
    this.choicesBy = this.choicesBy.map(() => []);
    this.events.push(victory ? { type: "win" } : { type: "die" });
  }
  // ===== 1v1 决斗 =====
  // 开一个新回合：清场、双方回到出生点、装备重置、发随机开局补给、重建幻影对手
  beginRound() {
    this.t = 0;
    this.roundPhase = "fight";
    this.breakT = 0;
    this.enemies = [];
    this.bullets = [];
    this.missiles = [];
    this.ebullets = [];
    this.gems = [];
    this.pods = [];
    this.hazards = [];
    this.spawnAcc = 0;
    this.eventQueue = this.planEvents();
    this.choicesBy = this.players.map(() => []);
    this.pendingBy = this.players.map(() => 0);
    const gift = this.rollOpening();
    let giftName = "";
    for (const p of this.players) {
      const slot = p.slot;
      Object.assign(p, freshPlayer(slot));
      p.maxHp = Math.round(p.maxHp * DUEL.HP_MUL);
      p.hp = p.maxHp;
      p.x = slot === 0 ? -DUEL.SPAWN_X : DUEL.SPAWN_X;
      p.y = 0;
      p.invuln = DUEL.START_INVULN;
      p.aim = slot === 0 ? 0 : Math.PI;
      p.weapons.pulse = { lv: 1, t: 0.2 };
      giftName = this.giveOpening(p, gift);
    }
    this.spawnGhosts();
    this.alert(`\u7B2C ${this.round} \u56DE\u5408 \xB7 \u672C\u56DE\u5408\u8865\u7ED9\uFF1A${giftName}`);
  }
  // 随机一把非初始武器或一个被动
  rollOpening() {
    const total = DUEL_OPENING_WEAPONS.length + DUEL_OPENING_PASSIVES.length;
    const i = this.rng.int(total);
    return i < DUEL_OPENING_WEAPONS.length ? DUEL_OPENING_WEAPONS[i] : DUEL_OPENING_PASSIVES[i - DUEL_OPENING_WEAPONS.length];
  }
  // 开局补给：发一把非初始武器 Lv1 或一个被动 Lv1
  giveOpening(p, id) {
    if (DUEL_OPENING_WEAPONS.indexOf(id) >= 0) {
      p.weapons[id] = { lv: 1, t: 0.3 };
      return WEAPONS[id].name;
    }
    p.passives[id] = 1;
    applyPassive(p, id);
    return PASSIVES[id].name;
  }
  spawnGhosts() {
    for (const p of this.players) {
      this.enemies.push({
        id: this.nextId++,
        kind: "duelist",
        x: p.x,
        y: p.y,
        hp: p.hp,
        maxHp: p.maxHp,
        r: p.r + 4,
        speed: 0,
        dmg: 0,
        score: 0,
        kx: 0,
        ky: 0,
        flash: 0,
        atkCd: 0,
        bladeT: 0,
        shootCd: 99,
        ang: p.aim,
        wob: 0,
        state: 0,
        timer: 0,
        ghost: p.slot
      });
    }
  }
  // 玩家武器命中幻影对手：伤害结算到对方身上，并计入造成伤害统计
  duelHit(slot, owner, dmg, src, crit) {
    const tp = this.players[slot];
    const op = this.players[owner];
    if (!tp || !op || tp.eliminated || tp.hp <= 0 || this.roundPhase !== "fight") return;
    this.events.push({ type: "hit", x: tp.x + this.rng.range(-6, 6), y: tp.y - 12, amount: dmg, crit, src, slot: owner });
    const before = tp.hp;
    this.hurt(dmg, slot, owner);
    const dealt = Math.max(0, before - tp.hp);
    if (dealt > 0) {
      op.damageDealt += dealt;
      this.duelDamage[owner] += dealt;
    }
  }
  // 回合时间到：血量百分比高者胜，完全相同判平局
  duelTimeWinner() {
    const a = this.players[0];
    const b = this.players[1];
    const ra = a.hp / a.maxHp;
    const rb = b.hp / b.maxHp;
    if (Math.abs(ra - rb) < 1e-6) return -1;
    return ra > rb ? 0 : 1;
  }
  finishRound(winner) {
    if (!this.duel || this.roundPhase !== "fight") return;
    this.roundPhase = "break";
    this.breakT = DUEL.BREAK;
    this.choicesBy = this.players.map(() => []);
    this.pendingBy = this.players.map(() => 0);
    if (this.phase === "levelup") this.phase = "playing";
    if (winner >= 0) this.score[winner]++;
    this.events.push({ type: "roundEnd", winner, score0: this.score[0], score1: this.score[1] });
    if (winner >= 0 && this.score[winner] >= DUEL.WINS) {
      this.duelWinner = winner;
      this.phase = "over";
      this.victory = winner === 0;
      this.events.push({ type: "win" });
      return;
    }
    if (winner >= 0) this.round++;
  }
  // 清掉场上的野怪、弹幕、宝石与事件物
  clearField() {
    this.enemies = [];
    this.bullets = [];
    this.missiles = [];
    this.ebullets = [];
    this.gems = [];
    this.pods = [];
    this.hazards = [];
  }
  // 场地边缘随机一点（决斗野怪出生点）
  duelEdgePoint() {
    const m = DUEL.EDGE_MARGIN;
    const hw = Math.max(20, this.w / 2 - m);
    const hh = Math.max(20, this.h / 2 - m);
    let r = this.rng.next() * 4 * (hw + hh);
    if (r < 2 * hw) return { x: -hw + r, y: -hh };
    r -= 2 * hw;
    if (r < 2 * hh) return { x: hw, y: -hh + r };
    r -= 2 * hh;
    if (r < 2 * hw) return { x: hw - r, y: hh };
    r -= 2 * hw;
    return { x: -hw, y: hh - r };
  }
  dropGem(x, y, kind, value) {
    const a = this.rng.range(0, Math.PI * 2);
    const sp = this.rng.range(40, 150);
    this.gems.push({ id: this.allocEntityId(), x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, kind, value, age: 0, pull: false, pullBy: -1, sp: 0 });
  }
  // 自爆虫引爆：对爆炸范围内的玩家造成伤害（被提前打死则不会走到这里）
  detonate(e) {
    e.hp = 0;
    this.events.push({ type: "blast", x: e.x, y: e.y, r: BOMBER.BLAST });
    const rr = BOMBER.BLAST + 17;
    for (const p of this.players) {
      if (p.downed || p.eliminated) continue;
      const dx = p.x - e.x;
      const dy = p.y - e.y;
      if (dx * dx + dy * dy <= rr * rr) this.hurt(e.dmg, p.slot);
    }
    this.kill(e, 0);
  }
  kill(e, owner = 0) {
    this.kills++;
    this.killScore += e.score;
    const p = this.players[owner];
    if (p) p.kills++;
    this.events.push({ type: "death", x: e.x, y: e.y, kind: e.kind });
    switch (e.kind) {
      case "mite":
      case "shard":
        this.dropGem(e.x, e.y, "gem", 1);
        break;
      case "shell":
        this.dropGem(e.x, e.y, "big", 4);
        if (this.rng.chance(0.09)) this.dropGem(e.x, e.y, "heal", 0);
        break;
      case "spitter":
        this.dropGem(e.x, e.y, "big", 3);
        break;
      case "splitter": {
        this.dropGem(e.x, e.y, "gem", 1);
        this.dropGem(e.x, e.y, "gem", 1);
        const a = this.rng.range(0, Math.PI * 2);
        const ox = Math.cos(a) * 16;
        const oy = Math.sin(a) * 16;
        this.spawnEnemy("shard", e.x + ox, e.y + oy, 0.6);
        this.spawnEnemy("shard", e.x - ox, e.y - oy, 0.6);
        break;
      }
      case "charger":
        this.dropGem(e.x, e.y, "big", 3);
        break;
      case "bomber":
        this.dropGem(e.x, e.y, "gem", 1);
        break;
      case "elite":
        this.dropGem(e.x, e.y, "heal", 0);
        for (let i = 0; i < 8; i++) this.dropGem(e.x, e.y, "big", 3);
        break;
    }
  }
  anyPending() {
    for (let i = 0; i < this.players.length; i++) {
      if (!this.players[i].eliminated && this.pendingBy[i] > 0) return true;
    }
    return false;
  }
  rollChoicesForPending() {
    for (let i = 0; i < this.players.length; i++) {
      if (!this.players[i].eliminated && this.pendingBy[i] > 0) {
        this.choicesBy[i] = rollUpgrades(this, i);
      } else {
        this.choicesBy[i] = [];
      }
    }
  }
  hasActivePlayer() {
    for (const p of this.players) if (!p.downed && !p.eliminated) return true;
    return false;
  }
  enterDowned(p) {
    p.downed = true;
    p.hp = 0;
    p.bleedOut = COOP.BLEED_OUT;
    p.reviveProgress = 0;
    p.moveX = 0;
    p.moveY = 0;
    p.shieldTimer = 0;
    this.events.push({ type: "down", slot: p.slot, x: p.x, y: p.y });
    for (const e of this.enemies) {
      if (e.hp <= 0) continue;
      const dx = e.x - p.x;
      const dy = e.y - p.y;
      const d = Math.hypot(dx, dy) || 1;
      if (d < 140) {
        e.kx += dx / d * 260;
        e.ky += dy / d * 260;
      }
    }
    if (!this.hasActivePlayer()) {
      for (const q of this.players) {
        q.eliminated = true;
        q.downed = false;
        q.bleedOut = 0;
      }
      this.finish(false);
    }
  }
  updatePlayers(dt) {
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i];
      p.invuln = Math.max(0, p.invuln - dt);
      if (p.shieldTimer > 0) p.shieldTimer = Math.max(0, p.shieldTimer - dt);
      if (p.eliminated) continue;
      if (!p.downed && p.regen > 0) p.hp = Math.min(p.maxHp, p.hp + p.regen * dt);
      if (!p.downed && p.drain > 0 && p.hp > 1) p.hp = Math.max(1, p.hp - p.drain * dt);
      if (p.downed) {
        this.updateDowned(p, dt);
        if (this.phase !== "playing") return;
        continue;
      }
      const len = Math.hypot(p.moveX, p.moveY);
      if (len > 0.01) {
        const k = len > 1 ? 1 / len : 1;
        const mx = p.moveX * k;
        const my = p.moveY * k;
        const sp = PLAYER_BASE.speed * p.speedMul;
        p.x += mx * sp * dt;
        p.y += my * sp * dt;
        if (p.aimT <= 0) p.aim = Math.atan2(my, mx);
      }
      const bx = this.w / 2 - 26;
      const by = this.h / 2 - 26;
      p.x = Math.max(-bx, Math.min(bx, p.x));
      p.y = Math.max(-by, Math.min(by, p.y));
      p.aimT = Math.max(0, p.aimT - dt);
    }
    if (this.duel) {
      for (const e of this.enemies) {
        if (e.ghost === void 0) continue;
        const q = this.players[e.ghost];
        if (!q) continue;
        e.x = q.x;
        e.y = q.y;
        e.hp = q.hp;
        e.maxHp = q.maxHp;
        e.ang = q.aim;
      }
    }
  }
  updateDowned(p, dt) {
    p.bleedOut = Math.max(0, p.bleedOut - dt);
    p.aimT = Math.max(0, p.aimT - dt);
    const len = Math.hypot(p.moveX, p.moveY);
    if (len > 0.01) {
      const k = len > 1 ? 1 / len : 1;
      const sp = PLAYER_BASE.speed * p.speedMul * COOP.CRAWL_MUL;
      p.x += p.moveX * k * sp * dt;
      p.y += p.moveY * k * sp * dt;
    }
    const bx = this.w / 2 - 26;
    const by = this.h / 2 - 26;
    p.x = Math.max(-bx, Math.min(bx, p.x));
    p.y = Math.max(-by, Math.min(by, p.y));
    let nearRescuer = false;
    for (const q of this.players) {
      if (q.slot === p.slot || q.downed || q.eliminated) continue;
      if (Math.hypot(q.x - p.x, q.y - p.y) <= COOP.RESCUE_RADIUS) {
        nearRescuer = true;
        break;
      }
    }
    if (nearRescuer) p.reviveProgress = Math.min(1, p.reviveProgress + dt / COOP.RESCUE_TIME);
    else p.reviveProgress = Math.max(0, p.reviveProgress - dt * 0.25);
    if (p.reviveProgress >= 1) {
      p.downed = false;
      p.hp = Math.max(1, Math.round(p.maxHp * COOP.REVIVE_HP_RATIO));
      p.invuln = 2;
      p.bleedOut = 0;
      p.reviveProgress = 0;
      this.events.push({ type: "revive", x: p.x, y: p.y, slot: p.slot });
      return;
    }
    if (p.bleedOut <= 0) {
      p.downed = false;
      p.eliminated = true;
      p.hp = 0;
      p.reviveProgress = 0;
      this.pendingBy[p.slot] = 0;
      this.choicesBy[p.slot] = [];
      this.events.push({ type: "eliminated", slot: p.slot });
      if (!this.hasActivePlayer()) this.finish(false);
    }
  }
  nearestTarget(x, y) {
    let best = this.players[0];
    let bestD = Infinity;
    for (const p of this.players) {
      if (p.downed || p.eliminated) continue;
      const d = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }
  // 局内随机事件的时间表：22 秒后开始，补给舱与危险区交替出现，间隔随机
  planEvents() {
    const out = [];
    let t = 22 + this.rng.range(0, 6);
    let k = 0;
    while (t < this.duration - 8) {
      out.push({ t, kind: k % 2 === 0 ? "pod" : "hazard" });
      t += 15 + this.rng.range(0, 8);
      k++;
    }
    return out;
  }
  // 事件落点：在某名存活玩家周围随机一圈，并夹在场地内
  eventPoint(minD, maxD, margin) {
    const c = this.spawnAnchor();
    const a = this.rng.range(0, Math.PI * 2);
    const d = this.rng.range(minD, maxD);
    const bx = Math.max(0, this.w / 2 - margin);
    const by = Math.max(0, this.h / 2 - margin);
    return { x: Math.max(-bx, Math.min(bx, c.x + Math.cos(a) * d)), y: Math.max(-by, Math.min(by, c.y + Math.sin(a) * d)) };
  }
  updateEvents(dt) {
    while (this.eventQueue.length > 0 && this.t >= this.eventQueue[0].t) {
      const ev = this.eventQueue.shift();
      if (ev.kind === "pod") this.spawnPod();
      else this.spawnHazard();
    }
    for (let i = this.pods.length - 1; i >= 0; i--) {
      const pod = this.pods[i];
      pod.life -= dt;
      let inside = false;
      for (const p of this.players) {
        if (p.downed || p.eliminated) continue;
        if (Math.hypot(p.x - pod.x, p.y - pod.y) <= EVENTS.POD_RADIUS) {
          inside = true;
          break;
        }
      }
      if (inside) pod.progress = Math.min(1, pod.progress + dt / EVENTS.POD_OPEN_TIME);
      else pod.progress = Math.max(0, pod.progress - dt * 0.6);
      if (pod.progress >= 1) {
        this.openPod(pod);
        this.pods.splice(i, 1);
        continue;
      }
      if (pod.life <= 0) {
        this.pods.splice(i, 1);
        this.alert("\u8865\u7ED9\u8231\u5DF2\u5931\u6548");
      }
    }
    for (let i = this.hazards.length - 1; i >= 0; i--) {
      const hz = this.hazards[i];
      hz.life -= dt;
      hz.tick -= dt;
      if (hz.tick <= 0) {
        hz.tick += EVENTS.HAZARD_TICK;
        for (const p of this.players) {
          if (p.downed || p.eliminated) continue;
          if (Math.hypot(p.x - hz.x, p.y - hz.y) <= hz.r) this.hurt(EVENTS.HAZARD_DPS * EVENTS.HAZARD_TICK, p.slot);
        }
      }
      if (hz.life <= 0) this.hazards.splice(i, 1);
    }
  }
  spawnPod() {
    const pt = this.eventPoint(EVENTS.POD_DIST_MIN, EVENTS.POD_DIST_MAX, 120);
    this.pods.push({ id: this.allocEntityId(), x: pt.x, y: pt.y, progress: 0, life: EVENTS.POD_LIFE });
    this.alert("\u8865\u7ED9\u8231\u7A7A\u6295\uFF01");
    const n = 6;
    const kind = this.t < 50 ? "mite" : "shard";
    for (let i = 0; i < n; i++) {
      const a = i / n * Math.PI * 2 + this.rng.range(-0.2, 0.2);
      this.spawnEnemy(kind, pt.x + Math.cos(a) * 210, pt.y + Math.sin(a) * 210);
    }
  }
  openPod(pod) {
    this.events.push({ type: "podopen", x: pod.x, y: pod.y });
    this.dropGem(pod.x, pod.y, "heal", 0);
    for (let i = 0; i < 6; i++) this.dropGem(pod.x, pod.y, "big", 3);
    this.alert("\u8865\u7ED9\u8231\u5DF2\u5F00\u542F");
  }
  spawnHazard() {
    const pt = this.eventPoint(EVENTS.HAZARD_DIST_MIN, EVENTS.HAZARD_DIST_MAX, EVENTS.HAZARD_R + 40);
    this.hazards.push({
      id: this.allocEntityId(),
      x: pt.x,
      y: pt.y,
      r: EVENTS.HAZARD_R,
      life: EVENTS.HAZARD_LIFE,
      maxLife: EVENTS.HAZARD_LIFE,
      tick: 0.35
    });
    this.alert("\u5371\u9669\u533A\u51FA\u73B0");
  }
  updateSpawn(dt) {
    while (this.scriptIdx < SCRIPT.length && this.t >= SCRIPT[this.scriptIdx].at) {
      SCRIPT[this.scriptIdx].run(this);
      this.scriptIdx++;
    }
    if (this.endless) this.updateEndlessWaves();
    const duelRamp = this.duel ? 1 + DUEL.SPAWN_RAMP * (this.round - 1) : 1;
    if (this.enemies.length < this.maxEnemies) this.spawnAcc += spawnRate(this.t) * this.spawnMul * duelRamp * dt;
    while (this.spawnAcc >= 1) {
      this.spawnAcc -= 1;
      if (this.enemies.length >= this.maxEnemies) continue;
      const r = this.rng.next();
      const a = this.rng.range(0, Math.PI * 2);
      const t = this.t;
      let kind = "mite";
      if (t < 12) kind = "mite";
      else if (t < 26) kind = r < 0.85 ? "mite" : "shell";
      else if (t < 42) kind = r < 0.6 ? "mite" : r < 0.72 ? "shell" : r < 0.84 ? "spitter" : r < 0.92 ? "bomber" : "charger";
      else if (t < 62) kind = r < 0.5 ? "mite" : r < 0.62 ? "shell" : r < 0.74 ? "spitter" : r < 0.85 ? "splitter" : r < 0.93 ? "bomber" : "charger";
      else if (r < 0.9) kind = r < 0.44 ? "mite" : r < 0.56 ? "shell" : r < 0.68 ? "spitter" : r < 0.8 ? "splitter" : r < 0.88 ? "bomber" : "charger";
      else {
        this.spawnArc("shard", 3, a, 0.25, 0.95);
        continue;
      }
      if (kind === "spitter" && this.countKind("spitter") >= 5) kind = "mite";
      if (kind === "bomber" && this.countKind("bomber") >= 6) kind = "mite";
      if (kind === "charger" && this.countKind("charger") >= 4) kind = "mite";
      this.spawnAt(kind, a);
    }
  }
  // 无尽模式：90 秒后按固定节奏加波，避免刷怪曲线单一
  updateEndlessWaves() {
    if (this.t >= this.nextSurge) {
      this.nextSurge += 15;
      this.wave++;
      const r = this.rng.next();
      if (r < 0.34) this.spawnRing("mite", 26, 0.9);
      else if (r < 0.62) this.spawnRing("shell", 10, 0.92);
      else if (r < 0.86) this.spawnArc("spitter", 7, this.rng.range(0, Math.PI * 2), 0.8);
      else this.spawnRing("shard", 18, 0.95);
      this.alert(`\u7B2C ${this.wave} \u6CE2`);
    }
    if (this.t >= this.nextElite) {
      this.nextElite += 30;
      this.spawnAt("elite", this.rng.range(0, Math.PI * 2));
      this.spawnArc("shell", 6, this.rng.range(0, Math.PI * 2), 1.2);
      this.alert("\u6BCD\u4F53\u6765\u88AD");
    }
  }
  countKind(kind) {
    let n = 0;
    for (const e of this.enemies) if (e.kind === kind && e.hp > 0) n++;
    return n;
  }
  updateEnemies(dt) {
    const es = this.enemies;
    for (const e of es) {
      if (e.hp <= 0) continue;
      if (e.ghost !== void 0) continue;
      e.flash = Math.max(0, e.flash - dt);
      e.atkCd = Math.max(0, e.atkCd - dt);
      e.bladeT = Math.max(0, e.bladeT - dt);
      e.shootCd -= dt;
      const p = this.nearestTarget(e.x, e.y);
      const dx = p.x - e.x;
      const dy = p.y - e.y;
      const d = Math.hypot(dx, dy) || 1e-4;
      e.ang = Math.atan2(dy, dx);
      let slow = 1;
      if (this.playerCount === 1) {
        const auraR = this.auraRadius;
        slow = auraR > 0 && d < auraR + e.r ? 0.85 : 1;
      } else {
        for (const q of this.players) {
          const ar = this.auraRadiusFor(q.slot);
          if (ar <= 0) continue;
          const adx = q.x - e.x;
          const ady = q.y - e.y;
          if (adx * adx + ady * ady < (ar + e.r) * (ar + e.r)) {
            slow = 0.85;
            break;
          }
        }
      }
      const sp = e.speed * slow;
      let vx = 0;
      let vy = 0;
      if (e.kind === "charger") {
        if (e.state === 0) {
          e.timer = Math.max(0, e.timer - dt);
          if (d < CHARGER.RANGE && e.timer <= 0) {
            e.state = 1;
            e.timer = CHARGER.WINDUP;
            e.ang = Math.atan2(dy, dx);
          } else {
            vx = dx / d * sp;
            vy = dy / d * sp;
          }
        }
        if (e.state === 1) {
          e.timer -= dt;
          if (e.timer <= 0) {
            e.state = 2;
            e.timer = CHARGER.DASH;
          }
        }
        if (e.state === 2) {
          e.timer -= dt;
          vx = Math.cos(e.ang) * CHARGER.DASH_SPEED;
          vy = Math.sin(e.ang) * CHARGER.DASH_SPEED;
          if (e.timer <= 0) {
            e.state = 3;
            e.timer = CHARGER.REST;
          }
        } else if (e.state === 3) {
          e.timer -= dt;
          if (e.timer <= 0) {
            e.state = 0;
            e.timer = CHARGER.CD;
          }
        }
      } else if (e.kind === "bomber") {
        if (e.state === 0) {
          if (d < BOMBER.TRIGGER) {
            e.state = 1;
            e.timer = BOMBER.FUSE;
          } else {
            vx = dx / d * sp;
            vy = dy / d * sp;
          }
        } else {
          vx = dx / d * sp * 0.35;
          vy = dy / d * sp * 0.35;
          e.timer -= dt;
          if (e.timer <= 0) {
            this.detonate(e);
            continue;
          }
        }
      } else if (e.kind === "spitter") {
        if (d > 310) {
          vx = dx / d * sp;
          vy = dy / d * sp;
        } else if (d < 210) {
          vx = -dx / d * sp * 0.9;
          vy = -dy / d * sp * 0.9;
        } else {
          vx = -dy / d * sp * 0.55;
          vy = dx / d * sp * 0.55;
        }
        if (e.shootCd <= 0 && d < 560) {
          e.shootCd = 2.7;
          const a = Math.atan2(dy, dx) + this.rng.range(-0.07, 0.07);
          this.ebullets.push({
            id: this.allocEntityId(),
            x: e.x + Math.cos(a) * e.r,
            y: e.y + Math.sin(a) * e.r,
            vx: Math.cos(a) * 160,
            vy: Math.sin(a) * 160,
            r: 7,
            dmg: e.dmg * 0.75,
            life: 5
          });
        }
      } else if (e.kind === "elite") {
        const enraged = e.state === 1;
        const esp = sp * (enraged ? ELITE_RAGE.SPEED : 1);
        vx = dx / d * esp;
        vy = dy / d * esp;
        if (!enraged && e.hp <= e.maxHp * ELITE_RAGE.HP_RATIO) {
          e.state = 1;
          e.timer = ELITE_RAGE.FIRST_DELAY;
          e.wob = 0;
          this.events.push({ type: "enrage", x: e.x, y: e.y });
          this.alert("\u6BCD\u4F53\u72C2\u66B4\uFF01");
        }
        if (e.shootCd <= 0 && d < 820) {
          e.shootCd = enraged ? 2.2 : 2.8;
          const base = Math.atan2(dy, dx);
          const offsets = enraged ? [-2, -1, 0, 1, 2] : [-1, 0, 1];
          const gap = enraged ? 0.21 : 0.26;
          for (const i of offsets) {
            const a = base + i * gap;
            this.ebullets.push({
              id: this.allocEntityId(),
              x: e.x + Math.cos(a) * e.r,
              y: e.y + Math.sin(a) * e.r,
              vx: Math.cos(a) * (enraged ? 195 : 170),
              vy: Math.sin(a) * (enraged ? 195 : 170),
              r: 10,
              dmg: e.dmg * 0.55,
              life: 5
            });
          }
        }
        if (enraged) {
          e.timer -= dt;
          if (e.timer <= 0) {
            if (e.wob < 1) {
              e.wob = 1;
              e.timer = ELITE_RAGE.SUMMON_CD;
              const a0 = this.rng.range(0, Math.PI * 2);
              for (let i = 0; i < ELITE_RAGE.RING_N; i++) {
                const a = a0 + i / ELITE_RAGE.RING_N * Math.PI * 2;
                this.ebullets.push({
                  id: this.allocEntityId(),
                  x: e.x + Math.cos(a) * e.r,
                  y: e.y + Math.sin(a) * e.r,
                  vx: Math.cos(a) * ELITE_RAGE.RING_SPEED,
                  vy: Math.sin(a) * ELITE_RAGE.RING_SPEED,
                  r: 9,
                  dmg: e.dmg * 0.45,
                  life: 4
                });
              }
            } else {
              e.wob = 0;
              e.timer = ELITE_RAGE.RING_CD;
              const a0 = this.rng.range(0, Math.PI * 2);
              for (let i = 0; i < ELITE_RAGE.SUMMON_N; i++) {
                const a = a0 + i / ELITE_RAGE.SUMMON_N * Math.PI * 2;
                this.spawnEnemy("mite", e.x + Math.cos(a) * (e.r + 34), e.y + Math.sin(a) * (e.r + 34));
              }
            }
          }
        }
      } else {
        vx = dx / d * sp;
        vy = dy / d * sp;
      }
      const decay = Math.exp(-9 * dt);
      e.kx *= decay;
      e.ky *= decay;
      e.x += (vx + e.kx) * dt;
      e.y += (vy + e.ky) * dt;
      if (this.playerCount === 1) {
        if (d < e.r + p.r && e.atkCd <= 0) {
          e.atkCd = 1;
          this.hurt(e.dmg, p.slot);
        }
      } else if (e.atkCd <= 0) {
        for (const q of this.players) {
          if (q.downed || q.eliminated) continue;
          const qdx = q.x - e.x;
          const qdy = q.y - e.y;
          const rr = e.r + q.r;
          if (qdx * qdx + qdy * qdy < rr * rr) {
            e.atkCd = 1;
            this.hurt(e.dmg, q.slot);
            break;
          }
        }
      }
    }
    for (let i = 0; i < es.length; i++) {
      const a = es[i];
      if (a.hp <= 0) continue;
      if (a.ghost !== void 0) continue;
      for (let j = i + 1; j < es.length; j++) {
        const b = es[j];
        if (b.hp <= 0) continue;
        if (b.ghost !== void 0) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const min = a.r + b.r - 2;
        if (dx > min || dx < -min || dy > min || dy < -min) continue;
        const d2 = dx * dx + dy * dy;
        if (d2 >= min * min || d2 < 1e-6) continue;
        const d = Math.sqrt(d2);
        const push = (min - d) * 0.5;
        const nx = dx / d;
        const ny = dy / d;
        const aFixed = a.kind === "elite";
        const bFixed = b.kind === "elite";
        if (!aFixed && !bFixed) {
          a.x -= nx * push;
          a.y -= ny * push;
          b.x += nx * push;
          b.y += ny * push;
        } else if (!aFixed) {
          a.x -= nx * push * 2;
          a.y -= ny * push * 2;
        } else if (!bFixed) {
          b.x += nx * push * 2;
          b.y += ny * push * 2;
        }
      }
    }
  }
  updateBullets(dt) {
    const n = this.players.length;
    const flip = this.tick & 1;
    for (let k = 0; k < n; k++) {
      this.updateBulletsOf(flip ? n - 1 - k : k, dt);
    }
  }
  updateBulletsOf(owner, dt) {
    const es = this.enemies;
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      if (b.owner !== owner) continue;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.life -= dt;
      let dead = b.life <= 0;
      if (!dead) {
        for (let j = 0; j < es.length; j++) {
          const e = es[j];
          if (e.hp <= 0) continue;
          const dx = e.x - b.x;
          const dy = e.y - b.y;
          const rr = b.r + e.r;
          if (dx > rr || dx < -rr || dy > rr || dy < -rr) continue;
          if (dx * dx + dy * dy > rr * rr) continue;
          if (b.hits.indexOf(e.id) >= 0) continue;
          b.hits.push(e.id);
          const inv = 1 / (Math.hypot(b.vx, b.vy) || 1);
          this.hit(e, b.dmg, b.boom ? "nova" : "pulse", b.vx * inv, b.vy * inv, 90, b.owner);
          if (b.boom) {
            const r = b.boom;
            for (const q of es) {
              if (q.hp <= 0 || q === e) continue;
              const qx = q.x - b.x;
              const qy = q.y - b.y;
              const rr2 = r + q.r;
              if (qx * qx + qy * qy > rr2 * rr2) continue;
              this.hit(q, b.dmg * 0.65, "nova", qx, qy, 120, b.owner);
            }
            this.events.push({ type: "boom", x: b.x, y: b.y, r });
            if (b.pierce-- <= 0) {
              dead = true;
              break;
            }
          }
          if (b.pierce-- <= 0) {
            dead = true;
            break;
          }
        }
      }
      if (dead) this.bullets.splice(i, 1);
    }
  }
  updateEBullets(dt) {
    for (let i = this.ebullets.length - 1; i >= 0; i--) {
      const b = this.ebullets[i];
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.life -= dt;
      let hitSomeone = false;
      for (const p of this.players) {
        if (p.downed || p.eliminated) continue;
        const dx = p.x - b.x;
        const dy = p.y - b.y;
        const rr = b.r + p.r;
        if (dx * dx + dy * dy < rr * rr) {
          this.hurt(b.dmg, p.slot);
          hitSomeone = true;
          break;
        }
      }
      if (hitSomeone || b.life <= 0) this.ebullets.splice(i, 1);
    }
  }
  updateGems(dt) {
    for (let i = this.gems.length - 1; i >= 0; i--) {
      const g = this.gems[i];
      g.age += dt;
      let target = null;
      if (this.playerCount === 1) {
        target = this.players[0];
      } else {
        if (g.pull && g.pullBy >= 0) {
          const locked = this.players[g.pullBy];
          if (locked && !locked.downed && !locked.eliminated) target = locked;
        }
        if (!target) {
          target = this.nearestGemCollector(g);
          if (target) {
            g.pull = true;
            g.pullBy = target.slot;
          }
        }
      }
      const pickupR = target ? PLAYER_BASE.pickup * target.pickupMul : 0;
      const dx = target ? target.x - g.x : 0;
      const dy = target ? target.y - g.y : 0;
      const d = target ? Math.hypot(dx, dy) || 1e-4 : Infinity;
      if (this.playerCount === 1 && target && !g.pull && d < pickupR) g.pull = true;
      if (target && g.pull) {
        g.sp = Math.min(1100, g.sp + 2400 * dt);
        g.x += dx / d * g.sp * dt;
        g.y += dy / d * g.sp * dt;
      } else {
        g.x += g.vx * dt;
        g.y += g.vy * dt;
        const f = Math.exp(-5 * dt);
        g.vx *= f;
        g.vy *= f;
      }
      if (target && d < 26) {
        if (g.kind === "heal") {
          if (target.hp >= target.maxHp) continue;
          target.hp = Math.min(target.maxHp, target.hp + 28);
          this.events.push({ type: "pickup", x: g.x, y: g.y, kind: "heal", value: 28, slot: target.slot });
        } else {
          this.addXp(g.value, target.slot);
          this.events.push({ type: "pickup", x: g.x, y: g.y, kind: g.kind, value: g.value, slot: target.slot });
        }
        this.gems.splice(i, 1);
      }
    }
  }
  nearestGemCollector(g) {
    let best = null;
    let bestD = Infinity;
    for (const p of this.players) {
      if (p.downed || p.eliminated) continue;
      const pickupR = PLAYER_BASE.pickup * p.pickupMul;
      const dx = p.x - g.x;
      const dy = p.y - g.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < pickupR * pickupR && d2 < bestD) {
        bestD = d2;
        best = p;
      }
    }
    return best;
  }
};
var SCRIPT = [
  { at: 0.4, run: (s) => s.spawnArc("mite", 4, s.rng.range(0, Math.PI * 2), 0.5) },
  {
    at: 20,
    run: (s) => {
      s.spawnArc("mite", 12, s.rng.range(0, Math.PI * 2), 0.4);
      s.spawnArc("shell", 3, s.rng.range(0, Math.PI * 2), 1.4);
      s.spawnArc("bomber", 3, s.rng.range(0, Math.PI * 2), 0.8);
    }
  },
  {
    at: 40,
    run: (s) => {
      s.spawnAt("elite", s.rng.range(0, Math.PI * 2));
      s.spawnArc("shell", 4, s.rng.range(0, Math.PI * 2), 1.2);
      s.spawnArc("charger", 2, s.rng.range(0, Math.PI * 2), 1);
      s.alert("\u6BCD\u4F53\u51FA\u73B0");
    }
  },
  {
    at: 56,
    run: (s) => {
      s.spawnRing("mite", 22, 0.86);
      s.spawnArc("charger", 4, s.rng.range(0, Math.PI * 2), 1.6);
      s.alert("\u5B83\u4EEC\u56F4\u4E0A\u6765\u4E86");
    }
  },
  {
    at: 70,
    run: (s) => {
      s.spawnAt("elite", s.rng.range(0, Math.PI * 2));
      s.spawnArc("spitter", 4, s.rng.range(0, Math.PI * 2), 0.9);
      s.spawnArc("bomber", 4, s.rng.range(0, Math.PI * 2), 1.2);
      s.alert("\u7B2C\u4E8C\u53EA\u6BCD\u4F53");
    }
  },
  {
    at: 84,
    run: (s) => {
      s.spawnArc("mite", 18, s.rng.range(0, Math.PI * 2), 0.7);
      s.spawnArc("shard", 10, s.rng.range(0, Math.PI * 2), 0.5);
      s.alert("\u6700\u540E 10 \u79D2");
    }
  }
];

// assets/scripts/core/autopilot.ts
var PRIORITY = [
  "nova",
  "vortex",
  "storm",
  "aura",
  "pulse",
  "blade",
  "bolt",
  "missile",
  "overload",
  "berserk",
  "glass",
  "greed",
  "warhead",
  "overclock",
  "phase",
  "crit",
  "plating",
  "battery",
  "nanite",
  "magnet",
  "thruster",
  "patch",
  "tune",
  "cool"
];
function pickAutopilotChoice(choices) {
  let best = 0;
  let bestRank = 999;
  choices.forEach((c, i) => {
    const rank = PRIORITY.indexOf(c.id);
    if (rank >= 0 && rank < bestRank) {
      bestRank = rank;
      best = i;
    }
  });
  return best;
}
function computeSteer(sim, slot = 0) {
  const p = sim.players[slot] || sim.player;
  if (p.eliminated) return { mx: 0, my: 0 };
  if (p.downed) {
    let best = null;
    let bestD = Infinity;
    for (let i = 0; i < sim.players.length; i++) {
      if (i === slot) continue;
      const q = sim.players[i];
      if (q.downed || q.eliminated) continue;
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d < bestD) {
        bestD = d;
        best = q;
      }
    }
    if (!best || bestD < 30) return { mx: 0, my: 0 };
    return { mx: (best.x - p.x) / bestD, my: (best.y - p.y) / bestD };
  }
  let fx = 0;
  let fy = 0;
  for (const e of sim.enemies) {
    if (e.hp <= 0) continue;
    const dx = p.x - e.x;
    const dy = p.y - e.y;
    const d = Math.hypot(dx, dy) || 1;
    const range = e.kind === "elite" ? 330 : 210;
    if (d < range) {
      const w = Math.pow(1 - d / range, 1.5) * (e.kind === "elite" ? 3.5 : 1);
      fx += dx / d * w;
      fy += dy / d * w;
    }
  }
  for (const b of sim.ebullets) {
    const rx = p.x - b.x;
    const ry = p.y - b.y;
    const sp = Math.hypot(b.vx, b.vy) || 1;
    const vx = b.vx / sp;
    const vy = b.vy / sp;
    const along = rx * vx + ry * vy;
    const perp = rx * -vy + ry * vx;
    if (along > -20 && along < 280 && Math.abs(perp) < 60) {
      const w = (1 - Math.max(0, along) / 280) * 5.5;
      const side = perp >= 0 ? 1 : -1;
      fx += -vy * side * w;
      fy += vx * side * w;
    }
  }
  if (sim.duel) {
    for (const b of sim.bullets) {
      const rx = p.x - b.x;
      const ry = p.y - b.y;
      const sp = Math.hypot(b.vx, b.vy) || 1;
      const vx = b.vx / sp;
      const vy = b.vy / sp;
      const along = rx * vx + ry * vy;
      const perp = rx * -vy + ry * vx;
      if (along > -20 && along < 230 && Math.abs(perp) < 52) {
        const w = (1 - Math.max(0, along) / 230) * 5;
        const side = perp >= 0 ? 1 : -1;
        fx += -vy * side * w;
        fy += vx * side * w;
      }
    }
  }
  for (let i = 0; i < sim.players.length; i++) {
    if (i === slot) continue;
    const q = sim.players[i];
    if (!q.downed || q.eliminated) continue;
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const d = Math.hypot(dx, dy) || 1;
    if (d < 520 && d > 24) {
      const w = d < 180 ? 3.2 : 2;
      fx += dx / d * w;
      fy += dy / d * w;
    }
  }
  const pr = 90 * p.pickupMul * 1.7;
  let nearGem = null;
  let nearDist = 1e9;
  for (const g of sim.gems) {
    const dx = g.x - p.x;
    const dy = g.y - p.y;
    const d = Math.hypot(dx, dy) || 1;
    if (g.kind === "heal" && p.hp >= p.maxHp) continue;
    if (d < pr && d > 30) {
      const w = 0.4 * (1 - d / pr);
      fx += dx / d * w;
      fy += dy / d * w;
    }
    if (d < nearDist) {
      nearDist = d;
      nearGem = g;
    }
  }
  if (nearGem && nearDist > 20 && !sim.players.some((q, i) => i !== slot && q.downed && !q.eliminated)) {
    const w = nearDist < 260 ? 0.9 : 0.55;
    fx += (nearGem.x - p.x) / nearDist * w;
    fy += (nearGem.y - p.y) / nearDist * w;
  }
  if (!nearGem && Math.abs(fx) + Math.abs(fy) < 0.05) {
    const a = sim.t * 0.7;
    fx += Math.cos(a) * 0.4;
    fy += Math.sin(a * 1.3) * 0.4;
  }
  const len = Math.hypot(fx, fy);
  if (len < 0.02) return { mx: 0, my: 0 };
  const k = Math.min(1, len);
  return { mx: fx / len * k, my: fy / len * k };
}

// assets/scripts/net/protocol.ts
var PROTOCOL_VERSION = 3;
var SERVER_TICK_RATE = 30;
var SNAPSHOT_HZ = 15;
var SNAPSHOT_EVERY_TICKS = SERVER_TICK_RATE / SNAPSHOT_HZ;
var ENEMY_KINDS = ["mite", "shard", "shell", "spitter", "splitter", "elite", "charger", "bomber", "duelist"];
var GEM_KINDS = ["gem", "big", "heal"];
function buildSnapshot(sim, tick, serverNow, aiFlags) {
  return {
    tick,
    serverNow,
    phase: sim.phase === "levelup" ? 1 : sim.phase === "over" ? 2 : 0,
    victory: sim.victory,
    t: sim.t,
    killScore: sim.killScore,
    kills: sim.kills,
    level: sim.players[0].level,
    xp: sim.players[0].xp,
    xpNext: sim.players[0].xpNext,
    players: sim.players.map((p) => {
      const weapons = {};
      for (const id of WEAPON_ORDER) weapons[id] = p.weapons[id]?.lv ?? 0;
      const passives = {};
      for (const id of PASSIVE_ORDER) passives[id] = p.passives[id] ?? 0;
      return {
        slot: p.slot,
        downed: p.downed,
        eliminated: p.eliminated,
        ai: aiFlags ? !!aiFlags[p.slot] : false,
        x: p.x,
        y: p.y,
        hp: p.hp,
        maxHp: p.maxHp,
        aim: p.aim,
        bladeAngle: p.bladeAngle,
        invuln: p.invuln,
        shieldTimer: p.shieldTimer,
        bleedOut: p.bleedOut,
        reviveProgress: p.reviveProgress,
        speedMul: p.speedMul,
        level: p.level,
        weapons,
        passives
      };
    }),
    enemies: sim.enemies.filter((e) => e.hp > 0 && e.ghost === void 0).map((e) => ({
      id: e.id,
      kind: e.kind,
      x: e.x,
      y: e.y,
      hp: e.hp,
      maxHp: e.maxHp,
      flash: e.flash,
      ang: e.ang,
      state: e.state,
      timer: e.timer
    })),
    bullets: sim.bullets.map((b) => ({ id: b.id, x: b.x, y: b.y, vx: b.vx, vy: b.vy })),
    missiles: sim.missiles.map((m) => ({ id: m.id, x: m.x, y: m.y, ang: m.ang })),
    ebullets: sim.ebullets.map((b) => ({ id: b.id, x: b.x, y: b.y, r: b.r })),
    gems: sim.gems.map((g) => ({ id: g.id, kind: g.kind, x: g.x, y: g.y })),
    pods: sim.pods.map((p) => ({ id: p.id, x: p.x, y: p.y, progress: p.progress, life: p.life })),
    hazards: sim.hazards.map((h) => ({ id: h.id, x: h.x, y: h.y, r: h.r, life: h.life, maxLife: h.maxLife })),
    duel: {
      round: sim.round,
      score0: sim.score[0],
      score1: sim.score[1],
      phase: sim.roundPhase === "break" ? 1 : 0,
      breakT: sim.breakT,
      winner: sim.duelWinner
    }
  };
}
var Writer = class {
  constructor(initial = 65536) {
    this.off = 0;
    this.buf = new ArrayBuffer(initial);
    this.view = new DataView(this.buf);
  }
  ensure(extra) {
    if (this.off + extra <= this.buf.byteLength) return;
    let size = this.buf.byteLength * 2;
    while (size < this.off + extra) size *= 2;
    const next = new ArrayBuffer(size);
    new Uint8Array(next).set(new Uint8Array(this.buf, 0, this.off));
    this.buf = next;
    this.view = new DataView(this.buf);
  }
  u8(v) {
    this.ensure(1);
    this.view.setUint8(this.off, v & 255);
    this.off += 1;
  }
  u16(v) {
    this.ensure(2);
    this.view.setUint16(this.off, Math.max(0, Math.min(65535, Math.round(v))), true);
    this.off += 2;
  }
  u32(v) {
    this.ensure(4);
    this.view.setUint32(this.off, v >>> 0, true);
    this.off += 4;
  }
  f32(v) {
    this.ensure(4);
    this.view.setFloat32(this.off, Number.isFinite(v) ? v : 0, true);
    this.off += 4;
  }
  f64(v) {
    this.ensure(8);
    this.view.setFloat64(this.off, Number.isFinite(v) ? v : 0, true);
    this.off += 8;
  }
  finish() {
    return this.buf.slice(0, this.off);
  }
};
var SNAPSHOT_MAGIC = 21305;
function encodeSnapshot(s) {
  const w = new Writer();
  w.u16(SNAPSHOT_MAGIC);
  w.u8(PROTOCOL_VERSION);
  w.u8(s.phase);
  w.u8(s.victory ? 1 : 0);
  w.u8(s.players.length);
  w.u32(s.tick);
  w.f64(s.serverNow);
  w.f32(s.t);
  w.u32(s.killScore);
  w.u16(s.kills);
  w.u16(s.level);
  w.u16(s.xp);
  w.u16(s.xpNext);
  for (const p of s.players) {
    let flags = 0;
    if (p.downed) flags |= 1;
    if (p.eliminated) flags |= 2;
    if (p.ai) flags |= 4;
    w.u8(p.slot);
    w.u8(flags);
    w.f32(p.x);
    w.f32(p.y);
    w.f32(p.hp);
    w.f32(p.maxHp);
    w.f32(p.aim);
    w.f32(p.bladeAngle);
    w.f32(p.invuln);
    w.f32(p.shieldTimer);
    w.f32(p.bleedOut);
    w.f32(p.reviveProgress);
    w.f32(p.speedMul);
    for (const id of WEAPON_ORDER) w.u8(p.weapons[id] || 0);
    for (const id of PASSIVE_ORDER) w.u8(p.passives[id] || 0);
  }
  w.u16(s.enemies.length);
  for (const e of s.enemies) {
    w.u16(e.id);
    w.u8(ENEMY_KINDS.indexOf(e.kind));
    w.f32(e.x);
    w.f32(e.y);
    w.f32(e.hp);
    w.f32(e.maxHp);
    w.f32(e.flash);
    w.f32(e.ang);
    w.u8(e.state);
    w.u16(e.timer * 1e3);
  }
  w.u16(s.bullets.length);
  for (const b of s.bullets) {
    w.u32(b.id);
    w.f32(b.x);
    w.f32(b.y);
    w.f32(b.vx);
    w.f32(b.vy);
  }
  w.u16(s.missiles.length);
  for (const m of s.missiles) {
    w.u32(m.id);
    w.f32(m.x);
    w.f32(m.y);
    w.f32(m.ang);
  }
  w.u16(s.ebullets.length);
  for (const b of s.ebullets) {
    w.u32(b.id);
    w.f32(b.x);
    w.f32(b.y);
    w.f32(b.r);
  }
  w.u16(s.gems.length);
  for (const g of s.gems) {
    w.u32(g.id);
    w.u8(GEM_KINDS.indexOf(g.kind));
    w.f32(g.x);
    w.f32(g.y);
  }
  w.u16(s.pods.length);
  for (const p of s.pods) {
    w.u32(p.id);
    w.f32(p.x);
    w.f32(p.y);
    w.f32(p.progress);
    w.f32(p.life);
  }
  w.u16(s.hazards.length);
  for (const h of s.hazards) {
    w.u32(h.id);
    w.f32(h.x);
    w.f32(h.y);
    w.f32(h.r);
    w.f32(h.life);
    w.f32(h.maxLife);
  }
  w.u16(s.duel.round);
  w.u8(s.duel.score0);
  w.u8(s.duel.score1);
  w.u8(s.duel.phase);
  w.f32(s.duel.breakT);
  w.u8(s.duel.winner + 1);
  return w.finish();
}

// server/src/room.ts
var RECONNECT_GRACE_MS = 6e4;
var CHOICE_TIMEOUT_MS = 45e3;
var DT = 1 / SERVER_TICK_RATE;
var Room = class {
  constructor(opts) {
    this.phase = "lobby";
    this.seed = 1;
    this.matchSeq = 0;
    this.tickCount = 0;
    this.timer = null;
    this.janitor = null;
    this.acc = 0;
    this.lastPerf = 0;
    this.eventQueue = [];
    this.inLevelup = false;
    this.levelupSince = 0;
    this.overSent = false;
    this.lastOverPayload = null;
    this.destroyed = false;
    this.code = opts.code;
    this.isPublic = opts.isPublic;
    this.endless = !!opts.endless;
    this.duel = !!opts.duel;
    this.store = opts.store;
    this.e2e = !!opts.e2e;
    this.onDestroyCb = opts.onDestroy;
    this.nowFn = opts.now ?? (() => Date.now());
    this.createdAt = this.nowFn();
    this.seed = (Date.now() ^ Math.floor(Math.random() * 2147483647)) >>> 0;
    this.sim = new Sim({
      width: this.duel ? DUEL.W : COOP.ARENA_W,
      height: this.duel ? DUEL.H : COOP.ARENA_H,
      players: 2,
      seed: this.seed,
      mode: this.duel ? "duel" : this.endless ? "endless" : "coop"
    });
    this.slots = [this.emptySlot(0), this.emptySlot(1)];
    this.janitor = setInterval(() => this.checkExpirations(), 2e3);
    this.janitor.unref?.();
  }
  emptySlot(slot) {
    return {
      slot,
      token: null,
      peer: null,
      name: "",
      ready: false,
      bot: false,
      aiDriving: false,
      inputX: 0,
      inputY: 0,
      disconnectAt: 0
    };
  }
  get humanTokenCount() {
    let n = 0;
    for (const s of this.slots) if (s.token !== null && !s.bot) n++;
    return n;
  }
  get humanOnlineCount() {
    let n = 0;
    for (const s of this.slots) if (s.token !== null && !s.bot && s.peer && s.peer.open) n++;
    return n;
  }
  hasOpenLobbySlot() {
    if (this.phase !== "lobby") return false;
    return this.slots.some((s) => s.token === null && !s.bot);
  }
  canJoinDropIn() {
    if (this.phase !== "playing" || this.sim.phase === "over") return false;
    return this.slots.some((s) => s.bot && !this.sim.players[s.slot].eliminated);
  }
  findSlotByToken(token) {
    for (const s of this.slots) {
      if (s.token && s.token === token && !s.bot) return s;
    }
    return null;
  }
  slotInfo(s) {
    if (s.token === null && !s.bot) return null;
    return {
      slot: s.slot,
      name: s.name,
      ready: s.ready,
      connected: !!(s.peer && s.peer.open),
      ai: s.aiDriving || s.bot,
      bot: s.bot
    };
  }
  roomInfoFor(slot) {
    return {
      code: this.code,
      phase: this.phase,
      isPublic: this.isPublic,
      endless: this.endless,
      duel: this.duel,
      you: slot,
      players: [this.slotInfo(this.slots[0]), this.slotInfo(this.slots[1])]
    };
  }
  syncRoomToAll() {
    for (const s of this.slots) {
      if (s.peer && s.peer.open) s.peer.sendJson({ t: "room", room: this.roomInfoFor(s.slot) });
    }
  }
  sendRoomTo(peer) {
    const slot = peer.room === this ? peer.slot : -1;
    peer.sendJson({ t: "room", room: this.roomInfoFor(slot) });
  }
  // 加入大厅席位或中途接管未被淘汰的电脑位
  join(peer, rawName) {
    if (this.destroyed) return { ok: false, message: "\u623F\u95F4\u5DF2\u5173\u95ED" };
    if (peer.room === this && peer.slot >= 0) {
      this.sendRoomTo(peer);
      if (this.phase !== "lobby") this.sendMatchStateTo(peer);
      return { ok: true };
    }
    if (rawName) peer.name = sanitizeName(rawName, peer.name);
    let target = this.slots.find((s) => s.token === null && !s.bot && this.phase === "lobby") || null;
    if (!target && this.phase === "playing") {
      target = this.slots.find((s) => s.bot && !this.sim.players[s.slot].eliminated) || null;
    }
    if (!target) {
      if (this.phase === "lobby") return { ok: false, message: "\u623F\u95F4\u5DF2\u6EE1\uFF082/2\uFF09\uFF0C\u8BF7\u81EA\u5DF1\u5F00\u4E00\u95F4" };
      return { ok: false, message: "\u5BF9\u5C40\u5DF2\u5F00\u59CB\u4E14\u6CA1\u6709\u53EF\u52A0\u5165\u7684\u4F4D\u7F6E" };
    }
    if (peer.room && peer.room !== this) peer.room.leave(peer, true);
    target.token = peer.token;
    target.peer = peer;
    target.name = sanitizeName(rawName ?? peer.name, "\u5E78\u5B58\u8005");
    target.ready = this.isPublic;
    target.bot = false;
    target.aiDriving = false;
    target.inputX = 0;
    target.inputY = 0;
    target.disconnectAt = 0;
    peer.room = this;
    peer.slot = target.slot;
    peer.name = target.name;
    this.syncRoomToAll();
    if (this.phase === "playing") {
      this.sendMatchStateTo(peer);
      this.alertAll("\u6709\u65B0\u642D\u6863\u52A0\u5165\u4E86\u6218\u5C40");
    } else if (this.phase === "over" && this.lastOverPayload) {
      peer.sendJson(this.lastOverPayload);
    }
    this.maybeStartPublic();
    return { ok: true };
  }
  // token 断线重连（或刷新页面恢复席位）
  reattach(peer) {
    const s = this.findSlotByToken(peer.token);
    if (!s || this.destroyed) return false;
    if (s.peer && s.peer !== peer) {
      const old = s.peer;
      old.room = null;
      old.slot = -1;
      if (old.open) old.close();
    }
    s.peer = peer;
    s.disconnectAt = 0;
    s.aiDriving = s.bot ? true : false;
    s.inputX = 0;
    s.inputY = 0;
    peer.room = this;
    peer.slot = s.slot;
    peer.name = s.name;
    peer.sendJson({ t: "welcome", token: peer.token });
    peer.welcomed = true;
    this.syncRoomToAll();
    if (this.phase !== "lobby") this.sendMatchStateTo(peer);
    this.maybeStartPublic();
    return true;
  }
  sendMatchStateTo(peer) {
    peer.sendJson({
      t: "start",
      seed: this.seed,
      matchId: this.code + "-" + this.matchSeq,
      tickRate: SERVER_TICK_RATE,
      arenaW: this.duel ? DUEL.W : COOP.ARENA_W,
      arenaH: this.duel ? DUEL.H : COOP.ARENA_H,
      names: [this.slots[0].name || "\u73A9\u5BB61", this.slots[1].name || "\u73A9\u5BB62"],
      serverNow: this.nowFn(),
      duel: this.duel
    });
    if (this.sim.phase === "levelup") this.sendChoicesTo(peer);
    else if (this.phase === "over" && this.lastOverPayload) peer.sendJson(this.lastOverPayload);
    this.sendSnapshotTo(peer);
  }
  leave(peer, silent = false) {
    if (peer.room !== this) return;
    const slotIdx = peer.slot;
    peer.room = null;
    peer.slot = -1;
    if (slotIdx < 0 || !this.slots[slotIdx]) return;
    const s = this.slots[slotIdx];
    if (s.peer === peer) {
      s.peer = null;
      s.inputX = 0;
      s.inputY = 0;
    }
    if (this.phase === "playing" && this.sim.phase !== "over") {
      s.token = null;
      s.bot = true;
      s.aiDriving = true;
      s.name = "\u7535\u8111\u642D\u6863";
      s.ready = true;
    } else {
      this.slots[slotIdx] = this.emptySlot(slotIdx);
    }
    if (!silent) peer.sendJson({ t: "left" });
    this.broadcastRoomSafe();
    if (this.humanTokenCount === 0 && this.phase !== "playing") {
      this.destroy();
    } else if (this.humanTokenCount === 0 && this.humanOnlineCount === 0 && this.phase === "playing" && this.slots.every((x) => x.bot || x.token === null)) {
      this.destroy();
    } else if (!this.destroyed) {
      this.tryStartRematch();
    }
  }
  broadcastRoomSafe() {
    if (!this.destroyed) this.syncRoomToAll();
  }
  onSocketClosed(peer) {
    if (peer.room !== this) return;
    const s = this.slots[peer.slot];
    if (!s || s.peer !== peer) return;
    s.peer = null;
    s.inputX = 0;
    s.inputY = 0;
    s.disconnectAt = this.nowFn();
    peer.room = null;
    peer.slot = -1;
    if (this.phase !== "lobby") s.aiDriving = true;
    this.syncRoomToAll();
    if (this.humanOnlineCount === 0 && this.humanTokenCount === 0) {
      this.destroy();
    }
  }
  handleMessage(peer, msg) {
    const s = peer.slot >= 0 ? this.slots[peer.slot] : null;
    switch (msg.t) {
      case "ready": {
        if (!s || s.peer !== peer || s.bot) return;
        if (this.phase === "lobby") {
          s.ready = !!msg.ready;
          this.syncRoomToAll();
          this.tryStartFromReady();
        } else if (this.phase === "over") {
          s.ready = !!msg.ready;
          this.syncRoomToAll();
          this.tryStartRematch();
        }
        break;
      }
      case "input": {
        if (!s || s.peer !== peer || this.phase !== "playing" || this.sim.phase !== "playing") return;
        if (!peer.allowInput()) return;
        const mx = Number(msg.mx);
        const my = Number(msg.my);
        if (!Number.isFinite(mx) || !Number.isFinite(my)) return;
        s.inputX = Math.max(-1, Math.min(1, mx));
        s.inputY = Math.max(-1, Math.min(1, my));
        break;
      }
      case "choose": {
        if (!s || s.peer !== peer || this.sim.phase !== "levelup") return;
        const idx = Math.floor(Number(msg.index));
        if (!Number.isFinite(idx)) return;
        if (this.sim.choose(idx, s.slot)) {
          this.levelupSince = this.nowFn();
          this.afterChoiceChange();
        }
        break;
      }
      case "reroll": {
        if (!s || s.peer !== peer || this.sim.phase !== "levelup") return;
        if (this.sim.reroll(s.slot)) {
          this.levelupSince = this.nowFn();
          this.afterChoiceChange();
        }
        break;
      }
      case "debug": {
        if (!this.e2e) return;
        this.handleDebug(msg);
        break;
      }
      default:
        break;
    }
  }
  handleDebug(msg) {
    if (this.phase !== "playing" || this.sim.phase === "over") return;
    const slot = msg.slot === 1 ? 1 : 0;
    const val = Number(msg.value ?? 0);
    if (msg.op === "xp") {
      this.sim.addXp(Math.max(1, Math.min(500, val || 50)), slot);
      if (this.sim.phase === "levelup") {
        this.inLevelup = true;
        this.levelupSince = this.nowFn();
        this.syncChoicesToAll();
      }
    } else if (msg.op === "hurt") {
      this.sim.players[slot].invuln = 0;
      this.sim.players[slot].passives.phase = 0;
      this.sim.hurt(Math.max(1, val || 9999), slot);
    } else if (msg.op === "time") {
      this.sim.t = Math.max(0, Math.min(this.sim.duration - 0.05, val));
    } else if (msg.op === "heal") {
      const p = this.sim.players[slot];
      p.hp = p.maxHp;
    } else if (msg.op === "clearEnemies") {
      this.sim.enemies = [];
      this.sim.ebullets = [];
    } else if (msg.op === "spawnNear") {
      const p = this.sim.players[slot];
      this.sim.spawnEnemy("mite", p.x + 40, p.y);
    }
    this.drainSimEvents();
    const simPhase = this.sim.phase;
    if (simPhase === "over") this.handleOver();
    else this.sendSnapshotNow();
  }
  alertAll(text) {
    for (const s of this.slots) if (s.peer && s.peer.open) s.peer.sendJson({ t: "ev", events: [{ type: "alert", text }] });
  }
  maybeStartPublic() {
    if (!this.isPublic || this.phase !== "lobby") return;
    if (this.humanOnlineCount >= 2) {
      for (const s of this.slots) s.ready = true;
      this.syncRoomToAll();
      this.startMatch();
    }
  }
  tryStartFromReady() {
    if (this.phase !== "lobby") return;
    if (this.humanTokenCount < 2 || this.humanOnlineCount < 2) return;
    const humans = this.slots.filter((s) => s.token !== null && !s.bot);
    if (humans.every((s) => s.ready)) this.startMatch();
  }
  tryStartRematch() {
    if (this.phase !== "over") return;
    const connectedHumans = this.slots.filter((s) => !s.bot && s.peer && s.peer.open);
    if (connectedHumans.length === 0) return;
    if (connectedHumans.every((s) => s.ready)) this.startMatch();
  }
  startMatch() {
    this.clearLoopTimer();
    for (const s of this.slots) {
      if (!s.token || !s.peer || !s.peer.open) {
        if (s.token && !s.peer) {
          s.bot = false;
          s.aiDriving = true;
        } else if (s.token === null) {
          s.bot = true;
          s.aiDriving = true;
          s.name = "\u7535\u8111\u642D\u6863";
          s.ready = true;
        }
      } else {
        s.bot = false;
        s.aiDriving = false;
      }
      s.inputX = 0;
      s.inputY = 0;
    }
    this.seed = (Date.now() ^ Math.floor(Math.random() * 2147483647)) >>> 0;
    this.sim = new Sim({
      width: this.duel ? DUEL.W : COOP.ARENA_W,
      height: this.duel ? DUEL.H : COOP.ARENA_H,
      players: 2,
      seed: this.seed,
      mode: this.duel ? "duel" : this.endless ? "endless" : "coop"
    });
    this.sim.start(this.seed, 2);
    this.phase = "playing";
    this.matchSeq++;
    this.tickCount = 0;
    this.acc = 0;
    this.lastPerf = performance.now();
    this.eventQueue = [];
    this.inLevelup = false;
    this.overSent = false;
    this.lastOverPayload = null;
    this.syncRoomToAll();
    for (const s of this.slots) {
      if (s.peer && s.peer.open) {
        s.peer.sendJson({
          t: "start",
          seed: this.seed,
          matchId: this.code + "-" + this.matchSeq,
          tickRate: SERVER_TICK_RATE,
          arenaW: this.duel ? DUEL.W : COOP.ARENA_W,
          arenaH: this.duel ? DUEL.H : COOP.ARENA_H,
          names: [this.slots[0].name || "\u7535\u8111\u642D\u6863", this.slots[1].name || "\u7535\u8111\u642D\u6863"],
          serverNow: this.nowFn(),
          endless: this.endless,
          duel: this.duel
        });
        this.sendSnapshotTo(s.peer);
      }
    }
    this.timer = setInterval(() => this.pump(), 1e3 / SERVER_TICK_RATE);
    this.timer.unref?.();
  }
  clearLoopTimer() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
  pump() {
    if (this.destroyed || this.phase !== "playing") return;
    const nowPerf = performance.now();
    this.acc += Math.min(0.2, Math.max(0, (nowPerf - this.lastPerf) / 1e3));
    this.lastPerf = nowPerf;
    let steps = 0;
    while (this.acc >= DT && steps < 6 && this.phase === "playing") {
      this.tickOnce(DT);
      this.acc -= DT;
      steps++;
    }
    if (this.acc > DT) this.acc = 0;
  }
  tickOnce(dt) {
    this.tickCount++;
    if (this.sim.phase === "playing") {
      for (let i = 0; i < 2; i++) {
        const s = this.slots[i];
        if (s.aiDriving || s.bot || !s.peer) {
          const v = computeSteer(this.sim, i);
          this.sim.setMove(v.mx, v.my, i);
        } else {
          this.sim.setMove(s.inputX, s.inputY, i);
        }
      }
      this.sim.step(dt);
      this.drainSimEvents();
    }
    if (this.sim.phase === "levelup") {
      if (!this.inLevelup) {
        this.inLevelup = true;
        this.levelupSince = this.nowFn();
        this.syncChoicesToAll();
      }
      let autoPicked = false;
      for (const s of this.slots) {
        if (this.sim.pendingFor(s.slot) <= 0) continue;
        const needAuto = s.aiDriving || s.bot || !s.peer || this.nowFn() - this.levelupSince > CHOICE_TIMEOUT_MS;
        if (!needAuto) continue;
        const opts = this.sim.choicesFor(s.slot);
        const want = pickAutopilotChoice(opts);
        if (want < opts.length && this.sim.choose(want, s.slot)) autoPicked = true;
        else if (this.sim.autoPick(s.slot)) autoPicked = true;
      }
      if (autoPicked) this.afterChoiceChange();
    } else if (this.inLevelup) {
      this.inLevelup = false;
      this.afterChoiceChange();
    }
    const simPhaseNow = this.sim.phase;
    if (simPhaseNow === "over" && !this.overSent) {
      this.drainSimEvents();
      this.handleOver();
      return;
    }
    if (this.tickCount % SNAPSHOT_EVERY_TICKS === 0) {
      this.broadcastSnapshots();
    }
  }
  drainSimEvents() {
    const evs = this.sim.drainEvents();
    for (const ev of evs) {
      if (ev.type === "hit") continue;
      this.eventQueue.push(ev);
    }
  }
  flushEvents() {
    if (!this.eventQueue.length) return;
    const events = this.eventQueue;
    this.eventQueue = [];
    for (const s of this.slots) {
      if (s.peer && s.peer.open) s.peer.sendJson({ t: "ev", events });
    }
  }
  broadcastSnapshots() {
    this.flushEvents();
    for (const s of this.slots) {
      if (s.peer && s.peer.open) this.sendSnapshotTo(s.peer);
    }
  }
  sendSnapshotNow() {
    this.broadcastSnapshots();
  }
  sendSnapshotTo(peer) {
    const data = buildSnapshot(
      this.sim,
      this.tickCount,
      this.nowFn(),
      [this.slots[0].aiDriving || this.slots[0].bot, this.slots[1].aiDriving || this.slots[1].bot]
    );
    peer.sendBinary(encodeSnapshot(data));
  }
  afterChoiceChange() {
    this.drainSimEvents();
    this.flushEvents();
    this.syncChoicesToAll();
    if (this.sim.phase === "playing" && this.inLevelup) {
      this.inLevelup = false;
      for (const s of this.slots) if (s.peer && s.peer.open) s.peer.sendJson({ t: "play" });
      this.sendSnapshotNow();
    }
  }
  syncChoicesToAll() {
    for (const s of this.slots) {
      if (s.peer && s.peer.open) this.sendChoicesTo(s.peer);
    }
  }
  sendChoicesTo(peer) {
    const slot = peer.slot;
    if (slot < 0 || !this.slots[slot]) return;
    const other = this.slots[slot === 0 ? 1 : 0];
    const pending = this.sim.pendingFor(slot);
    const inLevelup = this.sim.phase === "levelup";
    peer.sendJson({
      t: "choices",
      level: this.sim.players[slot].level,
      choices: inLevelup && pending > 0 ? this.sim.choicesFor(slot) : [],
      pending: inLevelup ? pending : 0,
      rerolls: this.sim.rerollsFor(slot),
      waiting: inLevelup && pending <= 0,
      mateDone: this.sim.pendingFor(other.slot) <= 0
    });
  }
  handleOver() {
    this.overSent = true;
    this.phase = "over";
    this.clearLoopTimer();
    const summary = this.sim.summary;
    const players = this.slots.map((s) => {
      const p = this.sim.players[s.slot];
      return {
        slot: s.slot,
        name: s.name || (s.bot ? "\u7535\u8111\u642D\u6863" : "\u961F\u53CB"),
        kills: p.kills,
        damage: Math.round(p.damageDealt),
        hp: Math.max(0, Math.round(p.hp)),
        level: p.level,
        victory: this.duel ? this.sim.duelWinner === s.slot : summary.victory
      };
    });
    const humanNames = this.slots.filter((s) => !s.bot).map((s) => s.name).filter(Boolean);
    const teamName = humanNames.length >= 2 ? humanNames.join(" & ") : humanNames[0] || "\u5408\u4F5C\u53CC\u4EBA";
    let rank = 0;
    if (summary.time >= 3 && !this.endless && !this.duel) {
      rank = this.store.add({
        name: teamName,
        score: summary.score,
        time: summary.time,
        level: summary.level,
        kills: summary.kills,
        victory: summary.victory,
        mode: "coop",
        verified: true,
        partners: this.slots.map((s) => s.name).filter(Boolean)
      }).rank;
    }
    for (const s of this.slots) {
      s.ready = false;
      if (!s.peer || !s.peer.open) {
        if (s.token && s.disconnectAt && this.nowFn() - s.disconnectAt > RECONNECT_GRACE_MS) {
          this.resetToBot(s);
        }
      }
    }
    const payload = {
      t: "over",
      summary,
      players,
      rank,
      mode: this.duel ? "duel" : summary.mode === "endless" ? "endless" : "coop",
      // 决斗比分以结算包为准：客户端此时可能还没套用最后一帧快照
      ...this.duel ? { duelScore: [this.sim.score[0], this.sim.score[1]] } : {}
    };
    this.lastOverPayload = payload;
    this.broadcastSnapshots();
    for (const s of this.slots) {
      if (s.peer && s.peer.open) s.peer.sendJson(payload);
    }
    this.broadcastRoomSafe();
  }
  resetToBot(s) {
    s.token = null;
    s.bot = true;
    s.aiDriving = true;
    s.name = "\u7535\u8111\u642D\u6863";
    s.ready = true;
    s.inputX = 0;
    s.inputY = 0;
    s.disconnectAt = 0;
  }
  checkExpirations() {
    if (this.destroyed) return;
    const now = this.nowFn();
    let changed = false;
    for (const s of this.slots) {
      if (s.token && !s.bot && (!s.peer || !s.peer.open)) {
        if (!s.disconnectAt) s.disconnectAt = now;
        if (now - s.disconnectAt > RECONNECT_GRACE_MS) {
          if (this.phase === "playing") this.resetToBot(s);
          else this.slots[s.slot] = this.emptySlot(s.slot);
          changed = true;
        }
      }
    }
    if (this.humanTokenCount === 0 && this.phase !== "playing") {
      this.destroy();
      return;
    }
    if (this.humanTokenCount === 0 && this.phase === "playing" && this.humanOnlineCount === 0) {
      this.destroy();
      return;
    }
    if (this.phase === "lobby" && now - this.createdAt > 60 * 60 * 1e3 && this.humanOnlineCount === 0) {
      this.destroy();
      return;
    }
    if (changed) {
      this.syncRoomToAll();
      if (this.phase === "over") this.tryStartRematch();
    }
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clearLoopTimer();
    if (this.janitor) {
      clearInterval(this.janitor);
      this.janitor = null;
    }
    for (const s of this.slots) {
      if (s.peer) {
        if (s.peer.room === this) {
          s.peer.room = null;
          s.peer.slot = -1;
        }
      }
    }
    this.onDestroyCb?.(this);
  }
};

// server/src/manager.ts
var RoomManager = class {
  constructor(opts) {
    this.rooms = /* @__PURE__ */ new Map();
    this.store = opts.store;
    this.e2e = !!opts.e2e;
  }
  get activeRooms() {
    return this.rooms.size;
  }
  onConnect(peer) {
  }
  ensureWelcome(peer) {
    if (peer.welcomed) return;
    peer.welcomed = true;
    peer.sendJson({ t: "welcome", token: peer.token });
  }
  onClose(peer) {
    if (peer.room) peer.room.onSocketClosed(peer);
  }
  allocCode() {
    for (let i = 0; i < 200; i++) {
      const code = String(1e3 + Math.floor(Math.random() * 9e3));
      if (!this.rooms.has(code)) return code;
    }
    return null;
  }
  makeRoom(isPublic, endless = false, duel = false) {
    const code = this.allocCode();
    if (!code) return null;
    const room = new Room({
      code,
      isPublic,
      endless,
      duel,
      store: this.store,
      e2e: this.e2e,
      onDestroy: (r) => {
        if (this.rooms.get(r.code) === r) this.rooms.delete(r.code);
      }
    });
    this.rooms.set(code, room);
    return room;
  }
  handleText(peer, raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg !== "object" || typeof msg.t !== "string") return;
    this.handleMsg(peer, msg);
  }
  handleMsg(peer, msg) {
    switch (msg.t) {
      case "hello": {
        if (msg.name) peer.name = sanitizeName(msg.name, peer.name);
        if (typeof msg.token === "string" && msg.token.length >= 16 && msg.token.length <= 128) {
          for (const room of this.rooms.values()) {
            if (room.findSlotByToken(msg.token)) {
              peer.token = msg.token;
              room.reattach(peer);
              return;
            }
          }
          if (!msg.forceNew) {
            this.ensureWelcome(peer);
            peer.sendJson({ t: "error", code: "RESUME_NOT_FOUND", message: "\u539F\u623F\u95F4\u5DF2\u5173\u95ED\u6216\u91CD\u8FDE\u8D85\u65F6\uFF0C\u8BF7\u91CD\u65B0\u5F00\u59CB" });
            return;
          }
        }
        this.ensureWelcome(peer);
        return;
      }
      case "create": {
        this.ensureWelcome(peer);
        if (msg.name) peer.name = sanitizeName(msg.name, peer.name);
        if (peer.room) peer.room.leave(peer, true);
        const room = this.makeRoom(false, msg.endless === true, msg.duel === true);
        if (!room) {
          peer.sendJson({ t: "error", code: "SERVER_BUSY", message: "\u623F\u95F4\u6570\u91CF\u5DF2\u8FBE\u4E0A\u9650\uFF0C\u8BF7\u7A0D\u540E\u518D\u8BD5" });
          return;
        }
        room.join(peer, msg.name ?? peer.name);
        return;
      }
      case "join": {
        this.ensureWelcome(peer);
        const code = String(msg.code ?? "").replace(/\D/g, "");
        if (code.length !== 4) {
          peer.sendJson({ t: "error", code: "BAD_CODE", message: "\u8BF7\u8F93\u5165 4 \u4F4D\u6570\u5B57\u623F\u95F4\u7801" });
          return;
        }
        const room = this.rooms.get(code);
        if (!room) {
          peer.sendJson({ t: "error", code: "ROOM_NOT_FOUND", message: "\u623F\u95F4\u4E0D\u5B58\u5728\u6216\u5DF2\u5173\u95ED\uFF0C\u8BF7\u6838\u5BF9\u623F\u95F4\u7801" });
          return;
        }
        const res = room.join(peer, msg.name ?? peer.name);
        if (!res.ok) peer.sendJson({ t: "error", code: "JOIN_FAILED", message: res.message || "\u65E0\u6CD5\u52A0\u5165\u8BE5\u623F\u95F4" });
        return;
      }
      case "quick": {
        this.ensureWelcome(peer);
        if (msg.name) peer.name = sanitizeName(msg.name, peer.name);
        if (peer.room) peer.room.leave(peer, true);
        const wantDuel = msg.duel === true;
        let room;
        for (const r of this.rooms.values()) {
          if (r.isPublic && !r.endless && r.duel === wantDuel && r.phase === "lobby" && r.hasOpenLobbySlot()) {
            room = r;
            break;
          }
        }
        if (!room) room = this.makeRoom(true, false, wantDuel) || void 0;
        if (!room) {
          peer.sendJson({ t: "error", code: "SERVER_BUSY", message: "\u670D\u52A1\u5668\u7E41\u5FD9\uFF0C\u8BF7\u7A0D\u540E\u518D\u8BD5" });
          return;
        }
        room.join(peer, msg.name ?? peer.name);
        return;
      }
      case "ping":
        peer.sendJson({ t: "pong", ts: Number(msg.ts) || 0, now: Date.now() });
        return;
      case "leave":
        if (peer.room) peer.room.leave(peer, false);
        else peer.sendJson({ t: "left" });
        return;
      case "ready":
      case "input":
      case "choose":
      case "reroll":
      case "debug":
        if (peer.room) peer.room.handleMessage(peer, msg);
        return;
      default:
        return;
    }
  }
  close() {
    for (const room of [...this.rooms.values()]) room.destroy();
    this.rooms.clear();
  }
  tokenForNewRoomSalt() {
    return randomBytes3(4).toString("hex");
  }
};

// server/src/index.ts
var MAX_BODY = 16 * 1024;
function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,POST,OPTIONS",
    "access-control-allow-headers": "content-type",
    "cache-control": "no-store"
  });
  res.end(payload);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error("payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
function wsAdapter(ws) {
  return {
    get readyState() {
      return ws.readyState;
    },
    send(data, opts) {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (opts?.binary) ws.send(data, { binary: true });
      else ws.send(data);
    },
    close(code, reason) {
      ws.close(code, reason);
    }
  };
}
async function startServer(opts = {}) {
  const defaultDataFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "leaderboard.json");
  let filePath = opts.dataFile !== void 0 ? opts.dataFile : defaultDataFile;
  if (process.env.SURVIVE90_DATA !== void 0) filePath = process.env.SURVIVE90_DATA || null;
  const store = new LeaderboardStore({ file: filePath });
  const rooms = new RoomManager({ store, e2e: opts.e2e ?? process.env.SURVIVE90_E2E === "1" });
  const peers = /* @__PURE__ */ new Set();
  const ipSubmitAt = /* @__PURE__ */ new Map();
  const httpServer = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://localhost");
      const p = url.pathname;
      if (req.method === "OPTIONS") {
        sendJson(res, 204, {});
        return;
      }
      if (req.method === "GET" && p === "/api/health") {
        sendJson(res, 200, { ok: true, rooms: rooms.activeRooms, uptimeSec: Math.floor(process.uptime()), tickRate: 30 });
        return;
      }
      if (req.method === "GET" && p === "/api/leaderboard") {
        const tabRaw = url.searchParams.get("tab") || "all";
        const tab = tabRaw === "week" || tabRaw === "coop" ? tabRaw : "all";
        const limit = Math.max(1, Math.min(200, Number(url.searchParams.get("limit") || 50) || 50));
        sendJson(res, 200, { ok: true, tab, entries: store.list(tab, limit) });
        return;
      }
      if (req.method === "GET" && p.startsWith("/api/rooms/")) {
        const code = p.slice("/api/rooms/".length).replace(/\D/g, "");
        const room = rooms.rooms.get(code);
        if (!room) {
          sendJson(res, 404, { ok: false, code: "ROOM_NOT_FOUND", message: "\u623F\u95F4\u4E0D\u5B58\u5728\u6216\u5DF2\u5173\u95ED" });
          return;
        }
        sendJson(res, 200, {
          ok: true,
          code: room.code,
          phase: room.phase,
          humans: room.humanTokenCount,
          canJoin: room.hasOpenLobbySlot() || room.canJoinDropIn()
        });
        return;
      }
      if (req.method === "POST" && p === "/api/scores") {
        const raw = await readBody(req);
        let body;
        try {
          body = JSON.parse(raw);
        } catch {
          sendJson(res, 400, { ok: false, message: "JSON \u683C\u5F0F\u9519\u8BEF" });
          return;
        }
        const checked = validateSoloSummary(body?.summary ?? body);
        if (!checked.ok) {
          sendJson(res, 400, { ok: false, message: checked.reason });
          return;
        }
        const ip = req.socket.remoteAddress || "unknown";
        const now = Date.now();
        const last = ipSubmitAt.get(ip) || 0;
        if (now - last < 2500 && !opts.e2e) {
          sendJson(res, 429, { ok: false, message: "\u63D0\u4EA4\u592A\u9891\u7E41\uFF0C\u8BF7\u7A0D\u540E\u518D\u8BD5" });
          return;
        }
        ipSubmitAt.set(ip, now);
        const name = sanitizeName(body?.name, "\u5E78\u5B58\u8005");
        const { entry, rank } = store.add({
          name,
          score: checked.value.score,
          time: checked.value.time,
          level: checked.value.level,
          kills: checked.value.kills,
          victory: checked.value.victory,
          mode: "solo",
          verified: false
        });
        sendJson(res, 200, { ok: true, rank, id: entry.id });
        return;
      }
      sendJson(res, 404, { ok: false, message: "not found" });
    } catch (err) {
      if (!res.writableEnded) sendJson(res, 400, { ok: false, message: err?.message || "bad request" });
    }
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
  httpServer.on("upgrade", (req, socket, head) => {
    let pathname = "";
    try {
      pathname = new URL(req.url || "/", "http://localhost").pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname !== "/ws") {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  });
  wss.on("connection", (ws, req) => {
    const peer = new Peer(wsAdapter(ws), req.socket.remoteAddress || "");
    peers.add(peer);
    ws.__peer = peer;
    ws.on("pong", () => {
      peer.isAlive = true;
    });
    ws.on("message", (data, isBinary) => {
      if (isBinary) return;
      const raw = Buffer.isBuffer(data) ? data.toString("utf8") : Array.isArray(data) ? Buffer.concat(data).toString("utf8") : String(data);
      rooms.handleText(peer, raw);
    });
    ws.on("close", () => {
      peers.delete(peer);
      rooms.onClose(peer);
    });
    ws.on("error", () => {
    });
    rooms.onConnect(peer);
  });
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      const peer = ws.__peer;
      if (!peer) continue;
      if (!peer.isAlive) {
        ws.terminate();
        continue;
      }
      peer.isAlive = false;
      try {
        ws.ping();
      } catch {
      }
    }
    const now = Date.now();
    for (const [ip, t] of ipSubmitAt) if (now - t > 6e4) ipSubmitAt.delete(ip);
  }, 15e3);
  heartbeat.unref();
  const host = opts.host ?? process.env.HOST ?? "0.0.0.0";
  const port = opts.port ?? Number(process.env.PORT || 8787);
  await new Promise((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(port, host, () => {
      httpServer.off("error", reject);
      resolve();
    });
  });
  const actualPort = httpServer.address().port;
  if (!opts.quiet) {
    console.log(`[survive90] server listening on http://${host}:${actualPort} (ws path /ws, rooms=${rooms.activeRooms})`);
  }
  let closed = false;
  return {
    port: actualPort,
    httpServer,
    store,
    rooms,
    close: () => {
      if (closed) return Promise.resolve();
      closed = true;
      clearInterval(heartbeat);
      for (const peer of [...peers]) peer.close();
      peers.clear();
      rooms.close();
      store.close();
      for (const ws of wss.clients) {
        try {
          ws.terminate();
        } catch {
        }
      }
      try {
        wss.close();
      } catch {
      }
      return new Promise((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        httpServer.close(done);
        const anyServer = httpServer;
        anyServer.closeAllConnections?.();
        setTimeout(done, 600);
      });
    }
  };
}
var isMain = !!process.argv[1] && /server\.mjs$/.test(process.argv[1].replace(/\\/g, "/")) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  startServer({
    port: Number(process.env.PORT || 8787),
    dataFile: process.env.SURVIVE90_DATA === ":memory:" ? null : void 0
  }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
export {
  startServer
};

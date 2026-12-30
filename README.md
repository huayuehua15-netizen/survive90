<div align="center">

# 末刻 · LAST TICK

**Cocos Creator 3.8 + TypeScript 的 H5 Roguelite 生存射击，支持双人联机合作**

拖动走位，武器自动开火，活满 90 秒——或者和好友一起，在更大的地图上撑得更久。

[![CI](https://github.com/huayuehua15-netizen/survive90/actions/workflows/ci.yml/badge.svg)](https://github.com/huayuehua15-netizen/survive90/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-4fd8ff.svg)](LICENSE)
[![Tests](https://img.shields.io/badge/tests-53%20passing-64f59b.svg)](tests)
[![Cocos Creator](https://img.shields.io/badge/Cocos%20Creator-3.8.8-2f6fed.svg)](https://www.cocos.com/creator)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178c6.svg)](tsconfig.json)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933.svg)](https://nodejs.org)

[玩法](#玩法) · [截图](#截图) · [架构](#架构) · [快速开始](#快速开始) · [路线图](#路线图) · [参与贡献](#参与贡献)

</div>

---

## 简介

**末刻（LAST TICK）** 是一款 2D 俯视角、随机升级的轻度 Roguelite 生存射击游戏，浏览器打开即玩。

- **单人 90 秒**：在 1440×2560 的科技竞技场里活满 90 秒。击杀敌人掉落经验宝石，升级后三选一强化，技能满级后还能两两融合成更强的武器。
- **双人联机**：创建 4 位数字房间码，和好友一起撑 90 秒，或者开一局不限时的双人无尽房。倒地后有 20 秒流血倒计时，队友靠近 2.4 秒就能把你扶起来。
- **无尽模式**：不设胜利条件，每 15 秒一波、每 30 秒一只母体，看你能撑多久。
- **1v1 决斗**：单屏 720×1280 对打，三局两胜、每回合 45 秒。双方开局拿到同一件随机补给，经验与等级各自独立，走位躲开对手的子弹和野怪，先把对手打空血或时间到血多者赢。支持建房 / 快速匹配 / 离线人机练习。

前端是 **Cocos Creator 3.8.8 + TypeScript** 构建的 H5（`web-mobile`）；后端是 **Node.js + ws**，由服务端做权威模拟、以 30Hz 模拟 / 15Hz 二进制快照同步给客户端。所有美术与音效都由仓库内的脚本程序化生成，没有第三方素材。

## 截图

![对局：70 秒](docs/verify-2026-12-29/art-04-gameplay-70s.png)

| 主菜单 | 选卡 |
| --- | --- |
| ![主菜单](docs/verify-2026-12-29/art-01-menu.png) | ![选卡](docs/verify-2026-12-29/art-05-pick.png) |

| 1v1 决斗：主菜单 | 决斗面板 |
| --- | --- |
| ![决斗入口](docs/verify-2026-12-30/duel-01-menu.png) | ![决斗面板](docs/verify-2026-12-30/duel-02-hub.png) |

| 对局：记分条 / 对手血条 | 回合结束 | 三局两胜结算 |
| --- | --- | --- |
| ![决斗对局](docs/verify-2026-12-30/duel-03-fight.png) | ![回合结束](docs/verify-2026-12-30/duel-04-roundend.png) | ![决斗结算](docs/verify-2026-12-30/duel-05-win.png) |

| 冲锋者蓄力预警 / 自爆虫引线 | 母体二阶段（狂暴） |
| --- | --- |
| ![预警](docs/verify-2026-12-29/depth-01-telegraph.png) | ![母体狂暴](docs/verify-2026-12-29/depth-05-enrage.png) |

| 补给舱 | 危险区 | 取舍卡 |
| --- | --- | --- |
| ![补给舱](docs/verify-2026-12-29/depth-02-pod.png) | ![危险区](docs/verify-2026-12-29/depth-03-hazard.png) | ![取舍卡](docs/verify-2026-12-29/depth-04-deal.png) |

![精灵总览](docs/art-sheet.png)

## 玩法

### 模式

| 模式 | 规则 |
| --- | --- |
| 单人 90 秒 | 活满 90 秒通关；倒下可看广告复活 1 次（本地为模拟广告） |
| 单人无尽 | 不设胜利条件；每 15 秒一波、每 30 秒一只母体，成绩只记本地 |
| 双人 90 秒房 | 2 人合作，倒地 20 秒流血、队友靠近 2.4 秒救起，写双人榜 |
| 双人无尽房 | 同双人规则，不限时，不入榜 |
| 1v1 决斗房 | 2 人对打，单屏 720×1280，三局两胜、每回合 45 秒；先打空对手或时间到血多者胜，平局重赛本回合；不入榜 |
| 1v1 快速匹配 | 只与决斗房配对，两人到齐自动开局 |
| 1v1 人机练习 | 离线对战 AI（自动走位 + 自动选卡），不计分不上传 |

### 1v1 决斗规则

- **回合**：每回合 45 秒、回合间休息 3.2 秒；开局保护 1.2 秒，受击无敌 0.28 秒；升级回血 8。
- **公平开局**：每回合双方拿到**同一件**随机补给——回旋刃 / 湮灭力场 / 追踪导弹 / 链式闪电（Lv1）之一，或一个被动（Lv1）；装备每回合重置为「脉冲枪 + 本回合补给」。
- **独立成长**：经验与等级各自独立，不共享；升级三选一。
- **PvP 结算**：子弹、导弹、闪电、光环、漩涡都能打到对手；同一帧双方同时倒下判平局，原回合重赛。
- **野怪**：从场地边缘刷入（上限 30、每回合 +18%），补给舱 / 危险区照常出现。
- **平衡采样**（自动对打 1600 场）：左右位胜率 48.9% / 51.1%，场均 2.6 回合、每回合平均 30.1 秒，击倒结束 68%、超时判定 27%、平局 4.5%，10 种开局补给胜率都在 42%–50%。

### 敌人（8 种）

| 敌人 | 行为 |
| --- | --- |
| 杂兵 `mite` | 基础杂鱼，数量多 |
| 飞刺 `shard` | 血薄、速度快，成群冲锋 |
| 甲壳 `shell` | 皮厚走得慢，抗击退 |
| 喷射者 `spitter` | 保持距离，远程吐弹 |
| 分裂体 `splitter` | 死亡后分裂成两只小刺 |
| 冲锋者 `charger` | 蓄力 0.72 秒（地面显示冲锋线与箭头、方向锁定）后直线冲刺 |
| 自爆虫 `bomber` | 贴近后点燃引线（地面显示爆炸圈），引线期间被打死就不会爆 |
| 母体 `elite` | 三连发弹幕；血量过半进入二阶段：加速、五连发、环形弹幕与召唤小虫交替 |

### 成长

- **5 把武器**：脉冲枪 / 回旋刃 / 湮灭力场 / 追踪导弹 / 链式闪电（各 5 级）
- **3 把融合武器**：脉冲枪 + 追踪导弹 → 崩解脉冲；回旋刃 + 湮灭力场 → 湮灭漩涡；链式闪电 + 脉冲枪 → 雷霆风暴
- **9 个被动**：高能弹头 / 超频芯片 / 推进器 / 磁力线圈 / 复合装甲 / 纳米修复 / 能量电池 / 瞄准芯片 / 相位护盾
- **4 张取舍卡**：不占槽位、每张每局一次，拿好处也吃代价——过载协议 / 玻璃大炮 / 狂战回路 / 贪婪磁芯
- 技能槽上限 **10**；两把满级组件融合后只占 1 格

### 局内事件

- **补给舱**：落在身边并引来一圈敌人，站进去读条 1.15 秒开启，掉落回血与大宝石；15 秒没人开就失效
- **危险区**：半径 150 的红圈持续 7.5 秒，站在里面每 0.5 秒掉血

### 操作

| 平台 | 操作 |
| --- | --- |
| 手机 / 触屏 | 按住屏幕任意位置出现虚拟摇杆，拖动走位；武器自动开火 |
| 电脑 | WASD / 方向键移动，`M` 静音，`Esc` 退出对局 |

## 架构

```
┌────────────────────────── 浏览器（Cocos Creator H5）──────────────────────────┐
│  view/    表现层：Graphics / Label / Sprite 绘制，只读模拟状态                │
│  net/     二进制快照解码 → 插值 → 写入 renderSim；NetClient 管理 WebSocket    │
│  core/    纯 TypeScript 模拟层（无引擎依赖，客户端与服务端共用同一份代码）    │
└───────────────────────────────────┬──────────────────────────────────────────┘
                                    │ WebSocket（JSON 指令 + 二进制快照）
┌───────────────────────────────────┴──────────────────────────────────────────┐
│  server/  Node.js 权威模拟：房间管理、输入、升级暂停同步、断线 AI 托管、排行榜 │
└──────────────────────────────────────────────────────────────────────────────┘
```

| 层 | 位置 | 说明 |
| --- | --- | --- |
| 模拟层 | `assets/scripts/core/` | 纯 TypeScript，确定性随机（`rng.ts`），单人 / 双人 / 无尽 / 1v1 决斗共用一套规则；`autopilot.ts` 提供用于平衡性采样、断线托管和人机练习的自动走位 |
| 表现层 | `assets/scripts/view/` | 不依赖物理引擎，全部用 `Graphics` / `Label` / `Sprite` 绘制；镜头跟随、预警线、粒子与事件特效 |
| 联机协议 | `assets/scripts/net/protocol.ts` | 二进制快照（`PROTOCOL_VERSION = 3`）：玩家、敌人（含行为状态）、子弹、导弹、敌弹、宝石、事件、决斗回合状态 |
| 后端 | `server/src/` | 房间码 / 快速匹配、服务端权威模拟、断线重连、AI 托管、排行榜持久化 |
| 资源生成 | `tools/gen-sprites.mjs`、`tools/gen-audio.py` | SDF + 超采样 + 方向光后处理的 43 张精灵；程序化合成的音效 |

## 快速开始

**环境要求**：Node.js 20+；如需自己构建 H5，还需要 Cocos Creator 3.8.8。

```bash
npm install
npm run preview        # http://127.0.0.1:5173，自动拉起联机后端（8787）
```

`preview` 会托管 `build/web-mobile`（若存在），否则回退到 Canvas 预览。其它脚本：

| 命令 | 作用 |
| --- | --- |
| `npm test` | 53 项单测：模拟层、1v1 决斗、协议编解码、后端完整联机流程、TapTap H5 平台适配 |
| `npm run check` | `tsc` 类型检查 |
| `npm run smoke` | 后端联机冒烟 |
| `npm run sprites` | 重新生成 43 张精灵（程序化 SDF + 后处理） |
| `npm run audio` | 重新生成音效 |
| `npm run build:server` | 打包 `server/dist/server.mjs` |
| `npm run patch:web` | 给 `build/web-mobile` 与 `static/web-mobile` 注入标题「末刻 · LAST TICK」与 favicon（公网部署后执行） |
| `npm run build:taptap` | 构建 TapTap 上架包（H5 游戏）：`build/taptap-h5/` + `build/taptap-h5.zip`；加 `-- --server wss://域名` 注入联机后端 |

重新构建 H5（Cocos CLI 成功时退出码是 **36**），随后同步到 `static/web-mobile` 并执行 `npm run patch:web`：

```bash
"C:/Cocos/Creator/3.8.8/CocosCreator.exe" --project "<项目路径>" \
  --build "configPath=<项目路径>/tools/build-release.config.json"
```

## 测试与验收

- `npm test`：**53/53** 通过，覆盖敌人行为（冲锋 / 自爆 / 母体二阶段）、取舍卡代价、补给舱与危险区、1v1 决斗（幻影对手、回合、平局、三局两胜、同帧双升级）、二进制快照往返与体积上限、完整双人联机流程、决斗房建房 / 匹配 / 结算、TapTap H5 容器适配（tap 存储 / 免费复活 / 激励视频 / 抖音优先 / 安全区 / 服务器地址推导）
- `npm run smoke`：后端联机冒烟
- 无头 Chrome 截图验收：见 [`docs/verify-2026-12-30/`](docs/verify-2026-12-30/)（1v1 决斗、TapTap 容器模拟）与 [`docs/verify-2026-12-29/`](docs/verify-2026-12-29/)（玩法深度）
- 难度采样：自动挂机 AI 跑 60 局单人 90 秒，35 胜（58%），平均剩余 35/100 血；1v1 决斗自动对打 1600 场，左右位胜率 48.9% / 51.1%

## 目录结构

```
assets/scripts/core/     纯 TypeScript 模拟层（客户端与服务端共用，无引擎依赖）
assets/scripts/view/     表现层（Graphics / Label / Sprite 绘制）
assets/scripts/net/      二进制快照协议、插值、NetClient
assets/scripts/platform/ 平台能力抽象（H5 / 小游戏）
assets/resources/        精灵与音频（由 tools/ 生成）
server/src/              联机后端（房间、权威模拟、排行榜）
tests/                   单测（node --test）
tools/                   构建、精灵/音效生成、本地预览、冒烟
docs/                    开发进度、联机说明、上线清单、验收截图
dev/                     浏览器 Canvas 预览与基准/追踪脚本
```

## 构建与部署

- TapTap 上架包（H5 游戏形态，保留全部功能）：`npm run build:taptap` → `build/taptap-h5.zip`，上传、资质与联机后端说明见 [`docs/TapTap上架说明.md`](docs/TapTap上架说明.md)
- 上线收尾清单与最小公网部署步骤（Caddy + Node + systemd）：[`docs/上线收尾清单.md`](docs/上线收尾清单.md)
- 联机与后端说明：[`docs/联机与后端说明.md`](docs/联机与后端说明.md)
- 开发进度与每轮验证证据：[`docs/开发进度.md`](docs/开发进度.md)

## 路线图

- [x] 单人 90 秒 / 单人无尽 / 双人 90 秒房 / 双人无尽房
- [x] 1v1 决斗（三局两胜、单屏对射、建房 / 快速匹配 / 离线人机练习）
- [x] 二进制快照同步、断线重连、AI 托管、排行榜
- [x] 程序化美术（43 张精灵）、UI 深化、环境粒子层
- [x] 玩法深度：冲锋者 / 自爆虫、母体二阶段、补给舱 / 危险区、取舍卡
- [x] 难度曲线重调（自动挂机通关率 90% → 58%）
- [x] TapTap H5 上架包（tap 平台适配、安全区避让、离线/联机可切换的构建脚本）
- [ ] 真机验收（iOS Safari / Android / 微信内置浏览器）
- [ ] 公开部署试玩与反馈收集
- [ ] 更多融合配方与永久成长（视反馈决定）

## 参与贡献

欢迎 Issue 和 PR。开发约定、测试要求与提交规范见 [`CONTRIBUTING.md`](CONTRIBUTING.md)。

## 开源协议

[MIT](LICENSE) © 末刻 contributors

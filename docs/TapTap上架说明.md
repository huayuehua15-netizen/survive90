# TapTap 上架说明（H5 游戏形态）

## 1. 结论：走 TapTap 的「H5 游戏」轨道

TapTap 发布手册把游戏分成几条互斥的轨道（建游时 `package_type` 固定，之后不能跨类型替换）：`h5`（根目录有 `index.html` 的静态网页，含 Cocos Web）、`apk`、`windows`、`mini_app`（Tap 小游戏，需要 `game.json` 的小游戏 VM 包）。手册对「已有可运行静态网页游戏」的规定是**一律走 `h5` 轨道**，并且 H5 默认 Android + iOS + PC 三端全开。

本项目的产物就是 Cocos Creator `web-mobile`（根目录 `index.html`、标准 DOM / Canvas / WebSocket / fetch），因此上架包是 **`package_type = h5` 的 H5 游戏包**，不是用转换插件把微信小游戏改成的 Tap 小游戏（`mini_app`）。这样单人 90 秒、无尽、1v1 人机练习、联机与决斗的代码原样保留，只加了 TapTap 容器适配。

- 依据：`https://developer.taptap.cn/docs/create/index.md`（官方给 AI 编程助手的发布手册，第 1 节轨道判断、第 4 节 H5 包体规范、第 5 节全流程）
- H5 容器能力：`https://developer.taptap.cn/minigameapidoc/dev/engine/h5-adaptation/index.html`（宿主在页面加载阶段注入全局 `tap`，DOM/BOM、Canvas/WebGL、WebAudio、Fetch/WebSocket 均可用）

## 2. 产物

| 路径 | 说明 |
| --- | --- |
| `build/taptap-h5/` | 可直接上传的目录，根下有 `index.html` |
| `build/taptap-h5.zip` | 上传用的 ZIP：根下只有一层 `taptap-h5/`，内含 `index.html`；约 2.4 MB |
| 包体 | 191 个文件，解压后约 7.1 MB；`debug:false`（release）、无 source map |
| 屏幕方向 | 竖屏，上传时 `--screen-orientation 1` |

`build/` 在 `.gitignore` 里，包不入库；需要时用下面的命令重新生成。

## 3. 重新构建

```bash
npm run build:taptap
# 离线版（默认）：单人 90 秒 / 无尽 / 1v1 人机练习可玩；联机与排行榜提示「未配置联机服务器（离线版）」

npm run build:taptap -- --server wss://game.example.com
# 注入公网联机后端：双人联机、1v1 在线决斗、排行榜恢复
```

- 环境变量：`COCOS_CREATOR` 指定 CocosCreator 可执行文件（默认 `D:/Cocos/Creator/3.8.8/CocosCreator.exe`）；`SURVIVE90_ONLINE_SERVER` 等价于 `--server`；`--skip-build` 复用已有 `build/taptap-h5` 只做后处理与打包（注意它不会清掉上次注入的服务器地址，换地址时请完整构建）。
- 脚本 `tools/build-taptap.mjs` 做三件事：Cocos CLI 构建 `web-mobile`（配置 `tools/build-taptap.config.json`，`debug:false`）→ 后处理 `index.html`（标题「末刻」、`viewport-fit=cover`、可选注入 `window.__SURVIVE90_ONLINE_SERVER__`）→ 校验并打 ZIP（入口在根、资源全部相对路径、不超过 60 MB）。

## 4. 相对网页版改了什么

改动都在源码里，网页版构建同样受益；浏览器里没有 `tap`，行为不变。

| 位置 | 改动 |
| --- | --- |
| `assets/scripts/platform/Platform.ts` | 识别 TapTap H5 容器注入的全局 `tap`（官方判定：`typeof tap.login === 'function'`）；存储 / 剪贴板 / 震动 / 启动参数走 `tap`；抖音 `tt` 仍然优先；新增 `isTap()`、`safeTopInset()`；复活策略见 4.1 |
| `assets/scripts/net/config.ts` | TapTap 容器里页面和游戏包都托管在 TapTap 域名下，**不再把同源地址当联机后端**（直接视为未配置）；支持构建注入地址与 `?server=` 启动参数 |
| `assets/scripts/view/Hud.ts`、`GameRoot.ts` | HUD 顶栏按安全区整体下移（底板铺到屏幕顶）；未配置服务器时的离线文案；结算直接显示「离线模式 · 仅保存本地」，排行榜显示「排行榜需要配置联机服务器后可用」 |
| `tools/build-taptap.mjs`、`tools/build-taptap.config.json` | TapTap 专用构建配置与打包脚本 |
| `tests/platform.test.ts` | 6 项单测：tap 识别与存储、免费复活、激励视频、抖音优先、安全区取值、服务器地址推导 |

### 4.1 复活与广告（无内购）

- **默认（未配置广告位）**：TapTap 包内是「免费复活」，不弹网页预览用的占位广告，也不调激励视频；网页预览仍是「免费复活（预览）」。
- **接 TapTap 激励视频**：在 TapTap 开发者中心创建激励视频广告位，把广告位 ID 填到 `Platform.ts` 的 `AD_UNIT_ID`（或运行时 `localStorage` 的 `survive90.adUnitId`），重新构建即可。此时按钮变为「看广告复活」，完整看完（`isEnded`）才发奖励。TapTap H5 端只支持激励视频（不支持 Banner / 插屏 / 内购）。
- 本游戏没有任何内购。

### 4.2 顶部安全区

- 构建时给 viewport 加 `viewport-fit=cover`，`env(safe-area-inset-*)` 才生效。
- HUD 下移量 = `max(env(safe-area-inset-top), tap.getMenuButtonBoundingClientRect().bottom)`：TapTap 容器（iOS 与 Android 10+）已把右上角胶囊底部并入 `env(safe-area-inset-top)`，两者取最大、不叠加；再按画布缩放换算成设计稿单位。
- 实测：390×844 竖屏、胶囊底部 64px 时，下移 118 设计单位，HP 条中心落在 y≈83px，顶部 0–64px 完全留空给胶囊与状态栏。

## 5. 功能对照

| 功能 | 离线包（默认） | 注入 `--server` 后 |
| --- | --- | --- |
| 单人 90 秒生存 / 无尽模式 | ✅ | ✅ |
| 1v1 人机练习 | ✅ | ✅ |
| 复活（免费 / 激励视频） | ✅ 免费复活 | ✅ |
| 双人联机合作（建房 / 加入 / 快速匹配） | ❌ 提示离线 | ✅ |
| 1v1 在线决斗（建房 / 快速匹配） | ❌ 提示离线 | ✅ |
| 排行榜 | ❌ 提示需配置服务器 | ✅ |
| 本地最高分 / 昵称 / 静音设置 | ✅ 写入 tap 存储 | ✅ |
| TapTap 云存档 / 排行榜 / 成就 | 未接入 | 未接入 |
| 内购 | 无 | 无 |

## 6. 上传步骤（@taptap/cli）

> 登录授权、实名主体、短信核验、正式提审确认必须由你本人完成；下面的命令以 CLI 实际返回为准。

```bash
npm i -g @taptap/cli
taptap-cli auth status --json          # 未登录按 CLI 提示登录
taptap-cli overview --json             # 取 developerId（有多个厂商时必须由你指定）

taptap-cli app create --dev-id <developerId> \
  --data '{"title":"末刻","category":"arcade","developer_role":"developer","package_type":"h5","platforms":["android","windows_official"]}' \
  --idempotency-key create-survive90-1 --yes --json

taptap-cli upload-h5-package build/taptap-h5.zip --dev-id <developerId> --app-id <appId> \
  --screen-orientation 1 --idempotency-key upload-h5-1 --yes --json

taptap-cli test-qr-code --dev-id <developerId> --app-id <appId> \
  --data '{"package_id":<packageId>}' -o .taptap/test-qr.png --json
```

上传后先用自测二维码在 TapTap App 里真机验收，再绑定 `main` 槽、补素材与资质、预检、提审。

> **重名提醒**：游戏现名「末刻」（英文副标 LAST TICK）。2026-12-30 已检索 TapTap / Steam / 应用商店，未发现同名游戏（注意区分《终末余烬》《食刻》《余影》等不同作品）。若 `app create` 因近似重名被拒，改用备选名：**熔光** 或 **余刻**（2026-12-30 检索同样未见同名游戏；同时把 `Panels.ts` 标题、`tools/build-taptap.mjs` 的 `TITLE`、`index.html` 标题一起改掉再重打包）。

## 7. 上线前你要准备 / 确认的事项

- **账号与主体**：TapTap 开发者账号、`developerId`、实名 / 证件 / 联系人、短信核验。
- **平台能力选择**：首次上传前平台会强制询问是否接入「云存档 / 排行榜 / 成就」，本包未接入。若要接，按 `https://developer.taptap.cn/docs/create/services.md` 用 `taptap-cli` 建资源（导出真实 ID）后再接代码、重新构建上传。
- **商店素材**：游戏图标 ≥512×512 PNG/JPG、直角不透明底；横版宣传图 16:9 ≥1920×1080；3–10 张真实运行截图；开 PC 分发还需竖版封面 ≥600×900。`docs/` 里的实机截图可挑选使用，图标与宣传图需按规格另出。
- **H5 独立隐私审核**：本游戏不收集 / 处理个人信息、无第三方 SDK、无账号登录，可按「无处理声明」提交（是否适用以 `qualification get-privacy-progress` 的返回为准）。
- **适龄分级**：含射击、怪物与轻微紧张画面，建议 12+（平台可选 8 / 12 / 16，最终由你决定）。
- **AI 声明**：开发阶段使用了 AI 辅助（代码 / 美术 / 文案）→ `has_ai_content = true`（如实登记，不卡审、不触发版号）；玩家游玩时没有实时调用大模型 → `aigc_qualification.provide_aigc_service = false`，`package_types = ["h5"]`。
- **H5 备案 / ICP 及其他资质**：按 `taptap-cli schema qualification save-h5-game-filing` / `save-draft` 办理；涉及证件原件与短信核验的步骤在开发者后台完成。
- **提审**：`precheck-review` 无阻塞后再由你确认 `submit-review`（不可逆）。

## 8. 在线联机需要什么

TapTap H5 容器里 WebSocket / fetch 可用，但后端必须是公网可达的 `wss://`：

1. 部署 `server/dist/server.mjs`（Caddy / Nginx 反代 `/ws` 与 `/api`，配 HTTPS 证书），步骤见 `docs/联机与后端说明.md`、`docs/上线收尾清单.md`；
2. `npm run build:taptap -- --server wss://你的域名` 重新打包上传；
3. 启动参数 `?server=wss://...` 也可临时覆盖（优先级最高）。

未配置时联机入口仍可点，但只会提示「未配置联机服务器：当前为离线版，可直接玩单人与 1v1 人机练习」，不影响离线玩法。

## 9. 验证记录（2026-12-30）

- `npm run check` 0 错误；`npm test` **53/53**；`npm run smoke` SMOKE OK；web-mobile release 重新构建并同步 `static/web-mobile`。
- `node tools/build-taptap.mjs` 退出码 0：`build/taptap-h5` 191 个文件 7.12 MB，`build/taptap-h5.zip` 2.41 MB；ZIP 内 191 个文件与目录逐文件哈希一致，根目录 `taptap-h5/index.html`，标题 / `viewport-fit=cover` / 相对路径校验通过。
- 无头浏览器模拟 TapTap 容器（Playwright，390×844，注入 mock `tap`，胶囊底部 64px）：启动无报错；存储写入 tap（`localStorage` 为空）；主菜单底部显示「联机服务器：未配置（离线版）」；对局 HUD 顶栏整体下移，顶部 0–64px 留空；倒下后结算显示「免费复活」与「离线模式 · 仅保存本地」，点击后 0.45 秒内回到对局（未走 1.2 秒占位广告，未调用激励视频）。
- `--server` 注入后 `index.html` 出现 `window.__SURVIVE90_ONLINE_SERVER__`；重新完整构建后恢复为离线包。
- 截图：`docs/verify-2026-12-30/taptap-01-menu.png`（主菜单）、`taptap-02-play.png`（HUD 顶栏下移，顶部 64px 留空）、`taptap-03-over.png`（免费复活 + 离线模式提示）。

## 10. 未覆盖与风险

- 还没有在真实 TapTap 容器里真机验收（需要你的开发者账号上传开发版后扫码）；安全区实际数值、PC 端窗口、iOS 手势区以真机为准。
- 未接 TapTap 云存档 / 排行榜 / 成就，未接 TapTap 激励视频（需广告位 ID）。
- 未做 Tap 小游戏（`mini_app`，`game.json` VM 运行时）形态；如果以后要那种形态，需要官方转换插件与另一套适配。
- 联机、1v1 在线、排行榜依赖公网 `wss` 后端，默认离线包不包含。

## 11. 常见问题

### 11.1 「类幸存者」玩法很常见，会不会算抄袭？

- 玩法规则本身通常不受著作权保护（思想—表达二分法：自动开火、捡经验升级、三选一这类基础规则属于思想）；受保护的是**表达**：代码、美术、音乐、文案、具体界面、角色与名称等。「换皮」纠纷在司法实践中更常按反不正当竞争法评估（是否超过合理模仿限度、是否违背诚信与商业道德）。
  - 参考：辽宁省阜新市中级人民法院《游戏规则类似，是否构成著作权侵权？》（`https://fx.lncourt.gov.cn/article/detail/2026/02/id/9195027.shtml`）；最高人民法院知识产权法庭 2024 年典型案例专家点评（`https://ipc.court.gov.cn/zh-cn/news/view-4211.html`）。
- TapTap 侧：《TapTap 游戏审核规范细则》禁止侵害他人著作权 / 商标权，不收录破解、盗版、未授权素材；《游戏限流原因解读》把「抄袭、换皮」定义为反编译、直接搬运代码 / 美术 / 文案 / 数值结构或使用未授权 IP，并建议保留原创过程证据；同时「热门品类高度同质化」会影响分发权重，平台鼓励差异化。
  - 参考：`https://developer.taptap.cn/docs/en/store/release/publish/agree/`、`https://developer.taptap.cn/docs/en/store/operation/traffic-limitation/`。
- 本项目的实际情况：全部美术由 `tools/gen-sprites.mjs` 程序化生成、音效由 `tools/gen-audio.py` 合成，没有第三方素材；代码原创；游戏名「末刻」、界面与 1v1 决斗规则为自研。风险低。
- 建议：① 名称、图标、宣传语不蹭他人游戏名 / 商标（不用「吸血鬼幸存者」「Vampire Survivors」「弹壳特攻队」等，不写「XX 同款 / 复刻」）；② 保留 git 历史与生成脚本作为原创证据；③ 宣传突出差异点（90 秒限时评分、双人合作救援、1v1 三局两胜、融合配方、取舍卡）；④ 以后若加入外包美术、音乐或字体，先确认授权（开源字体注意许可证）。

### 11.2 要不要接 TapTap 登录？是不是「免安装在线玩」？

- **形态**：我们走的就是 TapTap 的 H5 游戏轨道——在 TapTap 客户端（Android / iOS / PC）里点开即玩、免安装、在线加载；上传时 `package_type = h5`。
- **登录**：发布手册中 H5 轨道上传前只强制询问「云存档 / 排行榜 / 成就」，TapTap 登录属于按需能力（「可按形态按需推荐（如 APK 端）」）。本游戏没有账号体系、没有云存档、没有平台排行榜 / 成就、没有内购，所以当前包**不调用** `tap.login`（仅用 `typeof tap.login === 'function'` 判断是否在 TapTap 容器内）。
- **什么时候要接**：如果要接平台的云存档 / 排行榜 / 成就（上传时平台会问），就需要 TapTap 登录——客户端 `tap.login` 拿 `code`，服务端用 AppSecret 调 code2Session 换 `openid` / `session_key`（AppSecret 只能放服务端，不能进客户端），届时需要一个后端。
- **以后要接的改动量**：客户端在 `Platform.ts` 增加 `login()`，后端加一个用 code 换会话的接口；需要你的 AppID / AppSecret 与公网后端。
- 参考：`https://developer.taptap.cn/docs/create/services.md`（平台能力矩阵）、`https://developer.taptap.cn/minigameapidoc/dev/api/open-api/login/tap.login/`。

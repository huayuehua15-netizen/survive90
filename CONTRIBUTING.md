# 参与贡献

感谢你愿意改进 Survive 90！下面是开发与提交约定。

## 开发环境

- Node.js 20+
- 可选：Cocos Creator 3.8.8（只在需要重新构建 H5 或改动场景时使用）

```bash
npm install
npm run preview   # http://127.0.0.1:5173，自动拉起联机后端
```

## 目录约定

| 目录 | 职责 |
| --- | --- |
| `assets/scripts/core/` | 纯 TypeScript 模拟层，**不依赖 `cc`**，客户端与服务端共用 |
| `assets/scripts/view/` | 表现层，只读模拟状态 |
| `assets/scripts/net/` | 二进制快照协议、插值、NetClient |
| `server/src/` | 联机后端 |
| `tools/` | 构建、资源生成、本地预览、冒烟 |
| `tests/` | `node --test` 单测 |

改规则 / 数值时优先改 `core/`，并同步 `tests/`。

## 提交前自检

```bash
npm run check     # tsc 类型检查
npm test          # 34 项单测
npm run smoke     # 后端联机冒烟
```

CI（`.github/workflows/ci.yml`）会在每个 PR 上跑类型检查、单测和服务端打包。

## 提交信息

- 用一句话说清「改了什么 / 为什么」，可中可英
- 示例：`feat(core): 新增冲锋者，蓄力后直线冲刺`
- 常用前缀：`feat` / `fix` / `docs` / `refactor` / `test` / `chore`

## 美术与音效

所有精灵与音效都由脚本生成，不直接手改 PNG / MP3：

```bash
npm run sprites   # tools/gen-sprites.mjs
npm run audio     # tools/gen-audio.py（需要 Python 3 + lameenc：pip install lameenc）
```

## 协议变更

修改 `assets/scripts/net/protocol.ts` 的二进制布局时，请同时提升 `PROTOCOL_VERSION`，并更新 `tests/protocol.test.ts`。前后端必须一起更新。

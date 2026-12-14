# LiteMCP-Router — 面向 OPC 超级个体的双栈语义 MCP 路由网关

面向 **上海市青年 OPC（One-Person Company）创新创业大赛 · 方向一：AI工具与基础技术** 打造的生产级 Node.js + TypeScript 双栈语义 MCP 路由网关。

## 核心能力

- **双栈同源引擎**：同一套路由与治理内核同时提供本地 `stdio` 通道（零 stdout 污染）与公网 `Streamable HTTP`（`/mcp`：`POST / GET / DELETE`）+ React 评委实时验收工作台（`/`）。
- **KV-Cache 友好的双模工具暴露**：
  - `proxy`（默认）：北向 `tools/list` 冻结为 2 个键序确定的极简元工具（`search_tools` / `call_tool`，约 `257 Tokens`），检索命中的工具以紧凑 TypeScript 函数签名尾部注入，100% 保护多轮长对话 Prefix KV-Cache。
  - `mount`（`?mode=mount` / `--mode mount`）：支持 `mount_tools` / `unmount_tools` 动态挂载原生工具，并通过 `notifications/tools/list_changed` 实时推送客户端刷新工具栏。
- **混合语义路由**：Node 原生 `Intl.Segmenter("zh-CN")` + `MiniSearch` BM25 + 本地 INT8 量化 ONNX 语义向量（`@huggingface/transformers` / `onnxruntime-node`，支持 `./models/opc-router-embed-q8/` 离线优先、`hf-mirror.com` 镜像与零网络降级保底）+ RRF 倒数秩融合 + Markov 工具共现提权。
- **双向 Token 治理与按需懒唤醒**：
  - 入向：JSON Schema → 紧凑 TypeScript 签名蒸馏（实测 215 工具从 `40,922 Tokens` 压至首轮 `~362 Tokens`，压缩率 **99.1%**）；
  - 前置：`Ajv` 毫秒级参数预校验，错误参数直接拦截修正，**不唤醒休眠中的下游子进程**；
  - 出向：支持 `JMESPath` 投影裁剪（`select`）与超限自动截断 + TTL 游标分页（`__page__` / `cursor`）；
  - 南向：212 个 OPC 六大赛道仿真工具 + 真实 Node.js `stdio` 子进程连接池（平时 `dormant` 0 MB 内存，调用时毫秒级懒唤醒，空闲 TTL 自动回收）。

## 快速启动

```bash
# 1. 安装依赖
npm install
npm --prefix web install

# 2. 构建后端 TS 与前端 React 控制台 (输出至 dist/public)
npm run build

# 3. 启动 Streamable HTTP + 评委验收大屏 (默认 http://localhost:3088)
npm run start:http

# 或以本地 stdio 模式接入 Claude Desktop / Cursor
npm run start:stdio

# 4. 运行全链路 8 项自动化验收测试 (Gate 1 ~ Gate 8)
npm run verify
```

## 目录导航

- `src/server/`: 双栈北向 MCP 网关（`mcpGateway.ts`）、`stdioRunner.ts`、`httpServer.ts`
- `src/router/`: `bm25Index.ts`、`embedder.ts`、`markovGraph.ts`、`hybridRouter.ts`
- `src/optimizer/`: `schemaDistiller.ts`、`argValidator.ts`、`payloadPruner.ts`、`tokenLedger.ts`
- `src/pool/`: `processPool.ts`、`downstreamEchoServer.ts`、`opcSandboxCatalog.ts`
- `web/`: Vite + React + TailwindCSS 实时评委验收控制台
- `training/`: L4 / A100 垂直小模型微调、INT8 ONNX 导出与消融实验 Python 流水线
- `deploy/`: 备案域名 Nginx HTTPS 反代配置（含 Streamable HTTP/SSE 防缓冲）与 PM2 守护配置

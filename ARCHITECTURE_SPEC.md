# LiteMCP-Router（面向 OPC 超级个体的双栈语义 MCP 路由网关）架构与实现规范

> **适用赛事**：上海市青年 OPC（One-Person Company，“单人+AI即公司”）创新创业大赛 —— **方向一：AI工具与基础技术**
> **工程目标**：一套基于 **Node.js + TypeScript** 的生产级 MCP 按需路由网关，同时支持 **`stdio` 本地进程通信** 与 **`Streamable HTTP`（公网备案域名 HTTPS）** 双栈接入，结合 **32MB 本地 INT8 ONNX 垂直语义小模型**、**前缀 KV-Cache 保护（尾部软暴露）**、**JSON Schema → TypeScript 签名蒸馏** 与 **出向 Payload 裁剪**，实现 **95%~98%+ 的双向 Token 节省** 与 **下游 MCP 进程按需懒唤醒**。
>
> **致实现模型（Coding Agent）的硬性要求**：
> 请严格按照本规范的目录结构、接口契约、技术选型与避坑红线完成全部代码实现，禁止用硬编码假数据伪造 Token 计数或检索结果，并确保最后第 9 节的所有自动化验收用例全部通过（`npm run build` 与 `npm run verify` 零报错退出）。

---

## 1. 核心架构理念与四大技术壁垒

1. **双栈同源引擎（Dual-Stack Single Core）**
   同一套路由内核同时暴露：
   - **本地 `stdio` 模式**：供独立开发者在 Claude Desktop / Cursor / Windsurf 本地零延迟挂载宿主机工具；
   - **公网 `Streamable HTTP` 模式（`/mcp`）+ 在线验收可视化工作台（`/`）**：部署于备案 HTTPS 域名后，评委免安装浏览器打开即测，或复制 `https://<domain>/mcp` 一键接入任意 MCP 客户端现场验真。

2. **KV-Cache 友好的双模工具暴露（Prefix-Frozen Soft Proxy + Dynamic Hard Mount）**
   - **默认主模式（`proxy` 软暴露模式 —— 100% 保 Prefix KV-Cache）**：
     北向 `tools/list` 永远冻结为 **2 个极简元工具**（`search_tools`、`call_tool`，JSON 序列化键序严格固定，`~260 Tokens`）。检索命中的工具**不修改顶层 `tools/list`**，而是转译为紧凑 **TypeScript 函数签名**作为 `search_tools` 的返回文本注入**对话历史末尾（Tail Injection）**，确保多轮长对话 100% 命中大模型前缀 KV-Cache（享 1 折缓存计费与极低首字延迟），同时 100% 兼容不支持 `list_changed` 的客户端。
   - **增强模式（`mount` 原生热挂载模式 —— 适配阶段性高频作业与现场视觉演示）**：
     通过 `?mode=mount` 或 `--mode mount` 启用。北向暴露 `mount_tools`、`unmount_tools`，检索命中后将原生 Schema 加入当前会话活跃集（按字典序稳定排列），并主动推送 `notifications/tools/list_changed`，让支持动态刷新的客户端（如 MCP Inspector / Cursor）工具栏实时“动态长出/卸载”业务工具。
   - **自有工作台首轮预路由（Turn-1 Zero-RTT Pre-Routing）**：
     Web 验收台的在线对话仅在**新会话第 1 轮（尚无历史缓存时）**花 `<10ms` 预检索并直接注入 Top-K 工具，省去 1 次元工具往返；第 2 轮起若需跨领域新工具，自动切换为尾部软暴露。

3. **32MB 垂直语义小模型混合路由（Hybrid RRF + Markov Co-occurrence）**
   - **多路召回融合（Reciprocal Rank Fusion, RRF）**：
     1. **BM25 词法索引**：基于 `minisearch` + Node.js 原生中文分词 `Intl.Segmenter("zh-CN", { granularity: "word" })`，精准命中英文函数名、API 标识符与中文业务关键词；
     2. **稠密语义向量检索**：基于 `@huggingface/transformers`（底层 `onnxruntime-node`）在纯 CPU 上加载 INT8 量化语义小模型（默认开箱即用 `Xenova/bge-small-zh-v1.5` 或 `Xenova/multilingual-e5-small`，并支持热插拔加载 `models/opc-router-embed-q8/` 下由 L4/A100 微调导出的专属 `.onnx` 权重），在 `Float32Array` 连续内存上做精确余弦相似度计算（1000 工具 `<0.5ms`，总推理 `<15ms`）；
     3. **工具共现马尔可夫提权（Markov Transition Boost）**：记录会话内上一次调用的工具 `prev_tool`，利用工具转移共现矩阵对高概率下游工具（如 `shop__list_refunds` → `shop__approve_refund` → `feishu__append_sheet_row`）给予分数加成并异步预热对应下游进程。

4. **双向 Token 节流与 Serverless 进程懒加载（Bidirectional Token & RAM Governance）**
   - **入向蒸馏（Schema → TypeScript Signature）**：将平均 `180~350 Tokens` 的冗长 JSON Schema 自动编译为 `25~45 Tokens` 的单行 TypeScript 函数签名与必填枚举约束，在懒加载基础上再省 **65%+** 定义体积。
   - **出向裁剪（JMESPath Projection + Smart Pagination）**：`call_tool` 原生支持 `select`（JMESPath 表达式过滤字段）与 `max_tokens` 阈值保护；当下游返回超大 JSON（如 `>1200 Tokens`）时，自动截断提取前 N 条样本 + Schema 结构摘要，并将完整载荷存入带 TTL 的本地分页缓存，返回 `cursor_id` 供按需翻页读取。
   - **南向进程池懒唤醒**：离线缓存所有下游 `tools/list` 索引后立即关闭子进程（平时 `0 MB` 内存占用）；仅当 `call_tool` 通过本地 `ajv` 参数预校验后，才毫秒级拉起对应下游 `stdio` / `HTTP` 连接，空闲超时（默认 `300s`）自动回收。

---

## 2. 系统分层拓扑图

```text
                         [ 外部客户端 & 现场评委入口 ]
       ┌──────────────────────────────┴──────────────────────────────┐
       ▼ 本地 CLI 双栈通道                              公网 HTTPS 备案域名通道 ▼
 StdioServerTransport                           Nginx SSL 卸载 (proxy_buffering off)
 (Claude Desktop / Cursor)                                           │
       │                                      ┌──────────────────────┼──────────────────────┐
       │                                      ▼                      ▼                      ▼
       │                               POST/GET/DELETE /mcp    GET / (Web大屏)       GET /api/* (REST/SSE)
       │                            StreamableHTTPTransport   评委交互对比验收台      实时省Token账本与监控流
       └──────────────────┬───────────────────┘                      │                      │
                          ▼                                          ▼                      │
+=========================================================================================+ │
|                       1. 北向会话与模式编排层 (Northbound Session Gateway)                | │
|   - Session 隔离管理 (mcp-session-id)                                                   | │
|   - Proxy 软暴露引擎 (冻结2个元工具, sortKeys保缓存) | Mount 硬暴露引擎 (list_changed)     | │
+============================================+============================================+ │
                                             ▼                                              │
+=========================================================================================+ │
|                       2. 混合语义路由核心 (Hybrid Intent Router Core)                    |◄┘
|   - 中文分词 BM25 (MiniSearch) + 本地 INT8 ONNX 向量推理 (@huggingface/transformers)     |
|   - RRF 倒数秩融合 + Markov 工具共现图提权 + 高置信度短路策略                             |
+============================================+============================================+
                                             ▼
+=========================================================================================+
|                       3. 双向 Token 治理层 (Bidirectional Token Optimizer)               |
|   - 入向: JSON Schema -> 紧凑 TS 函数签名蒸馏器 (SchemaDistiller)                        |
|   - 前置: Ajv 本地毫秒级参数校验与精简报错修正提示 (唤醒下游前拦截无效请求)                |
|   - 出向: JMESPath 字段投影裁剪 + 超长载荷分页暂存池 (PayloadPaginator)                   |
|   - 计量: js-tiktoken 精确 Token 计量器 + KV-Cache 成本仿真账本 (TokenLedger)             |
+============================================+============================================+
                                             ▼
+=========================================================================================+
|                       4. 南向连接池与沙箱池 (Southbound Lifecycle & OPC Sandbox)         |
|   - 真实 MCP 懒加载进程池 (StdioClientTransport / StreamableHTTPClientTransport + TTL)   |
|   - OPC 六大创业场景仿真沙箱池 (内置 18 个虚拟 MCP Server / 210+ 真实复杂度工具供公网安全验收)|
+=========================================================================================+
```

---

## 3. 技术栈与核心依赖选型（纯 Node.js + TypeScript，零 C++ 编译坑）

- **运行环境**：Node.js `>= 20.12`（推荐 Node 22 LTS），TypeScript `^5.6`（`module: "Node16"`, `moduleResolution: "Node16"`）。
- **核心依赖（`package.json`）**：
  - `@modelcontextprotocol/sdk`（`^1.12.0` 或最新稳定版）：使用底层 `Server`（`@modelcontextprotocol/sdk/server/index.js`）精确控制 `ListToolsRequestSchema`、`CallToolRequestSchema` 与 `sendToolListChanged()`；传输层使用 `StdioServerTransport` 与 `StreamableHTTPServerTransport`；南向客户端使用 `Client`、`StdioClientTransport`、`StreamableHTTPClientTransport`。
  - `express`（`^4.21.0`）+ `cors`：承载 `/mcp`（Streamable HTTP）、`/api/*`（验收台 API 与 SSE 指标流）以及静态前端页面（同端口托管，方便 Nginx 反代）。
  - `@huggingface/transformers`（`^3.4.0`）：Node 原生 ONNX Runtime CPU 推理，加载 INT8 量化向量模型（`dtype: "q8"`）。**必须支持国内镜像环境变量 `HF_ENDPOINT=https://hf-mirror.com`、本地离线目录 `./models/` 优先加载，以及网络不可达时的轻量字符 N-gram 特征降级保底（确保任何环境下启动绝不卡死）**。
  - `minisearch`（`^7.1.0`）：纯 TS 高性能 BM25 全文检索库，配合 `Intl.Segmenter("zh-CN", { granularity: "word" })` 实现中英混合分词。
  - `ajv`（`^8.17.1`）：本地 JSON Schema 参数预校验。
  - `@jmespath-community/jmespath`（`^1.1.3`）：出向 JSON 结构投影与字段裁剪。
  - `js-tiktoken`（`^1.0.19`）：**真实精确计算**各类 Schema、历史对话、返回值与压缩签名的 Token 数量（严禁靠字符数除以 4 敷衍估算）。
  - `zod`（`^3.24.0`）：配置与 API 校验。
- **前端验收大屏（`web/`）**：
  - React 18/19 + TypeScript + Vite + TailwindCSS + Lucide Icons（构建产物输出至 `dist/public/`，由 Express 单体直接托管，部署时只需启动一个 Node 进程）。
- **独立 GPU 微调目录（`training/`，可选离线运行，不耦合 Node 生产环境）**：
  - Python 脚本集（供用户在免费 L4 / A100 实例上合成难负样本、对比学习微调 `bge-small-zh-v1.5` 并导出 INT8 ONNX 至 `models/opc-router-embed-q8/`）。

---

## 4. 标准目录结构规划

```text
competiton/
├── ARCHITECTURE_SPEC.md               # 本架构与验收规范文档
├── package.json                       # Node/TS 根工程配置 (含 build, start:http, start:stdio, verify)
├── tsconfig.json
├── .env.example                       # 环境变量模板 (PORT, PUBLIC_BASE_URL, DEMO_API_KEY, LLM_API_KEY 等)
├── config/
│   └── router.config.json             # 下游 MCP Server 注册清单、OPC 岗位包定义、TTL 与阈值配置
├── models/                            # 本地 ONNX 量化小模型存放目录 (支持放入 A100 微调后的权重)
│   └── README.md
├── src/
│   ├── cli.ts                         # 统一入口：解析 --stdio / --http / --port / --mode (proxy|mount)
│   ├── server/
│   │   ├── mcpGateway.ts              # 北向 MCP Server 核心：实现 proxy 软暴露 & mount 硬暴露双模协议处理器
│   │   ├── stdioRunner.ts             # 本地 stdio 启动器（严禁污染 stdout，日志强制走 stderr！）
│   │   └── httpServer.ts              # Express 服务：挂载 /mcp StreamableHTTP + /api/* + 静态前端
│   ├── router/
│   │   ├── embedder.ts                # ONNX 向量编码器封装 (本地权重优先 -> HF镜像 -> N-gram安全保底)
│   │   ├── bm25Index.ts               # MiniSearch + Intl.Segmenter 中英混合 BM25 索引
│   │   ├── markovGraph.ts             # 工具调用转移共现矩阵 (记录 prev->next 频次并输出提权分)
│   │   └── hybridRouter.ts            # RRF 融合排序 + 岗位域过滤 + 高置信度判定
│   ├── optimizer/
│   │   ├── schemaDistiller.ts         # JSON Schema -> 单行紧凑 TypeScript 签名编译器 & L1 摘要生成器
│   │   ├── argValidator.ts            # Ajv 前置参数校验器 + 紧凑错误自愈提示格式化
│   │   ├── payloadPruner.ts           # 出向 JMESPath 投影过滤 + Token 超限截断 + 分页游标缓存池
│   │   └── tokenLedger.ts             # js-tiktoken 真实计量器 + 三方方案对比账本 (全量 vs 破缓存动态 vs 本方案)
│   ├── pool/
│   │   ├── processPool.ts             # 南向真实 MCP 连接池 (Dormant -> Spawning -> Ready -> Idle TTL Reap)
│   │   ├── downstreamEchoServer.ts    # 独立的真实子进程 MCP Server (用于自动化验证真实 stdio 懒唤醒与回收)
│   │   └── opcSandboxCatalog.ts       # 内置 6 大 OPC 场景包 (18 个虚拟 Server, 200+ 真实复杂 Schema 与沙箱执行器)
│   └── demo/
│       └── playgroundAgent.ts         # Web 验收台在线对话引擎 (支持接入真实 OpenAI 兼容 LLM + 无 Key 确定性回放保底)
├── web/                               # Vite + React + Tailwind 在线评委验收大屏源码
│   ├── index.html
│   ├── vite.config.ts
│   └── src/
│       ├── App.tsx
│       └── components/
│           ├── ArenaCompare.tsx       # 同屏三方对比实测台 (全量挂载 vs 破缓存动态列表 vs 尾部软暴露路由)
│           ├── TokenLedgerPanel.tsx   # 实时双向省 Token 仪表盘 + 20轮对话 KV-Cache 累计人民币成本曲线
│           ├── RouteTraceView.tsx     # 毫秒级路由解剖图 (BM25分/ONNX向量分/RRF分/蒸馏前后 Schema 对比)
│           ├── OpcRolePacks.tsx       # 呼应大赛六大赛道的 OPC 超级个体岗位包与进程休眠状态监控
│           └── JudgeConnectModal.tsx  # 现场评委一键接入指南 (复制 https://域名/mcp 配置到 Cursor/Inspector)
├── training/                          # [L4/A100 GPU 专用] 垂直路由小模型微调与 ONNX INT8 导出流水线
│   ├── requirements.txt
│   ├── 01_generate_triplets.py        # 从 200+ Schema 合成中文口语意图 + 同服务兄弟难负样本 (Hard Negatives)
│   ├── 02_train_router_embed.py       # InfoNCE / MultipleNegativesRankingLoss 对比学习微调
│   ├── 03_export_int8_onnx.py         # Optimum 导出 Transformers.js 兼容的 q8 ONNX 目录结构
│   └── 04_evaluate_ablation.py        # 输出 BM25 vs 通用小模型 vs 微调小模型 Recall@1/3/MRR 消融实验表
├── deploy/
│   ├── nginx-mcp-ssl.conf             # 备案域名 SSL 反代模板 (含 Streamable HTTP 流式防缓冲关键配置)
│   └── ecosystem.config.cjs           # PM2 生产守护进程配置
└── tests/
    └── verifyAll.ts                   # 一键全链路自动化验收测试脚本 (npm run verify)
```

---

## 5. 核心模块详细设计契约

### 5.1 北向元工具契约（`proxy` 默认软暴露模式 —— 冻结前缀保缓存）

在 `proxy` 模式下，`ListToolsRequestSchema` 返回的 `tools` 数组**必须恒定不变**，且序列化键序确定，仅包含以下 **2 个元工具**（总体积严格控制在 `300 Tokens` 以内）：

1. **`search_tools`**
   - **描述**：Search available tools across all connected MCP servers by intent keywords or natural language task description. Returns compact TypeScript signatures for matched tools.
   - **输入 Schema**：
     - `queries`: `string[]`（必填，支持一次传 1~4 个子任务意图，如 `["查询昨日退货订单", "写入飞书多维表格"]`，一次往返批量召回多步工具！）
     - `domain`: `string`（可选，按 OPC 岗位域过滤：`dev` | `ecommerce` | `aigc` | `finance` | `tourism` | `manufacturing`）
     - `top_k`: `number`（可选，默认 `4`，最大 `8`）
   - **返回格式（Tail-Injected TypeScript 签名块）**：
     ```ts
     // Matched 3 tools from 212 registered (8.4ms, Hybrid BM25+ONNX):
     [1] shop__get_refund_detail(order_id: string, include_logistics?: boolean)
         // 查询电商退货/退款单状态与原因 [server: shop-erp, score: 0.94]
     [2] shop__approve_refund(order_id: string, amount_yuan: number, reason_code: "quality" | "7days" | "damaged")
         // 审批执行订单原路退款 [server: shop-erp, score: 0.88]
     [3] feishu__bitable_insert_row(table_id: string, fields: Record<string, unknown>)
         // 向飞书多维表格追加结构化记录 [server: feishu-office, score: 0.85]
     // Next: invoke via call_tool({ tool_id, args, select? })
     ```

2. **`call_tool`**
   - **描述**：Execute a discovered tool by `tool_id`, or fetch remaining pages of a truncated response via `cursor`. Supports optional JMESPath `select` to filter large JSON outputs.
   - **输入 Schema**：
     - `tool_id`: `string`（必填，如 `"shop__get_refund_detail"`；若传 `"__page__"` 则配合 `cursor` 翻页）
     - `args`: `Record<string, unknown>`（下游工具参数对象）
     - `select`: `string`（可选，JMESPath 投影表达式，如 `"items[:5].{id: order_id, refund: amount}"`）
     - `cursor`: `string`（可选，读取超长返回值的下一页游标）

### 5.2 北向动态热挂载契约（`mount` 硬暴露模式）

当连接 URL 携带 `?mode=mount` 或 CLI 指定 `--mode mount` 时：
- 初始 `tools/list` 暴露 `mount_tools(queries, role_pack?)` 与 `unmount_tools(tool_ids?, clear_all?)`。
- 调用 `mount_tools` 后，将检索到的 Top-K 工具（或整个 OPC 岗位包工具）并入该 `session` 的 `mountedToolIds` 集合，按 `tool_id` 字典序排序后调用 `await server.sendToolListChanged()`，使客户端立即刷新出原生工具定义；当客户端直接调用这些原生 `tool_id` 时，`CallToolRequestSchema` 自动路由至同一南向执行流水线。

### 5.3 JSON Schema → TypeScript 签名蒸馏器（`schemaDistiller.ts`）

必须将任意标准 JSON Schema 编译为高信息密度单行/短行 TS 签名：
- 提取 `properties`、`required`、`enum`、嵌套对象（最多展开 2 层，超深层折叠为 `Record<string, any>` 或命名内联字面量）及默认值。
- 清洗冗余废话（如剥离超过 60 字的英文套话模板，保留核心业务语义与中文增强标签）。
- 实测指标：单个复杂工具从平均 `180~300 Tokens` 压缩至 `25~50 Tokens`（压缩率 `>= 75%`）。

### 5.4 混合语义路由算法（`hybridRouter.ts`）

给定单条查询 `q` 与会话上一个调用工具 `lastToolId`：
1. **BM25 路**：对每个工具的 `tool_id`（按 `__`、`_`、驼峰拆词）、中英描述、参数名、OPC 标签建立 `MiniSearch` 索引（字段权重：`toolNameTokens: 3.0`, `tagsZh: 2.5`, `description: 1.5`, `paramNames: 1.0`），获取排序列表 $R_{\text{bm25}}$。
2. **ONNX 语义向量路**：将离线拼接文本 `"{domain_zh} | {tool_id} | {summary_zh_en} | params: {required_params}"` 预先编码为单位长度向量（L2 Normalized `Float32Array`）；查询时将 `q` 编码为单位向量，计算全库点积（即余弦相似度），获取排序列表 $R_{\text{vec}}$。
3. **RRF + 马尔可夫共现融合**：
   $$\text{Score}(t) = \frac{w_{\text{bm25}}}{k + \text{rank}_{\text{bm25}}(t)} + \frac{w_{\text{vec}}}{k + \text{rank}_{\text{vec}}(t)} + \alpha \cdot P(t \mid \text{lastToolId})$$
   其中默认常数 $k = 20$，$w_{\text{bm25}} = 0.45$，$w_{\text{vec}} = 0.55$，$\alpha = 0.015$。
4. **异步预热联动**：当检索最高分命中某个处于 `Dormant（休眠）` 状态的真实南向 MCP Server 时，后台立即异步触发 `processPool.prewarm(serverId)`，使得大模型下一轮发出 `call_tool` 时子进程已处于 `Ready` 热态，消除冷启动等待！

### 5.5 Token 精确计量与 KV-Cache 账本公式（`tokenLedger.ts`）

使用 `js-tiktoken`（`o200k_base` 或 `cl100k_base`）实时记录每次请求的真实成本，并同步计算三组对照基线（用于 Web 验收大屏实时渲染）：
- 设全量 200+ 工具原生 JSON Schema 总 Token 为 $T_{\text{all}}$（实测应在 `42,000 ~ 60,000 Tokens` 区间）；
- 设当前第 $n$ 轮对话累积历史上下文 Token 为 $H_n$，缓存命中计费折扣系数 $c = 0.1$（主流 DeepSeek / Claude 1 折缓存价），未命中系数为 $1.0$：
  1. **传统全量挂载第 $n$ 轮等效计费 Token**：
     - 第 1 轮：$T_{\text{all}} + U_1 + O_{\text{raw},1}$
     - 第 $n>1$ 轮：$c \cdot (T_{\text{all}} + H_n) + U_n + O_{\text{raw},n}$
  2. **朴素动态改 `tools/list`（破缓存陷阱）第 $n$ 轮等效计费 Token**：
     - 每当该轮工具列表相比上一轮发生变化，前缀失效，整段历史 $H_n$ 被迫按全价 $1.0$ 重算：$1.0 \cdot (T_{\text{subset},n} + H_n) + U_n + O_{\text{raw},n}$
  3. **本方案（冻结元工具前缀 + 尾部 TS 签名软暴露 + 出向裁剪）第 $n$ 轮等效计费 Token**：
     - 第 1 轮：$T_{\text{meta}} + U_1 + T_{\text{ts\_sig},1} + O_{\text{pruned},1}$
     - 第 $n>1$ 轮（前缀 100% 稳定命中缓存）：$c \cdot (T_{\text{meta}} + H_n) + U_n + T_{\text{ts\_sig},n} + O_{\text{pruned},n}$
     （其中 $T_{\text{meta}} \approx 260$，$T_{\text{ts\_sig}} \approx 120$，$O_{\text{pruned}}$ 为经 JMESPath 与分页裁剪后的净输出 Token）。

---

## 6. 内置 200+ 工具的 OPC 六大场景沙箱池（`opcSandboxCatalog.ts`）

为了支撑公网 HTTPS 现场安全验收（绝不在公网开放高危宿主机 Shell），系统必须内置贴合大赛六大赛道的 **6 个 OPC 岗位包、18 个虚拟 MCP Server、总计不少于 200 个结构完整、带真实嵌套 JSON Schema（含复杂 `properties`、`enum`、详细描述）的仿真工具**，且每个工具具备确定性沙箱执行逻辑（其中至少 15 个查询类工具默认返回 50~100 条大 JSON 记录，专门用于实测出向 JMESPath 裁剪与自动分页！）：

1. **独立全栈研发包（`dev`，对应赛道一）**：`github-mcp`（14 工具）、`postgres-mcp`（12 工具）、`cloud-ops-mcp`（12 工具）、`sentry-monitor-mcp`（10 工具）
2. **智能制造与工业运维包（`manufacturing`，对应赛道二）**：`mes-production-mcp`（12 工具）、`iot-plc-inspect-mcp`（12 工具）、`quality-vision-mcp`（10 工具）
3. **智慧农业与溯源营销包（`agriculture`，对应赛道三）**：`smart-farm-sensor-mcp`（10 工具）、`agri-trace-mcp`（10 工具）
4. **文旅文创与景区运营包（`tourism`，对应赛道四）**：`shanghai-cultural-ip-mcp`（11 工具）、`scenic-ticket-crm-mcp`（11 工具）
5. **AIGC 自媒体与数字 IP 包（`aigc`，对应赛道五）**：`xiaohongshu-matrix-mcp`（14 工具）、`short-video-pipeline-mcp`（12 工具）、`asset-copyright-mcp`（10 工具）
6. **数字电商与新零售运营包（`ecommerce` & `finance`，对应赛道六 + 通用财税）**：`shop-order-refund-mcp`（16 工具）、`live-stream-assistant-mcp`（12 工具）、`feishu-workspace-mcp`（12 工具）、`opc-finance-tax-mcp`（12 工具）

> **同时保留真实外部 MCP 挂载能力**：在 `config/router.config.json` 中默认配置至少 1 个真实 `stdio` 子进程 MCP Server（指向 `src/pool/downstreamEchoServer.ts`），并允许用户随时添加任意第三方 `npx` / `uvx` / 远程 `Streamable HTTP` MCP Server。

---

## 7. 关键工程红线与避坑规范（实现时严禁违反）

1. **`stdio` 模式的 `stdout` 纯净红线**：
   当以 `--stdio` 启动时，**严禁在任何模块调用 `console.log` 或向 `process.stdout` 打印任何日志或 ONNX 进度条**！所有日志必须封装统一的 `logger.ts` 定向输出到 `process.stderr`，否则会直接损坏 JSON-RPC 帧导致 Claude Desktop / Cursor 断连。
2. **Streamable HTTP 与 Nginx 长连接兼容红线**：
   - `/mcp` 端点必须完整实现 `POST /mcp`（初始化与请求处理，校验/签发 `mcp-session-id`）、`GET /mcp`（SSE 服务端通知流，用于推送 `notifications/tools/list_changed`）和 `DELETE /mcp`（会话销毁与资源释放）。
   - CORS 配置中必须显式设置 `exposedHeaders: ["mcp-session-id"]`，否则浏览器端 MCP Inspector 跨域连接时拿不到 Session ID！
   - `deploy/nginx-mcp-ssl.conf` 中针对 `/mcp` 和 `/api/events` 必须包含：`proxy_http_version 1.1; proxy_set_header Connection ""; proxy_buffering off; proxy_cache off; proxy_read_timeout 3600s;`。
3. **国内服务器启动零卡死红线**：
   `embedder.ts` 初始化顺序必须是：
   ① 优先检查 `./models/opc-router-embed-q8` 本地离线 ONNX 是否存在；
   ② 若不存在，自动使用 `process.env.HF_ENDPOINT || "https://hf-mirror.com"` 拉取缓存 `Xenova/bge-small-zh-v1.5`（带超时的异步下载）；
   ③ 若处于完全断网环境且无本地权重，自动无缝降级为内置确定性 **Character + Word Bi-gram Hashing Dense Embedder（512维）**，并在状态栏标记 `embedBackend: "fallback-hash"`，绝不允许因网络问题导致服务启动崩溃。
4. **公网验收安全红线**：
   `/mcp` 支持可选鉴权（Header `Authorization: Bearer <token>` 或 URL Query `?key=<DEMO_KEY>`，方便评委直接粘贴一条带 `?key=opc2026` 的 HTTPS 链接进客户端免配 Header）。公网模式下禁止通过 Web API 动态注册任意宿主机 Shell 命令（仅允许读取服务端预设 `router.config.json`）。

---

## 8. L4 / A100 垂直路由小模型微调流水线规范（`training/`）

提供独立完整的 4 个 Python 脚本与清晰 README，让用户复制到免费 L4 / A100 服务器上 20 分钟内产出微调模型与实验报告：
1. `01_generate_triplets.py`：读取 `opcSandboxCatalog` 导出的 200+ 工具 JSON，支持调用 OpenAI 兼容 API（或内置高质量模板扩增引擎）生成 `12,000+` 条 `[query_zh, positive_tool_text, hard_negative_sibling_tool_text]`（重点构造同一 MCP Server 内如 `refund_order` vs `cancel_order` 的难负样本），按 9:1 划分训练集与评测集。
2. `02_train_router_embed.py`：基于 `sentence-transformers` 加载 `BAAI/bge-small-zh-v1.5`，使用 `MultipleNegativesRankingLoss` + 余弦退火学习率 `2e-5` 训练 3 Epochs（支持 FP16/BF16）。
3. `03_export_int8_onnx.py`：使用 `optimum` 导出并做动态 INT8 量化，自动整理为 `@huggingface/transformers` 所需的目录格式（`config.json`、`tokenizer.json`、`tokenizer_config.json`、`onnx/model_quantized.onnx`），一键拷入 Node 项目的 `models/opc-router-embed-q8/` 即可生效。
4. `04_evaluate_ablation.py`：在保留测试集上自动评测并打印 Markdown 表格（对比 `仅 BM25` vs `原版 bge-small` vs `难负样本微调版 INT8 ONNX` vs `混合 RRF 完整版` 的 `Recall@1`、`Recall@3`、`MRR@5` 与 `CPU 单次延迟 ms`），可直接粘贴进参赛 PDF 计划书。

---

## 9. 验收标准清单（Acceptance Gates —— 完成后将逐项自动化核验）

实现完成后，执行 `npm run build` 和 `npm run verify`（对应 `tests/verifyAll.ts`）必须一次性全部通过以下 **8 项硬性验收指标**：

- [ ] **Gate 1（工程构建与双栈产物）**：`npm run build` 零 TypeScript 编译错误（后端 TS + `web/` 前端静态产物均构建完成）。
- [ ] **Gate 2（`stdio` 纯净度与端到端闭环）**：自动化测试以子进程拉起 `cli.ts --stdio`，通过官方 `StdioClientTransport` 连接：`listTools()` 精确返回 2 个元工具，且 `stdout` 无任何非 JSON-RPC 杂音；连续调用 `search_tools` 与 `call_tool` 成功返回预期结果。
- [ ] **Gate 3（`Streamable HTTP` 双模协议与 CORS）**：启动 HTTP 服务，使用官方 `StreamableHTTPClientTransport` 分别测试：
  - `proxy` 模式：跨多轮调用 `listTools()` 返回的 JSON 字符串**字节级 100% 一致**（验证 Prefix KV-Cache 不变量）；
  - `mount` 模式（`/mcp?mode=mount`）：调用 `mount_tools` 后客户端确实收到 `notifications/tools/list_changed` 回调，再次 `listTools()` 已动态挂载上目标原生工具，调用 `unmount_tools` 后恢复初始态。
- [ ] **Gate 4（200+ OPC 工具池规模与真实 Token 压缩比）**：注册表内工具总数 `>= 200`；经 `js-tiktoken` 实测，全量原生 JSON Schema 总 Token `>= 40,000`，而 `proxy` 模式首轮元工具 + Top-3 蒸馏 TS 签名总计 `<= 600 Tokens`（**入向 Schema Token 压缩率 `>= 98%`**）。
- [ ] **Gate 5（出向 Payload 裁剪与分页闭环）**：调用返回百行大 JSON 的沙箱工具（原始返回 `> 3,000 Tokens`），验证传入 `select` JMESPath 后输出被精准投影，以及不传 `select` 超限时自动触发截断并可通过返回的 `cursor` 拉取第 2 页（**出向 Token 压缩率 `>= 80%`**）。
- [ ] **Gate 6（本地参数预校验拦截与真实子进程懒唤醒）**：
  - 针对真实子进程 `downstreamEchoServer`：初始状态必须为 `dormant`（无子进程 PID）；
  - 故意传入错误参数类型调用 `call_tool`，必须被本地 `Ajv` 拦截返回修正提示，且此时下游子进程**仍保持 `dormant` 未被唤醒**；
  - 传入合法参数调用 `call_tool`，子进程自动冷启动（存在真实 PID）并成功返回结果，空闲 TTL 到期后进程被自动回收。
- [ ] **Gate 7（跨语言混合语义检索准确率与延迟）**：内置至少 25 条纯中文口语 OPC 业务测试查询（包含字面不重合的同义口语及兄弟工具区分题），混合路由器（BM25 + ONNX + RRF）实测 **`Recall@3 >= 90%`**，平均单次检索延迟 **`< 25ms`**。
- [ ] **Gate 8（Web 现场验收大屏完整性）**：访问 `GET /` 正常加载可视化控制台，且 `/api/overview`、`/api/benchmark/compare`（返回三方 1~20 轮含 KV-Cache 折扣的成本对比数据）、`/api/router/inspect`（返回单句检索得分拆解与蒸馏前后 Schema 对比）全部返回有效真实计算数据。

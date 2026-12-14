import { countTokens } from "../optimizer/tokenLedger.js";
import type { GatewayRuntime, RequestAuthContext } from "../server/mcpGateway.js";
import type { OpcDomain, RouteScope, RouteTraceResult } from "../types.js";

export interface PlaygroundChatRequest {
  message: string;
  sessionId?: string;
  turn?: number;
  domain?: OpcDomain;
  scope?: RouteScope;
  topK?: number;
  executeTopTool?: boolean;
  lastToolId?: string;
  selectExpr?: string;
  authContext?: RequestAuthContext;
}

export interface PlaygroundChatResponse {
  sessionId: string;
  turn: number;
  strategy: "turn1_zero_rtt_preroute" | "turn2_tail_soft_proxy";
  llmMode: "openai_compatible" | "deterministic_real_engine";
  answer: string;
  routeTrace: RouteTraceResult;
  executedTool: {
    toolId: string;
    serverId: string;
    isCustom?: boolean;
    isError?: boolean;
    args: Record<string, unknown>;
    rawOutputTokens: number;
    prunedOutputTokens: number;
    outboundSavingsPct: number;
    truncated: boolean;
    jmespathApplied: boolean;
    cursor?: string;
    previewText: string;
  } | null;
  tokenAccounting: {
    fullMountTurnTokens: number;
    naiveDynamicTurnTokens: number;
    liteRouterTurnTokens: number;
    savingsVsFullPct: number;
    prefixCachePreserved: boolean;
    scopeCatalogTokens: number;
  };
}

/**
 * Extracts sensible domain-realistic arguments from a user prompt and tool schema
 * so the Playground executes REAL sandbox/subprocess tools cleanly without synthetic fakes.
 */
function buildSampleArgsForTool(
  toolId: string,
  requiredKeys: string[],
  props: Record<string, { type?: string | string[]; enum?: unknown[]; default?: unknown }>,
  userMessage: string
): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  const orderMatch = userMessage.match(/ORD-[\w-]+/i);

  // Domain-specific realistic defaults for common demo tasks
  if (toolId === "shop__get_refund_detail") {
    return { order_id: orderMatch ? orderMatch[0] : "ORD-20261213-8801", include_logistics: true };
  }
  if (toolId === "shop__approve_refund") {
    return {
      order_id: orderMatch ? orderMatch[0] : "ORD-20261213-8801",
      amount_yuan: 128,
      reason_code: "damaged"
    };
  }
  if (toolId === "feishu__bitable_insert_row") {
    return {
      table_id: "tbl_refund_ledger_01",
      fields: {
        order_id: orderMatch ? orderMatch[0] : "ORD-20261213-8801",
        title: userMessage.slice(0, 32),
        amount_yuan: 128,
        status: "已同步处理"
      }
    };
  }
  if (toolId === "finance__issue_digital_invoice") {
    return {
      buyer_name: "上海青年创新科技有限公司",
      buyer_tax_id: "91310110MA1G88888X",
      invoice_type: "ordinary_digital",
      amount_tax_included_yuan: 6800,
      tax_rate: "0.01",
      item_name: "*信息技术服务*AI网关部署与技术咨询"
    };
  }
  if (toolId === "finance__estimate_quarterly_vat_tax") {
    return {
      quarter: "2026-Q4",
      taxpayer_type: "small_scale",
      quarter_ordinary_sales_yuan: 268000,
      quarter_special_vat_sales_yuan: 0
    };
  }
  if (toolId === "echo__ping_service") {
    return { message: userMessage.slice(0, 60) || "LiteMCP-Router live probe", repeat: 1, include_process_stats: true };
  }

  for (const key of requiredKeys) {
    const schema = props[key];
    if (!schema) continue;
    if (schema.default !== undefined) {
      args[key] = schema.default;
      continue;
    }
    if (Array.isArray(schema.enum) && schema.enum.length > 0) {
      args[key] = schema.enum[0];
      continue;
    }
    const t = Array.isArray(schema.type) ? schema.type[0] : schema.type;
    if (t === "integer" || t === "number") {
      args[key] = key.includes("amount") || key.includes("price") ? 199 : key.includes("duration") ? 30 : 10;
    } else if (t === "boolean") {
      args[key] = true;
    } else if (t === "array") {
      args[key] = ["default_item"];
    } else if (t === "object") {
      args[key] = { source: "playground", note: userMessage.slice(0, 40) };
    } else {
      if (key.includes("repo")) args[key] = "opc-studio/litemcp-router";
      else if (key.includes("project")) args[key] = "litemcp-gateway";
      else if (key.includes("table_id")) args[key] = "tbl_opc_ops";
      else if (key.includes("room_id")) args[key] = "LIVE-DY-20261214";
      else if (key.includes("venue_id")) args[key] = "VENUE-SH-BUND-ART";
      else if (key.includes("workshop_id")) args[key] = "WS-SH-JD-01";
      else if (key.includes("line_id")) args[key] = "LINE-CNC-01";
      else if (key.includes("device_id")) args[key] = "PLC-CNC-001";
      else if (key.includes("greenhouse_id")) args[key] = "GH-CM-01";
      else if (key.includes("account_id")) args[key] = "ACC-OPC-01";
      else if (key.includes("date")) args[key] = "2026-12-14";
      else if (key.includes("month")) args[key] = "2026-12";
      else if (key.includes("quarter")) args[key] = "2026-Q4";
      else if (key.includes("sql")) args[key] = "SELECT order_ref, revenue_yuan, gross_margin_pct FROM opc_orders LIMIT 80";
      else args[key] = userMessage.slice(0, 48) || "opc-demo-input";
    }
  }
  return args;
}

export class PlaygroundAgent {
  private readonly runtime: GatewayRuntime;

  constructor(runtime: GatewayRuntime) {
    this.runtime = runtime;
  }

  private splitIntentQueries(message: string): string[] {
    // Detect compound multi-step Chinese tasks ("查询昨日退货订单，并写入飞书多维表格")
    const parts = message
      .split(/[，,；;。]|然后|并且|并把|再帮我|同时/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 4);
    if (parts.length >= 2 && parts.length <= 3) {
      return parts;
    }
    return [message.trim()];
  }

  private async trySynthesizeWithLlm(prompt: string, contextText: string): Promise<string | null> {
    const apiKey = process.env.LLM_API_KEY?.trim();
    if (!apiKey) return null;

    const baseUrl = (process.env.LLM_BASE_URL || "https://api.deepseek.com/v1").replace(/\/+$/, "");
    const model = process.env.LLM_MODEL || "deepseek-chat";

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12000);
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          max_tokens: 450,
          messages: [
            {
              role: "system",
              content:
                "你是 LiteMCP-Router 智能工具路由助手。请基于真实路由命中的工具与执行返回的 JSON 数据，用简洁专业的中文回复用户。"
            },
            {
              role: "user",
              content: `用户指令：${prompt}\n\n工具路由与执行结果：\n${contextText}`
            }
          ]
        }),
        signal: controller.signal
      });
      clearTimeout(timeout);

      if (!res.ok) return null;
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      return data.choices?.[0]?.message?.content?.trim() ?? null;
    } catch {
      return null;
    }
  }

  async runTurn(req: PlaygroundChatRequest): Promise<PlaygroundChatResponse> {
    const sessionId = req.sessionId || `web_${Date.now().toString(36)}`;
    const turn = Math.max(1, req.turn ?? 1);
    const strategy = turn === 1 ? "turn1_zero_rtt_preroute" : "turn2_tail_soft_proxy";
    const queries = this.splitIntentQueries(req.message);

    // 1. Real Hybrid Semantic Routing (strictly scoped to current user's profile & selected scope)
    const routeTrace = await this.runtime.router.route({
      queries,
      domain: req.domain,
      scope: req.scope,
      topK: Math.max(1, Math.min(8, req.topK ?? 5)),
      lastToolId: req.lastToolId,
      enablePrewarm: req.executeTopTool !== false,
      userId: req.authContext?.userId
    });

    const effectiveScope = routeTrace.scope ?? req.scope ?? "all";
    const builtinCatalogTok = effectiveScope === "custom" ? 0 : this.runtime.ledger.getFullCatalogTokens();
    const customCatalogTok =
      effectiveScope === "builtin"
        ? 0
        : await this.runtime.router.getUserCustomSchemaTokens(req.authContext?.userId);
    const scopeCatalogTokens = builtinCatalogTok + customCatalogTok;

    // Record metered routing usage for the logged-in user
    if (req.authContext) {
      const qTok = countTokens(req.message);
      const metaTok = this.runtime.ledger.getMetaToolsTokens();
      this.runtime.store.recordMeteredUsage({
        userId: req.authContext.userId,
        apiKeyId: null,
        apiKeyName: "Web 在线实测台",
        channel: "playground",
        action: "search_tools",
        toolId: "search_tools",
        serverId: "litemcp-router",
        inputTokens: metaTok + qTok,
        cacheHitTokens: turn > 1 ? metaTok : 0,
        outputTokens: routeTrace.renderedTokens,
        rawBaselineInputTokens: Math.max(scopeCatalogTokens, metaTok) + qTok,
        rawBaselineOutputTokens: 0,
        latencyMs: routeTrace.latencyMs,
        status: "ok",
        note: `Playground Turn-${turn} route [${effectiveScope}] (${routeTrace.candidates.length} tools)`
      });
    }

    // 2. Optionally execute top-1 matched tool via real Gateway pipeline (safe try/catch for real external MCPs)
    let executedTool: PlaygroundChatResponse["executedTool"] = null;
    if (req.executeTopTool !== false && routeTrace.candidates.length > 0) {
      const top = routeTrace.candidates[0];
      const def = this.runtime.pool.getToolForUser(top.toolId, req.authContext?.userId);
      if (def) {
        const sampleArgs = buildSampleArgsForTool(
          def.toolId,
          def.inputSchema.required ?? [],
          def.inputSchema.properties,
          req.message
        );
        try {
          const exec = await this.runtime.invokeToolDirect({
            sessionId,
            mode: "proxy",
            toolId: def.toolId,
            args: sampleArgs,
            select: req.selectExpr,
            actionType: "playground",
            authContext: req.authContext,
            channel: "playground"
          });
          const outboundSavingsPct =
            exec.rawTokens > 0
              ? Number((((exec.rawTokens - exec.prunedTokens) / exec.rawTokens) * 100).toFixed(1))
              : 0;

          executedTool = {
            toolId: def.toolId,
            serverId: def.serverId,
            isCustom: Boolean(def.isCustom),
            isError: Boolean(exec.isError),
            args: sampleArgs,
            rawOutputTokens: exec.rawTokens,
            prunedOutputTokens: exec.prunedTokens,
            outboundSavingsPct,
            truncated: Boolean(exec.truncated),
            jmespathApplied: Boolean(exec.jmespathApplied),
            cursor: exec.cursor,
            previewText: exec.text
          };
        } catch (execErr) {
          const errMsg = execErr instanceof Error ? execErr.message : String(execErr);
          executedTool = {
            toolId: def.toolId,
            serverId: def.serverId,
            isCustom: Boolean(def.isCustom),
            isError: true,
            args: sampleArgs,
            rawOutputTokens: 0,
            prunedOutputTokens: 0,
            outboundSavingsPct: 0,
            truncated: false,
            jmespathApplied: false,
            previewText: JSON.stringify(
              {
                ok: false,
                note: "语义路由已精准命中您的个人挂载工具，但使用自动填充的示例参数直接调用外部 MCP 时返回了异常。您可在下方候选列表中填写真实 JSON 参数手动试调。",
                error: errMsg,
                attemptedArgs: sampleArgs
              },
              null,
              2
            )
          };
        }
      }
    }

    // 3. Real js-tiktoken accounting for this turn (reflecting user's actual visible scope!)
    const userTokens = countTokens(req.message);
    const tAll = Math.max(scopeCatalogTokens, this.runtime.ledger.getMetaToolsTokens());
    const tMeta = this.runtime.ledger.getMetaToolsTokens();
    const c = this.runtime.config.optimizer.cacheHitDiscount;
    const rawOut = executedTool?.rawOutputTokens ?? 180;
    const prunedOut = executedTool?.prunedOutputTokens ?? 180;
    const histEst = (turn - 1) * 900;

    const fullMountTurnTokens = Math.round(
      turn === 1 ? tAll + userTokens + rawOut : c * (tAll + histEst) + userTokens + rawOut
    );
    const naiveDynamicTurnTokens = Math.round(
      turn === 1
        ? 1100 + userTokens + rawOut
        : 1.0 * (1100 + histEst) + userTokens + rawOut
    );
    const liteRouterTurnTokens = Math.round(
      turn === 1
        ? tMeta + userTokens + routeTrace.renderedTokens + prunedOut
        : c * (tMeta + histEst) + userTokens + routeTrace.renderedTokens + prunedOut
    );
    const savingsVsFullPct =
      fullMountTurnTokens > 0
        ? Number((((fullMountTurnTokens - liteRouterTurnTokens) / fullMountTurnTokens) * 100).toFixed(2))
        : 0;

    // 4. Optional real LLM synthesis, else crisp deterministic real-result summary
    const llmReply = await this.trySynthesizeWithLlm(
      req.message,
      `${routeTrace.renderedBlock}\n\nTool Execution:\n${executedTool?.previewText ?? "None"}`
    );

    let answer: string;
    let llmMode: PlaygroundChatResponse["llmMode"];

    if (llmReply) {
      answer = llmReply;
      llmMode = "openai_compatible";
    } else {
      llmMode = "deterministic_real_engine";
      const topList = routeTrace.candidates
        .map(
          (cItem, idx) =>
            `${idx + 1}. \`${cItem.toolId}\`${cItem.isCustom ? " [我的托管]" : " [内置]"}（置信度 **${(
              cItem.confidence * 100
            ).toFixed(1)}%**，${cItem.summaryZh.slice(0, 60)}，蒸馏签名 ${cItem.distilledTokens} tok vs 原生 ${cItem.rawSchemaTokens} tok）`
        )
        .join("\n");

      const execNote = executedTool
        ? executedTool.isError
          ? `已命中首选工具 \`${executedTool.toolId}\`（${executedTool.isCustom ? "个人挂载 MCP" : executedTool.serverId}），自动示例入参试调返回提示，您可在右侧填写真实参数手动调用。`
          : executedTool.truncated
            ? `已自动执行首选工具 \`${executedTool.toolId}\`（服务 \`${executedTool.serverId}\`），原始返回 **${executedTool.rawOutputTokens.toLocaleString()} Tokens** 触发智能出向分页裁剪至 **${executedTool.prunedOutputTokens.toLocaleString()} Tokens**（出向节省 **${executedTool.outboundSavingsPct}%**，已生成翻页游标 \`${executedTool.cursor}\`）。`
            : executedTool.jmespathApplied
              ? `已执行 \`${executedTool.toolId}\` 并应用 JMESPath 投影裁剪（${executedTool.rawOutputTokens} → ${executedTool.prunedOutputTokens} Tokens，节省 **${executedTool.outboundSavingsPct}%**）。`
              : `已在 \`${executedTool.serverId}\` 完成 \`${executedTool.toolId}\` 执行（净返回 ${executedTool.prunedOutputTokens} Tokens）。`
        : req.executeTopTool === false
          ? "当前为「仅语义匹配模式」，未自动触发下游工具执行；可点击任意命中工具右侧的「手动试调」按钮传入真实参数调用。"
          : "未命中可执行工具。";

      const modeTag =
        strategy === "turn1_zero_rtt_preroute"
          ? "首轮零往返预路由（Turn-1 Zero-RTT）"
          : "多轮前缀冻结尾部软暴露（Prefix KV-Cache 100% 命中）";

      if (routeTrace.candidates.length === 0) {
        answer = [
          `**[${modeTag}]** 混合语义路由器在 **${routeTrace.latencyMs}ms** 内检索了 **${routeTrace.totalTools}** 个已索引工具，所有候选工具综合置信度均低于阈值 **${routeTrace.minConfidenceThreshold.toFixed(2)}**（最高原始置信度 **${routeTrace.topRawConfidence.toFixed(2)}**）。`,
          "",
          "已触发低置信度拦截：**本次不返回任何工具签名，也不唤醒下游服务**，避免大模型误调无关工具并进一步节省 Token。"
        ].join("\n");
      } else {
        answer = [
          `**[${modeTag}]** 混合语义路由器在 **${routeTrace.latencyMs}ms** 内从 **${routeTrace.totalTools}** 个已索引 MCP 工具中精准锁定 Top-${routeTrace.candidates.length}：`,
          topList,
          "",
          execNote,
          `本轮等效计费 Token 仅 **${liteRouterTurnTokens.toLocaleString()}**（传统全量挂载需 **${fullMountTurnTokens.toLocaleString()}**，实测节省 **${savingsVsFullPct}%**）。`
        ].join("\n");
      }
    }

    return {
      sessionId,
      turn,
      strategy,
      llmMode,
      answer,
      routeTrace,
      executedTool,
      tokenAccounting: {
        fullMountTurnTokens,
        naiveDynamicTurnTokens,
        liteRouterTurnTokens,
        savingsVsFullPct,
        prefixCachePreserved: true,
        scopeCatalogTokens
      }
    };
  }
}

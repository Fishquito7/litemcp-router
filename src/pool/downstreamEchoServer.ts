#!/usr/bin/env node
/**
 * Real standalone downstream MCP Server over stdio.
 * Used to verify authentic lazy process spawning (Dormant -> Ready with real PID -> Idle TTL Reap).
 * CRITICAL: Never write non-JSON-RPC data to stdout. All diagnostics go strictly to stderr.
 */
import crypto from "node:crypto";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema
} from "@modelcontextprotocol/sdk/types.js";

const bootTimeMs = Date.now();

const TOOLS = [
  {
    name: "ping_service",
    description:
      "对本地真实子进程 MCP 服务发起健康探活与延迟测量，返回子进程真实 PID、运行时长与系统回显消息。Ping local downstream stdio MCP subprocess and return real PID and echo message.",
    inputSchema: {
      type: "object",
      properties: {
        message: { type: "string", minLength: 1, description: "需要子进程原样回显的测试消息文本" },
        repeat: { type: "integer", minimum: 1, maximum: 5, default: 1, description: "回显重复次数 (1-5)" },
        include_process_stats: { type: "boolean", default: true, description: "是否附带子进程真实 PID 与内存占用" }
      },
      required: ["message"],
      additionalProperties: false
    }
  },
  {
    name: "compute_unit_economics",
    description:
      "在独立本地子进程中精确计算 OPC 超级个体项目的单位经济模型（毛利率、回本周期与年化 ROI）。Compute unit economics metrics inside isolated downstream subprocess.",
    inputSchema: {
      type: "object",
      properties: {
        monthly_revenue_yuan: { type: "number", minimum: 0 },
        variable_cost_yuan: { type: "number", minimum: 0 },
        fixed_cost_yuan: { type: "number", minimum: 0, default: 0 },
        initial_investment_yuan: { type: "number", minimum: 0, default: 10000 }
      },
      required: ["monthly_revenue_yuan", "variable_cost_yuan"],
      additionalProperties: false
    }
  },
  {
    name: "inspect_payload_digest",
    description:
      "在真实本地子进程中对输入的结构化 JSON 载荷执行字段统计、SHA-256 摘要签名与合规脱敏体检。Inspect JSON payload digest and field statistics in real stdio subprocess.",
    inputSchema: {
      type: "object",
      properties: {
        payload: { type: "object" },
        mask_sensitive: { type: "boolean", default: true },
        algorithm: { type: "string", enum: ["sha256", "sha512", "md5"], default: "sha256" }
      },
      required: ["payload"],
      additionalProperties: false
    }
  }
];

function maskSensitiveFields(input: Record<string, unknown>): {
  sanitized: Record<string, unknown>;
  maskedKeys: string[];
} {
  const sensitivePattern = /(phone|mobile|id_card|password|secret|token|api_key|bank)/i;
  const maskedKeys: string[] = [];
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (sensitivePattern.test(key) && typeof value === "string") {
      maskedKeys.push(key);
      sanitized[key] = value.length > 4 ? `${value.slice(0, 2)}***${value.slice(-2)}` : "***";
    } else {
      sanitized[key] = value;
    }
  }
  return { sanitized, maskedKeys };
}

async function main(): Promise<void> {
  const server = new Server(
    { name: "local-echo-mcp", version: "1.0.0" },
    { capabilities: { tools: {} } }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return { tools: TOOLS };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: rawArgs } = request.params;
    const args = (rawArgs ?? {}) as Record<string, unknown>;

    if (name === "ping_service") {
      const message = String(args.message ?? "");
      const repeat = typeof args.repeat === "number" ? Math.max(1, Math.min(5, Math.floor(args.repeat))) : 1;
      const includeStats = args.include_process_stats !== false;
      const mem = process.memoryUsage();
      const result: Record<string, unknown> = {
        ok: true,
        source: "real-stdio-subprocess",
        echo: Array.from({ length: repeat }, () => message).join(" | "),
        pid: process.pid,
        timestamp: new Date().toISOString()
      };
      if (includeStats) {
        result.process_stats = {
          pid: process.pid,
          node_version: process.version,
          uptime_ms: Date.now() - bootTimeMs,
          rss_mb: Number((mem.rss / (1024 * 1024)).toFixed(2)),
          heap_used_mb: Number((mem.heapUsed / (1024 * 1024)).toFixed(2))
        };
      }
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }]
      };
    }

    if (name === "compute_unit_economics") {
      const rev = Number(args.monthly_revenue_yuan ?? 0);
      const variableCost = Number(args.variable_cost_yuan ?? 0);
      const fixedCost = Number(args.fixed_cost_yuan ?? 0);
      const initialInv = Number(args.initial_investment_yuan ?? 10000);
      const grossProfit = rev - variableCost;
      const netProfit = grossProfit - fixedCost;
      const grossMarginPct = rev > 0 ? Number(((grossProfit / rev) * 100).toFixed(2)) : 0;
      const netMarginPct = rev > 0 ? Number(((netProfit / rev) * 100).toFixed(2)) : 0;
      const paybackMonths = netProfit > 0 ? Number((initialInv / netProfit).toFixed(2)) : null;
      const annualizedRoiPct =
        initialInv > 0 ? Number((((netProfit * 12) / initialInv) * 100).toFixed(2)) : null;

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                ok: true,
                source: "real-stdio-subprocess",
                pid: process.pid,
                monthly_revenue_yuan: rev,
                gross_profit_yuan: Number(grossProfit.toFixed(2)),
                net_profit_yuan: Number(netProfit.toFixed(2)),
                gross_margin_pct: grossMarginPct,
                net_margin_pct: netMarginPct,
                payback_months: paybackMonths,
                annualized_roi_pct: annualizedRoiPct
              },
              null,
              2
            )
          }
        ]
      };
    }

    if (name === "inspect_payload_digest") {
      const payload = (args.payload ?? {}) as Record<string, unknown>;
      const maskSensitive = args.mask_sensitive !== false;
      const algo =
        args.algorithm === "sha512" || args.algorithm === "md5" ? args.algorithm : "sha256";
      const canonical = JSON.stringify(payload);
      const digest = crypto.createHash(algo).update(canonical, "utf8").digest("hex");
      const masked = maskSensitive
        ? maskSensitiveFields(payload)
        : { sanitized: payload, maskedKeys: [] };

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                ok: true,
                source: "real-stdio-subprocess",
                pid: process.pid,
                algorithm: algo,
                digest,
                top_level_keys: Object.keys(payload),
                byte_length: Buffer.byteLength(canonical, "utf8"),
                masked_keys: masked.maskedKeys,
                sanitized_preview: masked.sanitized
              },
              null,
              2
            )
          }
        ]
      };
    }

    return {
      isError: true,
      content: [{ type: "text", text: JSON.stringify({ ok: false, error: `Unknown tool: ${name}` }) }]
    };
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write(`[local-echo-mcp] Ready on stdio (pid=${process.pid})\n`);
}

main().catch((err) => {
  process.stderr.write(`[local-echo-mcp] Fatal error: ${err instanceof Error ? err.stack : String(err)}\n`);
  process.exit(1);
});

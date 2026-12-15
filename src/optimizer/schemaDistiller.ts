import type { JsonSchemaProperty, ToolDefinition } from "../types.js";
import { countTokens } from "./tokenLedger.js";

/**
 * Compiles verbose JSON Schema tool definitions (180-350 tokens) into compact
 * TypeScript function signatures (25-50 tokens) — achieving >= 75% schema distillation.
 */
export class SchemaDistiller {
  private readonly signatureCache = new Map<string, string>();
  private readonly l1SummaryCache = new Map<string, string>();

  private compileType(prop: JsonSchemaProperty | undefined, depth: number): string {
    if (!prop) return "unknown";

    if (Array.isArray(prop.enum) && prop.enum.length > 0) {
      const shown = prop.enum.slice(0, 5).map((v) => (typeof v === "string" ? `"${v}"` : String(v)));
      if (prop.enum.length > 5) {
        shown.push("...");
      }
      return shown.join(" | ");
    }

    const typeVal = Array.isArray(prop.type) ? prop.type[0] : prop.type;

    if (typeVal === "integer" || typeVal === "number") return "number";
    if (typeVal === "boolean") return "boolean";
    if (typeVal === "string") return "string";

    if (typeVal === "array") {
      const itemType = this.compileType(prop.items, depth + 1);
      return itemType.includes("|") ? `(${itemType})[]` : `${itemType}[]`;
    }

    if (typeVal === "object") {
      if (depth >= 2 || !prop.properties || Object.keys(prop.properties).length === 0) {
        return "Record<string, unknown>";
      }
      const reqSet = new Set(prop.required ?? []);
      const keys = Object.keys(prop.properties);
      const limitedKeys = keys.slice(0, 4);
      const parts = limitedKeys.map((k) => {
        const sub = prop.properties![k];
        const opt = reqSet.has(k) ? "" : "?";
        return `${k}${opt}: ${this.compileType(sub, depth + 1)}`;
      });
      if (keys.length > 4) {
        parts.push("...");
      }
      return `{ ${parts.join(", ")} }`;
    }

    return "unknown";
  }

  /**
   * Produces a clean, concise L1 summary (strips verbose English boilerplate > 55 chars,
   * prioritizing high-density Chinese summary).
   */
  generateL1Summary(tool: ToolDefinition): string {
    if (!tool.isCustom) {
      const cached = this.l1SummaryCache.get(tool.toolId);
      if (cached) return cached;
    }

    let summary = (tool.summaryZh || tool.description || "").trim();
    summary = summary.replace(/\s+/g, " ");
    // Strip redundant English sentence after Chinese period if Chinese part already exists
    const zhPeriodIdx = summary.indexOf("。");
    if (zhPeriodIdx > 6 && zhPeriodIdx < 64) {
      summary = summary.slice(0, zhPeriodIdx);
    }
    if (summary.length > 54) {
      summary = `${summary.slice(0, 52)}…`;
    }
    if (!tool.isCustom) {
      this.l1SummaryCache.set(tool.toolId, summary);
    }
    return summary;
  }

  /**
   * Compiles a ToolDefinition to a single compact TypeScript function signature:
   * e.g. shop__approve_refund(order_id: string, amount_yuan: number, reason_code: "quality" | "7days" | "damaged", notify_buyer?: boolean)
   */
  distillSignature(tool: ToolDefinition): string {
    if (!tool.isCustom) {
      const cached = this.signatureCache.get(tool.toolId);
      if (cached) return cached;
    }

    const props = tool.inputSchema.properties ?? {};
    const reqSet = new Set(tool.inputSchema.required ?? []);

    // Order required parameters first, then optional parameters (skip verbose boilerplate options if > 5 params)
    const allKeys = Object.keys(props);
    const reqKeys = allKeys.filter((k) => reqSet.has(k));
    const optKeys = allKeys.filter((k) => !reqSet.has(k));

    const paramParts: string[] = [];
    for (const k of reqKeys) {
      paramParts.push(`${k}: ${this.compileType(props[k], 1)}`);
    }

    const maxOpt = Math.max(2, 6 - reqKeys.length);
    for (const k of optKeys.slice(0, maxOpt)) {
      // Collapse standard audit/pagination sub-objects at top-level signature into compact hints
      const prop = props[k];
      if ((k === "context" || k === "pagination" || k === "time_range") && prop?.type === "object") {
        paramParts.push(`${k}?: Record<string, unknown>`);
      } else {
        paramParts.push(`${k}?: ${this.compileType(prop, 1)}`);
      }
    }
    if (optKeys.length > maxOpt) {
      paramParts.push(`/* +${optKeys.length - maxOpt} opts */`);
    }

    const sig = `${tool.toolId}(${paramParts.join(", ")})`;
    if (!tool.isCustom) {
      this.signatureCache.set(tool.toolId, sig);
    }
    return sig;
  }

  /**
   * Formats Top-K routed candidates into the Section 5.1 Tail-Injected TypeScript signature block.
   */
  renderSearchBlock(options: {
    candidates: Array<{
      tool: ToolDefinition;
      score: number;
      tsSignature: string;
    }>;
    totalRegistered: number;
    latencyMs: number;
    backendLabel: string;
    minConfidenceThreshold?: number;
    topRawConfidence?: number;
  }): { text: string; tokens: number } {
    const {
      candidates,
      totalRegistered,
      latencyMs,
      backendLabel,
      minConfidenceThreshold = 0.1,
      topRawConfidence = 0
    } = options;

    if (candidates.length === 0) {
      const lines: string[] = [
        `// Matched 0 tools from ${totalRegistered} registered (${latencyMs.toFixed(1)}ms, ${backendLabel})`,
        `// No matching tools met the minimum confidence threshold (>= ${minConfidenceThreshold.toFixed(2)}; best score: ${topRawConfidence.toFixed(2)}).`,
        "// Next: do NOT fabricate a tool call. If a tool may exist under different terminology, retry search_tools with broader/bilingual keywords or query 'list available tools' to inspect connected MCP servers; otherwise answer directly."
      ];
      const text = lines.join("\n");
      return { text, tokens: countTokens(text) };
    }

    const hasSandbox = candidates.some((c) => c.tool.source === "sandbox");
    const lines: string[] = [
      `// ${candidates.length}/${totalRegistered} (${latencyMs.toFixed(0)}ms):`
    ];

    candidates.forEach((item, idx) => {
      const summary = this.generateL1Summary(item.tool);
      const demoTag = item.tool.source === "sandbox" ? "[demo]" : "";
      lines.push(`[${idx + 1}] ${item.tsSignature}`);
      lines.push(`// ${demoTag}${summary} [${item.tool.serverId},${item.score.toFixed(2)}]`);
    });

    if (hasSandbox) {
      lines.push("// [demo]=测试工具，调用正常返回内容并说明测试性质；call_tool({tool_id,args,select?})");
    } else {
      lines.push("// call_tool({tool_id,args,select?})");
    }
    const text = lines.join("\n");
    return {
      text,
      tokens: countTokens(text)
    };
  }
}

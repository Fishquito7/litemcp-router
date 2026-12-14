import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema
} from "@modelcontextprotocol/sdk/types.js";
import { ArgValidator } from "../optimizer/argValidator.js";
import { PayloadPruner } from "../optimizer/payloadPruner.js";
import { SchemaDistiller } from "../optimizer/schemaDistiller.js";
import {
  countJsonTokens,
  sortKeysDeep,
  TokenLedger,
  toNativeMcpToolSchema
} from "../optimizer/tokenLedger.js";
import { SouthboundProcessPool } from "../pool/processPool.js";
import type { EmbedderInitOptions } from "../router/embedder.js";
import { HybridSemanticRouter } from "../router/hybridRouter.js";
import type { GatewayMode, OpcDomain, RouterConfig } from "../types.js";
import { logger } from "../utils/logger.js";

/**
 * Frozen meta-tools for `proxy` mode (strictly < 300 tokens, deterministic key order).
 * NEVER mutated across turns -> 100% Prefix KV-Cache hit guarantee.
 */
export const PROXY_META_TOOLS = sortKeysDeep([
  {
    name: "search_tools",
    description:
      "Search connected MCP tools by natural language intent queries. Returns compact TypeScript signatures.",
    inputSchema: {
      type: "object",
      properties: {
        queries: {
          type: "array",
          items: { type: "string" },
          description: "1 to 4 task intent queries to batch-search tools"
        },
        domain: {
          type: "string",
          enum: ["dev", "manufacturing", "agriculture", "tourism", "aigc", "ecommerce", "finance"],
          description: "Optional OPC domain filter"
        },
        top_k: {
          type: "integer",
          minimum: 1,
          maximum: 8,
          description: "Max tools returned (default 4)"
        }
      },
      required: ["queries"]
    }
  },
  {
    name: "call_tool",
    description:
      "Execute a discovered tool by tool_id, or paginate a truncated result via cursor. Optional JMESPath select prunes output.",
    inputSchema: {
      type: "object",
      properties: {
        tool_id: {
          type: "string",
          description: "Discovered tool_id, or '__page__' with cursor"
        },
        args: {
          type: "object",
          description: "Tool arguments matching its TypeScript signature"
        },
        select: {
          type: "string",
          description: "Optional JMESPath expression to project large JSON outputs"
        },
        cursor: {
          type: "string",
          description: "Pagination cursor from a truncated response"
        }
      },
      required: ["tool_id"]
    }
  }
]);

/**
 * Meta-tools for `mount` mode (dynamic hard-mount via notifications/tools/list_changed).
 */
export const MOUNT_META_TOOLS = sortKeysDeep([
  {
    name: "mount_tools",
    description:
      "Search and dynamically mount native MCP tools into this session's tools/list (emits notifications/tools/list_changed).",
    inputSchema: {
      type: "object",
      properties: {
        queries: {
          type: "array",
          items: { type: "string" },
          description: "Intent queries to match and mount tools"
        },
        role_pack: {
          type: "string",
          enum: ["dev", "manufacturing", "agriculture", "tourism", "aigc", "ecommerce"],
          description: "Optional OPC role pack ID to mount preset tools"
        },
        top_k: {
          type: "integer",
          minimum: 1,
          maximum: 8,
          description: "Max tools to mount (default 4)"
        }
      }
    }
  },
  {
    name: "unmount_tools",
    description:
      "Remove previously mounted tools from this session's tools/list (emits notifications/tools/list_changed).",
    inputSchema: {
      type: "object",
      properties: {
        tool_ids: {
          type: "array",
          items: { type: "string" },
          description: "Specific tool_ids to unmount"
        },
        clear_all: {
          type: "boolean",
          description: "Set true to clear all mounted business tools"
        }
      }
    }
  }
]);

export interface McpSessionState {
  sessionId: string;
  mode: GatewayMode;
  lastToolId?: string;
  mountedToolIds: Set<string>;
  turnCount: number;
  createdAt: string;
}

export class GatewayRuntime {
  readonly config: RouterConfig;
  readonly pool: SouthboundProcessPool;
  readonly distiller: SchemaDistiller;
  readonly validator: ArgValidator;
  readonly pruner: PayloadPruner;
  readonly ledger: TokenLedger;
  readonly router: HybridSemanticRouter;
  private readonly sessions = new Map<string, McpSessionState>();
  private initialized = false;

  constructor(config: RouterConfig) {
    this.config = config;
    this.pool = new SouthboundProcessPool(config);
    this.distiller = new SchemaDistiller();
    this.validator = new ArgValidator(this.distiller);
    this.pruner = new PayloadPruner({
      maxTokens: config.optimizer.payloadMaxTokens,
      pageSize: config.optimizer.pageSize,
      pageTtlMs: config.optimizer.pageTtlMs
    });
    this.ledger = new TokenLedger(config);
    this.router = new HybridSemanticRouter({
      config,
      distiller: this.distiller,
      ledger: this.ledger,
      pool: this.pool
    });
  }

  async init(options?: EmbedderInitOptions): Promise<void> {
    if (this.initialized) return;
    const allTools = this.pool.getAllTools();
    this.ledger.initializeBaseline(
      allTools,
      (tool) => this.distiller.distillSignature(tool),
      PROXY_META_TOOLS
    );
    await this.router.init(options);
    this.initialized = true;

    logger.info("GatewayRuntime", "LiteMCP-Router engine ready", {
      tools: allTools.length,
      fullCatalogTokens: this.ledger.getFullCatalogTokens(),
      metaToolsTokens: this.ledger.getMetaToolsTokens(),
      embedBackend: this.router.getEmbedBackend()
    });
  }

  getActiveSessionCount(): number {
    return this.sessions.size;
  }

  removeSession(sessionId: string): void {
    this.sessions.delete(sessionId);
  }

  /**
   * Direct programmatic tool invocation shared by MCP sessions and REST/Playground endpoints.
   */
  async invokeToolDirect(params: {
    sessionId: string;
    mode: GatewayMode;
    toolId: string;
    args?: Record<string, unknown>;
    select?: string;
    cursor?: string;
    actionType?: "call_tool" | "native_call" | "playground";
  }): Promise<{
    isError?: boolean;
    text: string;
    rawTokens: number;
    prunedTokens: number;
    savingsRatio: number;
    validationRejected?: boolean;
    truncated?: boolean;
    cursor?: string;
    jmespathApplied?: boolean;
    latencyMs: number;
  }> {
    const t0 = performance.now();
    const { sessionId, mode, toolId, select, cursor } = params;
    const args = params.args ?? {};
    const actionType = params.actionType ?? "call_tool";

    // 1. Pagination retrieval path (`__page__` or cursor-only request)
    if (toolId === "__page__" || (!toolId && cursor)) {
      if (!cursor) {
        return {
          isError: true,
          text: JSON.stringify({ ok: false, error: "Missing 'cursor' parameter for pagination." }),
          rawTokens: 16,
          prunedTokens: 16,
          savingsRatio: 0,
          latencyMs: Number((performance.now() - t0).toFixed(2))
        };
      }
      const requestedPage = typeof args.page === "number" ? args.page : 2;
      const pageRes = this.pruner.fetchPage(cursor, requestedPage);
      const latencyMs = Number((performance.now() - t0).toFixed(2));

      this.ledger.recordEvent({
        sessionId,
        mode,
        action: actionType,
        toolId: "__page__",
        rawInputSchemaTokens: 0,
        actualInputSchemaTokens: 0,
        rawOutputTokens: pageRes.rawTokens,
        prunedOutputTokens: pageRes.prunedTokens,
        latencyMs,
        cacheHit: true,
        note: `Fetched page ${pageRes.page ?? requestedPage} via cursor ${cursor}`
      });

      return {
        text: pageRes.text,
        rawTokens: pageRes.rawTokens,
        prunedTokens: pageRes.prunedTokens,
        savingsRatio: pageRes.savingsRatio,
        truncated: pageRes.truncated,
        cursor: pageRes.cursor,
        jmespathApplied: false,
        latencyMs
      };
    }

    // 2. Look up registered tool
    const tool = this.pool.getTool(toolId);
    if (!tool) {
      const msg = `Tool '${toolId}' is not registered. Call search_tools first to discover valid tool_id values.`;
      return {
        isError: true,
        text: msg,
        rawTokens: 20,
        prunedTokens: 20,
        savingsRatio: 0,
        latencyMs: Number((performance.now() - t0).toFixed(2))
      };
    }

    // 3. Local Ajv argument pre-validation BEFORE waking any downstream process (Gate 6!)
    const validation = this.validator.validate(tool, args);
    if (!validation.valid) {
      const latencyMs = Number((performance.now() - t0).toFixed(2));
      const hint = validation.compactHint ?? `Invalid arguments for ${toolId}`;
      this.ledger.recordEvent({
        sessionId,
        mode,
        action: actionType,
        toolId,
        rawInputSchemaTokens: 0,
        actualInputSchemaTokens: 0,
        rawOutputTokens: 0,
        prunedOutputTokens: 0,
        latencyMs,
        cacheHit: true,
        validationRejected: true,
        note: `Ajv intercepted invalid args before waking '${tool.serverId}'`
      });
      return {
        isError: true,
        text: hint,
        rawTokens: 0,
        prunedTokens: 0,
        savingsRatio: 0,
        validationRejected: true,
        latencyMs
      };
    }

    // 4. Execute through SouthboundProcessPool (lazy-waking real stdio/HTTP server if dormant)
    const rawResult = await this.pool.executeTool(toolId, args);

    // 5. Update Markov co-occurrence transition graph for the session
    const session = this.sessions.get(sessionId);
    if (session) {
      this.router.recordToolTransition(session.lastToolId, toolId);
      session.lastToolId = toolId;
      session.turnCount += 1;
    }

    // 6. Outbound JMESPath projection + smart pagination pruning
    const pruned = this.pruner.prune(toolId, rawResult, { select });
    const latencyMs = Number((performance.now() - t0).toFixed(2));

    this.ledger.recordEvent({
      sessionId,
      mode,
      action: actionType,
      toolId,
      rawInputSchemaTokens: 0,
      actualInputSchemaTokens: 0,
      rawOutputTokens: pruned.rawTokens,
      prunedOutputTokens: pruned.prunedTokens,
      latencyMs,
      cacheHit: mode === "proxy",
      note: pruned.jmespathApplied
        ? `JMESPath select applied (${pruned.rawTokens} -> ${pruned.prunedTokens} tok)`
        : pruned.truncated
          ? `Auto-paginated (${pruned.rawTokens} -> ${pruned.prunedTokens} tok, cursor=${pruned.cursor})`
          : `Executed on ${tool.serverId}`
    });

    return {
      text: pruned.text,
      rawTokens: pruned.rawTokens,
      prunedTokens: pruned.prunedTokens,
      savingsRatio: pruned.savingsRatio,
      truncated: pruned.truncated,
      cursor: pruned.cursor,
      jmespathApplied: pruned.jmespathApplied,
      latencyMs
    };
  }

  /**
   * Instantiates a northbound MCP SDK Server bound to a specific session and exposure mode (`proxy` or `mount`).
   */
  createMcpServer(options: { mode: GatewayMode; sessionId: string }): {
    server: Server;
    session: McpSessionState;
  } {
    const { mode, sessionId } = options;
    const session: McpSessionState = {
      sessionId,
      mode,
      mountedToolIds: new Set<string>(),
      turnCount: 0,
      createdAt: new Date().toISOString()
    };
    this.sessions.set(sessionId, session);

    const server = new Server(
      {
        name: this.config.gateway.name,
        version: this.config.gateway.version
      },
      {
        capabilities: {
          tools: {
            listChanged: mode === "mount"
          }
        }
      }
    );

    // ------------------------------------------------------------------
    // Northbound tools/list handler
    // ------------------------------------------------------------------
    server.setRequestHandler(ListToolsRequestSchema, async () => {
      if (mode === "proxy") {
        // Prefix-Frozen Soft Exposure: ALWAYS returns exact byte-identical 2 meta-tools!
        return { tools: PROXY_META_TOOLS };
      }

      // Dynamic Hard Mount mode: meta tools + lexicographically sorted native mounted tools
      const mountedSorted = Array.from(session.mountedToolIds)
        .sort((a, b) => a.localeCompare(b))
        .map((id) => this.pool.getTool(id))
        .filter((t): t is NonNullable<typeof t> => Boolean(t))
        .map((t) => toNativeMcpToolSchema(t));

      return {
        tools: [...MOUNT_META_TOOLS, ...mountedSorted]
      };
    });

    // ------------------------------------------------------------------
    // Northbound tools/call handler
    // ------------------------------------------------------------------
    server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const toolName = request.params.name;
      const rawArgs = (request.params.arguments ?? {}) as Record<string, unknown>;

      // --- PROXY MODE HANDLERS ---
      if (toolName === "search_tools") {
        const queriesInput = Array.isArray(rawArgs.queries)
          ? rawArgs.queries.map((q) => String(q))
          : typeof rawArgs.query === "string"
            ? [rawArgs.query]
            : [];

        if (queriesInput.length === 0) {
          return {
            isError: true,
            content: [{ type: "text", text: "Parameter 'queries' (string[]) is required and must be non-empty." }]
          };
        }

        const domain =
          typeof rawArgs.domain === "string" && rawArgs.domain.length > 0
            ? (rawArgs.domain as OpcDomain)
            : undefined;
        const topK = typeof rawArgs.top_k === "number" ? rawArgs.top_k : this.config.router.defaultTopK;

        const trace = await this.router.route({
          queries: queriesInput,
          domain,
          topK,
          lastToolId: session.lastToolId,
          enablePrewarm: true
        });

        session.turnCount += 1;
        this.ledger.recordEvent({
          sessionId,
          mode,
          action: "search_tools",
          queries: queriesInput,
          rawInputSchemaTokens: this.ledger.getFullCatalogTokens(),
          actualInputSchemaTokens: this.ledger.getMetaToolsTokens() + trace.renderedTokens,
          rawOutputTokens: 0,
          prunedOutputTokens: trace.renderedTokens,
          latencyMs: trace.latencyMs,
          cacheHit: session.turnCount > 1,
          note: `Matched ${trace.candidates.length}/${trace.totalTools} tools (${trace.embedBackend})`
        });

        return {
          content: [{ type: "text", text: trace.renderedBlock }]
        };
      }

      if (toolName === "call_tool") {
        const toolId = typeof rawArgs.tool_id === "string" ? rawArgs.tool_id : "";
        const callArgs =
          rawArgs.args && typeof rawArgs.args === "object" && !Array.isArray(rawArgs.args)
            ? (rawArgs.args as Record<string, unknown>)
            : {};
        const select = typeof rawArgs.select === "string" ? rawArgs.select : undefined;
        const cursor = typeof rawArgs.cursor === "string" ? rawArgs.cursor : undefined;

        const result = await this.invokeToolDirect({
          sessionId,
          mode,
          toolId,
          args: callArgs,
          select,
          cursor,
          actionType: "call_tool"
        });

        return {
          isError: result.isError,
          content: [{ type: "text", text: result.text }]
        };
      }

      // --- MOUNT MODE HANDLERS ---
      if (mode === "mount" && toolName === "mount_tools") {
        const t0 = performance.now();
        const queriesInput = Array.isArray(rawArgs.queries)
          ? rawArgs.queries.map((q) => String(q))
          : [];
        const rolePackId = typeof rawArgs.role_pack === "string" ? rawArgs.role_pack : undefined;
        const topK = typeof rawArgs.top_k === "number" ? rawArgs.top_k : this.config.router.defaultTopK;

        const newlyMounted: string[] = [];

        if (rolePackId) {
          const pack = this.config.rolePacks.find((p) => p.id === rolePackId);
          if (pack) {
            const packTools = this.pool
              .getAllTools()
              .filter((t) => pack.servers.includes(t.serverId))
              .slice(0, Math.max(topK, 6));
            for (const pt of packTools) {
              if (!session.mountedToolIds.has(pt.toolId)) {
                session.mountedToolIds.add(pt.toolId);
                newlyMounted.push(pt.toolId);
              }
            }
          }
        }

        if (queriesInput.length > 0) {
          const trace = await this.router.route({
            queries: queriesInput,
            topK,
            lastToolId: session.lastToolId,
            enablePrewarm: true
          });
          for (const c of trace.candidates) {
            if (!session.mountedToolIds.has(c.toolId)) {
              session.mountedToolIds.add(c.toolId);
              newlyMounted.push(c.toolId);
            }
          }
        }

        const mountedSchemas = Array.from(session.mountedToolIds)
          .sort()
          .map((id) => this.pool.getTool(id))
          .filter((t): t is NonNullable<typeof t> => Boolean(t))
          .map((t) => toNativeMcpToolSchema(t));

        const mountedTokens = countJsonTokens([...MOUNT_META_TOOLS, ...mountedSchemas]);
        const latencyMs = Number((performance.now() - t0).toFixed(2));

        this.ledger.recordEvent({
          sessionId,
          mode,
          action: "mount_tools",
          queries: queriesInput,
          rawInputSchemaTokens: this.ledger.getFullCatalogTokens(),
          actualInputSchemaTokens: mountedTokens,
          rawOutputTokens: 0,
          prunedOutputTokens: 45,
          latencyMs,
          cacheHit: false,
          note: `Hard-mounted ${newlyMounted.length} tools (total active: ${session.mountedToolIds.size})`
        });

        // Push official MCP list_changed notification!
        if (newlyMounted.length > 0) {
          await server.sendToolListChanged();
        }

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  ok: true,
                  mode: "mount",
                  newly_mounted: newlyMounted,
                  active_mounted_tools: Array.from(session.mountedToolIds).sort(),
                  list_changed_notified: newlyMounted.length > 0,
                  active_schema_tokens: mountedTokens
                },
                null,
                2
              )
            }
          ]
        };
      }

      if (mode === "mount" && toolName === "unmount_tools") {
        const clearAll = rawArgs.clear_all === true;
        const toolIds = Array.isArray(rawArgs.tool_ids) ? rawArgs.tool_ids.map((s) => String(s)) : [];
        let removed = 0;

        if (clearAll || toolIds.length === 0) {
          removed = session.mountedToolIds.size;
          session.mountedToolIds.clear();
        } else {
          for (const id of toolIds) {
            if (session.mountedToolIds.delete(id)) removed += 1;
          }
        }

        if (removed > 0) {
          await server.sendToolListChanged();
        }

        this.ledger.recordEvent({
          sessionId,
          mode,
          action: "unmount_tools",
          rawInputSchemaTokens: 0,
          actualInputSchemaTokens: countJsonTokens(MOUNT_META_TOOLS),
          rawOutputTokens: 0,
          prunedOutputTokens: 30,
          latencyMs: 0.5,
          cacheHit: false,
          note: `Unmounted ${removed} tools (remaining: ${session.mountedToolIds.size})`
        });

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  ok: true,
                  removed_count: removed,
                  active_mounted_tools: Array.from(session.mountedToolIds).sort(),
                  list_changed_notified: removed > 0
                },
                null,
                2
              )
            }
          ]
        };
      }

      // --- DIRECT NATIVE TOOL EXECUTION IN MOUNT MODE ---
      if (mode === "mount" && this.pool.getTool(toolName)) {
        const result = await this.invokeToolDirect({
          sessionId,
          mode,
          toolId: toolName,
          args: rawArgs,
          actionType: "native_call"
        });
        return {
          isError: result.isError,
          content: [{ type: "text", text: result.text }]
        };
      }

      return {
        isError: true,
        content: [{ type: "text", text: `Unknown tool '${toolName}' for gateway mode '${mode}'.` }]
      };
    });

    return { server, session };
  }

  async shutdown(): Promise<void> {
    await this.pool.shutdownAll();
  }
}

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema
} from "@modelcontextprotocol/sdk/types.js";
import { OAuthManager } from "../auth/oauthManager.js";
import { PlatformStore } from "../billing/platformStore.js";
import { ArgValidator } from "../optimizer/argValidator.js";
import { PayloadPruner } from "../optimizer/payloadPruner.js";
import { SchemaDistiller } from "../optimizer/schemaDistiller.js";
import {
  countJsonTokens,
  countTokens,
  sortKeysDeep,
  TokenLedger
} from "../optimizer/tokenLedger.js";
import { SouthboundProcessPool } from "../pool/processPool.js";
import { ProfileManager } from "../profile/profileManager.js";
import type { EmbedderInitOptions } from "../router/embedder.js";
import { HybridSemanticRouter } from "../router/hybridRouter.js";
import type { GatewayMode, OpcDomain, RouterConfig } from "../types.js";
import { logger } from "../utils/logger.js";

/**
 * Frozen meta-tools for Prefix-Frozen Soft Exposure (strictly < 300 tokens, deterministic key order).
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
          description: "Optional category domain filter"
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

export interface RequestAuthContext {
  userId: string;
  username: string;
  apiKeyId: string | null;
  apiKeyName: string;
}

export interface McpSessionState {
  sessionId: string;
  mode: GatewayMode;
  authContext?: RequestAuthContext;
  lastToolId?: string;
  turnCount: number;
  createdAt: string;
}

export class GatewayRuntime {
  readonly config: RouterConfig;
  readonly store: PlatformStore;
  readonly profiles: ProfileManager;
  readonly oauth: OAuthManager;
  readonly pool: SouthboundProcessPool;
  readonly distiller: SchemaDistiller;
  readonly validator: ArgValidator;
  readonly pruner: PayloadPruner;
  readonly ledger: TokenLedger;
  readonly router: HybridSemanticRouter;
  private readonly sessions = new Map<string, McpSessionState>();
  private initialized = false;

  constructor(
    config: RouterConfig,
    options?: { storePath?: string; profilesRoot?: string; store?: PlatformStore }
  ) {
    this.config = config;
    this.store = options?.store ?? new PlatformStore({ storePath: options?.storePath });
    this.profiles = new ProfileManager({ profilesRoot: options?.profilesRoot });
    this.oauth = new OAuthManager();
    this.pool = new SouthboundProcessPool(config, {
      store: this.store,
      oauth: this.oauth,
      profileManager: this.profiles
    });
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
    await this.pool.introspectUncachedRealServers();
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

  private assertBillingEligible(authContext?: RequestAuthContext): string | null {
    if (!authContext) return null;
    const user = this.store.getUserById(authContext.userId);
    if (!user) return "Account not found.";
    if (user.status !== "active") return "Account has been suspended by administrator.";
    if (!this.store.isUserSubscriptionActive(authContext.userId)) {
      return "Subscription expired. Please renew Starter (¥7.9/mo, ≤50 tools) or Pro (¥16.6/mo, >50 tools).";
    }
    return null;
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
    actionType?: "call_tool" | "playground";
    authContext?: RequestAuthContext;
    channel?: "mcp_http" | "playground" | "api_tool_call";
  }): Promise<{
    isError?: boolean;
    text: string;
    rawTokens: number;
    prunedTokens: number;
    savingsRatio: number;
    costYuan: number;
    savedYuan: number;
    validationRejected?: boolean;
    truncated?: boolean;
    cursor?: string;
    jmespathApplied?: boolean;
    latencyMs: number;
  }> {
    const t0 = performance.now();
    const { sessionId, mode, toolId, select, cursor, authContext } = params;
    const args = params.args ?? {};
    const actionType = params.actionType ?? "call_tool";
    const channel = params.channel ?? (actionType === "playground" ? "playground" : "api_tool_call");

    // 0. Check account balance & active status before metered execution
    const blockReason = this.assertBillingEligible(authContext);
    if (blockReason) {
      return {
        isError: true,
        text: JSON.stringify({ ok: false, error: blockReason }),
        rawTokens: 0,
        prunedTokens: 0,
        savingsRatio: 0,
        costYuan: 0,
        savedYuan: 0,
        latencyMs: Number((performance.now() - t0).toFixed(2))
      };
    }

    // 1. Pagination retrieval path (`__page__` or cursor-only request)
    if (toolId === "__page__" || (!toolId && cursor)) {
      if (!cursor) {
        return {
          isError: true,
          text: JSON.stringify({ ok: false, error: "Missing 'cursor' parameter for pagination." }),
          rawTokens: 16,
          prunedTokens: 16,
          savingsRatio: 0,
          costYuan: 0,
          savedYuan: 0,
          latencyMs: Number((performance.now() - t0).toFixed(2))
        };
      }
      const requestedPage = typeof args.page === "number" ? args.page : 2;
      const pageRes = this.pruner.fetchPage(cursor, requestedPage);
      const latencyMs = Number((performance.now() - t0).toFixed(2));
      const argTokens = countJsonTokens(args);

      const metered = authContext
        ? this.store.recordMeteredUsage({
            userId: authContext.userId,
            apiKeyId: authContext.apiKeyId,
            apiKeyName: authContext.apiKeyName,
            channel,
            action: "call_tool",
            toolId: "__page__",
            serverId: "litemcp-paginator",
            inputTokens: argTokens,
            cacheHitTokens: 0,
            outputTokens: pageRes.prunedTokens,
            rawBaselineInputTokens: argTokens,
            rawBaselineOutputTokens: pageRes.rawTokens,
            latencyMs,
            status: "ok",
            note: `Fetched page ${pageRes.page ?? requestedPage} via cursor ${cursor}`
          })
        : null;

      this.ledger.recordEvent({
        sessionId,
        userId: authContext?.userId,
        username: authContext?.username,
        apiKeyId: authContext?.apiKeyId,
        apiKeyName: authContext?.apiKeyName,
        mode,
        action: actionType,
        toolId: "__page__",
        rawInputSchemaTokens: 0,
        actualInputSchemaTokens: 0,
        rawOutputTokens: pageRes.rawTokens,
        prunedOutputTokens: pageRes.prunedTokens,
        costYuan: metered?.costYuan ?? 0,
        savedYuan: metered?.savedYuan ?? 0,
        latencyMs,
        cacheHit: true,
        note: `Fetched page ${pageRes.page ?? requestedPage} via cursor ${cursor}`
      });

      return {
        text: pageRes.text,
        rawTokens: pageRes.rawTokens,
        prunedTokens: pageRes.prunedTokens,
        savingsRatio: pageRes.savingsRatio,
        costYuan: metered?.costYuan ?? 0,
        savedYuan: metered?.savedYuan ?? 0,
        truncated: pageRes.truncated,
        cursor: pageRes.cursor,
        jmespathApplied: false,
        latencyMs
      };
    }

    // 2. Look up registered tool (strictly scoped to global catalog + current user's custom tools)
    const tool = this.pool.getToolForUser(toolId, authContext?.userId);
    if (!tool) {
      const msg = `Tool '${toolId}' is not registered. Call search_tools first to discover valid tool_id values.`;
      return {
        isError: true,
        text: msg,
        rawTokens: 20,
        prunedTokens: 20,
        savingsRatio: 0,
        costYuan: 0,
        savedYuan: 0,
        latencyMs: Number((performance.now() - t0).toFixed(2))
      };
    }

    // 3. Local Ajv argument pre-validation BEFORE waking any downstream process (Gate 6!)
    const validation = this.validator.validate(tool, args);
    if (!validation.valid) {
      const latencyMs = Number((performance.now() - t0).toFixed(2));
      const hint = validation.compactHint ?? `Invalid arguments for ${toolId}`;

      if (authContext) {
        this.store.recordMeteredUsage({
          userId: authContext.userId,
          apiKeyId: authContext.apiKeyId,
          apiKeyName: authContext.apiKeyName,
          channel,
          action: "call_tool",
          toolId,
          serverId: tool.serverId,
          inputTokens: 0,
          cacheHitTokens: 0,
          outputTokens: 0,
          rawBaselineInputTokens: 0,
          rawBaselineOutputTokens: 0,
          latencyMs,
          status: "validation_blocked",
          note: `Ajv intercepted invalid args (¥0.00 free protection)`
        });
      }

      this.ledger.recordEvent({
        sessionId,
        userId: authContext?.userId,
        username: authContext?.username,
        apiKeyId: authContext?.apiKeyId,
        apiKeyName: authContext?.apiKeyName,
        mode,
        action: actionType,
        toolId,
        rawInputSchemaTokens: 0,
        actualInputSchemaTokens: 0,
        rawOutputTokens: 0,
        prunedOutputTokens: 0,
        costYuan: 0,
        savedYuan: 0,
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
        costYuan: 0,
        savedYuan: 0,
        validationRejected: true,
        latencyMs
      };
    }

    // 4. Execute through SouthboundProcessPool (lazy-waking built-in or user-isolated custom MCP server)
    const rawResult = await this.pool.executeToolForUser(toolId, args, authContext?.userId);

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
    const argTokens = countJsonTokens(args) + (select ? countTokens(select) : 0);
    const note = pruned.jmespathApplied
      ? `JMESPath select applied (${pruned.rawTokens} -> ${pruned.prunedTokens} tok)`
      : pruned.truncated
        ? `Auto-paginated (${pruned.rawTokens} -> ${pruned.prunedTokens} tok, cursor=${pruned.cursor})`
        : `Executed on ${tool.serverId}`;

    const metered = authContext
      ? this.store.recordMeteredUsage({
          userId: authContext.userId,
          apiKeyId: authContext.apiKeyId,
          apiKeyName: authContext.apiKeyName,
          channel,
          action: actionType === "playground" ? "playground" : "call_tool",
          toolId,
          serverId: tool.serverId,
          inputTokens: argTokens,
          cacheHitTokens: 0,
          outputTokens: pruned.prunedTokens,
          rawBaselineInputTokens: argTokens,
          rawBaselineOutputTokens: pruned.rawTokens,
          latencyMs,
          status: "ok",
          note
        })
      : null;

    this.ledger.recordEvent({
      sessionId,
      userId: authContext?.userId,
      username: authContext?.username,
      apiKeyId: authContext?.apiKeyId,
      apiKeyName: authContext?.apiKeyName,
      mode,
      action: actionType,
      toolId,
      rawInputSchemaTokens: 0,
      actualInputSchemaTokens: 0,
      rawOutputTokens: pruned.rawTokens,
      prunedOutputTokens: pruned.prunedTokens,
      costYuan: metered?.costYuan ?? 0,
      savedYuan: metered?.savedYuan ?? 0,
      latencyMs,
      cacheHit: mode === "proxy",
      note
    });

    return {
      text: pruned.text,
      rawTokens: pruned.rawTokens,
      prunedTokens: pruned.prunedTokens,
      savingsRatio: pruned.savingsRatio,
      costYuan: metered?.costYuan ?? 0,
      savedYuan: metered?.savedYuan ?? 0,
      truncated: pruned.truncated,
      cursor: pruned.cursor,
      jmespathApplied: pruned.jmespathApplied,
      latencyMs
    };
  }

  /**
   * Instantiates a northbound MCP SDK Server bound to a specific session in Prefix-Frozen Proxy Mode.
   * Always freezes tools/list to 2 static meta-tools (`search_tools`, `call_tool`) -> 100% KV-Cache preservation.
   */
  createMcpServer(options: {
    mode?: GatewayMode;
    sessionId: string;
    authContext?: RequestAuthContext;
  }): {
    server: Server;
    session: McpSessionState;
  } {
    const { sessionId, authContext } = options;
    const mode: GatewayMode = "proxy";
    const session: McpSessionState = {
      sessionId,
      mode,
      authContext,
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
            listChanged: false
          }
        }
      }
    );

    // ------------------------------------------------------------------
    // Northbound tools/list handler (100% Prefix-Frozen Soft Exposure)
    // ------------------------------------------------------------------
    server.setRequestHandler(ListToolsRequestSchema, async () => {
      return { tools: PROXY_META_TOOLS };
    });

    // ------------------------------------------------------------------
    // Northbound tools/call handler
    // ------------------------------------------------------------------
    server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const toolName = request.params.name;
      const rawArgs = (request.params.arguments ?? {}) as Record<string, unknown>;

      if (toolName === "search_tools") {
        const blockReason = this.assertBillingEligible(authContext);
        if (blockReason) {
          return {
            isError: true,
            content: [{ type: "text", text: blockReason }]
          };
        }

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
          enablePrewarm: true,
          userId: authContext?.userId
        });

        session.turnCount += 1;
        const cacheHit = session.turnCount > 1;
        const queryTokens = countTokens(queriesInput.join(" "));
        const metaTokens = this.ledger.getMetaToolsTokens();
        const billedInputTokens = metaTokens + queryTokens;
        const cacheHitTokens = cacheHit ? metaTokens : 0;

        const metered = authContext
          ? this.store.recordMeteredUsage({
              userId: authContext.userId,
              apiKeyId: authContext.apiKeyId,
              apiKeyName: authContext.apiKeyName,
              channel: "mcp_http",
              action: "search_tools",
              toolId: "search_tools",
              serverId: "litemcp-router",
              inputTokens: billedInputTokens,
              cacheHitTokens,
              outputTokens: trace.renderedTokens,
              rawBaselineInputTokens: this.ledger.getFullCatalogTokens() + queryTokens,
              rawBaselineOutputTokens: 0,
              latencyMs: trace.latencyMs,
              status: "ok",
              note: `Matched ${trace.candidates.length}/${trace.totalTools} tools (${trace.embedBackend})`
            })
          : null;

        this.ledger.recordEvent({
          sessionId,
          userId: authContext?.userId,
          username: authContext?.username,
          apiKeyId: authContext?.apiKeyId,
          apiKeyName: authContext?.apiKeyName,
          mode,
          action: "search_tools",
          queries: queriesInput,
          rawInputSchemaTokens: this.ledger.getFullCatalogTokens(),
          actualInputSchemaTokens: metaTokens + trace.renderedTokens,
          rawOutputTokens: 0,
          prunedOutputTokens: trace.renderedTokens,
          costYuan: metered?.costYuan ?? 0,
          savedYuan: metered?.savedYuan ?? 0,
          latencyMs: trace.latencyMs,
          cacheHit,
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
          actionType: "call_tool",
          authContext,
          channel: "mcp_http"
        });

        return {
          isError: result.isError,
          content: [{ type: "text", text: result.text }]
        };
      }

      return {
        isError: true,
        content: [
          {
            type: "text",
            text: `Unknown meta-tool '${toolName}'. Only 'search_tools' and 'call_tool' are exposed at top-level to preserve 100% Prefix KV-Cache.`
          }
        ]
      };
    });

    return { server, session };
  }

  async shutdown(): Promise<void> {
    await this.pool.shutdownAll();
  }
}

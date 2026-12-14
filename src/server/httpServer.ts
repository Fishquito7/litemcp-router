import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import cors from "cors";
import express, { type Response } from "express";
import { AuthService, type AuthenticatedRequest } from "../auth/authService.js";
import { getProjectRoot } from "../config/loadConfig.js";
import { PlaygroundAgent } from "../demo/playgroundAgent.js";
import { toNativeMcpToolSchema } from "../optimizer/tokenLedger.js";
import type { GatewayMode, OpcDomain, RouterConfig } from "../types.js";
import { logger } from "../utils/logger.js";
import { GatewayRuntime } from "./mcpGateway.js";

interface HttpMcpSessionEntry {
  sessionId: string;
  userId: string;
  username: string;
  apiKeyId: string;
  mode: GatewayMode;
  transport: StreamableHTTPServerTransport;
  closeServer: () => Promise<void>;
}

export interface HttpServerHandle {
  app: express.Express;
  httpServer: http.Server;
  runtime: GatewayRuntime;
  auth: AuthService;
  port: number;
  close: () => Promise<void>;
}

export async function createHttpGatewayServer(options: {
  config: RouterConfig;
  port?: number;
  host?: string;
  defaultMode?: GatewayMode;
  runtime?: GatewayRuntime;
  storePath?: string;
}): Promise<HttpServerHandle> {
  const { config } = options;
  const runtime = options.runtime ?? new GatewayRuntime(config, { storePath: options.storePath });
  await runtime.init();

  const auth = new AuthService(runtime.store);
  const playground = new PlaygroundAgent(runtime);
  const app = express();

  // Critical Red Line 2: expose mcp-session-id header for cross-origin MCP Inspector & web clients
  app.use(
    cors({
      origin: true,
      credentials: true,
      allowedHeaders: ["Content-Type", "Authorization", "mcp-session-id", "Last-Event-ID"],
      exposedHeaders: ["mcp-session-id"]
    })
  );
  app.use(express.json({ limit: "4mb" }));

  // =========================================================================
  // 1. Northbound MCP Streamable HTTP Endpoint (/mcp: POST, GET, DELETE)
  //    Protected by Bearer API Key (`Authorization: Bearer sk-lmcp-...`)
  // =========================================================================
  const mcpSessions = new Map<string, HttpMcpSessionEntry>();

  const handleMcpPost = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const mcpAuth = req.mcpAuth!;
      const sessionIdHeader = req.header("mcp-session-id");

      if (sessionIdHeader) {
        const existing = mcpSessions.get(sessionIdHeader);
        if (!existing) {
          res.status(404).json({
            jsonrpc: "2.0",
            error: { code: -32001, message: `Unknown or expired mcp-session-id: ${sessionIdHeader}` },
            id: null
          });
          return;
        }
        // Strict tenant isolation: session must belong to the same user as the Bearer API key
        if (existing.userId !== mcpAuth.user.id) {
          res.status(403).json({
            jsonrpc: "2.0",
            error: { code: -32001, message: "Forbidden: mcp-session-id belongs to another account" },
            id: null
          });
          return;
        }
        await existing.transport.handleRequest(req, res, req.body);
        return;
      }

      // New session initialization
      if (!isInitializeRequest(req.body)) {
        res.status(400).json({
          jsonrpc: "2.0",
          error: { code: -32000, message: "Bad Request: missing mcp-session-id on non-initialize request" },
          id: null
        });
        return;
      }

      const mode: GatewayMode = "proxy";
      const generatedSessionId = crypto.randomUUID();
      const { server } = runtime.createMcpServer({
        mode,
        sessionId: generatedSessionId,
        authContext: {
          userId: mcpAuth.user.id,
          username: mcpAuth.user.username,
          apiKeyId: mcpAuth.apiKey.id,
          apiKeyName: mcpAuth.apiKey.name
        }
      });

      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => generatedSessionId,
        onsessioninitialized: (sid) => {
          mcpSessions.set(sid, {
            sessionId: sid,
            userId: mcpAuth.user.id,
            username: mcpAuth.user.username,
            apiKeyId: mcpAuth.apiKey.id,
            mode,
            transport,
            closeServer: async () => {
              await server.close();
            }
          });
          logger.info("HttpGateway", "MCP Streamable HTTP session initialized", {
            sessionId: sid,
            user: mcpAuth.user.username,
            apiKey: mcpAuth.apiKey.keyPrefix,
            mode
          });
        },
        onsessionclosed: (sid) => {
          mcpSessions.delete(sid);
          runtime.removeSession(sid);
          logger.info("HttpGateway", "MCP Streamable HTTP session closed", { sessionId: sid });
        }
      });

      transport.onclose = () => {
        if (transport.sessionId) {
          mcpSessions.delete(transport.sessionId);
          runtime.removeSession(transport.sessionId);
        }
      };

      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      logger.error("HttpGateway", "POST /mcp error", {
        error: err instanceof Error ? err.message : String(err)
      });
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: { code: -32603, message: "Internal MCP gateway error" },
          id: null
        });
      }
    }
  };

  const handleMcpGet = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const mcpAuth = req.mcpAuth!;
    const sessionIdHeader = req.header("mcp-session-id");
    if (!sessionIdHeader || !mcpSessions.has(sessionIdHeader)) {
      res.status(400).json({
        jsonrpc: "2.0",
        error: { code: -32000, message: "Invalid or missing mcp-session-id for SSE GET /mcp" },
        id: null
      });
      return;
    }
    const entry = mcpSessions.get(sessionIdHeader)!;
    if (entry.userId !== mcpAuth.user.id) {
      res.status(403).json({
        jsonrpc: "2.0",
        error: { code: -32001, message: "Forbidden: mcp-session-id belongs to another account" },
        id: null
      });
      return;
    }
    await entry.transport.handleRequest(req, res);
  };

  const handleMcpDelete = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const mcpAuth = req.mcpAuth!;
    const sessionIdHeader = req.header("mcp-session-id");
    if (!sessionIdHeader || !mcpSessions.has(sessionIdHeader)) {
      res.status(404).json({
        jsonrpc: "2.0",
        error: { code: -32001, message: "Session not found" },
        id: null
      });
      return;
    }
    const entry = mcpSessions.get(sessionIdHeader)!;
    if (entry.userId !== mcpAuth.user.id) {
      res.status(403).json({
        jsonrpc: "2.0",
        error: { code: -32001, message: "Forbidden: mcp-session-id belongs to another account" },
        id: null
      });
      return;
    }
    await entry.transport.handleRequest(req, res);
    mcpSessions.delete(sessionIdHeader);
    runtime.removeSession(sessionIdHeader);
  };

  app.post("/mcp", auth.requireMcpBearerKey, (req, res) => void handleMcpPost(req as AuthenticatedRequest, res));
  app.get("/mcp", auth.requireMcpBearerKey, (req, res) => void handleMcpGet(req as AuthenticatedRequest, res));
  app.delete("/mcp", auth.requireMcpBearerKey, (req, res) => void handleMcpDelete(req as AuthenticatedRequest, res));

  // =========================================================================
  // 2. Public Health, Pricing & Account Authentication APIs
  // =========================================================================
  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      service: config.gateway.name,
      version: config.gateway.version,
      embedBackend: runtime.router.getEmbedBackend(),
      embedModel: runtime.router.getEmbedModelLabel(),
      totalTools: runtime.pool.getAllTools().length,
      inviteCodeRequired: Boolean(process.env.INVITE_CODE?.trim()),
      timestamp: new Date().toISOString()
    });
  });

  app.get("/api/billing/pricing", (_req, res) => {
    res.json({
      pricing: runtime.store.getPricingSchedule(),
      fullCatalogTokens: runtime.ledger.getFullCatalogTokens(),
      metaToolsTokens: runtime.ledger.getMetaToolsTokens(),
      totalToolsRegistered: runtime.pool.getAllTools().length
    });
  });

  app.post("/api/auth/register", (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const requiredInvite = process.env.INVITE_CODE?.trim();
      if (requiredInvite) {
        const provided = typeof body.inviteCode === "string" ? body.inviteCode.trim() : "";
        if (provided !== requiredInvite) {
          res.status(403).json({ ok: false, error: "邀请码不正确，请联系团队管理员获取" });
          return;
        }
      }

      const username = typeof body.username === "string" ? body.username : "";
      const password = typeof body.password === "string" ? body.password : "";
      const email = typeof body.email === "string" ? body.email : undefined;
      const displayName = typeof body.displayName === "string" ? body.displayName : undefined;

      const user = runtime.store.registerUser({ username, password, email, displayName });
      const token = auth.signSessionToken(user);
      res.status(201).json({ ok: true, token, user });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/auth/login", (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const account =
        typeof body.account === "string"
          ? body.account
          : typeof body.username === "string"
            ? body.username
            : "";
      const password = typeof body.password === "string" ? body.password : "";

      if (!account || !password) {
        res.status(400).json({ ok: false, error: "请输入账号和密码" });
        return;
      }

      const user = runtime.store.authenticateUser(account, password);
      if (!user) {
        res.status(401).json({ ok: false, error: "用户名或密码错误" });
        return;
      }
      const token = auth.signSessionToken(user);
      res.json({ ok: true, token, user });
    } catch (err) {
      res.status(403).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // =========================================================================
  // 3. Authenticated User-Isolated APIs (Bearer Session JWT)
  // =========================================================================
  app.get("/api/auth/me", auth.requireUser, (req, res) => {
    const authReq = req as AuthenticatedRequest;
    const freshUser = runtime.store.getUserById(authReq.authUser!.id);
    res.json({ ok: true, user: freshUser });
  });

  app.post("/api/auth/change-password", auth.requireUser, (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const body = (req.body ?? {}) as Record<string, unknown>;
      runtime.store.changePassword(
        authReq.authUser!.id,
        typeof body.oldPassword === "string" ? body.oldPassword : "",
        typeof body.newPassword === "string" ? body.newPassword : ""
      );
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // --- API Keys (Strictly scoped to current user) ---
  app.get("/api/keys", auth.requireUser, (req, res) => {
    const authReq = req as AuthenticatedRequest;
    const keys = runtime.store.listApiKeysForUser(authReq.authUser!.id);
    res.json({ ok: true, keys });
  });

  app.post("/api/keys", auth.requireUser, (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const name = typeof body.name === "string" ? body.name : "";
      const created = runtime.store.createApiKey(authReq.authUser!.id, name);
      res.status(201).json({
        ok: true,
        apiKey: created.apiKey,
        secretKey: created.secretKey
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.delete("/api/keys/:keyId", auth.requireUser, (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const keyId = String(req.params.keyId ?? "");
      const revoked = runtime.store.revokeApiKey(
        keyId,
        authReq.authUser!.id,
        authReq.authUser!.role === "admin"
      );
      res.json({ ok: true, apiKey: revoked });
    } catch (err) {
      res.status(403).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // --- DeepSeek-Style Usage & Billing (Strictly scoped to current user) ---
  app.get("/api/usage/summary", auth.requireUser, (req, res) => {
    const authReq = req as AuthenticatedRequest;
    const month = typeof req.query.month === "string" ? req.query.month : undefined;
    const apiKeyId = typeof req.query.apiKeyId === "string" ? req.query.apiKeyId : "all";

    const report = runtime.store.getUsageSummary({
      userId: authReq.authUser!.id,
      month,
      apiKeyId
    });
    const freshUser = runtime.store.getUserById(authReq.authUser!.id);
    res.json({
      ok: true,
      user: freshUser,
      ...report
    });
  });

  app.get("/api/billing/transactions", auth.requireUser, (req, res) => {
    const authReq = req as AuthenticatedRequest;
    const user = runtime.store.getUserById(authReq.authUser!.id);
    const transactions = runtime.store.getTransactionsForUser(authReq.authUser!.id, 60);
    res.json({
      ok: true,
      user,
      pricing: runtime.store.getPricingSchedule(),
      transactions
    });
  });

  // --- Gateway Overview & Technical Workbench APIs (Isolated per user) ---
  app.get("/api/overview", auth.requireUser, (req, res) => {
    const authReq = req as AuthenticatedRequest;
    const servers = runtime.pool.getAllServerStatuses();
    const summary = runtime.ledger.getSummary();
    const user = runtime.store.getUserById(authReq.authUser!.id);
    const userEvents = runtime.ledger
      .getRecentEvents(100)
      .filter((e) => !e.userId || e.userId === authReq.authUser!.id)
      .slice(0, 20);
    const userSessions = Array.from(mcpSessions.values()).filter(
      (s) => s.userId === authReq.authUser!.id
    ).length;

    res.json({
      user,
      gateway: {
        name: config.gateway.name,
        version: config.gateway.version,
        defaultMode: "proxy",
        publicBaseUrl: config.gateway.publicBaseUrl,
        authRequired: true,
        llmConfigured: Boolean(process.env.LLM_API_KEY?.trim()),
        embedBackend: runtime.router.getEmbedBackend(),
        embedModel: runtime.router.getEmbedModelLabel(),
        activeMcpSessions: userSessions,
        activePageCursors: runtime.pruner.getActiveCacheCount()
      },
      tokens: summary,
      servers: {
        total: servers.length,
        realCount: servers.filter((s) => s.source === "real").length,
        sandboxCount: servers.filter((s) => s.source === "sandbox").length,
        readyCount: servers.filter((s) => s.state === "ready").length,
        dormantCount: servers.filter((s) => s.state === "dormant").length
      },
      recentEvents: userEvents
    });
  });

  app.get("/api/packs", auth.requireUser, (_req, res) => {
    const serverStatuses = runtime.pool.getAllServerStatuses();
    const statusMap = new Map(serverStatuses.map((s) => [s.id, s]));
    const allTools = runtime.pool.getAllTools();

    const packs = runtime.pool.getRolePacks().map((pack) => {
      const packServers = pack.servers
        .map((sid) => statusMap.get(sid))
        .filter((s): s is NonNullable<typeof s> => Boolean(s));
      const toolCount = packServers.reduce((acc, s) => acc + s.toolCount, 0);
      return {
        ...pack,
        toolCount,
        servers: packServers
      };
    });

    res.json({
      totalPacks: packs.length,
      totalServers: serverStatuses.length,
      totalTools: allTools.length,
      packs
    });
  });

  app.get("/api/tools", auth.requireUser, (req, res) => {
    const domain = typeof req.query.domain === "string" ? req.query.domain : "";
    const serverId = typeof req.query.serverId === "string" ? req.query.serverId : "";
    const keyword = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";

    let list = runtime.pool.getAllTools();
    if (domain) list = list.filter((t) => t.domain === domain);
    if (serverId) list = list.filter((t) => t.serverId === serverId);
    if (keyword) {
      list = list.filter(
        (t) =>
          t.toolId.toLowerCase().includes(keyword) ||
          t.summaryZh.toLowerCase().includes(keyword) ||
          t.tagsZh.some((tag) => tag.toLowerCase().includes(keyword))
      );
    }

    res.json({
      total: list.length,
      tools: list.slice(0, 120).map((t) => ({
        toolId: t.toolId,
        serverId: t.serverId,
        domain: t.domain,
        domainZh: t.domainZh,
        summaryZh: t.summaryZh,
        source: t.source,
        returnsLargePayload: Boolean(t.returnsLargePayload),
        tsSignature: runtime.distiller.distillSignature(t),
        rawSchemaTokens: runtime.ledger.getToolRawSchemaTokens(t.toolId),
        distilledTokens: runtime.ledger.getToolDistilledTokens(t.toolId)
      }))
    });
  });

  const handleRouterInspect = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const body = (req.method === "POST" ? req.body : req.query) as Record<string, unknown>;
      let queries: string[] = [];
      if (Array.isArray(body.queries)) {
        queries = body.queries.map((q) => String(q)).filter(Boolean);
      } else if (typeof body.q === "string" && body.q.trim()) {
        queries = [body.q.trim()];
      } else if (typeof body.query === "string" && body.query.trim()) {
        queries = [body.query.trim()];
      } else {
        queries = ["查询昨日退货订单并同步写入飞书多维表格"];
      }

      const domain =
        typeof body.domain === "string" && body.domain.length > 0
          ? (body.domain as OpcDomain)
          : undefined;
      const lastToolId =
        typeof body.lastToolId === "string" && body.lastToolId.length > 0
          ? body.lastToolId
          : undefined;
      const topK =
        typeof body.topK === "number"
          ? body.topK
          : typeof body.top_k === "string"
            ? Number(body.top_k)
            : 5;

      const trace = await runtime.router.route({
        queries,
        domain,
        lastToolId,
        topK: Number.isFinite(topK) ? topK : 5,
        enablePrewarm: false
      });

      const topToolDef = trace.candidates[0]
        ? runtime.pool.getTool(trace.candidates[0].toolId)
        : undefined;

      res.json({
        ...trace,
        markovSuggestions: lastToolId
          ? runtime.router.getMarkovGraph().getTopNextTools(lastToolId, 4)
          : trace.candidates[0]
            ? runtime.router.getMarkovGraph().getTopNextTools(trace.candidates[0].toolId, 4)
            : [],
        topToolSchemaComparison: topToolDef
          ? {
              toolId: topToolDef.toolId,
              rawJsonSchema: JSON.stringify(toNativeMcpToolSchema(topToolDef), null, 2),
              rawSchemaTokens: runtime.ledger.getToolRawSchemaTokens(topToolDef.toolId),
              distilledTsSignature: `${runtime.distiller.distillSignature(topToolDef)}\n// ${runtime.distiller.generateL1Summary(topToolDef)}`,
              distilledTokens: runtime.ledger.getToolDistilledTokens(topToolDef.toolId),
              compressionPct: Number(
                (
                  ((runtime.ledger.getToolRawSchemaTokens(topToolDef.toolId) -
                    runtime.ledger.getToolDistilledTokens(topToolDef.toolId)) /
                    Math.max(1, runtime.ledger.getToolRawSchemaTokens(topToolDef.toolId))) *
                  100
                ).toFixed(1)
              )
            }
          : null
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  };

  app.get("/api/router/inspect", auth.requireUser, (req, res) => void handleRouterInspect(req as AuthenticatedRequest, res));
  app.post("/api/router/inspect", auth.requireUser, (req, res) => void handleRouterInspect(req as AuthenticatedRequest, res));

  const handleBenchmarkCompare = (req: AuthenticatedRequest, res: Response): void => {
    const src = (req.method === "POST" ? req.body : req.query) as Record<string, unknown>;
    const toNum = (v: unknown): number | undefined => {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? n : undefined;
    };
    const report = runtime.ledger.computeThreeWayComparison({
      turns: toNum(src.turns) ?? 20,
      avgRawToolOutputTokens: toNum(src.avgRawToolOutputTokens),
      avgPrunedToolOutputTokens: toNum(src.avgPrunedToolOutputTokens),
      mountedSubsetCount: toNum(src.mountedSubsetCount),
      naiveMutationInterval: toNum(src.naiveMutationInterval)
    });
    res.json(report);
  };

  app.get("/api/benchmark/compare", auth.requireUser, (req, res) => handleBenchmarkCompare(req as AuthenticatedRequest, res));
  app.post("/api/benchmark/compare", auth.requireUser, (req, res) => handleBenchmarkCompare(req as AuthenticatedRequest, res));

  app.post("/api/tools/call", auth.requireUser, async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const toolId = typeof body.tool_id === "string" ? body.tool_id : "";
      const args =
        body.args && typeof body.args === "object" && !Array.isArray(body.args)
          ? (body.args as Record<string, unknown>)
          : {};
      const select = typeof body.select === "string" ? body.select : undefined;
      const cursor = typeof body.cursor === "string" ? body.cursor : undefined;

      const result = await runtime.invokeToolDirect({
        sessionId: `web-inspector-${authReq.authUser!.id}`,
        mode: "proxy",
        toolId,
        args,
        select,
        cursor,
        actionType: "call_tool",
        channel: "api_tool_call",
        authContext: {
          userId: authReq.authUser!.id,
          username: authReq.authUser!.username,
          apiKeyId: null,
          apiKeyName: "Web 控制台直调"
        }
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ isError: true, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/pool/wake/:serverId", auth.requireUser, async (req, res) => {
    const authReq = req as AuthenticatedRequest;
    const serverId = String(req.params.serverId ?? "");
    if (serverId === "local-echo-mcp") {
      try {
        const result = await runtime.invokeToolDirect({
          sessionId: `web-pool-wake-${authReq.authUser!.id}`,
          mode: "proxy",
          toolId: "echo__ping_service",
          args: { message: "Dashboard on-demand wake probe", repeat: 1, include_process_stats: true },
          actionType: "call_tool",
          channel: "api_tool_call",
          authContext: {
            userId: authReq.authUser!.id,
            username: authReq.authUser!.username,
            apiKeyId: null,
            apiKeyName: "Web 工具池探活"
          }
        });
        res.json({ ok: true, server: runtime.pool.getServerStatus(serverId), result });
        return;
      } catch (err) {
        res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
        return;
      }
    }
    res.json({ ok: true, server: runtime.pool.getServerStatus(serverId) });
  });

  app.post("/api/pool/reap/:serverId", auth.requireUser, async (req, res) => {
    const serverId = String(req.params.serverId ?? "");
    const reaped = await runtime.pool.reapServer(serverId);
    res.json({ ok: true, reaped, server: runtime.pool.getServerStatus(serverId) });
  });

  app.post("/api/playground/chat", auth.requireUser, async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const message = typeof body.message === "string" ? body.message.trim() : "";
      if (!message) {
        res.status(400).json({ ok: false, error: "message is required" });
        return;
      }
      const response = await playground.runTurn({
        message,
        sessionId: typeof body.sessionId === "string" ? body.sessionId : undefined,
        turn: typeof body.turn === "number" ? body.turn : 1,
        domain: typeof body.domain === "string" && body.domain ? (body.domain as OpcDomain) : undefined,
        lastToolId: typeof body.lastToolId === "string" ? body.lastToolId : undefined,
        selectExpr: typeof body.selectExpr === "string" ? body.selectExpr : undefined,
        authContext: {
          userId: authReq.authUser!.id,
          username: authReq.authUser!.username,
          apiKeyId: null,
          apiKeyName: "Web 在线实测台"
        }
      });
      res.json(response);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Live SSE Telemetry Stream (/api/events) — strictly filtered by user (admin sees all)
  app.get("/api/events", auth.requireUser, (req, res) => {
    const authReq = req as AuthenticatedRequest;
    const currentUser = authReq.authUser!;
    const isAdmin = currentUser.role === "admin";

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    const writeEvent = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    writeEvent("snapshot", {
      tokens: runtime.ledger.getSummary(),
      user: runtime.store.getUserById(currentUser.id)
    });

    const offUsage = runtime.store.onUsage((usageRec) => {
      if (!isAdmin && usageRec.userId !== currentUser.id) {
        return;
      }
      writeEvent("usage", {
        record: usageRec,
        user: runtime.store.getUserById(currentUser.id)
      });
    });

    const offLedger = runtime.ledger.onEvent((evt) => {
      if (!isAdmin && evt.userId && evt.userId !== currentUser.id) {
        return;
      }
      writeEvent("ledger", { event: evt, summary: runtime.ledger.getSummary() });
    });

    const offPool = runtime.pool.onStateChange((snap) => {
      writeEvent("pool", snap);
    });

    const heartbeat = setInterval(() => {
      res.write(": heartbeat\n\n");
    }, 20000);
    heartbeat.unref();

    req.on("close", () => {
      clearInterval(heartbeat);
      offUsage();
      offLedger();
      offPool();
    });
  });

  // =========================================================================
  // 4. Admin-Only Oversight & Team Billing Controls (/api/admin/*)
  // =========================================================================
  app.get("/api/admin/overview", auth.requireUser, auth.requireAdmin, (req, res) => {
    const month = typeof req.query.month === "string" ? req.query.month : undefined;
    const data = runtime.store.getAdminOverview(month);
    res.json({
      ok: true,
      ...data,
      activeMcpSessions: mcpSessions.size
    });
  });

  app.get("/api/admin/users", auth.requireUser, auth.requireAdmin, (_req, res) => {
    res.json({
      ok: true,
      users: runtime.store.listAllUsers()
    });
  });

  app.post("/api/admin/users/:userId/balance", auth.requireUser, auth.requireAdmin, (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const userId = String(req.params.userId ?? "");
      const body = (req.body ?? {}) as Record<string, unknown>;
      const deltaYuan = Number(body.deltaYuan);
      const memo = typeof body.memo === "string" ? body.memo : undefined;
      const updated = runtime.store.adminAdjustBalance({
        userId,
        deltaYuan,
        operator: authReq.authUser!.username,
        memo
      });
      res.json({ ok: true, user: updated });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.patch("/api/admin/users/:userId/status", auth.requireUser, auth.requireAdmin, (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const userId = String(req.params.userId ?? "");
      const body = (req.body ?? {}) as Record<string, unknown>;
      const status = body.status === "suspended" ? "suspended" : "active";
      const updated = runtime.store.adminSetUserStatus(userId, status, authReq.authUser!.id);
      res.json({ ok: true, user: updated });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get("/api/admin/keys", auth.requireUser, auth.requireAdmin, (_req, res) => {
    res.json({
      ok: true,
      keys: runtime.store.listAllApiKeys()
    });
  });

  app.delete("/api/admin/keys/:keyId", auth.requireUser, auth.requireAdmin, (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const keyId = String(req.params.keyId ?? "");
      const revoked = runtime.store.revokeApiKey(keyId, authReq.authUser!.id, true);
      res.json({ ok: true, apiKey: revoked });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get("/api/admin/usage/logs", auth.requireUser, auth.requireAdmin, (req, res) => {
    const userId = typeof req.query.userId === "string" && req.query.userId ? req.query.userId : undefined;
    const toolId = typeof req.query.toolId === "string" && req.query.toolId ? req.query.toolId : undefined;
    const limit = typeof req.query.limit === "string" ? Number(req.query.limit) : 100;
    res.json({
      ok: true,
      logs: runtime.store.getAdminLogs({
        userId,
        toolId,
        limit: Number.isFinite(limit) ? limit : 100
      })
    });
  });

  // =========================================================================
  // 5. Static Frontend Console (dist/public)
  // =========================================================================
  const publicDir = path.join(getProjectRoot(), "dist", "public");
  if (fs.existsSync(publicDir)) {
    app.use(express.static(publicDir));
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api") || req.path.startsWith("/mcp")) {
        next();
        return;
      }
      res.sendFile(path.join(publicDir, "index.html"));
    });
  } else {
    app.get("/", (_req, res) => {
      res.status(200).send(
        `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>LiteMCP-Router</title></head><body style="font-family:sans-serif;background:#f8fafc;color:#0f172a;padding:32px"><h1>LiteMCP-Router Commercial Gateway Running</h1><p>Frontend bundle not built yet. Run <code>npm run build</code>.</p></body></html>`
      );
    });
  }

  const host = options.host ?? process.env.HOST ?? "0.0.0.0";
  const requestedPort = options.port ?? Number(process.env.PORT ?? 3088);

  const httpServer = await new Promise<http.Server>((resolve, reject) => {
    const srv = app.listen(requestedPort, host, () => resolve(srv));
    srv.on("error", reject);
  });

  const addr = httpServer.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : requestedPort;

  logger.info("HttpGateway", "LiteMCP-Router Commercial HTTP + Streamable MCP server listening", {
    host,
    port: actualPort,
    mcpUrl: `http://localhost:${actualPort}/mcp`,
    dashboardUrl: `http://localhost:${actualPort}/`
  });

  return {
    app,
    httpServer,
    runtime,
    auth,
    port: actualPort,
    close: async () => {
      for (const entry of mcpSessions.values()) {
        try {
          await entry.transport.close();
          await entry.closeServer();
        } catch {
          // ignore close errors
        }
      }
      mcpSessions.clear();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      await runtime.shutdown();
    }
  };
}

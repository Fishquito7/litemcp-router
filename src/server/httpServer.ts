import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import cors from "cors";
import express, { type Response } from "express";
import { AuthService, type AuthenticatedRequest } from "../auth/authService.js";
import { OAuthBootstrapError } from "../auth/oauthManager.js";
import { getProjectRoot } from "../config/loadConfig.js";
import { PlaygroundAgent } from "../demo/playgroundAgent.js";
import {
  countJsonTokens,
  countTokens,
  toNativeMcpToolSchema
} from "../optimizer/tokenLedger.js";
import { inspectLocalStdioDirectory } from "../pool/stdioResolver.js";
import { MAX_PROFILE_UPLOAD_BYTES } from "../profile/profileManager.js";
import type {
  CustomServerAuthConfig,
  CustomServerTransport,
  GatewayMode,
  OpcDomain,
  RouteScope,
  RouterConfig,
  SubscriptionPlanId,
  SubscriptionStatus
} from "../types.js";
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
  profilesRoot?: string;
}): Promise<HttpServerHandle> {
  const { config } = options;
  const runtime =
    options.runtime ??
    new GatewayRuntime(config, {
      storePath: options.storePath,
      profilesRoot: options.profilesRoot
    });
  await runtime.init();

  const auth = new AuthService(runtime.store);
  const playground = new PlaygroundAgent(runtime);
  const app = express();

  // Critical Red Line 2: expose mcp-session-id header for cross-origin MCP Inspector & web clients
  app.use(
    cors({
      origin: true,
      credentials: true,
      allowedHeaders: ["Content-Type", "Authorization", "mcp-session-id", "Last-Event-ID", "X-File-Name"],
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
    const uid = authReq.authUser!.id;
    const user = runtime.store.getUserById(uid);
    const transactions = runtime.store.getTransactionsForUser(uid, 60);
    const mountedToolCount = runtime.store.getMountedToolCountForUser(uid);
    res.json({
      ok: true,
      user,
      mountedToolCount,
      storageUsedBytes: runtime.profiles.getStorageUsageBytes(uid),
      storageQuotaBytes: runtime.store.getUserStorageQuotaBytes(uid),
      pricing: runtime.store.getPricingSchedule(),
      transactions
    });
  });

  app.post("/api/billing/subscribe", auth.requireUser, (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const uid = authReq.authUser!.id;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const planId: SubscriptionPlanId = body.planId === "pro" ? "pro" : "starter";
      const months = typeof body.months === "number" ? body.months : Number(body.months ?? 1);
      const result = runtime.store.subscribeOrSwitchPlan({
        userId: uid,
        planId,
        months: Number.isFinite(months) ? months : 1
      });
      res.json({
        ok: true,
        user: result.user,
        chargeYuan: result.chargeYuan,
        transaction: result.transaction
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // --- Gateway Overview & Technical Workbench APIs (Isolated per user) ---
  app.get("/api/overview", auth.requireUser, async (req, res) => {
    const authReq = req as AuthenticatedRequest;
    const uid = authReq.authUser!.id;
    const servers = runtime.pool.getAllServerStatuses();
    const summary = runtime.ledger.getSummary();
    const user = runtime.store.getUserById(uid);
    const userEvents = runtime.ledger
      .getRecentEvents(100)
      .filter((e) => !e.userId || e.userId === uid)
      .slice(0, 20);
    const userSessions = Array.from(mcpSessions.values()).filter((s) => s.userId === uid).length;

    const userCustomServers = runtime.store.listCustomServersForUser(uid);
    const userCustomToolsCount = userCustomServers
      .filter((s) => s.enabled)
      .reduce((acc, s) => acc + s.toolCount, 0);
    const customSchemaTokens = await runtime.router.getUserCustomSchemaTokens(uid);
    const includeBuiltin = runtime.store.getUserProfileSettings(uid).includeBuiltinTools;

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
      tokens: {
        ...summary,
        totalToolsRegistered: (includeBuiltin ? summary.totalToolsRegistered : 0) + userCustomToolsCount,
        fullCatalogTokens: (includeBuiltin ? summary.fullCatalogTokens : 0) + customSchemaTokens,
        builtinCatalogTokens: summary.fullCatalogTokens,
        customCatalogTokens: customSchemaTokens
      },
      servers: {
        total: servers.length + userCustomServers.length,
        realCount: servers.filter((s) => s.source === "real").length,
        sandboxCount: servers.filter((s) => s.source === "sandbox").length,
        customCount: userCustomServers.length,
        customToolCount: userCustomToolsCount,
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
    const authReq = req as AuthenticatedRequest;
    const domain = typeof req.query.domain === "string" ? req.query.domain : "";
    const serverId = typeof req.query.serverId === "string" ? req.query.serverId : "";
    const keyword = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";

    let list = runtime.pool.getToolsForUser(authReq.authUser!.id);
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
      tools: list.slice(0, 150).map((t) => {
        const tsSignature = runtime.distiller.distillSignature(t);
        const rawSchemaTokens = t.isCustom
          ? countJsonTokens(toNativeMcpToolSchema(t))
          : runtime.ledger.getToolRawSchemaTokens(t.toolId);
        const distilledTokens = t.isCustom
          ? countTokens(tsSignature)
          : runtime.ledger.getToolDistilledTokens(t.toolId);
        return {
          toolId: t.toolId,
          serverId: t.serverId,
          domain: t.domain,
          domainZh: t.domainZh,
          summaryZh: t.summaryZh,
          source: t.source,
          isCustom: Boolean(t.isCustom),
          returnsLargePayload: Boolean(t.returnsLargePayload),
          tsSignature,
          rawSchemaTokens,
          distilledTokens
        };
      })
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
        enablePrewarm: false,
        userId: req.authUser?.id
      });

      const topToolDef = trace.candidates[0]
        ? runtime.pool.getToolForUser(trace.candidates[0].toolId, req.authUser?.id)
        : undefined;

      const topRawTokens = topToolDef
        ? topToolDef.isCustom
          ? countJsonTokens(toNativeMcpToolSchema(topToolDef))
          : runtime.ledger.getToolRawSchemaTokens(topToolDef.toolId)
        : 0;
      const topDistilledTokens = topToolDef
        ? topToolDef.isCustom
          ? countTokens(runtime.distiller.distillSignature(topToolDef))
          : runtime.ledger.getToolDistilledTokens(topToolDef.toolId)
        : 0;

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
              rawSchemaTokens: topRawTokens,
              distilledTsSignature: `${runtime.distiller.distillSignature(topToolDef)}\n// ${runtime.distiller.generateL1Summary(topToolDef)}`,
              distilledTokens: topDistilledTokens,
              compressionPct: Number(
                (((topRawTokens - topDistilledTokens) / Math.max(1, topRawTokens)) * 100).toFixed(1)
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
      const scope: RouteScope | undefined =
        body.scope === "custom" || body.scope === "builtin" || body.scope === "all"
          ? body.scope
          : undefined;
      const topK = typeof body.topK === "number" ? body.topK : undefined;
      const executeTopTool = typeof body.executeTopTool === "boolean" ? body.executeTopTool : true;

      const response = await playground.runTurn({
        message,
        sessionId: typeof body.sessionId === "string" ? body.sessionId : undefined,
        turn: typeof body.turn === "number" ? body.turn : 1,
        domain: typeof body.domain === "string" && body.domain ? (body.domain as OpcDomain) : undefined,
        scope,
        topK,
        executeTopTool,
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
      if (snap.ownerUserId && !isAdmin && snap.ownerUserId !== currentUser.id) {
        return;
      }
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
  // 3A. Isolated Per-User Profile & MCP Package Upload System (Linux-ready)
  // =========================================================================

  const buildProfileSummary = (userId: string) => {
    const plat = runtime.profiles.getPlatformInfo();
    const user = runtime.store.getUserById(userId);
    const settings = runtime.store.getUserProfileSettings(userId);
    const quotaBytes = runtime.store.getUserStorageQuotaBytes(userId);
    const usedBytes = runtime.profiles.getStorageUsageBytes(userId);
    const servers = runtime.store.listCustomServersForUser(userId);
    const mountedToolsCount = runtime.store.getMountedToolCountForUser(userId);
    const planId = user?.subscription?.planId ?? "starter";
    const maxMountedTools = user?.subscription ? user.subscription.maxMountedTools : 50;

    const packages = runtime.profiles.listPackages(userId).map((pkg) => ({
      ...pkg,
      mountedServerIds: servers.filter((s) => s.packageId === pkg.id).map((s) => s.id)
    }));

    return {
      profileId: userId,
      ...plat,
      settings,
      storage: {
        usedBytes,
        quotaBytes,
        packageCount: packages.length
      },
      toolQuota: {
        mountedToolsCount,
        maxMountedTools,
        planId,
        overLimit: maxMountedTools !== null && mountedToolsCount > maxMountedTools
      },
      packages
    };
  };

  app.get("/api/profile", auth.requireUser, (req, res) => {
    const authReq = req as AuthenticatedRequest;
    const uid = authReq.authUser!.id;
    res.json({
      ok: true,
      profile: buildProfileSummary(uid),
      user: runtime.store.getUserById(uid)
    });
  });

  app.patch("/api/profile/settings", auth.requireUser, (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const uid = authReq.authUser!.id;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const updatedUser = runtime.store.updateUserProfileSettings(uid, {
        includeBuiltinTools:
          typeof body.includeBuiltinTools === "boolean" ? body.includeBuiltinTools : undefined
      });
      runtime.router.invalidateUserOverlay(uid);
      res.json({
        ok: true,
        user: updatedUser,
        profile: buildProfileSummary(uid)
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  const isDemoUploadLocked = () =>
    process.env.DEMO_LOCK_UPLOAD === "true" || process.env.DEMO_LOCK_UPLOAD === "1";

  app.post("/api/profile/packages/upload", auth.requireUser, async (req, res) => {
    if (isDemoUploadLocked()) {
      res.status(403).json({
        ok: false,
        error: "当前处于演示阶段，本地 MCP 包上传入口已封禁（仅作演示）。请使用 HTTP MCP 托管接入。"
      });
      return;
    }
    const authReq = req as AuthenticatedRequest;
    const uid = authReq.authUser!.id;
    const rawHeaderName = req.header("x-file-name") || String(req.query.filename || "mcp-package.zip");
    let fileName = rawHeaderName;
    try {
      fileName = decodeURIComponent(rawHeaderName);
    } catch {
      // keep raw header if not URI-encoded
    }

    const declaredLen = Number(req.header("content-length") || 0);
    if (Number.isFinite(declaredLen) && declaredLen > MAX_PROFILE_UPLOAD_BYTES) {
      res.status(413).json({
        ok: false,
        error: `上传文件体积 (${(declaredLen / (1024 * 1024)).toFixed(1)} MB) 超过单文件上限 ${Math.round(
          MAX_PROFILE_UPLOAD_BYTES / (1024 * 1024)
        )} MB。建议打包前剔除 node_modules / .git / .venv，上传后可使用「沙箱安装依赖」。`
      });
      return;
    }

    const dirs = runtime.profiles.ensureUserProfileDirs(uid);
    const tmpUploadPath = path.join(dirs.tmpDir, `upload_${Date.now()}_${crypto.randomBytes(4).toString("hex")}.bin`);

    try {
      // Stream directly to disk (constant low RAM footprint even for 200MB+ zips on 2c2g Linux servers)
      await new Promise<void>((resolve, reject) => {
        const ws = fs.createWriteStream(tmpUploadPath);
        let received = 0;
        let settled = false;

        const fail = (err: Error) => {
          if (settled) return;
          settled = true;
          ws.destroy();
          reject(err);
        };

        req.on("data", (chunk: Buffer) => {
          received += chunk.length;
          if (received > MAX_PROFILE_UPLOAD_BYTES) {
            req.pause();
            fail(
              new Error(
                `上传文件超过单文件上限 ${Math.round(
                  MAX_PROFILE_UPLOAD_BYTES / (1024 * 1024)
                )} MB。建议打包前剔除 node_modules / .git / .venv 后重新上传。`
              )
            );
            return;
          }
          if (!ws.write(chunk)) {
            req.pause();
            ws.once("drain", () => {
              if (!settled) req.resume();
            });
          }
        });

        req.on("aborted", () => fail(new Error("上传连接已中断")));
        req.on("error", (err) => fail(err instanceof Error ? err : new Error(String(err))));
        ws.on("error", (err) => fail(err instanceof Error ? err : new Error(String(err))));

        req.on("end", () => {
          if (settled) return;
          ws.end(() => {
            if (!settled) {
              settled = true;
              resolve();
            }
          });
        });
      });

      const quotaBytes = runtime.store.getUserStorageQuotaBytes(uid);
      const pkg = await runtime.profiles.uploadAndExtractPackage({
        userId: uid,
        originalFileName: fileName,
        filePath: tmpUploadPath,
        quotaBytes
      });
      res.status(201).json({
        ok: true,
        package: { ...pkg, mountedServerIds: [] },
        profile: buildProfileSummary(uid)
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const status = msg.includes("超过单文件上限") ? 413 : 400;
      if (!res.headersSent) {
        res.status(status).json({ ok: false, error: msg });
      }
    } finally {
      try {
        if (fs.existsSync(tmpUploadPath)) fs.unlinkSync(tmpUploadPath);
      } catch {
        // ignore cleanup error
      }
    }
  });

  app.post("/api/profile/packages/:pkgId/install", auth.requireUser, async (req, res) => {
    if (isDemoUploadLocked()) {
      res.status(403).json({
        ok: false,
        error: "当前处于演示阶段，沙箱安装依赖入口已封禁（仅作演示）。请使用 HTTP MCP 托管接入。"
      });
      return;
    }
    try {
      const authReq = req as AuthenticatedRequest;
      const uid = authReq.authUser!.id;
      const pkgId = String(req.params.pkgId ?? "");
      const updatedPkg = await runtime.profiles.installPackageDependencies(uid, pkgId);
      res.json({
        ok: true,
        package: updatedPkg,
        profile: buildProfileSummary(uid)
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/profile/packages/:pkgId/mount", auth.requireUser, async (req, res) => {
    if (isDemoUploadLocked()) {
      res.status(403).json({
        ok: false,
        error: "当前处于演示阶段，本地包挂载入口已封禁（仅作演示）。请使用 HTTP MCP 托管接入。"
      });
      return;
    }
    try {
      const authReq = req as AuthenticatedRequest;
      const uid = authReq.authUser!.id;
      const pkgId = String(req.params.pkgId ?? "");
      const pkg = runtime.profiles.getPackage(uid, pkgId);
      if (!pkg) {
        res.status(404).json({ ok: false, error: "未在当前 Profile 中找到该 MCP 包" });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const command =
        typeof body.command === "string" && body.command.trim()
          ? body.command.trim()
          : pkg.suggestedCommand;
      const args = Array.isArray(body.args)
        ? body.args.map((a) => String(a))
        : pkg.suggestedArgs;

      if (!command) {
        res.status(400).json({ ok: false, error: "未能识别启动命令，请手动填写 command 与入口参数" });
        return;
      }

      const created = runtime.store.createCustomServer(uid, {
        name: typeof body.name === "string" && body.name.trim() ? body.name.trim() : pkg.suggestedName,
        slug: typeof body.slug === "string" && body.slug.trim() ? body.slug.trim() : pkg.suggestedSlug,
        description:
          typeof body.description === "string" && body.description.trim()
            ? body.description.trim()
            : `托管于个人 Profile 沙箱的 MCP 包 (${pkg.originalFileName})`,
        domain: typeof body.domain === "string" ? (body.domain as OpcDomain) : "dev",
        transport: "stdio",
        enabled: true,
        command,
        args,
        packageId: pkg.id,
        profileRelativeCwd:
          typeof body.profileRelativeCwd === "string" && body.profileRelativeCwd.trim()
            ? body.profileRelativeCwd.trim()
            : ".",
        env:
          body.env && typeof body.env === "object" && !Array.isArray(body.env)
            ? (body.env as Record<string, string>)
            : undefined,
        idleTtlMs: typeof body.idleTtlMs === "number" ? body.idleTtlMs : 300_000,
        auth:
          body.auth && typeof body.auth === "object"
            ? (body.auth as CustomServerAuthConfig)
            : { type: "none" }
      });

      let syncOk = false;
      let syncError: string | null = null;
      let requiresProUpgrade = false;
      let quotaError: string | null = null;

      if (body.autoSync !== false) {
        try {
          const synced = await runtime.pool.syncUserServer(uid, created.id);
          syncOk = !synced.requiresProUpgrade;
          requiresProUpgrade = Boolean(synced.requiresProUpgrade);
          quotaError = synced.quotaError ?? null;
        } catch (err) {
          syncError = err instanceof Error ? err.message : String(err);
        }
      }

      runtime.router.invalidateUserOverlay(uid);
      if (syncOk) {
        void runtime.router.warmUserOverlay(uid);
      }

      const fresh = runtime.store.getInternalCustomServerById(created.id, uid) ?? created;
      res.status(201).json({
        ok: true,
        server: enrichUserServer(uid, runtime.store.sanitizeCustomServer(fresh)),
        syncOk,
        syncError,
        requiresProUpgrade,
        quotaError,
        profile: buildProfileSummary(uid)
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.delete("/api/profile/packages/:pkgId", auth.requireUser, async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const uid = authReq.authUser!.id;
      const pkgId = String(req.params.pkgId ?? "");
      const pkg = runtime.profiles.getPackage(uid, pkgId);
      if (!pkg) {
        res.status(404).json({ ok: false, error: "未在当前 Profile 中找到该 MCP 包" });
        return;
      }

      // Cleanly unmount any custom servers bound to this package first
      const linked = runtime.store
        .listCustomServersForUser(uid)
        .filter((s) => s.packageId === pkgId);
      for (const srv of linked) {
        await runtime.pool.reapUserServer(uid, srv.id);
        runtime.store.deleteCustomServer(srv.id, uid, false);
      }
      if (linked.length > 0) {
        runtime.router.invalidateUserOverlay(uid);
      }

      runtime.profiles.deletePackage(uid, pkgId);
      res.json({
        ok: true,
        deletedId: pkgId,
        unmountedServerCount: linked.length,
        profile: buildProfileSummary(uid)
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // =========================================================================
  // 3B. User-Isolated Custom MCP Server Hosting (stdio & http, Bearer & OAuth)
  // =========================================================================

  const enrichUserServer = (userId: string, srv: ReturnType<typeof runtime.store.sanitizeCustomServer>) => ({
    ...srv,
    ...runtime.pool.getUserServerRuntime(userId, srv.id)
  });

  const resolvePublicOrigin = (req: express.Request): string => {
    const proto = (req.header("x-forwarded-proto") || req.protocol || "http").split(",")[0].trim();
    const hostHeader = req.header("x-forwarded-host") || req.header("host");
    if (hostHeader) return `${proto}://${hostHeader}`;
    return config.gateway.publicBaseUrl.replace(/\/+$/, "");
  };

  app.get("/api/servers", auth.requireUser, (req, res) => {
    const authReq = req as AuthenticatedRequest;
    const uid = authReq.authUser!.id;
    const servers = runtime.store.listCustomServersForUser(uid).map((s) => enrichUserServer(uid, s));
    res.json({ ok: true, servers });
  });

  app.post("/api/servers/stdio/inspect-dir", auth.requireUser, (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const allowHostPaths =
        authReq.authUser?.role === "admin" ||
        process.env.ALLOW_HOST_STDIO_PATHS === "true" ||
        process.env.ALLOW_HOST_STDIO_PATHS === "1";
      if (!allowHostPaths) {
        res.status(403).json({
          ok: false,
          error: "普通用户禁止扫描宿主机本地目录，请使用「上传 MCP 包到个人 Profile」进行隔离托管"
        });
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      const dirPath = typeof body.dirPath === "string" ? body.dirPath.trim() : "";
      if (!dirPath) {
        res.status(400).json({ ok: false, error: "请输入本地 MCP 目录路径" });
        return;
      }
      const inspected = inspectLocalStdioDirectory(dirPath);
      res.json({ ok: true, inspected });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/servers/oauth/discover", auth.requireUser, async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const url = typeof body.url === "string" ? body.url.trim() : "";
      if (!url) {
        res.status(400).json({ ok: false, error: "请先填写 HTTP MCP 端点 URL" });
        return;
      }
      const metadata = await runtime.oauth.discoverMetadata(url);
      res.json({ ok: true, metadata });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/servers", auth.requireUser, async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const uid = authReq.authUser!.id;
      const body = (req.body ?? {}) as Record<string, unknown>;

      const created = runtime.store.createCustomServer(uid, {
        name: typeof body.name === "string" ? body.name : "",
        slug: typeof body.slug === "string" ? body.slug : undefined,
        description: typeof body.description === "string" ? body.description : undefined,
        domain: typeof body.domain === "string" ? (body.domain as OpcDomain) : undefined,
        transport: body.transport === "http" ? "http" : ("stdio" as CustomServerTransport),
        enabled: body.enabled !== false,
        command: typeof body.command === "string" ? body.command : undefined,
        args: Array.isArray(body.args) ? body.args.map((a) => String(a)) : undefined,
        cwd: typeof body.cwd === "string" ? body.cwd : undefined,
        env:
          body.env && typeof body.env === "object" && !Array.isArray(body.env)
            ? (body.env as Record<string, string>)
            : undefined,
        idleTtlMs: typeof body.idleTtlMs === "number" ? body.idleTtlMs : undefined,
        packageId: typeof body.packageId === "string" ? body.packageId : undefined,
        profileRelativeCwd:
          typeof body.profileRelativeCwd === "string" ? body.profileRelativeCwd : undefined,
        url: typeof body.url === "string" ? body.url : undefined,
        httpProtocol: body.httpProtocol === "sse" ? "sse" : "streamable-http",
        headers:
          body.headers && typeof body.headers === "object" && !Array.isArray(body.headers)
            ? (body.headers as Record<string, string>)
            : undefined,
        auth:
          body.auth && typeof body.auth === "object"
            ? (body.auth as CustomServerAuthConfig)
            : { type: "none" }
      });

      let syncOk = false;
      let syncError: string | null = null;
      let requiresProUpgrade = false;
      let quotaError: string | null = null;
      let oauthAuthorizeUrl: string | null = null;
      let oauthAutoRegistered = false;
      let oauthError: string | null = null;
      let oauthErrorCode: string | null = null;
      let oauthDetected = false;

      const isInteractiveOAuth =
        created.auth.type === "oauth" && created.auth.oauth?.grantType === "authorization_code";

      if (isInteractiveOAuth && body.autoAuthorize !== false) {
        try {
          const defaultRedirectUri = `${resolvePublicOrigin(req)}/api/oauth/callback`;
          const boot = await runtime.oauth.bootstrapAndStartAuthorizationFlow({
            userId: uid,
            server: created,
            defaultRedirectUri,
            persistOAuthPatch: (patch) =>
              runtime.store.updateCustomServerOAuthConfig(created.id, uid, patch) ?? created
          });
          oauthAuthorizeUrl = boot.authorizeUrl;
          oauthAutoRegistered = boot.dynamicallyRegistered;
        } catch (err) {
          oauthError = err instanceof Error ? err.message : String(err);
          if (err instanceof OAuthBootstrapError) {
            oauthErrorCode = err.code;
          }
          runtime.store.updateCustomServerSyncResult(created.id, uid, { lastError: oauthError });
        }
      } else if (body.autoSync !== false) {
        try {
          const synced = await runtime.pool.syncUserServer(uid, created.id);
          syncOk = !synced.requiresProUpgrade;
          requiresProUpgrade = Boolean(synced.requiresProUpgrade);
          quotaError = synced.quotaError ?? null;
        } catch (err) {
          syncError = err instanceof Error ? err.message : String(err);
          // If an unauthenticated HTTP server rejects with 401/Unauthorized, probe whether it supports OAuth 2.1!
          if (created.transport === "http" && created.auth.type === "none" && created.url) {
            try {
              await runtime.oauth.discoverMetadata(created.url);
              oauthDetected = true;
            } catch {
              // not OAuth
            }
          }
        }
      }

      runtime.router.invalidateUserOverlay(uid);
      if (syncOk) {
        void runtime.router.warmUserOverlay(uid);
      }
      const fresh = runtime.store.getInternalCustomServerById(created.id, uid) ?? created;
      res.status(201).json({
        ok: true,
        server: enrichUserServer(uid, runtime.store.sanitizeCustomServer(fresh)),
        syncOk,
        syncError,
        requiresProUpgrade,
        quotaError,
        oauthAuthorizeUrl,
        oauthAutoRegistered,
        oauthError,
        oauthErrorCode,
        oauthDetected
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.patch("/api/servers/:serverId", auth.requireUser, async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const uid = authReq.authUser!.id;
      const serverId = String(req.params.serverId ?? "");
      const body = (req.body ?? {}) as Record<string, unknown>;

      const updated = runtime.store.updateCustomServer(serverId, uid, {
        name: typeof body.name === "string" ? body.name : undefined,
        description: typeof body.description === "string" ? body.description : undefined,
        domain: typeof body.domain === "string" ? (body.domain as OpcDomain) : undefined,
        enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
        command: typeof body.command === "string" ? body.command : undefined,
        args: Array.isArray(body.args) ? body.args.map((a) => String(a)) : undefined,
        cwd: typeof body.cwd === "string" ? body.cwd : undefined,
        env:
          body.env && typeof body.env === "object" && !Array.isArray(body.env)
            ? (body.env as Record<string, string>)
            : undefined,
        idleTtlMs: typeof body.idleTtlMs === "number" ? body.idleTtlMs : undefined,
        packageId: typeof body.packageId === "string" ? body.packageId : undefined,
        profileRelativeCwd:
          typeof body.profileRelativeCwd === "string" ? body.profileRelativeCwd : undefined,
        url: typeof body.url === "string" ? body.url : undefined,
        httpProtocol:
          body.httpProtocol === "sse"
            ? "sse"
            : body.httpProtocol === "streamable-http"
              ? "streamable-http"
              : undefined,
        headers:
          body.headers && typeof body.headers === "object" && !Array.isArray(body.headers)
            ? (body.headers as Record<string, string>)
            : undefined,
        auth:
          body.auth && typeof body.auth === "object"
            ? (body.auth as CustomServerAuthConfig)
            : undefined
      });

      await runtime.pool.reapUserServer(uid, serverId);
      runtime.router.invalidateUserOverlay(uid);

      res.json({
        ok: true,
        server: enrichUserServer(uid, runtime.store.sanitizeCustomServer(updated))
      });
    } catch (err) {
      res.status(403).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.delete("/api/servers/:serverId", auth.requireUser, async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const uid = authReq.authUser!.id;
      const isAdmin = authReq.authUser!.role === "admin";
      const serverId = String(req.params.serverId ?? "");
      const removed = runtime.store.deleteCustomServer(serverId, uid, isAdmin);
      await runtime.pool.reapUserServer(removed.ownerUserId, serverId);
      runtime.router.invalidateUserOverlay(removed.ownerUserId);
      res.json({ ok: true, id: serverId });
    } catch (err) {
      res.status(403).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/servers/:serverId/sync", auth.requireUser, async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const uid = authReq.authUser!.id;
      const serverId = String(req.params.serverId ?? "");
      const owned = runtime.store.getInternalCustomServerById(serverId, uid);
      if (!owned) {
        res.status(404).json({ ok: false, error: "未找到对应的自定义 MCP 服务或无权操作" });
        return;
      }
      const synced = await runtime.pool.syncUserServer(uid, serverId);
      runtime.router.invalidateUserOverlay(uid);
      if (!synced.requiresProUpgrade) {
        void runtime.router.warmUserOverlay(uid);
      }
      res.json({
        ok: true,
        discoveredToolsCount: synced.discoveredTools.length,
        wakeLatencyMs: synced.wakeLatencyMs,
        requiresProUpgrade: Boolean(synced.requiresProUpgrade),
        quotaError: synced.quotaError ?? null,
        server: enrichUserServer(uid, runtime.store.sanitizeCustomServer(synced.server))
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/servers/:serverId/reap", auth.requireUser, async (req, res) => {
    const authReq = req as AuthenticatedRequest;
    const uid = authReq.authUser!.id;
    const serverId = String(req.params.serverId ?? "");
    const owned = runtime.store.getInternalCustomServerById(serverId, uid);
    if (!owned) {
      res.status(404).json({ ok: false, error: "未找到对应的自定义 MCP 服务或无权操作" });
      return;
    }
    const reaped = await runtime.pool.reapUserServer(uid, serverId);
    res.json({
      ok: true,
      reaped,
      server: enrichUserServer(uid, runtime.store.sanitizeCustomServer(owned))
    });
  });

  app.post("/api/servers/:serverId/oauth/start", auth.requireUser, async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const uid = authReq.authUser!.id;
      const serverId = String(req.params.serverId ?? "");
      let server = runtime.store.getInternalCustomServerById(serverId, uid);
      if (!server) {
        res.status(404).json({ ok: false, error: "未找到对应的自定义 MCP 服务或无权操作" });
        return;
      }

      // Allow seamless upgrade from auth.type === "none" to OAuth when user clicks "Switch to OAuth & Authorize"
      if (server.auth.type !== "oauth" || !server.auth.oauth) {
        if (server.transport === "http" && server.url) {
          server =
            runtime.store.updateCustomServerOAuthConfig(serverId, uid, {
              grantType: "authorization_code"
            }) ?? server;
        } else {
          res.status(400).json({ ok: false, error: "该服务未启用 OAuth 鉴权模式" });
          return;
        }
      }

      if (server.auth.oauth!.grantType === "client_credentials") {
        const bundle = await runtime.oauth.fetchClientCredentialsToken(server.auth.oauth!);
        const updated = runtime.store.updateCustomServerOAuthTokens(serverId, uid, bundle) ?? server;
        await runtime.pool.reapUserServer(uid, serverId);
        res.json({
          ok: true,
          mode: "client_credentials",
          server: enrichUserServer(uid, runtime.store.sanitizeCustomServer(updated))
        });
        return;
      }

      const defaultRedirectUri = `${resolvePublicOrigin(req)}/api/oauth/callback`;
      const boot = await runtime.oauth.bootstrapAndStartAuthorizationFlow({
        userId: uid,
        server,
        defaultRedirectUri,
        persistOAuthPatch: (patch) =>
          runtime.store.updateCustomServerOAuthConfig(serverId, uid, patch) ?? server!
      });
      res.json({
        ok: true,
        mode: "authorization_code",
        authorizeUrl: boot.authorizeUrl,
        state: boot.state,
        redirectUri: boot.redirectUri,
        discovered: boot.discovered,
        dynamicallyRegistered: boot.dynamicallyRegistered,
        server: enrichUserServer(uid, runtime.store.sanitizeCustomServer(boot.server))
      });
    } catch (err) {
      const code = err instanceof OAuthBootstrapError ? err.code : undefined;
      const uid = (req as AuthenticatedRequest).authUser!.id;
      const serverId = String(req.params.serverId ?? "");
      const latest = runtime.store.getInternalCustomServerById(serverId, uid);
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        code,
        server: latest ? enrichUserServer(uid, runtime.store.sanitizeCustomServer(latest)) : undefined
      });
    }
  });

  app.post("/api/servers/:serverId/oauth/refresh", auth.requireUser, async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const uid = authReq.authUser!.id;
      const serverId = String(req.params.serverId ?? "");
      const server = runtime.store.getInternalCustomServerById(serverId, uid);
      if (!server || server.auth.type !== "oauth" || !server.auth.oauth) {
        res.status(404).json({ ok: false, error: "未找到 OAuth 托管服务或无权操作" });
        return;
      }
      const bundle =
        server.auth.oauth.grantType === "client_credentials"
          ? await runtime.oauth.fetchClientCredentialsToken(server.auth.oauth)
          : await runtime.oauth.refreshAccessToken(server.auth.oauth);
      const updated = runtime.store.updateCustomServerOAuthTokens(serverId, uid, bundle) ?? server;
      await runtime.pool.reapUserServer(uid, serverId);
      res.json({
        ok: true,
        server: enrichUserServer(uid, runtime.store.sanitizeCustomServer(updated))
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/servers/:serverId/oauth/disconnect", auth.requireUser, async (req, res) => {
    const authReq = req as AuthenticatedRequest;
    const uid = authReq.authUser!.id;
    const serverId = String(req.params.serverId ?? "");
    const updated = runtime.store.updateCustomServerOAuthTokens(serverId, uid, null);
    if (!updated) {
      res.status(404).json({ ok: false, error: "未找到 OAuth 托管服务或无权操作" });
      return;
    }
    await runtime.pool.reapUserServer(uid, serverId);
    res.json({
      ok: true,
      server: enrichUserServer(uid, runtime.store.sanitizeCustomServer(updated))
    });
  });

  // OAuth 2.0 Authorization Code Callback (bound strictly to one-time state -> (userId, serverId))
  app.get("/api/oauth/callback", async (req, res) => {
    const renderCallbackHtml = (ok: boolean, message: string, serverId?: string) => {
      const safeMsg = message.replace(/[<>&"']/g, (ch) =>
        ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" }[ch] ?? ch)
      );
      const payload = JSON.stringify({ type: "litemcp-oauth-callback", ok, message, serverId });
      return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>OAuth 授权结果</title></head>
<body style="font-family:system-ui,sans-serif;background:#f7f8fa;color:#0f172a;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0">
<div style="background:#fff;border:1px solid #e5e7eb;border-radius:16px;padding:28px 32px;max-width:440px;text-align:center;box-shadow:0 4px 16px rgba(15,23,42,0.06)">
<h2 style="margin:0 0 8px;color:${ok ? "#059669" : "#e11d48"}">${ok ? "OAuth 授权成功" : "OAuth 授权失败"}</h2>
<p style="margin:0 0 18px;font-size:13px;color:#475569;line-height:1.6">${safeMsg}</p>
<button onclick="window.close()" style="background:#4d6bfe;color:#fff;border:none;border-radius:10px;padding:8px 18px;font-size:13px;cursor:pointer">关闭窗口并返回控制台</button>
</div>
<script>
try { if (window.opener) { window.opener.postMessage(${payload}, "*"); } } catch (e) {}
${ok ? "setTimeout(function(){ window.close(); }, 1200);" : ""}
</script></body></html>`;
    };

    try {
      const errParam = typeof req.query.error === "string" ? req.query.error : "";
      const errDesc = typeof req.query.error_description === "string" ? req.query.error_description : "";
      if (errParam) {
        res.status(400).send(renderCallbackHtml(false, errDesc || errParam));
        return;
      }

      const code = typeof req.query.code === "string" ? req.query.code : "";
      const state = typeof req.query.state === "string" ? req.query.state : "";
      if (!code || !state) {
        res.status(400).send(renderCallbackHtml(false, "回调缺少 code 或 state 参数"));
        return;
      }

      const flow = runtime.oauth.consumePendingFlow(state);
      if (!flow) {
        res.status(400).send(renderCallbackHtml(false, "OAuth state 无效或已过期，请返回控制台重新发起授权"));
        return;
      }

      const server = runtime.store.getInternalCustomServerById(flow.serverId, flow.userId);
      if (!server) {
        res.status(404).send(renderCallbackHtml(false, "对应的自定义 MCP 服务已不存在"));
        return;
      }

      const bundle = await runtime.oauth.exchangeAuthorizationCode({
        server,
        code,
        codeVerifier: flow.codeVerifier,
        redirectUri: flow.redirectUri,
        resource: flow.resource
      });

      runtime.store.updateCustomServerOAuthTokens(flow.serverId, flow.userId, bundle);
      await runtime.pool.reapUserServer(flow.userId, flow.serverId);

      // Best-effort tool sync immediately after successful OAuth authorization
      let syncNote = "";
      try {
        const synced = await runtime.pool.syncUserServer(flow.userId, flow.serverId);
        runtime.router.invalidateUserOverlay(flow.userId);
        syncNote = `，已自动同步 ${synced.discoveredTools.length} 个工具`;
      } catch {
        syncNote = "，请回到控制台点击「同步工具」拉取工具列表";
      }

      res.status(200).send(
        renderCallbackHtml(true, `服务「${server.name}」已完成 OAuth 令牌绑定${syncNote}。`, flow.serverId)
      );
    } catch (err) {
      res.status(400).send(renderCallbackHtml(false, err instanceof Error ? err.message : String(err)));
    }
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

  app.post("/api/admin/users/:userId/subscription", auth.requireUser, auth.requireAdmin, (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const userId = String(req.params.userId ?? "");
      const body = (req.body ?? {}) as Record<string, unknown>;
      const planId: SubscriptionPlanId = body.planId === "pro" ? "pro" : "starter";
      const status: SubscriptionStatus = body.status === "expired" ? "expired" : "active";
      const days = typeof body.days === "number" ? body.days : Number(body.days ?? 30);
      const memo = typeof body.memo === "string" ? body.memo : undefined;
      const updated = runtime.store.adminSetUserSubscription({
        userId,
        planId,
        status,
        days: Number.isFinite(days) ? days : 30,
        operator: authReq.authUser!.username,
        memo
      });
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

  app.get("/api/admin/servers", auth.requireUser, auth.requireAdmin, (_req, res) => {
    const servers = runtime.store.listAllCustomServersForAdmin().map((s) => ({
      ...s,
      ...runtime.pool.getUserServerRuntime(s.ownerUserId, s.id)
    }));
    res.json({ ok: true, servers });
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

  // Ensure /api/* errors ALWAYS return clean JSON instead of Express default HTML stack traces
  app.use((err: unknown, req: express.Request, res: Response, next: express.NextFunction) => {
    if (!req.path.startsWith("/api") && !req.path.startsWith("/mcp")) {
      next(err);
      return;
    }
    const e = err as { status?: number; statusCode?: number; type?: string; message?: string };
    const status = e?.status || e?.statusCode || (e?.type === "entity.too.large" ? 413 : 500);
    const msg =
      e?.type === "entity.too.large"
        ? "请求体体积超过上限，请缩小文件或剔除 node_modules / .git 后重试"
        : e?.message || "服务器内部错误";
    if (!res.headersSent) {
      res.status(status).json({ ok: false, error: msg });
    }
  });

  const host = options.host ?? process.env.HOST ?? "0.0.0.0";
  const requestedPort = options.port ?? Number(process.env.PORT ?? 3088);

  const httpServer = await new Promise<http.Server>((resolve, reject) => {
    const srv = app.listen(requestedPort, host, () => resolve(srv));
    srv.on("error", reject);
  });

  // Keep Node HTTP keep-alive slightly longer than Nginx upstream keepalive (55-60s)
  // to avoid intermittent UND_ERR_SOCKET resets on reused reverse-proxy sockets.
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 66_000;
  httpServer.requestTimeout = 0;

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

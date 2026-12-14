import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import { getProjectRoot } from "../config/loadConfig.js";
import { PlaygroundAgent } from "../demo/playgroundAgent.js";
import { toNativeMcpToolSchema } from "../optimizer/tokenLedger.js";
import type { GatewayMode, OpcDomain, RouterConfig } from "../types.js";
import { logger } from "../utils/logger.js";
import { GatewayRuntime } from "./mcpGateway.js";

interface HttpMcpSessionEntry {
  sessionId: string;
  mode: GatewayMode;
  transport: StreamableHTTPServerTransport;
  closeServer: () => Promise<void>;
}

export interface HttpServerHandle {
  app: express.Express;
  httpServer: http.Server;
  runtime: GatewayRuntime;
  port: number;
  close: () => Promise<void>;
}

export async function createHttpGatewayServer(options: {
  config: RouterConfig;
  port?: number;
  host?: string;
  defaultMode?: GatewayMode;
  runtime?: GatewayRuntime;
}): Promise<HttpServerHandle> {
  const { config } = options;
  const runtime = options.runtime ?? new GatewayRuntime(config);
  await runtime.init();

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

  // Optional demo auth middleware for /mcp (Header Bearer or URL ?key=...)
  const mcpAuthMiddleware = (req: Request, res: Response, next: NextFunction): void => {
    const requiredKey = process.env.DEMO_API_KEY?.trim();
    if (!requiredKey) {
      next();
      return;
    }
    const authHeader = req.header("authorization") ?? "";
    const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const queryKey = typeof req.query.key === "string" ? req.query.key.trim() : "";
    if (bearer === requiredKey || queryKey === requiredKey) {
      next();
      return;
    }
    res.status(401).json({
      jsonrpc: "2.0",
      error: { code: -32001, message: "Unauthorized: pass ?key=<DEMO_API_KEY> or Authorization: Bearer <token>" },
      id: null
    });
  };

  // =========================================================================
  // 1. Northbound MCP Streamable HTTP Endpoint (/mcp: POST, GET, DELETE)
  // =========================================================================
  const mcpSessions = new Map<string, HttpMcpSessionEntry>();

  const handleMcpPost = async (req: Request, res: Response): Promise<void> => {
    try {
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

      const modeParam = typeof req.query.mode === "string" ? req.query.mode.toLowerCase() : "";
      const mode: GatewayMode =
        modeParam === "mount"
          ? "mount"
          : modeParam === "proxy"
            ? "proxy"
            : options.defaultMode ?? config.gateway.defaultMode;

      const generatedSessionId = crypto.randomUUID();
      const { server } = runtime.createMcpServer({ mode, sessionId: generatedSessionId });

      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => generatedSessionId,
        onsessioninitialized: (sid) => {
          mcpSessions.set(sid, {
            sessionId: sid,
            mode,
            transport,
            closeServer: async () => {
              await server.close();
            }
          });
          logger.info("HttpGateway", "MCP Streamable HTTP session initialized", {
            sessionId: sid,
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

  const handleMcpGet = async (req: Request, res: Response): Promise<void> => {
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
    await entry.transport.handleRequest(req, res);
  };

  const handleMcpDelete = async (req: Request, res: Response): Promise<void> => {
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
    await entry.transport.handleRequest(req, res);
    mcpSessions.delete(sessionIdHeader);
    runtime.removeSession(sessionIdHeader);
  };

  app.post("/mcp", mcpAuthMiddleware, (req, res) => void handleMcpPost(req, res));
  app.get("/mcp", mcpAuthMiddleware, (req, res) => void handleMcpGet(req, res));
  app.delete("/mcp", mcpAuthMiddleware, (req, res) => void handleMcpDelete(req, res));

  // =========================================================================
  // 2. Web Judge Verification Console APIs (/api/*)
  // =========================================================================
  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      service: config.gateway.name,
      version: config.gateway.version,
      embedBackend: runtime.router.getEmbedBackend(),
      embedModel: runtime.router.getEmbedModelLabel(),
      totalTools: runtime.pool.getAllTools().length,
      activeMcpSessions: mcpSessions.size,
      timestamp: new Date().toISOString()
    });
  });

  app.get("/api/overview", (_req, res) => {
    const servers = runtime.pool.getAllServerStatuses();
    const summary = runtime.ledger.getSummary();
    res.json({
      gateway: {
        name: config.gateway.name,
        version: config.gateway.version,
        defaultMode: options.defaultMode ?? config.gateway.defaultMode,
        publicBaseUrl: config.gateway.publicBaseUrl,
        authRequired: Boolean(process.env.DEMO_API_KEY?.trim()),
        llmConfigured: Boolean(process.env.LLM_API_KEY?.trim()),
        embedBackend: runtime.router.getEmbedBackend(),
        embedModel: runtime.router.getEmbedModelLabel(),
        activeMcpSessions: mcpSessions.size,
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
      recentEvents: runtime.ledger.getRecentEvents(20)
    });
  });

  app.get("/api/packs", (_req, res) => {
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

  app.get("/api/tools", (req, res) => {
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

  const handleRouterInspect = async (req: Request, res: Response): Promise<void> => {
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

  app.get("/api/router/inspect", (req, res) => void handleRouterInspect(req, res));
  app.post("/api/router/inspect", (req, res) => void handleRouterInspect(req, res));

  const handleBenchmarkCompare = (req: Request, res: Response): void => {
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

  app.get("/api/benchmark/compare", handleBenchmarkCompare);
  app.post("/api/benchmark/compare", handleBenchmarkCompare);

  app.post("/api/tools/call", async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const toolId = typeof body.tool_id === "string" ? body.tool_id : "";
      const args =
        body.args && typeof body.args === "object" && !Array.isArray(body.args)
          ? (body.args as Record<string, unknown>)
          : {};
      const select = typeof body.select === "string" ? body.select : undefined;
      const cursor = typeof body.cursor === "string" ? body.cursor : undefined;

      const result = await runtime.invokeToolDirect({
        sessionId: "web-inspector",
        mode: "proxy",
        toolId,
        args,
        select,
        cursor,
        actionType: "call_tool"
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ isError: true, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/pool/wake/:serverId", async (req, res) => {
    const { serverId } = req.params;
    if (serverId === "local-echo-mcp") {
      try {
        const result = await runtime.invokeToolDirect({
          sessionId: "web-pool-wake",
          mode: "proxy",
          toolId: "echo__ping_service",
          args: { message: "Judge dashboard on-demand wake probe", repeat: 1, include_process_stats: true },
          actionType: "call_tool"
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

  app.post("/api/pool/reap/:serverId", async (req, res) => {
    const { serverId } = req.params;
    const reaped = await runtime.pool.reapServer(serverId);
    res.json({ ok: true, reaped, server: runtime.pool.getServerStatus(serverId) });
  });

  app.post("/api/playground/chat", async (req, res) => {
    try {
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
        selectExpr: typeof body.selectExpr === "string" ? body.selectExpr : undefined
      });
      res.json(response);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Live SSE Telemetry Stream (/api/events)
  app.get("/api/events", (req, res) => {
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
      servers: runtime.pool.getAllServerStatuses()
    });

    const offLedger = runtime.ledger.onEvent((evt) => {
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
      offLedger();
      offPool();
    });
  });

  // =========================================================================
  // 3. Static Frontend Judge Verification Console (dist/public)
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
        `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>LiteMCP-Router</title></head><body style="font-family:sans-serif;background:#070b14;color:#e2e8f0;padding:32px"><h1>LiteMCP-Router Gateway Running</h1><p>Frontend bundle not built yet. Run <code>npm run build</code> to compile <code>dist/public</code>.</p><p>MCP Streamable HTTP Endpoint: <code>POST/GET/DELETE /mcp</code></p></body></html>`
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

  logger.info("HttpGateway", "LiteMCP-Router HTTP + Streamable MCP server listening", {
    host,
    port: actualPort,
    mcpUrl: `http://localhost:${actualPort}/mcp`,
    dashboardUrl: `http://localhost:${actualPort}/`
  });

  return {
    app,
    httpServer,
    runtime,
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

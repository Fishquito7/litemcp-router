import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { OAuthManager } from "../auth/oauthManager.js";
import type { PlatformStore } from "../billing/platformStore.js";
import { getProjectRoot } from "../config/loadConfig.js";
import type { ProfileManager } from "../profile/profileManager.js";
import type {
  ConfiguredCachedTool,
  ConfiguredDownstreamServer,
  CustomMcpServerRecord,
  JsonSchemaObject,
  RouteScope,
  RouterConfig,
  ServerRuntimeState,
  ServerStatusSnapshot,
  ToolDefinition,
  ToolEffect
} from "../types.js";
import { logger } from "../utils/logger.js";
import { DOMAIN_ZH_MAP, OpcSandboxCatalog } from "./opcSandboxCatalog.js";
import { inspectLocalStdioDirectory, stripOuterQuotes } from "./stdioResolver.js";

interface RealServerHandle {
  config: ConfiguredDownstreamServer;
  state: ServerRuntimeState;
  client: Client | null;
  transport: StdioClientTransport | StreamableHTTPClientTransport | null;
  pid: number | null;
  callCount: number;
  lastActiveMs: number | null;
  idleTtlMs: number;
  wakeLatencyMs: number | null;
  spawningPromise: Promise<void> | null;
  toolPrefix: string;
  toolIds: string[];
}

interface UserServerHandle {
  key: string; // `${ownerUserId}:${serverId}`
  ownerUserId: string;
  serverId: string;
  state: ServerRuntimeState;
  client: Client | null;
  transport: StdioClientTransport | StreamableHTTPClientTransport | SSEClientTransport | null;
  pid: number | null;
  callCount: number;
  lastActiveMs: number | null;
  idleTtlMs: number;
  wakeLatencyMs: number | null;
  spawningPromise: Promise<void> | null;
  authSignature: string;
  tokenExpiresAtMs: number | null;
}

interface SandboxServerStats {
  callCount: number;
  lastActiveMs: number | null;
}

function resolveMcpAnnotationEffect(rawAnnotations: unknown): ToolEffect | undefined {
  if (!rawAnnotations || typeof rawAnnotations !== "object") return undefined;
  const ann = rawAnnotations as { readOnlyHint?: unknown; destructiveHint?: unknown };
  if (ann.readOnlyHint === true) return "read";
  if (ann.destructiveHint === true || ann.readOnlyHint === false) return "change";
  return "unknown";
}

export type PoolStateListener = (snapshot: ServerStatusSnapshot) => void;

export class SouthboundProcessPool {
  private readonly config: RouterConfig;
  private readonly store?: PlatformStore;
  private readonly oauth?: OAuthManager;
  private readonly profileManager?: ProfileManager;
  private readonly sandboxCatalog: OpcSandboxCatalog;
  private readonly realServers = new Map<string, RealServerHandle>();
  private readonly userHandles = new Map<string, UserServerHandle>();
  private readonly sandboxStats = new Map<string, SandboxServerStats>();
  private readonly toolRegistry = new Map<string, ToolDefinition>();
  private readonly listeners = new Set<PoolStateListener>();
  private reaperTimer: NodeJS.Timeout | null = null;

  constructor(
    config: RouterConfig,
    deps?: { store?: PlatformStore; oauth?: OAuthManager; profileManager?: ProfileManager }
  ) {
    this.config = config;
    this.store = deps?.store;
    this.oauth = deps?.oauth;
    this.profileManager = deps?.profileManager;
    this.sandboxCatalog = new OpcSandboxCatalog();
    this.initializeRegistry();
    this.startReaper();
  }

  private initializeRegistry(): void {
    // 1. Load OPC 6-track Sandbox Catalog (18 servers, 212 tools)
    if (this.config.pool.enableSandboxCatalog) {
      for (const srv of this.sandboxCatalog.getServers()) {
        this.sandboxStats.set(srv.id, { callCount: 0, lastActiveMs: null });
      }
      for (const tool of this.sandboxCatalog.getTools()) {
        this.toolRegistry.set(tool.toolId, tool);
      }
    }

    // 2. Register real downstream MCP servers in DORMANT state (0 MB RAM until invoked)
    for (const srvCfg of this.config.servers) {
      if (srvCfg.enabled === false) continue;
      const toolPrefix = this.derivePrefix(srvCfg.id);
      const toolIds: string[] = [];

      for (const cached of srvCfg.cachedTools ?? []) {
        const toolId = `${toolPrefix}__${cached.name}`;
        const def: ToolDefinition = {
          toolId,
          serverId: srvCfg.id,
          originalName: cached.name,
          domain: srvCfg.domain,
          domainZh: DOMAIN_ZH_MAP[srvCfg.domain],
          description: cached.description,
          summaryZh: cached.description.split("。")[0] ?? cached.description,
          tagsZh: cached.tagsZh ?? [srvCfg.id, cached.name],
          inputSchema: cached.inputSchema,
          source: srvCfg.transport,
          effect: cached.effect ?? "unknown"
        };
        this.toolRegistry.set(toolId, def);
        toolIds.push(toolId);
      }

      this.realServers.set(srvCfg.id, {
        config: srvCfg,
        state: "dormant",
        client: null,
        transport: null,
        pid: null,
        callCount: 0,
        lastActiveMs: null,
        idleTtlMs: srvCfg.idleTtlMs ?? this.config.pool.defaultIdleTtlMs,
        wakeLatencyMs: null,
        spawningPromise: null,
        toolPrefix,
        toolIds
      });
    }

    logger.info("ProcessPool", "Tool registry initialized", {
      totalTools: this.toolRegistry.size,
      sandboxServers: this.sandboxStats.size,
      realServersDormant: this.realServers.size
    });
  }

  private derivePrefix(serverId: string): string {
    if (serverId === "local-echo-mcp") return "echo";
    return serverId
      .replace(/-mcp$/, "")
      .replace(/[^a-zA-Z0-9]+/g, "_")
      .toLowerCase();
  }

  onStateChange(listener: PoolStateListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emitState(serverId: string): void {
    const snap = this.getServerStatus(serverId);
    if (!snap) return;
    for (const listener of this.listeners) {
      try {
        listener(snap);
      } catch {
        // ignore listener failure
      }
    }
  }

  getAllTools(): ToolDefinition[] {
    return Array.from(this.toolRegistry.values());
  }

  /**
   * For any enabled real downstream server that has no pre-configured `cachedTools`,
   * temporarily wakes it once at startup to introspect `tools/list`, indexes its schemas,
   * and immediately reaps it back to `dormant` (0 MB RAM).
   * Servers with `cachedTools` (e.g., `local-echo-mcp`) skip this and stay dormant from 0ms.
   */
  async introspectUncachedRealServers(): Promise<void> {
    for (const [serverId, handle] of this.realServers.entries()) {
      if (handle.toolIds.length > 0) continue;
      try {
        await this.ensureRealServerReady(handle);
        if (handle.client) {
          const listRes = await handle.client.listTools();
          for (const rawTool of listRes.tools ?? []) {
            const toolId = `${handle.toolPrefix}__${rawTool.name}`;
            const desc = rawTool.description ?? rawTool.name;
            const schema = (rawTool.inputSchema ?? {
              type: "object",
              properties: {}
            }) as ToolDefinition["inputSchema"];
            const def: ToolDefinition = {
              toolId,
              serverId,
              originalName: rawTool.name,
              domain: handle.config.domain,
              domainZh: DOMAIN_ZH_MAP[handle.config.domain],
              description: desc,
              summaryZh: desc.split("。")[0] ?? desc,
              tagsZh: [serverId, rawTool.name],
              inputSchema: schema,
              source: handle.config.transport,
              effect: resolveMcpAnnotationEffect((rawTool as { annotations?: unknown }).annotations) ?? "unknown"
            };
            this.toolRegistry.set(toolId, def);
            handle.toolIds.push(toolId);
          }
          logger.info("ProcessPool", "Introspected uncached downstream MCP server and returning to dormant", {
            serverId,
            discoveredTools: handle.toolIds.length
          });
        }
      } catch (err) {
        logger.warn("ProcessPool", "Failed to introspect uncached downstream server on boot", {
          serverId,
          error: err instanceof Error ? err.message : String(err)
        });
      } finally {
        await this.reapServer(serverId);
      }
    }
  }

  getTool(toolId: string): ToolDefinition | undefined {
    return this.toolRegistry.get(toolId);
  }

  getRolePacks() {
    return this.config.rolePacks;
  }

  getServerStatus(serverId: string): ServerStatusSnapshot | undefined {
    const real = this.realServers.get(serverId);
    if (real) {
      return {
        id: real.config.id,
        name: real.config.name,
        domain: real.config.domain,
        transport: real.config.transport,
        source: "real",
        state: real.state,
        pid: real.pid,
        toolCount: real.toolIds.length,
        callCount: real.callCount,
        lastActiveAt: real.lastActiveMs ? new Date(real.lastActiveMs).toISOString() : null,
        idleTtlMs: real.idleTtlMs,
        wakeLatencyMs: real.wakeLatencyMs,
        description: real.config.description ?? ""
      };
    }

    const sandboxMeta = this.sandboxCatalog.getServers().find((s) => s.id === serverId);
    if (sandboxMeta) {
      const stats = this.sandboxStats.get(serverId) ?? { callCount: 0, lastActiveMs: null };
      const count = this.sandboxCatalog.getTools().filter((t) => t.serverId === serverId).length;
      const isRecentlyActive = stats.lastActiveMs !== null && Date.now() - stats.lastActiveMs < this.config.pool.defaultIdleTtlMs;
      return {
        id: sandboxMeta.id,
        name: sandboxMeta.name,
        domain: sandboxMeta.domain,
        transport: "sandbox",
        source: "sandbox",
        state: isRecentlyActive ? "ready" : "dormant",
        pid: null,
        toolCount: count,
        callCount: stats.callCount,
        lastActiveAt: stats.lastActiveMs ? new Date(stats.lastActiveMs).toISOString() : null,
        idleTtlMs: this.config.pool.defaultIdleTtlMs,
        wakeLatencyMs: isRecentlyActive ? 0.2 : null,
        description: sandboxMeta.description
      };
    }

    return undefined;
  }

  getAllServerStatuses(): ServerStatusSnapshot[] {
    const results: ServerStatusSnapshot[] = [];
    for (const id of this.realServers.keys()) {
      const snap = this.getServerStatus(id);
      if (snap) results.push(snap);
    }
    if (this.config.pool.enableSandboxCatalog) {
      for (const srv of this.sandboxCatalog.getServers()) {
        const snap = this.getServerStatus(srv.id);
        if (snap) results.push(snap);
      }
    }
    return results;
  }

  isRealServer(serverId: string): boolean {
    return this.realServers.has(serverId);
  }

  setServerIdleTtl(serverId: string, ttlMs: number): void {
    const real = this.realServers.get(serverId);
    if (real) {
      real.idleTtlMs = Math.max(200, ttlMs);
      if (real.idleTtlMs < this.config.pool.reaperIntervalMs) {
        this.restartReaper(Math.max(200, Math.floor(real.idleTtlMs / 2)));
      }
    }
  }

  /**
   * Non-blocking background wake-up triggered by HybridRouter when top match targets a dormant real server.
   */
  prewarm(serverId: string): void {
    const handle = this.realServers.get(serverId);
    if (!handle || handle.state === "ready" || handle.state === "spawning") {
      return;
    }
    logger.info("ProcessPool", "Prewarming dormant real MCP server asynchronously", { serverId });
    void this.ensureRealServerReady(handle).catch((err) => {
      logger.warn("ProcessPool", "Prewarm failed", {
        serverId,
        error: err instanceof Error ? err.message : String(err)
      });
    });
  }

  private resolveStdioSpawn(cfg: ConfiguredDownstreamServer): { command: string; args: string[]; cwd: string } {
    const root = getProjectRoot();
    const cmd = cfg.command ?? process.execPath;
    const rawArgs = cfg.args ?? [];

    // Smart resolution for built dist vs tsx dev execution (especially robust on Windows!)
    if (cfg.id === "local-echo-mcp") {
      const distEntry = path.join(root, "dist", "pool", "downstreamEchoServer.js");
      if (fs.existsSync(distEntry)) {
        return { command: process.execPath, args: [distEntry], cwd: root };
      }
      const tsxCli = path.join(root, "node_modules", "tsx", "dist", "cli.mjs");
      const srcEntry = path.join(root, "src", "pool", "downstreamEchoServer.ts");
      if (fs.existsSync(tsxCli) && fs.existsSync(srcEntry)) {
        return { command: process.execPath, args: [tsxCli, srcEntry], cwd: root };
      }
    }

    const resolvedCmd = cmd === "node" ? process.execPath : cmd;
    return { command: resolvedCmd, args: rawArgs, cwd: root };
  }

  private async ensureRealServerReady(handle: RealServerHandle): Promise<void> {
    if (handle.state === "ready" && handle.client) {
      return;
    }
    if (handle.spawningPromise) {
      return handle.spawningPromise;
    }

    handle.spawningPromise = (async () => {
      const t0 = performance.now();
      handle.state = "spawning";
      this.emitState(handle.config.id);

      try {
        const client = new Client(
          { name: "litemcp-router-pool-client", version: "1.0.0" },
          { capabilities: {} }
        );

        let transport: StdioClientTransport | StreamableHTTPClientTransport;
        if (handle.config.transport === "stdio") {
          const spawnSpec = this.resolveStdioSpawn(handle.config);
          transport = new StdioClientTransport({
            command: spawnSpec.command,
            args: spawnSpec.args,
            cwd: spawnSpec.cwd,
            stderr: "pipe"
          });
          if (transport.stderr) {
            transport.stderr.on("data", (chunk: Buffer) => {
              const line = chunk.toString("utf8").trim();
              if (line) {
                logger.debug(`Downstream:${handle.config.id}`, line);
              }
            });
          }
        } else {
          if (!handle.config.url) {
            throw new Error(`HTTP downstream server ${handle.config.id} missing url`);
          }
          transport = new StreamableHTTPClientTransport(new URL(handle.config.url), {
            requestInit: handle.config.headers ? { headers: handle.config.headers } : undefined
          });
        }

        await client.connect(transport);

        handle.client = client;
        handle.transport = transport;
        handle.pid = transport instanceof StdioClientTransport ? transport.pid : null;
        handle.state = "ready";
        handle.wakeLatencyMs = Number((performance.now() - t0).toFixed(1));
        handle.lastActiveMs = Date.now();

        transport.onclose = () => {
          if (handle.state !== "dormant") {
            handle.state = "dormant";
            handle.pid = null;
            handle.client = null;
            handle.transport = null;
            this.emitState(handle.config.id);
          }
        };

        logger.info("ProcessPool", "Downstream MCP server woken up", {
          serverId: handle.config.id,
          pid: handle.pid,
          wakeLatencyMs: handle.wakeLatencyMs
        });
        this.emitState(handle.config.id);
      } catch (err) {
        handle.state = "error";
        handle.pid = null;
        handle.client = null;
        handle.transport = null;
        this.emitState(handle.config.id);
        throw err;
      } finally {
        handle.spawningPromise = null;
      }
    })();

    return handle.spawningPromise;
  }

  async executeTool(toolId: string, args: Record<string, unknown>): Promise<unknown> {
    const def = this.toolRegistry.get(toolId);
    if (!def) {
      throw new Error(`Unknown tool_id: ${toolId}`);
    }

    if (def.source === "sandbox") {
      const stats = this.sandboxStats.get(def.serverId);
      if (stats) {
        stats.callCount += 1;
        stats.lastActiveMs = Date.now();
      }
      this.emitState(def.serverId);
      return this.sandboxCatalog.executeTool(toolId, args);
    }

    const handle = this.realServers.get(def.serverId);
    if (!handle) {
      throw new Error(`Downstream server not configured: ${def.serverId}`);
    }

    await this.ensureRealServerReady(handle);
    if (!handle.client) {
      throw new Error(`Downstream server ${def.serverId} failed to initialize`);
    }

    handle.callCount += 1;
    handle.lastActiveMs = Date.now();

    const response = await handle.client.callTool({
      name: def.originalName,
      arguments: args
    });

    handle.lastActiveMs = Date.now();
    this.emitState(def.serverId);

    // Unwrap JSON text content cleanly so PayloadPruner can apply JMESPath & pagination
    const content = Array.isArray(response.content) ? response.content : [];
    const textBlocks = content.filter(
      (item: unknown): item is { type: "text"; text: string } =>
        typeof item === "object" &&
        item !== null &&
        (item as { type?: string }).type === "text" &&
        typeof (item as { text?: unknown }).text === "string"
    );

    if (textBlocks.length === 1) {
      try {
        return JSON.parse(textBlocks[0].text);
      } catch {
        return { text: textBlocks[0].text };
      }
    }
    if (textBlocks.length > 1) {
      return { text: textBlocks.map((b) => b.text).join("\n\n") };
    }
    return response;
  }

  async reapServer(serverId: string): Promise<boolean> {
    const handle = this.realServers.get(serverId);
    if (!handle || handle.state === "dormant") {
      return false;
    }
    const oldPid = handle.pid;
    try {
      await handle.client?.close();
    } catch {
      // ignore close errors during teardown
    }
    try {
      await handle.transport?.close();
    } catch {
      // ignore close errors during teardown
    }
    handle.client = null;
    handle.transport = null;
    handle.pid = null;
    handle.state = "dormant";
    logger.info("ProcessPool", "Reaped idle downstream MCP subprocess", {
      serverId,
      previousPid: oldPid
    });
    this.emitState(serverId);
    return true;
  }

  async reapIdleServersNow(): Promise<string[]> {
    const now = Date.now();
    const reaped: string[] = [];
    for (const [id, handle] of this.realServers.entries()) {
      if (handle.state === "ready" && handle.lastActiveMs !== null) {
        if (now - handle.lastActiveMs >= handle.idleTtlMs) {
          const ok = await this.reapServer(id);
          if (ok) reaped.push(id);
        }
      }
    }
    for (const handle of this.userHandles.values()) {
      if (handle.state === "ready" && handle.lastActiveMs !== null) {
        if (now - handle.lastActiveMs >= handle.idleTtlMs) {
          const ok = await this.reapUserServer(handle.ownerUserId, handle.serverId);
          if (ok) reaped.push(handle.key);
        }
      }
    }
    return reaped;
  }

  private startReaper(overrideIntervalMs?: number): void {
    const interval = overrideIntervalMs ?? Math.max(250, Math.min(this.config.pool.reaperIntervalMs, 5000));
    this.reaperTimer = setInterval(() => {
      void this.reapIdleServersNow();
    }, interval);
    // Allow clean Node exit without hanging on timer
    this.reaperTimer.unref();
  }

  private restartReaper(intervalMs: number): void {
    if (this.reaperTimer) {
      clearInterval(this.reaperTimer);
      this.reaperTimer = null;
    }
    this.startReaper(intervalMs);
  }

  async shutdownAll(): Promise<void> {
    if (this.reaperTimer) {
      clearInterval(this.reaperTimer);
      this.reaperTimer = null;
    }
    for (const id of this.realServers.keys()) {
      await this.reapServer(id);
    }
    for (const handle of Array.from(this.userHandles.values())) {
      await this.reapUserServer(handle.ownerUserId, handle.serverId);
    }
  }

  // =========================================================================
  // User-Isolated Custom MCP Hosting (stdio & http, Bearer & OAuth 2.0)
  // =========================================================================

  private userHandleKey(userId: string, serverId: string): string {
    return `${userId}:${serverId}`;
  }

  private emitUserServerState(server: CustomMcpServerRecord, handle: UserServerHandle): void {
    const snap: ServerStatusSnapshot = {
      id: server.id,
      name: server.name,
      domain: server.domain,
      transport: server.transport,
      source: "custom",
      ownerUserId: server.ownerUserId,
      state: handle.state,
      pid: handle.pid,
      toolCount: server.cachedTools.length,
      callCount: server.callCount + handle.callCount,
      lastActiveAt: handle.lastActiveMs ? new Date(handle.lastActiveMs).toISOString() : null,
      idleTtlMs: handle.idleTtlMs,
      wakeLatencyMs: handle.wakeLatencyMs,
      description: server.description
    };
    for (const listener of this.listeners) {
      try {
        listener(snap);
      } catch {
        // ignore listener failure
      }
    }
  }

  private buildCustomToolDefinitions(server: CustomMcpServerRecord): ToolDefinition[] {
    return server.cachedTools.map((cached) => {
      const toolId = `${server.slug}__${cached.name}`;
      const desc = cached.description || cached.name;
      return {
        toolId,
        serverId: server.id,
        originalName: cached.name,
        domain: server.domain,
        domainZh: DOMAIN_ZH_MAP[server.domain] ?? "自定义扩展",
        description: desc,
        summaryZh: desc.split(/[。\n]/)[0] || desc,
        tagsZh: cached.tagsZh ?? [server.name, server.slug, cached.name, server.transport, "custom"],
        inputSchema: cached.inputSchema,
        source: server.transport,
        effect: cached.effect ?? "unknown",
        ownerUserId: server.ownerUserId,
        isCustom: true,
        customServerId: server.id
      };
    });
  }

  getUserCustomTools(userId: string): ToolDefinition[] {
    if (!this.store) return [];
    const servers = this.store.getInternalCustomServersForUser(userId);
    const list: ToolDefinition[] = [];
    for (const srv of servers) {
      if (!srv.enabled) continue;
      list.push(...this.buildCustomToolDefinitions(srv));
    }
    return list;
  }

  shouldIncludeBuiltinTools(userId?: string): boolean {
    if (!userId || !this.store) return true;
    return this.store.getUserProfileSettings(userId).includeBuiltinTools;
  }

  getToolsForUser(userId?: string, scope?: RouteScope): ToolDefinition[] {
    const includeBuiltin =
      scope === "builtin"
        ? true
        : scope === "custom"
          ? false
          : scope === "all"
            ? true
            : this.shouldIncludeBuiltinTools(userId);
    const includeCustom = scope !== "builtin";
    const base = includeBuiltin ? this.getAllTools() : [];
    if (!userId || !includeCustom) return base;
    const custom = this.getUserCustomTools(userId);
    return custom.length > 0 ? [...base, ...custom] : base;
  }

  getToolForUser(toolId: string, userId?: string): ToolDefinition | undefined {
    if (userId) {
      const customMatch = this.getUserCustomTools(userId).find((t) => t.toolId === toolId);
      if (customMatch) return customMatch;
    }
    return this.toolRegistry.get(toolId);
  }

  getUserServerRuntime(userId: string, serverId: string): {
    runtimeState: ServerRuntimeState;
    pid: number | null;
    wakeLatencyMs: number | null;
    lastActiveAt: string | null;
  } {
    const handle = this.userHandles.get(this.userHandleKey(userId, serverId));
    if (!handle) {
      return {
        runtimeState: "dormant",
        pid: null,
        wakeLatencyMs: null,
        lastActiveAt: null
      };
    }
    return {
      runtimeState: handle.state,
      pid: handle.pid,
      wakeLatencyMs: handle.wakeLatencyMs,
      lastActiveAt: handle.lastActiveMs ? new Date(handle.lastActiveMs).toISOString() : null
    };
  }

  prewarmUserServer(userId: string, serverId: string): void {
    if (!this.store) return;
    const srv = this.store.getInternalCustomServerById(serverId, userId);
    if (!srv || !srv.enabled) return;
    const handle = this.userHandles.get(this.userHandleKey(userId, serverId));
    if (handle && (handle.state === "ready" || handle.state === "spawning")) return;
    void this.ensureUserServerReady(srv).catch((err) => {
      logger.warn("ProcessPool", "Custom server prewarm failed", {
        userId,
        serverId,
        error: err instanceof Error ? err.message : String(err)
      });
    });
  }

  private async resolveCustomAuth(server: CustomMcpServerRecord): Promise<{
    headers: Record<string, string>;
    env: Record<string, string>;
    authSignature: string;
    tokenExpiresAtMs: number | null;
  }> {
    const headers: Record<string, string> = { ...(server.headers ?? {}) };
    const env: Record<string, string> = { ...(server.env ?? {}) };
    let tokenExpiresAtMs: number | null = null;

    if (server.auth.type === "bearer" && server.auth.bearerToken) {
      const headerName = server.auth.bearerHeaderName?.trim() || "Authorization";
      const prefix = server.auth.bearerPrefix?.trim() ?? "Bearer";
      headers[headerName] = prefix ? `${prefix} ${server.auth.bearerToken}` : server.auth.bearerToken;
      const envKey = server.auth.bearerEnvVar?.trim() || "MCP_BEARER_TOKEN";
      env[envKey] = server.auth.bearerToken;
    } else if (server.auth.type === "oauth") {
      if (!this.oauth || !this.store) {
        throw new Error("OAuth 管理器未初始化");
      }
      const bundle = await this.oauth.ensureValidToken(server, (fresh) => {
        this.store!.updateCustomServerOAuthTokens(server.id, server.ownerUserId, fresh);
      });
      const scheme = bundle.tokenType || "Bearer";
      headers.Authorization = `${scheme} ${bundle.accessToken}`;
      const envKey = server.auth.oauth?.oauthEnvVar?.trim() || "MCP_OAUTH_ACCESS_TOKEN";
      env[envKey] = bundle.accessToken;
      if (bundle.expiresAt) {
        const parsedExp = Date.parse(bundle.expiresAt);
        tokenExpiresAtMs = Number.isFinite(parsedExp) ? parsedExp : null;
      }
    }

    const authSignature = crypto
      .createHash("sha256")
      .update(
        JSON.stringify({
          transport: server.transport,
          command: server.command,
          args: server.args,
          cwd: server.cwd,
          url: server.url,
          httpProtocol: server.httpProtocol,
          headers,
          env
        })
      )
      .digest("hex");

    return { headers, env, authSignature, tokenExpiresAtMs };
  }

  private getOrCreateUserHandle(server: CustomMcpServerRecord): UserServerHandle {
    const key = this.userHandleKey(server.ownerUserId, server.id);
    let handle = this.userHandles.get(key);
    if (!handle) {
      handle = {
        key,
        ownerUserId: server.ownerUserId,
        serverId: server.id,
        state: "dormant",
        client: null,
        transport: null,
        pid: null,
        callCount: 0,
        lastActiveMs: null,
        idleTtlMs: server.idleTtlMs || this.config.pool.defaultIdleTtlMs,
        wakeLatencyMs: null,
        spawningPromise: null,
        authSignature: "",
        tokenExpiresAtMs: null
      };
      this.userHandles.set(key, handle);
    } else {
      handle.idleTtlMs = server.idleTtlMs || this.config.pool.defaultIdleTtlMs;
    }
    return handle;
  }

  private async ensureUserServerReady(server: CustomMcpServerRecord): Promise<UserServerHandle> {
    const resolved = await this.resolveCustomAuth(server);
    const handle = this.getOrCreateUserHandle(server);

    const tokenExpired =
      handle.tokenExpiresAtMs !== null && handle.tokenExpiresAtMs - 60_000 <= Date.now();
    const configChanged = handle.authSignature !== "" && handle.authSignature !== resolved.authSignature;

    if (handle.state === "ready" && handle.client && !tokenExpired && !configChanged) {
      return handle;
    }

    if (handle.state === "ready" && (tokenExpired || configChanged)) {
      await this.reapUserServer(server.ownerUserId, server.id);
    }

    if (handle.spawningPromise) {
      await handle.spawningPromise;
      return handle;
    }

    handle.spawningPromise = (async () => {
      const t0 = performance.now();
      handle.state = "spawning";
      this.emitUserServerState(server, handle);

      try {
        const client = new Client(
          { name: "litemcp-router-user-host", version: "1.0.0" },
          { capabilities: {} }
        );

        let transport: StdioClientTransport | StreamableHTTPClientTransport | SSEClientTransport;
        const stderrLines: string[] = [];

        if (server.transport === "stdio") {
          const root = getProjectRoot();
          let rawCmd = stripOuterQuotes(server.command || "");
          let rawArgs = (server.args ?? []).map((a) => stripOuterQuotes(String(a)));
          let rawCwd = server.cwd ? stripOuterQuotes(server.cwd) : "";
          if (!rawCmd) throw new Error("stdio 服务缺少启动命令");

          const owner = this.store?.getUserById(server.ownerUserId);
          const isAdmin = owner?.role === "admin";

          // If admin/localhost pasted a local directory path directly into command, auto-resolve its launcher
          if (!server.packageId && (isAdmin || process.env.ALLOW_HOST_STDIO_PATHS === "true")) {
            if (fs.existsSync(rawCmd) && fs.statSync(rawCmd).isDirectory()) {
              const inspected = inspectLocalStdioDirectory(rawCmd);
              rawCmd = inspected.command;
              if (rawArgs.length === 0) rawArgs = inspected.args;
              if (!rawCwd) rawCwd = inspected.cwd;
            }
          }

          if (this.profileManager) {
            const plan = this.profileManager.resolveProfileStdioExecution({
              userId: server.ownerUserId,
              isAdmin,
              command: rawCmd,
              args: rawArgs,
              cwd: rawCwd || undefined,
              packageId: server.packageId,
              profileRelativeCwd: server.profileRelativeCwd,
              extraEnv: resolved.env
            });
            transport = new StdioClientTransport({
              command: plan.command,
              args: plan.args,
              cwd: plan.cwd,
              env: plan.env,
              stderr: "pipe"
            });
          } else {
            const resolvedCmd = rawCmd === "node" ? process.execPath : rawCmd;
            const cwd = rawCwd ? path.resolve(root, rawCwd) : root;
            if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
              throw new Error(`工作目录不存在: ${cwd}`);
            }
            const mergedEnv: Record<string, string> = {};
            for (const [k, v] of Object.entries(process.env)) {
              if (typeof v === "string") mergedEnv[k] = v;
            }
            for (const [k, v] of Object.entries(resolved.env)) {
              mergedEnv[k] = v;
            }
            transport = new StdioClientTransport({
              command: resolvedCmd,
              args: rawArgs,
              cwd,
              env: mergedEnv,
              stderr: "pipe"
            });
          }
          if (transport.stderr) {
            transport.stderr.on("data", (chunk: Buffer) => {
              const text = chunk.toString("utf8");
              for (const rawLine of text.split(/\r?\n/)) {
                const line = rawLine.trim();
                if (!line) continue;
                stderrLines.push(line);
                if (stderrLines.length > 12) stderrLines.shift();
                logger.debug(`CustomStdio:${server.slug}`, line);
              }
            });
          }
        } else {
          if (!server.url) throw new Error("HTTP 服务缺少端点 URL");
          const endpointUrl = new URL(server.url);
          const customHeaders = resolved.headers;

          if (server.httpProtocol === "sse") {
            const authFetch = (input: string | URL, init?: RequestInit): Promise<Response> => {
              const mergedHeaders = new Headers(init?.headers);
              for (const [k, v] of Object.entries(customHeaders)) {
                mergedHeaders.set(k, v);
              }
              return fetch(input, { ...init, headers: mergedHeaders });
            };
            transport = new SSEClientTransport(endpointUrl, {
              requestInit: { headers: customHeaders },
              fetch: authFetch
            });
          } else {
            transport = new StreamableHTTPClientTransport(endpointUrl, {
              requestInit: Object.keys(customHeaders).length > 0 ? { headers: customHeaders } : undefined
            });
          }
        }

        const connectTimeout = new Promise<never>((_, reject) => {
          const t = setTimeout(() => {
            reject(new Error(`连接自定义 MCP 服务 "${server.name}" 超时 (30s)`));
          }, 30_000);
          t.unref();
        });

        try {
          await Promise.race([client.connect(transport), connectTimeout]);
        } catch (connectErr) {
          const baseMsg = connectErr instanceof Error ? connectErr.message : String(connectErr);
          const tailErr = stderrLines.slice(-4).join(" | ");
          throw new Error(tailErr ? `${baseMsg}（子进程 stderr: ${tailErr}）` : baseMsg);
        }

        handle.client = client;
        handle.transport = transport;
        handle.pid = transport instanceof StdioClientTransport ? transport.pid : null;
        handle.state = "ready";
        handle.wakeLatencyMs = Number((performance.now() - t0).toFixed(1));
        handle.lastActiveMs = Date.now();
        handle.authSignature = resolved.authSignature;
        handle.tokenExpiresAtMs = resolved.tokenExpiresAtMs;

        transport.onclose = () => {
          if (handle.state !== "dormant") {
            handle.state = "dormant";
            handle.pid = null;
            handle.client = null;
            handle.transport = null;
            this.emitUserServerState(server, handle);
          }
        };

        logger.info("ProcessPool", "User custom MCP server connected", {
          ownerUserId: server.ownerUserId,
          serverId: server.id,
          slug: server.slug,
          transport: server.transport,
          authType: server.auth.type,
          pid: handle.pid,
          wakeLatencyMs: handle.wakeLatencyMs
        });
        this.emitUserServerState(server, handle);
      } catch (err) {
        handle.state = "error";
        handle.pid = null;
        handle.client = null;
        handle.transport = null;
        this.emitUserServerState(server, handle);
        throw err;
      } finally {
        handle.spawningPromise = null;
      }
    })();

    await handle.spawningPromise;
    return handle;
  }

  /**
   * Connects to a user's custom MCP server (stdio or http, with Bearer/OAuth),
   * runs real MCP `tools/list`, persists the discovered schemas, and reaps stdio back to dormant.
   */
  async syncUserServer(userId: string, serverId: string): Promise<{
    server: CustomMcpServerRecord;
    discoveredTools: ConfiguredCachedTool[];
    wakeLatencyMs: number | null;
    requiresProUpgrade?: boolean;
    quotaError?: string;
  }> {
    if (!this.store) {
      throw new Error("PlatformStore 未绑定");
    }
    const server = this.store.getInternalCustomServerById(serverId, userId);
    if (!server) {
      throw new Error("未找到对应的自定义 MCP 服务或无权访问");
    }

    // Reap stale connection first so updated config / credentials take effect immediately
    await this.reapUserServer(userId, serverId);

    try {
      const handle = await this.ensureUserServerReady(server);
      if (!handle.client) {
        throw new Error("自定义 MCP 客户端连接初始化失败");
      }

      const listRes = await handle.client.listTools();
      const discoveredTools: ConfiguredCachedTool[] = (listRes.tools ?? []).map((rawTool) => {
        const desc = rawTool.description?.trim() || `${server.name}: ${rawTool.name}`;
        const schema = (rawTool.inputSchema ?? {
          type: "object",
          properties: {}
        }) as JsonSchemaObject;
        if (!schema.type) schema.type = "object";
        if (!schema.properties) schema.properties = {};
        return {
          name: rawTool.name,
          description: desc,
          tagsZh: [server.name, server.slug, rawTool.name, server.transport],
          effect: resolveMcpAnnotationEffect((rawTool as { annotations?: unknown }).annotations) ?? "unknown",
          inputSchema: schema
        };
      });

      const wakeLatencyMs = handle.wakeLatencyMs;
      // Check subscription tool-tier quota (Starter ≤ 50 tools -> ¥7.9/mo; Pro > 50 tools -> ¥16.6/mo)
      const quota = this.store.checkMountedToolQuota(userId, discoveredTools.length, serverId);
      let requiresProUpgrade = false;
      let quotaError: string | undefined;
      if (server.enabled && !quota.allowed) {
        requiresProUpgrade = true;
        quotaError = `已发现 ${discoveredTools.length} 个工具，启用后总挂载工具将达 ${quota.projectedTools} 个，超出基础版（¥7.9/月）50 工具上限。已为您保存工具列表但暂未启用，请升级专业版（¥16.6/月）后一键启用。`;
      }

      const updated = this.store.updateCustomServerSyncResult(serverId, userId, {
        cachedTools: discoveredTools,
        lastSyncAt: new Date().toISOString(),
        lastError: quotaError ?? null,
        enabled: requiresProUpgrade ? false : undefined
      });

      // Return stdio subprocess to dormant (0 MB RAM) after metadata sync
      if (server.transport === "stdio") {
        await this.reapUserServer(userId, serverId);
      }

      return {
        server: updated ?? server,
        discoveredTools,
        wakeLatencyMs,
        requiresProUpgrade,
        quotaError
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.store.updateCustomServerSyncResult(serverId, userId, {
        lastError: msg
      });
      await this.reapUserServer(userId, serverId);
      throw err;
    }
  }

  async reapUserServer(userId: string, serverId: string): Promise<boolean> {
    const key = this.userHandleKey(userId, serverId);
    const handle = this.userHandles.get(key);
    if (!handle) return false;
    const wasActive = handle.state !== "dormant" || handle.client !== null || handle.transport !== null;
    try {
      await handle.client?.close();
    } catch {
      // ignore teardown errors
    }
    try {
      await handle.transport?.close();
    } catch {
      // ignore teardown errors
    }
    handle.client = null;
    handle.transport = null;
    handle.pid = null;
    handle.state = "dormant";
    handle.authSignature = "";
    handle.tokenExpiresAtMs = null;

    const srv = this.store?.getInternalCustomServerById(serverId, userId);
    if (srv && wasActive) {
      this.emitUserServerState(srv, handle);
    }
    return wasActive;
  }

  async executeToolForUser(
    toolId: string,
    args: Record<string, unknown>,
    userId?: string
  ): Promise<unknown> {
    const def = this.getToolForUser(toolId, userId);
    if (!def) {
      throw new Error(`Unknown tool_id: ${toolId}`);
    }

    if (!def.isCustom) {
      return this.executeTool(toolId, args);
    }

    // Defense-in-depth strict tenant isolation
    if (!userId || def.ownerUserId !== userId || !def.customServerId || !this.store) {
      throw new Error(`Forbidden: tool '${toolId}' does not belong to current account`);
    }

    const server = this.store.getInternalCustomServerById(def.customServerId, userId);
    if (!server) {
      throw new Error(`Custom MCP server '${def.customServerId}' not found`);
    }
    if (!server.enabled) {
      throw new Error(`Custom MCP server '${server.name}' is currently disabled`);
    }

    const handle = await this.ensureUserServerReady(server);
    if (!handle.client) {
      throw new Error(`Custom MCP server '${server.name}' failed to connect`);
    }

    handle.callCount += 1;
    handle.lastActiveMs = Date.now();
    this.store.incrementCustomServerCallCount(server.id, userId);

    const response = await handle.client.callTool({
      name: def.originalName,
      arguments: args
    });

    handle.lastActiveMs = Date.now();
    this.emitUserServerState(server, handle);

    const content = Array.isArray(response.content) ? response.content : [];
    const textBlocks = content.filter(
      (item: unknown): item is { type: "text"; text: string } =>
        typeof item === "object" &&
        item !== null &&
        (item as { type?: string }).type === "text" &&
        typeof (item as { text?: unknown }).text === "string"
    );

    if (textBlocks.length === 1) {
      try {
        return JSON.parse(textBlocks[0].text);
      } catch {
        return { text: textBlocks[0].text };
      }
    }
    if (textBlocks.length > 1) {
      return { text: textBlocks.map((b) => b.text).join("\n\n") };
    }
    return response;
  }
}

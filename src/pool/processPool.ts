import fs from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { getProjectRoot } from "../config/loadConfig.js";
import type {
  ConfiguredDownstreamServer,
  RouterConfig,
  ServerRuntimeState,
  ServerStatusSnapshot,
  ToolDefinition
} from "../types.js";
import { logger } from "../utils/logger.js";
import { DOMAIN_ZH_MAP, OpcSandboxCatalog } from "./opcSandboxCatalog.js";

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

interface SandboxServerStats {
  callCount: number;
  lastActiveMs: number | null;
}

export type PoolStateListener = (snapshot: ServerStatusSnapshot) => void;

export class SouthboundProcessPool {
  private readonly config: RouterConfig;
  private readonly sandboxCatalog: OpcSandboxCatalog;
  private readonly realServers = new Map<string, RealServerHandle>();
  private readonly sandboxStats = new Map<string, SandboxServerStats>();
  private readonly toolRegistry = new Map<string, ToolDefinition>();
  private readonly listeners = new Set<PoolStateListener>();
  private reaperTimer: NodeJS.Timeout | null = null;

  constructor(config: RouterConfig) {
    this.config = config;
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
          source: srvCfg.transport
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
              source: handle.config.transport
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
    const firstText = content.find(
      (item: unknown): item is { type: "text"; text: string } =>
        typeof item === "object" &&
        item !== null &&
        (item as { type?: string }).type === "text" &&
        typeof (item as { text?: unknown }).text === "string"
    );

    if (firstText) {
      try {
        return JSON.parse(firstText.text);
      } catch {
        return { text: firstText.text };
      }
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
  }
}

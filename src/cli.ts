#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { loadRouterConfig } from "./config/loadConfig.js";
import { SouthboundProcessPool } from "./pool/processPool.js";
import { createHttpGatewayServer } from "./server/httpServer.js";
import { startStdioGateway } from "./server/stdioRunner.js";
import type { GatewayMode } from "./types.js";
import { logger } from "./utils/logger.js";

// Load .env silently without touching stdout
dotenv.config();

interface CliOptions {
  transport: "http" | "stdio";
  port?: number;
  host?: string;
  mode?: GatewayMode;
  configPath?: string;
  exportCatalogPath?: string;
  help: boolean;
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    transport: "http",
    help: false
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--stdio") {
      opts.transport = "stdio";
    } else if (arg === "--http") {
      opts.transport = "http";
    } else if (arg === "--port" && argv[i + 1]) {
      opts.port = Number(argv[++i]);
    } else if (arg === "--host" && argv[i + 1]) {
      opts.host = argv[++i];
    } else if (arg === "--mode" && argv[i + 1]) {
      const m = argv[++i].toLowerCase();
      if (m === "proxy" || m === "mount") opts.mode = m;
    } else if (arg === "--config" && argv[i + 1]) {
      opts.configPath = argv[++i];
    } else if (arg === "--export-catalog" && argv[i + 1]) {
      opts.exportCatalogPath = argv[++i];
    } else if (arg === "-h" || arg === "--help") {
      opts.help = true;
    }
  }
  return opts;
}

function printHelp(): void {
  process.stderr.write(
    [
      "LiteMCP-Router — Dual-Stack Semantic MCP Routing Gateway for OPC",
      "",
      "Usage:",
      "  litemcp-router --http [--port 3088] [--mode proxy|mount]",
      "  litemcp-router --stdio [--mode proxy|mount]",
      "  litemcp-router --export-catalog <output.json>",
      ""
    ].join("\n")
  );
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const config = loadRouterConfig(opts.configPath);
  const mode: GatewayMode = opts.mode ?? config.gateway.defaultMode;

  if (opts.exportCatalogPath) {
    const pool = new SouthboundProcessPool(config);
    const outPath = path.resolve(opts.exportCatalogPath);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const payload = {
      generatedAt: new Date().toISOString(),
      totalTools: pool.getAllTools().length,
      rolePacks: pool.getRolePacks(),
      tools: pool.getAllTools()
    };
    fs.writeFileSync(outPath, JSON.stringify(payload, null, 2), "utf8");
    await pool.shutdownAll();
    logger.info("CLI", "Exported OPC tool catalog JSON", {
      output: outPath,
      totalTools: payload.totalTools
    });
    return;
  }

  if (opts.transport === "stdio") {
    await startStdioGateway({ config, mode });
    return;
  }

  const handle = await createHttpGatewayServer({
    config,
    port: opts.port,
    host: opts.host,
    defaultMode: mode
  });

  const shutdown = async () => {
    logger.info("CLI", "Received termination signal, shutting down gracefully...");
    await handle.close();
    process.exit(0);
  };
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
}

main().catch((err) => {
  logger.error("CLI", "Fatal startup error", {
    error: err instanceof Error ? err.stack ?? err.message : String(err)
  });
  process.exit(1);
});

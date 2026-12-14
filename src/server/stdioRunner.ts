import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { GatewayMode, RouterConfig } from "../types.js";
import { logger } from "../utils/logger.js";
import { GatewayRuntime } from "./mcpGateway.js";

/**
 * Local stdio MCP transport runner for Claude Desktop / Cursor / Windsurf.
 * CRITICAL: Zero writes to process.stdout; all diagnostics strictly use stderr.
 */
export async function startStdioGateway(options: {
  config: RouterConfig;
  mode: GatewayMode;
}): Promise<void> {
  const { config, mode } = options;

  // Safeguard: redirect any accidental console output from third-party libraries to stderr
  const toStderr = (...args: unknown[]) => {
    process.stderr.write(`${args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ")}\n`);
  };
  console.log = toStderr;
  console.info = toStderr;
  console.warn = toStderr;
  console.debug = toStderr;

  const runtime = new GatewayRuntime(config);
  await runtime.init({ stdioFastBoot: true });

  const sessionId = `stdio-${process.pid}`;
  const { server } = runtime.createMcpServer({ mode, sessionId });
  const transport = new StdioServerTransport();

  await server.connect(transport);
  logger.info("StdioRunner", "LiteMCP-Router stdio transport connected", {
    pid: process.pid,
    mode,
    tools: runtime.pool.getAllTools().length,
    embedBackend: runtime.router.getEmbedBackend()
  });

  const cleanup = async () => {
    logger.info("StdioRunner", "Shutting down stdio gateway");
    await runtime.shutdown();
    process.exit(0);
  };

  process.once("SIGINT", () => void cleanup());
  process.once("SIGTERM", () => void cleanup());
}

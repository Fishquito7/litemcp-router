/**
 * Strict stderr-only logger.
 * CRITICAL: Never writes to process.stdout so stdio MCP JSON-RPC frames remain 100% pure.
 */
export type LogLevel = "debug" | "info" | "warn" | "error" | "silent";

const LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100
};

function resolveLevel(): LogLevel {
  const raw = (process.env.LOG_LEVEL ?? "info").toLowerCase();
  if (raw === "debug" || raw === "info" || raw === "warn" || raw === "error" || raw === "silent") {
    return raw;
  }
  return "info";
}

class StderrLogger {
  private level: LogLevel = resolveLevel();

  setLevel(level: LogLevel): void {
    this.level = level;
  }

  private emit(level: Exclude<LogLevel, "silent">, scope: string, message: string, meta?: Record<string, unknown>): void {
    if (LEVEL_ORDER[level] < LEVEL_ORDER[this.level]) {
      return;
    }
    const ts = new Date().toISOString();
    const metaStr = meta && Object.keys(meta).length > 0 ? ` ${JSON.stringify(meta)}` : "";
    process.stderr.write(`[${ts}] [${level.toUpperCase()}] [${scope}] ${message}${metaStr}\n`);
  }

  debug(scope: string, message: string, meta?: Record<string, unknown>): void {
    this.emit("debug", scope, message, meta);
  }

  info(scope: string, message: string, meta?: Record<string, unknown>): void {
    this.emit("info", scope, message, meta);
  }

  warn(scope: string, message: string, meta?: Record<string, unknown>): void {
    this.emit("warn", scope, message, meta);
  }

  error(scope: string, message: string, meta?: Record<string, unknown>): void {
    this.emit("error", scope, message, meta);
  }
}

export const logger = new StderrLogger();

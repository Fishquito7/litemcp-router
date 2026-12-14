import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { RouterConfig } from "../types.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function getProjectRoot(): string {
  // Works both from src/config (tsx) and dist/config (compiled)
  return path.resolve(__dirname, "../..");
}

export function loadRouterConfig(customPath?: string): RouterConfig {
  const root = getProjectRoot();
  const cfgPath = customPath
    ? path.resolve(customPath)
    : path.join(root, "config", "router.config.json");
  const raw = fs.readFileSync(cfgPath, "utf-8");
  const parsed = JSON.parse(raw) as RouterConfig;

  // Apply environment variable overrides
  if (process.env.PUBLIC_BASE_URL) {
    parsed.gateway.publicBaseUrl = process.env.PUBLIC_BASE_URL;
  }
  if (process.env.MCP_DEFAULT_MODE === "proxy") {
    parsed.gateway.defaultMode = "proxy";
  }
  if (process.env.EMBED_MODEL_ID) {
    parsed.router.remoteModelId = process.env.EMBED_MODEL_ID;
  }
  if (process.env.EMBED_DOWNLOAD_TIMEOUT_MS) {
    const val = Number(process.env.EMBED_DOWNLOAD_TIMEOUT_MS);
    if (Number.isFinite(val) && val > 0) {
      parsed.router.downloadTimeoutMs = val;
    }
  }
  if (process.env.ROUTER_MIN_CONFIDENCE) {
    const val = Number(process.env.ROUTER_MIN_CONFIDENCE);
    if (Number.isFinite(val) && val >= 0 && val <= 1) {
      parsed.router.minConfidenceThreshold = val;
    }
  }
  if (process.env.POOL_IDLE_TTL_MS) {
    const val = Number(process.env.POOL_IDLE_TTL_MS);
    if (Number.isFinite(val) && val > 0) {
      parsed.pool.defaultIdleTtlMs = val;
    }
  }
  if (process.env.PAYLOAD_MAX_TOKENS) {
    const val = Number(process.env.PAYLOAD_MAX_TOKENS);
    if (Number.isFinite(val) && val >= 200) {
      parsed.optimizer.payloadMaxTokens = val;
    }
  }
  if (process.env.PAYLOAD_PAGE_TTL_MS) {
    const val = Number(process.env.PAYLOAD_PAGE_TTL_MS);
    if (Number.isFinite(val) && val >= 10000) {
      parsed.optimizer.pageTtlMs = val;
    }
  }
  return parsed;
}

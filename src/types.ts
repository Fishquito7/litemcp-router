export type OpcDomain =
  | "dev"
  | "manufacturing"
  | "agriculture"
  | "tourism"
  | "aigc"
  | "ecommerce"
  | "finance";

export type GatewayMode = "proxy";

export type EmbedBackend = "local-onnx-q8" | "hf-onnx-q8" | "fallback-hash";

export type ServerRuntimeState = "dormant" | "spawning" | "ready" | "error";

export interface JsonSchemaProperty {
  type?: string | string[];
  description?: string;
  enum?: (string | number | boolean)[];
  default?: unknown;
  items?: JsonSchemaProperty;
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  format?: string;
  additionalProperties?: boolean | JsonSchemaProperty;
}

export interface JsonSchemaObject {
  type: "object";
  properties: Record<string, JsonSchemaProperty>;
  required?: string[];
  additionalProperties?: boolean;
  description?: string;
}

export interface ToolDefinition {
  toolId: string;
  serverId: string;
  originalName: string;
  domain: OpcDomain;
  domainZh: string;
  description: string;
  summaryZh: string;
  tagsZh: string[];
  inputSchema: JsonSchemaObject;
  source: "sandbox" | "stdio" | "http";
  returnsLargePayload?: boolean;
}

export interface SandboxServerMeta {
  id: string;
  name: string;
  domain: OpcDomain;
  packId: string;
  description: string;
  toolPrefix: string;
}

export interface ConfiguredCachedTool {
  name: string;
  description: string;
  tagsZh?: string[];
  inputSchema: JsonSchemaObject;
}

export interface ConfiguredDownstreamServer {
  id: string;
  name: string;
  domain: OpcDomain;
  transport: "stdio" | "http";
  command?: string;
  args?: string[];
  devCommand?: string;
  devArgs?: string[];
  url?: string;
  headers?: Record<string, string>;
  idleTtlMs?: number;
  enabled?: boolean;
  description?: string;
  cachedTools?: ConfiguredCachedTool[];
}

export interface RolePackConfig {
  id: string;
  name: string;
  track: string;
  description: string;
  servers: string[];
}

export interface RouterConfig {
  gateway: {
    name: string;
    version: string;
    defaultMode: GatewayMode;
    publicBaseUrl: string;
  };
  router: {
    rrfK: number;
    bm25Weight: number;
    vectorWeight: number;
    markovAlpha: number;
    defaultTopK: number;
    maxTopK: number;
    highConfidenceThreshold: number;
    localModelDir: string;
    remoteModelId: string;
    downloadTimeoutMs: number;
  };
  optimizer: {
    payloadMaxTokens: number;
    pageSize: number;
    pageTtlMs: number;
    cacheHitDiscount: number;
    pricePerMillionInputRmb: number;
    pricePerMillionOutputRmb: number;
  };
  pool: {
    defaultIdleTtlMs: number;
    reaperIntervalMs: number;
    enableSandboxCatalog: boolean;
  };
  servers: ConfiguredDownstreamServer[];
  rolePacks: RolePackConfig[];
}

export interface ServerStatusSnapshot {
  id: string;
  name: string;
  domain: OpcDomain;
  transport: "sandbox" | "stdio" | "http";
  source: "sandbox" | "real";
  state: ServerRuntimeState;
  pid: number | null;
  toolCount: number;
  callCount: number;
  lastActiveAt: string | null;
  idleTtlMs: number;
  wakeLatencyMs: number | null;
  description: string;
}

export interface RouteCandidate {
  toolId: string;
  serverId: string;
  domain: OpcDomain;
  domainZh: string;
  description: string;
  summaryZh: string;
  bm25Score: number;
  bm25Rank: number | null;
  vectorScore: number;
  vectorRank: number | null;
  markovBoost: number;
  rrfScore: number;
  matchedQueries: string[];
  tsSignature: string;
  rawSchemaTokens: number;
  distilledTokens: number;
}

export interface RouteTraceResult {
  queries: string[];
  domain?: OpcDomain;
  lastToolId?: string;
  embedBackend: EmbedBackend;
  totalTools: number;
  latencyMs: number;
  bm25Ms: number;
  vectorMs: number;
  fusionMs: number;
  highConfidence: boolean;
  candidates: RouteCandidate[];
  renderedBlock: string;
  renderedTokens: number;
}

export interface PruneResult {
  text: string;
  rawTokens: number;
  prunedTokens: number;
  savingsRatio: number;
  truncated: boolean;
  jmespathApplied: boolean;
  jmespathExpr?: string;
  cursor?: string;
  page?: number;
  totalPages?: number;
  totalItems?: number;
}

export interface LedgerEvent {
  id: string;
  timestamp: string;
  sessionId: string;
  userId?: string;
  username?: string;
  apiKeyId?: string | null;
  apiKeyName?: string;
  mode: GatewayMode;
  action: "search_tools" | "call_tool" | "playground";
  toolId?: string;
  queries?: string[];
  rawInputSchemaTokens: number;
  actualInputSchemaTokens: number;
  rawOutputTokens: number;
  prunedOutputTokens: number;
  costYuan?: number;
  savedYuan?: number;
  latencyMs: number;
  cacheHit: boolean;
  validationRejected?: boolean;
  note?: string;
}

export interface TurnComparisonPoint {
  turn: number;
  historyTokens: number;
  fullMountTurnTokens: number;
  naiveDynamicTurnTokens: number;
  liteRouterTurnTokens: number;
  fullMountCumulativeTokens: number;
  naiveDynamicCumulativeTokens: number;
  liteRouterCumulativeTokens: number;
  fullMountCumulativeRmb: number;
  naiveDynamicCumulativeRmb: number;
  liteRouterCumulativeRmb: number;
  prefixCacheBrokenOnNaive: boolean;
}

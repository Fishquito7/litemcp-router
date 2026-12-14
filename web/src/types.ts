export interface LedgerEvent {
  id: string;
  timestamp: string;
  sessionId: string;
  mode: "proxy" | "mount";
  action: string;
  toolId?: string;
  queries?: string[];
  rawInputSchemaTokens: number;
  actualInputSchemaTokens: number;
  rawOutputTokens: number;
  prunedOutputTokens: number;
  latencyMs: number;
  cacheHit: boolean;
  validationRejected?: boolean;
  note?: string;
}

export interface TokenSummary {
  totalToolsRegistered: number;
  fullCatalogTokens: number;
  metaToolsTokens: number;
  avgRawToolTokens: number;
  avgDistilledToolTokens: number;
  schemaDistillationSavingsPct: number;
  firstTurnProxyTokens: number;
  inboundCompressionPct: number;
  outboundCompressionPct: number;
  totalSearches: number;
  totalCalls: number;
  totalValidationIntercepts: number;
  totalRawInputTokens: number;
  totalActualInputTokens: number;
  totalRawOutputTokens: number;
  totalPrunedOutputTokens: number;
  totalSavedTokens: number;
}

export interface OverviewResponse {
  gateway: {
    name: string;
    version: string;
    defaultMode: "proxy" | "mount";
    publicBaseUrl: string;
    authRequired: boolean;
    llmConfigured: boolean;
    embedBackend: "local-onnx-q8" | "hf-onnx-q8" | "fallback-hash";
    embedModel: string;
    activeMcpSessions: number;
    activePageCursors: number;
  };
  tokens: TokenSummary;
  servers: {
    total: number;
    realCount: number;
    sandboxCount: number;
    readyCount: number;
    dormantCount: number;
  };
  recentEvents: LedgerEvent[];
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

export interface BenchmarkCompareResponse {
  assumptions: Record<string, number>;
  points: TurnComparisonPoint[];
  totals: {
    fullMountTokens: number;
    naiveDynamicTokens: number;
    liteRouterTokens: number;
    fullMountRmb: number;
    naiveDynamicRmb: number;
    liteRouterRmb: number;
    savingsVsFullPct: number;
    savingsVsNaivePct: number;
    turn1SavingsVsFullPct: number;
  };
}

export interface RouteCandidate {
  toolId: string;
  serverId: string;
  domain: string;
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

export interface RouteInspectResponse {
  queries: string[];
  domain?: string;
  lastToolId?: string;
  embedBackend: string;
  totalTools: number;
  latencyMs: number;
  bm25Ms: number;
  vectorMs: number;
  fusionMs: number;
  highConfidence: boolean;
  candidates: RouteCandidate[];
  renderedBlock: string;
  renderedTokens: number;
  markovSuggestions: Array<{ toolId: string; probability: number }>;
  topToolSchemaComparison: {
    toolId: string;
    rawJsonSchema: string;
    rawSchemaTokens: number;
    distilledTsSignature: string;
    distilledTokens: number;
    compressionPct: number;
  } | null;
}

export interface ServerStatusSnapshot {
  id: string;
  name: string;
  domain: string;
  transport: "sandbox" | "stdio" | "http";
  source: "sandbox" | "real";
  state: "dormant" | "spawning" | "ready" | "error";
  pid: number | null;
  toolCount: number;
  callCount: number;
  lastActiveAt: string | null;
  idleTtlMs: number;
  wakeLatencyMs: number | null;
  description: string;
}

export interface RolePackItem {
  id: string;
  name: string;
  track: string;
  description: string;
  toolCount: number;
  servers: ServerStatusSnapshot[];
}

export interface PacksResponse {
  totalPacks: number;
  totalServers: number;
  totalTools: number;
  packs: RolePackItem[];
}

export interface PlaygroundChatResponse {
  sessionId: string;
  turn: number;
  strategy: "turn1_zero_rtt_preroute" | "turn2_tail_soft_proxy";
  llmMode: "openai_compatible" | "deterministic_real_engine";
  answer: string;
  routeTrace: RouteInspectResponse;
  executedTool: {
    toolId: string;
    serverId: string;
    args: Record<string, unknown>;
    rawOutputTokens: number;
    prunedOutputTokens: number;
    outboundSavingsPct: number;
    truncated: boolean;
    jmespathApplied: boolean;
    cursor?: string;
    previewText: string;
  } | null;
  tokenAccounting: {
    fullMountTurnTokens: number;
    naiveDynamicTurnTokens: number;
    liteRouterTurnTokens: number;
    savingsVsFullPct: number;
    prefixCachePreserved: boolean;
  };
}

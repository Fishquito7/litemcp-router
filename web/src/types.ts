export type UserRole = "admin" | "user";
export type UserStatus = "active" | "suspended";
export type RouteScope = "all" | "custom" | "builtin";
export type SubscriptionPlanId = "starter" | "pro";
export type SubscriptionStatus = "active" | "expired";

export interface SubscriptionPlanSpec {
  id: SubscriptionPlanId;
  name: string;
  badge: string;
  monthlyPriceYuan: number;
  maxMountedTools: number | null;
  storageQuotaMb: number;
  description: string;
  features: string[];
}

export interface UserSubscription {
  planId: SubscriptionPlanId;
  status: SubscriptionStatus;
  monthlyPriceYuan: number;
  maxMountedTools: number | null;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  autoRenew: boolean;
  updatedAt: string;
}

export interface ProfileSettings {
  includeBuiltinTools: boolean;
}

export interface PublicProfilePackage {
  id: string;
  ownerUserId: string;
  originalFileName: string;
  format: "zip" | "tar.gz" | "script";
  sizeBytes: number;
  fileCount: number;
  runtime: "node" | "python" | "shell" | "unknown";
  projectSubdir: string;
  suggestedName: string;
  suggestedSlug: string;
  suggestedCommand: string;
  suggestedArgs: string[];
  entryRelativePath: string | null;
  hasPackageJson: boolean;
  hasNodeModules: boolean;
  hasRequirementsTxt: boolean;
  needsDependencyInstall: boolean;
  installStatus: "not_needed" | "pending" | "installing" | "installed" | "failed";
  installLog?: string;
  detectedFrom: string;
  createdAt: string;
  updatedAt: string;
  mountedServerIds: string[];
}

export interface UserProfileSummary {
  profileId: string;
  platform: string;
  isolationLevel: "linux_bwrap_namespace" | "profile_workspace_sandbox";
  linuxBwrapAvailable: boolean;
  linuxBwrapEnabled: boolean;
  settings: ProfileSettings;
  storage: {
    usedBytes: number;
    quotaBytes: number;
    packageCount: number;
  };
  toolQuota: {
    mountedToolsCount: number;
    maxMountedTools: number | null;
    planId: SubscriptionPlanId;
    overLimit: boolean;
  };
  packages: PublicProfilePackage[];
}

export interface PublicUser {
  id: string;
  username: string;
  email: string;
  displayName: string;
  role: UserRole;
  status: UserStatus;
  balanceYuan: number;
  grantedBalanceYuan: number;
  topupBalanceYuan: number;
  totalSpentYuan: number;
  totalRequests: number;
  totalBilledTokens: number;
  totalSavedTokens: number;
  totalSavedYuan: number;
  createdAt: string;
  lastLoginAt: string | null;
  lastActiveAt: string | null;
  subscription: UserSubscription;
  profileSettings: ProfileSettings;
}

export interface AdminUserItem extends PublicUser {
  activeKeyCount: number;
  totalKeyCount: number;
  customServerCount: number;
  mountedToolCount: number;
}

export interface PublicApiKey {
  id: string;
  userId: string;
  name: string;
  keyPrefix: string;
  status: "active" | "revoked";
  totalRequests: number;
  totalTokens: number;
  totalCostYuan: number;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface AdminApiKeyItem extends PublicApiKey {
  username: string;
  userRole: UserRole;
}

export interface UsageRecord {
  id: string;
  timestamp: string;
  dateKey: string;
  monthKey: string;
  userId: string;
  username: string;
  apiKeyId: string | null;
  apiKeyName: string;
  channel: "mcp_http" | "playground" | "api_tool_call";
  action: "search_tools" | "call_tool" | "playground";
  toolId: string;
  serverId: string;
  inputTokens: number;
  cacheHitTokens: number;
  outputTokens: number;
  rawBaselineTokens: number;
  savedTokens: number;
  baseCallFeeYuan: number;
  tokenFeeYuan: number;
  costYuan: number;
  savedYuan: number;
  latencyMs: number;
  status: "ok" | "validation_blocked" | "error";
  note?: string;
}

export interface DailyUsageBucket {
  date: string;
  dayLabel: string;
  costYuan: number;
  savedYuan: number;
  inputTokens: number;
  cacheHitTokens: number;
  outputTokens: number;
  totalTokens: number;
  rawBaselineTokens: number;
  savedTokens: number;
  requests: number;
  searchRequests: number;
  callRequests: number;
}

export interface UsageSummaryResponse {
  ok: boolean;
  user: PublicUser;
  month: string;
  apiKeyId: string;
  totals: {
    costYuan: number;
    savedYuan: number;
    requests: number;
    searchRequests: number;
    callRequests: number;
    inputTokens: number;
    cacheHitTokens: number;
    outputTokens: number;
    totalTokens: number;
    rawBaselineTokens: number;
    savedTokens: number;
    compressionRatePct: number;
    cacheHitRatePct: number;
  };
  dailySeries: DailyUsageBucket[];
  byApiKey: Array<{
    apiKeyId: string;
    apiKeyName: string;
    requests: number;
    totalTokens: number;
    savedTokens: number;
    costYuan: number;
    savedYuan: number;
  }>;
  byTool: Array<{
    toolId: string;
    serverId: string;
    requests: number;
    totalTokens: number;
    savedTokens: number;
    costYuan: number;
    avgLatencyMs: number;
  }>;
  recentLogs: UsageRecord[];
}

export interface GatewayPricingSchedule {
  billingModel: "subscription";
  currency: "CNY";
  symbol: "¥";
  signupTrialCreditYuan: number;
  plans: SubscriptionPlanSpec[];
  baselineLlmInputPer1MYuan: number;
  baselineLlmOutputPer1MYuan: number;
}

export interface BalanceTransaction {
  id: string;
  userId: string;
  type:
    | "signup_bonus"
    | "admin_topup"
    | "admin_deduct"
    | "subscription_charge"
    | "plan_upgrade"
    | "admin_plan_grant";
  amountYuan: number;
  balanceAfterYuan: number;
  operator: string;
  memo: string;
  createdAt: string;
}

export interface BillingTransactionsResponse {
  ok: boolean;
  user: PublicUser;
  mountedToolCount: number;
  storageUsedBytes: number;
  storageQuotaBytes: number;
  pricing: GatewayPricingSchedule;
  transactions: BalanceTransaction[];
}

export interface AdminOverviewResponse {
  ok: boolean;
  month: string;
  activeMcpSessions: number;
  teamStats: {
    totalUsers: number;
    standardUsers: number;
    activeUsers: number;
    activeApiKeys: number;
    totalApiKeys: number;
    totalCustomServers?: number;
    totalBalanceYuan: number;
    totalLifetimeSpentYuan: number;
    totalLifetimeRequests: number;
    totalLifetimeSavedTokens: number;
  };
  monthlySummary: Omit<UsageSummaryResponse, "ok" | "user">;
}

export interface LedgerEvent {
  id: string;
  timestamp: string;
  sessionId: string;
  userId?: string;
  username?: string;
  apiKeyId?: string | null;
  apiKeyName?: string;
  mode: "proxy";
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

export interface TokenSummary {
  totalToolsRegistered: number;
  fullCatalogTokens: number;
  builtinCatalogTokens?: number;
  customCatalogTokens?: number;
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
  user: PublicUser;
  gateway: {
    name: string;
    version: string;
    defaultMode: "proxy";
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
    customCount?: number;
    customToolCount?: number;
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
  isCustom?: boolean;
  bm25Score: number;
  bm25Rank: number | null;
  vectorScore: number;
  vectorRank: number | null;
  markovBoost: number;
  rrfScore: number;
  confidence: number;
  matchedQueries: string[];
  tsSignature: string;
  rawSchemaTokens: number;
  distilledTokens: number;
}

export interface RouteInspectResponse {
  queries: string[];
  domain?: string;
  scope?: RouteScope;
  lastToolId?: string;
  embedBackend: string;
  embedModel?: string;
  totalTools: number;
  latencyMs: number;
  bm25Ms: number;
  vectorMs: number;
  fusionMs: number;
  minConfidenceThreshold?: number;
  topRawConfidence?: number;
  filteredOutCount?: number;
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
  source: "sandbox" | "real" | "custom";
  ownerUserId?: string;
  state: "dormant" | "spawning" | "ready" | "error";
  pid: number | null;
  toolCount: number;
  callCount: number;
  lastActiveAt: string | null;
  idleTtlMs: number;
  wakeLatencyMs: number | null;
  description: string;
}

export type CustomServerTransport = "stdio" | "http";
export type CustomHttpProtocol = "streamable-http" | "sse";
export type CustomAuthType = "none" | "bearer" | "oauth";
export type OAuthGrantMode = "client_credentials" | "authorization_code";
export type OAuthConnectionStatus = "unconfigured" | "needs_auth" | "connected" | "expired";

export interface PublicCustomMcpServer {
  id: string;
  ownerUserId: string;
  slug: string;
  name: string;
  description: string;
  domain: string;
  transport: CustomServerTransport;
  enabled: boolean;
  command?: string;
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
  idleTtlMs: number;
  packageId?: string;
  profileRelativeCwd?: string;
  url?: string;
  httpProtocol?: CustomHttpProtocol;
  headers?: Record<string, string>;
  auth: {
    type: CustomAuthType;
    hasBearerToken: boolean;
    bearerTokenMasked?: string;
    bearerHeaderName?: string;
    bearerPrefix?: string;
    bearerEnvVar?: string;
    oauth?: {
      grantType: OAuthGrantMode;
      authorizationUrl?: string;
      tokenUrl?: string;
      registrationUrl?: string;
      resource?: string;
      clientId?: string;
      hasClientSecret: boolean;
      scope?: string;
      audience?: string;
      redirectUri?: string;
      oauthEnvVar?: string;
      status: OAuthConnectionStatus;
      hasRefreshToken: boolean;
      expiresAt: string | null;
    };
  };
  toolCount: number;
  tools: Array<{
    toolId: string;
    name: string;
    description: string;
    requiredParams?: string[];
  }>;
  lastSyncAt: string | null;
  lastError: string | null;
  callCount: number;
  createdAt: string;
  updatedAt: string;
  runtimeState?: "dormant" | "spawning" | "ready" | "error";
  pid?: number | null;
  wakeLatencyMs?: number | null;
  lastActiveAt?: string | null;
}

export interface AdminCustomServerItem extends PublicCustomMcpServer {
  ownerUsername: string;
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
    isCustom?: boolean;
    isError?: boolean;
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
    scopeCatalogTokens?: number;
  };
}

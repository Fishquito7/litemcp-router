export type OpcDomain =
  | "dev"
  | "manufacturing"
  | "agriculture"
  | "tourism"
  | "aigc"
  | "ecommerce"
  | "finance";

export type GatewayMode = "proxy";

export type RouteScope = "all" | "custom" | "builtin";

export type ToolEffect = "read" | "change" | "unknown";

export interface QueryPlan {
  original: string;
  search: string;
  excluded: string[];
}

export type SubscriptionPlanId = "starter" | "pro";
export type SubscriptionStatus = "active" | "expired";

export interface SubscriptionPlanSpec {
  id: SubscriptionPlanId;
  name: string;
  badge: string;
  monthlyPriceYuan: number;
  maxMountedTools: number | null; // 50 for starter, null (unlimited) for pro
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

export type ProfilePackageFormat = "zip" | "tar.gz" | "script";
export type ProfilePackageRuntime = "node" | "python" | "shell" | "unknown";
export type ProfilePackageInstallStatus = "not_needed" | "pending" | "installing" | "installed" | "failed";

export interface ProfilePackageRecord {
  id: string;
  ownerUserId: string;
  originalFileName: string;
  format: ProfilePackageFormat;
  sizeBytes: number;
  fileCount: number;
  runtime: ProfilePackageRuntime;
  projectSubdir: string; // relative subdir inside package dir ("" or top wrapper folder)
  suggestedName: string;
  suggestedSlug: string;
  suggestedCommand: string;
  suggestedArgs: string[];
  entryRelativePath: string | null;
  hasPackageJson: boolean;
  hasNodeModules: boolean;
  hasRequirementsTxt: boolean;
  needsDependencyInstall: boolean;
  installStatus: ProfilePackageInstallStatus;
  installLog?: string;
  detectedFrom: string;
  createdAt: string;
  updatedAt: string;
}

export interface PublicProfilePackage extends ProfilePackageRecord {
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
  effect?: ToolEffect;
  returnsLargePayload?: boolean;
  ownerUserId?: string;
  isCustom?: boolean;
  customServerId?: string;
}

export type CustomServerTransport = "stdio" | "http";
export type CustomHttpProtocol = "streamable-http" | "sse";
export type CustomAuthType = "none" | "bearer" | "oauth";
export type OAuthGrantMode = "client_credentials" | "authorization_code";
export type OAuthConnectionStatus = "unconfigured" | "needs_auth" | "connected" | "expired";

export interface CustomServerOAuthConfig {
  grantType: OAuthGrantMode;
  authorizationUrl?: string;
  tokenUrl?: string;
  registrationUrl?: string;
  resource?: string;
  clientId?: string;
  clientSecret?: string;
  scope?: string;
  audience?: string;
  redirectUri?: string;
  accessToken?: string;
  refreshToken?: string;
  tokenType?: string;
  expiresAt?: string | null;
  oauthEnvVar?: string;
}

export interface CustomServerAuthConfig {
  type: CustomAuthType;
  bearerToken?: string;
  bearerHeaderName?: string;
  bearerPrefix?: string;
  bearerEnvVar?: string;
  oauth?: CustomServerOAuthConfig;
}

export interface CustomMcpServerRecord {
  id: string;
  ownerUserId: string;
  slug: string;
  name: string;
  description: string;
  domain: OpcDomain;
  transport: CustomServerTransport;
  enabled: boolean;
  // stdio options
  command?: string;
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
  idleTtlMs: number;
  // Profile uploaded package binding (portable across Linux hosts)
  packageId?: string;
  profileRelativeCwd?: string;
  // http options
  url?: string;
  httpProtocol?: CustomHttpProtocol;
  headers?: Record<string, string>;
  // Auth
  auth: CustomServerAuthConfig;
  // Synced tools
  cachedTools: ConfiguredCachedTool[];
  lastSyncAt: string | null;
  lastError: string | null;
  callCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface PublicCustomServerAuth {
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
}

export interface PublicCustomMcpServer {
  id: string;
  ownerUserId: string;
  slug: string;
  name: string;
  description: string;
  domain: OpcDomain;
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
  auth: PublicCustomServerAuth;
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
  // Live runtime status merged by HTTP layer
  runtimeState?: ServerRuntimeState;
  pid?: number | null;
  wakeLatencyMs?: number | null;
  lastActiveAt?: string | null;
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
  effect?: ToolEffect;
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
    minConfidenceThreshold?: number;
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
  source: "sandbox" | "real" | "custom";
  ownerUserId?: string;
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

export interface RouteTraceResult {
  queries: string[];
  queryPlans?: QueryPlan[];
  domain?: OpcDomain;
  scope?: RouteScope;
  lastToolId?: string;
  embedBackend: EmbedBackend;
  embedModel?: string;
  totalTools: number;
  latencyMs: number;
  bm25Ms: number;
  vectorMs: number;
  fusionMs: number;
  minConfidenceThreshold: number;
  topRawConfidence: number;
  filteredOutCount: number;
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

import {
  countJsonTokens,
  countTokens,
  toNativeMcpToolSchema,
  type TokenLedger
} from "../optimizer/tokenLedger.js";
import type { SchemaDistiller } from "../optimizer/schemaDistiller.js";
import type { SouthboundProcessPool } from "../pool/processPool.js";
import { SANDBOX_TOOL_TEST_NOTICE } from "../pool/opcSandboxCatalog.js";
import type {
  OpcDomain,
  QueryPlan,
  RouteCandidate,
  RouteScope,
  RouterConfig,
  RouteTraceResult,
  ToolDefinition
} from "../types.js";
import { logger } from "../utils/logger.js";
import { Bm25ToolIndex } from "./bm25Index.js";
import { LocalSemanticEmbedder, type EmbedderInitOptions } from "./embedder.js";
import { MarkovTransitionGraph } from "./markovGraph.js";
import { planQuery, preferRead } from "./queryPlanner.js";

export interface RouteOptions {
  queries: string[];
  domain?: OpcDomain;
  scope?: RouteScope;
  topK?: number;
  lastToolId?: string;
  enablePrewarm?: boolean;
  userId?: string;
}

interface UserRouterOverlay {
  signature: string;
  tools: ToolDefinition[];
  docIsZh: boolean[];
  toolById: Map<string, ToolDefinition>;
  rawTokensById: Map<string, number>;
  distilledTokensById: Map<string, number>;
  bm25: Bm25ToolIndex;
  embeddingMatrix: Float32Array;
}

const CJK_CHAR_RE = /[\u4e00-\u9fff]/;

const GENERIC_NAMESPACE_WORDS = new Set([
  "mcp", "local", "server", "servers", "tool", "tools", "api", "service", "services",
  "client", "app", "custom", "http", "https", "stdio", "sse", "dev", "prod", "test",
  "my", "cloud", "live", "shop", "video", "farm", "ip", "echo", "ticket", "finance",
  "vision", "note", "file", "data", "read", "write", "list", "search", "query", "get",
  "set", "run", "ask", "call", "open", "close", "auto", "web", "net", "ops", "bot",
  "ai", "pro", "v1", "v2", "main", "core", "hub", "kit", "sdk", "cli", "use"
]);

interface NormalizedQueryIds {
  rawLower: string;
  compact: string;
  compactNoMcp: string;
  latinTokens: Set<string>;
  isConciseQuery: boolean;
}

function normalizeQueryIdentifiers(query: string): NormalizedQueryIds {
  const rawLower = query.trim().toLowerCase();
  const latinMatches = rawLower.match(/[a-z0-9]+/g) ?? [];
  const latinTokens = new Set<string>();
  for (const tok of latinMatches) {
    if (tok.length >= 2) latinTokens.add(tok);
    // Also support "mcpdeepwiki" / "deepwikimcp"
    if (tok.startsWith("mcp") && tok.length >= 6) {
      latinTokens.add(tok.slice(3));
    }
    if (tok.endsWith("mcp") && tok.length >= 6) {
      latinTokens.add(tok.slice(0, -3));
    }
  }
  const compact = latinMatches.join("");
  let compactNoMcp = compact;
  if (compactNoMcp.startsWith("mcp") && compactNoMcp.length >= 6) {
    compactNoMcp = compactNoMcp.slice(3);
  } else if (compactNoMcp.endsWith("mcp") && compactNoMcp.length >= 6) {
    compactNoMcp = compactNoMcp.slice(0, -3);
  }
  const cjkChars = rawLower.match(/[\u4e00-\u9fff]/g)?.length ?? 0;
  const isConciseQuery = latinMatches.length <= 2 && cjkChars <= 4;

  return { rawLower, compact, compactNoMcp, latinTokens, isConciseQuery };
}

function computeDirectIdentifierMatch(q: NormalizedQueryIds, tool: ToolDefinition): number {
  if (!q.rawLower) return 0;

  const toolIdLower = tool.toolId.toLowerCase();
  const origLower = tool.originalName.toLowerCase();

  // Tier A: Exact toolId or exact original tool name match
  if (
    q.rawLower === toolIdLower ||
    q.rawLower.includes(toolIdLower) ||
    (origLower.length >= 4 && q.rawLower === origLower) ||
    (origLower.length >= 6 && origLower.includes("_") && q.rawLower.includes(origLower))
  ) {
    return 0.92;
  }

  // Tier B: MCP server namespace / slug / display name match (e.g. "deepwiki", "DeepWiki", "mcpdeepwiki", "rea")
  const prefixLower = toolIdLower.includes("__") ? toolIdLower.split("__")[0] : "";
  const specificAliases = new Set<string>();
  const genericAliases = new Set<string>();

  const registerAlias = (raw: string | undefined, allowShortPrimary: boolean) => {
    if (!raw) return;
    const lower = raw.trim().toLowerCase();
    if (!lower) return;
    const compact = lower.replace(/[^a-z0-9]+/g, "");
    if (compact.length >= 3) {
      if (GENERIC_NAMESPACE_WORDS.has(compact)) {
        genericAliases.add(compact);
      } else {
        specificAliases.add(compact);
      }
      if (compact.endsWith("mcp") && compact.length >= 6) {
        const stripped = compact.slice(0, -3);
        if (!GENERIC_NAMESPACE_WORDS.has(stripped)) specificAliases.add(stripped);
      }
      if (compact.startsWith("mcp") && compact.length >= 6) {
        const stripped = compact.slice(3);
        if (!GENERIC_NAMESPACE_WORDS.has(stripped)) specificAliases.add(stripped);
      }
    }
    if (allowShortPrimary) {
      for (const part of lower.split(/[^a-z0-9]+/)) {
        if (part.length >= 3 && !GENERIC_NAMESPACE_WORDS.has(part)) {
          specificAliases.add(part);
        }
      }
    }
  };

  registerAlias(prefixLower, Boolean(tool.isCustom));
  if (tool.isCustom) {
    // processPool populates tagsZh with [server.name, server.slug, rawTool.name, server.transport]
    registerAlias(tool.tagsZh[0], true);
    registerAlias(tool.tagsZh[1], true);
  }

  for (const alias of specificAliases) {
    if (
      q.latinTokens.has(alias) ||
      q.compact === alias ||
      q.compactNoMcp === alias ||
      (alias.length >= 4 && q.isConciseQuery && q.compactNoMcp.includes(alias))
    ) {
      // Concise server/namespace lookups (e.g. "deepwiki", "github", "rea") always match Tier B.
      // For full natural-language sentences, only custom user-mounted MCPs receive a gentle OOV
      // recall rescue (0.45); built-in multi-tool catalogs rely on BM25 + E5 to preserve intra-server
      // ranking discrimination and calibrated confidence.
      if (q.isConciseQuery) return 0.72;
      return tool.isCustom ? 0.45 : 0;
    }
  }

  if (q.isConciseQuery) {
    for (const alias of genericAliases) {
      if (q.compact === alias || q.compactNoMcp === alias) {
        return 0.72;
      }
    }
  }

  return 0;
}

function isDocChinese(t: ToolDefinition): boolean {
  if (!t.isCustom) return true;
  const text = `${t.summaryZh} ${t.description}`;
  let cjk = 0;
  let latin = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x4e00 && code <= 0x9fff) cjk += 1;
    else if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122)) latin += 1;
  }
  return cjk > 0 && cjk * 3 >= latin;
}

function humanizeIdentifier(raw: string): string {
  return raw
    .replace(/__/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_\-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildToolIndexText(t: ToolDefinition): string {
  const reqParams = (t.inputSchema.required ?? []).join(", ");
  const paramKeys = Object.keys(t.inputSchema.properties ?? {}).slice(0, 6).join(", ");
  const tags = t.tagsZh.join(" / ");
  const cleanDescription = t.description
    .replace(`${SANDBOX_TOOL_TEST_NOTICE} `, "")
    .replace(SANDBOX_TOOL_TEST_NOTICE, "")
    .trim();
  if (t.isCustom) {
    const cleanName = humanizeIdentifier(t.originalName);
    return `${t.domainZh} | ${t.toolId} | ${cleanName} | ${tags} | ${cleanDescription} | params: ${reqParams || paramKeys}`;
  }
  return `${t.domainZh} | ${t.toolId} | ${t.summaryZh} | ${tags} | ${cleanDescription} | params: ${reqParams || paramKeys}`;
}

export class HybridSemanticRouter {
  private readonly config: RouterConfig;
  private readonly bm25: Bm25ToolIndex;
  private readonly embedder: LocalSemanticEmbedder;
  private readonly markov: MarkovTransitionGraph;
  private readonly distiller: SchemaDistiller;
  private readonly ledger: TokenLedger;
  private readonly pool: SouthboundProcessPool;

  private tools: ToolDefinition[] = [];
  private toolDocIsZh: boolean[] = [];
  private toolIndexById = new Map<string, number>();
  private embeddingMatrix: Float32Array = new Float32Array(0);
  private readonly userOverlays = new Map<string, UserRouterOverlay>();
  private readonly userOverlayBuilds = new Map<string, Promise<UserRouterOverlay | null>>();
  private initialized = false;

  constructor(deps: {
    config: RouterConfig;
    distiller: SchemaDistiller;
    ledger: TokenLedger;
    pool: SouthboundProcessPool;
  }) {
    this.config = deps.config;
    this.distiller = deps.distiller;
    this.ledger = deps.ledger;
    this.pool = deps.pool;
    this.bm25 = new Bm25ToolIndex();
    this.embedder = new LocalSemanticEmbedder(deps.config);
    this.markov = new MarkovTransitionGraph();
  }

  async init(options?: EmbedderInitOptions): Promise<void> {
    const t0 = performance.now();
    this.tools = this.pool.getAllTools();
    this.toolDocIsZh = this.tools.map(isDocChinese);
    this.toolIndexById.clear();
    this.tools.forEach((t, idx) => this.toolIndexById.set(t.toolId, idx));

    // 1. Build BM25 lexical index
    this.bm25.buildIndex(this.tools);

    // 2. Initialize ONNX / fallback embedder
    await this.embedder.init(options);

    // 3. Pre-encode all built-in tools into a contiguous L2-normalized Float32Array matrix
    const indexTexts = this.tools.map(buildToolIndexText);
    this.embeddingMatrix = await this.embedder.embedDocuments(indexTexts);
    this.userOverlays.clear();
    this.initialized = true;

    logger.info("HybridRouter", "Hybrid semantic router indexed and ready", {
      tools: this.tools.length,
      backend: this.embedder.getBackend(),
      model: this.embedder.getModelLabel(),
      dim: this.embedder.getDimension(),
      initMs: Number((performance.now() - t0).toFixed(1))
    });
  }

  invalidateUserOverlay(userId: string): void {
    this.userOverlays.delete(userId);
    this.userOverlayBuilds.delete(userId);
  }

  /**
   * Asynchronously pre-computes & caches a user's custom tool ONNX overlay right after sync,
   * so large custom servers (e.g. 285 tools) route in <10ms on the very first search.
   */
  async warmUserOverlay(userId: string): Promise<void> {
    if (!this.initialized) return;
    try {
      await this.getOrBuildUserOverlay(userId);
    } catch (err) {
      logger.warn("HybridRouter", "Background user overlay warmup failed", {
        userId,
        error: err instanceof Error ? err.message : String(err)
      });
    }
  }

  private async getOrBuildUserOverlay(userId?: string): Promise<UserRouterOverlay | null> {
    if (!userId) return null;
    const customTools = this.pool.getUserCustomTools(userId);
    if (customTools.length === 0) {
      this.userOverlays.delete(userId);
      return null;
    }

    const signature = customTools
      .map(
        (t) =>
          `${t.toolId}:${t.serverId}:${t.description.length}:${Object.keys(t.inputSchema.properties ?? {}).join(",")}`
      )
      .join("|");

    const existing = this.userOverlays.get(userId);
    if (existing && existing.signature === signature) {
      return existing;
    }

    const inFlight = this.userOverlayBuilds.get(userId);
    if (inFlight) {
      return inFlight;
    }

    const buildPromise = (async (): Promise<UserRouterOverlay | null> => {
      const bm25 = new Bm25ToolIndex();
      bm25.buildIndex(customTools);

      const indexTexts = customTools.map(buildToolIndexText);
      // Persist disk cache for large custom toolsets (>= 20 tools, e.g. 285-tool servers) so restarts are instant
      const embeddingMatrix = await this.embedder.embedDocuments(indexTexts, {
        skipDiskCache: customTools.length < 20
      });

      const toolById = new Map<string, ToolDefinition>();
      const rawTokensById = new Map<string, number>();
      const distilledTokensById = new Map<string, number>();
      for (const t of customTools) {
        toolById.set(t.toolId, t);
        rawTokensById.set(t.toolId, countJsonTokens(toNativeMcpToolSchema(t)));
        distilledTokensById.set(t.toolId, countTokens(this.distiller.distillSignature(t)));
      }

      const overlay: UserRouterOverlay = {
        signature,
        tools: customTools,
        docIsZh: customTools.map(isDocChinese),
        toolById,
        rawTokensById,
        distilledTokensById,
        bm25,
        embeddingMatrix
      };
      this.userOverlays.set(userId, overlay);
      return overlay;
    })();

    this.userOverlayBuilds.set(userId, buildPromise);
    try {
      return await buildPromise;
    } finally {
      if (this.userOverlayBuilds.get(userId) === buildPromise) {
        this.userOverlayBuilds.delete(userId);
      }
    }
  }

  async getUserCustomSchemaTokens(userId?: string): Promise<number> {
    if (!userId) return 0;
    const overlay = await this.getOrBuildUserOverlay(userId);
    if (!overlay) return 0;
    let sum = 0;
    for (const v of overlay.rawTokensById.values()) sum += v;
    return sum;
  }

  getEmbedBackend() {
    return this.embedder.getBackend();
  }

  getEmbedModelLabel(): string {
    return this.embedder.getModelLabel();
  }

  getMarkovGraph(): MarkovTransitionGraph {
    return this.markov;
  }

  recordToolTransition(prevToolId: string | undefined, nextToolId: string): void {
    this.markov.recordTransition(prevToolId, nextToolId);
  }

  private computeCalibratedConfidence(params: {
    vectorScore: number;
    meanCos: number;
    stdCos: number;
    sampleCount: number;
    bm25Score: number;
    queryHasCjk: boolean;
    docIsZh: boolean;
  }): number {
    const { vectorScore, meanCos, stdCos, sampleCount, bm25Score, queryHasCjk, docIsZh } = params;
    const cal = this.embedder.getCalibrationProfile();
    const span = Math.max(0.02, cal.vecCeiling - cal.vecNoiseFloor);
    const hasStats = sampleCount >= 15 && stdCos > 1e-6;
    const isE5Scale = cal.vecNoiseFloor >= 0.70;

    // 1. Calibrated semantic similarity [0..1]
    //    In multilingual-e5-small, English queries have a ~0.04–0.05 lower cosine baseline than
    //    Chinese queries (especially EN->ZH cross-lingual pairs, where neg≈0.756 and pos≈0.830
    //    while ZH->ZH has neg≈0.814 and pos≈0.897). Adjust the E5 floor & combine with relative
    //    margin above the query's language-matched background mean to keep both high English recall
    //    and strict negative rejection.
    let vecAbs: number;
    let effectiveFloor = cal.vecNoiseFloor;
    if (!queryHasCjk && isE5Scale) {
      const baseEnFloor = docIsZh ? cal.vecNoiseFloor - 0.048 : cal.vecNoiseFloor - 0.038;
      effectiveFloor = baseEnFloor;
      const effectiveCeiling = baseEnFloor + span;
      const absRaw = Math.max(0, Math.min(1, (vectorScore - baseEnFloor) / Math.max(0.02, effectiveCeiling - baseEnFloor)));
      if (hasStats) {
        const delta = vectorScore - meanCos;
        const relRaw = Math.max(0, Math.min(1, (delta - 0.036) / 0.042));
        vecAbs = vectorScore >= baseEnFloor ? Math.sqrt(Math.max(absRaw, 0.25 * relRaw) * relRaw) : 0;
      } else {
        // Small catalog (<15 tools): use slightly stricter absolute floor without background z-stats
        const smallFloor = baseEnFloor + 0.014;
        vecAbs = Math.max(0, Math.min(1, (vectorScore - smallFloor) / Math.max(0.02, effectiveCeiling - smallFloor)));
      }
    } else {
      vecAbs = Math.max(0, Math.min(1, (vectorScore - cal.vecNoiseFloor) / span));
    }

    // 2. Distributional peak salience (z-score above language-matched catalog background)
    const z = hasStats ? (vectorScore - meanCos) / stdCos : vecAbs * 6.0;
    const vecZ = Math.max(0, Math.min(1, (z - 1.8) / 2.6));

    // 3. Semantic confidence requires above-floor cosine reinforced by peak salience
    const semConf = vecAbs > 0 ? vecAbs * (0.55 + 0.45 * vecZ) : 0;

    // 4. Calibrated BM25 lexical evidence (deadzone < 65 filters accidental 1-word noise)
    const bmEff = Math.max(0, bm25Score - 65);
    const bmConf = bmEff / (bmEff + 180);

    // 5. Dual-signal fusion
    let conf = 0.52 * semConf + 0.48 * bmConf;

    if (!queryHasCjk && isE5Scale) {
      const delta = vectorScore - meanCos;
      // 5a-EN. Pure-semantic English rescue (EN->ZH zero-overlap & EN->EN colloquial queries)
      if (vecAbs >= 0.30 && (!hasStats || (z >= 2.5 && delta >= 0.042))) {
        const crossEnConf = Math.min(
          0.95,
          0.37 + (vecAbs - 0.30) * 0.82 + Math.max(0, Math.min(0.18, (z - 2.5) * 0.045))
        );
        conf = Math.max(conf, crossEnConf, semConf * 0.90);
      }
      // 5a2-EN. Dense homogeneous English custom MCP cluster rescue (e.g. 285-tool REA where
      //         85% same-domain tools pull meanCos up to ~0.815 and compress delta to ~0.035–0.041
      //         while absolute cosine sits at >= 0.846, well above all English negatives <= 0.836).
      if (!docIsZh && vectorScore >= effectiveFloor + 0.036 && (!hasStats || (z >= 2.4 && delta >= 0.032))) {
        const absScore = Math.max(0, Math.min(1, (vectorScore - effectiveFloor) / span));
        const clusterConf = Math.min(
          0.92,
          0.38 + Math.max(0, absScore - 0.5) * 0.78 + Math.max(0, Math.min(0.16, (z - 2.4) * 0.05))
        );
        conf = Math.max(conf, clusterConf);
      }
      // 5b-EN. Strong lexical + semantic outlier rescue with English-calibrated floor
      if (bmConf >= 0.48 && (!hasStats || z >= 2.3) && vectorScore >= effectiveFloor - 0.015) {
        conf = Math.max(conf, 0.39 + 0.48 * bmConf);
      }
      // 5c-EN. Dual-path consensus boost when BOTH semantic & lexical agree
      if (bmConf >= 0.24 && vecAbs >= 0.22) {
        conf = Math.min(0.99, conf + 0.18 * Math.sqrt(bmConf * Math.max(semConf, vecAbs)));
      }
    } else {
      // 5a-ZH. Pure-semantic cross-lingual rescue (Zh -> En queries with 0 BM25 overlap,
      //     including large single-domain custom MCP clusters like 285-tool REA where domain elevation
      //     raises catalog meanCos and compresses z-score while vecAbs stays >= 0.34).
      if (vecAbs >= 0.34 && (!hasStats || z >= 2.15)) {
        const crossLingualConf = Math.min(
          0.95,
          0.37 + (vecAbs - 0.34) * 0.82 + Math.max(0, Math.min(0.18, (z - 2.15) * 0.045))
        );
        conf = Math.max(conf, crossLingualConf, semConf * 0.90);
      }
      // 5b-ZH. Strong lexical + statistical semantic outlier rescue
      if (bmConf >= 0.50 && (!hasStats || z >= 3.0) && vectorScore >= cal.vecNoiseFloor - 0.03) {
        conf = Math.max(conf, 0.40 + 0.48 * bmConf);
      }
      // 5c-ZH. Dual-path consensus boost when BOTH semantic & lexical agree on the same tool
      if (bmConf >= 0.28 && vecAbs >= 0.25) {
        conf = Math.min(0.99, conf + 0.16 * Math.sqrt(bmConf * Math.max(semConf, vecAbs)));
      }
    }

    return Number(Math.max(0, Math.min(0.99, conf)).toFixed(4));
  }

  private async scoreSingleQuery(
    query: string,
    domain: OpcDomain | undefined,
    lastToolId: string | undefined,
    overlay: UserRouterOverlay | null,
    includeBuiltin: boolean,
    minConfidenceThreshold: number,
    topK: number
  ): Promise<{
    plan: QueryPlan;
    ranked: Array<{
      tool: ToolDefinition;
      bm25Score: number;
      bm25Rank: number | null;
      vectorScore: number;
      vectorRank: number | null;
      markovBoost: number;
      rrfScore: number;
      confidence: number;
      rankScore: number;
    }>;
    bm25Ms: number;
    vectorMs: number;
    fusionMs: number;
  }> {
    const k = this.config.router.rrfK; // 20
    const wBm25 = this.config.router.bm25Weight; // 0.45
    const wVec = this.config.router.vectorWeight; // 0.55
    const alpha = this.config.router.markovAlpha; // 0.015
    const maxPossibleRrf = 1 / (k + 1);

    // 0. Conservative pre-retrieval query planning (strips trailing explicit negative actions
    //    into `plan.excluded` for search ONLY; never mutates `plan.original`).
    const plan = planQuery(query);
    const searchQuery = plan.search;

    // 1. BM25 retrieval across built-in catalog + strictly isolated user custom overlay
    const tBm0 = performance.now();
    const globalBm25Hits = includeBuiltin ? this.bm25.search(searchQuery, domain, 40) : [];
    const userBm25Hits = overlay ? overlay.bm25.search(searchQuery, domain, 40) : [];
    const combinedBm25 = [...globalBm25Hits, ...userBm25Hits].sort((a, b) => b.score - a.score);
    const bm25Ms = performance.now() - tBm0;

    const bm25Map = new Map<string, { score: number; rank: number }>();
    const bmLimit = Math.min(combinedBm25.length, 40);
    for (let r = 0; r < bmLimit; r++) {
      const hit = combinedBm25[r];
      if (!bm25Map.has(hit.toolId)) {
        bm25Map.set(hit.toolId, { score: hit.score, rank: r + 1 });
      }
    }

    // 2. Dense vector dot product on global matrix + user custom matrix
    const tVec0 = performance.now();
    const queryHasCjk = CJK_CHAR_RE.test(searchQuery);
    const qVec = await this.embedder.embedQuery(searchQuery);
    const dim = this.embedder.getDimension();
    const mat = this.embeddingMatrix;

    const vecScored: Array<{ tool: ToolDefinition; score: number; docIsZh: boolean }> = [];
    const cosAllMap = new Map<string, number>();
    const docIsZhMap = new Map<string, boolean>();
    let cosSum = 0;
    let cosSqSum = 0;
    let cosCount = 0;
    let zhSum = 0;
    let zhSqSum = 0;
    let zhCount = 0;
    let enSum = 0;
    let enSqSum = 0;
    let enCount = 0;

    if (includeBuiltin) {
      for (let i = 0; i < this.tools.length; i++) {
        const tool = this.tools[i];
        const docZh = this.toolDocIsZh[i] ?? true;
        let dot = 0;
        const offset = i * dim;
        for (let d = 0; d < dim; d++) {
          dot += qVec[d] * mat[offset + d];
        }
        cosSum += dot;
        cosSqSum += dot * dot;
        cosCount += 1;
        if (docZh) {
          zhSum += dot;
          zhSqSum += dot * dot;
          zhCount += 1;
        } else {
          enSum += dot;
          enSqSum += dot * dot;
          enCount += 1;
        }
        if (domain && tool.domain !== domain) continue;
        cosAllMap.set(tool.toolId, dot);
        docIsZhMap.set(tool.toolId, docZh);
        vecScored.push({ tool, score: dot, docIsZh: docZh });
      }
    }

    if (overlay) {
      const uMat = overlay.embeddingMatrix;
      for (let i = 0; i < overlay.tools.length; i++) {
        const tool = overlay.tools[i];
        const docZh = overlay.docIsZh[i] ?? false;
        let dot = 0;
        const offset = i * dim;
        for (let d = 0; d < dim; d++) {
          dot += qVec[d] * uMat[offset + d];
        }
        cosSum += dot;
        cosSqSum += dot * dot;
        cosCount += 1;
        if (docZh) {
          zhSum += dot;
          zhSqSum += dot * dot;
          zhCount += 1;
        } else {
          enSum += dot;
          enSqSum += dot * dot;
          enCount += 1;
        }
        if (domain && tool.domain !== domain) continue;
        cosAllMap.set(tool.toolId, dot);
        docIsZhMap.set(tool.toolId, docZh);
        vecScored.push({ tool, score: dot, docIsZh: docZh });
      }
    }

    const buildStats = (sum: number, sqSum: number, count: number) => {
      const mean = count > 0 ? sum / count : 0;
      const variance = count > 0 ? Math.max(0, sqSum / count - mean * mean) : 0;
      return { mean, std: Math.sqrt(variance), count };
    };
    const allStats = buildStats(cosSum, cosSqSum, cosCount);
    const zhStats = buildStats(zhSum, zhSqSum, zhCount);
    const enStats = buildStats(enSum, enSqSum, enCount);
    const getGroupStats = (docZh: boolean) =>
      docZh
        ? zhStats.count >= 15
          ? zhStats
          : allStats
        : enStats.count >= 15
          ? enStats
          : allStats;

    vecScored.sort((a, b) => b.score - a.score);
    const vectorMs = performance.now() - tVec0;

    // When an English query searches a mixed ZH+EN catalog, raw cosines on English custom tools
    // sit ~0.04 higher than on Chinese built-in tools; rank dense recall by group-normalized z-score
    // (while still retaining top raw cosine hits) so neither pool drowns out the other.
    const mixedBilingualEnQuery = !queryHasCjk && zhStats.count >= 15 && enStats.count >= 15;
    const vecRankMap = new Map<string, { score: number; rank: number }>();
    const vecLimit = Math.min(vecScored.length, 40);
    if (mixedBilingualEnQuery) {
      const byGroupZ = vecScored
        .map((item) => {
          const st = getGroupStats(item.docIsZh);
          const z = st.std > 1e-6 ? (item.score - st.mean) / st.std : item.score;
          return { item, z };
        })
        .sort((a, b) => b.z - a.z);
      for (let r = 0; r < Math.min(byGroupZ.length, 40); r++) {
        const entry = byGroupZ[r].item;
        if (!vecRankMap.has(entry.tool.toolId)) {
          vecRankMap.set(entry.tool.toolId, { score: entry.score, rank: r + 1 });
        }
      }
      // Also ensure top raw-cosine candidates enter the candidate set
      for (let r = 0; r < Math.min(vecScored.length, 25); r++) {
        const entry = vecScored[r];
        if (!vecRankMap.has(entry.tool.toolId)) {
          vecRankMap.set(entry.tool.toolId, { score: entry.score, rank: vecRankMap.size + 1 });
        }
      }
    } else {
      for (let r = 0; r < vecLimit; r++) {
        const toolId = vecScored[r].tool.toolId;
        if (!vecRankMap.has(toolId)) {
          vecRankMap.set(toolId, { score: vecScored[r].score, rank: r + 1 });
        }
      }
    }

    // 3. RRF + Markov Co-occurrence Fusion + Direct Identifier / Namespace Match + Calibrated Confidence
    const tFus0 = performance.now();
    const normQuery = normalizeQueryIdentifiers(searchQuery);
    const directMatchMap = new Map<string, number>();
    const directCandidates: Array<{ toolId: string; match: number; vec: number }> = [];
    const scanForDirectMatch = (list: ToolDefinition[]) => {
      for (const tool of list) {
        if (domain && tool.domain !== domain) continue;
        const m = computeDirectIdentifierMatch(normQuery, tool);
        if (m > 0) {
          directMatchMap.set(tool.toolId, m);
          directCandidates.push({ toolId: tool.toolId, match: m, vec: cosAllMap.get(tool.toolId) ?? 0 });
        }
      }
    };
    if (includeBuiltin) scanForDirectMatch(this.tools);
    if (overlay) scanForDirectMatch(overlay.tools);
    directCandidates.sort((a, b) => b.match - a.match || b.vec - a.vec);

    const candidateIds = new Set<string>([...bm25Map.keys(), ...vecRankMap.keys()]);
    for (const dc of directCandidates.slice(0, 16)) {
      candidateIds.add(dc.toolId);
    }

    const fused: Array<{
      tool: ToolDefinition;
      bm25Score: number;
      bm25Rank: number | null;
      vectorScore: number;
      vectorRank: number | null;
      markovBoost: number;
      rrfScore: number;
      confidence: number;
      rankScore: number;
    }> = [];

    for (const toolId of candidateIds) {
      const userTool = overlay?.toolById.get(toolId);
      const globalIdx = includeBuiltin ? this.toolIndexById.get(toolId) : undefined;
      const tool = userTool ?? (globalIdx !== undefined ? this.tools[globalIdx] : undefined);
      if (!tool) continue;
      if (domain && tool.domain !== domain) continue;

      const bm = bm25Map.get(toolId);
      const vc = vecRankMap.get(toolId);
      const rawCos = vc ? vc.score : (cosAllMap.get(toolId) ?? 0);
      const docZh = docIsZhMap.get(toolId) ?? isDocChinese(tool);
      const groupSt = getGroupStats(docZh);
      const bmTerm = bm ? wBm25 / (k + bm.rank) : 0;
      const vecTerm = vc ? wVec / (k + vc.rank) : 0;
      const markovProb = this.markov.getProbability(lastToolId, toolId);
      const markovBoost = alpha * markovProb;
      const rrfScore = bmTerm + vecTerm + markovBoost;

      let confidence = this.computeCalibratedConfidence({
        vectorScore: rawCos,
        meanCos: groupSt.mean,
        stdCos: groupSt.std,
        sampleCount: groupSt.count,
        bm25Score: bm ? bm.score : 0,
        queryHasCjk,
        docIsZh: docZh
      });

      const directMatch = directMatchMap.get(toolId) ?? 0;
      let directRankBonus = 0;
      if (directMatch >= 0.9) {
        confidence = Number(Math.min(0.99, Math.max(confidence, 0.9 + 0.08 * confidence)).toFixed(4));
        directRankBonus = 0.18 * directMatch;
      } else if (directMatch >= 0.7) {
        const vecTie = Math.max(0, Math.min(1, (rawCos - 0.74) / 0.16));
        const bmTie = Math.max(0, Math.min(1, (bm ? bm.score : 0) / 250));
        const directFloor = 0.58 + 0.22 * vecTie + 0.10 * bmTie;
        confidence = Number(Math.min(0.90, Math.max(confidence, directFloor)).toFixed(4));
        directRankBonus = 0.12 * directMatch;
      } else if (directMatch >= 0.4) {
        // Gentle custom-MCP namespace rescue on natural-language queries (preserves intra-server ranking)
        const vecTie = Math.max(0, Math.min(1, (rawCos - 0.74) / 0.16));
        const bmTie = Math.max(0, Math.min(1, (bm ? bm.score : 0) / 250));
        const rescueFloor = 0.22 + 0.28 * vecTie + 0.16 * bmTie;
        confidence = Number(Math.min(0.95, Math.max(confidence, Math.min(0.62, rescueFloor))).toFixed(4));
        directRankBonus = 0.06;
      }

      const normRrf = Math.min(1, (bmTerm + vecTerm) / maxPossibleRrf);
      const rankScore = 0.65 * confidence + 0.35 * normRrf + 0.12 * markovProb + directRankBonus;

      fused.push({
        tool,
        bm25Score: bm ? bm.score : 0,
        bm25Rank: bm ? bm.rank : null,
        vectorScore: Number(rawCos.toFixed(4)),
        vectorRank: vc ? vc.rank : null,
        markovBoost: Number(markovBoost.toFixed(5)),
        rrfScore: Number(rrfScore.toFixed(5)),
        confidence,
        rankScore: Number(rankScore.toFixed(5))
      });
    }

    fused.sort((a, b) => {
      if (b.rankScore !== a.rankScore) return b.rankScore - a.rankScore;
      if (b.confidence !== a.confidence) return b.confidence - a.confidence;
      return b.vectorScore - a.vectorScore;
    });

    // 4. Object-aware read-first rerank on the top qualified candidates (never alters scores or membership)
    const qualifiedHead: typeof fused = [];
    const remainder: typeof fused = [];
    const rerankWindow = Math.max(topK, 6);
    for (const item of fused) {
      if (qualifiedHead.length < rerankWindow && item.confidence >= minConfidenceThreshold) {
        qualifiedHead.push(item);
      } else {
        remainder.push(item);
      }
    }
    const reorderedHead = preferRead(
      plan,
      qualifiedHead,
      (item) => item.tool.toolId,
      (item) => item.tool.effect ?? "unknown"
    );
    const finalRanked = [...reorderedHead, ...remainder];
    const fusionMs = performance.now() - tFus0;

    return { plan, ranked: finalRanked, bm25Ms, vectorMs, fusionMs };
  }

  async route(options: RouteOptions): Promise<RouteTraceResult> {
    if (!this.initialized) {
      await this.init();
    }

    const tStart = performance.now();
    const effectiveScope: RouteScope =
      options.scope ?? (this.pool.shouldIncludeBuiltinTools(options.userId) ? "all" : "custom");
    const includeBuiltin = effectiveScope !== "custom";
    const includeCustom = effectiveScope !== "builtin";
    const overlay = includeCustom ? await this.getOrBuildUserOverlay(options.userId) : null;
    const totalVisibleTools =
      (includeBuiltin ? this.tools.length : 0) + (overlay ? overlay.tools.length : 0);
    const minConfidenceThreshold = this.config.router.minConfidenceThreshold ?? 0.1;

    const queries = options.queries
      .map((q) => q.trim())
      .filter((q) => q.length > 0)
      .slice(0, 4);

    const topK = Math.max(
      1,
      Math.min(this.config.router.maxTopK, options.topK ?? this.config.router.defaultTopK)
    );

    let totalBm25Ms = 0;
    let totalVectorMs = 0;
    let totalFusionMs = 0;

    const perQueryLists: Array<{
      query: string;
      plan: QueryPlan;
      ranked: Awaited<ReturnType<HybridSemanticRouter["scoreSingleQuery"]>>["ranked"];
    }> = [];

    for (const q of queries) {
      const res = await this.scoreSingleQuery(
        q,
        options.domain,
        options.lastToolId,
        overlay,
        includeBuiltin,
        minConfidenceThreshold,
        topK
      );
      totalBm25Ms += res.bm25Ms;
      totalVectorMs += res.vectorMs;
      totalFusionMs += res.fusionMs;
      perQueryLists.push({ query: q, plan: res.plan, ranked: res.ranked });
    }

    const mergedMap = new Map<
      string,
      {
        tool: ToolDefinition;
        bm25Score: number;
        bm25Rank: number | null;
        vectorScore: number;
        vectorRank: number | null;
        markovBoost: number;
        rrfScore: number;
        confidence: number;
        rankScore: number;
        matchedQueries: string[];
        bestQueryRank: number;
      }
    >();

    const maxDepth = Math.max(topK * 2, 10);
    for (let depth = 0; depth < maxDepth; depth++) {
      for (const list of perQueryLists) {
        const entry = list.ranked[depth];
        if (!entry) continue;
        const existing = mergedMap.get(entry.tool.toolId);
        if (!existing) {
          mergedMap.set(entry.tool.toolId, {
            ...entry,
            matchedQueries: [list.query],
            bestQueryRank: depth + 1
          });
        } else {
          if (!existing.matchedQueries.includes(list.query)) {
            existing.matchedQueries.push(list.query);
          }
          if (entry.confidence > existing.confidence || (entry.confidence === existing.confidence && entry.rankScore > existing.rankScore)) {
            existing.confidence = entry.confidence;
            existing.rankScore = entry.rankScore;
            existing.rrfScore = entry.rrfScore;
            existing.bm25Score = entry.bm25Score;
            existing.bm25Rank = entry.bm25Rank;
            existing.vectorScore = entry.vectorScore;
            existing.vectorRank = entry.vectorRank;
            existing.markovBoost = Math.max(existing.markovBoost, entry.markovBoost);
          }
          existing.bestQueryRank = Math.min(existing.bestQueryRank, depth + 1);
        }
      }
    }

    const mergedAll = Array.from(mergedMap.values()).sort((a, b) => {
      // Preserve per-query rank order (including object-aware read-first reranking) first
      if (a.bestQueryRank !== b.bestQueryRank) {
        return a.bestQueryRank - b.bestQueryRank;
      }
      if (b.rankScore !== a.rankScore) return b.rankScore - a.rankScore;
      return b.confidence - a.confidence;
    });

    const topRawConfidence = mergedAll.reduce((mx, item) => Math.max(mx, item.confidence), 0);
    const qualified = mergedAll.filter((item) => item.confidence >= minConfidenceThreshold);
    const filteredOutCount = mergedAll.length - qualified.length;
    const selected = qualified.slice(0, topK);

    const candidates: RouteCandidate[] = selected.map((item) => {
      const tsSignature = this.distiller.distillSignature(item.tool);
      const rawSchemaTokens = item.tool.isCustom
        ? (overlay?.rawTokensById.get(item.tool.toolId) ?? countJsonTokens(toNativeMcpToolSchema(item.tool)))
        : this.ledger.getToolRawSchemaTokens(item.tool.toolId);
      const distilledTokens = item.tool.isCustom
        ? (overlay?.distilledTokensById.get(item.tool.toolId) ?? countTokens(tsSignature))
        : this.ledger.getToolDistilledTokens(item.tool.toolId);
      return {
        toolId: item.tool.toolId,
        serverId: item.tool.serverId,
        domain: item.tool.domain,
        domainZh: item.tool.domainZh,
        description: item.tool.description,
        summaryZh: item.tool.summaryZh,
        isCustom: Boolean(item.tool.isCustom),
        bm25Score: item.bm25Score,
        bm25Rank: item.bm25Rank,
        vectorScore: item.vectorScore,
        vectorRank: item.vectorRank,
        markovBoost: item.markovBoost,
        rrfScore: item.rrfScore,
        confidence: item.confidence,
        matchedQueries: item.matchedQueries,
        tsSignature,
        rawSchemaTokens,
        distilledTokens
      };
    });

    const totalLatencyMs = Number((performance.now() - tStart).toFixed(2));
    const backendLabel =
      this.embedder.getBackend() === "fallback-hash"
        ? "Hybrid BM25+HashDense"
        : `Hybrid BM25+${this.embedder.getModelLabel()}`;

    const selectedToolMap = new Map(selected.map((s) => [s.tool.toolId, s.tool]));
    const rendered = this.distiller.renderSearchBlock({
      candidates: candidates.map((c) => {
        const tool = selectedToolMap.get(c.toolId)!;
        return { tool, score: c.confidence, tsSignature: c.tsSignature };
      }),
      totalRegistered: totalVisibleTools,
      latencyMs: totalLatencyMs,
      backendLabel,
      minConfidenceThreshold,
      topRawConfidence
    });

    const highConfThresh =
      this.config.router.highConfidenceThreshold > 0.1
        ? this.config.router.highConfidenceThreshold
        : 0.55;
    const highConfidence = candidates.length > 0 && candidates[0].confidence >= highConfThresh;

    // Async prewarm if top match targets a dormant real or user-hosted MCP server
    if (options.enablePrewarm !== false && candidates.length > 0 && highConfidence) {
      const topTool = selectedToolMap.get(candidates[0].toolId);
      if (topTool?.isCustom && topTool.ownerUserId && topTool.customServerId) {
        this.pool.prewarmUserServer(topTool.ownerUserId, topTool.customServerId);
      } else if (this.pool.isRealServer(candidates[0].serverId)) {
        this.pool.prewarm(candidates[0].serverId);
      }
    }

    return {
      queries,
      queryPlans: perQueryLists.map((item) => item.plan),
      domain: options.domain,
      scope: effectiveScope,
      lastToolId: options.lastToolId,
      embedBackend: this.embedder.getBackend(),
      embedModel: this.embedder.getModelLabel(),
      totalTools: totalVisibleTools,
      latencyMs: totalLatencyMs,
      bm25Ms: Number(totalBm25Ms.toFixed(2)),
      vectorMs: Number(totalVectorMs.toFixed(2)),
      fusionMs: Number(totalFusionMs.toFixed(2)),
      minConfidenceThreshold,
      topRawConfidence: Number(topRawConfidence.toFixed(4)),
      filteredOutCount,
      highConfidence,
      candidates,
      renderedBlock: rendered.text,
      renderedTokens: rendered.tokens
    };
  }
}

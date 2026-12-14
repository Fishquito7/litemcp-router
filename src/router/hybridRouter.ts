import type { SchemaDistiller } from "../optimizer/schemaDistiller.js";
import type { TokenLedger } from "../optimizer/tokenLedger.js";
import type { SouthboundProcessPool } from "../pool/processPool.js";
import type {
  OpcDomain,
  RouteCandidate,
  RouterConfig,
  RouteTraceResult,
  ToolDefinition
} from "../types.js";
import { logger } from "../utils/logger.js";
import { Bm25ToolIndex } from "./bm25Index.js";
import { LocalSemanticEmbedder, type EmbedderInitOptions } from "./embedder.js";
import { MarkovTransitionGraph } from "./markovGraph.js";

export interface RouteOptions {
  queries: string[];
  domain?: OpcDomain;
  topK?: number;
  lastToolId?: string;
  enablePrewarm?: boolean;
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
  private toolIndexById = new Map<string, number>();
  private embeddingMatrix: Float32Array = new Float32Array(0);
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
    this.toolIndexById.clear();
    this.tools.forEach((t, idx) => this.toolIndexById.set(t.toolId, idx));

    // 1. Build BM25 lexical index
    this.bm25.buildIndex(this.tools);

    // 2. Initialize ONNX / fallback embedder
    await this.embedder.init(options);

    // 3. Pre-encode all tools into a contiguous L2-normalized Float32Array matrix
    const indexTexts = this.tools.map((t) => {
      const reqParams = (t.inputSchema.required ?? []).join(", ");
      const paramKeys = Object.keys(t.inputSchema.properties ?? {}).slice(0, 6).join(", ");
      const tags = t.tagsZh.join(" / ");
      return `${t.domainZh} | ${t.toolId} | ${t.summaryZh} | ${tags} | ${t.description} | params: ${reqParams || paramKeys}`;
    });
    this.embeddingMatrix = await this.embedder.embedDocuments(indexTexts);
    this.initialized = true;

    logger.info("HybridRouter", "Hybrid semantic router indexed and ready", {
      tools: this.tools.length,
      backend: this.embedder.getBackend(),
      model: this.embedder.getModelLabel(),
      dim: this.embedder.getDimension(),
      initMs: Number((performance.now() - t0).toFixed(1))
    });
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

  private async scoreSingleQuery(
    query: string,
    domain: OpcDomain | undefined,
    lastToolId: string | undefined
  ): Promise<{
    ranked: Array<{
      tool: ToolDefinition;
      bm25Score: number;
      bm25Rank: number | null;
      vectorScore: number;
      vectorRank: number | null;
      markovBoost: number;
      rrfScore: number;
    }>;
    bm25Ms: number;
    vectorMs: number;
    fusionMs: number;
  }> {
    const k = this.config.router.rrfK; // 20
    const wBm25 = this.config.router.bm25Weight; // 0.45
    const wVec = this.config.router.vectorWeight; // 0.55
    const alpha = this.config.router.markovAlpha; // 0.015

    // 1. BM25 retrieval
    const tBm0 = performance.now();
    const bm25Hits = this.bm25.search(query, domain, 40);
    const bm25Ms = performance.now() - tBm0;

    const bm25Map = new Map<string, { score: number; rank: number }>();
    for (const hit of bm25Hits) {
      bm25Map.set(hit.toolId, { score: hit.score, rank: hit.rank });
    }

    // 2. Dense vector dot product on contiguous Float32Array matrix
    const tVec0 = performance.now();
    const qVec = await this.embedder.embedQuery(query);
    const dim = this.embedder.getDimension();
    const mat = this.embeddingMatrix;

    const vecScored: Array<{ idx: number; score: number }> = [];
    for (let i = 0; i < this.tools.length; i++) {
      if (domain && this.tools[i].domain !== domain) continue;
      let dot = 0;
      const offset = i * dim;
      for (let d = 0; d < dim; d++) {
        dot += qVec[d] * mat[offset + d];
      }
      vecScored.push({ idx: i, score: dot });
    }
    vecScored.sort((a, b) => b.score - a.score);
    const vectorMs = performance.now() - tVec0;

    const vecRankMap = new Map<string, { score: number; rank: number }>();
    const vecLimit = Math.min(vecScored.length, 40);
    for (let r = 0; r < vecLimit; r++) {
      const toolId = this.tools[vecScored[r].idx].toolId;
      vecRankMap.set(toolId, { score: vecScored[r].score, rank: r + 1 });
    }

    // 3. RRF + Markov Co-occurrence Fusion
    const tFus0 = performance.now();
    const candidateIds = new Set<string>([...bm25Map.keys(), ...vecRankMap.keys()]);
    const fused: Array<{
      tool: ToolDefinition;
      bm25Score: number;
      bm25Rank: number | null;
      vectorScore: number;
      vectorRank: number | null;
      markovBoost: number;
      rrfScore: number;
    }> = [];

    for (const toolId of candidateIds) {
      const idx = this.toolIndexById.get(toolId);
      if (idx === undefined) continue;
      const tool = this.tools[idx];
      if (domain && tool.domain !== domain) continue;

      const bm = bm25Map.get(toolId);
      const vc = vecRankMap.get(toolId);
      const bmTerm = bm ? wBm25 / (k + bm.rank) : 0;
      const vecTerm = vc ? wVec / (k + vc.rank) : 0;
      const markovProb = this.markov.getProbability(lastToolId, toolId);
      const markovBoost = alpha * markovProb;
      const rrfScore = bmTerm + vecTerm + markovBoost;

      fused.push({
        tool,
        bm25Score: bm ? bm.score : 0,
        bm25Rank: bm ? bm.rank : null,
        vectorScore: vc ? Number(vc.score.toFixed(4)) : 0,
        vectorRank: vc ? vc.rank : null,
        markovBoost: Number(markovBoost.toFixed(5)),
        rrfScore: Number(rrfScore.toFixed(5))
      });
    }

    fused.sort((a, b) => {
      if (b.rrfScore !== a.rrfScore) return b.rrfScore - a.rrfScore;
      return b.vectorScore - a.vectorScore;
    });
    const fusionMs = performance.now() - tFus0;

    return { ranked: fused, bm25Ms, vectorMs, fusionMs };
  }

  async route(options: RouteOptions): Promise<RouteTraceResult> {
    if (!this.initialized) {
      await this.init();
    }

    const tStart = performance.now();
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

    // Score each sub-query independently, then merge fairly across multi-query intents
    const perQueryLists: Array<{
      query: string;
      ranked: Awaited<ReturnType<HybridSemanticRouter["scoreSingleQuery"]>>["ranked"];
    }> = [];

    for (const q of queries) {
      const res = await this.scoreSingleQuery(q, options.domain, options.lastToolId);
      totalBm25Ms += res.bm25Ms;
      totalVectorMs += res.vectorMs;
      totalFusionMs += res.fusionMs;
      perQueryLists.push({ query: q, ranked: res.ranked });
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
        matchedQueries: string[];
        bestQueryRank: number;
      }
    >();

    // Round-robin merge so multi-task queries like ["查询昨日退货订单", "写入飞书多维表格"]
    // surface the top tool(s) from EVERY sub-query cleanly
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
          if (entry.rrfScore > existing.rrfScore) {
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

    const merged = Array.from(mergedMap.values()).sort((a, b) => {
      if (queries.length > 1 && a.bestQueryRank !== b.bestQueryRank) {
        return a.bestQueryRank - b.bestQueryRank;
      }
      return b.rrfScore - a.rrfScore;
    });

    const selected = merged.slice(0, topK);

    // Normalize RRF score to an intuitive 0.00 - 0.99 display confidence score
    // Theoretical single-query max RRF = 1 / (k + 1) + alpha ~= 0.0476 + 0.015 = 0.0626
    const maxPossibleRrf = 1 / (this.config.router.rrfK + 1);

    const candidates: RouteCandidate[] = selected.map((item) => {
      const tsSignature = this.distiller.distillSignature(item.tool);
      const rawSchemaTokens = this.ledger.getToolRawSchemaTokens(item.tool.toolId);
      const distilledTokens = this.ledger.getToolDistilledTokens(item.tool.toolId);
      return {
        toolId: item.tool.toolId,
        serverId: item.tool.serverId,
        domain: item.tool.domain,
        domainZh: item.tool.domainZh,
        description: item.tool.description,
        summaryZh: item.tool.summaryZh,
        bm25Score: item.bm25Score,
        bm25Rank: item.bm25Rank,
        vectorScore: item.vectorScore,
        vectorRank: item.vectorRank,
        markovBoost: item.markovBoost,
        rrfScore: item.rrfScore,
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
        : "Hybrid BM25+ONNX";

    const rendered = this.distiller.renderSearchBlock({
      candidates: candidates.map((c) => {
        const tool = this.tools[this.toolIndexById.get(c.toolId)!];
        const displayScore = Math.min(0.99, Math.max(0.1, c.rrfScore / maxPossibleRrf));
        return { tool, score: displayScore, tsSignature: c.tsSignature };
      }),
      totalRegistered: this.tools.length,
      latencyMs: totalLatencyMs,
      backendLabel
    });

    const highConfidence =
      candidates.length > 0 && candidates[0].rrfScore >= this.config.router.highConfidenceThreshold;

    // Async prewarm if top match targets a dormant real MCP server (Section 5.4.4)
    if (options.enablePrewarm !== false && candidates.length > 0 && highConfidence) {
      const topServer = candidates[0].serverId;
      if (this.pool.isRealServer(topServer)) {
        this.pool.prewarm(topServer);
      }
    }

    return {
      queries,
      domain: options.domain,
      lastToolId: options.lastToolId,
      embedBackend: this.embedder.getBackend(),
      totalTools: this.tools.length,
      latencyMs: totalLatencyMs,
      bm25Ms: Number(totalBm25Ms.toFixed(2)),
      vectorMs: Number(totalVectorMs.toFixed(2)),
      fusionMs: Number(totalFusionMs.toFixed(2)),
      highConfidence,
      candidates,
      renderedBlock: rendered.text,
      renderedTokens: rendered.tokens
    };
  }
}

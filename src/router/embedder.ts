import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getProjectRoot } from "../config/loadConfig.js";
import type { EmbedBackend, RouterConfig } from "../types.js";
import { logger } from "../utils/logger.js";
import { tokenizeBilingual } from "./bm25Index.js";

/**
 * Lightweight bilingual concept normalization used ONLY by the offline zero-network
 * fallback-hash embedder to bridge zero-overlap Chinese colloquial queries when ONNX
 * weights are unavailable.
 */
const COLLOQUIAL_CONCEPT_MAP: Array<[RegExp, string[]]> = [
  [/退钱|退货|退款|售后|退回来|原路退/, ["refund", "退款", "退货", "售后", "shop"]],
  [/拒退|驳回|不给退|羊毛党|骗退/, ["reject", "驳回", "拒绝退款", "防羊毛"]],
  [/撤单|不要了|取消订单|拦单/, ["cancel", "取消订单", "拦单"]],
  [/快递|面单|发货|运单|包裹|顺丰/, ["shipping", "快递", "面单", "物流"]],
  [/飞书|多维表|台账|群通知|卡片|日程|妙记/, ["feishu", "飞书", "bitable", "多维表格", "协同"]],
  [/发票|开票|普票|专票|数电|红冲|作废/, ["invoice", "发票", "数电", "财税", "finance"]],
  [/交税|报税|增值税|免税|30万|小规模|利润|账上钱|流水|现金流|补贴/, ["tax", "vat", "财税", "现金流", "finance"]],
  [/挂了|崩了|报错|500|堆栈|异常|故障|告警/, ["error", "stacktrace", "sentry", "异常", "报错"]],
  [/慢查询|卡顿|全表扫描|sql|索引|数据库|pg|postgres|查表/, ["postgres", "sql", "数据库", "索引", "pg"]],
  [/发版|上线|部署|回滚|容器|证书|https|ssl|nginx|域名|cdn|云账单/, ["cloud", "deploy", "ssl", "nginx", "云运维"]],
  [/代码|仓库|合代码|提pr|拉取请求|分支|流水线|ci|bug工单|issue/, ["github", "pr", "issue", "代码"]],
  [/车间|工单|排产|oee|缺料|bom|换模|产线/, ["mes", "产线", "工单", "排产", "manufacturing"]],
  [/机台|主轴|轴承|振动|温度|plc|设备报修|停机|能耗|电费/, ["iot", "plc", "设备", "振动", "预测维护"]],
  [/划痕|破损|瑕疵|质检|漏检|过杀|不良品|cpk|aoi/, ["vision", "质检", "缺陷", "aoi"]],
  [/大棚|浇水|滴灌|施肥|温湿度|通风|遮阳|病虫害|叶子发黄|草莓|寒潮|霜冻/, ["farm", "大棚", "灌溉", "农事", "农业"]],
  [/溯源|防伪码|农残|糖度|冷链|菜价|批发市场|团长|坏果/, ["agri", "溯源", "冷链", "农产品"]],
  [/石库门|海派|非遗|冰箱贴|文创|打样|快闪|citywalk|导览|版税|联名/, ["sh_ip", "海派", "文创", "ip", "文旅"]],
  [/门票|核销|退票|排队|拥挤|客流|限流|研学|大众点评|携程|美团|套票/, ["scenic", "门票", "景区", "客流"]],
  [/小红书|笔记|爆款|选题|违禁词|限流|小眼睛|封面|评论区|蒲公英|种草/, ["xhs", "小红书", "笔记", "种草"]],
  [/短视频|切片|口播|数字人|配音|字幕|去气口|bgm|完播率|抖音|视频号/, ["video", "短视频", "剪辑", "字幕"]],
  [/盗图|搬运|抄袭|维权|侵权|下架|投诉函|水印|区块链存证|字体版权/, ["copyright", "侵权", "水印", "维权", "版权"]],
  [/直播间|弹幕|公屏|上链接|福袋|抽奖|千川|投流|逼单|话术|下播复盘/, ["live", "直播", "弹幕", "投流"]],
  [/探活|心跳|ping|子进程|懒唤醒|单位经济|毛利回本|摘要哈希/, ["echo", "探活", "子进程", "diagnostics"]]
];

const FALLBACK_DIM = 512;

function fnv1aHash(str: string, seed = 2166136261): number {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function l2Normalize(vec: Float32Array): Float32Array {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    sumSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(sumSq);
  if (norm > 1e-12) {
    const inv = 1 / norm;
    for (let i = 0; i < vec.length; i++) {
      vec[i] *= inv;
    }
  }
  return vec;
}

function fallbackHashEmbed(text: string): Float32Array {
  const vec = new Float32Array(FALLBACK_DIM);
  const tokens = tokenizeBilingual(text);

  const addFeature = (feat: string, weight: number): void => {
    const h1 = fnv1aHash(feat, 2166136261);
    const h2 = fnv1aHash(feat, 374761393);
    const idx1 = h1 % FALLBACK_DIM;
    const sign1 = (h1 & 1) === 0 ? 1 : -1;
    const idx2 = h2 % FALLBACK_DIM;
    const sign2 = (h2 & 1) === 0 ? 1 : -1;
    vec[idx1] += sign1 * weight;
    vec[idx2] += sign2 * weight * 0.5;
  };

  // Word tokens + character n-grams
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    addFeature(`w:${tok}`, tok.length >= 2 ? 1.4 : 0.7);
    if (i + 1 < tokens.length) {
      addFeature(`bg:${tok}_${tokens[i + 1]}`, 0.9);
    }
  }

  // Raw Chinese character unigrams & bigrams directly from input text
  const cjk = text.replace(/[^\u4e00-\u9fff]/g, "");
  for (let i = 0; i < cjk.length; i++) {
    addFeature(`c1:${cjk[i]}`, 0.35);
    if (i + 1 < cjk.length) {
      addFeature(`c2:${cjk.slice(i, i + 2)}`, 1.15);
    }
    if (i + 2 < cjk.length) {
      addFeature(`c3:${cjk.slice(i, i + 3)}`, 0.8);
    }
  }

  // Concept expansion features for colloquial Chinese <-> English schema bridging
  const lower = text.toLowerCase();
  for (const [pattern, concepts] of COLLOQUIAL_CONCEPT_MAP) {
    if (pattern.test(lower)) {
      for (const concept of concepts) {
        addFeature(`syn:${concept}`, 1.25);
      }
    }
  }

  return l2Normalize(vec);
}

type FeatureExtractionPipeline = (
  input: string | string[],
  options?: { pooling?: "mean" | "cls" | "none"; normalize?: boolean }
) => Promise<{ data: Float32Array | number[]; dims: number[] }>;

export interface EmbedderInitOptions {
  /** If true, only loads already-present local/cached ONNX files and never blocks on remote download */
  stdioFastBoot?: boolean;
}

export interface EmbedCalibrationProfile {
  pooling: "mean" | "cls";
  queryPrefix: string;
  documentPrefix: string;
  vecNoiseFloor: number;
  vecCeiling: number;
}

interface RouterEmbedMetaFile {
  label?: string;
  pooling?: "mean" | "cls";
  queryPrefix?: string;
  documentPrefix?: string;
  vecNoiseFloor?: number;
  vecCeiling?: number;
}

export class LocalSemanticEmbedder {
  private readonly config: RouterConfig;
  private backend: EmbedBackend = "fallback-hash";
  private dimension = FALLBACK_DIM;
  private extractor: FeatureExtractionPipeline | null = null;
  private modelLabel = "fallback-hash-512d";
  private calibration: EmbedCalibrationProfile = {
    pooling: "cls",
    queryPrefix: "",
    documentPrefix: "",
    vecNoiseFloor: 0.16,
    vecCeiling: 0.50
  };
  private readonly queryCache = new Map<string, Float32Array>();

  constructor(config: RouterConfig) {
    this.config = config;
  }

  getBackend(): EmbedBackend {
    return this.backend;
  }

  getDimension(): number {
    return this.dimension;
  }

  getModelLabel(): string {
    return this.modelLabel;
  }

  getCalibrationProfile(): EmbedCalibrationProfile {
    return { ...this.calibration };
  }

  private hasLocalOnnxModel(dir: string): boolean {
    if (!fs.existsSync(dir)) return false;
    const onnxDir = path.join(dir, "onnx");
    const hasTokenizer = fs.existsSync(path.join(dir, "tokenizer.json"));
    const hasQuantized =
      fs.existsSync(path.join(onnxDir, "model_quantized.onnx")) ||
      fs.existsSync(path.join(onnxDir, "model_int8.onnx")) ||
      fs.existsSync(path.join(onnxDir, "model.onnx")) ||
      fs.existsSync(path.join(dir, "model_quantized.onnx"));
    return hasTokenizer && hasQuantized;
  }

  private isRemoteModelCached(cacheDir: string, modelId: string): boolean {
    const modelDir = path.join(cacheDir, ...modelId.split("/"));
    return this.hasLocalOnnxModel(modelDir);
  }

  private resolveModelMeta(modelPathOrId: string, isLocalDir: boolean): {
    labelOverride?: string;
    calibration: EmbedCalibrationProfile;
  } {
    if (isLocalDir) {
      const metaPath = path.join(modelPathOrId, "router_embed_meta.json");
      if (fs.existsSync(metaPath)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(metaPath, "utf-8")) as RouterEmbedMetaFile;
          return {
            labelOverride: parsed.label,
            calibration: {
              pooling: parsed.pooling === "mean" ? "mean" : "cls",
              queryPrefix: typeof parsed.queryPrefix === "string" ? parsed.queryPrefix : "",
              documentPrefix: typeof parsed.documentPrefix === "string" ? parsed.documentPrefix : "",
              vecNoiseFloor: typeof parsed.vecNoiseFloor === "number" ? parsed.vecNoiseFloor : 0.848,
              vecCeiling: typeof parsed.vecCeiling === "number" ? parsed.vecCeiling : 0.92
            }
          };
        } catch {
          // fallback to heuristic detection
        }
      }
    }

    const lower = modelPathOrId.toLowerCase();
    if (lower.includes("e5")) {
      return {
        calibration: {
          pooling: "mean",
          queryPrefix: "query: ",
          documentPrefix: "passage: ",
          vecNoiseFloor: 0.848,
          vecCeiling: 0.92
        }
      };
    }
    if (lower.includes("minilm") || lower.includes("granite") || lower.includes("gte")) {
      return {
        calibration: {
          pooling: "mean",
          queryPrefix: "",
          documentPrefix: "",
          vecNoiseFloor: 0.45,
          vecCeiling: 0.80
        }
      };
    }
    // Default BGE profile (bge-small-zh-v1.5 etc.)
    return {
      calibration: {
        pooling: "cls",
        queryPrefix: "",
        documentPrefix: "",
        vecNoiseFloor: 0.48,
        vecCeiling: 0.78
      }
    };
  }

  async init(options?: EmbedderInitOptions): Promise<void> {
    const root = getProjectRoot();
    const localModelDir = path.resolve(root, this.config.router.localModelDir);
    const cacheDir = path.join(root, "models", ".cache");
    const remoteModelId = this.config.router.remoteModelId;
    const offlineOnly = process.env.EMBED_OFFLINE_ONLY === "1";

    // Priority 1: Local pruned / fine-tuned INT8 ONNX model directory
    if (this.hasLocalOnnxModel(localModelDir)) {
      const meta = this.resolveModelMeta(localModelDir, true);
      const ok = await this.tryLoadTransformersModel(localModelDir, {
        localFilesOnly: true,
        isLocalDir: true,
        cacheDir,
        timeoutMs: 15000,
        backendName: "local-onnx-q8",
        label: meta.labelOverride ?? `local:${path.basename(localModelDir)}`,
        calibration: meta.calibration
      });
      if (ok) return;
    }

    // Priority 2: Cached or HF-Mirror remote INT8 ONNX model
    if (!offlineOnly) {
      const alreadyCached = this.isRemoteModelCached(cacheDir, remoteModelId);
      const meta = this.resolveModelMeta(remoteModelId, false);
      // In stdio mode, only load ONNX synchronously if already cached on disk so initialize never times out!
      if (alreadyCached || !options?.stdioFastBoot) {
        const ok = await this.tryLoadTransformersModel(remoteModelId, {
          localFilesOnly: alreadyCached,
          isLocalDir: false,
          cacheDir,
          timeoutMs: alreadyCached ? 15000 : this.config.router.downloadTimeoutMs,
          backendName: "hf-onnx-q8",
          label: `${remoteModelId} (q8)`,
          calibration: meta.calibration
        });
        if (ok) return;
      } else {
        logger.info("Embedder", "stdio fast-boot active and ONNX not cached locally; using fallback-hash", {
          cacheDir
        });
      }
    }

    // Priority 3: Deterministic zero-network fallback
    this.backend = "fallback-hash";
    this.dimension = FALLBACK_DIM;
    this.modelLabel = "fallback-hash-512d";
    this.calibration = {
      pooling: "cls",
      queryPrefix: "",
      documentPrefix: "",
      vecNoiseFloor: 0.16,
      vecCeiling: 0.50
    };
    logger.info("Embedder", "Initialized with zero-network fallback-hash embedder", {
      backend: this.backend,
      dim: this.dimension
    });
  }

  private async tryLoadTransformersModel(
    modelPathOrId: string,
    opts: {
      localFilesOnly: boolean;
      isLocalDir: boolean;
      cacheDir: string;
      timeoutMs: number;
      backendName: EmbedBackend;
      label: string;
      calibration: EmbedCalibrationProfile;
    }
  ): Promise<boolean> {
    try {
      const hf = await import("@huggingface/transformers");
      const hfEnv = hf.env;
      hfEnv.cacheDir = opts.cacheDir;
      hfEnv.allowLocalModels = true;
      hfEnv.allowRemoteModels = !opts.localFilesOnly;
      const endpoint = (process.env.HF_ENDPOINT || "https://hf-mirror.com").replace(/\/+$/, "");
      hfEnv.remoteHost = `${endpoint}/`;

      fs.mkdirSync(opts.cacheDir, { recursive: true });

      // For local directories on Windows/POSIX, set localModelPath to parent dir and pass basename
      let pipelineTarget = modelPathOrId;
      if (opts.isLocalDir) {
        hfEnv.localModelPath = path.dirname(modelPathOrId) + path.sep;
        pipelineTarget = path.basename(modelPathOrId);
      }

      logger.info("Embedder", "Loading ONNX INT8 semantic model", {
        model: opts.label,
        target: pipelineTarget,
        pooling: opts.calibration.pooling,
        localFilesOnly: opts.localFilesOnly,
        remoteHost: opts.isLocalDir ? "local-fs" : hfEnv.remoteHost
      });

      const loadPromise = hf.pipeline("feature-extraction", pipelineTarget, {
        dtype: "q8",
        local_files_only: opts.localFilesOnly,
        progress_callback: () => {
          // Intentionally silent to prevent stdout pollution in stdio mode
        }
      }) as unknown as Promise<FeatureExtractionPipeline>;

      const timeoutPromise = new Promise<never>((_, reject) => {
        const t = setTimeout(() => {
          reject(new Error(`ONNX model load timed out after ${opts.timeoutMs}ms`));
        }, opts.timeoutMs);
        t.unref();
      });

      const pipe = await Promise.race([loadPromise, timeoutPromise]);

      // Probe dimension with a tiny warmup inference
      const probeText = `${opts.calibration.queryPrefix}测试语义向量`;
      const probe = await pipe(probeText, { pooling: opts.calibration.pooling, normalize: true });
      const dim = probe.dims[probe.dims.length - 1] ?? probe.data.length;

      this.extractor = pipe;
      this.backend = opts.backendName;
      this.dimension = dim;
      this.modelLabel = opts.label;
      this.calibration = opts.calibration;
      this.queryCache.clear();

      logger.info("Embedder", "ONNX INT8 model ready", {
        backend: this.backend,
        model: this.modelLabel,
        dim: this.dimension,
        pooling: this.calibration.pooling,
        queryPrefix: this.calibration.queryPrefix
      });
      return true;
    } catch (err) {
      logger.warn("Embedder", "ONNX model load failed, falling back gracefully", {
        model: modelPathOrId,
        error: err instanceof Error ? err.message : String(err)
      });
      return false;
    }
  }

  async embedQuery(text: string): Promise<Float32Array> {
    const key = `${this.backend}:${this.modelLabel}:${text}`;
    const cached = this.queryCache.get(key);
    if (cached) return cached;

    let result: Float32Array;
    if (this.extractor && this.backend !== "fallback-hash") {
      const prefixed = this.calibration.queryPrefix ? `${this.calibration.queryPrefix}${text}` : text;
      const out = await this.extractor(prefixed, { pooling: this.calibration.pooling, normalize: true });
      const raw = out.data;
      result = raw instanceof Float32Array ? new Float32Array(raw) : Float32Array.from(raw);
      l2Normalize(result);
    } else {
      result = fallbackHashEmbed(text);
    }

    if (this.queryCache.size > 500) {
      const firstKey = this.queryCache.keys().next().value;
      if (firstKey) this.queryCache.delete(firstKey);
    }
    this.queryCache.set(key, result);
    return result;
  }

  /**
   * Batch encodes all tool index documents into a single contiguous Float32Array matrix (N x dim).
   * Uses a content-hashed disk cache when running ONNX so subsequent boots are instant (<20ms).
   */
  async embedDocuments(texts: string[], options?: { skipDiskCache?: boolean }): Promise<Float32Array> {
    const n = texts.length;
    const dim = this.dimension;
    if (n === 0) return new Float32Array(0);
    const root = getProjectRoot();
    const cacheDir = path.join(root, "models", ".cache");
    const useDiskCache = !options?.skipDiskCache;

    if (this.backend !== "fallback-hash" && this.extractor) {
      const docPrefix = this.calibration.documentPrefix;
      const pooling = this.calibration.pooling;
      const contentHash = crypto
        .createHash("sha256")
        .update(`${this.backend}|${this.modelLabel}|${pooling}|${docPrefix}|${dim}|${texts.join("\n")}`)
        .digest("hex")
        .slice(0, 16);
      const binPath = path.join(cacheDir, `tool_matrix_${contentHash}.f32`);

      if (useDiskCache && fs.existsSync(binPath)) {
        try {
          const buf = fs.readFileSync(binPath);
          if (buf.byteLength === n * dim * 4) {
            const arr = new Float32Array(buf.buffer, buf.byteOffset, n * dim);
            logger.info("Embedder", "Loaded precomputed ONNX tool embedding matrix from disk cache", {
              tools: n,
              dim,
              cacheFile: path.basename(binPath)
            });
            return new Float32Array(arr);
          }
        } catch {
          // recompute on read failure
        }
      }

      const matrix = new Float32Array(n * dim);
      const batchSize = 24;
      for (let i = 0; i < n; i += batchSize) {
        const slice = texts.slice(i, i + batchSize).map((t) => (docPrefix ? `${docPrefix}${t}` : t));
        const out = await this.extractor(slice, { pooling, normalize: true });
        const raw = out.data;
        for (let b = 0; b < slice.length; b++) {
          const offsetSrc = b * dim;
          const offsetDst = (i + b) * dim;
          const row = new Float32Array(dim);
          for (let d = 0; d < dim; d++) {
            row[d] = raw[offsetSrc + d] ?? 0;
          }
          l2Normalize(row);
          matrix.set(row, offsetDst);
        }
      }

      if (useDiskCache) {
        try {
          fs.mkdirSync(cacheDir, { recursive: true });
          fs.writeFileSync(binPath, Buffer.from(matrix.buffer, matrix.byteOffset, matrix.byteLength));
        } catch {
          // ignore disk cache write errors
        }
      }
      return matrix;
    }

    // Fast synchronous hash embedding matrix
    const matrix = new Float32Array(n * dim);
    for (let i = 0; i < n; i++) {
      const vec = fallbackHashEmbed(texts[i]);
      matrix.set(vec, i * dim);
    }
    return matrix;
  }
}

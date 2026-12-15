import MiniSearch from "minisearch";
import { SANDBOX_TOOL_TEST_NOTICE } from "../pool/opcSandboxCatalog.js";
import type { OpcDomain, ToolDefinition } from "../types.js";

const zhSegmenter = new Intl.Segmenter("zh-CN", { granularity: "word" });

const STOP_WORDS = new Set([
  "的", "了", "把", "给", "我", "你", "他", "她", "它", "帮", "帮忙", "请", "一下", "一个",
  "这个", "那个", "吗", "呢", "啊", "呀", "吧", "和", "与", "并", "在", "是", "有", "去",
  "the", "a", "an", "to", "for", "of", "in", "on", "with", "and", "or", "is", "are", "by",
  "i", "me", "my", "you", "your", "we", "our", "they", "their", "them", "it", "its",
  "this", "that", "these", "those", "am", "was", "were", "be", "been", "being",
  "do", "does", "did", "have", "has", "had", "will", "would", "could", "should", "can",
  "please", "help", "want", "need", "just", "very", "also", "from", "into", "at", "as",
  "about", "how", "what", "which", "who", "where", "when", "why"
]);

/**
 * Bilingual Chinese + English identifier tokenizer.
 * Uses Node.js native Intl.Segmenter("zh-CN") + snake/camelCase splitting + Chinese bigrams.
 */
export function tokenizeBilingual(text: string): string[] {
  if (!text) return [];
  const tokens: string[] = [];

  // 0. Preserve intact lowercase forms of camelCase / PascalCase identifiers (e.g. "DeepWiki" -> "deepwiki")
  const compoundTokens: string[] = [];
  const camelMatches = text.match(/[A-Za-z0-9]*[a-z0-9][A-Z][A-Za-z0-9]*/g);
  if (camelMatches) {
    for (const m of camelMatches) {
      const lower = m.toLowerCase();
      if (lower.length >= 3 && !STOP_WORDS.has(lower)) {
        compoundTokens.push(lower);
      }
    }
  }

  // 1. Expand camelCase & snake_case / double-underscore identifiers
  const normalized = text
    .replace(/__/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_\-/.:,;()[\]{}"""'''`~!@#$%^&*+=<>?|\\]/g, " ")
    .toLowerCase();

  // 2. Native zh-CN word segmentation
  for (const seg of zhSegmenter.segment(normalized)) {
    const raw = seg.segment.trim();
    if (!raw || !seg.isWordLike) continue;
    if (STOP_WORDS.has(raw)) continue;

    tokens.push(raw);

    // Emit Chinese 2-char bigrams for multi-char CJK words so colloquial substrings match
    if (/^[\u4e00-\u9fff]+$/.test(raw) && raw.length >= 3) {
      for (let i = 0; i < raw.length - 1; i++) {
        const bg = raw.slice(i, i + 2);
        if (!STOP_WORDS.has(bg)) {
          tokens.push(bg);
        }
      }
    }
  }

  for (const ct of compoundTokens) {
    if (!tokens.includes(ct)) {
      tokens.push(ct);
    }
  }

  return tokens;
}

interface IndexedToolDoc {
  id: string;
  domain: OpcDomain;
  toolNameTokens: string;
  tagsZh: string;
  description: string;
  paramNames: string;
  domainZh: string;
}

export interface Bm25Hit {
  toolId: string;
  score: number;
  rank: number;
}

export class Bm25ToolIndex {
  private readonly miniSearch: MiniSearch<IndexedToolDoc>;
  private readonly toolDomains = new Map<string, OpcDomain>();

  constructor() {
    this.miniSearch = new MiniSearch<IndexedToolDoc>({
      fields: ["toolNameTokens", "tagsZh", "description", "paramNames", "domainZh"],
      storeFields: ["id", "domain"],
      tokenize: tokenizeBilingual,
      processTerm: (term) => (term.length >= 1 ? term.toLowerCase() : null),
      searchOptions: {
        boost: {
          toolNameTokens: 3.0,
          tagsZh: 2.5,
          description: 1.5,
          domainZh: 1.1,
          paramNames: 1.0
        },
        prefix: true,
        fuzzy: 0.15,
        combineWith: "OR"
      }
    });
  }

  buildIndex(tools: ToolDefinition[]): void {
    this.miniSearch.removeAll();
    this.toolDomains.clear();

    const docs: IndexedToolDoc[] = tools.map((tool) => {
      this.toolDomains.set(tool.toolId, tool.domain);
      const paramNames = Object.entries(tool.inputSchema.properties ?? {})
        .map(([k, prop]) => `${k} ${prop.enum ? prop.enum.join(" ") : ""}`)
        .join(" ");

      return {
        id: tool.toolId,
        domain: tool.domain,
        toolNameTokens: `${tool.toolId} ${tool.originalName} ${tool.serverId}`,
        tagsZh: tool.tagsZh.join(" "),
        description: `${tool.summaryZh} ${tool.description
          .replace(`${SANDBOX_TOOL_TEST_NOTICE} `, "")
          .replace(SANDBOX_TOOL_TEST_NOTICE, "")
          .trim()}`,
        paramNames,
        domainZh: tool.domainZh
      };
    });

    this.miniSearch.addAll(docs);
  }

  search(query: string, domain?: OpcDomain, limit = 30): Bm25Hit[] {
    if (!query.trim()) return [];
    const results = this.miniSearch.search(query, {
      filter: domain ? (doc) => doc.domain === domain : undefined
    });

    return results.slice(0, limit).map((item, index) => ({
      toolId: String(item.id),
      score: Number(item.score.toFixed(4)),
      rank: index + 1
    }));
  }
}

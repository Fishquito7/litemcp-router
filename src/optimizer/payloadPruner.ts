import crypto from "node:crypto";
import { search as jmespathSearch } from "@jmespath-community/jmespath";
import type { PruneResult } from "../types.js";
import { countTokens } from "./tokenLedger.js";

interface ArrayPaginatedCacheEntry {
  kind: "array";
  cursor: string;
  toolId: string;
  createdAt: number;
  expiresAt: number;
  arrayKey: string | null;
  items: unknown[];
  envelopeMeta: Record<string, unknown>;
  pageSize: number;
  rawTokens: number;
}

interface TextPaginatedCacheEntry {
  kind: "text";
  cursor: string;
  toolId: string;
  createdAt: number;
  expiresAt: number;
  contentFormat: "text" | "json_object";
  textField: string | null;
  chunks: string[];
  totalChars: number;
  envelopeMeta: Record<string, unknown>;
  objectSchema?: Record<string, string>;
  rawTokens: number;
}

type PaginatedCacheEntry = ArrayPaginatedCacheEntry | TextPaginatedCacheEntry;

const PREFERRED_TEXT_KEYS = [
  "text",
  "content",
  "markdown",
  "body",
  "answer",
  "documentation",
  "output",
  "result",
  "message",
  "data"
];

/**
 * Avoids splitting inside a UTF-16 surrogate pair (e.g. emoji) when slicing strings.
 */
function adjustSurrogateBoundary(text: string, endIndex: number): number {
  if (endIndex <= 0 || endIndex >= text.length) return endIndex;
  const code = text.charCodeAt(endIndex - 1);
  if (code >= 0xd800 && code <= 0xdbff) {
    return endIndex - 1;
  }
  return endIndex;
}

function jsonStringTokens(text: string): number {
  return countTokens(JSON.stringify(text));
}

/**
 * Losslessly splits a single oversized string into token-bounded slices (`chunks.join("") === text`),
 * accounting for exact JSON-escaped token cost (`JSON.stringify(slice)`).
 * Prefers natural whitespace/punctuation breakpoints near the budget ceiling when available.
 */
function splitOversizedSegmentByTokens(segment: string, maxChunkTokens: number): string[] {
  const out: string[] = [];
  let pos = 0;
  const len = segment.length;

  while (pos < len) {
    const remaining = segment.slice(pos);
    if (jsonStringTokens(remaining) <= maxChunkTokens) {
      out.push(remaining);
      break;
    }

    // Binary search largest prefix length whose JSON-escaped token count <= maxChunkTokens
    let lo = 1;
    let hi = Math.min(remaining.length, maxChunkTokens * 5);
    while (hi < remaining.length && jsonStringTokens(remaining.slice(0, hi)) <= maxChunkTokens) {
      lo = hi;
      hi = Math.min(remaining.length, hi * 2);
    }

    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      const safeMid = adjustSurrogateBoundary(remaining, mid);
      const probeLen = safeMid > lo ? safeMid : mid;
      if (jsonStringTokens(remaining.slice(0, probeLen)) <= maxChunkTokens) {
        lo = probeLen;
      } else {
        hi = mid - 1;
      }
    }

    let cut = adjustSurrogateBoundary(remaining, Math.max(1, lo));

    // Snap backward slightly to a natural line/sentence/space boundary (within last 18% of slice)
    if (cut > 80 && cut < remaining.length) {
      const windowStart = Math.floor(cut * 0.82);
      const tail = remaining.slice(windowStart, cut);
      let snapOffset = -1;
      for (const sep of ["\n", "。", "！", "？", ". ", "; ", ", ", " "]) {
        const idx = tail.lastIndexOf(sep);
        if (idx >= 0) {
          snapOffset = idx + sep.length;
          break;
        }
      }
      if (snapOffset > 0) {
        cut = adjustSurrogateBoundary(remaining, windowStart + snapOffset);
      }
    }

    if (cut <= 0) cut = Math.min(remaining.length, 1);
    out.push(remaining.slice(0, cut));
    pos += cut;
  }

  return out;
}

/**
 * Splits long text / Markdown / serialized JSON into lossless, token-bounded pages.
 * Prefers Markdown paragraph boundaries (\n\n), then line boundaries (\n), then token-exact splits.
 * Guarantees `chunks.join("") === fullText` and `countTokens(JSON.stringify(chunk)) <= maxChunkTokens`.
 */
function chunkTextLosslessly(fullText: string, maxChunkTokens: number): string[] {
  if (!fullText) return [""];
  const budget = Math.max(256, maxChunkTokens);
  if (jsonStringTokens(fullText) <= budget) {
    return [fullText];
  }

  // Keep exact delimiters so joining parts reproduces `fullText` byte-for-byte
  const rawParagraphs = fullText.split(/(\n{2,})/);
  const atomicUnits: string[] = [];

  for (let i = 0; i < rawParagraphs.length; i += 2) {
    const para = rawParagraphs[i] ?? "";
    const sep = rawParagraphs[i + 1] ?? "";
    const block = para + sep;
    if (!block) continue;

    if (jsonStringTokens(block) <= budget) {
      atomicUnits.push(block);
    } else {
      // Oversized paragraph -> split by single newlines while preserving them
      const rawLines = block.split(/(\n)/);
      for (let j = 0; j < rawLines.length; j += 2) {
        const line = (rawLines[j] ?? "") + (rawLines[j + 1] ?? "");
        if (!line) continue;
        if (jsonStringTokens(line) <= budget) {
          atomicUnits.push(line);
        } else {
          atomicUnits.push(...splitOversizedSegmentByTokens(line, budget));
        }
      }
    }
  }

  const chunks: string[] = [];
  let current = "";
  let currentTokens = 0;

  for (const unit of atomicUnits) {
    const unitTokens = jsonStringTokens(unit);
    if (!current) {
      current = unit;
      currentTokens = unitTokens;
      continue;
    }

    if (currentTokens + unitTokens <= budget) {
      const candidate = current + unit;
      if (currentTokens + unitTokens > budget * 0.90) {
        const exactTokens = jsonStringTokens(candidate);
        if (exactTokens <= budget) {
          current = candidate;
          currentTokens = exactTokens;
          continue;
        }
      } else {
        current = candidate;
        currentTokens += unitTokens;
        continue;
      }
    }

    chunks.push(current);
    current = unit;
    currentTokens = unitTokens;
  }

  if (current) {
    chunks.push(current);
  }

  return chunks.length > 0 ? chunks : [fullText];
}

/**
 * Outbound payload optimizer:
 * 1. Applies optional JMESPath projection (`select`) to strip unused fields.
 * 2. When serialized payload exceeds `maxTokens` (default 2048):
 *    - JSON arrays / list envelopes: smart item pagination + item schema + TTL `cursor`.
 *    - Plain long text / Markdown / single-text wrappers: lossless paragraph/line chunk pagination + TTL `cursor`.
 *    - Large non-array plain JSON objects: schema summary + lossless chunk pagination + TTL `cursor`.
 */
export class PayloadPruner {
  private readonly defaultMaxTokens: number;
  private readonly defaultPageSize: number;
  private readonly pageTtlMs: number;
  private readonly cache = new Map<string, PaginatedCacheEntry>();

  constructor(options: { maxTokens: number; pageSize: number; pageTtlMs: number }) {
    this.defaultMaxTokens = options.maxTokens;
    this.defaultPageSize = options.pageSize;
    this.pageTtlMs = options.pageTtlMs;
  }

  private cleanupExpired(): void {
    const now = Date.now();
    for (const [key, entry] of this.cache.entries()) {
      if (entry.expiresAt <= now) {
        this.cache.delete(key);
      }
    }
  }

  private summarizeItemSchema(sample: unknown, maxKeys = 24): Record<string, string> {
    if (!sample || typeof sample !== "object" || Array.isArray(sample)) {
      return { value: typeof sample };
    }
    const entries = Object.entries(sample as Record<string, unknown>);
    const summary: Record<string, string> = {};
    for (const [k, v] of entries.slice(0, maxKeys)) {
      if (v === null) summary[k] = "null";
      else if (Array.isArray(v)) summary[k] = `array(${v.length})`;
      else if (typeof v === "string") summary[k] = `string(${v.length} chars)`;
      else summary[k] = typeof v;
    }
    if (entries.length > maxKeys) {
      summary.__more_keys__ = `+${entries.length - maxKeys} more keys`;
    }
    return summary;
  }

  private detectPrimaryArray(
    data: unknown
  ): { arrayKey: string | null; items: unknown[]; envelopeMeta: Record<string, unknown> } | null {
    if (Array.isArray(data)) {
      return { arrayKey: null, items: data, envelopeMeta: {} };
    }
    if (data && typeof data === "object") {
      const record = data as Record<string, unknown>;
      const preferredKeys = ["items", "records", "rows", "data", "results", "list"];
      for (const k of preferredKeys) {
        if (Array.isArray(record[k]) && (record[k] as unknown[]).length > 0) {
          const meta: Record<string, unknown> = {};
          for (const [mk, mv] of Object.entries(record)) {
            if (mk !== k && mk !== "query_args") {
              meta[mk] = mv;
            }
          }
          return { arrayKey: k, items: record[k] as unknown[], envelopeMeta: meta };
        }
      }
      // Fallback: largest array property
      let bestKey: string | null = null;
      let bestLen = 0;
      for (const [k, v] of Object.entries(record)) {
        if (Array.isArray(v) && v.length > bestLen) {
          bestKey = k;
          bestLen = v.length;
        }
      }
      if (bestKey) {
        const meta: Record<string, unknown> = {};
        for (const [mk, mv] of Object.entries(record)) {
          if (mk !== bestKey) meta[mk] = mv;
        }
        return { arrayKey: bestKey, items: record[bestKey] as unknown[], envelopeMeta: meta };
      }
    }
    return null;
  }

  /**
   * Detects either a raw string or a plain object whose payload is dominated by one long string field
   * (e.g. `{ text: "# DeepWiki Markdown..." }` or `{ title: "...", content: "..." }`).
   */
  private detectPrimaryText(
    data: unknown,
    serializedTotalChars: number
  ): { textField: string | null; fullText: string; envelopeMeta: Record<string, unknown> } | null {
    if (typeof data === "string") {
      return { textField: null, fullText: data, envelopeMeta: {} };
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return null;
    }

    const record = data as Record<string, unknown>;
    let chosenKey: string | null = null;

    // Prefer well-known text wrapper keys if they hold the vast majority of the payload
    for (const k of PREFERRED_TEXT_KEYS) {
      const val = record[k];
      if (typeof val === "string" && val.length >= serializedTotalChars * 0.65) {
        chosenKey = k;
        break;
      }
    }

    // Fallback: single dominant string property (>= 75% of total payload chars)
    if (!chosenKey) {
      let longestKey: string | null = null;
      let longestLen = 0;
      for (const [k, v] of Object.entries(record)) {
        if (typeof v === "string" && v.length > longestLen) {
          longestKey = k;
          longestLen = v.length;
        }
      }
      if (longestKey && longestLen >= serializedTotalChars * 0.75) {
        chosenKey = longestKey;
      }
    }

    if (!chosenKey) return null;

    const fullText = record[chosenKey] as string;
    const envelopeMeta: Record<string, unknown> = {};
    let metaTokens = 0;
    for (const [mk, mv] of Object.entries(record)) {
      if (mk === chosenKey) continue;
      const t = countTokens(JSON.stringify(mv));
      if (metaTokens + t <= 160) {
        envelopeMeta[mk] = mv;
        metaTokens += t;
      }
    }

    return { textField: chosenKey, fullText, envelopeMeta };
  }

  prune(
    toolId: string,
    rawPayload: unknown,
    options?: { select?: string; maxTokens?: number }
  ): PruneResult {
    this.cleanupExpired();

    const rawText = typeof rawPayload === "string" ? rawPayload : JSON.stringify(rawPayload);
    const rawTokens = countTokens(rawText);
    const maxTokens = options?.maxTokens ?? this.defaultMaxTokens;

    let working: unknown = rawPayload;
    let jmespathApplied = false;
    let jmespathError: string | undefined;

    if (options?.select && options.select.trim().length > 0) {
      try {
        working = jmespathSearch(rawPayload as Parameters<typeof jmespathSearch>[0], options.select.trim());
        jmespathApplied = true;
      } catch (err) {
        jmespathError = err instanceof Error ? err.message : String(err);
      }
    }

    const workingText = typeof working === "string" ? working : JSON.stringify(working);
    const workingTokens = countTokens(workingText);

    if (workingTokens <= maxTokens && !jmespathError) {
      return {
        text: workingText,
        rawTokens,
        prunedTokens: workingTokens,
        savingsRatio: rawTokens > 0 ? Number(((rawTokens - workingTokens) / rawTokens).toFixed(4)) : 0,
        truncated: false,
        jmespathApplied,
        jmespathExpr: jmespathApplied ? options?.select : undefined
      };
    }

    // 1. Array / list payload -> Smart Item Pagination + Schema Summary
    const detected = this.detectPrimaryArray(working);
    if (detected && detected.items.length > 1) {
      const targetBudget = Math.max(400, Math.min(maxTokens - 220, 1600));
      const probeCount = Math.min(5, detected.items.length);
      let sampleTokenSum = 0;
      for (let i = 0; i < probeCount; i++) {
        sampleTokenSum += countTokens(JSON.stringify(detected.items[i]));
      }
      const avgSampleTokens = Math.max(20, Math.ceil(sampleTokenSum / probeCount));
      const fittedCount = Math.max(
        1,
        Math.min(this.defaultPageSize, Math.floor((targetBudget - 180) / avgSampleTokens))
      );
      const pageSize = Math.max(1, Math.min(fittedCount, detected.items.length));

      // Only use array pagination when it actually shrinks page 1 below ceiling (or splits into >= 2 pages)
      const page1Items = detected.items.slice(0, pageSize);
      const page1ProbeTokens = countTokens(JSON.stringify(page1Items));
      if (detected.items.length > pageSize && page1ProbeTokens <= maxTokens - 120) {
        const cursor = `pg_${crypto.randomBytes(6).toString("hex")}`;
        const totalPages = Math.ceil(detected.items.length / pageSize);
        const now = Date.now();

        this.cache.set(cursor, {
          kind: "array",
          cursor,
          toolId,
          createdAt: now,
          expiresAt: now + this.pageTtlMs,
          arrayKey: detected.arrayKey,
          items: detected.items,
          envelopeMeta: detected.envelopeMeta,
          pageSize,
          rawTokens
        });

        const itemSchema = this.summarizeItemSchema(detected.items[0]);
        const responseObj: Record<string, unknown> = {
          ...detected.envelopeMeta,
          truncated: true,
          pagination: {
            cursor,
            page: 1,
            page_size: pageSize,
            total_items: detected.items.length,
            total_pages: totalPages,
            has_more: totalPages > 1,
            next_hint:
              totalPages > 1
                ? `call_tool({ tool_id: "__page__", cursor: "${cursor}", args: { page: 2 } })`
                : null
          },
          item_schema: itemSchema,
          ...(jmespathError ? { jmespath_warning: `Invalid select expression: ${jmespathError}` } : {}),
          jmespath_tip: `Use select (e.g. "${detected.arrayKey ?? "@"}[:5]") to fetch targeted fields without pagination.`,
          [detected.arrayKey ?? "items"]: page1Items
        };

        const prunedText = JSON.stringify(responseObj);
        const prunedTokens = countTokens(prunedText);
        return {
          text: prunedText,
          rawTokens,
          prunedTokens,
          savingsRatio: rawTokens > 0 ? Number(((rawTokens - prunedTokens) / rawTokens).toFixed(4)) : 0,
          truncated: true,
          jmespathApplied,
          jmespathExpr: jmespathApplied ? options?.select : undefined,
          cursor,
          page: 1,
          totalPages,
          totalItems: detected.items.length
        };
      }
    }

    // 2. Plain long text / Markdown / single-text wrapper OR large non-array JSON object -> Lossless Chunk Pagination
    const primaryText = this.detectPrimaryText(working, workingText.length);
    const contentFormat: "text" | "json_object" = primaryText ? "text" : "json_object";
    const fullContent = primaryText ? primaryText.fullText : workingText;
    const textField = primaryText ? primaryText.textField ?? "text" : "content";
    const envelopeMeta = primaryText ? primaryText.envelopeMeta : {};
    const objectSchema =
      !primaryText && working && typeof working === "object" && !Array.isArray(working)
        ? this.summarizeItemSchema(working)
        : undefined;

    // Reserve exact headroom for pagination envelope + object_schema + envelopeMeta
    const metaOverhead =
      180 +
      (objectSchema ? countTokens(JSON.stringify(objectSchema)) : 0) +
      (Object.keys(envelopeMeta).length > 0 ? countTokens(JSON.stringify(envelopeMeta)) : 0);
    const chunkBudget = Math.max(320, maxTokens - metaOverhead);
    const chunks = chunkTextLosslessly(fullContent, chunkBudget);

    const cursor = `pg_${crypto.randomBytes(6).toString("hex")}`;
    const totalPages = chunks.length;
    const now = Date.now();

    this.cache.set(cursor, {
      kind: "text",
      cursor,
      toolId,
      createdAt: now,
      expiresAt: now + this.pageTtlMs,
      contentFormat,
      textField,
      chunks,
      totalChars: fullContent.length,
      envelopeMeta,
      objectSchema,
      rawTokens
    });

    const page1Chunk = chunks[0] ?? "";
    const responseObj: Record<string, unknown> = {
      ...envelopeMeta,
      truncated: totalPages > 1,
      content_type: contentFormat,
      pagination: {
        cursor,
        page: 1,
        total_pages: totalPages,
        chunk_chars: page1Chunk.length,
        total_chars: fullContent.length,
        has_more: totalPages > 1,
        next_hint:
          totalPages > 1
            ? `call_tool({ tool_id: "__page__", cursor: "${cursor}", args: { page: 2 } })`
            : null
      },
      ...(objectSchema ? { object_schema: objectSchema } : {}),
      ...(jmespathError ? { jmespath_warning: `Invalid select expression: ${jmespathError}` } : {}),
      ...(contentFormat === "json_object"
        ? {
            jmespath_tip:
              'Use select (e.g. "fieldName") to extract a specific field directly, or fetch subsequent pages via __page__.'
          }
        : {}),
      [textField]: page1Chunk
    };

    const prunedText = JSON.stringify(responseObj);
    const prunedTokens = countTokens(prunedText);
    return {
      text: prunedText,
      rawTokens,
      prunedTokens,
      savingsRatio: rawTokens > 0 ? Number(((rawTokens - prunedTokens) / rawTokens).toFixed(4)) : 0,
      truncated: totalPages > 1,
      jmespathApplied,
      jmespathExpr: jmespathApplied ? options?.select : undefined,
      cursor,
      page: 1,
      totalPages,
      totalItems: totalPages
    };
  }

  fetchPage(cursor: string, page = 2): PruneResult {
    this.cleanupExpired();
    const entry = this.cache.get(cursor);
    if (!entry) {
      const errText = JSON.stringify({
        ok: false,
        error: `Cursor '${cursor}' not found or expired. Re-run the original tool call.`
      });
      const tokens = countTokens(errText);
      return {
        text: errText,
        rawTokens: tokens,
        prunedTokens: tokens,
        savingsRatio: 0,
        truncated: false,
        jmespathApplied: false
      };
    }

    if (entry.kind === "text") {
      const totalPages = entry.chunks.length;
      const clampedPage = Math.max(1, Math.min(totalPages, Math.floor(page)));
      const chunk = entry.chunks[clampedPage - 1] ?? "";
      const fieldKey = entry.textField ?? "content";

      const payload: Record<string, unknown> = {
        ...entry.envelopeMeta,
        source_tool_id: entry.toolId,
        content_type: entry.contentFormat,
        pagination: {
          cursor: entry.cursor,
          page: clampedPage,
          total_pages: totalPages,
          chunk_chars: chunk.length,
          total_chars: entry.totalChars,
          has_more: clampedPage < totalPages,
          next_hint:
            clampedPage < totalPages
              ? `call_tool({ tool_id: "__page__", cursor: "${entry.cursor}", args: { page: ${clampedPage + 1} } })`
              : null
        },
        [fieldKey]: chunk
      };

      const text = JSON.stringify(payload);
      const prunedTokens = countTokens(text);
      return {
        text,
        rawTokens: entry.rawTokens,
        prunedTokens,
        savingsRatio:
          entry.rawTokens > 0 ? Number(((entry.rawTokens - prunedTokens) / entry.rawTokens).toFixed(4)) : 0,
        truncated: clampedPage < totalPages,
        jmespathApplied: false,
        cursor: entry.cursor,
        page: clampedPage,
        totalPages,
        totalItems: totalPages
      };
    }

    const totalPages = Math.ceil(entry.items.length / entry.pageSize);
    const clampedPage = Math.max(1, Math.min(totalPages, Math.floor(page)));
    const start = (clampedPage - 1) * entry.pageSize;
    const slice = entry.items.slice(start, start + entry.pageSize);

    const payload = {
      ...entry.envelopeMeta,
      source_tool_id: entry.toolId,
      pagination: {
        cursor: entry.cursor,
        page: clampedPage,
        page_size: entry.pageSize,
        total_items: entry.items.length,
        total_pages: totalPages,
        has_more: clampedPage < totalPages,
        next_hint:
          clampedPage < totalPages
            ? `call_tool({ tool_id: "__page__", cursor: "${entry.cursor}", args: { page: ${clampedPage + 1} } })`
            : null
      },
      [entry.arrayKey ?? "items"]: slice
    };

    const text = JSON.stringify(payload);
    const prunedTokens = countTokens(text);
    return {
      text,
      rawTokens: entry.rawTokens,
      prunedTokens,
      savingsRatio: entry.rawTokens > 0 ? Number(((entry.rawTokens - prunedTokens) / entry.rawTokens).toFixed(4)) : 0,
      truncated: clampedPage < totalPages,
      jmespathApplied: false,
      cursor: entry.cursor,
      page: clampedPage,
      totalPages,
      totalItems: entry.items.length
    };
  }

  getActiveCacheCount(): number {
    this.cleanupExpired();
    return this.cache.size;
  }
}

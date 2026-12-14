import crypto from "node:crypto";
import { search as jmespathSearch } from "@jmespath-community/jmespath";
import type { PruneResult } from "../types.js";
import { countTokens } from "./tokenLedger.js";

interface PaginatedCacheEntry {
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

/**
 * Outbound payload optimizer:
 * 1. Applies optional JMESPath projection (`select`) to strip unused fields.
 * 2. When serialized JSON exceeds `maxTokens`, auto-truncates with a compact
 *    schema summary + sample head items and caches remaining slices behind a TTL `cursor`.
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

  private summarizeItemSchema(sample: unknown): Record<string, string> {
    if (!sample || typeof sample !== "object" || Array.isArray(sample)) {
      return { value: typeof sample };
    }
    const summary: Record<string, string> = {};
    for (const [k, v] of Object.entries(sample as Record<string, unknown>)) {
      if (v === null) summary[k] = "null";
      else if (Array.isArray(v)) summary[k] = "array";
      else summary[k] = typeof v;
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

    const workingText = JSON.stringify(working);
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

    // Payload exceeds token ceiling -> Smart Pagination + Schema Summary
    const detected = this.detectPrimaryArray(working);
    if (detected && detected.items.length > 0) {
      // Choose an initial page size that fits comfortably inside budget (target <= ~650 tokens)
      const targetBudget = Math.max(300, Math.min(maxTokens, 750));
      let pageSize = Math.min(this.defaultPageSize, detected.items.length);
      const sampleTokens = Math.max(20, countTokens(JSON.stringify(detected.items[0])));
      const fittedCount = Math.max(2, Math.min(pageSize, Math.floor((targetBudget - 180) / sampleTokens)));
      pageSize = Math.max(2, Math.min(fittedCount, detected.items.length));

      const cursor = `pg_${crypto.randomBytes(6).toString("hex")}`;
      const totalPages = Math.ceil(detected.items.length / pageSize);
      const now = Date.now();

      this.cache.set(cursor, {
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

      const page1Items = detected.items.slice(0, pageSize);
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

    // Generic large non-array object/string truncation fallback
    const charCap = Math.max(800, maxTokens * 2);
    const snippet = workingText.slice(0, charCap);
    const fallbackObj = {
      truncated: true,
      original_tokens: rawTokens,
      preview: `${snippet}... [truncated ${workingText.length - snippet.length} chars]`,
      ...(jmespathError ? { jmespath_warning: jmespathError } : {})
    };
    const prunedText = JSON.stringify(fallbackObj);
    const prunedTokens = countTokens(prunedText);
    return {
      text: prunedText,
      rawTokens,
      prunedTokens,
      savingsRatio: rawTokens > 0 ? Number(((rawTokens - prunedTokens) / rawTokens).toFixed(4)) : 0,
      truncated: true,
      jmespathApplied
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

import type { QueryPlan, ToolEffect } from "../types.js";

/**
 * Conservative query planner & object-aware read-first reranker for semantic routing.
 *
 * IMPORTANT SAFETY CONTRACT:
 * - `planQuery()` ONLY produces a retrieval hint (`search`). Never replace the user's
 *   original utterance with `search` when passing context to an Agent, parameter builder,
 *   audit log, permission check, or tool executor.
 * - `preferRead()` ONLY adjusts candidate ordering for retrieval based on reviewed tool
 *   `effect` metadata (`"read" | "change" | "unknown"`). It is NOT an access-control rule
 *   and never mutates candidate sets or raw similarity/confidence scores.
 */

const NEGATIVE_ACTION_RE =
  /^(?:(?:直接|原样|再次|单独|自动|批量|手动))?(?:发送|发邮件|发短信|通知|转发|同步|发布|催单|取消|关闭|删除|新增|新建|修改|调整|更改|改写|改(?!为)|锁定|暂停|停用|启动|开启|触发|执行|提交|办理|生成|汇总|统计|计算|核对|预测|巡检|列出|查询|查看|检查|展开|制作|剪成|做|调低|回传|导出|更新|上传|下载|创建|打印|支付|退款|发货|审批|驳回|合并|部署|运行|推送|清空|保存|转账)/;

const UNCLEAR_CLAUSE_RE =
  /(?:然后|同时|接着|除非|如果|否则|以免|而是|但是|只要|还要|改为|之后再|再帮|以后再|或者改|的时候|时再|会不会|是否|怎么办|吗$|呢$|(?:过|完成|成功|失败|取消|退款|关闭|删除|发货)的(?:订单|记录|客户|用户|文件|商品|产品)?$)/;

const QUOTE_OR_BRACKET_RE = /[“”「」『』《》"'‘’()（）【】[\]{}<>]/;

function isTrailingNegativeAction(clause: string): boolean {
  const x = clause.replace(/^(?:但是|但|也|并且|请|且)/, "").replace(/^请/, "");
  if (UNCLEAR_CLAUSE_RE.test(x) || QUOTE_OR_BRACKET_RE.test(x)) return false;

  // e.g. "不查售后退款列表" / "不看合并请求" (excluding state/time/threshold filters)
  if (
    /^不(?:查|看)(?!看|到|过|完|清|好|出|的|了|已|未|上周|上月|去年|昨天|今天|本月|本周|超过|大于|小于|低于|高于|含|带).+/.test(
      x
    )
  ) {
    return true;
  }

  // e.g. "不是查看以前的运行记录" (explicit contrastive action; excludes state filters like "不是这周的")
  const notBeMatch = x.match(/^不是(.+)$/);
  if (notBeMatch) {
    const body = notBeMatch[1];
    if (!/的$/.test(body) && NEGATIVE_ACTION_RE.test(body)) {
      return true;
    }
    return false;
  }

  // e.g. "不要取消这笔订单" / "不用查询其他批次的冷链去向" / "别催单"
  const m = x.match(/^(?:不要|不用|别|禁止|请勿|无需)(.+)$/);
  if (
    !m ||
    /^(?:只|仅|漏|忘|少|超过|低于|高于|包含|包括|带|再少|错过|限制|遗漏|忽略|过滤|省略)/.test(m[1])
  ) {
    return false;
  }
  return (
    NEGATIVE_ACTION_RE.test(m[1]) ||
    /^(?:从|给|为|向|对)[^，,。！？!?]{1,24}(?:提取|生成|发送|追加|实施|发布|推送|提交|启动|办理)/.test(
      m[1]
    )
  );
}

/**
 * Strips trailing explicit negative-action clauses into `excluded` while preserving
 * `original` intact. Quotations, multi-sentence text, status/time/threshold qualifiers,
 * and ambiguous structures are kept untouched.
 */
export function planQuery(original: string): QueryPlan {
  if (typeof original !== "string") {
    throw new TypeError("Expected query text");
  }
  const same: QueryPlan = { original, search: original, excluded: [] };
  if (!original.trim() || /[？?!！；;：:\n\r`]/.test(original)) return same;
  if (QUOTE_OR_BRACKET_RE.test(original)) return same;

  const match = original.trim().match(/^(.*?)([。.]?)$/u);
  const body = match?.[1] ?? "";
  const stop = match?.[2] ?? "";
  if (body && (/[。]/.test(body) || /\.\s/.test(body))) return same;
  if (!body || body.length > 320) return same;

  let prefix = body;
  const excluded: string[] = [];

  while (true) {
    const idx = Math.max(prefix.lastIndexOf("，"), prefix.lastIndexOf(","));
    if (idx < 0) break;
    const clause = prefix.slice(idx + 1).trim();
    if (!isTrailingNegativeAction(clause)) break;
    excluded.unshift(clause);
    prefix = prefix.slice(0, idx).trimEnd();
  }

  if (
    excluded.length === 0 ||
    prefix.trim().length < 3 ||
    /^(?:请)?(?:不|别|禁止|无需|如果|假如|当|若)/.test(prefix.trim()) ||
    /(?:翻译|原文|逐字|搜索包含|照抄|关键词|举例|例如|解释这句话|不允许|不要|别再|无需)/.test(
      prefix
    )
  ) {
    return same;
  }

  return {
    original,
    search: prefix + stop,
    excluded
  };
}

const MULTI_STEP_CONJUNCTION_RE =
  /(?:然后|接着|并且|顺便|(?<!合)并(?![非发购列存重排])|再把|再帮|再记|后请|之后|接下来|;|；|。.+|[“”"「」]|\band\b.+\b(?:create|update|delete|send|run|cancel|close|merge|trigger|approve|reject|issue|publish|deploy|pause|stop|schedule)\b)/i;

const ZH_WRITE_HINT_RE =
  /(?:取消|关闭(?!的)|删除|新增|新建|创建|修改|调整|更新|发送|发邮件|发短信|通知|转发|同步|发布|提交|审批|驳回|办理|触发|启动|开启|暂停|停用|部署|回滚|合并(?!请求)|拦截|写入|插入|记账|记到|入账|结掉|关掉|开具|开电子|生成|制作|下发|指派|排期|调度|隔离|退票|重发|核销)/;

const ZH_READ_LEAD_RE =
  /^(?:(?:我)?(?:只想|想|要|只|希望)|请|帮我|请帮我|帮忙|给我|麻烦|麻烦你)*(?:查|看|列出|列举|展示|读取|读出|显示|获取|检查|核对|调出|查看|翻一下|翻下|拉取|搜索|检索|找出|点开)/;

const EN_READ_LEAD_RE =
  /^(?:please\s+)?(?:list|show|view|look up|find|display|retrieve|check|get|read|how\s+(?:many|much|crowded|busy))\b/i;

const ZH_READ_FOLLOWUP_RE =
  /^(?:看看|看下|查看|查一下|核对|检查|了解|确认|结果怎么样|情况怎么样|状态怎么样|怎么样|进展怎么样|有没有)/;

/**
 * Conservative heuristic for whether a single retrieval hint expresses a purely
 * read-only / inspection intent. Returns false on multi-step or mutation phrasing.
 */
export function asksForReadOnly(query: string): boolean {
  const x = query.trim();
  if (!x || MULTI_STEP_CONJUNCTION_RE.test(x)) return false;

  const commaParts = x.split(/[，,]/).map((s) => s.trim()).filter(Boolean);
  if (commaParts.length > 2) return false;

  const lead = commaParts[0] ?? "";
  const isReadLead = ZH_READ_LEAD_RE.test(lead) || EN_READ_LEAD_RE.test(lead);
  if (!isReadLead) return false;

  if (commaParts.length === 2) {
    const second = commaParts[1];
    // Allow a single comma only when the second clause is purely read/inspection clarification
    // and contains no mutation/write intent (e.g. "帮我点开 R1024 退款，看看买家为什么要退").
    if (ZH_WRITE_HINT_RE.test(x)) return false;
    return ZH_READ_FOLLOWUP_RE.test(second);
  }

  return true;
}

const LEADING_VERBS = new Set([
  "list", "get", "check", "query", "read", "search", "inspect", "describe", "explain",
  "analyze", "calculate", "compute", "compare", "benchmark", "audit", "diagnose", "discover",
  "estimate", "evaluate", "forecast", "monitor", "predict", "preview", "recommend", "review",
  "segment", "summarize", "tail", "trace", "track", "validate", "verify", "run",
  "create", "update", "insert", "delete", "close", "cancel", "merge", "launch", "issue",
  "start", "stop", "trigger", "approve", "reject", "submit", "send", "push", "publish",
  "restart", "pause", "schedule", "adjust", "control", "dispatch", "intercept", "pin",
  "remove", "purge", "release", "deploy", "disable", "enable", "register", "log", "set",
  "save", "upload", "acknowledge", "assign", "categorize", "embed", "handle", "ignore",
  "mint", "preserve", "refund", "renew", "reply", "report", "resolve", "rollback", "scale",
  "sync", "upsert", "vacuum", "void", "generate", "design", "write", "extract", "export",
  "compress", "match", "optimize", "pitch", "render", "repurpose", "synthesize"
]);

const NOUN_STOP_WORDS = new Set([
  "all", "by", "for", "and", "or", "in", "to", "from", "of", "the", "a", "an", "on", "at", "with"
]);

function singularizeToken(tok: string): string {
  if (tok.length >= 5 && tok.endsWith("ies")) return `${tok.slice(0, -3)}y`;
  if (tok.length >= 5 && /(?:ches|shes|xes|zes|ses)$/.test(tok)) return tok.slice(0, -2);
  if (tok.length >= 4 && tok.endsWith("s") && !/(?:ss|us|is)$/.test(tok)) return tok.slice(0, -1);
  return tok;
}

/**
 * Extracts normalized business-object noun tokens from a tool ID (e.g.
 * `github__create_issue` -> `{"issue"}`, `feishu__bitable_insert_row` -> `{"bitable", "row"}`,
 * `github__trigger_workflow_dispatch` -> `{"workflow", "dispatch"}`).
 */
export function extractToolObjectNouns(toolId: string): Set<string> {
  const rawName = toolId.includes("__") ? toolId.split("__").slice(1).join("_") : toolId;
  const rawTokens = rawName
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

  const out = new Set<string>();
  for (let i = 0; i < rawTokens.length; i++) {
    const tok = rawTokens[i];
    // Skip leading action verb (or verb right after sub-resource namespace like "bitable")
    if (i === 0 && LEADING_VERBS.has(tok)) continue;
    if (i === 1 && rawTokens[0] === "bitable" && LEADING_VERBS.has(tok)) continue;
    if (NOUN_STOP_WORDS.has(tok)) continue;
    out.add(singularizeToken(tok));
  }
  return out;
}

function countNounOverlap(a: Set<string>, b: Set<string>): number {
  let n = 0;
  for (const tok of a) {
    if (b.has(tok)) n += 1;
  }
  return n;
}

/**
 * Object-aware read-first reranker:
 * Only activates when `asksForReadOnly(plan.search)` is true AND candidate #1 has
 * reviewed effect `"change"` AND belongs to a namespaced server (`family__`).
 * Searches same-family `"read"` candidates (preferring the highest business-object noun
 * overlap with #1, tie-breaking by existing rank order) and promotes the best match to #1.
 * Never alters candidate membership or raw scores.
 */
export function preferRead<T>(
  plan: QueryPlan,
  ranked: readonly T[],
  getToolId: (item: T) => string,
  getEffect: (item: T) => ToolEffect
): T[] {
  const out = ranked.slice();
  if (out.length < 2 || !asksForReadOnly(plan.search)) return out;
  if (getEffect(out[0]) !== "change") return out;

  const topId = getToolId(out[0]);
  if (!topId.includes("__")) return out;
  const familyPrefix = `${topId.split("__")[0]}__`;
  const topNouns = extractToolObjectNouns(topId);

  let bestIdx = -1;
  let bestOverlap = -1;

  for (let i = 1; i < out.length; i++) {
    const candId = getToolId(out[i]);
    if (!candId.startsWith(familyPrefix)) continue;
    if (getEffect(out[i]) !== "read") continue;

    const overlap = countNounOverlap(topNouns, extractToolObjectNouns(candId));
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      bestIdx = i;
    }
  }

  if (bestIdx > 0) {
    const [picked] = out.splice(bestIdx, 1);
    out.unshift(picked);
  }
  return out;
}

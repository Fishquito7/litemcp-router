import React, { useState } from "react";
import {
  CheckCircle2,
  FileJson,
  Layers,
  Play,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
  Zap
} from "lucide-react";
import { apiFetch } from "../lib/api";
import type { OverviewResponse, PlaygroundChatResponse } from "../types";

interface ArenaCompareProps {
  overview: OverviewResponse | null;
  onActivity: () => void;
}

const DEMO_SCENARIOS = [
  {
    title: "75条退货单自动分页 & JMESPath 裁剪",
    prompt: "帮我查一下店铺昨天所有待审核的退货退款订单列表",
    select: "items[:4].{order: order_id, sku: sku_code, amount: amount, reason: reason_code}"
  },
  {
    title: "电商售后 + 飞书多维表格（复合双意图）",
    prompt: "查看订单 ORD-20261213-8801 的退货详情，并把处理结果写入飞书多维表格",
    select: ""
  },
  {
    title: "小红书小眼睛限流诊断（无字面重合）",
    prompt: "我们小红书矩阵号最近笔记小眼睛只有两百是不是被限流了帮我体检一下",
    select: ""
  },
  {
    title: "企业季度 30 万免税额度测算",
    prompt: "公司这个季度开了 26.8 万普票，帮我算一下要不要交增值税以及还剩多少免税额度",
    select: ""
  },
  {
    title: "唤醒真实本地 stdio 子进程探活",
    prompt: "对本地真实子进程 MCP 发起健康探活测量延迟并返回子进程 PID",
    select: ""
  }
];

export const ArenaCompare: React.FC<ArenaCompareProps> = ({ overview, onActivity }) => {
  const [prompt, setPrompt] = useState(DEMO_SCENARIOS[0].prompt);
  const [selectExpr, setSelectExpr] = useState("");
  const [sessionId, setSessionId] = useState(() => `arena_${Date.now().toString(36)}`);
  const [turn, setTurn] = useState(1);
  const [lastToolId, setLastToolId] = useState<string | undefined>(undefined);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PlaygroundChatResponse | null>(null);
  const [page2Preview, setPage2Preview] = useState<string | null>(null);

  const runPrompt = async (customPrompt?: string, customSelect?: string) => {
    const msg = (customPrompt ?? prompt).trim();
    if (!msg) return;
    setRunning(true);
    setError(null);
    setPage2Preview(null);
    try {
      const json = await apiFetch<PlaygroundChatResponse>("/api/playground/chat", {
        method: "POST",
        body: JSON.stringify({
          message: msg,
          sessionId,
          turn,
          lastToolId,
          selectExpr: (customSelect ?? selectExpr).trim() || undefined
        })
      });
      setResult(json);
      setTurn((t) => t + 1);
      if (json.executedTool?.toolId) {
        setLastToolId(json.executedTool.toolId);
      }
      onActivity();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const fetchNextPage = async () => {
    if (!result?.executedTool?.cursor) return;
    try {
      const json = await apiFetch<{ text: string }>("/api/tools/call", {
        method: "POST",
        body: JSON.stringify({
          tool_id: "__page__",
          cursor: result.executedTool.cursor,
          args: { page: 2 }
        })
      });
      setPage2Preview(json.text);
      onActivity();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const resetSession = () => {
    setSessionId(`arena_${Date.now().toString(36)}`);
    setTurn(1);
    setLastToolId(undefined);
    setResult(null);
    setPage2Preview(null);
    setError(null);
  };

  const fullTokens = overview?.tokens.fullCatalogTokens ?? 40922;
  const metaTokens = overview?.tokens.metaToolsTokens ?? 257;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">在线实测与三方对比台</h1>
        <p className="mt-1 text-xs text-slate-500">
          实测调用将自动计入当前账号的「用量信息」与余额账本，实时验证前缀 KV-Cache 保护与双向 Token 压缩
        </p>
      </div>

      {/* 3-Way Architectural Comparison Cards */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="ds-card rounded-2xl border-l-4 border-l-rose-500 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-rose-600">方案 A · 传统全量挂载</span>
            <ShieldAlert className="h-4 w-4 text-rose-500" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {result
              ? `${result.tokenAccounting.fullMountTurnTokens.toLocaleString()} tok`
              : `${fullTokens.toLocaleString()} tok`}
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
            全量注入 {overview?.tokens.totalToolsRegistered ?? 215} 个原生 JSON Schema，首轮消耗{" "}
            <strong className="text-rose-600">{fullTokens.toLocaleString()} Tokens</strong>，上下文被工具定义淹没。
          </p>
        </div>

        <div className="ds-card rounded-2xl border-l-4 border-l-amber-500 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-amber-600">方案 B · 朴素动态改 tools/list</span>
            <Layers className="h-4 w-4 text-amber-500" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {result
              ? `${result.tokenAccounting.naiveDynamicTurnTokens.toLocaleString()} tok`
              : "跨轮破 KV-Cache"}
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
            每次跨领域修改顶层 <code className="rounded bg-slate-100 px-1 text-amber-700">tools/list</code>{" "}
            导致前缀哈希失效，历史对话被迫按 <strong className="text-amber-700">10 倍全价</strong> 重算。
          </p>
        </div>

        <div className="ds-card rounded-2xl border-l-4 border-l-[#4D6BFE] bg-[#EEF2FF]/35 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#4D6BFE]">
              方案 C · LiteMCP-Router（本方案）
            </span>
            <CheckCircle2 className="h-4 w-4 text-[#4D6BFE]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-2xl font-bold text-[#4D6BFE]">
              {result
                ? `${result.tokenAccounting.liteRouterTurnTokens.toLocaleString()} tok`
                : `${metaTokens} + ~110 tok`}
            </span>
            {result && (
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-700">
                省 {result.tokenAccounting.savingsVsFullPct}%
              </span>
            )}
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
            北向冻结 <strong className="text-slate-900">2 个元工具（{metaTokens} tok）</strong> 100% 保前缀
            KV-Cache + 尾部 TS 签名蒸馏 + JMESPath 出向裁剪。
          </p>
        </div>
      </div>

      {/* Live Interactive OPC Playground */}
      <div className="ds-card rounded-2xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <Zap className="h-4 w-4 text-[#4D6BFE]" />
              实时交互实测台（Turn-1 零往返预路由 → Turn-2+ 尾部软暴露）
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              当前会话：<code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[#4D6BFE]">{sessionId}</code> · 下一轮次：
              <strong className="text-slate-800">Turn {turn}</strong>
              {lastToolId ? ` · Markov 上一步：${lastToolId}` : " · 首轮预路由"}
            </p>
          </div>
          <button
            onClick={resetSession}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            重置为 Turn 1
          </button>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {DEMO_SCENARIOS.map((sc) => (
            <button
              key={sc.title}
              onClick={() => {
                setPrompt(sc.prompt);
                setSelectExpr(sc.select);
                void runPrompt(sc.prompt, sc.select);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-[#4D6BFE] hover:bg-[#EEF2FF] hover:text-[#4D6BFE]"
            >
              <Play className="h-3 w-3 text-[#4D6BFE]" />
              {sc.title}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runPrompt();
          }}
          className="mt-4 space-y-2.5"
        >
          <div className="flex flex-col gap-2.5 md:flex-row">
            <input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="输入任意中文任务，自动在内置工具库与你的私有托管 MCP 中检索执行..."
              className="flex-1 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:border-[#4D6BFE] focus:outline-none focus:ring-2 focus:ring-[#4D6BFE]/15"
            />
            <button
              type="submit"
              disabled={running}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#4D6BFE] px-6 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#3B57E8] disabled:opacity-50"
            >
              <Send className="h-4 w-4" />
              {running ? "路由执行中…" : `执行 Turn ${turn}`}
            </button>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <span className="shrink-0 text-[11px] text-slate-500">
              可选出向 JMESPath <code className="rounded bg-slate-100 px-1 text-[#4D6BFE]">select</code> 投影（留空则自动分页）：
            </span>
            <input
              type="text"
              value={selectExpr}
              onChange={(e) => setSelectExpr(e.target.value)}
              placeholder='例如: items[:3].{id: order_id, amount: amount, reason: reason_code}'
              className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs text-slate-800 placeholder-slate-400 focus:border-[#4D6BFE] focus:bg-white focus:outline-none"
            />
          </div>
        </form>

        {error && (
          <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
            {error}
          </div>
        )}

        {result && (
          <div className="mt-5 grid gap-4 lg:grid-cols-2">
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4D6BFE]">
                  <Sparkles className="h-3.5 w-3.5" />
                  路由与执行摘要（{result.routeTrace.latencyMs}ms · {result.routeTrace.embedBackend}）
                </span>
                <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-mono text-[10px] font-medium text-emerald-700">
                  {result.strategy === "turn1_zero_rtt_preroute"
                    ? "Turn-1 Zero-RTT"
                    : "Turn-2+ KV-Cache Frozen"}
                </span>
              </div>
              <div className="whitespace-pre-wrap text-xs leading-relaxed text-slate-700">
                {result.answer}
              </div>
              <div>
                <div className="mb-1 text-[11px] text-slate-500">
                  尾部注入的紧凑 TypeScript 签名（{result.routeTrace.renderedTokens} Tokens）：
                </div>
                <pre className="max-h-44 overflow-auto rounded-lg border border-slate-200 bg-slate-900 p-2.5 font-mono text-[11px] text-emerald-300">
                  {result.routeTrace.renderedBlock}
                </pre>
              </div>
            </div>

            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <FileJson className="h-3.5 w-3.5 text-[#4D6BFE]" />
                  真实工具执行与出向裁剪载荷
                </span>
                {result.executedTool && (
                  <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
                    <span className="text-slate-500">
                      原始 {result.executedTool.rawOutputTokens.toLocaleString()} tok
                    </span>
                    <span className="font-semibold text-emerald-600">
                      → 净出向 {result.executedTool.prunedOutputTokens.toLocaleString()} tok
                      {result.executedTool.outboundSavingsPct > 0
                        ? ` (-${result.executedTool.outboundSavingsPct}%)`
                        : ""}
                    </span>
                  </div>
                )}
              </div>

              {result.executedTool && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-mono font-medium text-[#4D6BFE]">
                      {result.executedTool.toolId} @ {result.executedTool.serverId}
                    </span>
                    {result.executedTool.cursor && (
                      <button
                        onClick={() => void fetchNextPage()}
                        className="rounded-lg border border-[#C7D2FE] bg-[#EEF2FF] px-2.5 py-1 font-mono text-[11px] font-medium text-[#4D6BFE] hover:bg-indigo-100"
                      >
                        游标 {result.executedTool.cursor} 拉取第 2 页 →
                      </button>
                    )}
                  </div>
                  <pre className="max-h-56 overflow-auto rounded-lg border border-slate-200 bg-slate-900 p-2.5 font-mono text-[11px] text-slate-200">
                    {(() => {
                      try {
                        return JSON.stringify(JSON.parse(result.executedTool.previewText), null, 2);
                      } catch {
                        return result.executedTool.previewText;
                      }
                    })()}
                  </pre>
                </>
              )}

              {page2Preview && (
                <div>
                  <div className="mb-1 text-[11px] font-semibold text-emerald-700">
                    ✅ 游标分页第 2 页实测返回（无需重新查询下游）：
                  </div>
                  <pre className="max-h-40 overflow-auto rounded-lg border border-emerald-200 bg-slate-900 p-2.5 font-mono text-[11px] text-emerald-300">
                    {(() => {
                      try {
                        return JSON.stringify(JSON.parse(page2Preview), null, 2);
                      } catch {
                        return page2Preview;
                      }
                    })()}
                  </pre>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

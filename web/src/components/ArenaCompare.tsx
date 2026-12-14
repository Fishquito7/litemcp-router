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
import type { OverviewResponse, PlaygroundChatResponse } from "../types";

interface ArenaCompareProps {
  overview: OverviewResponse | null;
  onActivity: () => void;
}

const DEMO_SCENARIOS = [
  {
    title: "场景 1：75条退货单大 JSON 自动分页 & JMESPath 裁剪",
    prompt: "帮我查一下店铺昨天所有待审核的退货退款订单列表",
    select: "items[:4].{order: order_id, sku: sku_code, amount: amount, reason: reason_code}"
  },
  {
    title: "场景 2：电商售后审批 + 写入飞书多维表格（复合双意图）",
    prompt: "查看订单 ORD-20261213-8801 的退货详情，并把处理结果写入飞书多维表格",
    select: ""
  },
  {
    title: "场景 3：小红书账号限流诊断（纯口语无字面重合）",
    prompt: "我们小红书矩阵号最近笔记小眼睛只有两百是不是被限流了帮我体检一下",
    select: ""
  },
  {
    title: "场景 4：一人公司季度小规模 30 万免税额度测算",
    prompt: "公司这个季度开了 26.8 万普票，帮我算一下要不要交增值税以及还剩多少免税额度",
    select: ""
  },
  {
    title: "场景 5：唤醒真实本地 stdio 子进程探活（查看真实 OS PID）",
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
  const [result, setResult] = useState<PlaygroundChatResponse | null>(null);
  const [page2Preview, setPage2Preview] = useState<string | null>(null);

  const runPrompt = async (customPrompt?: string, customSelect?: string) => {
    const msg = (customPrompt ?? prompt).trim();
    if (!msg) return;
    setRunning(true);
    setPage2Preview(null);
    try {
      const res = await fetch("/api/playground/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: msg,
          sessionId,
          turn,
          lastToolId,
          selectExpr: (customSelect ?? selectExpr).trim() || undefined
        })
      });
      const json = (await res.json()) as PlaygroundChatResponse;
      setResult(json);
      setTurn((t) => t + 1);
      if (json.executedTool?.toolId) {
        setLastToolId(json.executedTool.toolId);
      }
      onActivity();
    } finally {
      setRunning(false);
    }
  };

  const fetchNextPage = async () => {
    if (!result?.executedTool?.cursor) return;
    const res = await fetch("/api/tools/call", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tool_id: "__page__",
        cursor: result.executedTool.cursor,
        args: { page: 2 }
      })
    });
    const json = await res.json();
    setPage2Preview(json.text);
    onActivity();
  };

  const resetSession = () => {
    setSessionId(`arena_${Date.now().toString(36)}`);
    setTurn(1);
    setLastToolId(undefined);
    setResult(null);
    setPage2Preview(null);
  };

  const fullTokens = overview?.tokens.fullCatalogTokens ?? 40922;
  const metaTokens = overview?.tokens.metaToolsTokens ?? 257;

  return (
    <div className="space-y-5">
      {/* 3-Way Architectural Comparison Cards */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="rounded-2xl border border-rose-500/30 bg-rose-950/15 p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-rose-300">方案 A · 传统全量挂载</span>
            <ShieldAlert className="h-4 w-4 text-rose-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-rose-200">
            {result
              ? `${result.tokenAccounting.fullMountTurnTokens.toLocaleString()} tok`
              : `${fullTokens.toLocaleString()} tok`}
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
            全量注入 {overview?.tokens.totalToolsRegistered ?? 215} 个原生 JSON Schema，首轮即消耗{" "}
            <strong className="text-rose-300">{fullTokens.toLocaleString()} Tokens</strong>
            ，上下文被工具定义淹没，且下游百行 JSON 原始返回直接挤爆窗口。
          </p>
        </div>

        <div className="rounded-2xl border border-amber-500/30 bg-amber-950/15 p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-amber-300">方案 B · 朴素动态改 tools/list</span>
            <Layers className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-amber-200">
            {result
              ? `${result.tokenAccounting.naiveDynamicTurnTokens.toLocaleString()} tok`
              : "跨轮破 KV-Cache"}
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
            每当跨领域切换工具修改顶层 <code className="text-amber-300">tools/list</code>
            ，大模型前缀哈希立即变化，整段历史上下文被迫按 <strong className="text-amber-300">10 倍全价</strong> 重算！
          </p>
        </div>

        <div className="rounded-2xl border border-emerald-500/40 bg-emerald-950/20 p-4 shadow-lg shadow-emerald-950/30">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-emerald-300">
              方案 C · LiteMCP-Router（本方案）
            </span>
            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2 font-mono">
            <span className="text-2xl font-bold text-emerald-300">
              {result
                ? `${result.tokenAccounting.liteRouterTurnTokens.toLocaleString()} tok`
                : `${metaTokens} + ~110 tok`}
            </span>
            {result && (
              <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-xs text-emerald-300">
                省 {result.tokenAccounting.savingsVsFullPct}%
              </span>
            )}
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
            北向冻结 <strong className="text-emerald-300">2 个元工具（{metaTokens} tok）</strong> 100% 保前缀
            KV-Cache + 尾部 TS 签名蒸馏 + JMESPath 出向裁剪与分页。
          </p>
        </div>
      </div>

      {/* Live Interactive OPC Playground */}
      <div className="glass-card rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-white">
              <Zap className="h-4 w-4 text-cyan-400" />
              现场评委交互实测台（Turn-1 零往返预路由 → Turn-2+ 尾部软暴露）
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              当前会话：<code className="text-cyan-300">{sessionId}</code> · 下一轮次：
              <strong className="text-white">Turn {turn}</strong>
              {lastToolId ? ` · Markov 上一步工具：${lastToolId}` : " · 首轮预路由模式"}
            </p>
          </div>
          <button
            onClick={resetSession}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800 hover:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            重置为 Turn 1
          </button>
        </div>

        {/* Preset Scenario Pills */}
        <div className="mt-4 flex flex-wrap gap-2">
          {DEMO_SCENARIOS.map((sc) => (
            <button
              key={sc.title}
              onClick={() => {
                setPrompt(sc.prompt);
                setSelectExpr(sc.select);
                void runPrompt(sc.prompt, sc.select);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-900/90 px-3 py-1.5 text-xs text-slate-200 transition hover:border-cyan-500/50 hover:bg-slate-800 hover:text-cyan-200"
            >
              <Play className="h-3 w-3 text-cyan-400" />
              {sc.title}
            </button>
          ))}
        </div>

        {/* Input Form */}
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
              placeholder="向 OPC 超级个体 AI 网关下达任意中文任务..."
              className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-4 py-2.5 text-sm text-white placeholder-slate-500 focus:border-cyan-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={running}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-indigo-500 px-6 py-2.5 text-sm font-semibold text-white shadow-lg shadow-cyan-500/20 transition hover:brightness-110 disabled:opacity-50"
            >
              <Send className="h-4 w-4" />
              {running ? "路由执行中…" : `执行 Turn ${turn}`}
            </button>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <span className="shrink-0 text-[11px] text-slate-400">
              可选出向 JMESPath <code className="text-cyan-300">select</code> 投影（留空则触发超限自动分页）：
            </span>
            <input
              type="text"
              value={selectExpr}
              onChange={(e) => setSelectExpr(e.target.value)}
              placeholder='例如: items[:3].{id: order_id, amount: amount, reason: reason_code}'
              className="flex-1 rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 font-mono text-xs text-cyan-200 placeholder-slate-600 focus:border-cyan-500 focus:outline-none"
            />
          </div>
        </form>

        {/* Live Result Display */}
        {result && (
          <div className="mt-5 grid gap-4 lg:grid-cols-2">
            <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/90 p-4">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-cyan-300">
                  <Sparkles className="h-3.5 w-3.5" />
                  路由与执行摘要（{result.routeTrace.latencyMs}ms · {result.routeTrace.embedBackend}）
                </span>
                <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                  {result.strategy === "turn1_zero_rtt_preroute"
                    ? "Turn-1 Zero-RTT"
                    : "Turn-2+ KV-Cache Frozen"}
                </span>
              </div>
              <div className="whitespace-pre-wrap text-xs leading-relaxed text-slate-200">
                {result.answer}
              </div>
              <div>
                <div className="mb-1 text-[11px] text-slate-400">
                  尾部注入的紧凑 TypeScript 签名（{result.routeTrace.renderedTokens} Tokens）：
                </div>
                <pre className="max-h-44 overflow-auto rounded-lg border border-slate-800 bg-slate-900/90 p-2.5 font-mono text-[11px] text-emerald-300">
                  {result.routeTrace.renderedBlock}
                </pre>
              </div>
            </div>

            <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/90 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-300">
                  <FileJson className="h-3.5 w-3.5" />
                  真实工具执行与出向裁剪载荷
                </span>
                {result.executedTool && (
                  <div className="flex items-center gap-2 font-mono text-[11px]">
                    <span className="text-slate-400">
                      原始 {result.executedTool.rawOutputTokens.toLocaleString()} tok
                    </span>
                    <span className="text-emerald-300">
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
                    <span className="font-mono text-cyan-300">
                      {result.executedTool.toolId} @ {result.executedTool.serverId}
                    </span>
                    {result.executedTool.cursor && (
                      <button
                        onClick={() => void fetchNextPage()}
                        className="rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 font-mono text-[11px] text-cyan-200 hover:bg-cyan-500/25"
                      >
                        用游标 {result.executedTool.cursor} 拉取第 2 页 →
                      </button>
                    )}
                  </div>
                  <pre className="max-h-56 overflow-auto rounded-lg border border-slate-800 bg-slate-900/90 p-2.5 font-mono text-[11px] text-slate-200">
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
                  <div className="mb-1 text-[11px] font-medium text-emerald-300">
                    ✅ 游标分页第 2 页实测返回（无需重新查询下游）：
                  </div>
                  <pre className="max-h-40 overflow-auto rounded-lg border border-emerald-500/30 bg-emerald-950/20 p-2.5 font-mono text-[11px] text-emerald-200">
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

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  FileJson,
  Layers,
  Lock,
  Play,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
  Wrench,
  Zap
} from "lucide-react";
import { apiFetch } from "../lib/api";
import type {
  OverviewResponse,
  PlaygroundChatResponse,
  PublicCustomMcpServer,
  RouteScope
} from "../types";

interface ArenaCompareProps {
  overview: OverviewResponse | null;
  onActivity: () => void;
}

interface QuickScenario {
  title: string;
  prompt: string;
  select: string;
  scope: RouteScope;
  executeTopTool: boolean;
  isCustom?: boolean;
}

const BUILTIN_SCENARIOS: QuickScenario[] = [
  {
    title: "75条退货单分页 & JMESPath 裁剪",
    prompt: "帮我查一下店铺昨天所有待审核的退货退款订单列表",
    select: "items[:4].{order: order_id, sku: sku_code, amount: amount, reason: reason_code}",
    scope: "all",
    executeTopTool: true
  },
  {
    title: "电商售后 + 飞书多维表格（复合双意图）",
    prompt: "查看订单 ORD-20261213-8801 的退货详情，并把处理结果写入飞书多维表格",
    select: "",
    scope: "all",
    executeTopTool: true
  },
  {
    title: "小红书小眼睛限流诊断（无字面重合）",
    prompt: "我们小红书矩阵号最近笔记小眼睛只有两百是不是被限流了帮我体检一下",
    select: "",
    scope: "all",
    executeTopTool: true
  },
  {
    title: "无关提问（低置信度 < 0.35 拦截）",
    prompt: "今天晚饭吃红烧肉还是糖醋排骨",
    select: "",
    scope: "all",
    executeTopTool: false
  }
];

function buildCustomScenarios(servers: PublicCustomMcpServer[]): QuickScenario[] {
  const active = servers.filter((s) => s.enabled && s.toolCount > 0);
  const scenarios: QuickScenario[] = [];

  for (const srv of active.slice(0, 4)) {
    const slugLower = srv.slug.toLowerCase();
    const nameLower = srv.name.toLowerCase();

    if (slugLower.includes("github") || nameLower.includes("github")) {
      scenarios.push({
        title: `我的托管 · ${srv.name}（新建仓库/删除文件）`,
        prompt: "删除 GitHub 仓库里的文件",
        select: "",
        scope: "custom",
        executeTopTool: false,
        isCustom: true
      });
    } else if (slugLower.includes("rea") || nameLower.includes("rea")) {
      scenarios.push({
        title: `我的托管 · ${srv.name}（二进制加载镜像）`,
        prompt: "查看二进制程序的加载镜像和重定位信息",
        select: "",
        scope: "custom",
        executeTopTool: false,
        isCustom: true
      });
      scenarios.push({
        title: `我的托管 · ${srv.name}（搜索汇编指令）`,
        prompt: "搜索汇编指令按助记符和操作数查找",
        select: "",
        scope: "custom",
        executeTopTool: false,
        isCustom: true
      });
    } else if (srv.tools.length > 0) {
      const sampleTool = srv.tools[0];
      scenarios.push({
        title: `我的托管 · ${srv.name}（${srv.toolCount} 工具）`,
        prompt: sampleTool.description.slice(0, 48) || sampleTool.name,
        select: "",
        scope: "custom",
        executeTopTool: false,
        isCustom: true
      });
    }
  }
  return scenarios;
}

export const ArenaCompare: React.FC<ArenaCompareProps> = ({ overview, onActivity }) => {
  const [customServers, setCustomServers] = useState<PublicCustomMcpServer[]>([]);
  const [scope, setScope] = useState<RouteScope>("all");
  const [executeTopTool, setExecuteTopTool] = useState(true);
  const [prompt, setPrompt] = useState(BUILTIN_SCENARIOS[0].prompt);
  const [selectExpr, setSelectExpr] = useState("");
  const [sessionId, setSessionId] = useState(() => `arena_${Date.now().toString(36)}`);
  const [turn, setTurn] = useState(1);
  const [lastToolId, setLastToolId] = useState<string | undefined>(undefined);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PlaygroundChatResponse | null>(null);
  const [page2Preview, setPage2Preview] = useState<string | null>(null);

  // Inline manual test call for any matched candidate (especially personal custom MCP tools)
  const [manualToolId, setManualToolId] = useState<string | null>(null);
  const [manualArgsJson, setManualArgsJson] = useState("{}");
  const [manualBusy, setManualBusy] = useState(false);
  const [manualOutput, setManualOutput] = useState<string | null>(null);

  useEffect(() => {
    void apiFetch<{ ok: boolean; servers: PublicCustomMcpServer[] }>("/api/servers")
      .then((res) => {
        const srvs = res.servers ?? [];
        setCustomServers(srvs);
      })
      .catch(() => {});
  }, [overview?.servers.customCount, overview?.servers.customToolCount]);

  const enabledCustomServers = useMemo(
    () => customServers.filter((s) => s.enabled && s.toolCount > 0),
    [customServers]
  );
  const customToolCount = useMemo(
    () => enabledCustomServers.reduce((acc, s) => acc + s.toolCount, 0),
    [enabledCustomServers]
  );
  const customScenarios = useMemo(
    () => buildCustomScenarios(enabledCustomServers),
    [enabledCustomServers]
  );

  const runPrompt = async (opts?: {
    prompt?: string;
    select?: string;
    scope?: RouteScope;
    executeTopTool?: boolean;
  }) => {
    const msg = (opts?.prompt ?? prompt).trim();
    if (!msg) return;
    const useScope = opts?.scope ?? scope;
    const useExec = opts?.executeTopTool ?? executeTopTool;
    const useSelect = opts?.select !== undefined ? opts.select : selectExpr;

    setRunning(true);
    setError(null);
    setPage2Preview(null);
    setManualToolId(null);
    setManualOutput(null);
    try {
      const json = await apiFetch<PlaygroundChatResponse>("/api/playground/chat", {
        method: "POST",
        body: JSON.stringify({
          message: msg,
          sessionId,
          turn,
          scope: useScope,
          topK: 5,
          executeTopTool: useExec,
          lastToolId,
          selectExpr: useSelect.trim() || undefined
        })
      });
      setResult(json);
      setTurn((t) => t + 1);
      if (json.executedTool?.toolId) {
        setLastToolId(json.executedTool.toolId);
      } else if (json.routeTrace.candidates[0]?.toolId) {
        setLastToolId(json.routeTrace.candidates[0].toolId);
      }
      onActivity();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const handleManualCall = async (toolId: string) => {
    setManualBusy(true);
    setManualOutput(null);
    try {
      const parsed = manualArgsJson.trim() ? (JSON.parse(manualArgsJson) as Record<string, unknown>) : {};
      const res = await apiFetch<{
        isError?: boolean;
        text: string;
        rawTokens: number;
        prunedTokens: number;
        latencyMs: number;
      }>("/api/tools/call", {
        method: "POST",
        body: JSON.stringify({
          tool_id: toolId,
          args: parsed,
          select: selectExpr.trim() || undefined
        })
      });
      let formatted = res.text;
      try {
        formatted = JSON.stringify(JSON.parse(res.text), null, 2);
      } catch {
        // plain text
      }
      setManualOutput(
        `// ${res.isError ? "ERROR" : "OK"} · ${res.latencyMs}ms · Tokens: ${res.rawTokens} → ${res.prunedTokens}\n${formatted}`
      );
      onActivity();
    } catch (err) {
      setManualOutput(`调用失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setManualBusy(false);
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
    setManualToolId(null);
    setManualOutput(null);
    setError(null);
  };

  const fullTokens =
    result?.tokenAccounting.scopeCatalogTokens ??
    overview?.tokens.fullCatalogTokens ??
    40922;
  const metaTokens = overview?.tokens.metaToolsTokens ?? 257;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">在线实测台</h1>
          <p className="mt-1 text-xs text-slate-500">
            同时覆盖<strong>内置演示工具</strong>与您<strong>个人 Profile 挂载的私有 MCP 服务</strong>，实时查看中英双语语义置信度、蒸馏签名与双向 Token 压缩
          </p>
        </div>

        {/* Scope Switcher */}
        <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-medium">
          {(
            [
              { id: "all", label: `全部工具 (${overview?.tokens.totalToolsRegistered ?? 215})` },
              { id: "custom", label: `仅我的托管 (${customToolCount})` },
              { id: "builtin", label: "仅内置演示" }
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              onClick={() => {
                setScope(tab.id);
                // When switching to personal custom MCPs, default to safe route-only unless user enables auto-exec
                if (tab.id === "custom") setExecuteTopTool(false);
                else setExecuteTopTool(true);
              }}
              className={`rounded-lg px-3 py-1.5 transition ${
                scope === tab.id
                  ? "bg-white text-[#4D6BFE] shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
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
            全量注入当前范围{" "}
            <strong className="text-slate-700">
              {result ? result.routeTrace.totalTools : (overview?.tokens.totalToolsRegistered ?? 215)}
            </strong>{" "}
            个原生 JSON Schema，首轮消耗{" "}
            <strong className="text-rose-600">{fullTokens.toLocaleString()} Tokens</strong>。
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
            KV-Cache + 尾部 TS 签名蒸馏 + 低于 0.35 置信度自动拦截。
          </p>
        </div>
      </div>

      {/* Live Interactive Playground */}
      <div className="ds-card rounded-2xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <Zap className="h-4 w-4 text-[#4D6BFE]" />
              实时语义匹配与调用实测台
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              当前会话：<code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[#4D6BFE]">{sessionId}</code> · 下一轮次：
              <strong className="text-slate-800">Turn {turn}</strong>
              {lastToolId ? ` · Markov 上一步：${lastToolId}` : " · 首轮预路由"} ·{" "}
              已接入私有服务 <strong className="text-[#4D6BFE]">{enabledCustomServers.length}</strong> 个（{customToolCount} 工具）
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={executeTopTool}
                onChange={(e) => setExecuteTopTool(e.target.checked)}
                className="accent-[#4D6BFE]"
              />
              自动执行 Top-1
            </label>
            <button
              onClick={resetSession}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              重置 Turn 1
            </button>
          </div>
        </div>

        {/* User's Personal Mounted MCP Quick Chips */}
        {customScenarios.length > 0 && (
          <div className="mt-4">
            <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-[#4D6BFE]">
              <Lock className="h-3 w-3" />
              我的个人托管 MCP 实测样例（支持中文跨语言匹配英文工具）：
            </div>
            <div className="flex flex-wrap gap-2">
              {customScenarios.map((sc) => (
                <button
                  key={sc.title}
                  onClick={() => {
                    setScope(sc.scope);
                    setExecuteTopTool(sc.executeTopTool);
                    setPrompt(sc.prompt);
                    setSelectExpr(sc.select);
                    void runPrompt({
                      prompt: sc.prompt,
                      select: sc.select,
                      scope: sc.scope,
                      executeTopTool: sc.executeTopTool
                    });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#C7D2FE] bg-[#EEF2FF]/70 px-3 py-1.5 text-xs font-medium text-[#4D6BFE] transition hover:bg-indigo-100"
                >
                  <Boxes className="h-3 w-3" />
                  {sc.title}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Built-in Quick Chips */}
        <div className="mt-3">
          <div className="mb-1.5 text-[11px] font-medium text-slate-400">内置演示与拦截样例：</div>
          <div className="flex flex-wrap gap-2">
            {BUILTIN_SCENARIOS.map((sc) => (
              <button
                key={sc.title}
                onClick={() => {
                  setScope(sc.scope);
                  setExecuteTopTool(sc.executeTopTool);
                  setPrompt(sc.prompt);
                  setSelectExpr(sc.select);
                  void runPrompt({
                    prompt: sc.prompt,
                    select: sc.select,
                    scope: sc.scope,
                    executeTopTool: sc.executeTopTool
                  });
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-[#4D6BFE] hover:bg-[#EEF2FF] hover:text-[#4D6BFE]"
              >
                <Play className="h-3 w-3 text-[#4D6BFE]" />
                {sc.title}
              </button>
            ))}
          </div>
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
              placeholder="输入任意中文或英文任务，自动在个人托管 MCP 与内置工具池中语义检索..."
              className="flex-1 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:border-[#4D6BFE] focus:outline-none focus:ring-2 focus:ring-[#4D6BFE]/15"
            />
            <button
              type="submit"
              disabled={running}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#4D6BFE] px-6 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#3B57E8] disabled:opacity-50"
            >
              <Send className="h-4 w-4" />
              {running ? "路由检索中…" : `执行 Turn ${turn}`}
            </button>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <span className="shrink-0 text-[11px] text-slate-500">
              可选出向 JMESPath <code className="rounded bg-slate-100 px-1 text-[#4D6BFE]">select</code> 投影：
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
          <div className="mt-5 space-y-5">
            {/* Matched Candidates Table with Confidence + Custom Badge + Inline Manual Call */}
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-900">
                  <Sparkles className="h-4 w-4 text-[#4D6BFE]" />
                  <span>
                    语义匹配结果（共检索 {result.routeTrace.totalTools} 工具 · 耗时 {result.routeTrace.latencyMs}ms ·{" "}
                    {result.routeTrace.embedModel || result.routeTrace.embedBackend}）
                  </span>
                </div>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-mono text-[11px] text-slate-600">
                  门槛 ≥ {(result.routeTrace.minConfidenceThreshold ?? 0.35).toFixed(2)} · 最高原始{" "}
                  {(result.routeTrace.topRawConfidence ?? 0).toFixed(2)}
                </span>
              </div>

              {result.routeTrace.candidates.length === 0 ? (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs text-amber-900">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <div>
                    <div className="font-semibold">
                      已触发低置信度拦截（返回 0 个工具）
                    </div>
                    <div className="mt-0.5 text-amber-800">
                      所有候选工具综合置信度均低于 {(result.routeTrace.minConfidenceThreshold ?? 0.35).toFixed(2)}
                      （最高 {(result.routeTrace.topRawConfidence ?? 0).toFixed(2)}），本次不注入任何工具签名，也不唤醒下游服务。
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {result.routeTrace.candidates.map((c, idx) => {
                    const confPct = Math.round(c.confidence * 100);
                    const isManualOpen = manualToolId === c.toolId;
                    return (
                      <div
                        key={c.toolId}
                        className={`rounded-xl border p-3 text-xs transition ${
                          c.isCustom
                            ? "border-[#C7D2FE] bg-[#EEF2FF]/35"
                            : "border-slate-200/90 bg-slate-50/60"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-white font-mono text-[11px] font-bold text-slate-700 ring-1 ring-slate-200">
                              #{idx + 1}
                            </span>
                            <span className="font-mono font-semibold text-[#4D6BFE]">{c.toolId}</span>
                            {c.isCustom ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-[#4D6BFE] px-2 py-0.5 text-[10px] font-semibold text-white">
                                <Lock className="h-2.5 w-2.5" />
                                我的托管
                              </span>
                            ) : (
                              <span className="rounded-full bg-slate-200/80 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                                内置 · {c.domainZh}
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-3">
                            <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
                              <span className="text-slate-400">
                                cos {c.vectorScore.toFixed(3)} · bm25 {c.bm25Score.toFixed(0)}
                              </span>
                              <div className="flex items-center gap-1.5">
                                <div className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-200">
                                  <div
                                    className={`h-full rounded-full ${
                                      confPct >= 65
                                        ? "bg-emerald-500"
                                        : confPct >= 45
                                          ? "bg-[#4D6BFE]"
                                          : "bg-amber-500"
                                    }`}
                                    style={{ width: `${Math.min(100, confPct)}%` }}
                                  />
                                </div>
                                <span className="font-semibold text-slate-800">{confPct}%</span>
                              </div>
                              <span className="text-emerald-600">
                                {c.rawSchemaTokens}→{c.distilledTokens} tok
                              </span>
                            </div>

                            <button
                              type="button"
                              onClick={() => {
                                if (isManualOpen) {
                                  setManualToolId(null);
                                  setManualOutput(null);
                                } else {
                                  setManualToolId(c.toolId);
                                  setManualArgsJson("{}");
                                  setManualOutput(null);
                                }
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-[#4D6BFE] hover:text-[#4D6BFE]"
                            >
                              <Wrench className="h-3 w-3" />
                              {isManualOpen ? "收起试调" : "传参试调"}
                            </button>
                          </div>
                        </div>

                        <p className="mt-1.5 line-clamp-2 text-[11px] text-slate-600">{c.summaryZh}</p>
                        <div className="mt-1 truncate font-mono text-[10px] text-slate-500">
                          {c.tsSignature}
                        </div>

                        {isManualOpen && (
                          <div className="mt-3 space-y-2 border-t border-slate-200 pt-3">
                            <div className="flex flex-col gap-2 sm:flex-row">
                              <textarea
                                rows={2}
                                value={manualArgsJson}
                                onChange={(e) => setManualArgsJson(e.target.value)}
                                placeholder='输入该工具真实 JSON 参数，例如 {"owner":"...","repo":"..."}'
                                className="flex-1 rounded-lg border border-slate-200 bg-white p-2 font-mono text-[11px] text-slate-800 focus:border-[#4D6BFE] focus:outline-none"
                              />
                              <button
                                type="button"
                                disabled={manualBusy}
                                onClick={() => void handleManualCall(c.toolId)}
                                className="self-start rounded-lg bg-[#4D6BFE] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3B57E8] disabled:opacity-50"
                              >
                                {manualBusy ? "调用中…" : "执行调用"}
                              </button>
                            </div>
                            {manualOutput && (
                              <pre className="max-h-48 overflow-auto rounded-lg border border-slate-200 bg-slate-900 p-2.5 font-mono text-[11px] text-emerald-300">
                                {manualOutput}
                              </pre>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Bottom Split: Distilled TS Block + Execution Result */}
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4D6BFE]">
                    <Sparkles className="h-3.5 w-3.5" />
                    尾部软暴露紧凑签名（{result.routeTrace.renderedTokens} Tokens）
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
                <pre className="max-h-44 overflow-auto rounded-lg border border-slate-200 bg-slate-900 p-2.5 font-mono text-[11px] text-emerald-300">
                  {result.routeTrace.renderedBlock}
                </pre>
              </div>

              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                    <FileJson className="h-3.5 w-3.5 text-[#4D6BFE]" />
                    工具执行与出向裁剪载荷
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

                {result.executedTool ? (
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
                ) : (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-white p-6 text-center text-xs text-slate-500">
                    {result.routeTrace.candidates.length === 0
                      ? "未命中达标工具，未执行任何下游调用。"
                      : "当前为「仅语义匹配模式」，请点击上方任意命中工具的「传参试调」按钮传入真实参数执行。"}
                  </div>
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
          </div>
        )}
      </div>
    </div>
  );
};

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
      const parsed = manualArgsJson.trim()
        ? (JSON.parse(manualArgsJson) as Record<string, unknown>)
        : {};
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
    result?.tokenAccounting.scopeCatalogTokens ?? overview?.tokens.fullCatalogTokens ?? 40922;
  const metaTokens = overview?.tokens.metaToolsTokens ?? 256;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="mb-2 text-[24px] font-semibold leading-[32px] tracking-tight text-[#f9fafb]">
            在线实测台
          </h1>
          <p className="text-[14px] leading-[22px] text-[#adb2b8]">
            同时覆盖内置演示工具与个人 Profile 挂载的私有 MCP 服务，实时检验中英双语语义路由、蒸馏签名与双向压缩。
          </p>
        </div>

        {/* DeepSeek Dark Segmented Scope Switcher */}
        <div className="ds-segmented">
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
                if (tab.id === "custom") setExecuteTopTool(false);
                else setExecuteTopTool(true);
              }}
              className={`ds-segmented-btn ${scope === tab.id ? "ds-segmented-btn--active" : ""}`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* 3-Way Architectural Comparison Cards */}
      <div className="grid gap-3 lg:grid-cols-3">
        <div className="ds-card border-l-[3px] border-l-[#f25a5a] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#f25a5a]">方案 A · 传统全量挂载</span>
            <ShieldAlert className="h-4 w-4 text-[#f25a5a]" />
          </div>
          <div className="mt-2 font-mono text-[24px] font-medium tabular-nums text-[#f9fafb]">
            {result
              ? `${result.tokenAccounting.fullMountTurnTokens.toLocaleString()} tok`
              : `${fullTokens.toLocaleString()} tok`}
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-[#adb2b8]">
            全量注入当前范围{" "}
            <strong className="text-[#f9fafb]">
              {result ? result.routeTrace.totalTools : overview?.tokens.totalToolsRegistered ?? 215}
            </strong>{" "}
            个原生 JSON Schema，首轮消耗{" "}
            <strong className="text-[#f25a5a]">{fullTokens.toLocaleString()} Tokens</strong>。
          </p>
        </div>

        <div className="ds-card border-l-[3px] border-l-[#f59e0b] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#f7ad31]">方案 B · 朴素动态改 tools/list</span>
            <Layers className="h-4 w-4 text-[#f59e0b]" />
          </div>
          <div className="mt-2 font-mono text-[24px] font-medium tabular-nums text-[#f9fafb]">
            {result
              ? `${result.tokenAccounting.naiveDynamicTurnTokens.toLocaleString()} tok`
              : "跨轮破 KV-Cache"}
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-[#adb2b8]">
            跨领域修改顶层 <code className="ds-inline-code">tools/list</code> 导致前缀哈希失效，历史对话按{" "}
            <strong className="text-[#f7ad31]">10 倍全价</strong> 重算。
          </p>
        </div>

        <div className="ds-card border-l-[3px] border-l-[#3b82f6] p-5 ring-1 ring-white/[0.08]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#679efe]">
              方案 C · LiteMCP-Router（本方案）
            </span>
            <CheckCircle2 className="h-4 w-4 text-[#4ed17e]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-[24px] font-medium text-[#f9fafb]">
              {result
                ? `${result.tokenAccounting.liteRouterTurnTokens.toLocaleString()} tok`
                : `${metaTokens} + ~110 tok`}
            </span>
            {result && (
              <span className="ds-tag-success rounded-[6px] px-2 py-0.5 text-xs font-medium">
                省 {result.tokenAccounting.savingsVsFullPct}%
              </span>
            )}
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-[#cfd3d6]">
            北向冻结 <strong className="text-[#f9fafb]">2 个元工具（{metaTokens} tok）</strong> 100% 保前缀
            KV-Cache + 尾部 TS 签名蒸馏 + 低于 0.35 自动拦截。
          </p>
        </div>
      </div>

      {/* Live Interactive Playground */}
      <div className="ds-card p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-[16px] font-semibold text-[#f9fafb]">
              <Zap className="h-4 w-4 text-[#60b3fe]" />
              实时语义匹配与调用实测台
            </h2>
            <p className="mt-1 text-xs text-[#adb2b8]">
              当前会话：<code className="ds-inline-code">{sessionId}</code> · 下一轮次：
              <strong className="text-[#f9fafb]"> Turn {turn}</strong>
              {lastToolId ? ` · Markov 上一步：${lastToolId}` : " · 首轮预路由"} · 已接入私有服务{" "}
              <strong className="text-[#679efe]">{enabledCustomServers.length}</strong> 个（
              {customToolCount} 工具）
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-[#232324] px-3.5 py-1.5 text-xs text-[#cfd3d6]">
              <input
                type="checkbox"
                checked={executeTopTool}
                onChange={(e) => setExecuteTopTool(e.target.checked)}
                className="accent-[#3b82f6]"
              />
              自动执行 Top-1
            </label>
            <button onClick={resetSession} className="ds-btn-outlined !h-8 !px-3 !text-xs">
              <RotateCcw className="h-3.5 w-3.5" />
              重置 Turn 1
            </button>
          </div>
        </div>

        {/* User's Personal Mounted MCP Quick Chips */}
        {customScenarios.length > 0 && (
          <div className="mt-5">
            <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-[#679efe]">
              <Lock className="h-3 w-3" />
              我的个人托管 MCP 实测样例（支持中英双语跨语言检索）：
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
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#34415b] px-3 py-1.5 text-xs font-medium text-[#a0dcfd] transition-colors hover:bg-[#3f5070] hover:text-[#f9fafb]"
                >
                  <Boxes className="h-3 w-3" />
                  {sc.title}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Built-in Quick Chips */}
        <div className="mt-3.5">
          <div className="mb-2 text-[11px] font-medium text-[#81858c]">内置演示与拦截样例：</div>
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
                className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.1] bg-[#232324] px-3 py-1.5 text-xs text-[#cfd3d6] transition-colors hover:bg-[#2c2c2e] hover:text-[#f9fafb]"
              >
                <Play className="h-3 w-3 text-[#679efe]" />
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
          className="mt-5 space-y-3"
        >
          <div className="flex flex-col gap-2.5 md:flex-row">
            <input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="输入任意中文或英文任务，自动在个人托管 MCP 与内置工具池中语义检索..."
              className="ds-input flex-1 px-4 py-2.5 text-sm"
            />
            <button
              type="submit"
              disabled={running}
              className="ds-btn-primary !h-[42px] shrink-0 !px-6"
            >
              <Send className="h-4 w-4" />
              {running ? "路由检索中…" : `执行 Turn ${turn}`}
            </button>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <span className="shrink-0 text-[12px] text-[#adb2b8]">
              可选出向 JMESPath <code className="ds-inline-code">select</code> 投影：
            </span>
            <input
              type="text"
              value={selectExpr}
              onChange={(e) => setSelectExpr(e.target.value)}
              placeholder='例如: items[:3].{id: order_id, amount: amount, reason: reason_code}'
              className="ds-input flex-1 px-3 py-1.5 font-mono text-xs"
            />
          </div>
        </form>

        {error && (
          <div className="ds-tag-error mt-4 rounded-xl px-4 py-2.5 text-xs">{error}</div>
        )}

        {result && (
          <div className="mt-6 space-y-4">
            {/* Matched Candidates List */}
            <div className="rounded-2xl bg-[#232324] p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#f9fafb]">
                  <Sparkles className="h-4 w-4 text-[#679efe]" />
                  <span>
                    语义匹配结果（共检索 {result.routeTrace.totalTools} 工具 · 耗时{" "}
                    {result.routeTrace.latencyMs}ms ·{" "}
                    {result.routeTrace.embedModel || result.routeTrace.embedBackend}）
                  </span>
                </div>
                <span className="rounded-full bg-[#353638] px-2.5 py-0.5 font-mono text-[11px] text-[#cfd3d6]">
                  门槛 ≥ {(result.routeTrace.minConfidenceThreshold ?? 0.35).toFixed(2)} · 最高原始{" "}
                  {(result.routeTrace.topRawConfidence ?? 0).toFixed(2)}
                </span>
              </div>

              {result.routeTrace.candidates.length === 0 ? (
                <div className="ds-tag-warn flex items-start gap-2.5 rounded-xl px-4 py-3 text-xs">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#f59e0b]" />
                  <div>
                    <div className="font-semibold">已触发低置信度拦截（返回 0 个工具）</div>
                    <div className="mt-0.5 opacity-90">
                      所有候选工具综合置信度均低于{" "}
                      {(result.routeTrace.minConfidenceThreshold ?? 0.35).toFixed(2)}（最高{" "}
                      {(result.routeTrace.topRawConfidence ?? 0).toFixed(2)}
                      ），本次不注入任何工具签名，也不唤醒下游服务。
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
                        className={`rounded-xl p-3.5 text-xs transition ${
                          c.isCustom
                            ? "bg-[#2c2c2e] ring-1 ring-[#679efe]/35"
                            : "bg-[#2c2c2e] ring-1 ring-white/[0.06]"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-[#353638] font-mono text-[11px] font-semibold text-[#f9fafb]">
                              #{idx + 1}
                            </span>
                            <span className="font-mono font-semibold text-[#679efe]">
                              {c.toolId}
                            </span>
                            {c.isCustom ? (
                              <span className="ds-tag-info inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[10px] font-medium">
                                <Lock className="h-2.5 w-2.5" />
                                我的托管
                              </span>
                            ) : (
                              <span className="ds-tag-neutral rounded-[4px] px-1.5 py-0.5 text-[10px]">
                                内置 · {c.domainZh}
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-3">
                            <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
                              <span className="text-[#81858c]">
                                cos {c.vectorScore.toFixed(3)} · bm25 {c.bm25Score.toFixed(0)}
                              </span>
                              <div className="flex items-center gap-1.5">
                                <div className="h-1.5 w-16 overflow-hidden rounded-full bg-[#1b1b1c]">
                                  <div
                                    className={`h-full rounded-full ${
                                      confPct >= 65
                                        ? "bg-[#22c55e]"
                                        : confPct >= 45
                                          ? "bg-[#3b82f6]"
                                          : "bg-[#f59e0b]"
                                    }`}
                                    style={{ width: `${Math.min(100, confPct)}%` }}
                                  />
                                </div>
                                <span className="font-semibold text-[#f9fafb]">{confPct}%</span>
                              </div>
                              <span className="text-[#4ed17e]">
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
                              className="ds-btn-ghost !h-7 !px-2.5 !text-[11px]"
                            >
                              <Wrench className="h-3 w-3" />
                              {isManualOpen ? "收起试调" : "传参试调"}
                            </button>
                          </div>
                        </div>

                        <p className="mt-1.5 line-clamp-2 text-[11px] text-[#cfd3d6]">
                          {c.summaryZh}
                        </p>
                        <div className="mt-1 truncate font-mono text-[10px] text-[#81858c]">
                          {c.tsSignature}
                        </div>

                        {isManualOpen && (
                          <div className="mt-3 space-y-2 border-t border-white/[0.08] pt-3">
                            <div className="flex flex-col gap-2 sm:flex-row">
                              <textarea
                                rows={2}
                                value={manualArgsJson}
                                onChange={(e) => setManualArgsJson(e.target.value)}
                                placeholder='输入该工具真实 JSON 参数，例如 {"owner":"...","repo":"..."}'
                                className="ds-input flex-1 !bg-[#1b1b1c] p-2 font-mono text-[11px]"
                              />
                              <button
                                type="button"
                                disabled={manualBusy}
                                onClick={() => void handleManualCall(c.toolId)}
                                className="ds-btn-primary !h-9 self-start !px-4 !text-xs"
                              >
                                {manualBusy ? "调用中…" : "执行调用"}
                              </button>
                            </div>
                            {manualOutput && (
                              <pre className="ds-code-block max-h-48 overflow-auto p-3 text-[11px] text-[#4ed17e]">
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
              <div className="space-y-3 rounded-2xl bg-[#232324] p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#679efe]">
                    <Sparkles className="h-3.5 w-3.5" />
                    尾部软暴露紧凑签名（{result.routeTrace.renderedTokens} Tokens）
                  </span>
                  <span className="ds-tag-success rounded-[6px] px-2 py-0.5 font-mono text-[10px] font-medium">
                    {result.strategy === "turn1_zero_rtt_preroute"
                      ? "Turn-1 Zero-RTT"
                      : "Turn-2+ KV-Cache Frozen"}
                  </span>
                </div>
                <div className="whitespace-pre-wrap text-xs leading-relaxed text-[#cfd3d6]">
                  {result.answer}
                </div>
                <pre className="ds-code-block max-h-44 overflow-auto p-3 text-[11px] text-[#4ed17e]">
                  {result.routeTrace.renderedBlock}
                </pre>
              </div>

              <div className="space-y-3 rounded-2xl bg-[#232324] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#f9fafb]">
                    <FileJson className="h-3.5 w-3.5 text-[#679efe]" />
                    工具执行与出向裁剪载荷
                  </span>
                  {result.executedTool && (
                    <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
                      <span className="text-[#81858c]">
                        原始 {result.executedTool.rawOutputTokens.toLocaleString()} tok
                      </span>
                      <span className="font-semibold text-[#4ed17e]">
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
                      <span className="font-mono font-medium text-[#679efe]">
                        {result.executedTool.toolId} @ {result.executedTool.serverId}
                      </span>
                      {result.executedTool.cursor && (
                        <button
                          onClick={() => void fetchNextPage()}
                          className="ds-tag-info rounded-lg px-2.5 py-1 font-mono text-[11px] font-medium transition hover:brightness-110"
                        >
                          游标 {result.executedTool.cursor} 拉取第 2 页 →
                        </button>
                      )}
                    </div>
                    <pre className="ds-code-block max-h-56 overflow-auto p-3 text-[11px] text-[#cfd3d6]">
                      {(() => {
                        try {
                          return JSON.stringify(
                            JSON.parse(result.executedTool.previewText),
                            null,
                            2
                          );
                        } catch {
                          return result.executedTool.previewText;
                        }
                      })()}
                    </pre>
                  </>
                ) : (
                  <div className="rounded-xl border border-dashed border-white/[0.12] bg-[#1b1b1c] p-6 text-center text-xs text-[#81858c]">
                    {result.routeTrace.candidates.length === 0
                      ? "未命中达标工具，未执行任何下游调用。"
                      : "当前为「仅语义匹配模式」，请点击上方任意命中工具的「传参试调」按钮传入真实参数执行。"}
                  </div>
                )}

                {page2Preview && (
                  <div>
                    <div className="mb-1.5 text-[11px] font-semibold text-[#4ed17e]">
                      游标分页第 2 页实测返回（无需重新查询下游）：
                    </div>
                    <pre className="ds-code-block max-h-40 overflow-auto p-3 text-[11px] text-[#4ed17e]">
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

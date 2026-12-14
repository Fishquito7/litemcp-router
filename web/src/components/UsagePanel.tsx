import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  Crown,
  KeyRound,
  RefreshCw,
  Sparkles
} from "lucide-react";
import { apiFetch, getCurrentShanghaiMonth, shiftMonth } from "../lib/api";
import type { PublicApiKey, PublicUser, UsageSummaryResponse } from "../types";

interface UsagePanelProps {
  user: PublicUser;
  onNavigate: (tab: "keys" | "billing" | "arena") => void;
  onUserUpdated: (user: PublicUser) => void;
  refreshSignal: number;
}

type MetricTab = "cost" | "tokens" | "requests";

function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split("-");
  return `${y} 年 ${Number(m)} 月`;
}

export const UsagePanel: React.FC<UsagePanelProps> = ({
  user,
  onNavigate,
  onUserUpdated,
  refreshSignal
}) => {
  const [month, setMonth] = useState(getCurrentShanghaiMonth);
  const [apiKeyId, setApiKeyId] = useState("all");
  const [metricTab, setMetricTab] = useState<MetricTab>("tokens");
  const [keys, setKeys] = useState<PublicApiKey[]>([]);
  const [data, setData] = useState<UsageSummaryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [hoveredDate, setHoveredDate] = useState<string | null>(null);

  const loadUsage = useCallback(async () => {
    setLoading(true);
    try {
      const [usageRes, keysRes] = await Promise.all([
        apiFetch<UsageSummaryResponse>(
          `/api/usage/summary?month=${encodeURIComponent(month)}&apiKeyId=${encodeURIComponent(apiKeyId)}`
        ),
        apiFetch<{ ok: boolean; keys: PublicApiKey[] }>("/api/keys")
      ]);
      setData(usageRes);
      setKeys(keysRes.keys ?? []);
      if (usageRes.user) {
        onUserUpdated(usageRes.user);
      }
    } catch {
      // handled gracefully
    } finally {
      setLoading(false);
    }
  }, [month, apiKeyId, onUserUpdated]);

  useEffect(() => {
    void loadUsage();
  }, [loadUsage, refreshSignal]);

  const series = data?.dailySeries ?? [];
  const totals = data?.totals;

  const getPrimaryVal = (d: (typeof series)[number]) => {
    if (metricTab === "cost") return d.savedYuan;
    if (metricTab === "tokens") return d.totalTokens;
    return d.requests;
  };

  const maxVal = Math.max(
    metricTab === "cost" ? 0.01 : metricTab === "tokens" ? 100 : 5,
    ...series.map(getPrimaryVal)
  );

  const hoveredBucket = hoveredDate ? series.find((d) => d.date === hoveredDate) ?? null : null;

  return (
    <div className="space-y-6">
      {/* DeepSeek-Style Page Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">用量信息</h1>
          <p className="mt-1 text-xs text-slate-500">
            按月统计当前账户（<span className="font-medium text-slate-700">{user.username}</span>）的订阅配额、API 请求量、路由压缩 Tokens 与为大模型节省的成本（北京时间 UTC+8）
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Month Switcher */}
          <div className="inline-flex items-center rounded-xl border border-slate-200 bg-white px-1 py-1 text-xs font-medium text-slate-700 shadow-sm">
            <button
              onClick={() => setMonth((m) => shiftMonth(m, -1))}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              aria-label="上一个月"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="min-w-[96px] text-center tabular-nums">{formatMonthLabel(month)}</span>
            <button
              onClick={() => setMonth((m) => shiftMonth(m, 1))}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              aria-label="下一个月"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          {/* API Key Filter */}
          <select
            value={apiKeyId}
            onChange={(e) => setApiKeyId(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 focus:border-[#4D6BFE] focus:outline-none"
          >
            <option value="all">全部 API Key</option>
            <option value="__web__">Web 控制台实测</option>
            {keys.map((k) => (
              <option key={k.id} value={k.id}>
                {k.name} ({k.keyPrefix})
              </option>
            ))}
          </select>

          <button
            onClick={() => void loadUsage()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            刷新
          </button>
        </div>
      </div>

      {/* Top 4 DeepSeek Summary Metric Cards */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="ds-card rounded-2xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>当前订阅套餐</span>
            <Crown className="h-4 w-4 text-[#4D6BFE]" />
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="text-xl font-bold text-slate-900">
              {user.subscription?.planId === "pro" ? "专业版" : "基础版"}
            </span>
            <span className="font-mono text-sm font-semibold text-[#4D6BFE]">
              ¥{(user.subscription?.monthlyPriceYuan ?? 7.9).toFixed(1)}/月
            </span>
          </div>
          <div className="mt-1.5 flex items-center justify-between text-xs">
            <span className="text-slate-500">
              {user.subscription?.maxMountedTools ? `≤ ${user.subscription.maxMountedTools} 工具` : "> 50 工具不限"}
            </span>
            <button
              onClick={() => onNavigate("billing")}
              className="font-medium text-[#4D6BFE] hover:underline"
            >
              升级 / 续费 →
            </button>
          </div>
        </div>

        <div className="ds-card rounded-2xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>本月为大模型省下</span>
            <Sparkles className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2.5 font-mono text-2xl font-bold tabular-nums text-emerald-600">
            ¥{(totals?.savedYuan ?? 0).toFixed(4)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500 tabular-nums">
            净省 {(totals?.savedTokens ?? 0).toLocaleString()} Tokens · 套餐内调用 ¥0
          </div>
        </div>

        <div className="ds-card rounded-2xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>当月 API 请求数</span>
            <Activity className="h-4 w-4 text-[#4D6BFE]" />
          </div>
          <div className="mt-2.5 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {(totals?.requests ?? 0).toLocaleString()}
            <span className="ml-1 text-xs font-normal text-slate-400">次</span>
          </div>
          <div className="mt-1.5 text-xs text-slate-500 tabular-nums">
            语义路由 {totals?.searchRequests ?? 0} 次 · 工具执行 {totals?.callRequests ?? 0} 次
          </div>
        </div>

        <div className="ds-card rounded-2xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>当月路由处理 Tokens</span>
            <KeyRound className="h-4 w-4 text-[#4D6BFE]" />
          </div>
          <div className="mt-2.5 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {(totals?.totalTokens ?? 0).toLocaleString()}
          </div>
          <div className="mt-1.5 text-xs text-slate-500 tabular-nums">
            前缀缓存命中 <span className="font-medium text-emerald-600">{totals?.cacheHitRatePct ?? 0}%</span> · 钱包余额 ¥
            {user.balanceYuan.toFixed(2)}
          </div>
        </div>
      </div>

      {/* DeepSeek Signature Daily Bar Chart Card */}
      <div className="ds-card rounded-2xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-medium">
            {(
              [
                { id: "tokens", label: "Tokens 流量" },
                { id: "requests", label: "API 请求数" },
                { id: "cost", label: "节省 LLM 成本 (¥)" }
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                onClick={() => setMetricTab(tab.id)}
                className={`rounded-lg px-3.5 py-1.5 transition ${
                  metricTab === tab.id
                    ? "bg-white text-[#4D6BFE] shadow-sm"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500">
            {metricTab === "tokens" ? (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-[#4D6BFE]" /> 输入 / 缓存未命中
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-[#10B981]" /> 前缀 KV-Cache 命中
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-[#93C5FD]" /> 净裁剪输出
                </span>
              </>
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#4D6BFE]" />
                {metricTab === "cost" ? "每日为大模型节省金额（人民币元）" : "每日 MCP / 控制台请求次数"}
              </span>
            )}
          </div>
        </div>

        {/* Hover Summary Bar */}
        <div className="mt-3 flex min-h-[28px] flex-wrap items-center justify-between text-xs">
          {hoveredBucket ? (
            <div className="flex flex-wrap items-center gap-4 rounded-lg bg-[#EEF2FF]/70 px-3 py-1.5 text-slate-700 tabular-nums">
              <span className="font-semibold text-[#4D6BFE]">{hoveredBucket.date}</span>
              <span>消费：¥{hoveredBucket.costYuan.toFixed(5)}</span>
              <span>请求：{hoveredBucket.requests} 次</span>
              <span>输入：{hoveredBucket.inputTokens.toLocaleString()} tok（缓存命中 {hoveredBucket.cacheHitTokens.toLocaleString()}）</span>
              <span>输出：{hoveredBucket.outputTokens.toLocaleString()} tok</span>
              <span className="text-emerald-600">节省：¥{hoveredBucket.savedYuan.toFixed(5)}</span>
            </div>
          ) : (
            <span className="text-slate-400">
              将鼠标悬停在下方柱状图任意日期上查看当日计费、缓存命中与 Token 详情
            </span>
          )}
        </div>

        {/* Clean Responsive Daily Vertical Bar Chart */}
        <div className="mt-4 overflow-x-auto pb-2">
          <div className="min-w-[640px]">
            <div className="relative flex h-56 items-end gap-1.5 border-b border-slate-200 px-2 pt-6">
              {/* Subtle dashed grid lines */}
              {[0.25, 0.5, 0.75, 1].map((frac) => (
                <div
                  key={frac}
                  className="pointer-events-none absolute left-0 right-0 border-t border-dashed border-slate-100"
                  style={{ bottom: `${frac * 100}%` }}
                >
                  <span className="absolute -top-2.5 left-0 bg-white pr-1.5 font-mono text-[10px] text-slate-400">
                    {metricTab === "cost"
                      ? `¥${(maxVal * frac).toFixed(3)}`
                      : Math.round(maxVal * frac).toLocaleString()}
                  </span>
                </div>
              ))}

              {series.map((d) => {
                const v = getPrimaryVal(d);
                const heightPct = v > 0 ? Math.max(4, Math.min(100, (v / maxVal) * 100)) : 0;
                const isHovered = hoveredDate === d.date;

                // Stacked token proportions when metricTab === "tokens"
                const totalTok = Math.max(1, d.totalTokens);
                const cacheMissTok = Math.max(0, d.inputTokens - d.cacheHitTokens);
                const outPct = (d.outputTokens / totalTok) * 100;
                const hitPct = (d.cacheHitTokens / totalTok) * 100;
                const missPct = (cacheMissTok / totalTok) * 100;

                return (
                  <div
                    key={d.date}
                    onMouseEnter={() => setHoveredDate(d.date)}
                    onMouseLeave={() => setHoveredDate(null)}
                    className="group relative flex h-full flex-1 flex-col items-center justify-end"
                  >
                    <div
                      className={`flex w-full max-w-[18px] flex-col justify-end overflow-hidden rounded-t-md transition-all ${
                        isHovered ? "ring-2 ring-[#4D6BFE]/40" : ""
                      }`}
                      style={{ height: `${heightPct}%` }}
                    >
                      {metricTab === "tokens" && v > 0 ? (
                        <>
                          <div style={{ height: `${outPct}%` }} className="w-full bg-[#93C5FD]" />
                          <div style={{ height: `${hitPct}%` }} className="w-full bg-[#10B981]" />
                          <div style={{ height: `${missPct}%` }} className="w-full bg-[#4D6BFE]" />
                        </>
                      ) : (
                        <div
                          className={`h-full w-full ${
                            isHovered ? "bg-[#3B57E8]" : "bg-[#4D6BFE]"
                          }`}
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* X-axis Day Labels */}
            <div className="mt-2 flex items-center gap-1.5 px-2">
              {series.map((d, idx) => (
                <div key={d.date} className="flex-1 text-center font-mono text-[10px] text-slate-400">
                  {idx === 0 || (idx + 1) % 5 === 0 || idx === series.length - 1 ? d.dayLabel : ""}
                </div>
              ))}
            </div>
          </div>
        </div>

        {(totals?.requests ?? 0) === 0 && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
            <span>本月暂无调用记录。你可以先创建 Bearer API Key 接入 MCP 客户端，或在在线实测台发起一次测试调用。</span>
            <div className="flex gap-2">
              <button
                onClick={() => onNavigate("keys")}
                className="rounded-lg bg-[#4D6BFE] px-3 py-1.5 font-medium text-white hover:bg-[#3B57E8]"
              >
                去创建 API Key
              </button>
              <button
                onClick={() => onNavigate("arena")}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
              >
                在线实测一次
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Per-Key & Top-Tools Breakdown */}
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="ds-card rounded-2xl p-5">
          <h3 className="text-sm font-semibold text-slate-900">按 API Key 消费汇总</h3>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-slate-400">
                  <th className="py-2 pr-3 font-medium">API Key / 来源</th>
                  <th className="py-2 pr-3 font-medium text-right">请求次数</th>
                  <th className="py-2 pr-3 font-medium text-right">处理 Tokens</th>
                  <th className="py-2 font-medium text-right">为 LLM 节省</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {(data?.byApiKey ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-slate-400">
                      暂无本月数据
                    </td>
                  </tr>
                ) : (
                  (data?.byApiKey ?? []).map((row) => (
                    <tr key={row.apiKeyId} className="hover:bg-slate-50">
                      <td className="py-2.5 pr-3 font-medium text-slate-800">{row.apiKeyName}</td>
                      <td className="py-2.5 pr-3 text-right font-mono text-slate-600">{row.requests}</td>
                      <td className="py-2.5 pr-3 text-right font-mono text-slate-600">
                        {row.totalTokens.toLocaleString()}
                      </td>
                      <td className="py-2.5 text-right font-mono font-semibold text-emerald-600">
                        ¥{row.savedYuan.toFixed(4)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="ds-card rounded-2xl p-5">
          <h3 className="text-sm font-semibold text-slate-900">高频调用工具排行（Top Tools）</h3>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-slate-400">
                  <th className="py-2 pr-3 font-medium">工具 ID</th>
                  <th className="py-2 pr-3 font-medium text-right">调用次数</th>
                  <th className="py-2 pr-3 font-medium text-right">均耗时</th>
                  <th className="py-2 font-medium text-right">处理 Tokens</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {(data?.byTool ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-slate-400">
                      暂无本月数据
                    </td>
                  </tr>
                ) : (
                  (data?.byTool ?? []).slice(0, 8).map((row) => (
                    <tr key={row.toolId} className="hover:bg-slate-50">
                      <td className="py-2.5 pr-3">
                        <div className="font-mono font-medium text-[#4D6BFE]">{row.toolId}</div>
                        <div className="text-[11px] text-slate-400">{row.serverId}</div>
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono text-slate-700">{row.requests}</td>
                      <td className="py-2.5 pr-3 text-right font-mono text-slate-500">
                        {row.avgLatencyMs}ms
                      </td>
                      <td className="py-2.5 text-right font-mono font-semibold text-slate-700">
                        {row.totalTokens.toLocaleString()}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Detailed Recent Calls Table */}
      <div className="ds-card rounded-2xl p-5">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">近期调用计费明细（仅当前账号可见）</h3>
          <span className="text-xs text-slate-400">最多展示最近 50 条</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 text-slate-400">
                <th className="py-2 pr-3 font-medium">时间</th>
                <th className="py-2 pr-3 font-medium">API Key / 通道</th>
                <th className="py-2 pr-3 font-medium">工具 / 动作</th>
                <th className="py-2 pr-3 font-medium text-right">输入 (缓存命中)</th>
                <th className="py-2 pr-3 font-medium text-right">净输出</th>
                <th className="py-2 pr-3 font-medium text-right">套餐计费</th>
                <th className="py-2 pr-3 font-medium text-right">延迟</th>
                <th className="py-2 font-medium text-right">状态</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {(data?.recentLogs ?? []).length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-slate-400">
                    暂无调用记录
                  </td>
                </tr>
              ) : (
                (data?.recentLogs ?? []).map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-500">
                      {new Date(log.timestamp).toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-700">{log.apiKeyName}</td>
                    <td className="py-2.5 pr-3 font-mono font-medium text-slate-900">{log.toolId}</td>
                    <td className="py-2.5 pr-3 text-right font-mono text-slate-600">
                      {log.inputTokens.toLocaleString()}
                      {log.cacheHitTokens > 0 && (
                        <span className="ml-1 text-emerald-600">({log.cacheHitTokens})</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono text-slate-600">
                      {log.outputTokens.toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono text-emerald-600">
                      套餐内 ¥0
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono text-slate-500">{log.latencyMs}ms</td>
                    <td className="py-2.5 text-right">
                      <span
                        className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          log.status === "ok"
                            ? "bg-emerald-50 text-emerald-700"
                            : log.status === "validation_blocked"
                              ? "bg-amber-50 text-amber-700"
                              : "bg-rose-50 text-rose-700"
                        }`}
                      >
                        {log.status === "ok"
                          ? "成功"
                          : log.status === "validation_blocked"
                            ? "Ajv拦截(免费)"
                            : "异常"}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

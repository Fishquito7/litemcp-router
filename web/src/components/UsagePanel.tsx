import React, { useCallback, useEffect, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  HelpCircle,
  RefreshCw
} from "lucide-react";
import { apiFetch, getCurrentShanghaiMonth, shiftMonth } from "../lib/api";
import type { PublicApiKey, PublicUser, UsageSummaryResponse } from "../types";

interface UsagePanelProps {
  user: PublicUser;
  onNavigate: (tab: "keys" | "billing" | "arena") => void;
  onUserUpdated: (user: PublicUser) => void;
  refreshSignal: number;
}

type MetricTab = "tokens" | "requests" | "cost";

function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split("-");
  return `${y} 年 ${Number(m)} 月`;
}

function formatCompactAxis(val: number, isMoney: boolean): string {
  if (isMoney) {
    if (val === 0) return "0";
    if (val >= 10) return val.toFixed(1);
    return val.toFixed(3);
  }
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (val >= 1_000) return `${Math.round(val / 1_000)}K`;
  return String(Math.round(val));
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
  const isPro = user.subscription?.planId === "pro";

  const chartTitle =
    metricTab === "tokens"
      ? "Tokens"
      : metricTab === "requests"
        ? "API 请求次数"
        : "节省 LLM 成本（CNY）";

  const chartHeadlineValue =
    metricTab === "tokens"
      ? (totals?.totalTokens ?? 0).toLocaleString()
      : metricTab === "requests"
        ? (totals?.requests ?? 0).toLocaleString()
        : `¥${(totals?.savedYuan ?? 0).toFixed(4)}`;

  return (
    <div>
      {/* Page H1 & Caption — mirroring DeepSeek ._15d4252 + .d9fb1802 */}
      <h1 className="mb-2 text-[24px] font-semibold leading-[32px] tracking-tight text-[#f9fafb]">
        用量信息
      </h1>
      <p className="mb-6 flex items-center gap-1.5 text-[14px] leading-[22px] text-[#adb2b8]">
        <span>
          所有日期均按 GMT+8 时间显示，当前账户{" "}
          <span className="font-medium text-[#cfd3d6]">{user.username}</span>，路由与订阅数据实时同步。
        </span>
        <HelpCircle className="h-3.5 w-3.5 shrink-0 text-[#81858c]" />
      </p>

      {/* Top 2-Column Account Summary Cards — mirroring DeepSeek .c6a5230d */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {/* Card 1: Wallet Balance + Plan Tag + White Capsule CTA */}
        <div className="ds-card flex min-h-[112px] flex-col justify-between gap-3 px-6 py-5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[14px] leading-[22px] text-[#f9fafb]">钱包余额</span>
            <span
              className={`inline-flex h-[24px] items-center gap-1.5 rounded-[5px] px-2 text-[12px] leading-[20px] ${
                isPro ? "ds-tag-success" : "ds-tag-warn"
              }`}
            >
              <span>
                {isPro
                  ? `专业版 ¥${(user.subscription?.monthlyPriceYuan ?? 16.6).toFixed(1)}/月 · 不限工具`
                  : `基础版 ¥${(user.subscription?.monthlyPriceYuan ?? 7.9).toFixed(1)}/月 · ≤50 工具`}
              </span>
              <button
                onClick={() => onNavigate("billing")}
                className="underline underline-offset-2 hover:opacity-85"
              >
                去设置
              </button>
            </span>
          </div>
          <div className="flex items-end justify-between gap-4">
            <div className="inline-flex items-baseline gap-1.5">
              <span className="text-[30px] font-medium leading-[36px] text-[#f9fafb] tabular-nums">
                ¥{user.balanceYuan.toFixed(2)}
              </span>
              <span className="text-[16px] leading-[24px] text-[#81858c]">CNY</span>
            </div>
            <button onClick={() => onNavigate("billing")} className="ds-btn-primary shrink-0">
              {isPro ? "去续费" : "升级套餐"}
            </button>
          </div>
        </div>

        {/* Card 2: Cumulative Saved LLM Cost */}
        <div className="ds-card flex min-h-[112px] flex-col justify-between gap-3 px-6 py-5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[14px] leading-[22px] text-[#f9fafb]">累计为大模型节省金额</span>
            <span className="ds-tag-info inline-flex h-[24px] items-center rounded-[5px] px-2 text-[12px]">
              套餐内路由调用 ¥0
            </span>
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="inline-flex items-baseline gap-1.5">
              <span className="text-[30px] font-medium leading-[36px] text-[#f9fafb] tabular-nums">
                ¥{user.totalSavedYuan.toFixed(4)}
              </span>
              <span className="text-[16px] leading-[24px] text-[#81858c]">CNY</span>
            </div>
            <span className="text-[13px] text-[#adb2b8] tabular-nums">
              累计压缩 {user.totalSavedTokens.toLocaleString()} Tokens
            </span>
          </div>
        </div>
      </div>

      {/* Horizontal Divider — mirroring DeepSeek #usage-board-divide */}
      <div className="ds-divider my-9" />

      {/* Filter Pill Toolbar — mirroring DeepSeek ._93420d0 */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3.5">
          {/* Month Dimension Pill */}
          <div className="ds-filter-pill">
            <span className="text-[#adb2b8]">时间维度</span>
            <span className="ds-filter-pill-sep" />
            <div className="inline-flex items-center gap-1">
              <button
                onClick={() => setMonth((m) => shiftMonth(m, -1))}
                className="rounded-md p-0.5 text-[#adb2b8] transition-colors hover:bg-white/[0.08] hover:text-[#f9fafb]"
                aria-label="上一个月"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="min-w-[92px] text-center text-[13.5px] text-[#f9fafb] tabular-nums">
                {formatMonthLabel(month)}
              </span>
              <button
                onClick={() => setMonth((m) => shiftMonth(m, 1))}
                className="rounded-md p-0.5 text-[#adb2b8] transition-colors hover:bg-white/[0.08] hover:text-[#f9fafb]"
                aria-label="下一个月"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* API Key Filter Pill */}
          <label className="ds-filter-pill cursor-pointer">
            <span className="text-[#adb2b8]">API Key</span>
            <span className="ds-filter-pill-sep" />
            <select
              value={apiKeyId}
              onChange={(e) => setApiKeyId(e.target.value)}
              className="cursor-pointer bg-transparent pr-1 text-[13.5px] text-[#f9fafb] focus:outline-none"
            >
              <option value="all">全部</option>
              <option value="__web__">Web 控制台实测</option>
              {keys.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.name} ({k.keyPrefix})
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Right Actions */}
        <div className="flex items-center gap-2.5">
          <button onClick={() => onNavigate("arena")} className="ds-btn-outlined">
            在线实测
          </button>
          <button
            onClick={() => void loadUsage()}
            className="ds-btn-primary"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            刷新
          </button>
        </div>
      </div>

      {/* 3-Column Monthly KPI Row — mirroring DeepSeek .c7197b0d */}
      <div className="mb-6 grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="ds-card flex min-h-[108px] flex-col justify-between gap-2 px-6 py-4">
          <span className="text-[14px] leading-[22px] text-[#f9fafb]">本月节省金额</span>
          <div className="inline-flex items-baseline gap-1.5">
            <span className="text-[29px] font-medium leading-[36px] text-[#f9fafb] tabular-nums">
              ¥{(totals?.savedYuan ?? 0).toFixed(4)}
            </span>
            <span className="text-[16px] leading-[24px] text-[#81858c]">CNY</span>
          </div>
        </div>

        <div className="ds-card flex min-h-[108px] flex-col justify-between gap-2 px-6 py-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[14px] leading-[22px] text-[#f9fafb]">API 请求次数</span>
            <span className="text-[12px] text-[#adb2b8] tabular-nums">
              路由 {totals?.searchRequests ?? 0} · 执行 {totals?.callRequests ?? 0}
            </span>
          </div>
          <div className="inline-flex items-baseline gap-1.5">
            <span className="text-[29px] font-medium leading-[36px] text-[#f9fafb] tabular-nums">
              {(totals?.requests ?? 0).toLocaleString()}
            </span>
            <span className="text-[16px] leading-[24px] text-[#81858c]">次</span>
          </div>
        </div>

        <div className="ds-card flex min-h-[108px] flex-col justify-between gap-2 px-6 py-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[14px] leading-[22px] text-[#f9fafb]">Tokens</span>
            <span className="text-[12px] font-medium text-[#4ed17e] tabular-nums">
              缓存命中 {totals?.cacheHitRatePct ?? 0}%
            </span>
          </div>
          <div className="inline-flex items-baseline gap-1.5">
            <span className="text-[29px] font-medium leading-[36px] text-[#f9fafb] tabular-nums">
              {(totals?.totalTokens ?? 0).toLocaleString()}
            </span>
          </div>
        </div>
      </div>

      {/* Main Chart Card — mirroring DeepSeek ._5102d79 / ._89c6236 */}
      <div className="ds-card mb-9 px-6 pb-5 pt-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-baseline gap-2.5">
            <span className="text-[15px] font-medium text-[#f9fafb]">{chartTitle}</span>
            <span className="text-[15px] text-[#adb2b8] tabular-nums">{chartHeadlineValue}</span>
          </div>

          {/* DeepSeek Dark Chart Pill Segmented Control */}
          <div className="inline-flex items-center gap-0.5 rounded-full bg-[#1b1b1c] p-[3px]">
            {(
              [
                { id: "tokens", label: "Tokens" },
                { id: "requests", label: "API 请求" },
                { id: "cost", label: "节省金额" }
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                onClick={() => setMetricTab(tab.id)}
                className={`h-[26px] rounded-full px-3 text-[12px] transition-colors ${
                  metricTab === tab.id
                    ? "bg-[#2c2c2e] font-medium text-[#f9fafb]"
                    : "text-[#adb2b8] hover:bg-white/[0.08] hover:text-[#f9fafb]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Legend & Hover Telemetry Strip */}
        <div className="mt-3.5 flex min-h-[30px] flex-wrap items-center justify-between gap-2 text-[12.5px]">
          {hoveredBucket ? (
            <div className="flex flex-wrap items-center gap-4 rounded-lg bg-[#232324] px-3.5 py-1.5 text-[#cfd3d6] tabular-nums">
              <span className="font-medium text-[#60b3fe]">{hoveredBucket.date}</span>
              <span>请求：{hoveredBucket.requests} 次</span>
              <span>
                输入：{hoveredBucket.inputTokens.toLocaleString()}（命中{" "}
                {hoveredBucket.cacheHitTokens.toLocaleString()}）
              </span>
              <span>输出：{hoveredBucket.outputTokens.toLocaleString()}</span>
              <span className="text-[#4ed17e]">节省：¥{hoveredBucket.savedYuan.toFixed(5)}</span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-5 text-[12.5px] text-[#adb2b8]">
              {metricTab === "tokens" ? (
                <>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-[3px] bg-[#0c70f3]" /> 输入 / 缓存未命中
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-[3px] bg-[#3b82f6]" /> 前缀 KV-Cache 命中
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-[3px] bg-[#a0dcfd]" /> 净裁剪输出
                  </span>
                </>
              ) : (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-[3px] bg-[#3b82f6]" />
                  {metricTab === "cost" ? "每日为大模型节省金额（CNY）" : "每日 MCP / 控制台请求次数"}
                </span>
              )}
            </div>
          )}
        </div>

        {/* DeepSeek Style Dark Bar Chart */}
        <div className="mt-5 overflow-x-auto pb-1">
          <div className="min-w-[600px]">
            <div className="flex items-stretch">
              {/* Y-Axis Labels (0, mid, max) */}
              <div className="flex w-12 shrink-0 flex-col justify-between pb-[1px] pr-2 text-left text-[12px] text-[#969696] tabular-nums">
                <span>{formatCompactAxis(maxVal, metricTab === "cost")}</span>
                <span>{formatCompactAxis(maxVal / 2, metricTab === "cost")}</span>
                <span>0</span>
              </div>

              {/* Plot Area */}
              <div className="relative flex h-[236px] flex-1 items-end gap-1.5 border-b border-white/[0.12] px-1">
                <div className="pointer-events-none absolute left-0 right-0 top-0 border-t border-white/[0.12]" />
                <div className="pointer-events-none absolute left-0 right-0 top-1/2 border-t border-white/[0.12]" />

                {series.map((d) => {
                  const v = getPrimaryVal(d);
                  const heightPct = v > 0 ? Math.max(3, Math.min(100, (v / maxVal) * 100)) : 0;
                  const isHovered = hoveredDate === d.date;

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
                      className="relative flex h-full flex-1 flex-col items-center justify-end"
                    >
                      <div
                        className={`flex w-full max-w-[16px] flex-col justify-end overflow-hidden rounded-t-[4px] transition-all ${
                          isHovered ? "brightness-110 ring-1 ring-[#60b3fe]/60" : ""
                        }`}
                        style={{ height: `${heightPct}%` }}
                      >
                        {metricTab === "tokens" && v > 0 ? (
                          <>
                            <div style={{ height: `${outPct}%` }} className="w-full bg-[#a0dcfd]" />
                            <div style={{ height: `${hitPct}%` }} className="w-full bg-[#3b82f6]" />
                            <div style={{ height: `${missPct}%` }} className="w-full bg-[#0c70f3]" />
                          </>
                        ) : (
                          <div
                            className={`h-full w-full ${
                              isHovered ? "bg-[#60b3fe]" : "bg-[#3b82f6]"
                            }`}
                          />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* X-axis Labels */}
            <div className="mt-2.5 flex items-center pl-12">
              <div className="flex flex-1 items-center justify-between px-1 text-[12px] text-[#969696] tabular-nums">
                {[
                  0,
                  Math.floor((series.length - 1) / 3),
                  Math.floor(((series.length - 1) * 2) / 3),
                  series.length - 1
                ]
                  .filter((idx, pos, arr) => series[idx] && arr.indexOf(idx) === pos)
                  .map((idx) => (
                    <span key={series[idx].date} className="whitespace-nowrap">
                      {series[idx].dayLabel.replace("-", "/")}
                    </span>
                  ))}
              </div>
            </div>
          </div>
        </div>

        {(totals?.requests ?? 0) === 0 && (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#232324] px-4 py-3 text-[13px] text-[#adb2b8]">
            <span>
              本月暂无调用记录。你可以创建 Bearer API Key 接入外部 MCP 客户端，或在在线实测台测试一次。
            </span>
            <div className="flex gap-2">
              <button onClick={() => onNavigate("keys")} className="ds-btn-primary !h-8 !text-xs">
                创建 API key
              </button>
              <button onClick={() => onNavigate("arena")} className="ds-btn-outlined !h-8 !text-xs">
                在线实测
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Per-Key & Top-Tools Breakdown — DeepSeek 2-column section with local scroll */}
      <div className="mb-9 grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div>
          <h2 className="mb-3 text-[16px] font-semibold text-[#f9fafb]">按 API Key 用量汇总</h2>
          <div className="ds-table-wrap">
            <div className="ds-table-scroll max-h-[300px]">
              <table className="ds-table">
                <thead>
                  <tr>
                    <th>API Key / 来源</th>
                    <th className="text-right">请求次数</th>
                    <th className="text-right">Tokens</th>
                    <th className="text-right">节省金额</th>
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {(data?.byApiKey ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-8 text-center text-[#81858c]">
                        暂无本月数据
                      </td>
                    </tr>
                  ) : (
                    (data?.byApiKey ?? []).map((row) => (
                      <tr key={row.apiKeyId}>
                        <td className="font-medium text-[#f9fafb]">{row.apiKeyName}</td>
                        <td className="text-right text-[#cfd3d6]">{row.requests}</td>
                        <td className="text-right text-[#cfd3d6]">
                          {row.totalTokens.toLocaleString()}
                        </td>
                        <td className="text-right font-medium text-[#4ed17e]">
                          ¥{row.savedYuan.toFixed(4)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div>
          <h2 className="mb-3 text-[16px] font-semibold text-[#f9fafb]">高频调用工具排行</h2>
          <div className="ds-table-wrap">
            <div className="ds-table-scroll max-h-[300px]">
              <table className="ds-table table-fixed">
                <colgroup>
                  <col />
                  <col className="w-[72px]" />
                  <col className="w-[76px]" />
                  <col className="w-[82px]" />
                </colgroup>
                <thead>
                  <tr>
                    <th>工具 ID</th>
                    <th className="text-right">调用</th>
                    <th className="text-right">均耗时</th>
                    <th className="text-right">Tokens</th>
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {(data?.byTool ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-8 text-center text-[#81858c]">
                        暂无本月数据
                      </td>
                    </tr>
                  ) : (
                    (data?.byTool ?? []).slice(0, 12).map((row) => (
                      <tr key={row.toolId}>
                        <td className="max-w-0">
                          <div
                            title={row.toolId}
                            className="truncate text-[13.5px] font-medium text-[#679efe]"
                          >
                            {row.toolId}
                          </div>
                          <div title={row.serverId} className="truncate text-[12px] text-[#81858c]">
                            {row.serverId}
                          </div>
                        </td>
                        <td className="whitespace-nowrap text-right text-[#f9fafb]">
                          {row.requests}
                        </td>
                        <td className="whitespace-nowrap text-right text-[#adb2b8]">
                          {row.avgLatencyMs}ms
                        </td>
                        <td className="whitespace-nowrap text-right text-[#cfd3d6]">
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
      </div>

      {/* Detailed Recent Calls Table — Locally scrollable container with sticky header */}
      <div>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[16px] font-semibold text-[#f9fafb]">近期调用明细</h2>
          <span className="text-[13px] text-[#adb2b8]">
            仅当前账号可见 · 共 {(data?.recentLogs ?? []).length} 条（表内可上下滚动）
          </span>
        </div>
        <div className="ds-table-wrap">
          <div className="ds-table-scroll max-h-[380px]">
            <table className="ds-table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>API Key / 通道</th>
                  <th>工具 / 动作</th>
                  <th className="text-right">输入 (命中)</th>
                  <th className="text-right">净输出</th>
                  <th className="text-right">计费</th>
                  <th className="text-right">延迟</th>
                  <th className="text-right">状态</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {(data?.recentLogs ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-[#81858c]">
                      暂无调用记录
                    </td>
                  </tr>
                ) : (
                  (data?.recentLogs ?? []).map((log) => (
                    <tr key={log.id}>
                      <td className="whitespace-nowrap text-[13px] text-[#adb2b8]">
                        {new Date(log.timestamp).toLocaleString()}
                      </td>
                      <td className="whitespace-nowrap text-[#cfd3d6]">{log.apiKeyName}</td>
                      <td className="text-[13.5px] font-medium text-[#f9fafb]">{log.toolId}</td>
                      <td className="whitespace-nowrap text-right text-[#cfd3d6]">
                        {log.inputTokens.toLocaleString()}
                        {log.cacheHitTokens > 0 && (
                          <span className="ml-1 text-[#4ed17e]">({log.cacheHitTokens})</span>
                        )}
                      </td>
                      <td className="text-right text-[#cfd3d6]">
                        {log.outputTokens.toLocaleString()}
                      </td>
                      <td className="whitespace-nowrap text-right text-[#4ed17e]">套餐内 ¥0</td>
                      <td className="text-right text-[#adb2b8]">{log.latencyMs}ms</td>
                      <td className="whitespace-nowrap text-right">
                        <span
                          className={`inline-flex h-[22px] items-center rounded-[10px] px-2.5 text-[12px] font-medium ${
                            log.status === "ok"
                              ? "ds-tag-success"
                              : log.status === "validation_blocked"
                                ? "ds-tag-warn"
                                : "ds-tag-error"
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
    </div>
  );
};

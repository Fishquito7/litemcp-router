import React, { useEffect, useState } from "react";
import { Activity, Coins, ShieldCheck, TrendingDown } from "lucide-react";
import { apiFetch } from "../lib/api";
import type { BenchmarkCompareResponse, LedgerEvent, TokenSummary } from "../types";

interface TokenLedgerPanelProps {
  tokens: TokenSummary | null;
  events: LedgerEvent[];
}

export const TokenLedgerPanel: React.FC<TokenLedgerPanelProps> = ({ tokens, events }) => {
  const [turns, setTurns] = useState(20);
  const [rawOutputTokens, setRawOutputTokens] = useState(2600);
  const [benchmark, setBenchmark] = useState<BenchmarkCompareResponse | null>(null);
  const [hoverTurn, setHoverTurn] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    void apiFetch<BenchmarkCompareResponse>(
      `/api/benchmark/compare?turns=${turns}&avgRawToolOutputTokens=${rawOutputTokens}&avgPrunedToolOutputTokens=${Math.round(
        rawOutputTokens * 0.14
      )}`
    )
      .then((json) => {
        if (!cancelled) setBenchmark(json);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [turns, rawOutputTokens]);

  const points = benchmark?.points ?? [];
  const maxCumTokens = Math.max(
    1,
    ...points.map((p) => Math.max(p.fullMountCumulativeTokens, p.naiveDynamicCumulativeTokens))
  );

  const svgW = 760;
  const svgH = 260;
  const padL = 62;
  const padR = 24;
  const padT = 18;
  const padB = 34;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const xOf = (idx: number) =>
    points.length <= 1 ? padL : padL + (idx / (points.length - 1)) * plotW;
  const yOf = (val: number) => padT + plotH - (val / maxCumTokens) * plotH;

  const buildPath = (getter: (p: (typeof points)[number]) => number) =>
    points.map((p, i) => `${i === 0 ? "M" : "L"}${xOf(i).toFixed(1)},${yOf(getter(p)).toFixed(1)}`).join(" ");

  const activePoint =
    hoverTurn !== null ? points.find((p) => p.turn === hoverTurn) ?? points[points.length - 1] : points[points.length - 1];

  return (
    <div className="space-y-5">
      {tokens && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="ds-card rounded-2xl p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>入向 Schema 压缩率</span>
              <TrendingDown className="h-4 w-4 text-emerald-600" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-emerald-600">
              {tokens.inboundCompressionPct}%
            </div>
            <div className="mt-1 font-mono text-[11px] text-slate-500">
              {tokens.fullCatalogTokens.toLocaleString()} → {tokens.firstTurnProxyTokens} tok (首轮)
            </div>
          </div>

          <div className="ds-card rounded-2xl p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>单工具 TS 蒸馏压缩</span>
              <Activity className="h-4 w-4 text-[#4D6BFE]" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#4D6BFE]">
              {tokens.schemaDistillationSavingsPct}%
            </div>
            <div className="mt-1 font-mono text-[11px] text-slate-500">
              均 {tokens.avgRawToolTokens} → {tokens.avgDistilledToolTokens} tok / tool
            </div>
          </div>

          <div className="ds-card rounded-2xl p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>{turns} 轮总省成本（含 KV-Cache）</span>
              <Coins className="h-4 w-4 text-amber-500" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900">
              {benchmark ? `${benchmark.totals.savingsVsFullPct}%` : "…"}
            </div>
            <div className="mt-1 font-mono text-[11px] text-slate-500">
              {benchmark
                ? `¥${benchmark.totals.liteRouterRmb.toFixed(3)} vs ¥${benchmark.totals.fullMountRmb.toFixed(3)} / 会话`
                : "计算中"}
            </div>
          </div>

          <div className="ds-card rounded-2xl p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>本地 Ajv 免费拦截</span>
              <ShieldCheck className="h-4 w-4 text-[#4D6BFE]" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900">
              {tokens.totalValidationIntercepts} 次
            </div>
            <div className="mt-1 font-mono text-[11px] text-slate-500">
              网关累计省 {tokens.totalSavedTokens.toLocaleString()} Tokens
            </div>
          </div>
        </div>
      )}

      {/* 20-turn KV-Cache cumulative cost curve */}
      <div className="ds-card rounded-2xl p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {turns} 轮 OPC 跨领域长对话 KV-Cache 累计等效 Token 与人民币成本曲线
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              基于 <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[#4D6BFE]">js-tiktoken</code> 实测全量 Schema 基线（
              {tokens?.fullCatalogTokens.toLocaleString()} tok）与 1 折缓存折扣（c = 0.1）精确建模
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
            <label className="flex items-center gap-2">
              <span>对话轮次: {turns}</span>
              <input
                type="range"
                min={5}
                max={30}
                value={turns}
                onChange={(e) => setTurns(Number(e.target.value))}
                className="w-24 accent-[#4D6BFE]"
              />
            </label>
            <label className="flex items-center gap-2">
              <span>单次原始返回: {rawOutputTokens} tok</span>
              <input
                type="range"
                min={600}
                max={6000}
                step={200}
                value={rawOutputTokens}
                onChange={(e) => setRawOutputTokens(Number(e.target.value))}
                className="w-24 accent-[#4D6BFE]"
              />
            </label>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-5 text-xs">
          <span className="inline-flex items-center gap-1.5 text-rose-600">
            <span className="h-2.5 w-2.5 rounded-full bg-rose-500" />
            传统全量挂载 215 工具
          </span>
          <span className="inline-flex items-center gap-1.5 text-amber-600">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
            朴素动态改 tools/list（破 KV-Cache 陷阱）
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium text-[#4D6BFE]">
            <span className="h-2.5 w-2.5 rounded-full bg-[#4D6BFE]" />
            LiteMCP-Router（冻结前缀 100% 命中缓存 + 双向压缩）
          </span>
        </div>

        {points.length > 0 && (
          <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_250px]">
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-slate-50/70 p-2">
              <svg viewBox={`0 0 ${svgW} ${svgH}`} className="h-64 w-full min-w-[540px]">
                {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                  const y = padT + plotH * (1 - frac);
                  const val = Math.round(maxCumTokens * frac);
                  return (
                    <g key={frac}>
                      <line
                        x1={padL}
                        y1={y}
                        x2={svgW - padR}
                        y2={y}
                        stroke="#e2e8f0"
                        strokeDasharray="3 3"
                      />
                      <text
                        x={padL - 8}
                        y={y + 4}
                        textAnchor="end"
                        fill="#64748b"
                        fontSize="10"
                        fontFamily="monospace"
                      >
                        {val >= 1000 ? `${Math.round(val / 1000)}k` : val}
                      </text>
                    </g>
                  );
                })}

                <path
                  d={buildPath((p) => p.fullMountCumulativeTokens)}
                  fill="none"
                  stroke="#f43f5e"
                  strokeWidth="2.5"
                />
                <path
                  d={buildPath((p) => p.naiveDynamicCumulativeTokens)}
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth="2.5"
                  strokeDasharray="6 3"
                />
                <path
                  d={buildPath((p) => p.liteRouterCumulativeTokens)}
                  fill="none"
                  stroke="#4D6BFE"
                  strokeWidth="3"
                />

                {points.map((p, i) => {
                  const cx = xOf(i);
                  const isActive = activePoint?.turn === p.turn;
                  return (
                    <g
                      key={p.turn}
                      onMouseEnter={() => setHoverTurn(p.turn)}
                      className="cursor-pointer"
                    >
                      <rect
                        x={cx - plotW / Math.max(1, points.length) / 2}
                        y={padT}
                        width={plotW / Math.max(1, points.length)}
                        height={plotH}
                        fill="transparent"
                      />
                      {isActive && (
                        <line
                          x1={cx}
                          y1={padT}
                          x2={cx}
                          y2={padT + plotH}
                          stroke="#94a3b8"
                          strokeWidth="1"
                        />
                      )}
                      {p.prefixCacheBrokenOnNaive && (
                        <circle
                          cx={cx}
                          cy={yOf(p.naiveDynamicCumulativeTokens)}
                          r={isActive ? 5 : 3}
                          fill="#f59e0b"
                        />
                      )}
                      <circle
                        cx={cx}
                        cy={yOf(p.liteRouterCumulativeTokens)}
                        r={isActive ? 5 : 3}
                        fill="#4D6BFE"
                      />
                      {(p.turn === 1 || p.turn % 5 === 0 || p.turn === points.length) && (
                        <text
                          x={cx}
                          y={svgH - 10}
                          textAnchor="middle"
                          fill="#64748b"
                          fontSize="10"
                          fontFamily="monospace"
                        >
                          T{p.turn}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
            </div>

            {activePoint && benchmark && (
              <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-xs">
                <div>
                  <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                    <span className="font-semibold text-slate-900">第 {activePoint.turn} 轮累计对账</span>
                    {activePoint.prefixCacheBrokenOnNaive && (
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                        朴素动态破缓存
                      </span>
                    )}
                  </div>

                  <div className="mt-3 space-y-2.5 font-mono tabular-nums">
                    <div>
                      <div className="text-[11px] text-rose-600">传统全量挂载</div>
                      <div className="text-sm font-bold text-slate-900">
                        {activePoint.fullMountCumulativeTokens.toLocaleString()} tok
                      </div>
                      <div className="text-[11px] text-slate-500">
                        ≈ ¥{activePoint.fullMountCumulativeRmb.toFixed(4)}
                      </div>
                    </div>

                    <div>
                      <div className="text-[11px] text-amber-600">朴素动态改 tools/list</div>
                      <div className="text-sm font-bold text-slate-900">
                        {activePoint.naiveDynamicCumulativeTokens.toLocaleString()} tok
                      </div>
                      <div className="text-[11px] text-slate-500">
                        ≈ ¥{activePoint.naiveDynamicCumulativeRmb.toFixed(4)}
                      </div>
                    </div>

                    <div className="rounded-lg border border-[#C7D2FE] bg-[#EEF2FF] p-2.5">
                      <div className="text-[11px] font-medium text-[#4D6BFE]">LiteMCP-Router（本方案）</div>
                      <div className="text-base font-bold text-[#4D6BFE]">
                        {activePoint.liteRouterCumulativeTokens.toLocaleString()} tok
                      </div>
                      <div className="text-[11px] text-indigo-700">
                        ≈ ¥{activePoint.liteRouterCumulativeRmb.toFixed(4)}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-3 border-t border-slate-200 pt-2 text-[11px] text-slate-600">
                  对比朴素动态破缓存方案仍再省{" "}
                  <span className="font-mono font-bold text-[#4D6BFE]">
                    {benchmark.totals.savingsVsNaivePct}%
                  </span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {events.length > 0 && (
        <div className="ds-card rounded-2xl p-5">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">实时 SSE 省 Token 遥测流</h3>
            <span className="font-mono text-[11px] text-slate-400">最近 {events.length} 条</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-[11px] text-slate-400">
                  <th className="py-2 pr-3 font-medium">时间</th>
                  <th className="py-2 pr-3 font-medium">动作</th>
                  <th className="py-2 pr-3 font-medium">目标工具 / 查询</th>
                  <th className="py-2 pr-3 font-medium">入向 Schema</th>
                  <th className="py-2 pr-3 font-medium">出向载荷</th>
                  <th className="py-2 pr-3 font-medium">计费</th>
                  <th className="py-2 font-medium">耗时</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono text-[11px] tabular-nums">
                {events.slice(0, 10).map((evt) => (
                  <tr key={evt.id} className="hover:bg-slate-50">
                    <td className="py-2 pr-3 text-slate-500">
                      {new Date(evt.timestamp).toLocaleTimeString()}
                    </td>
                    <td className="py-2 pr-3">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                          evt.validationRejected
                            ? "bg-amber-50 text-amber-700"
                            : "bg-[#EEF2FF] text-[#4D6BFE]"
                        }`}
                      >
                        {evt.action}
                      </span>
                    </td>
                    <td className="max-w-[200px] truncate py-2 pr-3 text-slate-800">
                      {evt.toolId || (evt.queries ? evt.queries.join(" / ") : "—")}
                    </td>
                    <td className="py-2 pr-3 text-emerald-600">
                      {evt.rawInputSchemaTokens > 0
                        ? `${evt.rawInputSchemaTokens.toLocaleString()} → ${evt.actualInputSchemaTokens}`
                        : "—"}
                    </td>
                    <td className="py-2 pr-3 text-[#4D6BFE]">
                      {evt.rawOutputTokens > 0
                        ? `${evt.rawOutputTokens.toLocaleString()} → ${evt.prunedOutputTokens}`
                        : "—"}
                    </td>
                    <td className="py-2 pr-3 text-slate-800">
                      {evt.costYuan !== undefined ? `¥${evt.costYuan.toFixed(5)}` : "—"}
                    </td>
                    <td className="py-2 text-slate-500">{evt.latencyMs}ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

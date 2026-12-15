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
    points
      .map((p, i) => `${i === 0 ? "M" : "L"}${xOf(i).toFixed(1)},${yOf(getter(p)).toFixed(1)}`)
      .join(" ");

  const activePoint =
    hoverTurn !== null
      ? points.find((p) => p.turn === hoverTurn) ?? points[points.length - 1]
      : points[points.length - 1];

  return (
    <div className="space-y-5">
      <div className="ds-divider" />

      {tokens && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="ds-card p-4">
            <div className="flex items-center justify-between text-xs text-[#adb2b8]">
              <span>入向 Schema 压缩率</span>
              <TrendingDown className="h-4 w-4 text-[#4ed17e]" />
            </div>
            <div className="mt-2 font-mono text-[24px] font-medium tabular-nums text-[#4ed17e]">
              {tokens.inboundCompressionPct}%
            </div>
            <div className="mt-1 font-mono text-[11px] text-[#81858c]">
              {tokens.fullCatalogTokens.toLocaleString()} → {tokens.firstTurnProxyTokens} tok
            </div>
          </div>

          <div className="ds-card p-4">
            <div className="flex items-center justify-between text-xs text-[#adb2b8]">
              <span>单工具 TS 蒸馏压缩</span>
              <Activity className="h-4 w-4 text-[#679efe]" />
            </div>
            <div className="mt-2 font-mono text-[24px] font-medium tabular-nums text-[#679efe]">
              {tokens.schemaDistillationSavingsPct}%
            </div>
            <div className="mt-1 font-mono text-[11px] text-[#81858c]">
              均 {tokens.avgRawToolTokens} → {tokens.avgDistilledToolTokens} tok / tool
            </div>
          </div>

          <div className="ds-card p-4">
            <div className="flex items-center justify-between text-xs text-[#adb2b8]">
              <span>{turns} 轮总省成本（含缓存）</span>
              <Coins className="h-4 w-4 text-[#f59e0b]" />
            </div>
            <div className="mt-2 font-mono text-[24px] font-medium tabular-nums text-[#f9fafb]">
              {benchmark ? `${benchmark.totals.savingsVsFullPct}%` : "…"}
            </div>
            <div className="mt-1 font-mono text-[11px] text-[#81858c]">
              {benchmark
                ? `¥${benchmark.totals.liteRouterRmb.toFixed(3)} vs ¥${benchmark.totals.fullMountRmb.toFixed(3)}`
                : "计算中"}
            </div>
          </div>

          <div className="ds-card p-4">
            <div className="flex items-center justify-between text-xs text-[#adb2b8]">
              <span>本地 Ajv 免费拦截</span>
              <ShieldCheck className="h-4 w-4 text-[#60b3fe]" />
            </div>
            <div className="mt-2 font-mono text-[24px] font-medium tabular-nums text-[#f9fafb]">
              {tokens.totalValidationIntercepts} 次
            </div>
            <div className="mt-1 font-mono text-[11px] text-[#81858c]">
              累计省 {tokens.totalSavedTokens.toLocaleString()} Tokens
            </div>
          </div>
        </div>
      )}

      {/* 20-turn KV-Cache cumulative cost curve */}
      <div className="ds-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-[15px] font-semibold text-[#f9fafb]">
              {turns} 轮跨领域长对话 KV-Cache 累计等效 Token 与成本曲线
            </h2>
            <p className="mt-1 text-xs text-[#adb2b8]">
              基于 <code className="ds-inline-code">js-tiktoken</code> 实测全量 Schema 基线（
              {tokens?.fullCatalogTokens.toLocaleString()} tok）与 1 折缓存折扣（c = 0.1）精确建模
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs text-[#cfd3d6]">
            <label className="flex items-center gap-2">
              <span>对话轮次: {turns}</span>
              <input
                type="range"
                min={5}
                max={30}
                value={turns}
                onChange={(e) => setTurns(Number(e.target.value))}
                className="w-24 accent-[#3b82f6]"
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
                className="w-24 accent-[#3b82f6]"
              />
            </label>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-5 text-xs">
          <span className="inline-flex items-center gap-1.5 text-[#f25a5a]">
            <span className="h-2.5 w-2.5 rounded-full bg-[#f25a5a]" />
            传统全量挂载工具
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#f7ad31]">
            <span className="h-2.5 w-2.5 rounded-full bg-[#f59e0b]" />
            朴素动态改 tools/list（破 KV-Cache 陷阱）
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium text-[#60b3fe]">
            <span className="h-2.5 w-2.5 rounded-full bg-[#3b82f6]" />
            LiteMCP-Router（冻结前缀 100% 命中缓存 + 双向压缩）
          </span>
        </div>

        {points.length > 0 && (
          <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_250px]">
            <div className="overflow-x-auto rounded-xl bg-[#232324] p-3">
              <svg viewBox={`0 0 ${svgW} ${svgH}`} className="h-64 w-full min-w-[520px]">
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
                        stroke="rgba(255,255,255,0.12)"
                      />
                      <text
                        x={padL - 8}
                        y={y + 4}
                        textAnchor="end"
                        fill="#969696"
                        fontSize="11"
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
                  stroke="#f25a5a"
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
                  stroke="#3b82f6"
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
                          stroke="rgba(255,255,255,0.25)"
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
                        fill="#60b3fe"
                      />
                      {(p.turn === 1 || p.turn % 5 === 0 || p.turn === points.length) && (
                        <text
                          x={cx}
                          y={svgH - 10}
                          textAnchor="middle"
                          fill="#969696"
                          fontSize="11"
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
              <div className="flex flex-col justify-between rounded-xl bg-[#232324] p-4 text-xs">
                <div>
                  <div className="flex items-center justify-between border-b border-white/[0.08] pb-2.5">
                    <span className="font-semibold text-[#f9fafb]">
                      第 {activePoint.turn} 轮累计对账
                    </span>
                    {activePoint.prefixCacheBrokenOnNaive && (
                      <span className="ds-tag-warn rounded px-1.5 py-0.5 text-[10px] font-medium">
                        动态破缓存
                      </span>
                    )}
                  </div>

                  <div className="mt-3 space-y-2.5 font-mono tabular-nums">
                    <div>
                      <div className="text-[11px] text-[#f25a5a]">传统全量挂载</div>
                      <div className="text-sm font-semibold text-[#f9fafb]">
                        {activePoint.fullMountCumulativeTokens.toLocaleString()} tok
                      </div>
                      <div className="text-[11px] text-[#81858c]">
                        ≈ ¥{activePoint.fullMountCumulativeRmb.toFixed(4)}
                      </div>
                    </div>

                    <div>
                      <div className="text-[11px] text-[#f7ad31]">朴素动态改 tools/list</div>
                      <div className="text-sm font-semibold text-[#f9fafb]">
                        {activePoint.naiveDynamicCumulativeTokens.toLocaleString()} tok
                      </div>
                      <div className="text-[11px] text-[#81858c]">
                        ≈ ¥{activePoint.naiveDynamicCumulativeRmb.toFixed(4)}
                      </div>
                    </div>

                    <div className="rounded-xl bg-[#34415b] p-2.5">
                      <div className="text-[11px] font-medium text-[#a0dcfd]">
                        LiteMCP-Router（本方案）
                      </div>
                      <div className="text-base font-semibold text-[#f9fafb]">
                        {activePoint.liteRouterCumulativeTokens.toLocaleString()} tok
                      </div>
                      <div className="text-[11px] text-[#cfd3d6]">
                        ≈ ¥{activePoint.liteRouterCumulativeRmb.toFixed(4)}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-3 border-t border-white/[0.08] pt-2.5 text-[11px] text-[#adb2b8]">
                  对比朴素动态方案仍再省{" "}
                  <span className="font-mono font-semibold text-[#60b3fe]">
                    {benchmark.totals.savingsVsNaivePct}%
                  </span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {events.length > 0 && (
        <div>
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-[15px] font-semibold text-[#f9fafb]">实时 SSE 省 Token 遥测流</h3>
            <span className="font-mono text-[11px] text-[#81858c]">最近 {events.length} 条</span>
          </div>
          <div className="ds-table-wrap overflow-x-auto">
            <table className="ds-table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>动作</th>
                  <th>目标工具 / 查询</th>
                  <th>入向 Schema</th>
                  <th>出向载荷</th>
                  <th>计费</th>
                  <th>耗时</th>
                </tr>
              </thead>
              <tbody className="font-mono text-[12px] tabular-nums">
                {events.slice(0, 10).map((evt) => (
                  <tr key={evt.id}>
                    <td className="whitespace-nowrap text-[#adb2b8]">
                      {new Date(evt.timestamp).toLocaleTimeString()}
                    </td>
                    <td>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                          evt.validationRejected ? "ds-tag-warn" : "ds-tag-info"
                        }`}
                      >
                        {evt.action}
                      </span>
                    </td>
                    <td className="max-w-[200px] truncate text-[#f9fafb]">
                      {evt.toolId || (evt.queries ? evt.queries.join(" / ") : "—")}
                    </td>
                    <td className="text-[#4ed17e]">
                      {evt.rawInputSchemaTokens > 0
                        ? `${evt.rawInputSchemaTokens.toLocaleString()} → ${evt.actualInputSchemaTokens}`
                        : "—"}
                    </td>
                    <td className="text-[#679efe]">
                      {evt.rawOutputTokens > 0
                        ? `${evt.rawOutputTokens.toLocaleString()} → ${evt.prunedOutputTokens}`
                        : "—"}
                    </td>
                    <td className="text-[#cfd3d6]">
                      {evt.costYuan !== undefined ? `¥${evt.costYuan.toFixed(5)}` : "—"}
                    </td>
                    <td className="text-[#adb2b8]">{evt.latencyMs}ms</td>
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

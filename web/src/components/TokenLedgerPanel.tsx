import React, { useEffect, useState } from "react";
import { Activity, Coins, ShieldCheck, TrendingDown } from "lucide-react";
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
    const controller = new AbortController();
    void fetch(
      `/api/benchmark/compare?turns=${turns}&avgRawToolOutputTokens=${rawOutputTokens}&avgPrunedToolOutputTokens=${Math.round(
        rawOutputTokens * 0.14
      )}`,
      { signal: controller.signal }
    )
      .then((r) => r.json())
      .then((json: BenchmarkCompareResponse) => setBenchmark(json))
      .catch(() => {});
    return () => controller.abort();
  }, [turns, rawOutputTokens]);

  const points = benchmark?.points ?? [];
  const maxCumTokens = Math.max(
    1,
    ...points.map((p) => Math.max(p.fullMountCumulativeTokens, p.naiveDynamicCumulativeTokens))
  );

  // Responsive SVG geometry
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
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="glass-card rounded-2xl p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>入向 Schema 压缩率</span>
              <TrendingDown className="h-4 w-4 text-emerald-400" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold text-emerald-400">
              {tokens.inboundCompressionPct}%
            </div>
            <div className="mt-1 font-mono text-[11px] text-slate-400">
              {tokens.fullCatalogTokens.toLocaleString()} → {tokens.firstTurnProxyTokens} tok (首轮)
            </div>
          </div>

          <div className="glass-card rounded-2xl p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>单工具 TS 蒸馏压缩</span>
              <Activity className="h-4 w-4 text-cyan-400" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold text-cyan-300">
              {tokens.schemaDistillationSavingsPct}%
            </div>
            <div className="mt-1 font-mono text-[11px] text-slate-400">
              均 {tokens.avgRawToolTokens} → {tokens.avgDistilledToolTokens} tok / tool
            </div>
          </div>

          <div className="glass-card rounded-2xl p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>{turns} 轮总省成本（含 KV-Cache）</span>
              <Coins className="h-4 w-4 text-amber-400" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold text-amber-300">
              {benchmark ? `${benchmark.totals.savingsVsFullPct}%` : "…"}
            </div>
            <div className="mt-1 font-mono text-[11px] text-slate-400">
              {benchmark
                ? `¥${benchmark.totals.liteRouterRmb.toFixed(3)} vs ¥${benchmark.totals.fullMountRmb.toFixed(3)} / 会话`
                : "计算中"}
            </div>
          </div>

          <div className="glass-card rounded-2xl p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>本地 Ajv 拦截省唤醒</span>
              <ShieldCheck className="h-4 w-4 text-indigo-400" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold text-indigo-300">
              {tokens.totalValidationIntercepts} 次
            </div>
            <div className="mt-1 font-mono text-[11px] text-slate-400">
              实时累计节省 {tokens.totalSavedTokens.toLocaleString()} Tokens
            </div>
          </div>
        </div>
      )}

      {/* 20-turn KV-Cache cumulative cost curve */}
      <div className="glass-card rounded-2xl p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-white">
              {turns} 轮 OPC 跨领域长对话 KV-Cache 累计等效 Token 与人民币成本曲线
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              基于 <code className="text-cyan-300">js-tiktoken</code> 实测全量 Schema 基线（
              {tokens?.fullCatalogTokens.toLocaleString()} tok）与主流大模型 1 折缓存折扣（c = 0.1）精确建模
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
            <label className="flex items-center gap-2">
              <span>对话轮次: {turns}</span>
              <input
                type="range"
                min={5}
                max={30}
                value={turns}
                onChange={(e) => setTurns(Number(e.target.value))}
                className="w-24 accent-cyan-400"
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
                className="w-24 accent-indigo-400"
              />
            </label>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-5 text-xs">
          <span className="inline-flex items-center gap-1.5 text-rose-300">
            <span className="h-2.5 w-2.5 rounded-full bg-rose-400" />
            传统全量挂载 215 工具（首轮爆炸 + 历史臃肿）
          </span>
          <span className="inline-flex items-center gap-1.5 text-amber-300">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-400" />
            朴素动态改 tools/list（跨领域频繁破 KV-Cache 陷阱！）
          </span>
          <span className="inline-flex items-center gap-1.5 text-emerald-300">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
            LiteMCP-Router（冻结前缀 100% 命中缓存 + 双向压缩）
          </span>
        </div>

        {points.length > 0 && (
          <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_250px]">
            <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/90 p-2">
              <svg viewBox={`0 0 ${svgW} ${svgH}`} className="h-64 w-full min-w-[540px]">
                {/* Y-axis grid lines */}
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
                        stroke="rgba(148,163,184,0.12)"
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

                {/* Lines */}
                <path
                  d={buildPath((p) => p.fullMountCumulativeTokens)}
                  fill="none"
                  stroke="#fb7185"
                  strokeWidth="2.5"
                />
                <path
                  d={buildPath((p) => p.naiveDynamicCumulativeTokens)}
                  fill="none"
                  stroke="#fbbf24"
                  strokeWidth="2.5"
                  strokeDasharray="6 3"
                />
                <path
                  d={buildPath((p) => p.liteRouterCumulativeTokens)}
                  fill="none"
                  stroke="#34d399"
                  strokeWidth="3"
                />

                {/* Interactive hover dots */}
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
                          stroke="rgba(56,189,248,0.4)"
                          strokeWidth="1"
                        />
                      )}
                      {p.prefixCacheBrokenOnNaive && (
                        <circle
                          cx={cx}
                          cy={yOf(p.naiveDynamicCumulativeTokens)}
                          r={isActive ? 5 : 3}
                          fill="#fbbf24"
                        />
                      )}
                      <circle
                        cx={cx}
                        cy={yOf(p.liteRouterCumulativeTokens)}
                        r={isActive ? 5 : 3}
                        fill="#34d399"
                      />
                      {(p.turn === 1 || p.turn % 5 === 0 || p.turn === points.length) && (
                        <text
                          x={cx}
                          y={svgH - 10}
                          textAnchor="middle"
                          fill="#94a3b8"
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
              <div className="flex flex-col justify-between rounded-xl border border-slate-800 bg-slate-950/80 p-4 text-xs">
                <div>
                  <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                    <span className="font-semibold text-white">第 {activePoint.turn} 轮累计对账</span>
                    {activePoint.prefixCacheBrokenOnNaive && (
                      <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">
                        朴素动态破缓存!
                      </span>
                    )}
                  </div>

                  <div className="mt-3 space-y-2.5 font-mono">
                    <div>
                      <div className="text-[11px] text-rose-300">传统全量挂载</div>
                      <div className="text-sm font-bold text-white">
                        {activePoint.fullMountCumulativeTokens.toLocaleString()} tok
                      </div>
                      <div className="text-[11px] text-slate-400">
                        ≈ ¥{activePoint.fullMountCumulativeRmb.toFixed(4)}
                      </div>
                    </div>

                    <div>
                      <div className="text-[11px] text-amber-300">朴素动态改 tools/list</div>
                      <div className="text-sm font-bold text-white">
                        {activePoint.naiveDynamicCumulativeTokens.toLocaleString()} tok
                      </div>
                      <div className="text-[11px] text-slate-400">
                        ≈ ¥{activePoint.naiveDynamicCumulativeRmb.toFixed(4)}
                      </div>
                    </div>

                    <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/30 p-2.5">
                      <div className="text-[11px] text-emerald-300">LiteMCP-Router（本方案）</div>
                      <div className="text-base font-bold text-emerald-300">
                        {activePoint.liteRouterCumulativeTokens.toLocaleString()} tok
                      </div>
                      <div className="text-[11px] text-emerald-200/80">
                        ≈ ¥{activePoint.liteRouterCumulativeRmb.toFixed(4)}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-3 border-t border-slate-800 pt-2 text-[11px] text-slate-400">
                  对比朴素动态破缓存方案仍再省{" "}
                  <span className="font-mono font-bold text-cyan-300">
                    {benchmark.totals.savingsVsNaivePct}%
                  </span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Live SSE Request Ledger */}
      <div className="glass-card rounded-2xl p-5">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">实时网关调用与双向省 Token 流水账本（SSE）</h3>
          <span className="font-mono text-[11px] text-slate-400">最近 {events.length} 条记录</span>
        </div>
        {events.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 py-8 text-center text-xs text-slate-500">
            尚未产生调用流水。在「同屏三方实测台」发起对话或接入 MCP 客户端后，此处将通过 SSE 实时跳动记账。
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                  <th className="py-2 pr-3">时间</th>
                  <th className="py-2 pr-3">动作 / 模式</th>
                  <th className="py-2 pr-3">目标工具或查询</th>
                  <th className="py-2 pr-3">入向 Schema (原→实)</th>
                  <th className="py-2 pr-3">出向载荷 (原→裁)</th>
                  <th className="py-2 pr-3">耗时</th>
                  <th className="py-2">备注</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-mono text-[11px]">
                {events.slice(0, 12).map((evt) => (
                  <tr key={evt.id} className="hover:bg-slate-900/40">
                    <td className="py-2 pr-3 text-slate-500">
                      {new Date(evt.timestamp).toLocaleTimeString()}
                    </td>
                    <td className="py-2 pr-3">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] ${
                          evt.validationRejected
                            ? "bg-amber-500/20 text-amber-300"
                            : evt.mode === "mount"
                              ? "bg-indigo-500/20 text-indigo-300"
                              : "bg-cyan-500/15 text-cyan-300"
                        }`}
                      >
                        {evt.action} ({evt.mode})
                      </span>
                    </td>
                    <td className="max-w-[200px] truncate py-2 pr-3 text-slate-200">
                      {evt.toolId || (evt.queries ? evt.queries.join(" / ") : "—")}
                    </td>
                    <td className="py-2 pr-3 text-emerald-300">
                      {evt.rawInputSchemaTokens > 0
                        ? `${evt.rawInputSchemaTokens.toLocaleString()} → ${evt.actualInputSchemaTokens}`
                        : "—"}
                    </td>
                    <td className="py-2 pr-3 text-cyan-300">
                      {evt.rawOutputTokens > 0
                        ? `${evt.rawOutputTokens.toLocaleString()} → ${evt.prunedOutputTokens}`
                        : "—"}
                    </td>
                    <td className="py-2 pr-3 text-slate-400">{evt.latencyMs}ms</td>
                    <td className="max-w-[260px] truncate py-2 font-sans text-slate-400">
                      {evt.note ?? "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

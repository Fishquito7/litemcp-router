import React, { useEffect, useState } from "react";
import { ArrowRight, Cpu, GitBranch, Search, Sparkles, Timer } from "lucide-react";
import type { RouteInspectResponse } from "../types";

const PRESET_QUERIES = [
  { label: "退货原因 + 飞书台账", q: "查询昨日退货订单原因，并写入飞书多维表格", lastTool: "" },
  { label: "小红书小眼睛限流", q: "我们小红书小眼睛才两百是不是被限流了", lastTool: "" },
  { label: "小规模30万免税测算", q: "公司上季度普票开了25万用不用交增值税", lastTool: "" },
  { label: "兄弟工具区分：拒绝恶意退款", q: "买家调包退货想驳回拒绝他的退款申请并举证", lastTool: "shop__get_refund_detail" },
  { label: "工业主轴异响轴承磨损", q: "车间3号CNC主轴异响分析一下振动频谱看轴承磨损", lastTool: "iot__list_plc_alarms" },
  { label: "大棚土壤太干自动浇水", q: "崇明草莓大棚土壤湿度太低帮我开滴灌浇水", lastTool: "farm__list_sensor_readings" },
  { label: "本地真实子进程探活", q: "对本地真实子进程 MCP 发起健康探活看看 PID", lastTool: "" }
];

const MARKOV_OPTIONS = [
  { value: "", label: "无前置工具 (Turn 1)" },
  { value: "shop__list_refunds", label: "上一步: shop__list_refunds" },
  { value: "shop__get_refund_detail", label: "上一步: shop__get_refund_detail" },
  { value: "shop__approve_refund", label: "上一步: shop__approve_refund" },
  { value: "sentry__list_error_events", label: "上一步: sentry__list_error_events" },
  { value: "iot__list_plc_alarms", label: "上一步: iot__list_plc_alarms" },
  { value: "farm__list_sensor_readings", label: "上一步: farm__list_sensor_readings" },
  { value: "xhs__generate_viral_note_draft", label: "上一步: xhs__generate_viral_note_draft" }
];

export const RouteTraceView: React.FC = () => {
  const [queryText, setQueryText] = useState(PRESET_QUERIES[0].q);
  const [lastToolId, setLastToolId] = useState("");
  const [loading, setLoading] = useState(false);
  const [trace, setTrace] = useState<RouteInspectResponse | null>(null);

  const runInspect = async (q: string, prevTool: string) => {
    setLoading(true);
    try {
      const queries = q
        .split(/[，,；;]|并把|并且|并/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 3);
      const res = await fetch("/api/router/inspect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          queries: queries.length > 0 ? queries : [q],
          lastToolId: prevTool || undefined,
          topK: 5
        })
      });
      const json = (await res.json()) as RouteInspectResponse;
      setTrace(json);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void runInspect(queryText, lastToolId);
  }, []);

  return (
    <div className="space-y-5">
      <div className="glass-card rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-white">
              <Cpu className="h-4 w-4 text-cyan-400" />
              毫秒级混合语义路由解剖台（BM25 + INT8 ONNX + RRF + Markov 共现）
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              输入任意口语化中文 OPC 任务，实时拆解多路召回得分与 JSON Schema → TypeScript 签名蒸馏对比
            </p>
          </div>
          {trace && (
            <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-emerald-300 ring-1 ring-emerald-500/30">
                <Timer className="h-3.5 w-3.5" />
                总耗时 {trace.latencyMs}ms
              </span>
              <span className="rounded-full bg-slate-800 px-2.5 py-1 text-slate-300">
                BM25 {trace.bm25Ms}ms · Vec {trace.vectorMs}ms
              </span>
              <span className="rounded-full bg-cyan-500/15 px-2.5 py-1 text-cyan-300">
                {trace.embedBackend}
              </span>
            </div>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runInspect(queryText, lastToolId);
          }}
          className="mt-4 flex flex-col gap-3 md:flex-row"
        >
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-500" />
            <input
              type="text"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="输入中文口语或中英混合业务需求..."
              className="w-full rounded-xl border border-slate-700 bg-slate-950 py-2.5 pl-9 pr-4 text-sm text-white placeholder-slate-500 focus:border-cyan-500 focus:outline-none"
            />
          </div>
          <select
            value={lastToolId}
            onChange={(e) => {
              setLastToolId(e.target.value);
              void runInspect(queryText, e.target.value);
            }}
            className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
          >
            {MARKOV_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-cyan-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
          >
            <Sparkles className="h-4 w-4" />
            {loading ? "检索中…" : "实时解剖"}
          </button>
        </form>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {PRESET_QUERIES.map((preset) => (
            <button
              key={preset.label}
              onClick={() => {
                setQueryText(preset.q);
                setLastToolId(preset.lastTool);
                void runInspect(preset.q, preset.lastTool);
              }}
              className="rounded-lg border border-slate-800 bg-slate-900/80 px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-cyan-500/40 hover:text-cyan-300"
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      {trace && (
        <>
          <div className="glass-card rounded-2xl p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-white">
                Top-{trace.candidates.length} 多路召回融合得分拆解（总库 {trace.totalTools} 工具）
              </h3>
              {trace.markovSuggestions.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-indigo-300">
                  <GitBranch className="h-3.5 w-3.5" />
                  <span>马尔可夫下游预测：</span>
                  {trace.markovSuggestions.slice(0, 3).map((m) => (
                    <span
                      key={m.toolId}
                      className="rounded bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[10px]"
                    >
                      {m.toolId} ({Math.round(m.probability * 100)}%)
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                    <th className="py-2 pr-3">#</th>
                    <th className="py-2 pr-3">命中工具 / 所属 Server</th>
                    <th className="py-2 pr-3">BM25 词法路</th>
                    <th className="py-2 pr-3">ONNX 向量余弦</th>
                    <th className="py-2 pr-3">Markov 提权</th>
                    <th className="py-2 pr-3">RRF 综合分</th>
                    <th className="py-2 text-right">Schema 蒸馏</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {trace.candidates.map((cand, idx) => {
                    const vecPct = Math.max(4, Math.min(100, Math.round(cand.vectorScore * 100)));
                    const rrfPct = Math.max(8, Math.min(100, Math.round((cand.rrfScore / 0.055) * 100)));
                    return (
                      <tr key={cand.toolId} className="hover:bg-slate-900/50">
                        <td className="py-3 pr-3 font-mono font-bold text-cyan-400">#{idx + 1}</td>
                        <td className="py-3 pr-3">
                          <div className="font-mono font-semibold text-white">{cand.toolId}</div>
                          <div className="mt-0.5 text-[11px] text-slate-400">{cand.summaryZh}</div>
                          <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                            {cand.serverId} · {cand.domainZh}
                          </div>
                        </td>
                        <td className="py-3 pr-3 font-mono text-slate-300">
                          {cand.bm25Rank ? (
                            <>
                              <span className="text-amber-300">R{cand.bm25Rank}</span>{" "}
                              <span className="text-[11px] text-slate-500">({cand.bm25Score.toFixed(1)})</span>
                            </>
                          ) : (
                            <span className="text-slate-600">—</span>
                          )}
                        </td>
                        <td className="py-3 pr-3">
                          <div className="flex items-center gap-2 font-mono">
                            <div className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-800">
                              <div
                                className="h-full rounded-full bg-cyan-400"
                                style={{ width: `${vecPct}%` }}
                              />
                            </div>
                            <span className="text-cyan-300">{cand.vectorScore.toFixed(3)}</span>
                          </div>
                        </td>
                        <td className="py-3 pr-3 font-mono">
                          {cand.markovBoost > 0 ? (
                            <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-indigo-300">
                              +{cand.markovBoost.toFixed(4)}
                            </span>
                          ) : (
                            <span className="text-slate-600">0.0000</span>
                          )}
                        </td>
                        <td className="py-3 pr-3">
                          <div className="flex items-center gap-2 font-mono">
                            <div className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-800">
                              <div
                                className="h-full rounded-full bg-emerald-400"
                                style={{ width: `${rrfPct}%` }}
                              />
                            </div>
                            <span className="font-semibold text-emerald-300">
                              {cand.rrfScore.toFixed(4)}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 text-right font-mono">
                          <span className="text-rose-300 line-through">{cand.rawSchemaTokens}</span>
                          <ArrowRight className="mx-1 inline h-3 w-3 text-slate-500" />
                          <span className="font-semibold text-emerald-300">{cand.distilledTokens} tok</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {trace.topToolSchemaComparison && (
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="glass-card rounded-2xl p-4">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-semibold text-rose-300">
                    传统原生 JSON Schema（入向冗余痛点）
                  </span>
                  <span className="rounded-full bg-rose-500/15 px-2.5 py-0.5 font-mono text-xs text-rose-300">
                    {trace.topToolSchemaComparison.rawSchemaTokens} Tokens
                  </span>
                </div>
                <pre className="max-h-72 overflow-auto rounded-xl border border-rose-500/20 bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-300">
                  {trace.topToolSchemaComparison.rawJsonSchema}
                </pre>
              </div>

              <div className="glass-card flex flex-col justify-between rounded-2xl p-4">
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-semibold text-emerald-300">
                      LiteMCP-Router 蒸馏 TypeScript 签名（Tail Injection）
                    </span>
                    <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-mono text-xs text-emerald-300">
                      {trace.topToolSchemaComparison.distilledTokens} Tokens（-
                      {trace.topToolSchemaComparison.compressionPct}%）
                    </span>
                  </div>
                  <pre className="overflow-x-auto rounded-xl border border-emerald-500/30 bg-slate-950 p-3 font-mono text-xs leading-relaxed text-emerald-300">
                    {trace.topToolSchemaComparison.distilledTsSignature}
                  </pre>

                  <div className="mt-4">
                    <div className="mb-1.5 flex items-center justify-between text-xs text-slate-300">
                      <span>完整 search_tools 尾部软暴露注入文本块</span>
                      <span className="font-mono text-cyan-300">{trace.renderedTokens} Tokens</span>
                    </div>
                    <pre className="max-h-44 overflow-auto rounded-xl border border-cyan-500/20 bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-cyan-200">
                      {trace.renderedBlock}
                    </pre>
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};

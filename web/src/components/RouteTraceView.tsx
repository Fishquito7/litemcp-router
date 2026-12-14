import React, { useEffect, useState } from "react";
import { ArrowRight, Cpu, GitBranch, Search, Sparkles, Timer } from "lucide-react";
import { apiFetch } from "../lib/api";
import type { RouteInspectResponse } from "../types";

const PRESET_QUERIES = [
  { label: "退货原因 + 飞书台账", q: "查询昨日退货订单原因，并写入飞书多维表格", lastTool: "" },
  { label: "小红书小眼睛限流", q: "我们小红书小眼睛才两百是不是被限流了", lastTool: "" },
  { label: "小规模30万免税测算", q: "公司上季度普票开了25万用不用交增值税", lastTool: "" },
  { label: "兄弟工具区分：拒绝恶意退款", q: "买家调包退货想驳回拒绝他的退款申请并举证", lastTool: "shop__get_refund_detail" },
  { label: "工业主轴异响轴承磨损", q: "车间3号CNC主轴异响分析一下振动频谱看轴承磨损", lastTool: "iot__list_plc_alarms" },
  { label: "大棚土壤太干自动浇水", q: "崇明草莓大棚土壤湿度太低帮我开滴灌浇水", lastTool: "farm__list_sensor_readings" },
  { label: "本地真实子进程探活", q: "对本地真实子进程 MCP 发起健康探活看看 PID", lastTool: "" },
  { label: "无关提问（低置信度拦截）", q: "今天晚饭吃红烧肉还是糖醋排骨", lastTool: "" }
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
      const json = await apiFetch<RouteInspectResponse>("/api/router/inspect", {
        method: "POST",
        body: JSON.stringify({
          queries: queries.length > 0 ? queries : [q],
          lastToolId: prevTool || undefined,
          topK: 5
        })
      });
      setTrace(json);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void runInspect(queryText, lastToolId);
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">混合语义路由解剖台</h1>
          <p className="mt-1 text-xs text-slate-500">
            实时拆解 BM25 词法召回 + INT8 ONNX 向量余弦 + Markov 共现提权 + JSON Schema → TS 签名蒸馏对比
          </p>
        </div>
        {trace && (
          <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-3 py-1 font-semibold text-emerald-700 ring-1 ring-emerald-200">
              <Timer className="h-3.5 w-3.5" />
              总耗时 {trace.latencyMs}ms
            </span>
            <span className="rounded-full border border-slate-200 bg-white px-3 py-1 text-slate-600">
              BM25 {trace.bm25Ms}ms · Vec {trace.vectorMs}ms
            </span>
            <span className="rounded-full bg-[#EEF2FF] px-3 py-1 font-medium text-[#4D6BFE]">
              {trace.embedModel || trace.embedBackend}
            </span>
            <span className="rounded-full border border-slate-200 bg-white px-3 py-1 text-slate-600">
              置信度门槛 ≥ {(trace.minConfidenceThreshold ?? 0.35).toFixed(2)}
            </span>
          </div>
        )}
      </div>

      <div className="ds-card rounded-2xl p-5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runInspect(queryText, lastToolId);
          }}
          className="flex flex-col gap-3 md:flex-row"
        >
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="输入中文口语或中英混合业务需求..."
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-4 text-sm text-slate-900 placeholder-slate-400 focus:border-[#4D6BFE] focus:outline-none focus:ring-2 focus:ring-[#4D6BFE]/15"
            />
          </div>
          <select
            value={lastToolId}
            onChange={(e) => {
              setLastToolId(e.target.value);
              void runInspect(queryText, e.target.value);
            }}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs text-slate-700 focus:border-[#4D6BFE] focus:outline-none"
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
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#4D6BFE] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#3B57E8] disabled:opacity-50"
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
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition hover:border-[#4D6BFE] hover:bg-[#EEF2FF] hover:text-[#4D6BFE]"
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      {trace && (
        <>
          <div className="ds-card rounded-2xl p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Cpu className="h-4 w-4 text-[#4D6BFE]" />
                Top-{trace.candidates.length} 多路召回融合得分拆解（总库 {trace.totalTools} 工具）
              </h3>
              {trace.markovSuggestions.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#4D6BFE]">
                  <GitBranch className="h-3.5 w-3.5" />
                  <span>马尔可夫下游预测：</span>
                  {trace.markovSuggestions.slice(0, 3).map((m) => (
                    <span
                      key={m.toolId}
                      className="rounded bg-[#EEF2FF] px-1.5 py-0.5 font-mono text-[10px]"
                    >
                      {m.toolId} ({Math.round(m.probability * 100)}%)
                    </span>
                  ))}
                </div>
              )}
            </div>

            {trace.candidates.length === 0 ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-900">
                <div className="font-semibold">
                  未命中任何工具（所有候选综合置信度均低于 {(trace.minConfidenceThreshold ?? 0.35).toFixed(2)}）
                </div>
                <p className="mt-1 text-amber-800/90">
                  最高原始综合置信度为{" "}
                  <span className="font-mono font-semibold">
                    {((trace.topRawConfidence ?? 0) * 100).toFixed(1)}%
                  </span>{" "}
                  （{Number(trace.topRawConfidence ?? 0).toFixed(4)}），已过滤 {trace.filteredOutCount ?? 0} 个低相关候选，不返回工具签名，避免大模型误调无关工具。
                </p>
                <pre className="mt-3 overflow-auto rounded-lg border border-amber-200/80 bg-slate-900 p-3 font-mono text-[11px] leading-relaxed text-amber-200">
                  {trace.renderedBlock}
                </pre>
              </div>
            ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] text-slate-400">
                    <th className="py-2 pr-3 font-medium">#</th>
                    <th className="py-2 pr-3 font-medium">命中工具 / 所属 Server</th>
                    <th className="py-2 pr-3 font-medium">BM25 词法路</th>
                    <th className="py-2 pr-3 font-medium">ONNX 向量余弦</th>
                    <th className="py-2 pr-3 font-medium">Markov 提权</th>
                    <th className="py-2 pr-3 font-medium">综合置信度</th>
                    <th className="py-2 font-medium text-right">Schema 蒸馏</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {trace.candidates.map((cand, idx) => {
                    const vecPct = Math.max(4, Math.min(100, Math.round(cand.vectorScore * 100)));
                    const confPct = Math.max(4, Math.min(100, Math.round((cand.confidence ?? 0) * 100)));
                    return (
                      <tr key={cand.toolId} className="hover:bg-slate-50">
                        <td className="py-3 pr-3 font-mono font-bold text-[#4D6BFE]">#{idx + 1}</td>
                        <td className="py-3 pr-3">
                          <div className="font-mono font-semibold text-slate-900">{cand.toolId}</div>
                          <div className="mt-0.5 text-[11px] text-slate-500">{cand.summaryZh}</div>
                          <div className="mt-0.5 font-mono text-[10px] text-slate-400">
                            {cand.serverId} · {cand.domainZh}
                          </div>
                        </td>
                        <td className="py-3 pr-3 font-mono text-slate-700">
                          {cand.bm25Rank ? (
                            <>
                              <span className="font-semibold text-amber-600">R{cand.bm25Rank}</span>{" "}
                              <span className="text-[11px] text-slate-400">({cand.bm25Score.toFixed(1)})</span>
                            </>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                        <td className="py-3 pr-3">
                          <div className="flex items-center gap-2 font-mono">
                            <div className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-100">
                              <div
                                className="h-full rounded-full bg-[#4D6BFE]"
                                style={{ width: `${vecPct}%` }}
                              />
                            </div>
                            <span className="text-[#4D6BFE]">{cand.vectorScore.toFixed(3)}</span>
                          </div>
                        </td>
                        <td className="py-3 pr-3 font-mono">
                          {cand.markovBoost > 0 ? (
                            <span className="rounded bg-[#EEF2FF] px-1.5 py-0.5 text-[#4D6BFE]">
                              +{cand.markovBoost.toFixed(4)}
                            </span>
                          ) : (
                            <span className="text-slate-300">0.0000</span>
                          )}
                        </td>
                        <td className="py-3 pr-3">
                          <div className="flex items-center gap-2 font-mono">
                            <div className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-100">
                              <div
                                className="h-full rounded-full bg-emerald-500"
                                style={{ width: `${confPct}%` }}
                              />
                            </div>
                            <span className="font-semibold text-emerald-700">
                              {(cand.confidence * 100).toFixed(1)}%
                            </span>
                          </div>
                        </td>
                        <td className="py-3 text-right font-mono">
                          <span className="text-rose-500 line-through">{cand.rawSchemaTokens}</span>
                          <ArrowRight className="mx-1 inline h-3 w-3 text-slate-400" />
                          <span className="font-semibold text-emerald-600">{cand.distilledTokens} tok</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            )}
          </div>

          {trace.topToolSchemaComparison && (
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="ds-card rounded-2xl p-4">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-semibold text-rose-600">
                    传统原生 JSON Schema（入向冗余痛点）
                  </span>
                  <span className="rounded-full bg-rose-50 px-2.5 py-0.5 font-mono text-xs font-medium text-rose-700">
                    {trace.topToolSchemaComparison.rawSchemaTokens} Tokens
                  </span>
                </div>
                <pre className="max-h-72 overflow-auto rounded-xl border border-slate-200 bg-slate-900 p-3 font-mono text-[11px] leading-relaxed text-slate-200">
                  {trace.topToolSchemaComparison.rawJsonSchema}
                </pre>
              </div>

              <div className="ds-card rounded-2xl p-4">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-semibold text-emerald-700">
                    LiteMCP-Router 蒸馏 TypeScript 签名（Tail Injection）
                  </span>
                  <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-mono text-xs font-semibold text-emerald-700">
                    {trace.topToolSchemaComparison.distilledTokens} Tokens（-
                    {trace.topToolSchemaComparison.compressionPct}%）
                  </span>
                </div>
                <pre className="overflow-x-auto rounded-xl border border-emerald-200 bg-slate-900 p-3 font-mono text-xs leading-relaxed text-emerald-300">
                  {trace.topToolSchemaComparison.distilledTsSignature}
                </pre>

                <div className="mt-4">
                  <div className="mb-1.5 flex items-center justify-between text-xs text-slate-600">
                    <span>完整 search_tools 尾部软暴露注入文本块</span>
                    <span className="font-mono font-medium text-[#4D6BFE]">{trace.renderedTokens} Tokens</span>
                  </div>
                  <pre className="max-h-44 overflow-auto rounded-xl border border-slate-200 bg-slate-900 p-3 font-mono text-[11px] leading-relaxed text-sky-200">
                    {trace.renderedBlock}
                  </pre>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};

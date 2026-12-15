import React from "react";
import { Activity, ShieldCheck, TrendingDown } from "lucide-react";
import type { LedgerEvent, TokenSummary } from "../types";

interface TokenLedgerPanelProps {
  tokens: TokenSummary | null;
  events: LedgerEvent[];
}

export const TokenLedgerPanel: React.FC<TokenLedgerPanelProps> = ({ tokens, events }) => {
  return (
    <div className="space-y-6">
      <div className="ds-divider" />

      {tokens && (
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="ds-card p-4">
            <div className="flex items-center justify-between text-xs text-[#adb2b8]">
              <span>入向 Schema 压缩率</span>
              <TrendingDown className="h-4 w-4 text-[#4ed17e]" />
            </div>
            <div className="mt-2 text-[24px] font-medium tabular-nums text-[#4ed17e]">
              {tokens.inboundCompressionPct}%
            </div>
            <div className="mt-1 text-[11px] text-[#81858c] tabular-nums">
              {tokens.fullCatalogTokens.toLocaleString()} → {tokens.firstTurnProxyTokens} tok
            </div>
          </div>

          <div className="ds-card p-4">
            <div className="flex items-center justify-between text-xs text-[#adb2b8]">
              <span>单工具 TS 蒸馏压缩</span>
              <Activity className="h-4 w-4 text-[#679efe]" />
            </div>
            <div className="mt-2 text-[24px] font-medium tabular-nums text-[#679efe]">
              {tokens.schemaDistillationSavingsPct}%
            </div>
            <div className="mt-1 text-[11px] text-[#81858c] tabular-nums">
              均 {tokens.avgRawToolTokens} → {tokens.avgDistilledToolTokens} tok / tool
            </div>
          </div>

          <div className="ds-card p-4">
            <div className="flex items-center justify-between text-xs text-[#adb2b8]">
              <span>本地 Ajv 预校验拦截</span>
              <ShieldCheck className="h-4 w-4 text-[#60b3fe]" />
            </div>
            <div className="mt-2 text-[24px] font-medium tabular-nums text-[#f9fafb]">
              {tokens.totalValidationIntercepts} 次
            </div>
            <div className="mt-1 text-[11px] text-[#81858c] tabular-nums">
              累计已压缩 {tokens.totalSavedTokens.toLocaleString()} Tokens
            </div>
          </div>
        </div>
      )}

      {events.length > 0 && (
        <div>
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-[15px] font-semibold text-[#f9fafb]">实时 SSE 省 Token 遥测流</h3>
            <span className="text-[12px] text-[#81858c] tabular-nums">最近 {events.length} 条</span>
          </div>
          <div className="ds-table-wrap">
            <div className="ds-table-scroll max-h-[320px]">
              <table className="ds-table">
                <thead>
                  <tr>
                    <th>时间</th>
                    <th>动作</th>
                    <th>目标工具 / 查询</th>
                    <th>入向 Schema</th>
                    <th>出向载荷</th>
                    <th className="text-right">已压缩 Token</th>
                    <th className="text-right">耗时</th>
                  </tr>
                </thead>
                <tbody className="text-[13px] tabular-nums">
                  {events.map((evt) => {
                    const compressedTokens =
                      Math.max(0, evt.rawInputSchemaTokens - evt.actualInputSchemaTokens) +
                      Math.max(0, evt.rawOutputTokens - evt.prunedOutputTokens);

                    return (
                      <tr key={evt.id}>
                        <td className="whitespace-nowrap text-[#adb2b8]">
                          {new Date(evt.timestamp).toLocaleTimeString()}
                        </td>
                        <td>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                              evt.validationRejected ? "ds-tag-warn" : "ds-tag-info"
                            }`}
                          >
                            {evt.action}
                          </span>
                        </td>
                        <td className="max-w-[220px] truncate text-[#f9fafb]">
                          {evt.toolId || (evt.queries ? evt.queries.join(" / ") : "—")}
                        </td>
                        <td className="whitespace-nowrap text-[#4ed17e]">
                          {evt.rawInputSchemaTokens > 0
                            ? `${evt.rawInputSchemaTokens.toLocaleString()} → ${evt.actualInputSchemaTokens}`
                            : "—"}
                        </td>
                        <td className="whitespace-nowrap text-[#679efe]">
                          {evt.rawOutputTokens > 0
                            ? `${evt.rawOutputTokens.toLocaleString()} → ${evt.prunedOutputTokens}`
                            : "—"}
                        </td>
                        <td
                          className={`whitespace-nowrap text-right font-medium ${
                            compressedTokens > 0 ? "text-[#4ed17e]" : "text-[#81858c]"
                          }`}
                        >
                          {compressedTokens.toLocaleString()}
                        </td>
                        <td className="whitespace-nowrap text-right text-[#adb2b8]">
                          {evt.latencyMs}ms
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

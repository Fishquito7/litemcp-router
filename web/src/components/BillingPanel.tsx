import React, { useEffect, useState } from "react";
import { Coins, CreditCard, Info, Sparkles, Wallet } from "lucide-react";
import { apiFetch } from "../lib/api";
import type { BillingTransactionsResponse, LedgerEvent, PublicUser, TokenSummary } from "../types";
import { TokenLedgerPanel } from "./TokenLedgerPanel";

interface BillingPanelProps {
  user: PublicUser;
  tokens: TokenSummary | null;
  events: LedgerEvent[];
  refreshSignal: number;
}

export const BillingPanel: React.FC<BillingPanelProps> = ({
  user,
  tokens,
  events,
  refreshSignal
}) => {
  const [billing, setBilling] = useState<BillingTransactionsResponse | null>(null);

  useEffect(() => {
    void apiFetch<BillingTransactionsResponse>("/api/billing/transactions")
      .then((res) => setBilling(res))
      .catch(() => {});
  }, [refreshSignal]);

  const liveUser = billing?.user ?? user;
  const pricing = billing?.pricing;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">余额与计价模型</h1>
        <p className="mt-1 text-xs text-slate-500">
          透明按量计费（CNY 人民币结算），KV-Cache 前缀命中享 1 折优惠，本地 Ajv 参数拦截免费保护
        </p>
      </div>

      {/* Balance Overview Card (DeepSeek Top-up Style) */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="ds-card rounded-2xl p-6 lg:col-span-2">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
                <Wallet className="h-4 w-4 text-[#4D6BFE]" />
                当前账户总余额
              </div>
              <div className="mt-2 font-mono text-4xl font-bold tabular-nums text-slate-900">
                ¥{liveUser.balanceYuan.toFixed(4)}
              </div>
              <div className="mt-3 flex flex-wrap gap-6 text-xs text-slate-500 tabular-nums">
                <span>赠送体验金：¥{liveUser.grantedBalanceYuan.toFixed(2)}</span>
                <span>累计充值：¥{liveUser.topupBalanceYuan.toFixed(2)}</span>
                <span>历史累计消费：¥{liveUser.totalSpentYuan.toFixed(4)}</span>
              </div>
            </div>

            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-right">
              <div className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                <Sparkles className="h-3.5 w-3.5" />
                路由压缩已累计为您省下
              </div>
              <div className="mt-1 font-mono text-xl font-bold tabular-nums text-emerald-700">
                ¥{liveUser.totalSavedYuan.toFixed(4)}
              </div>
              <div className="text-[11px] text-emerald-600">
                共节省 {liveUser.totalSavedTokens.toLocaleString()} Tokens
              </div>
            </div>
          </div>

          <div className="mt-5 flex items-center gap-2 rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
            <Info className="h-4 w-4 shrink-0 text-[#4D6BFE]" />
            <span>
              团队内测与大赛评审期间默认赠送 <strong>¥20.00</strong> 体验额度；若余额耗尽，请联系管理员在管理员后台为您一键增配测试额度。
            </span>
          </div>
        </div>

        {/* Pricing Card */}
        <div className="ds-card rounded-2xl p-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Coins className="h-4 w-4 text-[#4D6BFE]" />
            商业阶梯单价表
          </div>
          <div className="mt-3 space-y-2.5 text-xs tabular-nums">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <span className="text-slate-600">语义路由基础费 (search_tools)</span>
              <span className="font-mono font-semibold text-slate-900">
                ¥{(pricing?.searchBaseFeeYuan ?? 0.001).toFixed(4)} / 次
              </span>
            </div>
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <span className="text-slate-600">工具调用基础费 (call_tool)</span>
              <span className="font-mono font-semibold text-slate-900">
                ¥{(pricing?.callBaseFeeYuan ?? 0.002).toFixed(4)} / 次
              </span>
            </div>
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <span className="text-slate-600">输入 Token（缓存未命中）</span>
              <span className="font-mono font-semibold text-slate-900">
                ¥{(pricing?.inputCacheMissPer1MYuan ?? 0.8).toFixed(2)} / 1M
              </span>
            </div>
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <span className="text-emerald-700 font-medium">输入 Token（KV-Cache 命中）</span>
              <span className="font-mono font-semibold text-emerald-700">
                ¥{(pricing?.inputCacheHitPer1MYuan ?? 0.08).toFixed(2)} / 1M
              </span>
            </div>
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <span className="text-slate-600">出向净输出 Token（裁剪后）</span>
              <span className="font-mono font-semibold text-slate-900">
                ¥{(pricing?.outputPrunedPer1MYuan ?? 1.2).toFixed(2)} / 1M
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-amber-700">Ajv 错误入参本地拦截</span>
              <span className="font-mono font-semibold text-emerald-600">¥0.0000 (免费)</span>
            </div>
          </div>
        </div>
      </div>

      {/* Balance Transactions */}
      <div className="ds-card rounded-2xl p-5">
        <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900">
          <CreditCard className="h-4 w-4 text-[#4D6BFE]" />
          额度变动与充值流水
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 text-slate-400">
                <th className="py-2 pr-3 font-medium">时间</th>
                <th className="py-2 pr-3 font-medium">类型</th>
                <th className="py-2 pr-3 font-medium">操作人</th>
                <th className="py-2 pr-3 font-medium">备注</th>
                <th className="py-2 pr-3 font-medium text-right">变动金额</th>
                <th className="py-2 font-medium text-right">变动后余额</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {(billing?.transactions ?? []).map((tx) => (
                <tr key={tx.id} className="hover:bg-slate-50">
                  <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-500">
                    {new Date(tx.createdAt).toLocaleString()}
                  </td>
                  <td className="py-2.5 pr-3">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        tx.amountYuan >= 0
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-rose-50 text-rose-700"
                      }`}
                    >
                      {tx.type === "signup_bonus"
                        ? "注册体验金"
                        : tx.type === "admin_topup"
                          ? "管理员充值"
                          : "额度扣减"}
                    </span>
                  </td>
                  <td className="py-2.5 pr-3 text-slate-600">{tx.operator}</td>
                  <td className="py-2.5 pr-3 text-slate-700">{tx.memo}</td>
                  <td
                    className={`py-2.5 pr-3 text-right font-mono font-semibold ${
                      tx.amountYuan >= 0 ? "text-emerald-600" : "text-rose-600"
                    }`}
                  >
                    {tx.amountYuan >= 0 ? "+" : ""}¥{tx.amountYuan.toFixed(2)}
                  </td>
                  <td className="py-2.5 text-right font-mono text-slate-800">
                    ¥{tx.balanceAfterYuan.toFixed(4)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 20-Turn KV-Cache Cost Comparison Model */}
      <TokenLedgerPanel tokens={tokens} events={events} />
    </div>
  );
};

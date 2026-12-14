import React, { useEffect, useState } from "react";
import {
  Check,
  CreditCard,
  Crown,
  HardDrive,
  Info,
  Layers,
  Sparkles,
  Wallet
} from "lucide-react";
import { apiFetch } from "../lib/api";
import type {
  BillingTransactionsResponse,
  LedgerEvent,
  PublicUser,
  SubscriptionPlanId,
  TokenSummary
} from "../types";
import { TokenLedgerPanel } from "./TokenLedgerPanel";

interface BillingPanelProps {
  user: PublicUser;
  tokens: TokenSummary | null;
  events: LedgerEvent[];
  refreshSignal: number;
  onUserUpdated?: (user: PublicUser) => void;
}

function formatDateCn(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" });
}

export const BillingPanel: React.FC<BillingPanelProps> = ({
  user,
  tokens,
  events,
  refreshSignal,
  onUserUpdated
}) => {
  const [billing, setBilling] = useState<BillingTransactionsResponse | null>(null);
  const [subscribingPlan, setSubscribingPlan] = useState<SubscriptionPlanId | null>(null);
  const [notice, setNotice] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const loadBilling = async () => {
    try {
      const res = await apiFetch<BillingTransactionsResponse>("/api/billing/transactions");
      setBilling(res);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void loadBilling();
  }, [refreshSignal]);

  const liveUser = billing?.user ?? user;
  const sub = liveUser.subscription;
  const plans = billing?.pricing.plans ?? [];
  const mountedTools = billing?.mountedToolCount ?? 0;
  const storageUsedMb = (billing?.storageUsedBytes ?? 0) / (1024 * 1024);
  const storageQuotaMb = Math.round((billing?.storageQuotaBytes ?? 100 * 1024 * 1024) / (1024 * 1024));
  const isActive =
    sub?.status === "active" && Date.parse(sub.currentPeriodEnd) > Date.now();

  const handleSubscribe = async (planId: SubscriptionPlanId) => {
    setSubscribingPlan(planId);
    setNotice(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        user: PublicUser;
        chargeYuan: number;
      }>("/api/billing/subscribe", {
        method: "POST",
        body: JSON.stringify({ planId, months: 1 })
      });
      setNotice({
        type: "success",
        text: `订阅操作成功！已扣除钱包余额 ¥${res.chargeYuan.toFixed(2)}，当前套餐：${
          planId === "pro" ? "专业版（¥16.6/月 · >50 工具不限）" : "基础版（¥7.9/月 · ≤50 工具）"
        }。`
      });
      onUserUpdated?.(res.user);
      await loadBilling();
    } catch (err) {
      setNotice({
        type: "error",
        text: err instanceof Error ? err.message : String(err)
      });
    } finally {
      setSubscribingPlan(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">订阅方案与计费</h1>
        <p className="mt-1 text-xs text-slate-500">
          按个人 Profile 挂载工具规模包月订阅：<strong>≤ 50 个工具 ¥7.9 / 月</strong>，
          <strong>&gt; 50 个工具 ¥16.6 / 月</strong>，订阅期内路由与工具调用不额外按次计费
        </p>
      </div>

      {notice && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs ${
            notice.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-700"
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Current Subscription + Wallet Status Overview */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="ds-card rounded-2xl p-6 lg:col-span-2">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
                <Crown className="h-4 w-4 text-[#4D6BFE]" />
                当前订阅状态
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    isActive
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-rose-50 text-rose-700"
                  }`}
                >
                  {isActive ? "生效中" : "已到期"}
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-2.5">
                <span className="text-2xl font-bold text-slate-900">
                  {sub?.planId === "pro" ? "专业版 (Pro)" : "基础版 (Starter)"}
                </span>
                <span className="font-mono text-lg font-bold text-[#4D6BFE]">
                  ¥{(sub?.monthlyPriceYuan ?? 7.9).toFixed(1)} / 月
                </span>
              </div>
              <div className="mt-2 flex flex-wrap gap-5 text-xs text-slate-500 tabular-nums">
                <span>有效期至：{formatDateCn(sub?.currentPeriodEnd)}</span>
                <span>
                  已挂载工具：
                  <strong className="font-mono text-slate-800">
                    {mountedTools} / {sub?.maxMountedTools ?? "不限"}
                  </strong>
                </span>
                <span>
                  Profile 存储：
                  <strong className="font-mono text-slate-800">
                    {storageUsedMb.toFixed(1)} / {storageQuotaMb} MB
                  </strong>
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-right">
              <div className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                <Sparkles className="h-3.5 w-3.5" />
                路由已为您省下 LLM 成本
              </div>
              <div className="mt-1 font-mono text-xl font-bold tabular-nums text-emerald-700">
                ¥{liveUser.totalSavedYuan.toFixed(4)}
              </div>
              <div className="text-[11px] text-emerald-600">
                共压缩 {liveUser.totalSavedTokens.toLocaleString()} Tokens
              </div>
            </div>
          </div>

          {/* Tool Quota & Storage Progress Bars */}
          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl bg-slate-50 p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                  <Layers className="h-3.5 w-3.5 text-[#4D6BFE]" />
                  挂载工具配额
                </span>
                <span className="font-mono text-slate-600">
                  {mountedTools} / {sub?.maxMountedTools ?? "∞"}
                </span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200">
                <div
                  className={`h-full rounded-full ${
                    sub?.maxMountedTools && mountedTools > sub.maxMountedTools
                      ? "bg-rose-500"
                      : "bg-[#4D6BFE]"
                  }`}
                  style={{
                    width: sub?.maxMountedTools
                      ? `${Math.min(100, (mountedTools / sub.maxMountedTools) * 100)}%`
                      : "22%"
                  }}
                />
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                  <HardDrive className="h-3.5 w-3.5 text-[#4D6BFE]" />
                  Linux Profile 托管包空间
                </span>
                <span className="font-mono text-slate-600">
                  {storageUsedMb.toFixed(1)} / {storageQuotaMb} MB
                </span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200">
                <div
                  className="h-full rounded-full bg-emerald-500"
                  style={{
                    width: `${Math.min(100, (storageUsedMb / Math.max(1, storageQuotaMb)) * 100)}%`
                  }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Wallet Balance Card */}
        <div className="ds-card flex flex-col justify-between rounded-2xl p-6">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
              <Wallet className="h-4 w-4 text-[#4D6BFE]" />
              订阅钱包余额
            </div>
            <div className="mt-2 font-mono text-3xl font-bold tabular-nums text-slate-900">
              ¥{liveUser.balanceYuan.toFixed(2)}
            </div>
            <div className="mt-3 space-y-1 text-xs text-slate-500 tabular-nums">
              <div className="flex justify-between">
                <span>注册体验金</span>
                <span className="font-mono">¥{liveUser.grantedBalanceYuan.toFixed(2)}</span>
              </div>
              <div className="flex justify-between">
                <span>管理员充值</span>
                <span className="font-mono">¥{liveUser.topupBalanceYuan.toFixed(2)}</span>
              </div>
              <div className="flex justify-between">
                <span>累计订阅支出</span>
                <span className="font-mono text-slate-700">¥{liveUser.totalSpentYuan.toFixed(2)}</span>
              </div>
            </div>
          </div>
          <div className="mt-4 flex items-start gap-2 rounded-xl bg-slate-50 p-3 text-[11px] text-slate-600">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#4D6BFE]" />
            <span>新注册默认开通基础版体验并赠送 ¥20 钱包余额，可直接一键续费或补差价升级专业版。</span>
          </div>
        </div>
      </div>

      {/* Two Subscription Plan Cards: Starter (<=50, ¥7.9/mo) & Pro (>50, ¥16.6/mo) */}
      <div className="grid gap-5 md:grid-cols-2">
        {plans.map((plan) => {
          const isCurrent = isActive && sub?.planId === plan.id;
          const isPro = plan.id === "pro";
          const isUpgradeFromStarter = isActive && sub?.planId === "starter" && plan.id === "pro";
          const buttonLabel = isCurrent
            ? `续费 1 个月（¥${plan.monthlyPriceYuan.toFixed(1)}）`
            : isUpgradeFromStarter
              ? "补差价升级专业版（¥8.7）"
              : `立即订阅 ${plan.name}（¥${plan.monthlyPriceYuan.toFixed(1)}/月）`;

          return (
            <div
              key={plan.id}
              className={`ds-card relative flex flex-col justify-between rounded-2xl p-6 transition ${
                isPro
                  ? "border-2 border-[#4D6BFE] bg-gradient-to-b from-[#EEF2FF]/45 to-white"
                  : "border border-slate-200"
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h2 className="text-lg font-bold text-slate-900">{plan.name}</h2>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        isPro
                          ? "bg-[#4D6BFE] text-white"
                          : "bg-slate-100 text-slate-700"
                      }`}
                    >
                      {plan.badge}
                    </span>
                  </div>
                  {isCurrent && (
                    <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                      当前套餐
                    </span>
                  )}
                </div>

                <div className="mt-4 flex items-baseline gap-1 font-mono">
                  <span className="text-sm font-semibold text-slate-500">¥</span>
                  <span className="text-4xl font-extrabold tracking-tight text-slate-900">
                    {plan.monthlyPriceYuan.toFixed(1)}
                  </span>
                  <span className="text-xs text-slate-500">/ 月</span>
                </div>

                <p className="mt-2 text-xs leading-relaxed text-slate-600">{plan.description}</p>

                <ul className="mt-5 space-y-2.5 text-xs text-slate-700">
                  {plan.features.map((feat) => (
                    <li key={feat} className="flex items-start gap-2">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#4D6BFE]" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <button
                onClick={() => void handleSubscribe(plan.id)}
                disabled={subscribingPlan !== null}
                className={`mt-6 w-full rounded-xl px-4 py-2.5 text-sm font-semibold transition disabled:opacity-50 ${
                  isPro
                    ? "bg-[#4D6BFE] text-white shadow-sm hover:bg-[#3B57E8]"
                    : "border border-slate-200 bg-white text-slate-800 hover:border-[#4D6BFE] hover:text-[#4D6BFE]"
                }`}
              >
                {subscribingPlan === plan.id ? "处理中…" : buttonLabel}
              </button>
            </div>
          );
        })}
      </div>

      {/* Transactions Ledger */}
      <div className="ds-card rounded-2xl p-5">
        <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900">
          <CreditCard className="h-4 w-4 text-[#4D6BFE]" />
          订阅与额度变动流水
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
                        tx.type === "subscription_charge" || tx.type === "plan_upgrade"
                          ? "bg-[#EEF2FF] text-[#4D6BFE]"
                          : tx.amountYuan >= 0
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-rose-50 text-rose-700"
                      }`}
                    >
                      {tx.type === "signup_bonus"
                        ? "注册体验金"
                        : tx.type === "admin_topup"
                          ? "管理员充值"
                          : tx.type === "subscription_charge"
                            ? "套餐订阅"
                            : tx.type === "plan_upgrade"
                              ? "套餐升级"
                              : tx.type === "admin_plan_grant"
                                ? "套餐调整"
                                : "额度扣减"}
                    </span>
                  </td>
                  <td className="py-2.5 pr-3 text-slate-600">{tx.operator}</td>
                  <td className="py-2.5 pr-3 text-slate-700">{tx.memo}</td>
                  <td
                    className={`py-2.5 pr-3 text-right font-mono font-semibold ${
                      tx.amountYuan > 0
                        ? "text-emerald-600"
                        : tx.amountYuan < 0
                          ? "text-slate-900"
                          : "text-slate-400"
                    }`}
                  >
                    {tx.amountYuan > 0 ? "+" : ""}¥{tx.amountYuan.toFixed(2)}
                  </td>
                  <td className="py-2.5 text-right font-mono text-slate-800">
                    ¥{tx.balanceAfterYuan.toFixed(2)}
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

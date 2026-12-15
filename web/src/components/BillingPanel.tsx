import React, { useEffect, useState } from "react";
import { Check, Crown, HardDrive, Info, Layers, Sparkles, Wallet } from "lucide-react";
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
  const storageQuotaMb = Math.round(
    (billing?.storageQuotaBytes ?? 100 * 1024 * 1024) / (1024 * 1024)
  );
  const isActive = sub?.status === "active" && Date.parse(sub.currentPeriodEnd) > Date.now();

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
    <div className="space-y-8">
      <div>
        <h1 className="mb-2 text-[24px] font-semibold leading-[32px] tracking-tight text-[#f9fafb]">
          订阅与计费
        </h1>
        <p className="text-[14px] leading-[22px] text-[#adb2b8]">
          按个人 Profile 挂载工具规模包月订阅：
          <span className="font-medium text-[#f9fafb]">≤ 50 个工具 ¥7.9 / 月</span>，
          <span className="font-medium text-[#f9fafb]">&gt; 50 个工具 ¥16.6 / 月</span>
          ，订阅期内路由与工具调用不额外按次计费。
        </p>
      </div>

      {notice && (
        <div
          className={`rounded-xl px-4 py-3 text-xs ${
            notice.type === "success" ? "ds-tag-success" : "ds-tag-error"
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Current Subscription + Wallet Status Overview */}
      <div className="grid gap-3 lg:grid-cols-3">
        <div className="ds-card p-5 lg:col-span-2">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 text-xs text-[#adb2b8]">
                <Crown className="h-4 w-4 text-[#f59e0b]" />
                <span>当前订阅状态</span>
                <span
                  className={`inline-flex h-[20px] items-center rounded-[4px] px-1.5 text-[11px] font-medium ${
                    isActive ? "ds-tag-success" : "ds-tag-error"
                  }`}
                >
                  {isActive ? "生效中" : "已到期"}
                </span>
              </div>
              <div className="mt-2.5 flex items-baseline gap-2.5">
                <span className="text-[24px] font-semibold text-[#f9fafb]">
                  {sub?.planId === "pro" ? "专业版 (Pro)" : "基础版 (Starter)"}
                </span>
                <span className="font-mono text-[16px] font-medium text-[#679efe]">
                  ¥{(sub?.monthlyPriceYuan ?? 7.9).toFixed(1)} / 月
                </span>
              </div>
              <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-[#adb2b8] tabular-nums">
                <span>有效期至：{formatDateCn(sub?.currentPeriodEnd)}</span>
                <span>
                  已挂载工具：
                  <strong className="font-mono text-[#f9fafb]">
                    {mountedTools} / {sub?.maxMountedTools ?? "不限"}
                  </strong>
                </span>
                <span>
                  Profile 存储：
                  <strong className="font-mono text-[#f9fafb]">
                    {storageUsedMb.toFixed(1)} / {storageQuotaMb} MB
                  </strong>
                </span>
              </div>
            </div>

            <div className="rounded-xl bg-[#233c2c] px-4 py-3 text-right">
              <div className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4ed17e]">
                <Sparkles className="h-3.5 w-3.5" />
                路由已为您省下 LLM 成本
              </div>
              <div className="mt-1 font-mono text-[20px] font-semibold tabular-nums text-[#f9fafb]">
                ¥{liveUser.totalSavedYuan.toFixed(4)}
              </div>
              <div className="text-[11px] text-[#4ed17e]/90">
                共压缩 {liveUser.totalSavedTokens.toLocaleString()} Tokens
              </div>
            </div>
          </div>

          {/* Tool Quota & Storage Progress Bars */}
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl bg-[#232324] p-3.5">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-[#cfd3d6]">
                  <Layers className="h-3.5 w-3.5 text-[#679efe]" />
                  挂载工具配额
                </span>
                <span className="font-mono text-[#adb2b8]">
                  {mountedTools} / {sub?.maxMountedTools ?? "∞"}
                </span>
              </div>
              <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-[#353638]">
                <div
                  className={`h-full rounded-full ${
                    sub?.maxMountedTools && mountedTools > sub.maxMountedTools
                      ? "bg-[#f25a5a]"
                      : "bg-[#3b82f6]"
                  }`}
                  style={{
                    width: sub?.maxMountedTools
                      ? `${Math.min(100, (mountedTools / sub.maxMountedTools) * 100)}%`
                      : "22%"
                  }}
                />
              </div>
            </div>

            <div className="rounded-xl bg-[#232324] p-3.5">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-[#cfd3d6]">
                  <HardDrive className="h-3.5 w-3.5 text-[#4ed17e]" />
                  Profile 托管包空间
                </span>
                <span className="font-mono text-[#adb2b8]">
                  {storageUsedMb.toFixed(1)} / {storageQuotaMb} MB
                </span>
              </div>
              <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-[#353638]">
                <div
                  className="h-full rounded-full bg-[#22c55e]"
                  style={{
                    width: `${Math.min(100, (storageUsedMb / Math.max(1, storageQuotaMb)) * 100)}%`
                  }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Wallet Balance Card */}
        <div className="ds-card flex flex-col justify-between p-5">
          <div>
            <div className="flex items-center gap-2 text-xs text-[#adb2b8]">
              <Wallet className="h-4 w-4 text-[#f59e0b]" />
              <span>订阅钱包余额</span>
            </div>
            <div className="mt-2.5 flex items-baseline gap-1.5">
              <span className="text-[29px] font-medium leading-[36px] tabular-nums text-[#f9fafb]">
                ¥{liveUser.balanceYuan.toFixed(2)}
              </span>
              <span className="text-[15px] text-[#81858c]">CNY</span>
            </div>
            <div className="mt-3.5 space-y-1.5 text-xs text-[#adb2b8] tabular-nums">
              <div className="flex justify-between">
                <span>注册体验金</span>
                <span className="font-mono text-[#cfd3d6]">
                  ¥{liveUser.grantedBalanceYuan.toFixed(2)}
                </span>
              </div>
              <div className="flex justify-between">
                <span>管理员充值</span>
                <span className="font-mono text-[#cfd3d6]">
                  ¥{liveUser.topupBalanceYuan.toFixed(2)}
                </span>
              </div>
              <div className="flex justify-between">
                <span>累计订阅支出</span>
                <span className="font-mono text-[#f9fafb]">
                  ¥{liveUser.totalSpentYuan.toFixed(2)}
                </span>
              </div>
            </div>
          </div>

          <div className="mt-4 flex items-start gap-2 rounded-xl bg-[#232324] p-3 text-[11px] leading-relaxed text-[#adb2b8]">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#679efe]" />
            <span>新注册默认赠送 ¥20 钱包余额，可直接一键续费或补差价升级专业版。</span>
          </div>
        </div>
      </div>

      {/* Two Subscription Plan Cards — DeepSeek crisp selected ring style from /top_up */}
      <div>
        <h2 className="mb-3 text-[16px] font-semibold text-[#f9fafb]">选择订阅方案</h2>
        <div className="grid gap-4 md:grid-cols-2">
          {plans.map((plan) => {
            const isCurrent = isActive && sub?.planId === plan.id;
            const isPro = plan.id === "pro";
            const isUpgradeFromStarter =
              isActive && sub?.planId === "starter" && plan.id === "pro";
            const buttonLabel = isCurrent
              ? `续费 1 个月（¥${plan.monthlyPriceYuan.toFixed(1)}）`
              : isUpgradeFromStarter
                ? "补差价升级专业版（¥8.7）"
                : `立即订阅 ${plan.name}（¥${plan.monthlyPriceYuan.toFixed(1)}/月）`;

            return (
              <div
                key={plan.id}
                className={`ds-card relative flex flex-col justify-between p-6 transition ${
                  isPro
                    ? "ring-1 ring-[#f9fafb]/85"
                    : "ring-1 ring-white/[0.08]"
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <h3 className="text-[17px] font-semibold text-[#f9fafb]">{plan.name}</h3>
                      <span
                        className={`rounded-[6px] px-2 py-0.5 text-[11px] font-medium ${
                          isPro ? "ds-tag-info" : "ds-tag-neutral"
                        }`}
                      >
                        {plan.badge}
                      </span>
                    </div>
                    {isCurrent && (
                      <span className="ds-tag-success rounded-[6px] px-2 py-0.5 text-[11px] font-medium">
                        当前套餐
                      </span>
                    )}
                  </div>

                  <div className="mt-4 flex items-baseline gap-1 font-mono">
                    <span className="text-sm text-[#adb2b8]">¥</span>
                    <span className="text-[34px] font-semibold tracking-tight text-[#f9fafb] tabular-nums">
                      {plan.monthlyPriceYuan.toFixed(1)}
                    </span>
                    <span className="text-xs text-[#81858c]">/ 月</span>
                  </div>

                  <p className="mt-2 text-xs leading-relaxed text-[#adb2b8]">{plan.description}</p>

                  <ul className="mt-5 space-y-2.5 text-[13px] text-[#cfd3d6]">
                    {plan.features.map((feat) => (
                      <li key={feat} className="flex items-start gap-2">
                        <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#4ed17e]" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  onClick={() => void handleSubscribe(plan.id)}
                  disabled={subscribingPlan !== null}
                  className={`mt-6 w-full !h-[40px] ${
                    isPro ? "ds-btn-primary" : "ds-btn-outlined"
                  }`}
                >
                  {subscribingPlan === plan.id ? "处理中…" : buttonLabel}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Transactions Ledger — DeepSeek Embedded Table */}
      <div>
        <h2 className="mb-3 text-[16px] font-semibold text-[#f9fafb]">订阅与额度变动流水</h2>
        <div className="ds-table-wrap overflow-x-auto">
          <table className="ds-table">
            <thead>
              <tr>
                <th>时间</th>
                <th>类型</th>
                <th>操作人</th>
                <th>备注</th>
                <th className="text-right">变动金额</th>
                <th className="text-right">变动后余额</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {(billing?.transactions ?? []).length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-[#81858c]">
                    暂无流水记录
                  </td>
                </tr>
              ) : (
                (billing?.transactions ?? []).map((tx) => (
                  <tr key={tx.id}>
                    <td className="whitespace-nowrap font-mono text-[12px] text-[#adb2b8]">
                      {new Date(tx.createdAt).toLocaleString()}
                    </td>
                    <td className="whitespace-nowrap">
                      <span
                        className={`inline-flex h-[21px] items-center rounded-[10px] px-2 text-[11px] font-medium ${
                          tx.type === "subscription_charge" || tx.type === "plan_upgrade"
                            ? "ds-tag-info"
                            : tx.amountYuan >= 0
                              ? "ds-tag-success"
                              : "ds-tag-error"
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
                    <td className="text-[#cfd3d6]">{tx.operator}</td>
                    <td className="text-[#cfd3d6]">{tx.memo}</td>
                    <td
                      className={`text-right font-mono font-medium ${
                        tx.amountYuan > 0
                          ? "text-[#4ed17e]"
                          : tx.amountYuan < 0
                            ? "text-[#f9fafb]"
                            : "text-[#81858c]"
                      }`}
                    >
                      {tx.amountYuan > 0 ? "+" : ""}¥{tx.amountYuan.toFixed(2)}
                    </td>
                    <td className="text-right font-mono text-[#cfd3d6]">
                      ¥{tx.balanceAfterYuan.toFixed(2)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 20-Turn KV-Cache Cost Comparison Model */}
      <TokenLedgerPanel tokens={tokens} events={events} />
    </div>
  );
};

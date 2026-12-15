import type { SubscriptionPlanId, SubscriptionPlanSpec, UserSubscription } from "../types.js";

/**
 * Commercial Subscription Pricing Engine (Monthly Tool-Tier Subscription Model).
 *
 * - Starter Plan (≤ 50 mounted MCP tools): ¥7.9 / month
 * - Pro Plan     (> 50 mounted MCP tools): ¥16.6 / month
 *
 * Routing and tool execution calls inside an active subscription incur ¥0 extra per-call fee,
 * while real js-tiktoken counts continue tracking exact LLM Token & RMB savings vs full-mount baselines.
 */

export const SUBSCRIPTION_PLANS: Record<SubscriptionPlanId, SubscriptionPlanSpec> = {
  starter: {
    id: "starter",
    name: "基础版",
    badge: "≤ 50 个挂载工具",
    monthlyPriceYuan: 7.9,
    maxMountedTools: 50,
    storageQuotaMb: 250,
    description: "适合个人开发者与轻量 Agent 工作流，支持 50 个以内自有 MCP 工具挂载",
    features: [
      "支持挂载 ≤ 50 个个人 MCP 工具（含 stdio / HTTP / OAuth）",
      "独立隔离用户 Profile 沙箱 + 250 MB 上传包托管空间",
      "订阅期内无限次语义路由与工具调用（¥0 按次调用费）",
      "Prefix KV-Cache 冻结保护 + 出向 JMESPath / 自动分页裁剪"
    ]
  },
  pro: {
    id: "pro",
    name: "专业版",
    badge: "> 50 个挂载工具",
    monthlyPriceYuan: 16.6,
    maxMountedTools: null,
    storageQuotaMb: 1024,
    description: "适合重度多服务集成与百级工具池（如 REA / GitHub 等大型 MCP 组合挂载）",
    features: [
      "突破 50 工具限制，支持 > 50 个个人 MCP 工具（不限数量）",
      "独立隔离用户 Profile 沙箱 + 1024 MB (1 GB) 上传包托管空间",
      "订阅期内无限次语义路由与工具调用（¥0 按次调用费）",
      "百级工具向量磁盘缓存 + 毫秒级语义预热与全量用量统计"
    ]
  }
};

export interface GatewayPricingSchedule {
  billingModel: "subscription";
  currency: "CNY";
  symbol: "¥";
  signupTrialCreditYuan: number;
  plans: SubscriptionPlanSpec[];
  baselineLlmInputPer1MYuan: number;
  baselineLlmOutputPer1MYuan: number;
}

export const DEFAULT_PRICING_SCHEDULE: GatewayPricingSchedule = {
  billingModel: "subscription",
  currency: "CNY",
  symbol: "¥",
  signupTrialCreditYuan: 20.0,
  plans: [SUBSCRIPTION_PLANS.starter, SUBSCRIPTION_PLANS.pro],
  baselineLlmInputPer1MYuan: 2.0, // Reference full-mount LLM input cost
  baselineLlmOutputPer1MYuan: 8.0 // Reference full-mount LLM output cost
};

export function getPlanSpec(planId: SubscriptionPlanId): SubscriptionPlanSpec {
  return SUBSCRIPTION_PLANS[planId] ?? SUBSCRIPTION_PLANS.starter;
}

export function isSubscriptionCurrentlyActive(sub: UserSubscription, nowMs = Date.now()): boolean {
  if (sub.status !== "active") return false;
  const endMs = Date.parse(sub.currentPeriodEnd);
  return Number.isFinite(endMs) && endMs > nowMs;
}

/**
 * Computes the exact RMB charge for subscribing, renewing, or upgrading a plan.
 * - Upgrading from an active Starter (¥7.9) to Pro (¥16.6) for 1 cycle charges only the ¥8.7 difference.
 * - Renewing or purchasing N months charges `monthlyPriceYuan * N`.
 */
export function computeSubscriptionCharge(
  currentSub: UserSubscription,
  targetPlanId: SubscriptionPlanId,
  months = 1
): {
  chargeYuan: number;
  isUpgradeDiff: boolean;
  description: string;
} {
  const cleanMonths = Math.max(1, Math.min(12, Math.floor(months)));
  const target = getPlanSpec(targetPlanId);
  const activeNow = isSubscriptionCurrentlyActive(currentSub);

  if (activeNow && currentSub.planId === "starter" && targetPlanId === "pro") {
    const diff = Number((SUBSCRIPTION_PLANS.pro.monthlyPriceYuan - SUBSCRIPTION_PLANS.starter.monthlyPriceYuan).toFixed(2));
    const extraMonths = cleanMonths - 1;
    const total = Number((diff + extraMonths * target.monthlyPriceYuan).toFixed(2));
    return {
      chargeYuan: total,
      isUpgradeDiff: true,
      description:
        extraMonths > 0
          ? `基础版升级专业版补差价 ¥${diff.toFixed(2)} + 续费 ${extraMonths} 个月`
          : `基础版升级专业版（补差价 ¥${diff.toFixed(2)}）`
    };
  }

  const total = Number((target.monthlyPriceYuan * cleanMonths).toFixed(2));
  return {
    chargeYuan: total,
    isUpgradeDiff: false,
    description: `${target.name}（${target.badge}）订阅 ${cleanMonths} 个月`
  };
}

export interface CostCalculationInput {
  action: "search_tools" | "call_tool" | "playground";
  inputTokens: number;
  cacheHitTokens: number;
  outputTokens: number;
  rawBaselineInputTokens: number;
  rawBaselineOutputTokens: number;
  validationBlocked?: boolean;
}

export interface CostCalculationResult {
  baseCallFeeYuan: number;
  tokenFeeYuan: number;
  costYuan: number;
  savedTokens: number;
  savedYuan: number;
}

function round6(v: number): number {
  return Number(v.toFixed(6));
}

/**
 * Under the monthly subscription billing model, individual gateway calls are ¥0 (included in plan),
 * while we still compute exact LLM Token & RMB savings versus traditional full-catalog mounting.
 */
export function calculateUsageCost(
  input: CostCalculationInput,
  pricing: GatewayPricingSchedule = DEFAULT_PRICING_SCHEDULE
): CostCalculationResult {
  if (input.validationBlocked) {
    return {
      baseCallFeeYuan: 0,
      tokenFeeYuan: 0,
      costYuan: 0,
      savedTokens: 0,
      savedYuan: 0
    };
  }

  const cacheHitTok = Math.max(0, Math.min(input.inputTokens, input.cacheHitTokens));
  const cacheMissTok = Math.max(0, input.inputTokens - cacheHitTok);
  const outTok = Math.max(0, input.outputTokens);

  const rawBaselineTotal = Math.max(0, input.rawBaselineInputTokens) + Math.max(0, input.rawBaselineOutputTokens);
  const actualTotal = input.inputTokens + outTok;
  const savedTokens = Math.max(0, rawBaselineTotal - actualTotal);

  const baselineRmb =
    (Math.max(0, input.rawBaselineInputTokens) / 1_000_000) * pricing.baselineLlmInputPer1MYuan +
    (Math.max(0, input.rawBaselineOutputTokens) / 1_000_000) * pricing.baselineLlmOutputPer1MYuan;
  const actualLlmEquivalentRmb =
    (cacheMissTok / 1_000_000) * pricing.baselineLlmInputPer1MYuan +
    (cacheHitTok / 1_000_000) * (pricing.baselineLlmInputPer1MYuan * 0.1) +
    (outTok / 1_000_000) * pricing.baselineLlmOutputPer1MYuan;

  const savedYuan = round6(Math.max(0, baselineRmb - actualLlmEquivalentRmb));

  return {
    baseCallFeeYuan: 0,
    tokenFeeYuan: 0,
    costYuan: 0,
    savedTokens,
    savedYuan
  };
}

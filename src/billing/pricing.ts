/**
 * Commercial Gateway Usage Metering & Pricing Engine (DeepSeek Platform inspired).
 * Calculates exact RMB charges from real js-tiktoken counts + per-request gateway fees,
 * and computes real RMB savings versus traditional full-catalog mounting.
 */

export interface GatewayPricingSchedule {
  currency: "CNY";
  symbol: "¥";
  signupTrialCreditYuan: number;
  searchBaseFeeYuan: number;
  callBaseFeeYuan: number;
  inputCacheMissPer1MYuan: number;
  inputCacheHitPer1MYuan: number;
  outputPrunedPer1MYuan: number;
  baselineLlmInputPer1MYuan: number;
  baselineLlmOutputPer1MYuan: number;
}

export const DEFAULT_PRICING_SCHEDULE: GatewayPricingSchedule = {
  currency: "CNY",
  symbol: "¥",
  signupTrialCreditYuan: 20.0,
  searchBaseFeeYuan: 0.001, // ¥0.001 / semantic route search
  callBaseFeeYuan: 0.002, // ¥0.002 / executed tool call (Ajv-intercepted invalid calls are free!)
  inputCacheMissPer1MYuan: 0.8, // ¥0.80 / 1M uncached input tokens
  inputCacheHitPer1MYuan: 0.08, // ¥0.08 / 1M KV-Cache hit tokens (10% discount)
  outputPrunedPer1MYuan: 1.2, // ¥1.20 / 1M net pruned output tokens
  baselineLlmInputPer1MYuan: 2.0, // Reference full-mount LLM input cost
  baselineLlmOutputPer1MYuan: 8.0 // Reference full-mount LLM output cost
};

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

export function calculateUsageCost(
  input: CostCalculationInput,
  pricing: GatewayPricingSchedule = DEFAULT_PRICING_SCHEDULE
): CostCalculationResult {
  // Ajv pre-validation intercepts invalid args locally before waking downstream servers -> free!
  if (input.validationBlocked) {
    return {
      baseCallFeeYuan: 0,
      tokenFeeYuan: 0,
      costYuan: 0,
      savedTokens: 0,
      savedYuan: 0
    };
  }

  const baseCallFeeYuan =
    input.action === "search_tools"
      ? pricing.searchBaseFeeYuan
      : input.action === "playground"
        ? pricing.searchBaseFeeYuan + pricing.callBaseFeeYuan
        : pricing.callBaseFeeYuan;

  const cacheHitTok = Math.max(0, Math.min(input.inputTokens, input.cacheHitTokens));
  const cacheMissTok = Math.max(0, input.inputTokens - cacheHitTok);
  const outTok = Math.max(0, input.outputTokens);

  const tokenFeeYuan =
    (cacheMissTok / 1_000_000) * pricing.inputCacheMissPer1MYuan +
    (cacheHitTok / 1_000_000) * pricing.inputCacheHitPer1MYuan +
    (outTok / 1_000_000) * pricing.outputPrunedPer1MYuan;

  const costYuan = round6(baseCallFeeYuan + tokenFeeYuan);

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
    baseCallFeeYuan: round6(baseCallFeeYuan),
    tokenFeeYuan: round6(tokenFeeYuan),
    costYuan,
    savedTokens,
    savedYuan
  };
}

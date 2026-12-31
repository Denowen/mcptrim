import type { CostEstimateInput, ModelCostBreakdown, ModelPricing } from './types.js';

/**
 * Transparent list input token prices (USD per 1M input tokens) for common LLM models.
 * Users should treat projections as directional estimates based on list API rates.
 */
export const DEFAULT_MODEL_PRICING: readonly ModelPricing[] = [
  {
    id: 'claude-sonnet-4',
    name: 'Claude Sonnet 4',
    provider: 'Anthropic',
    inputPerMillion: 3.0,
    tokenizer: 'claude_approx',
    tokenizerAccuracy: 'approximate',
  },
  {
    id: 'claude-opus-4',
    name: 'Claude Opus 4',
    provider: 'Anthropic',
    inputPerMillion: 15.0,
    tokenizer: 'claude_approx',
    tokenizerAccuracy: 'approximate',
  },
  {
    id: 'gpt-5',
    name: 'GPT-5',
    provider: 'OpenAI',
    inputPerMillion: 1.25,
    tokenizer: 'o200k_base',
    tokenizerAccuracy: 'exact',
  },
  {
    id: 'gpt-4o',
    name: 'GPT-4o',
    provider: 'OpenAI',
    inputPerMillion: 2.5,
    tokenizer: 'o200k_base',
    tokenizerAccuracy: 'exact',
  },
  {
    id: 'gemini-2.5-pro',
    name: 'Gemini 2.5 Pro',
    provider: 'Google',
    inputPerMillion: 1.25,
    tokenizer: 'gemini_approx',
    tokenizerAccuracy: 'approximate',
  },
  {
    id: 'gemini-2.5-flash',
    name: 'Gemini 2.5 Flash',
    provider: 'Google',
    inputPerMillion: 0.3,
    tokenizer: 'gemini_approx',
    tokenizerAccuracy: 'approximate',
  },
];

export const DEFAULT_COST_INPUT: Required<CostEstimateInput> = {
  sessionsPerDay: 250,
  turnsPerSession: 8,
  cacheHitRate: 0.6,
  cacheDiscount: 0.9,
  daysPerMonth: 30,
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function estimateMonthlyCosts(
  beforeTokens: number,
  afterTokens: number,
  input?: Partial<CostEstimateInput>,
  models: readonly ModelPricing[] = DEFAULT_MODEL_PRICING,
  beforeByTokenizer?: Partial<Record<ModelPricing['tokenizer'], number>>,
  afterByTokenizer?: Partial<Record<ModelPricing['tokenizer'], number>>,
): ModelCostBreakdown[] {
  const cfg: Required<CostEstimateInput> = {
    sessionsPerDay: Math.max(0, input?.sessionsPerDay ?? DEFAULT_COST_INPUT.sessionsPerDay),
    turnsPerSession: Math.max(0, input?.turnsPerSession ?? DEFAULT_COST_INPUT.turnsPerSession),
    cacheHitRate: clamp(input?.cacheHitRate ?? DEFAULT_COST_INPUT.cacheHitRate, 0, 0.95),
    cacheDiscount: clamp(input?.cacheDiscount ?? DEFAULT_COST_INPUT.cacheDiscount, 0, 0.99),
    daysPerMonth: Math.max(1, input?.daysPerMonth ?? DEFAULT_COST_INPUT.daysPerMonth),
  };

  const callsPerMonth = cfg.sessionsPerDay * cfg.turnsPerSession * cfg.daysPerMonth;
  // Effective multiplier after prompt caching discount on cached reads.
  const effectivePriceFactor =
    1 - cfg.cacheHitRate + cfg.cacheHitRate * (1 - cfg.cacheDiscount);

  return models.map((model) => {
    const modelBefore = beforeByTokenizer?.[model.tokenizer] ?? beforeTokens;
    const modelAfter = afterByTokenizer?.[model.tokenizer] ?? afterTokens;
    const ratePerToken = (model.inputPerMillion / 1_000_000) * effectivePriceFactor;

    const beforeMonthlyUsd = modelBefore * callsPerMonth * ratePerToken;
    const afterMonthlyUsd = modelAfter * callsPerMonth * ratePerToken;
    const monthlySavingsUsd = Math.max(0, beforeMonthlyUsd - afterMonthlyUsd);
    const annualSavingsUsd = monthlySavingsUsd * 12;
    const savingsPercent =
      beforeMonthlyUsd > 0 ? (monthlySavingsUsd / beforeMonthlyUsd) * 100 : 0;

    return {
      model,
      beforeMonthlyUsd,
      afterMonthlyUsd,
      monthlySavingsUsd,
      annualSavingsUsd,
      savingsPercent,
    };
  });
}

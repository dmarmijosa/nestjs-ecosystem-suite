import { Injectable } from '@nestjs/common';

export interface ModelPricing {
  /** USD cost per 1,000,000 input (prompt) tokens */
  inputPer1M: number;
  /** USD cost per 1,000,000 output (completion) tokens */
  outputPer1M: number;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

/**
 * Built-in pricing table (USD per 1M tokens) for major LLM providers.
 * Override or extend at runtime via `ModelPricingRegistry.registerModelPricing()`.
 */
export const DEFAULT_MODEL_PRICING: Readonly<Record<string, ModelPricing>> = {
  // OpenAI
  'gpt-4o': { inputPer1M: 2.5, outputPer1M: 10.0 },
  'gpt-4o-mini': { inputPer1M: 0.15, outputPer1M: 0.6 },
  'gpt-4.1': { inputPer1M: 2.0, outputPer1M: 8.0 },
  'gpt-4.1-mini': { inputPer1M: 0.4, outputPer1M: 1.6 },
  'gpt-4.1-nano': { inputPer1M: 0.1, outputPer1M: 0.4 },
  'o3': { inputPer1M: 2.0, outputPer1M: 8.0 },
  'o3-mini': { inputPer1M: 1.1, outputPer1M: 4.4 },
  'o4-mini': { inputPer1M: 1.1, outputPer1M: 4.4 },

  // Anthropic
  'claude-3-7-sonnet': { inputPer1M: 3.0, outputPer1M: 15.0 },
  'claude-3.7-sonnet': { inputPer1M: 3.0, outputPer1M: 15.0 },
  'claude-sonnet-4': { inputPer1M: 3.0, outputPer1M: 15.0 },
  'claude-sonnet-4-0': { inputPer1M: 3.0, outputPer1M: 15.0 },
  'claude-opus-4': { inputPer1M: 15.0, outputPer1M: 75.0 },
  'claude-opus-4-0': { inputPer1M: 15.0, outputPer1M: 75.0 },
  'claude-3-5-haiku': { inputPer1M: 0.8, outputPer1M: 4.0 },

  // Google Gemini
  'gemini-2.5-pro': { inputPer1M: 1.25, outputPer1M: 10.0 },
  'gemini-2.5-flash': { inputPer1M: 0.15, outputPer1M: 0.6 },
  'gemini-2.0-flash': { inputPer1M: 0.1, outputPer1M: 0.4 },
};

@Injectable()
export class ModelPricingRegistry {
  private readonly pricing = new Map<string, ModelPricing>();

  constructor(initialPricing?: Record<string, ModelPricing>) {
    for (const [model, price] of Object.entries(DEFAULT_MODEL_PRICING)) {
      this.pricing.set(model.toLowerCase(), { ...price });
    }
    if (initialPricing) {
      for (const [model, price] of Object.entries(initialPricing)) {
        this.registerModelPricing(model, price);
      }
    }
  }

  /**
   * Register or override pricing for a model identifier.
   */
  registerModelPricing(model: string, pricing: ModelPricing): void {
    const normalized = model.trim().toLowerCase();
    if (!normalized) {
      throw new Error('Model name must be a non-empty string');
    }
    if (pricing.inputPer1M < 0 || pricing.outputPer1M < 0) {
      throw new Error('Model pricing values must be non-negative');
    }
    this.pricing.set(normalized, {
      inputPer1M: pricing.inputPer1M,
      outputPer1M: pricing.outputPer1M,
    });
  }

  /**
   * Look up pricing for a model. Supports exact matches, provider-prefixed names
   * (e.g. `openai/gpt-4o`), and dated snapshots (e.g. `gpt-4o-2024-11-20` -> `gpt-4o`).
   */
  getModelPricing(model: string): ModelPricing | undefined {
    const raw = model.trim().toLowerCase();
    if (!raw) return undefined;

    const exact = this.pricing.get(raw);
    if (exact) return { ...exact };

    // Strip provider prefix like "openai/gpt-4o" or "anthropic:claude-sonnet-4"
    const stripped = raw.includes('/')
      ? raw.slice(raw.lastIndexOf('/') + 1)
      : raw.includes(':')
        ? raw.slice(raw.lastIndexOf(':') + 1)
        : raw;

    const strippedExact = this.pricing.get(stripped);
    if (strippedExact) return { ...strippedExact };

    // Longest prefix match for dated/versioned model snapshots
    let bestKey: string | undefined;
    for (const key of this.pricing.keys()) {
      if (stripped.startsWith(`${key}-`) || stripped.startsWith(`${key}@`)) {
        if (!bestKey || key.length > bestKey.length) {
          bestKey = key;
        }
      }
    }

    return bestKey ? { ...this.pricing.get(bestKey)! } : undefined;
  }

  hasModel(model: string): boolean {
    return this.getModelPricing(model) !== undefined;
  }

  listModels(): Record<string, ModelPricing> {
    const out: Record<string, ModelPricing> = {};
    for (const [k, v] of this.pricing.entries()) {
      out[k] = { ...v };
    }
    return out;
  }

  /**
   * Calculate USD cost for a given model and token usage.
   * Returns `0` if the model is not registered.
   */
  calculateCost(model: string, usage: TokenUsage): number {
    const price = this.getModelPricing(model);
    if (!price) return 0;

    const inputTokens = Math.max(0, usage.inputTokens || 0);
    const outputTokens = Math.max(0, usage.outputTokens || 0);

    const rawCost =
      (inputTokens / 1_000_000) * price.inputPer1M +
      (outputTokens / 1_000_000) * price.outputPer1M;

    return Math.round(rawCost * 1e10) / 1e10;
  }
}

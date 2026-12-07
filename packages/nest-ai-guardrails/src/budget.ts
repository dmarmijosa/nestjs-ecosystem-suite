import { HttpException, HttpStatus, Inject, Injectable, Optional } from '@nestjs/common';
import { ModelPricingRegistry } from './pricing.js';
import { InMemoryGuardrailsStore, type GuardrailsStore } from './store.js';

export type BudgetWindow = 'hourly' | 'daily' | 'monthly';

export interface BudgetUsageSummary {
  tenantId: string;
  window: BudgetWindow;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  totalCostUsd: number;
  remainingUsd?: number;
  windowStart: Date;
}

export interface BudgetSoftLimitEvent {
  tenantId: string;
  window: BudgetWindow;
  usage: BudgetUsageSummary;
  limits: {
    maxCostUsd?: number;
    maxTokens?: number;
  };
  /** Highest utilization ratio (0..1) across configured limits */
  ratio: number;
}

export interface BudgetCheckOptions {
  /** Hard USD spend limit for the window */
  maxCostUsd?: number;
  /** Hard total token limit (input + output) for the window */
  maxTokens?: number;
  /** Budget tracking window. Defaults to `'daily'`. */
  window?: BudgetWindow;
  /** Soft threshold ratio (e.g. `0.8` = 80%). Defaults to `0.8`. */
  softLimitRatio?: number;
  /** Callback fired when utilization crosses `softLimitRatio` without exceeding hard limit. */
  onSoftLimitReached?: (event: BudgetSoftLimitEvent) => void | Promise<void>;
}

export interface RecordUsageInput {
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  /** Explicit USD cost override; if omitted, calculated from `model` via `ModelPricingRegistry`. */
  costUsd?: number;
}

export interface AiBudgetServiceOptions {
  defaultWindow?: BudgetWindow;
  defaultSoftLimitRatio?: number;
  onSoftLimitReached?: (event: BudgetSoftLimitEvent) => void | Promise<void>;
  keyPrefix?: string;
}

/**
 * Thrown when a tenant exceeds its configured AI cost or token budget (HTTP 429).
 */
export class AiBudgetExceededException extends HttpException {
  readonly tenantId: string;
  readonly window: BudgetWindow;
  readonly usage: BudgetUsageSummary;
  readonly limits: { maxCostUsd?: number; maxTokens?: number };

  constructor(
    tenantId: string,
    window: BudgetWindow,
    usage: BudgetUsageSummary,
    limits: { maxCostUsd?: number; maxTokens?: number },
    message?: string,
  ) {
    const resolvedMessage =
      message ??
      `AI budget exceeded for tenant "${tenantId}" (${window} window: $${usage.totalCostUsd.toFixed(6)}, ${usage.totalTokens} tokens)`;

    super(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        error: 'AiBudgetExceeded',
        message: resolvedMessage,
        tenantId,
        window,
        usage,
        limits,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
    this.name = 'AiBudgetExceededException';
    this.tenantId = tenantId;
    this.window = window;
    this.usage = usage;
    this.limits = limits;
  }
}

export const GUARDRAILS_STORE = 'AI_GUARDRAILS_STORE';
export const AI_BUDGET_OPTIONS = 'AI_BUDGET_OPTIONS';

const ALL_WINDOWS: readonly BudgetWindow[] = ['hourly', 'daily', 'monthly'];

function getWindowBucket(window: BudgetWindow, now = new Date()): {
  bucketId: string;
  windowStart: Date;
  ttlMs: number;
} {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const day = now.getUTCDate();
  const hour = now.getUTCHours();

  const pad = (n: number) => String(n).padStart(2, '0');

  if (window === 'hourly') {
    return {
      bucketId: `${year}-${pad(month + 1)}-${pad(day)}T${pad(hour)}`,
      windowStart: new Date(Date.UTC(year, month, day, hour, 0, 0, 0)),
      ttlMs: 2 * 60 * 60 * 1000, // 2 hours
    };
  }

  if (window === 'daily') {
    return {
      bucketId: `${year}-${pad(month + 1)}-${pad(day)}`,
      windowStart: new Date(Date.UTC(year, month, day, 0, 0, 0, 0)),
      ttlMs: 48 * 60 * 60 * 1000, // 48 hours
    };
  }

  return {
    bucketId: `${year}-${pad(month + 1)}`,
    windowStart: new Date(Date.UTC(year, month, 1, 0, 0, 0, 0)),
    ttlMs: 35 * 24 * 60 * 60 * 1000, // 35 days
  };
}

function roundUsd(value: number): number {
  return Math.round(value * 1e10) / 1e10;
}

@Injectable()
export class AiBudgetService {
  private readonly store: GuardrailsStore;
  private readonly pricingRegistry: ModelPricingRegistry;
  private readonly options: AiBudgetServiceOptions;
  private readonly prefix: string;

  constructor(
    @Optional() @Inject(GUARDRAILS_STORE) store?: GuardrailsStore,
    @Optional() @Inject(ModelPricingRegistry) pricingRegistry?: ModelPricingRegistry,
    @Optional() @Inject(AI_BUDGET_OPTIONS) options?: AiBudgetServiceOptions,
  ) {
    this.store = store ?? new InMemoryGuardrailsStore();
    this.pricingRegistry = pricingRegistry ?? new ModelPricingRegistry();
    this.options = options ?? {};
    this.prefix = this.options.keyPrefix ?? 'ai-budget';
  }

  private keysFor(tenantId: string, window: BudgetWindow, bucketId: string) {
    const base = `${this.prefix}:${tenantId}:${window}:${bucketId}`;
    return {
      input: `${base}:input`,
      output: `${base}:output`,
      cost: `${base}:cost`,
    };
  }

  /**
   * Check whether a tenant is within its configured cost/token budget.
   * Throws `AiBudgetExceededException` (HTTP 429) if a hard limit is reached or exceeded.
   * Fires `onSoftLimitReached` if usage crosses `softLimitRatio`.
   */
  async checkBudget(
    tenantId: string,
    options: BudgetCheckOptions = {},
  ): Promise<BudgetUsageSummary> {
    const window = options.window ?? this.options.defaultWindow ?? 'daily';
    const softLimitRatio = options.softLimitRatio ?? this.options.defaultSoftLimitRatio ?? 0.8;
    const usage = await this.getUsage(tenantId, window, options.maxCostUsd);

    const costExceeded =
      options.maxCostUsd !== undefined && usage.totalCostUsd >= options.maxCostUsd;
    const tokensExceeded =
      options.maxTokens !== undefined && usage.totalTokens >= options.maxTokens;

    if (costExceeded || tokensExceeded) {
      throw new AiBudgetExceededException(tenantId, window, usage, {
        maxCostUsd: options.maxCostUsd,
        maxTokens: options.maxTokens,
      });
    }

    const costRatio =
      options.maxCostUsd !== undefined && options.maxCostUsd > 0
        ? usage.totalCostUsd / options.maxCostUsd
        : 0;
    const tokenRatio =
      options.maxTokens !== undefined && options.maxTokens > 0
        ? usage.totalTokens / options.maxTokens
        : 0;
    const maxRatio = Math.max(costRatio, tokenRatio);

    if (maxRatio >= softLimitRatio && softLimitRatio > 0) {
      const cb = options.onSoftLimitReached ?? this.options.onSoftLimitReached;
      if (cb) {
        await cb({
          tenantId,
          window,
          usage,
          limits: {
            maxCostUsd: options.maxCostUsd,
            maxTokens: options.maxTokens,
          },
          ratio: Math.round(maxRatio * 10000) / 10000,
        });
      }
    }

    return usage;
  }

  /**
   * Record token usage and USD cost for a tenant across hourly, daily, and monthly windows.
   */
  async recordUsage(
    tenantId: string,
    input: RecordUsageInput,
  ): Promise<{ inputTokens: number; outputTokens: number; totalTokens: number; costUsd: number }> {
    const inputTokens = Math.max(0, input.inputTokens ?? 0);
    const outputTokens = Math.max(0, input.outputTokens ?? 0);
    const computedCost =
      input.costUsd !== undefined
        ? Math.max(0, input.costUsd)
        : input.model
          ? this.pricingRegistry.calculateCost(input.model, { inputTokens, outputTokens })
          : 0;
    const costUsd = roundUsd(computedCost);

    const now = new Date();
    await Promise.all(
      ALL_WINDOWS.map(async (win) => {
        const { bucketId, ttlMs } = getWindowBucket(win, now);
        const keys = this.keysFor(tenantId, win, bucketId);
        await Promise.all([
          inputTokens > 0 ? this.store.increment(keys.input, inputTokens, ttlMs) : Promise.resolve(0),
          outputTokens > 0 ? this.store.increment(keys.output, outputTokens, ttlMs) : Promise.resolve(0),
          costUsd > 0 ? this.store.increment(keys.cost, costUsd, ttlMs) : Promise.resolve(0),
        ]);
      }),
    );

    return {
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
      costUsd,
    };
  }

  /**
   * Retrieve aggregated token and USD cost usage for a tenant in the specified window.
   */
  async getUsage(
    tenantId: string,
    window: BudgetWindow = this.options.defaultWindow ?? 'daily',
    maxCostUsd?: number,
  ): Promise<BudgetUsageSummary> {
    const { bucketId, windowStart } = getWindowBucket(window);
    const keys = this.keysFor(tenantId, window, bucketId);

    const [inputRaw, outputRaw, costRaw] = await Promise.all([
      this.store.get<number>(keys.input),
      this.store.get<number>(keys.output),
      this.store.get<number>(keys.cost),
    ]);

    const inputTokens = typeof inputRaw === 'number' ? inputRaw : 0;
    const outputTokens = typeof outputRaw === 'number' ? outputRaw : 0;
    const totalCostUsd = roundUsd(typeof costRaw === 'number' ? costRaw : 0);
    const remainingUsd =
      maxCostUsd !== undefined ? roundUsd(Math.max(0, maxCostUsd - totalCostUsd)) : undefined;

    return {
      tenantId,
      window,
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
      totalCostUsd,
      remainingUsd,
      windowStart,
    };
  }

  /**
   * Reset all budget counters for a tenant in the current windows.
   */
  async resetTenant(tenantId: string): Promise<void> {
    const keys = await this.store.keys(`${this.prefix}:${tenantId}:*`);
    await Promise.all(keys.map((k) => this.store.delete(k)));
  }
}

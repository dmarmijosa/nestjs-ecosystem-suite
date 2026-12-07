import { describe, expect, it, vi } from 'vitest';
import {
  AiBudgetExceededException,
  AiBudgetService,
} from '../src/budget.js';
import { ModelPricingRegistry } from '../src/pricing.js';
import { InMemoryGuardrailsStore } from '../src/store.js';

describe('InMemoryGuardrailsStore', () => {
  it('supports get, set, increment, delete, glob keys, and TTL expiry', async () => {
    const store = new InMemoryGuardrailsStore();

    await store.set('user:1:name', 'Alice');
    await store.set('user:2:name', 'Bob');
    expect(await store.get('user:1:name')).toBe('Alice');
    expect(await store.keys('user:*:name')).toEqual(['user:1:name', 'user:2:name']);

    expect(await store.increment('counter', 5)).toBe(5);
    expect(await store.increment('counter', 3)).toBe(8);
    expect(await store.delete('user:2:name')).toBe(true);
    expect(await store.get('user:2:name')).toBeUndefined();

    // TTL expiration
    await store.set('ephemeral', 'temp', 25);
    expect(await store.get('ephemeral')).toBe('temp');
    await new Promise((r) => setTimeout(r, 40));
    expect(await store.get('ephemeral')).toBeUndefined();
  });
});

describe('ModelPricingRegistry', () => {
  it('calculates accurate USD costs for built-in OpenAI, Anthropic, and Gemini models', () => {
    const registry = new ModelPricingRegistry();

    // gpt-4o: $2.50 / 1M input, $10.00 / 1M output
    expect(
      registry.calculateCost('gpt-4o', { inputTokens: 1_000_000, outputTokens: 500_000 }),
    ).toBe(7.5);

    // Dated snapshot fallback
    expect(
      registry.calculateCost('gpt-4o-2024-11-20', { inputTokens: 100_000, outputTokens: 0 }),
    ).toBe(0.25);

    // Provider-prefixed fallback
    expect(
      registry.calculateCost('anthropic/claude-sonnet-4', {
        inputTokens: 1_000_000,
        outputTokens: 1_000_000,
      }),
    ).toBe(18);

    // Gemini 2.5 Flash
    expect(
      registry.calculateCost('gemini-2.5-flash', {
        inputTokens: 1_000_000,
        outputTokens: 1_000_000,
      }),
    ).toBe(0.75);
  });

  it('allows registering custom model pricing', () => {
    const registry = new ModelPricingRegistry();
    registry.registerModelPricing('my-finetuned-llama', {
      inputPer1M: 0.5,
      outputPer1M: 1.5,
    });

    expect(
      registry.calculateCost('my-finetuned-llama', {
        inputTokens: 200_000,
        outputTokens: 100_000,
      }),
    ).toBe(0.25);
  });
});

describe('AiBudgetService', () => {
  it('tracks usage per tenant across windows, triggers soft limit, and enforces hard limit (429)', async () => {
    const store = new InMemoryGuardrailsStore();
    const pricing = new ModelPricingRegistry();
    const budget = new AiBudgetService(store, pricing);
    const onSoftLimitReached = vi.fn();

    // Record $0.85 worth of usage for tenant-a
    await budget.recordUsage('tenant-a', {
      model: 'gpt-4o',
      inputTokens: 100_000, // $0.25
      outputTokens: 60_000, // $0.60
    });

    const usageA = await budget.getUsage('tenant-a', 'daily', 1.0);
    expect(usageA.inputTokens).toBe(100_000);
    expect(usageA.outputTokens).toBe(60_000);
    expect(usageA.totalTokens).toBe(160_000);
    expect(usageA.totalCostUsd).toBe(0.85);
    expect(usageA.remainingUsd).toBe(0.15);
    expect(usageA.windowStart).toBeInstanceOf(Date);

    // Soft limit at 80% should fire (85% >= 80%) without throwing
    await budget.checkBudget('tenant-a', {
      maxCostUsd: 1.0,
      window: 'daily',
      softLimitRatio: 0.8,
      onSoftLimitReached,
    });
    expect(onSoftLimitReached).toHaveBeenCalledTimes(1);
    expect(onSoftLimitReached.mock.calls[0]?.[0]?.ratio).toBe(0.85);

    // Tenant B is completely isolated
    const usageB = await budget.getUsage('tenant-b', 'daily', 1.0);
    expect(usageB.totalCostUsd).toBe(0);
    expect(usageB.remainingUsd).toBe(1.0);

    // Push tenant-a over $1.00 hard limit
    await budget.recordUsage('tenant-a', {
      model: 'gpt-4o',
      inputTokens: 100_000, // +$0.25 -> total $1.10
      outputTokens: 0,
    });

    await expect(
      budget.checkBudget('tenant-a', { maxCostUsd: 1.0, window: 'daily' }),
    ).rejects.toThrow(AiBudgetExceededException);

    try {
      await budget.checkBudget('tenant-a', { maxCostUsd: 1.0, window: 'daily' });
    } catch (err) {
      expect(err).toBeInstanceOf(AiBudgetExceededException);
      expect((err as AiBudgetExceededException).getStatus()).toBe(429);
    }

    // Monthly & hourly windows also reflect recorded usage
    expect((await budget.getUsage('tenant-a', 'hourly')).totalCostUsd).toBe(1.1);
    expect((await budget.getUsage('tenant-a', 'monthly')).totalCostUsd).toBe(1.1);
  });

  it('enforces maxTokens hard limit', async () => {
    const budget = new AiBudgetService(new InMemoryGuardrailsStore(), new ModelPricingRegistry());
    await budget.recordUsage('tenant-tok', { inputTokens: 600, outputTokens: 500 });

    await expect(
      budget.checkBudget('tenant-tok', { maxTokens: 1000, window: 'hourly' }),
    ).rejects.toThrow(AiBudgetExceededException);
  });
});

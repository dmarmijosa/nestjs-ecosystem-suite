import { describe, expect, it } from 'vitest';
import {
  cosineSimilarity,
  LocalNgramEmbedder,
  SemanticCacheService,
  type EmbeddingProvider,
} from '../src/semantic-cache.js';
import { InMemoryGuardrailsStore } from '../src/store.js';

describe('LocalNgramEmbedder & cosineSimilarity', () => {
  const embedder = new LocalNgramEmbedder();

  it('produces high similarity for paraphrased prompts and low similarity for unrelated prompts', () => {
    const v1 = embedder.embed('What is the capital of France?');
    const v2 = embedder.embed('Tell me the capital city of France');
    const v3 = embedder.embed('How do I configure Kubernetes ingress TLS certificates?');

    const simRelated = cosineSimilarity(v1, v2);
    const simUnrelated = cosineSimilarity(v1, v3);

    expect(simRelated).toBeGreaterThan(0.75);
    expect(simUnrelated).toBeLessThan(0.25);
  });
});

describe('SemanticCacheService', () => {
  it('returns exact hit, paraphrased semantic hit, and miss with accurate stats', async () => {
    const cache = new SemanticCacheService(new InMemoryGuardrailsStore());

    await cache.set('What is the capital of France?', { answer: 'Paris' }, { tenantId: 'acme' });

    // Exact match (case & punctuation normalized)
    const exact = await cache.get<{ answer: string }>('what is the capital of france', {
      tenantId: 'acme',
    });
    expect(exact.hit).toBe(true);
    expect(exact.matchType).toBe('exact');
    expect(exact.similarity).toBe(1);
    expect(exact.value).toEqual({ answer: 'Paris' });

    // Paraphrased semantic match
    const semantic = await cache.get<{ answer: string }>(
      'Please tell me the capital of France',
      { tenantId: 'acme', minSimilarity: 0.75 },
    );
    expect(semantic.hit).toBe(true);
    expect(semantic.matchType).toBe('semantic');
    expect(semantic.similarity).toBeGreaterThanOrEqual(0.75);
    expect(semantic.value).toEqual({ answer: 'Paris' });

    // Unrelated query miss
    const miss = await cache.get<{ answer: string }>('Explain quantum entanglement in detail', {
      tenantId: 'acme',
    });
    expect(miss.hit).toBe(false);
    expect(miss.matchType).toBe('miss');

    const stats = cache.getStats();
    expect(stats.exactHits).toBe(1);
    expect(stats.semanticHits).toBe(1);
    expect(stats.misses).toBe(1);
    expect(stats.hits).toBe(2);
    expect(stats.sets).toBe(1);
    expect(stats.hitRate).toBeCloseTo(2 / 3, 3);
  });

  it('enforces strict tenant and namespace isolation', async () => {
    const cache = new SemanticCacheService(new InMemoryGuardrailsStore());

    await cache.set('Reset my billing password', { answer: 'Tenant A instructions' }, {
      tenantId: 'tenant-a',
      namespace: 'support',
    });

    const otherTenant = await cache.get('Reset my billing password', {
      tenantId: 'tenant-b',
      namespace: 'support',
    });
    expect(otherTenant.hit).toBe(false);

    const otherNamespace = await cache.get('Reset my billing password', {
      tenantId: 'tenant-a',
      namespace: 'sales',
    });
    expect(otherNamespace.hit).toBe(false);
  });

  it('expires cached entries after TTL', async () => {
    const cache = new SemanticCacheService(new InMemoryGuardrailsStore());

    await cache.set('Short lived question', { answer: '42' }, { ttlMs: 30 });
    expect((await cache.get('Short lived question')).hit).toBe(true);

    await new Promise((r) => setTimeout(r, 45));
    expect((await cache.get('Short lived question')).hit).toBe(false);
  });

  it('supports custom pluggable EmbeddingProvider', async () => {
    const customEmbedder: EmbeddingProvider = {
      async embed(text: string): Promise<number[]> {
        if (text.includes('weather') || text.includes('forecast')) return [1, 0, 0];
        return [0, 1, 0];
      },
    };

    const cache = new SemanticCacheService(new InMemoryGuardrailsStore(), customEmbedder);
    await cache.set('weather in Madrid', { tempC: 22 });

    const hit = await cache.get<{ tempC: number }>('tomorrow forecast', { minSimilarity: 0.95 });
    expect(hit.hit).toBe(true);
    expect(hit.matchType).toBe('semantic');
    expect(hit.value).toEqual({ tempC: 22 });
  });
});

import { createHash } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { GUARDRAILS_STORE } from './budget.js';
import { InMemoryGuardrailsStore, type GuardrailsStore } from './store.js';

/**
 * Pluggable embedding provider interface.
 * Implement with OpenAI, Bedrock, Gemini, or local ONNX embeddings for production scale,
 * or use the built-in zero-dependency `LocalNgramEmbedder`.
 */
export interface EmbeddingProvider {
  embed(text: string): Promise<number[]> | number[];
}

export interface SemanticCacheGetOptions {
  tenantId?: string;
  namespace?: string;
  /** Minimum cosine similarity in [0, 1] required for a semantic cache hit. Defaults to `0.85`. */
  minSimilarity?: number;
}

export interface SemanticCacheSetOptions {
  tenantId?: string;
  namespace?: string;
  /** Time-to-live in milliseconds. Defaults to `300_000` (5 minutes). */
  ttlMs?: number;
}

export interface SemanticCacheResult<T = unknown> {
  hit: boolean;
  matchType: 'exact' | 'semantic' | 'miss';
  similarity: number;
  value?: T;
  matchedPrompt?: string;
}

export interface SemanticCacheStats {
  hits: number;
  exactHits: number;
  semanticHits: number;
  misses: number;
  sets: number;
  hitRate: number;
}

export interface SemanticCacheServiceOptions {
  defaultTtlMs?: number;
  defaultMinSimilarity?: number;
  keyPrefix?: string;
}

interface StoredCacheEntry<T = unknown> {
  prompt: string;
  normalizedPrompt: string;
  vector: number[];
  value: T;
  createdAt: number;
}

export const EMBEDDING_PROVIDER = 'AI_GUARDRAILS_EMBEDDING_PROVIDER';
export const SEMANTIC_CACHE_OPTIONS = 'AI_GUARDRAILS_SEMANTIC_CACHE_OPTIONS';

/**
 * Compute cosine similarity between two numeric vectors.
 * Returns a value in [-1, 1] (or 0 if either vector has zero magnitude).
 */
export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;

  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < len; i++) {
    const va = a[i]!;
    const vb = b[i]!;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }

  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

const STOPWORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'of', 'in', 'to', 'for', 'with', 'on', 'at', 'by', 'from', 'as',
  'what', 'which', 'who', 'whom', 'how', 'when', 'where', 'why',
  'please', 'tell', 'me', 'can', 'you', 'could', 'would', 'give', 'explain',
  'do', 'does', 'did', 'i', 'my', 'your', 'it', 'this', 'that', 'these', 'those',
  'and', 'or', 'but', 'if', 'about',
  'el', 'la', 'los', 'las', 'un', 'una', 'de', 'del', 'en', 'y', 'o', 'por', 'para', 'que', 'es', 'son',
]);

function fnv1aHash(str: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function normalizePrompt(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Zero-dependency deterministic text embedder using weighted word unigrams,
 * word prefixes, and character 3-grams hashed into a fixed-dimension L2-normalized vector.
 * Works completely offline with no external API calls.
 */
export class LocalNgramEmbedder implements EmbeddingProvider {
  private readonly dimensions: number;

  constructor(dimensions = 256) {
    this.dimensions = dimensions;
  }

  embed(text: string): number[] {
    const vector = new Array<number>(this.dimensions).fill(0);
    const normalized = normalizePrompt(text);
    if (!normalized) return vector;

    const rawTokens = normalized.split(' ').filter(Boolean);
    const contentTokens = rawTokens.filter((t) => !STOPWORDS.has(t));
    const tokens = contentTokens.length > 0 ? contentTokens : rawTokens;

    const addFeature = (feature: string, weight: number) => {
      const idx = fnv1aHash(feature) % this.dimensions;
      vector[idx] = (vector[idx] ?? 0) + weight;
    };

    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]!;
      // Exact content word unigram
      addFeature(`w:${token}`, 2.5);

      // Mild stem/prefix for morphological variants (e.g. "configure" / "configuring")
      if (token.length >= 5) {
        addFeature(`p:${token.slice(0, 5)}`, 1.0);
      }

      // Word bigrams
      if (i + 1 < tokens.length) {
        addFeature(`b:${token}_${tokens[i + 1]}`, 1.2);
      }

      // Character 3-grams within each content word
      const padded = `_${token}_`;
      for (let j = 0; j <= padded.length - 3; j++) {
        addFeature(`c:${padded.slice(j, j + 3)}`, 0.5);
      }
    }

    // L2 normalize
    let normSq = 0;
    for (let i = 0; i < this.dimensions; i++) {
      normSq += vector[i]! * vector[i]!;
    }
    const norm = Math.sqrt(normSq);
    if (norm > 0) {
      for (let i = 0; i < this.dimensions; i++) {
        vector[i] = vector[i]! / norm;
      }
    }

    return vector;
  }
}

function hashKey(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 32);
}

@Injectable()
export class SemanticCacheService {
  private readonly store: GuardrailsStore;
  private readonly embedder: EmbeddingProvider;
  private readonly defaultTtlMs: number;
  private readonly defaultMinSimilarity: number;
  private readonly prefix: string;

  private exactHits = 0;
  private semanticHits = 0;
  private misses = 0;
  private sets = 0;

  constructor(
    @Optional() @Inject(GUARDRAILS_STORE) store?: GuardrailsStore,
    @Optional() @Inject(EMBEDDING_PROVIDER) embedder?: EmbeddingProvider,
    @Optional() @Inject(SEMANTIC_CACHE_OPTIONS) options?: SemanticCacheServiceOptions,
  ) {
    this.store = store ?? new InMemoryGuardrailsStore();
    this.embedder = embedder ?? new LocalNgramEmbedder();
    this.defaultTtlMs = options?.defaultTtlMs ?? 5 * 60 * 1000;
    this.defaultMinSimilarity = options?.defaultMinSimilarity ?? 0.85;
    this.prefix = options?.keyPrefix ?? 'ai-semcache';
  }

  private scopePrefix(tenantId?: string, namespace?: string): string {
    const tenant = tenantId?.trim() || '__global__';
    const ns = namespace?.trim() || 'default';
    return `${this.prefix}:${tenant}:${ns}`;
  }

  /**
   * Look up a cached response for `prompt` using an exact-match fast path
   * followed by cosine similarity search within the tenant & namespace scope.
   */
  async get<T = unknown>(
    prompt: string,
    options: SemanticCacheGetOptions = {},
  ): Promise<SemanticCacheResult<T>> {
    const normalized = normalizePrompt(prompt);
    if (!normalized) {
      this.misses++;
      return { hit: false, matchType: 'miss', similarity: 0 };
    }

    const scope = this.scopePrefix(options.tenantId, options.namespace);
    const entryKey = `${scope}:${hashKey(normalized)}`;

    // 1. Exact-match fast path
    const exactEntry = await this.store.get<StoredCacheEntry<T>>(entryKey);
    if (exactEntry !== undefined) {
      this.exactHits++;
      return {
        hit: true,
        matchType: 'exact',
        similarity: 1,
        value: exactEntry.value,
        matchedPrompt: exactEntry.prompt,
      };
    }

    // 2. Semantic similarity search across tenant + namespace entries
    const minSimilarity = options.minSimilarity ?? this.defaultMinSimilarity;
    const candidateKeys = await this.store.keys(`${scope}:*`);
    if (candidateKeys.length === 0) {
      this.misses++;
      return { hit: false, matchType: 'miss', similarity: 0 };
    }

    const queryVector = await this.embedder.embed(prompt);
    let bestSimilarity = 0;
    let bestEntry: StoredCacheEntry<T> | undefined;

    for (const key of candidateKeys) {
      const entry = await this.store.get<StoredCacheEntry<T>>(key);
      if (!entry || !Array.isArray(entry.vector)) continue;

      const sim = cosineSimilarity(queryVector, entry.vector);
      if (sim > bestSimilarity) {
        bestSimilarity = sim;
        bestEntry = entry;
      }
    }

    const roundedSim = Math.round(bestSimilarity * 10000) / 10000;
    if (bestEntry && bestSimilarity >= minSimilarity) {
      this.semanticHits++;
      return {
        hit: true,
        matchType: 'semantic',
        similarity: roundedSim,
        value: bestEntry.value,
        matchedPrompt: bestEntry.prompt,
      };
    }

    this.misses++;
    return {
      hit: false,
      matchType: 'miss',
      similarity: roundedSim,
    };
  }

  /**
   * Store a prompt/response pair in the semantic cache with tenant & namespace isolation.
   */
  async set<T = unknown>(
    prompt: string,
    response: T,
    options: SemanticCacheSetOptions = {},
  ): Promise<void> {
    const normalized = normalizePrompt(prompt);
    if (!normalized) return;

    const scope = this.scopePrefix(options.tenantId, options.namespace);
    const entryKey = `${scope}:${hashKey(normalized)}`;
    const vector = await this.embedder.embed(prompt);
    const ttlMs = options.ttlMs ?? this.defaultTtlMs;

    const entry: StoredCacheEntry<T> = {
      prompt,
      normalizedPrompt: normalized,
      vector,
      value: response,
      createdAt: Date.now(),
    };

    await this.store.set(entryKey, entry, ttlMs);
    this.sets++;
  }

  /**
   * Invalidate cached entries for a given tenant and/or namespace.
   */
  async invalidate(options: { tenantId?: string; namespace?: string } = {}): Promise<number> {
    const tenant = options.tenantId?.trim() || '*';
    const ns = options.namespace?.trim() || '*';
    const keys = await this.store.keys(`${this.prefix}:${tenant}:${ns}:*`);
    await Promise.all(keys.map((k) => this.store.delete(k)));
    return keys.length;
  }

  /**
   * Return cache hit/miss metrics.
   */
  getStats(): SemanticCacheStats {
    const hits = this.exactHits + this.semanticHits;
    const total = hits + this.misses;
    return {
      hits,
      exactHits: this.exactHits,
      semanticHits: this.semanticHits,
      misses: this.misses,
      sets: this.sets,
      hitRate: total > 0 ? Math.round((hits / total) * 10000) / 10000 : 0,
    };
  }

  /** Reset in-memory hit/miss counters. */
  resetStats(): void {
    this.exactHits = 0;
    this.semanticHits = 0;
    this.misses = 0;
    this.sets = 0;
  }
}

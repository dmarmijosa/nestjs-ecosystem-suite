import { Injectable } from '@nestjs/common';

/**
 * Pluggable async key-value store interface for AI Guardrails state
 * (budgets, semantic cache entries, rate/usage windows).
 *
 * Implement this interface to back guardrails with Redis, PostgreSQL, DynamoDB, etc.
 */
export interface GuardrailsStore {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set<T = unknown>(key: string, value: T, ttlMs?: number): Promise<void>;
  increment(key: string, delta?: number, ttlMs?: number): Promise<number>;
  delete(key: string): Promise<boolean>;
  keys(pattern?: string): Promise<string[]>;
}

interface InMemoryEntry {
  value: unknown;
  expiresAt?: number;
}

function globToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`);
}

/**
 * Zero-dependency in-memory GuardrailsStore with per-key TTL expiration.
 * Ideal for local development, tests, and single-instance deployments.
 */
@Injectable()
export class InMemoryGuardrailsStore implements GuardrailsStore {
  private readonly store = new Map<string, InMemoryEntry>();

  private isExpired(entry: InMemoryEntry, now: number): boolean {
    return entry.expiresAt !== undefined && now >= entry.expiresAt;
  }

  private readValid(key: string, now = Date.now()): InMemoryEntry | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (this.isExpired(entry, now)) {
      this.store.delete(key);
      return undefined;
    }
    return entry;
  }

  async get<T = unknown>(key: string): Promise<T | undefined> {
    const entry = this.readValid(key);
    return entry ? (entry.value as T) : undefined;
  }

  async set<T = unknown>(key: string, value: T, ttlMs?: number): Promise<void> {
    if (ttlMs !== undefined && ttlMs <= 0) {
      this.store.delete(key);
      return;
    }
    const expiresAt = ttlMs !== undefined ? Date.now() + ttlMs : undefined;
    this.store.set(key, { value, expiresAt });
  }

  async increment(key: string, delta = 1, ttlMs?: number): Promise<number> {
    const now = Date.now();
    const existing = this.readValid(key, now);
    const currentVal = typeof existing?.value === 'number' ? existing.value : 0;
    const nextVal = currentVal + delta;

    // Preserve existing window expiration if already set, otherwise apply ttlMs.
    const expiresAt =
      existing?.expiresAt !== undefined
        ? existing.expiresAt
        : ttlMs !== undefined && ttlMs > 0
          ? now + ttlMs
          : undefined;

    this.store.set(key, { value: nextVal, expiresAt });
    return nextVal;
  }

  async delete(key: string): Promise<boolean> {
    return this.store.delete(key);
  }

  async keys(pattern?: string): Promise<string[]> {
    const now = Date.now();
    const matcher = pattern ? globToRegExp(pattern) : undefined;
    const result: string[] = [];

    for (const [key, entry] of this.store.entries()) {
      if (this.isExpired(entry, now)) {
        this.store.delete(key);
        continue;
      }
      if (!matcher || matcher.test(key)) {
        result.push(key);
      }
    }

    return result;
  }

  /** Remove all entries from memory. */
  clear(): void {
    this.store.clear();
  }

  /** Number of non-expired keys currently stored. */
  get size(): number {
    const now = Date.now();
    for (const [key, entry] of this.store.entries()) {
      if (this.isExpired(entry, now)) {
        this.store.delete(key);
      }
    }
    return this.store.size;
  }
}

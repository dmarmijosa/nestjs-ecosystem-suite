import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import * as v from 'valibot';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import {
  defineContract,
  defineRoute,
  formatStandardIssues,
  isRouteDefinition,
  validateStandardSchema,
  type InferContract,
  type InferRouteClientInput,
  type InferRouteInput,
  type InferRouteOutput,
} from '../src/contract.js';

describe('Contract layer', () => {
  it('defines flat and nested routes with defineRoute and defineContract', () => {
    const healthRoute = defineRoute({
      method: 'GET',
      path: '/health',
      summary: 'Health check',
      tags: ['system'],
      response: z.object({ ok: z.boolean() }),
    });

    const contract = defineContract({
      health: healthRoute,
      users: {
        get: defineRoute({
          method: 'GET',
          path: '/users/:id',
          params: z.object({ id: z.string().min(1) }),
          query: z.object({ verbose: z.coerce.boolean().default(false) }),
          response: z.object({ id: z.string(), name: z.string() }),
        }),
        create: defineRoute({
          method: 'POST',
          path: '/users',
          body: v.object({
            name: v.pipe(v.string(), v.minLength(2)),
            age: v.number(),
          }),
          response: v.object({ id: v.string(), name: v.string(), age: v.number() }),
        }),
      },
    });

    expect(isRouteDefinition(contract.health)).toBe(true);
    expect(isRouteDefinition(contract.users)).toBe(false);
    expect(isRouteDefinition(contract.users.get)).toBe(true);
    expect(isRouteDefinition(null)).toBe(false);
    expect(isRouteDefinition({ method: 'GET', path: '/fake' })).toBe(false);
    expect(Object.isFrozen(contract.health)).toBe(true);

    // Compile-time type inference assertions
    expectTypeOf<InferRouteOutput<typeof contract.health>>().toEqualTypeOf<{ ok: boolean }>();
    expectTypeOf<InferRouteInput<typeof contract.users.get>>().toEqualTypeOf<{
      params: { id: string };
      query: { verbose: boolean };
    }>();
    expectTypeOf<InferRouteClientInput<typeof contract.users.create>>().toEqualTypeOf<{
      body: { name: string; age: number };
    }>();
    expectTypeOf<InferContract<typeof contract>['users']['create']['output']>().toEqualTypeOf<{
      id: string;
      name: string;
      age: number;
    }>();
  });

  it('infers void output when response schema is omitted', () => {
    const delRoute = defineRoute({
      method: 'DELETE',
      path: '/items/:id',
      params: z.object({ id: z.string() }),
    });

    expectTypeOf<InferRouteOutput<typeof delRoute>>().toEqualTypeOf<void>();
  });

  it('validates Zod v4 schemas via validateStandardSchema', async () => {
    const schema = z.object({
      page: z.coerce.number().int().min(1).default(1),
      email: z.email(),
    });

    const ok = await validateStandardSchema(schema, { page: '3', email: 'ada@example.com' });
    expect(ok).toEqual({
      success: true,
      data: { page: 3, email: 'ada@example.com' },
    });

    const bad = await validateStandardSchema(schema, { page: '0', email: 'not-an-email' });
    expect(bad.success).toBe(false);
    if (!bad.success) {
      expect(bad.issues.length).toBeGreaterThanOrEqual(2);
      const formatted = formatStandardIssues(bad.issues);
      expect(formatted.some((i) => i.path?.includes('email'))).toBe(true);
    }
  });

  it('validates Valibot schemas via validateStandardSchema', async () => {
    const schema = v.object({
      name: v.pipe(v.string(), v.minLength(3)),
      role: v.optional(v.picklist(['admin', 'user']), 'user'),
    });

    const ok = await validateStandardSchema(schema, { name: 'Grace' });
    expect(ok).toEqual({
      success: true,
      data: { name: 'Grace', role: 'user' },
    });

    const bad = await validateStandardSchema(schema, { name: 'Al', role: 'invalid' });
    expect(bad.success).toBe(false);
    if (!bad.success) {
      const formatted = formatStandardIssues(bad.issues);
      expect(formatted.length).toBeGreaterThanOrEqual(2);
      expect(formatted[0]?.path).toEqual(['name']);
    }
  });

  it('supports async Standard Schema validators', async () => {
    const asyncSchema: StandardSchemaV1<string, string> = {
      '~standard': {
        version: 1,
        vendor: 'custom-async',
        validate: async (value) => {
          await new Promise((r) => setTimeout(r, 5));
          if (typeof value === 'string' && value.startsWith('ok_')) {
            return { value: value.toUpperCase() };
          }
          return {
            issues: [{ message: 'Must start with ok_', path: ['code'] }],
          };
        },
      },
    };

    const ok = await validateStandardSchema(asyncSchema, 'ok_123');
    expect(ok).toEqual({ success: true, data: 'OK_123' });

    const bad = await validateStandardSchema(asyncSchema, 'nope');
    expect(bad.success).toBe(false);
    if (!bad.success) {
      expect(formatStandardIssues(bad.issues)).toEqual([
        { message: 'Must start with ok_', path: ['code'] },
      ]);
    }
  });
});

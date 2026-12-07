import type { StandardJSONSchemaV1 } from '@standard-schema/spec';
import * as v from 'valibot';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  clearRegisteredSchemas,
  getOpenApiMeta,
  isPlainJsonSchema,
  isStandardJsonSchema,
  isStandardSchema,
  registerSchema,
  SchemaRegistry,
  toOpenApiSchema,
  UnsupportedSchemaError,
  withOpenApiMeta,
} from '../src/index.js';

describe('schema-converter', () => {
  afterEach(() => {
    clearRegisteredSchemas();
  });

  it('identifies StandardJSONSchemaV1, StandardSchemaV1, and plain JSON Schema', () => {
    const zodSchema = z.string();
    const valibotSchema = v.string();
    const plainSchema = { type: 'string' };

    expect(isStandardJsonSchema(zodSchema)).toBe(true);
    expect(isStandardSchema(zodSchema)).toBe(true);
    expect(isPlainJsonSchema(zodSchema)).toBe(false);

    expect(isStandardJsonSchema(valibotSchema)).toBe(false);
    expect(isStandardSchema(valibotSchema)).toBe(true);
    expect(isPlainJsonSchema(valibotSchema)).toBe(false);

    expect(isStandardJsonSchema(plainSchema)).toBe(false);
    expect(isStandardSchema(plainSchema)).toBe(false);
    expect(isPlainJsonSchema(plainSchema)).toBe(true);
  });

  it('converts Zod v4 primitives, objects, arrays, and unions to OpenAPI 3.1 JSON Schema', () => {
    const UserSchema = z.object({
      id: z.string().uuid(),
      email: z.string().email(),
      age: z.number().int().min(0).optional(),
      role: z.enum(['admin', 'member']),
      tags: z.array(z.string()),
      status: z.union([z.literal('active'), z.literal('suspended')]),
    });

    const jsonSchema = toOpenApiSchema(UserSchema);

    expect(jsonSchema['$schema']).toBeUndefined();
    expect(jsonSchema['type']).toBe('object');
    expect(jsonSchema['required']).toEqual(
      expect.arrayContaining(['id', 'email', 'role', 'tags', 'status']),
    );
    expect(jsonSchema['required']).not.toContain('age');

    const props = jsonSchema['properties'] as Record<string, Record<string, unknown>>;
    expect(props['id']?.['type']).toBe('string');
    expect(props['email']?.['type']).toBe('string');
    expect(props['age']?.['type']).toBe('integer');
    expect(props['role']?.['enum']).toEqual(['admin', 'member']);
    expect(props['tags']?.['type']).toBe('array');
    expect(props['status']?.['anyOf']).toBeDefined();
  });

  it('preserves $schema when stripDollarSchema is false', () => {
    const schema = toOpenApiSchema(z.string(), { stripDollarSchema: false });
    expect(schema['$schema']).toBe('https://json-schema.org/draft/2020-12/schema');
  });

  it('supports io: "input" vs io: "output"', () => {
    const SchemaWithDefault = z.object({
      limit: z.number().default(20),
    });

    const inputSchema = toOpenApiSchema(SchemaWithDefault, { io: 'input' });
    const outputSchema = toOpenApiSchema(SchemaWithDefault, { io: 'output' });

    expect(inputSchema['required']).toBeUndefined();
    expect(outputSchema['required']).toEqual(['limit']);
  });

  it('attaches OpenAPI metadata via withOpenApiMeta and emits $ref via SchemaRegistry', () => {
    const ItemSchema = withOpenApiMeta(
      z.object({
        id: z.string(),
        title: z.string(),
      }),
      {
        id: 'Item',
        description: 'A catalog item',
        example: { id: 'item_1', title: 'Widget' },
      },
    );

    expect(getOpenApiMeta(ItemSchema)).toMatchObject({
      id: 'Item',
      description: 'A catalog item',
    });

    const registry = new SchemaRegistry();
    const ref = toOpenApiSchema(ItemSchema, { registry });

    expect(ref).toEqual({ $ref: '#/components/schemas/Item' });

    const components = registry.toComponentsSchemas();
    expect(components['Item']).toMatchObject({
      type: 'object',
      description: 'A catalog item',
      example: { id: 'item_1', title: 'Widget' },
    });
  });

  it('supports registerSchema() helper for named $ref schemas', () => {
    const ErrorSchema = registerSchema(
      'ApiError',
      z.object({
        statusCode: z.number(),
        message: z.string(),
      }),
    );

    const registry = new SchemaRegistry();
    const ref = toOpenApiSchema(ErrorSchema, { registry });
    expect(ref).toEqual({ $ref: '#/components/schemas/ApiError' });
    expect(registry.has('ApiError')).toBe(true);
  });

  it('handles custom StandardJSONSchemaV1 and falls back from draft-2020-12 to draft-07', () => {
    const customSchema: StandardJSONSchemaV1 = {
      '~standard': {
        version: 1,
        vendor: 'custom-lib',
        jsonSchema: {
          input({ target }) {
            if (target === 'draft-2020-12') {
              throw new Error('draft-2020-12 not supported');
            }
            return {
              $schema: 'http://json-schema.org/draft-07/schema#',
              type: 'object',
              properties: { ok: { type: 'boolean' } },
              required: ['ok'],
            };
          },
          output() {
            return { type: 'object' };
          },
        },
      },
    };

    const result = toOpenApiSchema(customSchema);
    expect(result).toEqual({
      type: 'object',
      properties: { ok: { type: 'boolean' } },
      required: ['ok'],
    });
  });

  it('supports plain JSON Schema objects without mutating the original', () => {
    const original = {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: { name: { type: 'string' } },
    };

    const result = toOpenApiSchema(original);
    expect(result['$schema']).toBeUndefined();
    expect(original.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
  });

  it('handles Valibot (StandardSchemaV1 without jsonSchema) via strict error, fallback, or custom converter', () => {
    const valibotSchema = v.object({
      id: v.string(),
      active: v.boolean(),
    });

    // Strict mode throws descriptive UnsupportedSchemaError
    expect(() => toOpenApiSchema(valibotSchema)).toThrow(UnsupportedSchemaError);
    try {
      toOpenApiSchema(valibotSchema);
    } catch (err) {
      expect(err).toBeInstanceOf(UnsupportedSchemaError);
      expect((err as UnsupportedSchemaError).vendor).toBe('valibot');
      expect((err as Error).message).toContain('valibot');
    }

    // Non-strict mode gracefully falls back to {}
    expect(toOpenApiSchema(valibotSchema, { strict: false })).toEqual({});

    // Custom fallbackConverter works seamlessly
    const converted = toOpenApiSchema(valibotSchema, {
      fallbackConverter: (schema) => {
        if (schema['~standard'].vendor === 'valibot') {
          return {
            type: 'object',
            properties: { id: { type: 'string' }, active: { type: 'boolean' } },
            required: ['id', 'active'],
          };
        }
        return undefined;
      },
    });
    expect(converted).toEqual({
      type: 'object',
      properties: { id: { type: 'string' }, active: { type: 'boolean' } },
      required: ['id', 'active'],
    });
  });
});

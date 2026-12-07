import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  createNestClient,
  defineContract,
  defineRoute,
  RpcClientError,
} from '../src/client-entry.js';

const testContract = defineContract({
  ping: defineRoute({
    method: 'GET',
    path: '/ping',
    response: z.string(),
  }),
  users: {
    list: defineRoute({
      method: 'GET',
      path: '/users',
      query: z.object({
        page: z.number().optional(),
        tags: z.array(z.string()).optional(),
        search: z.string().optional(),
      }),
      response: z.array(z.object({ id: z.string() })),
    }),
    get: defineRoute({
      method: 'GET',
      path: '/users/:id/posts/:postId',
      params: z.object({ id: z.string(), postId: z.string() }),
      response: z.object({ id: z.string(), postId: z.string() }),
    }),
    create: defineRoute({
      method: 'POST',
      path: '/users',
      body: z.object({ name: z.string() }),
      response: z.object({ id: z.string(), name: z.string() }),
    }),
    remove: defineRoute({
      method: 'DELETE',
      path: '/users/:id',
      params: z.object({ id: z.string() }),
    }),
  },
});

describe('createNestClient', () => {
  it('interpolates path params with URI encoding and preserves baseUrl subpath', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ id: 'a/b', postId: '99' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const client = createNestClient(testContract, {
      baseUrl: 'https://api.example.com/v1/',
      fetch: mockFetch,
    });

    const res = await client.users.get({ params: { id: 'a/b', postId: '99' } });
    expect(res).toEqual({ id: 'a/b', postId: '99' });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0]!;
    expect(url).toBe('https://api.example.com/v1/users/a%2Fb/posts/99');
    expect(init?.method).toBe('GET');
  });

  it('supports single-object { contract, baseUrl } overload', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('pong', {
        status: 200,
        headers: { 'content-type': 'text/plain' },
      }),
    );

    const client = createNestClient({
      contract: testContract,
      baseUrl: 'https://api.example.com',
      fetch: mockFetch,
    });

    const res = await client.ping();
    expect(res).toBe('pong');
  });

  it('serializes query params including arrays and skips undefined values', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify([{ id: '1' }]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const client = createNestClient(testContract, {
      baseUrl: 'https://api.example.com',
      fetch: mockFetch,
    });

    await client.users.list({
      query: { page: 2, tags: ['ts', 'nestjs'], search: undefined },
    });

    const [url] = mockFetch.mock.calls[0]!;
    expect(url).toBe('https://api.example.com/users?page=2&tags=ts&tags=nestjs');
  });

  it('throws clear error when required path param is missing at runtime', async () => {
    const mockFetch = vi.fn<typeof fetch>();
    const client = createNestClient(testContract, {
      baseUrl: 'https://api.example.com',
      fetch: mockFetch,
    });

    await expect(
      // @ts-expect-error testing runtime guard for missing param
      client.users.get({ params: { id: '1' } }),
    ).rejects.toThrow('Missing required path parameter ":postId"');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('merges async default headers with per-call headers and invokes hooks', async () => {
    const onRequest = vi.fn();
    const onResponse = vi.fn();
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ id: '1', name: 'Ada' }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const client = createNestClient(testContract, {
      baseUrl: 'https://api.example.com',
      headers: async () => ({
        Authorization: 'Bearer token-123',
        'X-Custom': 'default',
      }),
      onRequest,
      onResponse,
      fetch: mockFetch,
    });

    const created = await client.users.create({
      body: { name: 'Ada' },
      headers: { 'X-Custom': 'override' },
    });

    expect(created).toEqual({ id: '1', name: 'Ada' });
    expect(onRequest).toHaveBeenCalledTimes(1);
    expect(onResponse).toHaveBeenCalledTimes(1);

    const [, init] = mockFetch.mock.calls[0]!;
    const sentHeaders = init?.headers as Headers;
    expect(sentHeaders.get('authorization')).toBe('Bearer token-123');
    expect(sentHeaders.get('x-custom')).toBe('override');
    expect(sentHeaders.get('content-type')).toBe('application/json');
    expect(init?.body).toBe(JSON.stringify({ name: 'Ada' }));
  });

  it('handles 204 No Content responses cleanly', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(null, { status: 204 }),
    );

    const client = createNestClient(testContract, {
      baseUrl: 'https://api.example.com',
      fetch: mockFetch,
    });

    const res = await client.users.remove({ params: { id: '42' } });
    expect(res).toBeUndefined();
  });

  it('throws typed RpcClientError on non-2xx responses', async () => {
    const errorPayload = {
      statusCode: 400,
      error: 'RpcValidationError',
      target: 'body',
      issues: [{ message: 'Required', path: ['name'] }],
    };

    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(errorPayload), {
        status: 400,
        statusText: 'Bad Request',
        headers: { 'content-type': 'application/json' },
      }),
    );

    const client = createNestClient(testContract, {
      baseUrl: 'https://api.example.com',
      fetch: mockFetch,
    });

    try {
      await client.users.create({ body: { name: '' } });
      expect.unreachable('Should have thrown RpcClientError');
    } catch (err) {
      expect(err).toBeInstanceOf(RpcClientError);
      const rpcErr = err as RpcClientError;
      expect(rpcErr.status).toBe(400);
      expect(rpcErr.statusText).toBe('Bad Request');
      expect(rpcErr.method).toBe('POST');
      expect(rpcErr.url).toBe('https://api.example.com/users');
      expect(rpcErr.body).toEqual(errorPayload);
    }
  });

  it('aborts request when timeoutMs elapses', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(init.signal?.reason ?? new Error('Aborted'));
          });
        }),
    );

    const client = createNestClient(testContract, {
      baseUrl: 'https://api.example.com',
      timeoutMs: 30,
      fetch: mockFetch,
    });

    await expect(client.ping()).rejects.toThrow(/timed out after 30ms/i);
  });

  it('respects caller-supplied AbortSignal', async () => {
    const controller = new AbortController();
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          if (init?.signal?.aborted) {
            reject(new Error('Already aborted'));
            return;
          }
          init?.signal?.addEventListener('abort', () => {
            reject(new Error('Caller aborted'));
          });
        }),
    );

    const client = createNestClient(testContract, {
      baseUrl: 'https://api.example.com',
      timeoutMs: 5_000,
      fetch: mockFetch,
    });

    const promise = client.ping({ signal: controller.signal });
    controller.abort();
    await expect(promise).rejects.toThrow('Caller aborted');
  });
});

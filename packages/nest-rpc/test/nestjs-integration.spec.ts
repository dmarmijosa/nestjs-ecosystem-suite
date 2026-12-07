import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HttpCode, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { z } from 'zod';
import * as v from 'valibot';
import {
  RpcClientError,
  RpcController,
  RpcHandler,
  RpcInput,
  RpcModule,
  createNestClient,
  defineContract,
  defineRoute,
  type InferRouteInput,
  type InferRouteOutput,
} from '../src/index.js';

const appContract = defineContract({
  health: defineRoute({
    method: 'GET',
    path: '/health',
    response: z.object({ status: z.literal('ok') }),
  }),
  users: {
    list: defineRoute({
      method: 'GET',
      path: '/users',
      query: z.object({
        page: z.coerce.number().int().min(1).default(1),
        role: z.enum(['admin', 'user']).optional(),
      }),
      response: z.object({
        page: z.number(),
        items: z.array(z.object({ id: z.string(), name: z.string(), role: z.string() })),
      }),
    }),
    get: defineRoute({
      method: 'GET',
      path: '/users/:id',
      params: z.object({ id: z.coerce.number().int().positive() }),
      headers: z.object({ 'x-api-key': z.string().min(4) }),
      response: z.object({ id: z.number(), name: z.string() }),
    }),
    // Valibot schema for POST body + response
    create: defineRoute({
      method: 'POST',
      path: '/users',
      body: v.object({
        name: v.pipe(v.string(), v.minLength(2)),
        email: v.pipe(v.string(), v.email()),
      }),
      response: v.object({
        id: v.number(),
        name: v.string(),
        email: v.string(),
      }),
    }),
    update: defineRoute({
      method: 'PATCH',
      path: '/users/:id',
      params: z.object({ id: z.coerce.number().int().positive() }),
      body: z.object({ name: z.string().min(2) }),
      response: z.object({ id: z.number(), name: z.string() }),
    }),
    remove: defineRoute({
      method: 'DELETE',
      path: '/users/:id',
      params: z.object({ id: z.coerce.number().int().positive() }),
    }),
    brokenResponse: defineRoute({
      method: 'GET',
      path: '/users-broken',
      response: z.object({ id: z.number() }),
    }),
  },
});

@RpcController('api')
class TestUsersController {
  private users = [
    { id: 1, name: 'Ada Lovelace', email: 'ada@example.com', role: 'admin' },
    { id: 2, name: 'Grace Hopper', email: 'grace@example.com', role: 'user' },
  ];

  @RpcHandler(appContract.health)
  health(): InferRouteOutput<typeof appContract.health> {
    return { status: 'ok' };
  }

  @RpcHandler(appContract.users.list)
  list(
    @RpcInput() input: InferRouteInput<typeof appContract.users.list>,
  ): InferRouteOutput<typeof appContract.users.list> {
    const filtered = input.query.role
      ? this.users.filter((u) => u.role === input.query.role)
      : this.users;

    return {
      page: input.query.page,
      items: filtered.map((u) => ({ id: String(u.id), name: u.name, role: u.role })),
    };
  }

  @RpcHandler(appContract.users.get)
  get(
    @RpcInput() input: InferRouteInput<typeof appContract.users.get>,
  ): InferRouteOutput<typeof appContract.users.get> {
    return {
      id: input.params.id,
      name: `User #${input.params.id} (key:${input.headers['x-api-key']})`,
    };
  }

  @RpcHandler(appContract.users.create)
  create(
    @RpcInput('body') body: InferRouteInput<typeof appContract.users.create>['body'],
  ): InferRouteOutput<typeof appContract.users.create> {
    const next = { id: this.users.length + 1, ...body, role: 'user' };
    this.users.push(next);
    return { id: next.id, name: next.name, email: next.email };
  }

  @RpcHandler(appContract.users.update)
  update(
    @RpcInput() input: InferRouteInput<typeof appContract.users.update>,
  ): InferRouteOutput<typeof appContract.users.update> {
    return { id: input.params.id, name: input.body.name };
  }

  @RpcHandler(appContract.users.remove)
  @HttpCode(204)
  remove(@RpcInput() _input: InferRouteInput<typeof appContract.users.remove>): void {
    // No content
  }

  @RpcHandler(appContract.users.brokenResponse)
  brokenResponse(): unknown {
    return { id: 'not-a-number' };
  }
}

describe('NestJS E2E integration (real HTTP server + createNestClient)', () => {
  let app: INestApplication;
  let baseUrl: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [RpcModule.forRoot({ validateResponses: true })],
      controllers: [TestUsersController],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.listen(0, '127.0.0.1');
    const url = await app.getUrl();
    baseUrl = `${url}/api`;
  });

  afterAll(async () => {
    await app.close();
  });

  it('calls flat GET route with zero arguments', async () => {
    const client = createNestClient(appContract, { baseUrl });
    const res = await client.health();
    expect(res).toEqual({ status: 'ok' });
  });

  it('validates & coerces query parameters (Zod v4) end-to-end', async () => {
    const client = createNestClient(appContract, { baseUrl });

    const defaultPage = await client.users.list();
    expect(defaultPage.page).toBe(1);
    expect(defaultPage.items.length).toBeGreaterThanOrEqual(2);

    const filtered = await client.users.list({ query: { page: 3, role: 'admin' } });
    expect(filtered.page).toBe(3);
    expect(filtered.items).toHaveLength(1);
    expect(filtered.items[0]?.name).toBe('Ada Lovelace');
  });

  it('validates params and headers end-to-end', async () => {
    const client = createNestClient(appContract, { baseUrl });

    const user = await client.users.get({
      params: { id: 7 },
      headers: { 'x-api-key': 'secret-key' },
    });
    expect(user).toEqual({ id: 7, name: 'User #7 (key:secret-key)' });
  });

  it('validates POST body with Valibot schema and @RpcInput("body") slice', async () => {
    const client = createNestClient(appContract, { baseUrl });

    const created = await client.users.create({
      body: { name: 'Alan Turing', email: 'alan@example.com' },
    });
    expect(created).toEqual({
      id: 3,
      name: 'Alan Turing',
      email: 'alan@example.com',
    });
  });

  it('supports PATCH and 204 DELETE routes', async () => {
    const client = createNestClient(appContract, { baseUrl });

    const updated = await client.users.update({
      params: { id: 2 },
      body: { name: 'Rear Admiral Grace Hopper' },
    });
    expect(updated).toEqual({ id: 2, name: 'Rear Admiral Grace Hopper' });

    const removed = await client.users.remove({ params: { id: 2 } });
    expect(removed).toBeUndefined();
  });

  it('returns structured HTTP 400 RpcValidationError on invalid body, query, params, and headers', async () => {
    const client = createNestClient(appContract, { baseUrl });

    // Invalid body (Valibot)
    await expect(
      client.users.create({ body: { name: 'A', email: 'bad-email' } }),
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(RpcClientError);
      const rpcErr = err as RpcClientError;
      expect(rpcErr.status).toBe(400);
      expect(rpcErr.body).toMatchObject({
        statusCode: 400,
        error: 'RpcValidationError',
        target: 'body',
      });
      return true;
    });

    // Invalid params (Zod)
    await expect(
      client.users.get({
        params: { id: -5 },
        headers: { 'x-api-key': 'secret-key' },
      }),
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(RpcClientError);
      const rpcErr = err as RpcClientError;
      expect(rpcErr.status).toBe(400);
      expect(rpcErr.body).toMatchObject({
        statusCode: 400,
        error: 'RpcValidationError',
        target: 'params',
      });
      return true;
    });

    // Invalid headers (Zod)
    await expect(
      client.users.get({
        params: { id: 1 },
        headers: { 'x-api-key': 'no' },
      }),
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(RpcClientError);
      const rpcErr = err as RpcClientError;
      expect(rpcErr.status).toBe(400);
      expect(rpcErr.body).toMatchObject({
        statusCode: 400,
        error: 'RpcValidationError',
        target: 'headers',
      });
      return true;
    });

    // Invalid query (Zod)
    await expect(
      client.users.list({
        query: { page: 0 },
      }),
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(RpcClientError);
      const rpcErr = err as RpcClientError;
      expect(rpcErr.status).toBe(400);
      expect(rpcErr.body).toMatchObject({
        statusCode: 400,
        error: 'RpcValidationError',
        target: 'query',
      });
      return true;
    });
  });

  it('returns HTTP 500 RpcResponseValidationError when validateResponses is enabled and response mismatches schema', async () => {
    const client = createNestClient(appContract, { baseUrl });

    await expect(client.users.brokenResponse()).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(RpcClientError);
      const rpcErr = err as RpcClientError;
      expect(rpcErr.status).toBe(500);
      expect(rpcErr.body).toMatchObject({
        statusCode: 500,
        error: 'RpcResponseValidationError',
        target: 'response',
      });
      return true;
    });
  });

  it('works without importing RpcModule.forRoot()', async () => {
    const bareModule = await Test.createTestingModule({
      controllers: [TestUsersController],
    }).compile();

    const bareApp = bareModule.createNestApplication();
    await bareApp.listen(0, '127.0.0.1');
    try {
      const bareUrl = `${await bareApp.getUrl()}/api`;
      const client = createNestClient(appContract, { baseUrl: bareUrl });
      expect(await client.health()).toEqual({ status: 'ok' });
      // Response validation is off by default when RpcModule.forRoot is not imported
      const broken = await client.users.brokenResponse();
      expect(broken).toEqual({ id: 'not-a-number' });
    } finally {
      await bareApp.close();
    }
  });
});

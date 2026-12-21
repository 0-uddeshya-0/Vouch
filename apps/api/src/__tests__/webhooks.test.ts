import { createHmac } from 'node:crypto';

/** In-memory stand-ins: the test drives the real Fastify app, hooks and route. */
const keys = new Set<string>();
const queued: Array<Record<string, unknown>> = [];
const created: Array<Record<string, unknown>> = [];

jest.mock('ioredis', () => {
  class Redis {
    async set(key: string) {
      return keys.has(key) ? null : (keys.add(key), 'OK');
    }
    async del(key: string) {
      keys.delete(key);
    }
    async ping() {
      return 'PONG';
    }
  }
  return { __esModule: true, default: Redis, Redis };
});
jest.mock('bullmq', () => ({
  Queue: class {
    async add(_name: string, data: Record<string, unknown>) {
      queued.push(data);
    }
  },
}));
jest.mock('@prisma/client', () => ({
  PrismaClient: class {
    installation = { upsert: async () => ({ id: 'inst' }) };
    repo = { upsert: async () => ({ id: 'repo' }) };
    analysis = {
      create: async ({ data }: { data: Record<string, unknown> }) => (created.push(data), { id: 'analysis-1' }),
    };
    async $disconnect() {}
  },
}));

import { buildApp } from '../app';

const payload = JSON.stringify({
  action: 'opened',
  installation: { id: 7 },
  repository: { id: 9, full_name: 'o/r', private: false, default_branch: 'main', owner: { login: 'o', type: 'User' } },
  pull_request: { number: 3, head: { sha: 'abc' }, title: 't', body: null, author_association: 'NONE' },
});

const sign = (body: string, secret = 'test-webhook-secret') =>
  'sha256=' + createHmac('sha256', secret).update(body, 'utf8').digest('hex');

const headers = (signature: string | undefined, delivery: string) => ({
  'content-type': 'application/json',
  'x-github-event': 'pull_request',
  'x-github-delivery': delivery,
  ...(signature ? { 'x-hub-signature-256': signature } : {}),
});

describe('POST /webhooks/github', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  beforeAll(async () => {
    app = await buildApp();
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(() => {
    queued.length = 0;
    created.length = 0;
  });

  const post = (signature: string | undefined, delivery: string, body = payload) =>
    app.inject({ method: 'POST', url: '/webhooks/github', headers: headers(signature, delivery), payload: body });

  it('rejects a missing or wrong signature before anything is stored or queued', async () => {
    expect((await post(undefined, 'd1')).statusCode).toBe(401);
    expect((await post(sign(payload, 'wrong'), 'd2')).statusCode).toBe(401);
    expect((await post(sign(payload), 'd3', payload.replace('"number":3', '"number":4'))).statusCode).toBe(401);
    expect(created).toEqual([]);
    expect(queued).toEqual([]);
  });

  it('accepts a signed pull_request and queues one analysis, ignoring a redelivery', async () => {
    const first = await post(sign(payload), 'd4');
    expect(first.statusCode).toBe(200);
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ analysisId: 'analysis-1', prNumber: 3, commitSha: 'abc', defaultBranch: 'main' });
    const again = await post(sign(payload), 'd4');
    expect(again.json()).toMatchObject({ status: 'ignored' });
    expect(queued).toHaveLength(1);
  });
});

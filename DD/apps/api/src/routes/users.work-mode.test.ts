import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  allowed: true,
  scope: { type: 'ALL' as 'ALL' | 'OWNER', userId: 'admin-1' },
  findUser: vi.fn(),
  updateUser: vi.fn(),
  findMembers: vi.fn(),
  updateMember: vi.fn(),
  updateQueue: vi.fn(),
  history: vi.fn(),
  audit: vi.fn(),
  queryRaw: vi.fn(),
}));

vi.mock('@dct-crm/db', () => ({
  prisma: {
    user: { findFirst: state.findUser },
    $transaction: (callback: (tx: unknown) => Promise<unknown>) => callback({
      $queryRaw: state.queryRaw,
      user: { findFirst: state.findUser, update: state.updateUser },
      rRQueueMember: { findMany: state.findMembers, update: state.updateMember },
      rRQueue: { update: state.updateQueue },
      rRQueueHistory: { create: state.history },
      auditLog: { create: state.audit },
    }),
  },
}));
vi.mock('../middleware/auth', () => ({
  authenticate: (req: any, _res: any, next: () => void) => {
    req.tenantId = 'tenant-1';
    req.user = { id: 'admin-1', tenantId: 'tenant-1', isAdmin: false };
    next();
  },
}));
vi.mock('../services/recordAccess', () => ({ getRecordScope: () => Promise.resolve(state.scope) }));
vi.mock('../services/effectivePermissions', () => ({
  EffectivePermissionService: {
    getEffectivePermissionsCached: async () => ({}),
    hasPermissionIn: () => state.allowed,
  },
}));

import { userRoutes } from './users';

let server: ReturnType<ReturnType<typeof express>['listen']>;
async function request(path: string, body?: unknown) {
  const app = express();
  app.use(express.json());
  app.use('/users', userRoutes);
  server = app.listen(0);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected TCP address');
  return fetch(`http://127.0.0.1:${address.port}${path}`, {
    method: body === undefined ? 'GET' : 'PUT', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  state.findUser.mockReset();
  state.allowed = true;
  state.scope = { type: 'ALL', userId: 'admin-1' };
  state.findUser.mockResolvedValueOnce({ id: 'user-1', workMode: true }).mockResolvedValueOnce({ firstName: 'Admin', lastName: 'User' });
  state.findMembers.mockResolvedValue([]);
});
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('user WorkMode', () => {
  it('lets an authenticated user read only their own status without User read permission', async () => {
    state.allowed = false;
    const response = await request('/users/me/work-mode');
    expect(response.status).toBe(200);
    expect(state.findUser).toHaveBeenCalledWith({ where: { id: 'admin-1', tenantId: 'tenant-1' }, select: { workMode: true } });
  });

  it('stores the setting even without any queue memberships', async () => {
    const response = await request('/users/user-1/work-mode', { workMode: false });
    expect(response.status).toBe(200);
    expect(state.updateUser).toHaveBeenCalledWith({ where: { id: 'user-1', tenantId: 'tenant-1' }, data: { workMode: false } });
    expect(state.audit).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ oldValues: { workMode: true }, newValues: { workMode: false } }) }));
  });

  it('updates all existing memberships and queue counts', async () => {
    state.findMembers.mockResolvedValue([{ id: 'member-1', name: 'Member', rrQueueId: 'queue-1', activeMember: true, isAvailable: true, isWorking: true, weekOff: false, user: { isActive: true } }]);
    const response = await request('/users/user-1/work-mode', { workMode: false });
    expect(response.status).toBe(200);
    expect(state.updateMember).toHaveBeenCalledWith({ where: { id: 'member-1' }, data: { isAvailable: false } });
    expect(state.updateQueue).toHaveBeenCalledWith({ where: { id: 'queue-1' }, data: { noOfUsers: { increment: -1 } } });
    expect(state.history).toHaveBeenCalledTimes(1);
  });

  it('rejects unauthorized and out-of-scope updates', async () => {
    state.allowed = false;
    expect((await request('/users/user-1/work-mode', { workMode: false })).status).toBe(403);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    state.allowed = true;
    state.scope = { type: 'OWNER', userId: 'admin-1' };
    expect((await request('/users/user-1/work-mode', { workMode: false })).status).toBe(404);
    expect(state.updateUser).not.toHaveBeenCalled();
  });
});

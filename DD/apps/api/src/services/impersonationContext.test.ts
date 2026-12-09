import { beforeEach, describe, expect, it, vi } from 'vitest';
import { impersonationStore, installImpersonationAuditStamp } from './impersonationContext';

const mocks = vi.hoisted(() => ({ use: vi.fn() }));
vi.mock('@dct-crm/db', () => ({ prisma: { $use: mocks.use } }));


describe('impersonation audit context', () => {
  beforeEach(() => {
    mocks.use.mockClear();
    delete (globalThis as { __impersonationAuditStamp?: boolean }).__impersonationAuditStamp;
  });

  it('stamps audit writes with the real actor and request metadata', async () => {
    installImpersonationAuditStamp();
    const middleware = mocks.use.mock.calls[0][0];
    const next = vi.fn(async (params) => params);
    const params = {
      model: 'AuditLog',
      action: 'create',
      args: { data: { userId: 'target', impersonatedById: 'incorrect' } },
    };
    await impersonationStore.run(
      { impersonatedById: 'admin', ipAddress: '127.0.0.1', userAgent: 'test' },
      () => middleware(params, next),
    );
    expect(next).toHaveBeenCalledWith({
      model: 'AuditLog',
      action: 'create',
      args: { data: { userId: 'target', impersonatedById: 'admin', ipAddress: '127.0.0.1', userAgent: 'test' } },
    });
  });

  it('does not change normal audit writes', async () => {
    installImpersonationAuditStamp();
    const middleware = mocks.use.mock.calls[0][0];
    const params = { model: 'AuditLog', action: 'create', args: { data: { userId: 'user' } } };
    const next = vi.fn(async (input) => input);
    await middleware(params, next);
    expect(next).toHaveBeenCalledWith(params);
    expect(params.args.data).toEqual({ userId: 'user' });
  });

  it('stamps every row in batch audit writes', async () => {
    installImpersonationAuditStamp();
    const middleware = mocks.use.mock.calls[0][0];
    const next = vi.fn(async (params) => params);
    await impersonationStore.run(
      { impersonatedById: 'admin', ipAddress: '127.0.0.1' },
      () => middleware({ model: 'AuditLog', action: 'createMany', args: { data: [{ userId: 'target' }, { userId: 'target' }] } }, next),
    );
    expect(next.mock.calls[0][0].args.data).toEqual([
      { userId: 'target', impersonatedById: 'admin', ipAddress: '127.0.0.1' },
      { userId: 'target', impersonatedById: 'admin', ipAddress: '127.0.0.1' },
    ]);
  });
});

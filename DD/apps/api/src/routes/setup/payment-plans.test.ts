import express from 'express';
import type { Server } from 'http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { paymentPlanTotal, quotationScheduleAmounts, quotationScheduleBreakdown, villaPaymentSchedule } from '@dct-crm/shared';
import router from './payment-plans';

const state = vi.hoisted(() => ({
  user: { id: 'user-a', isAdmin: true, isSuperAdmin: false } as Record<string, unknown>,
  tenantId: 'tenant-a',
  plan: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    delete: vi.fn(),
  },
  milestone: { deleteMany: vi.fn() },
}));

vi.mock('@dct-crm/db', () => {
  const prisma: any = { paymentPlanTemplate: state.plan, paymentPlanMilestone: state.milestone };
  prisma.$transaction = (callback: (tx: unknown) => unknown) => callback(prisma);
  return { prisma };
});

vi.mock('../../middleware/auth', () => ({
  authenticate: (req: any, _res: any, next: any) => {
    req.user = state.user;
    req.tenantId = state.tenantId;
    next();
  },
}));

vi.mock('../../middleware/audit', () => ({ auditLog: vi.fn() }));


const servers: Server[] = [];

async function call(method: string, path: string, body?: unknown) {
  const app = express();
  app.use(express.json());
  app.use('/api/setup/payment-plans', router);
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
  return fetch(`http://127.0.0.1:${address.port}/api/setup/payment-plans${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const milestones = (percentages: number[]) =>
  percentages.map((percentage, index) => ({ name: `M${index + 1}`, percentage, dueDays: index * 30, description: null }));

const planBody = (percentages: number[], overrides: Record<string, unknown> = {}) => ({
  name: 'Plan',
  description: null,
  bookingAdvanceAmount: null,
  corpusFundAmount: null,
  isActive: true,
  isDefault: false,
  availableInQuotations: true,
  milestones: milestones(percentages),
  ...overrides,
});

const stored = (percentages: number[]) => ({
  id: 'plan-1',
  tenantId: 'tenant-a',
  name: 'Plan',
  description: null,
  bookingAdvanceAmount: null,
  corpusFundAmount: null,
  isActive: true,
  isDefault: false,
  availableInQuotations: true,
  createdAt: new Date(),
  updatedAt: new Date(),
  milestones: milestones(percentages).map((milestone, position) => ({ id: `m${position}`, position, ...milestone })),
});

beforeEach(() => {
  vi.clearAllMocks();
  state.user = { id: 'user-a', isAdmin: true, isSuperAdmin: false };
  state.plan.findFirst.mockResolvedValue(null);
  state.plan.create.mockImplementation(async ({ data }: any) => ({ ...stored([100]), ...data, milestones: [] }));
});

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  })));
});

describe('payment plan validation', () => {
  it('stores text due terms and rejects ambiguous or invalid due values', async () => {
    const text = { name: 'Handover', percentage: 100, dueDays: null, dueText: '  7 days from the date of demand raise  ' };
    expect((await call('POST', '/', planBody([100], { milestones: [text] }))).status).toBe(201);
    expect(state.plan.create.mock.calls[0][0].data.milestones.create[0]).toMatchObject({
      dueDays: null, dueText: '7 days from the date of demand raise',
    });
    expect((await call('POST', '/', planBody([100], { milestones: [{ ...text, dueDays: 7 }] }))).status).toBe(400);
    expect((await call('POST', '/', planBody([100], { milestones: [{ ...text, dueText: ' ' }] }))).status).toBe(400);
    expect((await call('POST', '/', planBody([100], { milestones: [{ ...text, dueDays: 3651, dueText: null }] }))).status).toBe(400);
  });

  it('stores the Corpus Fund GST and Handing Over settings', async () => {
    const response = await call('POST', '/', planBody([10, 90], {
      corpusFundGstApplicable: true,
      milestones: milestones([10, 90]).map((item, index) => ({ ...item, corpusFundAtHandover: index === 1 })),
    }));
    expect(response.status).toBe(201);
    const saved = state.plan.create.mock.calls[0][0].data;
    expect(saved.corpusFundGstApplicable).toBe(true);
    expect(saved.milestones.create.map((item: { corpusFundAtHandover: boolean }) => item.corpusFundAtHandover)).toEqual([false, true]);
  });

  it('rejects multiple Corpus Fund Handing Over milestones', async () => {
    const response = await call('POST', '/', planBody([10, 90], {
      milestones: milestones([10, 90]).map((item) => ({ ...item, corpusFundAtHandover: true })),
    }));
    expect(response.status).toBe(400);
    expect(state.plan.create).not.toHaveBeenCalled();
  });

  it.each([
    [[10, 40, 50]],
    [[10, 40, 15, 12.5, 12.5, 5, 5]],
    [[10, 90]],
  ])('accepts %j totalling 100%', async (percentages) => {
    const response = await call('POST', '/', planBody(percentages));
    expect(response.status).toBe(201);
    expect(state.plan.create.mock.calls[0][0].data.tenantId).toBe('tenant-a');
  });

  it.each([[[10, 40, 45]], [[10, 40, 55]], [[-10, 110]], [[0, 100]], [[33.333, 66.667]]])(
    'rejects %j',
    async (percentages) => {
      const response = await call('POST', '/', planBody(percentages));
      expect(response.status).toBe(400);
      expect(state.plan.create).not.toHaveBeenCalled();
    },
  );

  it('allows an inactive draft that does not total 100%', async () => {
    const response = await call('POST', '/', planBody([10, 20], { isActive: false }));
    expect(response.status).toBe(201);
  });

  it('stores the optional Booking Advance Amount on the plan', async () => {
    const response = await call('POST', '/', planBody([100], { bookingAdvanceAmount: 125000.5 }));
    expect(response.status).toBe(201);
    expect(state.plan.create.mock.calls[0][0].data.bookingAdvanceAmount).toBe(125000.5);
  });

  it('stores the optional Corpus Fund Amount on the plan', async () => {
    const response = await call('POST', '/', planBody([100], { corpusFundAmount: 12500.75 }));
    expect(response.status).toBe(201);
    expect(state.plan.create.mock.calls[0][0].data.corpusFundAmount).toBe(12500.75);
  });

  it.each([-1, 100.123])('rejects invalid Corpus Fund Amount %s', async (corpusFundAmount) => {
    expect((await call('POST', '/', planBody([100], { corpusFundAmount }))).status).toBe(400);
    expect(state.plan.create).not.toHaveBeenCalled();
  });

  it.each([-1, 100.123])('rejects invalid Booking Advance Amount %s', async (bookingAdvanceAmount) => {
    expect((await call('POST', '/', planBody([100], { bookingAdvanceAmount }))).status).toBe(400);
    expect(state.plan.create).not.toHaveBeenCalled();
  });

  it('rejects duplicate or empty milestone names and a default that is inactive', async () => {
    const duplicate = planBody([50, 50]);
    duplicate.milestones[1].name = 'm1';
    expect((await call('POST', '/', duplicate)).status).toBe(400);
    const empty = planBody([50, 50]);
    empty.milestones[0].name = '  ';
    expect((await call('POST', '/', empty)).status).toBe(400);
    expect((await call('POST', '/', planBody([100], { isActive: false, isDefault: true }))).status).toBe(400);
  });

  it('rejects a duplicate plan name within the tenant', async () => {
    state.plan.findFirst.mockResolvedValueOnce({ id: 'other' });
    expect((await call('POST', '/', planBody([100]))).status).toBe(409);
  });

  it('clears the previous default in the same transaction', async () => {
    await call('POST', '/', planBody([100], { isDefault: true }));
    expect(state.plan.updateMany).toHaveBeenCalledWith({ where: { tenantId: 'tenant-a', isDefault: true }, data: { isDefault: false } });
  });
});

describe('authorization and tenant isolation', () => {
  it('blocks non-administrators from managing plans but lets them read available plans', async () => {
    state.user = { id: 'user-b', isAdmin: false, isSuperAdmin: false };
    expect((await call('POST', '/', planBody([100]))).status).toBe(403);
    expect((await call('GET', '/')).status).toBe(403);
    state.plan.findMany.mockResolvedValue([]);
    expect((await call('GET', '/available')).status).toBe(200);
  });

  it('only offers active, quotation-enabled plans from the caller tenant', async () => {
    state.plan.findMany.mockResolvedValue([{ ...stored([10, 40, 50]), bookingAdvanceAmount: 25000, corpusFundAmount: 3000 }]);
    const response = await call('GET', '/available');
    expect(state.plan.findMany.mock.calls[0][0].where).toEqual({ tenantId: 'tenant-a', isActive: true, availableInQuotations: true });
    const body = await response.json() as { data: Array<{ bookingAdvanceAmount: number | null; corpusFundAmount: number | null; installments: Array<{ percentage: number }> }> };
    expect(body.data[0].bookingAdvanceAmount).toBe(25000);
    expect(body.data[0].corpusFundAmount).toBe(3000);
    expect(body.data[0].installments.map((item) => item.percentage)).toEqual([10, 40, 50]);
  });

  it('includes text due terms when offering a plan for quotations', async () => {
    state.plan.findMany.mockResolvedValue([{ ...stored([100]), milestones: [
      { ...stored([100]).milestones[0], dueDays: null, dueText: 'Handing Over stage' },
    ] }]);
    const response = await call('GET', '/available');
    const body = await response.json() as { data: Array<{ installments: Array<{ dueDays: number | null; dueText: string | null }> }> };
    expect(body.data[0].installments[0]).toMatchObject({ dueDays: null, dueText: 'Handing Over stage' });
  });

  it('returns 404 when editing another tenant\'s plan', async () => {
    const response = await call('PUT', '/plan-of-tenant-b', planBody([100]));
    expect(response.status).toBe(404);
    expect(state.plan.findFirst.mock.calls[0][0].where).toMatchObject({ id: 'plan-of-tenant-b', tenantId: 'tenant-a' });
    expect(state.plan.update).not.toHaveBeenCalled();
  });

  it('refuses to delete a plan referenced by quotations', async () => {
    state.plan.findFirst.mockResolvedValue({ ...stored([100]), _count: { quotations: 2 } });
    expect((await call('DELETE', '/plan-1')).status).toBe(409);
    expect(state.plan.delete).not.toHaveBeenCalled();
  });

  it('deletes an unreferenced plan', async () => {
    state.plan.findFirst.mockResolvedValue({ ...stored([100]), _count: { quotations: 0 } });
    expect((await call('DELETE', '/plan-1')).status).toBe(200);
    expect(state.plan.delete).toHaveBeenCalledWith({ where: { id: 'plan-1' } });
  });
});

describe('installment calculation', () => {
  it('reconciles paise for Villa stages with zero GST and an advance', () => {
    const rows = villaPaymentSchedule(1000.01, 0, 0, 100, [33.33, 66.67]);
    expect(rows).toEqual([
      { originalAmount: 333.3, amount: 233.3, gstAmount: 0, stageDue: 233.3 },
      { originalAmount: 666.71, amount: 666.71, gstAmount: 0, stageDue: 666.71 },
    ]);
    expect(Math.round((100 + rows.reduce((sum, row) => sum + row.stageDue, 0)) * 100)).toBe(100001);
  });

  it('calculates incomplete draft percentages without assigning the unallocated balance to the last row', () => {
    expect(quotationScheduleBreakdown(900, 45, [10, 20], false)).toEqual([
      { amount: 90, gstAmount: 4.5, stageDue: 94.5 },
      { amount: 180, gstAmount: 9, stageDue: 189 },
    ]);
  });

  it('reconciles paise for a completed plan when GST is zero', () => {
    expect(quotationScheduleBreakdown(900.01, 0, [50, 50])).toEqual([
      { amount: 450.01, gstAmount: 0, stageDue: 450.01 },
      { amount: 450, gstAmount: 0, stageDue: 450 },
    ]);
  });

  it('splits 50,00,000 across 10/40/50', () => {
    expect(quotationScheduleAmounts(5000000, [10, 40, 50])).toEqual([500000, 2000000, 2500000]);
  });

  it('keeps decimal percentages exact and sums to the total', () => {
    const percentages = [10, 40, 15, 12.5, 12.5, 5, 5];
    expect(paymentPlanTotal(percentages.map((percentage) => ({ percentage })))).toBe(100);
    const amounts = quotationScheduleAmounts(1234567.89, percentages);
    expect(Math.round(amounts.reduce((sum, amount) => sum + amount, 0) * 100) / 100).toBe(1234567.89);
  });
});

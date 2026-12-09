import { beforeEach, describe, expect, it, vi } from 'vitest';
import { withRaiseDemandFlags } from './raiseDemand';

const findMany = vi.hoisted(() => vi.fn());
vi.mock('@dct-crm/db', () => ({ prisma: { paymentPlanTemplate: { findMany } } }));


const installments = [
  { milestone: 'Booking', amount: 100, raiseDemandEnabled: false },
  { milestone: 'Possession', amount: 900 },
];
const booking = (templateId: string | null) => ({
  id: 'b1',
  quotation: { paymentPlanTemplateId: templateId, paymentPlan: { installments } },
});

describe('withRaiseDemandFlags', () => {
  beforeEach(() => findMany.mockReset());

  it('follows the live template flag per milestone without changing amounts', async () => {
    findMany.mockResolvedValue([{ id: 't1', milestones: [{ name: 'booking', raiseDemandEnabled: true }, { name: 'Possession', raiseDemandEnabled: false }] }]);
    const [result] = await withRaiseDemandFlags('tenant-1', [booking('t1')]);
    const out = (result.quotation as any).paymentPlan.installments;
    expect(findMany.mock.calls[0][0].where).toMatchObject({ tenantId: 'tenant-1' });
    expect(out.map((i: any) => i.raiseDemandEnabled)).toEqual([true, false]);
    expect(out.map((i: any) => i.amount)).toEqual([100, 900]);
  });

  it('defaults to false for custom plans without a template', async () => {
    const [result] = await withRaiseDemandFlags('tenant-1', [booking(null)]);
    expect(findMany).not.toHaveBeenCalled();
    expect((result.quotation as any).paymentPlan.installments.map((i: any) => i.raiseDemandEnabled)).toEqual([false, false]);
  });
});

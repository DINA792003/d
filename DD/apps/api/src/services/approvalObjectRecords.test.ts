import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ findMany: vi.fn(), findFirst: vi.fn(), count: vi.fn() }));
vi.mock('@dct-crm/db', () => ({ prisma: { receipt: db } }));

import { getApprovalObjectRecord, listApprovalObjectRecords } from './approvalObjectRecords';

const receipt = {
  id: 'receipt-1', receiptNumber: 'RC-1', leadId: 'lead-1', bookingId: 'booking-1',
  createdById: 'owner-1', receivedFrom: 'Receipt Customer', approvalStatus: 'APPROVED', approvalSubmittedAt: new Date('2026-01-01'),
  misApprovalNote: 'MIS note', financeApprovalNote: 'Finance note', amount: 25,
  createdAt: new Date('2026-01-01'), updatedAt: new Date('2026-01-02'),
  lead: { leadNumber: 'L-1', firstName: 'Test', lastName: 'Customer' },
  booking: {
    project: { name: 'Project A' }, unit: { number: '101' },
    quotation: { customerName: 'Test Customer', totalPrice: 500, siteVisit: { status: 'COMPLETED', completedAt: new Date('2026-01-01'), scheduledAt: null } },
  },
};

beforeEach(() => {
  vi.resetAllMocks();
  db.findMany.mockResolvedValue([receipt]);
  db.findFirst.mockResolvedValue(receipt);
  db.count.mockResolvedValue(21);
});

describe('linked approval object records', () => {
  it('projects MIS receipts using the approval queue filter, tenant and ownership', async () => {
    const result = await listApprovalObjectRecords('tenant-1', 'MIS', 2, 20, ['owner-1']);
    expect(db.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        tenantId: 'tenant-1', kind: 'MIS_SUBMISSION',
        approvalStage: { in: ['MIS', 'COMPLETED'] }, createdById: { in: ['owner-1'] },
      },
      skip: 20, take: 20,
    }));
    expect(result.pagination).toEqual({ page: 2, limit: 20, total: 21, totalPages: 2 });
    expect(result.data[0]).toMatchObject({
      id: 'receipt-1', ownerId: 'owner-1',
      data: { name: 'RC-1', leadId: 'lead-1', bookingId: 'booking-1', receiptId: 'receipt-1', status: 'APPROVED', notes: 'MIS note' },
    });
    expect(result.data[0].data).toMatchObject({
      leadNumber: 'L-1', customerName: 'Test Customer', projectName: 'Project A', unitNumber: '101',
      quotationTotal: 500, siteVisit: 'COMPLETED', siteVisitDate: new Date('2026-01-01'),
    });
  });

  it('reads live Finance values by receipt id or number without creating a copy', async () => {
    const record = await getApprovalObjectRecord('tenant-1', 'FINANCE', 'RC-1');
    expect(db.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { tenantId: 'tenant-1', OR: [{ id: 'RC-1' }, { receiptNumber: 'RC-1' }] },
    }));
    expect(record?.data).toMatchObject({ amount: 25, notes: 'Finance note' });
  });

  it('uses the receipt payer when the Finance quotation has no customer name', async () => {
    db.findFirst.mockResolvedValue({
      ...receipt,
      booking: { ...receipt.booking, quotation: { ...receipt.booking.quotation, customerName: '' } },
    });
    const record = await getApprovalObjectRecord('tenant-1', 'FINANCE', 'RC-1');
    expect(record?.data.customerName).toBe('Receipt Customer');
  });
});

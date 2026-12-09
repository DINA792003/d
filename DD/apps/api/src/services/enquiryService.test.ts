import type { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { prisma } from '@dct-crm/db';
import { createEnquiryInTransactionWithStatus, reserveEnquiryNumbers } from './enquiryService';

vi.mock('@dct-crm/db', () => ({
  prisma: {
    enquiry: { findFirst: vi.fn() },
    sequence: { upsert: vi.fn() },
  },
}));

function createTransaction() {
  return {
    enquiry: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      create: vi.fn(),
    },
    sequence: { upsert: vi.fn() },
  } as unknown as Prisma.TransactionClient;
}

const baseInput = {
  tenantId: 'tenant-1',
  leadId: 'lead-1',
  leadType: 'ORIGINAL',
  enquiryType: 'ORIGINAL',
  source: 'WEBSITE',
  userId: 'user-1',
  originalSubmissionId: 'WEBSITE:submission-1',
};

describe('createEnquiryInTransactionWithStatus', () => {
  it('reserves consecutive enquiry numbers for a batch', async () => {
    vi.mocked(prisma.enquiry.findFirst).mockResolvedValue({ enquiryNumber: 'ENQ-100010' } as never);
    vi.mocked(prisma.sequence.upsert).mockResolvedValue({ nextValue: 100013 } as never);

    await expect(reserveEnquiryNumbers('tenant-1', 3)).resolves.toEqual([
      'ENQ-100011',
      'ENQ-100012',
      'ENQ-100013',
    ]);
    expect(prisma.sequence.upsert).toHaveBeenCalledWith(expect.objectContaining({
      update: { nextValue: { increment: 3 } },
      create: { tenantId: 'tenant-1', type: 'ENQUIRY', nextValue: 100013 },
    }));
  });

  it('returns a previously-created enquiry for a replayed submission ID', async () => {
    const priorEnquiry = { id: 'enquiry-1', leadId: 'lead-1' };
    const tx = createTransaction();
    vi.mocked(tx.enquiry.findFirst).mockResolvedValue(priorEnquiry as never);

    const result = await createEnquiryInTransactionWithStatus(tx, baseInput);

    expect(result).toEqual({ enquiry: priorEnquiry, created: false });
    expect(tx.enquiry.create).not.toHaveBeenCalled();
    expect(tx.enquiry.findMany).not.toHaveBeenCalled();
  });

  it('uses the batch idempotency check and reserved number without repeating database lookups', async () => {
    const tx = createTransaction();
    vi.mocked(tx.enquiry.create).mockResolvedValue({ id: 'enquiry-2' } as never);

    await createEnquiryInTransactionWithStatus(tx, {
      ...baseInput,
      submissionIdAlreadyChecked: true,
      reservedEnquiryNumber: 'ENQ-123456',
    });

    expect(tx.enquiry.findFirst).not.toHaveBeenCalled();
    expect(tx.sequence.upsert).not.toHaveBeenCalled();
    expect(tx.enquiry.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ enquiryNumber: 'ENQ-123456' }),
    }));
  });

  it('preserves raw submitted contact values in a new enquiry snapshot', async () => {
    const tx = createTransaction();
    vi.mocked(tx.enquiry.findFirst)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);
    vi.mocked(tx.sequence.upsert).mockResolvedValue({ nextValue: 100001 } as never);
    vi.mocked(tx.enquiry.create).mockResolvedValue({ id: 'enquiry-2' } as never);

    await createEnquiryInTransactionWithStatus(tx, {
      ...baseInput,
      phone: ' (415) 555-0123 ',
      secondaryPhone: '+1 (415) 555-0199',
      email: '  Main@Example.com ',
      tertiaryEmail: ' Third@Example.com ',
    });

    expect(tx.enquiry.findMany).not.toHaveBeenCalled();
    expect(tx.enquiry.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        phone: ' (415) 555-0123 ',
        secondaryPhone: '+1 (415) 555-0199',
        email: '  Main@Example.com ',
        tertiaryEmail: ' Third@Example.com ',
        originalSubmissionId: 'WEBSITE:submission-1',
      }),
    }));
  });

  it('creates a new RE_OPENED source even when the lost Lead already has the same source and phone', async () => {
    const tx = createTransaction();
    vi.mocked(tx.enquiry.findFirst).mockResolvedValue(null);
    vi.mocked(tx.sequence.upsert).mockResolvedValue({ nextValue: 100002 } as never);
    vi.mocked(tx.enquiry.create).mockResolvedValue({
      id: 'enquiry-reopened',
      leadType: 'RE_OPENED',
      enquiryType: 'RE_OPENED',
    } as never);

    const result = await createEnquiryInTransactionWithStatus(tx, {
      ...baseInput,
      originalSubmissionId: undefined,
      leadType: 'RE_OPENED',
      enquiryType: 'RE_OPENED',
      phone: '+919876543210',
      countryCode: '91',
      skipSourceDeduplication: true,
    });

    expect(result).toMatchObject({
      enquiry: { id: 'enquiry-reopened', leadType: 'RE_OPENED', enquiryType: 'RE_OPENED' },
      created: true,
    });
    expect(tx.enquiry.findMany).not.toHaveBeenCalled();
    expect(tx.enquiry.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        leadType: 'RE_OPENED',
        enquiryType: 'RE_OPENED',
        phone: '+919876543210',
      }),
    }));
  });

  it('still returns the existing source for a retried idempotency key on re-open', async () => {
    const priorEnquiry = { id: 'enquiry-reopened', leadType: 'RE_OPENED' };
    const tx = createTransaction();
    vi.mocked(tx.enquiry.findFirst).mockResolvedValue(priorEnquiry as never);

    const result = await createEnquiryInTransactionWithStatus(tx, {
      ...baseInput,
      leadType: 'RE_OPENED',
      enquiryType: 'RE_OPENED',
      skipSourceDeduplication: true,
    });

    expect(result).toEqual({ enquiry: priorEnquiry, created: false });
    expect(tx.enquiry.create).not.toHaveBeenCalled();
  });
});

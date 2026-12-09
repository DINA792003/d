import { Prisma } from '@prisma/client';
import { prisma } from '@dct-crm/db';

export type ApprovalDataSource = 'MIS' | 'FINANCE';

function approvalWhere(tenantId: string, source: ApprovalDataSource, ownerIds?: string[]): Prisma.ReceiptWhereInput {
  return {
    tenantId,
    ...(source === 'MIS' ? { kind: 'MIS_SUBMISSION', approvalStage: { in: ['MIS', 'COMPLETED'] } } : {}),
    ...(ownerIds ? { createdById: { in: ownerIds } } : {}),
  };
}

const receiptSelect = {
  id: true, receiptNumber: true, leadId: true, bookingId: true, createdById: true, receivedFrom: true,
  approvalStatus: true, approvalSubmittedAt: true, misApprovalNote: true,
  financeApprovalNote: true, amount: true, createdAt: true, updatedAt: true,
  lead: { select: { leadNumber: true, firstName: true, lastName: true } },
  booking: { select: {
    project: { select: { name: true } },
    unit: { select: { number: true } },
    quotation: { select: {
      customerName: true, totalPrice: true,
      siteVisit: { select: { status: true, completedAt: true, scheduledAt: true } },
    } },
  } },
} satisfies Prisma.ReceiptSelect;

type ApprovalReceipt = Prisma.ReceiptGetPayload<{ select: typeof receiptSelect }>;

function toRecord(receipt: ApprovalReceipt, source: ApprovalDataSource) {
  return {
    id: receipt.id,
    recordNumber: receipt.receiptNumber,
    ownerId: receipt.createdById,
    createdBy: receipt.createdById,
    createdAt: receipt.createdAt,
    updatedBy: null,
    updatedAt: receipt.updatedAt,
    isActive: true,
    data: {
      name: receipt.receiptNumber,
      leadId: receipt.leadId,
      leadNumber: receipt.lead.leadNumber,
      bookingId: receipt.bookingId,
      receiptId: receipt.id,
      customerName: receipt.booking.quotation.customerName
        || (source === 'FINANCE' ? receipt.receivedFrom : `${receipt.lead.firstName || ''} ${receipt.lead.lastName}`.trim()),
      projectName: receipt.booking.project.name,
      unitNumber: receipt.booking.unit.number,
      quotationTotal: receipt.booking.quotation.totalPrice,
      siteVisit: receipt.booking.quotation.siteVisit?.status ?? null,
      siteVisitDate: receipt.booking.quotation.siteVisit?.completedAt
        ?? receipt.booking.quotation.siteVisit?.scheduledAt ?? null,
      status: receipt.approvalStatus,
      date: receipt.approvalSubmittedAt,
      notes: source === 'MIS' ? receipt.misApprovalNote : receipt.financeApprovalNote,
      ...(source === 'FINANCE' ? { amount: receipt.amount } : {}),
    },
  };
}

export async function listApprovalObjectRecords(
  tenantId: string, source: ApprovalDataSource, page: number, limit: number, ownerIds?: string[],
) {
  const where = approvalWhere(tenantId, source, ownerIds);
  const [receipts, total] = await Promise.all([
    prisma.receipt.findMany({
      where, select: receiptSelect, orderBy: [{ approvalSubmittedAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * limit, take: limit,
    }),
    prisma.receipt.count({ where }),
  ]);
  return {
    data: receipts.map((receipt) => toRecord(receipt, source)),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
}

export async function getAllApprovalObjectRecords(
  tenantId: string, source: ApprovalDataSource, ownerIds?: string[],
) {
  const receipts = await prisma.receipt.findMany({
    where: approvalWhere(tenantId, source, ownerIds),
    select: receiptSelect,
    orderBy: [{ approvalSubmittedAt: 'desc' }, { id: 'desc' }],
  });
  return receipts.map((receipt) => toRecord(receipt, source));
}

export async function getApprovalObjectRecord(
  tenantId: string, source: ApprovalDataSource, id: string, ownerIds?: string[],
) {
  const receipt = await prisma.receipt.findFirst({
    where: { ...approvalWhere(tenantId, source, ownerIds), OR: [{ id }, { receiptNumber: id }] },
    select: receiptSelect,
  });
  return receipt ? toRecord(receipt, source) : null;
}

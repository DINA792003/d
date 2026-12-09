import { Router, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { Prisma } from '@prisma/client';
import PDFDocument from 'pdfkit';
import { z } from 'zod';
import { prisma } from '@dct-crm/db';
import { authenticate, AuthRequest } from '../middleware/auth';
import { listOrderBy, listViewConstraint, mergeListWhere } from '../services/listViewService';
import { authorize, authorizeEffectivePermission } from '../middleware/authorization';
import { auditLog } from '../middleware/audit';
import { canAccessLead } from '../services/recordAccess';
import { assignLeadToProjectRoundRobinInTransaction } from '../services/rrQueue';
import { moveLeadToBookedBucket } from '../services/bookedBucket';
import {
  quotationScheduleAmounts,
  quotationPaymentPlanTotal,
} from '@dct-crm/shared';
import { getPicklistFieldConfiguration } from '../services/metadata';
import { recalculateFilesAllottedForBooking } from '../services/salesforceUserRules';
import { createApprovedQuotationUnitFields } from '../services/approvedQuotationPricing';

const router = Router();

// Serializable transactions can be cancelled by PostgreSQL when another request
// (for example a lead import updating the same round-robin queue) commits first:
// 40001 "could not serialize access" or 40P01 deadlock. The whole transaction is
// rolled back in that case, so running it again from the start is safe.
const SERIALIZATION_RETRY_LIMIT = 5;

const isSerializationFailure = (error: unknown) => {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (error.code === 'P2034') return true;
  const databaseCode = (error.meta as { code?: unknown } | undefined)?.code;
  return error.code === 'P2010' && (databaseCode === '40001' || databaseCode === '40P01');
};

async function serializableTransaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await prisma.$transaction(work, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (!isSerializationFailure(error) || attempt >= SERIALIZATION_RETRY_LIMIT) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50 * 2 ** (attempt - 1) + Math.floor(Math.random() * 100)));
    }
  }
}

const receiptInputSchema = z.object({
  bookingId: z.string().min(1),
  receiptDate: z.string().date(),
  receivedFrom: z.string().trim().min(1, 'Received from is required').max(200),
  amount: z.number().finite().positive('Amount must be greater than zero'),
  paymentMode: z.string().trim().min(1).max(100),
  transactionId: z.string().trim().max(120).nullish().transform((value) => value || null),
  receivedDate: z.string().date(),
});
const receiptPurposeSchema = z.enum(['GENERAL', 'BOOKING_ADVANCE']).default('GENERAL');

async function hasActivePaymentMode(tenantId: string, value: string) {
  const configuration = await getPicklistFieldConfiguration(tenantId, 'Receipt', 'paymentMode');
  return Boolean(configuration?.values.some((option) => option.value === value));
}

const dateAtNoonUtc = (value: string) => new Date(`${value}T12:00:00.000Z`);
const pdfDate = (value: Date) => value.toLocaleDateString('en-IN', { timeZone: 'UTC' });
const money = (amount: number) => amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const getBookingAdvanceAmount = (paymentPlan: Prisma.JsonValue) => {
  if (!paymentPlan || typeof paymentPlan !== 'object' || Array.isArray(paymentPlan)) return 0;
  const amount = Number((paymentPlan as Prisma.JsonObject).bookingAdvanceAmount);
  return Number.isFinite(amount) && amount > 0 ? amount : 0;
};
const getMilestoneBaseAmount = (paymentPlan: Prisma.JsonValue, totalPrice: number) => {
  if (paymentPlan && typeof paymentPlan === 'object' && !Array.isArray(paymentPlan)) {
    const savedRemaining = (paymentPlan as Prisma.JsonObject).remainingAmount;
    if (typeof savedRemaining === 'number' || typeof savedRemaining === 'string') {
      const amount = Number(savedRemaining);
      if (Number.isFinite(amount) && amount >= 0) return Math.min(totalPrice, amount);
    }
  }
  return Math.max(0, totalPrice - getBookingAdvanceAmount(paymentPlan));
};
const companyLogo = (filename?: string | null): Buffer | null => {
  if (!filename) return null;
  const safeName = path.basename(filename);
  if (safeName !== filename || !['.png', '.jpg', '.jpeg'].includes(path.extname(safeName).toLowerCase())) return null;
  const logoPath = path.resolve(__dirname, '../../../uploads/logos', safeName);
  return fs.existsSync(logoPath) ? fs.readFileSync(logoPath) : null;
};
const assertUniqueTransactionId = async (
  tx: Prisma.TransactionClient,
  tenantId: string,
  transactionId: string,
) => {
  const existing = await tx.receipt.findFirst({
    where: { tenantId, transactionId },
    select: { id: true },
  });
  if (existing) throw new Error('DUPLICATE_TRANSACTION_ID');
};

const isTransactionIdUniqueConflict = (error: unknown) => {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') return false;
  const target = error.meta?.target;
  return Array.isArray(target)
    ? target.includes('transactionId')
    : typeof target === 'string' && target.includes('transactionId');
};

const getPaidAmount = async (tx: Prisma.TransactionClient, tenantId: string, bookingId: string) => {
  const receipts = await tx.receipt.aggregate({
    where: { tenantId, bookingId, approvalStatus: { in: ['APPROVED', 'ISSUED'] } },
    _sum: { amount: true },
  });
  return receipts._sum.amount || 0;
};
type InstallmentReceipt = {
  amount: number;
  kind: 'MIS_SUBMISSION' | 'CRM_PAYMENT';
  purpose?: 'GENERAL' | 'BOOKING_ADVANCE' | null;
  installmentIndex: number | null;
  receivedDate: Date;
};

const getInstallments = (paymentPlan: Prisma.JsonValue, totalPrice: number) => {
  if (!paymentPlan || typeof paymentPlan !== 'object' || Array.isArray(paymentPlan)) return [];
  const rawInstallments = paymentPlan.installments;
  if (!Array.isArray(rawInstallments)) return [];
  const isVillaSchedule = paymentPlan.calculationMode === 'VILLA_COST_V1';
  const parsed = rawInstallments.map((value, index) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const installment = value as Prisma.JsonObject;
    const percentage = Number(installment.percentage);
    if (!Number.isFinite(percentage) || (percentage <= 0 && !(isVillaSchedule && installment.kind === 'CORPUS_FUND' && percentage === 0))) return null;
    const savedAmount = installment.stageDue;
    if (isVillaSchedule && (typeof savedAmount !== 'number' || !Number.isFinite(savedAmount) || savedAmount < 0)) {
      throw new Error('Invalid saved Villa installment amount');
    }
    const dueDays = Number(installment.dueDays);
    return {
      index,
      milestone: typeof installment.milestone === 'string' ? installment.milestone : `Installment ${index + 1}`,
      percentage,
      savedAmount: typeof savedAmount === 'number' ? savedAmount : undefined,
      dueMonths: Number(installment.dueMonths) || 0,
      ...(installment.dueDays != null && Number.isFinite(dueDays) ? { dueDays } : {}),
      ...(typeof installment.dueText === 'string' && installment.dueText.trim() ? { dueText: installment.dueText } : {}),
    };
  }).filter((installment): installment is NonNullable<typeof installment> => installment !== null);
  const amounts = quotationScheduleAmounts(getMilestoneBaseAmount(paymentPlan, totalPrice), parsed.map((installment) => installment.percentage));
  return parsed.map((installment, index) => ({ ...installment, amount: isVillaSchedule ? installment.savedAmount! : amounts[index] || 0 }));
};

const getInstallmentPaidAmounts = (
  installments: ReturnType<typeof getInstallments>,
  receipts: InstallmentReceipt[],
) => {
  const paid = installments.map(() => 0);
  for (const receipt of [...receipts].sort((a, b) => a.receivedDate.getTime() - b.receivedDate.getTime())) {
    if (receipt.purpose === 'BOOKING_ADVANCE') continue;
    if (receipt.kind === 'CRM_PAYMENT' && receipt.installmentIndex !== null) {
      const index = installments.findIndex((installment) => installment.index === receipt.installmentIndex);
      if (index >= 0) paid[index] += receipt.amount;
      continue;
    }
    let unallocated = receipt.amount;
    for (let index = 0; index < installments.length && unallocated > 0.005; index += 1) {
      const due = Math.max(0, installments[index].amount - paid[index]);
      const allocation = Math.min(due, unallocated);
      paid[index] += allocation;
      unallocated -= allocation;
    }
  }
  return paid;
};

const requireMISReviewer = authorizeEffectivePermission('MIS_APPROVAL_REVIEW', { allowApiKey: false });
const requireFinanceReviewer = authorizeEffectivePermission('FINANCE_APPROVAL_REVIEW', { allowApiKey: false });



const reviewSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  note: z.string().trim().max(1000).optional(),
});

const refundRequestSchema = z.object({
  bookingId: z.string().min(1),
  requestKey: z.string().trim().min(1).max(120),
  customerName: z.string().trim().min(1).max(200),
  customerPhone: z.string().trim().max(40).optional().nullable(),
  customerEmail: z.string().trim().email().max(254).optional().nullable(),
  amount: z.number().finite().positive('Refund amount must be greater than zero'),
  reason: z.string().trim().min(1).max(1000),
  refundReference: z.string().trim().min(1).max(120),
});

const refundReviewSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  note: z.string().trim().max(1000).optional(),
});

const getRefundDetails = {
  lead: { select: { id: true, leadNumber: true, firstName: true, lastName: true, mobile: true, email: true } },
  booking: {
    select: {
      id: true,
      bookingNumber: true,
      status: true,
      project: { select: { name: true } },
      unit: { select: { number: true } },
    },
  },
  createdBy: { select: { id: true, firstName: true, lastName: true } },
  reviewedBy: { select: { id: true, firstName: true, lastName: true } },
} satisfies Prisma.RefundRequestInclude;

router.get(
  '/approvals',
  authenticate,
  requireMISReviewer,
  async (req: AuthRequest, res: Response) => {
    try {
      const where: Prisma.ReceiptWhereInput = {
        tenantId: req.user!.tenantId,
        kind: 'MIS_SUBMISSION',
        approvalStage: { in: ['MIS', 'COMPLETED'] },
      };
      const viewConstraint = await listViewConstraint(req, 'MIS_APPROVAL');
      if (!viewConstraint.ok) return res.status(viewConstraint.status).json({ success: false, error: viewConstraint.error });
      mergeListWhere(where, viewConstraint.where);
      const sorted = listOrderBy('MIS_APPROVAL', req.query.sortBy, req.query.sortOrder || 'desc');
      if (!sorted.ok) return res.status(400).json({ success: false, error: sorted.error });
      const receipts = await prisma.receipt.findMany({
        where,
        include: {
          lead: {
            select: {
              id: true,
              leadNumber: true,
              firstName: true,
              lastName: true,
              company: true,
              mobile: true,
              email: true,
              status: true,
              owner: { select: { id: true, firstName: true, lastName: true, profile: { select: { name: true } } } },
            },
          },
          booking: {
            include: {
              project: { select: { id: true, name: true, address: true, city: true } },
              unit: { select: { id: true, number: true, type: true, area: true, status: true } },
              quotation: {
                include: {
                  siteVisit: { select: { id: true, status: true, scheduledAt: true, completedAt: true } },
                },
              },
            },
          },
          createdBy: { select: { id: true, firstName: true, lastName: true } },
          reviewedBy: { select: { id: true, firstName: true, lastName: true } },
          misReviewedBy: { select: { id: true, firstName: true, lastName: true } },
          financeReviewedBy: { select: { id: true, firstName: true, lastName: true } },
        },
        orderBy: (sorted.orderBy || { approvalSubmittedAt: 'desc' }) as { approvalSubmittedAt: 'desc' },
        take: 100,
      });
      return res.json({ success: true, data: receipts });
    } catch (error) {
      console.error('Failed to fetch MIS approval packets:', error);
      return res.status(500).json({ success: false, error: 'Failed to fetch approval packets' });
    }
  },
);

router.post(
  '/approvals/:receiptId/review',
  authenticate,
  requireMISReviewer,
  async (req: AuthRequest, res: Response) => {
    try {
      const input = reviewSchema.parse(req.body);
      const { tenantId, id: reviewerId } = req.user!;
      const result = await serializableTransaction(async (tx) => {
        const receipt = await tx.receipt.findFirst({
          where: { id: req.params.receiptId, tenantId },
          include: {
            booking: { select: { id: true, leadId: true, projectId: true, unitId: true, status: true, ownerId: true } },
          },
        });
        if (!receipt) throw new Error('RECEIPT_NOT_FOUND');
        if (receipt.kind !== 'MIS_SUBMISSION' || receipt.approvalStage !== 'MIS') throw new Error('NOT_MIS_SUBMISSION');
        if (receipt.approvalStatus !== 'PENDING_APPROVAL') throw new Error('RECEIPT_ALREADY_REVIEWED');

        const updated = await tx.receipt.updateMany({
          where: { id: receipt.id, tenantId, approvalStatus: 'PENDING_APPROVAL', approvalStage: 'MIS' },
          data: {
            approvalStatus: input.decision === 'APPROVE' ? 'PENDING_APPROVAL' : 'REJECTED',
            approvalStage: input.decision === 'APPROVE' ? 'FINANCE' : 'COMPLETED',
            misApprovalStatus: input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
            ...(input.decision === 'APPROVE' ? { financeApprovalStatus: 'PENDING_APPROVAL' as const } : {}),
            misReviewedById: reviewerId,
            misReviewedAt: new Date(),
            misApprovalNote: input.note || null,
            approvalReviewedAt: new Date(),
            reviewedById: reviewerId,
            approvalNote: input.note || null,
          },
        });
        if (updated.count !== 1) throw new Error('RECEIPT_ALREADY_REVIEWED');

        if (input.decision === 'APPROVE') {
          if (receipt.booking.status !== 'RESERVED') throw new Error('BOOKING_NOT_RESERVED');
          const assignment = await assignLeadToProjectRoundRobinInTransaction(tx, {
            tenantId,
            leadId: receipt.booking.leadId,
            projectId: receipt.booking.projectId,
            userType: 'CRM',
            actorId: reviewerId,
            reason: `MIS approved receipt ${receipt.receiptNumber}; assigned to CRM by round robin`,
            leadStatus: 'BOOKED',
          });
          const bucketAssignment = await moveLeadToBookedBucket(
            receipt.booking.leadId,
            'booking',
            tx,
            reviewerId,
          );
          const booked = await tx.booking.updateMany({
            where: { id: receipt.booking.id, tenantId, status: 'RESERVED' },
            data: { status: 'BOOKED', ownerId: assignment.assignedUserId },
          });
          if (booked.count !== 1) throw new Error('BOOKING_NOT_RESERVED');
          const bookedUnit = await tx.unit.updateMany({
            where: { id: receipt.booking.unitId, tenantId, status: 'RESERVED' },
            data: { status: 'BOOKED' },
          });
          if (bookedUnit.count !== 1) throw new Error('UNIT_NOT_RESERVED');
          // Flow Active_Booking_Count_for_CRM_User: owner changed -> recalculate files allotted for new and previous owner
          await recalculateFilesAllottedForBooking(tx, {
            tenantId, bookingId: receipt.booking.id, previousOwnerId: receipt.booking.ownerId, event: 'booking owner changed (MIS approval)',
          });
          return {
            status: 'PENDING_APPROVAL' as const,
            approvalStage: 'FINANCE' as const,
            assignment,
            bucketAssignment,
          };
        }

        if (receipt.booking.status === 'RESERVED') {
          const cancelledBooking = await tx.booking.updateMany({
            where: { id: receipt.booking.id, tenantId, status: 'RESERVED' },
            data: { status: 'CANCELLED', bookingStage: 'CANCELLED' },
          });
          if (cancelledBooking.count === 1) {
            await recalculateFilesAllottedForBooking(tx, { tenantId, bookingId: receipt.booking.id, event: 'booking cancelled (MIS rejection)' });
            await tx.unit.updateMany({
              where: { id: receipt.booking.unitId, tenantId, status: 'RESERVED' },
              data: { status: 'AVAILABLE' },
            });
          }
        }
        return { status: 'REJECTED' as const, approvalStage: 'COMPLETED' as const, assignment: null, bucketAssignment: null };
      });

      await auditLog(tenantId, reviewerId, 'UPDATE', 'Receipt', req.params.receiptId, undefined, {
        approvalStatus: result.status,
        approvalStage: result.approvalStage,
        note: input.note || null,
        assignedCRMUserId: result.assignment?.assignedUserId || null,
        bookedBucketOwnerId: result.bucketAssignment?.owner?.id || null,
        bookedBucketMoved: result.bucketAssignment?.moved || false,
      }, req.ip);
      return res.json({ success: true, data: result });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ success: false, error: error.issues[0]?.message || 'Invalid review decision' });
      }
      if (error instanceof Error && error.message === 'RECEIPT_NOT_FOUND') {
        return res.status(404).json({ success: false, error: 'Approval packet not found' });
      }
      if (error instanceof Error && error.message === 'RECEIPT_ALREADY_REVIEWED') {
        return res.status(409).json({ success: false, error: 'This packet has already been reviewed' });
      }
      if (error instanceof Error && error.message === 'NOT_MIS_SUBMISSION') {
        return res.status(409).json({ success: false, error: 'Only MIS-submitted receipts can be reviewed' });
      }
      if (error instanceof Error && error.message === 'BOOKING_NOT_RESERVED') {
        return res.status(409).json({ success: false, error: 'This booking is no longer active and cannot be approved' });
      }
      if (error instanceof Error && error.message === 'UNIT_NOT_RESERVED') {
        return res.status(409).json({ success: false, error: 'The associated unit is no longer reserved and cannot be marked booked' });
      }
      if (error instanceof Error && (error.message.startsWith('RR_') || error.message.startsWith('NO_ELIGIBLE_RR_MEMBER:'))) {
        return res.status(409).json({ success: false, error: 'The CRM round-robin queue is not ready. Configure an active CRM queue before approving this packet.' });
      }
      if (isSerializationFailure(error)) {
        return res.status(409).json({ success: false, error: 'This packet changed while it was being reviewed. Refresh and try again.' });
      }
      console.error('Failed to review MIS approval packet:', error);
      return res.status(500).json({ success: false, error: 'Failed to review approval packet' });
    }
  },
);

router.get(
  '/finance-approvals',
  authenticate,
  requireFinanceReviewer,
  async (req: AuthRequest, res: Response) => {
    try {
      const receipts = await prisma.receipt.findMany({
        where: { tenantId: req.user!.tenantId },
        include: {
          lead: {
            select: {
              id: true,
              leadNumber: true,
              firstName: true,
              lastName: true,
              company: true,
              mobile: true,
              email: true,
              status: true,
            },
          },
          booking: {
            include: {
              project: { select: { id: true, name: true, address: true, city: true } },
              unit: { select: { id: true, number: true, type: true, area: true, status: true } },
              quotation: {
                select: {
                  quotationNumber: true,
                  customerName: true,
                  totalPrice: true,
                  siteVisit: { select: { status: true, scheduledAt: true, completedAt: true } },
                },
              },
            },
          },
          createdBy: { select: { id: true, firstName: true, lastName: true } },
          reviewedBy: { select: { id: true, firstName: true, lastName: true } },
          misReviewedBy: { select: { id: true, firstName: true, lastName: true } },
          financeReviewedBy: { select: { id: true, firstName: true, lastName: true } },
        },
        orderBy: [{ approvalSubmittedAt: 'desc' }, { createdAt: 'desc' }],
      });
      return res.json({ success: true, data: receipts });
    } catch (error) {
      console.error('Failed to fetch Finance approval receipts:', error);
      return res.status(500).json({ success: false, error: 'Failed to fetch Finance approval receipts' });
    }
  },
);

router.post(
  '/finance-approvals/:receiptId/review',
  authenticate,
  requireFinanceReviewer,
  async (req: AuthRequest, res: Response) => {
    try {
      const input = reviewSchema.parse(req.body);
      const { tenantId, id: reviewerId } = req.user!;
      const result = await serializableTransaction(async (tx) => {
        const receipt = await tx.receipt.findFirst({
          where: { id: req.params.receiptId, tenantId },
          select: {
            id: true,
            receiptNumber: true,
            amount: true,
            kind: true,
            approvalStatus: true,
            approvalStage: true,
            misApprovalStatus: true,
            bookingId: true,
            booking: {
              select: {
                status: true,
                unitId: true,
                lead: { select: { status: true } },
                quotation: {
                  select: {
                    id: true,
                    quotationNumber: true,
                    area: true,
                    villaType: true,
                    facing: true,
                    villaLandArea: true,
                    commonLandArea: true,
                    totalVillaLandArea: true,
                    landRate: true,
                    landDiscountPerSqFt: true,
                    originalLandCost: true,
                    landDiscountAmount: true,
                    finalLandRate: true,
                    finalLandCost: true,
                    villaBuildupArea: true,
                    commonBuildupArea: true,
                    totalVillaSaleableArea: true,
                    buildupRate: true,
                    buildupDiscountPerSqFt: true,
                    plcPerSqFt: true,
                    originalBuildupCost: true,
                    buildupDiscountAmount: true,
                    totalPlcAmount: true,
                    finalBuildupRate: true,
                    finalBuildupCost: true,
                    carpetArea: true,
                    originalVillaCost: true,
                    totalDiscountAmount: true,
                    finalVillaAmount: true,
                    pricePerSqFt: true,
                    basePrice: true,
                    plcAmount: true,
                    discountAmount: true,
                    gstPercent: true,
                    gstAmount: true,
                    totalPrice: true,
                    corpusFundAmount: true,
                    paymentPlan: true,
                  },
                },
              },
            },
          },
        });
        if (!receipt) throw new Error('RECEIPT_NOT_FOUND');
        if (receipt.approvalStage !== 'FINANCE') throw new Error('NOT_FINANCE_PENDING');
        if (receipt.approvalStatus !== 'PENDING_APPROVAL') throw new Error('RECEIPT_ALREADY_REVIEWED');

        if (input.decision === 'APPROVE') {
          const quotation = receipt.booking?.quotation;
          const quotationTotal = quotation ? quotationPaymentPlanTotal(quotation.totalPrice, quotation.paymentPlan) : undefined;
          if (quotationTotal === null || quotationTotal === undefined || !Number.isFinite(quotationTotal)) {
            throw new Error('QUOTATION_TOTAL_NOT_SET');
          }
          const [paidReceipts, approvedRefunds] = await Promise.all([
            tx.receipt.aggregate({
              where: {
                tenantId,
                bookingId: receipt.bookingId,
                approvalStatus: { in: ['APPROVED', 'ISSUED'] },
              },
              _sum: { amount: true },
            }),
            tx.refundRequest.aggregate({
              where: { tenantId, bookingId: receipt.bookingId, status: 'APPROVED' },
              _sum: { amount: true },
            }),
          ]);
          const alreadyPaid = Math.max(
            0,
            (paidReceipts._sum.amount || 0) - (approvedRefunds._sum.amount || 0),
          );
          const remainingBalance = Math.max(0, quotationTotal - alreadyPaid);
          if (receipt.amount > remainingBalance + 0.005) {
            throw new Error('RECEIPT_EXCEEDS_QUOTATION_BALANCE');
          }
        }

        const now = new Date();
        const approvalStatus = input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
        const updated = await tx.receipt.updateMany({
          where: {
            id: receipt.id,
            tenantId,
            approvalStatus: 'PENDING_APPROVAL',
            approvalStage: 'FINANCE',
          },
          data: {
            approvalStatus,
            approvalStage: 'COMPLETED',
            financeApprovalStatus: approvalStatus,
            financeReviewedById: reviewerId,
            financeReviewedAt: now,
            financeApprovalNote: input.note || null,
            approvalReviewedAt: now,
            reviewedById: reviewerId,
            approvalNote: input.note || null,
          },
        });
        if (updated.count !== 1) throw new Error('RECEIPT_ALREADY_REVIEWED');
        let unitPricingTagged = false;
        const booking = receipt.booking;
        if (
          input.decision === 'APPROVE'
          && receipt.kind === 'MIS_SUBMISSION'
          && receipt.misApprovalStatus === 'APPROVED'
          && booking?.lead.status === 'BOOKED'
          && ['BOOKED', 'CONFIRMED'].includes(booking.status)
          && booking.quotation
        ) {
          const unitUpdate = await tx.unit.updateMany({
            where: { id: booking.unitId, tenantId },
            data: {
              ...createApprovedQuotationUnitFields(booking.quotation, now),
              updatedById: reviewerId,
            },
          });
          if (unitUpdate.count !== 1) throw new Error('UNIT_NOT_FOUND');
          unitPricingTagged = true;
        }
        return { status: approvalStatus, approvalStage: 'COMPLETED' as const, unitPricingTagged };
      });

      await auditLog(tenantId, reviewerId, 'UPDATE', 'Receipt', req.params.receiptId, undefined, {
        approvalStatus: result.status,
        approvalStage: result.approvalStage,
        decision: input.decision,
        note: input.note || null,
        unitPricingTagged: result.unitPricingTagged,
      }, req.ip);
      return res.json({ success: true, data: result });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ success: false, error: error.issues[0]?.message || 'Invalid review decision' });
      }
      if (error instanceof Error && error.message === 'RECEIPT_NOT_FOUND') {
        return res.status(404).json({ success: false, error: 'Receipt not found' });
      }
      if (error instanceof Error && error.message === 'QUOTATION_TOTAL_NOT_SET') {
        return res.status(409).json({ success: false, error: 'Link a quotation with a total price before approving this receipt' });
      }
      if (error instanceof Error && error.message === 'RECEIPT_EXCEEDS_QUOTATION_BALANCE') {
        return res.status(409).json({ success: false, error: 'Receipt amount exceeds the remaining quotation balance' });
      }
      if (error instanceof Error && error.message === 'NOT_FINANCE_PENDING') {
        return res.status(409).json({ success: false, error: 'This receipt is not awaiting Finance approval' });
      }
      if (error instanceof Error && error.message === 'UNIT_NOT_FOUND') {
        return res.status(409).json({ success: false, error: 'The booked Unit linked to this quotation no longer exists' });
      }
      if (error instanceof Error && error.message === 'RECEIPT_ALREADY_REVIEWED') {
        return res.status(409).json({ success: false, error: 'This receipt has already been reviewed' });
      }
      if (isSerializationFailure(error)) {
        return res.status(409).json({ success: false, error: 'The quotation payment balance changed during review. Refresh and try again.' });
      }
      console.error('Failed to review Finance receipt:', error);
      return res.status(500).json({ success: false, error: 'Failed to review Finance receipt' });
    }
  },
);

router.get(
  '/lead/:leadId',
  authenticate,
  authorize('Lead', 'read'),
  async (req: AuthRequest, res: Response) => {
    try {
      const { tenantId } = req.user!;
      const lead = await prisma.lead.findFirst({
        where: { id: req.params.leadId, tenantId },
        select: { id: true, tenantId: true, ownerId: true, creatorId: true },
      });
      if (!lead) return res.status(404).json({ success: false, error: 'Lead not found' });
      if (!(await canAccessLead(req.user!, lead))) {
        return res.status(403).json({ success: false, error: 'You do not have access to this lead' });
      }

      const receipts = await prisma.receipt.findMany({
        where: { tenantId, leadId: lead.id },
        include: {
          lead: { select: { id: true, leadNumber: true, firstName: true, lastName: true } },
          booking: {
            select: {
              id: true,
              bookingNumber: true,
              bookingAmount: true,
              quotation: { select: { quotationNumber: true, totalPrice: true } },
              project: { select: { name: true } },
              unit: { select: { number: true, area: true } },
            },
          },
          createdBy: { select: { id: true, firstName: true, lastName: true } },
          reviewedBy: { select: { id: true, firstName: true, lastName: true } },
          misReviewedBy: { select: { id: true, firstName: true, lastName: true } },
          financeReviewedBy: { select: { id: true, firstName: true, lastName: true } },
        },
        orderBy: [{ receiptDate: 'desc' }, { createdAt: 'desc' }],
      });
      return res.json({ success: true, data: receipts });
    } catch (error) {
      console.error('Failed to fetch lead receipts:', error);
      return res.status(500).json({ success: false, error: 'Failed to fetch receipts' });
    }
  },
);

router.post(
  '/lead/:leadId',
  authenticate,
  authorize('Lead', 'edit'),
  async (req: AuthRequest, res: Response) => {
    try {
      const input = receiptInputSchema.extend({ purpose: receiptPurposeSchema }).parse(req.body);
      const { tenantId, id: userId } = req.user!;
      if (!(await hasActivePaymentMode(tenantId, input.paymentMode))) {
        return res.status(400).json({ success: false, error: 'Select an active payment mode' });
      }
      const lead = await prisma.lead.findFirst({
        where: { id: req.params.leadId, tenantId },
      });
      if (!lead) return res.status(404).json({ success: false, error: 'Lead not found' });
      if (!(await canAccessLead(req.user!, lead))) {
        return res.status(403).json({ success: false, error: 'You do not have access to this lead' });
      }

      const receipt = await serializableTransaction(async (tx) => {
        if (input.transactionId) await assertUniqueTransactionId(tx, tenantId, input.transactionId);
        const previousLeadReceipt = await tx.receipt.findFirst({
          where: { tenantId, leadId: lead.id },
          select: { id: true },
        });
        const isFirstLeadReceipt = !previousLeadReceipt;
        const booking = await tx.booking.findFirst({
          where: {
            id: input.bookingId,
            tenantId,
            leadId: lead.id,
            status: isFirstLeadReceipt ? 'RESERVED' : { in: ['RESERVED', 'BOOKED'] },
          },
          include: {
              quotation: { select: { totalPrice: true, paymentPlan: true } },
          },
        });
        if (!booking) throw new Error('BOOKING_NOT_FOUND');

        const [existingReceipts, sequence] = await Promise.all([
          tx.receipt.aggregate({
            where: { tenantId, bookingId: booking.id, approvalStatus: { in: ['PENDING_APPROVAL', 'APPROVED', 'ISSUED'] } },
            _sum: { amount: true },
          }),
          tx.sequence.upsert({
            where: { tenantId_type: { tenantId, type: 'RECEIPT' } },
            update: { nextValue: { increment: 1 } },
            create: { tenantId, type: 'RECEIPT', nextValue: 1 },
          }),
        ]);

        const alreadyReceived = existingReceipts._sum.amount || 0;
        if (alreadyReceived + input.amount > quotationPaymentPlanTotal(booking.quotation.totalPrice, booking.quotation.paymentPlan) + 0.005) {
          throw new Error('RECEIPT_EXCEEDS_BALANCE');
        }
        if (input.purpose === 'BOOKING_ADVANCE') {
          const bookingAdvanceAmount = getBookingAdvanceAmount(booking.quotation.paymentPlan);
          if (bookingAdvanceAmount <= 0) throw new Error('BOOKING_ADVANCE_NOT_CONFIGURED');
          const priorAdvanceReceipts = await tx.receipt.aggregate({
            where: {
              tenantId,
              bookingId: booking.id,
              purpose: 'BOOKING_ADVANCE',
              approvalStatus: { in: ['PENDING_APPROVAL', 'APPROVED', 'ISSUED'] },
            },
            _sum: { amount: true },
          });
          if ((priorAdvanceReceipts._sum.amount || 0) + input.amount > bookingAdvanceAmount + 0.005) {
            throw new Error('RECEIPT_EXCEEDS_BOOKING_ADVANCE');
          }
        }

        const receiptNumber = `RC-${new Date().getFullYear()}-${String(sequence.nextValue).padStart(6, '0')}`;
        return tx.receipt.create({
          data: {
            tenantId,
            leadId: lead.id,
            bookingId: booking.id,
            createdById: userId,
            receiptNumber,
            receiptDate: dateAtNoonUtc(input.receiptDate),
            receivedFrom: input.receivedFrom,
            amount: input.amount,
            purpose: input.purpose,
            paymentMode: input.paymentMode,
            transactionId: input.transactionId,
            receivedDate: dateAtNoonUtc(input.receivedDate),
            kind: isFirstLeadReceipt ? 'MIS_SUBMISSION' : 'CRM_PAYMENT',
            approvalStatus: 'PENDING_APPROVAL',
            approvalStage: isFirstLeadReceipt ? 'MIS' : 'FINANCE',
            ...(isFirstLeadReceipt
              ? { misApprovalStatus: 'PENDING_APPROVAL' }
              : { financeApprovalStatus: 'PENDING_APPROVAL' }),
            approvalSubmittedAt: new Date(),
          },
          include: {
            booking: {
              select: {
                id: true,
                bookingNumber: true,
                project: { select: { name: true } },
                unit: { select: { number: true, area: true } },
              },
            },
            createdBy: { select: { id: true, firstName: true, lastName: true } },
          },
        });
      });

      await auditLog(tenantId, userId, 'CREATE', 'Receipt', receipt.id, undefined, {
        receiptNumber: receipt.receiptNumber,
        bookingId: receipt.bookingId,
        kind: receipt.kind,
        purpose: receipt.purpose,
        approvalStage: receipt.approvalStage,
        amount: receipt.amount,
        paymentMode: receipt.paymentMode,
      }, req.ip);
      return res.status(201).json({ success: true, data: receipt });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({
          success: false,
          field: error.issues[0]?.path.join('.'),
          error: error.issues[0]?.message || 'Invalid receipt details',
        });
      }
      if (error instanceof Error && error.message === 'BOOKING_NOT_FOUND') {
        return res.status(404).json({ success: false, error: 'An active booking is required to create a receipt' });
      }
      if (error instanceof Error && error.message === 'RECEIPT_EXCEEDS_BALANCE') {
        return res.status(409).json({ success: false, error: 'Receipt amount exceeds the remaining quotation balance' });
      }
      if (error instanceof Error && error.message === 'BOOKING_ADVANCE_NOT_CONFIGURED') {
        return res.status(409).json({ success: false, error: 'No booking advance is configured on this quotation' });
      }
      if (error instanceof Error && error.message === 'RECEIPT_EXCEEDS_BOOKING_ADVANCE') {
        return res.status(409).json({ success: false, error: 'Receipt amount exceeds the remaining booking advance' });
      }
      if (
        (error instanceof Error && error.message === 'DUPLICATE_TRANSACTION_ID')
        || isTransactionIdUniqueConflict(error)
      ) {
        return res.status(409).json({ success: false, field: 'transactionId', error: 'This transaction ID has already been used in this tenant' });
      }
      if (isSerializationFailure(error)) {
        return res.status(409).json({ success: false, error: 'The payment balance changed. Refresh the receipt and try again.' });
      }
      console.error('Failed to create receipt:', error);
      return res.status(500).json({ success: false, error: 'Failed to create receipt' });
    }
  },
);

router.post(
  '/lead/:leadId/bookings/:bookingId/customer-receipt',
  authenticate,
  authorizeEffectivePermission('CRM_RECEIPT_CREATE'),
  async (req: AuthRequest, res: Response) => {
    try {
      const input = receiptInputSchema.omit({ bookingId: true, amount: true }).extend({
        amount: z.number().finite().positive('Amount must be greater than zero'),
        purpose: receiptPurposeSchema,
        installmentIndex: z.number().int().min(0).optional(),
      }).parse(req.body);
      const { tenantId, id: userId } = req.user!;
      if (!(await hasActivePaymentMode(tenantId, input.paymentMode))) {
        return res.status(400).json({ success: false, error: 'Select an active payment mode' });
      }
      const lead = await prisma.lead.findFirst({
        where: { id: req.params.leadId, tenantId },
      });
      if (!lead) return res.status(404).json({ success: false, error: 'Lead not found' });
      if (!(await canAccessLead(req.user!, lead))) {
        return res.status(403).json({ success: false, error: 'You do not have access to this lead' });
      }

      const receipt = await serializableTransaction(async (tx) => {
        if (input.transactionId) await assertUniqueTransactionId(tx, tenantId, input.transactionId);
        const booking = await tx.booking.findFirst({
          where: { id: req.params.bookingId, tenantId, leadId: lead.id, status: { in: ['RESERVED', 'BOOKED'] } },
          include: { quotation: { select: { totalPrice: true, paymentPlan: true } } },
        });
        if (!booking) throw new Error('BOOKING_NOT_FOUND');

        const initialPayment = await tx.receipt.findFirst({
          where: {
            tenantId,
            leadId: lead.id,
            kind: 'MIS_SUBMISSION',
            misApprovalStatus: 'APPROVED',
          },
          select: { id: true },
        });
        if (!initialPayment) throw new Error('MIS_RECEIPT_NOT_APPROVED');

        const paidReceipts = await tx.receipt.findMany({
          where: {
            tenantId,
            bookingId: booking.id,
            approvalStatus: { in: ['PENDING_APPROVAL', 'APPROVED', 'ISSUED'] },
          },
          select: { amount: true, kind: true, purpose: true, installmentIndex: true, receivedDate: true },
        });
        const approvedRefunds = await tx.refundRequest.aggregate({
          where: { tenantId, bookingId: booking.id, status: 'APPROVED' },
          _sum: { amount: true },
        });
        const refundedAmount = approvedRefunds._sum.amount || 0;
        const alreadyPaid = Math.max(0, paidReceipts.reduce((total, receipt) => total + receipt.amount, 0) - refundedAmount);
        const remainingBalance = Math.max(0, quotationPaymentPlanTotal(booking.quotation.totalPrice, booking.quotation.paymentPlan) - alreadyPaid);
        if (remainingBalance <= 0.005) throw new Error('BALANCE_ALREADY_PAID');
        if (input.amount > remainingBalance + 0.005) throw new Error('RECEIPT_EXCEEDS_BALANCE');
        if (input.purpose === 'BOOKING_ADVANCE') {
          if (input.installmentIndex !== undefined) throw new Error('BOOKING_ADVANCE_CANNOT_BE_INSTALLMENT');
          const bookingAdvanceAmount = getBookingAdvanceAmount(booking.quotation.paymentPlan);
          if (bookingAdvanceAmount <= 0) throw new Error('BOOKING_ADVANCE_NOT_CONFIGURED');
          const reservedAdvance = paidReceipts
            .filter((receipt) => receipt.purpose === 'BOOKING_ADVANCE')
            .reduce((total, receipt) => total + receipt.amount, 0);
          if (reservedAdvance + input.amount > bookingAdvanceAmount + 0.005) {
            throw new Error('RECEIPT_EXCEEDS_BOOKING_ADVANCE');
          }
        }
        if (input.installmentIndex !== undefined) {
          const installments = getInstallments(booking.quotation.paymentPlan, booking.quotation.totalPrice);
          const installment = installments.find((item) => item.index === input.installmentIndex);
          if (!installment) throw new Error('INSTALLMENT_NOT_FOUND');
          const paidByInstallment = getInstallmentPaidAmounts(installments, paidReceipts);
          let refundToAllocate = refundedAmount;
          for (let index = paidByInstallment.length - 1; index >= 0 && refundToAllocate > 0.005; index -= 1) {
            const reduction = Math.min(paidByInstallment[index], refundToAllocate);
            paidByInstallment[index] -= reduction;
            refundToAllocate -= reduction;
          }
          const installmentBalance = Math.max(0, installment.amount - (paidByInstallment[input.installmentIndex] || 0));
          if (installmentBalance <= 0.005) throw new Error('INSTALLMENT_ALREADY_PAID');
          if (input.amount > installmentBalance + 0.005) throw new Error('RECEIPT_EXCEEDS_INSTALLMENT');
        }

        const sequence = await tx.sequence.upsert({
          where: { tenantId_type: { tenantId, type: 'RECEIPT' } },
          update: { nextValue: { increment: 1 } },
          create: { tenantId, type: 'RECEIPT', nextValue: 1 },
        });
        const receiptNumber = `RC-${new Date().getFullYear()}-${String(sequence.nextValue).padStart(6, '0')}`;
        return tx.receipt.create({
          data: {
            tenantId,
            leadId: lead.id,
            bookingId: booking.id,
            createdById: userId,
            receiptNumber,
            receiptDate: dateAtNoonUtc(input.receiptDate),
            receivedFrom: input.receivedFrom,
            amount: input.amount,
            purpose: input.purpose,
            paymentMode: input.paymentMode,
            transactionId: input.transactionId,
            receivedDate: dateAtNoonUtc(input.receivedDate),
            kind: 'CRM_PAYMENT',
            approvalStatus: 'PENDING_APPROVAL',
            approvalStage: 'FINANCE',
            financeApprovalStatus: 'PENDING_APPROVAL',
            installmentIndex: input.installmentIndex ?? null,
          },
          include: {
            booking: {
              select: {
                id: true,
                bookingNumber: true,
                project: { select: { name: true } },
                unit: { select: { number: true, area: true } },
              },
            },
            createdBy: { select: { id: true, firstName: true, lastName: true } },
          },
        });
      });

      await auditLog(tenantId, userId, 'CREATE', 'Receipt', receipt.id, undefined, {
        receiptNumber: receipt.receiptNumber,
        bookingId: req.params.bookingId,
        kind: 'CRM_PAYMENT',
        purpose: receipt.purpose,
        amount: receipt.amount,
        paymentMode: receipt.paymentMode,
      }, req.ip);
      return res.status(201).json({ success: true, data: receipt });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ success: false, error: error.issues[0]?.message || 'Invalid receipt details' });
      }
      if (error instanceof Error && error.message === 'BOOKING_NOT_FOUND') {
        return res.status(404).json({ success: false, error: 'An active reserved booking is required' });
      }
      if (error instanceof Error && error.message === 'MIS_RECEIPT_NOT_APPROVED') {
        return res.status(409).json({ success: false, error: 'The initial receipt must be approved by MIS first' });
      }
      if (error instanceof Error && error.message === 'BALANCE_ALREADY_PAID') {
        return res.status(409).json({ success: false, error: 'The quotation balance is already paid' });
      }
      if (error instanceof Error && error.message === 'INSTALLMENT_NOT_FOUND') {
        return res.status(404).json({ success: false, error: 'The selected quotation installment was not found' });
      }
      if (error instanceof Error && error.message === 'INSTALLMENT_ALREADY_PAID') {
        return res.status(409).json({ success: false, error: 'The selected installment is already fully paid' });
      }
      if (error instanceof Error && error.message === 'RECEIPT_EXCEEDS_INSTALLMENT') {
        return res.status(409).json({ success: false, error: 'Payment exceeds the selected installment balance' });
      }
      if (error instanceof Error && error.message === 'RECEIPT_EXCEEDS_BALANCE') {
        return res.status(409).json({ success: false, error: 'Payment exceeds the remaining quotation balance' });
      }
      if (error instanceof Error && error.message === 'BOOKING_ADVANCE_NOT_CONFIGURED') {
        return res.status(409).json({ success: false, error: 'No booking advance is configured on this quotation' });
      }
      if (error instanceof Error && error.message === 'RECEIPT_EXCEEDS_BOOKING_ADVANCE') {
        return res.status(409).json({ success: false, error: 'Payment exceeds the remaining booking advance' });
      }
      if (error instanceof Error && error.message === 'BOOKING_ADVANCE_CANNOT_BE_INSTALLMENT') {
        return res.status(400).json({ success: false, error: 'A booking advance cannot be assigned to an installment' });
      }
      if (
        (error instanceof Error && error.message === 'DUPLICATE_TRANSACTION_ID')
        || isTransactionIdUniqueConflict(error)
      ) {
        return res.status(409).json({ success: false, field: 'transactionId', error: 'This transaction ID has already been used in this tenant' });
      }
      if (isSerializationFailure(error)) {
        return res.status(409).json({ success: false, error: 'The payment balance changed. Refresh and try again.' });
      }
      console.error('Failed to create CRM customer receipt:', error);
      return res.status(500).json({ success: false, error: 'Failed to create customer receipt' });
    }
  },
);

router.get(
  '/lead/:leadId/refunds',
  authenticate,
  authorize('Lead', 'read'),
  async (req: AuthRequest, res: Response) => {
    try {
      const { tenantId } = req.user!;
      const lead = await prisma.lead.findFirst({
        where: { id: req.params.leadId, tenantId },
        select: { id: true, tenantId: true, ownerId: true, creatorId: true },
      });
      if (!lead) return res.status(404).json({ success: false, error: 'Lead not found' });
      if (!(await canAccessLead(req.user!, lead))) {
        return res.status(403).json({ success: false, error: 'You do not have access to this lead' });
      }
      const refunds = await prisma.refundRequest.findMany({
        where: { tenantId, leadId: lead.id },
        include: getRefundDetails,
        orderBy: [{ submittedAt: 'desc' }, { createdAt: 'desc' }],
      });
      return res.json({ success: true, data: refunds });
    } catch (error) {
      console.error('Failed to fetch refund requests:', error);
      return res.status(500).json({ success: false, error: 'Failed to fetch refund requests' });
    }
  },
);

router.post(
  '/lead/:leadId/refunds',
  authenticate,
  authorizeEffectivePermission('CRM_RECEIPT_CREATE'),
  async (req: AuthRequest, res: Response) => {
    try {
      const input = refundRequestSchema.parse(req.body);
      const { tenantId, id: userId } = req.user!;
      const lead = await prisma.lead.findFirst({
        where: { id: req.params.leadId, tenantId },
        select: { id: true, tenantId: true, ownerId: true, creatorId: true },
      });
      if (!lead) return res.status(404).json({ success: false, error: 'Lead not found' });
      if (!(await canAccessLead(req.user!, lead))) {
        return res.status(403).json({ success: false, error: 'You do not have access to this lead' });
      }

      const result = await serializableTransaction(async (tx) => {
        const existingKey = await tx.refundRequest.findFirst({
          where: { tenantId, requestKey: input.requestKey },
          include: getRefundDetails,
        });
        if (existingKey) {
          const sameRequest = existingKey.leadId === lead.id
            && existingKey.bookingId === input.bookingId
            && existingKey.customerName === input.customerName
            && existingKey.customerPhone === (input.customerPhone || null)
            && existingKey.customerEmail === (input.customerEmail || null)
            && existingKey.amount === input.amount
            && existingKey.reason === input.reason
            && existingKey.refundReference === input.refundReference;
          if (!sameRequest) throw new Error('IDEMPOTENCY_KEY_REUSED');
          return { refund: existingKey, created: false };
        }

        const booking = await tx.booking.findFirst({
          where: { id: input.bookingId, tenantId, leadId: lead.id, status: { in: ['BOOKED', 'CONFIRMED'] } },
          select: { id: true },
        });
        if (!booking) throw new Error('REFUND_ELIGIBLE_BOOKING_REQUIRED');

        const duplicateReference = await tx.refundRequest.findFirst({
          where: { tenantId, refundReference: input.refundReference },
          select: { id: true },
        });
        if (duplicateReference) throw new Error('DUPLICATE_REFUND_REFERENCE');

        const [paidAmount, priorRefunds] = await Promise.all([
          getPaidAmount(tx, tenantId, booking.id),
          tx.refundRequest.aggregate({
            where: {
              tenantId,
              bookingId: booking.id,
              status: { in: ['PENDING_APPROVAL', 'APPROVED'] },
            },
            _sum: { amount: true },
          }),
        ]);
        const available = Math.max(0, paidAmount - (priorRefunds._sum.amount || 0));
        if (input.amount > available + 0.005) throw new Error('REFUND_EXCEEDS_BALANCE');

        const refund = await tx.refundRequest.create({
          data: {
            tenantId,
            leadId: lead.id,
            bookingId: booking.id,
            createdById: userId,
            requestKey: input.requestKey,
            customerName: input.customerName,
            customerPhone: input.customerPhone || null,
            customerEmail: input.customerEmail || null,
            amount: input.amount,
            reason: input.reason,
            refundReference: input.refundReference,
            status: 'PENDING_APPROVAL',
          },
          include: getRefundDetails,
        });
        return { refund, created: true };
      });

      if (result.created) {
        await auditLog(tenantId, userId, 'CREATE', 'RefundRequest', result.refund.id, undefined, {
          bookingId: result.refund.bookingId,
          amount: result.refund.amount,
          refundReference: result.refund.refundReference,
          status: result.refund.status,
        }, req.ip);
      }
      return res.status(result.created ? 201 : 200).json({ success: true, data: result.refund });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({
          success: false,
          field: error.issues[0]?.path.join('.'),
          error: error.issues[0]?.message || 'Invalid refund request',
        });
      }
      if (error instanceof Error && error.message === 'REFUND_ELIGIBLE_BOOKING_REQUIRED') {
        return res.status(409).json({ success: false, error: 'A MIS-approved booking is required to request a refund' });
      }
      if (error instanceof Error && error.message === 'REFUND_EXCEEDS_BALANCE') {
        return res.status(409).json({ success: false, error: 'Refund amount exceeds the remaining approved payment balance' });
      }
      if (error instanceof Error && error.message === 'DUPLICATE_REFUND_REFERENCE') {
        return res.status(409).json({ success: false, field: 'refundReference', error: 'This refund reference has already been used in this tenant' });
      }
      if (error instanceof Error && error.message === 'IDEMPOTENCY_KEY_REUSED') {
        return res.status(409).json({ success: false, field: 'requestKey', error: 'This request key was already used for different refund details' });
      }
      if (isSerializationFailure(error)) {
        return res.status(409).json({ success: false, error: 'The payment balance changed. Refresh and try again.' });
      }
      console.error('Failed to create refund request:', error);
      return res.status(500).json({ success: false, error: 'Failed to create refund request' });
    }
  },
);

router.get(
  '/approvals/refunds',
  authenticate,
  requireMISReviewer,
  async (req: AuthRequest, res: Response) => {
    try {
      const refunds = await prisma.refundRequest.findMany({
        where: { tenantId: req.user!.tenantId },
        include: getRefundDetails,
        orderBy: [{ submittedAt: 'desc' }, { createdAt: 'desc' }],
        take: 100,
      });
      return res.json({ success: true, data: refunds });
    } catch (error) {
      console.error('Failed to fetch MIS refund requests:', error);
      return res.status(500).json({ success: false, error: 'Failed to fetch refund requests' });
    }
  },
);

router.post(
  '/approvals/refunds/:refundId/review',
  authenticate,
  requireMISReviewer,
  async (req: AuthRequest, res: Response) => {
    try {
      const input = refundReviewSchema.parse(req.body);
      const { tenantId, id: reviewerId } = req.user!;
      const refund = await serializableTransaction(async (tx) => {
        const request = await tx.refundRequest.findFirst({
          where: { id: req.params.refundId, tenantId },
        });
        if (!request) throw new Error('REFUND_NOT_FOUND');
        if (request.status !== 'PENDING_APPROVAL') throw new Error('REFUND_ALREADY_REVIEWED');

        if (input.decision === 'APPROVE') {
          const [paidAmount, approvedRefunds] = await Promise.all([
            getPaidAmount(tx, tenantId, request.bookingId),
            tx.refundRequest.aggregate({
              where: {
                tenantId,
                bookingId: request.bookingId,
                status: 'APPROVED',
                id: { not: request.id },
              },
              _sum: { amount: true },
            }),
          ]);
          if ((approvedRefunds._sum.amount || 0) + request.amount > paidAmount + 0.005) {
            throw new Error('REFUND_EXCEEDS_PAID_BALANCE');
          }
        }

        const updated = await tx.refundRequest.updateMany({
          where: { id: request.id, tenantId, status: 'PENDING_APPROVAL' },
          data: {
            status: input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
            reviewedAt: new Date(),
            reviewedById: reviewerId,
            reviewNote: input.note || null,
          },
        });
        if (updated.count !== 1) throw new Error('REFUND_ALREADY_REVIEWED');
        return tx.refundRequest.findFirst({
          where: { id: request.id, tenantId },
          include: getRefundDetails,
        });
      });
      if (!refund) throw new Error('REFUND_NOT_FOUND');

      await auditLog(tenantId, reviewerId, 'UPDATE', 'RefundRequest', refund.id, undefined, {
        status: refund.status,
        amount: refund.amount,
        refundReference: refund.refundReference,
        reviewNote: refund.reviewNote,
      }, req.ip);
      return res.json({ success: true, data: refund });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ success: false, error: error.issues[0]?.message || 'Invalid review details' });
      }
      if (error instanceof Error && error.message === 'REFUND_NOT_FOUND') {
        return res.status(404).json({ success: false, error: 'Refund request not found' });
      }
      if (error instanceof Error && error.message === 'REFUND_ALREADY_REVIEWED') {
        return res.status(409).json({ success: false, error: 'This refund request has already been reviewed' });
      }
      if (error instanceof Error && error.message === 'REFUND_EXCEEDS_PAID_BALANCE') {
        return res.status(409).json({ success: false, error: 'Approved refunds would exceed the confirmed paid balance' });
      }
      if (isSerializationFailure(error)) {
        return res.status(409).json({ success: false, error: 'The refund balance changed. Refresh and try again.' });
      }
      console.error('Failed to review refund request:', error);
      return res.status(500).json({ success: false, error: 'Failed to review refund request' });
    }
  },
);

router.get(
  '/lead/:leadId/:receiptId/pdf',
  authenticate,
  authorize('Lead', 'read'),
  async (req: AuthRequest, res: Response) => {
    try {
      const { tenantId } = req.user!;
      const lead = await prisma.lead.findFirst({
        where: { id: req.params.leadId, tenantId },
        select: { id: true, tenantId: true, ownerId: true, creatorId: true },
      });
      if (!lead) return res.status(404).json({ success: false, error: 'Lead not found' });
      if (!(await canAccessLead(req.user!, lead))) {
        return res.status(403).json({ success: false, error: 'You do not have access to this lead' });
      }

      const receipt = await prisma.receipt.findFirst({
        where: { id: req.params.receiptId, leadId: lead.id, tenantId },
        include: {
          booking: {
            include: {
              project: { select: { name: true, address: true, city: true } },
              unit: { select: { number: true, area: true, type: true } },
              quotation: { select: { pricePerSqFt: true, totalPrice: true, paymentPlan: true, gstPercent: true, gstAmount: true } },
            },
          },
        },
      });
      if (!receipt) return res.status(404).json({ success: false, error: 'Receipt not found' });
      if (receipt.approvalStatus !== 'APPROVED' && receipt.approvalStatus !== 'ISSUED') {
        return res.status(409).json({ success: false, error: 'This receipt is not approved for download' });
      }

      const linkedInstallment = receipt.installmentIndex === null
        ? null
        : getInstallments(receipt.booking.quotation.paymentPlan, receipt.booking.quotation.totalPrice)
          .find((installment) => installment.index === receipt.installmentIndex);
      const tenant = await prisma.tenant.findFirst({
        where: { id: tenantId },
        select: { logo: true },
      });
      const safeNumber = receipt.receiptNumber.replace(/[^A-Za-z0-9_-]/g, '-');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${safeNumber}.pdf"`);
      const document = new PDFDocument({ size: 'A4', margin: 50 });
      document.on('error', (error) => {
        console.error('Failed to generate receipt PDF:', error);
        if (!res.headersSent) res.status(500).end();
        else res.destroy(error);
      });
      document.pipe(res);

      const logo = companyLogo(tenant?.logo);
      if (logo) document.image(logo, 55, 42, { fit: [42, 42], align: 'center', valign: 'center' });
      document.font('Helvetica-Bold').fontSize(20).fillColor('#b42332')
        .text('PAYMENT RECEIPT', logo ? 105 : 55, 48, { width: logo ? 385 : 485, align: 'center' });
      document.font('Helvetica').fontSize(9).fillColor('#475569')
        .text(receipt.booking.project.name, 55, 76, { align: 'center' });
      const address = [receipt.booking.project.address, receipt.booking.project.city].filter(Boolean).join(', ');
      if (address) document.text(address, 55, 90, { align: 'center' });
      document.moveTo(55, 115).lineTo(540, 115).strokeColor('#cbd5e1').stroke();

      const rows: Array<[string, string, boolean?]> = [
        ['Receipt No.', receipt.receiptNumber],
        ['Booking No.', receipt.booking.bookingNumber],
        ['Date', pdfDate(receipt.receiptDate)],
        ['Project Name', receipt.booking.project.name],
        ['Received with thanks from', receipt.receivedFrom],
        ['Payment Purpose', receipt.purpose === 'BOOKING_ADVANCE'
          ? 'Booking Advance'
          : linkedInstallment
            ? 'Installment Payment'
            : 'General Payment'],
        ['Installment', linkedInstallment?.milestone || '—'],
        ['For the sum of Rupees', `${money(receipt.amount)} (${money(receipt.amount)} only)`, true],
        ['Towards Plot No.', receipt.booking.unit.number],
        ['Area', receipt.booking.unit.area ? `${receipt.booking.unit.area.toLocaleString('en-IN')} sq ft` : '—'],
        ['Rate', money(receipt.booking.quotation.pricePerSqFt), true],
        ...(receipt.booking.quotation.gstAmount > 0
          ? [['GST included in booking value', `${receipt.booking.quotation.gstPercent}% (${money(receipt.booking.quotation.gstAmount)})`] as [string, string]]
          : []),
        ['Amount', money(receipt.amount), true],
        ['Mode', receipt.paymentMode],
        ['Transaction ID', receipt.transactionId || '—'],
        ['Received Date', pdfDate(receipt.receivedDate)],
      ];
      let y = 145;
      const drawRupee = (x: number, top: number) => {
        document.save().lineWidth(0.9).strokeColor('#111827');
        document.moveTo(x, top + 1).lineTo(x + 8, top + 1);
        document.moveTo(x, top + 4).lineTo(x + 7, top + 4);
        document.moveTo(x + 3, top + 4).lineTo(x + 3, top + 8)
          .bezierCurveTo(x + 3, top + 12, x + 7, top + 14, x + 9, top + 17)
          .lineTo(x + 1, top + 20);
        document.stroke().restore();
      };
      for (const [label, value, isCurrency] of rows) {
        if (y > 690) {
          document.addPage();
          y = 60;
        }
        document.font('Helvetica').fontSize(10).fillColor('#334155').text(label, 75, y, { width: 190 });
        if (isCurrency) drawRupee(275, y);
        document.font('Helvetica-Bold').fontSize(10).fillColor('#111827').text(value, isCurrency ? 287 : 275, y, { width: isCurrency ? 238 : 250 });
        document.moveTo(75, y + 22).lineTo(525, y + 22).strokeColor('#edf0f4').stroke();
        y += 37;
      }
      y += 16;
      document.font('Helvetica-Bold').fontSize(10).fillColor('#334155').text('Terms and Conditions', 75, y);
      document.font('Helvetica').fontSize(8).fillColor('#475569').text(
        'This is a computer-generated receipt and does not require a physical signature.\nPayment is non-refundable unless specified in the agreement.\nAll disputes are subject to local jurisdiction.\nPlease retain this receipt for your records.',
        75,
        y + 20,
        { width: 450, lineGap: 4 },
      );
      document.font('Helvetica').fontSize(9).fillColor('#334155')
        .text(`Receipt No: ${receipt.receiptNumber}`, 75, 745, { width: 450, align: 'right' });
      document.end();
      return;
    } catch (error) {
      console.error('Failed to export receipt PDF:', error);
      return res.status(500).json({ success: false, error: 'Failed to export receipt PDF' });
    }
  },
);

export default router;

import { Router, Response, NextFunction } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '@dct-crm/db';
import { validatePaymentPlan } from '@dct-crm/shared';
import { authenticate, AuthRequest } from '../../middleware/auth';
import { auditLog } from '../../middleware/audit';

const router = Router();
router.use(authenticate);

function requireAdministrator(req: AuthRequest, res: Response, next: NextFunction) {
  if (!req.user?.isSuperAdmin && !req.user?.isAdmin) {
    return res.status(403).json({ success: false, error: 'Administrator access is required' });
  }
  next();
}

const planSchema = z.object({
  name: z.string().trim().min(1, 'Plan name is required').max(120, 'Plan name cannot exceed 120 characters'),
  description: z.string().trim().max(500, 'Description cannot exceed 500 characters').nullish(),
  bookingAdvanceAmount: z.number().finite().min(0).nullish(),
  corpusFundAmount: z.number().finite().min(0).nullish(),
  corpusFundGstApplicable: z.boolean().default(false),
  isActive: z.boolean(),
  isDefault: z.boolean().default(false),
  availableInQuotations: z.boolean().default(true),
  milestones: z.array(z.object({
    name: z.string(),
    percentage: z.number({ invalid_type_error: 'Percentage must be a number' }),
    dueDays: z.number({ invalid_type_error: 'Due days must be a number' }).nullable(),
    dueText: z.string().max(300).nullish(),
    description: z.string().nullish(),
    raiseDemandEnabled: z.boolean().default(false),
    corpusFundAtHandover: z.boolean().default(false),
  }).strict()).max(50),
}).strict();

const planInclude = { milestones: { orderBy: { position: 'asc' as const } } };
type PlanWithMilestones = Prisma.PaymentPlanTemplateGetPayload<{ include: typeof planInclude }>;

function serializePlan(plan: PlanWithMilestones & { _count?: { quotations: number } }) {
  return {
    id: plan.id,
    name: plan.name,
    description: plan.description,
    bookingAdvanceAmount: plan.bookingAdvanceAmount == null ? null : Number(plan.bookingAdvanceAmount),
    corpusFundAmount: plan.corpusFundAmount == null ? null : Number(plan.corpusFundAmount),
    corpusFundGstApplicable: plan.corpusFundGstApplicable,
    isActive: plan.isActive,
    isDefault: plan.isDefault,
    availableInQuotations: plan.availableInQuotations,
    createdById: plan.createdById,
    updatedById: plan.updatedById,
    createdAt: plan.createdAt,
    updatedAt: plan.updatedAt,
    quotationCount: plan._count?.quotations,
    milestones: plan.milestones.map((milestone) => ({
      id: milestone.id,
      name: milestone.name,
      percentage: Number(milestone.percentage),
      dueDays: milestone.dueDays,
      dueText: milestone.dueText,
      description: milestone.description,
      raiseDemandEnabled: milestone.raiseDemandEnabled,
      corpusFundAtHandover: milestone.corpusFundAtHandover,
    })),
  };
}

function parsePlan(body: unknown) {
  const parsed = planSchema.safeParse(body);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message || 'Invalid payment plan' } as const;
  }
  const data = parsed.data;
  const normalized = {
    ...data,
    name: data.name.trim(),
    description: data.description?.trim() || null,
    bookingAdvanceAmount: data.bookingAdvanceAmount ?? null,
    corpusFundAmount: data.corpusFundAmount ?? null,
    milestones: data.milestones.map((milestone) => ({
      name: milestone.name.trim(),
      percentage: milestone.percentage,
      dueDays: milestone.dueDays,
      dueText: milestone.dueText?.trim() || null,
      description: milestone.description?.trim() || null,
      raiseDemandEnabled: milestone.raiseDemandEnabled,
      corpusFundAtHandover: milestone.corpusFundAtHandover,
    })),
  };
  const errors = validatePaymentPlan(normalized);
  if (errors.length > 0) return { error: errors[0] } as const;
  return { data: normalized } as const;
}

function handleError(res: Response, error: unknown, fallback: string) {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    return res.status(409).json({ success: false, error: 'A payment plan with this name already exists' });
  }
  const statusCode = typeof error === 'object' && error && 'statusCode' in error ? Number(error.statusCode) : 500;
  if (statusCode === 500) console.error(fallback, error);
  return res.status(statusCode).json({
    success: false,
    error: statusCode === 500 ? fallback : (error as Error).message,
  });
}

async function assertUniqueName(
  tx: Prisma.TransactionClient,
  tenantId: string,
  name: string,
  excludeId?: string,
) {
  const clash = await tx.paymentPlanTemplate.findFirst({
    where: {
      tenantId,
      name: { equals: name, mode: 'insensitive' },
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    select: { id: true },
  });
  if (clash) throw Object.assign(new Error('A payment plan with this name already exists'), { statusCode: 409 });
}

// Plans the quotation builder may offer: active, tenant-scoped, enabled for quotations.
router.get('/available', async (req: AuthRequest, res: Response) => {
  try {
    const plans = await prisma.paymentPlanTemplate.findMany({
      where: { tenantId: req.tenantId!, isActive: true, availableInQuotations: true },
      include: planInclude,
      orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      success: true,
      data: plans.map((plan) => {
        const { id, name, description, bookingAdvanceAmount, corpusFundAmount, corpusFundGstApplicable, isDefault, milestones } = serializePlan(plan);
        return {
          id,
          name,
          description,
          bookingAdvanceAmount,
          corpusFundAmount,
          corpusFundGstApplicable,
          isDefault,
          installments: milestones.map((milestone) => ({
            milestone: milestone.name,
            percentage: milestone.percentage,
            dueDays: milestone.dueDays,
            dueText: milestone.dueText,
            description: milestone.description,
            raiseDemandEnabled: milestone.raiseDemandEnabled,
            corpusFundAtHandover: milestone.corpusFundAtHandover,
          })),
        };
      }),
    });
  } catch (error) {
    handleError(res, error, 'Failed to fetch payment plans');
  }
});

router.get('/', requireAdministrator, async (req: AuthRequest, res: Response) => {
  try {
    const plans = await prisma.paymentPlanTemplate.findMany({
      where: { tenantId: req.tenantId! },
      include: { ...planInclude, _count: { select: { quotations: true } } },
      orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, data: plans.map(serializePlan) });
  } catch (error) {
    handleError(res, error, 'Failed to fetch payment plans');
  }
});

router.post('/', requireAdministrator, async (req: AuthRequest, res: Response) => {
  const parsed = parsePlan(req.body);
  if ('error' in parsed) return res.status(400).json({ success: false, error: parsed.error });
  const input = parsed.data;
  const tenantId = req.tenantId!;
  const userId = req.user!.id;
  try {
    const plan = await prisma.$transaction(async (tx) => {
      await assertUniqueName(tx, tenantId, input.name);
      if (input.isDefault) {
        await tx.paymentPlanTemplate.updateMany({ where: { tenantId, isDefault: true }, data: { isDefault: false } });
      }
      return tx.paymentPlanTemplate.create({
        data: {
          tenantId,
          name: input.name,
          description: input.description,
          bookingAdvanceAmount: input.bookingAdvanceAmount,
          corpusFundAmount: input.corpusFundAmount,
          corpusFundGstApplicable: input.corpusFundGstApplicable,
          isActive: input.isActive,
          isDefault: input.isDefault,
          availableInQuotations: input.availableInQuotations,
          createdById: userId,
          updatedById: userId,
          milestones: {
            create: input.milestones.map((milestone, position) => ({ ...milestone, position })),
          },
        },
        include: planInclude,
      });
    });
    await auditLog(tenantId, userId, 'CREATE', 'PaymentPlanTemplate', plan.id, undefined, serializePlan(plan), req.ip);
    res.status(201).json({ success: true, data: serializePlan(plan) });
  } catch (error) {
    handleError(res, error, 'Failed to create payment plan');
  }
});

router.put('/:id', requireAdministrator, async (req: AuthRequest, res: Response) => {
  const parsed = parsePlan(req.body);
  if ('error' in parsed) return res.status(400).json({ success: false, error: parsed.error });
  const input = parsed.data;
  const tenantId = req.tenantId!;
  const userId = req.user!.id;
  try {
    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.paymentPlanTemplate.findFirst({
        where: { id: req.params.id, tenantId },
        include: planInclude,
      });
      if (!existing) throw Object.assign(new Error('Payment plan not found'), { statusCode: 404 });
      await assertUniqueName(tx, tenantId, input.name, existing.id);
      if (input.isDefault) {
        await tx.paymentPlanTemplate.updateMany({
          where: { tenantId, isDefault: true, id: { not: existing.id } },
          data: { isDefault: false },
        });
      }
      await tx.paymentPlanMilestone.deleteMany({ where: { planId: existing.id } });
      const updated = await tx.paymentPlanTemplate.update({
        where: { id: existing.id },
        data: {
          name: input.name,
          description: input.description,
          bookingAdvanceAmount: input.bookingAdvanceAmount,
          corpusFundAmount: input.corpusFundAmount,
          corpusFundGstApplicable: input.corpusFundGstApplicable,
          isActive: input.isActive,
          isDefault: input.isDefault,
          availableInQuotations: input.availableInQuotations,
          updatedById: userId,
          milestones: {
            create: input.milestones.map((milestone, position) => ({ ...milestone, position })),
          },
        },
        include: planInclude,
      });
      return { existing, updated };
    });
    await auditLog(
      tenantId, userId, 'UPDATE', 'PaymentPlanTemplate', result.updated.id,
      serializePlan(result.existing), serializePlan(result.updated), req.ip,
    );
    res.json({ success: true, data: serializePlan(result.updated) });
  } catch (error) {
    handleError(res, error, 'Failed to update payment plan');
  }
});

router.delete('/:id', requireAdministrator, async (req: AuthRequest, res: Response) => {
  const tenantId = req.tenantId!;
  try {
    const existing = await prisma.paymentPlanTemplate.findFirst({
      where: { id: req.params.id, tenantId },
      include: { ...planInclude, _count: { select: { quotations: true } } },
    });
    if (!existing) return res.status(404).json({ success: false, error: 'Payment plan not found' });
    if (existing._count.quotations > 0) {
      return res.status(409).json({
        success: false,
        error: 'This plan is used by existing quotations and cannot be deleted. Deactivate it instead.',
      });
    }
    await prisma.paymentPlanTemplate.delete({ where: { id: existing.id } });
    await auditLog(tenantId, req.user!.id, 'DELETE', 'PaymentPlanTemplate', existing.id, serializePlan(existing), undefined, req.ip);
    res.json({ success: true });
  } catch (error) {
    // A quotation created between the check and the delete trips the FK restriction.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
      return res.status(409).json({ success: false, error: 'This plan is used by existing quotations and cannot be deleted.' });
    }
    handleError(res, error, 'Failed to delete payment plan');
  }
});

export default router;

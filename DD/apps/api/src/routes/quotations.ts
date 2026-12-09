import fs from 'fs';
import path from 'path';
import { Router, Response } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '@dct-crm/db';
import {
  calculateQuotationPricing,
  calculateVillaQuotationPricing,
  calculateVillaUnitValues,
  quotationScheduleBreakdown,
  villaPaymentSchedule,
} from '@dct-crm/shared';
import { authenticate, AuthRequest } from '../middleware/auth';
import { authorize } from '../middleware/authorization';
import { auditLog } from '../middleware/audit';
import { canAccessLead } from '../services/recordAccess';
import { readDocumentBanner } from '../services/documentBanner';
import { renderQuotationPdf } from '../services/quotationPdf';

const router = Router();

const optionalNonNegativeRate = z.preprocess(
  (value) => value === '' || value == null ? 0 : value,
  z.number().min(0).finite(),
);

function readBookingAdvance(customFields: Prisma.JsonValue | null): { amount: number; valid: boolean } {
  if (!customFields || typeof customFields !== 'object' || Array.isArray(customFields)) {
    return { amount: 0, valid: true };
  }
  const value = (customFields as Prisma.JsonObject).Booking_Advance__c;
  if (value == null || value === '') return { amount: 0, valid: true };
  const amount = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim()) : Number.NaN;
  if (!Number.isFinite(amount) || amount < 0) return { amount: 0, valid: false };
  return { amount: Math.round(amount * 100) / 100, valid: true };
}

function readCorpusFundAmount(customFields: Prisma.JsonValue | null): { amount: number | null; valid: boolean } {
  if (!customFields || typeof customFields !== 'object' || Array.isArray(customFields)) {
    return { amount: null, valid: true };
  }
  const value = (customFields as Prisma.JsonObject).Corpus_Fund_Amount__c;
  if (value == null || (typeof value === 'string' && value.trim() === '')) {
    return { amount: null, valid: true };
  }
  const amount = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim()) : Number.NaN;
  if (!Number.isFinite(amount)) return { amount: null, valid: false };
  const roundedAmount = roundCurrency(amount);
  return Number.isFinite(roundedAmount)
    ? { amount: roundedAmount, valid: true }
    : { amount: null, valid: false };
}

const roundCurrency = (value: number) => Math.round(value * 100) / 100;

const quotationSchema = z.object({
  siteVisitId: z.string().min(1),
  projectId: z.string().min(1),
  unitId: z.string().min(1),
  pricePerSqFt: z.number().positive().finite(),
  plcPerSqFt: optionalNonNegativeRate,
  discountPerSqFt: optionalNonNegativeRate,
  landDiscountPerSqFt: optionalNonNegativeRate,
  buildupDiscountPerSqFt: optionalNonNegativeRate,
  paymentPlanId: z.string().min(1).optional(),
  paymentPlan: z.object({
    name: z.string().trim().min(1).max(120),
    corpusFundGstApplicable: z.boolean().optional(),
    installments: z.array(z.object({
      milestone: z.string().trim().min(1, 'Milestone name is required').max(120),
      percentage: z.number().positive('Percentage must be greater than 0').max(100, 'Percentage cannot exceed 100'),
      dueDays: z.number().int('Enter a whole number of days').min(0, 'Due days cannot be negative').max(3650, 'Due days cannot exceed 3650').nullable(),
      dueText: z.string().trim().min(1).max(300).nullish(),
      description: z.string().max(300).nullish(),
      raiseDemandEnabled: z.boolean().optional(),
      corpusFundAtHandover: z.boolean().optional(),
    }).strict()).min(1).max(12).superRefine((installments, context) => {
      installments.forEach((item, index) => {
        if ((item.dueDays == null) === !item.dueText) {
          context.addIssue({ code: z.ZodIssueCode.custom, path: [index], message: 'Enter either due days or due text.' });
        }
      });
      const total = Math.round(installments.reduce((sum, item) => sum + item.percentage, 0) * 100) / 100;
      if (total !== 100) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Total installment percentage must equal 100%. Current total: ${Number.isInteger(total) ? total : total.toFixed(2)}%.`,
        });
      }
      const names = installments.map((item) => item.milestone.trim().toLowerCase());
      if (new Set(names).size !== names.length) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Milestone names must be unique',
        });
      }
      if (installments.filter((item) => item.corpusFundAtHandover).length > 1) {
        context.addIssue({ code: z.ZodIssueCode.custom, message: 'Select only one Corpus Fund Handing Over milestone' });
      }
    }),
  }),
  terms: z.string().max(5000).optional(),
});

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
      const quotations = await prisma.quotation.findMany({
        where: { tenantId, leadId: lead.id },
        include: {
          lead: { select: { id: true, leadNumber: true, firstName: true, lastName: true } },
          siteVisit: { select: { id: true, siteVisitNumber: true } },
          createdBy: { select: { id: true, firstName: true, lastName: true } },
          booking: { select: { id: true, bookingNumber: true, status: true, profession: true } },
          unit: { select: { id: true, number: true, type: true, block: true, floor: true, area: true } },
          project: { select: { id: true, name: true, address: true, city: true, state: true } },
        },
        orderBy: { createdAt: 'desc' },
      });
      return res.json({ success: true, data: quotations });
    } catch (error) {
      console.error('Failed to fetch lead quotations:', error);
      return res.status(500).json({ success: false, error: 'Failed to fetch quotations' });
    }
  },
);

router.post(
  '/lead/:leadId',
  authenticate,
  authorize('Lead', 'edit'),
  async (req: AuthRequest, res: Response) => {
    try {
      const input = quotationSchema.parse(req.body);
      const { tenantId, id: userId } = req.user!;
      const lead = await prisma.lead.findFirst({
        where: { id: req.params.leadId, tenantId },
      });
      if (!lead) return res.status(404).json({ success: false, error: 'Lead not found' });
      if (!(await canAccessLead(req.user!, lead))) {
        return res.status(403).json({ success: false, error: 'You do not have access to this lead' });
      }
      if (!z.string().trim().email().safeParse(lead.email).success) {
        return res.status(400).json({ success: false, error: 'A valid email address is required on the lead before creating a quotation' });
      }

      const [siteVisit, project, unit] = await Promise.all([
        prisma.siteVisit.findFirst({
          where: {
            id: input.siteVisitId,
            leadId: lead.id,
            tenantId,
            status: 'COMPLETED',
          },
          select: { id: true },
        }),
        prisma.project.findFirst({
          where: { id: input.projectId, tenantId, isActive: true },
          select: { id: true, name: true },
        }),
        prisma.unit.findFirst({
          where: { id: input.unitId, tenantId, projectId: input.projectId },
          select: {
            id: true,
            number: true,
            type: true,
            area: true,
            buildupArea: true,
            price: true,
            status: true,
            gst: true,
            plc: true,
            customFields: true,
          },
        }),
      ]);

      if (!siteVisit) {
        return res.status(400).json({ success: false, error: 'Select a completed site visit for this lead' });
      }
      if (!project) {
        return res.status(400).json({ success: false, error: 'Select an active project' });
      }
      if (!unit || unit.status !== 'AVAILABLE') {
        return res.status(409).json({ success: false, error: 'This unit is no longer available. Select another unit.' });
      }
      const parsedCorpusFundAmount = readCorpusFundAmount(unit.customFields);
      if (!parsedCorpusFundAmount.valid) {
        return res.status(400).json({ success: false, error: 'The selected unit has an invalid Corpus Fund Amount' });
      }
      const isVilla = (unit.type || '').trim().toLowerCase() === 'villa';
      const unitArea = unit.area;
      if (!isVilla && (unitArea == null || !Number.isFinite(unitArea) || unitArea <= 0)) {
        return res.status(400).json({ success: false, error: 'The selected unit must have a valid area before quoting' });
      }

      const villaValues = isVilla ? calculateVillaUnitValues(unit) : null;
      const quotationArea = villaValues?.totalVillaSaleableArea ?? unitArea;
      if (quotationArea == null || !Number.isFinite(quotationArea) || quotationArea <= 0) {
        return res.status(400).json({
          success: false,
          error: isVilla
            ? 'The selected villa must have valid villa and common buildup areas before quoting'
            : 'The selected unit must have a valid area before quoting',
        });
      }

      const villaPricing = villaValues ? calculateVillaQuotationPricing({
        totalVillaLandArea: villaValues.totalVillaLandArea,
        landRate: villaValues.landRate,
        landDiscountPerSqFt: input.landDiscountPerSqFt,
        totalVillaSaleableArea: villaValues.totalVillaSaleableArea,
        buildupRate: villaValues.buildupRate,
        buildupDiscountPerSqFt: input.buildupDiscountPerSqFt,
        plcPerSqFt: input.plcPerSqFt,
        // GST is snapshotted from the selected Unit, not accepted from the client.
        gstPercent: unit.gst,
      }) : null;
      if (villaValues && (
        villaValues.totalVillaLandArea <= 0 ||
        villaValues.landRate <= 0 ||
        villaValues.buildupRate <= 0
      )) {
        return res.status(400).json({
          success: false,
          error: 'The selected villa must have valid land and buildup areas and rates before quoting',
        });
      }

      const pricing = villaPricing ?? calculateQuotationPricing({
        area: quotationArea,
        baseRate: input.pricePerSqFt,
        plcPerSqFt: input.plcPerSqFt,
        discountPerSqFt: input.discountPerSqFt,
        // GST always comes from the stored unit, never from the client.
        gstPercent: unit.gst,
      });
      const {
        basePrice,
        plcAmount,
        discountAmount,
        finalRate,
        totalPrice,
        gstPercent,
        gstAmount,
        amountBeforeGst,
      } = pricing;
      if (!Object.values(pricing).every(Number.isFinite)) {
        return res.status(400).json({ success: false, error: 'Quotation price calculations must be finite' });
      }
      const parsedUnitBookingAdvance = readBookingAdvance(unit.customFields);
      if (
        finalRate < 0 ||
        (villaPricing && (villaPricing.finalLandRate < 0 || villaPricing.finalBuildupRate < 0))
      ) {
        return res.status(400).json({ success: false, error: 'Final rate after discount cannot be negative' });
      }
      let selectedPlan = input.paymentPlan;
      let configuredBookingAdvanceAmount: number | null = null;
      if (input.paymentPlanId) {
        // A configured plan is resolved server-side so the snapshot always reflects
        // the tenant's current active plan, never client-supplied values.
        const template = await prisma.paymentPlanTemplate.findFirst({
          where: { id: input.paymentPlanId, tenantId, isActive: true, availableInQuotations: true },
          include: { milestones: { orderBy: { position: 'asc' } } },
        });
        if (!template) {
          return res.status(400).json({ success: false, error: 'The selected payment plan is no longer available. Choose another plan.' });
        }
        configuredBookingAdvanceAmount = template.bookingAdvanceAmount == null
          ? null
          : Number(template.bookingAdvanceAmount);
        selectedPlan = {
          name: template.name,
          corpusFundGstApplicable: template.corpusFundGstApplicable,
          installments: template.milestones.map((milestone) => ({
            milestone: milestone.name,
            percentage: Number(milestone.percentage),
            dueDays: milestone.dueDays,
            dueText: milestone.dueText,
            description: milestone.description,
            raiseDemandEnabled: milestone.raiseDemandEnabled,
            corpusFundAtHandover: milestone.corpusFundAtHandover,
          })),
        };
      }
      if (configuredBookingAdvanceAmount == null && !parsedUnitBookingAdvance.valid) {
        return res.status(400).json({ success: false, error: 'The selected unit has an invalid Booking Advance amount' });
      }
      const bookingAdvanceAmount = configuredBookingAdvanceAmount ?? parsedUnitBookingAdvance.amount;
      if (!Number.isFinite(bookingAdvanceAmount) || bookingAdvanceAmount < 0) {
        return res.status(400).json({ success: false, error: 'The selected payment plan has an invalid Booking Advance amount' });
      }
      if (bookingAdvanceAmount > roundCurrency(totalPrice)) {
        return res.status(400).json({ success: false, error: 'Booking Advance cannot exceed the total quotation amount' });
      }
      const remainingAmount = roundCurrency(totalPrice - bookingAdvanceAmount);
      const remainingAmountBeforeGst = totalPrice > 0
        ? roundCurrency((amountBeforeGst * remainingAmount) / totalPrice)
        : 0;
      const remainingGstAmount = roundCurrency(remainingAmount - remainingAmountBeforeGst);
      const percentages = selectedPlan.installments.map((installment) => installment.percentage);
      const installmentBreakdown = isVilla
        ? villaPaymentSchedule(amountBeforeGst, gstAmount, gstPercent, bookingAdvanceAmount, percentages)
        : quotationScheduleBreakdown(remainingAmountBeforeGst, remainingGstAmount, percentages);
      const corpusAmount = isVilla ? parsedCorpusFundAmount.amount ?? 0 : 0;
      if (corpusAmount < 0) {
        return res.status(400).json({ success: false, error: 'The selected unit has a negative Corpus Fund Amount' });
      }
      if (isVilla && (installmentBreakdown[0]?.amount ?? 0) < 0) {
        return res.status(400).json({ success: false, error: 'Booking Advance cannot exceed the first milestone amount before GST' });
      }
      const installments = [...selectedPlan.installments.map((installment, index) => {
        const breakdown = installmentBreakdown[index];
        return {
          milestone: installment.milestone,
          percentage: installment.percentage,
          dueDays: installment.dueDays,
          ...(installment.dueText ? { dueText: installment.dueText } : {}),
          ...(installment.description ? { description: installment.description } : {}),
          ...(input.paymentPlanId ? { raiseDemandEnabled: installment.raiseDemandEnabled === true } : {}),
          amount: breakdown.stageDue,
          amountBeforeGst: breakdown.amount,
          gstAmount: breakdown.gstAmount,
          stageDue: breakdown.stageDue,
        };
      }), ...(isVilla && corpusAmount > 0 ? [{
        milestone: 'Corpus Fund',
        percentage: 0,
        kind: 'CORPUS_FUND',
        amount: corpusAmount,
        amountBeforeGst: corpusAmount,
        gstAmount: 0,
        stageDue: corpusAmount,
      }] : [])];
      const paymentPlan = {
        name: selectedPlan.name,
        bookingAdvanceAmount,
        remainingAmount: isVilla ? roundCurrency(totalPrice + corpusAmount - bookingAdvanceAmount) : remainingAmount,
        ...(isVilla ? {
          calculationMode: 'VILLA_COST_V1',
          totalPaymentPlanAmount: roundCurrency(totalPrice + corpusAmount),
          corpusFundGstApplicable: false,
        } : {}),
        installments,
      };

      const quotation = await prisma.$transaction(async (tx) => {
        const stillAvailable = await tx.unit.findFirst({
          where: { id: unit.id, tenantId, projectId: project.id, status: 'AVAILABLE' },
          select: { id: true },
        });
        if (!stillAvailable) {
          throw new Error('UNIT_UNAVAILABLE');
        }
        const sequence = await tx.sequence.upsert({
          where: { tenantId_type: { tenantId, type: 'QUOTATION' } },
          update: { nextValue: { increment: 1 } },
          create: { tenantId, type: 'QUOTATION', nextValue: 1 },
        });
        const quotationNumber = `QT-${new Date().getFullYear()}-${String(sequence.nextValue).padStart(6, '0')}`;

        return tx.quotation.create({
          data: {
            tenantId,
            leadId: lead.id,
            siteVisitId: siteVisit.id,
            projectId: project.id,
            unitId: unit.id,
            createdById: userId,
            quotationNumber,
            customerName: [lead.firstName, lead.lastName].filter(Boolean).join(' ') || lead.company,
            customerPhone: lead.mobile || lead.phone,
            customerEmail: lead.email?.trim() ?? null,
            customerAddress: [lead.street, lead.city, lead.stateProvince, lead.postalCode, lead.country]
              .filter(Boolean)
              .join(', '),
            projectName: project.name,
            unitNumber: unit.number,
            unitType: unit.type,
            area: quotationArea,
            pricePerSqFt: villaValues?.buildupRate ?? input.pricePerSqFt,
            basePrice,
            plcAmount,
            discountAmount,
            gstPercent,
            gstAmount,
            totalPrice,
            corpusFundAmount: parsedCorpusFundAmount.amount,
            ...(villaValues && villaPricing ? {
              villaType: villaValues.villaType,
              facing: villaValues.facing,
              villaLandArea: villaValues.villaLandArea,
              commonLandArea: villaValues.commonLandArea,
              totalVillaLandArea: villaValues.totalVillaLandArea,
              landRate: villaValues.landRate,
              landDiscountPerSqFt: input.landDiscountPerSqFt,
              originalLandCost: villaPricing.originalLandCost,
              landDiscountAmount: villaPricing.landDiscountAmount,
              finalLandRate: villaPricing.finalLandRate,
              finalLandCost: villaPricing.finalLandCost,
              villaBuildupArea: villaValues.villaBuildupArea,
              commonBuildupArea: villaValues.commonBuildupArea,
              totalVillaSaleableArea: villaValues.totalVillaSaleableArea,
              buildupRate: villaValues.buildupRate,
              buildupDiscountPerSqFt: input.buildupDiscountPerSqFt,
              plcPerSqFt: input.plcPerSqFt,
              originalBuildupCost: villaPricing.originalBuildupCost,
              buildupDiscountAmount: villaPricing.buildupDiscountAmount,
              totalPlcAmount: villaPricing.totalPlcAmount,
              finalBuildupRate: villaPricing.finalBuildupRate,
              finalBuildupCost: villaPricing.finalBuildupCost,
              carpetArea: villaValues.carpetArea,
              originalVillaCost: villaPricing.originalVillaCost,
              totalDiscountAmount: villaPricing.totalDiscountAmount,
              finalVillaAmount: villaPricing.finalVillaAmount,
            } : {}),
            paymentPlanName: paymentPlan.name,
            paymentPlan: paymentPlan as Prisma.InputJsonValue,
            ...(input.paymentPlanId ? { paymentPlanTemplateId: input.paymentPlanId } : {}),
            terms: input.terms?.trim() || null,
          },
          include: {
            createdBy: { select: { id: true, firstName: true, lastName: true } },
          },
        });
      });

      await auditLog(
        tenantId,
        userId,
        'CREATE',
        'Quotation',
        quotation.id,
        undefined,
        quotation,
        req.ip,
      );

      return res.status(201).json({ success: true, data: quotation });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ success: false, error: error.issues[0]?.message || 'Invalid quotation details' });
      }
      if (error instanceof Error && error.message === 'UNIT_UNAVAILABLE') {
        return res.status(409).json({ success: false, error: 'This unit is no longer available. Select another unit.' });
      }
      console.error('Failed to create quotation:', error);
      return res.status(500).json({ success: false, error: 'Failed to create quotation' });
    }
  },
);

function organizationTypeOf(value: Prisma.JsonValue | null | undefined): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const organizationType = (value as Prisma.JsonObject).organizationType;
  return typeof organizationType === 'string' && organizationType.trim() ? organizationType.trim() : null;
}

function locationLine(parts: Array<string | null | undefined>): string {
  const seen = new Set<string>();
  const items: string[] = [];
  parts.forEach((part) => {
    if (!part) return;
    part.split(',').forEach((piece) => {
      const cleaned = piece.trim();
      const key = cleaned.toLowerCase();
      if (!cleaned || seen.has(key)) return;
      seen.add(key);
      items.push(cleaned);
    });
  });
  return items.join(', ');
}

function companyLogo(filename?: string | null): Buffer | null {
  if (!filename) return null;
  const safeName = path.basename(filename);
  if (safeName !== filename) return null;
  const extension = path.extname(safeName).toLowerCase();
  if (!['.png', '.jpg', '.jpeg'].includes(extension)) return null;
  const logoPath = path.resolve(__dirname, '../../../uploads/logos', safeName);
  if (!fs.existsSync(logoPath)) return null;
  return fs.readFileSync(logoPath);
}

function paymentInstallments(value: Prisma.JsonValue): Array<{
  milestone: string;
  percentage: number;
  dueMonths?: number;
  dueDays?: number;
  dueText?: string;
  amount?: number;
  amountBeforeGst?: number;
  gstAmount?: number;
  stageDue?: number;
  kind?: string;
}> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  const installments = (value as Prisma.JsonObject).installments;
  if (!Array.isArray(installments)) return [];
  return installments.flatMap((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    const record = item as Prisma.JsonObject;
    const percentage = Number(record.percentage);
    const dueMonths = Number(record.dueMonths);
    const dueDays = Number(record.dueDays);
    if (!Number.isFinite(percentage)) return [];
    return [{
      milestone: typeof record.milestone === 'string' ? record.milestone : 'Installment',
      percentage,
      ...(record.kind === 'CORPUS_FUND' ? { kind: 'CORPUS_FUND' } : {}),
      ...(record.kind === 'CORPUS_FUND' && record.dueMonths == null && record.dueDays == null
        ? {} : { dueMonths: Number.isFinite(dueMonths) ? dueMonths : 0 }),
      ...(record.dueDays != null && Number.isFinite(dueDays) ? { dueDays } : {}),
      ...(typeof record.dueText === 'string' && record.dueText.trim() ? { dueText: record.dueText } : {}),
      ...(typeof record.amount === 'number' && Number.isFinite(record.amount) ? { amount: record.amount } : {}),
      ...(typeof record.amountBeforeGst === 'number' && Number.isFinite(record.amountBeforeGst)
        ? { amountBeforeGst: record.amountBeforeGst }
        : {}),
      ...(typeof record.gstAmount === 'number' && Number.isFinite(record.gstAmount)
        ? { gstAmount: record.gstAmount }
        : {}),
      ...(typeof record.stageDue === 'number' && Number.isFinite(record.stageDue)
        ? { stageDue: record.stageDue }
        : {}),
    }];
  });
}

function paymentPlanAmount(value: Prisma.JsonValue, key: string): number | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const amount = (value as Prisma.JsonObject)[key];
  return typeof amount === 'number' && Number.isFinite(amount) ? amount : undefined;
}

router.get(
  '/lead/:leadId/:quotationId/pdf',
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

      const quotation = await prisma.quotation.findFirst({
        where: { id: req.params.quotationId, leadId: lead.id, tenantId },
        include: {
          unit: { select: { number: true, type: true, block: true, floor: true, area: true } },
          project: { select: { name: true, address: true, city: true, state: true } },
          createdBy: { select: { firstName: true, lastName: true } },
          booking: { select: { id: true, status: true, profession: true } },
        },
      });
      if (!quotation) return res.status(404).json({ success: false, error: 'Quotation not found' });

      const tenant = await prisma.tenant.findFirst({
        where: { id: tenantId },
        select: { name: true, logo: true, email: true, phone: true, website: true, address: true, city: true, state: true, country: true, postalCode: true, timezone: true, settings: true },
      });

      const fileName = `${quotation.quotationNumber.replace(/[^A-Za-z0-9_-]/g, '-')}.pdf`;
      const pdf = await renderQuotationPdf({
        companyName: tenant?.name || 'DCT CRM',
        companyAddress: locationLine([tenant?.address, tenant?.city, tenant?.state, tenant?.postalCode, tenant?.country]),
        companyPhone: tenant?.phone,
        companyEmail: tenant?.email,
        companyWebsite: tenant?.website,
        banner: readDocumentBanner(tenant?.settings ?? null),
        logo: companyLogo(tenant?.logo),
        quotationNumber: quotation.quotationNumber,
        quotationDate: quotation.confirmedAt,
        timeZone: tenant?.timezone,
        status: quotation.booking ? 'Booked' : quotation.status,
        customerName: quotation.customerName,
        customerPhone: quotation.customerPhone,
        customerEmail: quotation.customerEmail,
        customerAddress: quotation.customerAddress,
        projectName: quotation.projectName,
        projectAddress: locationLine([quotation.project?.address, quotation.project?.city, quotation.project?.state]),
        unitType: quotation.unitType || quotation.unit?.type,
        unitNumber: quotation.unitNumber,
        block: quotation.unit?.block,
        floor: quotation.unit?.floor,
        area: quotation.totalVillaSaleableArea ?? quotation.area,
        facing: quotation.facing,
        pricePerSqFt: quotation.pricePerSqFt,
        basePrice: quotation.basePrice,
        plcAmount: quotation.plcAmount,
        discountAmount: quotation.discountAmount,
        gstPercent: quotation.gstPercent,
        gstAmount: quotation.gstAmount,
        corpusFundAmount: quotation.corpusFundAmount,
        totalPrice: quotation.totalPrice,
        villaPricing: quotation.finalVillaAmount == null ? null : {
          villaType: quotation.villaType,
          totalVillaLandArea: quotation.totalVillaLandArea ?? 0,
          landRate: quotation.landRate ?? 0,
          landDiscountPerSqFt: quotation.landDiscountPerSqFt ?? 0,
          originalLandCost: quotation.originalLandCost ?? 0,
          landDiscountAmount: quotation.landDiscountAmount ?? 0,
          finalLandRate: quotation.finalLandRate ?? 0,
          finalLandCost: quotation.finalLandCost ?? 0,
          totalVillaSaleableArea: quotation.totalVillaSaleableArea ?? 0,
          buildupRate: quotation.buildupRate ?? 0,
          buildupDiscountPerSqFt: quotation.buildupDiscountPerSqFt ?? 0,
          plcPerSqFt: quotation.plcPerSqFt ?? 0,
          originalBuildupCost: quotation.originalBuildupCost ?? 0,
          buildupDiscountAmount: quotation.buildupDiscountAmount ?? 0,
          totalPlcAmount: quotation.totalPlcAmount ?? 0,
          finalBuildupRate: quotation.finalBuildupRate ?? 0,
          finalBuildupCost: quotation.finalBuildupCost ?? 0,
          carpetArea: quotation.carpetArea,
          originalVillaCost: quotation.originalVillaCost ?? 0,
          totalDiscountAmount: quotation.totalDiscountAmount ?? 0,
          finalVillaAmount: quotation.finalVillaAmount,
        },
        paymentPlanName: quotation.paymentPlanName,
        villaCostSchedule: !!quotation.paymentPlan && typeof quotation.paymentPlan === 'object'
          && !Array.isArray(quotation.paymentPlan) && quotation.paymentPlan.calculationMode === 'VILLA_COST_V1',
        bookingAdvanceAmount: paymentPlanAmount(quotation.paymentPlan, 'bookingAdvanceAmount'),
        remainingAmount: paymentPlanAmount(quotation.paymentPlan, 'remainingAmount'),
        installments: paymentInstallments(quotation.paymentPlan),
        terms: quotation.terms,
        preparedBy: [quotation.createdBy?.firstName, quotation.createdBy?.lastName].filter(Boolean).join(' '),
        organizationType: organizationTypeOf(quotation.booking?.profession),
      });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.setHeader('Content-Length', pdf.length);
      return res.send(pdf);
    } catch (error) {
      console.error('Failed to export quotation PDF:', error);
      return res.status(500).json({ success: false, error: 'Failed to export quotation PDF' });
    }
  },
);

export default router;

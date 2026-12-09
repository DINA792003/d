import { prisma } from '@dct-crm/db';

type QuotationWithPlan = {
  paymentPlanTemplateId?: string | null;
  paymentPlan?: unknown;
} & Record<string, unknown>;

/**
 * Adds `raiseDemandEnabled` to each installment of a booking's quotation payment plan.
 * The flag follows the mapped payment plan (matched by milestone name) so changes made in
 * Setup apply to existing bookings. When the plan is no longer available, the value stored
 * on the quotation snapshot is kept. Amounts, due dates and statuses are never touched.
 */
export async function withRaiseDemandFlags<T extends { quotation?: unknown }>(
  tenantId: string,
  bookings: T[],
): Promise<T[]> {
  const quotations = bookings
    .map((booking) => booking.quotation as QuotationWithPlan | null | undefined)
    .filter((quotation): quotation is QuotationWithPlan => Boolean(quotation));
  const templateIds = [...new Set(quotations.map((quotation) => quotation.paymentPlanTemplateId).filter((id): id is string => Boolean(id)))];

  const flagsByTemplate = new Map<string, Map<string, boolean>>();
  if (templateIds.length > 0) {
    const templates = await prisma.paymentPlanTemplate.findMany({
      where: { tenantId, id: { in: templateIds } },
      select: { id: true, milestones: { select: { name: true, raiseDemandEnabled: true } } },
    });
    for (const template of templates) {
      flagsByTemplate.set(
        template.id,
        new Map(template.milestones.map((milestone) => [milestone.name.trim().toLowerCase(), milestone.raiseDemandEnabled])),
      );
    }
  }

  return bookings.map((booking) => {
    const quotation = booking.quotation as QuotationWithPlan | null | undefined;
    const plan = quotation?.paymentPlan;
    if (!quotation || !plan || typeof plan !== 'object' || Array.isArray(plan)) return booking;
    const installments = (plan as { installments?: unknown }).installments;
    if (!Array.isArray(installments)) return booking;

    const flags = quotation.paymentPlanTemplateId ? flagsByTemplate.get(quotation.paymentPlanTemplateId) : undefined;
    const mapped = installments.map((installment) => {
      if (!installment || typeof installment !== 'object' || Array.isArray(installment)) return installment;
      const record = installment as { milestone?: unknown; raiseDemandEnabled?: unknown };
      const live = typeof record.milestone === 'string' ? flags?.get(record.milestone.trim().toLowerCase()) : undefined;
      return { ...record, raiseDemandEnabled: live ?? record.raiseDemandEnabled === true };
    });
    return { ...booking, quotation: { ...quotation, paymentPlan: { ...(plan as object), installments: mapped } } };
  });
}

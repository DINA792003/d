export const PAYMENT_PLAN_MAX_MILESTONES = 12;

export interface PaymentPlanMilestoneInput {
  name: string;
  percentage: number;
  dueDays: number | null;
  dueText?: string | null;
  description?: string | null;
  raiseDemandEnabled?: boolean;
  corpusFundAtHandover?: boolean;
}

export interface PaymentPlanInput {
  name: string;
  description?: string | null;
  bookingAdvanceAmount?: number | null;
  corpusFundAmount?: number | null;
  corpusFundGstApplicable?: boolean;
  isActive: boolean;
  isDefault: boolean;
  availableInQuotations: boolean;
  milestones: PaymentPlanMilestoneInput[];
}

const toHundredths = (value: number) => Math.round(value * 100);

export function paymentPlanTotal(milestones: Array<{ percentage: number }>): number {
  const hundredths = milestones.reduce(
    (sum, milestone) => sum + (Number.isFinite(milestone.percentage) ? toHundredths(milestone.percentage) : 0),
    0,
  );
  return hundredths / 100;
}

export function isPaymentPlanTotalExact(milestones: Array<{ percentage: number }>): boolean {
  return Math.round(paymentPlanTotal(milestones) * 100) === 10000;
}

export function validatePaymentPlanMilestones(milestones: PaymentPlanMilestoneInput[]): string[] {
  const errors: string[] = [];
  if (milestones.length < 1) errors.push('Add at least one milestone.');
  if (milestones.length > PAYMENT_PLAN_MAX_MILESTONES) {
    errors.push(`A plan can have at most ${PAYMENT_PLAN_MAX_MILESTONES} milestones.`);
  }
  if (milestones.filter((milestone) => milestone.corpusFundAtHandover).length > 1) {
    errors.push('Select only one Handing Over milestone for Corpus Fund.');
  }
  const seen = new Set<string>();
  milestones.forEach((milestone, index) => {
    const label = `Milestone ${index + 1}`;
    const name = (milestone.name ?? '').trim();
    if (!name) errors.push(`${label}: name is required.`);
    else if (name.length > 120) errors.push(`${label}: name cannot exceed 120 characters.`);
    else if (seen.has(name.toLowerCase())) errors.push(`${label}: name "${name}" is already used.`);
    seen.add(name.toLowerCase());

    const percentage = milestone.percentage;
    if (typeof percentage !== 'number' || !Number.isFinite(percentage)) {
      errors.push(`${label}: percentage must be a number.`);
    } else if (percentage <= 0) {
      errors.push(`${label}: percentage must be greater than 0.`);
    } else if (percentage > 100) {
      errors.push(`${label}: percentage cannot exceed 100.`);
    } else if (Math.abs(percentage * 100 - Math.round(percentage * 100)) > 1e-6) {
      errors.push(`${label}: percentage can have at most 2 decimal places.`);
    }

    const dueText = milestone.dueText?.trim() || '';
    if (dueText.length > 300) errors.push(`${label}: due text cannot exceed 300 characters.`);
    if (dueText && milestone.dueDays != null) {
      errors.push(`${label}: use either due days or due text, not both.`);
    } else if (!dueText && (milestone.dueDays == null || !Number.isInteger(milestone.dueDays) || milestone.dueDays < 0 || milestone.dueDays > 3650)) {
      errors.push(`${label}: due days must be a whole number between 0 and 3650.`);
    }
    if ((milestone.description ?? '').length > 300) {
      errors.push(`${label}: description cannot exceed 300 characters.`);
    }
  });
  return errors;
}

export function validatePaymentPlan(plan: PaymentPlanInput): string[] {
  const errors: string[] = [];
  const name = (plan.name ?? '').trim();
  if (!name) errors.push('Plan name is required.');
  else if (name.length > 120) errors.push('Plan name cannot exceed 120 characters.');
  if ((plan.description ?? '').length > 500) errors.push('Description cannot exceed 500 characters.');
  if (plan.bookingAdvanceAmount != null) {
    if (!Number.isFinite(plan.bookingAdvanceAmount) || plan.bookingAdvanceAmount < 0) {
      errors.push('Booking Advance Amount must be a non-negative number.');
    } else if (plan.bookingAdvanceAmount > 9999999999999999.99) {
      errors.push('Booking Advance Amount exceeds the supported currency range.');
    } else if (Math.abs(plan.bookingAdvanceAmount * 100 - Math.round(plan.bookingAdvanceAmount * 100)) > 1e-6) {
      errors.push('Booking Advance Amount can have at most 2 decimal places.');
    }
  }
  if (plan.corpusFundAmount != null) {
    if (!Number.isFinite(plan.corpusFundAmount) || plan.corpusFundAmount < 0) {
      errors.push('Corpus Fund Amount must be a non-negative number.');
    } else if (plan.corpusFundAmount > 9999999999999999.99) {
      errors.push('Corpus Fund Amount exceeds the supported currency range.');
    } else if (Math.abs(plan.corpusFundAmount * 100 - Math.round(plan.corpusFundAmount * 100)) > 1e-6) {
      errors.push('Corpus Fund Amount can have at most 2 decimal places.');
    }
  }

  const milestoneErrors = validatePaymentPlanMilestones(plan.milestones);
  errors.push(...milestoneErrors);

  if (plan.isActive && milestoneErrors.length === 0 && !isPaymentPlanTotalExact(plan.milestones)) {
    errors.push(`Total milestone percentage must equal exactly 100% before activation. Current total: ${paymentPlanTotal(plan.milestones)}%.`);
  }
  if (plan.isDefault && !plan.isActive) errors.push('Only an active plan can be the default.');
  if (plan.isDefault && !plan.availableInQuotations) errors.push('The default plan must be available in quotations.');
  return errors;
}

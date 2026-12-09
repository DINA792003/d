import express from 'express';
import type { NextFunction, Request, Response as ExpressResponse } from 'express';
import type { Server } from 'http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { quotationScheduleBreakdown } from '@dct-crm/shared';
import quotationsRouter from './quotations';

const database = vi.hoisted(() => ({
  leadFindFirst: vi.fn(),
  siteVisitFindFirst: vi.fn(),
  projectFindFirst: vi.fn(),
  unitFindFirst: vi.fn(),
  quotationFindMany: vi.fn(),
  sequenceUpsert: vi.fn(),
  quotationCreate: vi.fn(),
  unitUpdate: vi.fn(),
  transaction: vi.fn(),
  templateFindFirst: vi.fn(),
}));

vi.mock('@dct-crm/db', () => ({
  prisma: {
    paymentPlanTemplate: { findFirst: database.templateFindFirst },
    lead: { findFirst: database.leadFindFirst },
    siteVisit: { findFirst: database.siteVisitFindFirst },
    project: { findFirst: database.projectFindFirst },
    unit: { findFirst: database.unitFindFirst, update: database.unitUpdate },
    quotation: { findMany: database.quotationFindMany },
    $transaction: database.transaction,
  },
}));

vi.mock('../middleware/auth', () => ({
  authenticate: (req: Request, _res: ExpressResponse, next: NextFunction) => {
    Object.assign(req, { user: { id: 'sales-a', tenantId: 'tenant-a', isSuperAdmin: false } });
    next();
  },
}));

vi.mock('../middleware/authorization', () => ({
  authorize: () => (_req: Request, _res: ExpressResponse, next: NextFunction) => next(),
}));

vi.mock('../middleware/audit', () => ({ auditLog: vi.fn() }));
vi.mock('../services/recordAccess', () => ({ canAccessLead: vi.fn(async () => true) }));


const servers: Server[] = [];
const tx = {
  sequence: { upsert: database.sequenceUpsert },
  unit: { findFirst: database.unitFindFirst },
  quotation: { create: database.quotationCreate },
};

const paymentPlan = {
  name: 'Construction-linked custom plan',
  installments: [
    { milestone: 'On confirmation', percentage: 10, dueDays: 0 },
    { milestone: 'On foundation', percentage: 25, dueDays: 60 },
    { milestone: 'On possession', percentage: 65, dueDays: 365 },
  ],
};

const quotationInput = {
  siteVisitId: 'visit-a',
  projectId: 'project-a',
  unitId: 'unit-a',
  pricePerSqFt: 1000,
  plcPerSqFt: 25,
  discountPerSqFt: 10,
  paymentPlan,
};

async function createQuotation(input: Record<string, unknown> = quotationInput) {
  const app = express();
  app.use(express.json());
  app.use('/api/quotations', quotationsRouter);
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
  return fetch(`http://127.0.0.1:${address.port}/api/quotations/lead/lead-a`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  database.leadFindFirst.mockResolvedValue({
    id: 'lead-a',
    tenantId: 'tenant-a',
    ownerId: 'sales-a',
    creatorId: 'sales-a',
    firstName: 'Asha',
    lastName: 'Sharma',
    company: 'Asha Sharma',
    mobile: '9999999999',
    email: 'asha@example.com',
  });
  database.siteVisitFindFirst.mockResolvedValue({ id: 'visit-a' });
  database.projectFindFirst.mockResolvedValue({ id: 'project-a', name: 'North Tower' });
  database.unitFindFirst.mockResolvedValue({
    id: 'unit-a',
    number: 'A-101',
    type: '2BHK',
    area: 1000,
    price: 1000000,
    status: 'AVAILABLE',
  });
  database.sequenceUpsert.mockResolvedValue({ nextValue: 2 });
  database.quotationCreate.mockImplementation(({ data }) => Promise.resolve({
    id: 'quotation-a',
    quotationNumber: data.quotationNumber,
    ...data,
  }));
  database.transaction.mockImplementation((callback) => callback(tx));
});

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  })));
});

describe('POST /api/quotations/lead/:leadId', () => {
  it.each([false, true])('saves the Unit Corpus Fund without GST even when the plan GST setting is %s', async (corpusFundGstApplicable) => {
    database.unitFindFirst.mockResolvedValue({
      id: 'unit-a', number: 'V-5', type: 'Villa', buildupArea: 1, status: 'AVAILABLE', gst: 5,
      customFields: {
        Villa_Land_Area__c: 1, Land_Rate__c: 7679100, Buildup_Rate__c: 7679100,
        Corpus_Fund_Amount__c: 100000,
      },
    });
    const percentages = [10, 40, 15, 12.5, 12.5, 5, 5];
    database.templateFindFirst.mockResolvedValue({
      id: 'template-a', name: 'Final Payment', bookingAdvanceAmount: '100000',
      corpusFundAmount: '999999', corpusFundGstApplicable,
      milestones: percentages.map((percentage, index) => ({
        name: `Stage ${index + 1}`, percentage: String(percentage), dueDays: index * 10,
        description: null, corpusFundAtHandover: index === 2,
      })),
    });
    const response = await createQuotation({
      ...quotationInput, pricePerSqFt: 1, plcPerSqFt: 0, discountPerSqFt: 0, paymentPlanId: 'template-a',
    });
    expect(response.status).toBe(201);
    const created = database.quotationCreate.mock.calls[0][0].data;
    expect(created.totalPrice).toBe(16126110);
    expect(created.corpusFundAmount).toBe(100000);
    expect(created.paymentPlan).toMatchObject({
      calculationMode: 'VILLA_COST_V1',
      bookingAdvanceAmount: 100000,
      totalPaymentPlanAmount: 16226110,
      corpusFundGstApplicable: false,
    });
    const rows: Array<{ milestone: string; kind?: string; amountBeforeGst: number; gstAmount: number; stageDue: number }> = created.paymentPlan.installments;
    expect(rows[0]).toMatchObject({ amountBeforeGst: 1435820, gstAmount: 76791, stageDue: 1512611 });
    expect(rows[1]).toMatchObject({ amountBeforeGst: 6143280, gstAmount: 307164, stageDue: 6450444 });
    expect(rows[6].milestone).toBe('Stage 7');
    expect(rows[7]).toMatchObject({
      kind: 'CORPUS_FUND', amountBeforeGst: 100000, gstAmount: 0, stageDue: 100000,
    });
    expect(rows[7]).not.toHaveProperty('dueDays');
    expect(rows[7]).not.toHaveProperty('dueMonths');
    expect(Math.round(rows.reduce((sum, row) => sum + row.stageDue, 100000) * 100))
      .toBe(Math.round(created.paymentPlan.totalPaymentPlanAmount * 100));
  });

  it('rejects a Villa advance that exceeds the first milestone before GST', async () => {
    database.unitFindFirst.mockResolvedValue({
      id: 'unit-a', number: 'V-5', type: 'Villa', buildupArea: 1, status: 'AVAILABLE', gst: 5,
      customFields: { Villa_Land_Area__c: 1, Land_Rate__c: 500000, Buildup_Rate__c: 500000, Booking_Advance__c: 100001 },
    });
    const response = await createQuotation({ ...quotationInput, pricePerSqFt: 1, plcPerSqFt: 0, discountPerSqFt: 0 });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: 'Booking Advance cannot exceed the first milestone amount before GST' });
    expect(database.quotationCreate).not.toHaveBeenCalled();
  });

  it('adds a Unit Corpus Fund without requiring a Handing Over milestone', async () => {
    database.unitFindFirst.mockResolvedValue({
      id: 'unit-a', number: 'V-5', type: 'Villa', buildupArea: 1, status: 'AVAILABLE', gst: 0,
      customFields: { Villa_Land_Area__c: 1, Land_Rate__c: 500000, Buildup_Rate__c: 500000, Corpus_Fund_Amount__c: 10000 },
    });

    const response = await createQuotation({ ...quotationInput, pricePerSqFt: 1, plcPerSqFt: 0, discountPerSqFt: 0 });
    expect(response.status).toBe(201);
    const plan = database.quotationCreate.mock.calls[0][0].data.paymentPlan;
    expect(plan.installments.at(-1)).toMatchObject({ kind: 'CORPUS_FUND', stageDue: 10000, gstAmount: 0 });
    expect(plan.installments.at(-1)).not.toHaveProperty('dueDays');
  });

  it('does not add a Corpus Fund charge when the Unit amount is unset', async () => {
    database.unitFindFirst.mockResolvedValue({
      id: 'unit-a', number: 'V-5', type: 'Villa', buildupArea: 1, status: 'AVAILABLE', gst: 0,
      customFields: { Villa_Land_Area__c: 1, Land_Rate__c: 500000, Buildup_Rate__c: 500000 },
    });
    const response = await createQuotation({
      ...quotationInput, pricePerSqFt: 1, plcPerSqFt: 0, discountPerSqFt: 0,
      paymentPlan: {
        ...paymentPlan,
        installments: paymentPlan.installments.map((item, index) => ({ ...item, corpusFundAtHandover: index === 2 })),
      },
    });
    expect(response.status).toBe(201);
    const plan = database.quotationCreate.mock.calls[0][0].data.paymentPlan;
    expect(plan.installments).not.toContainEqual(expect.objectContaining({ kind: 'CORPUS_FUND' }));
  });

  it('saves the GST-inclusive remaining balance as the 100% milestone base without adding GST twice', async () => {
    database.unitFindFirst.mockResolvedValueOnce({
      id: 'unit-a', number: 'A-101', type: '2BHK', area: 1000, price: 18185950,
      status: 'AVAILABLE', gst: 5,
    });
    const percentages = [10, 40, 15, 12.5, 12.5, 5, 5];
    database.templateFindFirst.mockResolvedValue({
      id: 'template-a',
      name: 'Construction linked',
      bookingAdvanceAmount: '100000.00',
      milestones: percentages.map((percentage, index) => ({
        name: `Stage ${index + 1}`, percentage: String(percentage), dueDays: 0, description: null,
      })),
    });

    const response = await createQuotation({
      ...quotationInput, pricePerSqFt: 18185.95, plcPerSqFt: 0, discountPerSqFt: 0, paymentPlanId: 'template-a',
    });

    expect(response.status).toBe(201);
    const created = database.quotationCreate.mock.calls[0][0].data;
    expect(created.totalPrice).toBe(19095247.5);
    expect(created.paymentPlan.bookingAdvanceAmount).toBe(100000);
    expect(created.paymentPlan.remainingAmount).toBe(18995247.5);
    const installments: Array<{ amountBeforeGst: number; gstAmount: number; stageDue: number }> = created.paymentPlan.installments;
    expect(installments.map(({ amountBeforeGst, gstAmount, stageDue }) => [amountBeforeGst, gstAmount, stageDue])).toEqual([
      [1809071.19, 90453.56, 1899524.75],
      [7236284.76, 361814.24, 7598099],
      [2713606.79, 135680.34, 2849287.13],
      [2261338.99, 113066.95, 2374405.94],
      [2261338.99, 113066.95, 2374405.94],
      [904535.6, 45226.78, 949762.38],
      [904535.58, 45226.78, 949762.36],
    ]);
    const totalPaise = (key: 'amountBeforeGst' | 'gstAmount' | 'stageDue') =>
      installments.reduce((sum, item) => sum + Math.round(item[key] * 100), 0);
    expect(totalPaise('amountBeforeGst')).toBe(1809071190);
    expect(totalPaise('gstAmount')).toBe(90453560);
    expect(totalPaise('stageDue')).toBe(1899524750);
    expect(totalPaise('stageDue') + 100000 * 100).toBe(1909524750);
  });

  it('uses the plan Booking Advance in preference to the selected Unit field', async () => {
    database.unitFindFirst.mockResolvedValueOnce({
      id: 'unit-a',
      number: 'A-101',
      type: '2BHK',
      area: 1000,
      price: 1000000,
      status: 'AVAILABLE',
      gst: 5,
      customFields: { Booking_Advance__c: 50000 },
    });

    database.templateFindFirst.mockResolvedValue({
      id: 'template-a',
      name: 'Construction linked',
      bookingAdvanceAmount: '100000.00',
      milestones: [
        { name: 'Booking', percentage: '10', dueDays: 0, description: null },
        { name: 'Agreement', percentage: '40', dueDays: 30, description: 'Within 30 days' },
        { name: 'Possession', percentage: '50', dueDays: 365, description: null },
      ],
    });
    // The client-supplied plan must be ignored when a configured plan id is given.
    const response = await createQuotation({ ...quotationInput, paymentPlanId: 'template-a' });

    expect(response.status).toBe(201);
    expect(database.templateFindFirst.mock.calls[0][0].where).toEqual({
      id: 'template-a', tenantId: 'tenant-a', isActive: true, availableInQuotations: true,
    });
    const created = database.quotationCreate.mock.calls[0][0].data;
    expect(created.paymentPlanTemplateId).toBe('template-a');
    expect(created.paymentPlanName).toBe('Construction linked');
    expect(created.paymentPlan.bookingAdvanceAmount).toBe(100000);
    expect(created.paymentPlan.remainingAmount).toBe(965750);
    expect(created.paymentPlan.bookingAdvanceAmount + created.paymentPlan.remainingAmount).toBe(created.totalPrice);
    expect(created.paymentPlan.installments.reduce((sum: number, item: any) => sum + item.stageDue, 0))
      .toBe(created.paymentPlan.remainingAmount);
    expect(created.paymentPlan.installments.map((item: any) => [item.milestone, item.percentage, item.amount])).toEqual([
      ['Booking', 10, 96575],
      ['Agreement', 40, 386300],
      ['Possession', 50, 482875],
    ]);
  });

  it('snapshots text due terms from the selected payment plan', async () => {
    database.templateFindFirst.mockResolvedValue({
      id: 'template-a',
      name: 'Construction linked',
      bookingAdvanceAmount: null,
      milestones: [{ name: 'Handover', percentage: '100', dueDays: null, dueText: '7 days from the date of demand raise', description: null }],
    });
    const response = await createQuotation({ ...quotationInput, paymentPlanId: 'template-a' });
    expect(response.status).toBe(201);
    expect(database.quotationCreate.mock.calls[0][0].data.paymentPlan.installments[0]).toMatchObject({
      dueDays: null, dueText: '7 days from the date of demand raise',
    });
  });

  it('uses the Unit Booking Advance when the selected plan amount is blank', async () => {
    database.unitFindFirst.mockResolvedValueOnce({
      id: 'unit-a',
      number: 'A-101',
      type: '2BHK',
      area: 1000,
      price: 1000000,
      status: 'AVAILABLE',
      customFields: { Booking_Advance__c: 75000 },
    });
    database.templateFindFirst.mockResolvedValue({
      id: 'template-a',
      name: 'Construction linked',
      bookingAdvanceAmount: null,
      milestones: [
        { name: 'Booking', percentage: '10', dueDays: 0, description: null },
        { name: 'Agreement', percentage: '40', dueDays: 30, description: null },
        { name: 'Possession', percentage: '50', dueDays: 365, description: null },
      ],
    });

    const response = await createQuotation({ ...quotationInput, paymentPlanId: 'template-a' });

    expect(response.status).toBe(201);
    const created = database.quotationCreate.mock.calls[0][0].data;
    expect(created.paymentPlan.bookingAdvanceAmount).toBe(75000);
    expect(created.paymentPlan.bookingAdvanceAmount + created.paymentPlan.remainingAmount).toBe(created.totalPrice);
  });

  it('snapshots Corpus Fund Amount from the selected Unit', async () => {
    database.unitFindFirst.mockResolvedValueOnce({
      id: 'unit-a',
      number: 'A-101',
      type: '2BHK',
      area: 1000,
      price: 1000000,
      status: 'AVAILABLE',
      customFields: { Corpus_Fund_Amount__c: '12500.75' },
    });

    const response = await createQuotation();

    expect(response.status).toBe(201);
    expect(database.quotationCreate.mock.calls[0][0].data.corpusFundAmount).toBe(12500.75);
  });

  it('rejects a non-numeric Corpus Fund Amount from the selected Unit', async () => {
    database.unitFindFirst.mockResolvedValueOnce({
      id: 'unit-a',
      number: 'A-101',
      type: '2BHK',
      area: 1000,
      price: 1000000,
      status: 'AVAILABLE',
      customFields: { Corpus_Fund_Amount__c: 'not-an-amount' },
    });

    const response = await createQuotation();

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: 'The selected unit has an invalid Corpus Fund Amount',
    });
    expect(database.quotationCreate).not.toHaveBeenCalled();
  });

  it('rejects a unit booking advance greater than the quotation total', async () => {
    database.unitFindFirst.mockResolvedValueOnce({
      id: 'unit-a',
      number: 'A-101',
      type: '2BHK',
      area: 1000,
      price: 1000000,
      status: 'AVAILABLE',
      customFields: { Booking_Advance__c: 1015000.01 },
    });

    const response = await createQuotation();

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: 'Booking Advance cannot exceed the total quotation amount',
    });
    expect(database.quotationCreate).not.toHaveBeenCalled();
  });

  it('rejects an inactive, unavailable or other-tenant plan id', async () => {
    database.templateFindFirst.mockResolvedValue(null);
    const response = await createQuotation({ ...quotationInput, paymentPlanId: 'template-b' });

    expect(response.status).toBe(400);
    expect(database.quotationCreate).not.toHaveBeenCalled();
  });

  it('saves custom installment plans and leaves unit availability unchanged', async () => {
    const response = await createQuotation();
    const body = await response.json();

    expect(response.status).toBe(201);
    const breakdown = quotationScheduleBreakdown(1015000, 0, [10, 25, 65]);
    const savedPlan = {
      name: paymentPlan.name,
      bookingAdvanceAmount: 0,
      remainingAmount: 1015000,
      installments: paymentPlan.installments.map((installment, index) => ({
        ...installment,
        amount: breakdown[index].stageDue,
        amountBeforeGst: breakdown[index].amount,
        gstAmount: breakdown[index].gstAmount,
        stageDue: breakdown[index].stageDue,
      })),
    };
    expect(body).toMatchObject({
      success: true,
      data: {
        quotationNumber: expect.stringMatching(/^QT-\d{4}-000002$/),
        discountAmount: 10000,
        totalPrice: 1015000,
        paymentPlanName: paymentPlan.name,
        paymentPlan: savedPlan,
      },
    });
    expect(database.quotationCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        discountAmount: 10000,
        totalPrice: 1015000,
        paymentPlan: savedPlan,
      }),
    }));
    expect(database.unitUpdate).not.toHaveBeenCalled();
  });

  it('saves a day-based custom plan and recalculates each installment amount', async () => {
    const dayPlan = {
      name: 'Day linked plan',
      installments: [
        { milestone: 'Booking', percentage: 10, dueDays: 0 },
        { milestone: 'Agreement', percentage: 40, dueDays: 60 },
        { milestone: 'Possession', percentage: 50, dueDays: 365 },
      ],
    };
    const response = await createQuotation({ ...quotationInput, paymentPlan: dayPlan });
    expect(response.status).toBe(201);
    const breakdown = quotationScheduleBreakdown(1015000, 0, [10, 40, 50]);
    expect(database.quotationCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        paymentPlan: {
          name: 'Day linked plan',
          bookingAdvanceAmount: 0,
          remainingAmount: 1015000,
          installments: [
            {
              milestone: 'Booking',
              percentage: 10,
              dueDays: 0,
              amount: breakdown[0].stageDue,
              amountBeforeGst: breakdown[0].amount,
              gstAmount: breakdown[0].gstAmount,
              stageDue: breakdown[0].stageDue,
            },
            {
              milestone: 'Agreement',
              percentage: 40,
              dueDays: 60,
              amount: breakdown[1].stageDue,
              amountBeforeGst: breakdown[1].amount,
              gstAmount: breakdown[1].gstAmount,
              stageDue: breakdown[1].stageDue,
            },
            {
              milestone: 'Possession',
              percentage: 50,
              dueDays: 365,
              amount: breakdown[2].stageDue,
              amountBeforeGst: breakdown[2].amount,
              gstAmount: breakdown[2].gstAmount,
              stageDue: breakdown[2].stageDue,
            },
          ],
        },
      }),
    }));
  });

  it('rejects month-based installment input for new quotations', async () => {
    const response = await createQuotation({
      ...quotationInput,
      paymentPlan: {
        name: 'Month based plan',
        installments: [
          { milestone: 'Booking', percentage: 10, dueMonths: 0 },
          { milestone: 'Registration', percentage: 90, dueMonths: 1 },
        ],
      },
    });

    expect(response.status).toBe(400);
    expect(database.quotationCreate).not.toHaveBeenCalled();
  });

  it('rejects day offsets outside the supported range', async () => {
    const response = await createQuotation({
      ...quotationInput,
      paymentPlan: {
        name: 'Out of range plan',
        installments: [
          { milestone: 'Booking', percentage: 10, dueDays: 0 },
          { milestone: 'Registration', percentage: 90, dueDays: 3651 },
        ],
      },
    });

    expect(response.status).toBe(400);
    expect(database.quotationCreate).not.toHaveBeenCalled();
  });

  it.each([null, 'not-an-email'])('requires a valid lead email before creating a quotation (%s)', async (email) => {
    database.leadFindFirst.mockResolvedValue({
      id: 'lead-a',
      tenantId: 'tenant-a',
      ownerId: 'sales-a',
      creatorId: 'sales-a',
      firstName: 'Asha',
      lastName: 'Sharma',
      mobile: '9999999999',
      email,
    });

    const response = await createQuotation();

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: 'A valid email address is required on the lead before creating a quotation',
    });
    expect(database.quotationCreate).not.toHaveBeenCalled();
  });

  it('rejects a discount rate that would make the final rate negative', async () => {
    const response = await createQuotation({ ...quotationInput, discountPerSqFt: 1025.01 });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: 'Final rate after discount cannot be negative' });
    expect(database.quotationCreate).not.toHaveBeenCalled();
  });

  it('calculates PLC and discount per square foot over the unit area', async () => {
    const response = await createQuotation({ ...quotationInput, plcPerSqFt: 30, discountPerSqFt: 10 });

    expect(response.status).toBe(201);
    expect(database.quotationCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ plcAmount: 30000, discountAmount: 10000, totalPrice: 1020000 }),
    }));
  });

  it('adds the unit GST once on the post-discount amount and ignores client-sent GST', async () => {
    database.unitFindFirst.mockResolvedValue({
      id: 'unit-a', number: 'A-101', type: '2BHK', area: 1000, price: 1000000, status: 'AVAILABLE', gst: 5,
    });
    const response = await createQuotation({ ...quotationInput, plcPerSqFt: 30, discountPerSqFt: 10, gstPercent: 0 });

    expect(response.status).toBe(201);
    expect(database.quotationCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ gstPercent: 5, gstAmount: 51000, totalPrice: 1071000 }),
    }));
  });

  it('adds no GST when the unit GST is 0', async () => {
    const response = await createQuotation({ ...quotationInput, plcPerSqFt: 30, discountPerSqFt: 10 });

    expect(response.status).toBe(201);
    expect(database.quotationCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ gstPercent: 0, gstAmount: 0, totalPrice: 1020000 }),
    }));
  });

  it('matches the requested per-square-foot example calculation', async () => {
    const response = await createQuotation({
      ...quotationInput,
      pricePerSqFt: 2000,
      plcPerSqFt: 50,
      discountPerSqFt: 100,
    });

    expect(response.status).toBe(201);
    expect(database.quotationCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        basePrice: 2_000_000,
        plcAmount: 50_000,
        discountAmount: 100_000,
        totalPrice: 1_950_000,
      }),
    }));
  });

  it('uses the selected Villa fields, calculates each component, and snapshots all Villa values', async () => {
    database.unitFindFirst.mockResolvedValue({
      id: 'unit-a',
      number: 'V-101',
      type: 'Villa',
      area: 2000,
      buildupArea: 1800,
      price: 10_100_000,
      status: 'AVAILABLE',
      gst: 0,
      plc: null,
      customFields: {
        Villa_Type__c: 'Type A',
        Main_Door_Facing__c: 'EAST',
        Villa_Land_Area__c: 1500,
        Common_Land_Area__c: 200,
        Common_Buildup_Area__c: 200,
        Land_Rate__c: 3000,
        Buildup_Rate__c: 2500,
        Carpet_Area__c: 1500,
      },
    });

    const response = await createQuotation({
      ...quotationInput,
      pricePerSqFt: 1,
      plcPerSqFt: 150,
      landDiscountPerSqFt: 200,
      buildupDiscountPerSqFt: 100,
    });

    expect(response.status).toBe(201);
    expect(database.quotationCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        area: 2000,
        pricePerSqFt: 2500,
        villaType: 'Type A',
        facing: 'EAST',
        villaLandArea: 1500,
        commonLandArea: 200,
        totalVillaLandArea: 1700,
        landRate: 3000,
        landDiscountPerSqFt: 200,
        originalLandCost: 5_100_000,
        landDiscountAmount: 340_000,
        finalLandRate: 2800,
        finalLandCost: 4_760_000,
        villaBuildupArea: 1800,
        commonBuildupArea: 200,
        totalVillaSaleableArea: 2000,
        buildupRate: 2500,
        buildupDiscountPerSqFt: 100,
        plcPerSqFt: 150,
        originalBuildupCost: 5_000_000,
        buildupDiscountAmount: 200_000,
        totalPlcAmount: 300_000,
        finalBuildupRate: 2550,
        finalBuildupCost: 5_100_000,
        carpetArea: 1500,
        originalVillaCost: 10_100_000,
        totalDiscountAmount: 540_000,
        finalVillaAmount: 9_860_000,
        basePrice: 10_100_000,
        plcAmount: 300_000,
        discountAmount: 540_000,
        totalPrice: 9_860_000,
      }),
    }));
  });

  it('defaults empty or omitted optional rates to zero', async () => {
    const withoutRates: Record<string, unknown> = { ...quotationInput };
    delete withoutRates.plcPerSqFt;
    delete withoutRates.discountPerSqFt;
    const response = await createQuotation({
      ...withoutRates,
      plcPerSqFt: '',
      discountPerSqFt: '',
    });

    expect(response.status).toBe(201);
    expect(database.quotationCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ plcAmount: 0, discountAmount: 0, totalPrice: 1_000_000 }),
    }));
    database.quotationCreate.mockClear();

    const omittedResponse = await createQuotation(withoutRates);
    expect(omittedResponse.status).toBe(201);
    expect(database.quotationCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ plcAmount: 0, discountAmount: 0, totalPrice: 1_000_000 }),
    }));
  });

  it('preserves fractional values through the stored calculation', async () => {
    database.unitFindFirst.mockResolvedValue({
      id: 'unit-a',
      number: 'A-101',
      type: '2BHK',
      area: 1000.5,
      price: 1000000,
      status: 'AVAILABLE',
    });
    const response = await createQuotation({
      ...quotationInput,
      pricePerSqFt: 2000.125,
      plcPerSqFt: 0.005,
      discountPerSqFt: 0.003,
    });

    expect(response.status).toBe(201);
    const saved = database.quotationCreate.mock.calls[0][0].data;
    expect(saved.plcAmount).toBe(1000.5 * 0.005);
    expect(saved.discountAmount).toBe(1000.5 * 0.003);
    expect(saved.totalPrice).toBeCloseTo(1000.5 * (2000.125 + 0.005 - 0.003), 10);
  });

  it('allows a full per-square-foot discount when the resulting quotation total is zero', async () => {
    database.unitFindFirst.mockResolvedValue({
      id: 'unit-a',
      number: 'A-101',
      type: '2BHK',
      area: 1000,
      price: 1000000,
      status: 'AVAILABLE',
    });

    const response = await createQuotation({
      ...quotationInput,
      pricePerSqFt: 0.01,
      plcPerSqFt: 0,
      discountPerSqFt: 0.01,
    });

    expect(response.status).toBe(201);
    expect(database.quotationCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ discountAmount: 10, totalPrice: 0 }),
    }));
  });

  it('rejects duplicate milestone names and totals above 100 percent', async () => {
    const duplicate = await createQuotation({
      ...quotationInput,
      paymentPlan: {
        name: 'Duplicate plan',
        installments: [
          { milestone: 'Booking', percentage: 40, dueDays: 0 },
          { milestone: 'booking', percentage: 60, dueDays: 60 },
        ],
      },
    });
    expect(duplicate.status).toBe(400);
    expect(await duplicate.json()).toMatchObject({ error: 'Milestone names must be unique' });

    const overTotal = await createQuotation({
      ...quotationInput,
      paymentPlan: {
        name: 'Over total',
        installments: [
          { milestone: 'Booking', percentage: 20, dueDays: 0 },
          { milestone: 'Registration', percentage: 90, dueDays: 150 },
        ],
      },
    });
    expect(overTotal.status).toBe(400);
    expect(await overTotal.json()).toMatchObject({
      error: 'Total installment percentage must equal 100%. Current total: 110%.',
    });
    expect(database.quotationCreate).not.toHaveBeenCalled();
  });

  it('rejects custom payment plans whose installments do not total 100 percent', async () => {
    const response = await createQuotation({
      ...quotationInput,
      paymentPlan: {
        ...paymentPlan,
        installments: paymentPlan.installments.map((installment, index) =>
          index === 2 ? { ...installment, percentage: 55 } : installment
        ),
      },
    });
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body).toMatchObject({ success: false, error: 'Total installment percentage must equal 100%. Current total: 90%.' });
    expect(database.leadFindFirst).not.toHaveBeenCalled();
    expect(database.quotationCreate).not.toHaveBeenCalled();
  });

  it('rejects a unit that is not available without creating a quotation', async () => {
    database.unitFindFirst.mockResolvedValue({
      id: 'unit-a',
      number: 'A-101',
      type: '2BHK',
      area: 1000,
      price: 1000000,
      status: 'RESERVED',
    });

    const response = await createQuotation();
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body).toMatchObject({ success: false });
    expect(database.transaction).not.toHaveBeenCalled();
  });
});

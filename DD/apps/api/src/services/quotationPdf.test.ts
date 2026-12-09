import zlib from 'zlib';
import { describe, expect, it } from 'vitest';
import { quotationPropertyFields, quotationScheduleAmounts, quotationScheduleBreakdown } from '@dct-crm/shared';
import { renderQuotationPdf } from './quotationPdf';

function pageText(pdf: Buffer): string[] {
  const source = pdf.toString('latin1');
  const pages: string[] = [];
  const streams = source.matchAll(/stream\r?\n([\s\S]*?)endstream/g);
  for (const match of streams) {
    const body = Buffer.from(match[1], 'latin1');
    let inflated: Buffer;
    try {
      inflated = zlib.inflateSync(body);
    } catch {
      continue;
    }
    const text = inflated.toString('latin1');
    if (!text.includes('BT')) continue;
    const visible = [...text.matchAll(/<([0-9A-Fa-f]+)>/g)]
      .map((item) => Buffer.from(item[1], 'hex').toString('latin1'))
      .join('');
    pages.push(visible);
  }
  return pages;
}

const quotation = {
  companyName: 'DCT Real Estate',
  companyAddress: 'Tambaram, Chennai',
  companyPhone: '044 4000 0000',
  companyEmail: 'hello@dct.example',
  quotationNumber: 'QT-2026-000214',
  quotationDate: new Date('2026-10-17T10:00:00.000Z'),
  status: 'CONFIRMED',
  customerName: 'Asha Sharma',
  customerPhone: null,
  customerEmail: 'asha@example.com',
  customerAddress: null,
  projectName: 'DCT Heights',
  projectAddress: 'Noothanchery, Tambaram',
  pricePerSqFt: 1000,
  basePrice: 1000000,
  plcAmount: 25000,
  discountAmount: 10000,
  totalPrice: 1015000,
  paymentPlanName: 'Construction linked',
  installments: [
    { milestone: 'On confirmation', percentage: 10, dueDays: 0 },
    { milestone: 'On foundation', percentage: 25, dueDays: 60 },
    { milestone: 'On possession', percentage: 65, dueDays: 365 },
  ],
  terms: 'Prices follow the saved quotation. This note is optional.',
  preparedBy: 'System Admin',
};

describe('quotation PDF data', () => {
  it('describes an apartment by block, floor, and flat number', () => {
    expect(quotationPropertyFields({
      unitType: 'Apartment',
      unitNumber: 'Unit 1',
      block: 'Block 1',
      floor: 2,
      area: 980,
    })).toEqual([
      { label: 'Property type', value: 'Apartment' },
      { label: 'Block', value: 'Block 1' },
      { label: 'Floor', value: 'Floor 2' },
      { label: 'Unit number', value: 'Unit 1' },
    ]);
  });

  it('describes a plot by plot number and land area, and leaves missing values blank', () => {
    expect(quotationPropertyFields({ unitType: 'Plot', unitNumber: 'P-12', area: 1200 })).toEqual([
      { label: 'Property type', value: 'Plot' },
      { label: 'Plot number', value: 'P-12' },
      { label: 'Land area', value: '1,200 sq ft' },
    ]);
    expect(quotationPropertyFields({ unitType: 'Villa', unitNumber: '', area: null })).toEqual([
      { label: 'Property type', value: 'Villa' },
      { label: 'Villa number', value: '—' },
      { label: 'Built-up / land area', value: '—' },
    ]);
  });

  it('allocates the payment schedule so the amounts equal the saved grand total', () => {
    const amounts = quotationScheduleAmounts(1015000, [10, 25, 65]);
    expect(amounts).toEqual([101500, 253750, 659750]);
    expect(amounts.reduce((sum, amount) => sum + amount, 0)).toBe(1015000);
  });

  it('splits the payment schedule into pre-GST amount, GST, and stage total', () => {
    expect(quotationScheduleBreakdown(1000000, 50000, [10, 90])).toEqual([
      { amount: 100000, gstAmount: 5000, stageDue: 105000 },
      { amount: 900000, gstAmount: 45000, stageDue: 945000 },
    ]);
  });

  it('renders an A4 quotation PDF from the saved figures', async () => {
    const pdf = await renderQuotationPdf({
      ...quotation,
      unitType: 'Apartment',
      unitNumber: 'Unit 1',
      block: 'Block 1',
      floor: 2,
      area: 1000,
      corpusFundAmount: 12500.75,
    });

    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const pages = pdf.toString('latin1').match(/\/Type \/Page(?!s)/g) || [];
    expect(pages.length).toBeGreaterThan(0);
    expect(pages.length).toBeLessThan(4);
    const text = pageText(pdf).join(' ');
    expect(text).toContain('Total discount');
    expect(text).toContain('Final rate after discount');
    expect(text).toContain('CORPUS FUND AMOUNT');
    expect(text).toContain('INR 12,500.75');
    expect(text).not.toContain('Fixed rupee amount');
  });

  it('uses the configured image as the quotation and booking banner', async () => {
    const configuredBanner = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jB/cAAAAASUVORK5CYII=',
      'base64',
    );
    const pdf = await renderQuotationPdf({ ...quotation, banner: configuredBanner });

    expect(pdf.toString('latin1')).toMatch(/\/Subtype \/Image[\s\S]*?\/Height 1/);
  });

  it('renders the saved Villa land, buildup, and final quotation calculations', async () => {
    const pdf = await renderQuotationPdf({
      ...quotation,
      unitType: 'Villa',
      unitNumber: 'V-101',
      facing: 'EAST',
      area: 2000,
      totalPrice: 9860000,
      villaPricing: {
        villaType: 'Type A',
        totalVillaLandArea: 1700,
        landRate: 3000,
        landDiscountPerSqFt: 200,
        originalLandCost: 5100000,
        landDiscountAmount: 340000,
        finalLandRate: 2800,
        finalLandCost: 4760000,
        totalVillaSaleableArea: 2000,
        buildupRate: 2500,
        buildupDiscountPerSqFt: 100,
        plcPerSqFt: 150,
        originalBuildupCost: 5000000,
        buildupDiscountAmount: 200000,
        totalPlcAmount: 300000,
        finalBuildupRate: 2550,
        finalBuildupCost: 5100000,
        carpetArea: 1500,
        originalVillaCost: 10100000,
        totalDiscountAmount: 540000,
        finalVillaAmount: 9860000,
      },
    });

    const text = pageText(pdf).join(' ');
    expect(text).toContain('FACING');
    expect(text).toContain('Land Calculation');
    expect(text).toContain('Buildup Calculation');
    expect(text).toContain('Final Quotation Summary');
    expect(text).toContain('Final Villa Quotation Amount');
    expect(text).toContain('98,60,000.00');
    expect(text).not.toContain('Final rate after discount');
  });

  it('renders the quotation date in the configured tenant timezone', async () => {
    const pdf = await renderQuotationPdf({
      ...quotation,
      quotationDate: new Date('2026-10-17T01:00:00.000Z'),
      timeZone: 'America/Los_Angeles',
    });

    expect(pageText(pdf).join(' ')).toContain('16 Oct 2026');
  });

  it('shows day-based payment timing and clearly excludes unconfigured taxes', async () => {
    const pdf = await renderQuotationPdf({
      ...quotation,
      installments: [
        { milestone: 'Booking token', percentage: 10, dueDays: 0 },
        { milestone: 'Registration', percentage: 90, dueDays: 60 },
      ],
    });

    const text = pageText(pdf).join(' ');
    expect(text).toContain('After 60 days');
    expect(text).toContain('No tax configuration is available');
    expect(text).toContain('Not included');
  });

  it('shows the unit booking advance separately and allocates milestones over the remaining amount', async () => {
    const pdf = await renderQuotationPdf({
      ...quotation,
      bookingAdvanceAmount: 100000,
      remainingAmount: 915000,
      installments: [
        { milestone: 'Booking stage less advance', percentage: 10, dueDays: 0, amount: 91500, amountBeforeGst: 91500, gstAmount: 0, stageDue: 91500 },
        { milestone: 'Agreement', percentage: 40, dueDays: 30, amount: 366000, amountBeforeGst: 366000, gstAmount: 0, stageDue: 366000 },
        { milestone: 'Possession', percentage: 50, dueDays: 365, amount: 457500, amountBeforeGst: 457500, gstAmount: 0, stageDue: 457500 },
      ],
    });

    const text = pageText(pdf).join(' ');
    expect(text).toContain('Booking Advance');
    expect(text).toContain('Total Payment Plan Amount');
    expect(text).toContain('1,00,000.00');
    expect(text).toContain('9,15,000.00');
    expect(text).toContain('10,15,000.00');
  });

  it('renders a Villa token and fixed Corpus Fund without adding the token twice', async () => {
    const pdf = await renderQuotationPdf({
      ...quotation,
      totalPrice: 1050000,
      gstAmount: 50000,
      gstPercent: 5,
      villaCostSchedule: true,
      bookingAdvanceAmount: 100000,
      installments: [
        { milestone: 'Booking', percentage: 10, dueDays: 10, amountBeforeGst: 0, gstAmount: 5000, stageDue: 5000 },
        { milestone: 'Handing Over', percentage: 90, dueDays: 60, amountBeforeGst: 900000, gstAmount: 45000, stageDue: 945000 },
        { milestone: 'Corpus Fund', kind: 'CORPUS_FUND', percentage: 0, dueDays: 60, amountBeforeGst: 100000, gstAmount: 0, stageDue: 100000 },
      ],
    });
    const text = pageText(pdf).join(' ');
    expect(text).toContain('Token Advance');
    expect(text).toContain('Corpus Fund');
    expect(text).toContain('Total payment schedule');
    expect(text).toContain('11,50,000.00');
    expect(text).not.toContain('Corpus Fund0%');
  });

  it('renders an undated Corpus Fund without inventing a due date', async () => {
    const pdf = await renderQuotationPdf({
      ...quotation,
      villaCostSchedule: true,
      installments: [
        { milestone: 'Corpus Fund', kind: 'CORPUS_FUND', percentage: 0, amountBeforeGst: 100000, gstAmount: 0, stageDue: 100000 },
      ],
    });
    const text = pageText(pdf).join(' ');
    expect(text).toContain('No due date');
    expect(text).not.toContain('On confirmation');
  });

  it('continues to render historical month-based installment snapshots', async () => {
    const pdf = await renderQuotationPdf({
      ...quotation,
      installments: [
        { milestone: 'Booking token', percentage: 10, dueMonths: 0 },
        { milestone: 'Registration', percentage: 90, dueMonths: 2 },
      ],
    });

    expect(pageText(pdf).join(' ')).toContain('After 2 months');
  });

  it('keeps the payment schedule heading on the same page as its rows', async () => {
    const pdf = await renderQuotationPdf({
      ...quotation,
      customerAddress: 'India',
      unitType: 'Penthouse',
      unitNumber: 'DCTParadise-U004',
      area: 1200,
      installments: [
        { milestone: 'Booking token', percentage: 10, dueDays: 0 },
        { milestone: 'Registration', percentage: 90, dueDays: 0 },
      ],
    });

    const schedulePage = pageText(pdf).find((page) => page.includes('Payment schedule'));
    expect(schedulePage).toContain('Milestone');
    expect(schedulePage).toContain('Booking token');
    expect(schedulePage).toContain('Registration');
  });

  it('renders the complete text due term without treating it as a numeric date', async () => {
    const pdf = await renderQuotationPdf({
      ...quotation,
      installments: [{ milestone: 'Handover', percentage: 100, dueDays: null, dueText: '7 days from the date of demand raise after completion of the handover stage' }],
    });
    const text = pageText(pdf).join(' ');
    expect(text).toContain('Due Date');
    expect(text).toContain('7 days from the date of demand raise');
    expect(text).toContain('after completion of the handover stage');
  });

  it('repeats the payment schedule heading when rows continue on the next page', async () => {
    const pdf = await renderQuotationPdf({
      ...quotation,
      installments: Array.from({ length: 32 }, (_, index) => ({
        milestone: `Step ${String(index + 1).padStart(2, '0')}`,
        percentage: index === 31 ? 69 : 1,
        dueDays: index * 10,
      })),
    });
    const pages = pageText(pdf);
    const first = pages.find((page) => page.includes('Step 01'));
    const last = pages.find((page) => page.includes('Step 32'));
    expect(first).toContain('Payment schedule');
    expect(first).toContain('Milestone');
    expect(last).toContain('Milestone');
    expect(last).not.toBe(first);
  });

  it('renders GST and stage-due columns in the payment schedule', async () => {
    const pdf = await renderQuotationPdf({
      ...quotation,
      gstPercent: 5,
      gstAmount: 50000,
      totalPrice: 1050000,
      installments: [
        {
          milestone: 'Booking stage',
          percentage: 10,
          dueDays: 0,
          amountBeforeGst: 100001,
          gstAmount: 4999,
          stageDue: 105000,
        },
        {
          milestone: 'Registration',
          percentage: 90,
          dueDays: 60,
          amountBeforeGst: 899999,
          gstAmount: 45001,
          stageDue: 945000,
        },
      ],
    });
    const schedulePage = pageText(pdf).find((page) => page.includes('Payment schedule'));

    expect(schedulePage).toContain('GST @5%');
    expect(schedulePage).toContain('Stage due with GST');
    expect(schedulePage).toContain('INR 1,00,001.00');
    expect(schedulePage).toContain('INR 4,999.00');
    expect(schedulePage).toContain('INR 8,99,999.00');
    expect(schedulePage).toContain('INR 45,001.00');
    expect(schedulePage).toContain('INR 1,05,000.00');
    expect(schedulePage).toContain('INR 9,45,000.00');
  });
});

import { afterAll, describe, expect, it, vi } from 'vitest';
import { Prisma, PrismaClient } from '@prisma/client';
import { findLeadDuplicatesBatch } from './leadDuplicateDetection';

const enabled = process.env.LEAD_DUPLICATE_READONLY_INTEGRATION === '1';
const prisma = enabled ? new PrismaClient() : null;

afterAll(async () => {
  await prisma?.$disconnect();
});

describe.skipIf(!enabled)('indexed Lead contact candidates', () => {
  it('returns the same duplicate matches as the existing query on a read-only snapshot', async () => {
    if (!prisma) throw new Error('Read-only integration database is not configured.');
    const first = await prisma.lead.findFirst({ select: { tenantId: true } });
    expect(first).not.toBeNull();
    if (!first) throw new Error('Read-only integration test requires existing leads.');
    const leads = await prisma.lead.findMany({
      where: { tenantId: first.tenantId },
      take: 50,
      select: { phone: true, countryCode: true, email: true },
    });
    const inputs = leads.map((lead) => ({
      phones: [{ field: 'phone', value: lead.phone, countryCode: lead.countryCode }],
      emails: [{ field: 'email', value: lead.email }],
    }));

    try {
      await prisma.$transaction(async (tx) => {
        vi.stubEnv('LEAD_IMPORT_INDEXED_DUPLICATE_SEARCH', '0');
        const previous = await findLeadDuplicatesBatch(tx, first.tenantId, inputs);
        vi.stubEnv('LEAD_IMPORT_INDEXED_DUPLICATE_SEARCH', '1');
        const indexed = await findLeadDuplicatesBatch(tx, first.tenantId, inputs);
        expect(indexed).toEqual(previous);
      }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 90000 });
    } finally {
      vi.unstubAllEnvs();
    }
  }, 100000);

  it('preserves the previous phone, email, and custom-field comparisons', async () => {
    if (!prisma) throw new Error('Read-only integration database is not configured.');
    const fixtures = [
      { phone: '+91 (987) 654-3210', email: '  Test@Example.invalid ', custom: { workPhone: '+91 98765-43210' } },
      { phone: '8000000000', email: 'other@example.invalid', custom: { workPhone: 9876543210 } },
      { phone: '', email: null, custom: { workPhone: { number: '9876543210' } } },
      { phone: null, email: '', custom: { workPhone: null } },
      { phone: '1', email: ' ', custom: ['9876543210'] },
      { phone: '9999999999999999', email: 'different@example.invalid', custom: {} },
    ];
    const phones = ['919876543210', '9876543210'];
    const emails = ['test@example.invalid'];
    const rows = Prisma.join(fixtures.map((item) => Prisma.sql`(
      ${item.phone}::text, ${item.email}::text, ${JSON.stringify(item.custom)}::jsonb
    )`));
    const result = await prisma.$queryRaw<Array<{
      oldPhone: boolean;
      newPhone: boolean;
      oldEmail: boolean;
      newEmail: boolean;
      oldCustom: boolean;
      newCustom: boolean;
    }>>(Prisma.sql`
      WITH fixtures(phone, email, custom) AS (VALUES ${rows}),
           contacts AS (SELECT ${phones}::text[] AS phones, ${emails}::text[] AS emails)
      SELECT
        regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') = ANY(contacts.phones) AS "oldPhone",
        "crm_import_phone_digits"(phone) && contacts.phones AS "newPhone",
        lower(btrim(coalesce(email, ''))) = ANY(contacts.emails) AS "oldEmail",
        "crm_import_email_values"(email) && contacts.emails AS "newEmail",
        regexp_replace(coalesce(custom ->> 'workPhone', ''), '[^0-9]', '', 'g') = ANY(contacts.phones) AS "oldCustom",
        ("crm_import_custom_phone_digits"(custom) && contacts.phones
          AND regexp_replace(coalesce(custom ->> 'workPhone', ''), '[^0-9]', '', 'g') = ANY(contacts.phones)) AS "newCustom"
      FROM fixtures CROSS JOIN contacts
    `);

    expect(result).toHaveLength(fixtures.length);
    for (const row of result) {
      expect(row.newPhone).toBe(row.oldPhone);
      expect(row.newEmail).toBe(row.oldEmail);
      expect(row.newCustom).toBe(row.oldCustom);
    }
  });
});

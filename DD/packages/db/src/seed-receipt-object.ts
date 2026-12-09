import { PrismaClient } from '@prisma/client';

type ReceiptField = {
  name: string;
  label: string;
  fieldType: string;
  section: string;
  lookupObject?: string;
  required?: boolean;
  unique?: boolean;
  defaultValue?: string;
  options?: string[];
};

const RECEIPT_FIELDS: ReceiptField[] = [
  { name: 'id', label: 'Receipt Record Id', fieldType: 'text', section: 'Receipt Details', required: true, unique: true },
  { name: 'receiptNumber', label: 'Receipt Number', fieldType: 'text', section: 'Receipt Details', required: true, unique: true },
  { name: 'kind', label: 'Receipt Type', fieldType: 'picklist', section: 'Receipt Details', defaultValue: 'MIS_SUBMISSION', options: ['MIS_SUBMISSION', 'CRM_PAYMENT'] },
  { name: 'purpose', label: 'Receipt Purpose', fieldType: 'picklist', section: 'Receipt Details', defaultValue: 'GENERAL', options: ['GENERAL', 'BOOKING_ADVANCE'] },
  { name: 'receiptDate', label: 'Receipt Date', fieldType: 'dateTime', section: 'Receipt Details', required: true },
  { name: 'receivedFrom', label: 'Received From', fieldType: 'text', section: 'Receipt Details', required: true },
  { name: 'amount', label: 'Amount', fieldType: 'currency', section: 'Receipt Details', required: true },
  { name: 'installmentIndex', label: 'Installment Sequence', fieldType: 'integer', section: 'Receipt Details' },
  { name: 'paymentMode', label: 'Payment Mode', fieldType: 'picklist', section: 'Receipt Details', required: true, defaultValue: 'Bank Transfer', options: ['Cash', 'Cheque', 'Bank Transfer', 'UPI', 'Card', 'Other'] },
  { name: 'transactionId', label: 'Transaction Id', fieldType: 'text', section: 'Receipt Details', unique: true },
  { name: 'receivedDate', label: 'Received Date', fieldType: 'dateTime', section: 'Receipt Details', required: true },
  { name: 'tenantId', label: 'Tenant Id', fieldType: 'text', section: 'Related Records', required: true },
  { name: 'leadId', label: 'Lead', fieldType: 'lookup', lookupObject: 'Lead', section: 'Related Records', required: true },
  { name: 'bookingId', label: 'Booking', fieldType: 'lookup', lookupObject: 'Booking', section: 'Related Records', required: true },
  { name: 'approvalStatus', label: 'Approval Status', fieldType: 'picklist', section: 'Approval', defaultValue: 'PENDING_APPROVAL', options: ['PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'ISSUED'] },
  { name: 'approvalStage', label: 'Approval Stage', fieldType: 'picklist', section: 'Approval', defaultValue: 'MIS', options: ['MIS', 'FINANCE', 'COMPLETED'] },
  { name: 'misApprovalStatus', label: 'MIS Approval Status', fieldType: 'picklist', section: 'MIS Review', options: ['PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'ISSUED'] },
  { name: 'misReviewedById', label: 'MIS Reviewed By', fieldType: 'lookup', lookupObject: 'User', section: 'MIS Review' },
  { name: 'misReviewedAt', label: 'MIS Reviewed At', fieldType: 'dateTime', section: 'MIS Review' },
  { name: 'misApprovalNote', label: 'MIS Approval Note', fieldType: 'longText', section: 'MIS Review' },
  { name: 'financeApprovalStatus', label: 'Finance Approval Status', fieldType: 'picklist', section: 'Finance Review', options: ['PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'ISSUED'] },
  { name: 'financeReviewedById', label: 'Finance Reviewed By', fieldType: 'lookup', lookupObject: 'User', section: 'Finance Review' },
  { name: 'financeReviewedAt', label: 'Finance Reviewed At', fieldType: 'dateTime', section: 'Finance Review' },
  { name: 'financeApprovalNote', label: 'Finance Approval Note', fieldType: 'longText', section: 'Finance Review' },
  { name: 'approvalSubmittedAt', label: 'Approval Submitted At', fieldType: 'dateTime', section: 'Approval' },
  { name: 'approvalReviewedAt', label: 'Approval Reviewed At', fieldType: 'dateTime', section: 'Approval' },
  { name: 'approvalNote', label: 'Approval Note', fieldType: 'longText', section: 'Approval' },
  { name: 'createdById', label: 'Created By', fieldType: 'lookup', lookupObject: 'User', section: 'Record History', required: true },
  { name: 'reviewedById', label: 'Reviewed By', fieldType: 'lookup', lookupObject: 'User', section: 'Record History' },
  { name: 'createdAt', label: 'Created At', fieldType: 'dateTime', section: 'Record History' },
  { name: 'updatedAt', label: 'Last Updated At', fieldType: 'dateTime', section: 'Record History' },
];

const prisma = new PrismaClient();

async function main() {
  const tenants = await prisma.tenant.findMany({ select: { id: true, name: true } });
  for (const tenant of tenants) {
    const admin = await prisma.user.findFirst({
      where: { tenantId: tenant.id, isActive: true, OR: [{ profile: { isAdmin: true } }, { isSuperAdmin: true }] },
      select: { id: true },
    });
    if (!admin) {
      console.warn(`Skipping ${tenant.name}: no admin user found`);
      continue;
    }

    const existing = await prisma.objectDefinition.findFirst({
      where: { tenantId: tenant.id, name: 'Receipt' },
      select: { id: true },
    });
    const object = existing ?? await prisma.objectDefinition.create({
      data: {
        tenantId: tenant.id,
        name: 'Receipt',
        label: 'Receipt',
        pluralLabel: 'Receipts',
        icon: 'receipt',
        description: 'Receipt payments and their MIS and Finance approval details',
        objectType: 'standard',
        createdBy: admin.id,
        updatedBy: admin.id,
      },
      select: { id: true },
    });

    const created = await prisma.fieldDefinition.createMany({
      data: RECEIPT_FIELDS.map((field, displayOrder) => ({
        tenantId: tenant.id,
        objectId: object.id,
        name: field.name,
        label: field.label,
        fieldType: field.fieldType,
        lookupObject: field.lookupObject,
        required: field.required ?? false,
        unique: field.unique ?? false,
        defaultValue: field.defaultValue,
        editable: false,
        visible: true,
        isActive: true,
        isCustomField: false,
        isStandardField: true,
        isNativeField: true,
        searchable: true,
        sortable: true,
        filterable: true,
        displayOrder,
        createdBy: admin.id,
        updatedBy: admin.id,
      })),
      skipDuplicates: true,
    });
    await prisma.fieldDefinition.updateMany({
      where: { tenantId: tenant.id, objectId: object.id, name: { in: RECEIPT_FIELDS.map(({ name }) => name) } },
      data: { isCustomField: false, isStandardField: true, isNativeField: true },
    });

    await prisma.fieldDefinition.updateMany({
      where: { tenantId: tenant.id, objectId: object.id, name: 'paymentMode' },
      data: { fieldType: 'picklist', defaultValue: 'Bank Transfer' },
    });

    for (const field of RECEIPT_FIELDS.filter((item) => item.options)) {
      const definition = await prisma.fieldDefinition.findFirst({
        where: { tenantId: tenant.id, objectId: object.id, name: field.name },
        select: { id: true },
      });
      if (!definition) continue;
      await prisma.picklistValue.createMany({
        data: field.options!.map((value, displayOrder) => ({
          tenantId: tenant.id,
          fieldId: definition.id,
          value,
          label: value.replace(/_/g, ' '),
          displayOrder,
          isDefault: value === field.defaultValue,
        })),
        skipDuplicates: true,
      });
    }

    const sections = new Map<string, string[]>();
    for (const field of RECEIPT_FIELDS) {
      sections.set(field.section, [...(sections.get(field.section) ?? []), field.name]);
    }
    const layout = await prisma.pageLayout.findFirst({
      where: { objectId: object.id, isDefault: true },
      select: { id: true },
    });
    if (!layout) {
      await prisma.pageLayout.create({
        data: {
          tenantId: tenant.id,
          objectId: object.id,
          name: 'Default Layout',
          isDefault: true,
          sections: [...sections].map(([name, fields]) => ({ name, fields })),
          createdBy: admin.id,
        },
      });
    }

    const profiles = await prisma.profile.findMany({
      where: {
        tenantId: tenant.id,
        OR: [{ isAdmin: true }, { name: { in: ['CRM', 'CRM Admin', 'Finance Team'] } }],
      },
      select: { id: true },
    });
    for (const profile of profiles) {
      await prisma.profileObjectPermission.upsert({
        where: { profileId_objectId: { profileId: profile.id, objectId: object.id } },
        create: {
          tenantId: tenant.id,
          profileId: profile.id,
          objectId: object.id,
          canRead: true,
          viewAll: true,
        },
        update: {},
      });
    }

    console.log(`${tenant.name}: Receipt object ready, ${created.count} fields created`);
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

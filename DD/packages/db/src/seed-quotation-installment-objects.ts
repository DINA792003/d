import { PrismaClient } from '@prisma/client';

type Spec = {
  name: string;
  label: string;
  fieldType: string;
  section: string;
  lookupObject?: string;
  options?: Array<{ value: string; label: string }>;
};

type ObjectSpec = {
  name: string;
  label: string;
  pluralLabel: string;
  icon: string;
  description: string;
  fields: Spec[];
};

const options = (...values: string[]) => values.map((value) => ({ value, label: value.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\B\w+/g, (w) => w.toLowerCase()) }));

const QUOTATION_FIELDS: Spec[] = [
  { name: 'id', label: 'Quotation Record Id', fieldType: 'text', section: 'Quotation Information' },
  { name: 'tenantId', label: 'Tenant Id', fieldType: 'text', section: 'Quotation Information' },
  { name: 'quotationNumber', label: 'Quotation Number', fieldType: 'text', section: 'Quotation Information' },
  { name: 'status', label: 'Status', fieldType: 'picklist', section: 'Quotation Information', options: options('CONFIRMED') },
  { name: 'confirmedAt', label: 'Confirmed At', fieldType: 'dateTime', section: 'Quotation Information' },
  { name: 'createdById', label: 'Created By', fieldType: 'lookup', lookupObject: 'User', section: 'Quotation Information' },
  { name: 'createdAt', label: 'Created At', fieldType: 'dateTime', section: 'Quotation Information' },
  { name: 'updatedAt', label: 'Updated At', fieldType: 'dateTime', section: 'Quotation Information' },
  { name: 'terms', label: 'Terms & Notes', fieldType: 'longText', section: 'Quotation Information' },
  { name: 'leadId', label: 'Lead', fieldType: 'lookup', lookupObject: 'Lead', section: 'Customer' },
  { name: 'customerName', label: 'Customer Name', fieldType: 'text', section: 'Customer' },
  { name: 'customerPhone', label: 'Customer Phone', fieldType: 'phone', section: 'Customer' },
  { name: 'customerEmail', label: 'Customer Email', fieldType: 'email', section: 'Customer' },
  { name: 'customerAddress', label: 'Customer Address', fieldType: 'text', section: 'Customer' },
  { name: 'siteVisitId', label: 'Site Visit', fieldType: 'lookup', lookupObject: 'SiteVisit', section: 'Project & Unit' },
  { name: 'projectId', label: 'Project', fieldType: 'lookup', lookupObject: 'Project', section: 'Project & Unit' },
  { name: 'projectName', label: 'Project Name', fieldType: 'text', section: 'Project & Unit' },
  { name: 'unitId', label: 'Unit', fieldType: 'lookup', lookupObject: 'Unit', section: 'Project & Unit' },
  { name: 'unitNumber', label: 'Unit Number', fieldType: 'text', section: 'Project & Unit' },
  { name: 'unitType', label: 'Unit Type', fieldType: 'text', section: 'Project & Unit' },
  { name: 'area', label: 'Area (sq ft)', fieldType: 'decimal', section: 'Project & Unit' },
  { name: 'pricePerSqFt', label: 'Price per Sq Ft', fieldType: 'currency', section: 'Pricing' },
  { name: 'basePrice', label: 'Base Price', fieldType: 'currency', section: 'Pricing' },
  { name: 'plcAmount', label: 'PLC Amount', fieldType: 'currency', section: 'Pricing' },
  { name: 'discountAmount', label: 'Discount Amount', fieldType: 'currency', section: 'Pricing' },
  { name: 'gstPercent', label: 'GST (%)', fieldType: 'percentage', section: 'Pricing' },
  { name: 'gstAmount', label: 'GST Amount', fieldType: 'currency', section: 'Pricing' },
  { name: 'totalPrice', label: 'Final Payable Amount', fieldType: 'currency', section: 'Pricing' },
  { name: 'corpusFundAmount', label: 'Corpus Fund Amount', fieldType: 'currency', section: 'Pricing' },
  { name: 'villaType', label: 'Villa Type', fieldType: 'text', section: 'Villa Details' },
  { name: 'facing', label: 'Facing', fieldType: 'text', section: 'Villa Details' },
  { name: 'villaLandArea', label: 'Villa Land Area (Sq. Ft.)', fieldType: 'decimal', section: 'Villa Land Calculation' },
  { name: 'commonLandArea', label: 'Common Land Area (Sq. Ft.)', fieldType: 'decimal', section: 'Villa Land Calculation' },
  { name: 'totalVillaLandArea', label: 'Total Villa Land Area (Sq. Ft.)', fieldType: 'decimal', section: 'Villa Details' },
  { name: 'landRate', label: 'Land Rate (Per Sq. Ft.)', fieldType: 'currency', section: 'Villa Land Calculation' },
  { name: 'landDiscountPerSqFt', label: 'Land Discount (Per Sq. Ft.)', fieldType: 'currency', section: 'Villa Land Calculation' },
  { name: 'originalLandCost', label: 'Original Land Cost', fieldType: 'currency', section: 'Villa Land Calculation' },
  { name: 'landDiscountAmount', label: 'Land Discount Amount', fieldType: 'currency', section: 'Villa Land Calculation' },
  { name: 'finalLandRate', label: 'Final Land Rate (Per Sq. Ft.)', fieldType: 'currency', section: 'Villa Land Calculation' },
  { name: 'finalLandCost', label: 'Final Land Cost', fieldType: 'currency', section: 'Villa Land Calculation' },
  { name: 'villaBuildupArea', label: 'Villa Buildup Area (Sq. Ft.)', fieldType: 'decimal', section: 'Villa Buildup Calculation' },
  { name: 'commonBuildupArea', label: 'Common Buildup Area (Sq. Ft.)', fieldType: 'decimal', section: 'Villa Buildup Calculation' },
  { name: 'totalVillaSaleableArea', label: 'Total Villa Saleable Area (Sq. Ft.)', fieldType: 'decimal', section: 'Villa Buildup Calculation' },
  { name: 'buildupRate', label: 'Buildup Area Rate (Per Sq. Ft.)', fieldType: 'currency', section: 'Villa Buildup Calculation' },
  { name: 'buildupDiscountPerSqFt', label: 'Buildup Discount (Per Sq. Ft.)', fieldType: 'currency', section: 'Villa Buildup Calculation' },
  { name: 'plcPerSqFt', label: 'PLC (Per Sq. Ft.)', fieldType: 'currency', section: 'Villa Buildup Calculation' },
  { name: 'originalBuildupCost', label: 'Original Buildup Cost', fieldType: 'currency', section: 'Villa Buildup Calculation' },
  { name: 'buildupDiscountAmount', label: 'Buildup Discount Amount', fieldType: 'currency', section: 'Villa Buildup Calculation' },
  { name: 'totalPlcAmount', label: 'Total PLC Amount', fieldType: 'currency', section: 'Villa Buildup Calculation' },
  { name: 'finalBuildupRate', label: 'Final Buildup Rate (Per Sq. Ft.)', fieldType: 'currency', section: 'Villa Buildup Calculation' },
  { name: 'finalBuildupCost', label: 'Final Buildup Cost', fieldType: 'currency', section: 'Villa Buildup Calculation' },
  { name: 'carpetArea', label: 'Carpet Area (Sq. Ft.)', fieldType: 'decimal', section: 'Villa Details' },
  { name: 'originalVillaCost', label: 'Original Villa Cost (Excluding PLC)', fieldType: 'currency', section: 'Final Quotation Summary' },
  { name: 'totalDiscountAmount', label: 'Total Discount Amount', fieldType: 'currency', section: 'Final Quotation Summary' },
  { name: 'finalVillaAmount', label: 'Final Villa Quotation Amount (Before GST)', fieldType: 'currency', section: 'Final Quotation Summary' },
  { name: 'paymentPlanName', label: 'Payment Plan Name', fieldType: 'text', section: 'Payment Plan' },
  { name: 'paymentPlanTemplateId', label: 'Payment Plan Template Id', fieldType: 'text', section: 'Payment Plan' },
  { name: 'paymentPlan', label: 'Payment Plan Snapshot', fieldType: 'longText', section: 'Payment Plan' },
];

const INSTALLMENT_FIELDS: Spec[] = [
  { name: 'bookingId', label: 'Booking', fieldType: 'lookup', lookupObject: 'Booking', section: 'Installment Information' },
  { name: 'quotationId', label: 'Quotation', fieldType: 'lookup', lookupObject: 'Quotation', section: 'Installment Information' },
  { name: 'leadId', label: 'Lead', fieldType: 'lookup', lookupObject: 'Lead', section: 'Installment Information' },
  { name: 'installmentIndex', label: 'Installment Sequence', fieldType: 'integer', section: 'Installment Information' },
  { name: 'milestone', label: 'Milestone', fieldType: 'text', section: 'Installment Information' },
  { name: 'kind', label: 'Installment Kind', fieldType: 'picklist', section: 'Installment Information', options: options('STANDARD', 'CORPUS_FUND') },
  { name: 'percentage', label: 'Percentage (%)', fieldType: 'percentage', section: 'Installment Information' },
  { name: 'amount', label: 'Installment Amount', fieldType: 'currency', section: 'Installment Information' },
  { name: 'amountBeforeGst', label: 'Amount Before GST', fieldType: 'currency', section: 'Installment Information' },
  { name: 'gstAmount', label: 'GST Amount', fieldType: 'currency', section: 'Installment Information' },
  { name: 'stageDue', label: 'Stage Due', fieldType: 'currency', section: 'Installment Information' },
  { name: 'dueDays', label: 'Due Days', fieldType: 'integer', section: 'Installment Information' },
  { name: 'dueMonths', label: 'Due Months', fieldType: 'integer', section: 'Installment Information' },
  { name: 'dueText', label: 'Due Text', fieldType: 'text', section: 'Installment Information' },
  { name: 'description', label: 'Description', fieldType: 'longText', section: 'Installment Information' },
  { name: 'dueDate', label: 'Due Date', fieldType: 'date', section: 'Installment Information' },
  { name: 'raiseDemandEnabled', label: 'Raise Demand Enabled', fieldType: 'boolean', section: 'Installment Information' },
  { name: 'paidAmount', label: 'Paid Amount', fieldType: 'currency', section: 'Payment Status' },
  { name: 'balanceAmount', label: 'Balance Amount', fieldType: 'currency', section: 'Payment Status' },
  { name: 'paymentStatus', label: 'Payment Status', fieldType: 'picklist', section: 'Payment Status', options: [
    { value: 'PENDING', label: 'Pending' },
    { value: 'PARTIALLY_PAID', label: 'Partially Paid' },
    { value: 'PAID', label: 'Paid' },
    { value: 'OVERDUE', label: 'Overdue' },
  ] },
  { name: 'receiptNumber', label: 'Receipt Number', fieldType: 'text', section: 'Payment' },
  { name: 'receiptDate', label: 'Receipt Date', fieldType: 'date', section: 'Payment' },
  { name: 'receivedFrom', label: 'Received From', fieldType: 'text', section: 'Payment' },
  { name: 'receivedAmount', label: 'Received Amount', fieldType: 'currency', section: 'Payment' },
  { name: 'paymentMode', label: 'Payment Mode', fieldType: 'text', section: 'Payment' },
  { name: 'transactionId', label: 'Transaction Id', fieldType: 'text', section: 'Payment' },
  { name: 'receivedDate', label: 'Received Date', fieldType: 'date', section: 'Payment' },
  { name: 'kind', label: 'Receipt Kind', fieldType: 'picklist', section: 'Payment', options: options('MIS_SUBMISSION', 'CRM_PAYMENT') },
  { name: 'approvalStatus', label: 'Approval Status', fieldType: 'picklist', section: 'Payment', options: options('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'ISSUED') },
  { name: 'approvalStage', label: 'Approval Stage', fieldType: 'picklist', section: 'Payment', options: options('MIS', 'FINANCE', 'COMPLETED') },
  { name: 'createdById', label: 'Created By', fieldType: 'lookup', lookupObject: 'User', section: 'Payment' },
  { name: 'createdAt', label: 'Created At', fieldType: 'dateTime', section: 'Payment' },
];

const OBJECTS: ObjectSpec[] = [
  { name: 'Quotation', label: 'Quotation', pluralLabel: 'Quotations', icon: 'file-text', description: 'Customer quotations created from the Quotation Builder', fields: QUOTATION_FIELDS },
  { name: 'PaymentInstallment', label: 'Payment Installment', pluralLabel: 'Payment Installments', icon: 'credit-card', description: 'Installment schedule and payments for bookings', fields: INSTALLMENT_FIELDS },
];

const VILLA_AREA_FIELD_SECTIONS: Record<string, string> = {
  villaLandArea: 'Villa Land Calculation',
  commonLandArea: 'Villa Land Calculation',
  villaBuildupArea: 'Villa Buildup Calculation',
  commonBuildupArea: 'Villa Buildup Calculation',
};

const fullAccess = { canCreate: true, canRead: true, canUpdate: true, canDelete: true, viewAll: true, modifyAll: true };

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
    for (const spec of OBJECTS) {
      const existing = await prisma.objectDefinition.findFirst({ where: { tenantId: tenant.id, name: spec.name }, select: { id: true } });
      const object = existing ?? await prisma.objectDefinition.create({
        data: {
          tenantId: tenant.id,
          name: spec.name,
          label: spec.label,
          pluralLabel: spec.pluralLabel,
          icon: spec.icon,
          description: spec.description,
          objectType: 'standard',
          createdBy: admin.id,
          updatedBy: admin.id,
        },
        select: { id: true },
      });

      const created = await prisma.fieldDefinition.createMany({
        data: spec.fields.map((field, index) => ({
          tenantId: tenant.id,
          objectId: object.id,
          name: field.name,
          label: field.label,
          fieldType: field.fieldType,
          lookupObject: field.lookupObject,
          editable: false,
          visible: true,
          isActive: true,
          isCustomField: false,
          isStandardField: true,
          isNativeField: true,
          searchable: true,
          sortable: true,
          filterable: true,
          displayOrder: index,
          createdBy: admin.id,
          updatedBy: admin.id,
        })),
        skipDuplicates: true,
      });
      await prisma.fieldDefinition.updateMany({
        where: { tenantId: tenant.id, objectId: object.id, name: { in: spec.fields.map(({ name }) => name) } },
        data: { isCustomField: false, isStandardField: true, isNativeField: true },
      });

      for (const field of spec.fields.filter((item) => item.options)) {
        const row = await prisma.fieldDefinition.findFirst({ where: { tenantId: tenant.id, objectId: object.id, name: field.name }, select: { id: true } });
        if (!row) continue;
        await prisma.picklistValue.createMany({
          data: field.options!.map((option, index) => ({
            tenantId: tenant.id,
            fieldId: row.id,
            value: option.value,
            label: option.label,
            displayOrder: index,
            isDefault: index === 0,
          })),
          skipDuplicates: true,
        });
      }

      const sections = new Map<string, string[]>();
      for (const field of spec.fields) sections.set(field.section, [...(sections.get(field.section) ?? []), field.name]);
      const layoutSections = [...sections].map(([name, fields]) => ({ name, fields }));
      const layout = await prisma.pageLayout.findFirst({
        where: { objectId: object.id, isDefault: true },
        select: { id: true, sections: true },
      });
      if (!layout) {
        await prisma.pageLayout.create({
          data: { tenantId: tenant.id, objectId: object.id, name: 'Default Layout', isDefault: true, sections: layoutSections, createdBy: admin.id },
        });
      } else {
        const currentSections = typeof layout.sections === 'string'
          ? JSON.parse(layout.sections)
          : layout.sections;
        const mergedSections = Array.isArray(currentSections)
          ? currentSections as Array<{ name: string; fields?: string[] }>
          : [];
        let changed = false;
        if (spec.name === 'Quotation') {
          for (const current of mergedSections) {
            const fields = current.fields ?? [];
            const retainedFields = fields.filter((field) => {
              const targetSection = VILLA_AREA_FIELD_SECTIONS[field];
              return !targetSection || targetSection === current.name;
            });
            if (retainedFields.length !== fields.length) {
              current.fields = retainedFields;
              changed = true;
            }
          }
          for (let index = mergedSections.length - 1; index >= 0; index--) {
            const section = mergedSections[index];
            if (
              ['Land Details', 'Buildup Details'].includes(section.name) &&
              (section.fields ?? []).length === 0
            ) {
              mergedSections.splice(index, 1);
              changed = true;
            }
          }
        }
        for (const section of layoutSections) {
          const current = mergedSections.find((item) => item.name === section.name);
          if (current) {
            const fields = [...new Set([...(current.fields ?? []), ...section.fields])];
            if (fields.length !== (current.fields ?? []).length) changed = true;
            current.fields = fields;
          } else {
            mergedSections.push(section);
            changed = true;
          }
        }
        if (changed) {
          await prisma.pageLayout.update({
            where: { id: layout.id },
            data: { sections: mergedSections, updatedBy: admin.id },
          });
        }
      }

      const adminProfiles = await prisma.profile.findMany({
        where: { tenantId: tenant.id, name: { in: ['Admin', 'CRM', 'CRM Admin'] } },
        select: { id: true },
      });
      for (const profile of adminProfiles) {
        await prisma.profileObjectPermission.upsert({
          where: { profileId_objectId: { profileId: profile.id, objectId: object.id } },
          create: { tenantId: tenant.id, profileId: profile.id, objectId: object.id, ...fullAccess },
          update: {},
        });
      }
      console.log(`${tenant.name}: ${spec.name} object ready, ${created.count} fields created`);
    }
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

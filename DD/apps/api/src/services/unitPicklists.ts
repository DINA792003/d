import { prisma } from '@dct-crm/db';

export const UNIT_TYPE_PICKLIST_FIELD = 'Unit_Type__c';
export const UNIT_STATUS_PICKLIST_FIELD = 'Status__c';

export async function getUnitPicklistConfiguration(tenantId: string, fieldName: string) {
  const object = await prisma.objectDefinition.findFirst({
    where: { tenantId, name: { equals: 'Unit', mode: 'insensitive' } },
    select: { id: true },
  });
  if (!object) return null;

  return prisma.fieldDefinition.findFirst({
    where: { tenantId, objectId: object.id, name: fieldName, fieldType: 'picklist', isActive: true, visible: true },
    select: {
      label: true,
      defaultValue: true,
      picklistValues: {
        where: { isActive: true },
        orderBy: { displayOrder: 'asc' },
        select: { value: true, isDefault: true, displayOrder: true },
      },
    },
  });
}

export async function validateUnitPicklistValue(tenantId: string, fieldName: string, value: string) {
  const field = await getUnitPicklistConfiguration(tenantId, fieldName);
  if (!field) return `The Unit picklist "${fieldName}" is not configured.`;
  if (!field.picklistValues.some((option) => option.value === value)) {
    return `"${value}" is not an active ${field.label} option.`;
  }
  return null;
}

export async function getDefaultUnitPicklistValue(tenantId: string, fieldName: string) {
  const field = await getUnitPicklistConfiguration(tenantId, fieldName);
  if (!field) return null;

  const options = field.picklistValues;
  return options.find((option) => option.isDefault)?.value
    || options.find((option) => option.value === field.defaultValue)?.value
    || options[0]?.value
    || null;
}

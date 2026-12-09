const configurableObjects = new Set(['booking', 'calldetail', 'paymentinstallment', 'receipt', 'task', 'quotation']);
const protectedFields = new Set([
  'id', 'tenantid', 'createdat', 'updatedat', 'createdbyid', 'lastmodifiedbyid',
  'sf_createdbyid', 'sf_lastmodifiedbyid', 'bookingnumber', 'quotationnumber', 'receiptnumber', 'callid',
]);
export const SITE_VISIT_STATUS_VALUES = ['SCHEDULED', 'COMPLETED', 'CANCELLED', 'MISSED', 'RESCHEDULED'] as const;

export function isSiteVisitStatusPicklist(
  objectName: string,
  field: { name: string; fieldType: string; isSystemField: boolean; isStandardField: boolean; isNativeField?: boolean },
): boolean {
  return objectName.toLowerCase() === 'sitevisit'
    && field.name.toLowerCase() === 'status'
    && field.fieldType === 'picklist'
    && !field.isSystemField
    && (field.isStandardField || field.isNativeField === true);
}
export function canConfigureNativeField(
  objectName: string,
  field: { name: string; isSystemField: boolean; isStandardField: boolean; isNativeField?: boolean },
): boolean {
  return configurableObjects.has(objectName.toLowerCase())
    && (field.isStandardField || field.isNativeField === true)
    && !field.isSystemField
    && !protectedFields.has(field.name.toLowerCase());
}

export function canConfigureNativePicklist(
  objectName: string,
  field: { name: string; fieldType: string; isSystemField: boolean; isStandardField: boolean; isNativeField?: boolean },
): boolean {
  return (field.isStandardField || field.isNativeField === true)
    && !field.isSystemField
    && !protectedFields.has(field.name.toLowerCase())
    && !(objectName.toLowerCase() === 'sitevisit' && field.name.toLowerCase() === 'status')
    && (field.fieldType === 'picklist' || field.fieldType === 'multiPicklist')
}

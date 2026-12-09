import { Prisma } from '@prisma/client';

const fields = [
  ['leadId', 'Lead ID', 'lookup', true],
  ['projectId', 'Project ID', 'lookup', true],
  ['scheduledAt', 'Scheduled Date/Time', 'dateTime', true],
  ['notes', 'Notes', 'longText', true],
  ['assigneeId', 'Assignee ID', 'lookup', false],
  ['status', 'Status', 'text', false],
  ['feedback', 'Feedback', 'longText', false],
  ['rating', 'Rating', 'number', false],
  ['visitType', 'Visit Type', 'text', false],
  ['transportRequired', 'Transport Required', 'boolean', false],
] as const;

export const siteVisitImportFieldNames: readonly string[] = fields.map(([name]) => name);
const modelFields = new Set(Prisma.dmmf.datamodel.models.find((model) => model.name === 'SiteVisit')?.fields.map((field) => field.name));

export function isSiteVisitImportField(field: { name: string; isCustomField?: boolean; isStandardField?: boolean }) {
  return siteVisitImportFieldNames.includes(field.name) ||
    (field.isCustomField === true && field.isStandardField === false && !modelFields.has(field.name));
}

export function withSiteVisitImportFields<T extends { name: string }>(existing: T[], objectId: string) {
  const names = new Set(existing.map((field) => field.name));
  return [
    ...existing,
    ...fields.filter(([name]) => !names.has(name)).map(([name, label, fieldType, required]) => ({
      id: `standard-${objectId}-${name}`,
      name, label, fieldType, required,
      visible: true, editable: true, isActive: true, isSystemField: false,
      isCustomField: false, isStandardField: true,
    })),
  ];
}

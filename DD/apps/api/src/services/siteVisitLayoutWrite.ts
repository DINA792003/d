import { Prisma } from '@prisma/client';
import { layoutSectionsForForm, SITE_VISIT_LAYOUT_EDITABLE_FIELDS } from '@dct-crm/shared';
import { prisma } from '@dct-crm/db';
import type { AuthRequest } from '../middleware/auth';
import { getAllFieldDefinitions, getUserFieldPermissions } from './metadata';
import { resolveAssignedLayout } from './layoutAccess';
import { validateObjectCustomFields } from './customFieldValidation';

const modelFields = new Set(Prisma.dmmf.datamodel.models.find((model) => model.name === 'SiteVisit')?.fields.map((field) => field.name));
const editableNativeFields = new Set<string>(SITE_VISIT_LAYOUT_EDITABLE_FIELDS);

export async function validateSiteVisitLayoutWrite(req: AuthRequest, input: unknown): Promise<string | null> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return 'Invalid Site Visit update';
  const body = input as Record<string, unknown>;
  const customFields = body.customFields === undefined ? {} : body.customFields;
  if (!customFields || typeof customFields !== 'object' || Array.isArray(customFields)) return 'Custom fields must be an object';
  const custom = customFields as Record<string, unknown>;
  const object = await prisma.objectDefinition.findFirst({
    where: { tenantId: req.tenantId!, name: { equals: 'SiteVisit', mode: 'insensitive' }, isActive: true },
    select: { id: true },
  });
  if (!object) return 'Site Visit field metadata is not configured';
  const [fields, permissions, layout] = await Promise.all([
    getAllFieldDefinitions(req.tenantId!, object.id, 'SiteVisit'),
    getUserFieldPermissions(req.tenantId!, req.user!.id, object.id),
    resolveAssignedLayout(req.tenantId!, req.user!.profileId, 'SiteVisit'),
  ]);
  if (!layout) return 'No active Site Visit layout is assigned';
  const rules = new Map(layoutSectionsForForm(layout.sections, layout.name)
    .filter((section) => section.showOnEdit)
    .flatMap((section) => section.fields.map((name) => [name, {
      readOnly: section.readOnly[name] === true,
      required: section.required[name] === true,
    }] as const)));
  const definitions = new Map(fields.map((field) => [field.name, field]));
  const fieldPermissions = new Map(permissions.map((permission) => [permission.fieldName, permission]));
  const entries = [
    ...Object.entries(body).filter(([name]) => name !== 'customFields').map(([name, value]) => ({ name, value, custom: false })),
    ...Object.entries(custom).map(([name, value]) => ({ name, value, custom: true })),
  ];
  for (const entry of entries) {
    const field = definitions.get(entry.name);
    const permission = fieldPermissions.get(entry.name);
    const rule = rules.get(entry.name);
    if (entry.custom ? modelFields.has(entry.name) : !editableNativeFields.has(entry.name)) {
      return `${entry.name} cannot be edited on the Site Visit layout`;
    }
    if (!field || field.isActive === false || field.visible === false || field.editable === false || field.isSystemField
      || (entry.custom && (!field.isCustomField || field.isStandardField))
      || permission?.canRead === false || permission?.canEdit === false || !rule || rule.readOnly) {
      return `${field?.label || entry.name} is not editable on your Site Visit layout`;
    }
    if (entry.custom && ['lookup', 'relationship', 'formula'].includes(field.fieldType)) {
      return `${field.label} cannot be edited on Site Visits yet`;
    }
    if (rule.required && (entry.value === null || entry.value === '' || (Array.isArray(entry.value) && !entry.value.length))) {
      return `${field.label} is required`;
    }
  }
  return validateObjectCustomFields(req.tenantId!, 'SiteVisit', custom, false);
}

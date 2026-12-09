import { followUpFieldKind, layoutSectionsForForm } from '@dct-crm/shared';
import { prisma } from '@dct-crm/db';
import type { AuthRequest } from '../middleware/auth';
import { resolveAssignedLayout } from './layoutAccess';
import { getAllFieldDefinitions, getUserFieldPermissions } from './metadata';
import { validateObjectCustomFields } from './customFieldValidation';

export function omitFollowUpAuditCustomFields(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const { customFields: _customFields, ...rest } = value as Record<string, unknown>;
  return rest;
}

export async function redactFollowUpCustomFields<T extends { customFields?: unknown }>(req: AuthRequest, rows: T[]): Promise<T[]> {
  if (!rows.some((row) => row.customFields && typeof row.customFields === 'object' && Object.keys(row.customFields).length)) return rows;
  const object = await prisma.objectDefinition.findFirst({
    where: { tenantId: req.tenantId!, name: { equals: 'FollowUp', mode: 'insensitive' }, isActive: true },
    select: { id: true },
  });
  if (!object) throw new Error('Follow-up field metadata is not configured');
  const [fields, permissions] = await Promise.all([
    getAllFieldDefinitions(req.tenantId!, object.id, 'FollowUp'),
    getUserFieldPermissions(req.tenantId!, req.user!.id, object.id),
  ]);
  const denied = new Set(permissions.filter((permission) => !permission.canRead).map((permission) => permission.fieldName));
  const visible = new Set(fields.filter((field) => field.isActive !== false && field.visible !== false
    && field.isCustomField && !field.isStandardField && followUpFieldKind(field.name) === 'custom' && !denied.has(field.name))
    .map((field) => field.name));
  return rows.map((row) => ({
    ...row,
    customFields: row.customFields && typeof row.customFields === 'object' && !Array.isArray(row.customFields)
      ? Object.fromEntries(Object.entries(row.customFields).filter(([name]) => visible.has(name)))
      : {},
  }));
}

export async function validateFollowUpLayoutWrite(req: AuthRequest, input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { error: 'Invalid follow-up update' };
  }
  const body = input as Record<string, unknown>;
  const custom = body.customFields === undefined ? {} : body.customFields;
  if (!custom || typeof custom !== 'object' || Array.isArray(custom)) {
    return { error: 'Custom fields must be an object' };
  }
  const customValues = custom as Record<string, unknown>;
  const object = await prisma.objectDefinition.findFirst({
    where: { tenantId: req.tenantId!, name: { equals: 'FollowUp', mode: 'insensitive' }, isActive: true },
    select: { id: true },
  });
  if (!object) return { error: 'Follow-up field metadata is not configured' };
  const [fields, permissions, layout] = await Promise.all([
    getAllFieldDefinitions(req.tenantId!, object.id, 'FollowUp'),
    getUserFieldPermissions(req.tenantId!, req.user!.id, object.id),
    resolveAssignedLayout(req.tenantId!, req.user!.profileId, 'FollowUp'),
  ]);
  if (!layout) return { error: 'No active Follow-up layout is assigned' };
  const sections = layoutSectionsForForm(layout.sections, layout.name).filter((section) => section.showOnEdit);
  const allowed = new Map(sections.flatMap((section) => section.fields.map((name) => [name, {
    readOnly: section.readOnly[name] === true,
    required: section.required[name] === true,
  }] as const)));
  const definitions = new Map(fields.map((field) => [field.name, field]));
  const fieldPermissions = new Map(permissions.map((permission) => [permission.fieldName, permission]));
  const entries = [
    ...Object.entries(body).filter(([name]) => name !== 'customFields').map(([name, value]) => ({ name, value, custom: false })),
    ...Object.entries(customValues).map(([name, value]) => ({ name, value, custom: true })),
  ];
  for (const { name, value, custom: isCustom } of entries) {
    const kind = followUpFieldKind(name);
    const field = definitions.get(name);
    const permission = fieldPermissions.get(name);
    const rule = allowed.get(name);
    if (kind === 'readonly' || (isCustom ? kind !== 'custom' : kind !== 'native')) {
      return { error: `Unsupported Follow-up field: ${name}` };
    }
    if (!field || field.isActive === false || field.visible === false || field.editable === false || field.isSystemField
      || (isCustom && (!field.isCustomField || field.isStandardField))
      || permission?.canRead === false || permission?.canEdit === false || !rule || rule.readOnly) {
      return { error: `${field?.label || name} is not editable on your Follow-up layout` };
    }
    if (isCustom && ['lookup', 'relationship', 'formula'].includes(field.fieldType)) {
      return { error: `${field.label} cannot be edited on Follow-ups yet` };
    }
    if (rule.required && (value === null || value === '' || (Array.isArray(value) && !value.length))) {
      return { error: `${field.label} is required` };
    }
  }
  const customError = await validateObjectCustomFields(req.tenantId!, 'FollowUp', customValues, false);
  if (customError) return { error: customError };
  return { customValues };
}

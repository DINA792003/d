import { prisma } from '@dct-crm/db';
import { siteVisitFieldSource } from '@dct-crm/shared';
import type { AuthRequest } from '../middleware/auth';
import { getAllFieldDefinitions, getUserFieldPermissions, getUserObjectPermissions } from './metadata';
import { canAccessLeadId } from './recordAccess';

type VisitForMapping = {
  leadId: string;
  notes: string | null;
  cancellationReason: string | null;
  cancelledAt: Date | null;
  visitType: string | null;
  customFields: unknown;
  lead: { leadNumber: string | null; firstName: string | null; lastName: string | null;
    phone: string | null; company: string | null; email: string | null; source: string | null } | null;
  creator: { profile: { name: string } | null } | null;
};

function configuredSource(rules: unknown) {
  if (!rules || typeof rules !== 'object' || Array.isArray(rules)) return undefined;
  const configured = (rules as Record<string, unknown>).siteVisitSource;
  if (configured === undefined || configured === null || configured === '') return undefined;
  const source = siteVisitFieldSource(rules);
  if (!source) throw new Error('Invalid Site Visit field source configuration');
  return source;
}

async function siteVisitMetadata(req: AuthRequest) {
  const object = await prisma.objectDefinition.findFirst({
    where: { tenantId: req.tenantId!, name: { equals: 'SiteVisit', mode: 'insensitive' }, isActive: true },
    select: { id: true },
  });
  if (!object) return null;
  const [fields, permissions] = await Promise.all([
    getAllFieldDefinitions(req.tenantId!, object.id, 'SiteVisit'),
    getUserFieldPermissions(req.tenantId!, req.user!.id, object.id),
  ]);
  return { fields, permissions };
}

export async function getSiteVisitMappedFields(req: AuthRequest, visit: VisitForMapping) {
  const metadata = await siteVisitMetadata(req);
  if (!metadata) return { values: {}, readOnly: [] };
  const { fields, permissions } = metadata;
  const mapped = fields.flatMap((field) => {
    const source = configuredSource('validationRules' in field ? field.validationRules : undefined);
    return source ? [{ field, source }] : [];
  });
  const values: Record<string, unknown> = {};
  const readOnly: string[] = [];
  const permissionMap = new Map(permissions.map((permission) => [permission.fieldName, permission]));
  const custom = visit.customFields && typeof visit.customFields === 'object' && !Array.isArray(visit.customFields)
    ? visit.customFields as Record<string, unknown> : {};
  let leadFields: Awaited<ReturnType<typeof getAllFieldDefinitions>> = [];
  let leadPermissions: Awaited<ReturnType<typeof getUserFieldPermissions>> = [];
  let canReadLead = false;
  if (mapped.some(({ source }) => source.value.startsWith('lead.'))) {
    const leadObject = await prisma.objectDefinition.findFirst({
      where: { tenantId: req.tenantId!, name: { equals: 'Lead', mode: 'insensitive' }, isActive: true },
      select: { id: true },
    });
    const objectPermissions = await getUserObjectPermissions(req.tenantId!, req.user!.id, 'Lead', req.user!);
    canReadLead = Boolean(leadObject && objectPermissions?.canRead && visit.lead && await canAccessLeadId(req.user!, visit.leadId));
    if (canReadLead && leadObject) {
      [leadFields, leadPermissions] = await Promise.all([
        getAllFieldDefinitions(req.tenantId!, leadObject.id, 'Lead'),
        getUserFieldPermissions(req.tenantId!, req.user!.id, leadObject.id),
      ]);
    }
  }
  for (const { field, source } of mapped) {
    const targetAllowed = field.isActive !== false && field.visible !== false && permissionMap.get(field.name)?.canRead !== false;
    const sourceName = source.value.split('.')[1];
    let sourceAllowed = true;
    if (source.value.startsWith('visit.')) {
      const sourceField = fields.find((candidate) => candidate.name === sourceName);
      sourceAllowed = Boolean((!sourceField || (sourceField.isActive !== false && sourceField.visible !== false))
        && permissionMap.get(sourceName)?.canRead !== false);
    } else if (source.value.startsWith('lead.')) {
      const sourceNames = source.value === 'lead.name' ? ['firstName', 'lastName'] : [sourceName];
      sourceAllowed = Boolean(canReadLead && sourceNames.every((name) => {
        const sourceField = leadFields.find((candidate) => candidate.name === name);
        return sourceField && sourceField.isActive !== false && sourceField.visible !== false
          && leadPermissions.find((permission) => permission.fieldName === name)?.canRead !== false;
      }));
    }
    const existing = custom[field.name];
    const hasExisting = existing !== undefined && existing !== null;
    if (!source.writable || hasExisting || !sourceAllowed
      || (source.value === 'visit.notes' && (permissionMap.get('notes')?.canEdit === false
        || fields.find((candidate) => candidate.name === 'notes')?.editable === false))) readOnly.push(field.name);
    if (!targetAllowed || !sourceAllowed) {
      values[field.name] = null;
      continue;
    }
    if (hasExisting) {
      values[field.name] = existing;
      continue;
    }
    switch (source.value) {
      case 'visit.notes': values[field.name] = visit.notes; break;
      case 'visit.cancellationReason': values[field.name] = visit.cancellationReason; break;
      case 'visit.cancelledAt': values[field.name] = visit.cancelledAt; break;
      case 'visit.visitType': values[field.name] = visit.visitType; break;
      case 'lead.leadNumber': values[field.name] = visit.lead?.leadNumber ?? null; break;
      case 'lead.name': values[field.name] = [visit.lead?.firstName, visit.lead?.lastName].map((part) => part?.trim()).filter(Boolean).join(' ') || null; break;
      case 'lead.phone': values[field.name] = visit.lead?.phone ?? null; break;
      case 'lead.company': values[field.name] = visit.lead?.company ?? null; break;
      case 'lead.email': values[field.name] = visit.lead?.email ?? null; break;
      case 'lead.source': values[field.name] = visit.lead?.source ?? null; break;
      case 'creator.profile': values[field.name] = visit.creator?.profile?.name ?? null; break;
    }
  }
  return { values, readOnly };
}

export async function translateSiteVisitMappedWrites(
  req: AuthRequest,
  input: Record<string, unknown>,
  existingCustomFields: unknown,
) {
  const metadata = await siteVisitMetadata(req);
  if (!metadata) return { error: 'Site Visit field metadata is not configured' };
  const { fields, permissions } = metadata;
  const custom = { ...(input.customFields as Record<string, unknown> | undefined) };
  const previous = existingCustomFields && typeof existingCustomFields === 'object' && !Array.isArray(existingCustomFields)
    ? existingCustomFields as Record<string, unknown> : {};
  const result: Record<string, unknown> = { ...input, customFields: custom };
  for (const field of fields) {
    if (!Object.prototype.hasOwnProperty.call(custom, field.name)) continue;
    const source = configuredSource('validationRules' in field ? field.validationRules : undefined);
    if (!source) continue;
    if (!source.writable) return { error: `${field.label} is read-only` };
    if (previous[field.name] !== undefined && previous[field.name] !== null) {
      return { error: `${field.label} has an existing independent value and cannot be changed through this mapping` };
    }
    const sourceField = fields.find((candidate) => candidate.name === 'notes');
    const permission = permissions.find((entry) => entry.fieldName === 'notes');
    if ((sourceField && (sourceField.isActive === false || sourceField.visible === false || sourceField.editable === false))
      || permission?.canRead === false || permission?.canEdit === false) {
      return { error: `${field.label} cannot be edited without access to Site Visit notes` };
    }
    if (result.notes !== undefined) return { error: 'Site Visit notes were supplied more than once' };
    result.notes = custom[field.name];
    delete custom[field.name];
  }
  return { input: result };
}

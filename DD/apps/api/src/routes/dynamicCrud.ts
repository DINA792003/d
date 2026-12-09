import { Router, Response } from 'express';
import { prisma } from '@dct-crm/db';
import { authenticate, AuthRequest } from '../middleware/auth';
import {
  listRecords,
  getRecord,
  getRecordByNumber,
  createRecord,
  updateRecord,
  deleteRecord,
  bulkCreateRecords,
} from '../services/dynamicCrud';
import {
  getUserObjectPermissions,
  getUserFieldPermissions,
  getObjectDefinition,
} from '../services/metadata';
import { followUpAccessWhere } from '../services/followUpAccess';
import { applyScope, getReportRecordAccessClause } from '../services/recordAccess';
import { EffectivePermissionService } from '../services/effectivePermissions';
import { getApprovalObjectRecord, listApprovalObjectRecords, type ApprovalDataSource } from '../services/approvalObjectRecords';

const router = Router();
router.use(authenticate);

async function canReadApprovalSource(req: AuthRequest, source: ApprovalDataSource) {
  if (req.tenantId !== req.user!.tenantId) return false;
  if (req.user!.isSuperAdmin) return true;
  const permissions = await EffectivePermissionService.getEffectivePermissionsCached(req.user!, req.user!.id);
  return EffectivePermissionService.hasPermissionIn(permissions, `${source}_APPROVAL_REVIEW`);
}

function approvalSource(object: { approvalDataSource?: string | null }): ApprovalDataSource | null {
  if (object.approvalDataSource === 'MIS' || object.approvalDataSource === 'FINANCE') return object.approvalDataSource;
  if (object.approvalDataSource) throw new Error('Invalid approval object data source');
  return null;
}

function relatedDataPage(query: unknown): { page: number; limit: number; skip: number } {
  const params = query as Record<string, unknown>;
  const requestedPage = Number(params.relatedPage);
  const requestedLimit = Number(params.relatedLimit);
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const limit = Number.isSafeInteger(requestedLimit) && requestedLimit > 0
    ? Math.min(requestedLimit, 100)
    : 20;
  return { page, limit, skip: (page - 1) * limit };
}

async function getCompaniesApiRelatedData(
  req: AuthRequest,
  recordData: Record<string, unknown>,
  query: unknown,
) {
  const tenantId = req.tenantId!;
  const companyId = recordData.companyId;
  if (typeof companyId !== 'string' || !companyId) return null;

  const company = await prisma.company.findFirst({
    where: { id: companyId, tenantId },
    select: { id: true, name: true },
  });
  if (!company) return null;

  const { page, limit, skip } = relatedDataPage(query);
  const [companyAccess, leadAccess, callAccess, followUpAccess, siteVisitAccess] = await Promise.all([
    checkObjectPermission(req, 'Company', 'read'),
    checkObjectPermission(req, 'Lead', 'read'),
    checkObjectPermission(req, 'Activity', 'read'),
    checkObjectPermission(req, 'FollowUp', 'read'),
    checkObjectPermission(req, 'SiteVisit', 'read'),
  ]);
  const canReadCompany = companyAccess.allowed;
  const canReadLeads = leadAccess.allowed;
  const canReadCalls = callAccess.allowed;
  const canReadFollowUps = followUpAccess.allowed;
  const canReadSiteVisits = siteVisitAccess.allowed;
  const leadWhere = applyScope(
    { tenantId },
    await getReportRecordAccessClause(req.user!, 'Lead'),
  );
  const callWhere = applyScope(
    { tenantId },
    await getReportRecordAccessClause(req.user!, 'CallDetail'),
  );
  const siteVisitWhere = applyScope(
    { tenantId },
    await getReportRecordAccessClause(req.user!, 'SiteVisit'),
  );
  const followUpWhere = canReadFollowUps
    ? await followUpAccessWhere(req.user!, tenantId)
    : { tenantId };
  const [leads, leadCount, calls, callCount, followUps, followUpCount, siteVisits, siteVisitCount] =
    await Promise.all([
      canReadLeads ? prisma.lead.findMany({
        where: leadWhere,
        select: { id: true, leadNumber: true, firstName: true, lastName: true, email: true, phone: true, status: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }) : Promise.resolve([]),
      canReadLeads ? prisma.lead.count({ where: leadWhere }) : Promise.resolve(0),
      canReadCalls ? prisma.callDetail.findMany({
        where: callWhere,
        select: { id: true, name: true, callId: true, leadId: true, callType: true, callFrom: true, callTo: true, startAt: true, endAt: true, duration: true, status: true, notes: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }) : Promise.resolve([]),
      canReadCalls ? prisma.callDetail.count({ where: callWhere }) : Promise.resolve(0),
      canReadFollowUps ? prisma.followUp.findMany({
        where: followUpWhere,
        select: { id: true, followUpNumber: true, title: true, description: true, dueDate: true, completedAt: true, isCompleted: true, isMissed: true, leadId: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }) : Promise.resolve([]),
      canReadFollowUps ? prisma.followUp.count({ where: followUpWhere }) : Promise.resolve(0),
      canReadSiteVisits ? prisma.siteVisit.findMany({
        where: siteVisitWhere,
        select: { id: true, siteVisitNumber: true, leadId: true, scheduledAt: true, completedAt: true, status: true, feedback: true, rating: true, notes: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }) : Promise.resolve([]),
      canReadSiteVisits ? prisma.siteVisit.count({ where: siteVisitWhere }) : Promise.resolve(0),
    ]);

  const paged = <T>(data: T[], total: number) => ({
    data,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  });
  return {
    ...(canReadCompany && { company }),
    ...(canReadLeads && { leads: paged(leads, leadCount) }),
    ...(canReadCalls && { calls: paged(calls, callCount) }),
    ...(canReadFollowUps && { followUps: paged(followUps, followUpCount) }),
    ...(canReadSiteVisits && { siteVisits: paged(siteVisits, siteVisitCount) }),
  };
}

async function checkObjectPermission(req: AuthRequest, objectName: string, action: 'create' | 'read' | 'update' | 'delete'): Promise<{ allowed: boolean; permissions: Awaited<ReturnType<typeof getUserObjectPermissions>> }> {
  if (req.user?.isSuperAdmin) return { allowed: true, permissions: null };

  const permissions = await getUserObjectPermissions(req.tenantId!, req.user!.id, objectName, req.user);
  if (!permissions) {
    const { EffectivePermissionService } = await import('../services/effectivePermissions');
    const perms = await EffectivePermissionService.getEffectivePermissionsCached(req.user!, req.user!.id);
    const hasFullAccess = perms.some((p) => p.name === 'FULL_SYSTEM_ACCESS');
    return { allowed: hasFullAccess, permissions: null };
  }

  switch (action) {
    case 'create': return { allowed: permissions.canCreate || permissions.modifyAll, permissions };
    case 'read': return { allowed: permissions.canRead || permissions.viewAll, permissions };
    case 'update': return { allowed: permissions.canUpdate || permissions.modifyAll, permissions };
    case 'delete': return { allowed: permissions.canDelete, permissions };
    default: return { allowed: false, permissions };
  }
}

async function canAccessOwnedRecord(req: AuthRequest, objectName: string, ownerId: string | null, action: 'read' | 'update' | 'delete') {
  const permissions = await getUserObjectPermissions(req.tenantId!, req.user!.id, objectName, req.user);
  if (!permissions) return true;
  if (permissions.modifyAll || (permissions.viewAll && action === 'read')) return true;

  return ownerId === req.user!.id;
}

function filterFieldsByPermission(
  data: Record<string, any>,
  fieldPermissions: { fieldName: string; canRead: boolean; canEdit: boolean }[],
  mode: 'read' | 'write'
): Record<string, any> {
  if (!fieldPermissions || fieldPermissions.length === 0) return data;

  const result: Record<string, any> = {};
  for (const [key, value] of Object.entries(data)) {
    const perm = fieldPermissions.find(fp => fp.fieldName === key);
    if (mode === 'read') {
      if (!perm || perm.canRead) {
        result[key] = value;
      }
    } else {
      if (!perm || perm.canEdit) {
        result[key] = value;
      }
    }
  }
  return result;
}

router.get('/:objectName', async (req: AuthRequest, res: Response) => {
  try {
    const { objectName } = req.params;
    const { allowed, permissions: objectPermissions } = await checkObjectPermission(req, objectName, 'read');
    if (!allowed) {
      return res.status(403).json({ success: false, error: 'Insufficient permissions to read this object' });
    }

    const object = await getObjectDefinition(req.tenantId!, objectName);
    if (!object) {
      return res.status(404).json({ success: false, error: 'Object not found' });
    }

    const { page, limit, search, sortBy, sortOrder, ...filters } = req.query;
    const cleanFilters: Record<string, any> = {};
    for (const [key, value] of Object.entries(filters)) {
      if (!key.startsWith('_') && key !== 'page' && key !== 'limit' && key !== 'relatedPage' && key !== 'relatedLimit' && key !== 'tenantId') {
        cleanFilters[key] = value;
      }
    }

    const ownerIds = req.user?.isSuperAdmin || !objectPermissions || objectPermissions.viewAll || objectPermissions.modifyAll
      ? undefined
      : [req.user!.id];
    const source = approvalSource(object);
    if (source && !(await canReadApprovalSource(req, source))) {
      return res.status(403).json({ success: false, error: 'Approval review permission is required' });
    }
    if (source && (search || sortBy || sortOrder || Object.keys(cleanFilters).length > 0)) {
      return res.status(400).json({ success: false, error: 'Search, sorting and filters are not supported for linked approval records' });
    }
    const currentPage = page ? Number(page) : 1;
    const pageSize = limit ? Number(limit) : 20;
    if (source && (!Number.isSafeInteger(currentPage) || currentPage < 1 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100)) {
      return res.status(400).json({ success: false, error: 'Invalid page or page size' });
    }
    const result = source ? await listApprovalObjectRecords(req.tenantId!, source, currentPage, pageSize, ownerIds) : await listRecords(req.tenantId!, objectName, {
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 20,
      search: search as string,
      filters: Object.keys(cleanFilters).length > 0 ? cleanFilters : undefined,
      sortBy: sortBy as string,
      sortOrder: (sortOrder as 'asc' | 'desc') || 'desc',
      ownerIds,
    });

    const fieldPerms = await getUserFieldPermissions(req.tenantId!, req.user!.id, object.id);

    result.data = result.data.map((record: any) => {
      const filtered = { ...record };
      if (fieldPerms && fieldPerms.length > 0) {
        filtered.data = filterFieldsByPermission(record.data, fieldPerms, 'read');
      }
      return filtered;
    });

    if (objectName.toLowerCase() === 'companiesapi') {
      result.data = await Promise.all(result.data.map(async (record: any) => ({
        ...record,
        relatedData: await getCompaniesApiRelatedData(req, record.data, req.query),
      })));
    }

    res.json({ success: true, ...result });
  } catch (error: any) {
    console.error('List records error:', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to fetch records' });
  }
});

router.get('/:objectName/:id', async (req: AuthRequest, res: Response) => {
  try {
    const { objectName, id } = req.params;
    const { allowed, permissions: objectPermissions } = await checkObjectPermission(req, objectName, 'read');
    if (!allowed) {
      return res.status(403).json({ success: false, error: 'Insufficient permissions to read this object' });
    }

    const object = await getObjectDefinition(req.tenantId!, objectName);
    if (!object) {
      return res.status(404).json({ success: false, error: 'Object not found' });
    }

    const source = approvalSource(object);
    if (source && !(await canReadApprovalSource(req, source))) {
      return res.status(403).json({ success: false, error: 'Approval review permission is required' });
    }
    const ownerIds = req.user?.isSuperAdmin || !objectPermissions || objectPermissions.viewAll || objectPermissions.modifyAll
      ? undefined
      : [req.user!.id];
    let record = source
      ? await getApprovalObjectRecord(req.tenantId!, source, id, ownerIds)
      : await getRecord(req.tenantId!, objectName, id);
    if (!record && !source) {
      record = await getRecordByNumber(req.tenantId!, objectName, id);
    }
    if (!record) {
      return res.status(404).json({ success: false, error: 'Record not found' });
    }

    if (!(await canAccessOwnedRecord(req, objectName, record.ownerId, 'read'))) {
      return res.status(403).json({ success: false, error: 'You do not have access to this record' });
    }

    const fieldPerms = await getUserFieldPermissions(req.tenantId!, req.user!.id, object.id);

    if (fieldPerms && fieldPerms.length > 0) {
      record.data = await filterFieldsByPermission(record.data, fieldPerms, 'read');
    }

    const responseRecord = objectName.toLowerCase() === 'companiesapi'
      ? {
          ...record,
          relatedData: await getCompaniesApiRelatedData(req, record.data, req.query),
        }
      : record;

    res.json({ success: true, data: responseRecord });
  } catch (error: any) {
    console.error('Get record error:', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to fetch record' });
  }
});

router.post('/:objectName', async (req: AuthRequest, res: Response) => {
  try {
    const { objectName } = req.params;
    const { allowed } = await checkObjectPermission(req, objectName, 'create');
    if (!allowed) {
      return res.status(403).json({ success: false, error: 'Insufficient permissions to create this object' });
    }

    const object = await getObjectDefinition(req.tenantId!, objectName);
    if (!object) {
      return res.status(404).json({ success: false, error: 'Object not found' });
    }
    if (approvalSource(object)) return res.status(405).json({ success: false, error: 'Linked approval records are read-only' });

    const fieldPerms = await getUserFieldPermissions(req.tenantId!, req.user!.id, object.id);
    const filteredData = await filterFieldsByPermission(req.body, fieldPerms, 'write');

    const record = await createRecord(req.tenantId!, objectName, filteredData, req.user!.id);
    res.status(201).json({ success: true, data: record });
  } catch (error: any) {
    console.error('Create record error:', error);
    if (error.message.includes('required') || error.message.includes('must be')) {
      return res.status(400).json({ success: false, error: error.message });
    }
    res.status(500).json({ success: false, error: error.message || 'Failed to create record' });
  }
});

router.put('/:objectName/:id', async (req: AuthRequest, res: Response) => {
  try {
    const { objectName, id } = req.params;
    const { allowed } = await checkObjectPermission(req, objectName, 'update');
    if (!allowed) {
      return res.status(403).json({ success: false, error: 'Insufficient permissions to update this object' });
    }

    const object = await getObjectDefinition(req.tenantId!, objectName);
    if (!object) {
      return res.status(404).json({ success: false, error: 'Object not found' });
    }
    if (approvalSource(object)) return res.status(405).json({ success: false, error: 'Linked approval records are read-only' });

    const existingRecord = await getRecord(req.tenantId!, objectName, id) || await getRecordByNumber(req.tenantId!, objectName, id);
    if (existingRecord && !(await canAccessOwnedRecord(req, objectName, existingRecord.ownerId, 'update'))) {
      return res.status(403).json({ success: false, error: 'You do not have access to update this record' });
    }

    const fieldPerms = await getUserFieldPermissions(req.tenantId!, req.user!.id, object.id);
    const filteredData = await filterFieldsByPermission(req.body, fieldPerms, 'write');

    const record = await updateRecord(req.tenantId!, objectName, id, filteredData, req.user!.id);
    if (!record) {
      return res.status(404).json({ success: false, error: 'Record not found' });
    }

    res.json({ success: true, data: record });
  } catch (error: any) {
    console.error('Update record error:', error);
    if (error.message.includes('required') || error.message.includes('must be')) {
      return res.status(400).json({ success: false, error: error.message });
    }
    res.status(500).json({ success: false, error: error.message || 'Failed to update record' });
  }
});

router.delete('/:objectName/:id', async (req: AuthRequest, res: Response) => {
  try {
    const { objectName, id } = req.params;
    const { allowed } = await checkObjectPermission(req, objectName, 'delete');
    if (!allowed) {
      return res.status(403).json({ success: false, error: 'Insufficient permissions to delete this object' });
    }

    const object = await getObjectDefinition(req.tenantId!, objectName);
    if (!object) return res.status(404).json({ success: false, error: 'Object not found' });
    if (approvalSource(object)) return res.status(405).json({ success: false, error: 'Linked approval records are read-only' });

    const existingRecord = await getRecord(req.tenantId!, objectName, id) || await getRecordByNumber(req.tenantId!, objectName, id);
    if (existingRecord && !(await canAccessOwnedRecord(req, objectName, existingRecord.ownerId, 'delete'))) {
      return res.status(403).json({ success: false, error: 'You do not have access to delete this record' });
    }

    const result = await deleteRecord(req.tenantId!, objectName, id, req.user!.id);
    if (!result) {
      return res.status(404).json({ success: false, error: 'Record not found' });
    }

    res.json({ success: true, message: 'Record deleted successfully' });
  } catch (error: any) {
    console.error('Delete record error:', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to delete record' });
  }
});

router.post('/:objectName/bulk', async (req: AuthRequest, res: Response) => {
  try {
    const { objectName } = req.params;
    const { allowed } = await checkObjectPermission(req, objectName, 'create');
    if (!allowed) {
      return res.status(403).json({ success: false, error: 'Insufficient permissions to create records' });
    }

    const object = await getObjectDefinition(req.tenantId!, objectName);
    if (!object) return res.status(404).json({ success: false, error: 'Object not found' });
    if (approvalSource(object)) return res.status(405).json({ success: false, error: 'Linked approval records are read-only' });

    const { records } = req.body;
    if (!Array.isArray(records)) {
      return res.status(400).json({ success: false, error: 'Records array is required' });
    }

    const result = await bulkCreateRecords(req.tenantId!, objectName, records, req.user!.id);
    res.status(201).json({ success: true, data: result });
  } catch (error: any) {
    console.error('Bulk create error:', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to create records' });
  }
});

export { router as dynamicCrudRoutes };
import { Router, Response } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '@dct-crm/db';
import { activitySchema } from '@dct-crm/shared';
import { authenticate, AuthRequest } from '../middleware/auth';
import { authorize } from '../middleware/authorization';
import {
  applyScope,
  canAccessActivity,
  canAccessLeadId,
  getScopeClause,
  getRecordScope,
  getHierarchyRecordScope,
  getReportRecordAccessClause,
  type RecordScope,
} from '../services/recordAccess';
import { EffectivePermissionService } from '../services/effectivePermissions';
import { applyCallLogStatusRule } from '../services/callLogStatus';
import { promoteNewLeadOnFirstActivity } from '../services/leadWorkflowExtras';
import { appendLeadProcessNote } from '../services/leadNotes';
import { getAllFieldDefinitions, getObjectDefinition, getUserFieldPermissions } from '../services/metadata';

const router = Router();

router.use(authenticate);

const calendarActivityTypes = ['TASK', 'SITE_VISIT', 'FOLLOW_UP', 'SCHEDULE', 'MEMO', 'MEETING'] as const;
const activityStatuses = ['PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'] as const;
const activityPriorities = ['LOW', 'MEDIUM', 'HIGH'] as const;
class TaskRelationshipConflict extends Error {}
export const activityUpdateFields = [
  'type', 'subject', 'description', 'leadId', 'customerId', 'siteVisitId', 'assignedToId',
  'status', 'priority', 'location', 'meetingUrl', 'notes', 'dueDate', 'startAt', 'endAt', 'reminderAt',
];

export function calendarActivityVisibilityFilter(scope: RecordScope): Prisma.ActivityWhereInput {
  if (scope.type === 'ALL') return {};
  const userIds = scope.type === 'OWNER' ? [scope.userId] : scope.userIds;
  return { userId: { in: userIds } };
}

function normalizeActivityInput(body: unknown): unknown {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return body;
  const input = body as Record<string, unknown>;
  const firstDefined = (...keys: string[]) => {
    const key = keys.find((candidate) => input[candidate] !== undefined);
    return key ? input[key] : undefined;
  };
  return {
    ...input,
    type: firstDefined('type', 'activityType', 'activity_type'),
    subject: firstDefined('subject', 'title'),
    startAt: firstDefined('startAt', 'start', 'start_datetime'),
    endAt: firstDefined('endAt', 'end', 'end_datetime'),
    leadId: firstDefined('leadId', 'lead_id'),
    customerId: firstDefined('customerId', 'customer_id'),
    siteVisitId: firstDefined('siteVisitId', 'site_visit_id'),
    assignedToId: firstDefined('assignedToId', 'assigned_to'),
    reminderAt: firstDefined('reminderAt', 'reminder'),
  };
}

type CalendarActivityRecord = Prisma.ActivityGetPayload<{
  include: {
    user: { select: { firstName: true; lastName: true } };
    assignedTo: { select: { firstName: true; lastName: true } };
    lead: { select: { id: true; firstName: true; lastName: true; company: true } };
  };
}>;

function calendarActivity(activity: CalendarActivityRecord) {
  const assignedTo = activity.assignedTo
    ? `${activity.assignedTo.firstName} ${activity.assignedTo.lastName}`.trim()
    : null;
  const start = activity.startAt;
  const end = activity.endAt || (start ? new Date(new Date(start).getTime() + 60 * 60 * 1000) : null);
  return {
    ...activity,
    activityType: activity.type,
    title: activity.subject,
    dueOnly: activity.type === 'TASK' && !activity.startAt && Boolean(activity.dueDate),
    start,
    end,
    assignedTo,
    customerId: activity.leadId,
    createdById: activity.userId,
    createdBy: activity.user
      ? `${activity.user.firstName} ${activity.user.lastName}`.trim()
      : null,
    reminder: activity.reminderAt,
  };
}

async function validateCalendarReferences(
  req: AuthRequest,
  data: {
    assignedToId?: string | null;
    leadId?: string | null;
    customerId?: string | null;
    siteVisitId?: string | null;
    projectId?: string | null;
    unitId?: string | null;
  },
) {
  if (data.assignedToId) {
    const scope = await getHierarchyRecordScope(req.user!);
    const visibleUserIds = scope.type === 'ALL'
      ? null
      : scope.type === 'OWNER'
        ? [scope.userId]
        : scope.userIds;
    if (visibleUserIds && !visibleUserIds.includes(data.assignedToId)) {
      return { status: 403 as const, error: 'Assigned user is outside your reporting hierarchy' };
    }
    const assignee = await prisma.user.findFirst({
      where: { id: data.assignedToId, tenantId: req.tenantId!, isActive: true },
      select: { id: true },
    });
    if (!assignee) {
      return { status: 400 as const, error: 'Assigned user must be an active user in this company' };
    }
  }

  const relatedLeadId = data.leadId ?? data.customerId;
  if (relatedLeadId && !(await canAccessLeadId(req.user!, relatedLeadId))) {
    return { status: 403 as const, error: 'You do not have access to the linked lead or customer' };
  }

  if (data.siteVisitId) {
    const siteVisit = await prisma.siteVisit.findFirst({
      where: applyScope(
        { id: data.siteVisitId, tenantId: req.tenantId! },
        await getScopeClause(req.user!, 'siteVisit'),
      ),
      select: { id: true },
    });
    if (!siteVisit) {
      return { status: 403 as const, error: 'You do not have access to the linked site visit' };
    }
  }

  for (const [objectName, id] of [['Project', data.projectId], ['Unit', data.unitId]] as const) {
    if (!id) continue;
    if (!req.user!.isSuperAdmin && !req.apiKey) {
      const permissions = await EffectivePermissionService.getEffectivePermissionsCached(req.user!, req.user!.id);
      if (!EffectivePermissionService.hasPermissionIn(permissions, `${objectName.toUpperCase()}_READ`)) {
        return { status: 403 as const, error: `You do not have access to the linked ${objectName.toLowerCase()}` };
      }
    }
    const where = applyScope(
      { id, tenantId: req.tenantId! },
      await getReportRecordAccessClause(req.user!, objectName),
    );
    const record = objectName === 'Project'
      ? await prisma.project.findFirst({ where, select: { id: true } })
      : await prisma.unit.findFirst({ where, select: { id: true } });
    if (!record) return { status: 403 as const, error: `You do not have access to the linked ${objectName.toLowerCase()}` };
  }

  return null;
}

export async function activityTaskLinkTableAvailable() {
  const [result] = await prisma.$queryRaw<Array<{ available: boolean }>>`
    SELECT to_regclass('"ActivityTaskLink"') IS NOT NULL AS "available"
  `;
  return Boolean(result?.available);
}

async function getVisibleTaskRelationship(
  req: AuthRequest,
  activity: { id: string; assignedToId: string | null; siteVisitId: string | null },
) {
  const permissions = req.user!.isSuperAdmin || req.apiKey
    ? null : await EffectivePermissionService.getEffectivePermissionsCached(req.user!, req.user!.id);
  if (permissions && !EffectivePermissionService.hasPermissionIn(permissions, 'TASK_READ')) return undefined;
  const scope = await getRecordScope(req.user!, 'Task', 'TASK');
  const ownerIds = scope.type === 'ALL' ? null : scope.type === 'OWNER' ? [scope.userId] : scope.userIds;
  if (ownerIds && (!activity.assignedToId || !ownerIds.includes(activity.assignedToId))) return undefined;

  const object = await getObjectDefinition(req.tenantId!, 'Task');
  if (!object || object.isActive === false) return undefined;
  const [fields, fieldPermissions] = await Promise.all([
    getAllFieldDefinitions(req.tenantId!, object.id, object.name),
    getUserFieldPermissions(req.tenantId!, req.user!.id, object.id),
  ]);
  if (!fields.some((field) => field.name === 'sf_WhatId' && field.isActive && field.visible !== false && !field.isSystemField)
    || fieldPermissions.some((field) => field.fieldName === 'sf_WhatId' && !field.canRead)) return undefined;

  if (!await activityTaskLinkTableAvailable()) return { state: 'migration-required' as const };
  const link = await prisma.activityTaskLink.findFirst({
    where: { activityId: activity.id, tenantId: req.tenantId! },
    select: { projectId: true, unitId: true },
  });
  if (!link) return null;
  if (Number(Boolean(link.projectId)) + Number(Boolean(link.unitId)) !== 1 || activity.siteVisitId) {
    throw new Error('Task has conflicting related records');
  }
  const objectName = link.projectId ? 'Project' : 'Unit';
  const id = link.projectId || link.unitId!;
  if (permissions && !EffectivePermissionService.hasPermissionIn(permissions, `${objectName.toUpperCase()}_READ`)) {
    return { state: 'restricted' as const };
  }
  const where = applyScope({ id, tenantId: req.tenantId! }, await getReportRecordAccessClause(req.user!, objectName));
  if (objectName === 'Project') {
    const project = await prisma.project.findFirst({ where, select: { id: true, name: true } });
    return project ? { state: 'visible' as const, type: 'Project' as const, id: project.id, label: project.name } : { state: 'restricted' as const };
  }
  const unit = await prisma.unit.findFirst({ where, select: { id: true, number: true } });
  return unit ? { state: 'visible' as const, type: 'Unit' as const, id: unit.id, label: unit.number } : { state: 'restricted' as const };
}

router.get('/', authorize('Activity', 'read'), async (req: AuthRequest, res: Response) => {
  try {
    const { page = 1, limit = 20, type, activity_type: activityType, leadId, customerId, customer_id: customerIdSnake, siteVisitId, userId, assigned_to: assignedToId, startDate, endDate, start, end, includeDueTasks, dueStart, dueEnd, status, priority, search, sortBy = 'createdAt', sortOrder = 'desc' } = req.query;
    const isCalendarQuery = start !== undefined || end !== undefined;
    const skip = (Number(page) - 1) * Number(limit);

    let where: any = { tenantId: req.tenantId! };
    const requestedType = activityType || type;
    const types = requestedType ? String(requestedType).split(',').filter(Boolean) : [];
    if (types.length === 1) where.type = types[0];
    else if (types.length > 1) where.type = { in: types };
    if (leadId || customerId || customerIdSnake) where.leadId = leadId || customerId || customerIdSnake;
    if (siteVisitId) where.siteVisitId = siteVisitId;
    if (userId) where.userId = userId;
    if (assignedToId) where.assignedToId = assignedToId;
    if (isCalendarQuery) {
      if (typeof start !== 'string' || typeof end !== 'string') {
        return res.status(400).json({ success: false, error: 'Both start and end dates are required' });
      }
      const rangeStart = new Date(start);
      const rangeEnd = new Date(end);
      if (!Number.isFinite(rangeStart.getTime()) || !Number.isFinite(rangeEnd.getTime()) || rangeStart > rangeEnd) {
        return res.status(400).json({ success: false, error: 'Invalid calendar date range' });
      }
      if (rangeEnd.getTime() - rangeStart.getTime() > 367 * 24 * 60 * 60 * 1000) {
        return res.status(400).json({ success: false, error: 'Calendar date range cannot exceed one year' });
      }
      const scheduled = {
        startAt: { not: null, lte: rangeEnd },
        OR: [{ endAt: { gte: rangeStart } }, { endAt: null, startAt: { gte: rangeStart } }],
      };
      const calendarRanges: Record<string, unknown>[] = [scheduled];
      if (includeDueTasks === 'true') {
        const parseDate = (value: unknown) => {
          if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
          const date = new Date(`${value}T00:00:00.000Z`);
          return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
        };
        const firstDueDate = parseDate(dueStart);
        const lastDueDate = parseDate(dueEnd);
        if (!firstDueDate || !lastDueDate || firstDueDate > lastDueDate
          || lastDueDate.getTime() - firstDueDate.getTime() > 367 * 24 * 60 * 60 * 1000) {
          return res.status(400).json({ success: false, error: 'Invalid Task due-date range' });
        }
        const permissions = req.user!.isSuperAdmin || req.apiKey
          ? null : await EffectivePermissionService.getEffectivePermissionsCached(req.user!, req.user!.id);
        if (!permissions || EffectivePermissionService.hasPermissionIn(permissions, 'TASK_READ')) {
          const scope = await getRecordScope(req.user!, 'Task', 'TASK');
          const ownerIds = scope.type === 'ALL' ? null : scope.type === 'OWNER' ? [scope.userId] : scope.userIds;
          calendarRanges.push({
            type: 'TASK',
            startAt: null,
            dueDate: { gte: firstDueDate, lt: new Date(lastDueDate.getTime() + 24 * 60 * 60 * 1000) },
            ...(ownerIds ? { assignedToId: { in: ownerIds } } : {}),
          });
        }
      }
      where.AND = [{ OR: calendarRanges }];
    } else if (startDate && endDate) {
      where.createdAt = {
        gte: new Date(startDate as string),
        lte: new Date(endDate as string),
      };
    }
    const statuses = status ? String(status).split(',').filter(Boolean) : [];
    if (statuses.length) {
      if (statuses.some((value) => !(activityStatuses as readonly string[]).includes(value))) {
        return res.status(400).json({ success: false, error: 'Invalid activity status' });
      }
      where.status = statuses.length === 1 ? statuses[0] : { in: statuses };
    }
    const priorities = priority ? String(priority).split(',').filter(Boolean) : [];
    if (priorities.length) {
      if (priorities.some((value) => !(activityPriorities as readonly string[]).includes(value))) {
        return res.status(400).json({ success: false, error: 'Invalid activity priority' });
      }
      where.priority = priorities.length === 1 ? priorities[0] : { in: priorities };
    }
    if (activityType && types.some((value) => !(calendarActivityTypes as readonly string[]).includes(value))) {
      return res.status(400).json({ success: false, error: 'Invalid calendar activity type' });
    }
    if (search) {
      where.OR = [
        { subject: { contains: search as string, mode: 'insensitive' } },
        { description: { contains: search as string, mode: 'insensitive' } },
        { notes: { contains: search as string, mode: 'insensitive' } },
      ];
    }
    if (isCalendarQuery) {
      where = applyScope(where, await getScopeClause(req.user!, 'activity'));
    } else {
      where = applyScope(where, await getScopeClause(req.user!, 'activity'));
    }

    const [activities, total] = await Promise.all([
      prisma.activity.findMany({
        where,
        include: {
          user: { select: { id: true, firstName: true, lastName: true } },
          assignedTo: { select: { id: true, firstName: true, lastName: true } },
          lead: { select: { id: true, firstName: true, lastName: true, phone: true, company: true } },
          siteVisit: { select: { id: true, scheduledAt: true, status: true } },
        },
        ...(isCalendarQuery ? {} : { skip, take: Math.min(Number(limit), 100) }),
        orderBy: isCalendarQuery ? { startAt: 'asc' } : { [sortBy as string]: sortOrder },
      }),
      isCalendarQuery ? Promise.resolve(0) : prisma.activity.count({ where }),
    ]);

    if (isCalendarQuery) {
      return res.json({ success: true, data: activities.map(calendarActivity) });
    }

    res.json({
      success: true,
      data: activities,
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        totalPages: Math.ceil(total / Number(limit)),
      },
    });
  } catch (error) {
    console.error('Get activities error:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch activities' });
  }
});

router.get('/summary', authorize('Activity', 'read'), async (req: AuthRequest, res: Response) => {
  try {
    const where = {
      tenantId: req.tenantId!,
      startAt: { not: null },
      ...calendarActivityVisibilityFilter(await getRecordScope(req.user!, 'Activity', 'ACTIVITY')),
    };
    const now = new Date();
    const todayStart = typeof req.query.todayStart === 'string' ? new Date(req.query.todayStart) : new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayEnd = typeof req.query.todayEnd === 'string' ? new Date(req.query.todayEnd) : new Date(todayStart.getTime() + 24 * 60 * 60 * 1000);
    if (!Number.isFinite(todayStart.getTime()) || !Number.isFinite(todayEnd.getTime()) || todayStart >= todayEnd) {
      return res.status(400).json({ success: false, error: 'Invalid today date range' });
    }
    const [total, today, upcoming, completed, siteVisits, meetings] = await Promise.all([
      prisma.activity.count({ where }),
      prisma.activity.count({ where: { ...where, startAt: { gte: todayStart, lt: todayEnd } } }),
      prisma.activity.count({ where: { ...where, startAt: { gte: now }, status: { in: ['PLANNED', 'IN_PROGRESS'] } } }),
      prisma.activity.count({ where: { ...where, status: 'COMPLETED' } }),
      prisma.activity.count({ where: { ...where, type: 'SITE_VISIT' } }),
      prisma.activity.count({ where: { ...where, type: 'MEETING' } }),
    ]);
    res.json({ success: true, data: { total, today, upcoming, completed, siteVisits, meetings } });
  } catch (error) {
    console.error('Get activity calendar summary error:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch activity calendar summary' });
  }
});

router.get('/options', authorize('Activity', 'read'), async (req: AuthRequest, res: Response) => {
  try {
    const userScope = await getHierarchyRecordScope(req.user!);
    const visibleUserIds = userScope.type === 'ALL'
      ? null
      : userScope.type === 'OWNER'
        ? [userScope.userId]
        : userScope.userIds;
    const [users, leads] = await Promise.all([
      prisma.user.findMany({
        where: { tenantId: req.tenantId!, isActive: true, ...(visibleUserIds ? { id: { in: visibleUserIds } } : {}) },
        select: { id: true, firstName: true, lastName: true },
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      }),
      prisma.lead.findMany({
        where: applyScope({ tenantId: req.tenantId! }, await getScopeClause(req.user!, 'lead')),
        select: { id: true, firstName: true, lastName: true, company: true },
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
        take: 200,
      }),
    ]);
    res.json({ success: true, data: { users, leads } });
  } catch (error) {
    console.error('Get activity calendar options error:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch activity calendar options' });
  }
});

router.get('/:id', authorize('Activity', 'read'), async (req: AuthRequest, res: Response) => {
  try {
    const activity = await prisma.activity.findFirst({
      where: { id: req.params.id, tenantId: req.tenantId! },
      include: {
        user: { select: { id: true, firstName: true, lastName: true, email: true } },
        assignedTo: { select: { id: true, firstName: true, lastName: true, email: true } },
        lead: { select: { id: true, firstName: true, lastName: true, phone: true, email: true } },
        siteVisit: { select: { id: true, scheduledAt: true, status: true, notes: true } },
      },
    });

    if (!activity) {
      return res.status(404).json({ success: false, error: 'Activity not found' });
    }

    if (!(await canAccessActivity(req.user!, activity))) {
      return res.status(403).json({ success: false, error: 'You do not have access to this activity' });
    }

    const taskRelationship = activity.type === 'TASK' ? await getVisibleTaskRelationship(req, activity) : undefined;
    res.json({ success: true, data: { ...activity, ...(taskRelationship !== undefined ? { taskRelationship } : {}) } });
  } catch (error) {
    console.error('Get activity error:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch activity' });
  }
});

export async function createActivityRecord(req: AuthRequest, input: unknown, allowTaskLink = false) {
    const data = activitySchema.parse(normalizeActivityInput(input));

    if (data.leadId !== undefined && data.customerId !== undefined && data.leadId !== data.customerId) {
      return { status: 400 as const, error: 'Lead and customer references must match' };
    }
    const relatedLeadId = data.leadId !== undefined ? data.leadId : data.customerId;
    const validatedData = { ...data, leadId: relatedLeadId };

    if (Number(Boolean(data.projectId)) + Number(Boolean(data.unitId)) + Number(Boolean(data.siteVisitId)) > 1) {
      return { status: 400 as const, error: 'Select only one related Site Visit, Project or Unit.' };
    }
    if ((data.projectId || data.unitId) && data.type !== 'TASK') {
      return { status: 400 as const, error: 'Project and Unit relationships are supported only for Tasks.' };
    }
    if ((data.projectId || data.unitId) && !allowTaskLink) {
      return { status: 400 as const, error: 'Use Task data import to set Project or Unit relationships.' };
    }
    if ((data.startAt == null) !== (data.endAt == null)) {
      return { status: 400 as const, error: 'Both start and end date/time are required for calendar activities' };
    }
    if (data.startAt && data.endAt && new Date(data.endAt) <= new Date(data.startAt)) {
      return { status: 400 as const, error: 'End date and time must be after the start date and time' };
    }
    const referenceError = await validateCalendarReferences(req, validatedData);
    if (referenceError) return referenceError;
    if (data.projectId || data.unitId) {
      if (!await activityTaskLinkTableAvailable()) {
        return { status: 503 as const, error: 'Task Project and Unit imports require the Activity Task Link database migration.' };
      }
    }
    if ((data.type === 'NOTE' && !data.description?.trim()) || (data.type === 'MEMO' && !data.description?.trim() && !data.notes?.trim())) {
      return { status: 400 as const, error: 'Note content is required' };
    }

    const activity = await prisma.$transaction(async (tx) => {
      const created = await tx.activity.create({
        data: {
          tenantId: req.tenantId!,
          userId: req.user!.id,
          type: data.type,
          subject: data.subject,
          description: data.description,
          dueDate: data.dueDate ? new Date(data.dueDate) : undefined,
          leadId: relatedLeadId || undefined,
          siteVisitId: data.siteVisitId || undefined,
          taskLink: data.projectId || data.unitId ? {
            create: { tenantId: req.tenantId!, projectId: data.projectId || undefined, unitId: data.unitId || undefined },
          } : undefined,
          assignedToId: data.assignedToId || undefined,
          startAt: data.startAt ? new Date(data.startAt) : undefined,
          endAt: data.endAt ? new Date(data.endAt) : undefined,
          status: data.status || 'PLANNED',
          completedAt: data.status === 'COMPLETED' ? new Date() : undefined,
          priority: data.priority || 'MEDIUM',
          location: data.location || undefined,
          meetingUrl: data.meetingUrl || undefined,
          reminderAt: data.reminderAt ? new Date(data.reminderAt) : undefined,
          notes: data.notes || undefined,
        },
        include: {
          user: { select: { id: true, firstName: true, lastName: true } },
          assignedTo: { select: { id: true, firstName: true, lastName: true } },
          lead: { select: { id: true, firstName: true, lastName: true, company: true } },
        },
      });

      let leadStatus: { changed: boolean; status: string } | null = null;
      if (relatedLeadId && data.type === 'CALL') {
        leadStatus = await applyCallLogStatusRule(relatedLeadId, tx, {
          tenantId: req.tenantId!,
          userId: req.user!.id,
          callLogId: created.id,
        });
      } else if (relatedLeadId) {
        await promoteNewLeadOnFirstActivity(tx, {
          tenantId: req.tenantId!,
          leadId: relatedLeadId,
          userId: req.user!.id,
          profileName: req.user!.profileName,
          activityLabel: data.type === 'NOTE' ? 'Note' : `Activity (${data.type})`,
        });
      }
      if (relatedLeadId) {
        await appendLeadProcessNote(tx, {
          tenantId: req.tenantId!,
          leadId: relatedLeadId,
          userId: req.user!.id,
          content: [
            `Activity logged: ${created.subject || data.type.replace(/_/g, ' ')}`,
            data.description?.trim() ? `Details: ${data.description.trim()}` : null,
            data.notes?.trim() ? `Notes: ${data.notes.trim()}` : null,
          ].filter(Boolean).join('\n'),
        });
      }

      await tx.auditLog.create({
        data: {
          tenantId: req.tenantId!,
          userId: req.user!.id,
          leadId: relatedLeadId || undefined,
          action: data.type === 'NOTE' ? 'NOTE_CREATED' : 'CREATE',
          objectType: 'Activity',
          objectId: created.id,
          newValues: data,
        },
      });

      return { created, leadStatus };
    });

    return {
      status: 201 as const,
      data: {
        ...calendarActivity(activity.created),
        ...(data.projectId ? { projectId: data.projectId } : {}),
        ...(data.unitId ? { unitId: data.unitId } : {}),
        ...(activity.leadStatus
          ? { leadStatus: activity.leadStatus.status, leadStatusChanged: activity.leadStatus.changed }
          : {}),
      },
    };
}

router.post('/', authorize('Activity', 'create'), async (req: AuthRequest, res: Response) => {
  try {
    const result = await createActivityRecord(req, req.body);
    if (result.status !== 201) return res.status(result.status).json({ success: false, error: result.error });
    res.status(201).json({ success: true, data: result.data });
  } catch (error: any) {
    if (error.name === 'ZodError') {
      return res.status(400).json({ success: false, error: error.errors[0].message });
    }
    console.error('Create activity error:', error);
    res.status(500).json({ success: false, error: 'Failed to create activity' });
  }
});

export async function updateActivityRecord(req: AuthRequest, id: string, input: unknown, expectedType?: 'TASK') {
    const existingActivity = await prisma.activity.findFirst({
      where: { id, tenantId: req.tenantId!, ...(expectedType ? { type: expectedType } : {}) },
    });

    if (!existingActivity) {
      return { status: 404 as const, error: 'Activity not found' };
    }

    if (!(await canAccessActivity(req.user!, existingActivity))) {
      return { status: 403 as const, error: 'You do not have access to this activity' };
    }
    let taskOwnerIds: string[] | null = null;
    if (expectedType === 'TASK') {
      const taskScope = await getRecordScope(req.user!, 'Task', 'TASK');
      taskOwnerIds = taskScope.type === 'ALL' ? null : taskScope.type === 'OWNER' ? [taskScope.userId] : taskScope.userIds;
      if (taskOwnerIds && (!existingActivity.assignedToId || !taskOwnerIds.includes(existingActivity.assignedToId))) {
        return { status: 403 as const, error: 'You do not have access to this Task' };
      }
    }

    const data = activitySchema.partial().parse(normalizeActivityInput(input));
    const changingTaskRelationship = existingActivity.type === 'TASK'
      && (data.siteVisitId !== undefined || data.projectId !== undefined || data.unitId !== undefined);
    if ((data.projectId !== undefined || data.unitId !== undefined) && expectedType !== 'TASK') {
      return { status: 400 as const, error: 'Use Task data update to change Project or Unit relationships.' };
    }
    if (Number(Boolean(data.projectId)) + Number(Boolean(data.unitId)) + Number(Boolean(data.siteVisitId)) > 1) {
      return { status: 400 as const, error: 'Select only one related Site Visit, Project or Unit.' };
    }
    if (expectedType && data.type !== undefined && data.type !== expectedType) {
      return { status: 400 as const, error: 'Task activity type cannot be changed by import.' };
    }
    if ((data.projectId || data.unitId) && data.type && data.type !== 'TASK') {
      return { status: 400 as const, error: 'Project and Unit relationships are supported only for Tasks.' };
    }

    if (data.leadId !== undefined && data.customerId !== undefined && data.leadId !== data.customerId) {
      return { status: 400 as const, error: 'Lead and customer references must match' };
    }
    const relatedLeadId = data.leadId !== undefined ? data.leadId : data.customerId;
    const validatedData = { ...data, ...(relatedLeadId !== undefined ? { leadId: relatedLeadId } : {}) };

    const effectiveStartAt = data.startAt === undefined ? existingActivity.startAt : data.startAt ? new Date(data.startAt) : null;
    const effectiveEndAt = data.endAt === undefined ? existingActivity.endAt : data.endAt ? new Date(data.endAt) : null;
    if ((effectiveStartAt == null) !== (effectiveEndAt == null)) {
      return { status: 400 as const, error: 'Both start and end date/time are required for calendar activities' };
    }
    if (effectiveStartAt && effectiveEndAt && effectiveEndAt <= effectiveStartAt) {
      return { status: 400 as const, error: 'End date and time must be after the start date and time' };
    }
    const referenceError = await validateCalendarReferences(req, validatedData);
    if (referenceError) return referenceError;
    const changingTaskType = existingActivity.type === 'TASK' && Boolean(data.type && data.type !== 'TASK');
    const linkTableAvailable = (changingTaskRelationship || changingTaskType)
      ? await activityTaskLinkTableAvailable() : false;
    if ((data.projectId || data.unitId) && !linkTableAvailable) {
      return { status: 503 as const, error: 'Task Project and Unit imports require the Activity Task Link database migration.' };
    }
    const updateData: Record<string, unknown> = {};
    for (const field of ['type', 'subject', 'description', 'leadId', 'siteVisitId', 'assignedToId', 'status', 'priority', 'location', 'meetingUrl', 'notes'] as const) {
      if (data[field] !== undefined) updateData[field] = data[field] || null;
    }
    if (relatedLeadId !== undefined) updateData.leadId = relatedLeadId;
    if (data.dueDate !== undefined) updateData.dueDate = data.dueDate ? new Date(data.dueDate) : null;
    if (data.startAt !== undefined) updateData.startAt = data.startAt ? new Date(data.startAt) : null;
    if (data.endAt !== undefined) updateData.endAt = data.endAt ? new Date(data.endAt) : null;
    if (data.reminderAt !== undefined) updateData.reminderAt = data.reminderAt ? new Date(data.reminderAt) : null;
    if (data.projectId || data.unitId) updateData.siteVisitId = null;
    if (data.status === 'COMPLETED') updateData.completedAt = existingActivity.completedAt || new Date();
    else if (data.status && existingActivity.status === 'COMPLETED') updateData.completedAt = null;

    let activity;
    try {
      activity = await prisma.$transaction(async (tx) => {
        const updated = await tx.activity.update({
          where: {
            id,
            ...(changingTaskRelationship || changingTaskType || expectedType ? { tenantId: req.tenantId!, type: 'TASK' as const } : {}),
            ...(taskOwnerIds ? { assignedToId: { in: taskOwnerIds } } : {}),
          },
          data: updateData,
          include: {
            user: { select: { id: true, firstName: true, lastName: true } },
            assignedTo: { select: { id: true, firstName: true, lastName: true } },
            lead: { select: { id: true, firstName: true, lastName: true, company: true } },
          },
        });
        const previousLink = (changingTaskRelationship || changingTaskType) && linkTableAvailable
          ? await tx.activityTaskLink.findFirst({ where: { activityId: id, tenantId: req.tenantId! } })
          : undefined;
        if (previousLink && (changingTaskType || (expectedType !== 'TASK' && data.siteVisitId !== undefined))) {
          throw new TaskRelationshipConflict('Use Task data update to change this relationship before changing its type or Site Visit.');
        }
        if (changingTaskRelationship && linkTableAvailable) {
          await tx.activityTaskLink.deleteMany({ where: { activityId: id, tenantId: req.tenantId! } });
          if (data.projectId || data.unitId) {
            await tx.activityTaskLink.create({
              data: { activityId: id, tenantId: req.tenantId!, projectId: data.projectId || null, unitId: data.unitId || null },
            });
          }
        }
        await tx.auditLog.create({
          data: {
            tenantId: req.tenantId!,
            userId: req.user!.id,
            leadId: existingActivity.leadId || undefined,
            action: 'UPDATE',
            objectType: 'Activity',
            objectId: updated.id,
            oldValues: previousLink ? { ...existingActivity, taskLink: previousLink } : existingActivity,
            newValues: data,
          },
        });
        if (existingActivity.leadId) {
          await appendLeadProcessNote(tx, {
            tenantId: req.tenantId!,
            leadId: existingActivity.leadId,
            userId: req.user!.id,
            content: `Activity updated: ${updated.subject || updated.type.replace(/_/g, ' ')}${updated.status ? ` · Status: ${updated.status.replace(/_/g, ' ')}` : ''}`,
          });
        }
        return updated;
      });
    } catch (error) {
      if (error instanceof TaskRelationshipConflict) return { status: 400 as const, error: error.message };
      throw error;
    }

    return { status: 200 as const, data: calendarActivity(activity) };
}

router.put('/:id', authorize('Activity', 'edit'), async (req: AuthRequest, res: Response) => {
  try {
    const result = await updateActivityRecord(req, req.params.id, req.body);
    if (result.status !== 200) return res.status(result.status).json({ success: false, error: result.error });
    return res.json({ success: true, data: result.data });
  } catch (error: any) {
    if (error.name === 'ZodError') {
      return res.status(400).json({ success: false, error: error.errors[0].message });
    }
    console.error('Update activity error:', error);
    res.status(500).json({ success: false, error: 'Failed to update activity' });
  }
});

router.delete('/:id', authorize('Activity', 'delete'), async (req: AuthRequest, res: Response) => {
  try {
    const activity = await prisma.activity.findFirst({
      where: { id: req.params.id, tenantId: req.tenantId! },
    });

    if (!activity) {
      return res.status(404).json({ success: false, error: 'Activity not found' });
    }

    if (!(await canAccessActivity(req.user!, activity))) {
      return res.status(403).json({ success: false, error: 'You do not have access to this activity' });
    }

    await prisma.$transaction(async (tx) => {
      await tx.activity.delete({ where: { id: req.params.id } });
      await tx.auditLog.create({
        data: {
          tenantId: req.tenantId!,
          userId: req.user!.id,
          leadId: activity.leadId || undefined,
          action: 'DELETE',
          objectType: 'Activity',
          objectId: req.params.id,
          oldValues: activity,
        },
      });
      if (activity.leadId) {
        await appendLeadProcessNote(tx, {
          tenantId: req.tenantId!,
          leadId: activity.leadId,
          userId: req.user!.id,
          content: `Activity deleted: ${activity.subject || activity.type.replace(/_/g, ' ')}`,
        });
      }
    });

    res.json({ success: true, message: 'Activity deleted successfully' });
  } catch (error) {
    console.error('Delete activity error:', error);
    res.status(500).json({ success: false, error: 'Failed to delete activity' });
  }
});

router.put('/:id/complete', authorize('Activity', 'edit'), async (req: AuthRequest, res: Response) => {
  try {
    const activity = await prisma.activity.findFirst({
      where: { id: req.params.id, tenantId: req.tenantId! },
    });

    if (!activity) {
      return res.status(404).json({ success: false, error: 'Activity not found' });
    }

    if (!(await canAccessActivity(req.user!, activity))) {
      return res.status(403).json({ success: false, error: 'You do not have access to this activity' });
    }

    const updatedActivity = await prisma.$transaction(async (tx) => {
      const completedAt = new Date();
      const updated = await tx.activity.update({
        where: { id: req.params.id },
        data: { status: 'COMPLETED', completedAt },
      });
      await tx.auditLog.create({
        data: {
          tenantId: req.tenantId!,
          userId: req.user!.id,
          leadId: activity.leadId || undefined,
          action: 'STATUS_CHANGE',
          objectType: 'Activity',
          objectId: activity.id,
          oldValues: { completedAt: activity.completedAt, status: activity.status },
          newValues: { completedAt, status: 'COMPLETED' },
        },
      });
      if (activity.leadId) {
        await appendLeadProcessNote(tx, {
          tenantId: req.tenantId!,
          leadId: activity.leadId,
          userId: req.user!.id,
          content: `Activity completed: ${activity.subject || activity.type.replace(/_/g, ' ')}`,
        });
      }
      return updated;
    });

    res.json({ success: true, data: updatedActivity });
  } catch (error) {
    console.error('Complete activity error:', error);
    res.status(500).json({ success: false, error: 'Failed to complete activity' });
  }
});

export { router as activityRoutes };
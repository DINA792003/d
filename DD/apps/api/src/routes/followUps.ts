import { Router, Response } from 'express';
import { prisma } from '@dct-crm/db';
import { crmDateRangeBounds, formatCRMDateTime, followUpSchema } from '@dct-crm/shared';
import {
  DuplicateScheduledFollowUpError,
  ensureNoDuplicateScheduledFollowUp,
  futureFollowUpError,
  getNextFollowUpNumber,
  presentFollowUp,
  resolveFollowUpLinks,
} from '../services/followUpService';
import { authenticate, AuthRequest } from '../middleware/auth';
import { listOrderBy, listViewConstraint, mergeListWhere } from '../services/listViewService';
import { authorize } from '../middleware/authorization';
import { canAccessLeadId, getRecordScope } from '../services/recordAccess';
import { followUpAccessWhere, followUpWriteAccessWhere } from '../services/followUpAccess';
import { normalizeOverdueFollowUps, promoteNewLeadOnFirstActivity } from '../services/leadWorkflowExtras';
import { tagLeadFollowUpEvents } from '../services/leadEventTagging';
import { followUpStatusChangeData, logFollowUpStatusChangeRules } from '../services/salesforceFollowUpRules';
import { appendLeadProcessNote } from '../services/leadNotes';
import { getTenantTimezone } from '../services/tenantTimezone';
import { omitFollowUpAuditCustomFields, redactFollowUpCustomFields, validateFollowUpLayoutWrite } from '../services/followUpLayoutWrite';
import { Prisma } from '@prisma/client';

const router = Router();

// The Follow-up page layout reads these as top-level fields; the API loads them as nested records.
function withFollowUpDisplayFields<T extends object>(item: T): T & Record<string, unknown> {
  const f = item as any;
  const text = (...values: unknown[]) =>
    values.find((value) => typeof value === 'string' && value.trim() !== '') as string | undefined ?? null;
  const personName = (person: any) =>
    person ? [person.firstName, person.lastName].filter(Boolean).join(' ').trim() || null : null;
  return {
    ...item,
    leadNumber: text(f.leadNumber, f.lead?.leadNumber),
    leadName: text(f.leadName, personName(f.lead)),
    enquiryNumber: text(f.enquiryNumber, f.enquiry?.enquiryNumber),
    bookingNumber: text(f.bookingNumber, f.booking?.bookingNumber),
    ownerName: text(f.ownerName, personName(f.owner)),
    assignedToName: text(f.assignedToName, personName(f.assignedTo)),
  };
}

router.use(authenticate);

async function userIsInReportingScope(req: AuthRequest, targetUserId: string): Promise<boolean> {
  const scope = await getRecordScope(req.user!, 'User', 'USER');
  if (scope.type === 'ALL') return true;
  const userIds = scope.type === 'OWNER' ? [scope.userId] : scope.userIds;
  return userIds.includes(targetUserId);
}

router.get('/', authorize('FollowUp', 'read'), async (req: AuthRequest, res: Response) => {
  try {
    await normalizeOverdueFollowUps(req.tenantId!);
    const { page = 1, limit = 20, isCompleted, status, leadId, ownerId, search, startDate, endDate } = req.query;
    const skip = (Number(page) - 1) * Number(limit);

    const access = await followUpAccessWhere(req.user!, req.tenantId!);
    const filters: any = {};
    if (isCompleted !== undefined) filters.isCompleted = isCompleted === 'true';
    if (status === 'MISSED') filters.isMissed = true;
    if (status === 'COMPLETED') filters.isCompleted = true;
    if (status === 'SCHEDULED' || status === 'OPEN') {
      filters.isCompleted = false;
      filters.isMissed = false;
      filters.status = { not: 'CANCELLED' };
    }
    if (status === 'CANCELLED') filters.status = 'CANCELLED';
    if (leadId) filters.leadId = leadId;
    if (ownerId) filters.ownerId = ownerId;
    if (search) {
      const contains = { contains: search as string, mode: 'insensitive' as const };
      filters.OR = [
        { title: contains },
        { subject: contains },
        { description: contains },
        { followUpNumber: contains },
      ];
    }
    if (startDate || endDate) {
      const range = crmDateRangeBounds(
        startDate ? String(startDate) : undefined,
        endDate ? String(endDate) : undefined,
        await getTenantTimezone(req.tenantId!),
      );
      if ('error' in range) {
        return res.status(400).json({ success: false, error: range.error });
      }
      if (range.gte || range.lt) filters.dueDate = range;
    }
    const where: any = { AND: [access, filters] };
    const viewConstraint = await listViewConstraint(req, 'FOLLOW_UP');
    if (!viewConstraint.ok) return res.status(viewConstraint.status).json({ success: false, error: viewConstraint.error });
    mergeListWhere(where, viewConstraint.where);
    const sorted = typeof req.query.sortBy === 'string' && req.query.sortBy
      ? listOrderBy('FOLLOW_UP', req.query.sortBy, req.query.sortOrder || 'asc')
      : { ok: true as const, orderBy: null };
    if (!sorted.ok) return res.status(400).json({ success: false, error: sorted.error });
    const orderBy = sorted.orderBy || (req.query.statusOrder === 'true'
      ? [{ isCompleted: 'asc' as const }, { isMissed: 'asc' as const }, { dueDate: 'asc' as const }]
      : { dueDate: 'asc' as const });

    const [followUps, total] = await Promise.all([
      prisma.followUp.findMany({
        where,
        include: {
          owner: { select: { id: true, firstName: true, lastName: true, profile: { select: { name: true } } } },
          assignedTo: { select: { id: true, firstName: true, lastName: true } },
          enquiry: { select: { id: true, enquiryNumber: true } },
          booking: { select: { id: true, bookingNumber: true } },
          lead: { select: { id: true, leadNumber: true, firstName: true, lastName: true, phone: true, mobile: true, source: true, status: true, createdAt: true } },
        },
        skip,
        take: Number(limit),
        orderBy,
      }),
      prisma.followUp.count({ where }),
    ]);

    res.json({
      success: true,
      data: (await redactFollowUpCustomFields(req, followUps)).map((followUp) => withFollowUpDisplayFields(presentFollowUp(followUp))),
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        totalPages: Math.ceil(total / Number(limit)),
      },
    });
  } catch (error) {
    console.error('Get follow-ups error:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch follow-ups' });
  }
});

router.get('/my', authorize('FollowUp', 'read'), async (req: AuthRequest, res: Response) => {
  try {
    await normalizeOverdueFollowUps(req.tenantId!);
    const { page = 1, limit = 20, isCompleted, status, sortBy = 'dueDate', sortOrder = 'asc' } = req.query;
    const skip = (Number(page) - 1) * Number(limit);

    const where: any = { AND: [await followUpAccessWhere(req.user!, req.tenantId!), { ownerId: req.user!.id }] };
    if (isCompleted !== undefined) where.isCompleted = isCompleted === 'true';
    if (status === 'MISSED') where.isMissed = true;
    if (status === 'COMPLETED') where.isCompleted = true;
    if (status === 'SCHEDULED' || status === 'OPEN') {
      where.isCompleted = false;
      where.isMissed = false;
      where.status = { not: 'CANCELLED' };
    }
    if (status === 'CANCELLED') where.status = 'CANCELLED';

    const [followUps, total] = await Promise.all([
      prisma.followUp.findMany({
        where,
        include: {
          lead: { select: { id: true, leadNumber: true, firstName: true, lastName: true, phone: true } },
        },
        skip,
        take: Number(limit),
        orderBy: { [sortBy as string]: sortOrder },
      }),
      prisma.followUp.count({ where }),
    ]);

    res.json({
      success: true,
      data: (await redactFollowUpCustomFields(req, followUps)).map((followUp) => withFollowUpDisplayFields(presentFollowUp(followUp))),
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        totalPages: Math.ceil(total / Number(limit)),
      },
    });
  } catch (error) {
    console.error('Get my follow-ups error:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch follow-ups' });
  }
});

router.get('/:id', authorize('FollowUp', 'read'), async (req: AuthRequest, res: Response) => {
  try {
    await normalizeOverdueFollowUps(req.tenantId!);
    const followUp = await prisma.followUp.findFirst({
      where: { id: req.params.id, ...await followUpAccessWhere(req.user!, req.tenantId!) },
      include: {
        owner: { select: { id: true, firstName: true, lastName: true, email: true, profile: { select: { name: true } } } },
        assignedTo: { select: { id: true, firstName: true, lastName: true, email: true } },
        enquiry: { select: { id: true, enquiryNumber: true, leadId: true } },
        booking: { select: { id: true, bookingNumber: true, leadId: true } },
        lead: {
          select: {
            id: true,
            leadNumber: true,
            firstName: true,
            lastName: true,
            company: true,
            phone: true,
            mobile: true,
            secondaryPhone: true,
            email: true,
            status: true,
            source: true,
            createdAt: true,
          },
        },
      },
    });

    if (!followUp) {
      return res.status(404).json({ success: false, error: 'Follow-up not found' });
    }

    const history = await prisma.auditLog.findMany({
      where: { tenantId: req.tenantId!, objectType: 'FollowUp', objectId: followUp.id },
      include: { user: { select: { id: true, firstName: true, lastName: true, email: true } } },
      orderBy: { createdAt: 'desc' },
      take: 10,
    });

    const earlier = followUp.leadId
      ? await prisma.followUp.findMany({
          where: {
            ...await followUpAccessWhere(req.user!, req.tenantId!),
            leadId: followUp.leadId,
            dueDate: { lt: followUp.dueDate },
            id: { not: followUp.id },
          },
          orderBy: { dueDate: 'desc' },
          take: 8,
          select: { followUpNumber: true, dueDate: true, status: true, title: true },
        })
      : [];
    const [visibleFollowUp] = await redactFollowUpCustomFields(req, [followUp]);
    res.json({
      success: true,
      data: withFollowUpDisplayFields(presentFollowUp(
        { ...visibleFollowUp, history: history.map((entry) => ({
          ...entry,
          oldValues: omitFollowUpAuditCustomFields(entry.oldValues),
          newValues: omitFollowUpAuditCustomFields(entry.newValues),
        })) },
        {
          followupDateBefore: earlier[0]?.dueDate || null,
          pastScheduleFollowUps: earlier.length
            ? earlier.map((item) => `${item.followUpNumber} ${item.dueDate.toISOString()} ${item.status}`).join('; ')
            : null,
        },
      )),
    });
  } catch (error) {
    console.error('Get follow-up error:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch follow-up' });
  }
});

export async function createFollowUpRecord(req: AuthRequest, input: unknown) {
    const data = followUpSchema.parse(input);
    const scheduleError = (data.status || 'SCHEDULED') === 'SCHEDULED'
      ? futureFollowUpError(data.dueDate)
      : null;
    if (scheduleError) return { status: 400 as const, error: scheduleError };
    const links = await resolveFollowUpLinks(prisma, req.tenantId!, data);
    if ('error' in links) return { status: 400 as const, error: links.error };

    if (links.leadId && (
      !(await prisma.lead.findFirst({ where: { id: links.leadId, tenantId: req.tenantId! }, select: { id: true } }))
      || !(await canAccessLeadId(req.user!, links.leadId))
    )) {
      return { status: 403 as const, error: 'You do not have access to the linked lead' };
    }
    const ownerId = data.ownerId || req.user!.id;
    if (!(await userIsInReportingScope(req, ownerId))) {
      return { status: 403 as const, error: 'Assigned user is outside your reporting hierarchy' };
    }
    const activeOwner = await prisma.user.findFirst({
      where: { id: ownerId, tenantId: req.tenantId!, isActive: true },
      select: { id: true },
    });
    if (!activeOwner) {
      return { status: 400 as const, error: 'Assigned user is not active in this company' };
    }
    const assignedToId = data.assignedToId || ownerId;
    if (!(await userIsInReportingScope(req, assignedToId))) {
      return { status: 403 as const, error: 'Assigned user is outside your reporting hierarchy' };
    }
    if (assignedToId !== ownerId) {
      const activeAssignedTo = await prisma.user.findFirst({
        where: { id: assignedToId, tenantId: req.tenantId!, isActive: true },
        select: { id: true },
      });
      if (!activeAssignedTo) {
        return { status: 400 as const, error: 'Assigned user is not active in this company' };
      }
    }
    const status = data.status || 'SCHEDULED';

    const followUp = await prisma.$transaction(async (tx) => {
      // Lock the lead first, in the same order as the other lead writes, to avoid deadlocks.
      if (links.leadId) {
        await tx.$queryRaw`SELECT "id" FROM "Lead" WHERE "id" = ${links.leadId} AND "tenantId" = ${req.tenantId!} FOR NO KEY UPDATE`;
      }
      if (links.leadId && status === 'SCHEDULED') {
        await ensureNoDuplicateScheduledFollowUp(tx, {
          tenantId: req.tenantId!,
          leadId: links.leadId,
        });
      }
      const followUpNumber = await getNextFollowUpNumber(tx, req.tenantId!);
      const created = await tx.followUp.create({
        data: {
          tenantId: req.tenantId!,
          followUpNumber,
          ownerId,
          title: data.title,
          subject: data.subject || null,
          description: data.description,
          comments: data.comments || null,
          previousDisposition: data.previousDisposition || null,
          cancelledReason: data.cancelledReason || null,
          dueDate: new Date(data.dueDate),
          completedAt: status === 'COMPLETED' ? new Date() : null,
          isCompleted: status === 'COMPLETED',
          isMissed: status === 'MISSED',
          missedAt: status === 'MISSED' ? new Date() : null,
          status,
          awaitedFollowUp: data.awaitedFollowUp || false,
          isSystemCancelled: data.isSystemCancelled || false,
          testCheckbox: data.testCheckbox || false,
          leadId: links.leadId || undefined,
          enquiryId: links.enquiryId || undefined,
          bookingId: links.bookingId || undefined,
          assignedToId,
        },
        include: {
          owner: { select: { id: true, firstName: true, lastName: true } },
          lead: { select: { id: true, firstName: true, lastName: true } },
        },
      });

      if (links.leadId) {
        await promoteNewLeadOnFirstActivity(tx, {
          tenantId: req.tenantId!,
          leadId: links.leadId,
          userId: req.user!.id,
          profileName: req.user!.profileName,
          activityLabel: 'Follow-up',
        });
        await tagLeadFollowUpEvents(tx, req.tenantId!, links.leadId, {
          transitionToScheduled: status === 'SCHEDULED',
        });
        const dueDateLabel = formatCRMDateTime(new Date(data.dueDate), await getTenantTimezone(req.tenantId!));
        await appendLeadProcessNote(tx, {
          tenantId: req.tenantId!,
          leadId: links.leadId,
          userId: req.user!.id,
          content: [
            `Follow-up scheduled: ${created.followUpNumber} · ${created.title}`,
            `Due: ${dueDateLabel}`,
            created.description && created.description !== created.title ? `Note: ${created.description}` : null,
          ].filter(Boolean).join('\n'),
        });
      }

      await tx.auditLog.create({
        data: {
          tenantId: req.tenantId!,
          userId: req.user!.id,
          leadId: links.leadId || undefined,
          action: 'FOLLOW_UP_CREATED',
          objectType: 'FollowUp',
          objectId: created.id,
          newValues: { ...data, followUpNumber },
        },
      });

      return created;
    });

    return { status: 201 as const, data: followUp };
}

router.post('/', authorize('FollowUp', 'create'), async (req: AuthRequest, res: Response) => {
  try {
    const result = await createFollowUpRecord(req, req.body);
    if (result.status !== 201) return res.status(result.status).json({ success: false, error: result.error });
    res.status(201).json({ success: true, data: result.data });
  } catch (error: any) {
    if (error.name === 'ZodError') {
      return res.status(400).json({ success: false, error: error.errors[0].message });
    }
    if (error instanceof DuplicateScheduledFollowUpError) {
      return res.status(409).json({ success: false, error: error.message });
    }
    console.error('Create follow-up error:', error);
    res.status(500).json({ success: false, error: 'Failed to create follow-up' });
  }
});

export async function updateFollowUpRecord(req: AuthRequest, id: string, input: unknown, customValues?: Record<string, unknown>) {
    const existingFollowUp = await prisma.followUp.findFirst({
      where: { id, ...followUpWriteAccessWhere(req.user!, req.tenantId!) },
    });

    if (!existingFollowUp) {
      return { status: 404 as const, error: 'Follow-up not found' };
    }

    const data = followUpSchema.partial().parse(input);
    if (data.dueDate && (data.status || existingFollowUp.status) === 'SCHEDULED') {
      const scheduleError = futureFollowUpError(data.dueDate);
      if (scheduleError) return { status: 400 as const, error: scheduleError };
    }
    if (data.leadId && data.leadId !== existingFollowUp.leadId && !(await canAccessLeadId(req.user!, data.leadId))) {
      return { status: 403 as const, error: 'You do not have access to the linked lead' };
    }
    if (data.ownerId) {
      if (!(await userIsInReportingScope(req, data.ownerId))) {
        return { status: 403 as const, error: 'Assigned user is outside your reporting hierarchy' };
      }
      const activeOwner = await prisma.user.findFirst({
        where: { id: data.ownerId, tenantId: req.tenantId!, isActive: true },
        select: { id: true },
      });
      if (!activeOwner) {
        return { status: 400 as const, error: 'Assigned user is not active in this company' };
      }
    }
    if (data.assignedToId) {
      if (!(await userIsInReportingScope(req, data.assignedToId))) {
        return { status: 403 as const, error: 'Assigned user is outside your reporting hierarchy' };
      }
      const activeAssignedTo = await prisma.user.findFirst({
        where: { id: data.assignedToId, tenantId: req.tenantId!, isActive: true },
        select: { id: true },
      });
      if (!activeAssignedTo) {
        return { status: 400 as const, error: 'Assigned user is not active in this company' };
      }
    }

    const links = await resolveFollowUpLinks(prisma, req.tenantId!, {
      leadId: data.leadId ?? existingFollowUp.leadId,
      enquiryId: data.enquiryId === undefined ? existingFollowUp.enquiryId : data.enquiryId,
      bookingId: data.bookingId === undefined ? existingFollowUp.bookingId : data.bookingId,
    });
    if ('error' in links) return { status: 400 as const, error: links.error || 'Invalid follow-up links' };
    const updateData: any = { ...data, leadId: links.leadId, enquiryId: links.enquiryId, bookingId: links.bookingId };
    if (data.dueDate) updateData.dueDate = new Date(data.dueDate);
    if (data.status === 'COMPLETED') {
      updateData.isCompleted = true;
      updateData.completedAt = existingFollowUp.completedAt || new Date();
      updateData.isMissed = false;
      updateData.missedAt = null;
    } else if (data.status === 'CANCELLED') {
      updateData.isCompleted = false;
      updateData.completedAt = null;
      updateData.isMissed = false;
      updateData.missedAt = null;
    } else if (data.status === 'MISSED') {
      updateData.isCompleted = false;
      updateData.completedAt = null;
      updateData.isMissed = true;
      updateData.missedAt = existingFollowUp.missedAt || new Date();
    } else if (
      data.status === 'SCHEDULED'
      || (
        data.dueDate
        && !existingFollowUp.isCompleted
        && ['SCHEDULED', 'MISSED'].includes(existingFollowUp.status)
      )
    ) {
      const dueDate = data.dueDate ? new Date(data.dueDate) : existingFollowUp.dueDate;
      updateData.isCompleted = false;
      updateData.completedAt = null;
      updateData.isMissed = dueDate <= new Date();
      updateData.missedAt = updateData.isMissed ? new Date() : null;
      updateData.status = updateData.isMissed ? 'MISSED' : 'SCHEDULED';
    }

    const followUp = await prisma.$transaction(async (tx) => {
      const resultingStatus = updateData.status ?? existingFollowUp.status;
      if (links.leadId && resultingStatus === 'SCHEDULED') {
        await ensureNoDuplicateScheduledFollowUp(tx, {
          tenantId: req.tenantId!,
          leadId: links.leadId,
          excludeId: existingFollowUp.id,
        });
      }
      // Salesforce FollowUpTrigger before update: any status change resets Is_System_Cancelled__c;
      // a change to Completed fills Owner's TL / Owner's Manager from the owner's role hierarchy.
      const statusRuleData = await followUpStatusChangeData(tx, {
        tenantId: req.tenantId!,
        ownerId: updateData.ownerId ?? existingFollowUp.ownerId,
        previousStatus: existingFollowUp.status,
        nextStatus: resultingStatus,
      });
      Object.assign(updateData, statusRuleData);
      if (customValues && Object.keys(customValues).length) {
        await tx.$executeRaw(Prisma.sql`UPDATE "FollowUp" SET "customFields" = "customFields" || ${JSON.stringify(customValues)}::jsonb WHERE "id" = ${id} AND "tenantId" = ${req.tenantId!}`);
      }
      const updated = await tx.followUp.update({
        where: { id },
        data: updateData,
        include: {
          owner: { select: { id: true, firstName: true, lastName: true } },
          lead: { select: { id: true, firstName: true, lastName: true } },
        },
      });
      await logFollowUpStatusChangeRules(tx, {
        tenantId: req.tenantId!,
        leadId: updated.leadId,
        followUpId: updated.id,
        previous: existingFollowUp,
        data: statusRuleData,
      });

      await tx.auditLog.create({
        data: {
          tenantId: req.tenantId!,
          userId: req.user!.id,
          leadId: existingFollowUp.leadId || undefined,
          action: 'UPDATE',
          objectType: 'FollowUp',
          objectId: updated.id,
          oldValues: (() => { const { customFields: _customFields, ...values } = existingFollowUp; return values; })(),
          newValues: { ...data, ...(customValues && Object.keys(customValues).length ? { customFieldNames: Object.keys(customValues) } : {}) },
        },
      });
      if (existingFollowUp.leadId || updated.leadId) {
        for (const leadId of new Set([existingFollowUp.leadId, updated.leadId].filter((id): id is string => !!id))) {
          await appendLeadProcessNote(tx, {
            tenantId: req.tenantId!,
            leadId,
            userId: req.user!.id,
            content: `Follow-up updated: ${updated.title}${updated.isCompleted ? ' · Completed' : ''}`,
          });
        }
      }
      await tagLeadFollowUpEvents(tx, req.tenantId!, [existingFollowUp.leadId, updated.leadId], {
        transitionToScheduled:
          (updateData.status ?? existingFollowUp.status) === 'SCHEDULED'
          && existingFollowUp.status !== 'SCHEDULED',
      });
      return updated;
    });

    return { status: 200 as const, data: followUp };
}

router.put('/:id', authorize('FollowUp', 'edit'), async (req: AuthRequest, res: Response) => {
  try {
    const existing = await prisma.followUp.findFirst({
      where: { id: req.params.id, ...followUpWriteAccessWhere(req.user!, req.tenantId!) },
      select: { id: true },
    });
    if (!existing) return res.status(404).json({ success: false, error: 'Follow-up not found' });
    const validation = await validateFollowUpLayoutWrite(req, req.body);
    if ('error' in validation) return res.status(400).json({ success: false, error: validation.error });
    const result = await updateFollowUpRecord(req, req.params.id, req.body, validation.customValues);
    if (result.status !== 200) return res.status(result.status).json({ success: false, error: result.error });
    const { customFields: _customFields, ...visibleFollowUp } = result.data;
    return res.json({ success: true, data: visibleFollowUp });
  } catch (error: any) {
    if (error.name === 'ZodError') {
      return res.status(400).json({ success: false, error: error.errors[0].message });
    }
    if (error instanceof DuplicateScheduledFollowUpError) {
      return res.status(409).json({ success: false, error: error.message });
    }
    console.error('Update follow-up error:', error);
    res.status(500).json({ success: false, error: 'Failed to update follow-up' });
  }
});

router.delete('/:id', authorize('FollowUp', 'delete'), async (req: AuthRequest, res: Response) => {
  try {
    const followUp = await prisma.followUp.findFirst({
      where: { id: req.params.id, ...followUpWriteAccessWhere(req.user!, req.tenantId!) },
    });

    if (!followUp) {
      return res.status(404).json({ success: false, error: 'Follow-up not found' });
    }

    await prisma.$transaction(async (tx) => {
      await tx.followUp.delete({ where: { id: req.params.id } });
      await tx.auditLog.create({
        data: {
          tenantId: req.tenantId!,
          userId: req.user!.id,
          leadId: followUp.leadId || undefined,
          action: 'DELETE',
          objectType: 'FollowUp',
          objectId: req.params.id,
          oldValues: (() => { const { customFields: _customFields, ...values } = followUp; return values; })(),
        },
      });
      if (followUp.leadId) {
        await appendLeadProcessNote(tx, {
          tenantId: req.tenantId!,
          leadId: followUp.leadId,
          userId: req.user!.id,
          content: `Follow-up deleted: ${followUp.title}`,
        });
        await tagLeadFollowUpEvents(tx, req.tenantId!, followUp.leadId);
      }
    });

    res.json({ success: true, message: 'Follow-up deleted successfully' });
  } catch (error) {
    console.error('Delete follow-up error:', error);
    res.status(500).json({ success: false, error: 'Failed to delete follow-up' });
  }
});

// Retries a transaction when PostgreSQL reports a deadlock (40P01) or Prisma a write conflict (P2034).
async function runTxWithDeadlockRetry<T>(run: () => Promise<T>, attempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      const err = error as { code?: string; message?: string };
      const retryable = err?.code === 'P2034' || /40P01|deadlock detected/i.test(String(err?.message ?? ''));
      if (!retryable || attempt >= attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50 * attempt + Math.floor(Math.random() * 50)));
    }
  }
}

router.put('/:id/complete', authorize('FollowUp', 'edit'), async (req: AuthRequest, res: Response) => {
  try {
    const followUp = await prisma.followUp.findFirst({
      where: { id: req.params.id, ...followUpWriteAccessWhere(req.user!, req.tenantId!) },
    });

    if (!followUp) {
      return res.status(404).json({ success: false, error: 'Follow-up not found' });
    }

    if (followUp.isCompleted) {
      return res.status(400).json({ success: false, error: 'Follow-up is already completed' });
    }

    const updatedFollowUp = await runTxWithDeadlockRetry(() => prisma.$transaction(async (tx) => {
      // Lock the lead first, in the same order as the other lead writes, to avoid deadlocks.
      if (followUp.leadId) {
        await tx.$queryRaw`SELECT "id" FROM "Lead" WHERE "id" = ${followUp.leadId} AND "tenantId" = ${req.tenantId!} FOR NO KEY UPDATE`;
      }
      // Salesforce FollowUpTrigger before update (status -> Completed): reset Is_System_Cancelled__c, fill Owner's TL / Manager
      const statusRuleData = await followUpStatusChangeData(tx, {
        tenantId: req.tenantId!,
        ownerId: followUp.ownerId,
        previousStatus: followUp.status,
        nextStatus: 'COMPLETED',
      });
      const updated = await tx.followUp.update({
        where: { id: req.params.id },
        data: { isCompleted: true, completedAt: new Date(), isMissed: false, missedAt: null, status: 'COMPLETED', isSystemCancelled: false, ...statusRuleData },
      });
      await logFollowUpStatusChangeRules(tx, {
        tenantId: req.tenantId!,
        leadId: followUp.leadId,
        followUpId: followUp.id,
        previous: followUp,
        data: statusRuleData,
      });
      await tx.auditLog.create({
        data: {
          tenantId: req.tenantId!,
          userId: req.user!.id,
          leadId: followUp.leadId || undefined,
          action: 'STATUS_CHANGE',
          objectType: 'FollowUp',
          objectId: followUp.id,
          oldValues: { isCompleted: false, isMissed: followUp.isMissed },
          newValues: { isCompleted: true, isMissed: false },
        },
      });
      if (followUp.leadId) {
        await appendLeadProcessNote(tx, {
          tenantId: req.tenantId!,
          leadId: followUp.leadId,
          userId: req.user!.id,
          content: `Follow-up completed: ${followUp.title}`,
        });
        await tagLeadFollowUpEvents(tx, req.tenantId!, followUp.leadId);
      }
      return updated;
    }));

    const { customFields: _customFields, ...visibleFollowUp } = updatedFollowUp;
    res.json({ success: true, data: visibleFollowUp });
  } catch (error) {
    console.error('Complete follow-up error:', error);
    res.status(500).json({ success: false, error: 'Failed to complete follow-up' });
  }
});

router.put('/:id/reopen', authorize('FollowUp', 'edit'), async (req: AuthRequest, res: Response) => {
  try {
    const followUp = await prisma.followUp.findFirst({
      where: { id: req.params.id, ...followUpWriteAccessWhere(req.user!, req.tenantId!) },
    });

    if (!followUp) {
      return res.status(404).json({ success: false, error: 'Follow-up not found' });
    }

    if (!followUp.isCompleted) {
      return res.status(400).json({ success: false, error: 'Follow-up is not completed' });
    }

    const updatedFollowUp = await prisma.$transaction(async (tx) => {
      const updated = await tx.followUp.update({
        where: { id: req.params.id },
        data: {
          isCompleted: false,
          completedAt: null,
          isMissed: followUp.dueDate <= new Date(),
          missedAt: followUp.dueDate <= new Date() ? new Date() : null,
          status: followUp.dueDate <= new Date() ? 'MISSED' : 'SCHEDULED',
          isSystemCancelled: false,
        },
      });
      // Salesforce FollowUpTrigger:77-79 - status change resets Is_System_Cancelled__c (history only; value set above)
      await logFollowUpStatusChangeRules(tx, {
        tenantId: req.tenantId!,
        leadId: followUp.leadId,
        followUpId: followUp.id,
        previous: followUp,
        data: { isSystemCancelled: false },
      });
      await tx.auditLog.create({
        data: {
          tenantId: req.tenantId!,
          userId: req.user!.id,
          leadId: followUp.leadId || undefined,
          action: 'STATUS_CHANGE',
          objectType: 'FollowUp',
          objectId: followUp.id,
          oldValues: { isCompleted: true, isMissed: false },
          newValues: { isCompleted: false, isMissed: followUp.dueDate <= new Date() },
        },
      });
      if (followUp.leadId) {
        await appendLeadProcessNote(tx, {
          tenantId: req.tenantId!,
          leadId: followUp.leadId,
          userId: req.user!.id,
          content: `Follow-up reopened: ${followUp.title}`,
        });
        await tagLeadFollowUpEvents(tx, req.tenantId!, followUp.leadId, {
          transitionToScheduled: updated.status === 'SCHEDULED' && followUp.status !== 'SCHEDULED',
        });
      }
      return updated;
    });

    const { customFields: _customFields, ...visibleFollowUp } = updatedFollowUp;
    res.json({ success: true, data: visibleFollowUp });
  } catch (error) {
    console.error('Reopen follow-up error:', error);
    res.status(500).json({ success: false, error: 'Failed to reopen follow-up' });
  }
});

export { router as followUpRoutes };

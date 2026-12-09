import { describe, expect, it, vi } from 'vitest';
import {
  assignLeadToProjectRoundRobinInTransaction,
  assignCompletedSiteVisitToSalesInTransaction,
  assignSiteVisitToSVCInTransaction,
  calculateQueueMatchScore,
  createSalesforceLeadRRBatchContext,
  findApplicableRRQueue,
  findProjectRRQueue,
  getLeadSourceHierarchy,
  getTertiarySourceHierarchy,
  hasLeadAssignmentRelevantChanges,
  orderMembersBySalesforceLastAssignment,
  pickSalesforceLeadQueue,
  persistSalesforceLeadRRBatchContext,
  rollbackSalesforceLeadRRBatchAssignments,
  RoundRobinAssignmentService,
  salesforceRRMemberLists,
  selectSalesforceLeadRRMemberInTransaction,
  rrQueueCriteriaForLead,
  selectNextProjectRRMemberInTransaction,
  selectNextSequenceMember,
} from './rrQueue';

function mockTransaction() {
  return {
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'queue-1' }]),
    $executeRaw: vi.fn().mockResolvedValue(1),
    siteVisit: { findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    followUp: { updateMany: vi.fn() },
    rRQueue: { findFirst: vi.fn(), findMany: vi.fn().mockResolvedValue([]), update: vi.fn() },
    rRQueueMember: { update: vi.fn(), updateMany: vi.fn() },
    lead: { findFirst: vi.fn(), update: vi.fn() },
    user: { findFirst: vi.fn() },
    auditLog: { create: vi.fn() },
    rRQueueHistory: { create: vi.fn(), createMany: vi.fn() },
    leadOwnerHistory: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn(), update: vi.fn() },
  } as any;
}

const completedVisit = (overrides: Record<string, unknown> = {}) => ({
  id: 'visit-1',
  tenantId: 'tenant-1',
  leadId: 'lead-1',
  projectId: 'project-1',
  status: 'COMPLETED',
  completedAt: new Date('2026-10-04T10:00:00Z'),
  completedById: 'gre-user',
  salesHandoffAt: null,
  salesHandoffQueueId: null,
  lead: {
    id: 'lead-1',
    ownerId: 'svc-user',
    status: 'SITE_VISIT_HAPPENED',
    owner: { profile: { name: 'SVC' } },
  },
  project: { id: 'project-1', name: 'DCT Heights' },
  ...overrides,
});

const salesQueue = () => ({
  id: 'sales-queue',
  tenantId: 'tenant-1',
  projectId: 'project-1',
  active: true,
  previousId: 0,
  leadCount: 0,
  defaultOwnerId: null,
  ownerId: null,
  members: [{
    id: 'member-1',
    name: 'UID-0001',
    userId: 'sales-user',
    userType: 'Sales',
    sequenceId: 1,
    activeMember: true,
    isAvailable: true,
    isWorking: true,
    weekOff: false,
    maxLeadCapacity: -1,
    currentLeadCount: 0,
    user: {
      id: 'sales-user',
      firstName: 'Sales',
      lastName: 'Executive',
      email: 'sales@example.test',
      isActive: true,
      profile: { name: 'Sales Executive' },
    },
  }],
});

const preSalesQueue = () => {
  const queue = salesQueue();
  queue.id = 'presales-queue';
  queue.members = [{
    ...queue.members[0],
    id: 'presales-member',
    userId: 'presales-user',
    userType: 'Pre Sales',
    user: {
      ...queue.members[0].user,
      id: 'presales-user',
      firstName: 'Pre Sales',
      lastName: 'User',
      email: 'presales@example.test',
      profile: { name: 'Pre Sales' },
    },
  }];
  return queue;
};

const svcQueue = () => {
  const queue = salesQueue();
  queue.id = 'svc-queue';
  queue.members = [{
    ...queue.members[0],
    id: 'svc-member',
    userId: 'svc-user',
    userType: 'SVC',
    user: {
      ...queue.members[0].user,
      id: 'svc-user',
      firstName: 'Service',
      lastName: 'Consultant',
      email: 'svc@example.test',
      profile: { name: 'SVC' },
    },
  }];
  return queue;
};

describe('Salesforce lead round robin (RoundRobinHandler.assignLead)', () => {
  const rrMember = (id: string, overrides: Record<string, unknown> = {}) => ({
    id,
    userId: `user-${id}`,
    userType: 'Pre Sales',
    sequenceId: 1,
    activeMember: true,
    isAvailable: true,
    isWorking: true,
    weekOff: false,
    maxLeadCapacity: -1,
    currentLeadCount: 0,
    lastAssignedTimeUser: null as number | null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    user: { id: `user-${id}`, firstName: id, lastName: '', email: `${id}@x.test`, isActive: true, profile: { name: 'Pre Sales' } },
    ...overrides,
  });

  it('orders members by the user-level last assignment time, never-assigned first, then by member creation', () => {
    const ordered = orderMembersBySalesforceLastAssignment([
      rrMember('late', { lastAssignedTimeUser: 3000 }),
      rrMember('early', { lastAssignedTimeUser: 1000 }),
      rrMember('new-b', { createdAt: new Date('2026-02-01T00:00:00Z') }),
      rrMember('new-a', { createdAt: new Date('2026-01-15T00:00:00Z') }),
    ]);
    expect(ordered.map((member) => member.id)).toEqual(['new-a', 'new-b', 'early', 'late']);
  });

  it('never falls back to unavailable members, while preserving the inactive-member fallback', () => {
    const lists = salesforceRRMemberLists([
      rrMember('off', { isAvailable: false }),
      rrMember('inactive-member', { activeMember: false }),
      rrMember('week-off', { weekOff: true }),
      rrMember('not-working', { isWorking: false }),
      rrMember('inactive-user', { user: { isActive: false, profile: { name: 'Pre Sales' } } }),
      rrMember('sales', { userType: 'Sales' }),
    ], 'Pre Sales', ['Pre Sales']);
    expect(lists.available).toEqual([]);
    expect(lists.any.map((member) => member.id)).toEqual(['inactive-member']);
  });

  it('picks queues in the Salesforce priority order', () => {
    const queue = (id: string, leadSource: string[]) => ({ id, leadSource });
    const entry = (id: string, leadSource: string[], available: string[], any: string[]) => ({ queue: queue(id, leadSource), available, any });
    const pick = (queues: ReturnType<typeof entry>[], source: string | null) => {
      const picked = pickSalesforceLeadQueue(queues, source);
      return picked && [picked.queue.id, picked.level];
    };
    const matchingAvailable = entry('fb', ['FACEBOOK'], ['a'], ['a']);
    const matchingAnyOnly = entry('fb', ['FACEBOOK'], [], ['a']);
    const projectOnlyAvailable = entry('plain', [], ['b'], ['b']);
    const projectOnlyAnyOnly = entry('plain', [], [], ['b']);
    const otherSourceAvailable = entry('web', ['WEBSITE'], ['c'], ['c']);
    const otherSourceAnyOnly = entry('web', ['WEBSITE'], [], ['c']);
    expect(pick([projectOnlyAvailable, matchingAvailable], 'FACEBOOK')).toEqual(['fb', 1]);
    expect(pick([projectOnlyAvailable, matchingAnyOnly], 'FACEBOOK')).toEqual(['fb', 2]);
    expect(pick([otherSourceAvailable, projectOnlyAvailable], 'FACEBOOK')).toEqual(['plain', 3]);
    expect(pick([otherSourceAvailable, projectOnlyAnyOnly], 'FACEBOOK')).toEqual(['plain', 4]);
    expect(pick([otherSourceAvailable], 'FACEBOOK')).toEqual(['web', 5]);
    expect(pick([otherSourceAnyOnly], 'FACEBOOK')).toEqual(['web', 6]);
    expect(pick([matchingAvailable, projectOnlyAvailable], null)).toEqual(['plain', 3]);
    expect(pick([entry('empty', [], [], [])], 'FACEBOOK')).toBeNull();
  });

  it('assigns the least recently assigned user and stamps the time on all of that user\'s memberships', async () => {
    const tx = mockTransaction();
    tx.rRQueue.findMany.mockResolvedValue([{
      id: 'queue-1',
      projectId: 'project-1',
      leadSource: [],
      members: [
        rrMember('recent', { lastAssignedTimeUser: 5000, sequenceId: 1 }),
        rrMember('longest-ago', { lastAssignedTimeUser: 1000, sequenceId: 2, isAvailable: false }),
        rrMember('middle', { lastAssignedTimeUser: 2000, sequenceId: 3 }),
      ],
    }]);
    const selected = await selectSalesforceLeadRRMemberInTransaction(tx, {
      tenantId: 'tenant-1', projectId: 'project-1', userType: 'Pre Sales', source: 'WEBSITE', projectName: 'Heights',
    });
    expect(selected.member.id).toBe('middle');
    expect(selected.level).toBe(3);
    expect(tx.$executeRaw).toHaveBeenCalled();
    expect(tx.rRQueueMember.updateMany).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-1', userId: 'user-middle' },
      data: { lastAssignedTimeUser: expect.any(Number) },
    });
    expect(tx.rRQueue.update).toHaveBeenCalledWith({ where: { id: 'queue-1' }, data: { previousId: 3, leadCount: { increment: 1 } } });
  });

  it('rotates 500 batch assignments fairly and persists RR counters once per member and queue', async () => {
    const tx = mockTransaction();
    const members = [
      rrMember('member-a', { userId: 'user-a', sequenceId: 1 }),
      rrMember('member-b', { userId: 'user-b', sequenceId: 2 }),
      rrMember('member-c', { userId: 'user-c', sequenceId: 3 }),
    ];
    tx.rRQueue.findMany.mockResolvedValue([{
      id: 'queue-1',
      projectId: 'project-1',
      previousId: 0,
      leadCount: 0,
      leadSource: [],
      members,
    }]);
    const context = await createSalesforceLeadRRBatchContext(tx, 'tenant-1', ['Pre Sales']);
    if (!context) throw new Error('Expected a batch RR context');
    const assignedUsers: string[] = [];

    for (let index = 0; index < 500; index += 1) {
      const selected = await selectSalesforceLeadRRMemberInTransaction(tx, {
        tenantId: 'tenant-1',
        projectId: 'project-1',
        userType: 'Pre Sales',
        source: null,
        projectName: 'Heights',
        batchContext: context,
      });
      assignedUsers.push(selected.member.userId);
    }

    const counts = new Map<string, number>();
    assignedUsers.forEach((userId) => counts.set(userId, (counts.get(userId) || 0) + 1));
    expect(assignedUsers.slice(0, 6)).toEqual(['user-a', 'user-b', 'user-c', 'user-a', 'user-b', 'user-c']);
    expect([...counts.values()].sort()).toEqual([166, 167, 167]);
    expect(tx.rRQueue.findMany).toHaveBeenCalledOnce();
    expect(tx.rRQueue.update).not.toHaveBeenCalled();
    expect(tx.rRQueueMember.update).not.toHaveBeenCalled();
    expect(tx.rRQueueMember.updateMany).not.toHaveBeenCalled();

    await persistSalesforceLeadRRBatchContext(tx, context);

    expect(tx.rRQueue.update).toHaveBeenCalledOnce();
    expect(tx.rRQueue.update).toHaveBeenCalledWith({
      where: { id: 'queue-1' },
      data: { previousId: 2, leadCount: { increment: 500 } },
    });
    expect(tx.rRQueueMember.update).toHaveBeenCalledTimes(3);
    expect(tx.rRQueueMember.updateMany).toHaveBeenCalledTimes(3);
  });

  it('rolls back in-memory RR rotation for a row that fails before commit', async () => {
    const tx = mockTransaction();
    tx.rRQueue.findMany.mockResolvedValue([{
      id: 'queue-1',
      projectId: 'project-1',
      previousId: 0,
      leadCount: 0,
      leadSource: [],
      members: [
        rrMember('member-a', { userId: 'user-a', sequenceId: 1 }),
        rrMember('member-b', { userId: 'user-b', sequenceId: 2 }),
      ],
    }]);
    const context = await createSalesforceLeadRRBatchContext(tx, 'tenant-1', ['Pre Sales']);
    if (!context) throw new Error('Expected a batch RR context');
    const selected = await selectSalesforceLeadRRMemberInTransaction(tx, {
      tenantId: 'tenant-1', projectId: 'project-1', userType: 'Pre Sales', source: null, projectName: 'Heights', batchContext: context,
    });
    expect(selected.member.userId).toBe('user-a');
    rollbackSalesforceLeadRRBatchAssignments(context, 0);

    const retried = await selectSalesforceLeadRRMemberInTransaction(tx, {
      tenantId: 'tenant-1', projectId: 'project-1', userType: 'Pre Sales', source: null, projectName: 'Heights', batchContext: context,
    });
    expect(retried.member.userId).toBe('user-a');
  });

  it('reports no eligible member when everyone is unavailable', async () => {
    const tx = mockTransaction();
    tx.rRQueue.findMany.mockResolvedValue([{
      id: 'queue-1', projectId: 'project-1', leadSource: [],
      members: [rrMember('off', { isAvailable: false })],
    }]);
    await expect(selectSalesforceLeadRRMemberInTransaction(tx, {
      tenantId: 'tenant-1', projectId: 'project-1', userType: 'Pre Sales', source: null, projectName: 'Heights',
    })).rejects.toThrow('NO_ELIGIBLE_RR_MEMBER:Pre Sales');
    expect(tx.rRQueue.update).not.toHaveBeenCalled();
    expect(tx.rRQueueMember.update).not.toHaveBeenCalled();
  });

  it('uses another project queue when the source-matched queue has only unavailable members', async () => {
    const tx = mockTransaction();
    tx.rRQueue.findMany.mockResolvedValue([
      { id: 'source', projectId: 'project-1', leadSource: ['FACEBOOK'], members: [rrMember('off', { isAvailable: false })] },
      { id: 'project', projectId: 'project-1', leadSource: [], members: [rrMember('on')] },
    ]);
    const selected = await selectSalesforceLeadRRMemberInTransaction(tx, {
      tenantId: 'tenant-1', projectId: 'project-1', userType: 'Pre Sales', source: 'FACEBOOK', projectName: 'Heights',
    });
    expect(selected.member.id).toBe('on');
    expect(selected.queue.id).toBe('project');
  });

  it('rechecks cached batch members under a row lock before selecting them', async () => {
    const tx = mockTransaction();
    tx.rRQueue.findMany.mockResolvedValue([{
      id: 'queue-1', projectId: 'project-1', previousId: 0, leadCount: 0, leadSource: [],
      members: [rrMember('off'), rrMember('on')],
    }]);
    const context = await createSalesforceLeadRRBatchContext(tx, 'tenant-1', ['Pre Sales']);
    if (!context) throw new Error('Expected a batch RR context');
    tx.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'on' }]);
    const selected = await selectSalesforceLeadRRMemberInTransaction(tx, {
      tenantId: 'tenant-1', projectId: 'project-1', userType: 'Pre Sales', source: null,
      projectName: 'Heights', batchContext: context,
    });
    expect(selected.member.id).toBe('on');
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    const lockQuery = tx.$queryRaw.mock.calls[0][0];
    expect(lockQuery.sql).toContain('"isAvailable" = TRUE');
    expect(lockQuery.sql).toContain('FOR UPDATE SKIP LOCKED');
    expect(context.assignmentEvents).toHaveLength(1);
  });

  it('leaves the assignment pending if every cached member becomes unavailable', async () => {
    const tx = mockTransaction();
    tx.rRQueue.findMany.mockResolvedValue([{
      id: 'queue-1', projectId: 'project-1', previousId: 0, leadCount: 0, leadSource: [],
      members: [rrMember('off')],
    }]);
    const context = await createSalesforceLeadRRBatchContext(tx, 'tenant-1', ['Pre Sales']);
    if (!context) throw new Error('Expected a batch RR context');
    tx.$queryRaw.mockResolvedValue([]);
    await expect(selectSalesforceLeadRRMemberInTransaction(tx, {
      tenantId: 'tenant-1', projectId: 'project-1', userType: 'Pre Sales', source: null,
      projectName: 'Heights', batchContext: context,
    })).rejects.toThrow('NO_ELIGIBLE_RR_MEMBER:Pre Sales');
    expect(context.assignmentEvents).toHaveLength(0);
    expect(context.queueCounters.size).toBe(0);
  });

  it('requires a project and a project queue', async () => {
    const tx = mockTransaction();
    await expect(selectSalesforceLeadRRMemberInTransaction(tx, {
      tenantId: 'tenant-1', projectId: null, userType: 'Pre Sales', source: null,
    })).rejects.toThrow('RR_PROJECT_REQUIRED');
    tx.rRQueue.findMany.mockResolvedValue([{ id: 'other', projectId: 'project-2', leadSource: [], members: [rrMember('x')] }]);
    await expect(selectSalesforceLeadRRMemberInTransaction(tx, {
      tenantId: 'tenant-1', projectId: 'project-1', userType: 'Pre Sales', source: null, projectName: 'Heights',
    })).rejects.toThrow('RR_QUEUE_NOT_CONFIGURED:Pre Sales');
  });
});

describe('calculateQueueMatchScore', () => {
  it('favors the queue with the highest weighted match and source hierarchy', () => {
    const lead = {
      projectId: 'proj-1',
      projectName: 'Sameera Iris',
      status: 'NEW',
      priority: 'HOT',
      source: 'FACEBOOK',
      secondarySource: 'INSTAGRAM',
      tertiarySource: 'Campaign A',
    };

    const queueA = {
      leadStatus: ['NEW'],
      leadPriority: ['HOT'],
      leadSource: ['FACEBOOK'],
      secondarySource: ['INSTAGRAM'],
      tertiarySource: ['Campaign A'],
      projectInterested: ['Sameera Iris'],
    };

    const queueB = {
      leadStatus: ['NEW'],
      leadSource: ['FACEBOOK'],
      projectInterested: ['Sameera Iris'],
    };

    expect(calculateQueueMatchScore(queueA, lead)).toBeGreaterThan(calculateQueueMatchScore(queueB, lead));
    expect(calculateQueueMatchScore(queueA, lead)).toBe(1_111_110);
  });

  it('respects no-source fallback exclusions', () => {
    const lead = { status: 'NEW', source: 'INSTAGRAM', projectId: 'proj-1', projectName: 'Sameera Iris' };
    const queue = {
      leadStatus: ['NEW'],
      leadSource: ['FACEBOOK', 'GOOGLE', 'NO SOURCE'],
      excludeFromNoSource: ['INSTAGRAM'],
      projectInterested: ['Sameera Iris'],
    };

    expect(calculateQueueMatchScore(queue, lead)).toBe(990_010);
  });

  it('does not match an explicitly project-scoped queue to another project', () => {
    expect(calculateQueueMatchScore(
      { projectId: 'heights-id', projectInterested: [] },
      { projectId: 'iris-id', projectName: 'Sameera Iris' },
    )).toBeLessThan(0);
  });
});

describe('findApplicableRRQueue', () => {
  it('picks the best-scoring queue from a shortlist', async () => {
    const queues = [
      { id: 'q-1', createdAt: new Date('2024-01-01'), leadStatus: ['NEW'], leadSource: ['FACEBOOK'], projectInterested: ['Sameera Iris'] },
      { id: 'q-2', createdAt: new Date('2024-01-02'), leadStatus: ['NEW'], leadPriority: ['HOT'], leadSource: ['FACEBOOK'], projectInterested: ['Sameera Iris'] },
      { id: 'q-3', createdAt: new Date('2024-01-03'), leadStatus: ['NEW'], leadSource: ['FACEBOOK'], projectInterested: ['Other Project'] },
    ];

    const tx = {
      rRQueue: { findMany: async () => queues },
      project: { findFirst: async () => ({ name: 'Sameera Iris' }) },
    } as any;

    const result = await findApplicableRRQueue('tenant-1', { projectId: 'proj-1', status: 'NEW', source: 'FACEBOOK', priority: 'HOT' }, tx);
    expect(result?.id).toBe('q-2');
  });

  it('does not route a lead to a queue whose configured source mismatches', async () => {
    const queues = [{
      id: 'q-facebook',
      projectId: 'proj-1',
      leadStatus: ['NEW'],
      leadSource: ['FACEBOOK'],
    }];
    const tx = {
      rRQueue: { findMany: async () => queues },
      project: { findFirst: async () => ({ name: 'Sameera Iris' }) },
    } as any;

    const result = await findApplicableRRQueue('tenant-1', {
      projectId: 'proj-1',
      status: 'NEW',
      source: 'WEBSITE',
    }, tx);

    expect(result).toBeNull();
  });
});

describe('findProjectRRQueue', () => {
  it('selects the project queue that matches the lead status and source', async () => {
    const queues = [
      { id: 'q-facebook', projectId: 'project-1', leadStatus: ['NEW'], leadSource: ['FACEBOOK'] },
      { id: 'q-website', projectId: 'project-1', leadStatus: ['NEW'], leadSource: ['WEBSITE'] },
    ];
    const tx = { rRQueue: { findMany: vi.fn().mockResolvedValue(queues) } } as any;

    const result = await findProjectRRQueue('tenant-1', 'project-1', 'SVC', tx, {
      status: 'NEW',
      source: 'WEBSITE',
    });

    expect(result?.id).toBe('q-website');
  });

  it('matches a project-interested queue to the correct project, source, and requested member type', async () => {
    const queues = [
      {
        id: 'q-other-project',
        projectId: null,
        projectInterested: ['DCT Valley'],
        leadSource: ['WEBSITE'],
      },
      {
        id: 'q-facebook',
        projectId: null,
        projectInterested: ['DCT Heights'],
        leadSource: ['FACEBOOK'],
      },
      {
        id: 'q-heights-website-svc',
        projectId: null,
        projectInterested: ['DCT Heights'],
        leadSource: ['WEBSITE'],
        members: [{ userType: 'SVC' }],
      },
    ];
    const tx = {
      rRQueue: { findMany: vi.fn().mockResolvedValue(queues) },
      project: { findFirst: vi.fn().mockResolvedValue({ name: 'DCT Heights' }) },
    } as any;

    const result = await findProjectRRQueue('tenant-1', 'heights-id', 'SVC', tx, {
      status: 'PROSPECT',
      source: 'WEBSITE',
    });

    expect(result?.id).toBe('q-heights-website-svc');
    expect(tx.rRQueue.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { tenantId: 'tenant-1', active: true, members: { some: { userType: 'SVC' } } },
    }));
  });

  it('uses last source of enquiry before the Lead source enum for routing', () => {
    expect(getLeadSourceHierarchy({ source: 'WEBSITE', lastSource: 'GOOGLE ADS' })).toBe('GOOGLE ADS');
    expect(getTertiarySourceHierarchy({ lastCampaign: 'Campaign A' })).toBe('Campaign A');
  });

  it('matches a workflow queue by project and source even when its status is a different workflow stage', async () => {
    const queue = {
      ...svcQueue(),
      projectId: 'project-1',
      leadStatus: ['NEW'],
      leadSource: ['WEBSITE'],
    };
    const tx = { rRQueue: { findMany: vi.fn().mockResolvedValue([queue]) } } as any;

    const selected = await findProjectRRQueue(
      'tenant-1',
      'project-1',
      'SVC',
      tx,
      rrQueueCriteriaForLead({ projectId: 'project-1', status: 'INCOMING', lastSource: 'WEBSITE' }),
    );

    expect(selected?.id).toBe('svc-queue');
  });

  it('does not route a lead when no project queue matches its configured criteria', async () => {
    const tx = {
      rRQueue: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'q-facebook', projectId: 'project-1', leadStatus: ['NEW'], leadSource: ['FACEBOOK'] },
        ]),
      },
    } as any;

    const result = await findProjectRRQueue('tenant-1', 'project-1', 'SVC', tx, {
      status: 'NEW',
      source: 'WEBSITE',
    });

    expect(result).toBeNull();
  });

  it('assigns CRM from the project queue when the latest enquiry source is outside the queue sources', async () => {
    const queue = {
      id: 'q-paradise',
      projectId: 'project-paradise',
      leadSource: ['FACEBOOK', 'WEBSITE', 'REFERRAL'],
      previousId: 0,
      members: [{
        id: 'crm-member',
        name: 'UID-0015',
        userId: 'crm-user',
        userType: 'CRM',
        sequenceId: 1,
        activeMember: true,
        isAvailable: true,
        isWorking: true,
        weekOff: false,
        maxLeadCapacity: -1,
        currentLeadCount: 0,
        user: {
          id: 'crm-user',
          firstName: 'Crm',
          lastName: 'Test',
          email: 'crm@example.test',
          isActive: true,
          profile: { name: 'CRM' },
        },
      }],
    };
    const tx = {
      ...mockTransaction(),
      rRQueue: {
        findMany: vi.fn().mockResolvedValue([queue]),
        findFirst: vi.fn().mockResolvedValue(queue),
        update: vi.fn().mockResolvedValue({}),
      },
      rRQueueMember: { update: vi.fn().mockResolvedValue({}) },
    };

    const direct = await findProjectRRQueue(
      'tenant-1',
      'project-paradise',
      'CRM',
      tx,
      rrQueueCriteriaForLead({
        projectId: 'project-paradise',
        status: 'SITE_VISIT_HAPPENED',
        source: 'FACEBOOK',
        lastSource: 'GRE',
      }, 'DCT Paradise'),
    );
    expect(direct).toBeNull();

    const selected = await selectNextProjectRRMemberInTransaction(tx, {
      tenantId: 'tenant-1',
      projectId: 'project-paradise',
      userType: 'CRM',
      criteria: rrQueueCriteriaForLead({
        projectId: 'project-paradise',
        status: 'SITE_VISIT_HAPPENED',
        source: 'FACEBOOK',
        lastSource: 'GRE',
      }, 'DCT Paradise'),
    });

    expect(selected.queue.id).toBe('q-paradise');
    expect(selected.member.userId).toBe('crm-user');
  });
});

describe('selectNextSequenceMember', () => {
  const members = [{ sequenceId: 1 }, { sequenceId: 2 }, { sequenceId: 3 }];

  it('assigns in sequence and wraps', () => {
    expect(selectNextSequenceMember(members, 0)?.sequenceId).toBe(1);
    expect(selectNextSequenceMember(members, 1)?.sequenceId).toBe(2);
    expect(selectNextSequenceMember(members, 2)?.sequenceId).toBe(3);
    expect(selectNextSequenceMember(members, 3)?.sequenceId).toBe(1);
  });

  it('selects only members matching the requested functional user type', async () => {
    const queue = {
      id: 'queue-1',
      previousId: 0,
      defaultOwnerId: null,
      ownerId: null,
      members: [
        { ...salesQueue().members[0], id: 'svc-member', userId: 'svc-user', userType: 'SVC', sequenceId: 1, user: { ...salesQueue().members[0].user, id: 'svc-user', profile: { name: 'SVC' } } },
        { ...salesQueue().members[0], sequenceId: 2 },
      ],
    };
    const tx = { rRQueue: { findFirst: vi.fn().mockResolvedValue(queue) } } as any;

    const sales = await RoundRobinAssignmentService.getNextEligibleMember('queue-1', 'tenant-1', tx, 'Sales');
    const svc = await RoundRobinAssignmentService.getNextEligibleMember('queue-1', 'tenant-1', tx, 'SVC');

    expect(sales.member?.userId).toBe('sales-user');
    expect(svc.member?.userId).toBe('svc-user');
  });

  it('skips a member whose availability changed after the queue was read', async () => {
    const tx = mockTransaction();
    tx.rRQueue.findFirst.mockResolvedValue(salesQueue());
    tx.$queryRaw.mockResolvedValue([]);

    const selected = await RoundRobinAssignmentService.getNextEligibleMember(
      'sales-queue', 'tenant-1', tx, 'Sales', undefined, true,
    );
    expect(selected.member).toBeNull();
    expect(selected.skipped).toContain('UID-0001: availability changed or is being updated');
  });

  it('matches tenant-configured profile names without case sensitivity', async () => {
    const queue = salesQueue();
    queue.members[0].user.profile.name = 'Custom Sales';
    const tx = { rRQueue: { findFirst: vi.fn().mockResolvedValue(queue) } } as any;

    const selected = await RoundRobinAssignmentService.getNextEligibleMember(
      'queue-1',
      'tenant-1',
      tx,
      'Sales',
      ['custom sales'],
    );

    expect(selected.member?.userId).toBe('sales-user');
  });

  it('selects and advances a member only from the requested project and user type', async () => {
    const queue = salesQueue();
    const tx = mockTransaction();
    tx.rRQueue.findMany.mockResolvedValue([salesQueue()]);
    tx.rRQueue.findFirst.mockResolvedValue(queue);
    tx.rRQueue.update.mockResolvedValue({});
    tx.rRQueueMember.update.mockResolvedValue({});

    const selected = await selectNextProjectRRMemberInTransaction(tx, {
      tenantId: 'tenant-1',
      projectId: 'project-1',
      userType: 'Sales',
    });

    expect(selected.queue.id).toBe('sales-queue');
    expect(selected.member.userId).toBe('sales-user');
    expect(tx.rRQueue.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { tenantId: 'tenant-1', active: true, members: { some: { userType: 'Sales' } } },
    }));
    expect(tx.rRQueue.update).toHaveBeenCalledWith({
      where: { id: 'sales-queue' },
      data: { previousId: 1, leadCount: { increment: 1 } },
    });
  });

  it('does not fall back to another project queue when the requested type is missing', async () => {
    const tx = mockTransaction();
    tx.rRQueue.findMany.mockResolvedValue([]);

    await expect(selectNextProjectRRMemberInTransaction(tx, {
      tenantId: 'tenant-1',
      projectId: 'project-1',
      userType: 'CRM',
    })).rejects.toThrow('RR_QUEUE_NOT_CONFIGURED:CRM');
    expect(tx.rRQueue.findMany).toHaveBeenCalledTimes(1);
  });

  it('requires a project before selecting a round-robin member', async () => {
    const tx = mockTransaction();
    await expect(selectNextProjectRRMemberInTransaction(tx, {
      tenantId: 'tenant-1',
      projectId: null,
      userType: 'Pre Sales',
    })).rejects.toThrow('RR_PROJECT_REQUIRED');
    expect(tx.rRQueue.findFirst).not.toHaveBeenCalled();
  });

  it('assigns a lead and rotation state atomically to a project member', async () => {
    const tx = mockTransaction();
    const queue = salesQueue();
    tx.rRQueue.findMany.mockResolvedValue([queue]);
    tx.rRQueue.findFirst.mockResolvedValue(queue);
    tx.rRQueue.update.mockResolvedValue({});
    tx.rRQueueMember.update.mockResolvedValue({});
    tx.lead.findFirst.mockResolvedValue({
      id: 'lead-1',
      tenantId: 'tenant-1',
      projectId: 'project-1',
      ownerId: 'old-owner',
      status: 'NEW',
      owner: { profile: { name: 'Admin' } },
    });
    tx.lead.update.mockResolvedValue({});
    tx.user.findFirst.mockResolvedValue({ firstName: 'Admin', lastName: 'User' });
    tx.rRQueueHistory.create.mockResolvedValue({});
    tx.auditLog.create.mockResolvedValue({});

    const assigned = await assignLeadToProjectRoundRobinInTransaction(tx, {
      tenantId: 'tenant-1',
      leadId: 'lead-1',
      projectId: 'project-1',
      userType: 'Sales',
      actorId: 'admin',
      reason: 'Test assignment',
    });

    expect(assigned).toMatchObject({ assignedUserId: 'sales-user', queueId: 'sales-queue' });
    expect(tx.lead.update).toHaveBeenCalledWith({
      where: { id: 'lead-1' },
      data: { ownerId: 'sales-user', rrQueueId: 'sales-queue' },
    });
  });

  it('assigns reopened leads using the Pre Sales member type, not the queue default', async () => {
    const tx = mockTransaction();
    const queue = preSalesQueue();
    tx.rRQueue.findMany.mockResolvedValue([queue]);
    tx.rRQueue.findFirst.mockResolvedValue(queue);
    tx.rRQueue.update.mockResolvedValue({});
    tx.rRQueueMember.update.mockResolvedValue({});
    tx.lead.findFirst.mockResolvedValue({
      id: 'lead-reopened',
      tenantId: 'tenant-1',
      projectId: 'project-1',
      ownerId: 'old-owner',
      status: 'NEW',
      owner: { profile: { name: 'Admin' } },
    });
    tx.lead.update.mockResolvedValue({});
    tx.rRQueueHistory.create.mockResolvedValue({});
    tx.auditLog.create.mockResolvedValue({});

    const assigned = await assignLeadToProjectRoundRobinInTransaction(tx, {
      tenantId: 'tenant-1',
      leadId: 'lead-reopened',
      projectId: 'project-1',
      userType: 'Pre Sales',
      actorId: 'admin',
      reason: 'Lost lead reopened and assigned to Pre Sales round robin',
    });

    expect(assigned).toMatchObject({
      assignedUserId: 'presales-user',
      queueId: 'presales-queue',
    });
    expect(tx.rRQueue.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { tenantId: 'tenant-1', active: true, members: { some: { userType: 'Pre Sales' } } },
    }));
    expect(tx.lead.update).toHaveBeenCalledWith({
      where: { id: 'lead-reopened' },
      data: { ownerId: 'presales-user', rrQueueId: 'presales-queue' },
    });
    expect(tx.rRQueueHistory.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ field: 'Pre Sales Owner', userId: 'presales-user' }),
    }));
  });

  it('marks the lead booked when MIS approval asks for that status', async () => {
    const tx = mockTransaction();
    const queue = salesQueue();
    tx.rRQueue.findMany.mockResolvedValue([queue]);
    tx.rRQueue.findFirst.mockResolvedValue(queue);
    tx.rRQueue.update.mockResolvedValue({});
    tx.rRQueueMember.update.mockResolvedValue({});
    tx.lead.findFirst.mockResolvedValue({
      id: 'lead-1',
      tenantId: 'tenant-1',
      projectId: 'project-1',
      ownerId: 'sales-user',
      status: 'SITE_VISIT_HAPPENED',
      owner: { profile: { name: 'Sales' } },
    });
    tx.lead.update.mockResolvedValue({});
    tx.rRQueueHistory.create.mockResolvedValue({});
    tx.auditLog.create.mockResolvedValue({});

    await assignLeadToProjectRoundRobinInTransaction(tx, {
      tenantId: 'tenant-1',
      leadId: 'lead-1',
      projectId: 'project-1',
      userType: 'Sales',
      actorId: 'mis-user',
      reason: 'MIS approved',
      leadStatus: 'BOOKED',
    });

    expect(tx.lead.update).toHaveBeenCalledWith({
      where: { id: 'lead-1' },
      data: { ownerId: 'sales-user', rrQueueId: 'sales-queue', status: 'BOOKED' },
    });
    expect(tx.leadOwnerHistory.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        previousStatus: 'SITE_VISIT_HAPPENED',
        newStatus: 'BOOKED',
        newOwnerId: 'sales-user',
      }),
    }));
  });

  it.each(['SVC', 'Recovery', 'CRM', 'Sales'])('%s assignment does not fall back across projects or lead sources', async (userType) => {
    const tx = mockTransaction();
    tx.lead.findFirst.mockResolvedValue({
      id: 'lead-1',
      tenantId: 'tenant-1',
      projectId: 'project-1',
      ownerId: 'presales-user',
      status: 'INCOMING',
      owner: { profile: { name: 'Presales' } },
      lastSource: 'WEBSITE',
    });
    tx.rRQueue.findMany.mockResolvedValue([{
      ...svcQueue(),
      projectId: null,
      projectInterested: ['Another Project'],
      leadSource: ['FACEBOOK'],
    }]);
    await expect(assignLeadToProjectRoundRobinInTransaction(tx, {
      tenantId: 'tenant-1',
      leadId: 'lead-1',
      projectId: 'project-1',
      userType: userType as any,
      actorId: 'admin',
      reason: 'Test assignment',
    })).rejects.toThrow(`RR_QUEUE_NOT_CONFIGURED:${userType}`);
    expect(tx.lead.update).not.toHaveBeenCalled();
  });

  describe('SVC to Sales site visit handoff', () => {
    it('assigns scheduled visits and the lead only to the project SVC member', async () => {
      const tx = mockTransaction();
      tx.siteVisit.findFirst.mockResolvedValue({
        ...completedVisit({ status: 'SCHEDULED', completedAt: null, completedById: null }),
        lead: {
          id: 'lead-1',
          ownerId: 'sales-user',
          status: 'PROSPECT',
          owner: { profile: { name: 'Sales Executive' } },
        },
      });
      tx.rRQueue.findMany.mockResolvedValue([svcQueue()]);
      tx.rRQueue.findFirst.mockResolvedValue(svcQueue());
      tx.rRQueue.update.mockResolvedValue({});
      tx.rRQueueMember.update.mockResolvedValue({});
      tx.user.findFirst.mockResolvedValue({ profile: { name: 'Sales Executive' } });

      const result = await assignSiteVisitToSVCInTransaction(tx, {
        siteVisitId: 'visit-1',
        tenantId: 'tenant-1',
        actorId: 'svc-user',
      });

      expect(result.assignedUserId).toBe('svc-user');
      expect(tx.lead.update).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ ownerId: 'svc-user' }),
      }));
      expect(tx.siteVisit.update).toHaveBeenCalledWith(expect.objectContaining({
        data: { assigneeId: 'svc-user' },
      }));
      expect(tx.rRQueue.findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: { tenantId: 'tenant-1', active: true, members: { some: { userType: 'SVC' } } },
      }));
    });

    it('stamps the Salesforce push-to-Sales values when a Pre Sales lead with no scheduled follow-up moves to SVC', async () => {
      const tx = mockTransaction();
      tx.followUp.count = vi.fn().mockResolvedValue(0);
      tx.auditLog.create.mockResolvedValue({});
      tx.siteVisit.findFirst.mockResolvedValue({
        ...completedVisit({ status: 'SCHEDULED', completedAt: null, completedById: null }),
        lead: { id: 'lead-1', ownerId: 'presales-user', status: 'INCOMING', owner: { profile: { name: 'Presales' } } },
      });
      tx.rRQueue.findMany.mockResolvedValue([svcQueue()]);
      tx.rRQueue.findFirst.mockResolvedValue(svcQueue());
      tx.user.findFirst.mockResolvedValue({ profile: { name: 'Presales' } });
      tx.lead.findFirst.mockResolvedValue({ id: 'lead-1', customFields: {}, rating: null });

      await assignSiteVisitToSVCInTransaction(tx, { siteVisitId: 'visit-1', tenantId: 'tenant-1', actorId: 'gre-user' });

      expect(tx.followUp.count).toHaveBeenCalledWith({
        where: { tenantId: 'tenant-1', leadId: 'lead-1', status: 'SCHEDULED', isCompleted: false },
      });
      const stamped = tx.lead.update.mock.calls.map((call: any[]) => call[0].data.customFields).find(Boolean);
      expect(stamped).toMatchObject({
        sf_Pre_sales_user__c: 'presales-user',
        sf_IsPushed__c: true,
        sf_Pushed_By__c: 'gre-user',
        sf_Lead_Assigned__c: true, // the SVC round robin assignment follows the push (last write wins)
        sf_Reassigned_By__c: 'gre-user',
      });
    });

    it('does not stamp the push when the lead still has a Scheduled follow-up', async () => {
      const tx = mockTransaction();
      tx.followUp.count = vi.fn().mockResolvedValue(1);
      tx.siteVisit.findFirst.mockResolvedValue({
        ...completedVisit({ status: 'SCHEDULED', completedAt: null, completedById: null }),
        lead: { id: 'lead-1', ownerId: 'presales-user', status: 'INCOMING', owner: { profile: { name: 'Presales' } } },
      });
      tx.rRQueue.findMany.mockResolvedValue([svcQueue()]);
      tx.rRQueue.findFirst.mockResolvedValue(svcQueue());
      tx.user.findFirst.mockResolvedValue({ profile: { name: 'Presales' } });

      await assignSiteVisitToSVCInTransaction(tx, { siteVisitId: 'visit-1', tenantId: 'tenant-1', actorId: 'gre-user' });

      expect(tx.lead.update.mock.calls.some((call: any[]) => call[0].data.customFields)).toBe(false);
    });

    it('does not fall back to the actor when a project has no SVC queue', async () => {
      const tx = mockTransaction();
      tx.siteVisit.findFirst.mockResolvedValue(completedVisit({ status: 'SCHEDULED', completedAt: null, completedById: null }));
      tx.rRQueue.findMany.mockResolvedValue([]);

      await expect(assignSiteVisitToSVCInTransaction(tx, {
        siteVisitId: 'visit-1',
        tenantId: 'tenant-1',
        actorId: 'svc-user',
      })).rejects.toThrow('SVC_QUEUE_NOT_CONFIGURED');
      expect(tx.lead.update).not.toHaveBeenCalled();
    });

    it('assigns to the project Sales queue even when intake criteria differ from the completed visit', async () => {
      const tx = mockTransaction();
      const queue = {
        ...salesQueue(),
        leadStatus: ['NEW'],
        leadPriority: ['HOT'],
        leadSource: ['WEBSITE'],
      };
      tx.siteVisit.findFirst.mockResolvedValueOnce(completedVisit({
        lead: {
          id: 'lead-1',
          ownerId: 'svc-user',
          status: 'SITE_VISIT_HAPPENED',
          source: 'GRE',
          priority: 'WARM',
          lastSourceOfEnquiry: 'GRE',
          owner: { profile: { name: 'SVC' } },
        },
      }));
      tx.rRQueue.findMany.mockResolvedValue([queue]);
      tx.rRQueue.findFirst.mockResolvedValue(queue);
      tx.user.findFirst.mockResolvedValue({ profile: { name: 'SVC' } });

      const result = await assignCompletedSiteVisitToSalesInTransaction(tx, 'visit-1', 'tenant-1');

      expect(result).toMatchObject({
        assignedUserId: 'sales-user',
        leadOwnerChanged: true,
        queueId: 'sales-queue',
        pendingReason: null,
      });
      expect(tx.rRQueue.findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: { tenantId: 'tenant-1', active: true, members: { some: { userType: 'Sales' } } },
      }));
      expect(tx.lead.update).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: 'lead-1' },
        data: { ownerId: 'sales-user', rrQueueId: 'sales-queue' },
      }));
      expect(tx.rRQueue.update).toHaveBeenCalledWith(expect.objectContaining({
        data: { previousId: 1, leadCount: { increment: 1 } },
      }));
      expect(tx.rRQueueMember.update).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ lastAssignedAt: expect.any(Date), currentLeadCount: { increment: 1 } }),
      }));
      expect(tx.siteVisit.update).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ assigneeId: 'sales-user', salesHandoffQueueId: 'sales-queue', salesHandoffPendingReason: null }),
      }));
    });

    it('leaves a completed visit pending instead of selecting an unrelated project queue', async () => {
      const tx = mockTransaction();
      tx.siteVisit.findFirst.mockResolvedValueOnce(completedVisit());
      tx.rRQueue.findMany.mockResolvedValue([]);

      const result = await assignCompletedSiteVisitToSalesInTransaction(tx, 'visit-1', 'tenant-1');

      expect(result.assignedUserId).toBeNull();
      expect(result.pendingReason).toContain('No active Sales Round Robin queue');
      expect(tx.lead.update).not.toHaveBeenCalled();
      expect(tx.siteVisit.update).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ salesHandoffPendingReason: result.pendingReason }),
      }));
    });

    it('assigns a later completed visit without changing the Lead owner', async () => {
      const tx = mockTransaction();
      const queue = salesQueue();
      tx.siteVisit.findFirst
        .mockResolvedValueOnce(completedVisit({
          id: 'visit-2',
          assigneeId: 'visit-creator',
          lead: {
            id: 'lead-1',
            ownerId: 'first-sales-user',
            status: 'SITE_VISIT_HAPPENED',
            owner: { profile: { name: 'Sales Executive' } },
          },
        }))
        .mockResolvedValueOnce({ id: 'previous-visit' });
      tx.rRQueue.findMany.mockResolvedValue([queue]);
      tx.rRQueue.findFirst.mockResolvedValue(queue);

      const result = await assignCompletedSiteVisitToSalesInTransaction(tx, 'visit-2', 'tenant-1');

      expect(result).toMatchObject({
        assignedUserId: 'sales-user',
        leadOwnerChanged: false,
        queueId: 'sales-queue',
        pendingReason: null,
      });
      expect(tx.lead.update).not.toHaveBeenCalled();
      expect(tx.siteVisit.update).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: 'visit-2' },
        data: expect.objectContaining({ assigneeId: 'sales-user' }),
      }));
      expect(tx.rRQueueHistory.createMany).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({ field: 'Site Visit Owner', originalValue: 'visit-creator', newValue: 'sales-user' }),
        ]),
      }));
    });

    it('does not reassign a site visit already handed off', async () => {
      const tx = mockTransaction();
      tx.siteVisit.findFirst.mockResolvedValue(completedVisit({
        salesHandoffAt: new Date(),
        salesHandoffQueueId: 'sales-queue',
        lead: {
          id: 'lead-1',
          ownerId: 'sales-user',
          status: 'SITE_VISIT_HAPPENED',
          owner: { profile: { name: 'Sales Executive' } },
        },
      }));

      const result = await assignCompletedSiteVisitToSalesInTransaction(tx, 'visit-1', 'tenant-1');

      expect(result).toMatchObject({ alreadyAssigned: true, assignedUserId: 'sales-user', queueId: 'sales-queue' });
      expect(tx.rRQueue.findFirst).not.toHaveBeenCalled();
      expect(tx.lead.update).not.toHaveBeenCalled();
    });

    it('does not send an unavailable or inactive member to Sales', async () => {
      const tx = mockTransaction();
      const queue = salesQueue();
      queue.members[0].isAvailable = false;
      tx.siteVisit.findFirst.mockResolvedValueOnce(completedVisit());
      tx.rRQueue.findMany.mockResolvedValue([queue]);
      tx.rRQueue.findFirst.mockResolvedValue(queue);

      const result = await assignCompletedSiteVisitToSalesInTransaction(tx, 'visit-1', 'tenant-1');

      expect(result.assignedUserId).toBeNull();
      expect(result.pendingReason).toContain('unavailable');
      expect(tx.lead.update).not.toHaveBeenCalled();
    });

    it('rejects non-completed visits from triggering Sales assignment', async () => {
      const tx = mockTransaction();
      tx.siteVisit.findFirst.mockResolvedValue(completedVisit({ status: 'SCHEDULED' }));

      await expect(assignCompletedSiteVisitToSalesInTransaction(tx, 'visit-1', 'tenant-1'))
        .rejects.toThrow('SITE_VISIT_NOT_GRE_COMPLETED');
      expect(tx.rRQueue.findMany).not.toHaveBeenCalled();
    });
  });

  describe('hasLeadAssignmentRelevantChanges', () => {
    it('only requests reassignment when assignment criteria changed', () => {
      expect(hasLeadAssignmentRelevantChanges({ lastName: 'Updated' })).toBe(false);
      expect(hasLeadAssignmentRelevantChanges({ status: 'PROSPECT' })).toBe(true);
      expect(hasLeadAssignmentRelevantChanges({ ownerId: null })).toBe(true);
      expect(hasLeadAssignmentRelevantChanges({ projectId: null })).toBe(false);
      expect(hasLeadAssignmentRelevantChanges({ source: 'WEBSITE' })).toBe(true);
    });
  });

  it('skips inactive members supplied by the caller', () => {
    const active = members.filter((member) => member.sequenceId !== 2);
    expect(selectNextSequenceMember(active, 1)?.sequenceId).toBe(3);
    expect(selectNextSequenceMember(active, 3)?.sequenceId).toBe(1);
  });

  it('does not select by lead count or random order', () => {
    const unordered = [{ sequenceId: 3 }, { sequenceId: 1 }, { sequenceId: 2 }];
    expect(selectNextSequenceMember(unordered, 1)?.sequenceId).toBe(2);
  });

  it('returns no member when every member is inactive', () => {
    expect(selectNextSequenceMember([], 2)).toBeNull();
  });

  it('continues from the next active sequence after a member is removed', () => {
    expect(selectNextSequenceMember([{ sequenceId: 1 }, { sequenceId: 3 }], 1)?.sequenceId).toBe(3);
    expect(selectNextSequenceMember([{ sequenceId: 1 }, { sequenceId: 3 }], 3)?.sequenceId).toBe(1);
  });
});
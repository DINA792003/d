import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyLayoutDocument } from '@dct-crm/shared';
import type { AuthRequest } from '../middleware/auth';
import { layoutWriteError, resolveAssignedLayout } from './layoutAccess';

const database = vi.hoisted(() => ({
  objectFindFirst: vi.fn(),
  assignmentFindFirst: vi.fn(),
  layoutFindFirst: vi.fn(),
  layoutFindMany: vi.fn(),
  layoutUpsert: vi.fn(),
}));

const metadata = vi.hoisted(() => ({
  getAllFieldDefinitions: vi.fn(),
}));

vi.mock('@dct-crm/db', () => ({
  prisma: {
    objectDefinition: { findFirst: database.objectFindFirst },
    layoutAssignment: { findFirst: database.assignmentFindFirst },
    pageLayout: {
      findFirst: database.layoutFindFirst,
      findMany: database.layoutFindMany,
      upsert: database.layoutUpsert,
    },
  },
}));

vi.mock('./metadata', () => metadata);


const object = { id: 'lead-object', name: 'Lead', label: 'Lead', createdBy: 'creator-1' };
const assignedLayout = { id: 'assigned-layout', name: 'Custom Lead' };
const profileNamedLayout = { id: 'profile-layout', name: 'Sales' };
const defaultLayout = { id: 'default-layout', name: 'Default', isDefault: true };

describe('resolveAssignedLayout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    database.objectFindFirst.mockResolvedValue(object);
    database.assignmentFindFirst.mockResolvedValue(null);
    database.layoutFindFirst.mockResolvedValue(null);
    database.layoutFindMany.mockResolvedValue([]);
    database.layoutUpsert.mockImplementation(({ create }: { create: Record<string, unknown> }) => ({
      id: 'generated-default-layout',
      ...create,
    }));
  });

  it('prefers an explicit profile assignment', async () => {
    database.assignmentFindFirst.mockResolvedValue({ layoutId: assignedLayout.id });
    database.layoutFindFirst.mockResolvedValue(assignedLayout);

    await expect(resolveAssignedLayout('tenant-1', 'profile-1', 'Lead'))
      .resolves.toBe(assignedLayout);
    expect(database.layoutFindFirst).toHaveBeenCalledWith({
      where: { id: assignedLayout.id, tenantId: 'tenant-1', objectId: object.id },
    });
  });

  describe('layoutWriteError', () => {
    beforeEach(() => {
      vi.clearAllMocks();
      database.objectFindFirst.mockResolvedValue(object);
      database.assignmentFindFirst.mockResolvedValue(null);

      const document = emptyLayoutDocument('Sales');
      document.sections[0].items = [
        {
          id: 'lead-id',
          type: 'field',
          fieldApiName: 'id',
          column: 1,
          row: 0,
          readOnly: false,
          required: true,
        },
        {
          id: 'last-name',
          type: 'field',
          fieldApiName: 'lastName',
          column: 1,
          row: 1,
          readOnly: false,
          required: true,
        },
      ];
      const salesLayout = {
        id: 'sales-layout',
        name: 'Sales',
        objectId: object.id,
        sections: document,
      };
      database.layoutFindFirst.mockResolvedValue(salesLayout);
      database.layoutFindMany.mockResolvedValue([salesLayout]);
      metadata.getAllFieldDefinitions.mockResolvedValue([
        { name: 'id', label: 'Lead ID', required: true, isSystemField: true, editable: false },
        { name: 'lastName', label: 'Last Name', required: true, isSystemField: true, editable: true },
      ]);
    });

    it('does not require a generated, non-editable ID when creating a lead', async () => {
      const req = {
        tenantId: 'tenant-1',
        user: { profileId: 'profile-1' },
      } as AuthRequest;

      await expect(layoutWriteError(req, 'Lead', { lastName: 'Smith' })).resolves.toBeNull();
    });

    it('continues enforcing required editable fields on the layout', async () => {
      const req = {
        tenantId: 'tenant-1',
        user: { profileId: 'profile-1' },
      } as AuthRequest;

      await expect(layoutWriteError(req, 'Lead', {})).resolves.toBe('lastName is required on this page layout');
    });
  });

  it('uses only the default layout when a profile has no explicit assignment', async () => {
    database.layoutFindMany.mockResolvedValueOnce([defaultLayout, profileNamedLayout]);

    await expect(resolveAssignedLayout('tenant-1', 'profile-1', 'Lead'))
      .resolves.toBe(defaultLayout);
    expect(database.layoutFindMany).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-1', objectId: object.id },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    });
    expect(database.layoutFindFirst).not.toHaveBeenCalled();
  });

  it('creates a default layout with active visible fields when an object has none', async () => {
    metadata.getAllFieldDefinitions.mockResolvedValue([
      { name: 'firstName', label: 'First Name', isActive: true, visible: true, editable: true },
      { name: 'hiddenField', label: 'Hidden', isActive: true, visible: false, editable: true },
      { name: 'inactiveField', label: 'Inactive', isActive: false, visible: true, editable: true },
    ]);

    const layout = await resolveAssignedLayout('tenant-1', undefined, 'Lead');

    expect(layout).toMatchObject({
      id: 'generated-default-layout',
      name: 'Default Layout',
      isDefault: true,
    });
    const sections = JSON.parse((layout as { sections: string }).sections);
    expect(sections.sections.flatMap((section: { items: Array<{ fieldApiName: string }> }) =>
      section.items.map((item) => item.fieldApiName),
    )).toEqual(['firstName']);
    expect(database.layoutUpsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { objectId_name: { objectId: object.id, name: 'Default Layout' } },
      create: expect.objectContaining({
        tenantId: 'tenant-1',
        objectId: object.id,
        name: 'Default Layout',
        isDefault: true,
        createdBy: object.createdBy,
      }),
    }));
  });

  it.each([
    'Lead',
    'Contact',
    'Account',
    'Opportunity',
    'Enquiry',
    'SiteVisit',
    'Project',
    'Unit',
    'Booking',
    'Payment',
    'Quotation',
    'Receipt',
    'FollowUp',
    'CallDetail',
    'Activity',
    'Task',
    'RRQueue',
    'RRQueueMember',
    'Company',
    'User',
    'CustomProperty',
  ])('keeps %s assignments scoped to that object', async (objectName) => {
    const scopedObject = {
      id: `${objectName.toLowerCase()}-object`,
      name: objectName,
      label: objectName,
      createdBy: 'creator-1',
    };
    const scopedLayout = { id: `${objectName.toLowerCase()}-layout`, name: `${objectName} Layout`, sections: [] };
    database.objectFindFirst.mockResolvedValue(scopedObject);
    database.assignmentFindFirst.mockResolvedValue({ layoutId: scopedLayout.id });
    database.layoutFindFirst.mockResolvedValue(scopedLayout);

    await expect(resolveAssignedLayout('tenant-1', 'profile-1', objectName)).resolves.toBe(scopedLayout);
    expect(database.assignmentFindFirst).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-1',
        objectName,
        profileId: 'profile-1',
        recordTypeKey: 'MASTER',
      },
    });
    expect(database.layoutFindFirst).toHaveBeenCalledWith({
      where: { id: scopedLayout.id, tenantId: 'tenant-1', objectId: scopedObject.id },
    });
  });

  it('does not activate an explicitly assigned inactive layout', async () => {
    const inactive = {
      ...assignedLayout,
      sections: { version: 2, isActive: false, sections: [] },
    };
    database.assignmentFindFirst.mockResolvedValue({ layoutId: inactive.id });
    database.layoutFindFirst.mockResolvedValueOnce(inactive);
    database.layoutFindMany.mockResolvedValueOnce([defaultLayout]);

    await expect(resolveAssignedLayout('tenant-1', 'profile-1', 'Lead')).resolves.toBe(defaultLayout);
  });
});

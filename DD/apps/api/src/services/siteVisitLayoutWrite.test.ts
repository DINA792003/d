import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyLayoutDocument } from '@dct-crm/shared';
import type { AuthRequest } from '../middleware/auth';
import { validateSiteVisitLayoutWrite } from './siteVisitLayoutWrite';

const mocks = vi.hoisted(() => ({
  object: vi.fn(), fields: vi.fn(), permissions: vi.fn(), layout: vi.fn(), validate: vi.fn(),
}));
vi.mock('@dct-crm/db', () => ({ prisma: { objectDefinition: { findFirst: mocks.object } } }));
vi.mock('./metadata', () => ({ getAllFieldDefinitions: mocks.fields, getUserFieldPermissions: mocks.permissions }));
vi.mock('./layoutAccess', () => ({ resolveAssignedLayout: mocks.layout }));
vi.mock('./customFieldValidation', () => ({ validateObjectCustomFields: mocks.validate }));

const req = { tenantId: 'tenant', user: { id: 'user', profileId: 'profile' } } as AuthRequest;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.object.mockResolvedValue({ id: 'object' });
  mocks.fields.mockResolvedValue([
    { name: 'notes', label: 'Notes', editable: true, isActive: true, visible: true },
    { name: 'sf_Comments__c', label: 'Comments', editable: true, isActive: true, visible: true, isCustomField: true, isStandardField: false, fieldType: 'text' },
    { name: 'status', label: 'Status', editable: true, isActive: true, visible: true, isCustomField: true },
  ]);
  mocks.permissions.mockResolvedValue([]);
  mocks.validate.mockResolvedValue(null);
  const document = emptyLayoutDocument('Assigned');
  document.sections[0].items = ['notes', 'sf_Comments__c', 'status'].map((name, row) => ({
    id: name, type: 'field' as const, fieldApiName: name, column: 1 as const, row, readOnly: false, required: false,
  }));
  mocks.layout.mockResolvedValue({ name: 'Assigned', sections: document });
});

describe('Site Visit layout writes', () => {
  it('accepts native details and custom fields from the assigned layout', async () => {
    await expect(validateSiteVisitLayoutWrite(req, { notes: 'Updated', customFields: { sf_Comments__c: 'Note' } })).resolves.toBeNull();
    expect(mocks.validate).toHaveBeenCalledWith('tenant', 'SiteVisit', { sf_Comments__c: 'Note' }, false);
  });

  it('rejects workflow fields, including model fields disguised as custom fields', async () => {
    await expect(validateSiteVisitLayoutWrite(req, { status: 'COMPLETED' })).resolves.toContain('cannot be edited');
    await expect(validateSiteVisitLayoutWrite(req, { customFields: { status: 'COMPLETED' } })).resolves.toContain('cannot be edited');
    await expect(validateSiteVisitLayoutWrite(req, { scheduledAt: '2027-01-01T00:00:00Z' })).resolves.toContain('cannot be edited');
  });

  it('enforces field permissions and layout read-only settings', async () => {
    mocks.permissions.mockResolvedValue([{ fieldName: 'sf_Comments__c', canRead: true, canEdit: false }]);
    await expect(validateSiteVisitLayoutWrite(req, { customFields: { sf_Comments__c: 'Note' } }))
      .resolves.toBe('Comments is not editable on your Site Visit layout');
    mocks.permissions.mockResolvedValue([]);
    const layout = await mocks.layout();
    layout.sections.sections[0].items[0].readOnly = true;
    await expect(validateSiteVisitLayoutWrite(req, { notes: 'Update' }))
      .resolves.toBe('Notes is not editable on your Site Visit layout');
  });

  it('propagates metadata errors instead of skipping permissions', async () => {
    mocks.fields.mockRejectedValue(new Error('metadata unavailable'));
    await expect(validateSiteVisitLayoutWrite(req, { notes: 'Update' })).rejects.toThrow('metadata unavailable');
  });
});

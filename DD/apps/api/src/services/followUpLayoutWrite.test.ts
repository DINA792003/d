import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyLayoutDocument } from '@dct-crm/shared';
import type { AuthRequest } from '../middleware/auth';
import { redactFollowUpCustomFields, validateFollowUpLayoutWrite } from './followUpLayoutWrite';

const mocks = vi.hoisted(() => ({
  object: vi.fn(),
  fields: vi.fn(),
  permissions: vi.fn(),
  layout: vi.fn(),
  validateCustom: vi.fn(),
}));
vi.mock('@dct-crm/db', () => ({ prisma: { objectDefinition: { findFirst: mocks.object } } }));
vi.mock('./metadata', () => ({ getAllFieldDefinitions: mocks.fields, getUserFieldPermissions: mocks.permissions }));
vi.mock('./layoutAccess', () => ({ resolveAssignedLayout: mocks.layout }));
vi.mock('./customFieldValidation', () => ({ validateObjectCustomFields: mocks.validateCustom }));

const req = { tenantId: 'tenant', user: { id: 'user', profileId: 'profile' } } as AuthRequest;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.object.mockResolvedValue({ id: 'object' });
  mocks.fields.mockResolvedValue([
    { name: 'title', label: 'Title', editable: true, isActive: true, visible: true },
    { name: 'colour', label: 'Colour', editable: true, isActive: true, visible: true, isCustomField: true, isStandardField: false, fieldType: 'text' },
    { name: 'createdAt', label: 'Created', editable: true, isActive: true, visible: true, isCustomField: true },
  ]);
  mocks.permissions.mockResolvedValue([]);
  mocks.validateCustom.mockResolvedValue(null);
  const document = emptyLayoutDocument('Assigned');
  document.sections[0].items = ['title', 'colour', 'createdAt'].map((name, row) => ({
    id: name, type: 'field' as const, fieldApiName: name, column: 1 as const, row, readOnly: false, required: false,
  }));
  mocks.layout.mockResolvedValue({ name: 'Assigned', sections: document });
});

describe('Follow-up layout writes', () => {
  it('accepts native and validates custom values', async () => {
    await expect(validateFollowUpLayoutWrite(req, { title: 'Updated', customFields: { colour: 'Blue' } }))
      .resolves.toEqual({ customValues: { colour: 'Blue' } });
    expect(mocks.validateCustom).toHaveBeenCalledWith('tenant', 'FollowUp', { colour: 'Blue' }, false);
  });

  it('rejects system fields mislabelled as custom and unknown fields', async () => {
    await expect(validateFollowUpLayoutWrite(req, { customFields: { createdAt: '2026-01-01' } }))
      .resolves.toEqual({ error: 'Unsupported Follow-up field: createdAt' });
    await expect(validateFollowUpLayoutWrite(req, { customFields: { unknown: 'x' } }))
      .resolves.toEqual({ error: 'unknown is not editable on your Follow-up layout' });
  });

  it('rejects fields denied by field permission or the assigned layout', async () => {
    mocks.permissions.mockResolvedValue([{ fieldName: 'colour', canRead: true, canEdit: false }]);
    await expect(validateFollowUpLayoutWrite(req, { customFields: { colour: 'Blue' } }))
      .resolves.toEqual({ error: 'Colour is not editable on your Follow-up layout' });
    mocks.permissions.mockResolvedValue([]);
    const layout = await mocks.layout();
    layout.sections.sections[0].items[0].readOnly = true;
    await expect(validateFollowUpLayoutWrite(req, { title: 'Updated' }))
      .resolves.toEqual({ error: 'Title is not editable on your Follow-up layout' });
  });

  it('returns custom validation errors and propagates metadata failures', async () => {
    mocks.validateCustom.mockResolvedValue('Colour has an invalid value');
    await expect(validateFollowUpLayoutWrite(req, { customFields: { colour: 'Bad' } }))
      .resolves.toEqual({ error: 'Colour has an invalid value' });
    mocks.fields.mockRejectedValue(new Error('metadata unavailable'));
    await expect(validateFollowUpLayoutWrite(req, { title: 'Updated' })).rejects.toThrow('metadata unavailable');
  });

  it('does not expose unreadable or unknown custom values in Follow-up responses', async () => {
    mocks.permissions.mockResolvedValue([{ fieldName: 'colour', canRead: false, canEdit: false }]);
    await expect(redactFollowUpCustomFields(req, [{ id: 'one', customFields: { colour: 'Blue', unknown: 'secret' } }]))
      .resolves.toEqual([{ id: 'one', customFields: {} }]);
    mocks.permissions.mockResolvedValue([]);
    await expect(redactFollowUpCustomFields(req, [{ id: 'one', customFields: { colour: 'Blue', unknown: 'secret' } }]))
      .resolves.toEqual([{ id: 'one', customFields: { colour: 'Blue' } }]);
  });
});

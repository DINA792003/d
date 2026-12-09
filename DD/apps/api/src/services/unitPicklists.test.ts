import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  findObject: vi.fn(),
  findField: vi.fn(),
}));

vi.mock('@dct-crm/db', () => ({
  prisma: {
    objectDefinition: { findFirst: mocks.findObject },
    fieldDefinition: { findFirst: mocks.findField },
  },
}));

import {
  getDefaultUnitPicklistValue,
  getUnitPicklistConfiguration,
  validateUnitPicklistValue,
  UNIT_STATUS_PICKLIST_FIELD,
} from './unitPicklists';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findObject.mockResolvedValue({ id: 'unit-object' });
  mocks.findField.mockResolvedValue({
    label: 'Status',
    defaultValue: null,
    picklistValues: [
      { value: 'AVAILABLE', isDefault: false, displayOrder: 0 },
      { value: 'CUSTOM_STATUS', isDefault: true, displayOrder: 1 },
    ],
  });
});

it('loads Unit picklist metadata scoped to the tenant and configured object field', async () => {
  const field = await getUnitPicklistConfiguration('tenant-a', UNIT_STATUS_PICKLIST_FIELD);

  expect(field?.picklistValues.map((option) => option.value)).toEqual(['AVAILABLE', 'CUSTOM_STATUS']);
  expect(mocks.findObject).toHaveBeenCalledWith(expect.objectContaining({
    where: { tenantId: 'tenant-a', name: { equals: 'Unit', mode: 'insensitive' } },
  }));
  expect(mocks.findField).toHaveBeenCalledWith(expect.objectContaining({
    where: { tenantId: 'tenant-a', objectId: 'unit-object', name: 'Status__c', fieldType: 'picklist', isActive: true, visible: true },
  }));
});

it('accepts only active configured options and uses the configured default', async () => {
  await expect(validateUnitPicklistValue('tenant-a', UNIT_STATUS_PICKLIST_FIELD, 'CUSTOM_STATUS')).resolves.toBeNull();
  await expect(validateUnitPicklistValue('tenant-a', UNIT_STATUS_PICKLIST_FIELD, 'REMOVED')).resolves.toContain('not an active Status option');
  await expect(getDefaultUnitPicklistValue('tenant-a', UNIT_STATUS_PICKLIST_FIELD)).resolves.toBe('CUSTOM_STATUS');
});

it('reports missing Unit metadata instead of falling back to hardcoded choices', async () => {
  mocks.findObject.mockResolvedValue(null);

  await expect(validateUnitPicklistValue('tenant-a', UNIT_STATUS_PICKLIST_FIELD, 'AVAILABLE')).resolves.toContain('not configured');
  await expect(getDefaultUnitPicklistValue('tenant-a', UNIT_STATUS_PICKLIST_FIELD)).resolves.toBeNull();
});

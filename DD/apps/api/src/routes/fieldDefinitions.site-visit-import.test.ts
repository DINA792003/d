import express from 'express';
import type { Server } from 'http';
import { afterEach, expect, it, vi } from 'vitest';
import { fieldDefinitionRoutes } from './fieldDefinitions';
import { picklistValueRoutes } from './picklistValues';

const mocks = vi.hoisted(() => ({
  findObject: vi.fn(),
  fields: vi.fn(),
  permissions: vi.fn(),
  findField: vi.fn(),
  updateField: vi.fn(),
  deletePicklistValues: vi.fn(),
  upsertPicklistValue: vi.fn(),
  updateFieldMany: vi.fn(),
  findPicklistValue: vi.fn(),
  countPicklistValues: vi.fn(),
  deletePicklistValue: vi.fn(),
  listPicklistValues: vi.fn(),
  updatePicklistValues: vi.fn(),
  audit: vi.fn(),
  invalidate: vi.fn(),
}));

vi.mock('@dct-crm/db', () => ({ prisma: {
  objectDefinition: { findFirst: mocks.findObject },
  fieldDefinition: { findFirst: mocks.findField, updateMany: mocks.updateFieldMany },
  picklistValue: {
    findMany: mocks.listPicklistValues,
    updateMany: mocks.updatePicklistValues,
    findFirst: mocks.findPicklistValue,
    count: mocks.countPicklistValues,
    delete: mocks.deletePicklistValue,
  },
  $transaction: (callback: (tx: unknown) => unknown) => callback({
    fieldDefinition: { update: mocks.updateField, findFirst: mocks.findField, updateMany: mocks.updateFieldMany },
    picklistValue: {
      findMany: mocks.listPicklistValues,
      updateMany: mocks.updatePicklistValues,
      deleteMany: mocks.deletePicklistValues,
      upsert: mocks.upsertPicklistValue,
      delete: mocks.deletePicklistValue,
    },
    auditLog: { create: mocks.audit },
  }),
} }));
vi.mock('../middleware/auth', () => ({
  authenticate: (req: any, _res: any, next: any) => {
    req.tenantId = 'tenant-a';
    req.user = { id: 'user-a' };
    next();
  },
}));
vi.mock('../middleware/permissions', () => ({ requirePermission: () => (_req: any, _res: any, next: any) => next() }));
vi.mock('../services/metadata', () => ({
  getAllFieldDefinitions: mocks.fields,
  getUserFieldPermissions: mocks.permissions,
  invalidateCache: mocks.invalidate,
}));
vi.mock('../services/userObjectAccess', () => ({ denyUnlessUserObjectAdmin: () => false, isUserObjectName: () => false }));
vi.mock('../services/userObject', () => ({ isHiddenUserField: () => false }));


const servers: Server[] = [];
afterEach(() => { servers.splice(0).forEach((server) => server.close()); vi.resetAllMocks(); });

async function updateField(objectName: string, payload?: unknown, method = 'PUT', suffix = '') {
  const app = express();
  app.use(express.json());
  app.use('/api/fields', fieldDefinitionRoutes);
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
  return fetch(`http://127.0.0.1:${address.port}/api/fields/${objectName}/field-a${suffix}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  });
}

it('provides Site Visit import fields without restoring hidden or unreadable metadata', async () => {
  mocks.findObject.mockResolvedValue({ id: 'visit-object', name: 'SiteVisit' });
  mocks.fields.mockResolvedValue([
    { id: 'hidden', name: 'leadId', visible: false, editable: true, isActive: true, isSystemField: false },
    { id: 'id-field', name: 'id', visible: true, editable: true, isActive: true, isSystemField: false, isCustomField: true, isStandardField: false },
    { id: 'custom', name: 'custom_note', visible: true, editable: true, isActive: true, isSystemField: false, isCustomField: true, isStandardField: false },
  ]);
  mocks.permissions.mockResolvedValue([{ fieldName: 'projectId', canRead: false, canEdit: false }]);
  const app = express();
  app.use('/api/fields', fieldDefinitionRoutes);
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
  const response = await fetch(`http://127.0.0.1:${address.port}/api/fields/SiteVisit?importFields=true`);
  expect(response.status).toBe(200);
  const body = await response.json() as { data: Array<{ name: string; siteVisitImportable: boolean }> };
  expect(body.data.some((field) => field.name === 'leadId' || field.name === 'projectId')).toBe(false);
  expect(body.data).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: 'scheduledAt', siteVisitImportable: true }),
    expect.objectContaining({ name: 'custom_note', siteVisitImportable: true }),
    expect.objectContaining({ name: 'id', siteVisitImportable: false }),
  ]));
});

it.each(['Booking', 'CallDetail', 'PaymentInstallment', 'Receipt', 'Task', 'Quotation'])(
  'allows safe metadata changes to native %s fields without changing storage',
  async (objectName) => {
    mocks.findObject.mockResolvedValue({ id: 'object-a', name: objectName, objectType: 'standard' });
    mocks.findField.mockResolvedValue({
      id: 'field-a', name: 'amount', label: 'Amount', description: 'Old', helpText: null,
      fieldType: 'currency', required: false, defaultValue: null,
      searchable: false, sortable: true, filterable: true,
      visible: true, editable: true,
      isStandardField: false, isCustomField: true, isNativeField: true, isSystemField: false,
    });
    mocks.updateField.mockResolvedValue({
      id: 'field-a', label: 'New label', description: null, helpText: 'Help',
      required: true, defaultValue: '0', searchable: true, sortable: false, filterable: true,
      visible: false, editable: false,
    });
    const response = await updateField(objectName, {
      label: ' New label ', description: null, helpText: 'Help',
      required: true, defaultValue: '0', searchable: true, sortable: false, filterable: true,
      visible: false, editable: false,
    });
    expect(response.status).toBe(200);
    expect(mocks.updateField).toHaveBeenCalledWith({
      where: { id: 'field-a' },
      data: {
        label: 'New label', description: null, helpText: 'Help',
        required: true, defaultValue: '0', searchable: true, sortable: false, filterable: true,
        visible: false, editable: false, updatedBy: 'user-a',
      },
    });
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      tenantId: 'tenant-a', action: 'FIELD_UPDATED', objectId: 'field-a',
      oldValues: {
        label: 'Amount', description: 'Old', helpText: null,
        required: false, defaultValue: null, searchable: false, sortable: true, filterable: true,
        visible: true, editable: true,
      },
      newValues: {
        label: 'New label', description: null, helpText: 'Help',
        required: true, defaultValue: '0', searchable: true, sortable: false, filterable: true,
        visible: false, editable: false,
      },
    }) }));
    expect(mocks.invalidate).toHaveBeenCalledWith('tenant-a', objectName);
  },
);

it('rejects unsafe configuration changes and protects system fields and unrelated objects', async () => {
  const standardField = { id: 'field-a', name: 'amount', isStandardField: true, isSystemField: false };
  mocks.findObject.mockResolvedValue({ id: 'object-a', name: 'Receipt', objectType: 'standard' });
  mocks.findField.mockResolvedValue(standardField);
  expect((await updateField('Receipt', { fieldType: 'text' })).status).toBe(400);
  expect((await updateField('Receipt', { searchable: 'true' })).status).toBe(400);
  expect((await updateField('Receipt', { label: ' ' })).status).toBe(400);
  mocks.findField.mockResolvedValue({ ...standardField, name: 'createdAt' });
  expect((await updateField('Receipt', { label: 'Changed' })).status).toBe(400);
  mocks.findField.mockResolvedValue({ ...standardField, isSystemField: true });
  expect((await updateField('Receipt', { label: 'Changed' })).status).toBe(400);
  mocks.findField.mockResolvedValue(standardField);
  mocks.findObject.mockResolvedValue({ id: 'object-a', name: 'Project', objectType: 'standard' });
  expect((await updateField('Project', { label: 'Changed' })).status).toBe(400);
  mocks.findObject.mockResolvedValue({ id: 'object-a', name: 'Receipt', objectType: 'custom' });
  expect((await updateField('Receipt', { label: 'Changed' })).status).toBe(400);
  expect(mocks.updateField).not.toHaveBeenCalled();
});

it('protects native-backed custom fields from deletion, deactivation and workflow changes', async () => {
  mocks.findObject.mockResolvedValue({ id: 'object-a', name: 'Receipt', objectType: 'standard' });
  mocks.findField.mockResolvedValue({
    id: 'field-a', name: 'amount', isStandardField: false, isCustomField: true, isNativeField: true, isSystemField: false,
  });
  mocks.updateField.mockResolvedValue({ id: 'field-a' });
  expect((await updateField('Receipt', { required: false })).status).toBe(200);
  expect((await updateField('Receipt', undefined, 'DELETE')).status).toBe(400);
  expect((await updateField('Receipt', undefined, 'PATCH', '/toggle')).status).toBe(400);
});

it('removes omitted native picklist options instead of leaving them inactive', async () => {
  mocks.findObject.mockResolvedValue({ id: 'object-a', name: 'Receipt', objectType: 'standard' });
  mocks.findField.mockResolvedValue({
    id: 'field-a', name: 'paymentMode', label: 'Payment Mode', fieldType: 'picklist',
    isStandardField: false, isCustomField: true, isNativeField: true, isSystemField: false,
  });
  mocks.updateField.mockResolvedValue({ id: 'field-a' });
  const response = await updateField('Receipt', {
    label: 'Payment Mode',
    required: true,
    defaultValue: 'KEEP',
    visible: true,
    editable: true,
    picklistValues: [
      { label: 'Keep', value: 'KEEP', isActive: true, isDefault: true, displayOrder: 0 },
    ],
  });

  expect(response.status).toBe(200);
  expect(mocks.deletePicklistValues).toHaveBeenCalledWith({
    where: { fieldId: 'field-a', value: { notIn: ['KEEP'] } },
  });
  expect(mocks.upsertPicklistValue).toHaveBeenCalledWith(expect.objectContaining({
    where: { fieldId_value: { fieldId: 'field-a', value: 'KEEP' } },
  }));
});

it('deletes native picklist options so removed choices do not reappear', async () => {
  mocks.findField.mockResolvedValue({
    id: 'field-a', name: 'paymentMode', fieldType: 'picklist', isNativeField: true,
    object: { tenantId: 'tenant-a', name: 'Receipt' },
  });
  mocks.findPicklistValue.mockResolvedValue({
    id: 'choice-a', fieldId: 'field-a', value: 'REMOVE', isActive: true, isDefault: true,
  });
  mocks.countPicklistValues.mockResolvedValue(2);
  const app = express();
  app.use(express.json());
  app.use('/api/picklist-values', picklistValueRoutes);
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
  const response = await fetch(`http://127.0.0.1:${address.port}/api/picklist-values/field-a/choice-a`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
  });

  expect(response.status).toBe(200);
  expect(mocks.deletePicklistValue).toHaveBeenCalledWith({ where: { id: 'choice-a' } });
  expect(mocks.updateFieldMany).toHaveBeenCalledWith({
    where: { id: 'field-a', defaultValue: 'REMOVE' },
    data: { defaultValue: null },
  });
});

it('protects the Site Visit status workflow picklist from metadata and option changes', async () => {
  const field = {
    id: 'field-a', name: 'status', fieldType: 'picklist', isStandardField: true,
    isNativeField: true, isSystemField: false,
    object: { tenantId: 'tenant-a', name: 'SiteVisit' },
  };
  mocks.findObject.mockResolvedValue({ id: 'object-a', name: 'SiteVisit', objectType: 'standard' });
  mocks.findField.mockResolvedValue(field);
  expect((await updateField('SiteVisit', { picklistValues: [] })).status).toBe(400);

  const app = express();
  app.use(express.json());
  app.use('/api/picklist-values', picklistValueRoutes);
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
  const response = await fetch(`http://127.0.0.1:${address.port}/api/picklist-values/field-a/choice-a`, {
    method: 'DELETE',
  });
  expect(response.status).toBe(400);
  expect(mocks.updateField).not.toHaveBeenCalled();
  expect(mocks.deletePicklistValue).not.toHaveBeenCalled();
});

it('updates only Site Visit status labels and ordering with a matching snapshot', async () => {
    const names = ['SCHEDULED', 'COMPLETED', 'CANCELLED', 'MISSED', 'RESCHEDULED'];
    const options = names.map((value, displayOrder) => ({
      id: value, value, label: value, displayOrder, isActive: true, isDefault: false,
    }));
    mocks.findObject.mockResolvedValue({ id: 'object-a', name: 'SiteVisit', objectType: 'standard' });
    mocks.findField.mockResolvedValue({
      id: 'field-a', name: 'status', fieldType: 'picklist', isStandardField: true, isNativeField: true, isSystemField: false,
    });

    mocks.listPicklistValues.mockResolvedValue(options);
    mocks.updatePicklistValues.mockResolvedValue({ count: 1 });
    mocks.updateField.mockResolvedValue({ id: 'field-a' });
    const expectedPicklistValues = options.map(({ value, label, displayOrder }) => ({ value, label, displayOrder }));
    const picklistValues = [
      { value: 'COMPLETED', label: 'Done' }, { value: 'SCHEDULED', label: 'Scheduled' },
      ...names.slice(2).map((value) => ({ value, label: value })),
    ];
    const response = await updateField('SiteVisit', { picklistValues, expectedPicklistValues });
    expect(response.status).toBe(200);
    expect(mocks.updatePicklistValues).toHaveBeenCalledTimes(5);
    expect(mocks.updatePicklistValues).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'COMPLETED', label: 'COMPLETED' }),
      data: { label: 'Done', displayOrder: 0 },
    }));
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ objectId: 'field-a', action: 'FIELD_UPDATED' }),
    }));
    expect(mocks.invalidate).toHaveBeenCalledWith('tenant-a', 'SiteVisit');
    vi.clearAllMocks();
    mocks.findObject.mockResolvedValue({ id: 'object-a', name: 'SiteVisit', objectType: 'standard' });
    mocks.findField.mockResolvedValue({
      id: 'field-a', name: 'status', fieldType: 'picklist', isStandardField: true, isNativeField: true, isSystemField: false,
    });
    expect((await updateField('SiteVisit', { picklistValues: picklistValues.slice(1), expectedPicklistValues })).status).toBe(400);
    expect((await updateField('SiteVisit', {
      picklistValues: [{ ...picklistValues[0], isActive: false }, ...picklistValues.slice(1)], expectedPicklistValues,
    })).status).toBe(400);
    mocks.listPicklistValues.mockResolvedValue(options.map((option, index) => index ? option : { ...option, label: 'Changed elsewhere' }));
    expect((await updateField('SiteVisit', { picklistValues, expectedPicklistValues })).status).toBe(409);
    expect(mocks.updatePicklistValues).not.toHaveBeenCalled();
});

it('saves status field settings with a snapshot and rejects stale settings', async () => {
  const options = ['SCHEDULED', 'COMPLETED', 'CANCELLED', 'MISSED', 'RESCHEDULED'].map((value, displayOrder) => ({
    id: value, value, label: value, displayOrder, isActive: true, isDefault: false,
  }));
  mocks.findObject.mockResolvedValue({ id: 'object-a', name: 'SiteVisit', objectType: 'standard' });
  mocks.findField.mockResolvedValue({ id: 'field-a', name: 'status', fieldType: 'picklist', isStandardField: true, isNativeField: true });
  mocks.listPicklistValues.mockResolvedValue(options);
  mocks.updatePicklistValues.mockResolvedValue({ count: 1 });
  mocks.updateFieldMany.mockResolvedValue({ count: 1 });
  const payload = {
    picklistValues: options.map(({ value, label }) => ({ value, label })),
    expectedPicklistValues: options.map(({ value, label, displayOrder }) => ({ value, label, displayOrder })),
    settings: { label: ' Visit status ', description: 'Visit state', helpText: 'Choose a status', visible: false },
    expectedSettings: { label: 'Status', description: null, helpText: null, visible: true },
  };
  expect((await updateField('SiteVisit', payload)).status).toBe(200);
  expect(mocks.updateFieldMany).toHaveBeenCalledWith({
    where: { id: 'field-a', tenantId: 'tenant-a', objectId: 'object-a', ...payload.expectedSettings },
    data: { label: 'Visit status', description: 'Visit state', helpText: 'Choose a status', visible: false, updatedBy: 'user-a' },
  });
  mocks.updateFieldMany.mockResolvedValue({ count: 0 });
  expect((await updateField('SiteVisit', payload)).status).toBe(409);
  expect((await updateField('SiteVisit', { ...payload, settings: { ...payload.settings, label: ' ' } })).status).toBe(400);
  expect((await updateField('SiteVisit', { ...payload, settings: { ...payload.settings, visible: 'false' } })).status).toBe(400);
});

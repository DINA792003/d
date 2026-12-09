import express from 'express';
import type { NextFunction, Request, Response as ExpressResponse } from 'express';
import type { Server } from 'http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import unitsRouter, { unitSchema, updateUnitRecord, updateUnitSchema } from './units';

const database = vi.hoisted(() => ({
  unitFindMany: vi.fn(),
  unitCount: vi.fn(),
  unitFindFirst: vi.fn(),
  objectFindFirst: vi.fn(),
  fieldDefinitionFindFirst: vi.fn(),
}));

vi.mock('@dct-crm/db', () => ({
  readTaggedArea: () => null,
  unitFieldTags: () => ({}),
  prisma: {
    objectDefinition: { findFirst: database.objectFindFirst },
    fieldDefinition: { findFirst: database.fieldDefinitionFindFirst },
    unit: {
      findMany: database.unitFindMany,
      count: database.unitCount,
      findFirst: database.unitFindFirst,
    },
  },
}));

vi.mock('../middleware/auth', () => ({
  authenticate: (req: Request, _res: ExpressResponse, next: NextFunction) => {
    Object.assign(req, { user: { id: 'sales-a', tenantId: 'tenant-a', isSuperAdmin: false } });
    next();
  },
}));

vi.mock('../middleware/authorization', () => ({
  authorize: () => (_req: Request, _res: ExpressResponse, next: NextFunction) => next(),
}));

vi.mock('../middleware/audit', () => ({ auditLog: vi.fn() }));


const servers: Server[] = [];

async function listUnits(query = '') {
  const app = express();
  app.use('/api/units', unitsRouter);
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
  return fetch(`http://127.0.0.1:${address.port}/api/units${query}`);
}

beforeEach(() => {
  vi.clearAllMocks();
  database.unitFindMany.mockResolvedValue([]);
  database.unitCount.mockResolvedValue(0);
  database.unitFindFirst.mockResolvedValue(null);
  database.objectFindFirst.mockResolvedValue({ id: 'unit-object' });
  database.fieldDefinitionFindFirst.mockImplementation(({ where }: { where: { name: string } }) => Promise.resolve({
    label: where.name === 'Status__c' ? 'Status' : 'Type',
    defaultValue: null,
    picklistValues: [
      { value: 'AVAILABLE', isDefault: true, displayOrder: 0 },
      { value: 'Plot', isDefault: false, displayOrder: 1 },
    ],
  }));
});

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  })));
});

describe('unit inventory availability', () => {
  it('accepts metadata-backed status strings for runtime validation', () => {
    const createInput = { projectId: 'project-a', number: 'A-101', type: 'Plot', price: 0 };
    expect(unitSchema.safeParse({ ...createInput, status: 'AVAILABLE' }).success).toBe(true);
    expect(unitSchema.safeParse({ ...createInput, status: 'RESERVED' }).success).toBe(true);
    expect(unitSchema.safeParse({ ...createInput, status: 'CUSTOM_STATUS' }).success).toBe(true);
    expect(updateUnitSchema.safeParse({ status: 'BOOKED' }).success).toBe(true);
    expect(updateUnitSchema.safeParse({ status: 'CUSTOM_STATUS' }).success).toBe(true);
    expect(updateUnitSchema.safeParse({ status: 'REGISTERED' }).success).toBe(true);
  });

  it('prevents manually changing the status or registration date after a unit is registered', async () => {
    database.unitFindFirst.mockResolvedValueOnce({ status: 'REGISTERED' });

    const result = await updateUnitRecord('tenant-a', 'sales-a', 'unit-a', {
      registrationDate: '2026-11-30T00:00:00.000Z',
    });

    expect(result).toEqual({
      status: 409,
      error: 'Registration status and date are controlled by booking registration',
    });
  });

  it('rejects status values that are not active Unit object picklist options', async () => {
    database.unitFindFirst.mockResolvedValueOnce({ status: 'AVAILABLE', type: 'Plot' });

    await expect(updateUnitRecord('tenant-a', 'sales-a', 'unit-a', { status: 'UNCONFIGURED' })).resolves.toEqual({
      status: 400,
      error: '"UNCONFIGURED" is not an active Status option.',
    });
  });

  it('filters available inventory from the unit status only', async () => {
    const response = await listUnits('?status=AVAILABLE');

    expect(response.status).toBe(200);
    expect(database.unitFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        status: 'AVAILABLE',
      }),
    }));
  });

  it('returns unit inventory without deriving status from transaction records', async () => {
    database.unitFindMany.mockResolvedValue([{
      id: 'unit-a',
      status: 'AVAILABLE',
      project: { id: 'project-a', name: 'Project A' },
    }]);
    database.unitCount.mockResolvedValue(1);

    const response = await listUnits();
    const body = await response.json() as { data: Array<{ id: string; status: string }> };

    expect(body.data).toEqual([expect.objectContaining({ id: 'unit-a', status: 'AVAILABLE' })]);
    expect(database.unitFindMany.mock.calls[0]?.[0]).not.toHaveProperty('include.bookings');
  });
});

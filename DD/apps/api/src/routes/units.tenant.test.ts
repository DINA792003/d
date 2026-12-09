import express from 'express';
import type { Server } from 'http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import unitsRouter from './units';

const database = vi.hoisted(() => ({
  unitFindMany: vi.fn(),
  unitCount: vi.fn(),
  unitFindFirst: vi.fn(),
  unitCreate: vi.fn(),
  projectFindFirst: vi.fn(),
  projectUpdate: vi.fn(),
  queryRaw: vi.fn(),
  auditCreate: vi.fn(),
}));

vi.mock('@dct-crm/db', () => ({
  readTaggedArea: () => null,
  unitFieldTags: () => ({}),
  prisma: {
    unit: {
      findMany: database.unitFindMany,
      count: database.unitCount,
      findFirst: database.unitFindFirst,
      create: database.unitCreate,
    },
    project: { findFirst: database.projectFindFirst, update: database.projectUpdate },
    auditLog: { create: database.auditCreate },
    $queryRaw: database.queryRaw,
    $transaction: (operations: Promise<unknown>[]) => Promise.all(operations),
  },
}));

vi.mock('../middleware/auth', () => ({
  authenticate: (req: any, _res: any, next: any) => {
    req.user = { id: 'sales-a', tenantId: 'tenant-a', isSuperAdmin: false, profileName: 'Sales' };
    req.tenantId = 'tenant-a';
    next();
  },
}));

vi.mock('../middleware/authorization', () => ({
  authorize: () => (_req: any, _res: any, next: any) => next(),
}));


const servers: Server[] = [];

async function requestUnits(query: string) {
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
  database.projectFindFirst.mockResolvedValue({ id: 'project-a', name: 'Project A', projectType: null });
  database.unitCreate.mockResolvedValue({ id: 'unit-a' });
  database.projectUpdate.mockResolvedValue({});
  database.queryRaw.mockResolvedValue([]);
  database.auditCreate.mockResolvedValue({});
});


afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  })));
});

describe('GET /api/units tenant scope', () => {
  it('uses the authenticated tenant and requested project when listing units', async () => {
    const response = await requestUnits('?tenantId=tenant-b&projectId=project-b&status=AVAILABLE');

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: true, data: [] });
    expect(database.unitFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 'tenant-a', projectId: 'project-b', status: 'AVAILABLE' },
      }),
    );
    expect(database.unitCount).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-a', projectId: 'project-b', status: 'AVAILABLE' },
    });

  });

  it('calculates read-only Villa fields from the selected Unit inputs', async () => {
    database.unitFindMany.mockResolvedValue([{
      id: 'villa-a',
      type: 'Villa',
      area: 2000,
      buildupArea: 1800,
      price: 10_100_000,
      plc: '150',
      customFields: {
        Villa_Land_Area__c: 1500,
        Common_Land_Area__c: 200,
        Common_Buildup_Area__c: 200,
        Land_Rate__c: 3000,
        Buildup_Rate__c: 2500,
      },
      project: { name: 'Villa Project' },
    }]);

    const response = await requestUnits('');
    const body = await response.json() as { data: Array<{ customFields: Record<string, number> }> };

    expect(body.data[0].customFields).toMatchObject({
      Total_Villa_Land_Area__c: 1700,
      Total_Land_Cost__c: 5_100_000,
      Total_Villa_Saleable_Area__c: 2000,
      Total_Buildup_Cost__c: 5_300_000,
    });
  });
});

describe('POST /api/units', () => {
  it('creates a Unit using the authenticated tenant and normal transaction', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/units', unitsRouter);
    const server = app.listen(0);
    servers.push(server);
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
    const response = await fetch(`http://127.0.0.1:${address.port}/api/units`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenantId: 'tenant-b', projectId: 'project-a', number: 'A-1', type: 'Plot', price: 5000 }),
    });
    expect(response.status).toBe(201);
    expect(database.unitCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ tenantId: 'tenant-a', projectId: 'project-a', number: 'A-1' }),
    }));
    expect(database.projectUpdate).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'project-a' } }));
  });
});
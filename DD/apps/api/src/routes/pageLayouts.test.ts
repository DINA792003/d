import express from 'express';
import type { Server } from 'http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pageLayoutRoutes } from './pageLayouts';
import { pageLayoutRestRoutes } from './pageLayoutRest';
import { parseLayoutDocument } from '@dct-crm/shared';

const database = vi.hoisted(() => ({
  objectFindFirst: vi.fn(),
  layoutFindFirst: vi.fn(),
  layoutFindMany: vi.fn(),
  layoutUpsert: vi.fn(),
  layoutUpdate: vi.fn(),
  transaction: vi.fn(),
  auditCreate: vi.fn(),
}));

const metadata = vi.hoisted(() => ({
  getAllFieldDefinitions: vi.fn(),
  getPageLayout: vi.fn(),
  invalidateCache: vi.fn(),
}));

vi.mock('@dct-crm/db', () => ({
  prisma: {
    objectDefinition: { findFirst: database.objectFindFirst },
    pageLayout: {
      findFirst: database.layoutFindFirst,
      findMany: database.layoutFindMany,
      upsert: database.layoutUpsert,
      update: database.layoutUpdate,
    },
    auditLog: { create: database.auditCreate },
    $transaction: database.transaction,
  },
}));

vi.mock('../middleware/auth', () => ({
  authenticate: (req: any, _res: any, next: any) => {
    req.user = { id: 'user-a' };
    req.tenantId = 'tenant-a';
    next();
  },
}));

vi.mock('../middleware/permissions', () => ({
  requirePermission: () => (_req: any, _res: any, next: any) => next(),
}));

vi.mock('../services/metadata', () => metadata);


const servers: Server[] = [];

async function getDefaultLeadLayout() {
  const app = express();
  app.use(express.json());
  app.use('/api/layouts', pageLayoutRoutes);
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
  return fetch(`http://127.0.0.1:${address.port}/api/layouts/Lead/default`);
}

async function getLeadLayouts() {
  const app = express();
  app.use(express.json());
  app.use('/api/layouts', pageLayoutRoutes);
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
  return fetch(`http://127.0.0.1:${address.port}/api/layouts/Lead`);
}

async function createDefaultLeadLayout(body: unknown) {
  const app = express();
  app.use(express.json());
  app.use('/api/layouts', pageLayoutRoutes);
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
  return fetch(`http://127.0.0.1:${address.port}/api/layouts/Lead`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function updateSiteVisitLayout(route: 'object' | 'rest', sections: unknown) {
  const app = express();
  app.use(express.json());
  app.use('/api/layouts', pageLayoutRoutes);
  app.use('/api/page-layouts', pageLayoutRestRoutes);
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
  const path = route === 'object' ? '/api/layouts/SiteVisit/layout-a' : '/api/page-layouts/layout-a';
  return fetch(`http://127.0.0.1:${address.port}${path}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sections }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  database.objectFindFirst.mockResolvedValue({
    id: 'lead-object-a',
    name: 'Lead',
    label: 'Lead',
    createdBy: 'creator-a',
  });
  database.layoutUpsert.mockImplementation(({ create }: { create: Record<string, unknown> }) => ({
    id: 'default-layout-a',
    ...create,
  }));
  metadata.getAllFieldDefinitions.mockResolvedValue([
    { name: 'firstName', isActive: true, visible: true },
    { name: 'company', isActive: true, visible: true },
  ]);
  database.layoutUpdate.mockImplementation(({ data }: { data: { sections: string } }) => ({
    id: 'lead-layout-a',
    name: 'Default Layout',
    sections: data.sections,
  }));
  database.transaction.mockImplementation((callback) => callback({ pageLayout: { update: database.layoutUpdate } }));
  database.auditCreate.mockResolvedValue({});
  metadata.getPageLayout.mockResolvedValue({
    id: 'lead-layout-a',
    sections: [{ name: 'Prospect Information', fields: ['svc_call_summary_remarks'] }],
  });
});

describe.each(['object', 'rest'] as const)('PUT %s layout', (route) => {
    const legacySections = [{ name: 'Site Visit Information', fields: ['name', 'description'] }];

    beforeEach(() => {
      database.objectFindFirst.mockResolvedValue({ id: 'sitevisit-object', name: 'SiteVisit' });
      database.layoutFindFirst.mockResolvedValue({
        id: 'layout-a',
        objectId: 'sitevisit-object',
        name: 'Default Layout',
        sections: JSON.stringify(legacySections),
        object: { id: 'sitevisit-object', name: 'SiteVisit' },
      });
      metadata.getAllFieldDefinitions.mockResolvedValue([{ name: 'Account__c', label: 'Account' }]);
    });

    it.each(['legacy', 'version 2'] as const)('saves a renamed section and preserves unavailable fields from a %s layout', async (format) => {
      const doc = parseLayoutDocument(legacySections, 'Default Layout');
      if (format === 'version 2') {
        database.layoutFindFirst.mockResolvedValue({
          id: 'layout-a',
          objectId: 'sitevisit-object',
          name: 'Default Layout',
          sections: JSON.stringify(doc),
          object: { id: 'sitevisit-object', name: 'SiteVisit' },
        });
      }
      doc.sections[0].title = 'Information 55555';
      const response = await updateSiteVisitLayout(route, doc);

      expect(response.status).toBe(200);
      const saved = JSON.parse(database.layoutUpdate.mock.calls[0][0].data.sections);
      expect(saved.sections[0].title).toBe('Information 55555');
      expect(saved.sections[0].items.map((item: { fieldApiName: string }) => item.fieldApiName))
        .toEqual(['name', 'description']);
    });

    it('rejects new unknown fields even when the layout contains legacy references', async () => {
      const doc = parseLayoutDocument(legacySections, 'Default Layout');
      doc.sections[0].items.push({ ...doc.sections[0].items[0], id: 'new', fieldApiName: 'notAField' });
      const response = await updateSiteVisitLayout(route, doc);

      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toMatchObject({ error: 'Unknown field notAField' });
      expect(database.transaction).not.toHaveBeenCalled();
  });

  it('still rejects duplicate legacy fields', async () => {
    const doc = parseLayoutDocument(legacySections, 'Default Layout');
    doc.sections[0].items.push({ ...doc.sections[0].items[0], id: 'duplicate' });
    const response = await updateSiteVisitLayout(route, doc);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: 'name is placed more than once' });
  });
});

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  })));
});

describe('GET /api/layouts/:objectName/default', () => {
  it('repairs an SVC-only Lead layout so existing Lead fields are visible', async () => {
    const response = await getDefaultLeadLayout();

    expect(response.status).toBe(200);
    const body = await response.json() as { data: { sections: string } };
    expect(JSON.parse(body.data.sections)).toEqual([
      { name: 'Lead Information', fields: ['firstName', 'company'] },
      { name: 'Prospect Information', fields: ['svc_call_summary_remarks'] },
    ]);
    expect(database.layoutUpdate).toHaveBeenCalledWith({
      where: { id: 'lead-layout-a' },
      data: {
        sections: JSON.stringify([
          { name: 'Lead Information', fields: ['firstName', 'company'] },
          { name: 'Prospect Information', fields: ['svc_call_summary_remarks'] },
        ]),
      },
    });
    expect(metadata.invalidateCache).toHaveBeenCalledWith('tenant-a', 'Lead');
  });
});

describe('GET /api/layouts/:objectName', () => {
  it('creates a default layout for an existing object that has none', async () => {
    const layout = { id: 'default-layout-a', name: 'Default Layout', isDefault: true };
    database.layoutFindMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([layout]);

    const response = await getLeadLayouts();
    const body = await response.json() as { data: Array<typeof layout> };

    expect(response.status).toBe(200);
    expect(body.data).toEqual([layout]);
    expect(database.layoutUpsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        tenantId: 'tenant-a',
        objectId: 'lead-object-a',
        name: 'Default Layout',
        isDefault: true,
      }),
    }));
  });
});

describe('POST /api/layouts/:objectName', () => {
  it('validates a proposed default before changing the existing default', async () => {
    const response = await createDefaultLeadLayout({
      name: 'Invalid Unit Layout',
      isDefault: true,
      sections: {
        version: 2,
        apiName: 'invalid-unit-layout',
        description: '',
        isActive: true,
        sections: [{
          id: 'information',
          title: 'Information',
          columns: 2,
          order: 0,
          showOnEdit: true,
          showOnDetail: true,
          collapsed: false,
          tabOrder: 'left-right',
          items: [
            { id: 'first', type: 'field', fieldApiName: 'firstName', column: 1, row: 0, readOnly: false, required: false },
            { id: 'duplicate', type: 'field', fieldApiName: 'firstName', column: 2, row: 0, readOnly: false, required: false },
          ],
        }],
        buttons: { standard: [], custom: [] },
        quickActions: [],
        relatedLists: [],
      },
    });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      error: 'firstName is placed more than once',
    });
  });
});

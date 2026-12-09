import express from 'express';
import type { NextFunction, Request, Response as ExpressResponse } from 'express';
import type { Server } from 'http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { objectDefinitionRoutes } from './objectDefinitions';

const state = vi.hoisted(() => ({
  isSuperAdmin: false,
  isAdmin: false,
  getObjectDefinitions: vi.fn(),
  getObjectDefinition: vi.fn(),
  getUserFieldPermissions: vi.fn(),
  resolveAssignedLayout: vi.fn(),
}));

vi.mock('@dct-crm/db', () => ({ prisma: {} }));

vi.mock('../middleware/auth', () => ({
  authenticate: (req: Request, _res: ExpressResponse, next: NextFunction) => {
    Object.assign(req, {
      user: { id: 'user-1', tenantId: 'tenant-1', profileId: 'profile-1', isSuperAdmin: state.isSuperAdmin, isAdmin: state.isAdmin },
      tenantId: 'tenant-1',
    });
    next();
  },
}));

vi.mock('../middleware/permissions', () => ({
  requirePermission: () => (_req: Request, _res: ExpressResponse, next: NextFunction) => next(),
}));

vi.mock('../services/metadata', () => ({
  getObjectDefinitions: state.getObjectDefinitions,
  getObjectDefinition: state.getObjectDefinition,
  getUserFieldPermissions: state.getUserFieldPermissions,
  invalidateCache: vi.fn(),
}));

vi.mock('../services/layoutAccess', () => ({
  resolveAssignedLayout: state.resolveAssignedLayout,
}));


const servers: Server[] = [];

async function request(path: string) {
  const server = express().use('/api/objects', objectDefinitionRoutes).listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
  return fetch(`http://127.0.0.1:${address.port}${path}`);
}

beforeEach(() => {
  state.isSuperAdmin = false;
  state.isAdmin = false;
  vi.clearAllMocks();
  state.getObjectDefinitions.mockResolvedValue([
    { name: 'Lead', pluralLabel: 'Leads' },
    { name: 'User', pluralLabel: 'Users' },
    { name: 'Company', pluralLabel: 'Companies' },
    { name: 'CompaniesAPI', pluralLabel: 'Companies API' },
  ]);
  state.getObjectDefinition.mockResolvedValue({ name: 'Company' });
  state.getUserFieldPermissions.mockResolvedValue([]);
  state.resolveAssignedLayout.mockResolvedValue(null);
});

afterEach(async () => {
  await Promise.all(servers.map((server) => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  })));
  servers.length = 0;
});

describe('object definition visibility', () => {
  it('hides Company and Companies API definitions from company users', async () => {
    const response = await request('/api/objects');
    const body = await response.json() as { data: Array<{ name: string }> };

    expect(response.status).toBe(200);
    expect(body.data.map((object) => object.name)).toEqual(['Lead']);
  });

  it('shows the User object to an admin and hides it from everyone else', async () => {
    state.isAdmin = true;
    const allowed = await request('/api/objects');
    const allowedBody = await allowed.json() as { data: Array<{ name: string }> };
    expect(allowedBody.data.map((object) => object.name)).toEqual(['Lead', 'User']);

    state.isAdmin = false;
    const denied = await request('/api/objects/user');
    expect(denied.status).toBe(403);
    expect(state.getObjectDefinition).not.toHaveBeenCalled();
  });

  it('returns Company and Companies API definitions to super admins', async () => {
    state.isSuperAdmin = true;
    const response = await request('/api/objects');
    const body = await response.json() as { data: Array<{ name: string }> };

    expect(response.status).toBe(200);
    expect(body.data.map((object) => object.name)).toEqual(['Lead', 'User', 'Company', 'CompaniesAPI']);
  });

  it('does not expose Company definitions by direct request to company users', async () => {
    const response = await request('/api/objects/COMPANY');

    expect(response.status).toBe(404);
    expect(state.getObjectDefinition).not.toHaveBeenCalled();
  });

  it('does not expose Companies API definitions by direct request to company users', async () => {
    const response = await request('/api/objects/companiesapi');

    expect(response.status).toBe(404);
    expect(state.getObjectDefinition).not.toHaveBeenCalled();
  });

  it('returns the profile-assigned layout and only readable field metadata for a record page', async () => {
    const assignedLayout = {
      id: 'lead-sales-layout',
      name: 'Lead Sales Layout',
      sections: [{ name: 'Lead Details', fields: ['firstName', 'privateField'] }],
    };
    state.getObjectDefinition.mockResolvedValue({
      id: 'lead-object',
      name: 'Lead',
      fields: [
        { id: 'first-name', name: 'firstName', editable: true },
        { id: 'private-field', name: 'privateField', editable: true },
      ],
    });
    state.getUserFieldPermissions.mockResolvedValue([
      { fieldName: 'privateField', canRead: false, canEdit: false },
    ]);
    state.resolveAssignedLayout.mockResolvedValue(assignedLayout);

    const response = await request('/api/objects/Lead');
    const body = await response.json() as { data: { assignedLayout: typeof assignedLayout; fields: { name: string }[] } };

    expect(response.status).toBe(200);
    expect(state.resolveAssignedLayout).toHaveBeenCalledWith('tenant-1', 'profile-1', 'Lead');
    expect(body.data.assignedLayout).toEqual(assignedLayout);
    expect(body.data.fields.map((field) => field.name)).toEqual(['firstName']);
  });
});

import express from 'express';
import type { NextFunction, Request, Response as ExpressResponse } from 'express';
import type { Server } from 'http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { removeDocumentBanner } from '../../services/documentBanner';
import companySettingsRouter from './company-settings';

const database = vi.hoisted(() => ({
  tenantState: { settings: {} as Record<string, unknown> },
  tenantFindUnique: vi.fn(),
  tenantUpdate: vi.fn(),
}));

vi.mock('@dct-crm/db', () => ({
  prisma: {
    tenant: {
      findUnique: database.tenantFindUnique,
      update: database.tenantUpdate,
    },
  },
}));

vi.mock('../../middleware/auth', () => ({
  authenticate: (req: Request, _res: ExpressResponse, next: NextFunction) => {
    Object.assign(req, {
      tenantId: 'tenant-a',
      user: { id: 'admin-a', tenantId: 'tenant-a', isAdmin: true, isSuperAdmin: false },
    });
    next();
  },
}));

vi.mock('../../middleware/permissions', () => ({
  requirePermission: () => (_req: Request, _res: ExpressResponse, next: NextFunction) => next(),
}));

const servers: Server[] = [];
const createdFilenames: string[] = [];
const image = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jB/cAAAAASUVORK5CYII=',
  'base64',
);

async function requestBanner(path: string, init?: RequestInit): Promise<Response> {
  const app = express();
  app.use('/api/setup/company-settings', companySettingsRouter);
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server address');
  return fetch(`http://127.0.0.1:${address.port}/api/setup/company-settings${path}`, init);
}

beforeEach(() => {
  vi.clearAllMocks();
  database.tenantState.settings = { existingSetting: 'preserved' };
  database.tenantFindUnique.mockImplementation(() => Promise.resolve({ settings: database.tenantState.settings }));
  database.tenantUpdate.mockImplementation(({ data }: { data: { settings: Record<string, unknown> } }) => {
    database.tenantState.settings = data.settings;
    return Promise.resolve({ settings: data.settings });
  });
});

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  })));
  await Promise.all(createdFilenames.splice(0).map((filename) => removeDocumentBanner(filename)));
});

describe('company document banner settings', () => {
  it('saves, serves, and removes the tenant banner without replacing other settings', async () => {
    const formData = new FormData();
    formData.append('banner', new Blob([new Uint8Array(image)], { type: 'image/png' }), 'banner.png');

    const upload = await requestBanner('/banner', { method: 'POST', body: formData });
    expect(upload.status).toBe(200);
    const uploadBody = await upload.json() as { data: { filename: string } };
    const filename = uploadBody.data.filename;
    createdFilenames.push(filename);
    expect(filename).toMatch(/^document-banner_[a-f0-9]{32}\.png$/);
    expect(database.tenantState.settings).toEqual({
      existingSetting: 'preserved',
      documentBanner: filename,
    });

    const preview = await requestBanner('/banner');
    expect(preview.status).toBe(200);
    expect(preview.headers.get('content-type')).toBe('image/png');
    expect(Buffer.from(await preview.arrayBuffer())).toEqual(image);

    const removal = await requestBanner('/banner', { method: 'DELETE' });
    expect(removal.status).toBe(200);
    expect(database.tenantState.settings).toEqual({ existingSetting: 'preserved' });

    const missing = await requestBanner('/banner');
    expect(missing.status).toBe(404);
  });

  it('rejects invalid image bytes and does not change company settings', async () => {
    const formData = new FormData();
    formData.append('banner', new Blob(['not an image'], { type: 'image/png' }), 'banner.png');

    const response = await requestBanner('/banner', { method: 'POST', body: formData });

    expect(response.status).toBe(400);
    expect(database.tenantUpdate).not.toHaveBeenCalled();
    expect(database.tenantState.settings).toEqual({ existingSetting: 'preserved' });
  });

  it('generates a complete sample quotation PDF without changing company settings', async () => {
    const response = await requestBanner('/banner/preview', {
      method: 'POST',
      body: new FormData(),
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/pdf');
    expect(Buffer.from(await response.arrayBuffer()).toString('latin1', 0, 4)).toBe('%PDF');
    expect(database.tenantUpdate).not.toHaveBeenCalled();
    expect(database.tenantState.settings).toEqual({ existingSetting: 'preserved' });
  });
});

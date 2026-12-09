import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { Server } from 'http';
import { randomUUID } from 'crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '@dct-crm/db';
import reports, { reportFolderRouter } from './reports';
import { reportFolderSharingRouter, reportPrincipalRouter } from './reportFolderSharing';

vi.unmock('@dct-crm/db');
const actors = vi.hoisted(() => new Map<string, { id: string; tenantId: string; isSuperAdmin: boolean }>());
vi.mock('../middleware/auth', () => ({
  authenticate: (req: Request, res: Response, next: NextFunction) => {
    const user = actors.get(String(req.headers['x-test-user'] || ''));
    if (!user) return res.status(401).json({ success: false });
    Object.assign(req, { user, tenantId: user.tenantId });
    next();
  },
}));
vi.mock('../middleware/authorization', () => ({ authorize: () => (_req: Request, _res: Response, next: NextFunction) => next() }));
vi.mock('../middleware/permissions', () => ({
  loadEffectivePermissions: (req: Request, _res: Response, next: NextFunction) => {
    Object.assign(req, { effectivePermissions: [{ name: 'REPORT_VIEW' }, { name: 'REPORT_READ' }] });
    next();
  },
}));


const configuredUrl = process.env.REPORT_SHARING_TEST_DATABASE_URL;
const enabled = Boolean(configuredUrl);
let server: Server;
let origin: string;
const suffix = randomUUID();
const ids = Object.fromEntries(['tenantA', 'tenantB', 'owner', 'recipient', 'outsider', 'foreign', 'roleParent', 'roleChild', 'root', 'child', 'report'].map((name) => [name, `${name}-${suffix}`]));

async function call(actor: string, path: string, method = 'GET', body?: unknown) {
  return fetch(`${origin}${path}`, {
    method,
    headers: { 'x-test-user': actor, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

describe.skipIf(!enabled)('folder sharing with an isolated PostgreSQL database', () => {
  beforeAll(async () => {
    const testUrl = new URL(configuredUrl!);
    if (
      configuredUrl !== process.env.DATABASE_URL ||
      !testUrl.pathname.startsWith('/dct_sharing_test_') ||
      !(testUrl.searchParams.get('host') || '').startsWith('/tmp/dct-report-sharing-')
    ) throw new Error('Integration tests require a dedicated local socket and dct_sharing_test_ database');
    await prisma.tenant.createMany({ data: [
      { id: ids.tenantA, name: 'Synthetic A', slug: `a-${suffix}`, companyCode: `a-${suffix}` },
      { id: ids.tenantB, name: 'Synthetic B', slug: `b-${suffix}`, companyCode: `b-${suffix}` },
    ] });
    await prisma.role.create({ data: { id: ids.roleParent, tenantId: ids.tenantA, name: 'Manager' } });
    await prisma.role.create({ data: { id: ids.roleChild, tenantId: ids.tenantA, name: 'Sales', parentRoleId: ids.roleParent } });
    await prisma.user.createMany({ data: [
      { id: ids.owner, tenantId: ids.tenantA, email: `owner-${suffix}@example.test`, passwordHash: 'synthetic', firstName: 'Owner', lastName: 'A' },
      { id: ids.recipient, tenantId: ids.tenantA, email: `recipient-${suffix}@example.test`, passwordHash: 'synthetic', firstName: 'Recipient', lastName: 'A', roleId: ids.roleChild },
      { id: ids.outsider, tenantId: ids.tenantA, email: `outsider-${suffix}@example.test`, passwordHash: 'synthetic', firstName: 'Outsider', lastName: 'A' },
      { id: ids.foreign, tenantId: ids.tenantB, email: `foreign-${suffix}@example.test`, passwordHash: 'synthetic', firstName: 'Foreign', lastName: 'B' },
    ] });
    await prisma.reportFolder.create({ data: { id: ids.root, tenantId: ids.tenantA, name: `Root-${suffix}`, createdBy: ids.owner } });
    await prisma.reportFolder.create({ data: { id: ids.child, tenantId: ids.tenantA, parentId: ids.root, name: `Child-${suffix}`, createdBy: ids.owner } });
    await prisma.report.create({ data: { id: ids.report, tenantId: ids.tenantA, folderId: ids.child, createdBy: ids.owner, name: `Report-${suffix}`, type: 'TABULAR', objectName: 'Lead', columns: ['id'] } });
    for (const [id, tenantId] of [[ids.owner, ids.tenantA], [ids.recipient, ids.tenantA], [ids.outsider, ids.tenantA], [ids.foreign, ids.tenantB]]) {
      actors.set(id, { id, tenantId, isSuperAdmin: false });
    }
    const app = express();
    app.use(express.json());
    app.use('/api/report-folders', reportFolderSharingRouter, reportFolderRouter);
    app.use('/api/principals', reportPrincipalRouter);
    app.use('/api/reports', reports);
    app.use((_error: unknown, _req: Request, res: Response, _next: NextFunction) => res.status(500).json({ success: false }));
    server = app.listen(0);
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected TCP address');
    origin = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await prisma.$disconnect();
  });

  it('enforces inherited role shares on real folder and report routes and preserves tenant isolation', async () => {
    const before = await call(ids.recipient, `/api/reports/${ids.report}`);
    expect(before.status).toBe(403);
    const share = await call(ids.owner, `/api/report-folders/${ids.root}/shares`, 'POST', { principalType: 'ROLE_SUBORDINATES', principalIds: [ids.roleParent], accessLevel: 'EDIT' });
    expect(share.status).toBe(201);
    const shareBody = await share.json() as { data: { id: string }[] };
    const shareId = shareBody.data[0].id;

    const subfolder = await call(ids.owner, '/api/report-folders', 'POST', { name: `Subfolder-${suffix}`, parentId: ids.root });
    expect(subfolder.status).toBe(201);
    const subfolderBody = await subfolder.json() as { data: { id: string; parentId: string } };
    expect(subfolderBody.data.parentId).toBe(ids.root);
    const folders = await (await call(ids.recipient, '/api/report-folders?view=sharedWithMe')).json() as { data: { id: string; accessLevel: string }[] };
    expect(folders.data).toEqual(expect.arrayContaining([{ id: ids.root, accessLevel: 'EDIT' }, { id: ids.child, accessLevel: 'EDIT' }, { id: subfolderBody.data.id, accessLevel: 'EDIT' }].map((item) => expect.objectContaining(item))));
    const accessList = await (await call(ids.owner, `/api/report-folders/${ids.child}/shares`)).json() as { data: { principalId: string; protected: boolean }[] };
    expect(accessList.data).toEqual(expect.arrayContaining([expect.objectContaining({ principalId: ids.roleParent, protected: true })]));
    expect((await call(ids.owner, `/api/report-folders/${ids.root}`, 'DELETE')).status).toBe(409);
    const principals = await (await call(ids.owner, `/api/principals/search?folderId=${ids.root}&type=USER&q=Recipient`)).json() as { data: { id: string }[] };
    expect(principals.data).toEqual(expect.arrayContaining([expect.objectContaining({ id: ids.recipient })]));
    expect(principals.data).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: ids.foreign })]));
    const list = await (await call(ids.recipient, `/api/reports?folderId=${ids.child}`)).json() as { data: { items: { id: string }[] } };
    expect(list.data.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: ids.report })]));
    expect((await call(ids.recipient, `/api/reports/${ids.report}`)).status).toBe(200);
    expect((await call(ids.recipient, `/api/reports/${ids.report}/execute`, 'POST', {})).status).toBe(200);
    expect((await call(ids.recipient, `/api/reports/${ids.report}/export?format=csv`)).status).toBe(200);
    expect((await call(ids.outsider, `/api/reports/${ids.report}`)).status).toBe(403);
    const searched = await (await call(ids.outsider, '/api/report-folders?search=Root')).json() as { data: unknown[] };
    expect(searched.data).toHaveLength(0);
    expect((await call(ids.foreign, `/api/report-folders/${ids.root}/shares`)).status).toBe(404);
    expect((await call(ids.foreign, `/api/reports/${ids.report}`)).status).toBe(404);
    expect((await call(ids.owner, `/api/report-folders/${ids.root}/shares`, 'POST', { principalType: 'USER', principalIds: [ids.foreign], accessLevel: 'VIEW' })).status).toBe(400);

    const created = await call(ids.recipient, '/api/reports', 'POST', { name: `Created-${suffix}`, type: 'TABULAR', objectName: 'Lead', columns: ['id'], folderId: ids.child });
    expect(created.status).toBe(201);
    expect((await call(ids.recipient, `/api/reports/${ids.report}`, 'PUT', { description: 'Synthetic update' })).status).toBe(200);
    const deletable = await prisma.report.create({ data: { tenantId: ids.tenantA, folderId: ids.child, createdBy: ids.owner, name: `Deletable-${suffix}`, type: 'TABULAR', objectName: 'Lead', columns: ['id'] } });
    expect((await call(ids.recipient, `/api/reports/${deletable.id}`, 'DELETE')).status).toBe(200);
    expect((await prisma.report.findUniqueOrThrow({ where: { id: deletable.id } })).deletedAt).not.toBeNull();
    expect((await call(ids.recipient, `/api/report-folders/${ids.child}/shares`)).status).toBe(403);
    expect((await call(ids.recipient, '/api/report-folders', 'POST', { name: `Unauthorized child-${suffix}`, parentId: ids.child })).status).toBe(403);

    expect((await call(ids.owner, `/api/report-folders/${ids.root}/shares/${shareId}`, 'PATCH', { accessLevel: 'VIEW' })).status).toBe(200);
    expect((await call(ids.recipient, `/api/reports/${ids.report}`, 'PUT', { description: 'Not allowed' })).status).toBe(403);
    expect((await call(ids.recipient, `/api/reports/${ids.report}`, 'DELETE')).status).toBe(403);
    expect((await call(ids.recipient, '/api/reports', 'POST', { name: `Denied-${suffix}`, type: 'TABULAR', objectName: 'Lead', columns: ['id'], folderId: ids.child })).status).toBe(403);
    expect((await call(ids.owner, `/api/report-folders/${ids.root}/shares/${shareId}`, 'DELETE')).status).toBe(200);
    expect((await call(ids.recipient, `/api/reports/${ids.report}`)).status).toBe(403);
    expect((await call(ids.recipient, `/api/reports/${ids.report}/execute`, 'POST', {})).status).toBe(403);
    expect((await call(ids.recipient, `/api/reports/${ids.report}/export?format=csv`)).status).toBe(403);
    const audit = await prisma.auditLog.findMany({ where: { tenantId: ids.tenantA, objectType: 'ReportFolder', objectId: ids.root } });
    expect(audit.map((item) => item.action)).toEqual(expect.arrayContaining(['SHARE', 'UPDATE_SHARE', 'UNSHARE']));
  });

  it('preserves individually shared reports and public folders', async () => {
    await prisma.reportShare.create({ data: {
      tenantId: ids.tenantA, reportId: ids.report, userId: ids.outsider, accessLevel: 'VIEWER', createdBy: ids.owner,
    } });
    expect((await call(ids.outsider, `/api/reports/${ids.report}`)).status).toBe(200);
    const publicFolder = await prisma.reportFolder.create({ data: {
      tenantId: ids.tenantA, name: `Public-${suffix}`, createdBy: ids.owner, visibility: 'PUBLIC', isShared: true,
    } });
    const publicReport = await prisma.report.create({ data: {
      tenantId: ids.tenantA, folderId: publicFolder.id, createdBy: ids.owner, name: `Public report-${suffix}`, type: 'TABULAR', objectName: 'Lead', columns: ['id'],
    } });
    expect((await call(ids.outsider, `/api/reports/${publicReport.id}`)).status).toBe(200);
  });

  it('keeps only the highest concurrent grant for a principal', async () => {
    const requests = ['VIEW', 'MANAGE', 'EDIT'].map((accessLevel) => call(ids.owner, `/api/report-folders/${ids.root}/shares`, 'POST', {
      principalType: 'USER', principalIds: [ids.outsider], accessLevel,
    }));
    const responses = await Promise.all(requests);
    expect(responses.map((response) => response.status)).toEqual([201, 201, 201]);
    const shares = await prisma.reportFolderShare.findMany({ where: { folderId: ids.root, principalType: 'USER', principalId: ids.outsider } });
    expect(shares).toHaveLength(1);
    expect(shares[0].accessLevel).toBe('MANAGE');
  });
});

import { Router, Response, NextFunction } from 'express';
import { prisma } from '@dct-crm/db';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { authenticate, AuthRequest } from '../middleware/auth';
import { loadEffectivePermissions } from '../middleware/permissions';
import { authorize } from '../middleware/authorization';
import { sendApiError } from '../middleware/errorResponse';
import { hasFolderAccess, higherFolderAccess, loadFolderAccess, type FolderAccess } from '../reports/folder-access';

export const reportFolderSharingRouter = Router();
export const reportPrincipalRouter = Router();
const manageReports = [authenticate, loadEffectivePermissions, authorize('Report', 'edit')];

class SharingError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function handle(handler: (req: AuthRequest, res: Response) => Promise<void>) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    void handler(req, res).catch((error: unknown) => {
      if (error instanceof SharingError) {
        const code = error.status === 400 ? 'INVALID_SHARING_REQUEST'
          : error.status === 403 ? 'SHARING_FORBIDDEN'
            : error.status === 404 ? 'SHARING_NOT_FOUND' : 'SHARING_UNAVAILABLE';
        sendApiError(req, res, { status: error.status, code, message: error.message });
      } else {
        next(error);
      }
    });
  };
}

async function requireManager(req: AuthRequest, db: Prisma.TransactionClient = prisma, folderId = req.params.id) {
  const folder = await db.reportFolder.findFirst({
    where: { id: folderId, tenantId: req.tenantId!, deletedAt: null },
    select: { id: true, tenantId: true, createdBy: true },
  });
  if (!folder) throw new SharingError(404, 'Folder not found');
  if (!hasFolderAccess((await loadFolderAccess(req, db)).get(folder.id), 'MANAGE')) {
    throw new SharingError(403, 'You do not have permission to manage this folder');
  }
  return folder;
}

async function mutate<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prisma.$transaction(fn, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034' && attempt < 2) continue;
      throw error;
    }
  }
}

const principalType = z.enum(['USER', 'ROLE', 'ROLE_SUBORDINATES']);
const accessLevel = z.enum(['VIEW', 'EDIT', 'MANAGE']);
const bulkSchema = z.object({
  principalType,
  principalIds: z.array(z.string().trim().min(1)).min(1).max(50),
  accessLevel,
});
const patchSchema = z.object({ accessLevel });

async function addShares(req: AuthRequest, input: z.infer<typeof bulkSchema>) {
  return mutate(async (tx) => {
    const folder = await requireManager(req, tx);
    const ids = [...new Set(input.principalIds)];
    const targets = input.principalType === 'USER'
      ? await tx.user.findMany({ where: { tenantId: folder.tenantId, id: { in: ids }, isActive: true }, select: { id: true } })
      : await tx.role.findMany({ where: { tenantId: folder.tenantId, id: { in: ids } }, select: { id: true } });
    if (targets.length !== ids.length) throw new SharingError(400, 'One or more selected principals are invalid');
    const results = [];
    for (const id of ids) {
      const key = { folderId: folder.id, principalType: input.principalType, principalId: id };
      const existing = await tx.reportFolderShare.findUnique({ where: { folderId_principalType_principalId: key } });
      const currentLevel = existing ? accessLevel.parse(existing.accessLevel) : null;
      const nextLevel = higherFolderAccess(currentLevel, input.accessLevel);
      const share = await tx.reportFolderShare.upsert({
        where: { folderId_principalType_principalId: key },
        create: {
          ...key, tenantId: folder.tenantId, createdBy: req.user!.id, accessLevel: nextLevel,
          userId: input.principalType === 'USER' ? id : null,
          roleId: input.principalType === 'USER' ? null : id,
        },
        update: { accessLevel: nextLevel },
      });
      await tx.auditLog.create({ data: {
        tenantId: folder.tenantId, userId: req.user!.id, impersonatedById: req.user!.impersonatedBy,
        action: existing ? 'UPDATE_SHARE' : 'SHARE', objectType: 'ReportFolder', objectId: folder.id,
        oldValues: existing ? { principalType: existing.principalType, principalId: existing.principalId, accessLevel: existing.accessLevel } : undefined,
        newValues: { principalType: input.principalType, principalId: id, accessLevel: nextLevel },
      } });
      results.push(share);
    }
    return results;
  });
}

reportFolderSharingRouter.get('/:id/shares', manageReports, handle(async (req, res) => {
  const folder = await requireManager(req);
  const hierarchy = await prisma.reportFolder.findMany({
    where: { tenantId: folder.tenantId, deletedAt: null },
    select: { id: true, parentId: true, name: true, createdBy: true, visibility: true, isShared: true },
  });
  const folderMap = new Map(hierarchy.map((item) => [item.id, item]));
  const path: typeof hierarchy = [];
  const visited = new Set<string>();
  let current = folderMap.get(folder.id);
  while (current) {
    if (visited.has(current.id)) throw new Error('Report folder hierarchy contains a cycle');
    visited.add(current.id);
    path.push(current);
    current = current.parentId ? folderMap.get(current.parentId) : undefined;
  }
  const ownerIds = [...new Set(path.map((item) => item.createdBy))];
  const [shares, admins] = await Promise.all([
    prisma.reportFolderShare.findMany({ where: { tenantId: folder.tenantId, folderId: { in: path.map((item) => item.id) } }, orderBy: { createdAt: 'asc' } }),
    prisma.user.findMany({
      where: { tenantId: folder.tenantId, OR: [{ id: { in: ownerIds } }, { isActive: true, OR: [{ isSuperAdmin: true }, { profile: { isAdmin: true } }] }] },
      select: { id: true, firstName: true, lastName: true, email: true, isSuperAdmin: true, profile: { select: { isAdmin: true } } },
    }),
  ]);
  const userIds = shares.filter((share) => share.principalType === 'USER').map((share) => share.principalId);
  const roleIds = shares.filter((share) => share.principalType === 'ROLE' || share.principalType === 'ROLE_SUBORDINATES').map((share) => share.principalId);
  const [users, roles] = await Promise.all([
    prisma.user.findMany({ where: { tenantId: folder.tenantId, id: { in: userIds } }, select: { id: true, firstName: true, lastName: true, email: true } }),
    prisma.role.findMany({ where: { tenantId: folder.tenantId, id: { in: roleIds } }, select: { id: true, name: true } }),
  ]);
  const userMap = new Map(users.map((user) => [user.id, user]));
  const roleMap = new Map(roles.map((role) => [role.id, role]));
  const protectedIds = new Set(admins.map((user) => user.id));
  const fixed = admins.map((user) => ({
    id: `protected-${user.id}`, principalType: 'USER', principalId: user.id, accessLevel: 'MANAGE',
    name: `${user.firstName} ${user.lastName}`.trim() || user.email, email: user.email,
    protected: true, reason: user.id === folder.createdBy ? 'Owner' : user.isSuperAdmin || user.profile?.isAdmin ? 'Admin' : `Owner of ${path.find((item) => item.createdBy === user.id)?.name || 'parent folder'}`,
  }));
  const publicEntries = path.filter((item) => item.isShared || item.visibility === 'PUBLIC').map((item) => ({
    id: `public-${item.id}`, principalType: 'PUBLIC', principalId: item.id, accessLevel: 'VIEW',
    name: 'All users', protected: true, reason: item.id === folder.id ? 'Public folder' : `Inherited from ${item.name}`,
  }));
  const entries = shares.filter((share) => share.principalType !== 'USER' || !protectedIds.has(share.principalId)).map((share) => {
    const user = userMap.get(share.principalId);
    const role = roleMap.get(share.principalId);
    return {
      id: share.id, principalType: share.principalType, principalId: share.principalId, accessLevel: share.accessLevel,
      name: user ? `${user.firstName} ${user.lastName}`.trim() || user.email : role?.name || 'Unavailable principal',
      email: user?.email, protected: share.folderId !== folder.id,
      reason: share.folderId === folder.id ? undefined : `Inherited from ${folderMap.get(share.folderId)?.name || 'parent folder'}`,
    };
  });
  res.json({ success: true, data: [...fixed, ...publicEntries, ...entries] });
}));

reportFolderSharingRouter.post('/:id/shares', manageReports, handle(async (req, res) => {
  const parsed = bulkSchema.safeParse(req.body);
  if (!parsed.success) throw new SharingError(400, 'Invalid sharing request');
  const shares = await addShares(req, parsed.data);
  res.status(201).json({ success: true, data: shares });
}));

reportFolderSharingRouter.post('/:id/share', manageReports, handle(async (req, res) => {
  const userId = typeof req.body.userId === 'string' ? req.body.userId : undefined;
  const roleId = typeof req.body.roleId === 'string' ? req.body.roleId : undefined;
  if (Boolean(userId) === Boolean(roleId)) throw new SharingError(400, 'A valid userId or roleId is required');
  const shares = await addShares(req, {
    principalType: userId ? 'USER' : 'ROLE',
    principalIds: [userId || roleId!],
    accessLevel: req.body.accessLevel === 'EDITOR' ? 'EDIT' : 'VIEW',
  });
  const share = shares[0];
  res.status(201).json({ success: true, data: { ...share, accessLevel: share.accessLevel === 'EDIT' ? 'EDITOR' : share.accessLevel === 'VIEW' ? 'VIEWER' : share.accessLevel } });
}));

async function changeShare(req: AuthRequest, level: FolderAccess | null) {
  return mutate(async (tx) => {
    const folder = await requireManager(req, tx);
    const share = await tx.reportFolderShare.findFirst({ where: { id: req.params.shareId, folderId: folder.id, tenantId: folder.tenantId } });
    if (!share) throw new SharingError(404, 'Share not found');
    if (share.principalType === 'USER') {
      const user = await tx.user.findFirst({ where: { id: share.principalId, tenantId: folder.tenantId }, select: { isSuperAdmin: true, profile: { select: { isAdmin: true } } } });
      if (share.principalId === folder.createdBy || user?.isSuperAdmin || user?.profile?.isAdmin) {
        throw new SharingError(403, 'Owner and administrator access cannot be changed');
      }
    }
    if (level) {
      await tx.reportFolderShare.update({ where: { id: share.id }, data: { accessLevel: level } });
    } else {
      await tx.reportFolderShare.delete({ where: { id: share.id } });
    }
    await tx.auditLog.create({ data: {
      tenantId: folder.tenantId, userId: req.user!.id, impersonatedById: req.user!.impersonatedBy,
      action: level ? 'UPDATE_SHARE' : 'UNSHARE', objectType: 'ReportFolder', objectId: folder.id,
      oldValues: { principalType: share.principalType, principalId: share.principalId, accessLevel: share.accessLevel },
      newValues: level ? { principalType: share.principalType, principalId: share.principalId, accessLevel: level } : undefined,
    } });
  });
}

reportFolderSharingRouter.patch('/:id/shares/:shareId', manageReports, handle(async (req, res) => {
  const parsed = patchSchema.safeParse(req.body);
  if (!parsed.success) throw new SharingError(400, 'Invalid access level');
  await changeShare(req, parsed.data.accessLevel);
  res.json({ success: true, data: null });
}));

reportFolderSharingRouter.delete(['/:id/shares/:shareId', '/:id/share/:shareId'], manageReports, handle(async (req, res) => {
  await changeShare(req, null);
  res.json({ success: true, data: null });
}));

reportPrincipalRouter.get('/search', manageReports, handle(async (req, res) => {
  const type = req.query.type;
  const folderId = typeof req.query.folderId === 'string' ? req.query.folderId : '';
  const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  if (!folderId || (type !== 'USER' && type !== 'ROLE' && type !== 'GROUP')) throw new SharingError(400, 'Invalid principal search');
  await requireManager(req, prisma, folderId);
  if (type === 'GROUP') throw new SharingError(501, 'Public groups are not available');
  if (type === 'USER') {
    const users = await prisma.user.findMany({
      where: { tenantId: req.tenantId!, isActive: true, OR: [{ firstName: { contains: query, mode: 'insensitive' } }, { lastName: { contains: query, mode: 'insensitive' } }, { email: { contains: query, mode: 'insensitive' } }] },
      select: { id: true, firstName: true, lastName: true, email: true }, take: 25, orderBy: { firstName: 'asc' },
    });
    res.json({ success: true, data: users.map((user) => ({ id: user.id, name: `${user.firstName} ${user.lastName}`.trim() || user.email, email: user.email })) });
  } else {
    const roles = await prisma.role.findMany({ where: { tenantId: req.tenantId!, name: { contains: query, mode: 'insensitive' } }, select: { id: true, name: true }, take: 25, orderBy: { name: 'asc' } });
    res.json({ success: true, data: roles });
  }
}));

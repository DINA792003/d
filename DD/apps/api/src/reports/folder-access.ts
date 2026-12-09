import { prisma } from '@dct-crm/db';
import type { Prisma } from '@prisma/client';
import type { AuthRequest } from '../middleware/auth';

export type FolderAccess = 'VIEW' | 'EDIT' | 'MANAGE';
export type FolderPrincipal = 'USER' | 'ROLE' | 'ROLE_SUBORDINATES';

const rank: Record<FolderAccess, number> = { VIEW: 1, EDIT: 2, MANAGE: 3 };

export function hasFolderAccess(actual: FolderAccess | null | undefined, required: FolderAccess) {
  return actual != null && rank[actual] >= rank[required];
}

export function higherFolderAccess(left: FolderAccess | null, right: FolderAccess): FolderAccess {
  return left && rank[left] >= rank[right] ? left : right;
}

type Folder = {
  id: string;
  parentId: string | null;
  createdBy: string;
  visibility: string;
  isShared: boolean;
};
type Share = { folderId: string; principalType: string; principalId: string; accessLevel: string };
type Role = { id: string; parentRoleId: string | null };

export function resolveFolderAccess(input: {
  userId: string;
  isAdmin: boolean;
  roleIds: string[];
  roles: Role[];
  folders: Folder[];
  shares: Share[];
}): Map<string, FolderAccess> {
  const roles = new Map(input.roles.map((role) => [role.id, role]));
  const directRoles = new Set(input.roleIds.filter((id) => roles.has(id)));
  const ancestorRoles = new Set(directRoles);
  for (const roleId of directRoles) {
    const visited = new Set<string>();
    let current: string | null = roleId;
    while (current && roles.has(current)) {
      if (visited.has(current)) throw new Error('Role hierarchy contains a cycle');
      visited.add(current);
      ancestorRoles.add(current);
      current = roles.get(current)?.parentRoleId ?? null;
    }
  }

  const grants = new Map<string, FolderAccess>();
  for (const share of input.shares) {
    if (share.accessLevel !== 'VIEW' && share.accessLevel !== 'EDIT' && share.accessLevel !== 'MANAGE') continue;
    const matches =
      (share.principalType === 'USER' && share.principalId === input.userId) ||
      (share.principalType === 'ROLE' && directRoles.has(share.principalId)) ||
      (share.principalType === 'ROLE_SUBORDINATES' && ancestorRoles.has(share.principalId));
    if (matches) grants.set(share.folderId, higherFolderAccess(grants.get(share.folderId) ?? null, share.accessLevel));
  }

  const folders = new Map(input.folders.map((folder) => [folder.id, folder]));
  const result = new Map<string, FolderAccess>();
  const resolving = new Set<string>();
  const resolve = (id: string): FolderAccess | null => {
    if (result.has(id)) return result.get(id)!;
    const folder = folders.get(id);
    if (!folder) return null;
    if (resolving.has(id)) throw new Error('Report folder hierarchy contains a cycle');
    resolving.add(id);
    let access: FolderAccess | null = input.isAdmin || folder.createdBy === input.userId ? 'MANAGE' : null;
    if (folder.isShared || folder.visibility === 'PUBLIC') access = higherFolderAccess(access, 'VIEW');
    const grant = grants.get(id);
    if (grant) access = higherFolderAccess(access, grant);
    const inherited = folder.parentId ? resolve(folder.parentId) : null;
    if (inherited) access = higherFolderAccess(access, inherited);
    resolving.delete(id);
    if (access) result.set(id, access);
    return access;
  };
  for (const folder of input.folders) resolve(folder.id);
  return result;
}

export async function loadFolderAccess(req: AuthRequest, db: Prisma.TransactionClient = prisma) {
  const tenantId = req.tenantId!;
  const userId = req.user!.id;
  const [folders, shares, roles, assignedRoles, user] = await Promise.all([
    db.reportFolder.findMany({
      where: { tenantId, deletedAt: null },
      select: { id: true, parentId: true, createdBy: true, visibility: true, isShared: true },
    }),
    db.reportFolderShare.findMany({
      where: { tenantId },
      select: { folderId: true, principalType: true, principalId: true, accessLevel: true },
    }),
    db.role.findMany({ where: { tenantId }, select: { id: true, parentRoleId: true } }),
    db.userRole.findMany({ where: { userId, role: { tenantId } }, select: { roleId: true } }),
    db.user.findFirst({ where: { id: userId, tenantId }, select: { role: { select: { id: true, tenantId: true } } } }),
  ]);
  return resolveFolderAccess({
    userId,
    isAdmin: Boolean(req.user!.isSuperAdmin || req.user!.isAdmin),
    roleIds: [...assignedRoles.map((role) => role.roleId), ...(user?.role?.tenantId === tenantId ? [user.role.id] : [])],
    roles,
    folders,
    shares,
  });
}

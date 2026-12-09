import { Router, Response } from 'express';
import { prisma } from '@dct-crm/db';
import { z } from 'zod';
import { authenticate, AuthRequest } from '../middleware/auth';
import { requirePermission } from '../middleware/permissions';
import { CRM_HIDDEN_SIDEBAR_OBJECT_NAMES, CRM_SIDEBAR_ITEMS, CRM_SIDEBAR_OBJECT_NAMES } from '@dct-crm/shared';
import { EffectivePermissionService } from '../services/effectivePermissions';

export type ProfileSecurityObjectPermission = {
  objectId: string;
  canCreate: boolean;
  canRead: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  viewAll: boolean;
  modifyAll: boolean;
};

export function reconcilePermissionIdsForObjectPermissions(
  objectPermissions: ProfileSecurityObjectPermission[] = [],
  permissionIds: string[] = [],
  permissionCatalog: Array<{ id: string; name: string }> = [],
  objectNameMap: Record<string, string> = {},
): string[] {
  const removedNames = new Set<string>();
  const enabledNames = new Set<string>();

  for (const permission of objectPermissions) {
    const objectName = objectNameMap[permission.objectId];
    if (!objectName) continue;

    const normalizedName = objectName.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase();
    const actionMap = {
      canCreate: `${normalizedName}_CREATE`,
      canRead: `${normalizedName}_READ`,
      canUpdate: `${normalizedName}_UPDATE`,
      canDelete: `${normalizedName}_DELETE`,
      viewAll: `${normalizedName}_VIEW_ALL`,
      modifyAll: `${normalizedName}_MODIFY_ALL`,
    } as const;

    for (const [key, permissionName] of Object.entries(actionMap)) {
      const value = permission[key as keyof ProfileSecurityObjectPermission];
      if (value) enabledNames.add(permissionName);
      else removedNames.add(permissionName);
    }
  }

  const catalogById = new Map(permissionCatalog.map((permission) => [permission.id, permission.name]));
  const idByName = new Map(permissionCatalog.map((permission) => [permission.name, permission.id]));
  const reconciled = permissionIds.filter((id) => {
    const permissionName = catalogById.get(id);
    return !permissionName || !removedNames.has(permissionName);
  });
  const reconciledIds = new Set(reconciled);
  for (const permissionName of enabledNames) {
    const id = idByName.get(permissionName);
    if (id && !reconciledIds.has(id)) {
      reconciled.push(id);
      reconciledIds.add(id);
    }
  }
  return reconciled;
}

export function reconcileObjectPermissionsForPermissionIds(
  objectPermissions: ProfileSecurityObjectPermission[] = [],
  permissionIds: string[] = [],
  permissionCatalog: Array<{ id: string; name: string }> = [],
  objectNameMap: Record<string, string> = {},
): ProfileSecurityObjectPermission[] {
  const allowedNames = new Set<string>();
  const catalogById = new Map(permissionCatalog.map((permission) => [permission.id, permission.name]));

  for (const permissionId of permissionIds) {
    const permissionName = catalogById.get(permissionId);
    if (permissionName) allowedNames.add(permissionName);
  }

  return objectPermissions.map((permission) => {
    const objectName = objectNameMap[permission.objectId];
    if (!objectName) return permission;

    const normalizedName = objectName.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase();
    const actionMap = {
      canCreate: `${normalizedName}_CREATE`,
      canRead: `${normalizedName}_READ`,
      canUpdate: `${normalizedName}_UPDATE`,
      canDelete: `${normalizedName}_DELETE`,
      viewAll: `${normalizedName}_VIEW_ALL`,
      modifyAll: `${normalizedName}_MODIFY_ALL`,
    } as const;
    const catalogNames = new Set(permissionCatalog.map((item) => item.name));

    const next = { ...permission };
    for (const [key, permissionName] of Object.entries(actionMap)) {
      const value = permission[key as keyof ProfileSecurityObjectPermission];
      if (value && catalogNames.has(permissionName) && !allowedNames.has(permissionName)) {
        next[key as Exclude<keyof ProfileSecurityObjectPermission, 'objectId'>] = false;
      }
    }

    return next;
  });
}

const router = Router();
router.use(authenticate);

export function getSidebarItems(objects: Array<{ name: string; label: string; pluralLabel: string; isAvailableInNavigation: boolean }>) {
  const builtInObjectNames = new Set<string>(CRM_SIDEBAR_OBJECT_NAMES);
  const hiddenObjectNames = new Set<string>(CRM_HIDDEN_SIDEBAR_OBJECT_NAMES.map((name) => name.toLowerCase()));
  return [
    ...CRM_SIDEBAR_ITEMS,
    ...objects
      .filter((object) =>
        object.isAvailableInNavigation
        && !builtInObjectNames.has(object.name)
        && !hiddenObjectNames.has(object.name.toLowerCase()),
      )
      .map((object) => ({
        id: `object:${object.name}`,
        label: object.pluralLabel || object.label,
        href: `/objects/${encodeURIComponent(object.name)}`,
      })),
  ];
}

function getProfileScope(req: AuthRequest, profileId: string) {
  const tenantId = req.user!.isSuperAdmin && typeof req.query.tenantId === 'string'
    ? req.query.tenantId
    : req.tenantId!;
  return req.user!.isSuperAdmin && typeof req.query.tenantId === 'string'
    ? { id: profileId, tenantId }
    : { id: profileId, OR: [{ tenantId }, { isGlobal: true }] };
}

const updateSecuritySchema = z.object({
  objectPermissions: z.array(z.object({
    objectId: z.string(),
    canCreate: z.boolean(),
    canRead: z.boolean(),
    canUpdate: z.boolean(),
    canDelete: z.boolean(),
    viewAll: z.boolean(),
    modifyAll: z.boolean(),
  })).optional(),
  fieldPermissions: z.array(z.object({
    fieldId: z.string(),
    canRead: z.boolean(),
    canEdit: z.boolean(),
  })).optional(),
  recordAccess: z.record(z.enum(['OWN', 'TEAM', 'ALL'])).optional(),
  sidebarAccess: z.array(z.string()).optional(),
  permissionSetIds: z.array(z.string()).optional(),
  permissionIds: z.array(z.string()).optional(),
});

router.get('/:profileId/security', requirePermission('PROFILE_READ'), async (req: AuthRequest, res: Response) => {
  try {
    const profile = await prisma.profile.findFirst({
      where: getProfileScope(req, req.params.profileId),
      select: { id: true, name: true, description: true, isAdmin: true, leadStatusAccess: true, tenantId: true },
    });
    if (!profile) return res.status(404).json({ success: false, error: 'Profile not found' });

    const [objects, objectPermissions, fieldPermissions, permissions, permissionSets, profilePermissionSetAssignments] = await Promise.all([
      prisma.objectDefinition.findMany({
        where: { tenantId: profile.tenantId, isActive: true },
        select: { id: true, name: true, label: true, pluralLabel: true, isAvailableInNavigation: true, fields: { where: { isActive: true }, select: { id: true, name: true, label: true, fieldType: true }, orderBy: { displayOrder: 'asc' } } },
        orderBy: { label: 'asc' },
      }),
      prisma.profileObjectPermission.findMany({ where: { profileId: req.params.profileId, tenantId: profile.tenantId } }),
      prisma.profileFieldPermission.findMany({
        where: { profileId: req.params.profileId, tenantId: profile.tenantId, field: { tenantId: profile.tenantId, isActive: true } },
      }),
      prisma.userProfilePermission.findMany({ where: { profileId: req.params.profileId, permission: { isActive: true } }, include: { permission: true } }),
      prisma.newPermissionSet.findMany({
        where: { tenantId: profile.tenantId, isActive: true },
        select: { id: true, name: true, description: true },
        orderBy: { name: 'asc' },
      }),
      prisma.profilePermissionSetAssignment.findMany({
        where: { profileId: profile.id, permissionSet: { tenantId: profile.tenantId, isActive: true } },
        select: { permissionSetId: true },
      }),
    ]);

    const objectNameMap = Object.fromEntries(objects.map((objectDefinition) => [objectDefinition.id, objectDefinition.name]));
    const permissionCatalog = await prisma.permission.findMany({ where: { isActive: true }, select: { id: true, name: true } });
    const sanitizedObjectPermissions = reconcileObjectPermissionsForPermissionIds(
      objectPermissions,
      permissions.map((item) => item.permissionId),
      permissionCatalog,
      objectNameMap,
    );

    const storedAccess = profile.leadStatusAccess && typeof profile.leadStatusAccess === 'object' && !Array.isArray(profile.leadStatusAccess)
      ? profile.leadStatusAccess as Record<string, any>
      : {};
    const sidebarItems = getSidebarItems(objects);
    const availableSidebarItems = new Set<string>(sidebarItems.map(({ id }) => id));
    const sidebarAccess = Array.isArray(storedAccess.sidebarAccess)
      ? [...new Set(storedAccess.sidebarAccess.filter((item): item is string => typeof item === 'string' && availableSidebarItems.has(item)))]
      : null;
    if (sidebarAccess) {
      if (!sidebarAccess.includes('home')) sidebarAccess.push('home');
      if (profile.isAdmin && !sidebarAccess.includes('setup')) sidebarAccess.push('setup');
    }
    res.json({ success: true, data: {
      profile,
      objects,
      objectPermissions: sanitizedObjectPermissions.map((permission) =>
        objectNameMap[permission.objectId]?.toLowerCase() === 'lead'
          ? objectPermissions.find((item) => item.objectId === permission.objectId) ?? permission
          : permission,
      ),
      fieldPermissions,
      permissions: permissions.map((item) => item.permission),
      permissionSets,
      permissionSetIds: profilePermissionSetAssignments.map((item) => item.permissionSetId),
      recordAccess: storedAccess.recordAccess || {},
      sidebarAccess,
      sidebarItems,
    } });
  } catch (error) {
    console.error('Get profile security error:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch profile security' });
  }
});

router.put('/:profileId/security', requirePermission('PROFILE_PERMISSION_MANAGE'), async (req: AuthRequest, res: Response) => {
  try {
    const data = updateSecuritySchema.parse(req.body);
    const profile = await prisma.profile.findFirst({
      where: getProfileScope(req, req.params.profileId),
      select: { id: true, name: true, isAdmin: true, leadStatusAccess: true, tenantId: true },
    });
    if (!profile) return res.status(404).json({ success: false, error: 'Profile not found' });
    const tenantId = profile.tenantId;

    if (data.sidebarAccess !== undefined) {
      const navigationObjects = await prisma.objectDefinition.findMany({
        where: { tenantId, isActive: true, isAvailableInNavigation: true },
        select: { name: true, label: true, pluralLabel: true, isAvailableInNavigation: true },
      });
      const availableSidebarItems = new Set<string>(getSidebarItems(navigationObjects).map(({ id }) => id));
      if (new Set(data.sidebarAccess).size !== data.sidebarAccess.length) {
        return res.status(400).json({ success: false, error: 'Sidebar items cannot be duplicated' });
      }
      if (data.sidebarAccess.some((item) => !availableSidebarItems.has(item))) {
        return res.status(400).json({ success: false, error: 'One or more sidebar items are invalid' });
      }
      if (!data.sidebarAccess.includes('home')) {
        return res.status(400).json({ success: false, error: 'Home access must remain enabled for every profile' });
      }
      if (profile.isAdmin && !data.sidebarAccess.includes('setup')) {
        return res.status(400).json({ success: false, error: 'Setup access must remain enabled for administrator profiles' });
      }
    }

    if (data.objectPermissions?.length) {
      const objectIds = [...new Set(data.objectPermissions.map((item) => item.objectId))];
      const objectCount = await prisma.objectDefinition.count({ where: { id: { in: objectIds }, tenantId, isActive: true } });
      if (objectCount !== objectIds.length) return res.status(400).json({ success: false, error: 'One or more objects were not found in this tenant' });
    }

    if (data.fieldPermissions?.length) {
      const fieldIds = [...new Set(data.fieldPermissions.map((item) => item.fieldId))];
      const fieldCount = await prisma.fieldDefinition.count({ where: { id: { in: fieldIds }, tenantId, isActive: true } });
      if (fieldCount !== fieldIds.length) return res.status(400).json({ success: false, error: 'One or more fields were not found in this tenant' });
    }

    if (data.permissionIds?.length) {
      const permissionIds = [...new Set(data.permissionIds)];
      const permissionCount = await prisma.permission.count({ where: { id: { in: permissionIds }, isActive: true } });
      if (permissionCount !== permissionIds.length) return res.status(400).json({ success: false, error: 'One or more permissions are invalid or inactive' });
    }

    const permissionSetIds = data.permissionSetIds === undefined ? undefined : [...new Set(data.permissionSetIds)];
    if (permissionSetIds) {
      const validPermissionSetCount = await prisma.newPermissionSet.count({
        where: { id: { in: permissionSetIds }, tenantId, isActive: true },
      });
      if (validPermissionSetCount !== permissionSetIds.length) {
        return res.status(400).json({ success: false, error: 'One or more Permission Sets are invalid, inactive, or outside this company' });
      }
    }
    const previousPermissionSetIds = permissionSetIds
      ? (await prisma.profilePermissionSetAssignment.findMany({
          where: { profileId: profile.id },
          select: { permissionSetId: true },
        })).map((item) => item.permissionSetId)
      : undefined;

    const objectNameMap = data.objectPermissions?.length
      ? Object.fromEntries(
          (await prisma.objectDefinition.findMany({
            where: { id: { in: [...new Set(data.objectPermissions.map((item) => item.objectId))] }, tenantId, isActive: true },
            select: { id: true, name: true },
          })).map((objectDefinition) => [objectDefinition.id, objectDefinition.name]),
        )
      : {};

    const permissionCatalog = await prisma.permission.findMany({ where: { isActive: true }, select: { id: true, name: true } });
    const normalizedPermissionIds = data.objectPermissions?.length
      ? reconcilePermissionIdsForObjectPermissions(
          data.objectPermissions,
          data.permissionIds ?? [],
          permissionCatalog,
          objectNameMap,
        )
      : data.permissionIds ?? [];

    const normalizedObjectPermissions = data.objectPermissions?.length
      ? reconcileObjectPermissionsForPermissionIds(
          data.objectPermissions,
          normalizedPermissionIds,
          permissionCatalog,
          objectNameMap,
        )
      : data.objectPermissions ?? [];

    await prisma.$transaction(async (tx) => {
      if (data.objectPermissions) {
        await tx.profileObjectPermission.deleteMany({ where: { profileId: profile.id } });
        if (normalizedObjectPermissions.length) await tx.profileObjectPermission.createMany({ data: normalizedObjectPermissions.map((item) => ({ ...item, profileId: profile.id, tenantId })) });
      }
      if (data.fieldPermissions) {
        await tx.profileFieldPermission.deleteMany({
          where: { profileId: profile.id, tenantId, field: { tenantId, isActive: true } },
        });
        if (data.fieldPermissions.length) await tx.profileFieldPermission.createMany({ data: data.fieldPermissions.map((item) => ({ ...item, profileId: profile.id, tenantId })) });
      }
      if (data.permissionIds) {
        await tx.userProfilePermission.deleteMany({ where: { profileId: profile.id } });
        if (normalizedPermissionIds.length) await tx.userProfilePermission.createMany({ data: normalizedPermissionIds.map((permissionId) => ({ profileId: profile.id, permissionId })) });
      }
      if (permissionSetIds) {
        await tx.profilePermissionSetAssignment.deleteMany({ where: { profileId: profile.id } });
        if (permissionSetIds.length) {
          await tx.profilePermissionSetAssignment.createMany({
            data: permissionSetIds.map((permissionSetId) => ({ profileId: profile.id, permissionSetId })),
          });
        }
      }
      if (data.recordAccess !== undefined || data.sidebarAccess !== undefined) {
        const current = profile.leadStatusAccess && typeof profile.leadStatusAccess === 'object' && !Array.isArray(profile.leadStatusAccess) ? profile.leadStatusAccess as Record<string, any> : {};
        await tx.profile.update({
          where: { id: profile.id },
          data: {
            leadStatusAccess: {
              ...current,
              ...(data.recordAccess !== undefined ? { recordAccess: data.recordAccess } : {}),
              ...(data.sidebarAccess !== undefined ? { sidebarAccess: data.sidebarAccess } : {}),
            },
          },
        });
      }
    });

    if (data.objectPermissions || data.permissionIds || permissionSetIds) {
      const assignedUsers = await prisma.user.findMany({
        where: { profileId: profile.id, tenantId },
        select: { id: true },
      });
      EffectivePermissionService.invalidateUserPermissionsCache(assignedUsers.map((user) => user.id));
    }

    if (permissionSetIds) {
      await prisma.auditLog.create({
        data: {
          tenantId,
          userId: req.user!.id,
          action: 'UPDATE',
          objectType: 'ProfilePermissionSetAssignment',
          objectId: profile.id,
          oldValues: { permissionSetIds: previousPermissionSetIds },
          newValues: { permissionSetIds },
        },
      });
    }

    res.json({ success: true, message: 'Profile security updated' });
  } catch (error: any) {
    if (error instanceof z.ZodError) return res.status(400).json({ success: false, error: error.issues[0]?.message || 'Invalid security data' });
    console.error('Update profile security error:', error);
    res.status(500).json({ success: false, error: 'Failed to update profile security' });
  }
});

export default router;
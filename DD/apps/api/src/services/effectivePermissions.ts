import { prisma } from '@dct-crm/db';
import { normalizePermissionName } from '@dct-crm/shared';

export interface EffectivePermission {
  name: string;
  module: string;
  action: string;
  source: 'PROFILE' | 'PERMISSION_SET' | 'PERMISSION_SET_GROUP' | 'DIRECT' | 'ROLE';
  sourceName: string;
  expiresAt?: Date | null;
}

export interface EffectiveFieldPermission {
  fieldId: string;
  fieldName: string;
  canRead: boolean;
  canEdit: boolean;
  source: 'PROFILE' | 'PERMISSION_SET' | 'ROLE';
  sourceName: string;
}

export interface PermissionCheckResult {
  hasPermission: boolean;
  permissions: string[];
  effectivePermissions: EffectivePermission[];
}

const FULL_SYSTEM_ACCESS = 'FULL_SYSTEM_ACCESS';
const EFFECTIVE_PERMISSION_FIELDS = { name: true, module: true, action: true } as const;

type PermissionCacheBag = Map<string, { revision: number; permissions: Promise<EffectivePermission[]> }>;
type GlobalPermissionCacheEntry = {
  revision: number;
  expiresAt: number;
  permissions: Promise<EffectivePermission[]>;
};

export class EffectivePermissionService {
  /**
   * Request-scoped permission cache. Keyed by a per-request owner object
   * (e.g. Express `req.user`), so multiple permission checks for the same
   * subject collapse into a single computation without introducing any
   * cross-request staleness.
   */
  private static readonly requestCaches = new WeakMap<object, PermissionCacheBag>();
  private static readonly permissionCache = new Map<string, GlobalPermissionCacheEntry>();
  private static permissionCacheRevision = 0;
  private static readonly permissionCacheTtlMs = 60_000;
  private static telephonyPermissionWarningLogged = false;

  static getEffectivePermissionsCached(owner: object, userId: string): Promise<EffectivePermission[]> {
    let bag = this.requestCaches.get(owner);
    if (!bag) {
      bag = new Map();
      this.requestCaches.set(owner, bag);
    }
    let cached = bag.get(userId);
    if (!cached || cached.revision !== this.permissionCacheRevision) {
      cached = {
        revision: this.permissionCacheRevision,
        permissions: this.getCachedEffectivePermissions(userId),
      };
      bag.set(userId, cached);
    }
    return cached.permissions;
  }

  static invalidateUserPermissionsCache(userIds: string[]) {
    if (!userIds.length) return;
    this.permissionCacheRevision += 1;
    for (const userId of userIds) this.permissionCache.delete(userId);
  }

  private static getCachedEffectivePermissions(userId: string): Promise<EffectivePermission[]> {
    const now = Date.now();
    const cached = this.permissionCache.get(userId);
    if (cached && cached.revision === this.permissionCacheRevision && cached.expiresAt > now) {
      return cached.permissions;
    }

    const permissions = this.getEffectivePermissions(userId);
    const entry: GlobalPermissionCacheEntry = {
      revision: this.permissionCacheRevision,
      expiresAt: now + this.permissionCacheTtlMs,
      permissions,
    };
    this.permissionCache.set(userId, entry);
    void permissions.then((resolved) => {
      if (this.permissionCache.get(userId) !== entry) return;
      const nextExpiry = resolved.reduce<number | null>((earliest, permission) => {
        const expiry = permission.expiresAt?.getTime();
        return expiry && expiry > now && (earliest === null || expiry < earliest) ? expiry : earliest;
      }, null);
      entry.expiresAt = Math.min(now + this.permissionCacheTtlMs, nextExpiry ?? Number.POSITIVE_INFINITY);
    }).catch(() => {
      if (this.permissionCache.get(userId) === entry) this.permissionCache.delete(userId);
    });
    return permissions;
  }

  static async isTelephonyPermissionConfigured(): Promise<boolean> {
    try {
      const permission = await prisma.permission.findUnique({
        where: { name: 'TELEPHONY_CALL' },
        select: { id: true },
      });
      if (permission) return true;
      this.warnTelephonyPermissionUnavailable('public."Permission"."name" = TELEPHONY_CALL');
      return false;
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 'P2021' &&
        'meta' in error &&
        String((error.meta as { table?: unknown } | undefined)?.table || '').includes('Permission')
      ) {
        this.warnTelephonyPermissionUnavailable('public."Permission" table');
        return false;
      }
      throw error;
    }
  }

  private static warnTelephonyPermissionUnavailable(objectName: string) {
    if (this.telephonyPermissionWarningLogged) return;
    this.telephonyPermissionWarningLogged = true;
    console.warn(`Telephony permission is unavailable: ${objectName}. Run the TELEPHONY_AWS_FIX.md repair steps.`);
  }

  static hasPermissionIn(perms: EffectivePermission[], permissionName: string): boolean {
    const normalizedName = normalizePermissionName(permissionName);
    return perms.some((permission) => normalizePermissionName(permission.name) === normalizedName) ||
      perms.some((permission) => permission.name === FULL_SYSTEM_ACCESS);
  }

  static async getEffectivePermissions(userId: string): Promise<EffectivePermission[]> {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, profileId: true, tenantId: true, isActive: true, isSuperAdmin: true },
    });

    if (!user || !user.isActive) return [];

    if (user.isSuperAdmin) return this.applyTelephonyAgentOverride(userId, user.tenantId, await this.getAllSystemPermissions());

    const [profilePerms, permSetPerms, groupPerms, directPerms, rolePerms] = await Promise.all([
      this.getProfilePermissions(user.profileId, user.tenantId),
      this.getPermissionSetPermissions(userId, user.tenantId),
      this.getPermissionSetGroupPermissions(userId, user.tenantId),
      this.getDirectPermissions(userId),
      this.getRolePermissions(userId, user.tenantId, user.profileId),
    ]);

    const allPerms = [...profilePerms, ...permSetPerms, ...groupPerms, ...directPerms, ...rolePerms];

    const deduplicated = this.deduplicatePermissions(allPerms);

    if (deduplicated.some((p) => p.name === FULL_SYSTEM_ACCESS)) {
      return this.applyTelephonyAgentOverride(userId, user.tenantId, await this.getAllSystemPermissions());
    }
    return this.applyTelephonyAgentOverride(userId, user.tenantId, deduplicated);
  }

  static async canViewAll(userId: string, objectName: string): Promise<boolean> {
    const permissions = await this.getCachedEffectivePermissions(userId);
    const object = objectName.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase();
    return this.hasPermissionIn(permissions, `${object}_READ`) &&
      this.hasPermissionIn(permissions, `${object}_VIEW_ALL`);
  }

  static async canEditAll(userId: string, objectName: string): Promise<boolean> {
    const permissions = await this.getCachedEffectivePermissions(userId);
    const object = objectName.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase();
    return this.hasPermissionIn(permissions, `${object}_READ`) &&
      this.hasPermissionIn(permissions, `${object}_UPDATE`) &&
      this.hasPermissionIn(permissions, `${object}_EDIT_ALL`);
  }

  static async getLeadAllAccess(userId: string) {
    const permissions = await this.getCachedEffectivePermissions(userId);
    const hasRead = this.hasPermissionIn(permissions, 'LEAD_READ');
    const hasUpdate = this.hasPermissionIn(permissions, 'LEAD_UPDATE');
    const grantsBySource = new Map<string, { sourceName: string; canViewAll: true; canEditAll: boolean }>();
    for (const permission of permissions) {
      if (permission.name !== 'LEAD_VIEW_ALL' && permission.name !== 'LEAD_EDIT_ALL') continue;
      const grant = grantsBySource.get(permission.sourceName) ?? {
        sourceName: permission.sourceName,
        canViewAll: true as const,
        canEditAll: false,
      };
      grant.canEditAll ||= permission.name === 'LEAD_EDIT_ALL';
      grantsBySource.set(permission.sourceName, grant);
    }
    const viewGrants = Array.from(grantsBySource.values());
    return {
      viewAll: hasRead && viewGrants.length > 0,
      editAll: hasRead && hasUpdate && viewGrants.some((grant) => grant.canEditAll),
      sources: viewGrants,
    };
  }

  private static async applyTelephonyAgentOverride(userId: string, tenantId: string, permissions: EffectivePermission[]) {
    const override = await prisma.telephonyAgentPermission.findUnique({
      where: { tenantId_userId: { tenantId, userId } },
      select: { canUse: true },
    });
    if (override?.canUse !== false) return permissions;
    return permissions.filter((permission) => normalizePermissionName(permission.name) !== 'TELEPHONY_CALL');
  }

  static async getEffectiveFieldPermissions(userId: string, objectId: string): Promise<EffectiveFieldPermission[]> {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, profileId: true, tenantId: true, isActive: true, isSuperAdmin: true },
    });

    if (!user || !user.isActive) return [];

    if (user.isSuperAdmin) {
      const fields = await prisma.fieldDefinition.findMany({
        where: { tenantId: user.tenantId, objectId },
        select: { id: true, name: true },
      });

      return fields.map((field) => ({
        fieldId: field.id,
        fieldName: field.name,
        canRead: true,
        canEdit: true,
        source: 'PROFILE',
        sourceName: 'Full System Access',
      }));
    }

    const activeSets = { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] };
    const [profilePermissions, permissionSetAssignments, profilePermissionSetAssignments, roleAssignments] = await Promise.all([
      user.profileId
        ? prisma.profileFieldPermission.findMany({
            where: {
              profileId: user.profileId,
              tenantId: user.tenantId,
              field: { tenantId: user.tenantId, objectId },
            },
            include: { field: { select: { id: true, name: true } } },
          })
        : Promise.resolve([]),
      prisma.userPermissionAssignment.findMany({
        where: {
          userId,
          permissionSet: { tenantId: user.tenantId, isActive: true, ...activeSets },
        },
        include: {
          permissionSet: {
            include: {
              fieldPermissions: {
                where: { field: { tenantId: user.tenantId, objectId } },
                include: { field: { select: { id: true, name: true } } },
              },
            },
          },
        },
      }),
      user.profileId
        ? prisma.profilePermissionSetAssignment.findMany({
            where: {
              profileId: user.profileId,
              permissionSet: { tenantId: user.tenantId, isActive: true, ...activeSets },
            },
            include: {
              permissionSet: {
                include: {
                  fieldPermissions: {
                    where: { field: { tenantId: user.tenantId, objectId } },
                    include: { field: { select: { id: true, name: true } } },
                  },
                },
              },
            },
          })
        : Promise.resolve([]),
      prisma.userRole.findMany({
        where: { userId, role: { tenantId: user.tenantId } },
        include: {
          role: {
            include: {
              fieldPerms: {
                where: { field: { tenantId: user.tenantId, objectId } },
                include: { field: { select: { id: true, name: true } } },
              },
            },
          },
        },
      }),
    ]);

    const merged = new Map<string, EffectiveFieldPermission>();

    for (const permission of profilePermissions) {
      merged.set(permission.field.id, {
        fieldId: permission.field.id,
        fieldName: permission.field.name,
        canRead: permission.canRead,
        canEdit: permission.canEdit,
        source: 'PROFILE',
        sourceName: 'Profile',
      });
    }

    for (const assignment of permissionSetAssignments) {
      for (const permission of assignment.permissionSet.fieldPermissions) {
        const existing = merged.get(permission.field.id);
        const next: EffectiveFieldPermission = {
          fieldId: permission.field.id,
          fieldName: permission.field.name,
          canRead: (existing?.canRead ?? false) || permission.canRead,
          canEdit: (existing?.canEdit ?? false) || permission.canEdit,
          source: permission.canRead || permission.canEdit ? 'PERMISSION_SET' : existing?.source ?? 'PROFILE',
          sourceName: assignment.permissionSet.name,
        };
        merged.set(permission.field.id, next);
      }
    }

    for (const assignment of profilePermissionSetAssignments) {
      for (const permission of assignment.permissionSet.fieldPermissions) {
        const existing = merged.get(permission.field.id);
        const next: EffectiveFieldPermission = {
          fieldId: permission.field.id,
          fieldName: permission.field.name,
          canRead: (existing?.canRead ?? false) || permission.canRead,
          canEdit: (existing?.canEdit ?? false) || permission.canEdit,
          source: permission.canRead || permission.canEdit ? 'PERMISSION_SET' : existing?.source ?? 'PROFILE',
          sourceName: assignment.permissionSet.name,
        };
        merged.set(permission.field.id, next);
      }
    }

    for (const userRole of roleAssignments) {
      for (const permission of userRole.role.fieldPerms) {
        const existing = merged.get(permission.field.id);
        const next: EffectiveFieldPermission = {
          fieldId: permission.field.id,
          fieldName: permission.field.name,
          canRead: (existing?.canRead ?? false) || permission.canRead,
          canEdit: (existing?.canEdit ?? false) || permission.canEdit,
          source: existing?.source ?? 'ROLE',
          sourceName: existing?.sourceName ?? userRole.role.name,
        };
        merged.set(permission.field.id, next);
      }
    }

    return Array.from(merged.values()).sort((a, b) => a.fieldName.localeCompare(b.fieldName));
  }

  static async getProfilePermissions(profileId: string | null, tenantId?: string): Promise<EffectivePermission[]> {
    if (!profileId) return [];

    const [profilePerms, objectPerms, profilePermissionSets, assignedPermissionSets] = await Promise.all([
      prisma.userProfilePermission.findMany({
        where: {
          profileId,
          permission: { isActive: true },
          ...(tenantId ? { profile: { is: { OR: [{ tenantId }, { isGlobal: true }] } } } : {}),
        },
        include: { permission: { select: EFFECTIVE_PERMISSION_FIELDS } },
      }),
      prisma.profileObjectPermission.findMany({
        where: { profileId, ...(tenantId ? { tenantId, object: { isActive: true } } : {}) },
        include: { object: { select: { name: true } } },
      }),
      prisma.permissionSet.findMany({
        where: { profileId, ...(tenantId ? { tenantId } : {}) },
      }),
      prisma.profilePermissionSetAssignment.findMany({
        where: {
          profileId,
          permissionSet: {
            isActive: true,
            OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
            ...(tenantId ? { tenantId } : {}),
          },
        },
        include: {
          permissionSet: {
            select: {
              name: true,
              expiresAt: true,
              items: {
                where: { permission: { isActive: true } },
                select: { permission: { select: EFFECTIVE_PERMISSION_FIELDS } },
              },
              objectPermissions: {
                select: {
                  canCreate: true,
                  canRead: true,
                  canUpdate: true,
                  canDelete: true,
                  viewAll: true,
                  modifyAll: true,
                  object: { select: { name: true, isActive: true } },
                },
              },
            },
          },
        },
      }),
    ]);

    // The profile object setting supersedes duplicate legacy grants from that same profile.
    const leadObjectPermission = objectPerms.find((permission) => permission.object.name.toLowerCase() === 'lead');
    const namedPermissions = profilePerms.filter((pp) =>
      !leadObjectPermission || normalizePermissionName(pp.permission.name) !== 'LEAD_DELETE',
    ).map((pp) => ({
      name: pp.permission.name,
      module: pp.permission.module,
      action: pp.permission.action,
      source: 'PROFILE' as const,
      sourceName: 'Profile',
    }));

    const legacyPermissionSetPermissions = profilePermissionSets.flatMap((set) => {
      if (!set.objectName) return [];
      const flags = (set.permissions ?? {}) as Record<string, boolean>;
      const module = set.objectName.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase();
      return Object.entries({
        create: 'CREATE',
        read: 'READ',
        edit: 'UPDATE',
        delete: 'DELETE',
        viewAll: 'VIEW_ALL',
        modifyAll: 'MODIFY_ALL',
      })
        .filter(([key]) => flags[key] && !(leadObjectPermission && module === 'LEAD' && key === 'delete'))
        .map(([, action]) => ({
          name: `${module}_${action}`,
          module,
          action,
          source: 'PROFILE' as const,
          sourceName: set.name,
        }));
    });

    return [
      ...namedPermissions,
      ...this.objectPermissionsToEffective(objectPerms, 'PROFILE', 'Profile'),
      ...legacyPermissionSetPermissions,
      ...assignedPermissionSets.flatMap(({ permissionSet }) => [
        ...permissionSet.items.map(({ permission }) => ({
          name: permission.name,
          module: permission.module,
          action: permission.action,
          source: 'PERMISSION_SET' as const,
          sourceName: permissionSet.name,
          expiresAt: permissionSet.expiresAt,
        })),
        ...this.objectPermissionsToEffective(
          permissionSet.objectPermissions.filter((item) => item.object.isActive),
          'PERMISSION_SET',
          permissionSet.name,
          permissionSet.expiresAt,
        ),
      ]),
    ];
  }

  static async getPermissionSetPermissions(userId: string, tenantId?: string): Promise<EffectivePermission[]> {
    const assignments = await prisma.userPermissionAssignment.findMany({
      where: {
        userId,
        permissionSet: {
          isActive: true,
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
          ...(tenantId ? { tenantId } : {}),
        },
      },
      select: {
        permissionSet: {
          select: {
            name: true,
            expiresAt: true,
            items: {
              where: { permission: { isActive: true } },
              select: { permission: { select: EFFECTIVE_PERMISSION_FIELDS } },
            },
            objectPermissions: {
              select: {
                canCreate: true,
                canRead: true,
                canUpdate: true,
                canDelete: true,
                viewAll: true,
                modifyAll: true,
                object: { select: { name: true, isActive: true } },
              },
            },
          },
        },
      },
    });

    const perms: EffectivePermission[] = [];
    for (const assignment of assignments) {
      for (const item of assignment.permissionSet.items) {
        perms.push({
          name: item.permission.name,
          module: item.permission.module,
          action: item.permission.action,
          source: 'PERMISSION_SET',
          sourceName: assignment.permissionSet.name,
          expiresAt: assignment.permissionSet.expiresAt,
        });
      }
    }
    for (const assignment of assignments) {
      perms.push(...this.objectPermissionsToEffective(
        assignment.permissionSet.objectPermissions.filter((item) => item.object.isActive),
        'PERMISSION_SET',
        assignment.permissionSet.name,
        assignment.permissionSet.expiresAt,
      ));
    }
    return perms;
  }

  static async getPermissionSetGroupPermissions(userId: string, tenantId?: string): Promise<EffectivePermission[]> {
    const assignments = await prisma.userPermissionSetGroup.findMany({
      where: { userId, group: { isActive: true, ...(tenantId ? { tenantId } : {}) } },
      select: {
        group: {
          select: {
            name: true,
            assignments: {
              select: {
                permissionSet: {
                  select: {
                    tenantId: true,
                    name: true,
                    isActive: true,
                    expiresAt: true,
                    items: {
                      where: { permission: { isActive: true } },
                      select: { permission: { select: EFFECTIVE_PERMISSION_FIELDS } },
                    },
                    objectPermissions: {
                      select: {
                        canCreate: true,
                        canRead: true,
                        canUpdate: true,
                        canDelete: true,
                        viewAll: true,
                        modifyAll: true,
                        object: { select: { name: true, isActive: true } },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    const perms: EffectivePermission[] = [];
    for (const assignment of assignments) {
      for (const groupItem of assignment.group.assignments) {
        if (
          !groupItem.permissionSet.isActive ||
          (groupItem.permissionSet.expiresAt && groupItem.permissionSet.expiresAt <= new Date()) ||
          (tenantId && groupItem.permissionSet.tenantId !== tenantId)
        ) continue;
        for (const item of groupItem.permissionSet.items) {
          perms.push({
            name: item.permission.name,
            module: item.permission.module,
            action: item.permission.action,
            source: 'PERMISSION_SET_GROUP',
            sourceName: assignment.group.name,
            expiresAt: groupItem.permissionSet.expiresAt,
          });
        }
        perms.push(...this.objectPermissionsToEffective(
          groupItem.permissionSet.objectPermissions.filter((item) => item.object.isActive),
          'PERMISSION_SET_GROUP',
          groupItem.permissionSet.name,
          groupItem.permissionSet.expiresAt,
        ));
      }
    }
    return perms;
  }

  private static objectPermissionsToEffective(
    objectPermissions: Array<{
      object: { name: string };
      canCreate: boolean;
      canRead: boolean;
      canUpdate: boolean;
      canDelete: boolean;
      viewAll: boolean;
      modifyAll: boolean;
      canViewAll?: boolean;
      canEditAll?: boolean;
    }>,
    source: 'PROFILE' | 'PERMISSION_SET' | 'PERMISSION_SET_GROUP',
    sourceName: string,
    expiresAt?: Date | null,
  ): EffectivePermission[] {
    const actionMap = [
      ['canCreate', 'CREATE'],
      ['canRead', 'READ'],
      ['canUpdate', 'UPDATE'],
      ['canDelete', 'DELETE'],
      ['viewAll', 'VIEW_ALL'],
      ['modifyAll', 'MODIFY_ALL'],
      ['canViewAll', 'VIEW_ALL'],
      ['canEditAll', 'EDIT_ALL'],
    ] as const;

    return objectPermissions.flatMap((permission) => {
      const module = permission.object.name.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase();
      return actionMap
        .filter(([key]) => permission[key])
        .map(([, action]) => ({ name: `${module}_${action}`, module, action, source, sourceName, expiresAt }));
    });
  }

  static async getRolePermissions(userId: string, tenantId?: string, profileId?: string | null): Promise<EffectivePermission[]> {
    const [userRoles, leadObjectPermission] = await Promise.all([
      prisma.userRole.findMany({
        where: { userId, ...(tenantId ? { role: { tenantId } } : {}) },
        include: {
          role: {
            include: {
              permissionSets: { include: { permissionSet: true } },
            },
          },
        },
      }),
      profileId && tenantId
        ? prisma.profileObjectPermission.findFirst({
          where: { profileId, tenantId, object: { name: { equals: 'Lead', mode: 'insensitive' }, isActive: true } },
          select: { id: true },
        })
        : Promise.resolve(null),
    ]);

    const actionMap = [
      ['create', 'CREATE'],
      ['read', 'READ'],
      ['edit', 'UPDATE'],
      ['delete', 'DELETE'],
      ['viewAll', 'VIEW_ALL'],
      ['modifyAll', 'MODIFY_ALL'],
    ] as const;

    const perms: EffectivePermission[] = [];
    for (const userRole of userRoles) {
      for (const link of userRole.role.permissionSets) {
        const set = link.permissionSet;
        if (!set || (tenantId && set.tenantId !== tenantId) || !set.objectName) continue;
        const flags = (set.permissions ?? {}) as Record<string, boolean>;
        const module = set.objectName === 'AuditLog' ? 'AUDIT' : set.objectName.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase();
        for (const [key, action] of actionMap) {
          if (leadObjectPermission && set.profileId === profileId && module === 'LEAD' && key === 'delete') continue;
          if (flags[key]) {
            perms.push({ name: `${module}_${action}`, module, action, source: 'ROLE', sourceName: userRole.role.name });
          }
        }
      }
    }
    return perms;
  }

  static async getDirectPermissions(userId: string): Promise<EffectivePermission[]> {
    const directPerms = await prisma.userDirectPermission.findMany({
      where: { userId, permission: { isActive: true } },
      include: { permission: { select: EFFECTIVE_PERMISSION_FIELDS } },
    });

    return directPerms.map((dp) => ({
      name: dp.permission.name,
      module: dp.permission.module,
      action: dp.permission.action,
      source: 'DIRECT',
      sourceName: 'Direct User Permission',
    }));
  }

  static deduplicatePermissions(perms: EffectivePermission[]): EffectivePermission[] {
    const seen = new Map<string, EffectivePermission>();
    const priority = { PROFILE: 0, PERMISSION_SET: 1, PERMISSION_SET_GROUP: 1, DIRECT: 2, ROLE: 0 };

    for (const perm of perms) {
      const existing = seen.get(perm.name);
      if (!existing || priority[perm.source] < priority[existing.source]) {
        seen.set(perm.name, perm);
      }
    }

    return Array.from(seen.values()).sort((a, b) => a.module.localeCompare(b.module) || a.action.localeCompare(b.action));
  }

  static async getAllSystemPermissions(): Promise<EffectivePermission[]> {
    const allPerms = await prisma.permission.findMany({
      where: { isActive: true },
      select: EFFECTIVE_PERMISSION_FIELDS,
    });
    return allPerms.map((p) => ({
      name: p.name,
      module: p.module,
      action: p.action,
      source: 'PROFILE' as const,
      sourceName: 'Full System Access',
    }));
  }

  static async hasPermission(userId: string, permissionName: string): Promise<boolean> {
    if (normalizePermissionName(permissionName) === 'TELEPHONY_CALL') {
      if (!(await this.isTelephonyPermissionConfigured())) return false;
      const user = await prisma.user.findUnique({ where: { id: userId }, select: { tenantId: true } });
      if (user) {
        const override = await prisma.telephonyAgentPermission.findUnique({
          where: { tenantId_userId: { tenantId: user.tenantId, userId } },
          select: { canUse: true },
        });
        if (override?.canUse === false) return false;
      }
    }
    const perms = await this.getEffectivePermissions(userId);
    return this.hasPermissionIn(perms, permissionName);
  }

  static async hasAnyPermission(userId: string, permissionNames: string[]): Promise<boolean> {
    const perms = await this.getEffectivePermissions(userId);
    if (perms.some((p) => p.name === FULL_SYSTEM_ACCESS)) return true;
    return permissionNames.some((name) => perms.some((p) => p.name === name));
  }

  static async requirePermission(userId: string, permissionName: string): Promise<{ allowed: boolean; error?: string }> {
    const has = await this.hasPermission(userId, permissionName);
    if (!has) {
      return { allowed: false, error: `Permission denied: ${permissionName} required` };
    }
    return { allowed: true };
  }

  static async getUserPermissionsSummary(userId: string) {
    const effective = await this.getEffectivePermissions(userId);
    const leadAllAccess = await this.getLeadAllAccess(userId);

    const byModule: Record<string, EffectivePermission[]> = {};
    for (const perm of effective) {
      if (!byModule[perm.module]) byModule[perm.module] = [];
      byModule[perm.module].push(perm);
    }

    return {
      permissions: effective,
      byModule,
      total: effective.length,
      hasFullAccess: effective.some((p) => p.name === FULL_SYSTEM_ACCESS),
      leadAllAccess,
    };
  }
}
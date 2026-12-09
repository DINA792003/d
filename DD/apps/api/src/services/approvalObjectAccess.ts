import { EffectivePermissionService } from './effectivePermissions';
import { getUserFieldPermissions, getUserObjectPermissions } from './metadata';
import type { AuthUserLike } from './recordAccess';
import type { ApprovalDataSource } from './approvalObjectRecords';

export async function getApprovalObjectAccess(
  user: AuthUserLike,
  tenantId: string,
  object: { id: string; name: string },
  source: ApprovalDataSource,
) {
  if (user.tenantId !== tenantId) return null;
  const permissions = user.isSuperAdmin
    ? null
    : await getUserObjectPermissions(tenantId, user.id, object.name, user);
  if (!user.isSuperAdmin) {
    const effective = await EffectivePermissionService.getEffectivePermissionsCached(user, user.id);
    if (!(permissions ? permissions.canRead || permissions.viewAll : effective.some((p) => p.name === 'FULL_SYSTEM_ACCESS'))
      || !EffectivePermissionService.hasPermissionIn(effective, `${source}_APPROVAL_REVIEW`)) return null;
  }
  const fields = await getUserFieldPermissions(tenantId, user.id, object.id);
  return {
    ownerIds: user.isSuperAdmin || !permissions || permissions.viewAll || permissions.modifyAll ? undefined : [user.id],
    hiddenFields: new Set(fields.filter((field) => !field.canRead).map((field) => field.fieldName)),
  };
}

export function getApprovalDataSource(value: string | null): ApprovalDataSource | null {
  if (value === 'MIS' || value === 'FINANCE') return value;
  if (value) throw new Error('Invalid approval object data source');
  return null;
}

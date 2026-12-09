export interface ObjectPermissionInput {
  canRead: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  viewAll: boolean;
  modifyAll: boolean;
  viewAllFields?: boolean;
}

export interface NormalizedObjectPermission extends ObjectPermissionInput {
  viewAllFields: boolean;
}

export interface FieldPermissionInput {
  canRead: boolean;
  canEdit: boolean;
  isRequired?: boolean;
  isSystem?: boolean;
  isFormula?: boolean;
  isFlsConfigurable?: boolean;
}

export interface NormalizedFieldPermission {
  canRead: boolean;
  canEdit: boolean;
}

export interface PermissionDependency {
  key: string;
  requires: string[];
  isHighRisk?: boolean;
}

export interface PermissionNormalizationResult<T> {
  value: T;
  changes: Array<{ field: string; from: boolean; to: boolean }>;
}

export function normalizeObjectPermission(
  input: ObjectPermissionInput,
): PermissionNormalizationResult<NormalizedObjectPermission> {
  let value: NormalizedObjectPermission = {
    canRead: !!input.canRead,
    canCreate: !!input.canCreate,
    canEdit: !!input.canEdit,
    canDelete: !!input.canDelete,
    viewAll: !!input.viewAll,
    modifyAll: !!input.modifyAll,
    viewAllFields: !!input.viewAllFields,
  };
  const changes: Array<{ field: string; from: boolean; to: boolean }> = [];

  const set = (field: keyof NormalizedObjectPermission, next: boolean) => {
    if (value[field] === next) return;
    changes.push({ field, from: value[field], to: next });
    value = { ...value, [field]: next };
  };

  if (!value.canRead) {
    set('canCreate', false);
    set('canEdit', false);
    set('canDelete', false);
    set('viewAll', false);
    set('modifyAll', false);
    set('viewAllFields', false);
  }
  if (!value.canEdit) set('canDelete', false);
  if (!value.canDelete || !value.viewAll) set('modifyAll', false);
  if (!value.canRead) set('viewAllFields', false);
  if (value.modifyAll) {
    set('canRead', true);
    set('canEdit', true);
    set('canDelete', true);
    set('viewAll', true);
  }

  return { value, changes };
}

export function normalizeFieldPermission(
  input: FieldPermissionInput,
): PermissionNormalizationResult<NormalizedFieldPermission> {
  let canRead = !!input.canRead;
  let canEdit = !!input.canEdit;
  const changes: Array<{ field: string; from: boolean; to: boolean }> = [];

  const isForcedRead = !!input.isRequired || !!input.isSystem;
  if (isForcedRead && !canRead) {
    changes.push({ field: 'canRead', from: false, to: true });
    canRead = true;
  }
  if (!canRead && canEdit) {
    changes.push({ field: 'canEdit', from: true, to: false });
    canEdit = false;
  }
  if (input.isFormula && canEdit) {
    changes.push({ field: 'canEdit', from: true, to: false });
    canEdit = false;
  }
  return { value: { canRead, canEdit }, changes };
}

export function normalizeSystemPermissions(
  selected: Iterable<string>,
  catalog: PermissionDependency[],
): PermissionNormalizationResult<string[]> {
  const selectedSet = new Set(selected);
  const byKey = new Map(catalog.map((permission) => [permission.key, permission]));
  const changes: Array<{ field: string; from: boolean; to: boolean }> = [];
  let changed = true;

  while (changed) {
    changed = false;
    for (const key of [...selectedSet]) {
      const permission = byKey.get(key);
      for (const required of permission?.requires ?? []) {
        if (!selectedSet.has(required)) {
          selectedSet.add(required);
          changes.push({ field: required, from: false, to: true });
          changed = true;
        }
      }
    }
  }

  return {
    value: catalog
      .map((permission) => permission.key)
      .filter((key) => selectedSet.has(key)),
    changes,
  };
}

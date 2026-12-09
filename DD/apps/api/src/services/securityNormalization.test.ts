import { describe, expect, it } from 'vitest';
import {
  normalizeFieldPermission,
  normalizeObjectPermission,
  normalizeSystemPermissions,
} from './securityNormalization';

describe('security permission normalization', () => {
  it('clears dependent object permissions when Read is removed', () => {
    const result = normalizeObjectPermission({
      canRead: false,
      canCreate: true,
      canEdit: true,
      canDelete: true,
      viewAll: true,
      modifyAll: true,
      viewAllFields: true,
    });

    expect(result.value).toEqual({
      canRead: false,
      canCreate: false,
      canEdit: false,
      canDelete: false,
      viewAll: false,
      modifyAll: false,
      viewAllFields: false,
    });
  });

  it('requires Read and Edit before Delete and View All before Modify All', () => {
    expect(normalizeObjectPermission({
      canRead: true,
      canCreate: false,
      canEdit: false,
      canDelete: true,
      viewAll: true,
      modifyAll: true,
    }).value).toEqual({
      canRead: true,
      canCreate: false,
      canEdit: false,
      canDelete: false,
      viewAll: true,
      modifyAll: false,
      viewAllFields: false,
    });
  });

  it('forces required and system fields to Read', () => {
    expect(normalizeFieldPermission({
      canRead: false,
      canEdit: false,
      isRequired: true,
      isSystem: true,
    }).value).toEqual({ canRead: true, canEdit: false });
  });

  it('removes Edit for formula fields and when Read is removed', () => {
    expect(normalizeFieldPermission({ canRead: true, canEdit: true, isFormula: true }).value)
      .toEqual({ canRead: true, canEdit: false });
    expect(normalizeFieldPermission({ canRead: false, canEdit: true }).value)
      .toEqual({ canRead: false, canEdit: false });
  });

  it('adds system permission dependencies transitively', () => {
    const result = normalizeSystemPermissions(
      ['MANAGE_USERS'],
      [
        { key: 'VIEW_SETUP', requires: [] },
        { key: 'MANAGE_USERS', requires: ['VIEW_SETUP'] },
        { key: 'MANAGE_PROFILES', requires: ['MANAGE_USERS'] },
      ],
    );

    expect(result.value).toEqual(['VIEW_SETUP', 'MANAGE_USERS']);
  });
});

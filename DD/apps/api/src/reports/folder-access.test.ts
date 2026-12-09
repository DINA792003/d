import { describe, expect, it } from 'vitest';
import { resolveFolderAccess } from './folder-access';

const folders = [
  { id: 'root', parentId: null, createdBy: 'owner', visibility: 'PRIVATE', isShared: false },
  { id: 'child', parentId: 'root', createdBy: 'other', visibility: 'PRIVATE', isShared: false },
  { id: 'private', parentId: null, createdBy: 'other', visibility: 'PRIVATE', isShared: false },
  { id: 'public', parentId: null, createdBy: 'other', visibility: 'PUBLIC', isShared: false },
];
const roles = [
  { id: 'manager', parentRoleId: null },
  { id: 'sales', parentRoleId: 'manager' },
  { id: 'other', parentRoleId: null },
];

describe('folder access resolution', () => {
  it('combines direct, role and inherited grants using the highest level', () => {
    const result = resolveFolderAccess({
      userId: 'user', isAdmin: false, roleIds: ['sales'], roles, folders,
      shares: [
        { folderId: 'root', principalType: 'ROLE_SUBORDINATES', principalId: 'manager', accessLevel: 'EDIT' },
        { folderId: 'child', principalType: 'USER', principalId: 'user', accessLevel: 'VIEW' },
        { folderId: 'child', principalType: 'ROLE', principalId: 'sales', accessLevel: 'MANAGE' },
      ],
    });
    expect(result.get('root')).toBe('EDIT');
    expect(result.get('child')).toBe('MANAGE');
    expect(result.get('public')).toBe('VIEW');
    expect(result.has('private')).toBe(false);
  });

  it('does not match ancestor roles for ordinary role shares or unrelated roles', () => {
    const result = resolveFolderAccess({
      userId: 'user', isAdmin: false, roleIds: ['sales'], roles, folders,
      shares: [
        { folderId: 'root', principalType: 'ROLE', principalId: 'manager', accessLevel: 'MANAGE' },
        { folderId: 'private', principalType: 'ROLE_SUBORDINATES', principalId: 'other', accessLevel: 'EDIT' },
      ],
    });
    expect(result.has('root')).toBe(false);
    expect(result.has('child')).toBe(false);
    expect(result.has('private')).toBe(false);
  });

  it('keeps owner and administrators at manage access', () => {
    expect(resolveFolderAccess({ userId: 'owner', isAdmin: false, roleIds: [], roles, folders, shares: [] }).get('child')).toBe('MANAGE');
    expect(resolveFolderAccess({ userId: 'admin', isAdmin: true, roleIds: [], roles, folders, shares: [] }).get('private')).toBe('MANAGE');
  });

  it('rejects cyclic hierarchies instead of granting ambiguous access', () => {
    const cyclicFolders = [{ ...folders[0], parentId: 'root' }];
    expect(() => resolveFolderAccess({ userId: 'user', isAdmin: false, roleIds: [], roles, folders: cyclicFolders, shares: [] })).toThrow(/cycle/);
    expect(() => resolveFolderAccess({ userId: 'user', isAdmin: false, roleIds: ['a'], roles: [{ id: 'a', parentRoleId: 'a' }], folders, shares: [] })).toThrow(/cycle/);
  });
});

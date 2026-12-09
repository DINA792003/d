import { Router, Response, NextFunction } from 'express';
import { prisma } from '@dct-crm/db';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { authenticate, AuthRequest } from '../middleware/auth';
import { authorize } from '../middleware/authorization';
import { resolveUserPhoneChange } from '../services/userPhone';
import {
  endAllUserSessions,
  liveOnlineUserIds,
  newSessionSecret,
  openUserSession,
  rejectManagedUserFields,
  REFRESH_TOKEN_TTL_MS,
} from '../services/userPresence';
import { getRecordScope } from '../services/recordAccess';
import { getRoleHierarchyUserIds } from '../services/metadata';
import { setBrowserSessionCookie, setParentSessionCookie, setRefreshTokenCookie } from '../services/sessionTokens';
import { setUserRRAvailabilityInTransaction } from '../services/salesforceUserRules';

const router = Router();

router.use(authenticate);

const authorizeUserDeletion = (req: AuthRequest, res: Response, next: NextFunction) => {
  if (req.user?.isAdmin || req.user?.isSuperAdmin) return next();
  return authorize('User', 'delete')(req, res, next);
};

export async function checkCapacityLimits(
  tenantId: string,
  newProfileId?: string | null,
  excludeUserId?: string,
  db: Prisma.TransactionClient = prisma,
): Promise<{ allowed: boolean; error?: string }> {
  const tenant = await db.tenant.findUnique({ where: { id: tenantId } });
  if (!tenant) return { allowed: true };

  let activeUserCount = await db.user.count({
    where: { tenantId, isActive: true, isSuperAdmin: false },
  });

  if (excludeUserId) {
    const existingUser = await db.user.findFirst({
      where: { id: excludeUserId, tenantId, isActive: true },
      select: { id: true },
    });
    if (existingUser) {
      activeUserCount -= 1;
    }
  }

  if (activeUserCount >= tenant.maxTotalUsers) {
    return { allowed: false, error: `Total user limit reached (${tenant.maxTotalUsers}/${tenant.maxTotalUsers}). Contact Super Admin to increase capacity.` };
  }

  if (newProfileId) {
    const profile = await db.profile.findUnique({ where: { id: newProfileId } });
    if (profile?.isAdmin) {
      let adminCount = await db.user.count({
        where: {
          tenantId,
          isActive: true,
          isSuperAdmin: false,
          profile: { isAdmin: true },
        },
      });

      const isCurrentAdmin = excludeUserId
        ? await db.user.findFirst({
            where: { id: excludeUserId, tenantId, profileId: newProfileId, isActive: true },
            select: { id: true },
          })
        : null;

      if (excludeUserId && isCurrentAdmin) {
        adminCount -= 1;
      }

      if (!isCurrentAdmin && adminCount >= tenant.maxAdminUsers) {
        return { allowed: false, error: `Admin user limit reached (${tenant.maxAdminUsers}/${tenant.maxAdminUsers}). Contact Super Admin to increase capacity.` };
      }
    }
  }

  return { allowed: true };
}

export const inviteUserSchema = z.object({
  email: z.string().email(),
  firstName: z.string().trim().min(1),
  lastName: z.string().trim().optional().default(''),
  phone: z.string({ required_error: 'Phone is required' }).trim().min(1, 'Phone is required'),
  roleIds: z.array(z.string()).optional().default([]),
  roleId: z.string().nullable().optional(),
  password: z.string().min(8).optional(),
  profileId: z.string().optional(),
});

export const updateUserSchema = z.object({
  email: z.string().trim().email('A valid email is required').transform((email) => email.toLowerCase()).optional(),
  firstName: z.string().trim().min(1, 'First name is required').optional(),
  lastName: z.string().trim().optional(),
  phone: z.string().optional(),
  avatar: z.string().optional(),
  profileId: z.string().nullable().optional(),
  roleId: z.string().nullable().optional(),
  roleIds: z.array(z.string()).optional(),
});

const resetPasswordSchema = z.object({ password: z.string().min(8) });

async function tenantCountry(tenantId: string) {
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { country: true } });
  return tenant?.country;
}

router.param('id', async (req: AuthRequest, res: Response, next, id: string) => {
  try {
    const scope = req.query.scope === 'team'
      ? { type: 'TEAM' as const, userIds: await getRoleHierarchyUserIds(req.tenantId!, req.user!.id) }
      : await getRecordScope(req.user!, 'User', 'USER');
    const allowedUserIds = scope.type === 'ALL'
      ? null
      : scope.type === 'OWNER'
        ? [scope.userId]
        : scope.userIds;
    if (allowedUserIds && !allowedUserIds.includes(id)) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }
    return next();
  } catch (error) {
    return next(error);
  }
});

router.get('/', authorize('User', 'read'), async (req: AuthRequest, res: Response) => {
  try {
    const { page = 1, limit = 20, isActive, search, sortBy = 'createdAt', sortOrder = 'desc' } = req.query;
    const skip = (Number(page) - 1) * Number(limit);

    const onlineIds = await liveOnlineUserIds(req.tenantId!);
    const scope = await getRecordScope(req.user!, 'User', 'USER');
    const where: any = { tenantId: req.tenantId! };
    if (scope.type === 'OWNER') where.id = { in: [scope.userId] };
    if (scope.type === 'TEAM') where.id = { in: scope.userIds };
    if (isActive !== undefined) where.isActive = isActive === 'true';
    if (req.query.online === 'true') {
      where.AND = [...(where.AND || []), { id: { in: onlineIds.length ? onlineIds : ['__none__'] } }];
    }
    if (search) {
      where.OR = [
        { firstName: { contains: search as string, mode: 'insensitive' } },
        { lastName: { contains: search as string, mode: 'insensitive' } },
        { email: { contains: search as string, mode: 'insensitive' } },
      ];
    }

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          phone: true,
          avatar: true,
          isActive: true,
          workMode: true,
          isLoggedIn: true,
          lastLoginAt: true,
          lastSeenAt: true,
          lastLogoutAt: true,
          createdAt: true,
          profileId: true,
          profile: { select: { id: true, name: true } },
          roles: {
            include: {
              role: { select: { id: true, name: true } },
            },
          },
          _count: { select: { followUps: true, activities: true } },
        },
        skip,
        take: Number(limit),
        orderBy: { [sortBy as string]: sortOrder },
      }),
      prisma.user.count({ where }),
    ]);

    const online = new Set(onlineIds);
    res.json({
      success: true,
      data: users.map((user) => ({ ...user, isLoggedIn: online.has(user.id) })),
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        totalPages: Math.ceil(total / Number(limit)),
      },
    });
  } catch (error) {
    console.error('Get users error:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch users' });
  }
});

router.get('/me/work-mode', async (req: AuthRequest, res: Response) => {
  try {
    const user = await prisma.user.findFirst({
      where: { id: req.user!.id, tenantId: req.tenantId! },
      select: { workMode: true },
    });
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });
    return res.json({ success: true, data: user });
  } catch (error) {
    console.error('Get WorkMode error:', error);
    return res.status(500).json({ success: false, error: 'Failed to fetch WorkMode' });
  }
});

router.get('/me', authorize('User', 'read'), async (req: AuthRequest, res: Response) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        phone: true,
        avatar: true,
        isActive: true,
        lastLoginAt: true,
        createdAt: true,
        tenant: { select: { id: true, name: true, slug: true, logo: true, settings: true } },
        roles: {
          include: {
            role: {
              include: {
                permissionSets: {
                  include: {
                    permissionSet: { select: { objectName: true, permissions: true } },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!user) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    res.json({ success: true, data: user });
  } catch (error) {
    console.error('Get current user error:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch user profile' });
  }
});

router.get('/:id', authorize('User', 'read'), async (req: AuthRequest, res: Response) => {
  try {
    const user = await prisma.user.findFirst({
      where: { id: req.params.id, tenantId: req.tenantId! },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        phone: true,
        avatar: true,
        isActive: true,
        workMode: true,
        lastLoginAt: true,
        createdAt: true,
        profileId: true,
        profile: { select: { id: true, name: true } },
        roles: {
          include: {
            role: { select: { id: true, name: true } },
          },
        },
        _count: { select: { followUps: true, activities: true, assignedLeads: true } },
      },
    });

    if (!user) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    res.json({ success: true, data: user });
  } catch (error) {
    console.error('Get user error:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch user' });
  }
});

router.put('/:id/work-mode', authorize('User', 'edit'), async (req: AuthRequest, res: Response) => {
  const parsed = z.object({ workMode: z.boolean() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, error: 'WorkMode must be true or false.' });
  try {
    const user = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${req.params.id} AND "tenantId" = ${req.tenantId!} FOR NO KEY UPDATE`;
      const current = await tx.user.findFirst({
        where: { id: req.params.id, tenantId: req.tenantId! },
        select: { id: true, workMode: true },
      });
      if (!current) return null;
      const actor = await tx.user.findFirst({
        where: { id: req.user!.id, tenantId: req.tenantId! },
        select: { firstName: true, lastName: true },
      });
      if (!actor) throw new Error('WorkMode actor not found');
      await setUserRRAvailabilityInTransaction(tx, {
        tenantId: req.tenantId!,
        userId: current.id,
        isAvailable: parsed.data.workMode,
        history: { userId: req.user!.id, userName: `${actor.firstName} ${actor.lastName}`.trim() },
      });
      await tx.auditLog.create({
        data: {
          tenantId: req.tenantId!, userId: req.user!.id, action: 'UPDATE', objectType: 'User', objectId: current.id,
          oldValues: { workMode: current.workMode }, newValues: { workMode: parsed.data.workMode },
        },
      });
      return { id: current.id, workMode: parsed.data.workMode };
    });
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });
    return res.json({ success: true, data: user });
  } catch (error) {
    console.error('Update WorkMode error:', error);
    return res.status(500).json({ success: false, error: 'Failed to update WorkMode' });
  }
});

router.post('/:id/impersonate', authorize('User', 'edit'), async (req: AuthRequest, res: Response) => {
  try {
    if (req.user?.impersonatedBy) {
      return res.status(403).json({ success: false, error: 'Cannot start another impersonation from this session' });
    }
    const administrator = await prisma.user.findFirst({
      where: { id: req.user!.id, tenantId: req.tenantId! },
      select: { isSuperAdmin: true, profile: { select: { isAdmin: true } } },
    });
    if (!administrator?.isSuperAdmin && !administrator?.profile?.isAdmin) {
      return res.status(403).json({ success: false, error: 'Only administrators can log in as another user' });
    }

    const target = await prisma.user.findFirst({
      where: { id: req.params.id, tenantId: req.tenantId!, isActive: true },
      select: { id: true, email: true, tenantId: true, isSuperAdmin: true, firstName: true, lastName: true },
    });
    if (!target) return res.status(404).json({ success: false, error: 'Active user not found' });
    if (target.id === req.user!.id) return res.status(400).json({ success: false, error: 'You are already logged in as this user' });
    if (target.isSuperAdmin && !administrator.isSuperAdmin) {
      return res.status(403).json({ success: false, error: 'Only a Super Admin can log in as another Super Admin' });
    }

    const sessionSecret = newSessionSecret();
    const refreshToken = newSessionSecret();
    const refreshTokenExpiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);
    await openUserSession({
      userId: target.id,
      tenantId: target.tenantId,
      sessionSecret,
      refreshTokenSecret: refreshToken,
      refreshTokenExpiresAt,
      impersonatedById: req.user!.impersonatedBy || req.user!.id,
      req,
      isImpersonation: false,
    });
    const { generateToken } = await import('../middleware/auth');
    const token = generateToken({
      ...target,
      impersonatedBy: req.user!.impersonatedBy || req.user!.id,
      sessionId: sessionSecret,
    });
    if (req.sessionSecret) setParentSessionCookie(res, req.sessionSecret);
    setBrowserSessionCookie(res, sessionSecret, refreshTokenExpiresAt);
    setRefreshTokenCookie(res, sessionSecret, refreshToken, refreshTokenExpiresAt);
    res.json({
      success: true,
      data: {
        id: target.id,
        name: `${target.firstName} ${target.lastName}`.trim(),
        email: target.email,
        token,
      },
    });
  } catch (error) {
    console.error('Impersonate user error:', error);
    res.status(500).json({ success: false, error: 'Failed to log in as user' });
  }
});

export async function createUserRecord(tenantId: string, actorId: string, input: unknown) {
    rejectManagedUserFields(input);
    const data = inviteUserSchema.parse(input);
    const phone = resolveUserPhoneChange({
      mode: 'create',
      incomingPhone: data.phone,
      country: await tenantCountry(tenantId),
    });
    if (!phone.ok || !phone.phone) return { status: 400 as const, error: phone.ok ? 'Phone is required' : phone.error };
    const email = data.email.trim().toLowerCase();

    if (data.profileId) {
      const profile = await prisma.profile.findFirst({
        where: { id: data.profileId, OR: [{ tenantId }, { isGlobal: true }] },
        select: { id: true },
      });
      if (!profile) return { status: 400 as const, error: 'Profile not found in this tenant' };
    }
    const roleIds = [...new Set([...(data.roleIds || []), ...(data.roleId ? [data.roleId] : [])])];
    if (roleIds.length > 0) {
      const roleCount = await prisma.role.count({ where: { id: { in: roleIds }, tenantId } });
      if (roleCount !== roleIds.length) return { status: 400 as const, error: 'One or more roles were not found in this tenant' };
    }

    const existingUser = await prisma.user.findFirst({
      where: { tenantId, email: { equals: email, mode: 'insensitive' } },
    });

    if (existingUser) {
      return { status: 409 as const, error: 'This email is already being used in this company.' };
    }

    const password = data.password || randomBytes(18).toString('base64url');
    const passwordHash = await bcrypt.hash(password, 12);

    const creation = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${tenantId} FOR NO KEY UPDATE`;
      const capacityCheck = await checkCapacityLimits(tenantId, data.profileId, undefined, tx);
      if (!capacityCheck.allowed) return { error: capacityCheck.error || 'User capacity limit reached.' };
      const user = await tx.user.create({
        data: {
          tenantId,
          email,
          firstName: data.firstName,
          lastName: data.lastName,
          phone: phone.phone,
          passwordHash,
          profileId: data.profileId || undefined,
          roleId: data.roleId || undefined,
          roles: {
            create: roleIds.map((roleId) => ({ roleId })),
          },
        },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          phone: true,
          isActive: true,
          createdAt: true,
          profileId: true,
          profile: { select: { id: true, name: true } },
          roles: {
            include: {
              role: { select: { id: true, name: true } },
            },
          },
        },
      });
      return { user };
    });

    if ('error' in creation) {
      await prisma.auditLog.create({
        data: {
          tenantId,
          userId: actorId,
          action: 'CREATE',
          objectType: 'User',
          objectId: 'blocked',
          newValues: { email, reason: 'capacity_limit', error: creation.error },
        },
      });
      return { status: 403 as const, error: creation.error };
    }
    const user = creation.user;

    await prisma.auditLog.create({
      data: {
        tenantId,
        userId: actorId,
        action: 'CREATE',
        objectType: 'User',
        objectId: user.id,
        newValues: { email, firstName: data.firstName, lastName: data.lastName },
      },
    });

    return { status: 201 as const, data: user };
}

router.post('/', authorize('User', 'create'), async (req: AuthRequest, res: Response) => {
  try {
    const result = await createUserRecord(req.tenantId!, req.user!.id, req.body);
    if (result.status !== 201) return res.status(result.status).json({ success: false, error: result.error });
    res.status(201).json({ success: true, data: result.data });
  } catch (error: any) {
    if (error.name === 'ZodError' || error.name === 'ManagedUserFieldError') {
      return res.status(400).json({ success: false, error: error.name === 'ZodError' ? error.errors[0].message : error.message });
    }
    if (
      error.code === 'P2002'
      && Array.isArray(error.meta?.target)
      && error.meta.target.includes('tenantId')
      && error.meta.target.includes('email')
    ) {
      return res.status(409).json({ success: false, error: 'This email is already being used in this company.' });
    }
    console.error('Create user error:', error);
    res.status(500).json({ success: false, error: 'Failed to create user' });
  }
});

export async function updateUserRecord(tenantId: string, actorId: string, id: string, input: unknown) {
    rejectManagedUserFields(input);
    const existingUser = await prisma.user.findFirst({
      where: { id, tenantId },
    });

    if (!existingUser) {
      return { status: 404 as const, error: 'User not found' };
    }

    const data = updateUserSchema.parse(input);
    if (data.email !== undefined && data.email !== existingUser.email.toLowerCase()) {
      const emailInUse = await prisma.user.findFirst({
        where: {
          tenantId,
          id: { not: id },
          email: { equals: data.email, mode: 'insensitive' },
        },
        select: { id: true },
      });
      if (emailInUse) {
        return { status: 409 as const, error: 'This email is already being used in this company.' };
      }
    }
    const phone = resolveUserPhoneChange({
      mode: 'update',
      existingPhone: existingUser.phone,
      incomingPhone: data.phone,
      country: await tenantCountry(tenantId),
    });
    if (!phone.ok) return { status: 400 as const, error: phone.error };

    if (data.profileId) {
      const profile = await prisma.profile.findFirst({
        where: { id: data.profileId, OR: [{ tenantId }, { isGlobal: true }] },
        select: { id: true },
      });
      if (!profile) return { status: 400 as const, error: 'Profile not found in this tenant' };
    }
    const roleIds = data.roleIds ?? (data.roleId ? [data.roleId] : undefined);
    if (roleIds) {
      const uniqueRoleIds = [...new Set(roleIds)];
      const roleCount = await prisma.role.count({ where: { id: { in: uniqueRoleIds }, tenantId } });
      if (roleCount !== uniqueRoleIds.length) return { status: 400 as const, error: 'One or more roles were not found in this tenant' };
    }

    if (data.profileId !== undefined && data.profileId !== existingUser.profileId) {
      const capacityCheck = await checkCapacityLimits(tenantId, data.profileId, id);
      if (!capacityCheck.allowed) {
        await prisma.auditLog.create({
          data: {
            tenantId,
            userId: actorId,
            action: 'UPDATE',
            objectType: 'User',
            objectId: id,
            newValues: { profileId: data.profileId, reason: 'capacity_limit', error: capacityCheck.error },
          },
        });
        return { status: 403 as const, error: capacityCheck.error || 'User capacity limit reached' };
      }
    }

    const userData = { ...data };
    delete userData.roleIds; // role assignments are handled via /api/roles endpoints, not the user update body
    if (phone.phone === undefined) delete userData.phone;
    else userData.phone = phone.phone;
    const user = await prisma.user.update({
      where: { id },
      data: userData,
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        phone: true,
        avatar: true,
        isActive: true,
        createdAt: true,
        profileId: true,
        profile: { select: { id: true, name: true } },
      },
    });

    if (data.email !== undefined && data.email !== existingUser.email.toLowerCase()) {
      await endAllUserSessions(existingUser.id, tenantId, 'REVOKED');
    }

    if (roleIds) {
      await prisma.$transaction(async (tx) => {
        await tx.userRole.deleteMany({ where: { userId: id } });
        if (roleIds.length > 0) {
          await tx.userRole.createMany({ data: [...new Set(roleIds)].map((roleId) => ({ userId: id, roleId })) });
        }
      });
    }

    await prisma.auditLog.create({
      data: {
        tenantId,
        userId: actorId,
        action: 'UPDATE',
        objectType: 'User',
        objectId: user.id,
        oldValues: existingUser,
        newValues: data,
      },
    });

    return { status: 200 as const, data: user };
}

router.put('/:id', authorize('User', 'edit'), async (req: AuthRequest, res: Response) => {
  try {
    const result = await updateUserRecord(req.tenantId!, req.user!.id, req.params.id, req.body);
    if (result.status !== 200) return res.status(result.status).json({ success: false, error: result.error });
    return res.json({ success: true, data: result.data });
  } catch (error: any) {
    if (error.name === 'ZodError' || error.name === 'ManagedUserFieldError') {
      return res.status(400).json({ success: false, error: error.name === 'ZodError' ? error.errors[0].message : error.message });
    }
    if (
      error.code === 'P2002'
      && Array.isArray(error.meta?.target)
      && error.meta.target.includes('tenantId')
      && error.meta.target.includes('email')
    ) {
      return res.status(409).json({ success: false, error: 'This email is already being used in this company.' });
    }
    console.error('Update user error:', error);
    res.status(500).json({ success: false, error: 'Failed to update user' });
  }
});

router.put('/:id/password', authorize('User', 'edit'), async (req: AuthRequest, res: Response) => {
  try {
    const data = resetPasswordSchema.parse(req.body);
    const existingUser = await prisma.user.findFirst({ where: { id: req.params.id, tenantId: req.tenantId! } });
    if (!existingUser) return res.status(404).json({ success: false, error: 'User not found' });

    await prisma.user.update({ where: { id: req.params.id }, data: { passwordHash: await bcrypt.hash(data.password, 12) } });
    await endAllUserSessions(existingUser.id, req.tenantId!, 'PASSWORD_CHANGED');
    await prisma.auditLog.create({
      data: { tenantId: req.tenantId!, userId: req.user!.id, action: 'UPDATE', objectType: 'User', objectId: existingUser.id, newValues: { passwordReset: true } },
    });
    res.json({ success: true, message: 'Password reset successfully' });
  } catch (error: any) {
    if (error.name === 'ZodError') return res.status(400).json({ success: false, error: error.errors[0].message });
    console.error('Reset password error:', error);
    res.status(500).json({ success: false, error: 'Failed to reset password' });
  }
});

router.put('/:id/deactivate', authorize('User', 'edit'), async (req: AuthRequest, res: Response) => {
  try {
    const existingUser = await prisma.user.findFirst({
      where: { id: req.params.id, tenantId: req.tenantId! },
    });

    if (!existingUser) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    if (req.params.id === req.user!.id) {
      return res.status(400).json({ success: false, error: 'Cannot deactivate your own account' });
    }

    const user = await prisma.user.update({
      where: { id: req.params.id },
      data: { isActive: false },
      select: { id: true, email: true, firstName: true, lastName: true, isActive: true },
    });
    await endAllUserSessions(user.id, req.tenantId!, 'USER_DEACTIVATED');

    await prisma.auditLog.create({
      data: {
        tenantId: req.tenantId!,
        userId: req.user!.id,
        action: 'STATUS_CHANGE',
        objectType: 'User',
        objectId: user.id,
        oldValues: { isActive: true },
        newValues: { isActive: false },
      },
    });

    res.json({ success: true, data: user });
  } catch (error) {
    console.error('Deactivate user error:', error);
    res.status(500).json({ success: false, error: 'Failed to deactivate user' });
  }
});

router.put('/:id/activate', authorize('User', 'edit'), async (req: AuthRequest, res: Response) => {
  try {
    const existingUser = await prisma.user.findFirst({
      where: { id: req.params.id, tenantId: req.tenantId! },
    });

    if (!existingUser) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    const user = await prisma.user.update({
      where: { id: req.params.id },
      data: { isActive: true },
      select: { id: true, email: true, firstName: true, lastName: true, isActive: true },
    });

    await prisma.auditLog.create({
      data: {
        tenantId: req.tenantId!,
        userId: req.user!.id,
        action: 'STATUS_CHANGE',
        objectType: 'User',
        objectId: user.id,
        oldValues: { isActive: false },
        newValues: { isActive: true },
      },
    });

    res.json({ success: true, data: user });
  } catch (error) {
    console.error('Activate user error:', error);
    res.status(500).json({ success: false, error: 'Failed to activate user' });
  }
});

router.put('/:id/roles', authorize('User', 'edit'), async (req: AuthRequest, res: Response) => {
  try {
    const roleIds: string[] | null = Array.isArray(req.body.roleIds)
      ? [...new Set((req.body.roleIds as unknown[]).filter((id): id is string => typeof id === 'string'))]
      : null;
    if (roleIds === null) return res.status(400).json({ success: false, error: 'roleIds must be an array' });

    const existingUser = await prisma.user.findFirst({
      where: { id: req.params.id, tenantId: req.tenantId! },
    });

    if (!existingUser) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    const roleCount = await prisma.role.count({ where: { id: { in: roleIds }, tenantId: req.tenantId! } });
    if (roleCount !== roleIds.length) return res.status(400).json({ success: false, error: 'One or more roles were not found in this tenant' });

    const primaryRoleId = existingUser.roleId && roleIds.includes(existingUser.roleId)
      ? existingUser.roleId
      : roleIds.length === 1 ? roleIds[0] : null;
    await prisma.$transaction(async (tx) => {
      await tx.userRole.deleteMany({ where: { userId: req.params.id } });
      if (roleIds.length > 0) {
        await tx.userRole.createMany({
          data: roleIds.map((roleId) => ({ userId: req.params.id, roleId })),
        });
      }
      await tx.user.update({
        where: { id: req.params.id },
        data: { roleId: primaryRoleId },
      });
    });

    const user = await prisma.user.findUnique({
      where: { id: req.params.id },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        profileId: true,
        profile: { select: { id: true, name: true } },
        roles: {
          include: {
            role: { select: { id: true, name: true } },
          },
        },
      },
    });

    await prisma.auditLog.create({
      data: {
        tenantId: req.tenantId!,
        userId: req.user!.id,
        action: 'UPDATE',
        objectType: 'User',
        objectId: req.params.id,
        newValues: { roleIds },
      },
    });

    res.json({ success: true, data: user });
  } catch (error) {
    console.error('Update user roles error:', error);
    res.status(500).json({ success: false, error: 'Failed to update user roles' });
  }
});

router.put('/:id/profile', authorize('User', 'edit'), async (req: AuthRequest, res: Response) => {
  try {
    const { profileId } = req.body;

    if (profileId !== undefined && profileId !== null && typeof profileId !== 'string') {
      return res.status(400).json({ success: false, error: 'profileId must be a string or null' });
    }

    const existingUser = await prisma.user.findFirst({
      where: { id: req.params.id, tenantId: req.tenantId! },
    });

    if (!existingUser) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    if (profileId) {
      const profile = await prisma.profile.findFirst({
        where: { id: profileId, OR: [{ tenantId: req.tenantId! }, { isGlobal: true }] },
        select: { id: true },
      });
      if (!profile) return res.status(400).json({ success: false, error: 'Profile not found in this tenant' });
    }

    if (profileId && profileId !== existingUser.profileId) {
      const capacityCheck = await checkCapacityLimits(req.tenantId!, profileId, req.params.id);
      if (!capacityCheck.allowed) {
        await prisma.auditLog.create({
          data: {
            tenantId: req.tenantId!,
            userId: req.user!.id,
            action: 'UPDATE',
            objectType: 'User',
            objectId: req.params.id,
            newValues: { profileId, reason: 'capacity_limit', error: capacityCheck.error },
          },
        });
        return res.status(403).json({ success: false, error: capacityCheck.error });
      }
    }

    const user = await prisma.user.update({
      where: { id: req.params.id },
      data: { profileId: profileId || null },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        profileId: true,
        profile: { select: { id: true, name: true } },
      },
    });

    await prisma.auditLog.create({
      data: {
        tenantId: req.tenantId!,
        userId: req.user!.id,
        action: 'UPDATE',
        objectType: 'User',
        objectId: user.id,
        oldValues: { profileId: existingUser.profileId },
        newValues: { profileId },
      },
    });

    res.json({ success: true, data: user });
  } catch (error) {
    console.error('Update user profile error:', error);
    res.status(500).json({ success: false, error: 'Failed to update user profile' });
  }
});

router.delete('/:id', authorizeUserDeletion, async (req: AuthRequest, res: Response) => {
  try {
    const existingUser = await prisma.user.findFirst({
      where: { id: req.params.id, tenantId: req.tenantId! },
    });

    if (!existingUser) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    if (req.params.id === req.user!.id) {
      return res.status(400).json({ success: false, error: 'Cannot delete your own account' });
    }

    await prisma.userRole.deleteMany({ where: { userId: req.params.id } });
    await prisma.user.delete({ where: { id: req.params.id } });

    await prisma.auditLog.create({
      data: {
        tenantId: req.tenantId!,
        userId: req.user!.id,
        action: 'DELETE',
        objectType: 'User',
        objectId: req.params.id,
        oldValues: existingUser,
      },
    });

    res.json({ success: true, message: 'User deleted successfully' });
  } catch (error) {
    console.error('Delete user error:', error);
    res.status(500).json({ success: false, error: 'Failed to delete user' });
  }
});

export { router as userRoutes };
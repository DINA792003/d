import { AsyncLocalStorage } from 'node:async_hooks';
import { prisma } from '@dct-crm/db';

export const impersonationStore = new AsyncLocalStorage<{
  impersonatedById: string;
  ipAddress?: string;
  userAgent?: string;
}>();

const globalStamp = globalThis as { __impersonationAuditStamp?: boolean };

export function installImpersonationAuditStamp() {
  const client = prisma as typeof prisma & {
    $use?: (middleware: (params: any, next: (params: any) => Promise<unknown>) => Promise<unknown>) => void;
  };
  if (globalStamp.__impersonationAuditStamp || typeof client.$use !== 'function') return;
  globalStamp.__impersonationAuditStamp = true;
  client.$use(async (params, next) => {
    const actor = impersonationStore.getStore();
    const stamp = (row: Record<string, unknown>) => ({
      ...row,
      impersonatedById: actor!.impersonatedById,
      ipAddress: actor!.ipAddress || row.ipAddress,
      userAgent: actor!.userAgent || row.userAgent,
    });
    if (actor && params.model === 'AuditLog' && params.action === 'create' && params.args?.data) {
      params.args.data = stamp(params.args.data);
    }
    if (actor && params.model === 'AuditLog' && params.action === 'createMany' && Array.isArray(params.args?.data)) {
      params.args.data = params.args.data.map(stamp);
    }
    return next(params);
  });
}

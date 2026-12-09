import { prisma } from '@dct-crm/db';
import { assignLeadToProjectRoundRobinInTransaction } from '../src/services/rrQueue';

const APPLY = process.argv.includes('--apply');
const LIMIT = Number(process.env.LIMIT || 0);

async function main() {
  const admin = await prisma.user.findFirst({ where: { email: 'admin@dctcrm.com' }, select: { id: true } });
  if (!admin) throw new Error('admin@dctcrm.com not found');
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const baseWhere = { ownerId: admin.id, createdAt: { gte: since }, projectId: { not: null }, NOT: { status: 'BOOKED' } };

  const total = await prisma.lead.count({ where: baseWhere });
  console.log(`Admin-owned leads matching: ${total}`);
  if (!APPLY) {
    console.log(await prisma.lead.findMany({ where: baseWhere, take: 5, select: { id: true, status: true, projectId: true, createdAt: true } }));
    console.log('Dry run only. Re-run with --apply to reassign.');
    return;
  }

  let lastId = '';
  let done = 0;
  let failed = 0;
  for (;;) {
    const leads = await prisma.lead.findMany({
      where: { ...baseWhere, id: { gt: lastId } },
      select: { id: true, tenantId: true, projectId: true },
      orderBy: { id: 'asc' },
      take: 200,
    });
    if (!leads.length) break;
    for (const lead of leads) {
      lastId = lead.id;
      if (LIMIT && done + failed >= LIMIT) break;
      try {
        await prisma.$transaction((tx) => assignLeadToProjectRoundRobinInTransaction(tx, {
          tenantId: lead.tenantId,
          leadId: lead.id,
          projectId: lead.projectId as string,
          userType: 'Pre Sales',
          actorId: admin.id,
          reason: 'Reassigned to Pre Sales round robin after import fallback',
        }), { maxWait: 10000, timeout: 30000 });
        done += 1;
      } catch (error) {
        failed += 1;
        if (failed <= 10) console.error(`Lead ${lead.id} failed:`, (error as Error).message);
      }
    }
    console.log(`Reassigned ${done}, failed ${failed}`);
    if (LIMIT && done + failed >= LIMIT) break;
  }
  console.log(`Finished. Reassigned ${done}, failed ${failed}.`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());

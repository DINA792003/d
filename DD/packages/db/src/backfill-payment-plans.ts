import { prisma } from '@dct-crm/db';

// One-time, opt-in: gives tenants that have no configured payment plans the two plans
// that used to be hardcoded in the Quotation Builder, so their builder keeps working
// until they customise their own. Tenants that already have any plan are never touched.
const LEGACY_PLANS = [
  {
    name: '10% Booking + 90% Registration',
    isDefault: true,
    milestones: [
      { name: 'On confirmation', percentage: 10, dueDays: 0 },
      { name: 'On registration', percentage: 90, dueDays: 30 },
    ],
  },
  {
    name: '10% Booking + 40% Agreement + 50% Possession',
    isDefault: false,
    milestones: [
      { name: 'On confirmation', percentage: 10, dueDays: 0 },
      { name: 'On agreement', percentage: 40, dueDays: 30 },
      { name: 'On possession', percentage: 50, dueDays: 180 },
    ],
  },
];

async function main() {
  const tenants = await prisma.tenant.findMany({ select: { id: true } });
  let seeded = 0;

  for (const tenant of tenants) {
    const existing = await prisma.paymentPlanTemplate.count({ where: { tenantId: tenant.id } });
    if (existing > 0) continue;

    await prisma.$transaction(
      LEGACY_PLANS.map((plan) =>
        prisma.paymentPlanTemplate.create({
          data: {
            tenantId: tenant.id,
            name: plan.name,
            isActive: true,
            isDefault: plan.isDefault,
            availableInQuotations: true,
            milestones: {
              create: plan.milestones.map((milestone, position) => ({ position, ...milestone })),
            },
          },
        }),
      ),
    );
    seeded += 1;
  }

  console.log(`Seeded default payment plans for ${seeded} of ${tenants.length} tenant(s).`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

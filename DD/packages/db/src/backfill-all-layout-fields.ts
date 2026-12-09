import { ensureAllFields, parseLayoutDocument, placedFieldNames } from '@dct-crm/shared';
import { prisma } from './index';

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
}

async function main() {
  const tenantKey = argument('--tenant');
  const apply = process.argv.includes('--apply');
  if (!tenantKey) {
    throw new Error('Provide --tenant with a tenant slug or name. Use --apply to save changes; otherwise this is a dry run.');
  }

  const tenant = await prisma.tenant.findFirst({
    where: {
      OR: [
        { slug: tenantKey },
        { name: { equals: tenantKey, mode: 'insensitive' } },
      ],
    },
    select: { id: true, name: true, slug: true },
  });
  if (!tenant) throw new Error(`Tenant "${tenantKey}" was not found.`);

  const objects = await prisma.objectDefinition.findMany({
    where: { tenantId: tenant.id },
    orderBy: { name: 'asc' },
    include: {
      fields: {
        where: { isActive: true, visible: true },
        orderBy: { displayOrder: 'asc' },
        select: {
          name: true,
          label: true,
          required: true,
          isSystemField: true,
          editable: true,
        },
      },
      layouts: {
        orderBy: { createdAt: 'asc' },
        select: { id: true, name: true, sections: true },
      },
    },
  });

  let changedLayouts = 0;
  let fieldsAdded = 0;
  for (const object of objects) {
    for (const layout of object.layouts) {
      const source = parseLayoutDocument(layout.sections, layout.name);
      const placed = placedFieldNames(source);
      const missing = object.fields.filter((field) => !placed.has(field.name));
      if (!missing.length) continue;

      const updated = ensureAllFields(source, missing, object.name);
      changedLayouts += 1;
      fieldsAdded += missing.length;
      console.log(`${apply ? 'Update' : 'Would update'} ${object.name} / ${layout.name}: ${missing.length} fields`);

      if (apply) {
        await prisma.$transaction(async (tx) => {
          await tx.pageLayout.update({
            where: { id: layout.id },
            data: { sections: JSON.stringify(updated) },
          });
          await tx.auditLog.create({
            data: {
              tenantId: tenant.id,
              userId: null,
              action: 'PAGE_LAYOUT_FIELDS_BACKFILLED',
              objectType: 'PageLayout',
              objectId: layout.id,
              oldValues: { name: layout.name, sections: layout.sections },
              newValues: {
                name: layout.name,
                sections: JSON.parse(JSON.stringify(updated)),
                addedFields: missing.map((field) => field.name),
              },
            },
          });
        });
      }
    }
  }

  console.log(`${apply ? 'Updated' : 'Would update'} ${changedLayouts} layouts; adding ${fieldsAdded} fields across ${objects.length} objects for ${tenant.name} (${tenant.slug}).`);
  if (!apply) console.log('Dry run only. Re-run with --apply to save these changes.');
}

main()
  .catch((error: unknown) => {
    console.error('Page layout field backfill failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

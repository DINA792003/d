import { describe, expect, it, vi } from 'vitest';
import { emptyLayoutDocument, parseLayoutDocument, placedFieldNames } from '@dct-crm/shared';
import type { Prisma } from '@prisma/client';
import { ensureSiteVisitScheduleFields } from './siteVisitScheduleFields';

describe('Site Visit schedule metadata', () => {
  it('preserves a version 2 default layout when ensuring schedule fields', async () => {
    const layout = emptyLayoutDocument('Default');
    layout.sections[0].items = [{
      id: 'existing', type: 'field', fieldApiName: 'existingField',
      column: 1, row: 0, readOnly: false, required: false,
    }];
    const updateLayout = vi.fn(async (_args: { data: { sections: string } }) => ({}));
    const types: Record<string, string> = {
      schedule_call_summary_remarks: 'text',
      schedule_minimum_budget: 'picklist',
      schedule_maximum_budget: 'picklist',
      schedule_property_type: 'multiPicklist',
      schedule_bedroom_preference: 'multiPicklist',
      schedule_rating: 'picklist',
      schedule_transport: 'picklist',
    };
    const tx = {
      objectDefinition: { findFirst: vi.fn(async () => ({ id: 'object' })) },
      fieldDefinition: {
        aggregate: vi.fn(async () => ({ _max: { displayOrder: 1 } })),
        findFirst: vi.fn(async ({ where }: { where: { name: string } }) => ({ id: where.name, fieldType: types[where.name] })),
        update: vi.fn(async () => ({})),
      },
      picklistValue: { findMany: vi.fn(async () => []), createMany: vi.fn(async () => ({})) },
      pageLayout: { findFirst: vi.fn(async () => ({ id: 'layout', sections: JSON.stringify(layout) })), update: updateLayout },
    } as unknown as Prisma.TransactionClient;

    await ensureSiteVisitScheduleFields(tx, 'tenant', 'user');
    const stored = updateLayout.mock.calls[0][0].data.sections;
    const names = placedFieldNames(parseLayoutDocument(stored, 'Default'));
    expect(names.has('existingField')).toBe(true);
    expect(names.has('schedule_rating')).toBe(true);
  });
});

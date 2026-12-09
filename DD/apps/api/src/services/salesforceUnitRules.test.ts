import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applySalesforceBookingCancellationUnitRule } from './salesforceUnitRules';

const database = vi.hoisted(() => ({
  unitFindFirst: vi.fn(),
  unitUpdate: vi.fn(),
  auditLogCreate: vi.fn(),
}));

const tx = {
  unit: { findFirst: database.unitFindFirst, update: database.unitUpdate },
  auditLog: { create: database.auditLogCreate },
} as unknown as Prisma.TransactionClient;

describe('Salesforce Unit rules', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    database.unitFindFirst.mockResolvedValue({
      id: 'unit-a',
      customFields: { Existing_Unit_Field__c: 'preserve' },
    });
    database.unitUpdate.mockResolvedValue({ id: 'unit-a' });
    database.auditLogCreate.mockResolvedValue({ id: 'audit-a' });
  });

  it('sets and audits Unit cancellation status as Pending', async () => {
    const changed = await applySalesforceBookingCancellationUnitRule(tx, {
      tenantId: 'tenant-a',
      unitId: 'unit-a',
      status: 'Pending',
      event: 'booking cancellation requested',
    });

    expect(changed).toBe(1);
    expect(database.unitUpdate).toHaveBeenCalledWith({
      where: { id: 'unit-a' },
      data: { customFields: { Existing_Unit_Field__c: 'preserve', Unit_Cancellation_Status__c: 'Pending' } },
    });
    expect(database.auditLogCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'SF_TRIGGER_RULE',
        objectType: 'Unit',
        objectId: 'unit-a',
        newValues: expect.objectContaining({
          salesforceField: 'Unit_Cancellation_Status__c',
          value: 'Pending',
          ruleId: 'UNIT.Unit_Cancellation_Status__c.booking-cancellation-pending',
        }),
      }),
    });
  });

  it('sets Approved only when the Unit is already Pending', async () => {
    database.unitFindFirst.mockResolvedValueOnce({
      id: 'unit-a',
      customFields: { Unit_Cancellation_Status__c: 'Pending' },
    });

    const changed = await applySalesforceBookingCancellationUnitRule(tx, {
      tenantId: 'tenant-a',
      unitId: 'unit-a',
      status: 'Approved',
      event: 'booking cancellation approved',
    });

    expect(changed).toBe(1);
    expect(database.unitUpdate).toHaveBeenCalledWith({
      where: { id: 'unit-a' },
      data: { customFields: { Unit_Cancellation_Status__c: 'Approved' } },
    });
  });

  it('leaves the Unit unchanged when approval finds no Pending cancellation', async () => {
    const changed = await applySalesforceBookingCancellationUnitRule(tx, {
      tenantId: 'tenant-a',
      unitId: 'unit-a',
      status: 'Approved',
      event: 'booking cancellation approved',
    });

    expect(changed).toBe(0);
    expect(database.unitUpdate).not.toHaveBeenCalled();
    expect(database.auditLogCreate).not.toHaveBeenCalled();
  });

  it('does not query when a booking has no associated Unit', async () => {
    const changed = await applySalesforceBookingCancellationUnitRule(tx, {
      tenantId: 'tenant-a',
      unitId: null,
      status: 'Pending',
      event: 'booking cancellation requested',
    });

    expect(changed).toBe(0);
    expect(database.unitFindFirst).not.toHaveBeenCalled();
  });
});

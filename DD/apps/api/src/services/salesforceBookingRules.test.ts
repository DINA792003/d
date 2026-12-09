import { BookingStage } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import {
  applySalesforceBookingCreateRules,
  bookingCancellationRejectionRuleWrites,
  bookingDetailFlowRuleWrites,
} from './salesforceBookingRules';

describe('Salesforce Booking creation rules', () => {
  it('copies the booking date, completed Site Visit date, Pre Sales user, and owner role hierarchy', async () => {
    const tx = {
      booking: { update: vi.fn().mockResolvedValue({}) },
      siteVisit: {
        findFirst: vi.fn().mockResolvedValue({ completedAt: new Date('2026-11-28T10:00:00.000Z') }),
      },
      user: {
        findFirst: vi.fn().mockResolvedValue({ roleId: 'owner-role' }),
        findMany: vi.fn()
          .mockResolvedValueOnce([{ id: 'team-lead' }])
          .mockResolvedValueOnce([{ id: 'manager' }]),
      },
      role: {
        findFirst: vi.fn()
          .mockResolvedValueOnce({ parentRoleId: 'team-lead-role' })
          .mockResolvedValueOnce({ parentRoleId: 'manager-role' }),
      },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    };

    const changed = await applySalesforceBookingCreateRules(tx as never, {
      tenantId: 'tenant-1',
      bookingId: 'booking-1',
      leadId: 'lead-1',
      projectId: 'project-1',
      createdById: 'creator-1',
      ownerId: 'owner-1',
      createdAt: new Date('2026-12-01T10:00:00.000Z'),
      leadCustomFields: { sf_Pre_sales_user__c: 'pre-sales-1' },
    });

    expect(changed).toBe(8);
    expect(tx.siteVisit.findFirst).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-1', leadId: 'lead-1', projectId: 'project-1', status: 'COMPLETED' },
      orderBy: { completedAt: 'desc' },
      select: { completedAt: true },
    });
    expect(tx.booking.update).toHaveBeenCalledWith({
      where: { id: 'booking-1' },
      data: {
        details: {
          Booking_DateTime__c: '2026-12-01T10:00:00.000Z',
          Pre_Sales_User__c: 'pre-sales-1',
          siteVisitCompletedDate: '2026-11-28T10:00:00.000Z',
          Site_Visit_Completed_Date__c: '2026-11-28T10:00:00.000Z',
          bookingSalesTl: 'team-lead',
          Owner_s_TL__c: 'team-lead',
          bookingFlsManager: 'manager',
          Owner_s_Manager__c: 'manager',
        },
      },
    });
    expect(tx.auditLog.create).toHaveBeenCalledTimes(8);
    expect(tx.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        action: 'SF_TRIGGER_RULE',
        objectType: 'Booking',
        objectId: 'booking-1',
        newValues: expect.objectContaining({
          ruleId: 'BOOKING.owner-hierarchy.create',
          actor: 'system',
        }),
      }),
    }));
  });
});

describe('Salesforce Booking update rules', () => {
  it('sets each timestamp only when its completion flag changes to true', () => {
    const now = new Date('2026-12-01T10:00:00.000Z');
    const writes = bookingDetailFlowRuleWrites(
      {
        calculationSheetSharedInWhatsapp: false,
        googleReviewDone: false,
        welcomeCallSent: true,
      },
      {
        calculationSheetSharedInWhatsapp: true,
        googleReviewDone: true,
        welcomeCallSent: true,
      },
      now,
    );

    expect(writes.map(({ field, value }) => [field, value])).toEqual([
      ['calculationSheetDateTime', now.toISOString()],
      ['Calculation_Sheet_DateTime__c', now.toISOString()],
      ['googleReviewDateTime', now.toISOString()],
      ['Google_Review_DateTime__c', now.toISOString()],
    ]);
  });

  it('sets the Blocked stage and clears pre-booking cancellation only when the cancellation was rejected', () => {
    expect(bookingCancellationRejectionRuleWrites({ preBookingCancellation: false })).toEqual([]);
    expect(bookingCancellationRejectionRuleWrites({ preBookingCancellation: true })).toEqual([
      expect.objectContaining({ column: 'bookingStage', value: BookingStage.BLOCKED }),
      expect.objectContaining({ field: 'Stage__c', value: 'Blocked' }),
      expect.objectContaining({ field: 'preBookingCancellation', value: false }),
      expect.objectContaining({ field: 'Pre_Booking_Cancellation__c', value: false }),
    ]);
  });
});

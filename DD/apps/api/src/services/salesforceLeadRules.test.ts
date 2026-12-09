import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import {
  applySalesforceRuleWrites,
  creatorTakesAdminBranch,
  leadCreateRuleWrites,
  leadUpdateRuleWrites,
  phoneWithCountryCode,
  rebaseCustomFields,
  roundRobinRuleWrites,
  SALESFORCE_LEAD_RULES,
  salesforceSourceAlias,
  siteVisitCreatedRuleWrites,
  siteVisitPushRuleWrites,
  siteVisitStatusRuleWrites,
  tagLeadBookingRegistration,
  type RuleWrite,
} from './salesforceLeadRules';

const now = new Date('2026-12-01T10:00:00.000Z');
const iso = now.toISOString();

function asMap(writes: RuleWrite[]): Record<string, unknown> {
  // last write wins, as in applySalesforceRuleWrites
  return Object.fromEntries(writes.map((write) => [write.field, write.value]));
}

describe('Salesforce Lead create rules (SLeadTrigger before insert)', () => {
  const base = { customFields: {}, creatorId: 'user-1', now };

  it('sets First_Approach_On__c for admin / Presales / external creators (SLeadTrigger:82)', () => {
    for (const creator of [
      { creatorProfileName: 'System Administrator' },
      { creatorProfileName: 'Admin' },
      { creatorProfileName: 'Presales' },
      { creatorProfileName: 'Sales Executive', origin: 'external' as const },
    ]) {
      expect(asMap(leadCreateRuleWrites({ ...base, ...creator })).First_Approach_On__c).toBe(iso);
    }
  });

  it('does not set First_Approach_On__c for other creators or leads under allocation', () => {
    expect(asMap(leadCreateRuleWrites({ ...base, creatorProfileName: 'Sales Executive' })))
      .not.toHaveProperty('First_Approach_On__c');
    expect(asMap(leadCreateRuleWrites({
      ...base,
      creatorProfileName: 'Admin',
      customFields: { sf_Is_Under_Allocation__c: true },
    }))).not.toHaveProperty('First_Approach_On__c');
  });

  it("puts an admin-created lead already under allocation into 'Allocation' (SLeadTrigger:61-63)", () => {
    const writes = asMap(leadCreateRuleWrites({
      ...base,
      creatorProfileName: 'Admin',
      customFields: { sf_Is_Under_Allocation__c: true },
    }));
    expect(writes).toMatchObject({ Lead_Status__c: 'Allocation', Lead_Assigned__c: true });
  });

  it("marks leads created by a 'Sales' user as under allocation without assignment stamps (SLeadTrigger:116-121)", () => {
    const writes = asMap(leadCreateRuleWrites({ ...base, creatorProfileName: 'Sales' }));
    expect(writes).toMatchObject({ Is_Under_Allocation__c: true, Lead_Status__c: 'Allocation' });
    expect(writes).not.toHaveProperty('Lead_Assigned__c');
    expect(writes).not.toHaveProperty('Reassigned_By__c');
  });

  it("stamps assignment for every non-'Sales' creator (SLeadTrigger:123-127)", () => {
    const writes = asMap(leadCreateRuleWrites({ ...base, creatorProfileName: 'Recovery' }));
    expect(writes).toMatchObject({ Lead_Assigned__c: true, Reassigned_By__c: 'user-1', Re_assigned_date__c: iso });
    expect(writes).not.toHaveProperty('Lead_Status__c');
  });

  it('builds secondary / tertiary phone-with-code, empty when there is no phone (SLeadTrigger:31-45)', () => {
    const writes = asMap(leadCreateRuleWrites({
      ...base,
      secondaryPhone: '98765 43210',
      secondaryCountryCode: '+91',
      tertiaryPhone: null,
    }));
    expect(writes.Secondary_Phone_with_Country_Code__c).toBe('919876543210');
    expect(writes.Tertiary_Phone_with_Country_Code__c).toBe('');
  });

  it('sets Is_dubai_lead__c only for NRI leads (Dubai_Lead_Update flow)', () => {
    expect(asMap(leadCreateRuleWrites({ ...base, customFields: { sf_Is_NRI_Lead__c: true } })).Is_dubai_lead__c).toBe(true);
    expect(asMap(leadCreateRuleWrites({ ...base, customFields: { sf_Is_NRI_Lead__c: false } }))).not.toHaveProperty('Is_dubai_lead__c');
  });
});

describe('push to Sales on site visit scheduled (SLeadTrigger:185-193, 349-418)', () => {
  const base = { previousOwnerId: 'old-owner', hasScheduledFollowUps: false, actorId: 'actor', now };

  it('stamps Pre_sales_user__c for a Presales-owned lead (Pre Sales record type)', () => {
    expect(asMap(siteVisitPushRuleWrites({ ...base, previousOwnerProfile: 'Pre Sales' }))).toEqual({
      Pre_sales_user__c: 'old-owner', Lead_Assigned__c: false, Pushed_On__c: iso, Pushed_By__c: 'actor', IsPushed__c: true,
    });
  });

  describe('Lead pull request Level 2 Approved (SLeadTrigger:504-555)', () => {
    const snapshot = (customFields: Record<string, unknown>, ownerId = 'owner-old') => ({
      customFields: customFields as Prisma.JsonValue,
      ownerId,
    });

    it('moves a pull request to Site Visit Scheduled and returns it to the requester', () => {
      const writes = leadUpdateRuleWrites(
        snapshot({
          sf_Lead_Pull_Request_Status__c: 'Submitted for approval',
          sf_Lead_Pull_Requested_By__c: 'sales-requester',
          sf_Lead_Status__c: 'Post Allocation Follow-Up',
        }, 'presales-owner'),
        snapshot({
          sf_Lead_Pull_Request_Status__c: 'Level 2 Approved',
          sf_Lead_Pull_Requested_By__c: 'sales-requester',
          sf_Lead_Status__c: 'Post Allocation Follow-Up',
        }, 'presales-owner'),
        { actorId: 'approver', now },
      );

      expect(asMap(writes)).toMatchObject({
        Pre_sales_user__c: 'presales-owner',
        Lead_Assigned__c: true,
        Pushed_By__c: 'presales-owner',
        Lead_Transfer_Note__c: 'Lead has been pulled by Sales User',
        IsPushed__c: true,
        Reassigned_By__c: 'presales-owner',
        Lead_Status__c: 'Site Visit Scheduled',
        OwnerId: 'sales-requester',
      });
    });

    it('uses Recovery_User__c for Recovery statuses and ignores approval without a requester', () => {
      const writes = leadUpdateRuleWrites(
        snapshot({
          sf_Lead_Pull_Request_Status__c: 'Submitted for approval',
          sf_Lead_Pull_Requested_By__c: 'sales-requester',
          sf_Lead_Status__c: 'Recovery - Sales',
        }, 'recovery-owner'),
        snapshot({
          sf_Lead_Pull_Request_Status__c: 'Level 2 Approved',
          sf_Lead_Pull_Requested_By__c: 'sales-requester',
          sf_Lead_Status__c: 'Recovery - Sales',
        }, 'recovery-owner'),
        { actorId: 'approver', now },
      );
      expect(asMap(writes).Recovery_User__c).toBe('recovery-owner');
      expect(asMap(writes)).not.toHaveProperty('Pre_sales_user__c');

      expect(leadUpdateRuleWrites(
        snapshot({ sf_Lead_Pull_Request_Status__c: 'Submitted for approval', sf_Lead_Pull_Requested_By__c: null }),
        snapshot({ sf_Lead_Pull_Request_Status__c: 'Level 2 Approved', sf_Lead_Pull_Requested_By__c: null }),
        { actorId: 'approver', now },
      )).toEqual([]);
    });
  });

  it('stamps Recovery_User__c for a Recovery-owned lead (Recovery record type)', () => {
    const writes = asMap(siteVisitPushRuleWrites({ ...base, previousOwnerProfile: 'Recovery' }));
    expect(writes.Recovery_User__c).toBe('old-owner');
    expect(writes).not.toHaveProperty('Pre_sales_user__c');
  });

  it('does nothing for other owners or when a Scheduled follow-up exists', () => {
    expect(siteVisitPushRuleWrites({ ...base, previousOwnerProfile: 'Sales' })).toEqual([]);
    expect(siteVisitPushRuleWrites({ ...base, previousOwnerProfile: 'SVC' })).toEqual([]);
    expect(siteVisitPushRuleWrites({ ...base, previousOwnerProfile: 'Presales', hasScheduledFollowUps: true })).toEqual([]);
  });
});

describe('source alias (SLeadTrigger:51-58)', () => {
  it("rewrites 'fb' and 'ig' case-insensitively for the admin/API branch only", () => {
    expect(salesforceSourceAlias('fb', true)).toBe('Facebook');
    expect(salesforceSourceAlias('IG', true)).toBe('Instagram');
    expect(salesforceSourceAlias('fb', false)).toBe('fb');
    expect(salesforceSourceAlias('Website', true)).toBe('Website');
  });

  it('maps the CRM Presales profile and external origin onto the Salesforce admin branch', () => {
    expect(creatorTakesAdminBranch('Presales')).toBe(true);
    expect(creatorTakesAdminBranch('Sales')).toBe(false);
    expect(creatorTakesAdminBranch(null, 'external')).toBe(true);
  });
});

describe('phoneWithCountryCode', () => {
  it('does not double the code for E.164 numbers and strips a doubled 91 on update', () => {
    expect(phoneWithCountryCode('+919876543210', '91')).toBe('919876543210');
    expect(phoneWithCountryCode('9876543210', '971')).toBe('9719876543210');
    expect(phoneWithCountryCode('919876543210', '91', { stripDoubleIndia: true })).toBe('919876543210');
    expect(phoneWithCountryCode('+91 91 9876543210', '91', { stripDoubleIndia: true })).toBe('919876543210');
  });
});

describe('Salesforce Lead update rules (SLeadTrigger before update)', () => {
  const ctx = { actorId: 'actor-1', now };
  const lead = (customFields: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    customFields: customFields as Prisma.JsonValue,
    ownerId: 'owner-old',
    ...extra,
  });

  it("stamps Abandoned_Date__c only when the status changes to 'Abandoned' (SLeadTrigger:219-221)", () => {
    expect(asMap(leadUpdateRuleWrites(lead({ sf_Lead_Status__c: 'Follow Up' }), lead({ sf_Lead_Status__c: 'Abandoned' }), ctx)))
      .toMatchObject({ Abandoned_Date__c: iso });
    expect(asMap(leadUpdateRuleWrites(lead({ sf_Lead_Status__c: 'Abandoned' }), lead({ sf_Lead_Status__c: 'Abandoned' }), ctx)))
      .not.toHaveProperty('Abandoned_Date__c');
  });

  it("clears Lead_Pull_Requested_By__c when the pull request becomes 'Rejected' (SLeadTrigger:203-206)", () => {
    const writes = leadUpdateRuleWrites(
      lead({ sf_Lead_Pull_Request_Status__c: 'Submitted for approval' }),
      lead({ sf_Lead_Pull_Request_Status__c: 'Rejected' }),
      ctx,
    );
    expect(asMap(writes)).toEqual({ Lead_Pull_Requested_By__c: null });
    expect(leadUpdateRuleWrites(
      lead({ sf_Lead_Pull_Request_Status__c: 'Rejected' }),
      lead({ sf_Lead_Pull_Request_Status__c: 'Rejected' }),
      ctx,
    )).toEqual([]);
  });

  it("moves to 'Recovery - Pre Sales' with the previous owner and push stamps (SLeadTrigger:424-437)", () => {
    const writes = asMap(leadUpdateRuleWrites(
      lead({ sf_Lead_Status__c: 'Follow Up' }),
      lead({ sf_Lead_Status__c: 'Recovery - Pre Sales' }, { ownerId: 'recovery-user' }),
      ctx,
    ));
    expect(writes).toEqual({
      Pre_sales_user__c: 'owner-old',
      Is_Unqualified__c: true,
      Lead_Assigned__c: false,
      Reassigned_By__c: 'actor-1',
      Re_assigned_date__c: iso,
      Pushed_On__c: iso,
      Pushed_By__c: 'actor-1',
      IsPushed__c: true,
    });
  });

  it("moves to 'Recovery - Sales' with closed-lost stamps (SLeadTrigger:439-454)", () => {
    const writes = asMap(leadUpdateRuleWrites(
      lead({ sf_Lead_Status__c: 'Site Visit Completed' }),
      lead({ sf_Lead_Status__c: 'Recovery - Sales' }),
      ctx,
    ));
    expect(writes).toMatchObject({
      Sales_User__c: 'owner-old',
      Closed_Lost_By__c: 'actor-1',
      Closed_Lost_Date__c: iso,
      Is_Closed_Lost__c: true,
      Lead_Assigned__c: false,
      IsPushed__c: true,
    });
    expect(writes).not.toHaveProperty('Is_Unqualified__c');
  });

  it("sets Rating HOT when the status changes to 'Site Visit Scheduled' (Lead_After_Update flow)", () => {
    const writes = leadUpdateRuleWrites(
      lead({ sf_Lead_Status__c: 'Follow Up' }),
      lead({ sf_Lead_Status__c: 'Site Visit Scheduled' }),
      ctx,
    );
    expect(writes).toEqual([{ ruleId: SALESFORCE_LEAD_RULES.ratingHot.id, field: 'Rating', value: 'HOT', column: 'rating' }]);
  });

  it('recomputes only the first changed phone in the else-if chain (SLeadTrigger:280-324)', () => {
    const before = lead({}, { phone: '+911111111111', secondaryPhone: '+912222222222', tertiaryPhone: '+913333333333' });
    expect(asMap(leadUpdateRuleWrites(before, { ...before, secondaryPhone: '+914444444444', secondaryCountryCode: '91' }, ctx)))
      .toEqual({ Secondary_Phone_with_Country_Code__c: '914444444444' });
    expect(asMap(leadUpdateRuleWrites(before, { ...before, tertiaryPhone: '+915555555555' }, ctx)))
      .toEqual({ Tertiary_Phone_with_Country_Code__c: '915555555555' });
    // primary phone changed too: its branch wins and the secondary value is NOT recomputed
    expect(leadUpdateRuleWrites(before, { ...before, phone: '+916666666666', secondaryPhone: '+917777777777' }, ctx)).toEqual([]);
  });

  it('returns nothing for an unrelated edit', () => {
    expect(leadUpdateRuleWrites(lead({ sf_Lead_Status__c: 'Follow Up', note: 'a' }), lead({ sf_Lead_Status__c: 'Follow Up', note: 'b' }), ctx)).toEqual([]);
  });
});

describe('round-robin and cross-object rules', () => {
  it('stamps round-robin assignments for Salesforce lead user types only (RoundRobinHandler.cls:46-48)', () => {
    expect(asMap(roundRobinRuleWrites('Pre Sales', { actorId: 'actor-1', now })))
      .toEqual({ Lead_Assigned__c: true, Reassigned_By__c: 'actor-1', Re_assigned_date__c: iso });
    expect(roundRobinRuleWrites('CRM', { actorId: 'actor-1', now })).toEqual([]);
  });

  it('sets Is_SV_Completed__c true for COMPLETED and false for any other new status', () => {
    expect(siteVisitStatusRuleWrites('COMPLETED')[0].value).toBe(true);
    expect(siteVisitStatusRuleWrites('CANCELLED')[0].value).toBe(false);
    expect(siteVisitStatusRuleWrites('MISSED')[0].value).toBe(false);
    expect(siteVisitStatusRuleWrites(undefined)).toEqual([]);
  });

  it('maps Site Visit insert and status updates to the Lead schedule date and status fields', () => {
    expect(siteVisitCreatedRuleWrites(now)).toEqual([{
      ruleId: SALESFORCE_LEAD_RULES.svScheduleDate.id,
      field: 'Site_Visit_Schedule_Date__c',
      value: iso,
    }]);
    expect(asMap(siteVisitStatusRuleWrites('CANCELLED'))).toMatchObject({
      Is_SV_Completed__c: false,
      Site_Visit_Schedule_Date__c: null,
    });
    expect(asMap(siteVisitStatusRuleWrites('COMPLETED'))).toMatchObject({
      Is_SV_Completed__c: true,
      Site_Visit_Schedule_Date__c: null,
      Lead_Status__c: 'Site Visit Completed',
    });
    expect(asMap(siteVisitStatusRuleWrites('SCHEDULED'))).not.toHaveProperty('Site_Visit_Schedule_Date__c');
  });
});

function fakeTx(lead: { id: string; customFields: Record<string, unknown>; rating?: string | null } | null, registered = 0) {
  return {
    lead: {
      findFirst: vi.fn().mockResolvedValue(lead),
      update: vi.fn().mockResolvedValue({}),
    },
    auditLog: { create: vi.fn().mockResolvedValue({}) },
    booking: { count: vi.fn().mockResolvedValue(registered) },
  };
}

describe('applySalesforceRuleWrites (trigger-run history)', () => {
  it('writes only changed values, keeps other custom fields and logs each change as system', async () => {
    const tx = fakeTx({ id: 'lead-1', customFields: { sf_Lead_Assigned__c: true, sf_Keep__c: 'x' }, rating: 'COLD' });
    const changed = await applySalesforceRuleWrites(tx as never, {
      tenantId: 'tenant-1',
      leadId: 'lead-1',
      event: 'lead updated',
      writes: [
        { ruleId: 'r1', field: 'Lead_Assigned__c', value: true },
        { ruleId: 'r2', field: 'Abandoned_Date__c', value: iso },
        { ruleId: 'r3', field: 'Rating', value: 'HOT', column: 'rating' },
      ],
    });
    expect(changed).toBe(2);
    expect(tx.lead.update).toHaveBeenCalledWith({
      where: { id: 'lead-1' },
      data: {
        rating: 'HOT',
        customFields: { sf_Lead_Assigned__c: true, sf_Keep__c: 'x', sf_Abandoned_Date__c: iso },
      },
    });
    const logged = tx.auditLog.create.mock.calls.map((call) => call[0].data);
    expect(logged).toHaveLength(2);
    expect(logged[0]).toMatchObject({
      tenantId: 'tenant-1',
      userId: null,
      action: 'SF_TRIGGER_RULE',
      objectType: 'Lead',
      objectId: 'lead-1',
      oldValues: { field: 'sf_Abandoned_Date__c', value: null },
      newValues: { field: 'sf_Abandoned_Date__c', value: iso, ruleId: 'r2', event: 'lead updated', actor: 'system' },
    });
  });

  it('lets the last write to a field win and clears values to null', async () => {
    const tx = fakeTx({ id: 'lead-1', customFields: { sf_Lead_Pull_Requested_By__c: 'u-9' } });
    await applySalesforceRuleWrites(tx as never, {
      tenantId: 't',
      leadId: 'lead-1',
      event: 'e',
      writes: [
        { ruleId: 'a', field: 'Lead_Assigned__c', value: true },
        { ruleId: 'b', field: 'Lead_Assigned__c', value: false },
        { ruleId: 'c', field: 'Lead_Pull_Requested_By__c', value: null },
      ],
    });
    expect(tx.lead.update.mock.calls[0][0].data.customFields)
      .toEqual({ sf_Lead_Assigned__c: false, sf_Lead_Pull_Requested_By__c: null });
  });

  it('does nothing when no value changes or the lead is missing', async () => {
    const unchanged = fakeTx({ id: 'lead-1', customFields: { sf_Lead_Assigned__c: true } });
    expect(await applySalesforceRuleWrites(unchanged as never, {
      tenantId: 't', leadId: 'lead-1', event: 'e', writes: [{ ruleId: 'a', field: 'Lead_Assigned__c', value: true }],
    })).toBe(0);
    expect(unchanged.lead.update).not.toHaveBeenCalled();
    expect(unchanged.auditLog.create).not.toHaveBeenCalled();

    const missing = fakeTx(null);
    expect(await applySalesforceRuleWrites(missing as never, {
      tenantId: 't', leadId: 'x', event: 'e', writes: [{ ruleId: 'a', field: 'F__c', value: 1 }],
    })).toBe(0);
  });

  it('recalculates Is_Lead_Registered__c from REGISTERED bookings (BookingTrigger LdCountMap)', async () => {
    const registered = fakeTx({ id: 'lead-1', customFields: {} }, 1);
    await tagLeadBookingRegistration(registered as never, { tenantId: 't', leadId: 'lead-1', event: 'e' });
    expect(registered.booking.count).toHaveBeenCalledWith({ where: { tenantId: 't', leadId: 'lead-1', bookingStage: 'REGISTERED' } });
    expect(registered.lead.update.mock.calls[0][0].data.customFields).toEqual({ sf_Is_Lead_Registered__c: true });

    const none = fakeTx({ id: 'lead-1', customFields: { sf_Is_Lead_Registered__c: true } }, 0);
    await tagLeadBookingRegistration(none as never, { tenantId: 't', leadId: 'lead-1', event: 'e' });
    expect(none.lead.update.mock.calls[0][0].data.customFields).toEqual({ sf_Is_Lead_Registered__c: false });
  });
});

describe('rebaseCustomFields', () => {
  it('keeps values written earlier in the transaction and applies only the request delta', () => {
    const stale = { sf_A__c: 1, sf_B__c: 'old' };
    const next = { sf_A__c: 1, sf_B__c: 'edited' };
    const fresh = { sf_A__c: 1, sf_B__c: 'old', sf_Lead_Assigned__c: true };
    expect(rebaseCustomFields(stale, next, fresh)).toEqual({ sf_A__c: 1, sf_B__c: 'edited', sf_Lead_Assigned__c: true });
  });
});

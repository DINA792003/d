import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  callDetailInsertData,
  callDetailUpdateData,
  INBOUND_CALL_TYPE_CALL_BACK,
  INBOUND_CALL_TYPE_FRESH,
  isAnsweredStatus,
  leadCallCountWrites,
  leadCallTatWrites,
  markCalledBackCalls,
} from './salesforceCallDetailRules';

const hierarchy = vi.hoisted(() => ({ resolve: vi.fn() }));
vi.mock('./salesforceFollowUpRules', () => ({ resolveOwnersTlAndManager: hierarchy.resolve }));
vi.mock('./salesforceLeadRules', () => ({ applySalesforceRuleWrites: vi.fn(async () => 0) }));

function fakeTx(overrides: Record<string, unknown> = {}) {
  return {
    user: { findFirst: vi.fn().mockResolvedValue(null) },
    callDetail: { count: vi.fn().mockResolvedValue(0), findMany: vi.fn().mockResolvedValue([]), update: vi.fn().mockResolvedValue({}) },
    lead: { findFirst: vi.fn().mockResolvedValue(null) },
    auditLog: { create: vi.fn().mockResolvedValue({}) },
    ...overrides,
  };
}
const field = (writes: Array<{ field: string; value: unknown }>, name: string) => writes.find((write) => write.field === name)?.value;

beforeEach(() => {
  vi.clearAllMocks();
  hierarchy.resolve.mockResolvedValue({ ownersTlId: 'tl-1', ownersManagerId: 'mgr-1' });
});

describe('before insert (CallDetailTriggerHandler.handleBeforeInsert)', () => {
  it('fills Owner\'s TL / Manager for an outbound call with Call From', async () => {
    const tx = fakeTx();
    const data = await callDetailInsertData(tx as never, { tenantId: 't', callType: 'OUTBOUND', callFrom: '9100', ownerId: 'u-1' });
    expect(data).toMatchObject({ ownersTlId: 'tl-1', ownersManagerId: 'mgr-1' });
    expect(hierarchy.resolve).toHaveBeenCalledWith(tx, 't', 'u-1');
    expect(data.ownerId).toBeUndefined();
  });

  it('does not fill TL / Manager for an outbound call without Call From', async () => {
    const data = await callDetailInsertData(fakeTx() as never, { tenantId: 't', callType: 'OUTBOUND', callFrom: null, ownerId: 'u-1' });
    expect(data).not.toHaveProperty('ownersTlId');
  });

  it('gives an inbound call to the user whose phone is the called number (exact match)', async () => {
    const tx = fakeTx({ user: { findFirst: vi.fn().mockResolvedValueOnce({ id: 'agent-1' }) } });
    const data = await callDetailInsertData(tx as never, { tenantId: 't', callType: 'INBOUND', callTo: '+919876543210', ownerId: null });
    expect(data.ownerId).toBe('agent-1');
    expect(tx.user.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { tenantId: 't', isActive: true, phone: '+919876543210' } }));
  });

  it('falls back to a System Administrator when no user phone matches', async () => {
    const findFirst = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'admin-1' });
    const data = await callDetailInsertData(fakeTx({ user: { findFirst } }) as never, { tenantId: 't', callType: 'INBOUND', callTo: '000', ownerId: 'form-user' });
    expect(data.ownerId).toBe('admin-1');
    expect(findFirst).toHaveBeenLastCalledWith(expect.objectContaining({ where: { tenantId: 't', isActive: true, profile: { name: 'System Administrator' } } }));
  });
});

describe('before update (CallDetailTriggerHandler.handleBeforeUpdate)', () => {
  it("marks an inbound call 'Call-back Call' when the Lead has an outbound call, else 'Fresh Call'", async () => {
    const callBack = await callDetailUpdateData(fakeTx({ callDetail: { count: vi.fn().mockResolvedValue(2) } }) as never,
      { tenantId: 't', callType: 'INBOUND', leadId: 'lead-1', ownerId: 'u-1', inboundCallType: null });
    expect(callBack).toEqual({ ownersTlId: 'tl-1', ownersManagerId: 'mgr-1', inboundCallType: INBOUND_CALL_TYPE_CALL_BACK });
    const fresh = await callDetailUpdateData(fakeTx() as never, { tenantId: 't', callType: 'INBOUND', leadId: 'lead-1', ownerId: 'u-1' });
    expect(fresh.inboundCallType).toBe(INBOUND_CALL_TYPE_FRESH);
  });

  it('leaves outbound calls, calls without a Lead, and already-typed calls unchanged', async () => {
    const tx = fakeTx();
    expect(await callDetailUpdateData(tx as never, { tenantId: 't', callType: 'OUTBOUND', leadId: 'l' })).toEqual({});
    expect(await callDetailUpdateData(tx as never, { tenantId: 't', callType: 'INBOUND', leadId: null })).toEqual({});
    expect(await callDetailUpdateData(tx as never, { tenantId: 't', callType: 'INBOUND', leadId: 'l', inboundCallType: 'Fresh Call' })).toEqual({});
  });
});

describe('Called Back (CallDetailTriggerHandler.handleAfterUpdate)', () => {
  it('marks missed calls of the Lead when an inbound call is answered', async () => {
    const tx = fakeTx({ callDetail: { findMany: vi.fn().mockResolvedValue([{ id: 'missed-1' }]), update: vi.fn() } });
    expect(await markCalledBackCalls(tx as never, { tenantId: 't', leadId: 'lead-1', callType: 'INBOUND', status: 'COMPLETED' })).toBe(1);
    expect(tx.callDetail.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ leadId: 'lead-1', isCalledBack: false, status: { in: expect.arrayContaining(['BUSY', 'CANCELLED', 'NO_ANSWER']) } }),
    }));
    expect(tx.callDetail.update).toHaveBeenCalledWith({ where: { id: 'missed-1' }, data: { isCalledBack: true } });
    expect(tx.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'SF_TRIGGER_RULE', objectType: 'CallDetail' }) }));
  });

  it('does nothing for an unanswered inbound call or a call without a Lead', async () => {
    const tx = fakeTx();
    expect(await markCalledBackCalls(tx as never, { tenantId: 't', leadId: 'lead-1', callType: 'INBOUND', status: 'NO_ANSWER' })).toBe(0);
    expect(await markCalledBackCalls(tx as never, { tenantId: 't', leadId: null, callType: 'OUTBOUND', status: 'Ended' })).toBe(0);
    expect(tx.callDetail.findMany).not.toHaveBeenCalled();
  });

  it('treats any outbound call status as qualifying (Salesforce excludes only EXECUTIVE BUSY)', async () => {
    const tx = fakeTx();
    await markCalledBackCalls(tx as never, { tenantId: 't', leadId: 'lead-1', callType: 'OUTBOUND', status: 'BUSY' });
    expect(tx.callDetail.findMany).toHaveBeenCalled();
  });
});

describe('Lead call fields', () => {
  it('counts calls and adds 1 to the Pre Sales count when the Lead owner is Presales (handleAfterInsert)', async () => {
    const tx = fakeTx({
      lead: { findFirst: vi.fn().mockResolvedValue({ customFields: { sf_Pre_Sales_Call_Count__c: 4 }, owner: { profile: { name: 'Presales' } } }) },
      callDetail: { count: vi.fn().mockResolvedValue(7) },
    });
    const writes = await leadCallCountWrites(tx as never, 't', 'lead-1');
    expect(field(writes, 'Call_Detail_Count__c')).toBe(7);
    expect(field(writes, 'Pre_Sales_Call_Count__c')).toBe(5);
    expect(field(writes, 'Sales_Call_Count__c')).toBeUndefined();
  });

  it('sets first-call TAT only when blank and the last attempt / contacted per call owner profile (callDetailsTAT)', async () => {
    const created = new Date('2026-12-01T10:00:00Z');
    const calls = [
      { createdAt: new Date('2026-12-01T10:30:00Z'), status: 'BUSY', owner: { profile: { name: 'Presales' } } },
      { createdAt: new Date('2026-12-01T11:00:00Z'), status: 'Ended', owner: { profile: { name: 'Presales' } } },
      { createdAt: new Date('2026-12-01T12:00:00Z'), status: 'Initiated', owner: { profile: { name: 'Sales' } } },
    ];
    const tx = fakeTx({
      lead: { findFirst: vi.fn().mockResolvedValue({ customFields: {}, createdAt: created }) },
      callDetail: { findMany: vi.fn().mockResolvedValue(calls) },
    });
    const writes = await leadCallTatWrites(tx as never, 't', 'lead-1');
    expect(field(writes, 'First_Call_Created__c')).toBe('2026-12-01T10:30:00.000Z');
    expect(field(writes, 'First_Call_Duration__c')).toBe(30);
    expect(field(writes, 'First_Call_Answered__c')).toBe('2026-12-01T11:00:00.000Z');
    expect(field(writes, 'First_Answered_Call_Duration__c')).toBe(60);
    expect(field(writes, 'pre_sales_last_attempt__c')).toBe('2026-12-01T11:00:00.000Z');
    expect(field(writes, 'pre_sales_last_contacted__c')).toBe('2026-12-01T11:00:00.000Z');
    expect(field(writes, 'sales_last_attempt__c')).toBe('2026-12-01T12:00:00.000Z');
    expect(field(writes, 'sales_last_contacted__c')).toBeUndefined();

    const already = fakeTx({
      lead: { findFirst: vi.fn().mockResolvedValue({ customFields: { sf_First_Call_Created__c: 'x', sf_First_Call_Answered__c: 'y' }, createdAt: created }) },
      callDetail: { findMany: vi.fn().mockResolvedValue(calls) },
    });
    const again = await leadCallTatWrites(already as never, 't', 'lead-1');
    expect(field(again, 'First_Call_Created__c')).toBeUndefined();
    expect(field(again, 'First_Call_Answered__c')).toBeUndefined();
  });

  it('sets the re-opened first-call fields only for Re-Opened leads, counting from Last_Re_Opened_Date__c', async () => {
    const tx = fakeTx({
      lead: { findFirst: vi.fn().mockResolvedValue({
        customFields: { sf_Lead_Type__c: 'Re-Opened', sf_Last_Re_Opened_Date__c: '2026-12-01T11:30:00.000Z' },
        createdAt: new Date('2026-11-01T00:00:00Z'),
      }) },
      callDetail: { findMany: vi.fn().mockResolvedValue([
        { createdAt: new Date('2026-12-01T11:00:00Z'), status: 'Ended', owner: null },
        { createdAt: new Date('2026-12-01T12:00:00Z'), status: 'COMPLETED', owner: null },
      ]) },
    });
    const writes = await leadCallTatWrites(tx as never, 't', 'lead-1');
    expect(field(writes, 'First_Call_Reopened_Date__c')).toBe('2026-12-01T12:00:00.000Z');
    expect(field(writes, 'First_Reopen_Duration__c')).toBe(30);
    expect(field(writes, 'First_Reopen_Answer_Duration__c')).toBe(30);
  });

  it('uses the approved status mapping for answered calls', () => {
    expect(['COMPLETED', 'Completed', 'Ended'].every(isAnsweredStatus)).toBe(true);
    expect(['Initiated', 'Calling', 'BUSY', 'NO_ANSWER'].some(isAnsweredStatus)).toBe(false);
  });
});

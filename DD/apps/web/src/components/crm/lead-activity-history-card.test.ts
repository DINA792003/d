import { describe, expect, it } from "vitest";
import {
  activityDescription,
  activityDetailRows,
  groupLeadCreationHistory,
  historyDescription,
  historyDetailRows,
  historyTitle,
  type ActivityEntry,
  type HistoryEntry,
} from "./lead-activity-history-card";

describe("booking history labels and details", () => {
  it("shows which booking fields changed and their old and new values", () => {
    const entry: HistoryEntry = {
      id: "history-1",
      action: "BOOKING_DETAILS_UPDATED",
      objectType: "Booking",
      newValues: {
        changes: [{
          field: "bankStatus",
          label: "Bank Status",
          oldValue: "Pending",
          newValue: "Approved",
        }],
      },
      createdAt: "2026-10-29T10:00:00.000Z",
    };

    expect(historyTitle(entry)).toBe("Booking Details Updated");
    expect(historyDescription(entry, () => "")).toBe("Changed booking information: Bank Status.");
    expect(historyDetailRows(entry, () => "")).toEqual([
      { label: "Bank Status", value: "Pending → Approved" },
    ]);
  });

  it("explains legacy booking edits even when previous and new values were not audited", () => {
    const entry: HistoryEntry = {
      id: "history-2",
      action: "UPDATE",
      objectType: "Booking",
      newValues: { updatedFields: ["bankStatus"] },
      createdAt: "2026-10-29T10:00:00.000Z",
    };

    expect(historyTitle(entry)).toBe("Booking Details Updated");
    expect(historyDescription(entry, () => "")).toBe("Changed booking information: Bank Status.");
    expect(historyDetailRows(entry, () => "")).toEqual([
      { label: "Bank Status", value: "Updated; previous and new values were not recorded." },
    ]);
  });

  it("describes a stage transition as a booking process instead of a generic update", () => {
    const entry: HistoryEntry = {
      id: "history-3",
      action: "UPDATE",
      objectType: "Booking",
      oldValues: { bookingStage: "NEW_BOOKING" },
      newValues: { bookingStage: "WELCOME_CALL" },
      createdAt: "2026-10-29T10:00:00.000Z",
    };

    expect(historyTitle(entry)).toBe("Booking Stage Changed");
    expect(historyDescription(entry, () => "")).toBe("Booking stage changed from NEW BOOKING to WELCOME CALL.");
  });
});

describe("Lead field history", () => {
  it("shows changed Lead fields in the workflow entry instead of only its generic description", () => {
    const activity: ActivityEntry = {
      id: "workflow-update",
      type: "WORKFLOW",
      feedType: "WORKFLOW",
      action: "UPDATE",
      objectType: "Lead",
      subject: "Record Updated",
      description: "Record details were updated.",
      oldValues: {
        firstName: "Old Name",
        customFields: {
          sf_Lead_Status__c: "New",
          Preferred_Location__c: "North",
        },
      },
      newValues: {
        firstName: "New Name",
        customFields: {
          sf_Lead_Status__c: "Qualified",
          Preferred_Location__c: "South",
        },
      },
      createdAt: "2026-12-02T09:49:00.000Z",
    };

    expect(activityDescription(activity)).toBe("Updated First Name, Lead Status, Preferred Location.");
    expect(activityDetailRows(activity, "System Admin")).toEqual([
      { label: "Recorded by", value: "System Admin" },
      { label: "Type", value: "Workflow" },
      { label: "First Name", value: "Old Name → New Name" },
      { label: "Lead Status", value: "New → Qualified" },
      { label: "Preferred Location", value: "North → South" },
      { label: "Description", value: "Record details were updated." },
    ]);
  });

  it("combines lead creation and initial round-robin field changes into one creation group", () => {
    const createdAt = "2026-12-02T09:36:03.000Z";
    const history: HistoryEntry[] = [
      {
        id: "created-first-approach",
        action: "SF_TRIGGER_RULE",
        objectType: "Lead",
        oldValues: { field: "sf_First_Approach_On__c", value: null },
        newValues: {
          salesforceField: "First_Approach_On__c",
          value: createdAt,
          event: "lead created",
        },
        createdAt,
      },
      {
        id: "created-reassigned-date",
        action: "SF_TRIGGER_RULE",
        objectType: "Lead",
        oldValues: { field: "sf_Re_assigned_date__c", value: null },
        newValues: {
          salesforceField: "Re_assigned_date__c",
          value: createdAt,
          event: "lead created",
        },
        createdAt,
      },
      {
        id: "round-robin-reassigned-date",
        action: "SF_TRIGGER_RULE",
        objectType: "Lead",
        oldValues: { field: "sf_Re_assigned_date__c", value: createdAt },
        newValues: {
          salesforceField: "Re_assigned_date__c",
          value: "2026-12-02T09:36:04.000Z",
          event: "lead assigned by Pre Sales round robin",
        },
        createdAt: "2026-12-02T09:36:04.000Z",
      },
      {
        id: "round-robin-assigned",
        action: "SF_TRIGGER_RULE",
        objectType: "Lead",
        oldValues: { field: "sf_Lead_Assigned__c", value: null },
        newValues: {
          salesforceField: "Lead_Assigned__c",
          value: true,
          event: "lead assigned by Pre Sales round robin",
        },
        createdAt: "2026-12-02T09:36:04.000Z",
      },
      {
        id: "round-robin-history",
        action: "RR_LEAD_ASSIGNED",
        objectType: "Lead",
        oldValues: { ownerId: "System Admin" },
        newValues: { ownerId: "Presales Test3", queueId: "queue-1", userType: "Pre Sales", projectId: "project-1" },
        createdAt: "2026-12-02T09:36:04.000Z",
      },
      {
        id: "later-lead-update",
        action: "SF_TRIGGER_RULE",
        objectType: "Lead",
        oldValues: { field: "sf_Lead_Status__c", value: "New" },
        newValues: {
          salesforceField: "Lead_Status__c",
          value: "Qualified",
          event: "lead updated",
        },
        createdAt: "2026-12-02T09:40:00.000Z",
      },
    ];

    const group = groupLeadCreationHistory(history, createdAt);

    expect(group?.entries.map((entry) => entry.id)).toEqual([
      "created-first-approach",
      "created-reassigned-date",
      "round-robin-reassigned-date",
      "round-robin-assigned",
    ]);
    expect(group?.changes).toEqual([
      { apiName: "First_Approach_On__c", label: "First Approach On", value: createdAt },
      { apiName: "Re_assigned_date__c", label: "Re Assigned Date", value: "2026-12-02T09:36:04.000Z" },
      { apiName: "Lead_Assigned__c", label: "Lead Assigned", value: true },
    ]);
    const roundRobinHistory = history.find((entry) => entry.id === "round-robin-history")!;
    expect(historyTitle(roundRobinHistory)).toBe("RR LEAD ASSIGNED");
    expect(historyDescription(roundRobinHistory, () => "")).toBe("Lead details updated.");
    expect(historyDetailRows(roundRobinHistory, () => "")).toEqual([
      { label: "Owner", value: "System Admin → Presales Test3" },
      { label: "Queue", value: "queue-1" },
      { label: "User Type", value: "Pre Sales" },
      { label: "Project", value: "project-1" },
    ]);
  });

  it("shows a field-oriented change instead of internal trigger-rule metadata", () => {
    const entry: HistoryEntry = {
      id: "history-sf-1",
      action: "SF_TRIGGER_RULE",
      objectType: "Lead",
      oldValues: { field: "sf_Lead_Status__c", value: "New" },
      newValues: {
        field: "sf_Lead_Status__c",
        salesforceField: "Lead_Status__c",
        value: "Qualified",
        ruleId: "LEAD.Status_Update",
        event: "lead updated",
        actor: "system",
      },
      createdAt: "2026-10-29T10:00:00.000Z",
    };

    expect(historyTitle(entry)).toBe("Lead Status");
    expect(historyDescription(entry, () => "")).toBe("Lead Status changed from New to Qualified.");
    expect(historyDetailRows(entry, () => "")).toEqual([
      { label: "Field", value: "Lead Status" },
      { label: "Original Value", value: "New" },
      { label: "New Value", value: "Qualified" },
    ]);
    expect(historyDetailRows(entry, () => "").some((row) => row.value.includes("__c"))).toBe(false);
  });

  it("preserves seconds when date-time field values differ within the same minute", () => {
    const entry: HistoryEntry = {
      id: "history-sf-2",
      action: "SF_TRIGGER_RULE",
      objectType: "Lead",
      oldValues: { field: "sf_First_Approach_On__c", value: "2026-12-02T07:37:42.000Z" },
      newValues: {
        salesforceField: "First_Approach_On__c",
        value: "2026-12-02T07:37:43.000Z",
      },
      createdAt: "2026-12-02T07:37:43.000Z",
    };

    const rows = historyDetailRows(entry, () => "");
    expect(rows[1].value).not.toBe(rows[2].value);
    expect(rows[1].value).not.toContain("T");
  });
});

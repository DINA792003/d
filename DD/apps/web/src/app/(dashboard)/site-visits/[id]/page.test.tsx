import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SiteVisitDetailPage from "./page";

const mocks = vi.hoisted(() => ({ get: vi.fn(), updateLayout: vi.fn(), getObject: vi.fn(), toast: vi.fn(), router: { push: vi.fn() }, admin: true }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "visit-1" }),
  useRouter: () => mocks.router,
}));
vi.mock("@/lib/api", () => ({
  siteVisitApi: { get: mocks.get, updateLayout: mocks.updateLayout },
  objectManagerApi: { getObject: mocks.getObject },
}));
vi.mock("@/contexts/auth-context", () => ({ useAuth: () => ({ isAdmin: mocks.admin }) }));
vi.mock("@/components/crm/list-view-control", () => ({ useRecordView: () => undefined }));
vi.mock("@/components/crm/site-visit-history-timeline", () => ({ SiteVisitHistoryTimeline: () => null }));
vi.mock("@/components/crm/complete-site-visit-dialog", () => ({
  CompleteSiteVisitDialog: () => null,
  emptyCompleteSiteVisitForm: () => ({}),
}));
vi.mock("@/components/crm/site-visit-schedule-fields", () => ({
  SiteVisitScheduleFields: () => null,
  emptySiteVisitScheduleFormValue: () => ({}),
  siteVisitScheduleIsFuture: () => false,
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }) }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.admin = true;
  mocks.get.mockResolvedValue({ data: { success: true, data: {
    id: "visit-1", siteVisitNumber: "SV-1", status: "COMPLETED", scheduledAt: "2026-01-01T04:30:00Z",
    createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z", customFields: {},
    leadId: "lead-1", lead: { id: "lead-1", firstName: "Example", lastName: "Lead" },
    projectId: "project-1", project: { id: "project-1", name: "Example Project" },
  } } });
  mocks.updateLayout.mockResolvedValue({ data: { success: true } });
  mocks.getObject.mockResolvedValue({ data: { data: {
    fields: [
      { id: "number", name: "siteVisitNumber", label: "Visit number", fieldType: "text", editable: false, isStandardField: true },
      { id: "lead", name: "leadId", label: "Lead", fieldType: "lookup", lookupObject: "Lead", editable: false, isStandardField: true },
      { id: "comments", name: "sf_Comments__c", label: "Comments", fieldType: "text", editable: true, isCustomField: true, isStandardField: false },
    ],
    assignedLayout: { name: "Assigned", sections: [{ name: "Configured details", fields: ["siteVisitNumber", "leadId", "sf_Comments__c"] }] },
  } } });
});

describe("Site Visit assigned layout", () => {
  it("shows stored native values and lets an admin edit and save a custom field on a completed visit", async () => {
    render(<SiteVisitDetailPage />);
    expect(await screen.findByText("Configured details")).toBeInTheDocument();
    expect(screen.getAllByText("SV-1").length).toBeGreaterThan(0);
    expect(screen.getByText("Example Lead")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByPlaceholderText("Enter comments..."), { target: { value: "Meeting notes" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.updateLayout).toHaveBeenCalledWith("visit-1", {
      customFields: { sf_Comments__c: "Meeting notes" },
    }));
  });

  it("does not offer historical editing to non-admin users", async () => {
    mocks.admin = false;
    render(<SiteVisitDetailPage />);
    expect(await screen.findByText("Configured details")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  });

  it("displays mapped values, edits mapped notes, and keeps linked Lead values read-only", async () => {
    const response = await mocks.get();
    response.data.data.mappedFields = { values: { sf_Comments__c: "Existing note", sf_Email__c: "lead@example.test" }, readOnly: ["sf_Email__c"] };
    const metadata = await mocks.getObject();
    const fields = metadata.data.data.fields;
    fields[2].validationRules = { siteVisitSource: "visit.notes" };
    fields.push({ id: "email", name: "sf_Email__c", label: "Email", fieldType: "email", editable: true, isCustomField: true, isStandardField: false, validationRules: { siteVisitSource: "lead.email" } });
    metadata.data.data.assignedLayout.sections[0].fields.push("sf_Email__c");
    render(<SiteVisitDetailPage />);
    expect(await screen.findByText("Existing note")).toBeInTheDocument();
    expect(screen.getByText("lead@example.test")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByPlaceholderText("Enter comments...")).toHaveValue("Existing note");
    expect(screen.queryByPlaceholderText("Enter email...")).not.toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("Enter comments..."), { target: { value: "Updated note" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.updateLayout).toHaveBeenCalledWith("visit-1", { customFields: { sf_Comments__c: "Updated note" } }));
  });

  it("shows the status picklist label while keeping workflow status read-only", async () => {
    const response = await mocks.get();
    response.data.data.status = "RESCHEDULED";
    const metadata = await mocks.getObject();
    metadata.data.data.fields.push({
      id: "status", name: "status", label: "Status", fieldType: "picklist", editable: false, isStandardField: true,
      picklistValues: ["SCHEDULED", "COMPLETED", "CANCELLED", "MISSED", "RESCHEDULED"].map((value) => ({
        id: value, label: value === "RESCHEDULED" ? "Moved" : value, value, isActive: true,
      })),
    });
    metadata.data.data.assignedLayout.sections[0].fields.push("status");
    render(<SiteVisitDetailPage />);
    await waitFor(() => expect(screen.getAllByText("Moved")).toHaveLength(2));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.queryByRole("combobox", { name: "Status" })).not.toBeInTheDocument();
  });
});

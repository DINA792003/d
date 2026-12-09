import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import FollowUpDetailPage from "./page";

const mocks = vi.hoisted(() => ({ get: vi.fn(), update: vi.fn(), getObject: vi.fn(), toast: vi.fn() }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "followup-1" }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/api", () => ({
  followUpApi: { get: mocks.get, update: mocks.update },
  objectManagerApi: { getObject: mocks.getObject },
}));
vi.mock("@/components/crm/list-view-control", () => ({ useRecordView: () => undefined }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }) }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockResolvedValue({ data: { success: true, data: {
    id: "followup-1", followUpNumber: "FU-1", title: "Original", description: "Note",
    dueDate: "2020-01-01T10:00:00.000Z", status: "MISSED", isCompleted: false, isMissed: true,
    customFields: { colour: "Blue" }, history: [],
  } } });
  mocks.update.mockResolvedValue({ data: { success: true } });
  mocks.getObject.mockResolvedValue({ data: { data: {
    fields: [
      { id: "title", name: "title", label: "Title", fieldType: "text", editable: true },
      { id: "colour", name: "colour", label: "Colour", fieldType: "text", editable: true, isCustomField: true, isStandardField: false },
      { id: "number", name: "followUpNumber", label: "Follow-up ID", fieldType: "text", editable: true, isCustomField: true },
    ],
    assignedLayout: { name: "Custom", sections: [{ name: "My assigned layout", fields: ["title", "colour", "followUpNumber"] }] },
  } } });
});

describe("Follow-up layout editing", () => {
  it("uses the assigned layout and saves only changed native and custom fields for an overdue follow-up", async () => {
    render(<FollowUpDetailPage />);
    expect(await screen.findByText("My assigned layout")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit follow-up information" }));
    fireEvent.change(screen.getByDisplayValue("Original"), { target: { value: "Updated" } });
    fireEvent.change(screen.getByDisplayValue("Blue"), { target: { value: "Green" } });
    expect(screen.queryByDisplayValue("FU-1")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith("followup-1", {
      title: "Updated", customFields: { colour: "Green" },
    }));
  });
});

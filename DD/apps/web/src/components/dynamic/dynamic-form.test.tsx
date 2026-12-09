import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DynamicForm } from "./dynamic-form";

vi.mock("./field-renderer", () => ({
  FieldRenderer: ({ field, value, onChange }: { field: { name: string }; value: string; onChange: (value: string) => void }) => (
    <button type="button" onClick={() => onChange("new-lead")}>{field.name}:{value || "empty"}</button>
  ),
}));

describe("DynamicForm related records", () => {
  it("clears related booking and receipt when the selected lead changes", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <DynamicForm
        fields={[
          { id: "lead", name: "leadId", label: "Lead", fieldType: "lookup" },
          { id: "booking", name: "bookingId", label: "Booking", fieldType: "lookup" },
          { id: "receipt", name: "receiptId", label: "Receipt", fieldType: "lookup" },
        ]}
        initialData={{ leadId: "old-lead", bookingId: "booking", receiptId: "receipt" }}
        relatedRecordLookups
        onSubmit={onSubmit}
      />,
    );
    fireEvent.click(screen.getByText("leadId:old-lead"));
    expect(screen.getByText("bookingId:empty")).toBeInTheDocument();
    expect(screen.getByText("receiptId:empty")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({
      leadId: "new-lead", bookingId: null, receiptId: null,
    }));
  });
});

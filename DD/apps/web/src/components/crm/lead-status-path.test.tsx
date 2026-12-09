import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LeadStatusPath } from "./lead-status-path";

const field = {
  fieldType: "picklist",
  picklistValues: [
    { value: "INCOMING", label: "Contacted", isActive: true },
    { value: "NEW", label: "New", isActive: true },
    { value: "LOST", label: "Hidden", isActive: false },
    { value: "BOOKED", label: "Booked", isActive: true },
  ],
};

describe("LeadStatusPath", () => {
  it("uses active object options in order, highlights the current value and stays read-only", () => {
    render(<LeadStatusPath status="INCOMING" field={field} />);

    const bar = screen.getByRole("list", { name: "Lead status: Contacted" });
    expect(within(bar).getAllByRole("listitem").map((item) => item.textContent))
      .toEqual(["Contacted", "New", "Booked"]);
    expect(screen.getByRole("listitem", { current: "step" })).toHaveTextContent("Contacted");
    expect(bar.querySelectorAll("button, a, [role='button'], [tabindex]")).toHaveLength(0);

    fireEvent.click(screen.getByText("Booked"));
    fireEvent.doubleClick(screen.getByText("Booked"));
    fireEvent.keyDown(bar, { key: "Enter" });
    expect(screen.getByRole("listitem", { current: "step" })).toHaveTextContent("Contacted");
    expect(bar).toHaveAttribute("title", "Status updates automatically.");
  });

  it("reports missing configuration or a current status absent from active options", () => {
    const { rerender } = render(<LeadStatusPath status="NEW" />);
    expect(screen.getByRole("alert")).toHaveTextContent("configuration is unavailable");
    rerender(<LeadStatusPath status="LOST" field={field} />);
    expect(screen.getByRole("alert")).toHaveTextContent("LOST");
  });
});

import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setTenantTimezone } from "@/lib/date-format";
import { FieldRenderer } from "./field-renderer";

afterEach(() => setTenantTimezone());

it("edits date-times in the tenant timezone rather than the browser timezone", () => {
  setTenantTimezone("Asia/Kolkata");
  const onChange = vi.fn();
  render(<FieldRenderer field={{ id: "due", name: "dueDate", label: "Due", fieldType: "dateTime" }} value="2026-01-01T04:30:00.000Z" onChange={onChange} />);
  const input = screen.getByDisplayValue("2026-01-01T10:00");
  fireEvent.change(input, { target: { value: "2026-01-01T11:00" } });
  expect(onChange).toHaveBeenCalledWith("2026-01-01T05:30:00.000Z");
});

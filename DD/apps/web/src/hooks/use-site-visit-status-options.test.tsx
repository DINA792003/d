import { renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useSiteVisitStatusOptions } from "./use-site-visit-status-options";

const mocks = vi.hoisted(() => ({ getObject: vi.fn() }));
vi.mock("@/lib/api", () => ({ objectManagerApi: { getObject: mocks.getObject } }));

it("uses configured Site Visit status labels and order", async () => {
  const choices = [
    { value: "COMPLETED", label: "Done" }, { value: "SCHEDULED", label: "Planned" },
    { value: "CANCELLED", label: "Cancelled" }, { value: "MISSED", label: "Missed" },
    { value: "RESCHEDULED", label: "Rescheduled" },
  ];
  mocks.getObject.mockResolvedValue({ data: { data: { fields: [{ name: "status", fieldType: "picklist", picklistValues: choices }] } } });
  const { result } = renderHook(() => useSiteVisitStatusOptions());
  await waitFor(() => expect(result.current.options).toEqual(choices));
  expect(result.current.labels.COMPLETED).toBe("Done");
});

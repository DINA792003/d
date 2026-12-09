import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { defaultPicklistValue, useUnitPicklists } from "./use-unit-picklists";

const api = vi.hoisted(() => ({ getObject: vi.fn() }));
vi.mock("@/lib/api", () => ({ objectManagerApi: { getObject: api.getObject } }));

afterEach(() => {
  vi.resetAllMocks();
});

it("loads active Unit options and defaults from Object Manager metadata", async () => {
  api.getObject.mockResolvedValue({
    data: {
      data: {
        fields: [
          {
            name: "Unit_Type__c",
            label: "Property Type",
            fieldType: "picklist",
            required: true,
            editable: true,
            visible: true,
            isActive: true,
            isSystemField: false,
            picklistValues: [
              { label: "Villa", value: "VILLA", isActive: true, isDefault: true, displayOrder: 1 },
              { label: "Old Type", value: "OLD", isActive: false, isDefault: false, displayOrder: 0 },
              { label: "Apartment", value: "APARTMENT", isActive: true, isDefault: false, displayOrder: 0 },
            ],
          },
          {
            name: "Status__c",
            label: "Availability",
            fieldType: "picklist",
            required: true,
            editable: true,
            visible: true,
            isActive: true,
            isSystemField: false,
            picklistValues: [
              { label: "Held", value: "ON_HOLD", isActive: true, isDefault: true, displayOrder: 0 },
            ],
          },
        ],
      },
    },
  });

  const { result } = renderHook(() => useUnitPicklists());

  await waitFor(() => expect(result.current.isLoading).toBe(false));
  expect(result.current.typeOptions.map((option) => option.value)).toEqual(["APARTMENT", "VILLA"]);
  expect(result.current.statusOptions.map((option) => option.value)).toEqual(["ON_HOLD"]);
  expect(defaultPicklistValue(result.current.typeField)).toBe("VILLA");
});

it("reports Object Manager load failures rather than using fixed options", async () => {
  api.getObject.mockRejectedValue(new Error("metadata offline"));

  const { result } = renderHook(() => useUnitPicklists());

  await waitFor(() => expect(result.current.isLoading).toBe(false));
  expect(result.current.error).toBe("metadata offline");
  expect(result.current.typeOptions).toEqual([]);
  expect(result.current.statusOptions).toEqual([]);
});

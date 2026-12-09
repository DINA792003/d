import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  search: vi.fn(),
  bookings: vi.fn(),
  receipts: vi.fn(),
}));
vi.mock("@/lib/api", () => ({
  searchApi: { search: api.search },
  bookingApi: { listForLead: api.bookings },
  receiptApi: { listForLead: api.receipts },
}));

import { searchRelatedRecord } from "./related-record-lookup";

describe("related record lookup", () => {
  beforeEach(() => { vi.resetAllMocks(); });

  it("searches accessible leads and shows their number and name", async () => {
    api.search.mockResolvedValue({ data: { success: true, data: [{ id: "lead-1", data: { leadNumber: "L-1", firstName: "A", lastName: "B" } }] } });
    expect(await searchRelatedRecord("leadId", "Le", null)).toEqual([{ id: "lead-1", label: "L-1 - A B" }]);
    expect(api.search).toHaveBeenCalledWith("Le", { types: "leads", limit: 20 });
  });

  it("requires a lead and searches bookings and receipts only for that lead", async () => {
    await expect(searchRelatedRecord("receiptId", "R", null)).rejects.toThrow("Select a Lead first.");
    api.bookings.mockResolvedValue({ data: { success: true, data: [{ id: "b1", bookingNumber: "B-1" }, { id: "b2", bookingNumber: "B-2" }] } });
    api.receipts.mockResolvedValue({ data: { success: true, data: [{ id: "r1", receiptNumber: "R-1" }] } });
    expect(await searchRelatedRecord("bookingId", "B-2", "lead-1")).toEqual([{ id: "b2", label: "B-2" }]);
    expect(await searchRelatedRecord("receiptId", "R-1", "lead-1")).toEqual([{ id: "r1", label: "R-1" }]);
    expect(api.bookings).toHaveBeenCalledWith("lead-1");
    expect(api.receipts).toHaveBeenCalledWith("lead-1");
  });

  it("propagates search failures instead of reporting no results", async () => {
    api.receipts.mockRejectedValue(new Error("Access denied"));
    await expect(searchRelatedRecord("receiptId", "R", "lead-1")).rejects.toThrow("Access denied");
    api.receipts.mockResolvedValue({ data: { success: false, error: "Unavailable" } });
    await expect(searchRelatedRecord("receiptId", "R", "lead-1")).rejects.toThrow("Unavailable");
  });
});

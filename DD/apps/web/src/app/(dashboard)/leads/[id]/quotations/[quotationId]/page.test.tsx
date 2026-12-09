import React from "react";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import QuotationRecordPage from "./page";

const api = vi.hoisted(() => ({
  listForLead: vi.fn(),
  getObject: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "lead-1", quotationId: "quotation-1" }),
}));

vi.mock("@/lib/api", () => ({
  quotationApi: { listForLead: api.listForLead },
  objectManagerApi: { getObject: api.getObject },
}));

vi.mock("@/contexts/auth-context", () => ({
  useAuth: () => ({ hasPermission: () => false, isAdmin: false, isSuperAdmin: false }),
}));

describe("QuotationRecordPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listForLead.mockResolvedValue({
      data: {
        data: [{
          id: "quotation-1",
          quotationNumber: "Q-001",
          status: "CONFIRMED",
          customerName: "Customer",
          projectName: "Project",
          unitNumber: "A-1",
          area: 1000,
          pricePerSqFt: 100,
          basePrice: 100000,
          plcAmount: 0,
          discountAmount: 0,
          totalPrice: 100000,
          paymentPlanName: "Standard",
          paymentPlan: { name: "Standard", installments: [] },
          confirmedAt: "2026-01-01T00:00:00.000Z",
        }],
      },
    });
    api.getObject.mockResolvedValue({
      data: {
        data: {
          fields: [{ id: "quotation-number", name: "quotationNumber", label: "Quotation Number", fieldType: "text", visible: true }],
          assignedLayout: { id: "quotation-layout", name: "Quotation Layout", sections: [{ name: "Quotation Information", fields: ["quotationNumber"] }] },
        },
      },
    });
  });

  it("renders the saved Quotation layout on the record page", async () => {
    render(<QuotationRecordPage />);

    expect(await screen.findByText("Quotation Information")).toBeInTheDocument();
    expect(screen.getByText("Quotation Number")).toBeInTheDocument();
    expect(screen.getAllByText("Q-001")).toHaveLength(2);
    expect(api.getObject).toHaveBeenCalledWith("Quotation");
  });
});

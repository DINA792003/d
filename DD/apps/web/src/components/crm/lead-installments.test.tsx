import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LeadInstallments } from "./lead-installments";

const api = vi.hoisted(() => ({
  listBookings: vi.fn(),
  listReceipts: vi.fn(),
  listRefunds: vi.fn(),
  getObject: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  bookingApi: { listForLead: api.listBookings },
  receiptApi: { listForLead: api.listReceipts, listRefundsForLead: api.listRefunds },
  objectManagerApi: { getObject: api.getObject },
}));

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

describe("LeadInstallments", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listBookings.mockResolvedValue({
      data: {
        data: [{
          id: "booking-1",
          bookingNumber: "B-001",
          status: "BOOKED",
          createdAt: "2026-01-01T00:00:00.000Z",
          quotation: {
            id: "quotation-1",
            quotationNumber: "Q-001",
            totalPrice: 1000,
            paymentPlanName: "Standard",
            paymentPlan: {
              installments: [{ milestone: "Foundation", percentage: 100, dueDays: 30 }],
            },
          },
        }],
      },
    });
    api.listReceipts.mockResolvedValue({ data: { data: [] } });
    api.listRefunds.mockResolvedValue({ data: { data: [] } });
    api.getObject.mockResolvedValue({
      data: {
        data: {
          fields: [{ id: "milestone", name: "milestone", label: "Milestone", fieldType: "text", visible: true }],
          assignedLayout: { id: "installment-layout", name: "Installment Layout", sections: [{ name: "Installment Information", fields: ["milestone"] }] },
        },
      },
    });
  });

  it("shows a schedule row using the PaymentInstallment assigned layout", async () => {
    render(<LeadInstallments leadId="lead-1" />);

    fireEvent.click(await screen.findByRole("button", { name: "Details" }));

    expect(await screen.findByText("Installment Information")).toBeInTheDocument();
    expect(screen.getAllByText("Foundation")).toHaveLength(2);
    expect(api.getObject).toHaveBeenCalledWith("PaymentInstallment");
  });
});

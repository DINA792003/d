import React from "react";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", () => ({
  bookingApi: { listForLead: vi.fn().mockResolvedValue({ data: { data: [{
    id: "booking", bookingNumber: "BK-1", status: "BOOKED", createdAt: "2020-01-01T00:00:00Z",
    quotation: {
      quotationNumber: "QT-1", totalPrice: 1000, paymentPlanName: "Plan",
      paymentPlan: {
        calculationMode: "VILLA_COST_V1", totalPaymentPlanAmount: 1200, remainingAmount: 1200,
        installments: [
          { milestone: "Existing dated fund", kind: "CORPUS_FUND", percentage: 0, dueDays: 30, stageDue: 100 },
          { milestone: "Corpus Fund", kind: "CORPUS_FUND", percentage: 0, stageDue: 100 },
          { milestone: "Handover", percentage: 100, dueDays: null, dueText: "7 days from the date of demand raise", stageDue: 1000 },
        ],
      },
    },
  }] } }) },
  receiptApi: {
    listForLead: vi.fn().mockResolvedValue({ data: { data: [] } }),
    listRefundsForLead: vi.fn().mockResolvedValue({ data: { data: [] } }),
  },
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import { LeadInstallments } from "@/components/crm/lead-installments";

describe("Corpus Fund installment dates", () => {
  it("keeps an undated charge pending and preserves dates on existing charges", async () => {
    render(<LeadInstallments leadId="lead" />);
    const undated = (await screen.findByText("Corpus Fund")).closest("tr");
    const dated = screen.getByText("Existing dated fund").closest("tr");
    expect(undated).not.toBeNull();
    expect(dated).not.toBeNull();
    expect(within(undated!).getByText("No due date")).toBeInTheDocument();
    expect(within(undated!).getByText("Pending")).toBeInTheDocument();
    expect(within(dated!).getByText("Overdue")).toBeInTheDocument();
    const textDue = screen.getByText("Handover").closest("tr");
    expect(textDue).not.toBeNull();
    expect(within(textDue!).getByText("7 days from the date of demand raise")).toBeInTheDocument();
    expect(within(textDue!).getByText("Pending")).toBeInTheDocument();
  });
});

import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LeadReceipts } from "./lead-receipts";

const api = vi.hoisted(() => ({
  listBookings: vi.fn(),
  listReceipts: vi.fn(),
  listRefunds: vi.fn(),
  receiptFields: vi.fn(),
  getObject: vi.fn(),
  createForLead: vi.fn(),
  createCustomerReceipt: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  bookingApi: { listForLead: api.listBookings },
  receiptApi: {
    listForLead: api.listReceipts,
    listRefundsForLead: api.listRefunds,
    createForLead: api.createForLead,
    createCustomerReceipt: api.createCustomerReceipt,
  },
  objectDefinitionApi: { fields: api.receiptFields },
  objectManagerApi: { getObject: api.getObject },
}));

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

describe("LeadReceipts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listBookings.mockResolvedValue({ data: { data: [] } });
    api.listRefunds.mockResolvedValue({ data: { data: [] } });
    api.receiptFields.mockResolvedValue({ data: { data: [] } });
    api.listReceipts.mockResolvedValue({
      data: {
        data: [{
          id: "receipt-1",
          receiptNumber: "R-001",
          receiptDate: "2026-01-01T00:00:00.000Z",
          receivedFrom: "Customer",
          amount: 1000,
          paymentMode: "Bank Transfer",
          receivedDate: "2026-01-01T00:00:00.000Z",
          approvalStatus: "APPROVED",
          kind: "CRM_PAYMENT",
          approvalStage: "COMPLETED",
          booking: {
            id: "booking-1",
            bookingNumber: "B-001",
            project: { name: "Project" },
            unit: { number: "A-1" },
          },
        }],
      },
    });
    api.getObject.mockResolvedValue({
      data: {
        data: {
          fields: [{ id: "receipt-number", name: "receiptNumber", label: "Receipt Number", fieldType: "text", visible: true }],
          assignedLayout: { id: "receipt-layout", name: "Receipt Layout", sections: [{ name: "Receipt Details", fields: ["receiptNumber"] }] },
        },
      },
    });
  });

  it("shows a receipt using its assigned layout without replacing the PDF action", async () => {
    render(<LeadReceipts leadId="lead-1" bookingId="booking-1" />);

    fireEvent.click(await screen.findByRole("button", { name: "View details" }));

    expect(await screen.findByText("Receipt Details")).toBeInTheDocument();
    expect(screen.getAllByText("R-001")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "PDF" })).toBeInTheDocument();
    expect(api.getObject).toHaveBeenCalledWith("Receipt");
  });

  it.each(["initial", "customer"])("submits a %s receipt without a transaction ID", async (kind) => {
    const booking = {
      id: "booking-1",
      bookingNumber: "B-001",
      status: "RESERVED",
      bookingAmount: 1000,
      firstApplicant: { name: "Customer" },
      project: { name: "Project" },
      unit: { number: "A-1" },
      quotation: { quotationNumber: "Q-1", area: 100, pricePerSqFt: 100, totalPrice: 10000 },
    };
    const existing = {
      id: "existing",
      receiptNumber: "R-001",
      receiptDate: "2026-01-01T00:00:00.000Z",
      receivedDate: "2026-01-01T00:00:00.000Z",
      receivedFrom: "Customer",
      paymentMode: "Bank Transfer",
      amount: 1000,
      approvalStatus: "APPROVED",
      kind: "MIS_SUBMISSION",
      misApprovalStatus: "APPROVED",
      booking: { id: "booking-1", bookingNumber: "B-001", project: booking.project, unit: booking.unit },
    };
    api.listBookings.mockResolvedValue({ data: { data: [booking] } });
    api.receiptFields.mockResolvedValue({
      data: { data: [{ name: "paymentMode", picklistValues: [{ value: "Bank Transfer", label: "Bank Transfer" }] }] },
    });
    api.listReceipts.mockResolvedValue({ data: { data: kind === "customer" ? [existing] : [] } });
    const created = { ...existing, id: "new", receiptNumber: "R-002", approvalStage: kind === "initial" ? "MIS" : "FINANCE" };
    api.createForLead.mockResolvedValue({ data: { data: created } });
    api.createCustomerReceipt.mockResolvedValue({ data: { data: created } });

    render(<LeadReceipts leadId="lead-1" />);
    const transactionInput = await screen.findByPlaceholderText("Optional payment transaction ID");
    expect(transactionInput).not.toBeRequired();
    fireEvent.change(screen.getByPlaceholderText(/Up to/), { target: { value: "500" } });

    if (kind === "initial") {
      fireEvent.click(screen.getByRole("button", { name: "Generate Receipt" }));
      fireEvent.click(screen.getByRole("button", { name: "Send to MIS" }));
      await waitFor(() => expect(api.createForLead).toHaveBeenCalledWith("lead-1", expect.objectContaining({ transactionId: "" })));
    } else {
      fireEvent.click(screen.getByRole("button", { name: "Send to Finance" }));
      await waitFor(() => expect(api.createCustomerReceipt).toHaveBeenCalledWith("lead-1", "booking-1", expect.objectContaining({ transactionId: "" })));
    }
  });
});

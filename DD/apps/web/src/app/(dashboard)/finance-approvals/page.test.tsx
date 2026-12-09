import * as React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import FinanceApprovalsPage from "./page";

const api = vi.hoisted(() => ({
  listFinanceApprovals: vi.fn(),
  reviewFinanceApproval: vi.fn(),
}));
const toast = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api", () => ({ receiptApi: api }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));

function receipt(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id: `receipt-${id}`,
    receiptNumber: `RC-${id}`,
    amount: 5000,
    receivedFrom: "Payer",
    paymentMode: "UPI",
    transactionId: "TX-1",
    approvalStatus: "PENDING_APPROVAL",
    approvalStage: "FINANCE",
    kind: "CRM_PAYMENT",
    approvalSubmittedAt: "2026-11-28T10:00:00Z",
    financeApprovalStatus: "PENDING_APPROVAL",
    lead: { id: `lead-${id}`, leadNumber: `LN-${id}`, lastName: "Customer" },
    booking: {
      bookingNumber: `BK-${id}`,
      status: "BOOKED",
      project: { name: "Sunrise" },
      unit: { number: "6" },
      quotation: {
        quotationNumber: "QT-1",
        customerName: "Customer",
        totalPrice: 10000,
        siteVisit: { status: "COMPLETED", completedAt: "2026-11-27T10:00:00Z" },
      },
    },
    createdBy: { firstName: "Sales", lastName: "User" },
    ...overrides,
  };
}

describe("Finance approvals", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.reviewFinanceApproval.mockResolvedValue({});
  });

  it("filters and paginates the finance queue without treating MIS-waiting receipts as reviewed", async () => {
    const receipts = Array.from({ length: 11 }, (_, index) => receipt(index + 1));
    receipts.push(receipt(12, { approvalStage: "MIS", financeApprovalStatus: null }));
    receipts.push(receipt(13, { approvalStage: "COMPLETED", approvalStatus: "APPROVED", financeApprovalStatus: "APPROVED" }));
    api.listFinanceApprovals.mockResolvedValue({ data: { data: receipts } });
    render(<FinanceApprovalsPage />);

    expect(await screen.findByRole("table", { name: "Finance receipt approvals" })).toBeInTheDocument();
    expect(screen.getByText("Showing 1–10 of 13")).toBeInTheDocument();
    expect(screen.getAllByText(/COMPLETED ·/).length).toBe(10);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("RC-12")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "REVIEWED" } });
    expect(screen.getByText("RC-13")).toBeInTheDocument();
    expect(screen.queryByText("RC-12")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "BK-13" } });
    expect(screen.getByText("RC-13")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reset filters" }));
    expect(screen.getByText("Showing 1–10 of 13")).toBeInTheDocument();
  });

  it("reviews a pending receipt with its note from the details dialog and refreshes the status", async () => {
    const pending = receipt(1);
    const approved = receipt(1, { approvalStage: "COMPLETED", approvalStatus: "APPROVED", financeApprovalStatus: "APPROVED" });
    api.listFinanceApprovals
      .mockResolvedValueOnce({ data: { data: [pending] } })
      .mockResolvedValueOnce({ data: { data: [approved] } });
    render(<FinanceApprovalsPage />);

    fireEvent.click(await screen.findByRole("button", { name: "View Details" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/TX-1/)).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: /View Lead/ })).toHaveAttribute("href", "/leads/lead-1");
    fireEvent.change(within(dialog).getByLabelText("Finance note (optional)"), { target: { value: " Checked " } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));

    await waitFor(() => expect(api.reviewFinanceApproval).toHaveBeenCalledWith("receipt-1", { decision: "APPROVE", note: "Checked" }));
    await waitFor(() => expect(within(dialog).queryByRole("button", { name: "Approve" })).not.toBeInTheDocument());
    expect(within(dialog).getByText("Final status: APPROVED")).toBeInTheDocument();
  });

  it("does not offer finance actions while MIS review is pending", async () => {
    api.listFinanceApprovals.mockResolvedValue({ data: { data: [receipt(2, { approvalStage: "MIS", financeApprovalStatus: null })] } });
    render(<FinanceApprovalsPage />);

    fireEvent.click(await screen.findByRole("button", { name: "View Details" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/awaiting MIS approval/)).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Reject" })).not.toBeInTheDocument();
  });
});

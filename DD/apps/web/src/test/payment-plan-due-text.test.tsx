import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  list: vi.fn().mockResolvedValue({ data: { data: [] } }),
  create: vi.fn().mockResolvedValue({ data: { success: true } }),
}));

vi.mock("@/lib/api", () => ({ paymentPlanApi: api }));
vi.mock("@/contexts/auth-context", () => ({ useAuth: () => ({ isAdmin: true, isSuperAdmin: false }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import PaymentPlansPage from "@/app/(dashboard)/setup/customization/payment-plans/page";

describe("payment plan due terms", () => {
  it("saves a text due term without a numeric due date", async () => {
    render(<PaymentPlansPage />);
    fireEvent.click(await screen.findByRole("button", { name: /new plan/i }));
    fireEvent.change(screen.getByLabelText("Plan name *"), { target: { value: "Construction" } });
    fireEvent.change(screen.getByLabelText("Milestone 1 name"), { target: { value: "Handover" } });
    fireEvent.change(screen.getByLabelText("Milestone 1 percentage"), { target: { value: "100" } });
    fireEvent.change(screen.getByLabelText("Milestone 1 due days or text"), { target: { value: "7 days from the date of demand raise" } });
    fireEvent.click(screen.getByRole("button", { name: /save plan/i }));
    await waitFor(() => expect(api.create).toHaveBeenCalledWith(expect.objectContaining({
      milestones: [expect.objectContaining({ dueDays: null, dueText: "7 days from the date of demand raise" })],
    })));
  });
});

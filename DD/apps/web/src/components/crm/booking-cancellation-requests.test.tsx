import * as React from "react";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BookingCancellationRequests } from "./booking-cancellation-requests";

const mocks = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("@/lib/api", () => ({ bookingApi: { listCancellationRequests: mocks.list } }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

describe("BookingCancellationRequests", () => {
  beforeEach(() => {
    mocks.list.mockReset();
  });

  it("shows an empty message for a cancellation-only reviewer", async () => {
    mocks.list.mockResolvedValue({ data: { data: [] } });
    render(<BookingCancellationRequests showEmpty />);
    expect(await screen.findByText("No booking cancellation requests are pending.")).toBeTruthy();
  });

  it("reports a load failure instead of presenting it as an empty queue", async () => {
    mocks.list.mockRejectedValue(new Error("Service unavailable"));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      render(<BookingCancellationRequests showEmpty />);
      expect(await screen.findByRole("alert")).toHaveTextContent("Cancellation requests could not be loaded.");
    } finally {
      consoleError.mockRestore();
    }
  });
});

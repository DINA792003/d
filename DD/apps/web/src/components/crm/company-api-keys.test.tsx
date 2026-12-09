import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ get: vi.fn(), generate: vi.fn(), toast: vi.fn() }));
vi.mock("@/contexts/auth-context", () => ({ useAuth: () => ({ isSuperAdmin: true }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock("@/lib/api", () => ({
  companyApi: { apiKey: { get: mocks.get, generate: mocks.generate } },
}));

import { CompanyApiKeys } from "./company-api-keys";

const pending = {
  id: "key-1", name: "Default", keyPrefix: "pending_example",
  status: "pending_reveal", scopes: [], needsRegenerate: true,
};
const active = {
  id: "key-2", name: "Default", keyPrefix: "dct_live_example",
  status: "active", scopes: [], needsRegenerate: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockResolvedValue({ data: { success: true, data: { apiKey: pending } } });
  mocks.generate.mockResolvedValue({ data: { success: true, data: active } });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("company API key recovery", () => {
  it("shows a replacement action instead of revealing an unrecoverable pending key", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<CompanyApiKeys tenantId="tenant-1" />);
    expect(await screen.findByText("Not generated")).toBeInTheDocument();
    expect(screen.getByText(/This key cannot be shown/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Generate key/ }));
    await waitFor(() => expect(mocks.generate).toHaveBeenCalledWith("tenant-1"));
    expect(await screen.findByRole("button", { name: "Show" })).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
  });

  it("preserves the pending key if replacement is cancelled", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<CompanyApiKeys tenantId="tenant-1" />);
    fireEvent.click(await screen.findByRole("button", { name: /Generate key/ }));
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Show" })).not.toBeInTheDocument();
  });
});

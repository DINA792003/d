import React from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  auth: { isLoading: false, isAuthenticated: true, isSuperAdmin: false, tenant: { id: "tenant-1" } },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams("tenantId=tenant-2"),
}));
vi.mock("@/contexts/auth-context", () => ({ useAuth: () => mocks.auth }));
vi.mock("@/components/crm/company-api-keys", () => ({
  CompanyApiKeys: ({ tenantId }: { tenantId: string }) => <div>Keys for {tenantId}</div>,
}));

import ApiAccessPage from "./page";

beforeEach(() => {
  mocks.replace.mockReset();
  mocks.auth.isLoading = false;
  mocks.auth.isAuthenticated = true;
  mocks.auth.isSuperAdmin = false;
});
afterEach(cleanup);

describe("API access page", () => {
  it("redirects non-super admins without displaying company keys", async () => {
    render(<ApiAccessPage />);
    expect(screen.queryByText(/Keys for/)).not.toBeInTheDocument();
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/home"));
  });

  it("shows the selected company's keys to a super admin", () => {
    mocks.auth.isSuperAdmin = true;
    render(<ApiAccessPage />);
    expect(screen.getByText("Keys for tenant-2")).toBeInTheDocument();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("redirects unauthenticated visitors to login", async () => {
    mocks.auth.isAuthenticated = false;
    render(<ApiAccessPage />);
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/login?redirect=/setup/integrations/api-access"));
  });
});

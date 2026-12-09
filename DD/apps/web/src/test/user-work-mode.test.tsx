import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  list: vi.fn(),
  setWorkMode: vi.fn(),
  toast: vi.fn(),
  canEdit: true,
}));

vi.mock("@/lib/api", () => ({
  userApi: { list: state.list, setWorkMode: state.setWorkMode },
  roleApi: { list: vi.fn().mockResolvedValue({ data: { data: [] } }) },
  profileApi: { list: vi.fn().mockResolvedValue({ data: { data: [] } }) },
  newPermissionSetApi: {}, userPermissionApi: {}, effectivePermissionApi: {}, permissionApi: {},
  permissionSetGroupApi: {}, userPermissionSetGroupApi: {}, presenceApi: {},
  getSessionToken: vi.fn(), rememberOriginalSession: vi.fn(), restoreSuperadminSession: vi.fn(),
}));
vi.mock("@/contexts/auth-context", () => ({
  useAuth: () => ({ refresh: vi.fn(), tenant: {}, user: { id: "admin-1" }, isAdmin: true, isSuperAdmin: false, hasPermission: () => state.canEdit }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: state.toast }) }));
vi.mock("@/components/crm/logged-in-badge", () => ({ LoggedInBadge: () => null }));

import UsersPage from "../app/(dashboard)/setup/general/users/page";

beforeEach(() => {
  vi.clearAllMocks();
  state.canEdit = true;
  state.list.mockResolvedValue({ data: { data: [{ id: "user-1", firstName: "Sales", lastName: "User", email: "sales@example.com", phone: "123", isActive: true, workMode: true, roles: [] }] } });
  state.setWorkMode.mockResolvedValue({ data: { success: true } });
});

describe("User WorkMode", () => {
  it("saves changes through the WorkMode endpoint", async () => {
    render(<UsersPage />);
    const toggle = await screen.findByRole("switch", { name: "WorkMode for Sales User" });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    fireEvent.click(toggle);
    await waitFor(() => expect(state.setWorkMode).toHaveBeenCalledWith("user-1", false));
  });

  it("does not allow users without edit permission to change it", async () => {
    state.canEdit = false;
    render(<UsersPage />);
    expect(await screen.findByRole("switch", { name: "WorkMode for Sales User" })).toBeDisabled();
  });
});

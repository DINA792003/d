import React from "react";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  deletePermission: false,
  modifyAll: false,
  me: vi.fn(),
  heartbeat: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  bootstrapSession: vi.fn(async () => true),
  broadcastAuthSessionEvent: vi.fn(),
  redirectToLoginAfterLogout: vi.fn(),
  subscribeToAuthSessionEvents: () => () => undefined,
  SESSION_IDLE_TIMEOUT_MS: 120_000,
  SESSION_ACTIVITY_STORAGE_PREFIX: "crm-session-last-activity:",
  authApi: {
    me: (...args: unknown[]) => state.me(...args),
    heartbeat: (...args: unknown[]) => state.heartbeat(...args),
    logout: vi.fn(),
  },
  clearSessionToken: vi.fn(),
  getSessionLastActivity: () => Date.now(),
  getSessionToken: () => "session-token",
  getSessionTokenExpiry: () => Date.now() + 60 * 60 * 1000,
  impersonationApi: { exit: vi.fn() },
  impersonationMeta: () => null,
  recordSessionActivity: vi.fn(),
  redirectToLoginAfterSessionExpiry: vi.fn(),
  refreshSessionToken: vi.fn(),
  leadApi: { statuses: vi.fn(async () => ({ data: { data: [] } })) },
}));

vi.mock("@/lib/date-format", () => ({ setTenantTimezone: vi.fn() }));

import { AuthProvider, useAuth } from "./auth-context";

function LeadDeletePermissionProbe() {
  const { hasPermission } = useAuth();
  return <div>{String(hasPermission("Lead", "delete"))}</div>;
}

describe("Lead delete permission", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-24T00:00:00.000Z"));
    state.deletePermission = false;
    state.modifyAll = false;
    state.me.mockImplementation(async () => ({
      data: {
        success: true,
        data: {
          idleTimeoutSeconds: 600,
          user: { id: "user-1", email: "user@example.test", firstName: "Test", lastName: "User" },
          profile: null,
          roles: [],
          permissions: {
            Lead: {
              create: true,
              read: true,
              update: true,
              delete: state.deletePermission,
              viewAll: false,
              modifyAll: state.modifyAll,
            },
          },
          effectivePermissions: [],
          effectivePermissionsByModule: {},
          hasFullAccess: false,
          tenant: { id: "tenant-1", name: "Test Tenant", slug: "test-tenant" },
        },
      },
    }));
    state.heartbeat.mockResolvedValue({
      data: { data: { nextInMs: 30_000, idleTimeoutSeconds: 600 } },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    { deletePermission: false, modifyAll: true, expected: "false" },
    { deletePermission: true, modifyAll: false, expected: "true" },
  ])(
    "requires the explicit Delete flag (delete=$deletePermission, modifyAll=$modifyAll)",
    async ({ deletePermission, modifyAll, expected }) => {
      state.deletePermission = deletePermission;
      state.modifyAll = modifyAll;

      const view = render(<AuthProvider><LeadDeletePermissionProbe /></AuthProvider>);
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(screen.getByText(expected)).toBeInTheDocument();
      view.unmount();
    },
  );
});

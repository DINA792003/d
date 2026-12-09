import React from "react";
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  idleTimeoutSeconds: 600,
  lastActivity: 0,
  me: vi.fn(),
  heartbeat: vi.fn(),
  logout: vi.fn(),
  redirect: vi.fn(),
  clearToken: vi.fn(),
  authSessionHandler: null as ((type: "logout" | "session-changed") => void) | null,
}));

vi.mock("@/lib/api", () => ({
  SESSION_IDLE_TIMEOUT_MS: 120_000,
  SESSION_ACTIVITY_STORAGE_PREFIX: "crm-session-last-activity:",
  authApi: {
    me: (...args: unknown[]) => state.me(...args),
    heartbeat: (...args: unknown[]) => state.heartbeat(...args),
    logout: (...args: unknown[]) => state.logout(...args),
  },
  bootstrapSession: vi.fn(async () => true),
  broadcastAuthSessionEvent: vi.fn(),
  subscribeToAuthSessionEvents: (handler: (type: "logout" | "session-changed") => void) => {
    state.authSessionHandler = handler;
    return () => {
      state.authSessionHandler = null;
    };
  },
  clearSessionToken: () => state.clearToken(),
  getSessionLastActivity: () => state.lastActivity,
  getSessionToken: () => "session-token",
  getSessionTokenExpiry: () => Date.now() + 60 * 60 * 1000,
  impersonationApi: { exit: vi.fn() },
  impersonationMeta: () => null,
  recordSessionActivity: vi.fn((_userId?: string, timestamp?: number) => {
    state.lastActivity = timestamp ?? Date.now();
  }),
  redirectToLoginAfterSessionExpiry: () => state.redirect(),
  redirectToLoginAfterLogout: () => state.redirect(),
  refreshSessionToken: vi.fn(),
  leadApi: { statuses: vi.fn(async () => ({ data: { data: [] } })) },
}));

vi.mock("@/lib/date-format", () => ({ setTenantTimezone: vi.fn() }));

import { AuthProvider } from "./auth-context";

describe("session idle timeout", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-18T08:00:00.000Z"));
    state.idleTimeoutSeconds = 600;
    state.lastActivity = Date.now();
    state.authSessionHandler = null;
    state.me.mockClear();
    state.clearToken.mockClear();
    state.redirect.mockClear();
    state.me.mockResolvedValue({
      data: {
        success: true,
        data: {
          idleTimeoutSeconds: state.idleTimeoutSeconds,
          user: { id: "user-1", email: "user@example.test", firstName: "Test", lastName: "User" },
          profile: null,
          roles: [],
          permissions: {},
          effectivePermissions: [],
          effectivePermissionsByModule: {},
          hasFullAccess: false,
          tenant: { id: "tenant-1", name: "Test Tenant", slug: "test-tenant" },
        },
      },
    });
    state.heartbeat.mockImplementation(async () => ({
      data: { data: { nextInMs: 30_000, idleTimeoutSeconds: state.idleTimeoutSeconds } },
    }));
    state.logout.mockResolvedValue({ data: { success: true } });
    state.logout.mockClear();
    state.redirect.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("signs out after the configured 10-minute idle timeout", async () => {
    const view = render(<AuthProvider><div>CRM</div></AuthProvider>);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(state.heartbeat).toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(599_999);
    });
    expect(state.logout).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
      await Promise.resolve();
    });
    expect(state.logout).toHaveBeenCalledTimes(1);
    expect(state.redirect).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it("keeps the session alive when another tab reports activity for the same user", async () => {
    const view = render(<AuthProvider><div>CRM</div></AuthProvider>);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(599_000);
    });
    expect(state.logout).not.toHaveBeenCalled();
    const activityAt = Date.now();
    await act(async () => {
      window.dispatchEvent(new StorageEvent("storage", {
        key: "crm-session-last-activity:user-1",
        newValue: String(activityAt),
      }));
    });
    expect(state.lastActivity).toBe(activityAt);
    expect(state.logout).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(599_999);
    });
    expect(state.logout).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
      await Promise.resolve();
    });
    expect(state.logout).toHaveBeenCalledTimes(1);
    expect(state.redirect).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it("reloads the authenticated user when another tab changes the profile session", async () => {
    const view = render(<AuthProvider><div>CRM</div></AuthProvider>);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(state.me).toHaveBeenCalledTimes(1);

    await act(async () => {
      state.authSessionHandler?.("session-changed");
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(state.me).toHaveBeenCalledTimes(2);
    view.unmount();
  });

  it("does not immediately log out after another tab switches the browser session", async () => {
    const view = render(<AuthProvider><div>CRM</div></AuthProvider>);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    state.clearToken.mockImplementation(() => { state.lastActivity = 0; });

    await act(async () => {
      state.authSessionHandler?.("session-changed");
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(state.lastActivity).toBe(Date.now());
    expect(state.logout).not.toHaveBeenCalled();
    view.unmount();
    state.clearToken.mockReset();
  });

  it("clears local authentication and redirects when another tab logs out", async () => {
    const view = render(<AuthProvider><div>CRM</div></AuthProvider>);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      state.authSessionHandler?.("logout");
    });

    expect(state.clearToken).toHaveBeenCalledTimes(1);
    expect(state.redirect).toHaveBeenCalledTimes(1);
    view.unmount();
  });

});

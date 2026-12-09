import React from "react";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  canReadProfiles: true,
  payload: {
    onlineCount: 2,
    totalUsers: 5,
    loggedOut: 3,
    byProfile: [{ profile: "Sales", count: 2 }],
    users: [],
  },
  status: "live" as "live" | "reconnecting",
  list: vi.fn(),
}));

vi.mock("@/contexts/auth-context", () => ({
  useAuth: () => ({ isSuperAdmin: false, hasEffectivePermission: () => state.canReadProfiles }),
}));
vi.mock("@/components/crm/use-active-users", () => ({
  useActiveUsers: () => ({ payload: state.payload, status: state.status }),
}));
vi.mock("@/lib/api", () => ({ profileApi: { list: state.list } }));

import { HomePresenceCards, HomeSummaryKpi } from "./home-summary-cards";

beforeEach(() => {
  state.canReadProfiles = true;
  state.status = "live";
  state.payload = { onlineCount: 2, totalUsers: 5, loggedOut: 3, byProfile: [{ profile: "Sales", count: 2 }], users: [] };
  state.list.mockReset();
  state.list.mockImplementation(({ page }: { page: number }) => Promise.resolve({
    data: {
      data: page === 1 ? [{ name: "Sales" }] : [{ name: "Support" }],
      pagination: { totalPages: 2 },
    },
  }));
});
afterEach(cleanup);

describe("home summary cards", () => {
  it("shows all profile pages, zero counts, and live unique-user percentages", async () => {
    const { rerender } = render(<HomePresenceCards />);
    expect(await screen.findByText("Support")).toBeInTheDocument();
    expect(state.list).toHaveBeenCalledTimes(2);
    const profileCard = screen.getByRole("heading", { name: "Profile-wise Active Users" }).closest("section")!;
    expect(within(profileCard).getByText("Sales").parentElement).toHaveTextContent("2");
    expect(within(profileCard).getByText("Support").parentElement).toHaveTextContent("0");
    expect(screen.getByRole("img", { name: "2 online and 3 offline out of 5 users" })).toBeInTheDocument();
    expect(screen.getByText("2 (40.0%)").parentElement).toHaveTextContent("Online");
    expect(screen.getByText("3 (60.0%)").parentElement).toHaveTextContent("Offline");
    expect(screen.queryByRole("link", { name: /View Profile Details/ })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Profile active user counts" })).toHaveClass("overflow-y-auto", "pr-4");
    expect(screen.getByRole("link", { name: /View active sessions/ })).toHaveAttribute("href", "/setup/general/users/active-sessions");

    state.payload = { onlineCount: 0, totalUsers: 0, loggedOut: 0, byProfile: [], users: [] };
    state.status = "reconnecting";
    rerender(<HomePresenceCards />);
    expect(screen.getByRole("img", { name: "0 online and 0 offline out of 0 users" })).toBeInTheDocument();
    expect(screen.getAllByText("0 (0.0%)")).toHaveLength(2);
    expect(screen.getByText("Reconnecting...")).toBeInTheDocument();
    expect(within(profileCard).getByText("Sales").parentElement).toHaveTextContent("0");
  });

  it("does not fetch or link to profiles without profile permission", () => {
    state.canReadProfiles = false;
    render(<HomePresenceCards />);
    expect(state.list).not.toHaveBeenCalled();
    expect(screen.getByText("Profile access required.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /View Profile Details/ })).not.toBeInTheDocument();
  });

  it("reports profile load failures rather than showing zero counts", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    state.list.mockRejectedValue(new Error("network error"));
    render(<HomePresenceCards />);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Unable to load profiles."));
    error.mockRestore();
  });

  it("shows an unavailable KPI instead of a fabricated count", () => {
    render(<HomeSummaryKpi kind="follow-ups" value={null} />);
    expect(screen.getByText("Unavailable")).toBeInTheDocument();
  });
});

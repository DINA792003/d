import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  get: vi.fn(),
  update: vi.fn(),
  canEdit: true,
}));

vi.mock("@/lib/api", () => ({
  userApi: { getOwnWorkMode: state.get, setWorkMode: state.update },
}));
vi.mock("@/contexts/auth-context", () => ({
  useAuth: () => ({ user: { id: "user-1" }, tenant: { id: "tenant-1" }, hasPermission: () => state.canEdit }),
}));

import { HomeWorkMode } from "./home-work-mode";

beforeEach(() => {
  vi.clearAllMocks();
  state.canEdit = true;
  state.get.mockResolvedValue({ data: { data: { workMode: true } } });
  state.update.mockResolvedValue({ data: { data: { workMode: false } } });
});

describe("Home WorkMode", () => {
  it("shows and updates the signed-in user's availability", async () => {
    render(<HomeWorkMode />);
    const toggle = screen.getByRole("switch", { name: "WorkMode" });
    await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "true"));
    fireEvent.click(toggle);
    await waitFor(() => expect(state.update).toHaveBeenCalledWith("user-1", false));
    await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "false"));
    expect(screen.getByText("Unavailable")).toBeInTheDocument();
  });

  it("shows status but prevents changes without user edit permission", async () => {
    state.canEdit = false;
    render(<HomeWorkMode />);
    const toggle = screen.getByRole("switch", { name: "WorkMode" });
    await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "true"));
    expect(toggle).toBeDisabled();
  });

  it("reports failed updates and requires a refresh before retrying", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    state.update.mockRejectedValue(new Error("network error"));
    render(<HomeWorkMode />);
    const toggle = screen.getByRole("switch", { name: "WorkMode" });
    await waitFor(() => expect(toggle).toBeEnabled());
    fireEvent.click(toggle);
    expect(await screen.findByRole("alert")).toHaveTextContent("Unable to update WorkMode.");
    expect(toggle).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /Retry/ }));
    await waitFor(() => expect(toggle).toBeEnabled());
    log.mockRestore();
  });
});

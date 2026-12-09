import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));

import { ReportFolderSharing } from "./report-folder-sharing";

const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => ({ success: true, data }) });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("ReportFolderSharing", () => {
  it("searches subordinate roles, selects multiple principals and submits the requested access", async () => {
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      if (input.includes("/principals/search")) return ok([{ id: "role-1", name: "Sales" }, { id: "role-2", name: "Support" }]);
      if (init?.method === "POST") return ok([]);
      return ok([{ id: "owner", principalType: "USER", principalId: "owner", name: "Owner", email: "owner@example.test", accessLevel: "MANAGE", protected: true, reason: "Owner" }]);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<ReportFolderSharing folder={{ id: "folder-1", tenantId: "tenant-1", name: "Sales" }} onClose={vi.fn()} />);
    expect(await screen.findByText("owner@example.test")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Access for Owner" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Remove access for Owner" })).toBeDisabled();
    expect(screen.getByRole("option", { name: /Public Groups/ })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Share With"), { target: { value: "ROLE_SUBORDINATES" } });
    fireEvent.change(screen.getByLabelText("Names"), { target: { value: "sa" } });
    fireEvent.click(await screen.findByRole("button", { name: "Sales" }));
    fireEvent.change(screen.getByLabelText("Names"), { target: { value: "su" } });
    fireEvent.click(await screen.findByRole("button", { name: "Support" }));
    fireEvent.change(screen.getByLabelText("Access"), { target: { value: "EDIT" } });
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/report-folders/folder-1/shares?tenantId=tenant-1"),
      expect.objectContaining({ method: "POST", body: JSON.stringify({ principalType: "ROLE_SUBORDINATES", principalIds: ["role-1", "role-2"], accessLevel: "EDIT" }) }),
    ));
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("folderId=folder-1&type=ROLE"), expect.anything());
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Folder shared" })));
  });

  it("shows failed updates without changing the displayed access", async () => {
    const fetchMock = vi.fn(async (_input: string, init?: RequestInit) => {
      if (init?.method === "PATCH") return { ok: false, status: 403, json: async () => ({ success: false, error: "Access denied" }) };
      return ok([{ id: "share-1", principalType: "USER", principalId: "user-1", name: "Ada", email: "ada@example.test", accessLevel: "VIEW", protected: false }]);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<ReportFolderSharing folder={{ id: "folder-1", tenantId: "tenant-1", name: "Sales" }} onClose={vi.fn()} />);
    const control = await screen.findByRole("combobox", { name: "Access for Ada" });
    fireEvent.change(control, { target: { value: "MANAGE" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Access denied");
    expect(control).toHaveValue("VIEW");
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive" }));
  });
});

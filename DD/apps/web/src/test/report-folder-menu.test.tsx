import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  search: "section=folders&folderView=all",
  exportReport: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/reports",
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock("@/contexts/auth-context", () => ({
  useAuth: () => ({ hasEffectivePermission: () => true, hasFullAccess: false, isSuperAdmin: false, tenant: { id: "tenant-1" } }),
}));
vi.mock("@/lib/api", () => ({ companyApi: {}, reportApi: { export: mocks.exportReport } }));
vi.mock("@/components/ui/dropdown-menu", async () => {
  const React = await import("react");
  const Context = React.createContext({ open: false, toggle: () => {} });
  return {
    DropdownMenu: ({ children }: { children: React.ReactNode }) => {
      const [open, setOpen] = React.useState(false);
      return <Context.Provider value={{ open, toggle: () => setOpen((value) => !value) }}>{children}</Context.Provider>;
    },
    DropdownMenuTrigger: ({ children }: { children: React.ReactElement }) => {
      const { toggle } = React.useContext(Context);
      return React.cloneElement(children, { onClick: toggle });
    },
    DropdownMenuContent: ({ children }: { children: React.ReactNode }) => {
      const { open } = React.useContext(Context);
      return open ? <div role="menu">{children}</div> : null;
    },
    DropdownMenuItem: ({ children, onSelect }: { children: React.ReactNode; onSelect: () => void }) => <button role="menuitem" onClick={onSelect}>{children}</button>,
  };
});
vi.mock("@/components/crm/report-folder-sharing", () => ({
  ReportFolderSharing: ({ folder }: { folder: { name: string } }) => <div role="dialog">Sharing {folder.name}</div>,
}));

import ReportsPage from "@/app/(dashboard)/reports/page";

const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  if (originalCreateObjectURL) Object.defineProperty(URL, "createObjectURL", originalCreateObjectURL);
  else Reflect.deleteProperty(URL, "createObjectURL");
  if (originalRevokeObjectURL) Object.defineProperty(URL, "revokeObjectURL", originalRevokeObjectURL);
  else Reflect.deleteProperty(URL, "revokeObjectURL");
  mocks.search = "section=folders&folderView=all";
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("folder action menu", () => {
  it("does not show Share for a viewer", async () => {
    const folder = { id: "view", tenantId: "tenant-1", name: "Read only", accessLevel: "VIEW", createdBy: "owner", createdAt: "2026-01-01", updatedAt: "2026-01-01", isShared: false };
    vi.stubGlobal("fetch", vi.fn(async () => ({ status: 200, ok: true, text: async () => JSON.stringify({ success: true, data: [folder] }) })));
    render(<ReportsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Actions for Read only" }));
    expect(within(await screen.findByRole("menu")).queryByRole("menuitem", { name: "Share" })).not.toBeInTheDocument();
  });

  it("shows Share between Favorites and Rename for Manage access only", async () => {
    const folders = ["MANAGE", "VIEW"].map((accessLevel) => ({
      id: accessLevel, tenantId: "tenant-1", name: accessLevel === "MANAGE" ? "Managed" : "Read only",
      accessLevel, createdBy: "owner", createdAt: "2026-01-01", updatedAt: "2026-01-01", isShared: false,
    }));
    vi.stubGlobal("fetch", vi.fn(async () => ({ status: 200, ok: true, text: async () => JSON.stringify({ success: true, data: folders }) })));
    render(<ReportsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Actions for Managed" }));
    const menu = await screen.findByRole("menu");
    const labels = within(menu).getAllByRole("menuitem").map((item) => item.textContent);
    expect(labels.indexOf("Share")).toBe(labels.indexOf("Add to Favorites") + 1);
    expect(labels.indexOf("Rename")).toBe(labels.indexOf("Share") + 1);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Share" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Sharing Managed");
  });

  it("exports a report through the authenticated API client", async () => {
    mocks.search = "";
    const report = {
      id: "report-1",
      tenantId: "tenant-1",
      name: "Leads",
      type: "tabular",
      objectName: "Lead",
      isShared: false,
      createdBy: "owner",
      createdAt: "2026-01-01",
    };
    vi.stubGlobal("fetch", vi.fn(async () => ({
      status: 200,
      ok: true,
      text: async () => JSON.stringify({
        success: true,
        data: { items: [report], pagination: { page: 1, limit: 25, total: 1, totalPages: 1 } },
      }),
    })));
    mocks.exportReport.mockResolvedValue({
      data: new Blob(["csv"], { type: "text/csv" }),
      headers: { "content-disposition": 'attachment; filename="leads.csv"' },
    });
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:report") });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
    const downloadClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    render(<ReportsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Actions for Leads" }));
    fireEvent.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: "Export CSV" }));

    await waitFor(() => expect(mocks.exportReport).toHaveBeenCalledWith("report-1", "csv", "tenant-1"));
    expect(URL.createObjectURL).toHaveBeenCalled();
    expect(downloadClick).toHaveBeenCalled();
  });
});

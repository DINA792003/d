import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  tenant: undefined as { id: string; name: string; logo: string } | undefined,
  listObjects: vi.fn().mockResolvedValue({ data: { data: [] } }),
  isAdmin: false,
  permissions: [] as string[],
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/home",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/contexts/auth-context", () => ({
  useAuth: () => ({
    profile: { name: "Sales" }, roles: [], hasEffectivePermission: (permission: string) => mocks.permissions.includes(permission),
    isSuperAdmin: false, isAdmin: mocks.isAdmin, tenant: mocks.tenant,
  }),
}));
vi.mock("@/lib/api", () => ({
  objectDefinitionApi: { list: mocks.listObjects },
}));
vi.mock("@/components/ui/scroll-area", () => ({
  ScrollArea: ({ children, className }: { children: React.ReactNode; className?: string }) => <div className={className}>{children}</div>,
}));

import { Sidebar } from "./sidebar";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  mocks.tenant = undefined;
  mocks.isAdmin = false;
  mocks.permissions = [];
  vi.clearAllMocks();
});

describe("sidebar list toggle", () => {
  it("opens only on click and stays open when the pointer or focus leaves", () => {
    render(<Sidebar isOpen={false} onClose={vi.fn()} />);
    const sidebar = document.querySelector("[data-dashboard-sidebar]")!;
    const toggle = screen.getByRole("button", { name: "Open navigation list" });
    expect(toggle.querySelectorAll("svg rect")).toHaveLength(9);
    expect(toggle.querySelector("img")).toBeNull();
    fireEvent.mouseEnter(sidebar);
    fireEvent.focus(toggle);
    expect(sidebar).toHaveAttribute("data-expanded", "false");
    fireEvent.click(toggle);
    expect(sidebar).toHaveAttribute("data-expanded", "true");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle.querySelectorAll("svg rect")).toHaveLength(9);
    fireEvent.mouseLeave(sidebar);
    fireEvent.blur(toggle);
    expect(sidebar).toHaveAttribute("data-expanded", "true");
    fireEvent.click(screen.getByRole("button", { name: "Close navigation list" }));
    expect(sidebar).toHaveAttribute("data-expanded", "false");
  });

  it("keeps the dot menu instead of a configured company logo in the sidebar", async () => {
    mocks.tenant = { id: "tenant-1", name: "Company", logo: "logo.png" };
    render(<Sidebar isOpen={false} onClose={vi.fn()} />);
    const toggle = screen.getByRole("button", { name: "Open navigation list" });
    await waitFor(() => expect(mocks.listObjects).toHaveBeenCalled());
    expect(document.querySelector("[data-dashboard-sidebar] img")).toBeNull();
    expect(toggle.querySelectorAll("svg rect")).toHaveLength(9);
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByRole("link", { name: "Company home" })).toHaveLength(2);
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("closes the sidebar after choosing a navigation link and keeps the mobile close button", () => {
    const onClose = vi.fn();
    render(<Sidebar isOpen onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Open navigation list" }));
    const home = screen.getByRole("link", { name: "Home" });
    home.addEventListener("click", (event) => event.preventDefault());
    fireEvent.click(home);
    expect(document.querySelector("[data-dashboard-sidebar]")).toHaveAttribute("data-expanded", "false");
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Close navigation menu" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("shows a portal tooltip on hover and keyboard focus only when collapsed", () => {
    vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: true }));
    render(<Sidebar isOpen={false} onClose={vi.fn()} />);
    const home = screen.getByRole("link", { name: "Home" });
    expect(home).toHaveAttribute("aria-current", "page");
    fireEvent.mouseEnter(home);
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip).toHaveTextContent("Home");
    expect(tooltip.parentElement).toBe(document.body);
    fireEvent.mouseLeave(home);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    fireEvent.focus(home);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Home");
    fireEvent.blur(home);
    fireEvent.click(screen.getByRole("button", { name: "Open navigation list" }));
    fireEvent.focus(home);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("pins Setup after the scrollable navigation while preserving other item order", async () => {
    mocks.isAdmin = true;
    mocks.tenant = { id: "tenant-1", name: "Company", logo: "" };
    mocks.permissions = ["WARRANTY_READ"];
    mocks.listObjects.mockResolvedValueOnce({ data: { data: [{ name: "Warranty", pluralLabel: "Warranties", isAvailableInNavigation: true }] } });
    render(<Sidebar isOpen={false} onClose={vi.fn()} />);
    await screen.findByRole("link", { name: "Warranties" });
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(within(nav).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["/home", "/bookings", "/objects/Warranty", "/setup"]);
    expect(within(nav).getByRole("link", { name: "Setup" }).closest("ul")?.parentElement).toBe(nav);
  });

  it("uses outlined tiles and white launcher squares for active and inactive items", () => {
    mocks.isAdmin = true;
    render(<Sidebar isOpen={false} onClose={vi.fn()} />);
    const launcher = screen.getByRole("button", { name: "Open navigation list" });
    expect(launcher.querySelectorAll('rect[fill="#ffffff"]')).toHaveLength(9);
    expect(launcher.querySelector("svg")?.parentElement).toHaveClass("border-white", "bg-transparent");

    const home = screen.getByRole("link", { name: "Home" });
    const homeTile = home.querySelector("span");
    const bookingTile = screen.getByRole("link", { name: "Booking Details" }).querySelector("span");
    const setupTile = screen.getByRole("link", { name: "Setup" }).querySelector("span");
    expect(home).toHaveClass("bg-white/[0.22]", "hover:bg-white/[0.22]", "font-bold");
    for (const tile of [homeTile, bookingTile, setupTile]) {
      expect(tile).toHaveClass("bg-transparent", "border-white", "text-white");
    }
    expect(setupTile?.querySelector("svg")).toHaveClass("lucide-settings");
  });
});

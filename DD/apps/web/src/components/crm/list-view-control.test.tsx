import * as React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useListView, type ListModule } from "./list-view-control";

const api = vi.hoisted(() => ({
  catalog: vi.fn(),
  select: vi.fn(),
  create: vi.fn(),
}));

vi.mock("@/lib/api", () => ({ listViewApi: api }));
vi.mock("@/contexts/auth-context", () => ({ useAuth: () => ({ isAdmin: true, isSuperAdmin: false }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

function TestView({ module }: { module: ListModule }) {
  const view = useListView(module);
  return <>{view.control}{view.dialog}</>;
}

describe("list view editor", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.catalog.mockResolvedValue({
      data: { data: {
        views: [{ key: "system:PROJECT:all", name: "All Projects", filters: { logic: "AND", rules: [] } }],
        selectedKey: "system:PROJECT:all",
        fields: [{ key: "name", label: "Project Name", kind: "string", operators: ["equals", "contains"] }],
        users: [], pinnedKeys: [], recentKeys: [],
      } },
    });
    api.select.mockResolvedValue({});
    api.create.mockResolvedValue({ data: { data: { id: "saved-view" } } });
  });

  it("allows non-lead list views to save filters in the creation dialog", async () => {
    render(<TestView module="PROJECT" />);
    await screen.findByText("All Projects");
    fireEvent.click(screen.getByRole("button", { name: "List view" }));
    fireEvent.click(screen.getByRole("button", { name: "Create List View" }));
    expect(screen.queryByText("Filter By Owner")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("List View Name"), { target: { value: "Named project" } });
    fireEvent.click(screen.getByRole("button", { name: "Add Filter" }));
    fireEvent.change(screen.getByLabelText("Operator 1"), { target: { value: "contains" } });
    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "North" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(api.create).toHaveBeenCalledWith(expect.objectContaining({
      module: "PROJECT",
      filters: expect.objectContaining({
        version: 2,
        ownerFilter: "ALL",
        rules: [{ id: 1, field: "name", operator: "contains", value: "North" }],
      }),
    })));
  });
});

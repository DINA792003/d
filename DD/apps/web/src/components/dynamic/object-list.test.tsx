import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getObject: vi.fn(),
  list: vi.fn(),
  create: vi.fn(),
  push: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/contexts/auth-context", () => ({
  useAuth: () => ({ hasPermission: () => true }),
}));
vi.mock("@/lib/api", () => ({
  objectManagerApi: { getObject: mocks.getObject },
  dynamicRecordApi: { list: mocks.list, create: mocks.create },
}));
vi.mock("@/components/dynamic/dynamic-table", () => ({
  DynamicTable: ({ data }: { data: Array<{ id: string }> }) => <div>Records: {data.map((row) => row.id).join(", ")}</div>,
}));
vi.mock("@/components/dynamic/dynamic-form", () => ({
  DynamicForm: ({ onSubmit, relatedRecordLookups }: {
    onSubmit: (data: Record<string, string>) => Promise<void>;
    relatedRecordLookups: boolean;
  }) => <button onClick={() => void onSubmit({ name: "Example" })}>Save {relatedRecordLookups ? "with lookups" : "record"}</button>,
}));

import { ObjectList } from "./object-list";

describe("approval object records", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getObject.mockImplementation(async (name: string) => ({
      data: { data: { id: name, name, label: name, pluralLabel: `${name} Records`, fields: [], layouts: [] } },
    }));
    mocks.list.mockResolvedValue({ data: { data: [{ id: "record-1" }], pagination: { total: 1 } } });
    mocks.create.mockResolvedValue({ data: { success: true } });
  });

  it.each(["MIS", "Finance"])("loads and creates %s records using the existing object API", async (objectName) => {
    render(<ObjectList objectName={objectName} />);
    expect(await screen.findByText("Records: record-1")).toBeInTheDocument();
    expect(mocks.getObject).toHaveBeenCalledWith(objectName);
    expect(mocks.list).toHaveBeenCalledWith(objectName, { page: 1, limit: 20 });

    fireEvent.click(screen.getByRole("button", { name: `Add ${objectName}` }));
    fireEvent.click(await screen.findByRole("button", { name: "Save with lookups" }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledWith(objectName, { name: "Example" }));
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
  });

  it("reports a record loading failure instead of showing an empty list", async () => {
    mocks.list.mockRejectedValueOnce(new Error("network unavailable"));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(<ObjectList objectName="MIS" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Unable to load records");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Records: record-1")).toBeInTheDocument();
    consoleError.mockRestore();
  });

  it("shows linked approval records as read-only", async () => {
    mocks.getObject.mockResolvedValueOnce({
      data: { data: { id: "MIS", name: "MIS", label: "MIS", pluralLabel: "MIS Records",
        approvalDataSource: "MIS", fields: [], layouts: [] } },
    });
    render(<ObjectList objectName="MIS" />);
    expect(await screen.findByText("Records: record-1")).toBeInTheDocument();
    expect(screen.getByText(/Live approval data is read-only/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add MIS" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Import" })).not.toBeInTheDocument();
  });
});

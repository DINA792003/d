import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import LayoutEditor from "./layout-editor";

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/lib/api", () => ({ default: { get: vi.fn() } }));

describe("layout editor", () => {
  it("saves a renamed section without discarding existing unavailable fields", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <LayoutEditor
        objectName="SiteVisit"
        layout={{
          id: "layout-a",
          name: "Default Layout",
          sections: [
            { name: "Site Visit Information", fields: ["name", "description"] },
            { name: "Information", fields: ["Account__c"] },
          ],
        }}
        fields={[{ name: "Account__c", label: "Account", fieldType: "text" }]}
        onSave={onSave}
        onCancel={vi.fn()}
        onAssign={vi.fn()}
      />,
    );

    expect(screen.queryByLabelText("Select name")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Select description")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Select Account")).toBeInTheDocument();
    fireEvent.change(screen.getByDisplayValue("Information"), { target: { value: "Information 55555" } });
    fireEvent.click(screen.getByRole("button", { name: "Quick Save" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    const document = onSave.mock.calls[0][0].document;
    expect(document.sections[1].title).toBe("Information 55555");
    expect(document.sections[0].items.map((item: { fieldApiName: string }) => item.fieldApiName))
      .toEqual(["name", "description"]);
  });

  it("hides unavailable fields in the editor and preview without changing drop positions or saved data", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <LayoutEditor
        objectName="Unit"
        layout={{
          id: "layout-b",
          name: "Unit Layout",
          sections: {
            version: 2,
            sections: [{
              id: "section",
              title: "Unit Information",
              columns: 1,
              items: [
                { id: "old", type: "field", fieldApiName: "Old__c", column: 1, row: 0 },
                { id: "account", type: "field", fieldApiName: "Account__c", column: 1, row: 1 },
                { id: "status", type: "field", fieldApiName: "Status__c", column: 1, row: 2 },
                { id: "blank", type: "blank", column: 1, row: 3 },
              ],
            }],
          },
        }}
        fields={[
          { name: "Account__c", label: "Account", fieldType: "text" },
          { name: "Status__c", label: "Status", fieldType: "text" },
          { name: "Lead__c", label: "Lead", fieldType: "text" },
        ]}
        onSave={onSave}
        onCancel={vi.fn()}
        onAssign={vi.fn()}
      />,
    );

    expect(screen.queryByText("Old__c")).not.toBeInTheDocument();
    const section = screen.getByDisplayValue("Unit Information").closest("section");
    expect(section).not.toBeNull();
    expect(within(section!).getByText("Blank Space")).toBeInTheDocument();
    const target = screen.getByLabelText("Select Status").closest('[draggable="true"]')?.parentElement;
    expect(target).toBeTruthy();
    const dataTransfer = { setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: "" };
    fireEvent.dragStart(screen.getByRole("button", { name: "Lead" }), { dataTransfer });
    fireEvent.drop(target!, { dataTransfer });

    fireEvent.click(screen.getByRole("button", { name: "Quick Save" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    const items = onSave.mock.calls[0][0].document.sections[0].items;
    expect(items.map((item: { fieldApiName?: string; type: string }) => item.fieldApiName || item.type))
      .toEqual(["Old__c", "Account__c", "Lead__c", "Status__c", "blank"]);

    fireEvent.click(screen.getByRole("button", { name: /Preview As/ }));
    const preview = await screen.findByRole("dialog");
    expect(within(preview).queryByText("Old__c")).not.toBeInTheDocument();
    expect(within(preview).getByText("Account")).toBeInTheDocument();
    expect(within(preview).getByText("Lead")).toBeInTheDocument();
  });

  it("compacts sparse rows while preserving columns and explicit blank items in the preview", async () => {
    render(
      <LayoutEditor
        objectName="SiteVisit"
        layout={{
          id: "layout-grid",
          name: "Site Visit Layout",
          sections: {
            version: 2,
            apiName: "site-visit-layout",
            sections: [{
              id: "schedule",
              title: "Schedule",
              columns: 2,
              order: 0,
              showOnEdit: true,
              showOnDetail: true,
              tabOrder: "left-right",
              items: [
                { id: "first", type: "field", fieldApiName: "First__c", column: 1, row: 0 },
                { id: "blank", type: "blank", column: 1, row: 1 },
                { id: "second", type: "field", fieldApiName: "Second__c", column: 2, row: 0 },
                { id: "blank-right", type: "blank", column: 2, row: 1 },
                { id: "third", type: "field", fieldApiName: "Third__c", column: 2, row: 29 },
              ],
            }],
          },
        }}
        fields={[
          { name: "First__c", label: "First", fieldType: "text" },
          { name: "Second__c", label: "Second", fieldType: "text" },
          { name: "Third__c", label: "Third", fieldType: "text" },
        ]}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        onAssign={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Preview As/ }));
    const preview = await screen.findByRole("dialog");
    expect(within(preview).getByText("Schedule")).toBeInTheDocument();
    expect(within(preview).getByText("First").closest("[data-layout-field]")).toHaveStyle({
      gridColumnStart: "1",
      gridRowStart: "1",
    });
    expect(within(preview).getByText("Second").closest("[data-layout-field]")).toHaveStyle({
      gridColumnStart: "2",
      gridRowStart: "1",
    });
    expect(within(preview).getByText("Third").closest("[data-layout-field]")).toHaveStyle({
      gridColumnStart: "2",
      gridRowStart: "3",
    });
    expect(preview.querySelector('[data-layout-blank="blank"]')).toHaveStyle({
      gridColumnStart: "1",
      gridRowStart: "2",
    });
    expect(preview.querySelector('[data-layout-blank="blank-right"]')).toHaveStyle({
      gridColumnStart: "2",
      gridRowStart: "2",
    });
  });

  it("uses a single-field drag preview and moves or adds only the dragged field", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <LayoutEditor
        objectName="SiteVisit"
        layout={{
          id: "layout-a",
          name: "Default Layout",
          sections: [
            { name: "Source", fields: ["Account__c", "Status__c"] },
            { name: "Target", fields: [] },
          ],
        }}
        fields={[
          { name: "Account__c", label: "Account", fieldType: "text" },
          { name: "Status__c", label: "Status", fieldType: "text" },
          { name: "Lead__c", label: "Lead", fieldType: "text" },
        ]}
        onSave={onSave}
        onCancel={vi.fn()}
        onAssign={vi.fn()}
      />,
    );
    const target = screen.getByDisplayValue("Target").closest("section");
    const source = screen.getByLabelText("Select Account").closest('[draggable="true"]');
    expect(target).not.toBeNull();
    expect(source).not.toBeNull();
    const transfer = { setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: "" };

    fireEvent.dragStart(source!, { dataTransfer: transfer });
    expect(transfer.effectAllowed).toBe("move");
    expect(transfer.setDragImage).toHaveBeenCalledOnce();
    expect(transfer.setDragImage.mock.calls[0][0]).toHaveTextContent("Account");
    expect(transfer.setDragImage.mock.calls[0][0]).not.toHaveTextContent("Status");
    fireEvent.drop(within(target!).getAllByText("Drop a field here")[0], { dataTransfer: transfer });
    expect(within(target!).getByLabelText("Select Account")).toBeInTheDocument();

    const paletteTransfer = { setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: "" };
    fireEvent.dragStart(screen.getByRole("button", { name: "Lead" }), { dataTransfer: paletteTransfer });
    expect(paletteTransfer.effectAllowed).toBe("copy");
    expect(paletteTransfer.setDragImage.mock.calls[0][0]).toHaveTextContent("Lead");
    fireEvent.drop(within(target!).getAllByText("Drop a field here")[0], { dataTransfer: paletteTransfer });
    expect(within(target!).getByLabelText("Select Lead")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Quick Save" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    const sections = onSave.mock.calls[0][0].document.sections;
    expect(sections[0].items.map((item: { fieldApiName: string }) => item.fieldApiName)).toEqual(["Status__c"]);
    expect(sections[1].items.map((item: { fieldApiName: string }) => item.fieldApiName)).toEqual(["Account__c", "Lead__c"]);
  });
});

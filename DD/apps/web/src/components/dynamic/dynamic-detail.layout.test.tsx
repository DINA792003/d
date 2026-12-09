import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PageLayoutSections } from "./dynamic-detail";
import { AssignedLayoutDetail } from "./assigned-layout-detail";

const api = vi.hoisted(() => ({ getObject: vi.fn() }));
vi.mock("@/lib/api", () => ({ objectManagerApi: { getObject: api.getObject } }));

describe("PageLayoutSections", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders v2 sections, configured order, columns, visibility, and read-only behavior", () => {
    render(
      <PageLayoutSections
        fields={[
          { id: "a", name: "number", label: "Unit Number", fieldType: "text", visible: true },
          { id: "b", name: "status", label: "Status", fieldType: "text", visible: true, editable: true },
          { id: "c", name: "private", label: "Private", fieldType: "text", visible: false },
        ]}
        layout={{
          name: "Unit Sales",
          sections: {
            version: 2,
            apiName: "unit-sales",
            description: "",
            isActive: true,
            sections: [
              {
                id: "detail",
                title: "Sales Details",
                columns: 1,
                order: 0,
                showOnEdit: true,
                showOnDetail: true,
                collapsed: false,
                tabOrder: "top-down",
                items: [
                  { id: "number", type: "field", fieldApiName: "number", column: 1, row: 0, readOnly: true, required: false },
                  { id: "status", type: "field", fieldApiName: "status", column: 1, row: 1, readOnly: false, required: false },
                  { id: "private", type: "field", fieldApiName: "private", column: 1, row: 2, readOnly: false, required: false },
                ],
              },
              {
                id: "edit-only",
                title: "Edit only",
                columns: 2,
                order: 1,
                showOnEdit: true,
                showOnDetail: false,
                collapsed: false,
                tabOrder: "left-right",
                items: [],
              },
            ],
            buttons: { standard: [], custom: [] },
            quickActions: [],
            relatedLists: [],
          },
        }}
        record={{ data: { number: "U-0001", status: "AVAILABLE", private: "secret" } }}
        canUpdate
        onEdit={() => undefined}
      />,
    );

    expect(screen.getByText("Sales Details")).toBeInTheDocument();
    expect(screen.queryByText("Edit only")).not.toBeInTheDocument();
    expect(screen.getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual(["Edit Status"]);
    expect(screen.queryByText("secret")).not.toBeInTheDocument();
    expect(screen.getByText("Unit Number").compareDocumentPosition(screen.getByText("Status")))
      .toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("renders every configured field and preserves its column and row placement", () => {
    const fields = Array.from({ length: 20 }, (_, index) => ({
      id: `field-${index}`,
      name: `field_${index}`,
      label: `Field ${index}`,
      fieldType: "text",
      visible: true,
    }));
    const items = fields.map((field, index) => ({
      id: `item-${index}`,
      type: "field" as const,
      fieldApiName: field.name,
      column: (index % 2) + 1 as 1 | 2,
      row: Math.floor(index / 2),
      readOnly: false,
      required: false,
    }));

    const { container } = render(
      <PageLayoutSections
        fields={fields}
        layout={{
          name: "Site Visit",
          sections: {
            version: 2,
            apiName: "site-visit",
            description: "",
            isActive: true,
            sections: [{
              id: "schedule",
              title: "Site Visit Schedule Details",
              columns: 2,
              order: 0,
              showOnEdit: true,
              showOnDetail: true,
              collapsed: false,
              tabOrder: "left-right",
              items,
            }],
            buttons: { standard: [], custom: [] },
            quickActions: [],
            relatedLists: [],
          },
        }}
        record={Object.fromEntries(fields.map((field) => [field.name, field.label]))}
      />,
    );

    expect(container.querySelectorAll("[data-layout-field]")).toHaveLength(20);
    expect(container.querySelector('[data-layout-field="field_1"]')).toHaveStyle({
      gridColumnStart: "2",
      gridRowStart: "1",
    });
    expect(container.querySelector('[data-layout-field="field_2"]')).toHaveStyle({
      gridColumnStart: "1",
      gridRowStart: "2",
    });
  });

  it("formats empty, boolean, numeric, picklist, and lookup values in record details", () => {
    render(
      <PageLayoutSections
        fields={[
          { id: "empty", name: "empty", label: "Empty", fieldType: "text", visible: true },
          { id: "active", name: "active", label: "Active", fieldType: "checkbox", visible: true },
          { id: "count", name: "count", label: "Count", fieldType: "integer", visible: true },
          { id: "stage", name: "stage", label: "Stage", fieldType: "picklist", visible: true, picklistValues: [{ id: "new", value: "NEW", label: "New", isActive: true, isDefault: false, displayOrder: 0 }] },
          { id: "project", name: "projectId", label: "Project", fieldType: "lookup", lookupObject: "Project", lookupField: "name", visible: true },
        ]}
        layout={{
          name: "Values",
          sections: [{
            name: "Values",
            fields: ["empty", "active", "count", "stage", "projectId"],
          }],
        }}
        record={{
          empty: "",
          active: false,
          count: 1250,
          stage: "NEW",
          projectId: "project-1",
          project: { id: "project-1", name: "Example Project" },
        }}
      />,
    );

    expect(within(screen.getByText("Empty").closest("[data-layout-field]")!).getByText("—")).toBeInTheDocument();
    expect(screen.getByText("No")).toBeInTheDocument();
    expect(screen.getByText("1,250")).toBeInTheDocument();
    expect(screen.getByText("New")).toBeInTheDocument();
    expect(screen.getByText("Example Project")).toBeInTheDocument();
  });

  it("edits visible custom fields from the configured edit layout", () => {
    const onFieldChange = vi.fn();

    render(
      <PageLayoutSections
        fields={[
          { id: "booking-advance", name: "Booking_Advance__c", label: "Booking Advance", fieldType: "currency", visible: true, editable: true, isCustomField: true },
          { id: "unit-number", name: "Unit_Number__c", label: "Unit Number", fieldType: "text", visible: true, editable: true, isCustomField: false },
        ]}
        layout={{
          name: "Unit",
          sections: [{
            name: "Pricing",
            fields: ["Booking_Advance__c", "Unit_Number__c"],
            showOnEdit: true,
            showOnDetail: true,
          }],
        }}
        record={{ Booking_Advance__c: 10000, Unit_Number__c: "U-0001" }}
        editing
        customFieldsOnly
        onFieldChange={onFieldChange}
      />,
    );

    fireEvent.change(screen.getByLabelText("Booking Advance"), { target: { value: "25000" } });

    expect(onFieldChange).toHaveBeenCalledWith("Booking_Advance__c", 25000);
    expect(screen.queryByLabelText("Unit Number")).not.toBeInTheDocument();
  });

  it("does not fall back to all fields when the saved layout hides every detail section", () => {
    const { container } = render(
      <PageLayoutSections
        fields={[
          { id: "configured", name: "configured", label: "Configured field", fieldType: "text", visible: true },
          { id: "other", name: "other", label: "Unconfigured field", fieldType: "text", visible: true },
        ]}
        layout={{
          name: "Hidden Details",
          sections: {
            version: 2,
            apiName: "hidden-details",
            sections: [{
              id: "hidden",
              title: "Hidden section",
              columns: 2,
              order: 0,
              showOnEdit: true,
              showOnDetail: false,
              tabOrder: "left-right",
              items: [{
                id: "configured",
                type: "field",
                fieldApiName: "configured",
                column: 1,
                row: 0,
              }],
            }],
          },
        }}
        record={{ configured: "value", other: "other-value" }}
      />,
    );

    expect(container.querySelectorAll("[data-layout-field]")).toHaveLength(0);
    expect(screen.queryByText("Configured field")).not.toBeInTheDocument();
    expect(screen.queryByText("Unconfigured field")).not.toBeInTheDocument();
  });

  it.each([
    "Lead", "Contact", "Account", "Opportunity", "Enquiry", "SiteVisit", "Project", "Unit", "Booking",
    "Payment", "Quotation", "Receipt", "FollowUp", "CallDetail", "Activity", "Task", "RRQueue",
    "RRQueueMember", "Company", "User", "CustomProperty",
  ])("renders only the supplied %s layout fields without leaking fields from another object", (objectName) => {
    render(
      <PageLayoutSections
        fields={[{ id: objectName, name: "name", label: `${objectName} field`, fieldType: "text", visible: true }]}
        layout={{ name: `${objectName} Layout`, sections: [{ name: "Selected", fields: ["name"] }] }}
        record={{ name: objectName }}
      />,
    );

    expect(screen.getByText(`${objectName} field`)).toBeInTheDocument();
    if (objectName !== "Lead") {
      expect(screen.queryByText("Lead field")).not.toBeInTheDocument();
    }
  });

  it.each([
    "Lead", "Contact", "Account", "Opportunity", "Enquiry", "SiteVisit", "Project", "Unit", "Booking",
    "Payment", "Quotation", "Receipt", "FollowUp", "CallDetail", "Activity", "Task", "RRQueue",
    "RRQueueMember", "Company", "User", "CustomProperty",
  ])("loads the assigned %s layout through the shared detail loader", async (objectName) => {
    const fieldName = `${objectName}Field`;
    api.getObject.mockResolvedValue({
      data: {
        data: {
          fields: [{ id: fieldName, name: fieldName, label: `${objectName} field`, fieldType: "text", visible: true }],
          assignedLayout: {
            id: "assigned-layout",
            name: `${objectName} Assigned Layout`,
            sections: [{ name: "Assigned Section", fields: [fieldName] }],
          },
        },
      },
    });

    render(
      <AssignedLayoutDetail
        objectName={objectName}
        data={{ [fieldName]: `${objectName} value` }}
      />,
    );

    expect(await screen.findByText("Assigned Section")).toBeInTheDocument();
    expect(screen.getByText(`${objectName} field`)).toBeInTheDocument();
    expect(screen.getByText(`${objectName} value`)).toBeInTheDocument();
    expect(api.getObject).toHaveBeenCalledWith(objectName);
  });

  it("uses the server-resolved layout instead of the first layout returned for an object", async () => {
    api.getObject.mockResolvedValue({
      data: {
        data: {
          fields: [
            { id: "unit-number", name: "Unit_Number__c", label: "Unit Number", fieldType: "text", visible: true },
            { id: "wrong", name: "wrong", label: "Wrong layout field", fieldType: "text", visible: true },
          ],
          layouts: [
            { id: "alphabetical", name: "Admin Layout", sections: [{ name: "Wrong", fields: ["wrong"] }] },
            { id: "assigned", name: "Sales Layout", sections: [{ name: "Assigned", fields: ["Unit_Number__c"] }] },
          ],
          assignedLayout: {
            id: "assigned",
            name: "Sales Layout",
            sections: [{ name: "Assigned", fields: ["Unit_Number__c"] }],
          },
        },
      },
    });

    render(<AssignedLayoutDetail objectName="Unit" data={{ Unit_Number__c: "U-0007", wrong: "hidden" }} />);

    expect(await screen.findByText("Assigned")).toBeInTheDocument();
    expect(screen.getByText("Unit Number")).toBeInTheDocument();
    expect(screen.queryByText("Wrong layout field")).not.toBeInTheDocument();
  });
});

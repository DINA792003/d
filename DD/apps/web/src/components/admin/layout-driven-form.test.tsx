import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/contexts/auth-context", () => ({
  useAuth: () => ({
    leadStatuses: [
      { statusId: "1", status: "NEW", label: "New", enabled: true },
      { statusId: "2", status: "INCOMING", label: "Incoming", enabled: true },
    ],
    getLeadStatusLabel: (status: string) => status === "INCOMING" ? "Incoming" : "New",
  }),
}));

import LayoutDrivenForm from "./layout-driven-form";

const fields = [
  {
    name: "firstName",
    label: "First Name",
    fieldType: "text",
    required: false,
    editable: true,
    visible: true,
    isSystemField: false,
    isStandardField: true,
  },
  {
    name: "status",
    label: "Status",
    fieldType: "picklist",
    required: false,
    editable: true,
    visible: true,
    isSystemField: false,
    isStandardField: true,
    picklistValues: [
      { label: "New", value: "NEW", isActive: true },
      { label: "Incoming", value: "INCOMING", isActive: true },
    ],
  },
];

describe("LayoutDrivenForm inline lead editing", () => {
  it("only opens the selected field for editing", () => {
    const onChange = vi.fn();
    render(
      <LayoutDrivenForm
        objectName="Lead"
        mode="detail"
        editingFieldName="firstName"
        data={{ firstName: "Ada", status: "INCOMING" }}
        onChange={onChange}
        onBeginEdit={() => undefined}
        layout={{ sections: [{ name: "Lead Details", fields: ["firstName", "status"] }] }}
        fields={fields}
      />,
    );

    expect(screen.getByPlaceholderText("First Name")).toHaveValue("Ada");
    expect(screen.getByText("Incoming")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit Status" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText("First Name"), { target: { value: "Grace" } });
    expect(onChange).toHaveBeenCalledWith("firstName", "Grace");
    expect(onChange).not.toHaveBeenCalledWith("status", "NEW");
  });

  it("shows names on name fields and ids on id fields", () => {
    render(
      <LayoutDrivenForm
        objectName="Lead"
        mode="detail"
        data={{
          ownerId: "user-1",
          ownerName: "Svc Test3",
          owner: { id: "user-1", name: "Svc Test3" },
          rrQueueId: "queue-1",
          rrQueueName: "SVC Queue",
        }}
        layout={{ sections: [{ name: "Lead Details", fields: ["owner", "ownerId", "rrQueueName", "rrQueueId"] }] }}
        fields={[
          { name: "owner", label: "Owner", fieldType: "lookup", required: false, editable: false, visible: true },
          { name: "ownerId", label: "Owner ID", fieldType: "text", required: false, editable: false, visible: true },
          { name: "rrQueueName", label: "Round Robin Queue", fieldType: "text", required: false, editable: false, visible: true },
          { name: "rrQueueId", label: "Round Robin Queue ID", fieldType: "text", required: false, editable: false, visible: true },
        ]}
      />,
    );

    expect(screen.getByText("Svc Test3")).toBeInTheDocument();
    expect(screen.getByText("user-1")).toBeInTheDocument();
    expect(screen.getByText("SVC Queue")).toBeInTheDocument();
    expect(screen.getByText("queue-1")).toBeInTheDocument();
  });

  it("shows the related Project name when the Lead project ID is empty", () => {
    render(
      <LayoutDrivenForm
        objectName="Lead"
        mode="detail"
        data={{ projectId: null, project: { id: "project-1", name: "DCT Valley" } }}
        layout={{ sections: [{ name: "Lead Details", fields: ["projectId"] }] }}
        fields={fields}
      />,
    );

    expect(screen.getByText("DCT Valley")).toBeInTheDocument();
  });

  it("renders all configured Lead fields at their saved layout positions", () => {
    const leadFields = Array.from({ length: 20 }, (_, index) => ({
      name: index === 0 ? "record_number" : `lead_field_${index}`,
      label: index === 0 ? "Lead Number" : `Lead Field ${index}`,
      fieldType: "text",
      required: false,
      editable: false,
      visible: true,
      isSystemField: false,
      isStandardField: index === 0,
    }));
    const { container } = render(
      <LayoutDrivenForm
        objectName="Lead"
        mode="detail"
        data={Object.fromEntries(leadFields.map((field, index) => [
          field.name,
          index === 0 ? "LD-001" : `Value ${index}`,
        ]))}
        layout={{
          name: "Lead Layout",
          sections: {
            version: 2,
            apiName: "lead-layout",
            description: "",
            isActive: true,
            sections: [{
              id: "lead-details",
              title: "Lead Details",
              columns: 2,
              order: 0,
              showOnEdit: true,
              showOnDetail: true,
              collapsed: false,
              tabOrder: "left-right",
              items: [
                { id: "record-number-blank-1", type: "blank", column: 2, row: 0 },
                { id: "record-number-blank-2", type: "blank", column: 2, row: 1 },
                ...leadFields.map((field, index) => ({
                  id: `item-${index}`,
                  type: "field",
                  fieldApiName: field.name,
                  column: index === 0 ? 2 : 1,
                  row: index === 0 ? 2 : index - 1,
                  readOnly: true,
                  required: false,
                })),
              ],
            }],
            buttons: { standard: [], custom: [] },
            quickActions: [],
            relatedLists: [],
          },
        }}
        fields={leadFields}
      />,
    );

    expect(screen.getByText("LD-001")).toBeInTheDocument();
    expect(container.querySelectorAll("[data-layout-field]")).toHaveLength(20);
    expect(container.querySelector('[data-layout-field="record_number"]')).toHaveStyle({
      gridColumnStart: "2",
      gridRowStart: "3",
    });
  });

  it("compacts sparse saved row indexes for the Lead detail grid", () => {
    const sparseFields = [
      { name: "firstName", label: "First Name", fieldType: "text", required: false, editable: false, visible: true },
      { name: "lastName", label: "Last Name", fieldType: "text", required: false, editable: false, visible: true },
      { name: "phone", label: "Phone", fieldType: "phone", required: false, editable: false, visible: true },
      { name: "company", label: "Company", fieldType: "text", required: false, editable: false, visible: true },
    ];
    const { container } = render(
      <LayoutDrivenForm
        objectName="Lead"
        mode="detail"
        data={{ firstName: "Ada", lastName: "Lovelace", phone: "123", company: "Analytical Engines" }}
        layout={{
          name: "Lead Layout",
          sections: {
            version: 2,
            apiName: "lead-layout",
            description: "",
            isActive: true,
            sections: [{
              id: "lead-details",
              title: "Lead Details",
              columns: 2,
              order: 0,
              showOnEdit: true,
              showOnDetail: true,
              collapsed: false,
              tabOrder: "left-right",
              items: [
                { id: "first-name", type: "field", fieldApiName: "firstName", column: 1, row: 4 },
                { id: "last-name", type: "field", fieldApiName: "lastName", column: 1, row: 20 },
                { id: "phone", type: "field", fieldApiName: "phone", column: 2, row: 29 },
                { id: "company", type: "field", fieldApiName: "company", column: 2, row: 51 },
              ],
            }],
            buttons: { standard: [], custom: [] },
            quickActions: [],
            relatedLists: [],
          },
        }}
        fields={sparseFields}
      />,
    );

    expect(container.querySelector('[data-layout-field="firstName"]')).toHaveStyle({
      gridColumnStart: "1",
      gridRowStart: "1",
    });
    expect(container.querySelector('[data-layout-field="lastName"]')).toHaveStyle({
      gridColumnStart: "1",
      gridRowStart: "2",
    });
    expect(container.querySelector('[data-layout-field="phone"]')).toHaveStyle({
      gridColumnStart: "2",
      gridRowStart: "1",
    });
    expect(container.querySelector('[data-layout-field="company"]')).toHaveStyle({
      gridColumnStart: "2",
      gridRowStart: "2",
    });
  });
});

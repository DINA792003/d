import * as React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import LeadsPage from "./page";

const mocks = vi.hoisted(() => ({
  listLeads: vi.fn(),
  filterOwners: vi.fn(),
  fields: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/contexts/auth-context", () => ({
  useAuth: () => ({
    leadStatuses: [],
    hasPermission: () => true,
    hasEffectivePermission: () => false,
    isAdmin: true,
    isSuperAdmin: false,
    user: { id: "user-1" },
    tenant: { id: "tenant-1" },
  }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/lib/api", () => ({
  impersonationMeta: () => null,
  leadApi: { list: mocks.listLeads, filterOwners: mocks.filterOwners },
  objectDefinitionApi: { fields: mocks.fields },
}));
vi.mock("@/lib/telephony-client", () => ({
  requestLeadCall: vi.fn(),
  maskTelephonyNumber: vi.fn(),
  useTelephonyActive: () => false,
  useTelephonyNumberMasking: () => false,
  useTelephonyReasonCode: () => false,
}));
vi.mock("@/components/crm/list-view-control", () => ({
  useListView: () => ({
    ready: true,
    params: {},
    queryKey: "",
    control: null,
    dialog: null,
    sorting: null,
    onSortingChange: vi.fn(),
  }),
}));
vi.mock("@/components/crm/lead-list", () => ({ LeadList: () => null }));

describe("Lead object filters", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listLeads.mockResolvedValue({ data: { success: true, data: [], pagination: { total: 0 } } });
    mocks.filterOwners.mockResolvedValue({ data: { data: [{ id: "owner-1", firstName: "Lead", lastName: "Owner" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [{
      name: "status",
      fieldType: "picklist",
      picklistValues: [
        { label: "Configured booked", value: "BOOKED", isActive: true },
        { label: "Inactive status", value: "LOST", isActive: false },
      ],
    }, {
      name: "source",
      fieldType: "picklist",
      picklistValues: [
        { label: "Facebook campaign", value: "FACEBOOK", isActive: true },
        { label: "Custom source", value: "CUSTOM_SOURCE", isActive: true },
        { label: "Inactive source", value: "OLD", isActive: false },
      ],
    }] } });
  });

  it("uses configured statuses and actual visible Lead owners", async () => {
    render(<LeadsPage />);

    const status = screen.getByLabelText("Status");
    const owner = screen.getByLabelText("Owner");
    expect(await within(status).findByRole("option", { name: "Configured booked" })).toHaveValue("BOOKED");
    expect(within(status).queryByRole("option", { name: "Inactive status" })).not.toBeInTheDocument();
    expect(await within(owner).findByRole("option", { name: "Lead Owner" })).toHaveValue("owner-1");
    expect(mocks.filterOwners).toHaveBeenLastCalledWith("all");

    fireEvent.change(status, { target: { value: "BOOKED" } });
    fireEvent.change(owner, { target: { value: "owner-1" } });
    await waitFor(() => expect(mocks.listLeads).toHaveBeenLastCalledWith(expect.objectContaining({ status: "BOOKED", ownerId: "owner-1" })));
    fireEvent.change(screen.getByLabelText("Records"), { target: { value: "team" } });
    await waitFor(() => expect(mocks.filterOwners).toHaveBeenLastCalledWith("team"));
    await waitFor(() => expect(mocks.listLeads).toHaveBeenLastCalledWith(expect.not.objectContaining({ ownerId: expect.anything() })));
  });

  it("uses active configured Lead Source values and sends the selected value to the API", async () => {
    render(<LeadsPage />);

    const source = screen.getByLabelText("Source");
    expect(await within(source).findByRole("option", { name: "Facebook campaign" })).toHaveValue("FACEBOOK");
    expect(within(source).getByRole("option", { name: "Custom source" })).toHaveValue("CUSTOM_SOURCE");
    expect(within(source).queryByRole("option", { name: "Inactive source" })).not.toBeInTheDocument();
    expect(within(source).queryByRole("option", { name: "Website" })).not.toBeInTheDocument();
    expect(mocks.fields).toHaveBeenCalledWith("Lead");

    fireEvent.change(source, { target: { value: "FACEBOOK" } });
    await waitFor(() => expect(mocks.listLeads).toHaveBeenLastCalledWith(expect.objectContaining({ source: "FACEBOOK", page: 1 })));
    fireEvent.click(screen.getByRole("button", { name: "Reset filters" }));
    await waitFor(() => expect(mocks.listLeads).toHaveBeenLastCalledWith(expect.not.objectContaining({ source: expect.anything() })));
  });

  it("shows an error when the source configuration cannot be loaded", async () => {
    mocks.fields.mockRejectedValue(new Error("Metadata unavailable"));
    render(<LeadsPage />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Metadata unavailable");
    expect(within(screen.getByLabelText("Source")).getAllByRole("option")).toHaveLength(1);
  });

  it("shows an error when Lead owners cannot be loaded", async () => {
    mocks.filterOwners.mockRejectedValue(new Error("Owners unavailable"));
    render(<LeadsPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Owners unavailable");
  });
});

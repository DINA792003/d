import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const testState = vi.hoisted(() => ({
  getQueue: vi.fn(),
  getOptions: vi.fn(),
  updateQueue: vi.fn(),
  listUsers: vi.fn(),
  userLookupProps: vi.fn(),
  toast: vi.fn(),
  getMember: vi.fn(),
  updateMember: vi.fn(),
  canEditUser: true,
}));

vi.mock("@/lib/api", () => ({
  rrQueueApi: {
    get: testState.getQueue,
    options: testState.getOptions,
    update: testState.updateQueue,
    members: vi.fn(),
    addMember: vi.fn(),
    removeMember: vi.fn(),
    member: testState.getMember,
    updateMember: testState.updateMember,
    history: vi.fn(),
    setMemberActive: vi.fn(),
  },
  userApi: { list: testState.listUsers },
  objectManagerApi: {
    getObject: vi.fn().mockResolvedValue({ data: { data: { fields: [], assignedLayout: null } } }),
  },
}));

vi.mock("@/components/crm/user-lookup", () => ({
  UserLookup: (props: Record<string, any>) => {
    testState.userLookupProps(props);
    return <input aria-label={props.ariaLabel || "Owner"} disabled={props.disabled} />;
  },
}));

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: testState.toast }),
}));
vi.mock("@/contexts/auth-context", () => ({
  useAuth: () => ({ hasPermission: () => testState.canEditUser }),
}));

import RRQueueDetailsPage from "../app/(dashboard)/setup/customization/rrqueues/[id]/page";
import RRMemberDetailsPage from "../app/(dashboard)/setup/customization/rrqueues/[id]/members/[memberId]/page";

const queue = {
  id: "queue-1",
  name: "Website Queue",
  projectId: "project-1",
  project: { id: "project-1", name: "North Tower" },
  active: true,
  leadStatus: [],
  leadSource: [],
  owner: null,
  ownerId: null,
  noOfUsers: 0,
  leadCount: 0,
  previousId: 0,
  members: [],
  history: [],
  createdAt: "2026-10-01T10:00:00.000Z",
};

beforeEach(() => {
  vi.clearAllMocks();
  testState.canEditUser = true;
  testState.getQueue.mockResolvedValue({ data: { data: queue } });
  testState.getOptions.mockResolvedValue({
    data: {
      data: {
        statuses: [{ value: "INCOMING", label: "Incoming" }],
        sources: [{ value: "WEBSITE", label: "Website" }],
        projects: [{ value: "project-1", label: "North Tower" }],
      },
    },
  });

  testState.listUsers.mockResolvedValue({ data: { data: [] } });
  testState.updateQueue.mockResolvedValue({ data: { success: true, data: queue } });
});

describe("Round Robin member WorkMode", () => {
  it("edits the existing availability through the WorkMode switch", async () => {
    const member = { name: "Member", user: { id: "user-1", firstName: "Sales", lastName: "User", email: "sales@example.com" }, rrQueue: { name: "Queue" }, userType: "Sales", activeMember: true, isAvailable: true, isWorking: true, weekOff: false, maxLeadCapacity: -1 };
    testState.getMember.mockResolvedValue({ data: { data: member } });
    testState.updateMember.mockResolvedValue({ data: { success: true } });
    render(<RRMemberDetailsPage params={{ id: "queue-1", memberId: "member-1" }} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("switch", { name: "WorkMode" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(testState.updateMember).toHaveBeenCalledWith("queue-1", "member-1", { isAvailable: false }));
  });

  it("prevents editing WorkMode without User edit access", async () => {
    testState.canEditUser = false;
    testState.getMember.mockResolvedValue({ data: { data: { name: "Member", user: { id: "user-1", firstName: "Sales", lastName: "User", email: "sales@example.com" }, rrQueue: { name: "Queue" }, userType: "Sales", activeMember: true, isAvailable: true, isWorking: true, weekOff: false, maxLeadCapacity: -1 } } });
    render(<RRMemberDetailsPage params={{ id: "queue-1", memberId: "member-1" }} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    expect(screen.getByRole("switch", { name: "WorkMode" })).toBeDisabled();
  });
});

describe("Round Robin queue detail", () => {
  it("uses the Lead Change Owner search behavior and limits results to the selected user type", async () => {
    testState.listUsers.mockResolvedValue({
      data: {
        data: [
          { id: "crm-user", firstName: "CRM", lastName: "Test", email: "crm@example.com", profile: { name: "CRM" }, isActive: true },
          { id: "recovery-user", firstName: "Recovery", lastName: "Test", email: "recovery@example.com", profile: { name: "Recovery" }, isActive: true },
        ],
      },
    });

    render(<RRQueueDetailsPage params={{ id: "queue-1" }} />);
    fireEvent.click(await screen.findByRole("button", { name: "Related" }));
    fireEvent.click(screen.getByRole("button", { name: "New" }));

    const disabledLookup = testState.userLookupProps.mock.calls.at(-1)?.[0];
    expect(disabledLookup).toMatchObject({ localSearch: true, disabled: true, compact: true, showDetails: false, users: [] });

    fireEvent.change(screen.getByRole("combobox", { name: "User Type" }), { target: { value: "CRM" } });

    const enabledLookup = testState.userLookupProps.mock.calls.at(-1)?.[0];
    expect(enabledLookup).toMatchObject({ localSearch: true, disabled: false, compact: true, showDetails: false });
    expect(enabledLookup.users.map((user: { id: string }) => user.id)).toEqual(["crm-user"]);
  });

  it("allows editing the displayed Lead Status field and saves it to the queue API", async () => {
    render(<RRQueueDetailsPage params={{ id: "queue-1" }} />);

    fireEvent.click(await screen.findByRole("button", { name: "Details" }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const availableStatuses = screen.getByLabelText("Lead Status available");
    fireEvent.change(availableStatuses, { target: { value: "INCOMING" } });
    fireEvent.click(screen.getByRole("button", { name: "Add Lead Status" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(testState.updateQueue).toHaveBeenCalledWith("queue-1", expect.objectContaining({
        leadStatus: ["INCOMING"],
      }));
    });
  });
});

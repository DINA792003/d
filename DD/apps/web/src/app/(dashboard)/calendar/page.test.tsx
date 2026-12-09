import * as React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import CalendarPage from "./page";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  summary: vi.fn(),
  options: vi.fn(),
  get: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("@/contexts/auth-context", () => ({
  useAuth: () => ({ hasPermission: () => true, user: { id: "user-a", firstName: "User", lastName: "A" } }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock("@/lib/api", () => ({ activityApi: mocks }));

describe("calendar Task details", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const start = new Date();
    start.setHours(10, 0, 0, 0);
    const end = new Date(start.getTime() + 60 * 60 * 1000);
    mocks.list.mockResolvedValue({ data: { data: [{
      id: "task-a", title: "Call customer", subject: "Call customer", activityType: "TASK", type: "TASK",
      start: start.toISOString(), end: end.toISOString(), status: "PLANNED", priority: "MEDIUM",
    }] } });
    mocks.summary.mockResolvedValue({ data: { data: {} } });
    mocks.options.mockResolvedValue({ data: { data: { users: [], leads: [] } } });
  });

  it("shows a visible Project relationship loaded from Activity details", async () => {
    mocks.get.mockResolvedValue({ data: { data: {
      taskRelationship: { state: "visible", type: "Project", id: "project-a", label: "Project A" },
    } } });
    render(<CalendarPage />);
    fireEvent.click(await screen.findByRole("button", { name: /Task: Call customer/ }));
    expect(await screen.findByText("Project: Project A")).toBeInTheDocument();
    expect(mocks.get).toHaveBeenCalledWith("task-a");
  });

  it("shows when the relationship migration is required", async () => {
    mocks.get.mockResolvedValueOnce({ data: { data: { taskRelationship: { state: "migration-required" } } } });
    render(<CalendarPage />);
    fireEvent.click(await screen.findByRole("button", { name: /Task: Call customer/ }));
    expect(await screen.findByText("Project and Unit relationships require a database migration.")).toBeInTheDocument();
  });

  it("reports relationship loading errors", async () => {
    mocks.get.mockRejectedValueOnce(new Error("Request failed"));
    render(<CalendarPage />);
    fireEvent.click(await screen.findByRole("button", { name: /Task: Call customer/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Unable to load the Task relationship.");
  });

  it.each(["Month", "Week", "Day"])("shows due-only Tasks in %s view without scheduling or dragging them", async (view) => {
    const now = new Date();
    const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    mocks.list.mockResolvedValue({ data: { data: [{
      id: "due-task", title: "Due only", subject: "Due only", activityType: "TASK", type: "TASK",
      start: null, end: null, dueOnly: true, dueDate: `${date}T00:00:00.000Z`, status: "PLANNED", priority: "MEDIUM",
    }] } });
    mocks.get.mockResolvedValue({ data: { data: { taskRelationship: null } } });
    render(<CalendarPage />);
    if (view !== "Month") fireEvent.click(screen.getByRole("button", { name: view }));
    const event = await screen.findByRole("button", { name: /Task: Due only, Due/ });
    expect(event).toHaveAttribute("draggable", "false");
    fireEvent.click(event);
    expect(await screen.findByText("Due date (UTC)")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit activity" })).not.toBeInTheDocument();
    expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({
      includeDueTasks: true, dueStart: expect.any(String), dueEnd: expect.any(String),
    }));
  });
});

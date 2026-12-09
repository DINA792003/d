import * as React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import DataOperationPage from "./data-operation-page";

const mocks = vi.hoisted(() => ({
  toast: vi.fn(),
  list: vi.fn(),
  fields: vi.fn(),
  importData: vi.fn(),
  leadImportProfiles: vi.fn(),
  leadImportJob: vi.fn(),
  cancelLeadImportJob: vi.fn(),
  updateData: vi.fn(),
}));

vi.mock("@/contexts/auth-context", () => ({
  useAuth: () => ({
    hasEffectivePermission: () => true,
    hasFullAccess: true,
    isAdmin: false,
    isSuperAdmin: false,
  }),
}));

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock("@/lib/api", () => ({
  objectDefinitionApi: { list: mocks.list, fields: mocks.fields },
  dataAdministrationApi: {
    import: mocks.importData,
    leadImportProfiles: mocks.leadImportProfiles,
    leadImportJob: mocks.leadImportJob,
    cancelLeadImportJob: mocks.cancelLeadImportJob,
    update: mocks.updateData,
  },
}));

describe("Data import batch settings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.list.mockResolvedValue({ data: { data: [{ name: "Project", label: "Project" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [{ name: "name", label: "Name" }] } });
    mocks.leadImportProfiles.mockResolvedValue({ data: { data: { profiles: [], bookedBucket: { isActive: false, ownerCount: 0 } } } });
    mocks.importData.mockImplementation(async (_object: string, _fields: string[], csv: string) => {
      const count = csv.split("\n").length - 1;
      return { data: { success: true, data: { count, rowResults: Array.from({ length: count }, (_, index) => ({ index, status: "success" })) } } };
    });
  });

  it.each(["import", "update"] as const)("uses the CRM theme and retains help without the extra header for %s", async (mode) => {
    const { container } = render(<DataOperationPage mode={mode} />);
    expect(container.firstElementChild).toHaveClass("bg-[#eef8ff]");
    expect(screen.queryByRole("link", { name: /DCT CRM/ })).not.toBeInTheDocument();
    expect(screen.queryByText("DC")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open data import help" }));
    expect(screen.getByRole("heading", { name: "Data Import help" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close help" }));
    expect(screen.queryByRole("heading", { name: "Data Import help" })).not.toBeInTheDocument();
    await waitFor(() => expect(mocks.list).toHaveBeenCalled());
  });

  it("blocks importing a standard object without an import handler", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "Booking", label: "Booking", objectType: "standard" }] } });
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /Booking/ }));
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Name\nExample" } });
    expect(await screen.findByText("Bulk import is not supported for this standard object.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run Insert" })).toBeDisabled();
  });

  it("rejects unsupported file extensions before submitting the import", async () => {
    render(<DataOperationPage mode="import" />);
    const file = new File(["Name\nExample"], "leads.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    fireEvent.change(screen.getByLabelText("Data"), { target: { files: [file] } });

    expect(await screen.findByText("Unsupported file type. Choose a .csv or .tsv file.")).toBeInTheDocument();
    expect(mocks.importData).not.toHaveBeenCalled();
  });

  it("displays warnings for successfully imported records", async () => {
    mocks.importData.mockResolvedValue({ data: { success: true, data: { count: 1, rowResults: [
      { index: 0, status: "success", id: "project-1", warning: "Location could not be refreshed." },
    ] } } });
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /Project/ }));
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Name\nOne" } });
    const run = await screen.findByRole("button", { name: "Run Insert" });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.click(run);
    const grid = screen.getByLabelText("CSV data preview rows");
    await waitFor(() => expect(within(grid).getByText("Warning: Location could not be refreshed.")).toBeInTheDocument());
    expect(within(grid).getByText("Succeeded")).toBeInTheDocument();
  });

  it("uses field labels instead of internal identifiers in import controls", async () => {
    mocks.fields.mockResolvedValue({ data: { data: [
      { name: "Secondary_Phone_with_Country_Code__c", label: "Secondary Phone with Country Code" },
    ] } });
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /Project/ }));
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Source\nExample" } });

    const mapping = await screen.findByLabelText("Map Source to CRM field");
    expect(within(mapping).getByRole("option", { name: "Secondary Phone with Country Code" })).toBeInTheDocument();
    expect(screen.queryByText("Secondary_Phone_with_Country_Code__c")).not.toBeInTheDocument();

    fireEvent.click(await screen.findByRole("button", { name: "Open field reference" }));
    expect(await screen.findAllByText("Secondary Phone with Country Code")).toHaveLength(2);
    expect(screen.queryByText("Secondary_Phone_with_Country_Code__c")).not.toBeInTheDocument();
  });

  it("shows mapping errors below the field and clears them after a valid selection", async () => {
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /Project/ }));
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Mobile No\n123" } });

    const mapping = await screen.findByLabelText("Map Mobile No to CRM field");
    const message = await screen.findByText("Invalid field name");
    expect(mapping).toHaveDisplayValue("Select CRM field");
    expect(mapping).toHaveAttribute("aria-invalid", "true");
    expect(mapping).toHaveAccessibleDescription("Invalid field name");
    expect(message.previousElementSibling).toBe(mapping);
    expect(screen.getByRole("button", { name: "Run Insert" })).toBeDisabled();

    fireEvent.change(mapping, { target: { value: "name" } });
    expect(mapping).toHaveAttribute("aria-invalid", "false");
    expect(screen.queryByText("Invalid field name")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run Insert" })).toBeEnabled();
  });

  it("runs Unit insert batches sequentially even when multiple threads are selected", async () => {
    let finish!: (value: unknown) => void;
    mocks.list.mockResolvedValue({ data: { data: [{ name: "Unit", label: "Unit", objectType: "standard" }] } });
    mocks.importData.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /Unit/ }));
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Name\nOne\nTwo" } });
    fireEvent.change(screen.getByLabelText("Batch size"), { target: { value: "1" } });
    const run = await screen.findByRole("button", { name: "Run Insert" });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.click(run);
    await waitFor(() => expect(mocks.importData).toHaveBeenCalledTimes(1));
    await act(async () => finish({ data: { success: true, data: { count: 1, rowResults: [{ index: 0, status: "success" }] } } }));
    await waitFor(() => expect(mocks.importData).toHaveBeenCalledTimes(2));
  });

  it("automatically selects durable jobs for Lead files over 5,000 rows", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "Lead", label: "Lead", objectType: "standard" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [{ name: "firstName", label: "First Name" }] } });
    mocks.importData.mockResolvedValue({
      data: { success: true, data: { job: { id: "job-large", status: "QUEUED", totalRows: 5_001 } } },
    });
    mocks.leadImportJob.mockResolvedValue({
      data: {
        data: {
          job: { id: "job-large", status: "COMPLETED", totalRows: 5_001, batchSize: 200, threads: 2, processedCount: 5_001, createdCount: 5_001, linkedCount: 0, failedCount: 0, skippedCount: 0 },
          rowResults: [],
          processingRows: [],
          progress: { total: 5_001, processed: 5_001, succeeded: 5_001, failed: 0, skipped: 0, processing: 0, queued: 0 },
          summary: { total: 5_001, imported: 5_001, skipped: 0, failed: [] },
        },
      },
    });
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /Lead/ }));
    const csv = ["First Name", ...Array.from({ length: 5_001 }, (_, index) => `Lead${index}`)].join("\n");
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: csv } });

    expect(await screen.findByText("Large Lead imports automatically run as durable background jobs.")).toBeInTheDocument();
    const backgroundJobCheckbox = screen.getByLabelText("Large Lead imports automatically run as durable background jobs.");
    expect(backgroundJobCheckbox).toBeChecked();
    expect(backgroundJobCheckbox).toBeDisabled();
    expect(screen.getByLabelText("Batch size")).toHaveValue(200);
    expect(screen.getByLabelText("Threads")).toHaveValue(2);
    fireEvent.change(await screen.findByLabelText("Map First Name to CRM field"), { target: { value: "firstName" } });
    fireEvent.click(await screen.findByRole("button", { name: "Run Insert" }));

    await waitFor(() => expect(mocks.importData).toHaveBeenCalledOnce());
    expect(mocks.importData.mock.calls[0][4]).toBe(true);
    expect(mocks.importData.mock.calls[0][6]).toHaveLength(5_001);
    expect(mocks.importData.mock.calls[0][6][0]).toMatch(/:2$/);
    expect(mocks.importData.mock.calls[0][6][5_000]).toMatch(/:5002$/);
    expect(mocks.importData.mock.calls[0][7]).toEqual({ batchSize: 200, threads: 2 });
    await waitFor(() => expect(mocks.leadImportJob).toHaveBeenCalledOnce());
  });

  it("keeps background rows queued until their batch starts and updates live progress", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "Lead", label: "Lead", objectType: "standard" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [{ name: "firstName", label: "First Name" }] } });
    mocks.importData.mockResolvedValue({
      data: { success: true, data: { job: { id: "job-live", status: "QUEUED", totalRows: 4, batchSize: 2, threads: 2, createdCount: 0, linkedCount: 0, processedCount: 0, failedCount: 0, skippedCount: 0 }, rowResults: [] } },
    });
    mocks.leadImportJob
      .mockResolvedValueOnce({
        data: {
          data: {
            job: { id: "job-live", status: "RUNNING", totalRows: 4, batchSize: 2, threads: 2, createdCount: 0, linkedCount: 0, processedCount: 0, failedCount: 0, skippedCount: 0 },
            rowResults: [],
            processingRows: [0, 1],
            progress: { total: 4, processed: 0, succeeded: 0, failed: 0, skipped: 0, processing: 2, queued: 2 },
          },
        },
      })
      .mockResolvedValueOnce({
        data: {
          data: {
            job: { id: "job-live", status: "COMPLETED", totalRows: 4, batchSize: 2, threads: 2, createdCount: 4, linkedCount: 0, processedCount: 4, failedCount: 0, skippedCount: 0 },
            rowResults: Array.from({ length: 4 }, (_, index) => ({ index, status: "success", id: `lead-${index}` })),
            processingRows: [],
            progress: { total: 4, processed: 4, succeeded: 4, failed: 0, skipped: 0, processing: 0, queued: 0 },
            summary: { total: 4, imported: 4, skipped: 0, failed: [] },
          },
        },
      });
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /Lead/ }));
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "First Name\nA\nB\nC\nD" } });
    fireEvent.change(await screen.findByLabelText("Map First Name to CRM field"), { target: { value: "firstName" } });
    fireEvent.click(await screen.findByLabelText("Run this Lead import as a durable background job. Requires the Lead import worker to be running."));
    fireEvent.change(screen.getByLabelText("Batch size"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Threads"), { target: { value: "2" } });

    const run = await screen.findByRole("button", { name: "Run Insert" });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.click(run);

    const grid = screen.getByLabelText("CSV data preview rows");
    await waitFor(() => expect(mocks.leadImportJob).toHaveBeenCalledOnce());
    expect(within(grid).getAllByText("Processing")).toHaveLength(2);
    expect(within(grid).getAllByText("Queued")).toHaveLength(2);
    expect(screen.getByRole("status")).toHaveTextContent("0 / 4 processed · 2 processing");
    expect(mocks.importData.mock.calls[0][7]).toEqual({ batchSize: 2, threads: 2 });

    await waitFor(() => expect(within(grid).getAllByText("Succeeded")).toHaveLength(4), { timeout: 5000 });
  }, 10_000);

  it("cancels queued durable batches while retaining rows already processing", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "Lead", label: "Lead", objectType: "standard" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [{ name: "firstName", label: "First Name" }] } });
    mocks.importData.mockResolvedValue({ data: { success: true, data: {
      job: { id: "job-live", status: "QUEUED", totalRows: 2, createdCount: 0, linkedCount: 0, processedCount: 0, failedCount: 0 },
      rowResults: [],
    } } });
    mocks.cancelLeadImportJob.mockResolvedValue({ data: { data: { status: "CANCELLING", cancelled: 1 } } });
    mocks.leadImportJob
      .mockResolvedValueOnce({ data: { data: {
        job: { id: "job-live", status: "RUNNING", totalRows: 2, createdCount: 0, linkedCount: 0, processedCount: 0, failedCount: 0 },
        rowResults: [], processingRows: [0], progress: { processing: 1, queued: 1 },
      } } })
      .mockResolvedValueOnce({ data: { data: {
        job: { id: "job-live", status: "CANCELLED", totalRows: 2, createdCount: 1, linkedCount: 0, processedCount: 1, failedCount: 0 },
        rowResults: [{ index: 0, status: "success", id: "lead-a" }, { index: 1, status: "cancelled", error: "Cancelled before processing." }],
        processingRows: [], progress: { processing: 0, queued: 0 }, summary: { total: 2, imported: 1, cancelled: 1, skipped: 0, failed: [] },
      } } });
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /Lead/ }));
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "First Name\nA\nB" } });
    fireEvent.change(await screen.findByLabelText("Map First Name to CRM field"), { target: { value: "firstName" } });
    fireEvent.click(await screen.findByLabelText("Run this Lead import as a durable background job. Requires the Lead import worker to be running."));
    fireEvent.click(await screen.findByRole("button", { name: "Run Insert" }));

    await waitFor(() => expect(mocks.leadImportJob).toHaveBeenCalledOnce());
    const cancel = screen.getByRole("button", { name: "Cancel Queued" });
    expect(cancel).toBeEnabled();
    fireEvent.click(cancel);
    await waitFor(() => expect(mocks.cancelLeadImportJob).toHaveBeenCalledWith("job-live"));
    expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Cancellation requested" }));
    const grid = screen.getByLabelText("CSV data preview rows");
    await waitFor(() => {
      expect(within(grid).getByText("Succeeded")).toBeInTheDocument();
      expect(within(grid).getByText("Cancelled")).toBeInTheDocument();
    }, { timeout: 5000 });
  }, 10_000);

  it("retries a rate-limited status check without marking saved rows as failed", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "Lead", label: "Lead", objectType: "standard" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [{ name: "firstName", label: "First Name" }] } });
    mocks.importData.mockResolvedValue({ data: { success: true, data: { job: { id: "job-rate", status: "QUEUED", totalRows: 1 }, rowResults: [] } } });
    mocks.leadImportJob
      .mockRejectedValueOnce({ response: { status: 429, headers: { "retry-after": "0" } } })
      .mockResolvedValueOnce({ data: { data: {
        job: { id: "job-rate", status: "COMPLETED", totalRows: 1, processedCount: 1, createdCount: 1, failedCount: 0 },
        rowResults: [{ index: 0, status: "success", id: "lead-1" }],
        processingRows: [],
        progress: { total: 1, processed: 1, succeeded: 1, failed: 0, skipped: 0, processing: 0, queued: 0 },
        summary: { total: 1, imported: 1, skipped: 0, failed: [] },
      } } });
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /Lead/ }));
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "First Name\nA" } });
    fireEvent.change(await screen.findByLabelText("Map First Name to CRM field"), { target: { value: "firstName" } });
    fireEvent.click(await screen.findByLabelText("Run this Lead import as a durable background job. Requires the Lead import worker to be running."));
    fireEvent.click(await screen.findByRole("button", { name: "Run Insert" }));

    expect(await screen.findByText(/Status checks are rate limited and will retry/)).toBeInTheDocument();
    const grid = screen.getByLabelText("CSV data preview rows");
    expect(within(grid).getByText("Queued")).toBeInTheDocument();
    expect(within(grid).queryByText("Failed")).not.toBeInTheDocument();
    await waitFor(() => expect(within(grid).getByText("Succeeded")).toBeInTheDocument(), { timeout: 5000 });
    expect(mocks.importData).toHaveBeenCalledOnce();
    expect(mocks.leadImportJob).toHaveBeenCalledTimes(2);
  }, 10_000);

  it("continues checking beyond one hour and shows the final results", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "Lead", label: "Lead", objectType: "standard" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [{ name: "firstName", label: "First Name" }] } });
    mocks.importData.mockResolvedValue({ data: { success: true, data: { job: { id: "job-long", status: "QUEUED", totalRows: 2 }, rowResults: [] } } });
    let now = Date.now();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    mocks.leadImportJob
      .mockImplementationOnce(async () => {
        now += 61 * 60 * 1000;
        return { data: { data: {
          job: { id: "job-long", status: "RUNNING", totalRows: 2, processedCount: 1, createdCount: 1, failedCount: 0 },
          rowResults: [{ index: 0, status: "success", id: "lead-1" }],
          processingRows: [1],
          progress: { total: 2, processed: 1, succeeded: 1, failed: 0, skipped: 0, processing: 1, queued: 0 },
        } } };
      })
      .mockRejectedValueOnce({ response: { status: 429, headers: { "retry-after": "0" } } })
      .mockResolvedValueOnce({ data: { data: {
        job: { id: "job-long", status: "COMPLETED", totalRows: 2, processedCount: 2, createdCount: 1, failedCount: 0, skippedCount: 1 },
        rowResults: [{ index: 0, status: "success", id: "lead-1" }, { index: 1, status: "skipped", error: "Duplicate" }],
        processingRows: [],
        progress: { total: 2, processed: 2, succeeded: 1, failed: 0, skipped: 1, processing: 0, queued: 0 },
        summary: { total: 2, imported: 1, skipped: 1, failed: [] },
      } } });
    try {
      render(<DataOperationPage mode="import" />);
      fireEvent.focus(await screen.findByLabelText("Object"));
      fireEvent.click(await screen.findByRole("button", { name: /Lead/ }));
      fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "First Name\nA\nB" } });
      fireEvent.change(await screen.findByLabelText("Map First Name to CRM field"), { target: { value: "firstName" } });
      fireEvent.click(await screen.findByLabelText("Run this Lead import as a durable background job. Requires the Lead import worker to be running."));
      fireEvent.click(await screen.findByRole("button", { name: "Run Insert" }));

      const grid = screen.getByLabelText("CSV data preview rows");
      await waitFor(() => {
        expect(within(grid).getByText("Succeeded")).toBeInTheDocument();
        expect(within(grid).getByText("Skipped")).toBeInTheDocument();
      }, { timeout: 8000 });
      expect(mocks.leadImportJob).toHaveBeenCalledTimes(3);
      expect(screen.getByText(/1 of 2 rows imported, 1 duplicate skipped, 0 failed/)).toBeInTheDocument();
    } finally {
      clock.mockRestore();
    }
  }, 12_000);

  it("retries a rate-limited Lead submission with the same rows instead of failing them", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "Lead", label: "Lead", objectType: "standard" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [{ name: "firstName", label: "First Name" }] } });
    mocks.importData
      .mockRejectedValueOnce({ response: { status: 429, headers: { "retry-after": "0" } } })
      .mockResolvedValueOnce({ data: { success: true, data: { job: { id: "job-submitted", status: "QUEUED", totalRows: 1 }, rowResults: [] } } });
    mocks.leadImportJob.mockResolvedValueOnce({ data: { data: {
      job: { id: "job-submitted", status: "COMPLETED", totalRows: 1, processedCount: 1, createdCount: 1, failedCount: 0 },
      rowResults: [{ index: 0, status: "success", id: "lead-1" }],
      processingRows: [],
      progress: { total: 1, processed: 1, succeeded: 1, failed: 0, skipped: 0, processing: 0, queued: 0 },
      summary: { total: 1, imported: 1, skipped: 0, failed: [] },
    } } });
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /Lead/ }));
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "First Name\nA" } });
    fireEvent.change(await screen.findByLabelText("Map First Name to CRM field"), { target: { value: "firstName" } });
    fireEvent.click(await screen.findByLabelText("Run this Lead import as a durable background job. Requires the Lead import worker to be running."));
    fireEvent.click(await screen.findByRole("button", { name: "Run Insert" }));

    expect(await screen.findByText(/This import will retry automatically/)).toBeInTheDocument();
    const grid = screen.getByLabelText("CSV data preview rows");
    expect(within(grid).getByText("Queued")).toBeInTheDocument();
    expect(within(grid).queryByText("Failed")).not.toBeInTheDocument();
    await waitFor(() => expect(within(grid).getByText("Succeeded")).toBeInTheDocument(), { timeout: 5000 });
    expect(mocks.importData).toHaveBeenCalledTimes(2);
    expect(mocks.importData.mock.calls[1]).toEqual(mocks.importData.mock.calls[0]);
    expect(mocks.leadImportJob).toHaveBeenCalledOnce();
  }, 10_000);

  it("does not mark saved job rows failed when a status check cannot be resumed", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "Lead", label: "Lead", objectType: "standard" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [{ name: "firstName", label: "First Name" }] } });
    mocks.importData.mockResolvedValue({ data: { success: true, data: { job: { id: "job-saved", status: "QUEUED", totalRows: 1 }, rowResults: [] } } });
    mocks.leadImportJob.mockRejectedValueOnce({ response: { status: 403, data: { message: "Access denied" } } });
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /Lead/ }));
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "First Name\nA" } });
    fireEvent.change(await screen.findByLabelText("Map First Name to CRM field"), { target: { value: "firstName" } });
    fireEvent.click(await screen.findByLabelText("Run this Lead import as a durable background job. Requires the Lead import worker to be running."));
    fireEvent.click(await screen.findByRole("button", { name: "Run Insert" }));

    expect(await screen.findByText(/Job job-saved was saved and may still be running/)).toBeInTheDocument();
    const grid = screen.getByLabelText("CSV data preview rows");
    expect(within(grid).getByText("Queued")).toBeInTheDocument();
    expect(within(grid).queryByText("Failed")).not.toBeInTheDocument();
  });

  it("explains when a queued Lead import is waiting behind another active import", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "Lead", label: "Lead", objectType: "standard" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [{ name: "firstName", label: "First Name" }] } });
    mocks.importData.mockResolvedValue({
      data: { success: true, data: { job: { id: "job-queued", status: "QUEUED", totalRows: 1, batchSize: 200, threads: 2, processedCount: 0, createdCount: 0, failedCount: 0 }, rowResults: [] } },
    });
    mocks.leadImportJob
      .mockResolvedValueOnce({
        data: {
          data: {
            job: { id: "job-queued", status: "QUEUED", totalRows: 1, batchSize: 200, threads: 2, processedCount: 0, createdCount: 0, failedCount: 0 },
            rowResults: [],
            processingRows: [],
            hasActiveWorkerBatch: true,
            progress: { total: 1, processed: 0, succeeded: 0, failed: 0, skipped: 0, processing: 0, queued: 1 },
          },
        },
      })
      .mockResolvedValueOnce({
        data: {
          data: {
            job: { id: "job-queued", status: "RUNNING", totalRows: 1, batchSize: 200, threads: 2, processedCount: 0, createdCount: 0, failedCount: 0 },
            rowResults: [],
            processingRows: [0],
            progress: { total: 1, processed: 0, succeeded: 0, failed: 0, skipped: 0, processing: 1, queued: 0 },
          },
        },
      })
      .mockResolvedValueOnce({
        data: {
          data: {
            job: { id: "job-queued", status: "COMPLETED", totalRows: 1, batchSize: 200, threads: 2, processedCount: 1, createdCount: 1, failedCount: 0 },
            rowResults: [{ index: 0, status: "success", id: "lead-1" }],
            processingRows: [],
            progress: { total: 1, processed: 1, succeeded: 1, failed: 0, skipped: 0, processing: 0, queued: 0 },
            summary: { total: 1, imported: 1, skipped: 0, failed: [] },
          },
        },
      });

    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /Lead/ }));
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "First Name\nQueued" } });
    fireEvent.change(await screen.findByLabelText("Map First Name to CRM field"), { target: { value: "firstName" } });
    fireEvent.click(await screen.findByLabelText("Run this Lead import as a durable background job. Requires the Lead import worker to be running."));
    const run = await screen.findByRole("button", { name: "Run Insert" });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.click(run);

    expect(await screen.findByText(/worker is active on another Lead import/i)).toBeInTheDocument();
    await waitFor(() => expect(mocks.leadImportJob).toHaveBeenCalledTimes(2), { timeout: 5000 });
    await waitFor(() => expect(screen.queryByText(/worker is active on another Lead import/i)).not.toBeInTheDocument());
    await waitFor(() => expect(mocks.leadImportJob).toHaveBeenCalledTimes(3), { timeout: 5000 });
  }, 10_000);

  it("reuses stable Lead row keys when retrying a failed client batch", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "Lead", label: "Lead", objectType: "standard" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [{ name: "firstName", label: "First Name" }] } });
    mocks.importData
      .mockRejectedValueOnce(new Error("Connection reset"))
      .mockResolvedValueOnce({ data: { success: true, data: { count: 1, rowResults: [{ index: 0, status: "success" }] } } });
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /Lead/ }));
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "First Name\nRetry" } });
    fireEvent.change(await screen.findByLabelText("Map First Name to CRM field"), { target: { value: "firstName" } });
    const run = await screen.findByRole("button", { name: "Run Insert" });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.click(run);

    const retry = await screen.findByRole("button", { name: "Retry Failed" });
    await waitFor(() => expect(retry).toBeEnabled());
    const originalRowKeys = mocks.importData.mock.calls[0][6];
    expect(originalRowKeys).toHaveLength(1);
    fireEvent.click(retry);

    await waitFor(() => expect(mocks.importData).toHaveBeenCalledTimes(2));
    expect(mocks.importData.mock.calls[1][6]).toEqual(originalRowKeys);
  });

  it("allows User email during insert without exposing unsupported system fields", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "User", label: "User", objectType: "standard" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [
      { name: "email", label: "Email", required: true, isSystemField: true },
      { name: "firstName", label: "First Name", required: true },
      { name: "phone", label: "Phone", required: true },
      { name: "isSuperAdmin", label: "System Admin", isSystemField: true },
    ] } });
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /User/ }));
    await waitFor(() => expect(mocks.fields).toHaveBeenCalledWith("User", { includeSystem: true }));
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Email,First Name,Phone\nsam@example.com,Sam,9876543210" } });
    const run = await screen.findByRole("button", { name: "Run Insert" });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.click(run);
    await waitFor(() => expect(mocks.importData).toHaveBeenCalledWith(
      "User", expect.arrayContaining(["email", "firstName", "phone"]), expect.any(String), expect.any(Object),
    ));
    expect(screen.getByText("User passwords are not imported. Use User management to set or reset passwords.")).toBeInTheDocument();
  });

  it("allows Activity inserts when no field metadata has been configured", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "Activity", label: "Activity", objectType: "standard" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [] } });
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /Activity/ }));
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Activity Type,Subject\nTASK,Follow up" } });
    const run = await screen.findByRole("button", { name: "Run Insert" });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.click(run);
    await waitFor(() => expect(mocks.importData).toHaveBeenCalledWith(
      "Activity", expect.arrayContaining(["type", "subject"]), expect.any(String), expect.any(Object),
    ));
  });

  it("allows Follow-up inserts while excluding fields unsupported by its creation workflow", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "FollowUp", label: "Follow-up", objectType: "standard" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [
      { name: "title", label: "Title" },
      { name: "description", label: "Description" },
      { name: "dueDate", label: "Due Date" },
      { name: "followUpNumber", label: "Follow-up Number" },
    ] } });
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /FollowUp/ }));
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Title,Description,Due Date\nCall,Note,2099-01-01" } });
    const run = await screen.findByRole("button", { name: "Run Insert" });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Open field reference" }));
    expect(screen.queryByText("followUpNumber")).not.toBeInTheDocument();
    fireEvent.click(run);
    await waitFor(() => expect(mocks.importData).toHaveBeenCalledWith(
      "FollowUp", expect.arrayContaining(["title", "description", "dueDate"]), expect.any(String), expect.any(Object),
    ));
  });

  it("allows Site Visit imports with workflow fields and excludes unsupported fields", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "SiteVisit", label: "Site Visit", objectType: "standard" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [
      { name: "leadId", label: "Lead ID", required: true },
      { name: "projectId", label: "Project ID", required: true },
      { name: "scheduledAt", label: "Scheduled Date/Time", required: true },
      { name: "notes", label: "Notes", required: true },
      { name: "custom_flag", label: "Custom Flag", siteVisitImportable: true },
      { name: "queueId", label: "Queue ID" },
    ] } });
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /SiteVisit/ }));
    await waitFor(() => expect(mocks.fields).toHaveBeenCalledWith("SiteVisit", { importFields: true }));
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Lead ID,Project ID,Scheduled Date/Time,Notes,Custom Flag\nlead-a,project-a,2099-01-01T10:00:00Z,Visit,yes" } });
    const run = await screen.findByRole("button", { name: "Run Insert" });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Open field reference" }));
    expect(screen.queryByText("queueId")).not.toBeInTheDocument();
    fireEvent.click(run);
    await waitFor(() => expect(mocks.importData).toHaveBeenCalledWith(
      "SiteVisit", expect.arrayContaining(["leadId", "projectId", "scheduledAt", "notes", "custom_flag"]), expect.any(String), expect.any(Object),
    ));
  });

  it("allows supported Task imports and hides fields without backing", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "Task", label: "Task", objectType: "standard" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [
      { name: "sf_Subject", label: "Subject", required: true },
      { name: "sf_ActivityDate", label: "Due Date", required: true },
      { name: "sf_Status", label: "Status", required: true },
      { name: "sf_OwnerId", label: "Assigned To", required: true },
      { name: "sf_WhoId", label: "Name", required: true },
      { name: "sf_WhatId", label: "Related To", required: true },
      { name: "sf_IsRecurrence", label: "Recurring" },
    ] } });
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /Task/ }));
    await waitFor(() => expect(mocks.fields).toHaveBeenCalledWith("Task", { importFields: true }));
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Subject,Due Date,Status,Assigned To,Name,Related To\nCall,2099-01-01,Completed,user-a,lead-a,project-a" } });
    const run = await screen.findByRole("button", { name: "Run Insert" });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Open field reference" }));
    expect(screen.queryByText("sf_IsRecurrence")).not.toBeInTheDocument();
    fireEvent.click(run);
    await waitFor(() => expect(mocks.importData).toHaveBeenCalledWith(
      "Task", expect.arrayContaining(["sf_Subject", "sf_WhatId"]), expect.any(String), expect.any(Object),
    ));
  });

  it("allows Call Detail imports and warns about normal call workflow effects", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "CallDetail", label: "Call Detail", objectType: "standard" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [
      { name: "leadId", label: "Lead ID", required: true, isSystemField: true },
      { name: "callType", label: "Call Type", required: true },
      { name: "startAt", label: "Start Time", required: true },
      { name: "endAt", label: "End Time", required: true },
      { name: "duration", label: "Duration", isSystemField: true },
    ] } });
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /CallDetail/ }));
    await waitFor(() => expect(mocks.fields).toHaveBeenCalledWith("CallDetail", { includeSystem: true, importFields: true }));
    expect(await screen.findByText(/Call imports run the normal call workflow/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Lead ID,Call Type,Start Time,End Time\nlead-a,OUTBOUND,2030-01-02T10:00:00Z,2030-01-02T10:05:00Z" } });
    const run = await screen.findByRole("button", { name: "Run Insert" });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.click(run);
    await waitFor(() => expect(mocks.importData).toHaveBeenCalledWith(
      "CallDetail", expect.arrayContaining(["leadId", "callType", "startAt", "endAt"]), expect.any(String), expect.any(Object),
    ));
  });

  it("offers only supported Task export fields and lets users select the record ID", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "Task", label: "Task", objectType: "standard" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [
      { name: "sf_Subject", label: "Subject", required: true },
      { name: "sf_WhatId", label: "Related To", required: true },
      { name: "sf_IsRecurrence", label: "Recurring" },
    ] } });
    render(<DataOperationPage mode="export" />);
    await screen.findByRole("option", { name: /Task/ });
    fireEvent.change(screen.getByLabelText("Object"), { target: { value: "Task" } });
    const id = await screen.findByRole("checkbox", { name: /Record ID/ });
    expect(screen.queryByText("Recurring")).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /Related To/ })).not.toBeDisabled();
    fireEvent.click(id);
    expect(screen.getByRole("button", { name: /Export CSV/ })).toBeEnabled();
  });

  it("requires confirmation before custom-object blank cells clear values", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "CustomObject", label: "Custom Object", objectType: "custom" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [{ name: "name", label: "Name" }] } });
    render(<DataOperationPage mode="update" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /Custom Object/ }));
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Id,Name\nrecord-1," } });
    const confirmation = await screen.findByLabelText("I understand that blank mapped cells can clear existing values.");
    const run = screen.getByRole("button", { name: "Run Update" });
    expect(run).toBeDisabled();
    fireEvent.click(confirmation);
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Id,Name\nrecord-2," } });
    await waitFor(() => expect(screen.getByLabelText("I understand that blank mapped cells can clear existing values.")).not.toBeChecked());
    expect(run).toBeDisabled();
  });

  it("uses Lead record IDs and blocks duplicates across the entire file", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "Lead", label: "Lead", objectType: "standard" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [{ name: "firstName", label: "First Name" }] } });
    render(<DataOperationPage mode="update" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /Lead/ }));
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Id,First Name\nlead-a,A\nlead-a,B" } });
    const run = await screen.findByRole("button", { name: "Run Update" });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.click(run);
    expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Duplicate Lead IDs" }));
    expect(mocks.updateData).not.toHaveBeenCalled();
  });

  it("allows clearing and retyping settings, validates limits, and uses the selected batch size", async () => {
    render(<DataOperationPage mode="import" />);

    await screen.findByPlaceholderText("Select an object");
    const object = screen.getByLabelText("Object");
    fireEvent.focus(object);
    fireEvent.click(await screen.findByRole("button", { name: /Project/ }));
    fireEvent.change(screen.getByLabelText("Paste CSV data"), {
      target: { value: "Name\nOne\nTwo\nThree" },
    });
    const run = await screen.findByRole("button", { name: "Run Insert" });
    await waitFor(() => expect(run).toBeEnabled());

    const batch = screen.getByLabelText("Batch size");
    const threads = screen.getByLabelText("Threads");
    expect(threads).toHaveValue(2);
    fireEvent.change(batch, { target: { value: "" } });
    expect(batch).toHaveValue(null);
    expect(run).toBeDisabled();
    fireEvent.change(batch, { target: { value: "2" } });
    expect(batch).toHaveValue(2);
    fireEvent.change(threads, { target: { value: "" } });
    expect(threads).toHaveValue(null);
    expect(run).toBeDisabled();
    fireEvent.change(threads, { target: { value: "5" } });
    expect(screen.getByText("Enter a whole number from 1 to 4.")).toBeInTheDocument();
    expect(run).toBeDisabled();
    fireEvent.change(threads, { target: { value: "1" } });
    expect(run).toBeEnabled();

    fireEvent.click(run);
    await waitFor(() => expect(mocks.importData).toHaveBeenCalledTimes(2));
    expect(mocks.importData.mock.calls.map((call) => call[2])).toEqual([
      "name\nOne\nTwo",
      "name\nThree",
    ]);
  });

  it("rejects fractional and out-of-range batch sizes without replacing the input", async () => {
    render(<DataOperationPage mode="import" />);
    await screen.findByPlaceholderText("Select an object");
    const batch = screen.getByLabelText("Batch size");
    fireEvent.change(batch, { target: { value: "1001" } });
    expect(batch).toHaveValue(1001);
    expect(screen.getByText("Enter a whole number from 1 to 1000.")).toBeInTheDocument();
    fireEvent.change(batch, { target: { value: "1.5" } });
    expect(batch).toHaveValue(1.5);
    expect(batch).toHaveAttribute("aria-invalid", "true");
    fireEvent.change(batch, { target: { value: "200" } });
    expect(batch).toHaveAttribute("aria-invalid", "false");
  });

  it("shows queued and processing rows only after running, then individual results and filters", async () => {
    let finishFirst!: (value: unknown) => void;
    let finishSecond!: (value: unknown) => void;
    mocks.importData
      .mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { finishSecond = resolve; }));
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /Project/ }));
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Name\nOne\nTwo" } });
    const run = await screen.findByRole("button", { name: "Run Insert" });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.change(screen.getByLabelText("Batch size"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("Threads"), { target: { value: "1" } });
    const grid = screen.getByLabelText("CSV data preview rows");
    expect(within(grid).queryByText("Queued")).not.toBeInTheDocument();
    fireEvent.click(run);
    await waitFor(() => expect(within(grid).getByText("Processing")).toBeInTheDocument());
    expect(within(grid).getByText("Queued")).toBeInTheDocument();
    expect(screen.getByLabelText("Paste CSV data")).toBeDisabled();

    await act(async () => finishFirst({ data: { success: true, data: { count: 1, rowResults: [{ index: 0, status: "success", id: "record-1", action: "Created" }] } } }));
    await waitFor(() => expect(mocks.importData).toHaveBeenCalledTimes(2));
    expect(within(grid).getByText("Succeeded")).toBeInTheDocument();
    expect(within(grid).getByText("record-1")).toBeInTheDocument();
    expect(within(grid).getByText("Processing")).toBeInTheDocument();
    await act(async () => finishSecond({ data: { success: false, error: "Required field missing: Company", data: { count: 0, rowResults: [{ index: 0, status: "failed", error: "Required field missing: Company" }] } } }));
    await waitFor(() => expect(within(grid).getByText("Required field missing: Company")).toBeInTheDocument());
    expect(within(grid).getByText("Failed")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("1 Succeeded"));
    expect(within(grid).queryByText("One")).not.toBeInTheDocument();
    expect(within(grid).getByText("Two")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Name\nNew" } });
    await waitFor(() => expect(within(grid).getByText("New")).toBeInTheDocument());
    expect(within(grid).queryByText("Failed")).not.toBeInTheDocument();
  });

  it("shows a request-level missing field error on each submitted row", async () => {
    mocks.fields.mockResolvedValue({ data: { data: [{ name: "name", label: "Name" }, { name: "company", label: "Company", required: true }] } });
    mocks.importData.mockRejectedValue({ response: { data: { success: false, error: "Please select all required fields: company" } } });
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /Project/ }));
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Name\nOne\nTwo" } });
    const run = await screen.findByRole("button", { name: "Run Insert" });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.click(run);
    const grid = screen.getByLabelText("CSV data preview rows");
    await waitFor(() => expect(within(grid).getAllByText("Please select all required fields: company")).toHaveLength(2));
    expect(within(grid).getAllByText("Failed")).toHaveLength(2);
  });

  it("cancels only queued batches and lets an in-flight batch finish", async () => {
    let finish!: (value: unknown) => void;
    mocks.importData.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /Project/ }));
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Name\nOne\nTwo\nThree" } });
    const run = await screen.findByRole("button", { name: "Run Insert" });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.change(screen.getByLabelText("Batch size"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("Threads"), { target: { value: "1" } });
    fireEvent.click(run);
    const grid = screen.getByLabelText("CSV data preview rows");
    const cancel = await screen.findByRole("button", { name: "Cancel Queued" });
    await waitFor(() => expect(cancel).toBeEnabled());
    fireEvent.click(cancel);
    expect(within(grid).getAllByText("Cancelled")).toHaveLength(2);
    expect(within(grid).getByText("Processing")).toBeInTheDocument();
    await act(async () => finish({ data: { success: true, data: { count: 1, rowResults: [{ index: 0, status: "success" }] } } }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Run Insert" })).toBeEnabled());
    expect(mocks.importData).toHaveBeenCalledTimes(1);
    expect(within(grid).getByText("Succeeded")).toBeInTheDocument();
    expect(screen.getByText(/2 queued rows were cancelled before submission/)).toBeInTheDocument();
  });

  it("retries only confirmed-unsaved rows and leaves uncertain and successful rows alone", async () => {
    mocks.importData
      .mockResolvedValueOnce({ data: { success: true, data: { count: 1, rowResults: [
        { index: 0, status: "success", id: "one-id" },
        { index: 1, status: "failed", error: "Project not found", safeToRetry: true },
      ] } } })
      .mockRejectedValueOnce(new Error("Connection lost"))
      .mockResolvedValueOnce({ data: { success: true, data: { count: 1, rowResults: [
        { index: 0, status: "success", id: "two-id" },
      ] } } });
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /Project/ }));
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Name\nOne\nTwo\nThree" } });
    const run = await screen.findByRole("button", { name: "Run Insert" });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.change(screen.getByLabelText("Batch size"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Threads"), { target: { value: "1" } });
    fireEvent.click(run);
    const retry = screen.getByRole("button", { name: "Retry Failed" });
    await waitFor(() => expect(retry).toBeEnabled());
    fireEvent.click(retry);
    await waitFor(() => expect(mocks.importData).toHaveBeenCalledTimes(3));
    expect(mocks.importData.mock.calls[2][2]).toBe("name\nTwo");
    const grid = screen.getByLabelText("CSV data preview rows");
    await waitFor(() => expect(within(grid).getByText("two-id")).toBeInTheDocument());
    expect(within(grid).getByText("one-id")).toBeInTheDocument();
    expect(within(grid).getByText("Connection lost")).toBeInTheDocument();
    expect(retry).toBeDisabled();
  });

  it("maps a custom record ID and submits a partial update", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "CustomObject", label: "Custom", objectType: "custom" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [{ name: "name", label: "Name", required: true }] } });
    mocks.updateData.mockResolvedValue({ data: { success: true, data: { count: 1, updated: 1, rowResults: [{ index: 0, status: "success", id: "record-1", action: "UPDATE" }] } } });
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /CustomObject/ }));
    fireEvent.change(screen.getByLabelText("Action"), { target: { value: "update" } });
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Id,Name\nrecord-1,New name" } });
    const run = await screen.findByRole("button", { name: "Run Update" });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.click(run);
    await waitFor(() => expect(mocks.updateData).toHaveBeenCalledWith(
      "CustomObject",
      expect.objectContaining({ fields: expect.arrayContaining(["id", "name"]), csv: "id,name\nrecord-1,New name" }),
      expect.any(Object),
    ));
    await waitFor(() => expect(within(screen.getByLabelText("CSV data preview rows")).getByText("UPDATE")).toBeInTheDocument());
  });

  it("does not offer an unsupported standard-object update as a working operation", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "Booking", label: "Booking", objectType: "standard" }] } });
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /Booking/ }));
    fireEvent.change(screen.getByLabelText("Action"), { target: { value: "update" } });
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Name\nUnit A" } });
    expect(await screen.findByText("Bulk updates are not yet supported for this standard object.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run Update" })).toBeDisabled();
  });

  it("maps an Enquiry ID and submits supported Enquiry fields", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "Enquiry", label: "Enquiry", objectType: "standard" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [{ name: "description", label: "Description" }] } });
    mocks.updateData.mockResolvedValue({ data: { success: true, data: { count: 1, updated: 1, rowResults: [{ index: 0, status: "success", id: "enquiry-1", action: "UPDATE" }] } } });
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /Enquiry/ }));
    fireEvent.change(screen.getByLabelText("Action"), { target: { value: "update" } });
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Id,Description\nenquiry-1,New description" } });
    const run = await screen.findByRole("button", { name: "Run Update" });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.click(run);
    await waitFor(() => expect(mocks.updateData).toHaveBeenCalledWith(
      "Enquiry",
      expect.objectContaining({ fields: expect.arrayContaining(["id", "description"]), csv: "id,description\nenquiry-1,New description" }),
      expect.any(Object),
    ));
  });

  it("maps a Call Detail ID and submits supported Call Detail fields", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "CallDetail", label: "Call Detail", objectType: "standard" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [{ name: "notes", label: "Notes" }] } });
    mocks.updateData.mockResolvedValue({ data: { success: true, data: { count: 1, updated: 1, rowResults: [{ index: 0, status: "success", id: "call-1", action: "UPDATE" }] } } });
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /Call Detail/ }));
    fireEvent.change(screen.getByLabelText("Action"), { target: { value: "update" } });
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Id,Notes\ncall-1,Imported notes" } });
    const run = await screen.findByRole("button", { name: "Run Update" });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.click(run);
    await waitFor(() => expect(mocks.updateData).toHaveBeenCalledWith(
      "CallDetail",
      expect.objectContaining({ fields: expect.arrayContaining(["id", "notes"]), csv: "id,notes\ncall-1,Imported notes" }),
      expect.any(Object),
    ));
  });

  it("requires a project ID and submits a partial project update", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "Project", label: "Project", objectType: "standard" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [{ name: "id", label: "Project ID", required: false }, { name: "name", label: "Name" }] } });
    mocks.updateData.mockResolvedValue({ data: { success: true, data: { count: 1, updated: 1, rowResults: [{ index: 0, status: "success", id: "project-1", action: "UPDATE" }] } } });
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /Project/ }));
    fireEvent.change(screen.getByLabelText("Action"), { target: { value: "update" } });
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Name\nNew name" } });
    const run = await screen.findByRole("button", { name: "Run Update" });
    await waitFor(() => expect(run).toBeDisabled());
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Id,Name\nproject-1,New name" } });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.click(run);
    await waitFor(() => expect(mocks.updateData).toHaveBeenCalledWith(
      "Project",
      expect.objectContaining({ fields: expect.arrayContaining(["id", "name"]), csv: "id,name\nproject-1,New name" }),
      expect.any(Object),
    ));
  });

  it("maps a unit ID and submits Salesforce-named update fields", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "Unit", label: "Unit", objectType: "standard" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [{ name: "Unit_Price__c", label: "Unit Price" }] } });
    mocks.updateData.mockResolvedValue({ data: { success: true, data: { count: 1, updated: 1, rowResults: [{ index: 0, status: "success", id: "unit-1", action: "UPDATE" }] } } });
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /Unit/ }));
    fireEvent.change(screen.getByLabelText("Action"), { target: { value: "update" } });
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Id,Unit Price\nunit-1,150" } });
    const run = await screen.findByRole("button", { name: "Run Update" });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.click(run);
    await waitFor(() => expect(mocks.updateData).toHaveBeenCalledWith(
      "Unit",
      expect.objectContaining({ fields: expect.arrayContaining(["id", "Unit_Price__c"]), csv: "id,Unit_Price__c\nunit-1,150" }),
      expect.any(Object),
    ));
  });

  it("maps a user ID and submits editable user fields", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "User", label: "User", objectType: "standard" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [{ name: "id", label: "User ID", isSystemField: true }, { name: "firstName", label: "First Name", required: true }] } });
    mocks.updateData.mockResolvedValue({ data: { success: true, data: { count: 1, updated: 1, rowResults: [{ index: 0, status: "success", id: "user-1", action: "UPDATE" }] } } });
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /User/ }));
    fireEvent.change(screen.getByLabelText("Action"), { target: { value: "update" } });
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Id,First Name\nuser-1,New" } });
    const run = await screen.findByRole("button", { name: "Run Update" });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.click(run);
    await waitFor(() => expect(mocks.updateData).toHaveBeenCalledWith(
      "User",
      expect.objectContaining({ fields: expect.arrayContaining(["id", "firstName"]), csv: "id,firstName\nuser-1,New" }),
      expect.any(Object),
    ));
  });

  it("maps a follow-up ID and submits an update", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "FollowUp", label: "Follow-up", objectType: "standard" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [{ name: "title", label: "Title" }] } });
    mocks.updateData.mockResolvedValue({ data: { success: true, data: { count: 1, updated: 1, rowResults: [{ index: 0, status: "success", id: "follow-up-1", action: "UPDATE" }] } } });
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /FollowUp/ }));
    fireEvent.change(screen.getByLabelText("Action"), { target: { value: "update" } });
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Id,Title\nfollow-up-1,New title" } });
    const run = await screen.findByRole("button", { name: "Run Update" });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.click(run);
    await waitFor(() => expect(mocks.updateData).toHaveBeenCalledWith(
      "FollowUp",
      expect.objectContaining({ fields: expect.arrayContaining(["id", "title"]), csv: "id,title\nfollow-up-1,New title" }),
      expect.any(Object),
    ));
  });

  it("maps a site visit ID and submits an update", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "SiteVisit", label: "Site Visit", objectType: "standard" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [{ name: "notes", label: "Notes" }] } });
    mocks.updateData.mockResolvedValue({ data: { success: true, data: { count: 1, updated: 1, rowResults: [{ index: 0, status: "success", id: "visit-1", action: "UPDATE" }] } } });
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /SiteVisit/ }));
    fireEvent.change(screen.getByLabelText("Action"), { target: { value: "update" } });
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Id,Notes\nvisit-1,New notes" } });
    const run = await screen.findByRole("button", { name: "Run Update" });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.click(run);
    await waitFor(() => expect(mocks.updateData).toHaveBeenCalledWith(
      "SiteVisit",
      expect.objectContaining({ fields: expect.arrayContaining(["id", "notes"]), csv: "id,notes\nvisit-1,New notes" }),
      expect.any(Object),
    ));
  });

  it("offers supported Activity fields when the standard object has no field metadata", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "Activity", label: "Activity", objectType: "standard" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [] } });
    mocks.updateData.mockResolvedValue({ data: { success: true, data: { count: 1, updated: 1, rowResults: [{ index: 0, status: "success", id: "activity-1", action: "UPDATE" }] } } });
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /Activity/ }));
    fireEvent.change(screen.getByLabelText("Action"), { target: { value: "update" } });
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Id,Subject\nactivity-1,New subject" } });
    const run = await screen.findByRole("button", { name: "Run Update" });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.click(run);
    await waitFor(() => expect(mocks.updateData).toHaveBeenCalledWith(
      "Activity",
      expect.objectContaining({ fields: expect.arrayContaining(["id", "subject"]), csv: "id,subject\nactivity-1,New subject" }),
      expect.any(Object),
    ));
  });

  it("maps Salesforce Task fields and requires its Activity record ID", async () => {
    mocks.list.mockResolvedValue({ data: { data: [{ name: "Task", label: "Task", objectType: "standard" }] } });
    mocks.fields.mockResolvedValue({ data: { data: [{ name: "sf_Subject", label: "Subject" }] } });
    mocks.updateData.mockResolvedValue({ data: { success: true, data: { count: 1, updated: 1, rowResults: [{ index: 0, status: "success", id: "task-1", action: "UPDATE" }] } } });
    render(<DataOperationPage mode="import" />);
    fireEvent.focus(await screen.findByLabelText("Object"));
    fireEvent.click(await screen.findByRole("button", { name: /Task/ }));
    fireEvent.change(screen.getByLabelText("Action"), { target: { value: "update" } });
    fireEvent.change(screen.getByLabelText("Paste CSV data"), { target: { value: "Id,Subject\ntask-1,New subject" } });
    const run = await screen.findByRole("button", { name: "Run Update" });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.click(run);
    await waitFor(() => expect(mocks.updateData).toHaveBeenCalledWith(
      "Task",
      expect.objectContaining({ fields: expect.arrayContaining(["id", "sf_Subject"]), csv: "id,sf_Subject\ntask-1,New subject" }),
      expect.any(Object),
    ));
  });
});

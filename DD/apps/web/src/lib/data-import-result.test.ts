import { describe, expect, it } from "vitest";
import { buildImportRowOutcomes, getImportErrorMessage, summarizeImportResult } from "./data-import-result";

describe("getImportErrorMessage", () => {
  it("uses the server error body instead of a generic request failure", () => {
    expect(getImportErrorMessage({
      response: { data: { error: "Database unavailable.", details: { jobId: "job-a" } } },
      message: "Request failed with status code 500",
    })).toBe("Database unavailable.");
  });

  it("shows the HTTP status with a proxy failure message", () => {
    expect(getImportErrorMessage({
      response: {
        status: 502,
        data: { statusCode: 502, error: "Unable to connect to backend service (ECONNRESET)" },
      },
    })).toBe("HTTP 502: Unable to connect to backend service (ECONNRESET)");
  });

  it("prefers the diagnostic server detail over a generic HTTP 500 message", () => {
    expect(getImportErrorMessage({
      response: {
        status: 500,
        data: {
          error: "The import failed because of a server error.",
          details: { code: "P2022", message: "The column `batchSize` does not exist." },
        },
      },
    })).toBe("HTTP 500: The column `batchSize` does not exist.");
  });

  it("falls back to server details and then the client error message", () => {
    expect(getImportErrorMessage({ response: { data: { details: { reason: "Malformed CSV" } } } }))
      .toBe("Malformed CSV");
    expect(getImportErrorMessage(new Error("Connection lost"))).toBe("Connection lost");
    expect(getImportErrorMessage(null)).toBe("The import request failed.");
  });
});

describe("buildImportRowOutcomes", () => {
  it("uses explicit row outcomes to distinguish successes and failures", () => {
    expect(buildImportRowOutcomes(3, {
      success: true,
      data: {
        rowResults: [
          { index: 0, status: "success" },
          { index: 1, status: "failed", error: "Invalid phone number" },
          { index: 2, status: "success" },
        ],
      },
    })).toEqual([
      { index: 0, status: "success" },
      { index: 1, status: "failed", error: "Invalid phone number" },
      { index: 2, status: "success" },
    ]);
  });

  it("preserves duplicate skips as a distinct row outcome", () => {
    expect(buildImportRowOutcomes(3, {
      success: true,
      data: {
        rowResults: [
          { index: 0, status: "success" },
          { index: 1, status: "skipped", error: "Duplicate contact" },
          { index: 2, status: "failed", error: "Invalid phone" },
        ],
      },
    })).toMatchObject([
      { index: 0, status: "success" },
      { index: 1, status: "skipped", error: "Duplicate contact" },
      { index: 2, status: "failed", error: "Invalid phone" },
    ]);
  });

  it("preserves cancelled outcomes without treating them as imported", () => {
    expect(buildImportRowOutcomes(2, {
      success: false,
      data: { rowResults: [{ index: 0, status: "skipped" }, { index: 1, status: "cancelled" }] },
    })).toEqual([{ index: 0, status: "skipped" }, { index: 1, status: "cancelled" }]);
  });

  it("does not label unimported rows as successful after a validation failure", () => {
    expect(buildImportRowOutcomes(3, {
      success: false,
      row: 3,
      error: "Import failed on row 3: Phone is invalid",
      data: {
        rowResults: [
          { index: 0, status: "failed", error: "Not imported because validation failed on row 3." },
          { index: 1, status: "failed", error: "Import failed on row 3: Phone is invalid" },
          { index: 2, status: "failed", error: "Not imported because validation failed on row 3." },
        ],
      },
    })).toMatchObject([
      { index: 0, status: "failed" },
      { index: 1, status: "failed", error: "Import failed on row 3: Phone is invalid" },
      { index: 2, status: "failed" },
    ]);
  });

  it("does not infer successful rows when the server confirms no imported records", () => {
    expect(buildImportRowOutcomes(1, {
      success: true,
      data: { count: 0 },
    })).toEqual([{
      index: 0,
      status: "failed",
      error: "The server did not confirm that this row was imported.",
    }]);
  });

  it("does not guess which rows succeeded when only a partial count is returned", () => {
    expect(buildImportRowOutcomes(2, { success: true, data: { count: 1 } }))
      .toEqual([
        { index: 0, status: "failed", error: "The server did not confirm that this row was imported." },
        { index: 1, status: "failed", error: "The server did not confirm that this row was imported." },
      ]);
  });

  it("allows retry only when the server confirms the request made no changes", () => {
    expect(buildImportRowOutcomes(1, { success: false, error: "Required field missing", notProcessed: true }))
      .toEqual([{ index: 0, status: "failed", error: "Required field missing", safeToRetry: true }]);
    expect(buildImportRowOutcomes(1, { success: false, error: "Connection lost" }))
      .toEqual([{ index: 0, status: "failed", error: "Connection lost" }]);
  });
});

describe("summarizeImportResult", () => {
  it("reports cancellation rather than a successful upload", () => {
    expect(summarizeImportResult("Lead", {
      success: false,
      data: { summary: { total: 3, imported: 0, skipped: 1, cancelled: 2, failed: [] } },
    })).toMatchObject({
      kind: "partial",
      title: "Import cancelled",
      description: expect.stringContaining("2 queued rows cancelled"),
    });
  });
  it("confirms created standard records", () => {
    expect(summarizeImportResult("Booking", { success: true, data: { count: 3 } })).toEqual({
      kind: "success",
      title: "Data uploaded successfully",
      description: "Successfully uploaded 3 records.",
    });
  });

  it("explains when lead rows matched existing leads instead of creating new leads", () => {
    expect(summarizeImportResult("Lead", { success: true, data: { count: 0, linkedEnquiries: 2 } })).toEqual({
      kind: "success",
      title: "Data uploaded successfully",
      description: "Processed 2 rows: 0 new leads created and 2 rows matched to existing leads.",
    });
  });

  it("shows imported, duplicate-skipped, and failed counts in the Lead import summary", () => {
    expect(summarizeImportResult("Lead", {
      success: true,
      data: {
        count: 2,
        summary: {
          total: 4,
          imported: 2,
          skipped: 1,
          failed: [{ row: 5, error: "Invalid phone" }],
        },
      },
    })).toEqual({
      kind: "partial",
      title: "Import partially complete",
      description: "Lead import finished: 2 of 4 rows imported, 1 duplicate skipped, 1 failed. First failure (row 5): Invalid phone",
    });
  });

  it("treats a completed all-duplicate Lead import as a successful skip-only result", () => {
    expect(summarizeImportResult("Lead", {
      success: true,
      data: {
        count: 0,
        summary: { total: 3, imported: 0, skipped: 3, failed: [] },
      },
    })).toEqual({
      kind: "success",
      title: "Data uploaded successfully",
      description: "Lead import finished: 0 of 3 rows imported, 3 duplicates skipped, 0 failed.",
    });
  });

  it("reports a completed 50,000-record upload in the success notification", () => {
    expect(summarizeImportResult("Contact", { success: true, data: { count: 50_000 } })).toEqual({
      kind: "success",
      title: "Data uploaded successfully",
      description: "Successfully uploaded 50,000 records.",
    });
  });

  it("reports partial custom-record imports and row failures", () => {
    expect(summarizeImportResult("CustomObject", {
      success: true,
      data: { created: 1, errors: [{ index: 1, error: "Name is required" }] },
    })).toEqual({
      kind: "partial",
      title: "Import partially complete",
      description: "Successfully uploaded 1 record. 1 row failed. First error: Name is required",
    });
  });

  it("never reports success when the server created no records", () => {
    expect(summarizeImportResult("CustomObject", {
      success: true,
      data: { created: 0, errors: [{ index: 0, error: "Name is required" }] },
    })).toEqual({
      kind: "error",
      title: "Import failed",
      description: "No records were imported. Name is required",
    });
  });

  it("uses update language for Lead data updates", () => {
    expect(summarizeImportResult("Lead", {
      success: true,
      data: { count: 2, errors: [] },
    }, "update")).toEqual({
      kind: "success",
      title: "Data updated successfully",
      description: "Updated 2 Leads.",
    });
  });

  it("summarizes ID-keyed Lead upserts as creates and updates", () => {
    expect(summarizeImportResult("Lead", {
      success: true,
      data: { count: 3, created: 1, updated: 2, errors: [] },
    }, "update")).toMatchObject({
      kind: "success",
      description: "Upserted 3 Leads: 1 created and 2 updated.",
    });
  });
});

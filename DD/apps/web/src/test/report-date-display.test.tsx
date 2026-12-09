import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setTenantTimezone } from "@/lib/date-format";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useParams: () => ({ id: "report-1" }),
}));
vi.mock("@/contexts/auth-context", () => ({
  useAuth: () => ({ getLeadStatusLabel: (value: string) => value, leadStatuses: [] }),
}));

import NewReportPage from "@/app/(dashboard)/reports/new/page";
import ReportDetailsPage from "@/app/(dashboard)/reports/[id]/page";

const timestamp = "2026-12-03T16:50:16.116Z";
const fields = [
  { key: "createdAt", label: "Created Date", type: "date" },
  { key: "notes", label: "Notes", type: "string" },
];
const row = { createdAt: timestamp, notes: timestamp };
const response = (data: unknown) => ({ ok: true, json: async () => ({ success: true, data }) });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setTenantTimezone();
});

describe("report date display", () => {
  it("formats preview date cells using metadata but leaves date-like text untouched", async () => {
    setTenantTimezone("America/Los_Angeles");
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("/reports/metadata")) return response({ objects: [{ name: "Lead", label: "Lead", fields }] });
      if (url.includes("/reports/run")) return response({ columns: ["createdAt", "notes"], rows: [row], totalRows: 1 });
      throw new Error(`Unexpected request: ${url}`);
    }));
    render(<NewReportPage />);
    expect(await screen.findByText("3 Dec 2026, 08:50 AM")).toBeInTheDocument();
    expect(screen.getByText(timestamp)).toBeInTheDocument();
  });

  it("formats saved grouped report labels and rows using report field types", async () => {
    setTenantTimezone("America/Los_Angeles");
    const report = { id: "report-1", name: "Dates", objectName: "Lead", type: "SUMMARY", columns: ["createdAt", "notes"], rowGroups: ["createdAt"], createdAt: timestamp };
    const result = {
      columns: report.columns, columnTypes: { createdAt: "date", notes: "string" }, rows: [row], totalRows: 1,
      groups: [{ group: "2026-12-03", groupValues: { createdAt: "2026-12-03" }, count: 1, rows: [row] }],
    };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("/report-metadata/")) return response({ fields });
      if (url.includes("/reports/run")) return response(result);
      if (url.includes("/reports/report-1")) return response(report);
      throw new Error(`Unexpected request: ${url}`);
    }));
    render(<ReportDetailsPage />);
    expect(await screen.findByText(/03 Dec 2026/)).toBeInTheDocument();
    expect(screen.getByText("3 Dec 2026, 08:50 AM")).toBeInTheDocument();
    expect(screen.getByText(timestamp)).toBeInTheDocument();
  });
});

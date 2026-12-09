import { afterEach, describe, expect, it } from "vitest";
import { setTenantTimezone } from "./date-format";
import { formatReportDate, formatReportDateGroup } from "./report-date-format";

afterEach(() => setTenantTimezone());

describe("report date formatting", () => {
  it("formats timestamps in the tenant timezone and preserves date-only values", () => {
    setTenantTimezone("America/Los_Angeles");
    expect(formatReportDate("2026-12-03T16:50:16.116Z", "date")).toBe("3 Dec 2026, 08:50 AM");
    expect(formatReportDate("2026-12-03", "date")).toBe("03 Dec 2026");
    expect(formatReportDateGroup("Week of 2026-12-03", "date")).toBe("Week of 03 Dec 2026");
  });

  it("does not change text, invalid dates, or non-day group labels", () => {
    expect(formatReportDate("2026-12-03T16:50:16.116Z", "string")).toBeUndefined();
    expect(formatReportDate("2026-02-30", "date")).toBeUndefined();
    expect(formatReportDate("not a date", "date")).toBeUndefined();
    expect(formatReportDateGroup("December 2026", "date")).toBe("December 2026");
    expect(formatReportDateGroup("Q4 2026", "date")).toBe("Q4 2026");
  });
});

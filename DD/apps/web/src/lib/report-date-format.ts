import { formatDateOnly, formatDateTime } from "@/lib/date-format";

export function formatReportDate(value: unknown, fieldType?: string): string | undefined {
  if (!["date", "datetime", "datetime_local"].includes(fieldType?.toLowerCase() || "")) return undefined;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : formatDateTime(value);
  if (typeof value !== "string") return undefined;

  const dateOnly = /^(\d{4}-\d{2}-\d{2})$/.exec(value);
  if (dateOnly) {
    const date = new Date(`${dateOnly[1]}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
      ? formatDateOnly(value)
      : undefined;
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : formatDateTime(date);
}

export function formatReportDateGroup(value: string, fieldType?: string): string {
  if (value.startsWith("Week of ")) {
    const date = formatReportDate(value.slice(8), fieldType);
    return date ? `Week of ${date}` : value;
  }
  return formatReportDate(value, fieldType) ?? value;
}

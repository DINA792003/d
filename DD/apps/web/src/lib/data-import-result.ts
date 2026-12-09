export type ImportFeedback = {
  kind: "success" | "partial" | "error";
  title: string;
  description: string;
};

export type ImportRowOutcome = {
  index: number;
  status: "success" | "skipped" | "failed" | "cancelled";
  error?: string;
  warning?: string;
  id?: string;
  action?: string;
  safeToRetry?: boolean;
  leadNumber?: string;
  projectName?: string;
  leadStatus?: string;
  assignedOwner?: string;
  assignmentGroup?: string;
};

function objectValue(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? value as Record<string, unknown> : null;
}

export function getImportErrorMessage(error: unknown): string {
  const root = objectValue(error);
  const response = objectValue(root?.response);
  const body = objectValue(response?.data);
  const details = objectValue(body?.details);
  const statusCode = Number(response?.status || body?.statusCode);
  const serverDetails = statusCode >= 500 ? details?.message : undefined;
  const candidates = [
    serverDetails,
    body?.error,
    body?.message,
    details?.message,
    details?.reason,
    typeof body?.details === "string" ? body.details : undefined,
    root?.message,
  ];
  const message = candidates.find((candidate): candidate is string =>
    typeof candidate === "string" && candidate.trim().length > 0,
  );
  if (!message) return "The import request failed.";
  return Number.isInteger(statusCode) && statusCode >= 400
    ? `HTTP ${statusCode}: ${message}`
    : message;
}

type ImportResult = {
  success?: boolean;
  error?: string;
  row?: number;
  notProcessed?: boolean;
  data?: {
    count?: number;
    created?: number;
    updated?: number;
    linkedEnquiries?: number;
    summary?: {
      total: number;
      imported: number;
      skipped: number;
      cancelled?: number;
      failed: Array<{ row: number; error: string }>;
    } | null;
    errors?: Array<{ index?: number; error?: string }>;
    rowResults?: ImportRowOutcome[];
  };
};

export function buildImportRowOutcomes(rowCount: number, result: ImportResult): ImportRowOutcome[] {
  const serverOutcomes = new Map((result.data?.rowResults ?? []).map((outcome) => [outcome.index, outcome]));
  const errors = new Map((result.data?.errors ?? [])
    .filter((entry): entry is { index: number; error?: string } => typeof entry.index === "number")
    .map((entry) => [entry.index, entry.error || "The row could not be imported."]));
  if (typeof result.row === "number") errors.set(result.row - 2, result.error || "The row could not be imported.");
  const importedCount = result.data?.updated !== undefined
    ? result.data.count ?? ((result.data.created ?? 0) + result.data.updated)
    : (result.data?.created ?? result.data?.count ?? 0) + (result.data?.linkedEnquiries ?? 0);
  const skippedCount = [...serverOutcomes.values()].filter((outcome) => outcome.status === "skipped").length;
  const cancelledCount = [...serverOutcomes.values()].filter((outcome) => outcome.status === "cancelled").length;
  const importConfirmed = result.success === true
    && importedCount > 0
    && importedCount === rowCount - errors.size - skippedCount - cancelledCount;

  return Array.from({ length: rowCount }, (_, index) => {
    const outcome = serverOutcomes.get(index);
    if (outcome) return result.notProcessed && outcome.status === "failed" ? { ...outcome, safeToRetry: true } : outcome;

    const error = errors.get(index);
    if (error) return { index, status: "failed", error, ...(result.notProcessed ? { safeToRetry: true } : {}) };
    if (!importConfirmed) {
      return {
        index,
        status: "failed",
        error: result.error || "The server did not confirm that this row was imported.",
        ...(result.notProcessed ? { safeToRetry: true } : {}),
      };
    }
    return { index, status: "success" };
  });
}

export function summarizeImportResult(
  objectName: string,
  result: ImportResult,
  operation: "import" | "update" = "import",
): ImportFeedback {
  const created = result.data?.created ?? (operation === "update" ? 0 : result.data?.count ?? 0);
  const updated = operation === "update"
    ? result.data?.updated ?? (result.data?.count ?? 0) - created
    : 0;
  const linked = objectName.trim().toLowerCase() === "lead" ? result.data?.linkedEnquiries ?? 0 : 0;
  const processed = operation === "update" ? result.data?.count ?? created + updated : created + linked;
  const errors = result.data?.errors ?? [];
  const firstError = errors.find((entry) => !entry.error?.startsWith("Not imported because")) || errors[0];
  const leadSummary = objectName.trim().toLowerCase() === "lead" && operation === "import"
    ? result.data?.summary
    : null;

  if (leadSummary) {
    const failedCount = leadSummary.failed.length;
    const cancelledCount = leadSummary.cancelled ?? 0;
    const description = `Lead import finished: ${leadSummary.imported.toLocaleString()} of ${leadSummary.total.toLocaleString()} rows imported, ${leadSummary.skipped.toLocaleString()} duplicate${leadSummary.skipped === 1 ? "" : "s"} skipped, ${failedCount.toLocaleString()} failed.`;
    const cancellation = cancelledCount ? ` ${cancelledCount.toLocaleString()} queued row${cancelledCount === 1 ? "" : "s"} cancelled.` : "";
    if (failedCount) {
      const firstFailed = leadSummary.failed[0];
      return {
        kind: leadSummary.imported ? "partial" : "error",
        title: cancelledCount ? "Import cancelled" : leadSummary.imported ? "Import partially complete" : "Import failed",
        description: `${description}${cancellation} First failure (row ${firstFailed.row}): ${firstFailed.error}`,
      };
    }
    if (cancelledCount) {
      return {
        kind: "partial",
        title: "Import cancelled",
        description: `${description}${cancellation}`,
      };
    }
    return {
      kind: "success",
      title: "Data uploaded successfully",
      description,
    };
  }

  if (result.success === false || processed === 0) {
    return {
      kind: "error",
      title: operation === "update" ? "Update failed" : "Import failed",
      description: firstError?.error
        ? `${operation === "update" ? "No records were updated." : "No records were imported."} ${firstError.error}`
        : `The server did not confirm that any records were ${operation === "update" ? "updated" : "imported"}.`,
    };
  }

  const summary = operation === "update"
    ? created > 0
      ? `Upserted ${processed.toLocaleString()} ${objectName}${processed === 1 ? "" : "s"}: ${created.toLocaleString()} created and ${updated.toLocaleString()} updated.`
      : `Updated ${updated.toLocaleString()} ${objectName}${updated === 1 ? "" : "s"}.`
    : objectName.trim().toLowerCase() === "lead"
    ? `Processed ${processed.toLocaleString()} row${processed === 1 ? "" : "s"}: ${created.toLocaleString()} new lead${created === 1 ? "" : "s"} created and ${linked.toLocaleString()} row${linked === 1 ? "" : "s"} matched to existing leads.`
    : `Successfully uploaded ${created.toLocaleString()} record${created === 1 ? "" : "s"}.`;

  if (errors.length) {
    return {
      kind: "partial",
      title: operation === "update" ? "Update partially complete" : "Import partially complete",
      description: `${summary} ${errors.length} row${errors.length === 1 ? "" : "s"} failed. First error: ${firstError?.error || "Check the failed row data."}`,
    };
  }

  return {
    kind: "success",
    title: operation === "update" ? "Data updated successfully" : "Data uploaded successfully",
    description: summary,
  };
}

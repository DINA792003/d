"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, ChevronLeft, Copy, Download, FileSpreadsheet, HelpCircle, Search, Upload, XCircle } from "lucide-react";
import { useAuth } from "@/contexts/auth-context";
import { dataAdministrationApi, objectDefinitionApi } from "@/lib/api";
import { buildImportRowOutcomes, getImportErrorMessage, summarizeImportResult, type ImportFeedback } from "@/lib/data-import-result";
import {
  buildMappedImportRows,
  getImportMappingIssue,
  getImportDataWarnings,
  getCsvColumns,
  parseCsvPreviewAsync,
  serializeCsv,
  suggestCsvFieldMappings,
  serializeTsv,
} from "@/lib/data-import-csv";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { filterImportRows, getImportAssignmentLabel, getPageCount, getPageNumbers, IMPORT_PAGE_SIZE, normalizeImportStatus, paginateRows, serializeDownloadCsv } from "@/lib/data-import-pagination";

const MAX_IMPORT_RECORDS = 100_000;
const MAX_IMPORT_BYTES = 25 * 1024 * 1024;

function validImportLimit(value: string, maximum: number): number | null {
  if (!/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= maximum ? parsed : null;
}

function importRetryDelay(retryAfter: unknown): number {
  const seconds = Number(retryAfter);
  const retryDate = typeof retryAfter === "string" ? Date.parse(retryAfter) - Date.now() : NaN;
  const delay = retryAfter != null && Number.isFinite(seconds)
    ? seconds * 1000
    : Number.isFinite(retryDate) ? retryDate : 2500;
  return Math.max(2500, Math.min(delay, 2_147_483_647));
}

export default function DataOperationPage({ mode }: { mode: "import" | "update" | "export" }) {
  const { hasEffectivePermission, hasFullAccess, isAdmin, isSuperAdmin } = useAuth();
  const { toast } = useToast();
  const permission = mode === "import" ? "DATA_IMPORT" : mode === "update" ? "DATA_UPDATE" : "DATA_EXPORT";
  const allowed = hasFullAccess || hasEffectivePermission(permission);
  const isUpdateMode = mode === "update";
  const [objects, setObjects] = useState<{ name: string; label: string; isActive?: boolean; objectType?: string }[]>([]);
  const [fields, setFields] = useState<{ name: string; label: string; required?: boolean; fieldType?: string }[]>([]);
  const [objectName, setObjectName] = useState("");
  const [selectedFields, setSelectedFields] = useState<string[]>([]);
  const [csv, setCsv] = useState("");
  const [importFileName, setImportFileName] = useState("");
  const [parsedCsv, setParsedCsv] = useState<{ rows: string[][]; error: string }>({ rows: [], error: "" });
  const [hasHeaderRow, setHasHeaderRow] = useState(true);
  const hasHeaderRowRef = useRef(true);
  const parseRequestRef = useRef(0);
  const [columnMappings, setColumnMappings] = useState<Record<number, string>>({});
  const [confirmClears, setConfirmClears] = useState(false);
  const [csvError, setCsvError] = useState("");
  const [importFeedback, setImportFeedback] = useState<ImportFeedback | null>(null);
  const [importJobSummary, setImportJobSummary] = useState<{
    id: string;
    status: string;
    totalRows: number;
    batchSize: number;
    threads: number;
    processedCount: number;
    processingCount: number;
    queuedCount: number;
    createdCount: number;
    linkedCount: number;
    failedCount: number;
    skippedCount?: number;
  } | null>(null);
  const [bookedBucketImportSummary, setBookedBucketImportSummary] = useState<{
    leadCount: number;
    ownerCount: number;
    warning: boolean;
    warningMessage: string | null;
  } | null>(null);
  const [importRows, setImportRows] = useState<{
    index: number;
    status: "queued" | "processing" | "success" | "skipped" | "failed" | "cancelled";
    error?: string;
    warning?: string;
    safeToRetry?: boolean;
    id?: string;
    action?: string;
    values: string[];
    sourceRowNumber: number;
    leadNumber?: string;
    projectName?: string;
    leadStatus?: string;
    assignedOwner?: string;
    assignmentGroup?: string;
  }[]>([]);
  const [resultHeaders, setResultHeaders] = useState<string[]>([]);
  const [resultTab, setResultTab] = useState<"success" | "skipped" | "failed" | "cancelled">("success");
  const [resultPage, setResultPage] = useState(0);
  const [resultPageInput, setResultPageInput] = useState("1");
  const [resultFilter, setResultFilter] = useState("");
  const [previewPage, setPreviewPage] = useState(0);
  const [previewPageInput, setPreviewPageInput] = useState("1");
  const [previewFilter, setPreviewFilter] = useState("");
  const [visibleStatuses, setVisibleStatuses] = useState({ queued: true, processing: true, success: true, skipped: true, failed: true, cancelled: true });
  const [parsingCsv, setParsingCsv] = useState(false);
  const [leadImportProfiles, setLeadImportProfiles] = useState<Array<{ status: string; userType: string; profileNames: string[] }>>([]);
  const [bookedBucketProfileStatus, setBookedBucketProfileStatus] = useState<{ isActive: boolean; ownerCount: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [useBackgroundLeadImport, setUseBackgroundLeadImport] = useState(false);
  const cancelQueuedRef = useRef(false);
  const lastRunRef = useRef<{ objectName: string; action: "insert" | "update"; idempotencyKey: string } | null>(null);
  const [metadataLoading, setMetadataLoading] = useState(true);
  const [fieldsLoading, setFieldsLoading] = useState(false);
  const [apiType, setApiType] = useState("standard");
  const [action, setAction] = useState<"insert" | "update">(isUpdateMode ? "update" : "insert");
  const [batchSizeInput, setBatchSizeInput] = useState("200");
  const [threadsInput, setThreadsInput] = useState("2");
  const batchSize = validImportLimit(batchSizeInput, 1000);
  const threads = validImportLimit(threadsInput, 4);
  const automaticBackgroundLeadImport = mode === "import"
    && action === "insert"
    && objectName.trim().toLowerCase() === "lead"
    && Math.max(0, parsedCsv.rows.length - (hasHeaderRow ? 1 : 0)) > 5_000;
  const useLeadImportJobs = action === "insert"
    && objectName.trim().toLowerCase() === "lead"
    && (useBackgroundLeadImport || automaticBackgroundLeadImport);
  const [customHeaders, setCustomHeaders] = useState("");
  const [objectOpen, setObjectOpen] = useState(false);
  const [fieldReferenceOpen, setFieldReferenceOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const mappingErrorPrefix = React.useId();
  const csvColumns = useMemo(() => getCsvColumns(parsedCsv.rows, hasHeaderRow), [hasHeaderRow, parsedCsv.rows]);
  const csvDataRows = hasHeaderRow ? parsedCsv.rows.slice(1) : parsedCsv.rows;
  const mappedFields = [...new Set(Object.values(columnMappings).filter((value) => value && !value.startsWith("_")))];
  const matchingObjects = useMemo(() => {
    const query = objectName.trim().toLowerCase();
    return query ? objects.filter((object) => `${object.name} ${object.label}`.toLowerCase().includes(query)) : objects;
  }, [objectName, objects]);
  const mappingIssues = useMemo(
    () => csvColumns.map((column, index) => getImportMappingIssue(column, columnMappings[index] || "", fields)),
    [columnMappings, csvColumns, fields],
  );
  const dataWarnings = useMemo(() => getImportDataWarnings(parsedCsv.rows, hasHeaderRow), [hasHeaderRow, parsedCsv.rows]);
  const invalidMappingCount = mappingIssues.filter(Boolean).length;
  const statusCounts = useMemo(() => importRows.reduce((counts, row) => {
    counts[row.status] += 1;
    return counts;
  }, { queued: 0, processing: 0, success: 0, skipped: 0, failed: 0, cancelled: 0 }), [importRows]);
  const validObject = objects.some((object) => object.name.toLowerCase() === objectName.trim().toLowerCase());
  const isCustomObject = objects.some((object) => object.name.toLowerCase() === objectName.trim().toLowerCase() && object.objectType === "custom");
  const hasClears = action === "update" && (isCustomObject || objectName.trim().toLowerCase() === "lead") && Object.entries(columnMappings).some(([column, field]) =>
    field && field !== "id" && !field.startsWith("_") && csvDataRows.some((row) => row[Number(column)] === ""));
  const activeImportJobIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!importJobSummary?.id) return;
    activeImportJobIdRef.current = ["QUEUED", "RUNNING"].includes(importJobSummary.status) ? importJobSummary.id : null;
  }, [importJobSummary?.id, importJobSummary?.status]);
  useEffect(() => {
    const stopImportOnUnload = () => {
      const jobId = activeImportJobIdRef.current;
      if (jobId) dataAdministrationApi.cancelLeadImportJobOnUnload(jobId);
    };
    window.addEventListener("pagehide", stopImportOnUnload);
    return () => window.removeEventListener("pagehide", stopImportOnUnload);
  }, []);
  useEffect(() => setConfirmClears(false), [csv, columnMappings, objectName, action, hasHeaderRow]);
  const parseCsvInput = (content: string) => {
    const requestId = ++parseRequestRef.current;
    setImportRows([]);
    setImportFeedback(null);
    setCsv(content);
    setCsvError("");
    setParsingCsv(true);
    void parseCsvPreviewAsync(content, () => requestId === parseRequestRef.current)
      .then((parsed) => {
        if (!parsed || requestId !== parseRequestRef.current) return;
        setParsedCsv(parsed);
        setPreviewPage(0);
        const rowCount = parsed.rows.length - (hasHeaderRowRef.current ? 1 : 0);
        setCsvError(parsed.error || (rowCount < 1 ? "CSV must contain at least one data row." : rowCount > MAX_IMPORT_RECORDS ? `Imports support up to ${MAX_IMPORT_RECORDS.toLocaleString()} records at a time.` : ""));
      })
      .catch(() => {
        if (requestId === parseRequestRef.current) setCsvError("Could not parse this CSV data. Check its formatting and try again.");
      })
      .finally(() => {
        if (requestId === parseRequestRef.current) setParsingCsv(false);
      });
  };
  const mappedColumnIndex = (field: string) => Object.entries(columnMappings)
    .find(([, mappedField]) => mappedField === field)?.[0];
  const projectColumnIndex = Object.entries(columnMappings)
    .find(([, field]) => ["project", "projectId", "projectName", "allocatedProject", "allocatedProjectId", "sfAllocatedProject", "sfAllocatedProjectC", "projectAssigned"].includes(field))?.[0];
  const statusColumnIndex = mappedColumnIndex("status");
  const ownerColumnIndex = mappedColumnIndex("ownerId");
  const getRoutingPreview = (row: string[]) => {
    const statusValue = statusColumnIndex === undefined ? "" : row[Number(statusColumnIndex)] || "";
    const ownerValue = ownerColumnIndex === undefined ? "" : row[Number(ownerColumnIndex)] || "";
    const projectValue = projectColumnIndex === undefined ? "" : row[Number(projectColumnIndex)] || "";
    const status = normalizeImportStatus(statusValue);
    const routingGroup = getImportAssignmentLabel(status, projectValue, ownerValue);
    const configuredProfiles = leadImportProfiles.find((profile) => profile.status === status)?.profileNames || [];
    return {
      status,
      assignment: configuredProfiles.length && routingGroup.includes("round robin")
        ? `${routingGroup} · ${configuredProfiles.join(", ")}`
        : routingGroup,
    };
  };

  useEffect(() => {
    objectDefinitionApi.list().then((response) => {
      const available = (response.data.data || []).filter((object: { name: string; label: string; isActive?: boolean }) => object.isActive !== false);
      setObjects(available);
    }).catch((error: any) => {
      toast({ title: "Unable to load objects", description: error?.response?.data?.error || "Try again.", variant: "destructive" as any });
    }).finally(() => setMetadataLoading(false));
  }, [toast]);

  useEffect(() => {
    const knownObject = objects.find((object) => object.name.toLowerCase() === objectName.trim().toLowerCase());
    if (!objectName || !knownObject) {
      setFields([]);
      setSelectedFields([]);
      setFieldsLoading(false);
      return;
    }
    let active = true;
    setFieldsLoading(true);
    setFields([]);
    setSelectedFields([]);
    const userInsert = action === "insert" && knownObject.objectType !== "custom" && knownObject.name.toLowerCase() === "user";
    const siteVisitInsert = action === "insert" && knownObject.objectType !== "custom" && knownObject.name.toLowerCase() === "sitevisit";
    const callDetailInsert = mode !== "export" && action === "insert" && knownObject.objectType !== "custom" && knownObject.name.toLowerCase() === "calldetail";
    const taskInsert = action === "insert" && knownObject.objectType !== "custom" && knownObject.name.toLowerCase() === "task";
    const taskOperation = knownObject.objectType !== "custom" && knownObject.name.toLowerCase() === "task";
    objectDefinitionApi.fields(knownObject.name, userInsert ? { includeSystem: true } : callDetailInsert ? { includeSystem: true, importFields: true } : siteVisitInsert || taskOperation ? { importFields: true } : undefined).then((response) => {
      if (!active) return;
      const userInsertFields = ["email", "firstName", "lastName", "phone", "profileId", "roleId"];
      const followUpInsertFields = ["title", "description", "dueDate", "leadId", "enquiryId", "bookingId", "ownerId", "assignedToId", "subject", "comments", "previousDisposition", "cancelledReason", "status", "awaitedFollowUp", "isSystemCancelled", "testCheckbox"];
      const siteVisitInsertFields = ["leadId", "projectId", "scheduledAt", "notes", "assigneeId", "status", "feedback", "rating", "visitType", "transportRequired"];
      const callDetailInsertFields = ["leadId", "caseId", "ownerId", "callType", "callFrom", "callTo", "startAt", "endAt", "executiveContactNo", "landingNumber", "parentId", "parentUrl", "recordingFile", "status", "notes"];
      const taskInsertFields = ["sf_Subject", "sf_Description", "sf_ActivityDate", "sf_Status", "sf_Priority", "sf_OwnerId", "sf_WhoId", "sf_WhatId"];
      const available = (response.data.data || []).filter((field: { name: string; label: string; required?: boolean; isActive?: boolean; isSystemField?: boolean; siteVisitImportable?: boolean; editable?: boolean }) =>
        field.isActive !== false && (field.isSystemField !== true || (userInsert && ["email", "profileId"].includes(field.name)) || (callDetailInsert && field.name === "leadId"))
        && (!userInsert || userInsertFields.includes(field.name))
        && !(action === "insert" && objectName.trim().toLowerCase() === "followup" && !followUpInsertFields.includes(field.name))
        && (!siteVisitInsert || siteVisitInsertFields.includes(field.name) || field.siteVisitImportable === true)
        && (!callDetailInsert || callDetailInsertFields.includes(field.name))
        && (!taskOperation || taskInsertFields.includes(field.name))
        && !(taskOperation && mode !== "export" && action === "update" && field.editable === false)
        && !(action === "update" && objectName.trim().toLowerCase() === "enquiry" && field.name === "attributes")
        && !(action === "update" && objectName.trim().toLowerCase() === "lead" && ["ownerId", "projectId", "score", "statusId", "originalSubmissionId", "secondaryPhone", "tertiaryPhone", "secondaryCountryCode", "tertiaryCountryCode", "leadInterest", "firstCampaign", "lastCampaign"].includes(field.name)));
      if (mode === "export" && taskOperation) {
        for (let index = 0; index < available.length; index += 1) {
          available[index] = { ...available[index], required: false };
        }
      }
      if (mode === "export" && taskInsert && !available.some((field: { name: string }) => field.name === "id")) {
        available.push({ name: "id", label: "Record ID", fieldType: "text", required: false });
      }
      if (action === "update" && (["lead", "project", "unit", "user", "followup", "sitevisit", "activity", "task", "calldetail", "enquiry"].includes(objectName.trim().toLowerCase()) || objects.some((object) => object.name.toLowerCase() === objectName.trim().toLowerCase() && object.objectType === "custom"))) {
        const idIndex = available.findIndex((field: { name: string }) => field.name === "id");
        if (idIndex < 0) available.push({ name: "id", label: "Record ID", fieldType: "text", required: true });
        else available[idIndex] = { ...available[idIndex], required: true };
      }
      if (objectName.trim().toLowerCase() === "activity" && (action === "update" || available.length === 0)) {
        const activityFields = [
          ["type", "Activity Type"], ["subject", "Subject"], ["description", "Description"],
          ["leadId", "Lead ID"], ["customerId", "Customer ID"], ["siteVisitId", "Site Visit ID"], ["assignedToId", "Assigned User ID"],
          ["status", "Status"], ["priority", "Priority"], ["location", "Location"],
          ["meetingUrl", "Meeting URL"], ["notes", "Notes"], ["dueDate", "Due Date"],
          ["startAt", "Start Date/Time"], ["endAt", "End Date/Time"], ["reminderAt", "Reminder Date/Time"],
        ] as const;
        const known = new Set(available.map((field: { name: string }) => field.name));
        for (const [name, label] of activityFields) {
          if (!known.has(name)) available.push({ name, label, fieldType: "text", required: action === "insert" && (name === "type" || name === "subject") });
        }
      }
      if (objectName.trim().toLowerCase() === "lead") {
        if (!available.some((field: { name: string }) => field.name === "status")) {
          available.push({ name: "status", label: "Lead Status", fieldType: "text", required: false });
        }
        if (action === "insert" && !available.some((field: { name: string }) => field.name === "ownerId")) {
          available.push({ name: "ownerId", label: "Owner (user ID or email)", fieldType: "text", required: false });
        }
      }
      if (action === "insert" && objectName.trim().toLowerCase() === "lead" && !available.some((field: { name: string }) => field.name === "originalSubmissionId")) {
        available.push({
          name: "originalSubmissionId",
          label: "Original Submission ID (Enquiry source-system key)",
          fieldType: "text",
          required: false,
        });
      }
      setFields(available);
      setSelectedFields(available.filter((field: { name: string; label: string; required?: boolean; isActive?: boolean; isSystemField?: boolean }) => field.required).map((field: { name: string }) => field.name));
    }).catch((error: any) => {
      if (!active) return;
      setFields([]);
      setSelectedFields([]);
      toast({ title: "Unable to load fields", description: error?.response?.data?.error || "Try again.", variant: "destructive" as any });
    }).finally(() => { if (active) setFieldsLoading(false); });
    return () => { active = false; };
  }, [action, mode, objectName, objects, toast]);

  useEffect(() => {
    setColumnMappings(suggestCsvFieldMappings(csvColumns, fields));
  }, [csvColumns, fields]);

  useEffect(() => setResultPageInput(String(resultPage + 1)), [resultPage]);
  useEffect(() => setPreviewPageInput(String(previewPage + 1)), [previewPage]);

  useEffect(() => {
    if (mode !== "import" || objectName.trim().toLowerCase() !== "lead" || (!isAdmin && !isSuperAdmin)) {
      setLeadImportProfiles([]);
      setBookedBucketProfileStatus(null);
      return;
    }
    dataAdministrationApi.leadImportProfiles().then((response) => {
      setLeadImportProfiles(response.data.data?.profiles || []);
      setBookedBucketProfileStatus(response.data.data?.bookedBucket || { isActive: false, ownerCount: 0 });
    }).catch((error: any) => {
      toast({ title: "Unable to load assignment profiles", description: error?.response?.data?.error || "Try again.", variant: "destructive" as any });
    });
  }, [isAdmin, isSuperAdmin, mode, objectName, toast]);

  const runImport = async (retry = false) => {
    if (action === "insert" && (batchSize === null || threads === null)) {
      toast({ title: "Invalid import settings", description: "Enter a batch size from 1 to 1000 and threads from 1 to 4.", variant: "destructive" });
      return;
    }
    if (csvError) {
      toast({ title: "Invalid CSV", description: csvError, variant: "destructive" as any });
      return;
    }
    if (parsedCsv.error) {
      setCsvError(parsedCsv.error);
      toast({ title: "Invalid CSV", description: parsedCsv.error, variant: "destructive" as any });
      return;
    }
    if (!mappedFields.length) {
      const message = "Map at least one CSV column to a CRM field before importing.";
      toast({ title: "Field mapping required", description: message, variant: "destructive" as any });
      return;
    }
    if (!csvDataRows.length) {
      const message = "CSV must contain at least one data row.";
      setCsvError(message);
      toast({ title: "Invalid CSV", description: message, variant: "destructive" as any });
      return;
    }
    if (csvDataRows.length > MAX_IMPORT_RECORDS) {
      const message = `Imports support up to ${MAX_IMPORT_RECORDS.toLocaleString()} records at a time.`;
      setCsvError(message);
      toast({ title: "Import limit exceeded", description: message, variant: "destructive" as any });
      return;
    }
    let mappedRows: string[][];
    try {
      mappedRows = buildMappedImportRows(parsedCsv.rows, hasHeaderRow, columnMappings);
    } catch (mappingError) {
      toast({ title: "Invalid field mapping", description: mappingError instanceof Error ? mappingError.message : "Check your CSV field mappings.", variant: "destructive" as any });
      return;
    }
    if (action === "update" && objectName.trim().toLowerCase() === "lead") {
      const idColumn = mappedRows[0].indexOf("id");
      const ids = mappedRows.slice(1).map((row) => row[idColumn]?.trim()).filter(Boolean);
      if (new Set(ids).size !== ids.length) {
        toast({ title: "Duplicate Lead IDs", description: "Each Lead record ID must appear only once in an update file.", variant: "destructive" });
        return;
      }
    }
    const submittedRows = csvDataRows.map((row) => [...row]);
    const submittedHeaders = [...csvColumns];
    const submittedHasHeaderRow = hasHeaderRow;
    if (retry && (lastRunRef.current?.objectName !== objectName || lastRunRef.current.action !== action)) {
      toast({ title: "Cannot retry", description: "Select the original object and action before retrying.", variant: "destructive" });
      return;
    }
    const importIdempotencyKey = retry
      ? lastRunRef.current?.idempotencyKey
      : globalThis.crypto.randomUUID();
    if (!importIdempotencyKey) {
      toast({ title: "Cannot retry", description: "The original import key is unavailable. Start a new import.", variant: "destructive" });
      return;
    }
    const selectedIndexes = retry
      ? importRows.filter((row) => row.status === "failed" && row.safeToRetry).map((row) => row.index)
      : submittedRows.map((_, index) => index);
    if (!selectedIndexes.length) return;
    const selectedSet = new Set(selectedIndexes);
    try {
      setLoading(true);
      setCancelling(false);
      cancelQueuedRef.current = false;
      setObjectOpen(false);
      setImportFeedback(null);
      setImportJobSummary(null);
      setBookedBucketImportSummary(null);
      lastRunRef.current = { objectName, action, idempotencyKey: importIdempotencyKey };
      setImportRows(retry
        ? (current) => current.map((row) => selectedSet.has(row.index)
          ? { ...row, status: "queued", error: undefined, safeToRetry: false }
          : row)
        : submittedRows.map((values, index) => ({
          index,
          status: "queued",
          values,
          sourceRowNumber: index + (submittedHasHeaderRow ? 2 : 1),
        })));
      const headerLines = customHeaders.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      const requestHeaders = Object.fromEntries(headerLines.flatMap((line) => {
        const separator = line.indexOf(":");
        if (separator < 1) return [];
        const name = line.slice(0, separator).trim();
        return name.toLowerCase().startsWith("x-") ? [[name, line.slice(separator + 1).trim()]] : [];
      }));
      const dataRows = mappedRows.slice(1);
      const asyncLeadImport = useLeadImportJobs;
      const requestBatchSize = batchSize ?? 1;
      const requestThreads = threads ?? 1;
      const LEAD_UPLOAD_CHUNK_ROWS = 5000;
      const batches = asyncLeadImport
        ? Array.from({ length: Math.max(1, Math.ceil(selectedIndexes.length / LEAD_UPLOAD_CHUNK_ROWS)) }, (_, index) => ({
            indexes: selectedIndexes.slice(index * LEAD_UPLOAD_CHUNK_ROWS, (index + 1) * LEAD_UPLOAD_CHUNK_ROWS),
          }))
        : Array.from({ length: Math.ceil(selectedIndexes.length / requestBatchSize) }, (_, index) => ({
        indexes: selectedIndexes.slice(index * requestBatchSize, (index + 1) * requestBatchSize),
      }));
      const batchResults = new Array<{
        payload: any;
        error?: string;
      }>(batches.length);
      let nextBatch = 0;
      let jobStatusUnavailable = false;
      const workerCount = asyncLeadImport || (action === "insert" && ["unit", "user"].includes(objectName.trim().toLowerCase())) ? 1 : requestThreads;
      const workers = Array.from({ length: Math.min(workerCount, batches.length) }, async () => {
        while (true) {
          if (cancelQueuedRef.current) return;
          const batchIndex = nextBatch;
          nextBatch += 1;
          if (batchIndex >= batches.length) return;
          const batch = batches[batchIndex];
          if (!asyncLeadImport) {
            const batchIndexes = new Set(batch.indexes);
            setImportRows((current) => current.map((row) =>
              batchIndexes.has(row.index)
                ? { ...row, status: "processing" }
                : row,
            ));
          }
          let acceptedJobId: string | undefined;
          try {
            const batchCsv = serializeCsv([mappedRows[0], ...batch.indexes.map((index) => dataRows[index])]);
            const isLeadInsert = action === "insert" && objectName.trim().toLowerCase() === "lead";
            const rowKeys = isLeadInsert
              ? batch.indexes.map((index) => `${importIdempotencyKey}:${index + (submittedHasHeaderRow ? 2 : 1)}`)
              : undefined;
            const batchHeaders = isLeadInsert
              ? { ...requestHeaders, "Idempotency-Key": `${importIdempotencyKey}:batch:${batchIndex}` }
              : requestHeaders;
            const submitBatch = () => action === "update"
              ? dataAdministrationApi.update(objectName, {
                  fields: mappedFields,
                  csv: batchCsv,
                }, batchHeaders)
              : asyncLeadImport
                ? dataAdministrationApi.import(
                    objectName,
                    mappedFields,
                    batchCsv,
                    batchHeaders,
                    true,
                    importFileName || undefined,
                    rowKeys,
                    { batchSize: requestBatchSize, threads: requestThreads },
                  )
                : importFileName
                  ? rowKeys
                    ? dataAdministrationApi.import(objectName, mappedFields, batchCsv, batchHeaders, false, importFileName, rowKeys)
                    : dataAdministrationApi.import(objectName, mappedFields, batchCsv, batchHeaders, false, importFileName)
                  : rowKeys
                    ? dataAdministrationApi.import(objectName, mappedFields, batchCsv, batchHeaders, false, undefined, rowKeys)
                    : dataAdministrationApi.import(objectName, mappedFields, batchCsv, batchHeaders);
            let response;
            while (true) {
              try {
                response = await submitBatch();
                setImportFeedback((current) => current?.title === "Waiting to submit import" ? null : current);
                break;
              } catch (error: any) {
                if (!isLeadInsert || error?.response?.status !== 429) throw error;
                setImportFeedback({
                  kind: "partial",
                  title: "Waiting to submit import",
                  description: "The server is busy. This import will retry automatically; keep this page open and do not submit the file again.",
                });
                await new Promise((resolve) => setTimeout(resolve, importRetryDelay(error.response.headers?.["retry-after"])));
              }
            }
            let payload: any = response.data;
            if (asyncLeadImport) {
              const acceptedJob = payload.data?.job;
              if (!acceptedJob?.id) throw new Error("The Lead import job was not created.");
              acceptedJobId = acceptedJob.id;
              activeImportJobIdRef.current = acceptedJob.id;
              const acceptedRowResults = Array.isArray(payload.data?.rowResults) ? payload.data.rowResults : [];
              const applyJobRows = (rowResults: Array<Record<string, any>>, processingIndexes: number[]) => {
                const outcomes = new Map<number, Record<string, any>>();
                for (const result of rowResults) {
                  if (typeof result.index === "number") {
                    const rowIndex = batch.indexes[result.index];
                    if (rowIndex !== undefined) outcomes.set(rowIndex, result);
                  }
                }
                const processingRows = new Set(processingIndexes.flatMap((index) => {
                  const rowIndex = batch.indexes[index];
                  return rowIndex === undefined ? [] : [rowIndex];
                }));
                setImportRows((current) => current.map((row) => {
                  const outcome = outcomes.get(row.index);
                  if (outcome) return { ...row, ...outcome, index: row.index };
                  if (processingRows.has(row.index)) return { ...row, status: "processing" };
                  if (row.status === "processing") return { ...row, status: "queued" };
                  return row;
                }));
              };
              applyJobRows(acceptedRowResults, []);
              setImportJobSummary({
                ...acceptedJob,
                batchSize: acceptedJob.batchSize ?? requestBatchSize,
                threads: acceptedJob.threads ?? requestThreads,
                processedCount: acceptedJob.processedCount || acceptedRowResults.length,
                processingCount: 0,
                queuedCount: Math.max(0, acceptedJob.totalRows - (acceptedJob.processedCount || acceptedRowResults.length)),
                createdCount: acceptedJob.createdCount ?? 0,
                linkedCount: acceptedJob.linkedCount ?? 0,
                failedCount: acceptedJob.failedCount ?? 0,
                skippedCount: acceptedJob.skippedCount || 0,
              });
              let job = acceptedJob;
              const queuedAt = Date.now();
              let workerWarningShown = false;
              let progressCursor: string | undefined;
              let initialStatusRead = true;
              while (job.status === "QUEUED" || job.status === "RUNNING" || job.status === "CANCELLING") {
                if (!initialStatusRead) await new Promise((resolve) => setTimeout(resolve, 2500));
                initialStatusRead = false;
                let statusResponse;
                try {
                  statusResponse = await dataAdministrationApi.leadImportJob(acceptedJob.id, progressCursor);
                } catch (error: any) {
                  if (error?.response?.status !== 429) throw error;
                  setImportFeedback({
                    kind: "partial",
                    title: "Import status temporarily unavailable",
                    description: "The job is saved. Status checks are rate limited and will retry; do not upload the file again.",
                  });
                  const delay = importRetryDelay(error.response.headers?.["retry-after"]);
                  await new Promise((resolve) => setTimeout(resolve, delay));
                  initialStatusRead = true;
                  continue;
                }
                const statusData = statusResponse.data.data;
                if (!statusData?.job) throw new Error("The Lead import job status could not be loaded.");
                if (typeof statusData.cursor === "string") progressCursor = statusData.cursor;
                job = statusData.job;
                if (job.status !== "QUEUED") {
                  setImportFeedback((current) =>
                    current?.title === "Waiting for a worker slot" || current?.title === "Import status temporarily unavailable" ? null : current,
                  );
                } else {
                  setImportFeedback((current) =>
                    current?.title === "Import status temporarily unavailable" ? null : current,
                  );
                }
                setImportJobSummary({
                  ...job,
                  batchSize: job.batchSize ?? requestBatchSize,
                  threads: job.threads ?? requestThreads,
                  processedCount: statusData.progress?.processed ?? job.processedCount ?? 0,
                  processingCount: statusData.progress?.processing ?? 0,
                  queuedCount: statusData.progress?.queued ?? 0,
                  createdCount: job.createdCount ?? 0,
                  linkedCount: job.linkedCount ?? 0,
                  failedCount: job.failedCount ?? 0,
                  skippedCount: statusData.progress?.skipped ?? job.skippedCount ?? 0,
                });
                const rowResults = Array.isArray(statusData.rowResults) ? statusData.rowResults : [];
                applyJobRows(rowResults, Array.isArray(statusData.processingRows) ? statusData.processingRows : []);
                if (!workerWarningShown && job.status === "QUEUED"
                  && (statusData.hasActiveWorkerBatch === true || Date.now() - queuedAt >= 30_000)) {
                  workerWarningShown = true;
                  const workerWarning = statusData.hasActiveWorkerBatch === true
                    ? "The worker is active on another Lead import. This job is saved and waiting for a worker slot; do not upload the same file again."
                    : "No Lead import batch has been active for this tenant in the last five minutes. This job is saved; verify the worker if the queue does not advance, and do not upload the same file again.";
                  setImportFeedback({
                    kind: "partial",
                    title: statusData.hasActiveWorkerBatch === true ? "Waiting for a worker slot" : "Import still queued",
                    description: workerWarning,
                  });
                }
                if (job.status !== "QUEUED" && job.status !== "RUNNING" && job.status !== "CANCELLING") {
                  payload = {
                    ...payload,
                    success: job.failedCount === 0 && job.status !== "CANCELLED",
                    data: {
                      ...payload.data,
                      count: job.createdCount,
                      linkedEnquiries: job.linkedCount,
                      errors: rowResults.filter((row: { status?: string }) => row.status === "failed"),
                      rowResults,
                      summary: statusData.summary,
                      job,
                    },
                  };
                }
              }
            }
            batchResults[batchIndex] = { payload };
          } catch (error: any) {
            const message = getImportErrorMessage(error);
            if (acceptedJobId) {
              jobStatusUnavailable = true;
              const outcome: ImportFeedback = {
                kind: "partial",
                title: "Import status unavailable",
                description: `Job ${acceptedJobId} was saved and may still be running. Do not upload the file again. ${message}`,
              };
              setImportFeedback(outcome);
              toast({ title: outcome.title, description: outcome.description, variant: "default" });
              return;
            }
            const responseData = error?.response?.data;
            const retrySafe = (action === "insert" && objectName.trim().toLowerCase() === "lead")
              || responseData?.notProcessed === true;
            const rowResults = batch.indexes.map((_, index) => ({
              index,
              status: "failed" as const,
              error: message,
              ...(retrySafe ? { safeToRetry: true } : {}),
            }));
            batchResults[batchIndex] = {
              payload: {
                ...responseData,
                success: false,
                error: message,
                data: { ...responseData?.data, rowResults: responseData?.data?.rowResults || rowResults },
              },
              error: message,
            };
          }
          const batchResult = batchResults[batchIndex];
          const outcomes = buildImportRowOutcomes(batch.indexes.length, batchResult.payload);
          const outcomesByIndex = new Map(outcomes.map((outcome) => [batch.indexes[outcome.index], outcome]));
          setImportRows((current) => current.map((row) => {
            const outcome = outcomesByIndex.get(row.index);
            return outcome ? { ...row, ...outcome, index: row.index } : row;
          }));
        }
      });
      await Promise.all(workers);
      if (jobStatusUnavailable) return;
      const allRowResults = batchResults.flatMap((result, batchIndex) =>
        buildImportRowOutcomes(batches[batchIndex].indexes.length, result.payload)
          .map((row) => ({ ...row, index: batches[batchIndex].indexes[row.index] })),
      );
      const allErrors = allRowResults.filter((row) => row.status === "failed")
        .map((row) => ({ index: row.index, error: row.error }));
      const success = allRowResults.length > 0 && !allRowResults.some((row) => row.status === "failed" || row.status === "cancelled");
      const leadImportSummary = objectName.trim().toLowerCase() === "lead" && action === "insert"
        ? {
            total: allRowResults.length,
            imported: allRowResults.filter((row) => row.status === "success").length,
            skipped: allRowResults.filter((row) => row.status === "skipped").length,
            cancelled: allRowResults.filter((row) => row.status === "cancelled").length,
            failed: allRowResults
              .filter((row) => row.status === "failed")
              .map((row) => ({
                row: row.index + (submittedHasHeaderRow ? 2 : 1),
                error: row.error || "The row could not be imported.",
              })),
          }
        : undefined;
      const result = {
        success,
        data: {
          count: batchResults.reduce((sum, batch) => sum + (batch.payload?.data?.count || 0), 0),
          created: batchResults.reduce((sum, batch) => sum + (batch.payload?.data?.created ?? (action === "insert" ? batch.payload?.data?.count : 0) ?? 0), 0),
          updated: batchResults.reduce((sum, batch) => sum + (batch.payload?.data?.updated || 0), 0),
          linkedEnquiries: batchResults.reduce((sum, batch) => sum + (batch.payload?.data?.linkedEnquiries || 0), 0),
          errors: allErrors,
          rowResults: allRowResults,
          ...(leadImportSummary ? { summary: leadImportSummary } : {}),
        },
      };
      const requestError = batchResults.find((batch) => batch?.error)?.error;
      const outcome = requestError
        ? { kind: "error" as const, title: "Import failed", description: requestError }
        : summarizeImportResult(objectName, result, action === "update" ? "update" : "import");
      const cancelledCount = cancelQueuedRef.current
        ? batches.slice(nextBatch).reduce((sum, batch) => sum + batch.indexes.length, 0)
        : 0;
      const finalOutcome = cancelledCount
        ? {
            ...outcome,
            ...(outcome.kind === "success" ? { kind: "partial" as const, title: action === "update" ? "Update partially complete" : "Import partially complete" } : {}),
            description: `${outcome.description} ${cancelledCount} queued row${cancelledCount === 1 ? " was" : "s were"} cancelled before submission.`,
          }
        : outcome;
      setImportFeedback(finalOutcome);
      const completedJob = batchResults.length === 1 ? batchResults[0].payload?.data?.job : null;
      setImportJobSummary(completedJob
        ? { ...completedJob, skippedCount: batchResults[0].payload?.data?.summary?.skipped }
        : null);
      setBookedBucketImportSummary(batchResults.find((batch) => batch?.payload?.data?.assignmentSummary?.bookedBucket)?.payload.data.assignmentSummary.bookedBucket || null);
      setResultHeaders(submittedHeaders);
      setResultTab(allErrors.length ? "failed" : leadImportSummary?.cancelled ? "cancelled" : leadImportSummary?.skipped ? "skipped" : "success");
      setResultPage(0);
      setResultFilter("");
      toast({
        title: finalOutcome.title,
        description: finalOutcome.description,
        variant: finalOutcome.kind === "success" ? "success" : finalOutcome.kind === "error" ? "destructive" : "default",
      });
    } catch (error: any) {
      const description = getImportErrorMessage(error);
      const responseData = error?.response?.data || { success: false, error: description };
      setImportJobSummary(responseData.data?.job || null);
      setBookedBucketImportSummary(responseData.data?.assignmentSummary?.bookedBucket || null);
      const outcome: ImportFeedback = { kind: "error", title: "Import failed", description };
      setImportFeedback(outcome);
      setResultHeaders(submittedHeaders);
      setImportRows((current) => current.map((row) =>
        row.status === "processing" || row.status === "queued"
          ? { ...row, status: "failed", error: description }
          : row,
      ));
      setResultTab("failed");
      setResultPage(0);
      setResultFilter("");
      toast({ title: outcome.title, description: outcome.description, variant: "destructive" as any });
    } finally {
      setLoading(false);
      setCancelling(false);
    }
  };

  const requiredFields = fields.filter((field) => field.required);
  const activeSelectedFields = mappedFields;
  const missingRequiredFields = (action === "update" ? requiredFields.filter((field) => field.name === "id") : requiredFields)
    .filter((field) => !activeSelectedFields.includes(field.name));
  const missingRequiredLabels = missingRequiredFields.map((field) => field.label);

  const runExport = async () => {
    try {
      setLoading(true);
      const response = await dataAdministrationApi.export(objectName, { fields: selectedFields.join(",") });
      const blob = new Blob([response.data], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${objectName || "crm-data"}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      toast({ title: "Export complete", description: "The data file is ready." });
    } catch (error: any) {
      toast({ title: "Export failed", description: error?.response?.data?.error || error.message, variant: "destructive" as any });
    } finally {
      setLoading(false);
    }
  };

  if (!allowed) {
    return <div className="rounded-lg border p-6"><h2 className="font-medium">Access required</h2><p className="mt-2 text-sm text-muted-foreground">Ask an administrator to assign the {permission} permission through a Permission Set.</p></div>;
  }

  if (mode === "import" || mode === "update") {
    const previewHeaders = csvColumns;
    const previewRows = csvDataRows;
    const mappedHeaders = mappedFields.length;
    const visibleResultRows = filterImportRows(
      importRows.filter((row) => row.status === resultTab),
      resultFilter,
      (row) => [row.sourceRowNumber, row.leadNumber, row.projectName, row.leadStatus, row.assignedOwner, row.assignmentGroup, row.error, row.warning, ...row.values],
    );
    const resultPageCount = getPageCount(visibleResultRows.length);
    const pagedResultRows = paginateRows(visibleResultRows, resultPage);
    const filteredPreviewRows = filterImportRows(
      csvDataRows.map((row, index) => ({ row, index, outcome: importRows[index] }))
        .filter((item) => !item.outcome || visibleStatuses[item.outcome.status]),
      previewFilter,
      (item) => [...item.row, item.outcome?.status, item.outcome?.error, item.outcome?.warning, item.outcome?.id, item.outcome?.action],
    );
    const previewPageCount = getPageCount(filteredPreviewRows.length);
    const pagedPreviewRows = paginateRows(filteredPreviewRows, previewPage);
    const updateSupported = ["lead", "project", "unit", "user", "followup", "sitevisit", "activity", "task", "calldetail", "enquiry"].includes(objectName.trim().toLowerCase()) || objects.some((object) =>
      object.name.toLowerCase() === objectName.trim().toLowerCase() && object.objectType === "custom",
    );
    const insertSupported = ["lead", "project", "unit", "user", "activity", "followup", "sitevisit", "task", "calldetail"].includes(objectName.trim().toLowerCase()) || objects.some((object) =>
      object.name.toLowerCase() === objectName.trim().toLowerCase() && object.objectType === "custom",
    );
    const importDisabled = loading || parsingCsv || metadataLoading || fieldsLoading || (action === "insert" && (batchSize === null || threads === null)) || !validObject || !csv || !mappedFields.length || (action === "insert" && !insertSupported) || (action === "update" && (!updateSupported || missingRequiredFields.length > 0)) || (hasClears && !confirmClears) || invalidMappingCount > 0 || Boolean(csvError);
    const copyRows = () => [
      [...previewHeaders, "__Status", "__Id", "__Action", "__Errors"],
      ...csvDataRows.map((row, index) => {
        const outcome = importRows[index];
        return [
          ...previewHeaders.map((_, columnIndex) => row[columnIndex] || ""),
          outcome ? outcome.status === "success" ? "Succeeded" : outcome.status[0].toUpperCase() + outcome.status.slice(1) : "",
          outcome?.id || "",
          outcome?.action || "",
          outcome?.error || (outcome?.warning ? `Warning: ${outcome.warning}` : ""),
        ];
      }),
    ];

    return <div className="min-h-[calc(100vh-3.5rem)] rounded-xl bg-[#eef8ff] text-slate-800">
      <div className="space-y-3 p-3 sm:p-4">
        {importJobSummary && loading && <div role="status" aria-live="polite" className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-900">
          Lead import · {(importJobSummary.processedCount ?? 0).toLocaleString()} / {(importJobSummary.totalRows ?? 0).toLocaleString()} processed · {(importJobSummary.processingCount ?? 0).toLocaleString()} processing · {((importJobSummary.createdCount ?? 0) + (importJobSummary.linkedCount ?? 0)).toLocaleString()} succeeded · {(importJobSummary.skippedCount ?? 0).toLocaleString()} skipped · {(importJobSummary.failedCount ?? 0).toLocaleString()} failed
        </div>}
        {action === "update" && objectName.trim().toLowerCase() === "lead" && <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Lead updates require an explicitly mapped Enquiry Original Submission ID and configured Lead Source. Blank cells preserve existing values; contact details are never used as match keys.
        </div>}
        {importFeedback && <div role="status" aria-live="polite" className={`flex items-start gap-3 rounded-xl border px-4 py-3 text-sm ${
          importFeedback.kind === "success" ? "border-emerald-200 bg-emerald-50 text-emerald-900"
            : importFeedback.kind === "partial" ? "border-amber-200 bg-amber-50 text-amber-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
        }`}>
          {importFeedback.kind === "success" ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            : importFeedback.kind === "partial" ? <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              : <XCircle className="mt-0.5 h-4 w-4 shrink-0" />}
          <div className="min-w-0">
            <p className="font-semibold">{importFeedback.title}</p>
            <p className="mt-0.5 text-xs">{importFeedback.description}</p>
            {importJobSummary && <p className="mt-1 text-[11px]">Job {importJobSummary.id} · {importJobSummary.status} · {importJobSummary.createdCount} created · {importJobSummary.skippedCount ?? 0} duplicates skipped · {importJobSummary.failedCount} failed</p>}
            {bookedBucketImportSummary && bookedBucketImportSummary.leadCount > 0 && (
              <p className={`mt-1 flex items-start gap-1 text-[11px] ${bookedBucketImportSummary.warning ? "font-medium text-amber-800" : ""}`}>
                {bookedBucketImportSummary.warning && <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
                <span>
                  Booked Bucket · {bookedBucketImportSummary.leadCount} imported lead{bookedBucketImportSummary.leadCount === 1 ? "" : "s"} · {bookedBucketImportSummary.ownerCount} active owner{bookedBucketImportSummary.ownerCount === 1 ? "" : "s"}
                  {bookedBucketImportSummary.warningMessage ? ` · ${bookedBucketImportSummary.warningMessage}` : ""}
                </span>
              </p>
            )}
          </div>
        </div>}
        {importFeedback && <section aria-label="Import row results" className="overflow-hidden rounded-2xl bg-white shadow-sm">
          <div className="border-b border-slate-200 px-4 py-3">
            <h2 className="text-sm font-semibold text-slate-700">Import Results</h2>
            <p className="mt-0.5 text-[11px] text-slate-500">Review each imported row and the reason any row failed. Showing up to {IMPORT_PAGE_SIZE} rows per page.</p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Input aria-label="Filter import results" value={resultFilter} onChange={(event) => { setResultFilter(event.target.value); setResultPage(0); }} placeholder="Filter rows" className="h-8 max-w-xs text-xs" />
              <Button type="button" variant="outline" size="sm" onClick={() => {
                const rows = [
                  ["CSV row", ...resultHeaders, "Lead #", "Project", "Saved status", "Assigned owner", "Assignment group", "Outcome", "Failure reason"],
                  ...visibleResultRows.map((row) => [
                    String(row.sourceRowNumber),
                    ...resultHeaders.map((_, index) => row.values[index] || ""),
                    row.leadNumber || "",
                    row.projectName || "",
                    row.leadStatus || getRoutingPreview(row.values).status,
                    row.assignedOwner || "",
                    row.assignmentGroup || getRoutingPreview(row.values).assignment,
                    row.status,
                    row.error || (row.warning ? `Warning: ${row.warning}` : ""),
                  ]),
                ];
                const blob = new Blob([serializeDownloadCsv(rows)], { type: "text/csv;charset=utf-8" });
                const url = URL.createObjectURL(blob);
                const link = document.createElement("a");
                link.href = url;
                link.download = `${objectName || "import"}-${resultTab}-results.csv`;
                link.click();
                URL.revokeObjectURL(url);
              }}><Download className="mr-1 h-3.5 w-3.5" />Download {resultTab} CSV</Button>
            </div>
            <div role="tablist" aria-label="Import result status" className="mt-3 flex gap-2">
              {(["success", "skipped", "failed", "cancelled"] as const).map((status) => {
                const count = importRows.filter((row) => row.status === status).length;
                return <button
                  key={status}
                  type="button"
                  role="tab"
                  aria-selected={resultTab === status}
                  onClick={() => { setResultTab(status); setResultPage(0); setResultFilter(""); }}
                  className={`rounded-full px-3 py-1.5 text-xs font-medium ${
                    resultTab === status
                      ? status === "success" ? "bg-emerald-100 text-emerald-800"
                        : status === "skipped" ? "bg-amber-100 text-amber-800" : "bg-rose-100 text-rose-800"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >{status === "success" ? "Successful" : status === "skipped" ? "Skipped" : status === "cancelled" ? "Cancelled" : "Failed"} ({count})</button>;
              })}
            </div>
          </div>
          {pagedResultRows.length > 0 ? <div className="max-h-[55vh] overscroll-contain overflow-auto">
            <table className="w-full min-w-max border-collapse text-left text-xs">
              <thead className="sticky top-0 bg-slate-50 text-slate-600"><tr>
                <th className="border-b border-r border-slate-200 px-3 py-2 font-semibold">CSV row</th>
                {resultHeaders.map((header, index) => <th key={`${header}-${index}`} className="border-b border-r border-slate-200 px-3 py-2 font-semibold">{header || `Column ${index + 1}`}</th>)}
                <th className="border-b border-r border-slate-200 px-3 py-2 font-semibold">CRM Lead #</th>
                <th className="border-b border-r border-slate-200 px-3 py-2 font-semibold">Project</th>
                <th className="border-b border-r border-slate-200 px-3 py-2 font-semibold">Saved status</th>
                <th className="border-b border-r border-slate-200 px-3 py-2 font-semibold">Assigned owner</th>
                <th className="border-b border-r border-slate-200 px-3 py-2 font-semibold">Assignment group</th>
                <th className="border-b border-r border-slate-200 px-3 py-2 font-semibold">Status</th>
                <th className="border-b border-slate-200 px-3 py-2 font-semibold">{resultTab === "failed" ? "Failure reason" : resultTab === "skipped" ? "Skip reason" : resultTab === "cancelled" ? "Cancellation reason" : "Warning"}</th>
              </tr></thead>
              <tbody>{pagedResultRows.map((row) => <tr key={row.index} className="even:bg-slate-50/70">
                <td className="border-b border-r border-slate-100 px-3 py-2 text-slate-600">{row.sourceRowNumber}</td>
                {resultHeaders.map((header, columnIndex) => <td key={`${header}-${columnIndex}`} className="max-w-64 truncate border-b border-r border-slate-100 px-3 py-2 text-slate-600">{row.values[columnIndex] || <span className="text-slate-300">—</span>}</td>)}
                <td className="border-b border-r border-slate-100 px-3 py-2 text-slate-600">{row.leadNumber || "—"}</td>
                <td className="border-b border-r border-slate-100 px-3 py-2 text-slate-600">{row.projectName || "—"}</td>
                <td className="border-b border-r border-slate-100 px-3 py-2 text-slate-600">{row.leadStatus || getRoutingPreview(row.values).status}</td>
                <td className="border-b border-r border-slate-100 px-3 py-2 text-slate-600">{row.assignedOwner || "—"}</td>
                <td className="border-b border-r border-slate-100 px-3 py-2 text-slate-600">{row.assignmentGroup || getRoutingPreview(row.values).assignment}</td>
                <td className="border-b border-r border-slate-100 px-3 py-2">
                  <span className={`rounded-full px-2 py-1 text-[10px] font-semibold ${
                    row.status === "success" ? "bg-emerald-50 text-emerald-700"
                      : row.status === "skipped" ? "bg-amber-50 text-amber-700" : "bg-rose-50 text-rose-700"
                  }`}>
                    {row.status === "success" ? "Successful" : row.status === "skipped" ? "Skipped" : row.status === "cancelled" ? "Cancelled" : "Failed"}
                  </span>
                </td>
                <td className={`max-w-96 whitespace-normal border-b border-slate-100 px-3 py-2 ${
                  resultTab === "failed" ? "text-rose-700" : "text-amber-700"
                }`}>{resultTab === "failed" ? row.error || "The row could not be imported." : resultTab === "skipped" ? row.error || "Duplicate row skipped." : resultTab === "cancelled" ? row.error || "Cancelled before processing." : row.warning || "—"}</td>
              </tr>)}</tbody>
            </table>
          </div> : <p className="px-4 py-8 text-center text-xs text-slate-500">{resultTab === "success" ? "No rows were imported successfully." : resultTab === "skipped" ? "No duplicate rows were skipped." : resultTab === "cancelled" ? "No rows were cancelled." : "No rows failed."}</p>}
          {visibleResultRows.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-4 py-2 text-xs text-slate-500">
            <span>Showing {resultPage * IMPORT_PAGE_SIZE + 1}–{Math.min((resultPage + 1) * IMPORT_PAGE_SIZE, visibleResultRows.length)} of {visibleResultRows.length} rows</span>
            <div className="flex flex-wrap items-center gap-1">
              <button type="button" disabled={resultPage === 0} onClick={() => setResultPage(0)} className="rounded border px-2 py-1 disabled:opacity-40">First</button>
              <button type="button" disabled={resultPage === 0} onClick={() => setResultPage((page) => page - 1)} className="rounded border px-2 py-1 disabled:opacity-40">Previous</button>
              {getPageNumbers(resultPage, resultPageCount).map((page) => <button key={page} type="button" aria-current={page === resultPage ? "page" : undefined} onClick={() => setResultPage(page)} className={`rounded border px-2 py-1 ${page === resultPage ? "border-blue-600 bg-blue-50 text-blue-700" : ""}`}>{page + 1}</button>)}
              <label className="flex items-center gap-1">Page <input aria-label="Go to results page" type="number" min={1} max={resultPageCount} value={resultPageInput} onChange={(event) => setResultPageInput(event.target.value)} onBlur={() => {
                const next = Number(resultPageInput);
                setResultPage(next >= 1 && next <= resultPageCount ? next - 1 : resultPage);
              }} onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }} className="h-7 w-14 rounded border px-1 text-center" /> of {resultPageCount}</label>
              <button type="button" disabled={resultPage + 1 >= resultPageCount} onClick={() => setResultPage((page) => page + 1)} className="rounded border px-2 py-1 disabled:opacity-40">Next</button>
              <button type="button" disabled={resultPage + 1 >= resultPageCount} onClick={() => setResultPage(resultPageCount - 1)} className="rounded border px-2 py-1 disabled:opacity-40">Last</button>
            </div>
          </div>}
        </section>}
        <div className="grid gap-3 xl:grid-cols-2">
          <section className="relative rounded-2xl bg-white p-4 shadow-sm">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-700">{isUpdateMode ? "Configure Update" : "Configure Import"}</h2>
                <p className="mt-1 text-xs text-slate-500">{isUpdateMode ? "Choose the CRM object and upload a CSV that updates existing records." : "Choose the CRM object and provide your CSV data."}</p>
              </div>
              <button type="button" onClick={() => setHelpOpen(true)} aria-label="Open data import help" className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-blue-700 hover:bg-blue-50"><HelpCircle className="h-4 w-4" /></button>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="api-type" className="text-xs font-medium text-slate-600">API Type</label>
                <select id="api-type" value={apiType} disabled={loading} onChange={(event) => setApiType(event.target.value)} className="h-9 w-full rounded-md border border-slate-300 bg-white px-3 text-sm">
                  <option value="standard">Enterprise (default)</option>
                  <option value="admin">Admin / Raw</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="import-action" className="text-xs font-medium text-slate-600">Action</label>
                <select id="import-action" value={action} disabled={loading} onChange={(event) => setAction(event.target.value as "insert" | "update")} className="h-9 w-full rounded-md border border-slate-300 bg-white px-3 text-sm">
                  <option value="insert">Insert</option>
                  <option value="update" disabled={!hasEffectivePermission("DATA_UPDATE") && !hasFullAccess}>Update</option>
                </select>
              </div>
            </div>
            {apiType === "admin" && <p className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">Admin / Raw requests are sent with explicit CRM headers. Database constraints still apply.</p>}
            <div className="mt-3 space-y-1.5">
              <label htmlFor="data-object" className="text-xs font-medium text-slate-600">Object</label>
              <div className="relative flex gap-2">
                <input id="data-object" autoComplete="off" value={objectName} disabled={loading} onFocus={() => setObjectOpen(true)} onChange={(event) => { setObjectName(event.target.value); setObjectOpen(true); }} onBlur={() => setTimeout(() => setObjectOpen(false), 120)} placeholder={metadataLoading ? "Loading objects..." : "Select an object"} className="h-9 min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-3 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100" />
                <button type="button" disabled={loading} aria-label="Show all objects" onClick={() => setObjectOpen((open) => !open)} className="grid h-9 w-9 place-items-center rounded-full border border-slate-300 text-blue-700 hover:bg-blue-50"><Search className="h-4 w-4" /></button>
                {objectOpen && <div className="absolute left-0 right-11 top-10 z-30 max-h-56 overflow-auto rounded-md bg-slate-900 py-1 text-sm text-white shadow-xl">
                  {matchingObjects.length ? matchingObjects.map((object) => <button key={object.name} type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => { setObjectName(object.name); setObjectOpen(false); }} className="block w-full px-3 py-1.5 text-left hover:bg-blue-700">{object.name}<span className="ml-2 text-xs text-slate-300">{object.label}</span></button>) : <p className="px-3 py-2 text-xs text-rose-200">Unknown object</p>}
                </div>}
              </div>
              {objectName && !validObject && <p className="text-xs text-rose-600">Unknown object</p>}
            </div>
            <div className="mt-3 grid gap-3 grid-cols-[minmax(0,1fr)_110px_90px]">
              <div className="space-y-1.5">
                <label htmlFor="data-csv" className="text-xs font-medium text-slate-600">Data</label>
                <Input id="data-csv" type="file" disabled={loading} accept=".csv,.tsv,text/csv,text/tab-separated-values" className="h-9 rounded-md text-xs file:mr-2 file:rounded-md file:border-0 file:bg-blue-50 file:px-2 file:py-1 file:text-xs file:text-blue-700" onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (!file) return;
                  setImportFileName(file.name);
                  if (!/\.(csv|tsv)$/i.test(file.name)) {
                    setCsvError("Unsupported file type. Choose a .csv or .tsv file.");
                    return;
                  }
                  if (file.size > MAX_IMPORT_BYTES) {
                    setCsvError("CSV files are limited to 25 MB.");
                    return;
                  }
                  file.text().then(parseCsvInput).catch(() => setCsvError("Could not read this data file. Please choose another file."));
                }} />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="batch-size" className="text-xs font-medium text-slate-600">Batch size</label>
                <input id="batch-size" type="number" min={1} max={1000} step={1} value={batchSizeInput} onChange={(event) => setBatchSizeInput(event.target.value)} disabled={loading} aria-invalid={batchSize === null} aria-describedby={batchSize === null ? "batch-size-error" : undefined} className="h-9 w-full rounded-md border border-slate-300 px-3 text-sm" />
                {batchSize === null && <p id="batch-size-error" className="text-xs text-rose-700">Enter a whole number from 1 to 1000.</p>}
              </div>
              <div className="space-y-1.5">
                <label htmlFor="threads" className="text-xs font-medium text-slate-600">Threads</label>
                <input id="threads" type="number" min={1} max={4} step={1} value={threadsInput} onChange={(event) => setThreadsInput(event.target.value)} disabled={loading} aria-invalid={threads === null} aria-describedby={threads === null ? "threads-error" : undefined} className="h-9 w-full rounded-md border border-slate-300 px-3 text-sm" />
                {threads === null && <p id="threads-error" className="text-xs text-rose-700">Enter a whole number from 1 to 4.</p>}
              </div>
            </div>
            {useLeadImportJobs && <p className="mt-2 rounded-md bg-blue-50 px-3 py-2 text-xs text-blue-800">
              Durable Lead jobs commit {batchSize ?? 0} rows per transaction and run up to {threads ?? 0} batches concurrently. Cancel Queued stops unstarted batches; in-progress batches finish.
            </p>}
            {action === "insert" && objectName.trim().toLowerCase() === "lead" && <label className="mt-3 flex items-start gap-2 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={useBackgroundLeadImport || automaticBackgroundLeadImport}
                disabled={loading || automaticBackgroundLeadImport}
                onChange={(event) => setUseBackgroundLeadImport(event.target.checked)}
              />
              <span>{automaticBackgroundLeadImport
                ? "Large Lead imports automatically run as durable background jobs."
                : "Run this Lead import as a durable background job. Requires the Lead import worker to be running."}</span>
            </label>}
            <div className="mt-4 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label htmlFor="data-csv-paste" className="text-xs font-medium text-slate-600">Paste CSV data</label>
              <label className="flex items-center gap-2 text-xs text-slate-600">
              <input type="checkbox" disabled={loading} checked={hasHeaderRow} onChange={(event) => {
                const includesHeaders = event.target.checked;
                setImportRows([]);
                setImportFeedback(null);
                setHasHeaderRow(includesHeaders);
                hasHeaderRowRef.current = includesHeaders;
                setPreviewPage(0);
                const rowCount = parsedCsv.rows.length - (includesHeaders ? 1 : 0);
                setCsvError(parsedCsv.error || (csv && rowCount < 1 ? "CSV must contain at least one data row." : rowCount > MAX_IMPORT_RECORDS ? `Imports support up to ${MAX_IMPORT_RECORDS.toLocaleString()} records at a time.` : ""));
              }} className="h-4 w-4 rounded border-slate-300 accent-blue-600" />
              First row contains column headers
            </label>
            </div>
              <textarea id="data-csv-paste" value={csv} disabled={loading} onChange={(event) => {
                const value = event.target.value;
                setImportFileName("");
                if (new Blob([value]).size > MAX_IMPORT_BYTES) {
                  parseRequestRef.current += 1;
                  setParsingCsv(false);
                  setCsvError("CSV content is limited to 25 MB.");
                  return;
                }
                parseCsvInput(value);
              }} placeholder={"Paste CSV with column headers in the first row\nFirst Name,Last Name,Phone"} className="min-h-24 w-full resize-y rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs leading-5 placeholder:font-sans placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100" />
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                <span>{parsingCsv ? "Parsing CSV without blocking the page..." : csv ? `${csvDataRows.length} data row${csvDataRows.length === 1 ? "" : "s"} detected` : "Map your CSV columns to CRM API fields below."}</span>
                {csv && <button type="button" disabled={loading} onClick={() => { parseRequestRef.current += 1; setParsingCsv(false); setCsv(""); setParsedCsv({ rows: [], error: "" }); setCsvError(""); setPreviewPage(0); setImportRows([]); setImportFeedback(null); }} className="font-medium text-blue-700 hover:underline">Clear data</button>}
              </div>
              {csvError && <p role="alert" className="text-xs text-rose-700">{csvError}</p>}
              {dataWarnings.map((warning) => <p key={warning} className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">{warning}</p>)}
            </div>
            <div className="mt-3 space-y-1.5">
              <label htmlFor="custom-headers" className="text-xs font-medium text-slate-600">Custom Headers</label>
              <textarea id="custom-headers" value={customHeaders} onKeyDown={(event) => {
                if (event.key === "ArrowDown" && !customHeaders.trim()) {
                  event.preventDefault();
                  setCustomHeaders("X-Allow-Duplicates: true\nX-All-Or-None: true");
                }
              }} onChange={(event) => setCustomHeaders(event.target.value)} placeholder="Press ↓ for suggestions" className="min-h-16 w-full resize-y rounded-md border border-slate-300 px-3 py-2 font-mono text-xs placeholder:font-sans" />
            </div>
          </section>
          <div className="relative min-w-0">
          <section className="flex flex-col rounded-2xl bg-white p-4 shadow-sm xl:absolute xl:inset-0">
            <div className="mb-3 flex shrink-0 items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-700">Field Mapping</h2>
                <p className="mt-1 text-xs text-slate-500">{objectName ? "Map each CSV column to the CRM API field that should receive its data." : "Select an object to view its available fields."}</p>
              </div>
              {objectName && <span className="rounded-full bg-blue-50 px-2.5 py-1 text-[11px] font-medium text-blue-700">{mappedHeaders} mapped</span>}
            </div>
            {!objectName ? <div className="grid min-h-40 place-items-center rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 text-center text-xs text-slate-500">Choose an object to load its fields.</div>
              : fields.length === 0 ? <div className="grid min-h-40 place-items-center rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 text-center text-xs text-slate-500">{metadataLoading || fieldsLoading ? "Loading fields..." : "No importable fields are available."}</div>
                : csvColumns.length === 0
                  ? <div className="grid min-h-40 place-items-center rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 text-center text-xs text-slate-500">Upload or paste CSV data to map its columns to CRM fields.</div>
                  : <div role="region" aria-label="CSV field mappings" tabIndex={0} className="max-h-[32rem] min-h-0 flex-1 space-y-2 overflow-y-auto pr-1 xl:max-h-none">
                    {csvColumns.map((column, index) => {
                      const mappedField = columnMappings[index] || "";
                      const sample = csvDataRows[0]?.[index];
                      const issue = mappingIssues[index];
                      const skipped = mappedField.startsWith("_");
                      return <div key={`${index}-${column}`} className="grid gap-2 rounded-lg border border-slate-200 bg-white p-2.5 sm:grid-cols-[minmax(0,.9fr)_minmax(0,1.25fr)_auto] sm:items-center">
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium text-slate-700">{column}</p>
                          <p className="truncate text-[10px] text-slate-500">{sample || (hasHeaderRow ? "CSV header" : `Column ${index + 1}`)}</p>
                        </div>
                        <div className="min-w-0">
                          <select aria-label={`Map ${column} to CRM field`} aria-invalid={Boolean(issue)} aria-describedby={issue ? `${mappingErrorPrefix}-${index}` : undefined} disabled={loading} value={skipped ? "" : mappedField} onChange={(event) => setColumnMappings((current) => ({ ...current, [index]: event.target.value }))} className={`h-9 w-full min-w-0 rounded-md border bg-white px-2 pr-8 text-xs focus:outline-none focus:ring-2 ${issue ? "border-rose-500 focus:border-rose-500 focus:ring-rose-100" : "border-slate-300 focus:border-blue-500 focus:ring-blue-100"}`}>
                            <option value="">{skipped ? "Skipped" : "Select CRM field"}</option>
                            {fields.map((field) => {
                              const usedElsewhere = Object.entries(columnMappings).some(([mappedIndex, name]) => Number(mappedIndex) !== index && name === field.name);
                              return <option key={field.name} value={field.name} disabled={usedElsewhere}>{field.label}</option>;
                            })}
                          </select>
                          {issue && <p id={`${mappingErrorPrefix}-${index}`} className="mt-1 text-[10px] font-medium text-rose-600">{issue}</p>}
                        </div>
                        <button type="button" disabled={loading} onClick={() => setColumnMappings((current) => ({ ...current, [index]: skipped ? "" : `_${column}` }))} className={`rounded-full border px-3 py-1 text-[11px] font-medium ${skipped ? "border-slate-300 text-slate-500" : "border-blue-500 text-blue-700"}`}>{skipped ? "Unskip" : "Skip"}</button>
                      </div>;
                    })}
                </div>}
            {missingRequiredFields.length > 0 && <p role="alert" className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
              {action === "update" ? "Map these required CRM fields to continue:" : "Missing required CRM fields; rows may fail:"} <strong>{missingRequiredLabels.join(", ")}</strong>.
            </p>}
            {action === "update" && validObject && !updateSupported && <p role="alert" className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">Bulk updates are not yet supported for this standard object.</p>}
            {action === "insert" && validObject && !insertSupported && <p role="alert" className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">Bulk import is not supported for this standard object.</p>}
            {hasClears && <label className="mt-2 flex items-start gap-2 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
              <input type="checkbox" checked={confirmClears} disabled={loading} onChange={(event) => setConfirmClears(event.target.checked)} />
              I understand that blank mapped cells can clear existing values.
            </label>}
            <button type="button" onClick={() => setFieldReferenceOpen(true)} aria-label="Open field reference" className="absolute -right-3 top-1/2 grid h-9 w-7 -translate-y-1/2 place-items-center rounded-l-full bg-white text-slate-500 shadow"><ChevronLeft className="h-4 w-4" /></button>
          </section>
          </div>
        </div>

        <section className="flex flex-col gap-3 rounded-2xl bg-white p-3 shadow-sm">
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => void runImport()} disabled={importDisabled} className="h-9 rounded-full bg-blue-600 px-5 text-xs hover:bg-blue-700">
              <Upload className="h-4 w-4" />{loading ? "Processing..." : `Run ${action === "update" ? "Update" : "Insert"}`}
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={!loading || cancelling || statusCounts.queued === 0 || (useLeadImportJobs && (!importJobSummary?.id || !["QUEUED", "RUNNING"].includes(importJobSummary.status)))} onClick={async () => {
              if (!useLeadImportJobs) {
                cancelQueuedRef.current = true;
                setCancelling(true);
                setImportRows((current) => current.map((row) => row.status === "queued"
                  ? { ...row, status: "cancelled", error: "Cancelled before submission." }
                  : row));
                return;
              }
              if (!importJobSummary?.id) return;
              setCancelling(true);
              try {
                const response = await dataAdministrationApi.cancelLeadImportJob(importJobSummary.id);
                const status = response.data.data?.status;
                if (typeof status !== "string") throw new Error("Invalid cancellation response.");
                setImportJobSummary((current) => current ? { ...current, status } : current);
                toast(status === "CANCELLING" || status === "CANCELLED"
                  ? { title: "Cancellation requested", description: "Unstarted batches were cancelled. Batches already in progress will finish." }
                  : { title: "Import already finished", description: "No queued batches were cancelled." });
              } catch (error: any) {
                toast({ title: "Unable to cancel queued rows", description: error?.response?.data?.error || error?.message || "Try again.", variant: "destructive" });
              } finally {
                setCancelling(false);
              }
            }} className="rounded-full text-xs">{cancelling || importJobSummary?.status === "CANCELLING" ? "Cancelling..." : "Cancel Queued"}</Button>
            <Button type="button" variant="outline" size="sm" disabled={importDisabled || !importRows.some((row) => row.status === "failed" && row.safeToRetry) || lastRunRef.current?.objectName !== objectName || lastRunRef.current?.action !== action} onClick={() => void runImport(true)} className="rounded-full text-xs">Retry Failed</Button>
            <Button type="button" variant="outline" size="sm" disabled={!csvDataRows.length} onClick={() => void navigator.clipboard.writeText(serializeTsv(copyRows()))} className="rounded-full text-xs"><Copy className="h-3.5 w-3.5" />Copy (Excel format)</Button>
            <Button type="button" variant="outline" size="sm" disabled={!csvDataRows.length} onClick={() => void navigator.clipboard.writeText(serializeCsv(copyRows()))} className="rounded-full text-xs"><Copy className="h-3.5 w-3.5" />Copy (CSV)</Button>
          </div>
          {importRows.some((row) => row.status === "failed" && !row.safeToRetry) && <p className="text-xs text-amber-700">Some failed rows cannot be retried safely because the server did not confirm that they were left unchanged.</p>}
          {importRows.some((row) => row.warning) && <p className="text-xs text-amber-700">Some records were saved with warnings. See the results grid for details.</p>}
          {action === "insert" && objectName.trim().toLowerCase() === "unit" && <p className="text-xs text-slate-500">Unit batches run one at a time to reduce generated-code conflicts.</p>}
          {action === "insert" && objectName.trim().toLowerCase() === "user" && <p className="text-xs text-slate-500">User passwords are not imported. Use User management to set or reset passwords.</p>}
          {action === "insert" && objectName.trim().toLowerCase() === "calldetail" && <p className="text-xs text-amber-800">Call imports run the normal call workflow, which can complete a pending Follow-up and change the Lead status.</p>}
          <div className="flex flex-wrap items-center gap-2">
            {(["queued", "processing", "success", "failed", "cancelled"] as const).map((status) => <label key={status} className="inline-flex items-center gap-1 text-xs text-slate-600">
              <input type="checkbox" checked={visibleStatuses[status]} onChange={(event) => { setVisibleStatuses((current) => ({ ...current, [status]: event.target.checked })); setPreviewPage(0); }} className="accent-blue-600" />
              {statusCounts[status]} {status === "success" ? "Succeeded" : status[0].toUpperCase() + status.slice(1)}
            </label>)}
            <Button type="button" variant="outline" size="sm" className="ml-auto rounded-full text-xs" onClick={() => void navigator.clipboard.writeText(JSON.stringify({ importConfig: { apiType, action, objectName, batchSize, threads, customHeaders, mapping: columnMappings } }, null, 2))}>Copy Options</Button>
            <Button type="button" variant="outline" size="sm" disabled={loading || invalidMappingCount === 0} className="rounded-full text-xs" onClick={() => setColumnMappings((current) => {
              const next = { ...current };
              csvColumns.forEach((column, index) => { if (mappingIssues[index]) next[index] = `_${column}`; });
              return next;
            })}>Skip all unknown fields</Button>
          </div>
        </section>

        <section className="min-h-36 overflow-hidden rounded-2xl bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-700">Results Grid</h2>
              <p className="mt-0.5 text-[11px] text-slate-500">{previewRows.length ? `Showing ${Math.min(previewPage * IMPORT_PAGE_SIZE + 1, filteredPreviewRows.length)}–${Math.min((previewPage + 1) * IMPORT_PAGE_SIZE, filteredPreviewRows.length)} of ${filteredPreviewRows.length.toLocaleString()} matching records (${csvDataRows.length.toLocaleString()} total)` : "Your CSV preview will appear here."}</p>
            </div>
            {csv && <div className="flex items-center gap-2"><Input aria-label="Filter preview rows" value={previewFilter} onChange={(event) => { setPreviewFilter(event.target.value); setPreviewPage(0); }} placeholder="Filter rows" className="h-8 max-w-48 text-xs" /><span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-medium text-slate-600">{previewHeaders.length} columns</span></div>}
          </div>
          {previewRows.length > 0 ? <div aria-label="CSV data preview rows" className="max-h-[55vh] overscroll-contain overflow-auto">
            <table className="w-full min-w-max border-collapse text-left text-xs">
              <thead className="sticky top-0 bg-slate-50 text-slate-600"><tr><th className="border-b border-r border-slate-200 px-3 py-2 font-semibold">Row</th>{previewHeaders.map((header, index) => <th key={`${header}-${index}`} className="border-b border-r border-slate-200 px-3 py-2 font-semibold">{header || `Column ${index + 1}`}</th>)}{["__Status", "__Id", "__Action", "__Errors"].map((header) => <th key={header} className="border-b border-r border-slate-200 px-3 py-2 font-semibold">{header}</th>)}</tr></thead>
              <tbody>{pagedPreviewRows.map(({ row, index, outcome }) => <tr key={index}>
                <td className="border-b border-r border-slate-100 px-3 py-2 text-slate-600">{index + (hasHeaderRow ? 2 : 1)}</td>
                {previewHeaders.map((header, columnIndex) => <td key={`${header}-${columnIndex}`} className="max-w-64 truncate border-b border-r border-slate-100 px-3 py-2 text-slate-600">{row[columnIndex] || <span className="text-slate-300">—</span>}</td>)}
                <td className="border-b border-r border-slate-100 px-3 py-2">{outcome ? outcome.status === "success" ? "Succeeded" : outcome.status[0].toUpperCase() + outcome.status.slice(1) : ""}</td>
                <td className="border-b border-r border-slate-100 px-3 py-2">{outcome?.id || ""}</td>
                <td className="border-b border-r border-slate-100 px-3 py-2">{outcome?.action || ""}</td>
                <td className="max-w-lg whitespace-normal border-b border-slate-100 px-3 py-2 text-rose-700">{outcome?.error || (outcome?.warning ? `Warning: ${outcome.warning}` : "")}</td>
              </tr>)}</tbody>
            </table>
          </div> : <div className="grid min-h-24 place-items-center px-4 text-center text-xs text-slate-400">Choose a CSV file or paste CSV data to preview records.</div>}
          {csv && filteredPreviewRows.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-4 py-2 text-xs text-slate-500">
            <span>Preview page {previewPage + 1} of {previewPageCount}</span>
            <div className="flex flex-wrap items-center gap-1">
              <button type="button" disabled={previewPage === 0} onClick={() => setPreviewPage(0)} className="rounded border px-2 py-1 disabled:opacity-40">First</button>
              <button type="button" disabled={previewPage === 0} onClick={() => setPreviewPage((page) => page - 1)} className="rounded border px-2 py-1 disabled:opacity-40">Previous</button>
              {getPageNumbers(previewPage, previewPageCount).map((page) => <button key={page} type="button" aria-current={page === previewPage ? "page" : undefined} onClick={() => setPreviewPage(page)} className={`rounded border px-2 py-1 ${page === previewPage ? "border-blue-600 bg-blue-50 text-blue-700" : ""}`}>{page + 1}</button>)}
              <label className="flex items-center gap-1">Page <input aria-label="Go to preview page" type="number" min={1} max={previewPageCount} value={previewPageInput} onChange={(event) => setPreviewPageInput(event.target.value)} onBlur={() => {
                const next = Number(previewPageInput);
                setPreviewPage(next >= 1 && next <= previewPageCount ? next - 1 : previewPage);
              }} onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }} className="h-7 w-14 rounded border px-1 text-center" /> of {previewPageCount}</label>
              <button type="button" disabled={previewPage + 1 >= previewPageCount} onClick={() => setPreviewPage((page) => page + 1)} className="rounded border px-2 py-1 disabled:opacity-40">Next</button>
              <button type="button" disabled={previewPage + 1 >= previewPageCount} onClick={() => setPreviewPage(previewPageCount - 1)} className="rounded border px-2 py-1 disabled:opacity-40">Last</button>
            </div>
          </div>}
        </section>
        {fieldReferenceOpen && <aside className="fixed inset-y-0 right-0 z-50 w-full max-w-sm border-l bg-white shadow-2xl">
          <div className="flex items-center justify-between border-b px-4 py-3"><h2 className="font-semibold">Field Reference</h2><button type="button" aria-label="Close field reference" onClick={() => setFieldReferenceOpen(false)} className="text-xl leading-none">×</button></div>
          <div className="h-[calc(100%-53px)] overflow-auto p-3">
            {!objectName ? <p className="text-sm text-slate-500">Choose an object first.</p> : fields.map((field) => <div key={field.name} className="border-b py-2"><p className="font-semibold text-blue-700">{field.label}</p><p className="text-xs text-slate-600">{field.fieldType || "text"} · {field.required ? "Required" : "Optional"}</p></div>)}
          </div>
        </aside>}
        {helpOpen && <div className="fixed inset-0 z-50 bg-slate-950/40" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) setHelpOpen(false); }}>
          <aside className="ml-auto h-full w-full max-w-lg bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between"><h2 className="text-lg font-semibold">Data Import help</h2><button type="button" onClick={() => setHelpOpen(false)} aria-label="Close help" className="text-2xl">×</button></div>
            <div className="mt-5 space-y-3 text-sm leading-6 text-slate-600"><p>Paste tab-separated rows from Excel or comma-separated CSV. The first row is used as column headers.</p><p>Inserts currently support Leads, Projects, Units, Users, Activities, Tasks, Follow-ups, Site Visits, Call Details and custom objects. Relationships and User profile/role fields use CRM record IDs. Task Related To supports Site Visit, Project or Unit IDs; Project and Unit links require the Task relationship database migration. Other Task fields and targets remain unsupported. Site Visits require Lead and Project IDs and a scheduled date/time in UTC; completion uses the normal completion action. Call Details use the normal call workflow, which can complete a pending Follow-up and change the Lead status. User passwords are not imported; use User management to set or reset them. Other standard-object inserts are blocked until their creation workflows are supported.</p><p>Map every column to a CRM field or use <strong>Skip</strong>. Rows must include every mapped column, even when a value is blank. Lead and custom-object updates require a record ID and clear mapped blank values when their workflow permits; required or non-clearable fields are rejected. Other supported updates currently leave blank values unchanged. Updates never create unmatched Leads.</p><p>For custom multi-picklists, separate configured option values with semicolons or use a JSON array from an export. Custom relationships accept accessible custom records and Lead, Project, Unit, User, SiteVisit, Activity, FollowUp, CallDetail, Booking, Receipt and Quotation record IDs. Other standard targets are not yet supported.</p><p>Use Batch size and Threads to control request size and parallelism. Select Run to start processing rows. Cancel Queued does not stop requests already in progress.</p><p>Retry Failed only sends rows the server confirms were not saved. Connection failures and other uncertain outcomes must be checked before submitting again.</p></div>
            <p className="mt-3 text-sm leading-6 text-slate-600">Task Related To can also be updated by record ID and included in Task exports. A blank update leaves the relationship unchanged.</p>
          </aside>
        </div>}
      </div>
    </div>;
  }

  return <div className="max-w-2xl space-y-5 rounded-lg border bg-card p-6">
    <div><h2 className="font-medium">Export data</h2><p className="mt-1 text-sm text-muted-foreground">Select an object and fields to download as CSV.</p></div>
    <div className="space-y-2"><label htmlFor="data-object" className="text-sm font-medium">Object</label><select id="data-object" value={objectName} onChange={(event) => setObjectName(event.target.value)} disabled={metadataLoading} className="h-9 w-full rounded-md border bg-background px-3 text-sm"><option value="">Select an object</option>{objects.map((object) => <option key={object.name} value={object.name}>{object.label} ({object.name})</option>)}</select></div>
    <fieldset className="space-y-3"><legend className="text-sm font-medium">Fields</legend>{!objectName ? <p className="text-sm text-muted-foreground">Select an object first.</p> : fields.length === 0 ? <p className="text-sm text-muted-foreground">No fields available.</p> : <><div><p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Required fields</p><div className="grid gap-2 sm:grid-cols-2">{fields.filter((field) => field.required).map((field) => <label key={field.name} className="flex items-center gap-2 text-sm"><input type="checkbox" checked disabled />{field.label}<span className="text-xs font-medium text-amber-700">Required</span></label>)}</div>{requiredFields.length === 0 && <p className="text-sm text-muted-foreground">No required fields configured.</p>}</div><div><p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Optional fields</p><div className="grid gap-2 sm:grid-cols-2">{fields.filter((field) => !field.required).map((field) => <label key={field.name} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={selectedFields.includes(field.name)} onChange={(event) => setSelectedFields((current) => event.target.checked ? [...current, field.name] : current.filter((name) => name !== field.name))} />{field.label}</label>)}</div></div></>}</fieldset>
    <Button onClick={runExport} disabled={loading || !objectName || selectedFields.length === 0 || missingRequiredFields.length > 0}><Download className="mr-2 h-4 w-4" />{loading ? "Processing..." : "Export CSV"}</Button>
  </div>;
}
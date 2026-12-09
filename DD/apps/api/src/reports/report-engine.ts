import { prisma } from "@dct-crm/db";
import { Prisma } from "@prisma/client";
import { getTenantTimezone } from "../services/tenantTimezone";
import { DEFAULT_CRM_TIMEZONE, crmDateToUtcStart } from "@dct-crm/shared";
import { REPORT_OBJECTS, ReportField, reportObjectFromPrismaModel } from "./report-metadata";
import {
  getReportRecordAccessClause,
  type AuthUserLike,
  type ReportShowMe,
} from "../services/recordAccess";
import { getRoleHierarchyUserIds } from "../services/metadata";
import { getApprovalDataSource, getApprovalObjectAccess } from "../services/approvalObjectAccess";
import { getAllApprovalObjectRecords } from "../services/approvalObjectRecords";

export type AggregateFunction =
  | "count"
  | "uniqueCount"
  | "sum"
  | "avg"
  | "min"
  | "max";

export interface ReportAggregate {
  function: AggregateFunction;
  field?: string;
  label?: string;
}

type ReportFilterOperator =
  | "equals"
  | "notEquals"
  | "contains"
  | "notContains"
  | "startsWith"
  | "endsWith"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "isBlank"
  | "isNotBlank"
  | "in"
  | "notIn"
  | "customRange";

const MAX_FILTER_DEPTH = 5;
const MAX_FILTER_CONDITIONS = 30;
// Rows fetched from the database per round trip when running a report.
const REPORT_FETCH_CHUNK = 10000;
// Detail rows kept per row group, so every group shows records when expanded (env REPORT_GROUP_DETAIL_ROWS).
const REPORT_GROUP_DETAIL_ROWS = Number(process.env.REPORT_GROUP_DETAIL_ROWS) > 0 ? Math.floor(Number(process.env.REPORT_GROUP_DETAIL_ROWS)) : 50;
const dateGroupBuckets = new Set(["day", "week", "month", "quarter", "year"]);
const virtualReportColumns = new Set(["count"]);

function isVirtualReportColumn(column: string): boolean {
  return virtualReportColumns.has(column);
}

function parseDateValue(value: unknown, timeZone = DEFAULT_CRM_TIMEZONE): Date | null {
  if (value == null || value === "") {
    return null;
  }

  const raw = String(value);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? crmDateToUtcStart(raw, timeZone) : new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

function getAllowedOperators(field: ReportField): Set<string> {
  const base = new Set([
    "equals",
    "notEquals",
  ]);

  if (field.type === "string" || field.type === "enum") {
    base.add("contains");
    base.add("startsWith");
    base.add("endsWith");
    base.add("notContains");
    base.add("isBlank");
    base.add("isNotBlank");
    base.add("in");
    base.add("notIn");
  }

  if (field.type === "number" || field.type === "date") {
    base.add("gt");
    base.add("gte");
    base.add("lt");
    base.add("lte");
  }

  base.add("isBlank");
  base.add("isNotBlank");
  base.add("in");
  base.add("notIn");

  if (field.type === "date") {
    base.add("customRange");
    for (const operator of relativeDateOperators) {
      base.add(operator);
    }
  }

  return base;
}

export function validateFilterTree(filterTree: any, depth = 0): void {
  if (!filterTree) {
    return;
  }

  if (depth > MAX_FILTER_DEPTH) {
    throw new ReportInputError(`Filter depth exceeded: max ${MAX_FILTER_DEPTH}`);
  }

  if (typeof filterTree === "object" && (filterTree.type === "AND" || filterTree.type === "OR")) {
    const conditions = Array.isArray(filterTree.conditions) ? filterTree.conditions : [];

    if (conditions.length > MAX_FILTER_CONDITIONS) {
      throw new ReportInputError(`Filter condition limit exceeded: max ${MAX_FILTER_CONDITIONS}`);
    }

    for (const condition of conditions) {
      validateFilterTree(condition, depth + 1);
    }
    return;
  }

  if (filterTree && typeof filterTree === "object" && filterTree.field && filterTree.operator) {
    const fieldName = String(filterTree.field);
    const field = REPORT_OBJECTS[filterTree.objectName || "Lead"]?.fields[fieldName];
    if (!field) {
      throw new ReportInputError(`Unknown report field: ${fieldName}`);
    }

    if (!getAllowedOperators(field).has(String(filterTree.operator))) {
      throw new ReportInputError(`Invalid operator "${filterTree.operator}" for field "${fieldName}"`);
    }

    if (field.type === "date" && String(filterTree.operator) === "customRange") {
      const value = filterTree.value;
      const range = value && typeof value === "object" ? value as Record<string, unknown> : null;
      const start = parseDateValue(range?.start);
      const end = parseDateValue(range?.end);

      if (!start || !end) {
        throw new ReportInputError("Custom date range requires valid start and end values");
      }

      if (start.getTime() > end.getTime()) {
        throw new ReportInputError("Custom date range start must be before end");
      }
    }
  }
}

export function validateReportRequest(
  input: Partial<RunReportInput> & { objectName?: string; columns?: string[]; filters?: ReportFilter[] },
  objectConfigOverride?: ReportObjectConfig,
): void {
  if (!input.objectName) {
    throw new ReportInputError("Report object name is required");
  }

  if (!input.columns?.length) {
    throw new ReportInputError("At least one report column is required");
  }

  const rowGroups = input.rowGroups || (input.groupBy ? [input.groupBy] : []);
  const columnGroups = input.columnGroups || (input.groupColumn ? [input.groupColumn] : []);
  if (rowGroups.length > 2) {
    throw new ReportInputError("You can add up to 2 row groupings.");
  }
  if (columnGroups.length > 2) {
    throw new ReportInputError("You can add up to 2 column groupings.");
  }
  if (new Set(rowGroups).size !== rowGroups.length || new Set(columnGroups).size !== columnGroups.length) {
    throw new ReportInputError("A field cannot be grouped more than once.");
  }
  if (rowGroups.some((field) => columnGroups.includes(field))) {
    throw new ReportInputError("A field cannot be grouped in both rows and columns.");
  }

  const objectConfig = objectConfigOverride || REPORT_OBJECTS[input.objectName];
  if (!objectConfig) {
    return;
  }

  for (const column of input.columns) {
    if (isVirtualReportColumn(column)) continue;
    const field = objectConfig.fields[column];
    if (!field) {
      throw new ReportInputError(`Unknown report column: ${column}`);
    }
  }

  for (const group of [...rowGroups, ...columnGroups]) {
    if (!objectConfig.fields[group]) {
      throw new ReportInputError(`Unknown group field: ${group}`);
    }
  }

  for (const filter of input.filters || []) {
    if (!filter || typeof filter !== "object") {
      throw new ReportInputError("Invalid report filter payload");
    }

    const field = objectConfig.fields[filter.field];
    if (!field) {
      throw new ReportInputError(`Unknown report field: ${filter.field}`);
    }

    if (!getAllowedOperators(field).has(String(filter.operator))) {
      throw new ReportInputError(`Invalid operator "${filter.operator}" for field "${filter.field}"`);
    }

    if (field.type === "date" && String(filter.operator) === "customRange") {
      const range = filter.value && typeof filter.value === "object" ? filter.value as Record<string, unknown> : null;
      const start = parseDateValue(range?.start);
      const end = parseDateValue(range?.end);

      if (!start || !end) {
        throw new ReportInputError("Custom date range requires valid start and end values");
      }

      if (start.getTime() > end.getTime()) {
        throw new ReportInputError("Custom date range start must be before end");
      }
    }
  }
}

export interface ReportFilter {
  field: string;
  operator: ReportFilterOperator | string;
  value: unknown;
}

export interface RunReportInput {
  tenantId: string;
  userId?: string;
  objectName: string;
  columns: string[];
  filters?: ReportFilter[];
  filterTree?: FilterTree;
  crossFilter?: {
    objectName: string;
    mode: "with" | "without";
  };
  filterLogic?: "AND" | "OR";
  showMe?: ReportShowMe;
  user: AuthUserLike;
  groupBy?: string;
  groupColumn?: string;
  rowGroups?: string[];
  columnGroups?: string[];
  groupOptions?: Record<string, { dateBucket?: string }>;
  sortBy?: string;
  sortOrder?: "asc" | "desc";
  sortRules?: { field: string; order: "asc" | "desc" }[];
  limit?: number;
  /** Builder preview: read only `limit` records (newest first) instead of every matching record. */
  preview?: boolean;
  /**
   * Export mode: instead of building results, every matching record is passed to this callback in chunks
   * (report columns plus grouping fields), in the report's sort order where the database can sort it.
   */
  streamRows?: (rows: Record<string, unknown>[], columns: string[]) => Promise<void>;
  aggregates?: ReportAggregate[];
}

export type FilterTree =
  | { type: "AND" | "OR"; conditions: FilterTree[] }
  | { filterIndex: number };

export class ReportInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReportInputError";
  }
}

export function parseFilterExpression(expression: string, filterCount: number): FilterTree | undefined {
  const tokens = expression.match(/\(|\)|AND|OR|\d+/gi) || [];
  let position = 0;
  const parsePrimary = (): FilterTree => {
    const token = tokens[position++];
    if (token === "(") {
      const node = parseOr();
      if (tokens[position++] !== ")") throw new ReportInputError("Filter expression has an unmatched parenthesis");
      return node;
    }
    const index = Number(token);
    if (!Number.isInteger(index) || index < 1 || index > filterCount) throw new ReportInputError(`Filter expression references invalid filter ${token}`);
    return { filterIndex: index - 1 };
  };
  const parseAnd = (): FilterTree => {
    let node = parsePrimary();
    while (String(tokens[position]).toUpperCase() === "AND") {
      position += 1;
      const right = parsePrimary();
      node = { type: "AND", conditions: [node, right] };
    }
    return node;
  };
  const parseOr = (): FilterTree => {
    let node = parseAnd();
    while (String(tokens[position]).toUpperCase() === "OR") {
      position += 1;
      const right = parseAnd();
      node = { type: "OR", conditions: [node, right] };
    }
    return node;
  };
  if (!expression.trim()) return undefined;
  const tree = parseOr();
  if (position !== tokens.length) throw new ReportInputError("Filter expression contains unexpected text");
  return tree;
}

interface DynamicObjectConfig {
  label: string;
  model: "customRecord";
  fields: Record<string, ReportField>;
}

interface ResultGroup {
  key: string;
  groupValues: Record<string, string>;
  count: number;
  summary: Record<string, number>;
  rows: Record<string, unknown>[];
}

interface GroupedDetailRow {
  groupValues: Record<string, string>;
  groupCounts: Record<string, number>;
  values: Record<string, unknown>;
}

interface PivotRow {
  group: string;
  groupValues: Record<string, string>;
  values: Record<string, number>;
}

const relativeDateOperators = new Set([
  "today",
  "yesterday",
  "tomorrow",
  "thisWeek",
  "lastWeek",
  "nextWeek",
  "thisMonth",
  "lastMonth",
  "nextMonth",
  "thisQuarter",
  "lastQuarter",
  "thisYear",
  "lastYear",
  "last90Days",
]);

function dateRange(
  operator: string,
  now = new Date(),
  timeZone = DEFAULT_CRM_TIMEZONE,
): { gte: Date; lt: Date } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now).map((part) => [part.type, part.value]));
  const start = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)));
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);

  switch (operator) {
    case "today":
      break;

    case "yesterday":
      start.setUTCDate(start.getUTCDate() - 1);
      end.setTime(start.getTime());
      end.setUTCDate(end.getUTCDate() + 1);
      break;

    case "tomorrow":
      start.setUTCDate(start.getUTCDate() + 1);
      end.setTime(start.getTime());
      end.setUTCDate(end.getUTCDate() + 1);
      break;

    case "thisWeek": {
      const day = start.getUTCDay();
      start.setUTCDate(start.getUTCDate() - day);
      end.setTime(start.getTime());
      end.setUTCDate(end.getUTCDate() + 7);
      break;
    }

    case "lastWeek": {
      const day = start.getUTCDay();
      start.setUTCDate(start.getUTCDate() - day - 7);
      end.setTime(start.getTime());
      end.setUTCDate(end.getUTCDate() + 7);
      break;
    }

    case "nextWeek": {
      const day = start.getUTCDay();
      start.setUTCDate(start.getUTCDate() - day + 7);
      end.setTime(start.getTime());
      end.setUTCDate(end.getUTCDate() + 7);
      break;
    }

    case "thisMonth":
      start.setUTCDate(1);
      end.setTime(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
      break;

    case "lastMonth":
      start.setUTCDate(1);
      start.setUTCMonth(start.getUTCMonth() - 1);
      end.setTime(Date.UTC(Number(parts.year), Number(parts.month) - 1, 1));
      break;

    case "nextMonth":
      start.setUTCDate(1);
      start.setUTCMonth(start.getUTCMonth() + 1);
      end.setTime(new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1)).getTime());
      break;

    case "thisQuarter": {
      const quarterStart = Math.floor(start.getUTCMonth() / 3) * 3;
      start.setUTCMonth(quarterStart, 1);
      end.setTime(Date.UTC(start.getUTCFullYear(), quarterStart + 3, 1));
      break;
    }

    case "lastQuarter": {
      const quarterStart = Math.floor(start.getUTCMonth() / 3) * 3 - 3;
      start.setUTCMonth(quarterStart, 1);
      end.setTime(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 3, 1));
      break;
    }

    case "thisYear":
      start.setUTCMonth(0, 1);
      end.setTime(Date.UTC(start.getUTCFullYear() + 1, 0, 1));
      break;

    case "lastYear":
      start.setUTCFullYear(start.getUTCFullYear() - 1, 0, 1);
      end.setTime(Date.UTC(Number(parts.year), 0, 1));
      break;

    case "last90Days":
      start.setUTCDate(start.getUTCDate() - 89);
      end.setUTCDate(end.getUTCDate() + 1);
      break;
  }

  return {
    gte: crmDateToUtcStart(start.toISOString().slice(0, 10), timeZone),
    lt: crmDateToUtcStart(end.toISOString().slice(0, 10), timeZone),
  };
}

function getNestedValue(source: unknown, path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>((value, key) => {
      if (value == null || typeof value !== "object") {
        return undefined;
      }

      return (value as Record<string, unknown>)[key];
    }, source);
}

function readFieldValue(record: unknown, field: ReportField): unknown {
  if (field.path === 'bookingSource') {
    const bookings = getNestedValue(record, 'bookings');
    const rows = Array.isArray(bookings) ? bookings as Array<{ status?: string; lead?: { source?: string | null } | null }> : [];
    const active = rows.find((booking) => booking.status !== 'CANCELLED');
    return active?.lead?.source ?? null;
  }
  if (field.path === 'villaPrice') {
    const type = String(getNestedValue(record, 'type') || '').trim().toLowerCase();
    const price = getNestedValue(record, 'price');
    return type === 'villa' ? (typeof price === 'number' ? price : 0) : 0;
  }
  if (field.path === 'Area__c' || field.path === 'customFields.Area__c') {
    const value = getNestedValue(record, 'customFields.Area__c');
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
    return null;
  }
  if (field.combine?.length) {
    const parts = field.combine
      .map((path) => getNestedValue(record, path))
      .map((value) => (value == null ? "" : String(value).trim()))
      .filter(Boolean);
    return parts.length ? parts.join(" ") : null;
  }

  return getNestedValue(record, field.path);
}

function addFieldSelect(select: Record<string, any>, field: ReportField) {
  if (field.path === 'bookingSource') {
    addSelectPath(select, 'bookings.status');
    addSelectPath(select, 'bookings.lead.source');
    return;
  }
  if (field.path === 'villaPrice') {
    addSelectPath(select, 'type');
    addSelectPath(select, 'price');
    return;
  }
  if (field.path === 'Area__c' || field.path.startsWith('customFields.')) {
    select.customFields = true;
    return;
  }
  const paths = field.combine?.length ? field.combine : [field.path];
  for (const path of paths) {
    addSelectPath(select, path);
  }
}

function addSelectPath(select: Record<string, any>, path: string) {
  const parts = path.split(".");
  let current = select;

  for (let index = 0; index < parts.length - 1; index += 1) {
    const part = parts[index];

    if (!current[part]) {
      current[part] = { select: {} };
    }

    current = current[part].select;
  }

  current[parts[parts.length - 1]] = true;
}

function convertValue(value: unknown, field: ReportField, timeZone = DEFAULT_CRM_TIMEZONE) {
  if (value === undefined || value === null || value === "") {
    return value;
  }

  switch (field.type) {
    case "number":
      return Number(value);

    case "date":
      return parseDateValue(value, timeZone);

    case "enum":
      return String(value);

    default:
      return value;
  }
}

export function createCondition(
  field: ReportField,
  operator: string,
  value: unknown,
  timeZone = DEFAULT_CRM_TIMEZONE,
) {
  if (field.type === "date" && relativeDateOperators.has(operator)) {
    return dateRange(operator, new Date(), timeZone);
  }

  if (field.type === "date" && operator === "customRange") {
    const range = value && typeof value === "object" ? value as Record<string, unknown> : null;
    const start = parseDateValue(range?.start, timeZone);
    let end = parseDateValue(range?.end, timeZone);

    if (!start || !end) {
      throw new ReportInputError("Custom date range requires valid start and end values");
    }

    if (start.getTime() > end.getTime()) {
      throw new ReportInputError("Custom date range start must be before end");
    }
    if (typeof range?.end === "string" && /^\d{4}-\d{2}-\d{2}$/.test(range.end)) {
      const nextDate = new Date(`${range.end}T00:00:00.000Z`);
      nextDate.setUTCDate(nextDate.getUTCDate() + 1);
      end = crmDateToUtcStart(nextDate.toISOString().slice(0, 10), timeZone);
    }

    return {
      gte: start,
      lt: end,
    };
  }

  if (value === undefined || value === null || value === "") {
    if (field.type === "date" || field.type === "number") {
      return { not: null };
    }
  }

  const convertedValue = convertValue(value, field, timeZone);
  const isStringLike = field.type === "string" || field.type === "enum";
  const stringOnlyOperators = new Set([
    "contains",
    "notContains",
    "startsWith",
    "endsWith",
  ]);

  if (field.type === "date" && convertedValue instanceof Date && Number.isNaN(convertedValue.getTime())) {
    return { not: null };
  }

  if (stringOnlyOperators.has(operator) && !isStringLike) {
    return { equals: convertedValue };
  }

  switch (operator) {
    case "equals":
      return convertedValue;

    case "notEquals":
      return { not: convertedValue };

    case "contains":
      return {
        contains: String(convertedValue ?? ""),
        mode: "insensitive",
      };

    case "notContains":
      return { not: { contains: String(convertedValue ?? ""), mode: "insensitive" } };

    case "startsWith":
      return {
        startsWith: String(convertedValue ?? ""),
        mode: "insensitive",
      };

    case "endsWith":
      return {
        endsWith: String(convertedValue ?? ""),
        mode: "insensitive",
      };

    case "gt":
      return { gt: convertedValue };

    case "gte":
      return { gte: convertedValue };

    case "lt":
      return { lt: convertedValue };

    case "lte":
      return { lte: convertedValue };

    case "isBlank":
      return { equals: null };

    case "isNotBlank":
      return { not: null };

    case "in":
      return { in: Array.isArray(value) ? value.map((item) => convertValue(item, field)) : String(value).split(",").map((item) => convertValue(item.trim(), field)) };

    case "notIn":
      return { notIn: Array.isArray(value) ? value.map((item) => convertValue(item, field)) : String(value).split(",").map((item) => convertValue(item.trim(), field)) };

    default:
      throw new ReportInputError(`Unsupported operator: ${operator}`);
  }
}

function buildNestedObject(path: string, value: unknown) {
  const parts = path.split(".");
  let result: Record<string, unknown> = value as Record<string, unknown>;

  for (let index = parts.length - 1; index >= 0; index -= 1) {
    result = { [parts[index]]: result };
  }

  return result;
}

/**
 * Whether a report field path (e.g. "owner.firstName") ends in a NOT NULL database column.
 * Prisma rejects null checks on required columns, so blank filters must not use them there.
 */
function isRequiredFieldPath(model: string | undefined, path: string): boolean {
  if (!model) return false;
  const models = Prisma.dmmf.datamodel.models;
  let current = models.find((candidate) => candidate.name.charAt(0).toLowerCase() + candidate.name.slice(1) === model);
  const parts = path.split(".");
  for (let index = 0; index < parts.length; index += 1) {
    const field = current?.fields.find((candidate) => candidate.name === parts[index]);
    if (!field) return false;
    if (index === parts.length - 1) return field.kind !== "object" && field.isRequired;
    if (field.kind !== "object") return false;
    current = models.find((candidate) => candidate.name === field.type);
  }
  return false;
}

/** Whether a report field is a plain column of the report's own table (so the database can sort by it). */
function isPlainColumn(model: string | undefined, field: ReportField | undefined): boolean {
  if (!model || !field || field.combine?.length || field.path.includes(".")) return false;
  const current = Prisma.dmmf.datamodel.models.find((candidate) => candidate.name.charAt(0).toLowerCase() + candidate.name.slice(1) === model);
  const column = current?.fields.find((candidate) => candidate.name === field.path);
  return Boolean(column && column.kind !== "object");
}

function buildWhere(
  objectConfig: { fields: Record<string, ReportField>; model?: string },
  tenantId: string,
  filters: ReportFilter[],
  filterLogic: "AND" | "OR" = "AND",
  filterTree?: FilterTree,
  showMe: ReportShowMe = "all",
  userId?: string,
  timeZone = DEFAULT_CRM_TIMEZONE,
  recordAccessWhere?: Record<string, unknown> | null,
  teamUserIds?: string[],
) {
  const validFilters = filters.filter((filter) => {
    const field = objectConfig.fields[filter.field];
    if (!field) {
      throw new ReportInputError(`Unknown report field: ${filter.field}`);
    }

    const valueOptional = ['isBlank', 'isNotBlank', 'customRange', ...relativeDateOperators];
    if (valueOptional.includes(filter.operator)) {
      return true;
    }

    if (field.type === "date") {
      const parsed = new Date(String(filter.value));
      return !Number.isNaN(parsed.getTime());
    }

    return true;
  });

  const systemConditions = [
    ...(showMe === "mine" && userId && objectConfig.fields.ownerId ? [{ ownerId: userId }] : []),
    ...(showMe === "team" && teamUserIds?.length && objectConfig.fields.ownerId && !recordAccessWhere
      ? [{ ownerId: { in: teamUserIds } }]
      : []),
    ...(recordAccessWhere ? [recordAccessWhere] : []),
  ];
  if (validFilters.length === 0) {
    return { AND: [{ tenantId }, ...systemConditions] };
  }

  const buildFilterWhere = (filter: ReportFilter, field: ReportField): Record<string, unknown> => {
    if (field.path === 'bookingSource' || field.path === 'villaPrice') {
      throw new ReportInputError(`${field.label} is calculated and cannot be filtered`);
    }
    if (field.path === 'Area__c' || field.path.startsWith('customFields.')) {
      const condition = createCondition(field, filter.operator, filter.value, timeZone);
      const path = (field.path === 'Area__c' ? field.path : field.path.slice('customFields.'.length)).split('.');
      const jsonCondition: Record<string, unknown> = {};
      if (condition !== null && typeof condition === 'object' && !Array.isArray(condition)) {
        for (const [operator, value] of Object.entries(condition)) {
          if (operator === 'mode') continue;
          const jsonOperator = operator === 'contains'
            ? 'string_contains'
            : operator === 'startsWith'
              ? 'string_starts_with'
              : operator === 'endsWith'
                ? 'string_ends_with'
                : operator;
          jsonCondition[jsonOperator] = value;
        }
      } else {
        jsonCondition.equals = condition;
      }
      const jsonFilter = { path, ...jsonCondition };
      return { customFields: jsonFilter };
    }
    const isStringLike = field.type === "string" || field.type === "enum";
    const isRequiredColumn = isRequiredFieldPath(objectConfig.model, field.path);
    const isRequiredIdentifier = field.path === "id" || (isStringLike && isRequiredColumn);
    const isBlankValue = isStringLike && (filter.operator === "isBlank" || (filter.operator === "equals" && filter.value === ""));
    const isNotBlankValue = isStringLike && (filter.operator === "isNotBlank" || (filter.operator === "notEquals" && filter.value === ""));
    if (!isStringLike && (filter.operator === "isBlank" || filter.operator === "isNotBlank")) {
      const blank = filter.operator === "isBlank";
      // A required column is never null: "blank" matches no record, "not blank" matches every record.
      if (isRequiredColumn) return blank ? { id: { in: [] } } : {};
      return buildNestedObject(field.path, blank ? { equals: null } : { not: null });
    }
    if (isRequiredIdentifier && isBlankValue) return buildNestedObject(field.path, { equals: "" });
    if (isRequiredIdentifier && isNotBlankValue) return buildNestedObject(field.path, { not: "" });
    if (isBlankValue) {
      return {
        OR: [
          buildNestedObject(field.path, { equals: null }),
          buildNestedObject(field.path, { equals: "" }),
        ],
      };
    }
    if (isNotBlankValue) {
      return {
        AND: [
          buildNestedObject(field.path, { not: null }),
          buildNestedObject(field.path, { not: "" }),
        ],
      };
    }
    const condition = createCondition(field, filter.operator, filter.value, timeZone);
    if (isRequiredColumn && condition !== null && typeof condition === "object" && !Array.isArray(condition)) {
      const keys = Object.keys(condition);
      // A required column is never null: "not blank" matches every record, "blank" matches none.
      if (keys.length === 1 && keys[0] === "not" && (condition as Record<string, unknown>).not === null) return {};
      if (keys.length === 1 && keys[0] === "equals" && (condition as Record<string, unknown>).equals === null) return { id: { in: [] } };
    }
    return buildNestedObject(field.path, condition);
  };

  const buildTreeWhere = (node: FilterTree): Record<string, unknown> => {
    if ("filterIndex" in node) {
      const filter = filters[node.filterIndex];
      if (!filter) throw new ReportInputError(`Filter expression references invalid filter ${node.filterIndex + 1}`);
      const field = objectConfig.fields[filter.field];
      if (!field) throw new ReportInputError(`Unknown report field: ${filter.field}`);
      return buildFilterWhere(filter, field);
    }
    const conditions = node.conditions.map(buildTreeWhere);
    return node.type === "OR" ? { OR: conditions } : { AND: conditions };
  };

  if (filterTree) {
    return { AND: [{ tenantId }, ...systemConditions, buildTreeWhere(filterTree)] };
  }

  const filterConditions = validFilters.map((filter) => {
    const field = objectConfig.fields[filter.field];

    if (!field) {
      throw new ReportInputError(`Unknown report field: ${filter.field}`);
    }

    return buildFilterWhere(filter, field);
  });

  if (filterLogic === "OR") {
    return {
      AND: [
        { tenantId },
        ...systemConditions,
        { OR: filterConditions },
      ],
    };
  }

  return {
    AND: [
      { tenantId },
      ...systemConditions,
      ...filterConditions,
    ],
  };
}

const relationMap: Record<string, Record<string, string>> = {
  Lead: {
    SiteVisit: "siteVisits",
    FollowUp: "followUps",
    Enquiry: "enquiries",
  },
  SiteVisit: {
    Activity: "activities",
  },
  Project: {
    Lead: "leads",
    SiteVisit: "siteVisits",
    Unit: "units",
  },
  Unit: {
    Booking: "bookings",
  },
  Enquiry: {
    FollowUp: "followUps",
  },
  Booking: {
    FollowUp: "followUps",
  },
};

function applyCrossFilter(
  where: any,
  objectName: string,
  crossFilter?: RunReportInput["crossFilter"],
) {
  if (!crossFilter) {
    return where;
  }

  const relation = relationMap[objectName]?.[crossFilter.objectName];

  if (!relation) {
    throw new ReportInputError(
      `Unsupported cross filter: ${objectName} ${crossFilter.mode} ${crossFilter.objectName}`,
    );
  }

  return {
    ...where,
    [relation]: crossFilter.mode === "with"
      ? { some: {} }
      : { none: {} },
  };
}

function matchesFilter(
  record: unknown,
  field: ReportField,
  operator: string,
  value: unknown,
  timeZone = DEFAULT_CRM_TIMEZONE,
) {
  const actual = readFieldValue(record, field);

  if (field.type === "date" && relativeDateOperators.has(operator)) {
    if (actual == null) {
      return false;
    }

    const timestamp = new Date(String(actual)).getTime();
    const range = dateRange(operator, new Date(), timeZone);

    return (
      timestamp >= range.gte.getTime() &&
      timestamp < range.lt.getTime()
    );
  }

  if (field.type === "date" && operator === "customRange") {
    if (actual == null) {
      return false;
    }

    const timestamp = new Date(String(actual)).getTime();
    const range = createCondition(field, operator, value, timeZone);
    if (!range || typeof range !== "object" || !("gte" in range) || !("lt" in range)
      || !(range.gte instanceof Date) || !(range.lt instanceof Date)) {
      throw new ReportInputError("Invalid custom date range");
    }
    return timestamp >= range.gte.getTime() && timestamp < range.lt.getTime();
  }

  const expected = convertValue(value, field, timeZone);
  if (field.type === "date" && actual != null && expected instanceof Date) {
    const timestamp = new Date(String(actual)).getTime();
    const target = expected.getTime();
    switch (operator) {
      case "equals": return timestamp === target;
      case "notEquals": return timestamp !== target;
      case "gt": return timestamp > target;
      case "gte": return timestamp >= target;
      case "lt": return timestamp < target;
      case "lte": return timestamp <= target;
    }
  }

  switch (operator) {
    case "equals":
      return String(actual ?? "").toLowerCase() ===
        String(expected ?? "").toLowerCase();

    case "notEquals":
      return String(actual ?? "").toLowerCase() !==
        String(expected ?? "").toLowerCase();

    case "contains":
      return String(actual ?? "").toLowerCase().includes(
        String(expected ?? "").toLowerCase(),
      );

    case "notContains":
      return !String(actual ?? "").toLowerCase().includes(String(expected ?? "").toLowerCase());

    case "startsWith":
      return String(actual ?? "").toLowerCase().startsWith(
        String(expected ?? "").toLowerCase(),
      );

    case "endsWith":
      return String(actual ?? "").toLowerCase().endsWith(
        String(expected ?? "").toLowerCase(),
      );

    case "gt":
      return actual != null && expected != null && actual > expected;

    case "gte":
      return actual != null && expected != null && actual >= expected;

    case "lt":
      return actual != null && expected != null && actual < expected;

    case "lte":
      return actual != null && expected != null && actual <= expected;

    case "isBlank":
      return actual == null || actual === "";

    case "isNotBlank":
      return actual != null && actual !== "";

    case "in": {
      const values = Array.isArray(value) ? value : String(value ?? "").split(",").map((item) => item.trim());
      return values.some((item) => String(actual ?? "").toLowerCase() === String(item).toLowerCase());
    }

    case "notIn": {
      const values = Array.isArray(value) ? value : String(value ?? "").split(",").map((item) => item.trim());
      return !values.some((item) => String(actual ?? "").toLowerCase() === String(item).toLowerCase());
    }

    default:
      throw new ReportInputError(`Unsupported operator: ${operator}`);
  }
}

function matchesFilterTree(record: unknown, tree: FilterTree, filters: ReportFilter[], objectConfig: { fields: Record<string, ReportField> }, timeZone: string): boolean {
  if ("filterIndex" in tree) {
    const filter = filters[tree.filterIndex];
    if (!filter) return false;
    const field = objectConfig.fields[filter.field];
    if (!field) throw new ReportInputError(`Unknown report field: ${filter.field}`);
    return matchesFilter(record, field, filter.operator, filter.value, timeZone);
  }
  const matches = tree.conditions.map((condition) => matchesFilterTree(record, condition, filters, objectConfig, timeZone));
  return tree.type === "OR" ? matches.some(Boolean) : matches.every(Boolean);
}

function calculateAggregate(
  records: any[],
  aggregate: ReportAggregate,
  objectConfig: { fields: Record<string, ReportField> },
): number {
  if (aggregate.function === "count") {
    return records.length;
  }

  if (aggregate.function === "uniqueCount") {
    if (!aggregate.field) return 0;
    const field = objectConfig.fields[aggregate.field];
    if (!field) throw new Error(`Unknown aggregate field: ${aggregate.field}`);
    return new Set(records.map((record) => JSON.stringify(readFieldValue(record, field))).filter((value) => value !== undefined && value !== "null")).size;
  }

  if (!aggregate.field) {
    return 0;
  }

  const field = objectConfig.fields[aggregate.field];

  if (!field) {
    throw new ReportInputError(`Unknown aggregate field: ${aggregate.field}`);
  }

  if (field.type !== "number") {
    throw new ReportInputError(
      `Aggregate field must be numeric: ${aggregate.field}`,
    );
  }

  const values = records
    .map((record) => Number(readFieldValue(record, field)))
    .filter(Number.isFinite);

  if (values.length === 0) {
    return 0;
  }

  switch (aggregate.function) {
    case "sum":
      return values.reduce((total, value) => total + value, 0);

    case "avg":
      return (
        values.reduce((total, value) => total + value, 0) /
        values.length
      );

    case "min":
      return Math.min(...values);

    case "max":
      return Math.max(...values);

    default:
      return 0;
  }
}

function getAggregateLabel(
  aggregate: ReportAggregate,
  objectConfig: { fields: Record<string, ReportField> },
) {
  if (aggregate.label) {
    return aggregate.label;
  }

  if (aggregate.function === "count") {
    return "Record Count";
  }

  const field = aggregate.field
    ? objectConfig.fields[aggregate.field]
    : undefined;

  const fieldLabel = field?.label || aggregate.field || "Value";
  const functionLabel =
    aggregate.function.charAt(0).toUpperCase() +
    aggregate.function.slice(1);

  return `${functionLabel} ${fieldLabel}`;
}

function calculateAggregates(
  records: any[],
  aggregates: ReportAggregate[],
  objectConfig: { fields: Record<string, ReportField> },
) {
  const summary: Record<string, number> = {};

  for (const aggregate of aggregates) {
    summary[getAggregateLabel(aggregate, objectConfig)] = calculateAggregate(
      records,
      aggregate,
      objectConfig,
    );
  }

  return summary;
}

export function buildRows(
  records: any[],
  columns: string[],
  objectConfig: { fields: Record<string, ReportField> },
) {
  return records.map((record) => {
    const row: Record<string, unknown> = { __recordId: record.id };

    for (const column of columns) {
      if (isVirtualReportColumn(column)) {
        row[column] = 1;
        continue;
      }

      const field = objectConfig.fields[column];

      if (!field) {
        throw new ReportInputError(`Unknown report column: ${column}`);
      }

      row[column] = readFieldValue(record, field);
    }

    return row;
  });
}

function groupValue(
  record: any,
  fieldNames: string[],
  objectConfig: { fields: Record<string, ReportField> },
  groupOptions: Record<string, { dateBucket?: string }> = {},
  timeZone = DEFAULT_CRM_TIMEZONE,
) {
  const values: Record<string, string> = {};

  for (const fieldName of fieldNames) {
    const field = objectConfig.fields[fieldName];

    if (!field) {
      throw new ReportInputError(`Unknown group field: ${fieldName}`);
    }

    const raw = readFieldValue(record, field);
    if (raw == null || raw === "") {
      values[fieldName] = "(Blank)";
      continue;
    }
    if (field.type === "date") {
      const date = new Date(String(raw));
      if (!Number.isNaN(date.getTime())) {
        const bucket = groupOptions[fieldName]?.dateBucket || "day";
        const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
          timeZone,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).formatToParts(date).map((part) => [part.type, part.value]));
        const year = Number(parts.year);
        const month = Number(parts.month) - 1;
        const day = Number(parts.day);
        if (bucket === "year") values[fieldName] = String(year);
        else if (bucket === "quarter") values[fieldName] = `Q${Math.floor(month / 3) + 1} ${year}`;
        else if (bucket === "month") values[fieldName] = new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone }).format(date);
        else if (bucket === "week") {
          const start = new Date(Date.UTC(year, month, day));
          start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
          values[fieldName] = `Week of ${start.toISOString().slice(0, 10)}`;
        } else values[fieldName] = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
        continue;
      }
    }
    const displayValue = typeof raw === "object"
      ? (raw as Record<string, unknown>).name || (raw as Record<string, unknown>).label || (raw as Record<string, unknown>).fullName || (raw as Record<string, unknown>).displayName
      : raw;
    values[fieldName] = displayValue == null || displayValue === "" ? "(Blank)" : String(displayValue);
  }

  return values;
}

function groupKey(groupValues: Record<string, string>, fields: string[]) {
  return fields
    .map((field) => `${field}=${groupValues[field]}`)
    .join("||");
}

function displayGroupKey(groupValues: Record<string, string>, fields: string[]) {
  return fields.map((field) => groupValues[field]).join(" / ");
}

export function canAccessReportForUser(
  report: { createdBy?: string | null; isShared?: boolean | null; tenantId?: string | null },
  user: { id: string; tenantId: string; isSuperAdmin?: boolean },
  permissions: string[] = [],
) {
  if (user.isSuperAdmin) {
    return true;
  }

  if (report.tenantId && report.tenantId !== user.tenantId) {
    return false;
  }

  if (!permissions.includes('REPORT_VIEW') && !permissions.includes('REPORT_READ')) {
    return false;
  }

  return report.createdBy === user.id || Boolean(report.isShared);
}

export function canAccessDashboardForUser(
  dashboard: { createdBy?: string | null; isDefault?: boolean | null; visibility?: string | null; tenantId?: string | null },
  user: { id: string; tenantId: string; isSuperAdmin?: boolean },
  permissions: string[] = [],
) {
  if (user.isSuperAdmin) {
    return true;
  }

  if (dashboard.tenantId && dashboard.tenantId !== user.tenantId) {
    return false;
  }

  if (!permissions.includes('DASHBOARD_READ')) {
    return false;
  }

  return dashboard.createdBy === user.id ||
    Boolean(dashboard.isDefault) ||
    dashboard.visibility === 'SHARED' ||
    dashboard.visibility === 'PUBLIC';
}

export function canViewDashboardByProfile(profileId: string | undefined, sharedProfileIds: string[]) {
  return Boolean(profileId && sharedProfileIds.includes(profileId));
}

export function canViewDashboardFromProfileHomepage(
  dashboardId: string,
  homepageLayouts: unknown[],
) {
  const widgetId = `dashboard-${dashboardId}`;
  return homepageLayouts.some(
    (layout) =>
      Array.isArray(layout) &&
      layout.some(
        (item) =>
          item === widgetId ||
          (typeof item === 'object' &&
            item !== null &&
            'id' in item &&
            item.id === widgetId),
      ),
  );
}

export function canViewEmbeddedDashboardReport(
  reportId: string,
  dashboardLayout: unknown,
  reportTenantId: string,
  dashboardTenantId: string,
  userTenantId: string,
  permissions: string[],
) {
  if (
    reportTenantId !== userTenantId ||
    dashboardTenantId !== userTenantId ||
    (!permissions.includes('REPORT_VIEW') && !permissions.includes('REPORT_READ'))
  ) {
    return false;
  }

  if (!Array.isArray(dashboardLayout)) return false;
  return dashboardLayout.some((widget) => {
    if (typeof widget !== 'object' || widget === null) return false;
    const config =
      'config' in widget && typeof widget.config === 'object' && widget.config !== null
        ? widget.config
        : null;
    return (
      ('reportId' in widget && widget.reportId === reportId) ||
      (config !== null && 'reportId' in config && config.reportId === reportId)
    );
  });
}

export function canAccessReportFolderForUser(
  folder: { createdBy?: string | null; isShared?: boolean | null; tenantId?: string | null },
  user: { id: string; tenantId: string; isSuperAdmin?: boolean },
  permissions: string[] = [],
) {
  if (user.isSuperAdmin) {
    return true;
  }

  if (folder.tenantId && folder.tenantId !== user.tenantId) {
    return false;
  }

  if (!permissions.includes('REPORT_VIEW') && !permissions.includes('REPORT_READ')) {
    return false;
  }

  return folder.createdBy === user.id || Boolean(folder.isShared);
}

export async function runReport(input: RunReportInput) {
  const timeZone = await getTenantTimezone(input.tenantId);

  const rowGroups = input.rowGroups?.length
    ? [...input.rowGroups]
    : input.groupBy
      ? [input.groupBy]
      : [];

  const columnGroups = input.columnGroups?.length
    ? [...input.columnGroups]
    : input.groupColumn
      ? [input.groupColumn]
      : [];
  const groupOptions = input.groupOptions || {};
  for (const field of [...rowGroups, ...columnGroups]) {
    const bucket = groupOptions[field]?.dateBucket;
    if (bucket && !dateGroupBuckets.has(bucket)) throw new ReportInputError(`Invalid date grouping bucket: ${bucket}`);
  }

  const configuredObject = Object.entries(REPORT_OBJECTS).find(
    ([name, object]) =>
      name.toLowerCase() === input.objectName.toLowerCase() &&
      Boolean((prisma as any)[object.model]?.findMany),
  );
  let objectConfig: ReportObjectConfig | undefined = configuredObject
    ? { ...configuredObject[1], fields: { ...configuredObject[1].fields } }
    : undefined;
  let dynamicRecords: any[] | null = null;
  let linkedApproval = false;

  if (!objectConfig) {
    const storedObject = reportObjectFromPrismaModel(input.objectName);
    if (storedObject) objectConfig = storedObject;
  }

  if (!objectConfig) {
    const definition = await prisma.objectDefinition.findFirst({
      where: {
        tenantId: input.tenantId,
        name: {
          equals: input.objectName,
          mode: "insensitive",
        },
        isActive: true,
      },
      include: {
        fields: {
          where: {
            isActive: true,
            visible: true,
          },
          orderBy: {
            displayOrder: "asc",
          },
        },
      },
    });

    if (!definition) {
      throw new ReportInputError(
        `Unsupported report object: ${input.objectName}`,
      );
    }
    const source = getApprovalDataSource(definition.approvalDataSource);
    linkedApproval = Boolean(source);
    const approvalAccess = source
      ? await getApprovalObjectAccess(input.user, input.tenantId, definition, source)
      : null;
    if (source && !approvalAccess) {
      throw Object.assign(new Error("Insufficient permission to access approval records"), { status: 403 });
    }
    if (source && input.crossFilter) {
      throw new ReportInputError("Cross filters are not supported for linked approval objects");
    }
    const systemPaths: Record<string, string> = {
      record_number: "recordNumber", owner: "ownerId", created_by: "createdBy",
      created_at: "createdAt", updated_at: "updatedAt", is_active: "isActive",
    };

    const dynamicConfig: DynamicObjectConfig = {
      label: definition.pluralLabel || definition.label,
      model: "customRecord",
      fields: Object.fromEntries(
        definition.fields.filter((field) => !approvalAccess?.hiddenFields.has(field.name)).map((field) => [
          field.name,
          {
            label: field.label,
            path: source ? systemPaths[field.name] || field.name : field.name,
            type:
              ["number", "currency", "decimal"].includes(field.fieldType)
                ? "number"
                : ["date", "dateTime"].includes(field.fieldType)
                  ? "date"
                  : field.fieldType === "picklist"
                    ? "enum"
                    : "string",
          } satisfies ReportField,
        ]),
      ),
    };
    if (!approvalAccess?.hiddenFields.has("owner") && !approvalAccess?.hiddenFields.has("ownerId")) {
      dynamicConfig.fields.ownerId = { label: "Owner", path: "ownerId", type: "string" };
    }

    objectConfig = dynamicConfig;

    const dynamicScope = await getReportRecordAccessClause(
      input.user,
      input.objectName,
      input.showMe || "all",
      input.showMe === "team" ? await getRoleHierarchyUserIds(input.user.tenantId, input.user.id) : undefined,
      true,
    );
    const customRecords = source && approvalAccess
      ? await getAllApprovalObjectRecords(input.tenantId, source, approvalAccess.ownerIds)
      : await prisma.customRecord.findMany({
          where: {
            tenantId: input.tenantId,
            objectId: definition.id,
            isActive: true,
            ...(dynamicScope ? dynamicScope : {}),
          },
        });

    dynamicRecords = customRecords.map((record) => ({
      ...(record.data as Record<string, unknown>),
      id: record.id,
      ownerId: record.ownerId,
      recordNumber: record.recordNumber,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      ...("createdBy" in record ? { createdBy: record.createdBy, isActive: record.isActive } : {}),
    }));
  } else {
    const definition = await prisma.objectDefinition.findFirst({
      where: {
        tenantId: input.tenantId,
        name: { equals: input.objectName, mode: "insensitive" },
        isActive: true,
      },
      include: {
        fields: {
          where: { isActive: true, visible: true },
          orderBy: { displayOrder: "asc" },
        },
      },
    });

    for (const field of definition?.fields || []) {
      if (objectConfig.fields[field.name]) continue;
      const fieldType = field.fieldType.toLowerCase();
      objectConfig.fields[field.name] = {
        label: field.label,
        path: `customFields.${field.name}`,
        type: ["number", "integer", "decimal", "currency", "percentage"].includes(fieldType)
          ? "number"
          : ["date", "datetime", "datetimelocal"].includes(fieldType)
            ? "date"
            : fieldType === "picklist" || fieldType === "boolean"
              ? "enum"
              : "string",
      };
    }
  }

  validateReportRequest(input, objectConfig);
  const delegate = (prisma as any)[objectConfig.model];

  if (!delegate && !dynamicRecords) {
    throw new Error(`Prisma model not found: ${objectConfig.model}`);
  }

  if (!input.columns?.length) {
    throw new ReportInputError("At least one report column is required");
  }

  const select: Record<string, any> = { id: true };

  for (const column of input.columns) {
    if (isVirtualReportColumn(column)) continue;
    const field = objectConfig.fields[column];
    if (!field) {
      throw new ReportInputError(`Unknown report column: ${column}`);
    }
    addFieldSelect(select, field);
  }

  for (const fieldName of rowGroups) {
    const field = objectConfig.fields[fieldName];
    if (!field) {
      throw new ReportInputError(`Unknown row group field: ${fieldName}`);
    }
    addFieldSelect(select, field);
  }

  for (const fieldName of columnGroups) {
    const field = objectConfig.fields[fieldName];
    if (!field) {
      throw new ReportInputError(`Unknown column group field: ${fieldName}`);
    }
    addFieldSelect(select, field);
  }

  if (input.sortBy) {
    const sortField = objectConfig.fields[input.sortBy];
    if (!sortField) {
      throw new ReportInputError(`Unknown sort field: ${input.sortBy}`);
    }
    addFieldSelect(select, sortField);
  }

  const aggregates =
    input.aggregates?.length
      ? input.aggregates
      : [{ function: "count" as const }];

  for (const aggregate of aggregates) {
    if (aggregate.function === "count" || !aggregate.field) {
      continue;
    }

    const aggregateField = objectConfig.fields[aggregate.field];
    if (!aggregateField) {
      throw new ReportInputError(
        `Unknown aggregate field: ${aggregate.field}`,
      );
    }

    addFieldSelect(select, aggregateField);
  }

  const teamUserIds = input.showMe === "team"
    ? await getRoleHierarchyUserIds(input.user.tenantId, input.user.id)
    : undefined;
  const recordAccessWhere = await getReportRecordAccessClause(
    input.user,
    input.objectName,
    input.showMe,
    teamUserIds,
    Boolean(objectConfig.fields.ownerId) || linkedApproval,
  );

  // Records are processed in chunks so a report over lakhs of rows never holds them all in memory.
  // Totals, groups, summaries and pivots are exact over ALL matching records; only the top `limit`
  // detail rows (by the report's sort) are kept.
  const reportWhere = dynamicRecords
    ? undefined
    : applyCrossFilter(
        buildWhere(
          objectConfig,
          input.tenantId,
          input.filters || [],
          input.filterLogic || "AND",
          input.filterTree,
          input.showMe || "all",
          input.userId,
          timeZone,
          recordAccessWhere,
          teamUserIds,
        ),
        input.objectName,
        input.crossFilter,
      );

  const sortRules = input.sortRules?.length
    ? input.sortRules
    : input.sortBy ? [{ field: input.sortBy, order: input.sortOrder || "desc" }] : [];
  for (const rule of sortRules) {
    if (!objectConfig.fields[rule.field]) throw new ReportInputError(`Unknown sort field: ${rule.field}`);
  }
  // Export columns: grouping fields first (like a Salesforce "Details Only" export), then the report columns.
  const exportColumns = [
    ...[...rowGroups, ...columnGroups].filter((field) => !input.columns.includes(field)),
    ...input.columns,
  ];
  let streamedRows = 0;
  const compareRecords = sortRules.length
    ? (a: any, b: any) => {
        for (const rule of sortRules) {
          const field = objectConfig!.fields[rule.field];
          const aRaw = readFieldValue(a, field);
          const bRaw = readFieldValue(b, field);
          const aValue = aRaw instanceof Date ? aRaw.getTime() : aRaw;
          const bValue = bRaw instanceof Date ? bRaw.getTime() : bRaw;
          if (aValue == null && bValue == null) continue;
          if (aValue == null) return 1;
          if (bValue == null) return -1;
          const comparison = aValue === bValue ? 0 : (aValue as any) > (bValue as any) ? 1 : -1;
          if (comparison !== 0) return rule.order === "asc" ? comparison : -comparison;
        }
        return 0;
      }
    : null;

  // Same validation calculateAggregate applies.
  for (const aggregate of aggregates) {
    if (aggregate.function === "count" || aggregate.function === "uniqueCount" || !aggregate.field) continue;
    const field = objectConfig.fields[aggregate.field];
    if (!field) throw new ReportInputError(`Unknown aggregate field: ${aggregate.field}`);
    if (field.type !== "number") throw new ReportInputError(`Aggregate field must be numeric: ${aggregate.field}`);
  }

  type AggState = { count: number; sum: number; n: number; min: number; max: number; unique?: Set<string> };
  const newAggStates = (list: ReportAggregate[]): AggState[] =>
    list.map((aggregate) => ({
      count: 0, sum: 0, n: 0, min: Infinity, max: -Infinity,
      unique: aggregate.function === "uniqueCount" ? new Set<string>() : undefined,
    }));
  const addToAggStates = (list: ReportAggregate[], states: AggState[], record: any) => {
    for (let index = 0; index < list.length; index += 1) {
      const aggregate = list[index];
      const state = states[index];
      state.count += 1;
      if (aggregate.function === "count" || !aggregate.field) continue;
      const field = objectConfig!.fields[aggregate.field];
      if (!field) continue;
      if (aggregate.function === "uniqueCount") {
        const key = JSON.stringify(readFieldValue(record, field));
        if (key !== undefined && key !== "null") state.unique!.add(key);
        continue;
      }
      const value = Number(readFieldValue(record, field));
      if (!Number.isFinite(value)) continue;
      state.n += 1;
      state.sum += value;
      if (value < state.min) state.min = value;
      if (value > state.max) state.max = value;
    }
  };
  const finalizeAgg = (aggregate: ReportAggregate, state: AggState): number => {
    if (aggregate.function === "count") return state.count;
    if (aggregate.function === "uniqueCount") return aggregate.field ? state.unique!.size : 0;
    if (!aggregate.field || state.n === 0) return 0;
    switch (aggregate.function) {
      case "sum": return state.sum;
      case "avg": return state.sum / state.n;
      case "min": return state.min;
      case "max": return state.max;
      default: return 0;
    }
  };
  const finalizeSummary = (list: ReportAggregate[], states: AggState[]) => {
    const result: Record<string, number> = {};
    list.forEach((aggregate, index) => {
      result[getAggregateLabel(aggregate, objectConfig!)] = finalizeAgg(aggregate, states[index]);
    });
    return result;
  };

  const limit =
    typeof input.limit === "number" && input.limit > 0
      ? Math.floor(input.limit)
      : 1000;

  type GroupState = { groupValues: Record<string, string>; count: number; aggs: AggState[]; best: any; order: number; top: any[] };
  const firstAggregate: ReportAggregate = aggregates[0] || { function: "count" as const };
  const groupDetailLimit = Math.min(limit, REPORT_GROUP_DETAIL_ROWS);
  const summaryStates = newAggStates(aggregates);
  const rowGroupStates = new Map<string, GroupState>();
  const columnGroupStates = new Map<string, GroupState>();
  const pivotCells = new Map<string, Map<string, AggState[]>>();
  let totalRows = 0;
  let previewTotalRows: number | undefined;
  let topRecords: any[] = [];

  const trackGroup = (map: Map<string, GroupState>, key: string, values: Record<string, string>, record: any, withAggs: boolean) => {
    let state = map.get(key);
    if (!state) {
      state = { groupValues: values, count: 0, aggs: withAggs ? newAggStates(aggregates) : [], best: record, order: map.size, top: [] };
      map.set(key, state);
    } else if (compareRecords && compareRecords(record, state.best) < 0) {
      state.best = record;
    }
    state.count += 1;
    if (withAggs) {
      addToAggStates(aggregates, state.aggs, record);
      // Keep this group's own first rows (by the report sort) so it is never shown empty.
      if (!compareRecords) {
        if (state.top.length < groupDetailLimit) state.top.push(record);
      } else {
        state.top.push(record);
        if (state.top.length >= groupDetailLimit * 4) {
          state.top.sort(compareRecords);
          state.top.length = groupDetailLimit;
        }
      }
    }
  };

  const processChunk = (chunk: any[]) => {
    for (const record of chunk) {
      totalRows += 1;
      addToAggStates(aggregates, summaryStates, record);
      let rowKey: string | undefined;
      if (rowGroups.length > 0) {
        const values = groupValue(record, rowGroups, objectConfig!, groupOptions, timeZone);
        rowKey = groupKey(values, rowGroups);
        trackGroup(rowGroupStates, rowKey, values, record, true);
      }
      if (columnGroups.length > 0) {
        const values = groupValue(record, columnGroups, objectConfig!, groupOptions, timeZone);
        const columnKey = groupKey(values, columnGroups);
        trackGroup(columnGroupStates, columnKey, values, record, false);
        if (rowKey !== undefined) {
          let cells = pivotCells.get(rowKey);
          if (!cells) { cells = new Map(); pivotCells.set(rowKey, cells); }
          let cell = cells.get(columnKey);
          if (!cell) { cell = newAggStates([firstAggregate]); cells.set(columnKey, cell); }
          addToAggStates([firstAggregate], cell, record);
        }
      }
    }
    if (!compareRecords) {
      if (topRecords.length < limit) topRecords.push(...chunk.slice(0, limit - topRecords.length));
    } else {
      topRecords = topRecords.concat(chunk);
      topRecords.sort(compareRecords);
      if (topRecords.length > limit) topRecords.length = limit;
    }
  };

  if (dynamicRecords) {
    const filteredDynamic = dynamicRecords.filter((record: any) => {
      if (
        input.showMe === "team" &&
        (objectConfig!.fields.ownerId || linkedApproval) &&
        !teamUserIds?.includes(String(record.ownerId))
      ) {
        return false;
      }
      const ownerRule = recordAccessWhere?.ownerId;
      const allowedOwnerIds = typeof ownerRule === "string"
        ? [ownerRule]
        : ownerRule && typeof ownerRule === "object" && "in" in ownerRule && Array.isArray(ownerRule.in)
          ? ownerRule.in
          : null;
      if (
        allowedOwnerIds &&
        !allowedOwnerIds.includes(String(record.ownerId))
      ) {
        return false;
      }
      const filters = input.filters || [];

      if (filters.length === 0) {
        return true;
      }

      if (input.filterTree) return matchesFilterTree(record, input.filterTree, filters, objectConfig!, timeZone);

      const matches = filters.map((filter) => {
        const field = objectConfig!.fields[filter.field];

        if (!field) {
          throw new ReportInputError(`Unknown report field: ${filter.field}`);
        }

        return matchesFilter(
          record,
          field,
          filter.operator,
          filter.value,
          timeZone,
        );
      });

      return input.filterLogic === "OR"
        ? matches.some(Boolean)
        : matches.every(Boolean);
    });
    if (input.streamRows) {
      if (compareRecords) filteredDynamic.sort(compareRecords);
      for (let start = 0; start < filteredDynamic.length; start += REPORT_FETCH_CHUNK) {
        await input.streamRows(buildRows(filteredDynamic.slice(start, start + REPORT_FETCH_CHUNK), exportColumns, objectConfig), exportColumns);
      }
      streamedRows = filteredDynamic.length;
    } else {
      processChunk(filteredDynamic);
    }
  } else if (input.streamRows) {
    // Database sort when every sort field is a plain column; the record id keeps the order stable.
    const plainSort = sortRules.length > 0 && sortRules.every((rule) => isPlainColumn(objectConfig!.model, objectConfig!.fields[rule.field]));
    const exportOrderBy = [
      ...(plainSort ? sortRules.map((rule) => ({ [objectConfig!.fields[rule.field].path]: rule.order })) : []),
      { id: "asc" },
    ];
    let cursor: unknown;
    for (;;) {
      const chunk: any[] = await delegate.findMany({
        where: reportWhere,
        select,
        orderBy: exportOrderBy,
        take: REPORT_FETCH_CHUNK,
        ...(cursor === undefined ? {} : { cursor: { id: cursor }, skip: 1 }),
      });
      if (chunk.length === 0) break;
      await input.streamRows(buildRows(chunk, exportColumns, objectConfig), exportColumns);
      streamedRows += chunk.length;
      cursor = chunk[chunk.length - 1].id;
      if (chunk.length < REPORT_FETCH_CHUNK) break;
    }
  } else {
    const previewOnly = Boolean(input.preview);
    const fetchSize = previewOnly ? limit : REPORT_FETCH_CHUNK;
    let lastId: unknown;
    for (;;) {
      const chunk: any[] = await delegate.findMany({
        where: lastId === undefined ? reportWhere : { AND: [reportWhere, { id: { gt: lastId } }] },
        select,
        orderBy: { id: previewOnly ? "desc" : "asc" },
        take: fetchSize,
      });
      if (chunk.length === 0) break;
      processChunk(chunk);
      lastId = chunk[chunk.length - 1].id;
      if (previewOnly || chunk.length < fetchSize) break;
    }
    if (previewOnly && totalRows >= fetchSize) {
      // Real total so the builder can say "previewing a limited number of records".
      previewTotalRows = await delegate.count({ where: reportWhere });
    }
  }

  const orderedGroups = (map: Map<string, GroupState>) => {
    const entries = [...map.entries()];
    if (compareRecords) entries.sort((a, b) => compareRecords(a[1].best, b[1].best) || a[1].order - b[1].order);
    return entries;
  };

  const summary = finalizeSummary(aggregates, summaryStates);
  const limitedRecords = topRecords;
  const rows = buildRows(
    limitedRecords,
    input.columns,
    objectConfig,
  );

  let groups: ResultGroup[] | undefined;
  let groupedDetailRows: GroupedDetailRow[] | undefined;
  const orderedRowGroups = rowGroups.length > 0 ? orderedGroups(rowGroupStates) : [];

  if (rowGroups.length > 0) {
    const previewRecordsByGroup = new Map<string, any[]>();
    // Detail records for groups: the overall top rows plus each group's own first rows.
    const shownIds = new Set(limitedRecords.map((record: any) => record.id));
    const groupExtras: any[] = [];
    for (const [, state] of orderedRowGroups) {
      if (compareRecords) state.top.sort(compareRecords);
      for (const record of state.top.slice(0, groupDetailLimit)) {
        if (!shownIds.has(record.id)) {
          shownIds.add(record.id);
          groupExtras.push(record);
        }
      }
    }
    const groupDetailRecords = groupExtras.length
      ? (compareRecords ? [...limitedRecords, ...groupExtras].sort(compareRecords) : [...limitedRecords, ...groupExtras])
      : limitedRecords;

    for (const record of groupDetailRecords) {
      const values = groupValue(record, rowGroups, objectConfig, groupOptions, timeZone);
      const key = groupKey(values, rowGroups);
      const list = previewRecordsByGroup.get(key) || [];
      list.push(record);
      previewRecordsByGroup.set(key, list);
    }

    groups = orderedRowGroups.map(([key, value]) => ({
      key,
      groupValues: value.groupValues,
      count: value.count,
      summary: finalizeSummary(aggregates, value.aggs),
      rows: buildRows(
        previewRecordsByGroup.get(key) || [],
        input.columns,
        objectConfig!,
      ),
    }));

    groupedDetailRows = groupDetailRecords.map((record: any) => {
      const values = groupValue(record, rowGroups, objectConfig!, groupOptions, timeZone);
      const key = groupKey(values, rowGroups);
      const counts: Record<string, number> = {};
      const totalCount = rowGroupStates.get(key)?.count || 0;

      for (const field of rowGroups) {
        counts[field] = totalCount;
      }

      const normalValues = buildRows(
        [record],
        input.columns,
        objectConfig!,
      )[0] || {};

      return {
        groupValues: values,
        groupCounts: counts,
        values: normalValues,
      };
    });
  }

  let columnGroupResults:
    | { group: string; groupValues: Record<string, string>; count: number }[]
    | undefined;

  let pivot:
    | {
        rowGroups: string[];
        columnGroups: string[];
        aggregateLabel: string;
        columns: string[];
        columnValues: Record<string, Record<string, string>>;
        rows: PivotRow[];
      }
    | undefined;

  if (columnGroups.length > 0) {
    const orderedColumns = orderedGroups(columnGroupStates);

    columnGroupResults = orderedColumns.map(([, value]) => ({
      group: displayGroupKey(value.groupValues, columnGroups),
      groupValues: value.groupValues,
      count: value.count,
    }));

    if (rowGroups.length > 0) {
      const pivotColumns = orderedColumns.map(([key, value]) => ({
        key,
        label: displayGroupKey(value.groupValues, columnGroups),
      }));

      pivot = {
        rowGroups,
        columnGroups,
        aggregateLabel: getAggregateLabel(
          firstAggregate,
          objectConfig,
        ),
        columns: pivotColumns.map((item) => item.label),
        columnValues: Object.fromEntries(
          pivotColumns.map((item) => [item.label, columnGroupStates.get(item.key)!.groupValues]),
        ),
        rows: orderedRowGroups.map(([rowKey, entry]) => ({
          group: displayGroupKey(entry.groupValues, rowGroups),
          groupValues: entry.groupValues,
          values: Object.fromEntries(
            pivotColumns.map((column: { key: string; label: string }) => [
              column.label,
              finalizeAgg(
                firstAggregate,
                pivotCells.get(rowKey)?.get(column.key)?.[0] ?? newAggStates([firstAggregate])[0],
              ),
            ]),
          ),
        })),
      };
    }
  }

  return {
    objectName: input.objectName,
    columns: input.streamRows ? exportColumns : input.columns,
    columnTypes: Object.fromEntries(
      [...new Set([...input.columns, ...rowGroups, ...columnGroups])]
        .map((field) => [field, isVirtualReportColumn(field) ? "number" : objectConfig.fields[field].type]),
    ),
    totalRows: input.streamRows ? streamedRows : previewTotalRows ?? totalRows,
    rows,
    groupedDetailRows,
    summary,
    groups,
    columnGroups: columnGroupResults,
    pivot,
  };
}

type ReportObjectConfig = {
  label: string;
  category?: string;
  model: string;
  fields: Record<string, ReportField>;
};
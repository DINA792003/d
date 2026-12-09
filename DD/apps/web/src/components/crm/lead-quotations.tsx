"use client";

import * as React from "react";
import Link from "next/link";
import { Building2, Check, CreditCard, Download, Eye, FileText, Loader2, MapPinned, Plus, Printer, UserRound } from "lucide-react";
import {
  calculateQuotationPricing,
  calculateVillaQuotationPricing,
  INDIAN_STATES,
  ORGANIZATION_TYPES,
  PAN_PATTERN,
  quotationDueLabel,
  quotationPropertyFields,
  quotationScheduleBreakdown,
  villaPaymentSchedule,
  type VillaUnitValues,
} from "@dct-crm/shared";
import { bookingApi, quotationApi, projectApi, projectLayoutQuotationApi, paymentPlanApi } from "@/lib/api";
import { readBookingFormDraft, removeBookingFormDraft, saveBookingFormDraft } from "@/lib/booking-form-draft";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { PdfDocumentPreview, type PdfPreviewDocument } from "@/components/crm/pdf-document-preview";
import { projectUnitStatusAppearance, projectUnitStatusColor, projectUnitStatusLabel } from "@/lib/project-land-layout";
import { formatQuoteFloor, quoteDrillStep, type QuoteDrillSelection, type QuoteUnitFacets } from "@dct-crm/shared";
import { ConfigurationPicker, FloorPicker, PropertyTypePicker, QuoteDrillSkeleton, TowerPicker, UnitSummaryBar } from "@/components/crm/quote-unit-drilldown";
import { normalizeBlueLayoutImage } from "@/lib/quotation-layout-background";
import { QuotationLayoutDrawing, QuotationLayoutPdf, type QuotationLayoutShape, type QuotationLayoutStatusSummary, type QuotationLayoutUnit } from "@/components/crm/quotation-layout-drawing";
import { useToast } from "@/hooks/use-toast";
import { formatDate as formatTenantDate } from "@/lib/date-format";

interface CompletedVisit {
  id: string;
  siteVisitNumber?: string;
  completedAt?: string | null;
  scheduledAt?: string;
  projectId?: string | null;
}

interface QuotationLead {
  id: string;
  leadNumber?: string | null;
  firstName?: string;
  lastName: string;
  company: string;
  email?: string;
  phone?: string;
  mobile?: string;
  street?: string;
  city?: string;
  stateProvince?: string;
  postalCode?: string;
  country?: string;
  projectId?: string | null;
}

interface Project {
  id: string;
  name: string;
  address?: string | null;
  city?: string | null;
  totalUnits?: number | null;
}

interface Unit {
  id: string;
  number: string;
  type?: string | null;
  block?: string | null;
  floor?: number | null;
  area?: number | null;
  price?: number | null;
  status: string;
  gst?: number | null;
  plc?: string | null;
  customFields?: Record<string, unknown> | null;
  villaPricing?: VillaUnitValues;
}

const emptyDrill: QuoteDrillSelection = { propertyType: "", tower: "", floor: null, config: "" };

interface QuotationProjectLayout {
  id: string;
  name: string;
  originalFilename: string;
  mimeType: string;
  selectedPage: number;
  status: "DRAFT" | "PUBLISHED";
  isInteractive: boolean;
  shapes: QuotationLayoutShape[];
}

interface Installment {
  milestone: string;
  percentage: number;
  dueMonths?: number;
  dueDays?: number | null;
  dueText?: string | null;
  description?: string | null;
  amount?: number;
  amountBeforeGst?: number;
  gstAmount?: number;
  stageDue?: number;
  corpusFundAtHandover?: boolean;
  kind?: string;
}

interface PaymentPlan {
  name: string;
  installments: Installment[];
  bookingAdvanceAmount?: number | null;
  remainingAmount?: number;
  corpusFundGstApplicable?: boolean;
  calculationMode?: string;
  totalPaymentPlanAmount?: number;
}

interface ConfiguredPaymentPlan extends PaymentPlan {
  id: string;
  description?: string | null;
  isDefault?: boolean;
}

interface EditableInstallment {
  id: string;
  milestone: string;
  percentage: number;
  dueDays: number;
}

export interface Quotation {
  id: string;
  quotationNumber: string;
  status: string;
  customerName: string;
  customerPhone?: string | null;
  customerEmail?: string | null;
  customerAddress?: string | null;
  projectName: string;
  unitNumber: string;
  unitType?: string | null;
  area: number;
  corpusFundAmount?: number | null;
  pricePerSqFt: number;
  basePrice: number;
  plcAmount: number;
  discountAmount: number;
  gstPercent?: number;
  gstAmount?: number;
  villaType?: string | null;
  facing?: string | null;
  villaLandArea?: number | null;
  commonLandArea?: number | null;
  totalVillaLandArea?: number | null;
  landRate?: number | null;
  landDiscountPerSqFt?: number | null;
  originalLandCost?: number | null;
  landDiscountAmount?: number | null;
  finalLandRate?: number | null;
  finalLandCost?: number | null;
  villaBuildupArea?: number | null;
  commonBuildupArea?: number | null;
  totalVillaSaleableArea?: number | null;
  buildupRate?: number | null;
  buildupDiscountPerSqFt?: number | null;
  plcPerSqFt?: number | null;
  originalBuildupCost?: number | null;
  buildupDiscountAmount?: number | null;
  totalPlcAmount?: number | null;
  finalBuildupRate?: number | null;
  finalBuildupCost?: number | null;
  carpetArea?: number | null;
  originalVillaCost?: number | null;
  totalDiscountAmount?: number | null;
  finalVillaAmount?: number | null;
  totalPrice: number;
  paymentPlanName: string;
  paymentPlan: PaymentPlan;
  terms?: string | null;
  confirmedAt: string;
  createdBy?: { id: string; firstName: string; lastName: string };
  lead?: { id: string; leadNumber?: string | null; firstName?: string; lastName?: string };
  siteVisit?: { id: string; siteVisitNumber: string };
  booking?: { id: string; bookingNumber: string; status: string; profession?: { organizationType?: string | null } | null } | null;
  unit?: { id: string; number: string; type?: string | null; block?: string | null; floor?: number | null; area?: number | null } | null;
  project?: { id: string; name: string; address?: string | null; city?: string | null; state?: string | null } | null;
}

interface ApplicantForm {
  salutation: string;
  name: string;
  photoUrl: string;
  dateOfBirth: string;
  relationType: string;
  relationshipName: string;
  nationality: string;
  aadhaarNumber: string;
  panNumber: string;
  email: string;
  mobileNumber: string;
  alternateNumber: string;
  maritalStatus: string;
  state: string;
  district: string;
  correspondingAddress: string;
  permanentAddress: string;
  sameAddress: boolean;
}

type ApplicantTextField = Exclude<keyof ApplicantForm, "sameAddress">;

const ADDRESS_FIELDS = ["state", "district", "correspondingAddress", "permanentAddress"] as const;

function withSharedAddress(current: ApplicantForm, source: ApplicantForm, checked: boolean): ApplicantForm {
  if (!checked) {
    return {
      ...current,
      sameAddress: false,
      state: "",
      district: "",
      correspondingAddress: "",
      permanentAddress: "",
    };
  }
  return {
    ...current,
    sameAddress: true,
    state: source.state,
    district: source.district,
    correspondingAddress: source.correspondingAddress,
    permanentAddress: source.permanentAddress,
  };
}

function syncSharedAddress(current: ApplicantForm, source: ApplicantForm): ApplicantForm {
  if (!current.sameAddress) return current;
  const unchanged = ADDRESS_FIELDS.every((field) => current[field] === source[field]);
  if (unchanged) return current;
  return withSharedAddress(current, source, true);
}

const emptyApplicant: ApplicantForm = {
  salutation: "",
  name: "",
  photoUrl: "",
  dateOfBirth: "",
  relationType: "",
  relationshipName: "",
  nationality: "Indian",
  aadhaarNumber: "",
  panNumber: "",
  email: "",
  mobileNumber: "",
  alternateNumber: "",
  maritalStatus: "",
  state: "",
  district: "",
  correspondingAddress: "",
  permanentAddress: "",
  sameAddress: false,
};

interface BookingFormDraft {
  bookingAmount: string;
  firstApplicant: ApplicantForm;
  secondApplicant: ApplicantForm;
  extraApplicants: ApplicantForm[];
  profession: { organizationType: string; industry: string };
  referredBy: string;
}

const applicantStringFields: (keyof Omit<ApplicantForm, "sameAddress">)[] = [
  "salutation",
  "name",
  "photoUrl",
  "dateOfBirth",
  "relationType",
  "relationshipName",
  "nationality",
  "aadhaarNumber",
  "panNumber",
  "email",
  "mobileNumber",
  "alternateNumber",
  "maritalStatus",
  "state",
  "district",
  "correspondingAddress",
  "permanentAddress",
];

function isApplicantForm(value: unknown): value is ApplicantForm {
  return !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    applicantStringFields.every((field) => typeof (value as Record<string, unknown>)[field] === "string") &&
    typeof (value as Record<string, unknown>).sameAddress === "boolean";
}

function isBookingFormDraft(value: unknown): value is BookingFormDraft {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const draft = value as Record<string, unknown>;
  const profession = draft.profession;
  return typeof draft.bookingAmount === "string" &&
    isApplicantForm(draft.firstApplicant) &&
    isApplicantForm(draft.secondApplicant) &&
    Array.isArray(draft.extraApplicants) &&
    draft.extraApplicants.length <= 2 &&
    draft.extraApplicants.every(isApplicantForm) &&
    !!profession &&
    typeof profession === "object" &&
    !Array.isArray(profession) &&
    typeof (profession as Record<string, unknown>).organizationType === "string" &&
    typeof (profession as Record<string, unknown>).industry === "string" &&
    typeof draft.referredBy === "string";
}

function applicantHasUserData(applicant: ApplicantForm) {
  return applicant.nationality !== emptyApplicant.nationality || applicantStringFields
    .filter((field) => field !== "nationality")
    .some((field) => applicant[field].trim().length > 0);
}

function additionalApplicantPayload(applicant: ApplicantForm) {
  const fields = Object.fromEntries(
    applicantStringFields
      .filter((field) => applicant[field].trim().length > 0)
      .map((field) => [field, applicant[field].trim()]),
  );
  if (typeof fields.panNumber === "string") fields.panNumber = fields.panNumber.toUpperCase();
  return { ...fields, sameAddress: applicant.sameAddress };
}

const APPLICANT_FIELDS: { name: ApplicantTextField; label: string; type?: string; required?: boolean }[] = [
  { name: "name", label: "Full name", required: true },
  { name: "dateOfBirth", label: "Date of birth", type: "date", required: true },
  { name: "relationType", label: "Relation type" },
  { name: "relationshipName", label: "Relation name" },
  { name: "nationality", label: "Nationality", required: true },
  { name: "aadhaarNumber", label: "Aadhaar number", required: true },
  { name: "panNumber", label: "PAN number" },
  { name: "email", label: "Email", type: "email", required: true },
  { name: "mobileNumber", label: "Mobile number", type: "tel", required: true },
  { name: "alternateNumber", label: "Alternate number", type: "tel" },
  { name: "state", label: "State", required: true },
  { name: "district", label: "District" },
];

const salutationOptions = ["Mr.", "Mrs.", "Ms.", "Dr.", "Other"];

const CUSTOM_PLAN_VALUE = "__CUSTOM_PAYMENT_PLAN__";

const formatCurrency = (amount: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(amount);

const formatCurrencyWithPaise = (amount: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);

const formatDate = (value: string) =>
  formatTenantDate(value);

const locationLine = (parts: Array<string | null | undefined>) => {
  const seen = new Set<string>();
  const items: string[] = [];
  parts.forEach((part) => {
    part?.split(",").forEach((piece) => {
      const cleaned = piece.trim();
      const key = cleaned.toLowerCase();
      if (!cleaned || seen.has(key)) return;
      seen.add(key);
      items.push(cleaned);
    });
  });
  return items.join(", ");
};

const formatShare = (value: number) => {
  const rounded = Math.round(value * 100) / 100;
  return rounded.toFixed(2).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1");
};

const roundCurrency = (value: number) => Math.round(value * 100) / 100;

const readBookingAdvance = (value: unknown) => {
  if (value == null || value === "") return { amount: 0, invalid: false };
  const amount = typeof value === "number" ? value : typeof value === "string" ? Number(value.trim()) : Number.NaN;
  if (!Number.isFinite(amount) || amount < 0) return { amount: 0, invalid: true };
  return { amount: roundCurrency(amount), invalid: false };
};

const readCurrencyAmount = (value: unknown) => {
  if (value == null || (typeof value === "string" && value.trim() === "")) return { amount: null, invalid: false };
  const amount = typeof value === "number" ? value : typeof value === "string" ? Number(value.trim()) : Number.NaN;
  if (!Number.isFinite(amount)) return { amount: null, invalid: true };
  const roundedAmount = roundCurrency(amount);
  return Number.isFinite(roundedAmount)
    ? { amount: roundedAmount, invalid: false }
    : { amount: null, invalid: true };
};

const defaultCustomInstallments = (): EditableInstallment[] => [
  { id: "custom-installment-1", milestone: "On confirmation", percentage: 10, dueDays: 0 },
  { id: "custom-installment-2", milestone: "On registration", percentage: 90, dueDays: 30 },
];

export function LeadQuotations({
  lead,
  completedVisits,
  canCreate,
}: {
  lead: QuotationLead;
  completedVisits: CompletedVisit[];
  canCreate: boolean;
}) {
  const { toast } = useToast();
  const [quotations, setQuotations] = React.useState<Quotation[]>([]);
  const [projects, setProjects] = React.useState<Project[]>([]);
  const [units, setUnits] = React.useState<Unit[]>([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [projectsLoading, setProjectsLoading] = React.useState(true);
  const [projectsError, setProjectsError] = React.useState<string | null>(null);
  const [unitsLoading, setUnitsLoading] = React.useState(false);
  const [unitsError, setUnitsError] = React.useState<string | null>(null);
  const [unitsReloadKey, setUnitsReloadKey] = React.useState(0);
  const [layoutReloadKey, setLayoutReloadKey] = React.useState(0);
  const [projectLayout, setProjectLayout] = React.useState<QuotationProjectLayout | null>(null);
  const [layoutPendingMappingName, setLayoutPendingMappingName] = React.useState("");
  const [layoutPendingIsDraft, setLayoutPendingIsDraft] = React.useState(false);
  const [layoutLoading, setLayoutLoading] = React.useState(false);
  const [layoutError, setLayoutError] = React.useState<string | null>(null);
  const [layoutDrawingUrl, setLayoutDrawingUrl] = React.useState("");
  const [layoutPdfBytes, setLayoutPdfBytes] = React.useState<ArrayBuffer | null>(null);
  const quotationFormRef = React.useRef<HTMLFormElement>(null);
  const [isSaving, setIsSaving] = React.useState(false);
  const [builderOpen, setBuilderOpen] = React.useState(false);
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [pdfPreview, setPdfPreview] = React.useState<PdfPreviewDocument | null>(null);
  const [pdfAction, setPdfAction] = React.useState<string | null>(null);
  const [bookingQuotation, setBookingQuotation] = React.useState<Quotation | null>(null);
  const [bookingDialogOpen, setBookingDialogOpen] = React.useState(false);
  const [bookingSaving, setBookingSaving] = React.useState(false);
  const [bookingAmount, setBookingAmount] = React.useState("");
  const [firstApplicant, setFirstApplicant] = React.useState<ApplicantForm>(emptyApplicant);
  const [secondApplicant, setSecondApplicant] = React.useState<ApplicantForm>(emptyApplicant);
  const [extraApplicants, setExtraApplicants] = React.useState<ApplicantForm[]>([]);
  const [profession, setProfession] = React.useState({ organizationType: "", industry: "" });
  const [referredBy, setReferredBy] = React.useState("");
  const bookingDraftWarningShown = React.useRef(false);
  const [selectedVisitId, setSelectedVisitId] = React.useState(completedVisits[0]?.id || "");
  const [selectedProjectId, setSelectedProjectId] = React.useState(
    completedVisits[0]?.projectId || lead.projectId || "",
  );
  const [selectedUnitId, setSelectedUnitId] = React.useState("");
  const [unitFacets, setUnitFacets] = React.useState<QuoteUnitFacets | null>(null);
  const [facetsLoading, setFacetsLoading] = React.useState(false);
  const [drill, setDrill] = React.useState<QuoteDrillSelection>(emptyDrill);
  const [plotArea, setPlotArea] = React.useState<number | null>(null);
  const [pricePerSqFt, setPricePerSqFt] = React.useState("");
  const [plcPerSqFt, setPlcPerSqFt] = React.useState("0");
  const [discountPerSqFtInput, setDiscountPerSqFtInput] = React.useState("0");
  const [landDiscountPerSqFtInput, setLandDiscountPerSqFtInput] = React.useState("0");
  const [buildupDiscountPerSqFtInput, setBuildupDiscountPerSqFtInput] = React.useState("0");
  const [paymentPlanName, setPaymentPlanName] = React.useState("");
  const [configuredPlans, setConfiguredPlans] = React.useState<ConfiguredPaymentPlan[]>([]);
  const [plansLoading, setPlansLoading] = React.useState(false);
  const [plansError, setPlansError] = React.useState("");
  const [customPlanName, setCustomPlanName] = React.useState("Custom payment plan");
  const [customInstallments, setCustomInstallments] = React.useState<EditableInstallment[]>(defaultCustomInstallments);
  const customInstallmentCounter = React.useRef(2);
  const [terms, setTerms] = React.useState("");

  const selectedProject = projects.find((project) => project.id === selectedProjectId);
  const plotAreas = drill.propertyType === "Plot"
    ? [...new Set(units.map((unit) => Number(unit.area)).filter((area) => Number.isFinite(area) && area > 0))].sort((left, right) => left - right)
    : [];
  const visibleUnits = plotArea == null ? units : units.filter((unit) => Number(unit.area) === plotArea);
  const selectedUnit = visibleUnits.find((unit) => unit.id === selectedUnitId);
  const isVillaSelected = (selectedUnit?.type || "").trim().toLowerCase() === "villa";
  const villaUnit = isVillaSelected ? selectedUnit?.villaPricing : undefined;
  const unitStatusSummary = Array.from(visibleUnits.reduce((summary, unit) => {
    const label = projectUnitStatusLabel(unit.status);
    const current = summary.get(label);
    summary.set(label, {
      label,
      color: projectUnitStatusColor(unit.status),
      count: (current?.count || 0) + 1,
    });
    return summary;
  }, new Map<string, QuotationLayoutStatusSummary>()).values());
  const hasMappedProjectLayout = Boolean(
    !layoutError && projectLayout?.shapes.some((shape) => visibleUnits.some((unit) => unit.id === shape.unit.id)),
  );
  const milestoneKeys = customInstallments.map((installment) => installment.milestone.trim().toLowerCase());
  const customInstallmentErrors = customInstallments.map((installment) => {
    const errors: { milestone?: string; percentage?: string; dueDays?: string } = {};
    const name = installment.milestone.trim();
    if (!name) errors.milestone = "Milestone name is required.";
    else if (milestoneKeys.filter((key) => key === name.toLowerCase()).length > 1) errors.milestone = "Milestone name is already used.";
    if (!Number.isFinite(installment.percentage) || installment.percentage <= 0) errors.percentage = "Enter a percentage greater than 0.";
    else if (installment.percentage > 100) errors.percentage = "Percentage cannot exceed 100.";
    if (!Number.isInteger(installment.dueDays) || installment.dueDays < 0) errors.dueDays = "Enter a whole number of days, 0 or more.";
    else if (installment.dueDays > 3650) errors.dueDays = "Due days cannot exceed 3650.";
    return errors;
  });
  const customPlanTotal = customInstallments.reduce(
    (sum, installment) => sum + (Number.isFinite(installment.percentage) ? installment.percentage : 0),
    0,
  );
  const customPlanTotalExact = Math.round(customPlanTotal * 100) / 100 === 100;
  const customPlanTotalMessage = `Total installment percentage must equal 100%. Current total: ${formatShare(customPlanTotal)}%.`;
  const customPlanNameError = customPlanName.trim() ? "" : "Custom plan name is required.";
  const configuredPlan = configuredPlans.find((plan) => plan.name === paymentPlanName);
  const selectedPlan: PaymentPlan = paymentPlanName === CUSTOM_PLAN_VALUE
    ? {
        name: customPlanName.trim() || "Custom payment plan",
        installments: customInstallments.map(({ milestone, percentage, dueDays }) => ({
          milestone: milestone.trim(),
          percentage,
          dueDays,
        })),
      }
    : configuredPlan || { name: "", installments: [] };
  const paymentPlanValid = paymentPlanName === CUSTOM_PLAN_VALUE ? (
    !customPlanNameError &&
    customPlanName.trim().length <= 120 &&
    customInstallments.length > 0 &&
    customInstallments.length <= 12 &&
    customInstallmentErrors.every((errors) => !errors.milestone && !errors.percentage && !errors.dueDays) &&
    customPlanTotalExact
  ) : Boolean(configuredPlan && configuredPlan.installments.length > 0);
  const area = Number(villaUnit?.totalVillaSaleableArea ?? selectedUnit?.area ?? 0);
  const baseRate = Number(pricePerSqFt || 0);
  const plcRate = Number(plcPerSqFt || 0);
  const discountRate = Number(discountPerSqFtInput || 0);
  const standardPricing = calculateQuotationPricing({
    area,
    baseRate,
    plcPerSqFt: plcRate,
    discountPerSqFt: discountRate,
    gstPercent: selectedUnit?.gst ?? 0,
  });
  const villaQuotationPricing = villaUnit ? calculateVillaQuotationPricing({
    totalVillaLandArea: villaUnit.totalVillaLandArea,
    landRate: villaUnit.landRate,
    landDiscountPerSqFt: Number(landDiscountPerSqFtInput || 0),
    totalVillaSaleableArea: villaUnit.totalVillaSaleableArea,
    buildupRate: villaUnit.buildupRate,
    buildupDiscountPerSqFt: Number(buildupDiscountPerSqFtInput || 0),
    plcPerSqFt: plcRate,
    gstPercent: selectedUnit?.gst ?? 0,
  }) : null;
  const basePrice = villaQuotationPricing?.basePrice ?? standardPricing.basePrice;
  const plc = villaQuotationPricing?.plcAmount ?? standardPricing.plcAmount;
  const rateAfterPlc = villaQuotationPricing?.rateAfterPlc ?? standardPricing.rateAfterPlc;
  const originalTotalAmount = villaQuotationPricing?.originalTotalAmount ?? standardPricing.originalTotalAmount;
  const discount = villaQuotationPricing?.discountAmount ?? standardPricing.discountAmount;
  const finalRate = villaQuotationPricing?.finalRate ?? standardPricing.finalRate;
  const amountBeforeGst = villaQuotationPricing?.amountBeforeGst ?? standardPricing.amountBeforeGst;
  const gstPercent = villaQuotationPricing?.gstPercent ?? standardPricing.gstPercent;
  const gstAmount = villaQuotationPricing?.gstAmount ?? standardPricing.gstAmount;
  const totalPrice = villaQuotationPricing?.totalPrice ?? standardPricing.totalPrice;
  const parsedCorpusFundAmount = readCurrencyAmount(selectedUnit?.customFields?.Corpus_Fund_Amount__c);
  const corpusFundAmount = parsedCorpusFundAmount.amount;
  const corpusFundError = selectedUnit && (parsedCorpusFundAmount.invalid || (isVillaSelected && corpusFundAmount != null && corpusFundAmount < 0))
    ? "The selected unit has an invalid Corpus Fund Amount."
    : "";
  const usesPlanBookingAdvance = paymentPlanName !== CUSTOM_PLAN_VALUE && configuredPlan?.bookingAdvanceAmount != null;
  const parsedBookingAdvance = readBookingAdvance(selectedUnit?.customFields?.Booking_Advance__c);
  const planBookingAdvanceAmount = usesPlanBookingAdvance ? Number(configuredPlan?.bookingAdvanceAmount) : 0;
  const bookingAdvanceAmount = usesPlanBookingAdvance ? roundCurrency(planBookingAdvanceAmount) : parsedBookingAdvance.amount;
  const bookingAdvanceSourceLabel = usesPlanBookingAdvance ? "Payment Plan" : "Unit";
  const bookingAdvanceError = usesPlanBookingAdvance && (!Number.isFinite(planBookingAdvanceAmount) || planBookingAdvanceAmount < 0)
    ? "The selected payment plan has an invalid Booking Advance amount."
    : !usesPlanBookingAdvance && parsedBookingAdvance.invalid
      ? "The selected unit has an invalid Booking Advance amount."
    : bookingAdvanceAmount > roundCurrency(totalPrice)
      ? "Booking Advance cannot exceed the total quotation amount."
      : "";
  const corpusCharge = isVillaSelected ? corpusFundAmount ?? 0 : 0;
  const paymentPlanTotalAmount = roundCurrency(totalPrice + corpusCharge);
  const remainingAmount = roundCurrency(Math.max(0, paymentPlanTotalAmount - bookingAdvanceAmount));
  const remainingVillaBeforeGst = roundCurrency(Math.max(0, amountBeforeGst - bookingAdvanceAmount));
  const remainingAmountBeforeGst = totalPrice > 0
    ? roundCurrency((amountBeforeGst * remainingAmount) / totalPrice)
    : 0;
  const remainingGstAmount = roundCurrency(remainingAmount - remainingAmountBeforeGst);
  const hasValidLeadEmail = typeof lead.email === "string" &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lead.email.trim());
  const breakdownFor = (installments: Installment[], reconcile = true) => isVillaSelected
    ? villaPaymentSchedule(amountBeforeGst, gstAmount, gstPercent, bookingAdvanceAmount,
        installments.map((item) => Number.isFinite(item.percentage) ? item.percentage : 0), reconcile)
    : quotationScheduleBreakdown(remainingAmountBeforeGst, remainingGstAmount,
        installments.map((item) => Number.isFinite(item.percentage) ? item.percentage : 0), reconcile);
  const customBreakdown = breakdownFor(selectedPlan.installments, customPlanTotalExact);
  const configuredPlanBreakdown = configuredPlan
    ? breakdownFor(configuredPlan.installments)
    : [];
  const selectedPlanBreakdown = breakdownFor(selectedPlan.installments, paymentPlanName !== CUSTOM_PLAN_VALUE || customPlanTotalExact);
  const villaScheduleError = isVillaSelected && bookingAdvanceAmount > 0 && (selectedPlanBreakdown[0]?.amount ?? 0) < 0
    ? "Booking Advance cannot exceed the first milestone amount before GST."
    : "";
  const leadName = [lead.firstName, lead.lastName].filter(Boolean).join(" ") || lead.company;
  const customerAddress = [lead.street, lead.city, lead.stateProvince, lead.postalCode, lead.country]
    .filter(Boolean)
    .join(", ");

  const openBooking = React.useCallback((quotation: Quotation) => {
    setBookingQuotation(quotation);
    const savedDraft = readBookingFormDraft(lead.id, quotation.id, isBookingFormDraft);
    if (savedDraft) {
      setBookingAmount(savedDraft.bookingAmount);
      setFirstApplicant(savedDraft.firstApplicant);
      setSecondApplicant(savedDraft.secondApplicant);
      setExtraApplicants(savedDraft.extraApplicants);
      setProfession(savedDraft.profession);
      setReferredBy(savedDraft.referredBy);
      toast({ title: "Booking draft restored", description: "Your previously entered details are ready to continue." });
    } else {
      const savedBookingAdvance = quotation.paymentPlan?.bookingAdvanceAmount;
      setBookingAmount(String(savedBookingAdvance == null
        ? Math.round(quotation.totalPrice * (quotation.paymentPlan?.installments?.[0]?.percentage || 10) / 100)
        : savedBookingAdvance));
      setFirstApplicant({
        ...emptyApplicant,
        name: leadName,
        email: lead.email || "",
        mobileNumber: lead.mobile || lead.phone || "",
        state: (INDIAN_STATES as readonly string[]).includes(lead.stateProvince || "") ? lead.stateProvince || "" : "",
        correspondingAddress: customerAddress,
        permanentAddress: customerAddress,
      });
      setSecondApplicant(emptyApplicant);
      setExtraApplicants([]);
      setProfession({ organizationType: "", industry: "" });
      setReferredBy("");
    }
    bookingDraftWarningShown.current = false;
    setBookingDialogOpen(true);
  }, [customerAddress, lead.email, lead.id, lead.mobile, lead.phone, lead.stateProvince, leadName, toast]);

  const handleApplicantPhoto = (
    event: React.ChangeEvent<HTMLInputElement>,
    setApplicant: React.Dispatch<React.SetStateAction<ApplicantForm>>,
  ) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!["image/jpeg", "image/png"].includes(file.type) || file.size > 1_000_000) {
      toast({
        title: "Photo not supported",
        description: "Choose a JPG or PNG image smaller than 1 MB. These formats are included in the booking PDF.",
        variant: "destructive",
      });
      event.target.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const photo = reader.result;
      if (typeof photo === "string") {
        setApplicant((current) => ({ ...current, photoUrl: photo }));
      }
    };
    reader.onerror = () => toast({
      title: "Could not read photo",
      description: "Please choose the image again.",
      variant: "destructive",
    });
    reader.readAsDataURL(file);
  };

  const submitBooking = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!bookingQuotation || bookingSaving) return;
    const applicantProblems = (label: string, applicant: ApplicantForm) => {
      return [
        !applicant.salutation && `${label} salutation`,
        !applicant.name.trim() && `${label} name`,
        !applicant.dateOfBirth && `${label} date of birth`,
        !applicant.nationality.trim() && `${label} nationality`,
        !applicant.aadhaarNumber.trim() && `${label} Aadhaar number`,
        !PAN_PATTERN.test(applicant.panNumber.trim()) && `${label} PAN number|${applicant.panNumber.trim() ? "is invalid. Use 5 letters, 4 digits and 1 letter, e.g. ABCDE1234F." : "is required."}`,
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(applicant.email.trim()) && `${label} email`,
        applicant.mobileNumber.trim().length < 7 && `${label} mobile number`,
        !applicant.maritalStatus && `${label} marital status`,
        !(INDIAN_STATES as readonly string[]).includes(applicant.state) && `${label} state`,
        !applicant.permanentAddress.trim() && `${label} permanent address`,
      ].filter(Boolean);
    };
    const missingSelect = [
      ...applicantProblems("First applicant", firstApplicant),
      !(ORGANIZATION_TYPES as readonly string[]).includes(profession.organizationType) && "Organization type",
    ].filter(Boolean);
    if (missingSelect.length > 0) {
      toast({
        title: "Complete the required applicant fields",
        description: String(missingSelect[0]).includes("|") ? String(missingSelect[0]).replace("|", " ") : `${missingSelect[0]} is required.`,
        variant: "destructive",
      });
      return;
    }
    try {
      setBookingSaving(true);
      const response = await bookingApi.createFromQuotation(lead.id, bookingQuotation.id, {
        bookingAmount: Number(bookingAmount),
        firstApplicant: {
          ...firstApplicant,
          salutation: firstApplicant.salutation.trim(),
          name: firstApplicant.name.trim(),
          permanentAddress: firstApplicant.permanentAddress.trim(),
        },
        secondApplicant: secondApplicant.name.trim()
          ? { ...secondApplicant, panNumber: secondApplicant.panNumber.trim().toUpperCase() }
          : null,
        profession: {
          ...profession,
          additionalApplicants: extraApplicants.filter(applicantHasUserData).map(additionalApplicantPayload),
        },
        referredBy: referredBy || null,
      });
      const booking = response.data.data as { id: string; bookingNumber: string; status: string };
      removeBookingFormDraft(lead.id, bookingQuotation.id);
      const params = new URLSearchParams(window.location.search);
      params.delete("createBooking");
      params.delete("resumeBooking");
      const query = params.toString();
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`,
      );
      setQuotations((current) => current.map((item) =>
        item.id === bookingQuotation.id ? { ...item, booking } : item
      ));
      setBookingDialogOpen(false);
      toast({
        title: "Booking saved and unit reserved",
        description: `${booking.bookingNumber} is linked to ${bookingQuotation.quotationNumber}.`,
      });
      try {
        const pdfResponse = await bookingApi.downloadPdf(lead.id, booking.id);
        const blob = pdfResponse.data instanceof Blob
          ? pdfResponse.data
          : new Blob([pdfResponse.data], { type: "application/pdf" });
        const url = URL.createObjectURL(blob);
        setPdfPreview((current) => {
          if (current) URL.revokeObjectURL(current.url);
          return {
            number: booking.bookingNumber,
            url,
            eyebrow: "Booking preview",
            description: "Download and print use the saved booking PDF.",
          };
        });
      } catch (previewError) {
        console.error("Failed to open booking PDF preview:", previewError);
        toast({
          title: "Booking saved",
          description: "The PDF preview could not be opened. Use Preview PDF on the booking record.",
          variant: "destructive",
        });
      }
    } catch (error) {
      console.error("Failed to save booking:", error);
      const message = (error as { response?: { data?: { error?: string } } }).response?.data?.error;
      toast({
        title: "Booking could not be confirmed",
        description: message || "Your details are saved in this browser tab. Check your connection and retry; duplicate bookings are prevented.",
        variant: "destructive",
      });
    } finally {
      setBookingSaving(false);
    }
  };

  const loadQuotations = React.useCallback(async () => {
    try {
      setIsLoading(true);
      setLoadError(null);
      const quoteResponse = await quotationApi.listForLead(lead.id);
      setQuotations(quoteResponse.data.data || []);
    } catch (error) {
      console.error("Failed to load lead quotations:", error);
      setLoadError("Could not load quotations. Please retry.");
    } finally {
      setIsLoading(false);
    }
  }, [lead.id]);

  const loadProjects = React.useCallback(async () => {
    try {
      setProjectsLoading(true);
      setProjectsError(null);
      const projectRows = await projectApi.listAll({ isActive: true });
      setProjects(projectRows);
      if (projectRows.length === 0) {
        setProjectsError("No active projects are available. Add or activate a project, then retry.");
      }
    } catch (error) {
      console.error("Failed to load projects for quotation:", error);
      const message = (error as { response?: { data?: { error?: string } } }).response?.data?.error;
      setProjects([]);
      setProjectsError(message || "Could not load projects. Check your connection and retry.");
    } finally {
      setProjectsLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadQuotations();
    void loadProjects();
  }, [loadProjects, loadQuotations]);

  React.useEffect(() => {
    if (isLoading) return;
    const params = new URLSearchParams(window.location.search);
    const quotationId = params.get("createBooking") || params.get("resumeBooking");
    if (!quotationId) return;
    const quotation = quotations.find((item) => item.id === quotationId);
    if (!quotation) return;
    openBooking(quotation);
    window.history.replaceState(null, "", `/leads/${encodeURIComponent(lead.id)}?tab=quotations`);
  }, [isLoading, lead.id, openBooking, quotations]);

  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (bookingDialogOpen && bookingQuotation) {
      params.set("resumeBooking", bookingQuotation.id);
    } else {
      params.delete("resumeBooking");
    }
    const query = params.toString();
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`,
    );
  }, [bookingDialogOpen, bookingQuotation]);

  React.useEffect(() => {
    setSecondApplicant((current) => syncSharedAddress(current, firstApplicant));
    setExtraApplicants((current) => {
      let changed = false;
      const next = current.map((applicant) => {
        const updated = syncSharedAddress(applicant, firstApplicant);
        if (updated !== applicant) changed = true;
        return updated;
      });
      return changed ? next : current;
    });
  }, [firstApplicant]);

  React.useEffect(() => {
    if (!bookingDialogOpen || !bookingQuotation) {
      bookingDraftWarningShown.current = false;
      return;
    }
    const saved = saveBookingFormDraft<BookingFormDraft>(lead.id, bookingQuotation.id, {
      bookingAmount,
      firstApplicant,
      secondApplicant,
      extraApplicants,
      profession,
      referredBy,
    });
    if (!saved && !bookingDraftWarningShown.current) {
      bookingDraftWarningShown.current = true;
      toast({
        title: "Could not save booking draft",
        description: "Keep this tab open while entering booking details. Your browser could not store a recovery draft.",
        variant: "destructive",
      });
    }
  }, [bookingAmount, bookingDialogOpen, bookingQuotation, extraApplicants, firstApplicant, lead.id, profession, referredBy, secondApplicant, toast]);

  React.useEffect(() => {
    setDrill(emptyDrill);
    setPlotArea(null);
    setUnitFacets(null);
    setUnits([]);
    setSelectedUnitId("");
    setPricePerSqFt("");
  }, [selectedProjectId]);

  React.useEffect(() => {
    if (!selectedProjectId) {
      setFacetsLoading(false);
      setUnitsLoading(false);
      return;
    }
    let cancelled = false;
    const loadFacets = async () => {
      try {
        setFacetsLoading(true);
        setUnitsError(null);
        const response = await projectApi.unitFacets(selectedProjectId);
        const facets = response.data.data as QuoteUnitFacets;
        if (!cancelled) {
          setUnitFacets(facets);
          if (facets.propertyTypes.length === 1) {
            setDrill((current) => current.propertyType ? current : { ...current, propertyType: facets.propertyTypes[0].type });
          }
        }
      } catch (error) {
        console.error("Failed to load unit choices:", error);
        if (!cancelled) {
          setUnitFacets(null);
          const message = (error as { response?: { data?: { error?: string } } }).response?.data?.error;
          setUnitsError(message || "Could not load this project's unit choices. Please retry.");
        }
      } finally {
        if (!cancelled) setFacetsLoading(false);
      }
    };
    void loadFacets();
    return () => {
      cancelled = true;
    };
  }, [selectedProjectId, unitsReloadKey]);

  const drillStep = unitFacets ? quoteDrillStep(unitFacets, drill) : selectedProjectId ? "type" : "empty";

  React.useEffect(() => {
    if (!unitFacets || unitFacets.propertyTypes.length !== 1) return;
    setDrill((current) => current.propertyType ? current : { ...current, propertyType: unitFacets.propertyTypes[0].type });
  }, [unitFacets]);

  React.useEffect(() => {
    if (!selectedProjectId || !unitFacets || quoteDrillStep(unitFacets, drill) !== "units") {
      if (unitFacets && quoteDrillStep(unitFacets, drill) !== "units") setUnits([]);
      setUnitsLoading(false);
      return;
    }
    let cancelled = false;
    const loadFilteredUnits = async () => {
      try {
        setUnitsLoading(true);
        setUnitsError(null);
        const params: Record<string, string | number> = { type: drill.propertyType };
        if (drill.tower) params.tower = drill.tower;
        if (drill.floor != null) params.floor = drill.floor;
        if (drill.config) params.config = drill.config;
        const response = await projectApi.units(selectedProjectId, params);
        const nextUnits = (response.data.data || []) as Unit[];
        if (!cancelled) {
          setUnits(nextUnits);
          setSelectedUnitId((current) => nextUnits.some((unit) => unit.id === current) ? current : "");
        }
      } catch (error) {
        console.error("Failed to load project units:", error);
        if (!cancelled) {
          setUnits([]);
          const message = (error as { response?: { data?: { error?: string } } }).response?.data?.error;
          setUnitsError(message || "Could not load this project's units. Please retry.");
        }
      } finally {
        if (!cancelled) setUnitsLoading(false);
      }
    };
    void loadFilteredUnits();
    return () => {
      cancelled = true;
    };
  }, [selectedProjectId, unitFacets, drill, unitsReloadKey]);

  React.useEffect(() => {
    if (!selectedProjectId || !canCreate) {
      setProjectLayout(null);
      setLayoutPendingMappingName("");
      setLayoutPendingIsDraft(false);
      setLayoutDrawingUrl("");
      setLayoutPdfBytes(null);
      setLayoutLoading(false);
      setLayoutError(null);
      return;
    }

    let cancelled = false;
    let drawingUrl = "";
    const loadProjectLayout = async () => {
      setProjectLayout(null);
      setLayoutPendingMappingName("");
      setLayoutPendingIsDraft(false);
      setLayoutDrawingUrl("");
      setLayoutPdfBytes(null);
      setLayoutLoading(true);
      setLayoutError(null);
      try {
        const response = await projectLayoutQuotationApi.getForProject(selectedProjectId);
        const layout = response.data.data as QuotationProjectLayout | null;
        if (!layout) return;
        if (!layout.isInteractive) {
          if (!cancelled) {
            setLayoutPendingMappingName(layout.originalFilename || layout.name);
            setLayoutPendingIsDraft(layout.status === "DRAFT");
          }
          return;
        }
        const drawingResponse = await projectLayoutQuotationApi.drawing(selectedProjectId, layout.id);
        if (cancelled) return;

        setProjectLayout(layout);
        if (layout.mimeType === "application/pdf") {
          const bytes = await drawingResponse.data.arrayBuffer();
          if (!cancelled) setLayoutPdfBytes(bytes);
        } else {
          const normalizedDrawing = await normalizeBlueLayoutImage(drawingResponse.data);
          if (cancelled) return;
          drawingUrl = URL.createObjectURL(normalizedDrawing);
          setLayoutDrawingUrl(drawingUrl);
        }
      } catch (error) {
        console.error("Failed to load project quotation layout:", error);
        if (!cancelled) {
          const message = (error as { response?: { data?: { error?: string } } }).response?.data?.error;
          setLayoutError(message || "Could not load this project's custom layout. The standard unit grid is shown.");
        }
      } finally {
        if (!cancelled) setLayoutLoading(false);
      }
    };
    void loadProjectLayout();
    return () => {
      cancelled = true;
      if (drawingUrl) URL.revokeObjectURL(drawingUrl);
    };
  }, [selectedProjectId, layoutReloadKey, canCreate]);

  const retryUnits = () => {
    setUnitsReloadKey((current) => current + 1);
  };

  const clearSelectedUnit = () => {
    setSelectedUnitId("");
    setPricePerSqFt("");
    setPlcPerSqFt("0");
    setLandDiscountPerSqFtInput("0");
    setBuildupDiscountPerSqFtInput("0");
  };

  const beginDrillChange = () => {
    setPlotArea(null);
    clearSelectedUnit();
    setUnits([]);
    setUnitsLoading(true);
  };

  const choosePropertyType = (propertyType: string) => {
    beginDrillChange();
    setDrill({ propertyType, tower: "", floor: null, config: "" });
  };

  const rewindDrill = (action: string) => {
    beginDrillChange();
    setDrill((current) => {
      if (action === "project") return emptyDrill;
      if (action === "type") return { ...current, tower: "", floor: null, config: "" };
      if (action === "tower") return { ...current, floor: null, config: "" };
      return current;
    });
  };

  const drillTowers = unitFacets?.towers.filter((item) => item.propertyType === drill.propertyType) || [];
  const drillFloors = unitFacets?.floors.filter((item) =>
    item.propertyType === drill.propertyType && (drillTowers.length < 2 || item.tower === drill.tower)) || [];
  const drillConfigurations = unitFacets?.configurations.filter((item) => item.propertyType === drill.propertyType) || [];
  const drillCrumbs = [
    { label: selectedProject?.name || "Project", action: "project" },
    ...(drill.propertyType ? [{ label: drill.propertyType, action: "type" }] : []),
    ...(drill.tower ? [{ label: drill.tower, action: "tower" }] : []),
    ...(drill.floor != null ? [{ label: formatQuoteFloor(drill.floor), action: "floor" }] : []),
    ...(drill.config ? [{ label: drill.config, action: "config" }] : []),
    ...(selectedUnit ? [{ label: selectedUnit.number, action: "unit" }] : []),
  ];
  const availableVisibleUnits = visibleUnits.filter((unit) => unit.status.toUpperCase() === "AVAILABLE").length;
  const drillSummary = drill.propertyType
    ? `${[drill.propertyType, drill.tower, drill.floor != null ? formatQuoteFloor(drill.floor) : "", drill.config].filter(Boolean).join(" > ")} > ${visibleUnits.length} units (${availableVisibleUnits} available)`
    : "";

  const retryProjectLayout = () => {
    setLayoutReloadKey((current) => current + 1);
  };

  const selectUnit = (unit: Unit) => {
    const scroller = quotationFormRef.current?.closest(".overflow-y-auto") as HTMLElement | null;
    const scrollTop = scroller?.scrollTop ?? 0;
    if (selectedUnitId === unit.id) {
      setSelectedUnitId("");
      setPricePerSqFt("");
      setPlcPerSqFt("0");
      setLandDiscountPerSqFtInput("0");
      setBuildupDiscountPerSqFtInput("0");
    } else {
      setSelectedUnitId(unit.id);
      const villa = (unit.type || "").trim().toLowerCase() === "villa";
      const unitArea = Number(unit.area || 0);
      setPricePerSqFt(villa
        ? String(unit.villaPricing?.buildupRate ?? "")
        : unitArea > 0 && unit.price != null ? String(unit.price / unitArea) : "");
      const unitPlc = Number(villa ? unit.villaPricing?.plcPerSqFt : unit.plc);
      setPlcPerSqFt(Number.isFinite(unitPlc) && unitPlc > 0 ? String(unitPlc) : "0");
      setLandDiscountPerSqFtInput("0");
      setBuildupDiscountPerSqFtInput("0");
    }
    requestAnimationFrame(() => {
      if (scroller) scroller.scrollTop = scrollTop;
    });
  };

  const openBuilder = () => {
    setSelectedVisitId(completedVisits[0]?.id || "");
    setSelectedProjectId(completedVisits[0]?.projectId || lead.projectId || "");
    setSelectedUnitId("");
    setPlcPerSqFt("0");
    setDiscountPerSqFtInput("0");
    setPaymentPlanName("");
    setCustomPlanName("Custom payment plan");
    setCustomInstallments(defaultCustomInstallments());
    customInstallmentCounter.current = 2;
    setTerms("");
    setBuilderOpen(true);
    void loadConfiguredPlans(true);
  };

  const loadConfiguredPlans = React.useCallback(async (resetSelection: boolean) => {
    try {
      setPlansLoading(true);
      const response = await paymentPlanApi.available();
      const plans: ConfiguredPaymentPlan[] = Array.isArray(response.data.data) ? response.data.data : [];
      setConfiguredPlans(plans);
      setPlansError("");
      setPaymentPlanName((current) => {
        if (current === CUSTOM_PLAN_VALUE) return current;
        if (!resetSelection && plans.some((plan) => plan.name === current)) return current;
        return (plans.find((plan) => plan.isDefault) || plans[0])?.name ?? CUSTOM_PLAN_VALUE;
      });
    } catch (error: any) {
      setConfiguredPlans([]);
      setPlansError(error?.response?.data?.error || "Unable to load payment plans.");
    } finally {
      setPlansLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (!builderOpen) return;
    const refresh = () => { if (document.visibilityState === "visible") void loadConfiguredPlans(false); };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [builderOpen, loadConfiguredPlans]);

  const showPreview = (event: React.FormEvent) => {
    event.preventDefault();
    if (!hasValidLeadEmail) {
      toast({
        title: "Customer email required",
        description: "Add a valid email address to this lead before creating a quotation.",
        variant: "destructive",
      });
      return;
    }
    if (
      !selectedVisitId ||
      !selectedProjectId ||
      !selectedUnitId ||
      !Number.isFinite(area) ||
      area <= 0 ||
      !Number.isFinite(baseRate) ||
      baseRate <= 0 ||
      !Number.isFinite(plcRate) ||
      plcRate < 0 ||
      (!isVillaSelected && (!Number.isFinite(discountRate) || discountRate < 0)) ||
      (isVillaSelected && (
        !Number.isFinite(Number(landDiscountPerSqFtInput)) ||
        Number(landDiscountPerSqFtInput) < 0 ||
        !Number.isFinite(Number(buildupDiscountPerSqFtInput)) ||
        Number(buildupDiscountPerSqFtInput) < 0
      )) ||
      !Object.values(villaQuotationPricing ?? standardPricing).every(Number.isFinite) ||
      (villaQuotationPricing
        ? villaQuotationPricing.finalLandRate < 0 || villaQuotationPricing.finalBuildupRate < 0
        : finalRate < 0) ||
      !Number.isFinite(totalPrice) ||
      totalPrice < 0 ||
      Boolean(corpusFundError) ||
      Boolean(bookingAdvanceError) ||
      Boolean(villaScheduleError) ||
      !paymentPlanValid
    ) {
      toast({
        title: "Complete the quotation details",
        description: corpusFundError || bookingAdvanceError || villaScheduleError || (paymentPlanValid
          ? "Choose a completed visit, project and available unit, then enter valid pricing. The final rate cannot be negative."
          : customPlanTotalExact
            ? "Complete the custom payment plan. Each installment needs a name, a percentage, and a due month."
            : customPlanTotalMessage),
        variant: "destructive",
      });
      return;
    }
    setBuilderOpen(false);
    setPreviewOpen(true);
  };

  const confirmQuotation = async () => {
    if (!selectedUnit || !selectedProject) return;
    try {
      setIsSaving(true);
      const response = await quotationApi.createForLead(lead.id, {
        siteVisitId: selectedVisitId,
        projectId: selectedProjectId,
        unitId: selectedUnitId,
        pricePerSqFt: baseRate,
        plcPerSqFt: plcRate,
        discountPerSqFt: isVillaSelected ? 0 : discountRate,
        ...(isVillaSelected ? {
          landDiscountPerSqFt: Number(landDiscountPerSqFtInput),
          buildupDiscountPerSqFt: Number(buildupDiscountPerSqFtInput),
        } : {}),
        paymentPlan: selectedPlan,
        ...(paymentPlanName !== CUSTOM_PLAN_VALUE && configuredPlan ? { paymentPlanId: configuredPlan.id } : {}),
        terms: terms.trim() || undefined,
      });
      const quotation = response.data.data as Quotation;
      setQuotations((current) => [quotation, ...current]);
      setPreviewOpen(false);
      setSelectedUnitId("");
      toast({
        title: "Quotation saved",
        description: `${quotation.quotationNumber} was saved, but not emailed because email delivery is not configured. Share its PDF manually; the unit remains available until booking.`,
      });
    } catch (error: any) {
      console.error("Failed to confirm quotation:", error);
      toast({
        title: "Could not confirm quotation",
        description: error?.response?.data?.error || "Please check the unit availability and try again.",
        variant: "destructive",
      });
    } finally {
      setIsSaving(false);
    }
  };

  const renderApplicantFields = (
    title: string,
    applicant: ApplicantForm,
    setApplicant: React.Dispatch<React.SetStateAction<ApplicantForm>>,
    prefix: string,
    required: boolean,
  ) => (
    <section className="space-y-4 rounded-xl border bg-white p-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="font-semibold">{title}</h3>
          <p className="text-xs text-muted-foreground">{required ? "Applicant details marked * are required." : "Optional co-applicant details."}</p>
        </div>
        <UserRound className="h-5 w-5 text-indigo-600" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor={`${prefix}-salutation`}>Salutation{required ? " *" : ""}</Label>
          <Select
            value={applicant.salutation}
            onValueChange={(value) => setApplicant((current) => ({ ...current, salutation: value }))}
          >
            <SelectTrigger id={`${prefix}-salutation`}><SelectValue placeholder="Select" /></SelectTrigger>
            <SelectContent>{salutationOptions.map((option) => <SelectItem key={option} value={option}>{option}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        {APPLICANT_FIELDS.map((field) => {
          if (field.name === "state") {
            return (
              <div className="space-y-1.5" key={`${prefix}-state`}>
                <Label htmlFor={`${prefix}-state`}>State{required ? " *" : ""}</Label>
                <Select
                  value={applicant.state || undefined}
                  onValueChange={(value) => setApplicant((current) => ({ ...current, state: value }))}
                >
                  <SelectTrigger id={`${prefix}-state`}><SelectValue placeholder="Select state" /></SelectTrigger>
                  <SelectContent className="max-h-72">
                    {INDIAN_STATES.map((state) => <SelectItem key={state} value={state}>{state}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            );
          }
          if (field.name === "panNumber") {
            return (
              <div className="space-y-1.5" key={`${prefix}-panNumber`}>
                <Label htmlFor={`${prefix}-panNumber`}>PAN number{required ? " *" : ""}</Label>
                <Input
                  id={`${prefix}-panNumber`}
                  required={required}
                  maxLength={10}
                  autoCapitalize="characters"
                  placeholder="ABCDE1234F"
                  value={applicant.panNumber}
                  onChange={(event) => setApplicant((current) => ({ ...current, panNumber: event.target.value.toUpperCase() }))}
                />
              </div>
            );
          }
          return (
            <div className="space-y-1.5" key={`${prefix}-${field.name}`}>
              <Label htmlFor={`${prefix}-${field.name}`}>{field.label}{required && field.required ? " *" : ""}</Label>
              <Input
                id={`${prefix}-${field.name}`}
                type={field.type || "text"}
                required={required && !!field.required}
                value={applicant[field.name]}
                onChange={(event) => setApplicant((current) => ({ ...current, [field.name]: event.target.value }))}
              />
            </div>
          );
        })}
        <div className="space-y-1.5">
          <Label htmlFor={`${prefix}-maritalStatus`}>Marital status{required ? " *" : ""}</Label>
          <Select
            value={applicant.maritalStatus}
            onValueChange={(value) => setApplicant((current) => ({ ...current, maritalStatus: value }))}
          >
            <SelectTrigger id={`${prefix}-maritalStatus`}><SelectValue placeholder="Select status" /></SelectTrigger>
            <SelectContent>
              {["Single", "Married", "Divorced", "Widowed"].map((status) => <SelectItem key={status} value={status}>{status}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5 sm:col-span-2 lg:col-span-1">
          <Label htmlFor={`${prefix}-photo`}>Applicant photo</Label>
          <Input
            id={`${prefix}-photo`}
            type="file"
            accept="image/jpeg,image/png"
            onChange={(event) => handleApplicantPhoto(event, setApplicant)}
          />
          {applicant.photoUrl && <p className="text-xs text-emerald-700">Photo attached</p>}
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${prefix}-correspondingAddress`}>Corresponding address</Label>
          <Textarea
            id={`${prefix}-correspondingAddress`}
            value={applicant.correspondingAddress}
            onChange={(event) => setApplicant((current) => ({ ...current, correspondingAddress: event.target.value }))}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${prefix}-permanentAddress`}>Permanent address{required ? " *" : ""}</Label>
          <Textarea
            id={`${prefix}-permanentAddress`}
            required={required}
            value={applicant.permanentAddress}
            onChange={(event) => setApplicant((current) => ({ ...current, permanentAddress: event.target.value }))}
          />
        </div>
      </div>
    </section>
  );

  const closePdfPreview = () => {
    setPdfPreview((current) => {
      if (current) URL.revokeObjectURL(current.url);
      return null;
    });
  };

  const fetchQuotationPdf = async (quotation: Quotation) => {
    const response = await quotationApi.downloadPdf(lead.id, quotation.id);
    const blob = response.data instanceof Blob
      ? response.data
      : new Blob([response.data], { type: "application/pdf" });
    return URL.createObjectURL(blob);
  };

  const previewQuotationPdf = async (quotation: Quotation) => {
    try {
      setPdfAction(`${quotation.id}:preview`);
      const url = await fetchQuotationPdf(quotation);
      setPdfPreview((current) => {
        if (current) URL.revokeObjectURL(current.url);
        return {
          number: quotation.quotationNumber,
          url,
          eyebrow: "Quotation preview",
          description: "Download and print use the saved quotation PDF.",
        };
      });
    } catch (error) {
      console.error("Failed to preview quotation PDF:", error);
      toast({ title: "Could not preview PDF", description: "The quotation PDF could not be generated. Please try again.", variant: "destructive" });
    } finally {
      setPdfAction(null);
    }
  };

  const downloadQuotationPdf = async (quotation: Quotation) => {
    try {
      setPdfAction(`${quotation.id}:download`);
      const url = await fetchQuotationPdf(quotation);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${quotation.quotationNumber}.pdf`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      console.error("Failed to download quotation PDF:", error);
      toast({ title: "Could not download PDF", description: "The quotation PDF could not be generated. Please try again.", variant: "destructive" });
    } finally {
      setPdfAction(null);
    }
  };

  const printQuotationPdf = async (quotation: Quotation) => {
    try {
      setPdfAction(`${quotation.id}:print`);
      const url = await fetchQuotationPdf(quotation);
      const frame = document.createElement("iframe");
      frame.setAttribute("title", `${quotation.quotationNumber} print`);
      frame.style.cssText = "position:fixed;width:0;height:0;border:0;";
      frame.src = url;
      document.body.appendChild(frame);
      frame.onload = () => {
        frame.contentWindow?.focus();
        frame.contentWindow?.print();
        window.setTimeout(() => {
          frame.remove();
          URL.revokeObjectURL(url);
        }, 1500);
      };
    } catch (error) {
      console.error("Failed to print quotation PDF:", error);
      toast({ title: "Could not print PDF", description: "The quotation PDF could not be generated. Please try again.", variant: "destructive" });
    } finally {
      setPdfAction(null);
    }
  };

  const renderPdfActions = (quotation: Quotation, layout: "card" | "row" | "table" = "row") => {
    const busy = pdfAction?.startsWith(`${quotation.id}:`) ?? false;
    const width = layout === "card" ? "w-full" : "";
    if (layout === "table") {
      return (
        <div className="flex justify-end gap-1">
          <Button type="button" size="icon" variant="outline" className="h-8 w-8" aria-label={`Preview ${quotation.quotationNumber} PDF`} title="Preview PDF" disabled={busy} onClick={() => void previewQuotationPdf(quotation)}>
            {pdfAction === `${quotation.id}:preview` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />}
          </Button>
          <Button type="button" size="icon" variant="outline" className="h-8 w-8" aria-label={`Download ${quotation.quotationNumber} PDF`} title="Download PDF" disabled={busy} onClick={() => void downloadQuotationPdf(quotation)}>
            {pdfAction === `${quotation.id}:download` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
          </Button>
          <Button type="button" size="icon" variant="outline" className="h-8 w-8" aria-label={`Print ${quotation.quotationNumber}`} title="Print" disabled={busy} onClick={() => void printQuotationPdf(quotation)}>
            {pdfAction === `${quotation.id}:print` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
          </Button>
        </div>
      );
    }
    return (
      <div className={layout === "card" ? "contents" : "flex flex-wrap gap-2"}>
        <Button type="button" size="sm" className={width} disabled={busy} onClick={() => void previewQuotationPdf(quotation)}>
          {pdfAction === `${quotation.id}:preview` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />}
          Preview PDF
        </Button>
        <Button type="button" variant="outline" size="sm" className={width} disabled={busy} onClick={() => void downloadQuotationPdf(quotation)}>
          {pdfAction === `${quotation.id}:download` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
          Download PDF
        </Button>
        <Button type="button" variant="outline" size="sm" className={width} disabled={busy} onClick={() => void printQuotationPdf(quotation)}>
          {pdfAction === `${quotation.id}:print` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
          Print
        </Button>
      </div>
    );
  };

  return (
    <Card className="overflow-hidden">
      <CardHeader className="flex flex-row items-center justify-between gap-3 border-b bg-muted/40 px-4 py-3">
        <CardTitle className="flex items-center gap-3 text-base font-semibold">
          <span className="flex h-9 w-9 items-center justify-center rounded-md bg-indigo-600 text-white">
            <FileText className="h-5 w-5" aria-hidden="true" />
          </span>
          Quotations ({quotations.length})
        </CardTitle>
        {canCreate && (
          <Button size="sm" onClick={openBuilder} disabled={completedVisits.length === 0}>
            <Plus className="mr-1.5 h-4 w-4" />New Quotation
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3 p-4">
        {isLoading ? (
          <p role="status" className="py-8 text-center text-sm text-muted-foreground">Loading quotations...</p>
        ) : loadError ? (
          <div className="space-y-3 text-center">
            <p role="alert" className="text-sm text-destructive">{loadError}</p>
            <Button variant="outline" size="sm" onClick={() => void loadQuotations()}>Retry</Button>
          </div>
        ) : quotations.length === 0 ? (
          <div className="rounded-md border border-dashed py-10 text-center">
            <FileText className="mx-auto mb-2 h-8 w-8 text-muted-foreground" />
            <p className="font-medium">No quotations yet</p>
            <p className="mt-1 text-sm text-muted-foreground">Create a quotation after the site visit is complete.</p>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow className="bg-slate-50 hover:bg-slate-50 [&_th]:whitespace-nowrap [&_th]:text-xs [&_th]:font-semibold [&_th]:uppercase [&_th]:text-slate-600">
                  <TableHead>Quotation Number</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Project / Unit</TableHead>
                  <TableHead>Plan</TableHead>
                  <TableHead className="text-right">Grand Total</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {quotations.map((quotation) => (
                  <TableRow key={quotation.id}>
                    <TableCell className="whitespace-nowrap">
                      <Link href={`/leads/${encodeURIComponent(lead.id)}/quotations/${encodeURIComponent(quotation.id)}`} className="font-mono font-medium text-[#1479a8] hover:text-[#075d91] hover:underline">
                        {quotation.quotationNumber}
                      </Link>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {quotation.booking
                          ? `Booking ${quotation.booking.bookingNumber} · Unit reserved`
                          : `Created by ${quotation.createdBy ? `${quotation.createdBy.firstName} ${quotation.createdBy.lastName}` : "CRM user"} · Unit available until booking`}
                      </p>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{formatDate(quotation.confirmedAt)}</TableCell>
                    <TableCell>
                      <Badge variant={quotation.booking ? "default" : "secondary"}>
                        {quotation.booking ? "BOOKED" : quotation.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{quotation.projectName} · {quotation.unitNumber}{quotation.unitType ? ` · ${quotation.unitType}` : ""}</TableCell>
                    <TableCell className="whitespace-nowrap">{quotation.paymentPlanName}</TableCell>
                    <TableCell className="whitespace-nowrap text-right font-semibold tabular-nums">{formatCurrency(quotation.totalPrice)}</TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        <Button asChild size="icon" variant="outline" className="h-8 w-8">
                          <Link href={`/leads/${encodeURIComponent(lead.id)}/quotations/${encodeURIComponent(quotation.id)}`} aria-label={`View ${quotation.quotationNumber}`} title="View">
                            <FileText className="h-4 w-4" />
                          </Link>
                        </Button>
                        {renderPdfActions(quotation, "table")}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>

      <Dialog open={bookingDialogOpen} onOpenChange={setBookingDialogOpen}>
        <DialogContent className="crm-booking-dialog gap-0 p-0" showClose={false}>
          <div className="relative shrink-0 rounded-t-lg bg-gradient-to-r from-slate-950 via-indigo-950 to-slate-900 px-6 py-5 pr-28 text-white">
            <Button
              type="button"
              variant="outline"
              className="absolute right-4 top-4 border-white/40 bg-white/10 text-white hover:bg-white/20 hover:text-white"
              onClick={() => setBookingDialogOpen(false)}
            >
              Exit
            </Button>
            <DialogHeader>
              <div className="mb-2 flex items-center gap-2">
                <span className="rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-indigo-100">Booking form</span>
                {bookingQuotation && <span className="text-xs text-indigo-200">{bookingQuotation.quotationNumber}</span>}
              </div>
              <DialogTitle className="text-2xl font-semibold text-white">Plot booking details</DialogTitle>
              <DialogDescription className="text-indigo-100">
                Complete the applicant and profession details. Saving this booking reserves the selected unit.
              </DialogDescription>
            </DialogHeader>
          </div>
          {bookingQuotation && (
            <form onSubmit={(event) => void submitBooking(event)} className="crm-booking-dialog-body space-y-5 px-5 pb-6 pt-5 sm:px-6">
              <section className="rounded-xl border border-indigo-100 bg-indigo-50/60 p-4">
                <div className="mb-3 flex items-center gap-2">
                  <Building2 className="h-5 w-5 text-indigo-700" />
                  <h3 className="font-semibold">Plot details</h3>
                </div>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {[
                    { label: "Project", value: bookingQuotation.projectName },
                    { label: "Plot number", value: bookingQuotation.unitNumber },
                    { label: "Facing direction", value: bookingQuotation.facing || "Not specified" },
                    { label: "Area", value: `${bookingQuotation.area.toLocaleString("en-IN")} sq ft · ${(bookingQuotation.area / 435.6).toFixed(2)} cents` },
                    { label: "Basic price", value: formatCurrency(bookingQuotation.basePrice) },
                    { label: "Total cost", value: formatCurrency(bookingQuotation.totalPrice) },
                    { label: "Quotation", value: bookingQuotation.quotationNumber },
                  ].map((item) => (
                    <div key={item.label} className="rounded-lg border bg-white px-3 py-2">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{item.label}</p>
                      <p className="mt-1 text-sm font-medium text-slate-900">{item.value}</p>
                    </div>
                  ))}
                  <div className="space-y-1.5 rounded-lg border bg-white p-3">
                    <Label htmlFor="booking-amount">Booking amount *</Label>
                    <CurrencyInput
                      id="booking-amount"
                      min="0"
                      max={bookingQuotation.totalPrice}
                      step="0.01"
                      required
                      value={bookingAmount}
                      onChange={(event) => setBookingAmount(event.target.value)}
                    />
                  </div>
                </div>
              </section>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <h3 className="mb-3 font-semibold">Applicant information</h3>
                {renderApplicantFields("First applicant", firstApplicant, setFirstApplicant, "first-applicant", true)}
                <div className="mt-4 flex items-center gap-2 rounded-lg border bg-white p-3">
                  <input
                    id="second-same-address"
                    type="checkbox"
                    className="h-4 w-4 accent-indigo-700"
                    checked={secondApplicant.sameAddress}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setSecondApplicant((current) => withSharedAddress(current, firstApplicant, checked));
                    }}
                  />
                  <Label htmlFor="second-same-address" className="cursor-pointer">Second applicant address is the same as the first applicant</Label>
                </div>
                <div className="mt-4">
                  {renderApplicantFields("Second applicant (optional)", secondApplicant, setSecondApplicant, "second-applicant", false)}
                </div>
                {extraApplicants.map((applicant, index) => {
                  const title = index === 0 ? "Third applicant" : "Fourth applicant";
                  const setApplicant: React.Dispatch<React.SetStateAction<ApplicantForm>> = (value) => {
                    setExtraApplicants((current) => current.map((item, itemIndex) => {
                      if (itemIndex !== index) return item;
                      return typeof value === "function" ? value(item) : value;
                    }));
                  };
                  return (
                    <div key={title} className="mt-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-white p-3">
                        <div className="flex items-center gap-2">
                          <input
                            id={`extra-${index}-same-address`}
                            type="checkbox"
                            className="h-4 w-4 accent-indigo-700"
                            checked={applicant.sameAddress}
                            onChange={(event) => {
                              const checked = event.target.checked;
                              setApplicant((current) => withSharedAddress(current, firstApplicant, checked));
                            }}
                          />
                          <Label htmlFor={`extra-${index}-same-address`} className="cursor-pointer">Address is the same as the first applicant</Label>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setExtraApplicants((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                        >
                          Remove
                        </Button>
                      </div>
                      {renderApplicantFields(title, applicant, setApplicant, `extra-applicant-${index}`, false)}
                    </div>
                  );
                })}
                {extraApplicants.length < 2 && (
                  <Button
                    type="button"
                    variant="outline"
                    className="mt-4"
                    onClick={() => setExtraApplicants((current) => [...current, { ...emptyApplicant }])}
                  >
                    <Plus className="h-4 w-4" />
                    Add applicant
                  </Button>
                )}
              </div>

              <section className="space-y-4 rounded-xl border bg-white p-4">
                <h3 className="font-semibold">Profession details</h3>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="organization-type">Organization type *</Label>
                    <Select
                      value={profession.organizationType || undefined}
                      onValueChange={(value) => setProfession((current) => ({ ...current, organizationType: value }))}
                    >
                      <SelectTrigger id="organization-type"><SelectValue placeholder="Select organization type" /></SelectTrigger>
                      <SelectContent>
                        {ORGANIZATION_TYPES.map((type) => <SelectItem key={type} value={type}>{type}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="industry">Industry *</Label>
                    <Input
                      id="industry"
                      required
                      maxLength={100}
                      placeholder="Enter industry"
                      value={profession.industry}
                      onChange={(event) => setProfession((current) => ({ ...current, industry: event.target.value }))}
                    />
                  </div>
                </div>
              </section>

              <section className="space-y-3 rounded-xl border bg-white p-4">
                <h3 className="font-semibold">Referral details</h3>
                <div className="max-w-md space-y-1.5">
                  <Label htmlFor="booking-referred-by">Referred by</Label>
                  <Select value={referredBy} onValueChange={setReferredBy}>
                    <SelectTrigger id="booking-referred-by"><SelectValue placeholder="Select referral source" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Customer">Customer</SelectItem>
                      <SelectItem value="Employee">Employee</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </section>

              <DialogFooter className="border-t pt-4">
                <Button type="button" variant="outline" onClick={() => setBookingDialogOpen(false)}>Cancel</Button>
                <Button type="submit" disabled={bookingSaving}>
                  {bookingSaving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Check className="mr-1.5 h-4 w-4" />}
                  Save booking and reserve unit
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={builderOpen} onOpenChange={setBuilderOpen}>
        <DialogContent className="crm-quotation-dialog gap-0 p-0" showClose={false}>
          <div className="shrink-0 rounded-t-lg bg-gradient-to-r from-slate-950 via-indigo-950 to-slate-900 px-4 py-4 pr-28 text-white sm:px-6 sm:py-5">
            <Button
              type="button"
              variant="outline"
              className="absolute right-4 top-4 border-white/40 bg-white/10 text-white hover:bg-white/20 hover:text-white"
              onClick={() => setBuilderOpen(false)}
            >
              Exit
            </Button>
            <DialogHeader>
              <div className="mb-2 flex items-center gap-2">
                <span className="rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-indigo-100">Quote builder</span>
                <span className="text-xs text-indigo-200">{lead.leadNumber ? `Lead ${lead.leadNumber}` : "Lead"}</span>
              </div>
              <DialogTitle className="text-2xl font-semibold text-white">Create a quotation</DialogTitle>
              <DialogDescription className="max-w-2xl text-indigo-100">
                Select a project and available unit, set pricing, then review the customer-ready quotation.
              </DialogDescription>
              <div className="mt-4 grid grid-cols-1 gap-2 text-xs sm:grid-cols-3">
                {[
                  { icon: UserRound, label: "Customer" },
                  { icon: MapPinned, label: "Project & unit" },
                  { icon: CreditCard, label: "Pricing & plan" },
                ].map(({ icon: StepIcon, label }, index) => (
                  <div key={label} className="flex items-center gap-2 rounded-md border border-white/10 bg-white/5 px-3 py-2">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/10">{index + 1}</span>
                    <StepIcon className="h-3.5 w-3.5 text-indigo-200" />
                    <span className="font-medium">{label}</span>
                  </div>
                ))}
              </div>
            </DialogHeader>
          </div>
          <form ref={quotationFormRef} onSubmit={showPreview} className="crm-quotation-dialog-body space-y-5 px-4 pb-6 pt-5 sm:px-6">
            <section className="rounded-2xl border border-indigo-100 bg-gradient-to-r from-indigo-50 via-white to-sky-50 p-4 shadow-sm">
              <div className="mb-3 flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-600 text-white"><UserRound className="h-4 w-4" /></span>
                <div>
                  <h3 className="font-semibold text-slate-900">Customer details</h3>
                  <p className="text-xs text-slate-500">Automatically captured from this lead</p>
                </div>
              </div>
              <div className="crm-quotation-customer">
                {[
                  { label: "Customer", value: leadName },
                  { label: "Phone", value: lead.mobile || lead.phone || "—" },
                  { label: "Email", value: lead.email || "—" },
                  { label: "Address", value: customerAddress || "—" },
                ].map((item) => (
                  <div key={item.label} className="min-w-0 rounded-lg border border-white bg-white/80 px-3 py-2.5">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{item.label}</p>
                    <p className="mt-1 truncate text-sm font-medium text-slate-800" title={item.value}>{item.value}</p>
                  </div>
                ))}
              </div>
              {!hasValidLeadEmail && (
                <p className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                  A valid email address is required. Add one to this lead before creating a quotation.
                </p>
              )}
            </section>

            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="mb-4 flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-sky-100 text-sky-800"><Building2 className="h-4 w-4" /></span>
                <div>
                  <h3 className="font-semibold text-slate-900">Property selection</h3>
                  <p className="text-xs text-slate-500">Choose the completed visit and project to load its live unit layout</p>
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="quote-site-visit">Completed site visit *</Label>
                  <Select value={selectedVisitId} onValueChange={setSelectedVisitId}>
                    <SelectTrigger id="quote-site-visit" className="h-11"><SelectValue placeholder="Select a completed visit" /></SelectTrigger>
                    <SelectContent>
                      {completedVisits.map((visit) => (
                        <SelectItem key={visit.id} value={visit.id}>
                          {visit.siteVisitNumber || "Site visit"} — {formatDate(visit.completedAt || visit.scheduledAt || new Date().toISOString())}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="quote-project">Project *</Label>
                    {projectsError && <Button type="button" variant="link" className="h-auto p-0 text-xs" onClick={() => void loadProjects()}>Retry project list</Button>}
                  </div>
                  <Select value={selectedProjectId} onValueChange={(projectId) => {
                    setSelectedProjectId(projectId);
                    setDrill(emptyDrill);
                    setPlotArea(null);
                    setUnitFacets(null);
                    setUnits([]);
                    setSelectedUnitId("");
                    setPricePerSqFt("");
                    setFacetsLoading(true);
                  }} disabled={projectsLoading || projects.length === 0}>
                    <SelectTrigger id="quote-project" className="h-11">
                      <SelectValue placeholder={projectsLoading ? "Loading projects..." : "Select project"} />
                    </SelectTrigger>
                    <SelectContent>
                      {projects.map((project) => <SelectItem key={project.id} value={project.id}>{project.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  {projectsLoading && <p role="status" className="text-xs text-slate-500">Loading active projects…</p>}
                  {projectsError && <p role="alert" className="text-xs text-rose-700">{projectsError}</p>}
                </div>
              </div>
            </section>

            {selectedProjectId ? (
              <section className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-100 text-emerald-800"><MapPinned className="h-4 w-4" /></span>
                    <div>
                      <h3 className="font-semibold text-slate-900">Choose a property type, then a unit</h3>
                      <p className="text-xs text-slate-500">
                        Only available units can be selected. Other statuses stay visible and disabled.
                      </p>
                    </div>
                  </div>
                  {selectedUnit && <Badge className="border-emerald-200 bg-emerald-50 text-emerald-800">{selectedUnit.number} selected</Badge>}
                </div>
                {facetsLoading || (drillStep === "units" && unitsLoading) ? (
                  <QuoteDrillSkeleton />
                ) : unitsError ? (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 p-5 text-center">
                    <p role="alert" className="text-sm text-rose-800">{unitsError}</p>
                    <Button type="button" variant="outline" size="sm" className="mt-3" onClick={retryUnits}>Retry units</Button>
                  </div>
                ) : drillStep === "empty" || (unitFacets && unitFacets.propertyTypes.length === 0) ? (
                  <div className="rounded-xl border border-dashed bg-white py-8 text-center">
                    <Building2 className="mx-auto mb-2 h-7 w-7 text-slate-400" />
                    <p className="text-sm font-medium text-slate-700">No units configured for this project.</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {unitFacets && unitFacets.propertyTypes.length > 1 && (
                      <PropertyTypePicker options={unitFacets.propertyTypes} value={drill.propertyType} onChange={choosePropertyType} />
                    )}
                    {drillStep !== "type" && drillTowers.length > 1 && (
                      <TowerPicker
                        options={drillTowers}
                        value={drill.tower}
                        onChange={(tower) => {
                          beginDrillChange();
                          setDrill((current) => ({ ...current, tower, floor: null, config: "" }));
                        }}
                      />
                    )}
                    {(drillStep === "floor" || drill.floor != null) && drillFloors.length > 0 && (
                      <FloorPicker
                        options={drillFloors}
                        value={drill.floor}
                        onChange={(floor) => {
                          beginDrillChange();
                          setDrill((current) => ({ ...current, floor }));
                        }}
                      />
                    )}
                    {(drillStep === "config" || drill.config) && drillConfigurations.length > 1 && (
                      <ConfigurationPicker
                        options={drillConfigurations}
                        value={drill.config}
                        onChange={(config) => {
                          beginDrillChange();
                          setDrill((current) => ({ ...current, config }));
                        }}
                      />
                    )}
                    {drill.propertyType === "Plot" && plotAreas.length > 1 && plotAreas.length <= 6 && (
                      <div role="radiogroup" aria-label="Plot size" className="flex gap-2 overflow-x-auto pb-1">
                        <button type="button" aria-pressed={plotArea == null} className={`min-h-11 rounded-full border px-3 text-sm ${plotArea == null ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-200 bg-white"}`} onClick={() => setPlotArea(null)}>All sizes</button>
                        {plotAreas.map((area) => (
                          <button key={area} type="button" aria-pressed={plotArea === area} className={`min-h-11 rounded-full border px-3 text-sm ${plotArea === area ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-200 bg-white"}`} onClick={() => { clearSelectedUnit(); setPlotArea(area); }}>
                            {area.toLocaleString("en-IN")} sq ft
                          </button>
                        ))}
                      </div>
                    )}
                    {drill.propertyType && (
                      <UnitSummaryBar
                        crumbs={drillCrumbs}
                        summary={drillStep === "units" ? drillSummary : ""}
                        onCrumb={(index) => rewindDrill(drillCrumbs[index]?.action || "project")}
                      />
                    )}
                {drillStep === "units" && layoutLoading ? (
                  <QuoteDrillSkeleton />
                ) : drillStep === "units" && visibleUnits.length > 0 ? (
                  <>
                    {layoutPendingMappingName && (
                      <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                        {layoutPendingIsDraft ? (
                          <>
                            <p className="font-semibold">Custom layout saved, but not finalized.</p>
                            <p className="mt-1">“{layoutPendingMappingName}” must be finalized by a Super Admin before its unit mappings appear here. The standard unit grid remains available while it is a draft.</p>
                          </>
                        ) : (
                          <>
                            <p className="font-semibold">Custom layout has no mapped units.</p>
                            <p className="mt-1">“{layoutPendingMappingName}” has no mapped unit shapes yet. The standard unit grid remains available until a Super Admin draws each plot, maps it to a unit in this project, and finalizes the layout.</p>
                          </>
                        )}
                      </div>
                    )}
                    {layoutError && (
                      <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                        <p role="alert">{layoutError}</p>
                        <Button type="button" variant="outline" size="sm" className="mt-2" onClick={retryProjectLayout}>Retry custom layout</Button>
                        <p className="mt-2 text-xs">The standard unit grid is shown until the custom layout can be loaded.</p>
                      </div>
                    )}
                    {!layoutError && projectLayout && projectLayout.shapes.some((shape) => visibleUnits.some((unit) => unit.id === shape.unit.id)) ? (
                      <div className="overflow-hidden rounded-xl border bg-white p-3">
                        <QuotationLayoutDrawing
                          shapes={projectLayout.shapes.filter((shape) => visibleUnits.some((unit) => unit.id === shape.unit.id))}
                          units={visibleUnits}
                          selectedUnitId={selectedUnitId}
                          onSelectUnit={selectUnit}
                          statusSummary={unitStatusSummary}
                          drawing={projectLayout.mimeType === "application/pdf" ? (
                            <QuotationLayoutPdf bytes={layoutPdfBytes} pageNumber={projectLayout.selectedPage} filename={projectLayout.originalFilename} onError={setLayoutError} />
                          ) : (
                            <img
                              src={layoutDrawingUrl}
                              alt={`Custom site plan for ${selectedProject?.name || "project"}`}
                              className="crm-quotation-layout-image select-none"
                              draggable={false}
                              onError={() => setLayoutError("The saved project drawing could not be displayed.")}
                            />
                          )}
                        />
                        <p className="mt-2 text-center text-xs text-slate-500">
                          {projectLayout.originalFilename}{projectLayout.mimeType === "application/pdf" ? ` · Page ${projectLayout.selectedPage}` : ""}
                        </p>
                      </div>
                    ) : (
                      <div className="overflow-x-auto rounded-xl border bg-white p-3">
                        <div className="grid min-w-[650px] grid-cols-5 gap-2" aria-label="Project units">
                          {visibleUnits.map((unit) => {
                            const isAvailable = unit.status.toUpperCase() === "AVAILABLE";
                            const isSelected = unit.id === selectedUnitId;
                            const statusAppearance = projectUnitStatusAppearance(unit.status, isSelected);
                            const statusLabel = projectUnitStatusLabel(unit.status);
                            return (
                              <button
                                key={unit.id}
                                type="button"
                                aria-label={`${unit.number}, ${statusLabel}`}
                                aria-pressed={isSelected}
                                disabled={!isAvailable}
                                onClick={() => selectUnit(unit)}
                                title={`${unit.number} · ${statusLabel}${unit.type ? ` · ${unit.type}` : ""}`}
                                style={{
                                  backgroundColor: statusAppearance.fillColor,
                                  outline: isSelected ? `2px solid ${statusAppearance.outlineColor}` : "none",
                                  outlineOffset: isSelected ? "2px" : undefined,
                                }}
                                className={`flex min-h-20 min-w-0 flex-col items-start justify-center rounded-lg border border-slate-700/70 p-2.5 text-left text-slate-950 transition-shadow ${
                                  isAvailable ? "hover:shadow-md" : "cursor-not-allowed"
                                }`}
                              >
                                <span className="w-full truncate text-sm font-semibold">{unit.number}</span>
                                <span className="mt-1 w-full truncate text-xs">{unit.type || "Unit"}</span>
                                <span className="mt-1 text-[11px] font-medium">{statusLabel}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    {!hasMappedProjectLayout && unitStatusSummary.length > 0 && (
                      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2" role="group" aria-label="Unit status legend">
                        {unitStatusSummary.map((status) => (
                          <span key={status.label} className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                            <span className="h-3 w-3 rounded-sm border border-slate-500" style={{ backgroundColor: status.color }} aria-hidden="true" />
                            {status.label}
                          </span>
                        ))}
                      </div>
                    )}
                  </>
                ) : drillStep === "units" ? (
                  <div className="rounded-xl border border-dashed bg-white py-8 text-center">
                    <Building2 className="mx-auto mb-2 h-7 w-7 text-slate-400" />
                    <p className="text-sm font-medium text-slate-700">No units match this selection.</p>
                  </div>
                ) : null}
                  </div>
                )}
              </section>
            ) : (
              <div className="rounded-xl border border-dashed bg-slate-50 p-6 text-center">
                <Building2 className="mx-auto mb-2 h-7 w-7 text-slate-400" />
                <p className="text-sm font-medium text-slate-700">{projectsLoading ? "Loading projects…" : "Select a project to view its layout"}</p>
              </div>
            )}

            {selectedUnit && (
              <section className="space-y-4 rounded-2xl border border-indigo-100 bg-gradient-to-br from-white to-indigo-50/70 p-4 shadow-sm">
                <div className="flex items-center gap-2">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-100 text-indigo-800"><CreditCard className="h-4 w-4" /></span>
                  <div>
                    <h3 className="font-semibold text-slate-900">Quotation pricing</h3>
                    <p className="text-xs text-slate-500">{selectedProject?.name} · Unit {selectedUnit.number} · {area.toLocaleString("en-IN")} sq ft</p>
                  </div>
                </div>
                <Badge
                  className="border-slate-700/40 text-slate-950"
                  style={{ backgroundColor: projectUnitStatusColor(selectedUnit.status) }}
                  title={`Status color: ${projectUnitStatusColor(selectedUnit.status)}`}
                >
                  {projectUnitStatusLabel(selectedUnit.status)}
                </Badge>
                <div className="max-w-sm space-y-1.5">
                  <Label htmlFor="corpus-fund-amount">Corpus Fund Amount</Label>
                  <Input
                    id="corpus-fund-amount"
                    value={corpusFundAmount == null ? "" : formatCurrencyWithPaise(corpusFundAmount)}
                    placeholder="Not set on Unit"
                    readOnly
                    className="bg-slate-100"
                  />
                  <p className="text-xs text-slate-500">Fetched from the selected Unit.</p>
                </div>
                {corpusFundError && <p role="alert" className="text-xs text-rose-700">{corpusFundError}</p>}
                {isVillaSelected && villaUnit && villaQuotationPricing ? (
                  <>
                    <div className="space-y-3 rounded-xl border bg-white p-4">
                      <h4 className="font-semibold text-slate-900">Land Calculation</h4>
                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        <div className="space-y-1.5">
                          <Label htmlFor="villa-land-area">Villa Land Area (Sq. Ft.)</Label>
                          <Input id="villa-land-area" value={villaUnit.villaLandArea} readOnly className="bg-slate-100" />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="common-land-area">Common Land Area (Sq. Ft.)</Label>
                          <Input id="common-land-area" value={villaUnit.commonLandArea} readOnly className="bg-slate-100" />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="villa-total-land-area">Total Villa Land Area (Sq. Ft.)</Label>
                          <Input id="villa-total-land-area" value={villaUnit.totalVillaLandArea} readOnly className="bg-slate-100" />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="villa-land-rate">Land Rate (Per Sq. Ft.)</Label>
                          <Input id="villa-land-rate" value={formatCurrencyWithPaise(villaUnit.landRate)} readOnly className="bg-slate-100" />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="villa-land-discount">Land Discount (Per Sq. Ft.)</Label>
                          <CurrencyInput id="villa-land-discount" min="0" step="any" value={landDiscountPerSqFtInput} onChange={(event) => setLandDiscountPerSqFtInput(event.target.value)} />
                        </div>
                        <div><p className="text-xs text-slate-500">Original Land Cost</p><p className="font-semibold">{formatCurrency(villaQuotationPricing.originalLandCost)}</p></div>
                        <div><p className="text-xs text-slate-500">Land Discount Amount</p><p className="font-semibold">{formatCurrency(villaQuotationPricing.landDiscountAmount)}</p></div>
                        <div><p className="text-xs text-slate-500">Final Land Rate (Per Sq. Ft.)</p><p className="font-semibold">{formatCurrencyWithPaise(villaQuotationPricing.finalLandRate)}</p></div>
                        <div><p className="text-xs text-slate-500">Final Land Cost</p><p className="font-semibold">{formatCurrency(villaQuotationPricing.finalLandCost)}</p></div>
                      </div>
                    </div>
                    <div className="space-y-3 rounded-xl border bg-white p-4">
                      <h4 className="font-semibold text-slate-900">Buildup Calculation</h4>
                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        <div className="space-y-1.5">
                          <Label htmlFor="villa-buildup-area">Villa Buildup Area (Sq. Ft.)</Label>
                          <Input id="villa-buildup-area" value={villaUnit.villaBuildupArea} readOnly className="bg-slate-100" />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="common-buildup-area">Common Buildup Area (Sq. Ft.)</Label>
                          <Input id="common-buildup-area" value={villaUnit.commonBuildupArea} readOnly className="bg-slate-100" />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="villa-saleable-area">Total Villa Saleable Area (Sq. Ft.)</Label>
                          <Input id="villa-saleable-area" value={villaUnit.totalVillaSaleableArea} readOnly className="bg-slate-100" />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="villa-buildup-rate">Buildup Area Rate (Per Sq. Ft.)</Label>
                          <Input id="villa-buildup-rate" value={formatCurrencyWithPaise(villaUnit.buildupRate)} readOnly className="bg-slate-100" />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="villa-buildup-discount">Buildup Discount (Per Sq. Ft.)</Label>
                          <CurrencyInput id="villa-buildup-discount" min="0" step="any" value={buildupDiscountPerSqFtInput} onChange={(event) => setBuildupDiscountPerSqFtInput(event.target.value)} />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="villa-plc">PLC (Per Sq. Ft.)</Label>
                          <CurrencyInput id="villa-plc" min="0" step="any" value={plcPerSqFt} onChange={(event) => setPlcPerSqFt(event.target.value)} />
                        </div>
                        <div><p className="text-xs text-slate-500">Original Buildup Cost</p><p className="font-semibold">{formatCurrency(villaQuotationPricing.originalBuildupCost)}</p></div>
                        <div><p className="text-xs text-slate-500">Buildup Discount Amount</p><p className="font-semibold">{formatCurrency(villaQuotationPricing.buildupDiscountAmount)}</p></div>
                        <div><p className="text-xs text-slate-500">Total PLC Amount</p><p className="font-semibold">{formatCurrency(villaQuotationPricing.totalPlcAmount)}</p></div>
                        <div><p className="text-xs text-slate-500">Final Buildup Rate (Per Sq. Ft.)</p><p className="font-semibold">{formatCurrencyWithPaise(villaQuotationPricing.finalBuildupRate)}</p></div>
                        <div><p className="text-xs text-slate-500">Final Buildup Cost</p><p className="font-semibold">{formatCurrency(villaQuotationPricing.finalBuildupCost)}</p></div>
                      </div>
                    </div>
                    <div className="space-y-3 rounded-xl border bg-white p-4">
                      <h4 className="font-semibold text-slate-900">Final Quotation Summary</h4>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div><p className="text-xs text-slate-500">Original Villa Cost (Excluding PLC)</p><p className="font-semibold">{formatCurrency(villaQuotationPricing.originalVillaCost)}</p></div>
                        <div><p className="text-xs text-slate-500">Total Discount Amount</p><p className="font-semibold">− {formatCurrency(villaQuotationPricing.totalDiscountAmount)}</p></div>
                        <div><p className="text-xs text-slate-500">Total PLC Amount</p><p className="font-semibold">+ {formatCurrency(villaQuotationPricing.totalPlcAmount)}</p></div>
                        <div><p className="text-xs text-slate-500">Final Land Cost</p><p className="font-semibold">{formatCurrency(villaQuotationPricing.finalLandCost)}</p></div>
                        <div><p className="text-xs text-slate-500">Final Buildup Cost</p><p className="font-semibold">{formatCurrency(villaQuotationPricing.finalBuildupCost)}</p></div>
                        <div><p className="text-xs text-slate-500">GST ({gstPercent}%)</p><p className="font-semibold">{formatCurrencyWithPaise(gstAmount)}</p></div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-950 px-4 py-3 text-white">
                        <span className="font-semibold">Final Villa Quotation Amount</span>
                        <span className="text-xl font-semibold">{formatCurrencyWithPaise(villaQuotationPricing.finalVillaAmount)}</span>
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
                      <div className="space-y-2">
                        <Label htmlFor="quote-area">Area (sq ft)</Label>
                        <Input id="quote-area" className="h-11 bg-slate-100 font-medium" value={area} readOnly />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="quote-rate">Price / sq ft *</Label>
                        <CurrencyInput id="quote-rate" className="h-11" min="0.01" step="any" required value={pricePerSqFt} onChange={(event) => setPricePerSqFt(event.target.value)} />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="quote-plc">PLC / other charges (₹ / sq ft)</Label>
                        <CurrencyInput id="quote-plc" className="h-11" min="0" step="0.01" value={plcPerSqFt} onChange={(event) => setPlcPerSqFt(event.target.value)} />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="quote-discount-per-sq-ft">Discount / sq ft (₹)</Label>
                        <CurrencyInput id="quote-discount-per-sq-ft" className="h-11" min="0" step="0.01" value={discountPerSqFtInput} onChange={(event) => setDiscountPerSqFtInput(event.target.value)} />
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-950 px-4 py-3 text-white">
                      <div>
                        <p className="text-xs text-slate-300">
                          Base rate {formatCurrencyWithPaise(baseRate)} · Rate after PLC {formatCurrencyWithPaise(rateAfterPlc)} · Discount {formatCurrencyWithPaise(discountRate)} / sq ft
                        </p>
                        <p className="mt-1 text-xs text-slate-300">
                          Final rate {formatCurrencyWithPaise(finalRate)} / sq ft · Original total {formatCurrency(originalTotalAmount)} · Total discount {formatCurrency(discount)}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-xs text-slate-300">
                          Before GST {formatCurrencyWithPaise(amountBeforeGst)} · GST {gstPercent}% {formatCurrencyWithPaise(gstAmount)} (from unit)
                        </p>
                        <p className="text-2xl font-semibold tracking-tight">{formatCurrencyWithPaise(totalPrice)}</p>
                      </div>
                    </div>
                  </>
                )}
              </section>
            )}

            <section className="crm-quotation-sections">
              <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex items-center gap-2">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-amber-100 text-amber-800"><CreditCard className="h-4 w-4" /></span>
                  <div>
                    <h3 className="font-semibold text-slate-900">Choose a payment plan *</h3>
                    <p className="text-xs text-slate-500">{isVillaSelected ? "Milestones use 100% of the Villa cost before GST; Booking Advance is deducted from the first stage." : "Milestones allocate 100% of the balance remaining after Booking Advance."}</p>
                  </div>
                </div>
                <div className="grid gap-2 rounded-xl border border-indigo-100 bg-indigo-50/60 p-3 text-sm sm:grid-cols-3">
                  <div>
                    <p className="text-xs text-slate-500">{isVillaSelected ? "Final Villa Quotation Amount (before GST)" : "Total Payment Plan Amount"}</p>
                    <p className="font-semibold text-slate-900">{formatCurrencyWithPaise(isVillaSelected ? amountBeforeGst : paymentPlanTotalAmount)}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Booking Advance · {bookingAdvanceSourceLabel}</p>
                    <p className="font-semibold text-slate-900">{formatCurrencyWithPaise(bookingAdvanceAmount)}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">{isVillaSelected ? "Remaining Villa amount (excludes GST and additional charges)" : "Remaining amount"}</p>
                    <p className="font-semibold text-slate-900">{formatCurrencyWithPaise(isVillaSelected ? remainingVillaBeforeGst : remainingAmount)}</p>
                  </div>
                </div>
                {bookingAdvanceError && <p role="alert" className="text-xs text-rose-700">{bookingAdvanceError}</p>}
                {villaScheduleError && <p role="alert" className="text-xs text-rose-700">{villaScheduleError}</p>}
                {plansLoading && configuredPlans.length === 0 && <p className="text-xs text-slate-500">Loading payment plans...</p>}
                {plansError && <p role="alert" className="text-xs text-rose-700">{plansError}</p>}
                {!plansLoading && !plansError && configuredPlans.length === 0 && (
                  <p className="text-xs text-slate-500">No payment plans are configured for your company. Ask an administrator to add plans under Setup → Payment Plans, or build your own below.</p>
                )}
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {configuredPlans.map((plan) => {
                    const active = paymentPlanName === plan.name;
                    return (
                      <button
                        key={plan.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setPaymentPlanName(plan.name)}
                        className={`rounded-xl border p-3 text-left transition-colors ${active ? "border-indigo-500 bg-indigo-50 ring-2 ring-indigo-100" : "border-slate-200 hover:border-indigo-200 hover:bg-slate-50"}`}
                      >
                        <span className="flex items-start justify-between gap-2">
                          <span className="text-sm font-semibold text-slate-900">{plan.name}</span>
                          <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${active ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-300 text-transparent"}`}>
                            {active && <Check className="h-3 w-3" />}
                          </span>
                        </span>
                        <span className="mt-2 flex flex-wrap gap-1">
                          {plan.installments.map((installment) => (
                            <span key={installment.milestone} className="rounded-full bg-white px-2 py-1 text-[10px] font-medium text-slate-600">
                              {installment.percentage}% {installment.milestone}
                            </span>
                          ))}
                        </span>
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    aria-pressed={paymentPlanName === CUSTOM_PLAN_VALUE}
                    onClick={() => setPaymentPlanName(CUSTOM_PLAN_VALUE)}
                    className={`rounded-xl border p-3 text-left transition-colors ${paymentPlanName === CUSTOM_PLAN_VALUE ? "border-indigo-500 bg-indigo-50 ring-2 ring-indigo-100" : "border-slate-200 hover:border-indigo-200 hover:bg-slate-50"}`}
                  >
                    <span className="flex items-start justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900">Build your own</span>
                      <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${paymentPlanName === CUSTOM_PLAN_VALUE ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-300 text-transparent"}`}>
                        {paymentPlanName === CUSTOM_PLAN_VALUE && <Check className="h-3 w-3" />}
                      </span>
                    </span>
                    <span className="mt-2 block text-xs text-slate-500">Customize milestones, percentages, and payment timing.</span>
                  </button>
                </div>
                {configuredPlan && paymentPlanName !== CUSTOM_PLAN_VALUE && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm">
                    {configuredPlan.description && <p className="mb-2 text-xs text-slate-500">{configuredPlan.description}</p>}
                    <div className="overflow-x-auto">
                      <p className="mb-2 text-xs text-slate-500">{isVillaSelected ? "Percentages apply to the Villa cost before GST. GST is calculated before deducting the advance." : "Each percentage applies to the GST-inclusive remaining amount. GST is shown separately, not added again."}</p>
                      <table className="w-full min-w-[36rem] text-xs">
                        <thead className="border-b text-left text-slate-500">
                          <tr>
                            <th className="px-2 py-2 font-medium">{isVillaSelected ? "Payment schedule" : "Milestone · % of remaining"}</th>
                            <th className="px-2 py-2 text-right font-medium">Amount before GST</th>
                            <th className="px-2 py-2 text-right font-medium">GST amount @{formatShare(gstPercent)}%</th>
                            <th className="px-2 py-2 text-right font-medium">Total including GST</th>
                            {isVillaSelected && <th className="px-2 py-2 font-medium">Due date</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {isVillaSelected && <tr><td className="px-2 py-2">Token Advance</td><td className="px-2 py-2 text-right">{formatCurrencyWithPaise(bookingAdvanceAmount)}</td><td className="px-2 py-2 text-right">{formatCurrencyWithPaise(0)}</td><td className="px-2 py-2 text-right">{formatCurrencyWithPaise(bookingAdvanceAmount)}</td><td className="px-2 py-2">At the time of booking</td></tr>}
                          {configuredPlan.installments.map((installment, index) => {
                            const breakdown = configuredPlanBreakdown[index];
                            return (
                              <React.Fragment key={`${installment.milestone}-${index}`}><tr>
                                <td className="px-2 py-2">
                                  <span className="font-medium">{installment.milestone}</span>
                                  <span className="block text-slate-500">{formatShare(installment.percentage)}%{!isVillaSelected && ` · ${quotationDueLabel(installment)}`}</span>
                                  {installment.description && <span className="block text-slate-500">{installment.description}</span>}
                                </td>
                                <td className="px-2 py-2 text-right">{formatCurrencyWithPaise(breakdown?.amount ?? 0)}</td>
                                <td className="px-2 py-2 text-right">{formatCurrencyWithPaise(breakdown?.gstAmount ?? 0)}</td>
                                <td className="px-2 py-2 text-right font-medium">{formatCurrencyWithPaise(breakdown?.stageDue ?? 0)}</td>
                                {isVillaSelected && <td className="px-2 py-2">{quotationDueLabel(installment)}</td>}
                              </tr></React.Fragment>
                            );
                          })}
                          {isVillaSelected && <tr><td className="px-2 py-2">Corpus Fund{corpusFundAmount == null && <span className="block text-slate-500">Not set on Unit</span>}</td><td className="px-2 py-2 text-right">{corpusFundAmount == null ? "—" : formatCurrencyWithPaise(corpusCharge)}</td><td className="px-2 py-2 text-right">{formatCurrencyWithPaise(0)}</td><td className="px-2 py-2 text-right">{corpusFundAmount == null ? "—" : formatCurrencyWithPaise(corpusCharge)}</td><td className="px-2 py-2">No due date</td></tr>}
                        </tbody>
                        <tfoot className="border-t font-semibold">
                          <tr>
                            <td className="px-2 py-2">{isVillaSelected ? "Total payment schedule" : `Remaining balance (${formatShare(configuredPlan.installments.reduce((sum, item) => sum + item.percentage, 0))}%)`}</td>
                            <td className="px-2 py-2 text-right">{formatCurrencyWithPaise(isVillaSelected ? amountBeforeGst + corpusCharge : remainingAmountBeforeGst)}</td>
                            <td className="px-2 py-2 text-right">{formatCurrencyWithPaise(isVillaSelected ? gstAmount : remainingGstAmount)}</td>
                            <td className="px-2 py-2 text-right">{formatCurrencyWithPaise(isVillaSelected ? paymentPlanTotalAmount : remainingAmount)}</td>
                            {isVillaSelected && <td />}
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </div>
                )}
                {paymentPlanName === CUSTOM_PLAN_VALUE && (
                  <div className="space-y-3 rounded-xl border border-indigo-100 bg-indigo-50/50 p-3">
                    <div className="space-y-2">
                      <Label htmlFor="custom-payment-plan-name">Custom plan name *</Label>
                      <Input
                        id="custom-payment-plan-name"
                        maxLength={120}
                        value={customPlanName}
                        aria-invalid={Boolean(customPlanNameError)}
                        onChange={(event) => setCustomPlanName(event.target.value)}
                        placeholder="e.g. Construction-linked plan"
                      />
                      {customPlanNameError && <p className="text-xs text-rose-700">{customPlanNameError}</p>}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-slate-800">Installments</p>
                        <p className="text-xs text-slate-500">Set each milestone percentage and when it is due.</p>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={customInstallments.length >= 12}
                        onClick={() => {
                          const id = `custom-installment-${++customInstallmentCounter.current}`;
                          setCustomInstallments((current) => [
                            ...current,
                            { id, milestone: "", percentage: Number.NaN, dueDays: 0 },
                          ]);
                        }}
                      >
                        <Plus className="mr-1.5 h-3.5 w-3.5" />Add installment
                      </Button>
                    </div>
                    <div className="space-y-2">
                      {isVillaSelected && <p className="rounded-lg border bg-white p-3 text-xs">Token Advance · Amount: {formatCurrencyWithPaise(bookingAdvanceAmount)} · GST: {formatCurrencyWithPaise(0)} · Total: {formatCurrencyWithPaise(bookingAdvanceAmount)} · At the time of booking</p>}
                      {customInstallments.map((installment, index) => {
                        const errors = customInstallmentErrors[index];
                        return (
                        <div key={installment.id} className="grid gap-2 rounded-lg border bg-white p-3 sm:grid-cols-[minmax(0,1.4fr)_0.7fr_0.8fr_auto] sm:items-start">
                          <div className="space-y-1.5">
                            <Label htmlFor={`${installment.id}-milestone`} className="text-xs">Milestone {index + 1} *</Label>
                            <Input
                              id={`${installment.id}-milestone`}
                              value={installment.milestone}
                              maxLength={120}
                              aria-invalid={Boolean(errors?.milestone)}
                              onChange={(event) => setCustomInstallments((current) => current.map((item) =>
                                item.id === installment.id ? { ...item, milestone: event.target.value } : item
                              ))}
                              placeholder="e.g. On agreement"
                            />
                            {errors?.milestone && <p className="text-xs text-rose-700">{errors.milestone}</p>}
                          </div>
                          <div className="space-y-1.5">
                            <Label htmlFor={`${installment.id}-percentage`} className="text-xs">Percent *</Label>
                            <Input
                              id={`${installment.id}-percentage`}
                              type="number"
                              min="0.01"
                              max="100"
                              step="0.01"
                              aria-invalid={Boolean(errors?.percentage)}
                              value={Number.isFinite(installment.percentage) ? installment.percentage : ""}
                              onChange={(event) => {
                                const percentage = event.target.value === "" ? Number.NaN : Number(event.target.value);
                                setCustomInstallments((current) => current.map((item) =>
                                  item.id === installment.id ? { ...item, percentage } : item
                                ));
                              }}
                            />
                            {errors?.percentage && <p className="text-xs text-rose-700">{errors.percentage}</p>}
                          </div>
                          <div className="space-y-1.5">
                            <Label htmlFor={`${installment.id}-days`} className="text-xs">Due after (days) *</Label>
                            <Input
                              id={`${installment.id}-days`}
                              type="number"
                              min="0"
                              max="3650"
                              step="1"
                              aria-invalid={Boolean(errors?.dueDays)}
                              value={Number.isFinite(installment.dueDays) ? installment.dueDays : ""}
                              onChange={(event) => {
                                const dueDays = event.target.value === "" ? Number.NaN : Number(event.target.value);
                                setCustomInstallments((current) => current.map((item) =>
                                  item.id === installment.id ? { ...item, dueDays } : item
                                ));
                              }}
                            />
                            {errors?.dueDays && <p className="text-xs text-rose-700">{errors.dueDays}</p>}
                          </div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="sm:mt-6"
                            disabled={customInstallments.length <= 1}
                            aria-label={`Remove installment ${index + 1}`}
                            onClick={() => setCustomInstallments((current) => current.filter((item) => item.id !== installment.id))}
                          >
                            Remove
                          </Button>
                          <p className="text-xs text-slate-500 sm:col-span-4">
                            Amount before GST: {formatCurrencyWithPaise(customBreakdown[index]?.amount ?? 0)} · GST amount: {formatCurrencyWithPaise(customBreakdown[index]?.gstAmount ?? 0)} · Total including GST: {formatCurrencyWithPaise(customBreakdown[index]?.stageDue ?? 0)}
                          </p>
                        </div>
                        );
                      })}
                      {isVillaSelected && <p className="rounded-lg border bg-white p-3 text-xs">Corpus Fund · Amount: {corpusFundAmount == null ? "Not set on Unit" : formatCurrencyWithPaise(corpusCharge)} · GST: {formatCurrencyWithPaise(0)} · No due date</p>}
                    </div>
                    <div
                      role="status"
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm ${customPlanTotalExact ? "bg-emerald-100 text-emerald-900" : "bg-rose-100 text-rose-900 ring-2 ring-rose-300"}`}
                    >
                      <span>{isVillaSelected ? "Villa cost allocation" : "Remaining balance allocation"}</span>
                      <span className="font-semibold">{formatShare(customPlanTotal)}% / 100%</span>
                    </div>
                    {!customPlanTotalExact && (
                      <p role="alert" className="text-sm font-medium text-rose-800">{customPlanTotalMessage}</p>
                    )}
                    {customPlanTotalExact && (
                      <div className="rounded-lg border bg-white p-3 text-xs text-slate-700">
                        <p className="font-semibold">{isVillaSelected ? "Total payment schedule" : "Remaining balance (100%)"}</p>
                        <div className="mt-1 grid gap-1 sm:grid-cols-3">
                          <span>Amount before GST: {formatCurrencyWithPaise(isVillaSelected ? amountBeforeGst + corpusCharge : remainingAmountBeforeGst)}</span>
                          <span>GST amount: {formatCurrencyWithPaise(isVillaSelected ? gstAmount : remainingGstAmount)}</span>
                          <span>Total including GST: {formatCurrencyWithPaise(isVillaSelected ? paymentPlanTotalAmount : remainingAmount)}</span>
                        </div>
                        <p className="mt-1 text-slate-500">{isVillaSelected ? "The total includes Token Advance and Corpus Fund." : "GST is included in the remaining amount, not added again."}</p>
                      </div>
                    )}
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm">
                  <span className="font-medium text-emerald-900">Total Payment Plan Amount (Booking Advance + milestones{isVillaSelected ? " + Corpus Fund" : ""})</span>
                  <span className="font-semibold text-emerald-900">{formatCurrencyWithPaise(paymentPlanTotalAmount)}</span>
                </div>
              </div>
              <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <Label htmlFor="quote-terms">Terms and notes</Label>
                <Textarea id="quote-terms" className="min-h-36 resize-y sm:min-h-48" maxLength={5000} value={terms} onChange={(event) => setTerms(event.target.value)} placeholder="Add optional quotation terms or notes…" />
                <p className="text-right text-[10px] text-slate-400">{terms.length} / 5000</p>
              </div>
            </section>
            <DialogFooter className="border-t pt-4">
              <Button type="button" variant="outline" onClick={() => setBuilderOpen(false)}>Exit</Button>
              <Button type="submit" className="bg-indigo-700 hover:bg-indigo-800" disabled={projectsLoading || unitsLoading || !selectedUnitId || !paymentPlanValid || Boolean(corpusFundError) || Boolean(bookingAdvanceError) || Boolean(villaScheduleError)}>
                Generate Quotation Preview
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Quotation Preview</DialogTitle>
            <DialogDescription>Review the details before confirming and saving this quotation.</DialogDescription>
          </DialogHeader>
          <div id="quotation-print-area" className="space-y-5 rounded-md border bg-white p-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
              <div>
                <h2 className="text-xl font-semibold">Quotation</h2>
                <p className="text-sm text-muted-foreground">Prepared for {leadName}</p>
              </div>
              <Badge variant="outline">Preview</Badge>
            </div>
            <div className="grid gap-3 text-sm sm:grid-cols-2">
              <p><span className="text-muted-foreground">Project:</span> {selectedProject?.name || "—"}</p>
              <p><span className="text-muted-foreground">Unit:</span> {selectedUnit?.number || "—"} {selectedUnit?.type || ""}</p>
              <p><span className="text-muted-foreground">Area:</span> {area.toLocaleString("en-IN")} sq ft</p>
              <p><span className="text-muted-foreground">Corpus Fund Amount:</span> {corpusFundAmount == null ? "—" : formatCurrencyWithPaise(corpusFundAmount)}</p>
              {isVillaSelected ? (
                <>
                  <p><span className="text-muted-foreground">Villa type:</span> {villaUnit?.villaType || "—"}</p>
                  <p><span className="text-muted-foreground">Facing:</span> {villaUnit?.facing || "—"}</p>
                </>
              ) : (
                <p><span className="text-muted-foreground">Base rate:</span> {formatCurrencyWithPaise(baseRate)} / sq ft</p>
              )}
            </div>
            <div className="space-y-2 border-y py-4 text-sm">
              {isVillaSelected && villaQuotationPricing ? (
                <>
                  <h3 className="font-semibold">Land Calculation</h3>
                  <div className="flex justify-between"><span>Villa Land Area (Sq. Ft.)</span><span>{villaUnit?.villaLandArea.toLocaleString("en-IN")}</span></div>
                  <div className="flex justify-between"><span>Common Land Area (Sq. Ft.)</span><span>{villaUnit?.commonLandArea.toLocaleString("en-IN")}</span></div>
                  <div className="flex justify-between"><span>Total Villa Land Area</span><span>{villaUnit?.totalVillaLandArea.toLocaleString("en-IN")} sq ft</span></div>
                  <div className="flex justify-between"><span>Land Rate (Per Sq. Ft.)</span><span>{formatCurrencyWithPaise(villaUnit?.landRate || 0)}</span></div>
                  <div className="flex justify-between"><span>Land Discount (Per Sq. Ft.)</span><span>{formatCurrencyWithPaise(Number(landDiscountPerSqFtInput))}</span></div>
                  <div className="flex justify-between"><span>Original Land Cost</span><span>{formatCurrency(villaQuotationPricing.originalLandCost)}</span></div>
                  <div className="flex justify-between"><span>Land Discount Amount</span><span>− {formatCurrency(villaQuotationPricing.landDiscountAmount)}</span></div>
                  <div className="flex justify-between"><span>Final Land Rate</span><span>{formatCurrencyWithPaise(villaQuotationPricing.finalLandRate)} / sq ft</span></div>
                  <div className="flex justify-between"><span>Final Land Cost</span><span>{formatCurrency(villaQuotationPricing.finalLandCost)}</span></div>
                  <h3 className="pt-3 font-semibold">Buildup Calculation</h3>
                  <div className="flex justify-between"><span>Villa Buildup Area (Sq. Ft.)</span><span>{villaUnit?.villaBuildupArea.toLocaleString("en-IN")}</span></div>
                  <div className="flex justify-between"><span>Common Buildup Area (Sq. Ft.)</span><span>{villaUnit?.commonBuildupArea.toLocaleString("en-IN")}</span></div>
                  <div className="flex justify-between"><span>Total Villa Saleable Area</span><span>{villaUnit?.totalVillaSaleableArea.toLocaleString("en-IN")} sq ft</span></div>
                  <div className="flex justify-between"><span>Buildup Area Rate (Per Sq. Ft.)</span><span>{formatCurrencyWithPaise(villaUnit?.buildupRate || 0)}</span></div>
                  <div className="flex justify-between"><span>Buildup Discount (Per Sq. Ft.)</span><span>{formatCurrencyWithPaise(Number(buildupDiscountPerSqFtInput))}</span></div>
                  <div className="flex justify-between"><span>PLC (Per Sq. Ft.)</span><span>{formatCurrencyWithPaise(plcRate)}</span></div>
                  <div className="flex justify-between"><span>Original Buildup Cost</span><span>{formatCurrency(villaQuotationPricing.originalBuildupCost)}</span></div>
                  <div className="flex justify-between"><span>Buildup Discount Amount</span><span>− {formatCurrency(villaQuotationPricing.buildupDiscountAmount)}</span></div>
                  <div className="flex justify-between"><span>Total PLC Amount</span><span>+ {formatCurrency(villaQuotationPricing.totalPlcAmount)}</span></div>
                  <div className="flex justify-between"><span>Final Buildup Rate</span><span>{formatCurrencyWithPaise(villaQuotationPricing.finalBuildupRate)} / sq ft</span></div>
                  <div className="flex justify-between"><span>Final Buildup Cost</span><span>{formatCurrency(villaQuotationPricing.finalBuildupCost)}</span></div>
                  <h3 className="pt-3 font-semibold">Final Quotation Summary</h3>
                  <div className="flex justify-between"><span>Original Villa Cost (Excluding PLC)</span><span>{formatCurrency(villaQuotationPricing.originalVillaCost)}</span></div>
                  <div className="flex justify-between"><span>Total Discount Amount</span><span>− {formatCurrency(villaQuotationPricing.totalDiscountAmount)}</span></div>
                  <div className="flex justify-between"><span>Final Villa Quotation Amount</span><span>{formatCurrencyWithPaise(villaQuotationPricing.finalVillaAmount)}</span></div>
                  <div className="flex justify-between"><span>GST ({gstPercent}%)</span><span>{formatCurrencyWithPaise(gstAmount)}</span></div>
                </>
              ) : (
                <>
                  <div className="flex justify-between"><span>Base price</span><span>{formatCurrency(basePrice)}</span></div>
                  <div className="flex justify-between"><span>Rate after PLC</span><span>{formatCurrencyWithPaise(rateAfterPlc)} / sq ft</span></div>
                  <div className="flex justify-between"><span>PLC total ({formatCurrencyWithPaise(plcRate)} / sq ft)</span><span>{formatCurrency(plc)}</span></div>
                  <div className="flex justify-between"><span>Original total amount</span><span>{formatCurrency(originalTotalAmount)}</span></div>
                  <div className="flex justify-between"><span>Discount ({formatCurrencyWithPaise(discountRate)} / sq ft)</span><span>-{formatCurrency(discount)}</span></div>
                  <div className="flex justify-between"><span>Final rate after discount</span><span>{formatCurrencyWithPaise(finalRate)} / sq ft</span></div>
                  <div className="flex justify-between"><span>Amount before GST</span><span>{formatCurrency(amountBeforeGst)}</span></div>
                  <div className="flex justify-between"><span>GST percentage</span><span>{gstPercent}%</span></div>
                  <div className="flex justify-between"><span>GST amount</span><span>{formatCurrency(gstAmount)}</span></div>
                </>
              )}
              <div className="flex justify-between border-t pt-2 text-base font-semibold"><span>{isVillaSelected && corpusCharge > 0 ? "Villa amount including GST (excludes Corpus Fund)" : "Final payable amount"}</span><span>{formatCurrencyWithPaise(totalPrice)}</span></div>
              {gstPercent > 0
                ? <p className="pt-2 text-xs text-muted-foreground">GST is calculated on the amount after discount and is included in the final payable amount.</p>
                : <p className="pt-2 text-xs text-muted-foreground">Taxes are not configured and are not included in this quotation.</p>}
            </div>
            <div>
              <h3 className="font-semibold">Payment plan: {selectedPlan.name}</h3>
              <div className="mt-2 grid gap-2 rounded-md border bg-slate-50 p-3 text-sm sm:grid-cols-3">
                <div><p className="text-xs text-slate-500">{isVillaSelected ? "Final Villa Quotation Amount (before GST)" : "Total Payment Plan Amount"}</p><p className="font-semibold">{formatCurrencyWithPaise(isVillaSelected ? amountBeforeGst : paymentPlanTotalAmount)}</p></div>
                <div><p className="text-xs text-slate-500">Booking Advance · {bookingAdvanceSourceLabel}</p><p className="font-semibold">{formatCurrencyWithPaise(bookingAdvanceAmount)}</p></div>
                <div><p className="text-xs text-slate-500">{isVillaSelected ? "Remaining Villa amount (excludes GST and additional charges)" : "Remaining amount for milestones"}</p><p className="font-semibold">{formatCurrencyWithPaise(isVillaSelected ? remainingVillaBeforeGst : remainingAmount)}</p></div>
              </div>
              <div className="mt-2 overflow-x-auto rounded-md border">
                <p className="px-2 py-2 text-xs text-slate-500">{isVillaSelected ? "Percentages apply to the Villa cost before GST. GST is calculated before deducting the advance." : "Each percentage applies to the GST-inclusive remaining amount. GST is shown separately, not added again."}</p>
                <table className="w-full min-w-[36rem] text-sm">
                  <thead className="border-b bg-slate-50 text-left text-xs text-slate-500">
                    <tr>
                      <th className="px-2 py-2 font-medium">{isVillaSelected ? "Payment schedule" : "Milestone · % of remaining"}</th>
                      <th className="px-2 py-2 text-right font-medium">Amount before GST</th>
                      <th className="px-2 py-2 text-right font-medium">GST amount @{formatShare(gstPercent)}%</th>
                      <th className="px-2 py-2 text-right font-medium">Total including GST</th>
                      {isVillaSelected && <th className="px-2 py-2 font-medium">Due date</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {isVillaSelected && <tr><td className="px-2 py-2">Token Advance</td><td className="px-2 py-2 text-right">{formatCurrencyWithPaise(bookingAdvanceAmount)}</td><td className="px-2 py-2 text-right">{formatCurrencyWithPaise(0)}</td><td className="px-2 py-2 text-right">{formatCurrencyWithPaise(bookingAdvanceAmount)}</td><td className="px-2 py-2">At the time of booking</td></tr>}
                    {selectedPlan.installments.map((installment, index) => {
                      const breakdown = selectedPlanBreakdown[index];
                      return (
                        <React.Fragment key={`${installment.milestone}-${index}`}><tr>
                          <td className="px-2 py-2">
                            <span>{installment.milestone}</span>
                            <span className="block text-xs text-slate-500">{formatShare(installment.percentage)}%{!isVillaSelected && ` · ${quotationDueLabel(installment)}`}</span>
                            {installment.description && <span className="block text-xs text-slate-500">{installment.description}</span>}
                          </td>
                          <td className="px-2 py-2 text-right">{formatCurrencyWithPaise(breakdown?.amount ?? 0)}</td>
                          <td className="px-2 py-2 text-right">{formatCurrencyWithPaise(breakdown?.gstAmount ?? 0)}</td>
                          <td className="px-2 py-2 text-right font-medium">{formatCurrencyWithPaise(breakdown?.stageDue ?? 0)}</td>
                          {isVillaSelected && <td className="px-2 py-2">{quotationDueLabel(installment)}</td>}
                        </tr></React.Fragment>
                      );
                    })}
                    {isVillaSelected && <tr><td className="px-2 py-2">Corpus Fund{corpusFundAmount == null && <span className="block text-xs text-slate-500">Not set on Unit</span>}</td><td className="px-2 py-2 text-right">{corpusFundAmount == null ? "—" : formatCurrencyWithPaise(corpusCharge)}</td><td className="px-2 py-2 text-right">{formatCurrencyWithPaise(0)}</td><td className="px-2 py-2 text-right">{corpusFundAmount == null ? "—" : formatCurrencyWithPaise(corpusCharge)}</td><td className="px-2 py-2">No due date</td></tr>}
                  </tbody>
                  <tfoot className="border-t font-semibold">
                    <tr>
                      <td className="px-2 py-2">{isVillaSelected ? "Total payment schedule" : `Remaining balance (${formatShare(selectedPlan.installments.reduce((sum, item) => sum + item.percentage, 0))}%)`}</td>
                      <td className="px-2 py-2 text-right">{formatCurrencyWithPaise(isVillaSelected ? amountBeforeGst + corpusCharge : remainingAmountBeforeGst)}</td>
                      <td className="px-2 py-2 text-right">{formatCurrencyWithPaise(isVillaSelected ? gstAmount : remainingGstAmount)}</td>
                      <td className="px-2 py-2 text-right">{formatCurrencyWithPaise(isVillaSelected ? paymentPlanTotalAmount : remainingAmount)}</td>
                      {isVillaSelected && <td />}
                    </tr>
                  </tfoot>
                </table>
              </div>
              <p className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-900">
                <span>Total Payment Plan Amount (Booking Advance + milestones{isVillaSelected ? " + Corpus Fund" : ""})</span>
                <span>{formatCurrencyWithPaise(paymentPlanTotalAmount)}</span>
              </p>
            </div>
            {terms && <p className="whitespace-pre-wrap text-sm"><span className="font-medium">Terms:</span> {terms}</p>}
            <p className="rounded-md bg-amber-50 p-3 text-xs text-amber-900">This quotation does not reserve or change the availability of the selected unit.</p>
          </div>
          <DialogFooter className="gap-2 sm:justify-between">
            <Button type="button" variant="outline" onClick={() => { setPreviewOpen(false); setBuilderOpen(true); }}>Back to edit</Button>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => window.print()}>
                <Printer className="mr-1.5 h-4 w-4" />Print
              </Button>
              <Button type="button" onClick={() => void confirmQuotation()} disabled={isSaving}>
                {isSaving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                Confirm Quotation
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <PdfDocumentPreview preview={pdfPreview} onClose={closePdfPreview} />
      <style>{`
        @media print {
          body * { visibility: hidden !important; }
          #quotation-print-area, #quotation-print-area * { visibility: visible !important; }
          #quotation-print-area {
            position: fixed;
            inset: 0;
            width: 100%;
            max-height: none !important;
            overflow: visible !important;
            border: 0 !important;
            box-shadow: none !important;
          }
        }
      `}</style>
    </Card>
  );
}

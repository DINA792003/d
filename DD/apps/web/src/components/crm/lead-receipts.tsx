"use client";

import * as React from "react";
import { Download, FileCheck2, Loader2, Receipt, RotateCw } from "lucide-react";
import { bookingApi, objectDefinitionApi, receiptApi } from "@/lib/api";
import { quotationPaymentPlanTotal } from "@dct-crm/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { AssignedLayoutDetail } from "@/components/dynamic/assigned-layout-detail";

type Applicant = {
  name?: string;
  salutation?: string;
  email?: string;
  mobileNumber?: string;
};

interface ReceiptBooking {
  id: string;
  bookingNumber: string;
  status: string;
  bookingAmount: number;
  welcomeCallCompletedAt?: string | null;
  welcomeCallNotes?: string | null;
  firstApplicant: Applicant;
  project: { name: string };
  unit: { number: string; area?: number | null; type?: string | null };
  quotation: {
    quotationNumber: string;
    area: number;
    pricePerSqFt: number;
    totalPrice: number;
    paymentPlan?: { bookingAdvanceAmount?: number | null; calculationMode?: string; totalPaymentPlanAmount?: number };
  };
}

interface ReceiptRecord {
  id: string;
  receiptNumber: string;
  lead?: { id: string; leadNumber?: string | null; firstName?: string; lastName?: string };
  receiptDate: string;
  receivedFrom: string;
  amount: number;
  purpose?: "GENERAL" | "BOOKING_ADVANCE";
  paymentMode: string;
  transactionId?: string | null;
  receivedDate: string;
  approvalStatus: "PENDING_APPROVAL" | "APPROVED" | "REJECTED" | "ISSUED";
  kind: "MIS_SUBMISSION" | "CRM_PAYMENT";
  approvalStage: "MIS" | "FINANCE" | "COMPLETED";
  misApprovalStatus?: "PENDING_APPROVAL" | "APPROVED" | "REJECTED" | null;
  misReviewedAt?: string | null;
  misApprovalNote?: string | null;
  misReviewedBy?: { firstName: string; lastName: string } | null;
  financeApprovalStatus?: "PENDING_APPROVAL" | "APPROVED" | "REJECTED" | null;
  financeReviewedAt?: string | null;
  financeApprovalNote?: string | null;
  financeReviewedBy?: { firstName: string; lastName: string } | null;
  approvalNote?: string | null;
  createdBy?: { id: string; firstName: string; lastName: string } | null;
  reviewedBy?: { id: string; firstName: string; lastName: string } | null;
  booking: {
    id: string;
    bookingNumber: string;
    project: { name: string };
    unit: { number: string; area?: number | null };
  };
}

interface RefundRequestRecord {
  id: string;
  amount: number;
  customerName: string;
  customerPhone?: string | null;
  customerEmail?: string | null;
  reason: string;
  refundReference: string;
  status: "PENDING_APPROVAL" | "APPROVED" | "REJECTED";
  submittedAt: string;
  reviewedAt?: string | null;
  reviewedBy?: { firstName: string; lastName: string } | null;
  reviewNote?: string | null;
  booking: { id: string; bookingNumber: string; project: { name: string }; unit: { number: string } };
}

type ReceiptForm = {
  bookingId: string;
  receiptDate: string;
  receivedFrom: string;
  amount: string;
  paymentMode: string;
  transactionId: string;
  receivedDate: string;
};

type PicklistOption = { value: string; label: string; isDefault?: boolean };

const today = () => new Date().toISOString().slice(0, 10);
const currency = (amount: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(amount);
const displayDate = (value: string) =>
  new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" }).format(new Date(value));

function fieldValue(value: unknown) {
  return typeof value === "string" ? value : "";
}

function ReceiptField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs font-medium text-slate-700">{label}</Label>
      {children}
    </div>
  );
}

export function LeadReceipts({
  leadId,
  bookingId,
  receiptPurpose = "GENERAL",
  onReceiptPurposeChange,
  createMode = false,
  onCreateModeChange,
  refundMode = false,
  onRefundModeChange,
}: {
  leadId: string;
  bookingId?: string;
  receiptPurpose?: "GENERAL" | "BOOKING_ADVANCE";
  onReceiptPurposeChange?: (purpose: "GENERAL" | "BOOKING_ADVANCE") => void;
  createMode?: boolean;
  onCreateModeChange?: (open: boolean) => void;
  refundMode?: boolean;
  onRefundModeChange?: (open: boolean) => void;
}) {
  const { toast } = useToast();
  const [bookings, setBookings] = React.useState<ReceiptBooking[]>([]);
  const [receipts, setReceipts] = React.useState<ReceiptRecord[]>([]);
  const [refunds, setRefunds] = React.useState<RefundRequestRecord[]>([]);
  const [paymentModeOptions, setPaymentModeOptions] = React.useState<PicklistOption[]>([]);
  const [refundForm, setRefundForm] = React.useState({ customerName: "", customerPhone: "", customerEmail: "", amount: "", reason: "", refundReference: "" });
  const refundRequestKey = React.useRef("");
  const [form, setForm] = React.useState<ReceiptForm>({
    bookingId: "",
    receiptDate: today(),
    receivedFrom: "",
    amount: "",
    paymentMode: "Bank Transfer",
    transactionId: "",
    receivedDate: today(),
  });
  const [preview, setPreview] = React.useState<ReceiptForm | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [downloadingId, setDownloadingId] = React.useState<string | null>(null);
  const [expandedReceiptId, setExpandedReceiptId] = React.useState<string | null>(null);
  const [welcomeCallNotes, setWelcomeCallNotes] = React.useState("");
  const showCreateFlow = !bookingId || createMode;

  const loadData = React.useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const [bookingResponse, receiptResponse, refundResponse, fieldResponse] = await Promise.all([
        bookingApi.listForLead(leadId),
        receiptApi.listForLead(leadId),
        receiptApi.listRefundsForLead(leadId),
        objectDefinitionApi.fields("Receipt"),
      ]);
      const bookingRows = (bookingResponse.data.data || []) as ReceiptBooking[];
      const paymentModeField = (fieldResponse.data.data || []).find((field: any) => field.name === "paymentMode");
      const configuredPaymentModes = (paymentModeField?.picklistValues || [])
        .filter((option: any) => option.isActive !== false)
        .map((option: any) => ({
          value: String(option.value),
          label: String(option.label || option.value),
          isDefault: option.isDefault === true,
        }));
      setPaymentModeOptions(configuredPaymentModes);
      setBookings(bookingRows);
      setReceipts((receiptResponse.data.data || []) as ReceiptRecord[]);
      setRefunds((refundResponse.data.data || []) as RefundRequestRecord[]);
      setForm((current) => {
        const selected = bookingRows.find((booking) => booking.id === bookingId)
          || bookingRows.find((booking) => booking.id === current.bookingId)
          || bookingRows.find((booking) => booking.status === "RESERVED" || booking.status === "BOOKED")
          || bookingRows[0];
        return {
          ...current,
          bookingId: selected?.id || "",
          receivedFrom: current.receivedFrom || fieldValue(selected?.firstApplicant?.name),
          paymentMode: configuredPaymentModes.some((option: PicklistOption) => option.value === current.paymentMode)
            ? current.paymentMode
            : configuredPaymentModes.find((option: PicklistOption) => option.isDefault)?.value
              || paymentModeField?.defaultValue
              || configuredPaymentModes[0]?.value
              || "",
        };
      });
    } catch (cause) {
      console.error("Failed to load lead receipts:", cause);
      const message = (cause as { response?: { data?: { error?: string } } }).response?.data?.error;
      setLoadError(message || "Receipts could not be loaded. Please retry.");
    } finally {
      setLoading(false);
    }
  }, [bookingId, leadId]);

  React.useEffect(() => {
    void loadData();
  }, [loadData]);

  const selectedBooking = bookings.find((booking) => booking.id === (preview?.bookingId || form.bookingId));
  const refundEligible = selectedBooking?.status === "BOOKED" || selectedBooking?.status === "CONFIRMED";
  const selectedReceipts = receipts.filter((receipt) => receipt.booking.id === selectedBooking?.id);
  const isFirstLeadReceipt = receipts.length === 0;
  const approvedMisReceipt = receipts.some((receipt) => receipt.kind === "MIS_SUBMISSION" && receipt.misApprovalStatus === "APPROVED");
  const approvedTotal = selectedReceipts
    .filter((receipt) => receipt.approvalStatus === "APPROVED" || receipt.approvalStatus === "ISSUED")
    .reduce((total, receipt) => total + receipt.amount, 0);
  const submittedTotal = selectedReceipts
    .filter((receipt) => receipt.approvalStatus === "PENDING_APPROVAL" || receipt.approvalStatus === "APPROVED" || receipt.approvalStatus === "ISSUED")
    .reduce((total, receipt) => total + receipt.amount, 0);
  const pendingTotal = selectedReceipts
    .filter((receipt) => receipt.approvalStatus === "PENDING_APPROVAL")
    .reduce((total, receipt) => total + receipt.amount, 0);
  const selectedRefunds = refunds.filter((refund) => refund.booking.id === selectedBooking?.id);
  const approvedRefunds = selectedRefunds
    .filter((refund) => refund.status === "APPROVED")
    .reduce((total, refund) => total + refund.amount, 0);
  const reservedRefunds = selectedRefunds
    .filter((refund) => refund.status === "APPROVED" || refund.status === "PENDING_APPROVAL")
    .reduce((total, refund) => total + refund.amount, 0);
  const quotationTotal = selectedBooking ? quotationPaymentPlanTotal(selectedBooking.quotation.totalPrice, selectedBooking.quotation.paymentPlan) : 0;
  const remainingBalance = Math.max(0, quotationTotal - approvedTotal + approvedRefunds);
  const availableBalance = Math.max(0, quotationTotal - submittedTotal + approvedRefunds);
  const refundableBalance = Math.max(0, approvedTotal - reservedRefunds);
  const advanceReceipts = selectedReceipts.filter((receipt) =>
    receipt.purpose === "BOOKING_ADVANCE" && receipt.approvalStatus !== "REJECTED");
  const bookingAdvanceAmount = selectedBooking?.quotation.paymentPlan?.bookingAdvanceAmount || 0;
  const bookingAdvanceAvailable = Math.max(
    0,
    bookingAdvanceAmount - advanceReceipts.reduce((total, receipt) => total + receipt.amount, 0),
  );
  const maxReceiptAmount = receiptPurpose === "BOOKING_ADVANCE"
    ? Math.min(availableBalance, bookingAdvanceAvailable)
    : availableBalance;
  const receiptPurposeLabel = receiptPurpose === "BOOKING_ADVANCE" ? "Booking Advance" : "General Payment";
  React.useEffect(() => {
    if (receiptPurpose !== "BOOKING_ADVANCE") return;
    setForm((current) => ({ ...current, amount: maxReceiptAmount > 0 ? String(maxReceiptAmount) : "" }));
  }, [maxReceiptAmount, receiptPurpose, selectedBooking?.id]);
  React.useEffect(() => {
    if (!selectedBooking) return;
    setRefundForm((current) => ({
      ...current,
      customerName: current.customerName || fieldValue(selectedBooking.firstApplicant?.name),
      customerPhone: current.customerPhone || fieldValue(selectedBooking.firstApplicant?.mobileNumber),
      customerEmail: current.customerEmail || fieldValue(selectedBooking.firstApplicant?.email),
    }));
  }, [selectedBooking?.id]);
  const updateField = (name: keyof ReceiptForm, value: string) => {
    setForm((current) => ({ ...current, [name]: value }));
    setPreview(null);
  };

  const generatePreview = () => {
    if (!form.bookingId || !form.receiptDate || !form.receivedDate || !form.receivedFrom.trim() || !form.amount || !form.paymentMode) {
      toast({ title: "Complete the required fields", description: "Enter the payment details before generating the receipt.", variant: "destructive" });
      return;
    }
    const amount = Number(form.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      toast({ title: "Enter a valid amount", description: "The receipt amount must be greater than zero.", variant: "destructive" });
      return;
    }
    if (amount > maxReceiptAmount + 0.005) {
      toast({ title: "Amount exceeds the available balance", description: `Enter an amount up to ${currency(maxReceiptAmount)}.`, variant: "destructive" });
      return;
    }
    setPreview({ ...form });
  };

  const confirmReceipt = async () => {
    if (!preview) return;
    setSaving(true);
    try {
      const response = await receiptApi.createForLead(leadId, {
        ...preview,
        amount: Number(preview.amount),
        purpose: receiptPurpose,
        transactionId: preview.transactionId.trim(),
      });
      const receipt = response.data.data as ReceiptRecord;
      setReceipts((current) => [receipt, ...current]);
      setPreview(null);
      setForm((current) => ({ ...current, amount: "", transactionId: "" }));
      if (bookingId) onCreateModeChange?.(false);
      toast({
        title: receipt.approvalStage === "MIS" ? "Sent to MIS approval" : "Sent to Finance approval",
        description: `${receipt.receiptNumber} was submitted with its quotation and booking details.`,
      });
    } catch (cause) {
      console.error("Failed to submit receipt for approval:", cause);
      const message = (cause as { response?: { data?: { error?: string } } }).response?.data?.error;
      toast({ title: "Could not send for approval", description: message || "Please check the details and try again.", variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const createCustomerReceipt = async () => {
    if (!selectedBooking || maxReceiptAmount <= 0) return;
    if (!form.receivedFrom.trim() || !form.receiptDate || !form.receivedDate || !form.paymentMode) {
      toast({ title: "Complete the required fields", description: "Enter the customer and payment details.", variant: "destructive" });
      return;
    }
    const amount = Number(form.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > maxReceiptAmount + 0.005) {
      toast({ title: "Enter a valid payment amount", description: `Enter an amount up to ${currency(maxReceiptAmount)}.`, variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      const response = await receiptApi.createCustomerReceipt(leadId, selectedBooking.id, {
        receiptDate: form.receiptDate,
        receivedFrom: form.receivedFrom,
        amount,
        purpose: receiptPurpose,
        paymentMode: form.paymentMode,
        transactionId: form.transactionId.trim(),
        receivedDate: form.receivedDate,
      });
      const receipt = response.data.data as ReceiptRecord;
      setReceipts((current) => [receipt, ...current]);
      setForm((current) => ({ ...current, amount: "", transactionId: "" }));
      if (bookingId) onCreateModeChange?.(false);
      toast({ title: "Sent to Finance approval", description: `${receipt.receiptNumber} records a payment of ${currency(receipt.amount)}.` });
    } catch (cause) {
      console.error("Failed to create CRM customer receipt:", cause);
      const message = (cause as { response?: { data?: { error?: string } } }).response?.data?.error;
      toast({ title: "Could not create customer receipt", description: message || "Please check the details and try again.", variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const createRefundRequest = async () => {
    if (!selectedBooking || !refundEligible || refundableBalance <= 0) return;
    const amount = Number(refundForm.amount);
    if (!refundForm.customerName.trim() || !refundForm.reason.trim() || !refundForm.refundReference.trim()
      || !Number.isFinite(amount) || amount <= 0 || amount > refundableBalance + 0.005) {
      toast({ title: "Check the refund details", description: `Enter customer name, reason, reference, and an amount up to ${currency(refundableBalance)}.`, variant: "destructive" });
      return;
    }
    if (!refundRequestKey.current) refundRequestKey.current = crypto.randomUUID();
    setSaving(true);
    try {
      const response = await receiptApi.createRefundRequest(leadId, {
        bookingId: selectedBooking.id,
        requestKey: refundRequestKey.current,
        customerName: refundForm.customerName.trim(),
        customerPhone: refundForm.customerPhone.trim() || null,
        customerEmail: refundForm.customerEmail.trim() || null,
        amount,
        reason: refundForm.reason.trim(),
        refundReference: refundForm.refundReference.trim(),
      });
      const refund = response.data.data as RefundRequestRecord;
      setRefunds((current) => [refund, ...current.filter((item) => item.id !== refund.id)]);
      setRefundForm({ customerName: "", customerPhone: "", customerEmail: "", amount: "", reason: "", refundReference: "" });
      refundRequestKey.current = "";
      if (bookingId) onRefundModeChange?.(false);
      toast({ title: "Refund sent to MIS", description: `${currency(refund.amount)} is pending approval. The booking remains unchanged.` });
    } catch (cause) {
      console.error("Failed to submit refund request:", cause);
      const message = (cause as { response?: { data?: { error?: string } } }).response?.data?.error;
      toast({ title: "Could not request refund", description: message || "Please check the details and try again.", variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const completeWelcomeCall = async () => {
    if (!selectedBooking || remainingBalance > 0.005) return;
    setSaving(true);
    try {
      await bookingApi.completeWelcomeCall(leadId, selectedBooking.id, welcomeCallNotes.trim() || undefined);
      setBookings((current) => current.map((booking) => booking.id === selectedBooking.id
        ? { ...booking, status: "CONFIRMED", welcomeCallCompletedAt: new Date().toISOString(), welcomeCallNotes: welcomeCallNotes.trim() || null }
        : booking));
      toast({ title: "Welcome call completed", description: "The booking is confirmed and the unit is now marked booked." });
      await loadData();
    } catch (cause) {
      console.error("Failed to complete booking welcome call:", cause);
      const message = (cause as { response?: { data?: { error?: string } } }).response?.data?.error;
      toast({ title: "Could not complete welcome call", description: message || "Please try again.", variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const downloadReceipt = async (receipt: ReceiptRecord) => {
    setDownloadingId(receipt.id);
    try {
      const response = await receiptApi.downloadPdf(leadId, receipt.id);
      const url = URL.createObjectURL(response.data);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${receipt.receiptNumber}.pdf`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (cause) {
      console.error("Failed to download receipt PDF:", cause);
      toast({ title: "Could not download receipt", description: "Please try again.", variant: "destructive" });
    } finally {
      setDownloadingId(null);
    }
  };

  const errorMessage = loadError;
  if (loading) {
    return <Card><CardContent className="flex items-center justify-center gap-2 py-12 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />Loading receipts…</CardContent></Card>;
  }

  return (
    <div className="space-y-4">
      {errorMessage && (
        <Card id="booking-refund-requests">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
            <p className="text-sm text-rose-700">{errorMessage}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => void loadData()}><RotateCw className="mr-2 h-4 w-4" />Retry</Button>
          </CardContent>
        </Card>
      )}

      {showCreateFlow && (!bookingId || !preview) && (
        <ReceiptCreateDialog
          open={Boolean(bookingId && createMode)}
          onOpenChange={(open) => {
            if (!open) {
              setPreview(null);
              onCreateModeChange?.(false);
            }
          }}
        >
        <Card>
          <CardHeader className="border-b bg-slate-50/70 px-4 py-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Receipt className="h-4 w-4 text-rose-700" />
                {approvedMisReceipt ? "Customer Payment & Welcome Call" : "Create Receipt"}
              </CardTitle>
              {bookingId && onCreateModeChange && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setPreview(null);
                    onCreateModeChange(false);
                  }}
                >
                  Back to Receipts
                </Button>
              )}
            </div>
            <p className="text-xs text-slate-500">
              {approvedMisReceipt
                ? "Record the remaining customer payment after MIS approval. Each receipt then goes to Finance for approval."
                : isFirstLeadReceipt
                  ? "Enter the payment details, generate a preview, then send the first receipt to MIS."
                  : "Enter the payment details, generate a preview, then send this subsequent receipt directly to Finance."}
            </p>
          </CardHeader>
          <CardContent className="space-y-5 p-4">
          {bookings.length === 0 ? (
            <div className="rounded-md border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center">
              <p className="text-sm font-medium text-slate-800">A booking is needed first</p>
              <p className="mt-1 text-xs text-slate-500">Create a booking for this lead before recording a payment receipt.</p>
            </div>
          ) : (
            <>
              <ReceiptField label="Booking">
                <select
                  aria-label="Booking"
                  disabled={Boolean(bookingId)}
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-[13px]"
                  value={form.bookingId}
                  onChange={(event) => {
                    const booking = bookings.find((item) => item.id === event.target.value);
                    updateField("bookingId", event.target.value);
                    if (booking) setForm((current) => ({ ...current, bookingId: booking.id, receivedFrom: fieldValue(booking.firstApplicant?.name) }));
                    setPreview(null);
                  }}
                >
                  {bookings.map((booking) => <option key={booking.id} value={booking.id}>{booking.bookingNumber} · Plot {booking.unit.number} · {booking.status}</option>)}
                </select>
              </ReceiptField>
              <ReceiptField label="Payment Purpose">
                <Input value={receiptPurposeLabel} readOnly aria-label="Payment Purpose" />
              </ReceiptField>

              {selectedBooking?.status === "CONFIRMED" ? (
                <div className="rounded-md border border-emerald-200 bg-emerald-50 p-4">
                  <p className="text-sm font-semibold text-emerald-900">
                    {remainingBalance > 0.005 ? "Booking remains confirmed after an approved refund" : "Payment complete — welcome call successful"}
                  </p>
                  <p className="mt-1 text-xs text-emerald-800">
                    Booking {selectedBooking.bookingNumber} remains confirmed. Net paid {currency(Math.max(0, approvedTotal - approvedRefunds))}; outstanding {currency(remainingBalance)}. The unit is marked booked.
                    {selectedBooking.welcomeCallCompletedAt ? ` Completed ${displayDate(selectedBooking.welcomeCallCompletedAt)}.` : ""}
                  </p>
                </div>
              ) : approvedMisReceipt ? (
                <>
                  <div className="grid gap-3 rounded-md border bg-slate-50 p-4 sm:grid-cols-2 lg:grid-cols-4">
                    <ReceiptSummary label="Payment Plan Total" value={currency(quotationTotal)} />
                    <ReceiptSummary label="Paid and Approved" value={currency(approvedTotal)} />
                    <ReceiptSummary label="Pending Approval" value={currency(pendingTotal)} />
                    <ReceiptSummary label="Remaining Balance" value={currency(remainingBalance)} emphasized />
                  </div>
                  {remainingBalance > 0.005 ? (
                    maxReceiptAmount > 0.005 ? (
                    <div className="space-y-4">
                      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                        <ReceiptField label="Receipt Date">
                          <Input type="date" value={form.receiptDate} onChange={(event) => updateField("receiptDate", event.target.value)} />
                        </ReceiptField>
                        <ReceiptField label="Received With Thanks From">
                          <Input value={form.receivedFrom} onChange={(event) => updateField("receivedFrom", event.target.value)} placeholder="Customer name" maxLength={200} />
                        </ReceiptField>
                        <ReceiptField label={receiptPurpose === "BOOKING_ADVANCE" ? "Booking Advance Amount (INR)" : "Amount Received (INR)"}>
                          <CurrencyInput min="0.01" max={maxReceiptAmount} step="0.01" value={form.amount} onChange={(event) => updateField("amount", event.target.value)} placeholder={`Up to ${currency(maxReceiptAmount)}`} />
                        </ReceiptField>
                        <ReceiptField label="Mode of Payment">
                          <select
                            aria-label="Mode of Payment"
                            className="h-9 w-full rounded-md border border-input bg-background px-3 text-[13px]"
                            value={form.paymentMode}
                            onChange={(event) => updateField("paymentMode", event.target.value)}
                          >
                            <option value="">Select a payment mode</option>
                            {paymentModeOptions.map((mode) => <option key={mode.value} value={mode.value}>{mode.label}</option>)}
                          </select>
                        </ReceiptField>
                        <ReceiptField label="Transaction ID (optional)">
                          <Input value={form.transactionId} onChange={(event) => updateField("transactionId", event.target.value)} placeholder="Optional payment transaction ID" maxLength={120} />
                        </ReceiptField>
                        <ReceiptField label="Received Date">
                          <Input type="date" value={form.receivedDate} onChange={(event) => updateField("receivedDate", event.target.value)} />
                        </ReceiptField>
                      </div>
                      <div className="flex justify-end border-t pt-4">
                        <Button type="button" disabled={saving || maxReceiptAmount <= 0.005} onClick={() => void createCustomerReceipt()} className="bg-rose-700 text-white hover:bg-rose-800">
                          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileCheck2 className="mr-2 h-4 w-4" />}
                          {saving ? "Sending…" : "Send to Finance"}
                        </Button>
                      </div>
                      <p className="text-xs text-slate-500">Record a full or partial payment. Each approved receipt updates the overall balance and installment progress.</p>
                    </div>
                    ) : (
                      <div className="rounded-md border border-amber-200 bg-amber-50 p-4">
                        <p className="text-sm font-semibold text-amber-900">Waiting for Finance approval</p>
                        <p className="mt-1 text-xs text-amber-800">Submitted receipt amounts are reserved until Finance approves or rejects them.</p>
                      </div>
                    )
                  ) : (
                    <div className="space-y-4 rounded-md border border-emerald-200 bg-emerald-50 p-4">
                      <div>
                        <p className="text-sm font-semibold text-emerald-900">Full quotation amount received</p>
                        <p className="mt-1 text-xs text-emerald-800">Complete the customer welcome call to confirm this booking.</p>
                      </div>
                      <ReceiptField label="Welcome Call Notes (optional)">
                        <Textarea value={welcomeCallNotes} onChange={(event) => setWelcomeCallNotes(event.target.value)} maxLength={1000} placeholder="Add a short call outcome note" />
                      </ReceiptField>
                      <div className="flex justify-end">
                        <Button type="button" disabled={saving} onClick={() => void completeWelcomeCall()} className="bg-emerald-700 text-white hover:bg-emerald-800">
                          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileCheck2 className="mr-2 h-4 w-4" />}
                          {saving ? "Saving…" : "Mark Welcome Call Successful"}
                        </Button>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="space-y-4">
                  {selectedBooking?.status !== "RESERVED" && selectedBooking?.status !== "BOOKED" ? (
                    <p className="rounded-md border bg-slate-50 p-4 text-sm text-slate-600">This booking is not active and cannot receive a receipt.</p>
                  ) : (
                    <>
                      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                        <ReceiptField label="Receipt Date">
                          <Input type="date" value={form.receiptDate} onChange={(event) => updateField("receiptDate", event.target.value)} />
                        </ReceiptField>
                        <ReceiptField label="Received With Thanks From">
                          <Input value={form.receivedFrom} onChange={(event) => updateField("receivedFrom", event.target.value)} placeholder="Customer name" maxLength={200} />
                        </ReceiptField>
                        <ReceiptField label={receiptPurpose === "BOOKING_ADVANCE" ? "Booking Advance Amount (INR)" : "Amount (INR)"}>
                          <CurrencyInput min="0.01" max={maxReceiptAmount} step="0.01" value={form.amount} onChange={(event) => updateField("amount", event.target.value)} placeholder={`Up to ${currency(maxReceiptAmount)}`} />
                        </ReceiptField>
                        <ReceiptField label="Mode of Payment">
                          <select
                            aria-label="Mode of Payment"
                            className="h-9 w-full rounded-md border border-input bg-background px-3 text-[13px]"
                            value={form.paymentMode}
                            onChange={(event) => updateField("paymentMode", event.target.value)}
                          >
                            <option value="">Select a payment mode</option>
                            {paymentModeOptions.map((mode) => <option key={mode.value} value={mode.value}>{mode.label}</option>)}
                          </select>
                        </ReceiptField>
                        <ReceiptField label="Transaction ID (optional)">
                          <Input value={form.transactionId} onChange={(event) => updateField("transactionId", event.target.value)} placeholder="Optional payment transaction ID" maxLength={120} />
                        </ReceiptField>
                        <ReceiptField label="Received Date">
                          <Input type="date" value={form.receivedDate} onChange={(event) => updateField("receivedDate", event.target.value)} />
                        </ReceiptField>
                      </div>
                      <div className="flex justify-end border-t pt-4">
                        <Button type="button" disabled={maxReceiptAmount <= 0.005} onClick={generatePreview} className="bg-rose-700 text-white hover:bg-rose-800">
                          <FileCheck2 className="mr-2 h-4 w-4" />Generate Receipt
                        </Button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </>
          )}
          </CardContent>
        </Card>
        </ReceiptCreateDialog>
      )}

      {(!bookingId || refundMode) && (
        <ReceiptCreateDialog
          open={Boolean(bookingId && refundMode)}
          onOpenChange={(open) => {
            if (!open) onRefundModeChange?.(false);
          }}
        >
        <Card>
        <CardHeader className="border-b px-4 py-3">
          <CardTitle className="flex items-center gap-2 text-base"><RotateCw className="h-4 w-4 text-rose-700" />Refund Requests</CardTitle>
          <p className="text-xs text-slate-500">Refunds are sent to MIS for approval. Payment balances change only after approval; a refund never cancels the booking.</p>
        </CardHeader>
        <CardContent className="space-y-4 p-4">
          {refundEligible ? (
            refundableBalance > 0.005 ? (
              <>
                <p className="text-sm text-slate-700">Available approved paid balance: <strong>{currency(refundableBalance)}</strong></p>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <ReceiptField label="Customer Name">
                    <Input required maxLength={200} value={refundForm.customerName} onChange={(event) => setRefundForm((current) => ({ ...current, customerName: event.target.value }))} placeholder="Customer name" />
                  </ReceiptField>
                  <ReceiptField label="Customer Phone">
                    <Input maxLength={40} value={refundForm.customerPhone} onChange={(event) => setRefundForm((current) => ({ ...current, customerPhone: event.target.value }))} placeholder="Phone number" />
                  </ReceiptField>
                  <ReceiptField label="Customer Email">
                    <Input type="email" maxLength={254} value={refundForm.customerEmail} onChange={(event) => setRefundForm((current) => ({ ...current, customerEmail: event.target.value }))} placeholder="Email address" />
                  </ReceiptField>
                  <ReceiptField label="Refund Amount">
                    <CurrencyInput required min="0.01" max={refundableBalance} step="0.01" value={refundForm.amount} onChange={(event) => setRefundForm((current) => ({ ...current, amount: event.target.value }))} placeholder={`Up to ${currency(refundableBalance)}`} />
                  </ReceiptField>
                  <ReceiptField label="Refund Reference">
                    <Input required maxLength={120} value={refundForm.refundReference} onChange={(event) => setRefundForm((current) => ({ ...current, refundReference: event.target.value }))} placeholder="Unique refund reference" />
                  </ReceiptField>
                  <ReceiptField label="Reason">
                    <Input required maxLength={1000} value={refundForm.reason} onChange={(event) => setRefundForm((current) => ({ ...current, reason: event.target.value }))} placeholder="Reason for refund" />
                  </ReceiptField>
                </div>
                <div className="flex justify-end border-t pt-3">
                  <Button type="button" disabled={saving} onClick={() => void createRefundRequest()} className="bg-rose-700 text-white hover:bg-rose-800">
                    {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileCheck2 className="mr-2 h-4 w-4" />}
                    {saving ? "Sending…" : "Request Refund"}
                  </Button>
                </div>
              </>
            ) : (
              <p className="text-sm text-slate-600">No confirmed paid balance is currently available to refund.</p>
            )
          ) : (
            <p className="text-sm text-slate-600">Refunds can be requested for MIS-approved bookings with approved payments.</p>
          )}
          {selectedRefunds.length > 0 && (
            <div className="divide-y rounded-md border">
              {selectedRefunds.map((refund) => (
                <div key={refund.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-slate-800">{refund.refundReference} · {refund.customerName}</p>
                    <p className="text-xs text-slate-500">{refund.reason} · {displayDate(refund.submittedAt)}</p>
                    {refund.reviewedBy && (
                      <p className="text-xs text-slate-500">
                        Reviewed by {[refund.reviewedBy.firstName, refund.reviewedBy.lastName].filter(Boolean).join(" ")}
                        {refund.reviewedAt ? ` · ${displayDate(refund.reviewedAt)}` : ""}
                      </p>
                    )}
                    {refund.reviewNote && <p className="text-xs text-slate-500">MIS: {refund.reviewNote}</p>}
                  </div>
                  <span className="text-sm font-semibold">{currency(refund.amount)}</span>
                  <Badge variant={refund.status === "APPROVED" ? "default" : refund.status === "REJECTED" ? "destructive" : "secondary"}>{refund.status.replaceAll("_", " ")}</Badge>
                </div>
              ))}
            </div>
          )}
        </CardContent>
        </Card>
        </ReceiptCreateDialog>
      )}

      {showCreateFlow && preview && selectedBooking && (
        <ReceiptCreateDialog
          open={Boolean(bookingId && createMode)}
          onOpenChange={(open) => {
            if (!open) setPreview(null);
          }}
        >
        <Card className="overflow-hidden border-rose-200">
          <div className="border-b bg-rose-50 px-5 py-4 text-center">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-rose-700">Receipt Preview</p>
            <h2 className="mt-1 text-xl font-bold text-slate-900">{selectedBooking.project.name}</h2>
            <p className="mt-1 text-sm text-slate-600">{receiptPurposeLabel} Receipt · {selectedBooking.bookingNumber}</p>
          </div>
          <CardContent className="p-5">
            <div className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
              <ReceiptSummary label="Receipt Date" value={preview.receiptDate} date />
              <ReceiptSummary label="Received With Thanks From" value={preview.receivedFrom} />
              <ReceiptSummary label="Payment Purpose" value={receiptPurposeLabel} />
              <ReceiptSummary label="Plot No." value={selectedBooking.unit.number} />
              <ReceiptSummary label="Area" value={selectedBooking.unit.area ? `${selectedBooking.unit.area.toLocaleString("en-IN")} sq ft` : "—"} />
              <ReceiptSummary label="Rate" value={currency(selectedBooking.quotation.pricePerSqFt)} />
              <ReceiptSummary label="Amount Received" value={currency(Number(preview.amount))} emphasized />
              <ReceiptSummary label="Mode of Payment" value={preview.paymentMode} />
              <ReceiptSummary label="Transaction ID" value={preview.transactionId || "—"} />
              <ReceiptSummary label="Received Date" value={preview.receivedDate} date />
              <ReceiptSummary label="Payment Plan Total" value={currency(quotationTotal)} />
            </div>
            <p className="mt-5 rounded-md bg-slate-50 p-3 text-xs leading-5 text-slate-600">
              {isFirstLeadReceipt
                ? "The first receipt, quotation, and booking details will be sent to MIS. After MIS approval, it moves to Finance."
                : "This subsequent receipt will be sent directly to Finance for review."}
            </p>
            <div className="mt-4 flex justify-end">
              <Button type="button" disabled={saving} onClick={() => void confirmReceipt()} className="bg-rose-700 text-white hover:bg-rose-800">
                {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileCheck2 className="mr-2 h-4 w-4" />}
                {saving ? "Sending…" : isFirstLeadReceipt ? "Send to MIS" : "Send to Finance"}
              </Button>
            </div>
          </CardContent>
        </Card>
        </ReceiptCreateDialog>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3 border-b px-4 py-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Receipt className="h-4 w-4 text-slate-600" />Receipts
            <Badge variant="secondary" className="ml-1">{receipts.length}</Badge>
          </CardTitle>
          {bookingId && onCreateModeChange && (
            <div className="flex flex-wrap gap-2">
              {onRefundModeChange && (
                <Button type="button" size="sm" variant="outline" onClick={() => onRefundModeChange(true)}>
                  <RotateCw className="mr-1.5 h-4 w-4" />Request Refund
                </Button>
              )}
              <Button type="button" size="sm" onClick={() => {
                onReceiptPurposeChange?.("GENERAL");
                onCreateModeChange(true);
              }}>
                <Receipt className="mr-1.5 h-4 w-4" />Create Receipt
              </Button>
            </div>
          )}
        </CardHeader>
        <CardContent className="p-0">
          {receipts.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-slate-500">No receipts have been submitted for this lead.</p>
          ) : (
            <div className="divide-y">
              {receipts.map((receipt) => (
                <div key={receipt.id}>
                  <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                    <div className="flex h-9 w-9 items-center justify-center rounded-md bg-rose-50 text-rose-700"><Receipt className="h-4 w-4" /></div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-slate-900">{receipt.receiptNumber} <span className="font-normal text-slate-500">· {receipt.booking.bookingNumber}</span></p>
                      <p className="mt-0.5 text-xs text-slate-500">Plot {receipt.booking.unit.number} · {receipt.receivedFrom} · {receipt.purpose === "BOOKING_ADVANCE" ? "Booking Advance · " : ""}{receipt.paymentMode} · {displayDate(receipt.receivedDate)}</p>
                    </div>
                    <p className="text-sm font-semibold text-slate-900">{currency(receipt.amount)}</p>
                    <Badge variant={receipt.approvalStatus === "APPROVED" || receipt.approvalStatus === "ISSUED" ? "default" : "secondary"}>
                      {receipt.kind === "CRM_PAYMENT" ? "Customer payment" : "MIS submission"} · {
                        receipt.approvalStage === "MIS" ? "Pending MIS"
                          : receipt.approvalStage === "FINANCE" ? "Pending Finance"
                            : receipt.approvalStatus
                      }
                    </Badge>
                    {(receipt.misReviewedAt || receipt.financeReviewedAt) && (
                      <p className="w-full pl-12 text-xs text-slate-500">
                        {receipt.misReviewedAt
                          ? `MIS ${receipt.misApprovalStatus?.toLowerCase()}${receipt.misReviewedBy ? ` by ${receipt.misReviewedBy.firstName} ${receipt.misReviewedBy.lastName}` : ""}`
                          : ""}
                        {receipt.misReviewedAt && receipt.financeReviewedAt ? " · " : ""}
                        {receipt.financeReviewedAt
                          ? `Finance ${receipt.financeApprovalStatus?.toLowerCase()}${receipt.financeReviewedBy ? ` by ${receipt.financeReviewedBy.firstName} ${receipt.financeReviewedBy.lastName}` : ""}`
                          : ""}
                      </p>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-expanded={expandedReceiptId === receipt.id}
                      onClick={() => setExpandedReceiptId((current) => current === receipt.id ? null : receipt.id)}
                    >
                      {expandedReceiptId === receipt.id ? "Hide details" : "View details"}
                    </Button>
                    {(receipt.approvalStatus === "APPROVED" || receipt.approvalStatus === "ISSUED") && (
                      <Button type="button" size="sm" variant="outline" disabled={downloadingId === receipt.id} onClick={() => void downloadReceipt(receipt)}>
                        {downloadingId === receipt.id ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
                        PDF
                      </Button>
                    )}
                  </div>
                  {expandedReceiptId === receipt.id && (
                    <div className="border-t bg-slate-50/50 px-4 py-4">
                      <AssignedLayoutDetail objectName="Receipt" data={{ ...receipt, lead: receipt.lead ?? { id: leadId } }} />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function ReceiptCreateDialog({
  open,
  onOpenChange,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: React.ReactNode;
}) {
  if (!open) return <>{children}</>;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="crm-sky flex max-h-[min(92vh,900px)] flex-col overflow-hidden border-sky-100 bg-white p-0 sm:max-w-4xl [&_button.border]:border-sky-200 [&_button.border]:text-[#075d91] [&_label]:font-semibold [&_label]:text-[#1479a8] [&_input]:border-sky-200 [&_select]:border-sky-200 [&_textarea]:border-sky-200">
        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">{children}</div>
      </DialogContent>
    </Dialog>
  );
}

function ReceiptSummary({ label, value, date = false, emphasized = false }: { label: string; value: string; date?: boolean; emphasized?: boolean }) {
  const formatted = date ? displayDate(value) : value;
  return (
    <div className="border-b border-slate-100 pb-2">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`mt-1 text-sm ${emphasized ? "font-bold text-rose-700" : "font-medium text-slate-800"}`}>{formatted}</p>
    </div>
  );
}

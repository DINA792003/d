"use client";

import * as React from "react";
import { CalendarClock, CheckCircle2, Loader2, Receipt, RotateCw } from "lucide-react";
import { quotationPaymentPlanTotal, quotationScheduleAmounts } from "@dct-crm/shared";
import { bookingApi, receiptApi } from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { crmDateToUtcStart } from "@dct-crm/shared";
import { dateKey, formatDate, getTenantTimezone } from "@/lib/date-format";
import { AssignedLayoutDetail } from "@/components/dynamic/assigned-layout-detail";

interface Installment {
  milestone: string;
  percentage: number;
  dueMonths?: number;
  dueDays?: number | null;
  dueText?: string | null;
  description?: string | null;
  raiseDemandEnabled?: boolean;
  amount?: number;
  stageDue?: number;
  amountBeforeGst?: number;
  gstAmount?: number;
  kind?: string;
}

interface InstallmentBooking {
  id: string;
  bookingNumber: string;
  status: string;
  createdAt: string;
  firstApplicant?: { name?: string };
  quotation: {
    id: string;
    quotationNumber: string;
    totalPrice: number;
    gstPercent?: number;
    gstAmount?: number;
    paymentPlanName: string;
    paymentPlan: {
      bookingAdvanceAmount?: number;
      remainingAmount?: number;
      calculationMode?: string;
      totalPaymentPlanAmount?: number;
      installments?: Installment[];
    };
  };
}

interface InstallmentReceipt {
  id: string;
  receiptNumber: string;
  receiptDate: string;
  receivedFrom: string;
  amount: number;
  paymentMode: string;
  transactionId?: string | null;
  createdById?: string;
  createdAt?: string;
  createdBy?: { id: string; firstName: string; lastName: string } | null;
  kind: "MIS_SUBMISSION" | "CRM_PAYMENT";
  purpose?: "GENERAL" | "BOOKING_ADVANCE";
  installmentIndex?: number | null;
  approvalStatus: "PENDING_APPROVAL" | "APPROVED" | "REJECTED" | "ISSUED";
  approvalStage?: "MIS" | "FINANCE" | "COMPLETED";
  receivedDate: string;
  booking: { id: string };
}

interface InstallmentRefund {
  amount: number;
  status: "PENDING_APPROVAL" | "APPROVED" | "REJECTED";
  booking: { id: string };
}

interface ScheduleRow extends Installment {
  index: number;
  amount: number;
  paid: number;
  dueDate: Date | null;
}

const today = () => dateKey(new Date());
const currency = (amount: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(amount);
const displayDate = (value: Date | string) => formatDate(value);

export function LeadInstallments({
  leadId,
  bookingId: fixedBookingId,
  onCreateAdvanceReceipt,
}: {
  leadId: string;
  bookingId?: string;
  onCreateAdvanceReceipt?: () => void;
}) {
  const { toast } = useToast();
  const [bookings, setBookings] = React.useState<InstallmentBooking[]>([]);
  const [receipts, setReceipts] = React.useState<InstallmentReceipt[]>([]);
  const [refunds, setRefunds] = React.useState<InstallmentRefund[]>([]);
  const [bookingId, setBookingId] = React.useState(fixedBookingId || "");
  const [expandedInstallmentKey, setExpandedInstallmentKey] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState("");

  const loadData = React.useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const [bookingResponse, receiptResponse, refundResponse] = await Promise.all([
        bookingApi.listForLead(leadId),
        receiptApi.listForLead(leadId),
        receiptApi.listRefundsForLead(leadId),
      ]);
      const bookingRows = (bookingResponse.data.data || []) as InstallmentBooking[];
      const receiptRows = (receiptResponse.data.data || []) as InstallmentReceipt[];
      setBookings(bookingRows);
      setReceipts(receiptRows);
      setRefunds((refundResponse.data.data || []) as InstallmentRefund[]);
      if (fixedBookingId) {
        setBookingId(fixedBookingId);
      } else {
        setBookingId((current) => bookingRows.some((booking) => booking.id === current)
          ? current
          : bookingRows.find((booking) => booking.status === "RESERVED" || booking.status === "BOOKED")?.id || bookingRows[0]?.id || "");
      }
    } catch (cause) {
      console.error("Failed to load installment schedule:", cause);
      const message = (cause as { response?: { data?: { error?: string } } }).response?.data?.error;
      setLoadError(message || "Installments could not be loaded. Please retry.");
    } finally {
      setLoading(false);
    }
  }, [fixedBookingId, leadId]);

  React.useEffect(() => {
    void loadData();
  }, [loadData]);

  const booking = bookings.find((item) => item.id === bookingId);
  const bookingReceipts = receipts
    .filter((receipt) => receipt.booking.id === bookingId && (receipt.approvalStatus === "APPROVED" || receipt.approvalStatus === "ISSUED"))
    .sort((a, b) => new Date(a.receivedDate).getTime() - new Date(b.receivedDate).getTime());
  const advanceReceipts = receipts.filter((receipt) =>
    receipt.booking.id === bookingId
    && receipt.purpose === "BOOKING_ADVANCE"
    && receipt.approvalStatus !== "REJECTED");
  const plan = booking?.quotation.paymentPlan?.installments || [];
  const bookingAdvanceAmount = booking?.quotation.paymentPlan?.bookingAdvanceAmount ?? 0;
  const bookingAdvancePaid = advanceReceipts
    .filter((receipt) => receipt.approvalStatus === "APPROVED" || receipt.approvalStatus === "ISSUED")
    .reduce((total, receipt) => total + receipt.amount, 0);
  const bookingAdvanceReserved = advanceReceipts.reduce((total, receipt) => total + receipt.amount, 0);
  const bookingAdvanceAvailable = Math.max(0, bookingAdvanceAmount - bookingAdvanceReserved);
  const remainingAmount = booking?.quotation.paymentPlan?.remainingAmount
    ?? Math.max(0, (booking?.quotation.totalPrice || 0) - bookingAdvanceAmount);
  const scheduleAmounts = quotationScheduleAmounts(remainingAmount, plan.map((installment) => installment.percentage));
  const schedule: ScheduleRow[] = plan.map((installment, index) => {
    const noDueDate = Boolean(installment.dueText?.trim()) || (installment.kind === "CORPUS_FUND" && installment.dueDays == null && installment.dueMonths == null);
    const bookingDay = dateKey(booking!.createdAt);
    const dueDate = new Date(`${bookingDay}T00:00:00.000Z`);
    if (installment.dueDays != null && Number.isFinite(installment.dueDays)) {
      dueDate.setUTCDate(dueDate.getUTCDate() + installment.dueDays);
    } else {
      dueDate.setUTCMonth(dueDate.getUTCMonth() + (installment.dueMonths || 0));
    }
    const dueDateInTenantTimezone = crmDateToUtcStart(dueDate.toISOString().slice(0, 10), getTenantTimezone());
    return {
      ...installment,
      index,
      amount: installment.stageDue ?? installment.amount ?? scheduleAmounts[index] ?? 0,
      paid: 0,
      dueDate: noDueDate ? null : dueDateInTenantTimezone,
    };
  });
  for (const receipt of bookingReceipts) {
    if (receipt.purpose === "BOOKING_ADVANCE") continue;
    if (receipt.kind === "CRM_PAYMENT" && receipt.installmentIndex != null) {
      const row = schedule.find((item) => item.index === receipt.installmentIndex);
      if (row) row.paid += receipt.amount;
      continue;
    }
    let unallocated = receipt.amount;
    for (const row of schedule) {
      if (unallocated <= 0.005) break;
      const payment = Math.min(Math.max(0, row.amount - row.paid), unallocated);
      row.paid += payment;
      unallocated -= payment;
    }
  }
  let refundToAllocate = refunds
    .filter((refund) => refund.booking.id === bookingId && refund.status === "APPROVED")
    .reduce((sum, refund) => sum + refund.amount, 0);
  for (let index = schedule.length - 1; index >= 0 && refundToAllocate > 0.005; index -= 1) {
    const reduction = Math.min(schedule[index].paid, refundToAllocate);
    schedule[index].paid -= reduction;
    refundToAllocate -= reduction;
  }
  const totalPaid = Math.max(0, bookingReceipts.reduce((sum, receipt) => sum + receipt.amount, 0)
    - refunds
      .filter((refund) => refund.booking.id === bookingId && refund.status === "APPROVED")
      .reduce((sum, refund) => sum + refund.amount, 0));
  const paymentPlanTotal = booking ? quotationPaymentPlanTotal(booking.quotation.totalPrice, booking.quotation.paymentPlan) : 0;
  const villaCostSchedule = booking?.quotation.paymentPlan?.calculationMode === "VILLA_COST_V1";
  const outstanding = Math.max(0, paymentPlanTotal - totalPaid);
  if (loading) {
    return <Card><CardContent className="flex items-center justify-center gap-2 py-12 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />Loading installments…</CardContent></Card>;
  }

  return (
    <div className="space-y-4">
      {loadError && (
        <Card><CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
          <p className="text-sm text-rose-700">{loadError}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void loadData()}><RotateCw className="mr-2 h-4 w-4" />Retry</Button>
        </CardContent></Card>
      )}
      <Card>
        <CardHeader className="border-b bg-slate-50/70 px-4 py-3">
          <CardTitle className="flex items-center gap-2 text-base"><CalendarClock className="h-4 w-4 text-indigo-700" />Installment Schedule</CardTitle>
          <p className="text-xs text-slate-500">View each quotation milestone and record payments against its outstanding amount.</p>
        </CardHeader>
        <CardContent className="space-y-4 p-4">
          {bookings.length === 0 ? (
            <p className="rounded-md border border-dashed p-8 text-center text-sm text-slate-500">A booking is needed before installments can be tracked.</p>
          ) : (
            <>
              {!fixedBookingId && <div className="space-y-1.5">
                <Label className="text-xs font-medium text-slate-700">Booking</Label>
                <select
                  aria-label="Booking"
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-[13px]"
                  value={bookingId}
                  onChange={(event) => {
                    const nextBookingId = event.target.value;
                    setBookingId(nextBookingId);
                  }}
                >
                  {bookings.map((item) => <option key={item.id} value={item.id}>{item.bookingNumber} · {item.quotation.quotationNumber} · {item.status}</option>)}
                </select>
              </div>}
              {booking && (
                <>
                  <div className="grid gap-3 rounded-md border bg-slate-50 p-4 sm:grid-cols-2 lg:grid-cols-3">
                    <Summary label="Payment Plan" value={booking.quotation.paymentPlanName} />
                    <Summary label="Total Payment Plan Amount" value={currency(paymentPlanTotal)} />
                    <Summary label="Booking Advance Amount" value={currency(bookingAdvanceAmount)} />
                    <Summary label={villaCostSchedule ? "Remaining scheduled payable (including GST)" : "Remaining for milestones"} value={currency(remainingAmount)} />
                    {(booking.quotation.gstAmount ?? 0) > 0 && <Summary label={`GST (${booking.quotation.gstPercent}%)`} value={currency(booking.quotation.gstAmount ?? 0)} />}
                    <Summary label="Balance Remaining" value={currency(outstanding)} emphasized />
                  </div>
                  {bookingAdvanceAmount > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-blue-100 bg-blue-50/60 px-4 py-3">
                      <p className="text-sm text-slate-700">
                        Booking advance received: <strong>{currency(bookingAdvancePaid)}</strong>
                        {bookingAdvanceReserved > bookingAdvancePaid && (
                          <span className="text-slate-500"> · Pending approval: {currency(bookingAdvanceReserved - bookingAdvancePaid)}</span>
                        )}
                      </p>
                      {onCreateAdvanceReceipt && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={bookingAdvanceAvailable <= 0.005}
                          onClick={onCreateAdvanceReceipt}
                        >
                          <Receipt className="mr-1.5 h-4 w-4" />
                          {bookingAdvanceAvailable > 0.005
                            ? "Create Booking Advance Receipt"
                            : bookingAdvanceReserved > bookingAdvancePaid
                              ? "Booking Advance Submitted"
                              : "Booking Advance Received"}
                        </Button>
                      )}
                    </div>
                  )}
                  {plan.length === 0 ? (
                    <p className="rounded-md border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">No installment schedule is saved on this quotation.</p>
                  ) : (
                    <div className="overflow-x-auto rounded-md border">
                      <table className="w-full min-w-[720px] text-left text-sm">
                        <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                          <tr><th className="px-4 py-3">Milestone</th><th className="px-4 py-3">Due Date</th><th className="px-4 py-3">Schedule Amount</th><th className="px-4 py-3">Paid</th><th className="px-4 py-3">Balance</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Action</th></tr>
                        </thead>
                        <tbody className="divide-y">
                          {villaCostSchedule && <tr><td className="px-4 py-3">Token Advance</td><td className="px-4 py-3">{displayDate(booking.createdAt)}</td><td className="px-4 py-3">{currency(bookingAdvanceAmount)}</td><td className="px-4 py-3">{currency(bookingAdvancePaid)}</td><td className="px-4 py-3">{currency(Math.max(0, bookingAdvanceAmount - bookingAdvancePaid))}</td><td className="px-4 py-3">{bookingAdvancePaid >= bookingAdvanceAmount ? "Paid" : "Pending"}</td><td /></tr>}
                          {schedule.map((item, position) => {
                            const balance = Math.max(0, item.amount - item.paid);
                            const isPaid = balance <= 0.005;
                            const paymentStatus = isPaid
                              ? "PAID"
                              : item.paid > 0
                                ? "PARTIALLY_PAID"
                                : item.dueDate && dateKey(item.dueDate) < today()
                                  ? "OVERDUE"
                                  : "PENDING";
                            const installmentKey = `${booking.id}:${item.index}`;
                            const latestReceipt = receipts.find((receipt) =>
                              receipt.booking.id === booking.id
                              && receipt.installmentIndex === item.index
                              && (receipt.approvalStatus === "APPROVED" || receipt.approvalStatus === "ISSUED"),
                            );
                            const installmentRecord = {
                              bookingId: booking.id,
                              quotationId: booking.quotation.id,
                              leadId,
                              lead: { id: leadId },
                              installmentIndex: item.index,
                              milestone: item.milestone,
                              kind: item.kind || "STANDARD",
                              percentage: item.percentage,
                              amount: item.amount,
                              amountBeforeGst: item.amountBeforeGst,
                              gstAmount: item.gstAmount,
                              stageDue: item.stageDue,
                              dueDays: item.dueDays,
                              dueMonths: item.dueMonths,
                              dueText: item.dueText,
                              description: item.description,
                              dueDate: item.dueDate?.toISOString() ?? null,
                              raiseDemandEnabled: Boolean(item.raiseDemandEnabled),
                              paidAmount: item.paid,
                              balanceAmount: balance,
                              paymentStatus,
                              receiptNumber: latestReceipt?.receiptNumber,
                              receiptDate: latestReceipt?.receiptDate,
                              receivedFrom: latestReceipt?.receivedFrom,
                              receivedAmount: latestReceipt?.amount,
                              paymentMode: latestReceipt?.paymentMode,
                              transactionId: latestReceipt?.transactionId,
                              receivedDate: latestReceipt?.receivedDate,
                              approvalStatus: latestReceipt?.approvalStatus,
                              approvalStage: latestReceipt?.approvalStage,
                              createdById: latestReceipt?.createdById,
                              createdAt: latestReceipt?.createdAt,
                              createdBy: latestReceipt?.createdBy,
                              booking,
                              quotation: booking.quotation,
                            };
                            // Sequence follows the payment plan order, not due dates.
                            const previousPaid = schedule.slice(0, position).every((previous) => previous.amount - previous.paid <= 0.005);
                            return (
                              <React.Fragment key={installmentKey}>
                                <tr>
                                  <td className="px-4 py-3"><span className="font-medium text-slate-900">{item.milestone}</span><span className="block text-xs text-slate-500">{item.kind === "CORPUS_FUND" ? "Fixed additional charge" : `${item.percentage}% of ${villaCostSchedule ? "Villa cost before GST" : "remaining balance"}`}</span>{villaCostSchedule && <span className="block text-xs text-slate-500">Amount: {currency(item.amountBeforeGst ?? 0)} · GST: {currency(item.gstAmount ?? 0)}</span>}</td>
                                  <td className="px-4 py-3 text-slate-600">{item.dueDate ? displayDate(item.dueDate) : item.dueText?.trim() || "No due date"}</td>
                                  <td className="px-4 py-3">{currency(item.amount)}</td>
                                  <td className="px-4 py-3">{currency(item.paid)}</td>
                                  <td className="px-4 py-3 font-medium">{currency(balance)}</td>
                                  <td className="px-4 py-3"><Badge variant={isPaid ? "default" : "secondary"}>{isPaid ? "Paid" : item.paid > 0 ? "Partially paid" : item.dueDate && dateKey(item.dueDate) < today() ? "Overdue" : "Pending"}</Badge></td>
                                  <td className="px-4 py-3">
                                    <div className="flex items-center gap-2">
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        aria-expanded={expandedInstallmentKey === installmentKey}
                                        onClick={() => setExpandedInstallmentKey((current) => current === installmentKey ? null : installmentKey)}
                                      >
                                        {expandedInstallmentKey === installmentKey ? "Hide details" : "Details"}
                                      </Button>
                                      {isPaid
                                        ? <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                                        : item.raiseDemandEnabled && (
                                          // Placeholder: demand generation and email are not implemented yet.
                                          <span title={previousPaid ? undefined : "Complete the previous milestone payments to raise this demand."} className="inline-block">
                                            <Button
                                              type="button"
                                              variant="outline"
                                              size="sm"
                                              disabled={!previousPaid}
                                              aria-label={`Demand Raise for ${item.milestone}`}
                                              onClick={() => toast({ title: "Demand Raise", description: "This feature is coming soon." })}
                                            >
                                              Demand Raise
                                            </Button>
                                          </span>
                                        )}
                                    </div>
                                  </td>
                                </tr>
                                {expandedInstallmentKey === installmentKey && (
                                  <tr>
                                    <td colSpan={7} className="bg-slate-50/50 px-4 py-4">
                                      <AssignedLayoutDetail objectName="PaymentInstallment" data={installmentRecord} />
                                    </td>
                                  </tr>
                                )}
                              </React.Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {booking.status !== "RESERVED" && booking.status !== "BOOKED" && <p className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">This booking is confirmed. Installment progress is read-only.</p>}
                </>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Summary({ label, value, emphasized = false }: { label: string; value: string; emphasized?: boolean }) {
  return <div><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{label}</p><p className={`mt-1 text-sm ${emphasized ? "font-bold text-rose-700" : "font-medium text-slate-800"}`}>{value}</p></div>;
}

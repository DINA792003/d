"use client";

import * as React from "react";
import Link from "next/link";
import { Loader2, RefreshCw, X, Check, Layers3, ExternalLink } from "lucide-react";
import { crmDateRangeBounds } from "@dct-crm/shared";
import { receiptApi } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { CommonFilterPanel, FilterDate, FilterSearch, FilterSelect } from "@/components/crm/common-filter-panel";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { matchesApprovalPacketSearch } from "@/lib/mis-approval-search";
import { formatDate } from "@/lib/date-format";

type ApprovalStatus = "PENDING_APPROVAL" | "APPROVED" | "REJECTED" | "ISSUED";
type ApprovalStage = "MIS" | "FINANCE" | "COMPLETED";
type QueueFilter = "ALL" | "PENDING_APPROVAL" | "REVIEWED";

const PAGE_SIZE = 10;

interface FinanceReceipt {
  id: string;
  receiptNumber: string;
  amount: number;
  receivedFrom: string;
  paymentMode: string;
  transactionId?: string | null;
  approvalStatus: ApprovalStatus;
  approvalStage: ApprovalStage;
  kind: "MIS_SUBMISSION" | "CRM_PAYMENT";
  approvalSubmittedAt: string;
  misApprovalStatus?: ApprovalStatus | null;
  misApprovalNote?: string | null;
  misReviewedAt?: string | null;
  misReviewedBy?: { firstName: string; lastName: string } | null;
  financeApprovalStatus?: ApprovalStatus | null;
  financeApprovalNote?: string | null;
  financeReviewedAt?: string | null;
  financeReviewedBy?: { firstName: string; lastName: string } | null;
  lead: {
    id: string;
    leadNumber?: string | null;
    firstName?: string | null;
    lastName: string;
  };
  booking: {
    bookingNumber: string;
    status: string;
    project: { name: string };
    unit: { number: string };
    quotation: {
      quotationNumber: string;
      customerName: string;
      totalPrice: number;
      siteVisit: { status: string; completedAt?: string | null; scheduledAt?: string | null } | null;
    };
  };
  createdBy: { firstName: string; lastName: string };
}

const currency = (amount: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(amount);
const dateText = (value?: string | null) => value
  ? formatDate(value)
  : "—";
const reviewerName = (reviewer?: { firstName: string; lastName: string } | null) =>
  reviewer ? `${reviewer.firstName} ${reviewer.lastName}`.trim() : "—";

function stageText(receipt: FinanceReceipt) {
  if (receipt.approvalStage === "MIS") return "Waiting for MIS";
  if (receipt.approvalStage === "FINANCE") return "Pending Finance";
  if (receipt.approvalStatus === "ISSUED") return "Issued";
  if (receipt.approvalStatus === "APPROVED") return "Approved";
  if (receipt.approvalStatus === "REJECTED") return "Rejected";
  return "Pending";
}

function canReview(receipt: FinanceReceipt) {
  return receipt.approvalStage === "FINANCE" && receipt.approvalStatus === "PENDING_APPROVAL";
}

function isReviewed(receipt: FinanceReceipt) {
  return receipt.financeApprovalStatus === "APPROVED" || receipt.financeApprovalStatus === "REJECTED";
}

function siteVisitText(receipt: FinanceReceipt) {
  const visit = receipt.booking.quotation.siteVisit;
  if (!visit) return "—";
  const when = dateText(visit.completedAt || visit.scheduledAt);
  return when === "—" ? visit.status : `${visit.status} · ${when}`;
}

export default function FinanceApprovalsPage() {
  const { toast } = useToast();
  const [receipts, setReceipts] = React.useState<FinanceReceipt[]>([]);
  const [notes, setNotes] = React.useState<Record<string, string>>({});
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState("");
  const [searchQuery, setSearchQuery] = React.useState("");
  const [filter, setFilter] = React.useState<QueueFilter>("ALL");
  const [currentPage, setCurrentPage] = React.useState(1);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [dateFrom, setDateFrom] = React.useState("");
  const [dateTo, setDateTo] = React.useState("");
  const [dateError, setDateError] = React.useState("");
  const [reviewingId, setReviewingId] = React.useState<string | null>(null);

  const loadReceipts = React.useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await receiptApi.listFinanceApprovals();
      setReceipts((response.data.data || []) as FinanceReceipt[]);
    } catch (cause) {
      console.error("Failed to load Finance approval receipts:", cause);
      const message = (cause as { response?: { data?: { error?: string } } }).response?.data?.error;
      setError(message || "Receipts could not be loaded. Please retry.");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadReceipts();
  }, [loadReceipts]);

  const review = async (receipt: FinanceReceipt, decision: "APPROVE" | "REJECT") => {
    setReviewingId(receipt.id);
    try {
      await receiptApi.reviewFinanceApproval(receipt.id, {
        decision,
        note: notes[receipt.id]?.trim() || undefined,
      });
      toast({
        title: decision === "APPROVE" ? "Receipt approved" : "Receipt rejected",
        description: decision === "APPROVE"
          ? `${currency(receipt.amount)} was applied to the booking's quotation balance.`
          : "The receipt was rejected; no amount was deducted.",
      });
      await loadReceipts();
    } catch (cause) {
      console.error(`Failed to ${decision.toLowerCase()} Finance receipt:`, cause);
      const message = (cause as { response?: { data?: { error?: string } } }).response?.data?.error;
      toast({
        title: decision === "APPROVE" ? "Could not approve receipt" : "Could not reject receipt",
        description: message || "Please refresh and try again.",
        variant: "destructive",
      });
    } finally {
      setReviewingId(null);
    }
  };

  const pendingCount = receipts.filter(canReview).length;
  const filteredReceipts = React.useMemo(() => {
    const range = crmDateRangeBounds(dateFrom || undefined, dateTo || undefined);
    const bounds = "error" in range ? null : range;
    return receipts.filter((receipt) => {
      if (filter === "PENDING_APPROVAL" && !canReview(receipt)) return false;
      if (filter === "REVIEWED" && !isReviewed(receipt)) return false;
      if (!matchesApprovalPacketSearch(receipt, searchQuery)) return false;
      if (!bounds?.gte && !bounds?.lt) return true;
      const submitted = new Date(receipt.approvalSubmittedAt).getTime();
      if (Number.isNaN(submitted)) return false;
      if (bounds.gte && submitted < bounds.gte.getTime()) return false;
      if (bounds.lt && submitted >= bounds.lt.getTime()) return false;
      return true;
    });
  }, [receipts, filter, searchQuery, dateFrom, dateTo]);

  const totalPages = Math.max(1, Math.ceil(filteredReceipts.length / PAGE_SIZE));
  const page = Math.min(currentPage, totalPages);
  const pageReceipts = filteredReceipts.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const selected = receipts.find((receipt) => receipt.id === selectedId) || null;

  const changeSubmittedDate = (field: "from" | "to", value: string) => {
    const nextFrom = field === "from" ? value : dateFrom;
    const nextTo = field === "to" ? value : dateTo;
    if (nextFrom && nextTo && nextFrom > nextTo) {
      setDateError("To Date cannot be earlier than From Date.");
      return;
    }
    setDateError("");
    if (field === "from") setDateFrom(value);
    else setDateTo(value);
    setCurrentPage(1);
  };

  const resetFilters = () => {
    setSearchQuery("");
    setFilter("ALL");
    setDateFrom("");
    setDateTo("");
    setDateError("");
    setCurrentPage(1);
  };

  return (
    <div className="crm-sky mx-auto w-full max-w-none space-y-5 p-4 md:p-6 [&_button.border]:border-sky-200 [&_button.border]:text-[#075d91] [&_button.border:hover]:bg-sky-50">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-[#1479a8]">Finance Team</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#075d91]">Receipt Approvals</h1>
          <p className="mt-1 text-sm text-[#1479a8]">Review submitted receipts against each booking&apos;s quotation total.</p>
        </div>
        <div className="flex items-center gap-3">
          <Badge variant="secondary">{pendingCount} pending</Badge>
          <Button type="button" variant="outline" onClick={() => void loadReceipts()} disabled={loading}>
            {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
            Refresh
          </Button>
        </div>
      </div>

      <CommonFilterPanel className="crm-filter-panel-inline" onReset={resetFilters}>
        <FilterSearch
          id="finance-approval-search"
          value={searchQuery}
          onChange={(value) => { setSearchQuery(value); setCurrentPage(1); }}
          placeholder="Search receipt ID or number, lead, booking, customer..."
        />
        <FilterSelect
          id="finance-approval-status"
          label="Status"
          icon={Layers3}
          value={filter}
          onChange={(value) => { setFilter(value as QueueFilter); setCurrentPage(1); }}
          options={[
            { value: "ALL", label: `All receipts (${receipts.length})` },
            { value: "PENDING_APPROVAL", label: `Pending (${pendingCount})` },
            { value: "REVIEWED", label: `Reviewed (${receipts.filter(isReviewed).length})` },
          ]}
        />
        <FilterDate
          id="finance-approval-from"
          label="From Date"
          value={dateFrom}
          max={dateTo || undefined}
          onChange={(value) => changeSubmittedDate("from", value)}
        />
        <FilterDate
          id="finance-approval-to"
          label="To Date"
          value={dateTo}
          min={dateFrom || undefined}
          onChange={(value) => changeSubmittedDate("to", value)}
        />
      </CommonFilterPanel>
      {dateError && <p role="alert" className="text-sm text-rose-700">{dateError}</p>}

      {error && (
        <Card><CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
          <p role="alert" className="text-sm text-rose-700">{error}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void loadReceipts()}>Retry</Button>
        </CardContent></Card>
      )}

      {loading ? (
        <Card><CardContent className="flex items-center justify-center gap-2 py-14 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />Loading receipts…</CardContent></Card>
      ) : receipts.length === 0 ? (
        <Card><CardContent className="py-14 text-center text-sm text-slate-500">No receipts have been submitted.</CardContent></Card>
      ) : filteredReceipts.length === 0 ? (
        <Card><CardContent className="py-14 text-center text-sm text-slate-500">No receipts match these filters.</CardContent></Card>
      ) : (
        <div className="overflow-hidden rounded-xl border border-sky-100 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1080px] border-collapse text-left text-sm">
              <caption className="sr-only">Finance receipt approvals</caption>
              <thead className="bg-[#f5fbff] text-[11px] font-semibold uppercase tracking-wide text-[#1479a8]">
                <tr>
                  {["Receipt Number", "Lead Number", "Customer Name", "Project", "Unit", "Receipt Amount", "Quotation Total", "Site Visit", "Approval Status", "Submitted Date", "Actions"].map((heading) => (
                    <th key={heading} className="whitespace-nowrap px-3 py-2.5">{heading}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {pageReceipts.map((receipt) => (
                  <tr key={receipt.id} className="cursor-pointer border-t border-sky-50 hover:bg-sky-50/70" onClick={() => setSelectedId(receipt.id)}>
                    <td className="whitespace-nowrap px-3 py-2.5 font-semibold text-[#075d91]">{receipt.receiptNumber}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-slate-700">{receipt.lead.leadNumber || "—"}</td>
                    <td className="max-w-[12rem] truncate px-3 py-2.5 text-slate-800">{receipt.booking.quotation.customerName || receipt.receivedFrom}</td>
                    <td className="max-w-[11rem] truncate px-3 py-2.5 text-slate-700">{receipt.booking.project.name}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-slate-700">{receipt.booking.unit.number}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-slate-800">{currency(receipt.amount)}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-slate-800">{currency(receipt.booking.quotation.totalPrice)}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-slate-700">{siteVisitText(receipt)}</td>
                    <td className="whitespace-nowrap px-3 py-2.5">
                      <Badge variant={receipt.approvalStatus === "REJECTED" ? "destructive" : canReview(receipt) || receipt.approvalStage === "MIS" ? "warning" : "success"}>{stageText(receipt)}</Badge>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-slate-700">{dateText(receipt.approvalSubmittedAt)}</td>
                    <td className="whitespace-nowrap px-3 py-2.5">
                      <Button type="button" variant="outline" size="sm" onClick={(event) => { event.stopPropagation(); setSelectedId(receipt.id); }}>View Details</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-sky-100 px-3 py-2.5 text-xs text-[#1479a8]">
            <span>Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, filteredReceipts.length)} of {filteredReceipts.length}</span>
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" size="sm" disabled={page <= 1} onClick={() => setCurrentPage(page - 1)}>Previous</Button>
              <span className="min-w-16 text-center text-slate-600">Page {page} of {totalPages}</span>
              <Button type="button" variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setCurrentPage(page + 1)}>Next</Button>
            </div>
          </div>
        </div>
      )}
      <Dialog open={selected !== null} onOpenChange={(open) => { if (!open) setSelectedId(null); }}>
        <DialogContent className="crm-approval-dialog gap-0 p-0" showClose={false}>
          {selected && (
            <>
              <DialogHeader className="relative shrink-0 border-b border-sky-100 bg-[#f5fbff] px-5 py-4 pr-28 text-left">
                <div className="flex flex-wrap items-center gap-2">
                  <DialogTitle className="text-[#075d91]">{selected.receiptNumber}</DialogTitle>
                  <Badge variant={selected.approvalStatus === "REJECTED" ? "destructive" : canReview(selected) || selected.approvalStage === "MIS" ? "warning" : "success"}>{stageText(selected)}</Badge>
                </div>
                <DialogDescription className="text-[#1479a8]">
                  {selected.lead.leadNumber || selected.lead.id} · {selected.booking.quotation.customerName || selected.receivedFrom} · Submitted {dateText(selected.approvalSubmittedAt)} by {reviewerName(selected.createdBy)}
                </DialogDescription>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button asChild type="button" variant="outline" size="sm">
                    <Link href={`/leads/${selected.lead.id}`}>View Lead <ExternalLink className="ml-2 h-3.5 w-3.5" /></Link>
                  </Button>
                </div>
                <Button type="button" variant="outline" className="absolute right-4 top-4" onClick={() => setSelectedId(null)}>Exit</Button>
              </DialogHeader>
              <div className="crm-approval-dialog-body space-y-3 px-5 py-5">
                <section className="rounded-xl border border-sky-100 bg-white p-4">
                  <h3 className="mb-3 border-b border-sky-100 pb-2 text-sm font-semibold text-[#075d91]">Booking and quotation</h3>
                  <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
                    <p><span className="text-slate-500">Booking:</span> {selected.booking.bookingNumber}</p>
                    <p><span className="text-slate-500">Project:</span> {selected.booking.project.name}</p>
                    <p><span className="text-slate-500">Unit:</span> {selected.booking.unit.number}</p>
                    <p><span className="text-slate-500">Quotation:</span> {selected.booking.quotation.quotationNumber}</p>
                    <p><span className="text-slate-500">Quotation total:</span> {currency(selected.booking.quotation.totalPrice)}</p>
                    <p><span className="text-slate-500">Site visit:</span> {siteVisitText(selected)}</p>
                  </div>
                </section>
                <section className="rounded-xl border border-sky-100 bg-white p-4">
                  <h3 className="mb-3 border-b border-sky-100 pb-2 text-sm font-semibold text-[#075d91]">Receipt · {currency(selected.amount)}</h3>
                  <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
                    <p><span className="text-slate-500">Received from:</span> {selected.receivedFrom}</p>
                    <p><span className="text-slate-500">Receipt type:</span> {selected.kind === "MIS_SUBMISSION" ? "First receipt" : "Customer payment"}</p>
                    <p><span className="text-slate-500">Payment:</span> {selected.paymentMode}</p>
                    <p><span className="text-slate-500">Transaction ID:</span> {selected.transactionId || "—"}</p>
                  </div>
                </section>
                <section className="rounded-xl border border-sky-100 bg-white p-4">
                  <h3 className="mb-3 border-b border-sky-100 pb-2 text-sm font-semibold text-[#075d91]">Approval history</h3>
                  <div className="grid gap-3 text-sm sm:grid-cols-2">
                    <p>MIS: {selected.misApprovalStatus || (selected.approvalStage === "MIS" ? "Pending" : "Not required")}
                      {selected.misReviewedAt ? ` · ${reviewerName(selected.misReviewedBy)} · ${dateText(selected.misReviewedAt)}` : ""}
                      {selected.misApprovalNote ? ` · ${selected.misApprovalNote}` : ""}
                    </p>
                    <p>Finance: {selected.financeApprovalStatus || (selected.approvalStage === "FINANCE" ? "Pending" : "Not started")}
                      {selected.financeReviewedAt ? ` · ${reviewerName(selected.financeReviewedBy)} · ${dateText(selected.financeReviewedAt)}` : ""}
                      {selected.financeApprovalNote ? ` · ${selected.financeApprovalNote}` : ""}
                    </p>
                  </div>
                </section>
                {canReview(selected) ? (
                  <div className="flex flex-col gap-3 rounded-xl border border-sky-100 bg-white p-4 sm:flex-row sm:items-end">
                    <div className="flex-1 space-y-1.5">
                      <label htmlFor={`finance-note-${selected.id}`} className="text-xs font-medium text-slate-700">Finance note (optional)</label>
                      <Textarea id={`finance-note-${selected.id}`} value={notes[selected.id] || ""} maxLength={1000} rows={2} placeholder="Finance note (optional)" onChange={(event) => setNotes((current) => ({ ...current, [selected.id]: event.target.value }))} />
                    </div>
                    <div className="flex gap-2">
                      <Button type="button" variant="outline" disabled={reviewingId !== null} onClick={() => void review(selected, "REJECT")} className="text-rose-700">
                        {reviewingId === selected.id ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <X className="mr-2 h-4 w-4" />}Reject
                      </Button>
                      <Button type="button" disabled={reviewingId !== null} onClick={() => void review(selected, "APPROVE")} className="bg-emerald-700 text-white hover:bg-emerald-800">
                        {reviewingId === selected.id ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}Approve
                      </Button>
                    </div>
                  </div>
                ) : selected.approvalStage === "MIS" ? (
                  <p className="text-xs text-amber-700">This first receipt is awaiting MIS approval.</p>
                ) : (
                  <p className="text-xs text-slate-500">Final status: {selected.approvalStatus}</p>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

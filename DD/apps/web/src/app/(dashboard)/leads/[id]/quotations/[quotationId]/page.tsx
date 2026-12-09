"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Download, Eye, FileText, Loader2, Printer } from "lucide-react";
import { quotationDueLabel, quotationPaymentPlanTotal, quotationScheduleAmounts } from "@dct-crm/shared";
import { quotationApi } from "@/lib/api";
import { useAuth } from "@/contexts/auth-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { RecordPageHeader } from "@/components/crm/record-page-header";
import { PdfDocumentPreview, type PdfPreviewDocument } from "@/components/crm/pdf-document-preview";
import type { Quotation } from "@/components/crm/lead-quotations";
import { AssignedLayoutDetail } from "@/components/dynamic/assigned-layout-detail";

const formatRate = (amount: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(amount);

export default function QuotationRecordPage() {
  const params = useParams<{ id: string; quotationId: string }>();
  const { hasPermission, isAdmin, isSuperAdmin } = useAuth();
  const [quotation, setQuotation] = React.useState<Quotation | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [pdfPreview, setPdfPreview] = React.useState<PdfPreviewDocument | null>(null);
  const [pdfAction, setPdfAction] = React.useState<"preview" | "download" | "print" | null>(null);

  const canCreateBooking = hasPermission("Lead", "edit") || isAdmin || isSuperAdmin;

  React.useEffect(() => {
    let active = true;
    const loadQuotation = async () => {
      try {
        const response = await quotationApi.listForLead(params.id);
        const quotations = (response.data.data || []) as Quotation[];
        const record = quotations.find((item) => item.id === params.quotationId);
        if (!record) throw new Error("Quotation not found.");
        if (active) setQuotation(record);
      } catch (cause) {
        if (active) {
          setError(cause instanceof Error ? cause.message : "Quotation could not be loaded.");
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    void loadQuotation();
    return () => {
      active = false;
    };
  }, [params.id, params.quotationId]);

  React.useEffect(() => () => {
    if (pdfPreview) URL.revokeObjectURL(pdfPreview.url);
  }, [pdfPreview]);

  const closePdfPreview = () => {
    setPdfPreview(null);
  };

  const runPdfAction = async (action: "preview" | "download" | "print") => {
    if (!quotation) return;
    setPdfAction(action);
    try {
      const response = await quotationApi.downloadPdf(params.id, quotation.id);
      const blob = response.data instanceof Blob
        ? response.data
        : new Blob([response.data], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      if (action === "preview") {
        setPdfPreview((current) => {
          if (current) URL.revokeObjectURL(current.url);
          return {
            number: quotation.quotationNumber,
            url,
            eyebrow: "Quotation preview",
            description: "Download and print use the saved quotation PDF.",
          };
        });
      } else if (action === "download") {
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = `${quotation.quotationNumber}.pdf`;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else {
        const frame = document.createElement("iframe");
        frame.title = `${quotation.quotationNumber} print`;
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
      }
    } catch (cause) {
      console.error(`Failed to ${action} quotation PDF:`, cause);
      setError("Could not open the quotation PDF. Please try again.");
    } finally {
      setPdfAction(null);
    }
  };

  if (loading) {
    return <div role="status" className="flex justify-center p-12"><Loader2 className="h-6 w-6 animate-spin" /></div>;
  }

  if (!quotation) {
    return (
      <Card>
        <CardContent className="space-y-4 p-6">
          <p role="alert" className="text-sm text-destructive">{error || "Quotation not found."}</p>
          <Button asChild variant="outline">
            <Link href={`/leads/${encodeURIComponent(params.id)}?tab=quotations`}>Back to lead quotations</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  const installmentAmounts = quotationScheduleAmounts(
    quotation.totalPrice,
    quotation.paymentPlan?.installments.map((item) => item.percentage) || [],
  );
  const layoutRecord = {
    ...quotation,
    paymentPlan: JSON.stringify(quotation.paymentPlan, null, 2),
  };

  return (
    <>
      <div className="space-y-4">
        <RecordPageHeader
          objectLabel="Quotation"
          title={quotation.quotationNumber}
          subtitle={`${quotation.projectName} · ${quotation.unitNumber}`}
          backHref={`/leads/${encodeURIComponent(params.id)}?tab=quotations`}
          icon={<FileText className="h-5 w-5" aria-hidden="true" />}
          badges={<Badge variant={quotation.booking ? "default" : "secondary"}>{quotation.booking ? "BOOKED" : quotation.status}</Badge>}
          actions={
            <>
              {!quotation.booking && canCreateBooking && (
                <Button asChild>
                  <Link href={`/leads/${encodeURIComponent(params.id)}?tab=quotations&createBooking=${encodeURIComponent(quotation.id)}`}>Create Booking</Link>
                </Button>
              )}
              <Button type="button" onClick={() => void runPdfAction("preview")} disabled={!!pdfAction}>
                {pdfAction === "preview" ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Eye className="mr-1.5 h-4 w-4" />}
                Preview PDF
              </Button>
              <Button type="button" variant="outline" onClick={() => void runPdfAction("download")} disabled={!!pdfAction}>
                {pdfAction === "download" ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Download className="mr-1.5 h-4 w-4" />}
                Download PDF
              </Button>
              <Button type="button" variant="outline" onClick={() => void runPdfAction("print")} disabled={!!pdfAction}>
                {pdfAction === "print" ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Printer className="mr-1.5 h-4 w-4" />}
                Print
              </Button>
            </>
          }
        />

        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {quotation.booking && <p className="text-sm font-medium text-emerald-700">Booking {quotation.booking.bookingNumber} saved; this unit is reserved.</p>}

        <div className="space-y-4">
          <AssignedLayoutDetail objectName="Quotation" data={layoutRecord} />

          <Card>
            <CardHeader className="border-b bg-muted/40 px-4 py-3">
              <CardTitle className="text-base">Payment schedule</CardTitle>
            </CardHeader>
            <CardContent className="p-4">
              <p className="text-sm text-muted-foreground">{quotation.paymentPlanName || "—"}</p>
              <div className="mt-3 overflow-hidden rounded-md border">
                <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto] gap-3 bg-slate-50 px-3 py-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                  <span>Milestone</span><span>Due</span><span className="text-right">Amount</span>
                </div>
                {quotation.paymentPlan?.calculationMode === "VILLA_COST_V1" && <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto] gap-3 border-t px-3 py-2 text-sm"><span>Token Advance</span><span>At the time of booking</span><span className="text-right">{formatRate(quotation.paymentPlan.bookingAdvanceAmount ?? 0)}</span></div>}
                {quotation.paymentPlan?.installments.length ? quotation.paymentPlan.installments.map((installment, index) => (
                  <div key={`${installment.milestone}-${index}`} className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto] gap-3 border-t px-3 py-2 text-sm">
                    <span className="min-w-0">{installment.milestone}{installment.kind === "CORPUS_FUND" ? "" : ` (${installment.percentage}%)`}{quotation.paymentPlan.calculationMode === "VILLA_COST_V1" && <span className="block text-xs text-slate-500">Amount: {formatRate(installment.amountBeforeGst ?? 0)} · GST: {formatRate(installment.gstAmount ?? 0)}</span>}</span>
                    <span className="text-muted-foreground">{quotationDueLabel(installment)}</span>
                    <span className="text-right font-medium tabular-nums">{formatRate(quotation.paymentPlan.calculationMode === "VILLA_COST_V1" ? installment.stageDue ?? 0 : installmentAmounts[index] || 0)}</span>
                  </div>
                )) : <p className="border-t px-3 py-3 text-sm text-muted-foreground">No payment schedule was recorded.</p>}
                {quotation.paymentPlan?.calculationMode === "VILLA_COST_V1" && <p className="border-t px-3 py-2 text-right text-sm font-semibold">Total Payment Plan Amount: {formatRate(quotationPaymentPlanTotal(quotation.totalPrice, quotation.paymentPlan))}</p>}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
      <PdfDocumentPreview preview={pdfPreview} onClose={closePdfPreview} />
    </>
  );
}

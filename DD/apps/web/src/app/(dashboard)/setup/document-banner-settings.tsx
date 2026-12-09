"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, Eye, Image as ImageIcon, Save, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { PdfDocumentPreview, type PdfPreviewDocument } from "@/components/crm/pdf-document-preview";
import { documentBannerApi } from "@/lib/api";
import { pdfFirstPageToPng } from "@/lib/pdf-first-page-image";

const MAX_BANNER_SIZE = 50 * 1024 * 1024;

function errorMessage(cause: unknown, fallback: string): string {
  if (cause && typeof cause === "object") {
    const response = (cause as { response?: { data?: { error?: unknown } } }).response;
    if (typeof response?.data?.error === "string") return response.data.error;
  }
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

function errorStatus(cause: unknown): number | undefined {
  if (!cause || typeof cause !== "object") return undefined;
  const response = (cause as { response?: { status?: unknown } }).response;
  return typeof response?.status === "number" ? response.status : undefined;
}

export default function DocumentBannerSettings() {
  const searchParams = useSearchParams();
  const tenantId = searchParams.get("tenantId");
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const previewUrlRef = React.useRef<string | null>(null);
  const quotationPreviewUrlRef = React.useRef<string | null>(null);
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(null);
  const [quotationPreview, setQuotationPreview] = React.useState<PdfPreviewDocument | null>(null);
  const [selectedFile, setSelectedFile] = React.useState<File | null>(null);
  const [hasSavedBanner, setHasSavedBanner] = React.useState(false);
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [preparingPdf, setPreparingPdf] = React.useState(false);
  const [previewingQuotation, setPreviewingQuotation] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [removing, setRemoving] = React.useState(false);
  const [message, setMessage] = React.useState("");
  const [error, setError] = React.useState("");

  const setPreview = React.useCallback((blob: Blob | null) => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    const nextUrl = blob ? URL.createObjectURL(blob) : null;
    previewUrlRef.current = nextUrl;
    setPreviewUrl(nextUrl);
  }, []);

  const loadBanner = React.useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await documentBannerApi.get();
      setHasSavedBanner(true);
      setPreview(response.data);
    } catch (cause) {
      if (errorStatus(cause) === 404) {
        setHasSavedBanner(false);
        setPreview(null);
      } else {
        setError(errorMessage(cause, "Unable to load the document banner."));
      }
    } finally {
      setLoading(false);
    }
  }, [setPreview]);

  React.useEffect(() => {
    void loadBanner();
    return () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      if (quotationPreviewUrlRef.current) URL.revokeObjectURL(quotationPreviewUrlRef.current);
    };
  }, [loadBanner]);

  const chooseBanner = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setError("");
    setMessage("");
    const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
    if (!isPdf && file.type !== "image/png" && file.type !== "image/jpeg") {
      setError("Choose a PNG, JPEG, or PDF file.");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    if (file.size > MAX_BANNER_SIZE) {
      setError("The banner image must be 50 MB or smaller.");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    setPreparingPdf(isPdf);
    try {
      const bannerFile = isPdf ? await pdfFirstPageToPng(file) : file;
      if (bannerFile.size > MAX_BANNER_SIZE) {
        setError("The converted banner image is larger than 50 MB.");
        if (fileInputRef.current) fileInputRef.current.value = "";
        return;
      }
      setSelectedFile(bannerFile);
      setPreview(bannerFile);
    } catch (cause) {
      setError(errorMessage(cause, "Could not read the PDF's first page."));
      if (fileInputRef.current) fileInputRef.current.value = "";
    } finally {
      setPreparingPdf(false);
    }
  };

  const uploadBanner = async () => {
    if (!selectedFile) return;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      await documentBannerApi.upload(selectedFile);
      setSelectedFile(null);
      setHasSavedBanner(true);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setMessage("Banner saved. New quotation and booking PDFs will use it.");
    } catch (cause) {
      setError(errorMessage(cause, "Unable to upload the document banner."));
    } finally {
      setSaving(false);
    }
  };

  const removeBanner = async () => {
    setRemoving(true);
    setError("");
    setMessage("");
    try {
      await documentBannerApi.remove();
      setSelectedFile(null);
      setHasSavedBanner(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setPreview(null);
      setMessage("Custom banner removed. The default banner will be used.");
    } catch (cause) {
      setError(errorMessage(cause, "Unable to remove the document banner."));
    } finally {
      setRemoving(false);
    }
  };

  const previewFullQuotation = async () => {
    setPreviewingQuotation(true);
    setError("");
    try {
      const response = await documentBannerApi.previewQuotation(selectedFile || undefined);
      const blob = response.data instanceof Blob
        ? response.data
        : new Blob([response.data], { type: "application/pdf" });
      if (quotationPreviewUrlRef.current) URL.revokeObjectURL(quotationPreviewUrlRef.current);
      const url = URL.createObjectURL(blob);
      quotationPreviewUrlRef.current = url;
      setQuotationPreview({
        number: "Sample quotation",
        url,
        eyebrow: "Full quotation preview",
        description: "This complete PDF uses sample customer and pricing values. It uses your selected banner, or the currently saved banner if none is selected.",
      });
    } catch (cause) {
      setError(errorMessage(cause, "Unable to generate the full quotation preview."));
    } finally {
      setPreviewingQuotation(false);
    }
  };

  const closeQuotationPreview = () => {
    if (quotationPreviewUrlRef.current) URL.revokeObjectURL(quotationPreviewUrlRef.current);
    quotationPreviewUrlRef.current = null;
    setQuotationPreview(null);
  };

  const backHref = tenantId ? `/setup?tenantId=${encodeURIComponent(tenantId)}` : "/setup";

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <Link href={backHref} aria-label="Back to Setup" className="text-muted-foreground hover:text-primary">
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <div>
          <p className="text-sm text-muted-foreground">Setup / Data Administration</p>
          <h1 className="text-xl font-semibold tracking-tight">Document Banner</h1>
        </div>
      </div>

      <section className="max-w-4xl overflow-hidden rounded-lg border bg-card">
        <div className="border-b p-6">
          <h2 className="font-semibold">Quotation and Booking Banner</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Upload a PNG/JPEG image or a PDF. The first page of a PDF becomes the banner at the top of
            new quotation and booking PDFs; existing documents are unchanged.
          </p>
        </div>

        <div className="space-y-4 p-6">
          {error && (
            <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
              {error}
            </p>
          )}
          {message && <p role="status" className="text-sm text-emerald-600">{message}</p>}

          <label className="block text-sm font-medium" htmlFor="document-banner-upload">Banner image</label>
          <input
            id="document-banner-upload"
            ref={fileInputRef}
            aria-label="Choose document banner image"
            type="file"
            accept="image/png,image/jpeg,application/pdf,.pdf"
            onChange={chooseBanner}
            disabled={preparingPdf || saving || removing}
            className="block w-full max-w-xl rounded-md border p-2 text-sm file:mr-3 file:rounded file:border-0 file:bg-muted file:px-3 file:py-1.5"
          />
          <p className="text-xs text-muted-foreground">
            Recommended image size: 2480 × 700 px (3.54:1). PNG/JPEG or PDF, up to 50 MB.
            For PDFs, the first page becomes the banner; other pages are ignored.
          </p>

          <div className="rounded-md border bg-muted/20 p-3">
            {loading ? (
              <p className="py-8 text-center text-sm text-muted-foreground">Loading banner preview...</p>
            ) : previewUrl ? (
              <img src={previewUrl} alt="Quotation and booking banner preview" className="max-h-64 w-full object-contain" />
            ) : (
              <div className="flex min-h-32 flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
                <ImageIcon className="h-6 w-6" />
                <p>No custom banner uploaded. The current default will be used.</p>
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setPreviewOpen(true)}
              disabled={!previewUrl || loading || preparingPdf}
            >
              <Eye className="h-4 w-4" />
              Preview Banner
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => void previewFullQuotation()}
              disabled={loading || preparingPdf || previewingQuotation || saving || removing}
            >
              <Eye className="h-4 w-4" />
              {previewingQuotation ? "Preparing quotation..." : "Preview Full Quotation"}
            </Button>
            <Button onClick={uploadBanner} disabled={!selectedFile || preparingPdf || saving || removing || loading}>
              <Save className="h-4 w-4" />
              {preparingPdf ? "Preparing PDF..." : saving ? "Uploading..." : "Upload Banner"}
            </Button>
            {selectedFile && (
              <Button
                type="button"
                variant="outline"
                disabled={saving || removing}
                onClick={() => {
                  setSelectedFile(null);
                  if (fileInputRef.current) fileInputRef.current.value = "";
                  void loadBanner();
                }}
              >
                Cancel Selection
              </Button>
            )}
            {hasSavedBanner && (
              <Button type="button" variant="destructive" onClick={removeBanner} disabled={saving || removing}>
                <Trash2 className="h-4 w-4" />
                {removing ? "Removing..." : "Remove Banner"}
              </Button>
            )}
          </div>
        </div>
      </section>

      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className="max-w-5xl">
          <div className="space-y-1">
            <DialogTitle>Quotation and Booking Banner Preview</DialogTitle>
            <DialogDescription>
              This crop shows the image area used at the top of page one in both PDFs. Recommended size:
              2480 × 700 px (3.54:1).
            </DialogDescription>
          </div>
          {previewUrl && (
            <div className="aspect-[595/168] overflow-hidden border bg-white">
              <img src={previewUrl} alt="Banner cropped as it will appear in the PDFs" className="block h-auto w-full" />
            </div>
          )}
        </DialogContent>
      </Dialog>
      <PdfDocumentPreview preview={quotationPreview} onClose={closeQuotationPreview} />
    </div>
  );
}

import { bookingApi, receiptApi, searchApi } from "@/lib/api";

type LookupOption = { id: string; label: string };
type RelatedRecord = { id: string; bookingNumber?: string; receiptNumber?: string };
type LeadSearchResult = { id: string; title?: string; data?: { firstName?: string; lastName?: string; leadNumber?: string } };

export async function searchRelatedRecord(
  fieldName: string,
  query: string,
  leadId: unknown,
): Promise<LookupOption[]> {
  const search = query.trim();
  if (fieldName === "leadId") {
    if (search.length < 2) return [];
    const response = await searchApi.search(search, { types: "leads", limit: 20 });
    if (!response.data.success || !Array.isArray(response.data.data)) {
      throw new Error(response.data.error || "Unable to search Leads.");
    }
    const results: LeadSearchResult[] = response.data.data;
    return results.map((item) => ({
      id: item.id,
      label: [item.data?.leadNumber, [item.data?.firstName, item.data?.lastName].filter(Boolean).join(" ") || item.title]
        .filter(Boolean).join(" - ") || item.id,
    }));
  }
  if (fieldName !== "bookingId" && fieldName !== "receiptId") {
    throw new Error("This related record search is not supported.");
  }
  if (typeof leadId !== "string" || !leadId) {
    throw new Error("Select a Lead first.");
  }
  const response = fieldName === "bookingId"
    ? await bookingApi.listForLead(leadId)
    : await receiptApi.listForLead(leadId);
  if (!response.data.success || !Array.isArray(response.data.data)) {
    throw new Error(response.data.error || "Unable to search related records.");
  }
  const records: RelatedRecord[] = response.data.data;
  return records.map((record) => ({
    id: record.id,
    label: record.bookingNumber || record.receiptNumber || record.id,
  })).filter((record) => !search || record.label.toLowerCase().includes(search.toLowerCase()) || record.id === search);
}

"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Check, Pencil, Phone, User, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { RecordPageHeader } from "@/components/crm/record-page-header";
import { callDetailsApi, searchApi, userApi } from "@/lib/api";
import { formatDateTime } from "@/lib/date-format";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/auth-context";
import { AssignedLayoutDetail } from "@/components/dynamic/assigned-layout-detail";

interface CallDetailsRecord {
  id: string;
  name: string;
  callId: string;
  callType: string;
  callFrom?: string | null;
  callTo?: string | null;
  startAt: string;
  endAt: string;
  duration: number;
  status: string;
  notes?: string | null;
  parentId?: string | null;
  parentUrl?: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy?: { firstName: string; lastName: string } | null;
  lastModifiedBy?: { firstName: string; lastName: string } | null;
  owner?: { firstName: string; lastName: string } | null;
  case?: { id: string; firstName: string; lastName: string; leadNumber?: string | null } | null;
  lead?: { id: string; firstName: string; lastName: string; leadNumber?: string | null } | null;
}

function DetailItem({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b pb-2">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="break-words text-right text-sm font-medium">{children || "—"}</span>
    </div>
  );
}

function personName(person?: { firstName: string; lastName: string } | null) {
  return person ? `${person.firstName} ${person.lastName}`.trim() : "—";
}

function callTypeLabel(status: string) {
  if (status === "COMPLETED") return "Answer";
  if (["NO_ANSWER", "BUSY", "VOICEMAIL", "CANCELLED"].includes(status)) return "Not Answer";
  return status.replaceAll("_", " ");
}

export default function CallDetailsPage() {
  const params = useParams<{ id: string }>();
  const { toast } = useToast();
  const { hasPermission } = useAuth();
  const canEditCall = hasPermission("Activity", "edit");
  const [call, setCall] = React.useState<CallDetailsRecord | null>(null);
  const [draft, setDraft] = React.useState<Record<string, unknown> | null>(null);
  const [isEditing, setIsEditing] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [loading, setLoading] = React.useState(true);

  const searchCallLookup = React.useCallback(async (fieldName: string, query: string) => {
    const searchTerm = query.trim();
    if (searchTerm.length < 2) return [];
    if (fieldName === "ownerId") {
      const response = await userApi.list({ search: searchTerm, isActive: true, limit: 100 });
      return (response.data.data || []).map((user: any) => ({
        id: user.id,
        label: `${user.firstName || ""} ${user.lastName || ""}`.trim() || user.email || user.id,
      }));
    }
    if (fieldName === "caseId") {
      const response = await searchApi.search(searchTerm, { types: "leads", limit: 20 });
      return (response.data.data || []).map((result: any) => ({
        id: result.id,
        label: `${result.data?.firstName || ""} ${result.data?.lastName || ""}`.trim()
          || result.title
          || result.id,
      }));
    }
    return [];
  }, []);

  const saveChanges = async () => {
    if (!draft || !call) return;
    try {
      setSaving(true);
      const response = await callDetailsApi.update(call.id, draft);
      if (!response.data.success || !response.data.data) {
        throw new Error(response.data.error || "Call details could not be saved.");
      }
      setCall((current) => current ? { ...current, ...response.data.data } : current);
      setIsEditing(false);
      setDraft(null);
      toast({ title: "Call details updated", description: "Your changes have been saved." });
    } catch (error: any) {
      toast({
        title: "Unable to save call details",
        description: error?.response?.data?.error || error?.message || "Please try again.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  React.useEffect(() => {
    let cancelled = false;
    const loadCall = async () => {
      setLoading(true);
      try {
        const response = await callDetailsApi.get(params.id);
        if (!response.data.success || !response.data.data) {
          throw new Error(response.data.error || "Call details could not be loaded.");
        }
        if (!cancelled) setCall(response.data.data);
      } catch (error: any) {
        if (!cancelled) {
          toast({
            title: "Unable to load call details",
            description: error?.response?.data?.error || error?.message || "Please try again.",
            variant: "destructive",
          });
          setCall(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void loadCall();
    return () => {
      cancelled = true;
    };
  }, [params.id, toast]);

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (!call) {
    return (
      <Card>
        <CardContent className="py-10 text-center text-sm text-muted-foreground">
          Call details not found or you do not have access.
        </CardContent>
      </Card>
    );
  }

  const leadName = call.lead
    ? `${call.lead.firstName} ${call.lead.lastName}`.trim()
    : "—";

  return (
    <div className="space-y-6">
      <RecordPageHeader
        objectLabel="Call Details"
        title={call.name}
        subtitle={`Call ID: ${call.callId}`}
        backHref={call.lead ? `/leads/${encodeURIComponent(call.lead.id)}` : "/home"}
        icon={<Phone className="h-5 w-5" aria-hidden="true" />}
        badges={<Badge variant="outline">{callTypeLabel(call.status)}</Badge>}
      />

      <div className="flex justify-end gap-2">
        {isEditing ? (
          <>
            <Button type="button" variant="outline" onClick={() => { setIsEditing(false); setDraft(null); }} disabled={saving}>
              <X className="mr-2 h-4 w-4" />Cancel
            </Button>
            <Button type="button" onClick={() => void saveChanges()} disabled={saving}>
              <Check className="mr-2 h-4 w-4" />{saving ? "Saving..." : "Save Changes"}
            </Button>
          </>
        ) : canEditCall ? (
          <Button type="button" variant="outline" onClick={() => { setDraft({ ...call }); setIsEditing(true); }}>
            <Pencil className="mr-2 h-4 w-4" />Edit
          </Button>
        ) : null}
      </div>

      <div className="border-b">
        <div className="inline-flex items-center gap-2 border-b-2 border-primary px-3 py-2 text-sm font-medium">
          <Phone className="h-4 w-4" />
          Details
        </div>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-3">
        <AssignedLayoutDetail
          className="lg:col-span-2"
          objectName="CallDetail"
          data={isEditing && draft ? draft : {
              ...call,
              ownerName: personName(call.owner),
              createdBy: personName(call.createdBy),
              lastModifiedBy: personName(call.lastModifiedBy),
              leadName,
            }}
          editing={isEditing}
          onFieldChange={(fieldName, value) => setDraft((current) => ({ ...(current || call), [fieldName]: value }))}
          lookupSearchFn={searchCallLookup}
        />

        <aside className="space-y-4">
          <Card>
            <CardHeader className="border-b bg-muted/30 py-3">
              <CardTitle>Lead Information</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 p-4">
              <DetailItem label="Lead">
                {call.lead ? (
                  <Link className="text-primary hover:underline" href={`/leads/${encodeURIComponent(call.lead.id)}`}>
                    {leadName}
                  </Link>
                ) : "—"}
              </DetailItem>
              <DetailItem label="Lead Number">{call.lead?.leadNumber}</DetailItem>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="border-b bg-muted/30 py-3">
              <CardTitle className="flex items-center gap-2">
                <User className="h-4 w-4" />
                System Information
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 p-4">
              <DetailItem label="Created By">{personName(call.createdBy)}</DetailItem>
              <DetailItem label="Created">{formatDateTime(call.createdAt)}</DetailItem>
              <DetailItem label="Last Modified By">{personName(call.lastModifiedBy)}</DetailItem>
              <DetailItem label="Last Modified">{formatDateTime(call.updatedAt)}</DetailItem>
            </CardContent>
          </Card>
        </aside>
      </div>
    </div>
  );
}

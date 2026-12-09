"use client";

import * as React from "react";
import { useParams, useSearchParams } from "next/navigation";
import { CalendarClock, CheckCircle2, History, Pencil, RotateCcw, Save, X } from "lucide-react";
import { followUpApi } from "@/lib/api";
import { useRecordView } from "@/components/crm/list-view-control";
import { formatDateTime } from "@/lib/date-format";
import { followUpFieldKind } from "@dct-crm/shared";
import { useToast } from "@/hooks/use-toast";
import { RecordPageHeader } from "@/components/crm/record-page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { AssignedLayoutDetail } from "@/components/dynamic/assigned-layout-detail";
import type { FieldDefinition } from "@/components/dynamic/field-renderer";

interface FollowUpHistoryEntry {
  id: string;
  action: string;
  createdAt: string;
  user?: { firstName: string; lastName: string; email: string } | null;
}

interface FollowUpDetail {
  [key: string]: unknown;
  id: string;
  followUpNumber: string;
  title: string;
  description?: string | null;
  dueDate: string;
  isCompleted: boolean;
  isMissed: boolean;
  completedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  owner?: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
    profile?: { name: string } | null;
  } | null;
  lead?: {
    id: string;
    leadNumber?: string | null;
    firstName?: string | null;
    lastName: string;
    company?: string | null;
    phone?: string | null;
    mobile?: string | null;
    secondaryPhone?: string | null;
    email?: string | null;
    status: string;
    source: string;
    createdAt: string;
  } | null;
  history: FollowUpHistoryEntry[];
  status: string;
  customFields?: Record<string, unknown>;
}

function prepareFollowUpFields(fields: FieldDefinition[]) {
  return fields.map((field) => {
    const kind = followUpFieldKind(field.name);
    const supported = kind === "native" || (kind === "custom" && field.isCustomField && !field.isStandardField
      && !["lookup", "relationship", "formula"].includes(field.fieldType));
    const booleanField = ["awaitedFollowUp", "isSystemCancelled", "testCheckbox"].includes(field.name);
    const emptyPicklist = field.fieldType === "picklist" && !booleanField && !field.picklistValues?.length;
    return { ...field, visible: field.visible !== false && field.isActive !== false, editable: field.editable !== false && Boolean(supported) && !emptyPicklist, ...(booleanField ? { fieldType: "boolean" } : {}) };
  });
}

function historyLabel(action: string) {
  return action.replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export default function FollowUpDetailPage() {
  const params = useParams<{ id: string }>();
  useRecordView("FOLLOW_UP", params.id);
  const searchParams = useSearchParams();
  const sourceLeadId = searchParams.get("leadId");
  const { toast } = useToast();
  const [followUp, setFollowUp] = React.useState<FollowUpDetail | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [changes, setChanges] = React.useState<Record<string, unknown>>({});

  const loadFollowUp = React.useCallback(async () => {
    setLoading(true);
    try {
      const response = await followUpApi.get(params.id);
      if (!response.data.success || !response.data.data) {
        throw new Error(response.data.error || "Follow-up could not be loaded.");
      }
      setFollowUp(response.data.data);
    } catch (error: any) {
      toast({
        title: "Unable to load follow-up",
        description: error?.response?.data?.error || error?.message || "Please try again.",
        variant: "destructive",
      });
      setFollowUp(null);
    } finally {
      setLoading(false);
    }
  }, [params.id, toast]);

  React.useEffect(() => {
    void loadFollowUp();
  }, [loadFollowUp]);

  const startEditing = () => {
    if (!followUp) return;
    setChanges({});
    setEditing(true);
  };

  const saveChanges = async () => {
    if (!followUp || saving) return;
    if (!Object.keys(changes).length) {
      setEditing(false);
      return;
    }
    if ("dueDate" in changes && (typeof changes.dueDate !== "string" || Number.isNaN(Date.parse(changes.dueDate)) || Date.parse(changes.dueDate) <= Date.now())) {
      toast({
        title: "Choose a future time",
        description: "Follow-up can only be scheduled for a future date and time.",
        variant: "destructive",
      });
      return;
    }
    setSaving(true);
    try {
      const native = Object.fromEntries(Object.entries(changes).filter(([name]) => followUpFieldKind(name) === "native"));
      const customFields = Object.fromEntries(Object.entries(changes).filter(([name]) => followUpFieldKind(name) === "custom"));
      const response = await followUpApi.update(followUp.id, { ...native, ...(Object.keys(customFields).length ? { customFields } : {}) });
      if (!response.data.success) {
        throw new Error(response.data.error || "Follow-up could not be saved.");
      }
      setEditing(false);
      toast({ title: "Follow-up saved", description: "Your changes have been saved." });
      await loadFollowUp();
    } catch (error: any) {
      toast({
        title: "Unable to save follow-up",
        description: error?.response?.data?.error || error?.message || "Please try again.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  const updateCompletion = async () => {
    if (!followUp || saving) return;
    setSaving(true);
    try {
      const response = followUp.isCompleted
        ? await followUpApi.reopen(followUp.id)
        : await followUpApi.complete(followUp.id);
      if (!response.data.success) {
        throw new Error(response.data.error || "Follow-up status could not be updated.");
      }
      toast({
        title: "Follow-up updated",
        description: followUp.isCompleted ? "Follow-up reopened." : "Follow-up marked complete.",
      });
      await loadFollowUp();
    } catch (error: any) {
      toast({
        title: "Unable to update follow-up",
        description: error?.response?.data?.error || error?.message || "Please try again.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (!followUp) {
    return (
      <Card>
        <CardContent className="py-10 text-center text-sm text-muted-foreground">
          Follow-up not found or you do not have access.
        </CardContent>
      </Card>
    );
  }

  const leadName = followUp.lead
    ? `${followUp.lead.firstName || ""} ${followUp.lead.lastName}`.trim()
    : "—";
  const status = followUp.isCompleted ? "Completed" : followUp.isMissed ? "Missed" : "Scheduled";

  return (
    <div className="space-y-6">
      <RecordPageHeader
        objectLabel="Follow-up"
        title={followUp.title}
        subtitle={`Follow-up ${followUp.followUpNumber}`}
        backHref={sourceLeadId ? `/leads/${encodeURIComponent(sourceLeadId)}` : "/follow-ups"}
        icon={<CalendarClock className="h-5 w-5" aria-hidden="true" />}
        badges={
          <Badge className={followUp.isCompleted ? "bg-green-100 text-green-800" : followUp.isMissed ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-800"}>
            {status}
          </Badge>
        }
        actions={
          <Button variant={followUp.isCompleted ? "outline" : "default"} onClick={updateCompletion} disabled={saving || editing}>
            {followUp.isCompleted
              ? <><RotateCcw className="mr-2 h-4 w-4" />Reopen</>
              : <><CheckCircle2 className="mr-2 h-4 w-4" />Mark Complete</>}
          </Button>
        }
      />

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(280px,1fr)]">
        <div className="space-y-4">
              <div className="flex justify-end">
                {editing ? <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => setEditing(false)} disabled={saving}><X className="mr-1 h-4 w-4" />Cancel</Button>
                  <Button size="sm" onClick={() => void saveChanges()} disabled={saving}><Save className="mr-1 h-4 w-4" />{saving ? "Saving..." : "Save"}</Button>
                </div> : <Button variant="outline" size="sm" onClick={startEditing} aria-label="Edit follow-up information"><Pencil className="mr-1 h-4 w-4" />Edit</Button>}
              </div>
              <AssignedLayoutDetail
                objectName="FollowUp"
                editing={editing}
                prepareFields={prepareFollowUpFields}
                onFieldChange={(name, value) => setChanges((previous) => {
                  const original = followUpFieldKind(name) === "custom"
                    ? followUp.customFields?.[name]
                    : followUp[name];
                  if (JSON.stringify(value ?? null) === JSON.stringify(original ?? null)) {
                    const next = { ...previous };
                    delete next[name];
                    return next;
                  }
                  return { ...previous, [name]: value };
                })}
                data={{
                  ...followUp,
                  ownerName: followUp.owner
                    ? `${followUp.owner.firstName} ${followUp.owner.lastName}`.trim()
                    : "",
                  leadName,
                  status: editing ? followUp.status : status,
                  ...changes,
                }}
              />
        </div>

        <Card>
          <CardHeader className="border-b bg-muted/30 py-3">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
              <History className="h-4 w-4" />Follow-up History
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-4">
            {followUp.history?.length ? (
              <ol className="space-y-5">
                {followUp.history.map((entry) => (
                  <li key={entry.id} className="relative border-l pl-4">
                    <span className="absolute -left-[5px] top-1 h-2 w-2 rounded-full bg-primary" />
                    <p className="text-sm font-medium">{historyLabel(entry.action)}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {entry.user ? `${entry.user.firstName} ${entry.user.lastName}` : "System"}
                    </p>
                    <p className="text-xs text-muted-foreground">{formatDateTime(entry.createdAt)}</p>
                  </li>
                ))}
              </ol>
            ) : <p className="text-sm text-muted-foreground">No history available.</p>}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

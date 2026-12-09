"use client";

import * as React from "react";

import { useAuth } from "@/contexts/auth-context";

import { useRouter } from "next/navigation";

import { impersonationMeta, leadApi, objectDefinitionApi } from "@/lib/api";
import { dialpadCallToast } from "@/lib/telephony-call";
import { requestLeadCall } from "@/lib/telephony-client";
import { maskTelephonyNumber, useTelephonyActive, useTelephonyNumberMasking, useTelephonyReasonCode } from "@/lib/telephony-client";
import { isValidTelephonyNumber } from "@/lib/telephony-navigation";
import { useToast } from "@/hooks/use-toast";
import { ToastAction } from "@/components/ui/toast";

import { Button } from "@/components/ui/button";

import { LeadList, Lead } from "@/components/crm/lead-list";

import { Plus, AlertCircle, ChevronLeft, ChevronRight, Link2, Layers3, UsersRound } from "lucide-react";
import { CommonFilterPanel, FilterDate, FilterSearch, FilterSelect } from "@/components/crm/common-filter-panel";
import { useListView } from "@/components/crm/list-view-control";
import { subscribeToLeadListUpdates } from "@/lib/lead-list-events";
import { ListPageHeader, listPageActionClassName } from "@/components/crm/list-page-header";

type LeadPicklistField = {
  name: string;
  fieldType: string;
  picklistValues?: { label: string; value: string; isActive?: boolean }[];
};

function mapApiLeadToLead(apiLead: any, maskNumbers: boolean): Lead {
  const statusLower = (apiLead.status || "NEW").toLowerCase();
  const ownerName = apiLead.owner
    ? [apiLead.owner.firstName, apiLead.owner.lastName].filter(Boolean).join(" ")
    : "";
  return {
    id: apiLead.id,
    leadNumber: apiLead.leadNumber || "",
    firstName: apiLead.firstName || "",
    lastName: apiLead.lastName || "",
    company: apiLead.company || "",
    email: apiLead.email || "",
    phone: maskNumbers ? maskTelephonyNumber(apiLead.phone, apiLead.countryCode) : apiLead.phone || "",
    countryCode: apiLead.countryCode || null,
    phoneIsValid: isValidTelephonyNumber(apiLead.phone, apiLead.countryCode),
    source: apiLead.source || "",
    leadInterest: apiLead.leadInterest || "",
    status: statusLower,
    statusLabel: apiLead.statusLabel || statusLower.replaceAll("_", " "),
    rating: apiLead.rating || "",
    assignedTo: statusLower === "booked"
      ? "Booked"
      : ownerName,
    ownerName,
    projectName: apiLead.project?.name || "",
    createdAt: apiLead.createdAt,
    updatedAt: apiLead.updatedAt,
  };
}

export default function LeadsPage() {
  const { hasPermission, hasEffectivePermission, isAdmin, isSuperAdmin, user, tenant } = useAuth();
  const { toast } = useToast();
  const router = useRouter();
  const listViews = useListView("LEAD");
  const telephonyActive = useTelephonyActive();
  const telephonyReasonCode = useTelephonyReasonCode();
  const maskNumbers = useTelephonyNumberMasking();
  const [leads, setLeads] = React.useState<Lead[]>([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [currentPage, setCurrentPage] = React.useState(1);
  const [totalItems, setTotalItems] = React.useState(0);
  const [search, setSearch] = React.useState("");
  const [debouncedSearch, setDebouncedSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("");
  const [statusOptions, setStatusOptions] = React.useState<{ label: string; value: string }[]>([]);
  const [sourceFilter, setSourceFilter] = React.useState("");
  const [sourceOptions, setSourceOptions] = React.useState<{ label: string; value: string }[]>([]);
  const [filterOptionsError, setFilterOptionsError] = React.useState("");
  const [recordScope, setRecordScope] = React.useState<"mine" | "team" | "all">("team");
  const canViewAllLeads = Boolean(isAdmin || isSuperAdmin);
  const [ownerFilter, setOwnerFilter] = React.useState("");
  const [visibleOwners, setVisibleOwners] = React.useState<{ id: string; label: string }[]>([]);
  const [ownerOptionsError, setOwnerOptionsError] = React.useState("");
  const [dateFrom, setDateFrom] = React.useState("");
  const [dateTo, setDateTo] = React.useState("");
  React.useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setCurrentPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  React.useEffect(() => {
    setRecordScope(canViewAllLeads ? "all" : "team");
  }, [canViewAllLeads]);

  React.useEffect(() => {
    let active = true;
    setStatusOptions([]);
    setSourceOptions([]);
    setFilterOptionsError("");
    setStatusFilter("");
    setSourceFilter("");
    objectDefinitionApi.fields("Lead")
      .then((response) => {
        if (!Array.isArray(response.data.data)) throw new Error("Unable to load Lead filter options.");
        const fields: LeadPicklistField[] = response.data.data;
        const status = fields.find((field) => field.name === "status" && field.fieldType === "picklist");
        const source = fields.find((field) => field.name === "source" && field.fieldType === "picklist");
        if (active) {
          setStatusOptions((status?.picklistValues || [])
            .filter((option) => option.isActive !== false)
            .map((option) => ({ label: option.label, value: option.value })));
          setSourceOptions((source?.picklistValues || [])
            .filter((option) => option.isActive !== false)
            .map((option) => ({ label: option.label, value: option.value })));
          if (!status || !source) {
            setFilterOptionsError(`Lead ${[!status && "Status", !source && "Source"].filter(Boolean).join(" and ")} field is unavailable for this account.`);
          }
        }
      })
      .catch((cause: unknown) => {
        if (active) setFilterOptionsError(cause instanceof Error ? cause.message : "Unable to load Lead filter options.");
      });
    return () => { active = false; };
  }, [tenant?.id, user?.id]);

  React.useEffect(() => {
    let active = true;
    setVisibleOwners([]);
    setOwnerOptionsError("");
    setOwnerFilter("");
    if (recordScope === "mine") return () => { active = false; };
    leadApi.filterOwners(recordScope)
      .then((response) => {
        if (!Array.isArray(response.data.data)) throw new Error("Unable to load Lead owners.");
        const users = response.data.data;
        if (active) {
          setVisibleOwners(users.map((item: any) => ({
            id: item.id,
            label: [item.firstName, item.lastName].filter(Boolean).join(" "),
          })));
        }
      })
      .catch((cause: unknown) => {
        if (active) setOwnerOptionsError(cause instanceof Error ? cause.message : "Unable to load Lead owners.");
      });
    return () => { active = false; };
  }, [recordScope, tenant?.id, user?.id]);

  const canCreateLead = React.useMemo(() => hasPermission("Lead", "create"), [hasPermission]);
  const canDeleteLead = React.useMemo(() => hasPermission("Lead", "delete"), [hasPermission]);
  const canCall = hasEffectivePermission("TELEPHONY_CALL") && telephonyActive && !Boolean(user?.impersonatedBy || impersonationMeta());
  const [callingLeadId, setCallingLeadId] = React.useState<string | null>(null);

  const callLead = async (lead: Lead) => {
    if (!lead.phone || callingLeadId) return;
    setCallingLeadId(lead.id);
    const result = await requestLeadCall({
      leadId: lead.id,
      phoneField: "phone",
      leadName: [lead.firstName, lead.lastName].filter(Boolean).join(" ") || lead.company || lead.leadNumber,
    });
    const notice = dialpadCallToast(result, Boolean(isAdmin || isSuperAdmin));
    toast({
      title: notice.title,
      description: notice.description,
      variant: notice.variant,
      action: notice.showSettingsLink ? (
        <ToastAction altText="Open telephony settings" onClick={() => router.push("/setup/integrations/telephony")}>
          Open telephony settings
        </ToastAction>
      ) : undefined,
    });
    setCallingLeadId(null);
  };

  const fetchLeads = React.useCallback(async () => {
    if (!listViews.ready) return;
    setIsLoading(true);
    setError(null);
    try {
      const params: Record<string, any> = {
        page: currentPage,
        limit: 20,
        showMe: recordScope,
      };
      if (recordScope !== "mine" && ownerFilter) params.ownerId = ownerFilter;
      if (debouncedSearch) params.search = debouncedSearch;
      if (statusFilter) params.status = statusFilter;
      if (sourceFilter) params.source = sourceFilter;
      if (dateFrom) params.from = dateFrom;
      if (dateTo) params.to = dateTo;
      Object.assign(params, listViews.params);
      const res = await leadApi.list(params);
      if (res.data.success && res.data.data) {
        const items = Array.isArray(res.data.data)
          ? res.data.data
          : res.data.data.leads || [];
        setLeads(items.map((item: any) => mapApiLeadToLead(item, maskNumbers)));
        setTotalItems(res.data.pagination?.total || items.length);
      } else {
        setError(res.data.error || "Failed to load leads");
      }
    } catch (err: any) {
      setError(err?.response?.data?.error || "Failed to load leads");
    } finally {
      setIsLoading(false);
    }
  }, [currentPage, debouncedSearch, statusFilter, sourceFilter, dateFrom, dateTo, recordScope, ownerFilter, listViews.ready, listViews.queryKey, maskNumbers]);

  React.useEffect(() => {
    fetchLeads();
  }, [fetchLeads]);

  React.useEffect(() => subscribeToLeadListUpdates(() => {
    void fetchLeads();
  }), [fetchLeads]);

  const handleDeleteLead = React.useCallback(async (lead: Lead) => {
    const leadName = [lead.firstName, lead.lastName].filter(Boolean).join(" ") || lead.leadNumber || "this lead";
    const confirmed = window.confirm(`Delete ${leadName}? This action cannot be undone.`);
    if (!confirmed) return;

    try {
      await leadApi.delete(lead.id);
      await fetchLeads();
    } catch (err: any) {
      setError(err?.response?.data?.error || "Failed to delete lead");
    }
  }, [fetchLeads]);

  const handlePageChange = (page: number) => {
    setCurrentPage(page);
  };
  const totalPages = Math.max(1, Math.ceil(totalItems / 20));

  return (
    <div className="space-y-4">
      <ListPageHeader
        icon={<UsersRound className="h-6 w-6" />}
        title="Leads"
        subtitle="Manage your leads and track their progress"
        view={listViews.control}
        actions={(
          <div className="flex flex-wrap gap-2">
            {canCreateLead && (
              <Button className={`${listPageActionClassName} bg-gradient-to-r from-blue-600 to-blue-500 text-white shadow-sm shadow-blue-200 hover:from-blue-700 hover:to-blue-600`} onClick={() => router.push("/leads/new")}>
                <Plus className="h-4 w-4" />
                Create Lead
              </Button>
            )}
          </div>
        )}
      />

      {listViews.dialog}
      {error && (
        <div className="flex items-center gap-2 rounded-md border border-destructive/50 bg-destructive/10 p-4 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {filterOptionsError && (
        <div role="alert" className="flex items-center gap-2 rounded-md border border-destructive/50 bg-destructive/10 p-4 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{filterOptionsError}</span>
        </div>
      )}
      {ownerOptionsError && (
        <div role="alert" className="flex items-center gap-2 rounded-md border border-destructive/50 bg-destructive/10 p-4 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{ownerOptionsError}</span>
        </div>
      )}

      <CommonFilterPanel
        className="crm-filter-panel-inline"
        onReset={() => {
          setSearch("");
          setDebouncedSearch("");
          setStatusFilter("");
          setSourceFilter("");
          setOwnerFilter("");
          setRecordScope(canViewAllLeads ? "all" : "team");
          setDateFrom("");
          setDateTo("");
          setCurrentPage(1);
        }}
      >
        <FilterSelect
          label="Records"
          value={recordScope}
          onChange={(value) => {
            setRecordScope(value as "mine" | "team" | "all");
            setOwnerFilter("");
            setCurrentPage(1);
          }}
          options={[
            ...(canViewAllLeads ? [{ label: "All Leads", value: "all" }] : []),
            { label: "My Team Records", value: "team" },
            { label: "My Records", value: "mine" },
          ]}
        />
        {recordScope !== "mine" && (
          <FilterSelect
            label="Owner"
            value={ownerFilter}
            onChange={(value) => {
              setOwnerFilter(value);
              setCurrentPage(1);
            }}
            options={[
              { label: "All visible owners", value: "" },
              ...visibleOwners.map((owner) => ({ label: owner.label, value: owner.id })),
            ]}
          />
        )}
        <FilterSearch value={search} onChange={setSearch} placeholder="Search leads..." />
        <FilterSelect
          label="Status"
          icon={Layers3}
          value={statusFilter}
          onChange={(value) => {
            setStatusFilter(value);
            setCurrentPage(1);
          }}
          options={[
            { label: "All Statuses", value: "" },
            ...statusOptions,
          ]}
        />
        <FilterSelect
          label="Source"
          icon={Link2}
          value={sourceFilter}
          onChange={(value) => {
            setSourceFilter(value);
            setCurrentPage(1);
          }}
          options={[
            { label: "All Sources", value: "" },
            ...sourceOptions,
          ]}
        />
        <FilterDate
          label="From Date"
          value={dateFrom}
          onChange={(value) => {
            setDateFrom(value);
            setCurrentPage(1);
          }}
        />
        <FilterDate
          label="To Date"
          value={dateTo}
          onChange={(value) => {
            setDateTo(value);
            setCurrentPage(1);
          }}
        />
      </CommonFilterPanel>

      {totalItems > 0 && (
        <div className="flex items-center justify-between gap-3 rounded-lg border bg-white px-3 py-2 text-sm text-muted-foreground">
          <span>
            Showing {(currentPage - 1) * 20 + 1}–{Math.min(currentPage * 20, totalItems)} of {totalItems} Leads
          </span>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => handlePageChange(currentPage - 1)}
              disabled={currentPage <= 1 || isLoading}
              aria-label="Previous Leads page"
            >
              <ChevronLeft className="h-4 w-4" />
              Previous
            </Button>
            <span className="min-w-20 text-center">Page {currentPage} of {totalPages}</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => handlePageChange(currentPage + 1)}
              disabled={currentPage >= totalPages || isLoading}
              aria-label="Next Leads page"
            >
              Next
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}

      <LeadList
        leads={leads}
        isLoading={isLoading}
        totalItems={totalItems}
        currentPage={currentPage}
        onPageChange={handlePageChange}
        canDelete={canDeleteLead}
        onDelete={handleDeleteLead}
        canCall={canCall}
        telephonyReasonCode={telephonyReasonCode}
        isAdmin={Boolean(isAdmin || isSuperAdmin)}
        tenantId={isSuperAdmin ? tenant?.id : undefined}
        callingLeadId={callingLeadId}
        onCall={(lead) => { void callLead(lead); }}
        showOwnerColumn={recordScope !== "mine"}
        sorting={listViews.sorting ? [listViews.sorting] : []}
        onSortingChange={(next) => {
          listViews.onSortingChange(next[0] || null);
          setCurrentPage(1);
        }}
      />
    </div>
  );
}
